/**
 * The seed sweep (T17): which weather-map seeds give a state with a clear sun, a cloud edge 3–6° from it and 30–46% of
 * the sky covered. For state A by default and seeds 1..N (N 200), each seed loads the lab at 720×450 DPR 1, tier high,
 * frozen, with &seed=<n>&debug=transmittance, and three things are read off the view:
 *   - the transmittance at the sun's px (the sun's px is computed from the state: lab-transmittance.mts);
 *   - the angle from the sun to the nearest px with T < 0.5;
 *   - the share of the px above the horizon with T < 0.5.
 * A seed qualifies on: sun T ≥ 0.9, edge 3–6°, covered 0.30–0.46. The qualifying seeds are printed, the edge nearest
 * 4.5° first, and written to .shots/volumetric-lab/seeds.json with every reading (a copy keyed by the model's sources
 * and the mode under seeds/, to compare runs once the field changes). The numbers are for choosing a seed, not a gate.
 *
 * Three URL params more than the brief names, scale=1&reproject=0&accum=16: every px of the 720×450 frame is marched
 * on its own, each frame whole, and the reading is the mean of 16 frames. That makes it a property of the field, and
 * the same on every run. On the tier's own pipeline (0.35 cloud target, jittered history) it is neither: a wisp beside
 * the sun that the 252×158 target loses at one moment and keeps at the next moved seed 68's nearest edge from 4.44° to
 * 3.33° between two runs of one seed, where this sweep reads 2.84° (measured, handoffs/T17.md). One whole frame is not
 * enough either: the march's start is blue-noise jittered per frame (uFrame), and a wisp thinner than the step is hit by
 * some frames and missed by the others (seed 68: 1.84° on one frame). LIVE=1 reads the tier's own pipeline instead, for
 * that comparison. Either way the reading is at 720×450: a wisp under 2 px there can read further away than it does at
 * 1440×900 (by up to 0.4° over the first seeds checked), so look at the top seeds at review size before choosing one.
 *
 * Needs a dev or test build running: LAB_URL is required, and there is no default port.
 * Usage: LAB_URL=http://localhost:<port> pnpm lab:seeds [A|A-away|B|C] [N]   (defaults: A, 200)   LIVE=1
 */
import fs from "node:fs";
import type { Page } from "@playwright/test";
import { type LabState, type QualityTier } from "../../src/components/sky/volumetric/types";
import { serialiseLabState } from "../../src/lib/sky/volumetric/lab-state";
import { sceneFor } from "../../src/lib/sky/volumetric/scene";
import { decodePng, type Raster } from "./lab-image.mjs";
import { LAB_PATH, modelHash, reviewState, REVIEW_IDS, type ReviewId } from "./lab-model.mjs";
import { fmtDuration, openLabBrowser, shootCanvas, waitReady, type VolHook } from "./lab-page.mjs";
import {
  COVERED,
  EDGE_BEST_DEG,
  EDGE_DEG,
  EDGE_T,
  measureSunField,
  qualifies,
  rankSeeds,
  SUN_T_MIN,
  transmittancePlane,
  type SeedReading,
} from "./lab-transmittance.mjs";
import { labUrl } from "./lab-url.mjs";

const BASE = labUrl();
const DEBUG_VIEW = "transmittance";
/** LIVE=1: the tier's own pipeline (its 0.35 cloud target, its jittered history) instead of the full march. */
const LIVE = process.env.LIVE === "1";
const MODE = LIVE ? "live" : "full";

const VIEWPORT = { width: 720, height: 450, dpr: 1 } as const;
const SWEEP_TIER: QualityTier = "high";
const DEFAULT_COUNT = 200;
/**
 * Full: the renderer folds ACCUM whole frames into the mean it shows, then holds it (__vol.accumReady); a few frames
 * and that wait are enough. Live: the view settles only as the history fills, as lab:shots' 3 s.
 */
const READY_FRAMES = LIVE ? 40 : 5;
const SETTLE_MS = LIVE ? 2000 : 150;
const ACCUM_TIMEOUT_MS = 120_000;
const OUT_DIR = ".shots/volumetric-lab";
const PROGRESS_EVERY = 20;

const usage = "Usage: LAB_URL=http://localhost:<port> pnpm lab:seeds [A|A-away|B|C] [N]   (defaults: A, 200)";
let state: ReviewId = "A";
let count = DEFAULT_COUNT;
let stateGiven = false;
for (const a of process.argv.slice(2)) {
  if ((REVIEW_IDS as readonly string[]).includes(a) && !stateGiven) {
    state = a as ReviewId;
    stateGiven = true;
  } else if (/^\d+$/.test(a) && Number(a) >= 1 && Number.isSafeInteger(Number(a))) count = Number(a);
  else {
    console.error(`[lab] unknown argument "${a}". ${usage}`);
    process.exit(2);
  }
}

