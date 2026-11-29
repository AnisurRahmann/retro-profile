/**
 * Tier consistency (T17): do the tiers show the same clouds? For A, A-away, B and C, the high, medium and low tiers are
 * captured at 1440×900 DPR 1, frozen and on each state's preset seed (or SEED for all); each frame is reduced to 8×8 box means of Rec.709 luma; and the
 * mean |ΔL| of medium and of low against high is reported (with the p99), over the sky above the horizon and over the
 * whole frame, in % of luma. The captures go to .shots/volumetric-lab/tiers/<state>-<tier>.png, the numbers to
 * .shots/volumetric-lab/tiers.json (and a copy keyed by the model's sources under tiers/, to compare runs).
 *
 * There is no gate yet. Since T15 every tier builds the same noise (NOISE_SIZE), so what differs is the tier's scale,
 * pattern, steps and shadow-map size; until a target is set the numbers are for comparing runs. The box means drop pixel-level noise (the tiers' scales, jitter and history), so
 * what is left is the field and its shading.
 *
 * Needs a dev or test build running: LAB_URL is required, and there is no default port.
 * Usage: LAB_URL=http://localhost:<port> pnpm lab:tiers [A A-away B C …]   SEED=<n>   (defaults: all four, each on its preset's seed)
 */
import fs from "node:fs";
import type { Page } from "@playwright/test";
import { QUALITY_TIERS, type QualityTier } from "../../src/components/sky/volumetric/types";
import { serialiseLabState } from "../../src/lib/sky/volumetric/lab-state";
import { boxReduce, decodePng, lumaPlane, meanAbsDiff, type AbsDiff, type Plane } from "./lab-image.mjs";
import { LAB_PATH, modelHash, reviewState, REVIEW_IDS, type ReviewId } from "./lab-model.mjs";
import { fmtDuration, openLabBrowser, shootCanvas, waitReady } from "./lab-page.mjs";
import { horizonRow } from "./lab-transmittance.mjs";
import { labUrl } from "./lab-url.mjs";

const BASE = labUrl();

const VIEWPORT = { width: 1440, height: 900, dpr: 1 } as const;
/** The box filter's side (device px). */
const BLOCK = 8;
/** As lab:shots' live shots: ~3 whole 4×4 cycles at 15 Hz, so the history has filled (M3 #250). */
const SETTLE_MS = 3000;
const OUT_DIR = ".shots/volumetric-lab";
const SHOTS_DIR = `${OUT_DIR}/tiers`;

// M4 #297: without SEED each state keeps its preset's seed (A and A-away 168, B and C 1); one SEED for all used to
// default to LAB_DEFAULTS' (A's) and would have drawn B and C on A's seed.
const seedEnv = process.env.SEED;
if (seedEnv !== undefined && !Number.isInteger(Number(seedEnv))) {
  console.error(`[lab] SEED="${seedEnv}" is not an integer.`);
  process.exit(2);
}
const seedOf = (id: ReviewId): number => (seedEnv !== undefined ? Math.trunc(Number(seedEnv)) : reviewState(id).seed);

const wanted = process.argv.slice(2);
const unknown = wanted.filter((id) => !(REVIEW_IDS as readonly string[]).includes(id));
if (unknown.length) {
  console.error(`[lab] unknown state ${unknown.join(", ")}: choose from ${REVIEW_IDS.join(" ")}`);
  process.exit(2);
}
const states = REVIEW_IDS.filter((id) => !wanted.length || wanted.includes(id));

const round = (x: number, d = 3) => Number(x.toFixed(d));
const pct = (d: AbsDiff) => ({ mean: round(d.mean * 100), p99: round(d.p99 * 100), max: round(d.max * 100), blocks: d.n });
/** The first `n` rows of a plane. */
const topRows = (p: Plane, n: number): Plane => ({ width: p.width, height: n, data: p.data.subarray(0, n * p.width) });

const capture = async (page: Page, id: ReviewId, tier: QualityTier, file: string): Promise<Plane> => {
  const seed = seedOf(id);
  const query = serialiseLabState(reviewState(id, { tier, freeze: true, seed }));
  await page.goto(`${BASE}${LAB_PATH}?${query}`, { waitUntil: "load" });
  const v = await waitReady(page);
  // A tier the renderer didn't honour would mislabel the capture.
  if (v.tier !== tier) throw new Error(`[lab] ${id} ${tier}: the renderer runs ${v.tier}`);
  if (v.state.seed !== seed || !v.state.freeze) throw new Error(`[lab] ${id} ${tier}: the lab did not read freeze=1 and seed=${seed}`);
  await page.waitForTimeout(SETTLE_MS);
  const png = await shootCanvas(page);
  const img = decodePng(png);
  if (img.width !== VIEWPORT.width || img.height !== VIEWPORT.height) {
    throw new Error(`[lab] ${id} ${tier}: the capture is ${img.width}×${img.height}, expected ${VIEWPORT.width}×${VIEWPORT.height}`);
  }
  fs.writeFileSync(file, png);
  return boxReduce(lumaPlane(img), BLOCK);
};