type Entry = SeedReading & {
  qualifies: boolean;
  /** Device px, y from the top. */
  sunPx: [number, number] | null;
  edgePx: [number, number] | null;
};

/**
 * The full march: scale 1 puts the cloud target at the frame's size, reproject 0 marches every px each frame with no
 * history, and accum is the frames the renderer averages (the march's start is jittered per frame; their mean is not).
 */
const ACCUM = 16;
const FULL = { scale: 1, reproject: 0, accum: ACCUM } as const;
const stateFor = (seed: number): LabState => reviewState(state, { tier: SWEEP_TIER, freeze: true, seed, debug: DEBUG_VIEW, ...(LIVE ? {} : FULL) });
const query = (seed: number): string => serialiseLabState(stateFor(seed));
/** The sun and the camera don't depend on the seed, so one scene serves every seed. */
const scene = sceneFor(reviewState(state));
const urlTemplate = `${LAB_PATH}?${query(0)}`.replace("seed=0&", "seed=<n>&");

/** Px whose three channels differ: the view is grey, so any is something else on the canvas. */
const offGrey = (img: Raster): number => {
  let n = 0;
  for (let i = 0; i < img.data.length; i += 4) if (img.data[i] !== img.data[i + 1] || img.data[i] !== img.data[i + 2]) n++;
  return n;
};

const round = (x: number, d: number) => Number(x.toFixed(d));

/** Full mode: the renderer has folded the mean it shows (__vol.accumReady), or set __vol.error. */
const waitAccum = async (page: Page, seed: number): Promise<void> => {
  await page.waitForFunction(
    () => {
      const v = (window as { __vol?: VolHook }).__vol;
      return !!v && (v.error !== null || v.accumReady === true);
    },
    undefined,
    { timeout: ACCUM_TIMEOUT_MS, polling: 100 },
  );
  const v = await page.evaluate(() => (window as { __vol?: VolHook }).__vol);
  if (!v || v.error) throw new Error(`[lab] seed ${seed}: ${v?.error ?? "the renderer went away before its mean was complete"}`);
};

const readSeed = async (page: Page, seed: number): Promise<Entry> => {
  await page.goto(`${BASE}${LAB_PATH}?${query(seed)}`, { waitUntil: "load" });
  const v = await waitReady(page, READY_FRAMES);
  // A lab that didn't read the URL would mislabel every reading.
  const read = { seed: v.state.seed, debug: v.state.debug, freeze: v.state.freeze, tier: v.tier, scale: v.state.scale, reproject: v.state.reproject, accum: v.state.accum };
  if (read.seed !== seed || read.debug !== DEBUG_VIEW || !read.freeze || read.tier !== SWEEP_TIER || read.scale !== (LIVE ? null : FULL.scale) || read.reproject !== (LIVE ? 1 : FULL.reproject) || read.accum !== (LIVE ? 0 : FULL.accum)) {
    throw new Error(`[lab] seed ${seed}: the lab did not read the URL (its state says ${JSON.stringify(read)})`);
  }
  if (!LIVE) await waitAccum(page, seed);
  await page.waitForTimeout(SETTLE_MS);
  const img = decodePng(await shootCanvas(page));
  if (img.width !== VIEWPORT.width || img.height !== VIEWPORT.height) {
    throw new Error(`[lab] seed ${seed}: the capture is ${img.width}×${img.height}, expected ${VIEWPORT.width}×${VIEWPORT.height}`);
  }
  const stray = offGrey(img);
  if (stray) throw new Error(`[lab] seed ${seed}: ${stray} px of the capture are not grey, so it is not the ${DEBUG_VIEW} view`);
  const f = measureSunField(transmittancePlane(img), scene);
  const sunPx: [number, number] | null = f.sunPx ? [round(f.sunPx[0], 1), round(f.sunPx[1], 1)] : null;
  return {
    seed,
    sunT: f.sunT === null ? null : round(f.sunT, 3),
    nearestEdgeDeg: f.nearestEdgeDeg === null ? null : round(f.nearestEdgeDeg, 2),
    coveredFraction: round(f.coveredFraction, 3),
    qualifies: qualifies(f),
    sunPx,
    edgePx: f.nearestEdgePx,
  };
};

const range = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
  const at = (q: number) => (v.length ? round(v[Math.min(v.length - 1, Math.floor(q * (v.length - 1)))]!, 2) : null);
  return { min: at(0), median: at(0.5), max: at(1) };
};

const started = Date.now();
const entries: Entry[] = [];
let failure: unknown = null;

const PIPELINE = LIVE ? "the tier's own pipeline (cloud target 0.35, jittered history)" : `every px marched (scale 1, reproject 0), the mean of ${ACCUM} frames`;
console.log(`Lab seed sweep · ${BASE} · state ${state} · seeds 1..${count} · ${VIEWPORT.width}×${VIEWPORT.height} DPR ${VIEWPORT.dpr} · tier ${SWEEP_TIER} · frozen · ${DEBUG_VIEW} view · ${PIPELINE}`);
const browser = await openLabBrowser();
try {
  const page = await browser.newPage({ viewport: { width: VIEWPORT.width, height: VIEWPORT.height }, deviceScaleFactor: VIEWPORT.dpr });
  for (let seed = 1; seed <= count; seed++) {
    try {
      entries.push(await readSeed(page, seed));
    } catch (e) {
      failure = e;
      break;
    }
    if (seed % PROGRESS_EVERY === 0 || seed === count) {
      const per = (Date.now() - started) / seed;
      console.log(`[lab:seeds] ${seed}/${count} · ${(per / 1000).toFixed(1)} s/seed${seed < count ? ` · ${fmtDuration(per * (count - seed))} left` : ""}`);
    }
  }
  await page.close();
} finally {
  await browser.close();
}

const ranked = rankSeeds(entries);
const fails = {
  sun: entries.filter((e) => e.sunT === null || e.sunT < SUN_T_MIN).length,
  edge: entries.filter((e) => e.nearestEdgeDeg === null || e.nearestEdgeDeg < EDGE_DEG[0] || e.nearestEdgeDeg > EDGE_DEG[1]).length,
  covered: entries.filter((e) => e.coveredFraction < COVERED[0] || e.coveredFraction > COVERED[1]).length,
};

console.log(`\n${"seed".padStart(5)}${"sun T".padStart(8)}${"edge°".padStart(8)}${"covered".padStart(10)}   qualifying, the edge nearest ${EDGE_BEST_DEG}° first`);
for (const e of ranked) {
  console.log(`${String(e.seed).padStart(5)}${e.sunT!.toFixed(3).padStart(8)}${e.nearestEdgeDeg!.toFixed(2).padStart(8)}${e.coveredFraction.toFixed(3).padStart(10)}`);
}
if (!ranked.length) console.log("   none");
console.log(
  `\n${ranked.length} of ${entries.length} seeds qualify (sun T ≥ ${SUN_T_MIN}, edge ${EDGE_DEG[0]}–${EDGE_DEG[1]}°, covered ${COVERED[0]}–${COVERED[1]}). ` +
    `Failing: ${fails.sun} on the sun, ${fails.edge} on the edge, ${fails.covered} on coverage (a seed may fail more than one).\n` +
    `Over all seeds: edge° ${JSON.stringify(range(entries.map((e) => e.nearestEdgeDeg)))} · covered ${JSON.stringify(range(entries.map((e) => e.coveredFraction)))}`,
);

const model = modelHash();
const report = {
  generatedAt: new Date().toISOString(),
  baseUrl: BASE,
  state,
  seeds: [1, count],
  complete: entries.length === count,
  error: failure instanceof Error ? failure.message : null,
  viewport: VIEWPORT,
  tier: SWEEP_TIER,
  debug: DEBUG_VIEW,
  freeze: true,
  /** full: scale 1, reproject 0, accum ACCUM. live: the tier's own pipeline. */
  mode: MODE,
  pipeline: PIPELINE,
  accum: LIVE ? 0 : ACCUM,
  settleMs: SETTLE_MS,
  edgeT: EDGE_T,
  criteria: { sunTMin: SUN_T_MIN, edgeDeg: EDGE_DEG, covered: COVERED, rankByEdgeDeg: EDGE_BEST_DEG },
  urlTemplate,
  readings: entries,
  qualifying: ranked.map((e) => e.seed),
  summary: { qualifying: ranked.length, measured: entries.length, failSun: fails.sun, failEdge: fails.edge, failCovered: fails.covered },
  model: { sourcesHash8: model.hash8, sources: model.sources },
};
fs.mkdirSync(`${OUT_DIR}/seeds`, { recursive: true });
const file = `${OUT_DIR}/seeds.json`;
const text = `${JSON.stringify(report, null, 2)}\n`;
fs.writeFileSync(file, text);
fs.writeFileSync(`${OUT_DIR}/seeds/${model.hash8}-${state}-${MODE}.json`, text);
console.log(`${file} (a copy under seeds/, by the model's sources ${model.hash8} and the ${MODE} mode)`);
if (failure) {
  console.error(`[lab:seeds] stopped at seed ${entries.length + 1}: ${failure instanceof Error ? failure.message : String(failure)}`);
  process.exit(1);
}