const started = Date.now();
type Diff = { mean: number; p99: number; max: number; blocks: number };
type Row = { state: ReviewId; seed: number; blocks: [number, number]; skyBlockRows: number; medium: { sky: Diff; frame: Diff }; low: { sky: Diff; frame: Diff } };

console.log(`Tier consistency · ${BASE} · ${VIEWPORT.width}×${VIEWPORT.height} DPR ${VIEWPORT.dpr} · frozen · seeds ${states.map((id) => `${id} ${seedOf(id)}`).join(", ")}`);
const browser = await openLabBrowser();
const rows: Row[] = [];
try {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const page = await browser.newPage({ viewport: { width: VIEWPORT.width, height: VIEWPORT.height }, deviceScaleFactor: VIEWPORT.dpr });
  for (const id of states) {
    const blocks: Partial<Record<QualityTier, Plane>> = {};
    for (const tier of QUALITY_TIERS) {
      blocks[tier] = await capture(page, id, tier, `${SHOTS_DIR}/${id}-${tier}.png`);
      console.log(`${SHOTS_DIR}/${id}-${tier}.png`);
    }
    const high = blocks.high!;
    // The block rows that lie whole above the horizon: at 1440×900 the horizon is row 738, so 92 of the 112.
    const skyRows = Math.floor(horizonRow(VIEWPORT.height) / BLOCK);
    const against = (tier: QualityTier) => ({
      sky: pct(meanAbsDiff(topRows(blocks[tier]!, skyRows), topRows(high, skyRows))),
      frame: pct(meanAbsDiff(blocks[tier]!, high)),
    });
    rows.push({ state: id, seed: seedOf(id), blocks: [high.width, high.height], skyBlockRows: skyRows, medium: against("medium"), low: against("low") });
  }
  await page.close();
} finally {
  await browser.close();
}

console.log(`\nmean |ΔL| against high, % of luma · 8×8 box means of Rec.709 luma`);
console.log(`${"state".padEnd(8)}${"region".padEnd(7)}${"medium: mean     p99".padStart(20)}${"low: mean     p99".padStart(20)}`);
const cell = (d: Diff) => `${d.mean.toFixed(2).padStart(9)}${d.p99.toFixed(2).padStart(9)}`;
for (const r of rows) {
  for (const region of ["sky", "frame"] as const) console.log(`${r.state.padEnd(8)}${region.padEnd(7)}${cell(r.medium[region]).padStart(20)}${cell(r.low[region]).padStart(20)}`);
}

const model = modelHash();
const report = {
  generatedAt: new Date().toISOString(),
  baseUrl: BASE,
  viewport: VIEWPORT,
  seeds: Object.fromEntries(states.map((id) => [id, seedOf(id)])),
  freeze: true,
  block: BLOCK,
  luma: "Rec.709 luma of the sRGB bytes",
  horizonRow: horizonRow(VIEWPORT.height),
  note: [
    "Tier consistency, for comparing runs: there is no gate.",
    "Each tier's frame is reduced to whole 8×8 box means of luma; medium and low are compared with high, per block.",
    "sky: the block rows that lie whole above the horizon (horizonRow). frame: every block, the ground included.",
    "mean |ΔL| and p99 in % of luma (0..1). p99: the difference below which 99% of the blocks lie.",
    "Since T15 every tier builds the same SHAPE/DETAIL noise; the differences are the tiers' scale, pattern, steps and shadow map.",
  ].join("\n"),
  shots: SHOTS_DIR,
  states: rows,
  elapsedMs: Date.now() - started,
  model: { sourcesHash8: model.hash8, sources: model.sources },
};
fs.mkdirSync(`${OUT_DIR}/tiers`, { recursive: true });
const file = `${OUT_DIR}/tiers.json`;
const text = `${JSON.stringify(report, null, 2)}\n`;
fs.writeFileSync(file, text);
fs.writeFileSync(`${OUT_DIR}/tiers/${model.hash8}-${seedEnv === undefined ? "presets" : `seed${seedEnv}`}.json`, text);
console.log(`\n${rows.length} states in ${fmtDuration(Date.now() - started)}`);
console.log(`${file} (a copy under tiers/, by the model's sources ${model.hash8})`);
