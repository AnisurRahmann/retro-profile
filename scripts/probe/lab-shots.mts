/**
 * Volumetric lab review shots (T6; review states, 100% crops and metrics T9). States A–C (BRIEF §7, from
 * LAB_PRESETS) × tiers high/medium/low × 1440×900 DPR 2 and 375×812 DPR 3, plus two frames of A 10 s apart (wind
 * drift), into .shots/volumetric-lab/run-<ts>/ with a sheet.png contact sheet (an HTML grid screenshotted by
 * Playwright).
 *
 * T9 adds:
 * - A-away (A with the camera 180° from the sun), captured like A–C;
 * - the reference renders A-ref and C-ref (scale=1&reproject=0&accum=64: every pixel marched, no reprojection, a
 *   64-frame mean), at 1440×900 DPR 2 on the high tier only;
 * - crops/: a 100% crop of every 1440×900 shot (six 600×600 in a 3×2 grid, and the 300 device px above the horizon);
 * - crops.png (one row per shot), pair-A.png (A-high's crops beside A-ref's) and metrics.json (one entry per crop).
 *
 * T13 adds:
 * - <name>-masked.png for every shot: the home page's landscape (SkyFallbackBand, filled with --ink) over the foot of
 *   the sky, its foot on the lab's horizon, and masked.png, a sheet of them;
 * - the ratio metrics (BRIEF "Tools"), one set per shot beside the crop metrics: sunRatio, baseTop, lumSpread and
 *   horizonCalm, the same four lab:refs computes on photos;
 * - the ground-truth pair states A-gt, A-away-gt, B-gt and C-gt, and pair-<state>-gt.png.
 *
 * T17 changes the -gt states: they are no longer rendered here (a ground truth is 35 min to 1 h 43 min at DPR 1 on an
 * M2 alone, T12, and at DPR 2 never finishes). Each is paired with lab:gt's file for the current model instead, the newest
 * ground truth in
 * .shots/volumetric-lab/gt/ whose hash matches the working tree's sources (lab-model.mts), and skipped with a line
 * saying to run lab:gt when there is none. The pair is at DPR 1: the live high-tier shot's crops box-filtered to half
 * (300×300) beside the ground truth's, the two bands under them. Naming a -gt state also shoots the live shot it needs
 * (the base state, high tier, 1440×900) when the run hasn't it.
 *
 * Needs a dev or test build running: LAB_URL is required, and there is no default port.
 * Usage: LAB_URL=http://localhost:<port> pnpm lab:shots [A B C A-away A-ref C-ref A-gt A-away-gt B-gt C-gt …]
 *        (default: the first six)
 */
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { chromium, type Page } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  GEOMETRY,
  LAB_PRESETS,
  QUALITY_TIERS,
  TIERS,
  type LabState,
  type QualityTier,
  type VolDebug,
} from "../../src/components/sky/volumetric/types";
import { SkyFallbackBand } from "../../src/components/sky/SkyFallback";
import { presetState } from "../../src/lib/sky/volumetric/lab-state";
import { sceneFor } from "../../src/lib/sky/volumetric/scene";
import { compositeOver, boxResample, crop, decodePng, encodePng, type Raster } from "./lab-image.mjs";
import {
  BAND_SIZE,
  CROP_SIZE,
  bodyStd,
  cropRects,
  edgeWidth,
  labPxPerDeg,
  measureCrop,
  measureRatios,
  roundedRatios,
  sunPxOf,
  type CropMetrics,
} from "./lab-metrics.mjs";
import { findGroundTruth, GT_DIR, GT_VIEWPORT, gtPath, modelHash, REVIEW_IDS, type ReviewId } from "./lab-model.mjs";
import { labUrl } from "./lab-url.mjs";

const BASE = labUrl();

/**
 * window.__vol, plus the flag a reference render needs: `accumReady` (T10 wires it, see handoffs/T9.md "Requests").
 * False while a state with accum > 0 is still averaging, true once the N frames are in (and whenever accum is 0).
 * The hook is the only way the probe learns this.
 */
type VolHook = VolDebug & { accumReady?: boolean };

type Preset = keyof typeof LAB_PRESETS;
type State = {
  id: string;
  /** The preset the state renders (its sun, and whether the sky rule holds by day). */
  preset: Preset;
  url: (tier: QualityTier) => string;
  /** scale=1&reproject=0&accum=64: the probe waits for the mean. */
  ref?: boolean;
};
const SIZES = [
  { name: "1440x900", w: 1440, h: 900, dpr: 2 },
  { name: "375x812", w: 375, h: 812, dpr: 3 },
] as const;
type Size = (typeof SIZES)[number];
/** The reference renders: 1440×900 DPR 2, high tier, a mean of this many frames. */
const REF_SIZE = SIZES[0];
const REF_TIER: QualityTier = "high";
const REF_ACCUM = 64;
const REF_TIMEOUT_MS = 180_000;
/** A live shot waits this long after ready: ~3 whole 4×4 cycles at 15 Hz, so the history has filled (T14 Request 5, M3 #250). */
const LIVE_SETTLE_MS = 3000;
/** The presets whose sky is blue by day, which the cloud segmentation (lab-metrics.mts) needs. */
const DAYTIME = new Set<Preset>(["A", "C"]);

const stateQuery = (id: Preset, tier?: string) => {
  const q = new URLSearchParams(Object.entries(LAB_PRESETS[id]).map(([k, v]) => [k, String(v)]));
  if (tier) q.set("tier", tier);
  return q.toString();
};
const refQuery = (id: Preset, tier: string) => `${stateQuery(id, tier)}&scale=1&reproject=0&accum=${REF_ACCUM}`;
/** A-away: A's camera turned 180° from the sun: the sun's bearing for A (sceneFor) plus 180°. */
const AWAY_AZ = ((sceneFor(presetState("A")).sun.azDeg + 180) % 360).toFixed(2);

/**
 * The states this file renders. The ground-truth pairs (`<id>-gt`) are not among them: see GT_PAIRS. Every URL carries
 * its preset's seed (`LAB_PRESETS`: A and A-away `seed=168`, M4 #297; B and C `seed=1`).
 */
if (!/(^|&)seed=168(&|$)/.test(stateQuery("A"))) throw new Error("[lab] A's URL lost its seed (LAB_PRESETS.A.seed, M4 #297)");
const STATES: readonly State[] = [
  { id: "A", preset: "A", url: (tier) => stateQuery("A", tier) },
  { id: "B", preset: "B", url: (tier) => stateQuery("B", tier) },
  { id: "C", preset: "C", url: (tier) => stateQuery("C", tier) },
  { id: "A-away", preset: "A", url: (tier) => `${stateQuery("A", tier)}&view=${AWAY_AZ}` },
  { id: "A-ref", preset: "A", url: () => refQuery("A", REF_TIER), ref: true },
  { id: "C-ref", preset: "C", url: () => refQuery("C", REF_TIER), ref: true },
];
/**
 * `<id>-gt` (T13's states, T17's meaning): lab:gt's ground truth of the state beside its live high-tier shot, as
 * pair-<id>-gt.png. Nothing is rendered for them here.
 */
const GT_PAIRS = REVIEW_IDS;
const GT_SUFFIX = "-gt";
const isGtPair = (id: string): id is `${ReviewId}${typeof GT_SUFFIX}` =>
  id.endsWith(GT_SUFFIX) && (GT_PAIRS as readonly string[]).includes(id.slice(0, -GT_SUFFIX.length));

const wanted = process.argv.slice(2);
const unknown = wanted.filter((id) => !STATES.some((s) => s.id === id) && !isGtPair(id));
if (unknown.length) {
  console.error(`[lab] unknown state ${unknown.join(", ")}: choose from ${STATES.map((s) => s.id).join(" ")} ${GT_PAIRS.map((id) => `${id}${GT_SUFFIX}`).join(" ")}`);
  process.exit(2);
}
const pairs = wanted.filter(isGtPair).map((id) => id.slice(0, -GT_SUFFIX.length) as ReviewId);
// With nothing named every rendered state runs; the -gt pairs are made from files, so they run only when named.
const states = STATES.filter((s) => !wanted.length || wanted.includes(s.id));

const now = new Date();
const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;
const OUT = process.env.RUN_DIR ?? `.shots/volumetric-lab/run-${stamp}`;

// The renderer sets window.__vol once it has drawn (frames climbs only while it lives, so a disposed
// StrictMode first instance never satisfies this); error short-circuits the wait. The evaluate callbacks stay
// plain: tsx wraps a const-bound function inside one in a __name helper that doesn't exist in the page (T6).
const waitReady = async (page: Page) => {
  await page.waitForFunction(() => {
    const v = (window as { __vol?: VolHook }).__vol;
    return !!v && (v.error !== null || (v.ready && v.frames > 40));
  }, { timeout: 120_000, polling: 250 });
  const v = await page.evaluate(() => (window as { __vol?: VolHook }).__vol);
  if (!v || v.error) throw new Error(`[vol] ${v?.error ?? "renderer did not start"}`);
  return v;
};

/**
 * A reference render waits for the hook's accumReady. A renderer that doesn't expose it (before T10) ignores accum=,
 * so nothing is being averaged: there is nothing to wait for, and the shot is not a reference render. Returns whether
 * the mean was confirmed.
 */
const waitAccum = async (page: Page, id: string, timeout: number) => {
  const exposed = await page.evaluate(() => typeof (window as { __vol?: VolHook }).__vol?.accumReady === "boolean");
  if (!exposed) {
    console.warn(`[vol] ${id}: window.__vol.accumReady is not exposed (the renderer predates T10): accum=${REF_ACCUM} has no effect, so this is not a reference render`);
    return false;
  }
  try {
    await page.waitForFunction(() => {
      const v = (window as { __vol?: VolHook }).__vol;
      return !!v && (v.error !== null || v.accumReady === true);
    }, { timeout, polling: 100 });
  } catch (e) {
    // A mean that doesn't arrive in time must not throw away the rest of the run (M3 #250).
    if (!(e instanceof Error && e.name === "TimeoutError")) throw e;
    console.warn(`[vol] ${id}: the mean was not ready within ${Math.round(timeout / 60_000)} min: shooting the partial mean, NOT a converged reference`);
    return false;
  }
  const v = await page.evaluate(() => (window as { __vol?: VolHook }).__vol);
  if (!v || v.error) throw new Error(`[vol] ${id}: ${v?.error ?? "renderer went away while accumulating"}`);
  return true;
};

type Shot = {
  file: string;
  /** The same frame with the landscape mask painted on (T13). */
  masked: string;
  name: string;
  id: string;
  preset: Preset;
  label: string;
  group: string;
  w: number;
  h: number;
  dpr: number;
  tier: QualityTier;
  /** The cloud target's scale the shot was really rendered at. */
  scale: number;
  ref: boolean;
  /**
   * A reference render only: whether the hook confirmed the review params are in effect (the mean was complete).
   * T10 wires scale, reproject and accum together, so a renderer that doesn't report the mean ignores all three.
   * Such a shot is an ordinary render of its preset at the tier's scale, and is labelled so.
   */
  accumConfirmed: boolean | null;
};
const shots: Shot[] = [];
const cropEntries: Record<string, unknown>[] = [];
const cropFiles = new Map<string, Map<string, string>>();
const round = (x: number, d = 4) => Number(x.toFixed(d));

// ─── The landscape mask (T13) ───────────────────────────────────────────────────────────────────────────────────────

/**
 * The band alone on a transparent page: the rest of the lab hidden, every layer filled with --ink (the token, from the
 * site's stylesheet), the glow left out, and the band's foot lifted off the viewport's bottom. Named colours only:
 * there is no hex in this project's code.
 */
const MASK_CSS =
  "html,body{background:transparent!important}" +
  "body>*:not([data-vol-mask]){visibility:hidden!important}" +
  "[data-vol-mask]{position:fixed;inset:0;z-index:2147483647;pointer-events:none}" +
  "[data-vol-mask] .sky-fallback-band{display:block!important;bottom:auto!important;opacity:1!important;visibility:visible!important}" +
  '[data-vol-mask] :is(path,rect):not([fill="none"]){fill:var(--ink)!important;stroke:none!important;opacity:1!important}' +
  '[data-vol-mask] :is([fill="none"],line){stroke:var(--ink)!important;opacity:1!important}' +
  "[data-vol-mask] [data-glow]{display:none!important}";
/** The home page's first-paint landscape (SkyFallback.tsx), built from the same world and path data its canvas uses. */
const BAND_MARKUP = renderToStaticMarkup(createElement(SkyFallbackBand));
const horizonCss = (size: Size) => GEOMETRY.HORIZON_AT * size.h;

/**
 * The band as an RGBA mask for one viewport, read once: laid out by the site's own CSS on the lab page (so its height
 * is --band-h there: 18vh from 808px wide, else 14svh, clamped to 110–200px), its foot on the lab's horizon. It is
 * captured on a shot's page after that shot and taken off again.
 */
const captureMask = async (page: Page, size: Size): Promise<Raster> => {
  const height = await page.evaluate(
    ({ markup, css, horizon }) => {
      document.body.insertAdjacentHTML("beforeend", `<div data-vol-mask>${markup}</div>`);
      const style = document.createElement("style");
      style.id = "vol-mask-style";
      style.textContent = css;
      document.head.appendChild(style);
      const band = document.querySelector("[data-vol-mask] .sky-fallback-band");
      if (!band) throw new Error("the landscape band did not mount");
      const h = band.getBoundingClientRect().height;
      (band as HTMLElement).style.top = `${horizon - h}px`;
      return h;
    },
    { markup: BAND_MARKUP, css: MASK_CSS, horizon: horizonCss(size) },
  );
  // The capture is clipped to whole CSS px (the band's foot and top fall between device px on a 3× viewport), then cut
  // here to the device rows from the band's top to the horizon row.
  const clipY = Math.floor(horizonCss(size) - height);
  const clipH = Math.ceil(horizonCss(size)) - clipY;
  try {
    const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: clipY, width: size.w, height: clipH } });
    const full = decodePng(png);
    const foot = Math.round(horizonCss(size) * size.dpr);
    const top = Math.round((horizonCss(size) - height) * size.dpr);
    const mask = crop(full, 0, top - clipY * size.dpr, full.width, foot - top);
    console.log(`${size.name}: landscape band ${height.toFixed(2)} CSS px (${mask.width}×${mask.height} device px), rows ${top}–${foot - 1}, its foot on the horizon`);
    return mask;
  } finally {
    await page.evaluate(() => {
      document.querySelector("[data-vol-mask]")?.remove();
      document.getElementById("vol-mask-style")?.remove();
    });
  }
};
const masks = new Map<string, Raster>();

// ─── The ratio metrics (T13) ───────────────────────────────────────────────────────────────────────────────────────

/**
 * One set per shot, on the whole frame: the four ratios (lab-metrics.mts measureRatios), with edgeWidth (device px)
 * and bodyStd over the sky above the horizon, which is what lab-refs computes on a photo. window.__vol exposes no sun
 * position, so it is computed here from the state: sceneFor(state) gives the sun's bearing and elevation and the
 * camera, and sunPxOf reads the shader's viewRay backwards (BRIEF "Tools").
 */
const frameMetrics = (frame: Raster, state: LabState, preset: Preset) => {
  const horizonRow = Math.round(GEOMETRY.HORIZON_AT * frame.height);
  const ppd = labPxPerDeg(frame.width, frame.height);
  const sun = sunPxOf(sceneFor(state), frame.width, frame.height);
  const sky = crop(frame, 0, 0, frame.width, horizonRow);
  const e = edgeWidth(sky, 1);
  const b = bodyStd(sky);
  const r = measureRatios(frame, { pxPerDeg: ppd, horizonRow, sunPx: sun, daytime: DAYTIME.has(preset) });
  return {
    pxPerDeg: round(ppd, 3),
    sunPx: sun ? sun.map((v) => Math.round(v)) : null,
    frameEdgeWidth: e.edgeWidth === null ? null : round(e.edgeWidth, 3),
    frameEdgeSamples: e.edgeSamples,
    frameBodyStd: b.bodyStd === null ? null : round(b.bodyStd, 5),
    frameBodyBoxes: b.bodyBoxes,
    ...roundedRatios(r),
  };
};

/** The frame metrics (T13), by shot name. */
const ratioEntries = new Map<string, ReturnType<typeof frameMetrics>>();

/** The 100% crops of a 1440×900 shot (T9), saved and measured. */
const cropShot = (s: Shot, frame: Raster) => {
  const files = new Map<string, string>();
  for (const r of cropRects(frame.width, frame.height)) {
    const img = crop(frame, r.x, r.y, r.w, r.h);
    const file = `${OUT}/crops/${s.name}-${r.name}.png`;
    fs.writeFileSync(file, encodePng(img));
    files.set(r.name, file);
    const band = r.name === "band";
    const m: CropMetrics = measureCrop(img, { scale: s.scale, origin: [r.x, r.y], dpr: s.dpr, band });
    cropEntries.push({
      shot: s.name,
      state: s.id,
      tier: s.tier,
      viewport: { width: s.w, height: s.h, dpr: s.dpr },
      cloudScale: s.scale,
      crop: r.name,
      rect: [r.x, r.y, r.w, r.h],
      file: `crops/${s.name}-${r.name}.png`,
      lattice: m.lattice === null ? null : round(m.lattice, 6),
      latticeQuads: m.latticeQuads,
      edgeWidth: m.edgeWidth === null ? null : round(m.edgeWidth, 3),
      edgeSamples: m.edgeSamples,
      bodyStd: m.bodyStd === null ? null : round(m.bodyStd, 5),
      bodyBoxes: m.bodyBoxes,
      streak: m.streak === null || !Number.isFinite(m.streak) ? null : round(m.streak, 4),
    });
  }
  cropFiles.set(s.name, files);
  console.log(`${OUT}/crops/${s.name}-{${[...files.keys()].join(",")}}.png`);
};

const shoot = async (
  page: Page,
  s: Omit<Shot, "file" | "masked" | "scale" | "accumConfirmed">,
  size: Size,
  askedTier: QualityTier,
) => {
  const v = await waitReady(page);
  // A tier the renderer didn't honour would mislabel the shot.
  if (v.tier !== askedTier) console.warn(`[vol] ${s.name}: asked for ${askedTier}, the renderer runs ${v.tier}`);
  if (s.ref && (v.state.accum !== REF_ACCUM || v.state.scale !== 1 || v.state.reproject !== 0)) {
    throw new Error(`[lab] ${s.name}: the lab did not read scale=1&reproject=0&accum=${REF_ACCUM} (its state says scale=${v.state.scale} reproject=${v.state.reproject} accum=${v.state.accum})`);
  }
  const accumConfirmed = s.ref ? await waitAccum(page, s.id, REF_TIMEOUT_MS) : null;
  await page.waitForTimeout(s.ref ? 300 : LIVE_SETTLE_MS);
  const file = `${OUT}/${s.name}.png`;
  await page.screenshot({ path: file });
  console.log(file);
  const tierScale = TIERS[v.tier]?.scale;
  if (tierScale === undefined) throw new Error(`[lab] ${s.name}: the renderer reports an unknown tier "${v.tier}"`);
  const live = accumConfirmed !== false;
  const frame = decodePng(fs.readFileSync(file));
  if (frame.width !== size.w * size.dpr || frame.height !== size.h * size.dpr) {
    throw new Error(`[lab] ${file}: ${frame.width}×${frame.height} px, expected ${size.w * size.dpr}×${size.h * size.dpr}`);
  }
  // The landscape mask (T13): one per viewport, read from this page now the shot is taken.
  if (!masks.has(size.name)) masks.set(size.name, await captureMask(page, size));
  const mask = masks.get(size.name)!;
  const masked = `${OUT}/${s.name}-masked.png`;
  fs.writeFileSync(masked, encodePng(compositeOver(frame, mask, 0, Math.round(horizonCss(size) * size.dpr) - mask.height)));
  console.log(masked);
  const shot: Shot = {
    ...s,
    file,
    masked,
    scale: live ? (v.state.scale ?? tierScale) : tierScale,
    accumConfirmed,
  };
  shots.push(shot);
  ratioEntries.set(s.name, frameMetrics(frame, v.state, s.preset));
  if (size.w === REF_SIZE.w && size.h === REF_SIZE.h) cropShot(shot, frame);
};

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(`${OUT}/crops`, { recursive: true });
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const newPage = (size: Size) =>
  browser.newPage({
    viewport: { width: size.w, height: size.h },
    deviceScaleFactor: size.dpr,
    isMobile: size.w < 640,
    hasTouch: size.w < 640,
  });

console.log(`Lab review shots · ${BASE} · states ${[...states.map((s) => s.id), ...pairs.map((id) => `${id}${GT_SUFFIX}`)].join(" ")}`);
/** What to shoot, in order: every state at its cells (a ref at one, the others at every tier and size) … */
const shootList: { st: State; tier: QualityTier; size: Size }[] = [];
for (const st of states) {
  if (st.ref) shootList.push({ st, tier: REF_TIER, size: REF_SIZE });
  else for (const tier of QUALITY_TIERS) for (const size of SIZES) shootList.push({ st, tier, size });
}
// … then the one live shot a -gt pair needs (the state at the high tier, 1440×900) that the run hasn't already (T17).
for (const id of pairs) {
  const st = STATES.find((s) => s.id === id);
  if (st && !states.includes(st)) shootList.push({ st, tier: REF_TIER, size: REF_SIZE });
}
for (const { st, tier, size } of shootList) {
  const page = await newPage(size);
  await page.goto(`${BASE}/lab/clouds?${st.url(tier)}`, { waitUntil: "load" });
  await shoot(
    page,
    {
      name: `${st.id}-${tier}-${size.name}`,
      id: st.id,
      preset: st.preset,
      label: `${st.id} · ${tier}`,
      group: size.name,
      w: size.w,
      h: size.h,
      dpr: size.dpr,
      tier,
      ref: !!st.ref,
    },
    size,
    tier,
  );
  await page.close();
}

// Drift: the same live state A ten seconds apart (wind scroll, detail evolution).
if (states.some((s) => s.id === "A")) {
  const page = await newPage(REF_SIZE);
  await page.goto(`${BASE}/lab/clouds?${stateQuery("A")}`, { waitUntil: "load" });
  const v = await waitReady(page);
  for (const [name, label, wait] of [
    ["A-drift-0s", "A · 0 s", 0],
    // shoot() settles LIVE_SETTLE_MS before each capture, so the two frames stay 10 s apart.
    ["A-drift-10s", "A · +10 s", 10_000 - LIVE_SETTLE_MS],
  ] as const) {
    await page.waitForTimeout(wait);
    await shoot(page, { name, id: "A-drift", preset: "A", label, group: "A drift (10 s apart)", w: REF_SIZE.w, h: REF_SIZE.h, dpr: REF_SIZE.dpr, tier: v.tier, ref: false }, REF_SIZE, v.tier);
  }
  await page.close();
}

// ─── metrics.json ────────────────────────────────────────────────────────────────────────────────────────────────

const mean = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x !== null && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const meanOf = (shot: string, key: keyof CropMetrics, band: boolean) =>
  mean(cropEntries.filter((e) => e.shot === shot && (e.crop === "band") === band).map((e) => e[key] as number | null));
const summary = shots
  .filter((s) => cropFiles.has(s.name))
  .map((s) => ({
    shot: s.name,
    state: s.id,
    tier: s.tier,
    cloudScale: s.scale,
    // Over the six grid crops; the band is separate (its own lattice, edgeWidth and bodyStd, and its streak).
    lattice: meanOf(s.name, "lattice", false),
    edgeWidth: meanOf(s.name, "edgeWidth", false),
    bodyStd: meanOf(s.name, "bodyStd", false),
    bandLattice: meanOf(s.name, "lattice", true),
    bandEdgeWidth: meanOf(s.name, "edgeWidth", true),
    bandBodyStd: meanOf(s.name, "bodyStd", true),
    bandStreak: meanOf(s.name, "streak", true),
    ...(s.ref ? { accumConfirmed: s.accumConfirmed } : {}),
  }));
// T13: every shot (desktop and mobile), the whole frame.
const frames = shots.map((s) => ({
  shot: s.name,
  state: s.id,
  tier: s.tier,
  viewport: { width: s.w, height: s.h, dpr: s.dpr },
  cloudScale: s.scale,
  ...ratioEntries.get(s.name),
}));
const metricsFile = `${OUT}/metrics.json`;
fs.writeFileSync(
  metricsFile,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      baseUrl: BASE,
      note: [
        "Image metrics of the 100% crops, for comparing runs of lab:shots. They are not pass/fail gates.",
        "lattice: the crop box-resampled onto the cloud target's texel grid (cloudScale; texel k covers device px [k/scale, (k+1)/scale),",
        "  then the mean |[[1,-1],[-1,1]]| response of Rec.709 luma over 2×2 windows whose four texels all have HSV saturation < 0.35.",
        "  A 2×2 checkerboard of amplitude A on the texel grid reads 4A. latticeQuads: windows counted.",
        "edgeWidth: median 10–90% rise width (CSS px) of the strongest 1% of Sobel edges, each profiled ±12 device px along its gradient.",
        "  Wider is softer. Within 1% from about 2 to 5 CSS px of width at DPR 2; the window cuts wider edges (reads −7% at 7.7 CSS px).",
        "  edgeSamples: profiles counted.",
        "bodyStd: median standard deviation of luma over 41×41-px boxes whose mean saturation is < 0.2 (cloud bodies). bodyBoxes: boxes counted.",
        "streak (band only): Σ(dL/dy)² / Σ(dL/dx)² of the band's Sobel gradients. Above 1: horizontal streaks or banding. null when undefined.",
        "summary[]: the 1440×900 shots; means over the six grid crops, band* the horizon band's own values.",
        "T13, frames[]: one entry per shot, the whole frame (lab-refs computes the same names on photos brought to the lab's px/deg):",
        "frameEdgeWidth, frameBodyStd: T9's edgeWidth (in device px) and bodyStd over the sky above the horizon.",
        "sunRatio: median linear luminance 4–6° from the sun over that 30–40° from it (85–95° where the frame holds it: sunFarDeg",
        "  says which), rings cut at the horizon. sunPx: the sun's device px, from the state's sun and camera.",
        "baseTop (daytime states): per connected cloud region of ≥ 2000 px, the mean luminance of its lowest fifth of rows",
        "  over its highest fifth; the median over regions (baseTopRegions). Under 1: darker bases.",
        "lumSpread (daytime states): (p95 − p5) / p99 of the cloud px's linear luminance. cloudPixels: how many counted.",
        "horizonCalm: the streak metric on the 4° above the horizon.",
        "  Cloud = not sky (HSV saturation < 0.3 or hue outside 190–250°), above the horizon, outside 1.5° of the sun.",
        "  Luminance is linear (sRGB decoded), so the four ratios don't move with exposure. B is not a daytime state: its dusk",
        "  sky is neither blue nor grey, so baseTop and lumSpread are null there.",
      ].join("\n"),
      crops: cropEntries,
      summary,
      frames,
    },
    null,
    2,
  )}\n`,
);
const col = (x: number | null | undefined, w: number, d: number) => (x === null || x === undefined ? "n/a".padStart(w) : x.toFixed(d).padStart(w));
console.log(`\n${"shot".padEnd(26)}${"scale".padStart(6)}${"lattice".padStart(9)}${"edge px".padStart(9)}${"bodyStd".padStart(9)}${"streak".padStart(8)}${"sunRatio".padStart(9)}${"baseTop".padStart(8)}${"lumSprd".padStart(8)}${"hzCalm".padStart(8)}`);
const byName = new Map(summary.map((s) => [s.shot, s]));
for (const f of frames) {
  const s = byName.get(f.shot);
  console.log(
    `${f.shot.padEnd(26)}${f.cloudScale.toFixed(2).padStart(6)}${col(s?.lattice, 9, 5)}${col(s?.edgeWidth, 9, 2)}${col(s?.bodyStd, 9, 4)}${col(s?.bandStreak, 8, 2)}${col(f.sunRatio, 9, 3)}${col(f.baseTop, 8, 3)}${col(f.lumSpread, 8, 3)}${col(f.horizonCalm, 8, 2)}`,
  );
}
console.log(metricsFile);

// ─── Contact sheets: HTML beside the PNGs, screenshotted by Playwright at 1:1 ────────────────────────────────────

const image = (file: string, cls = "") => `<img class="${cls}" src="${file.slice(OUT.length + 1)}">`;
/** A 1440×900 DPR 2 frame in device px, and the width of the six grid crops side by side. */
const FRAME_W = REF_SIZE.w * REF_SIZE.dpr;
const CROPS_W = 6 * CROP_SIZE;
/** The rule between the two crops of a pair, and between the two bands. */
const PAIR_RULE = 6;
/** Named colours only: there is no hex in this project's code. */
const SHEET_CSS =
  "body{margin:0;background:black;color:silver;padding:12px;font:12px monospace}" +
  "h2{margin:14px 0 6px;font-size:12px;font-weight:400;color:white}" +
  ".grid{display:grid;gap:6px}figure{margin:0}img{display:block}figcaption{padding:3px 0 6px;color:gray}" +
  ".row{margin:0 0 16px}.lab{padding:0 0 4px;color:white}" +
  `.crops{display:grid;grid-template-columns:repeat(6,${CROP_SIZE}px)}` +
  `.crops img,.pair img{width:${CROP_SIZE}px;height:${CROP_SIZE}px;image-rendering:pixelated}` +
  `.band img{width:${FRAME_W}px;height:${BAND_SIZE}px;image-rendering:pixelated}` +
  // The pair sheets: a rule between the two members of a pair, a wide gutter between pairs.
  `.pairs{display:grid;grid-template-columns:repeat(3,${2 * CROP_SIZE + PAIR_RULE}px);gap:40px}` +
  `.pair{display:grid;grid-template-columns:${CROP_SIZE}px ${PAIR_RULE}px ${CROP_SIZE}px}.pair i,.rule{display:block;background:gray}` +
  `.pair i{width:${PAIR_RULE}px}.rule{height:${PAIR_RULE}px;margin:8px 0}`;

/** The crop sheets are thousands of px wide, so their headings are read zoomed out. */
const BIG = ".lab,h2{font-size:24px}.lab{padding:6px 0 8px}h2{margin:0 0 12px;line-height:1.35}";

/** Screenshots html (whose images sit beside it in OUT) at device scale 1: 100% crops stay 100%. */
const shootHtml = async (html: string, out: string, width: number) => {
  const tmp = `${OUT}/.${out.slice(OUT.length + 1)}.html`;
  fs.writeFileSync(tmp, html);
  const page = await browser.newPage({ viewport: { width, height: 800 }, deviceScaleFactor: 1 });
  try {
    await page.goto(pathToFileURL(tmp).href, { waitUntil: "load" });
    await page.waitForTimeout(300);
    await page.screenshot({ path: out, fullPage: true });
  } finally {
    await page.close();
    fs.rmSync(tmp, { force: true });
  }
  console.log(out);
};

/** How a sheet's heading describes a reference render. */
const refLabel = (s: Shot) =>
  s.accumConfirmed === false
    ? "NOT a converged reference (the mean timed out, or the renderer predates T10)"
    : `scale 1 · no reprojection · mean of ${REF_ACCUM} frames`;

// crops.png: one row per 1440×900 shot: the six grid crops side by side, the horizon band under them.
const cropped = shots.filter((s) => cropFiles.has(s.name));
if (cropped.length) {
  const W = CROPS_W + 24;
  // Chromium's screenshot limit is 16384 px. A row is its crops, the band, a heading and a margin; keep the page
  // under 16,000.
  const PER_PAGE = Math.max(1, Math.floor(16_000 / (CROP_SIZE + BAND_SIZE + 60 + 16)));
  if (cropped.length > PER_PAGE) console.warn(`[lab] ${cropped.length} cropped shots: crops.png comes in ${Math.ceil(cropped.length / PER_PAGE)} sheets of ${PER_PAGE} rows`);
  const pages = Math.max(1, Math.ceil(cropped.length / PER_PAGE));
  for (let p = 0; p < pages; p++) {
    const rows = cropped.slice(p * PER_PAGE, (p + 1) * PER_PAGE);
    const html =
      `<!doctype html><meta charset="utf-8"><style>${SHEET_CSS}${BIG}</style>` +
      `<h2>100% crops · 1440×900 DPR 2 · one row per shot: g0 g1 g2 (centres 25% down), g3 g4 g5 (55% down), then the ${BAND_SIZE} device px above the horizon${pages > 1 ? ` · sheet ${p + 1}/${pages}` : ""}</h2>` +
      rows
        .map(
          (s) =>
            `<section class="row"><div class="lab">${s.name} · cloud scale ${s.scale.toFixed(2)}${s.ref ? ` · every pixel marched · ${refLabel(s)}` : ""}</div>` +
            `<div class="crops">${[...cropFiles.get(s.name)!.keys()].filter((k) => k !== "band").map((k) => image(cropFiles.get(s.name)!.get(k)!)).join("")}</div>` +
            `<div class="band">${image(cropFiles.get(s.name)!.get("band")!)}</div></section>`,
        )
        .join("");
    await shootHtml(html, `${OUT}/${p ? `crops-${p + 1}.png` : "crops.png"}`, W);
  }
}

/**
 * pair-<name>.png: each crop of `live` (left) beside the same crop of `other` (right), the two bands under them.
 * Skipped, with a line on the console, when the run lacks either shot at 1440×900.
 */
const pairSheet = async (name: string, liveName: string, otherName: string, what: string) => {
  const live = cropFiles.get(liveName);
  const other = cropFiles.get(otherName);
  if (!live || !other) {
    console.log(`pair-${name}.png skipped: the run has no ${liveName} and ${otherName} at 1440×900`);
    return;
  }
  const liveShot = shots.find((s) => s.name === liveName)!;
  const otherShot = shots.find((s) => s.name === otherName)!;
  const html =
    `<!doctype html><meta charset="utf-8"><style>${SHEET_CSS}${BIG}</style>` +
    `<h2>pair ${what} · 1440×900 DPR 2 · each crop of ${liveName} (left) beside the same crop of ${otherName} (right) · ${liveName}: cloud scale ${liveShot.scale.toFixed(2)} · ${otherName}: ${refLabel(otherShot)}</h2>` +
    `<div class="pairs">${[...live.keys()].filter((k) => k !== "band").map((k) => `<div class="pair">${image(live.get(k)!)}<i></i>${image(other.get(k)!)}</div>`).join("")}</div>` +
    `<div class="band">${image(live.get("band")!)}</div><i class="rule"></i><div class="band">${image(other.get("band")!)}</div>`;
  await shootHtml(html, `${OUT}/pair-${name}.png`, 3 * (2 * CROP_SIZE + PAIR_RULE) + 2 * 40 + 24);
};
await pairSheet("A", `A-${REF_TIER}-${REF_SIZE.name}`, `A-ref-${REF_TIER}-${REF_SIZE.name}`, "A");

/**
 * A ground-truth pair (T17) is at DPR 1, the ground truth's scale (lab:gt, 1440×900): the live shot's 600-px crops
 * box-filtered to 300, beside the same crops of the ground truth, and the two 150-px bands under them. The pair
 * sheet's rules at that scale, after SHEET_CSS: both grids, the row of pairs and each pair.
 */
const GT_CELL = CROP_SIZE / REF_SIZE.dpr;
const GT_BAND = BAND_SIZE / REF_SIZE.dpr;
const GT_CSS =
  SHEET_CSS +
  `.pairs{grid-template-columns:repeat(3,${2 * GT_CELL + PAIR_RULE}px)}` +
  `.pair{grid-template-columns:${GT_CELL}px ${PAIR_RULE}px ${GT_CELL}px}.pair img{width:${GT_CELL}px;height:${GT_CELL}px}` +
  `.band img{width:${GT_VIEWPORT.width}px;height:${GT_BAND}px}`;
/** An image inline in a sheet's HTML: a pair's crops are made here and have no file of their own. */
const inline = (img: Raster) => `<img src="data:image/png;base64,${encodePng(img).toString("base64")}">`;

/**
 * pair-<id>-gt.png: each crop of the live high-tier shot, box-filtered from DPR 2 to DPR 1 (left), beside the same
 * crop of lab:gt's ground truth of the current model (right), the two bands under them. The ground truth is the newest
 * file in GT_DIR whose hash is the working tree's sources' (lab-model.mts); without one the sheet is skipped and the
 * line says why. The live crops start on even device px, so the 2×2 box is exact.
 */
const gtPairSheet = async (id: ReviewId) => {
  const liveName = `${id}-${REF_TIER}-${REF_SIZE.name}`;
  const live = cropFiles.get(liveName);
  if (!live) {
    console.log(`pair-${id}-gt.png skipped: the run has no ${liveName} at 1440×900`);
    return;
  }
  const { hash8 } = modelHash(gtPath(id));
  const { match, stale } = findGroundTruth(process.env.GT_DIR ?? GT_DIR, id, hash8);
  if (!match) {
    console.log(
      `pair-${id}-gt.png skipped: no ground truth of ${id} is the current model (${hash8})${stale ? `; the newest is ${stale.name}, another model's` : ""}. Render it: LAB_URL=${BASE} pnpm lab:gt ${id}`,
    );
    return;
  }
  const gt = decodePng(fs.readFileSync(match.png));
  if (gt.width !== GT_VIEWPORT.width || gt.height !== GT_VIEWPORT.height) {
    console.log(`pair-${id}-gt.png skipped: ${match.png} is ${gt.width}×${gt.height}, not ${GT_VIEWPORT.width}×${GT_VIEWPORT.height}`);
    return;
  }
  const liveShot = shots.find((s) => s.name === liveName)!;
  const sidecar = match.sidecar!;
  const gtRects = new Map(cropRects(gt.width, gt.height, GT_CELL, GT_BAND).map((r) => [r.name, r]));
  const gtCrop = (name: string): Raster => {
    const r = gtRects.get(name)!;
    return crop(gt, r.x, r.y, r.w, r.h);
  };
  const liveCrop = (name: string): Raster => boxResample(decodePng(fs.readFileSync(live.get(name)!)), 1 / REF_SIZE.dpr);
  for (const k of live.keys()) {
    const r = gtRects.get(k);
    const mine = liveCrop(k);
    if (!r || mine.width !== r.w || mine.height !== r.h) throw new Error(`[lab] pair-${id}-gt: the live crop ${k} is ${mine.width}×${mine.height} at DPR 1, the ground truth's ${r?.w}×${r?.h}`);
  }
  const html =
    `<!doctype html><meta charset="utf-8"><style>${GT_CSS}${BIG}</style>` +
    `<h2>pair ${id} (gt=1) · DPR 1 · each crop of ${liveName}, box-filtered to DPR 1 (left), beside the same crop of the ground truth ${match.name} (right) · ${liveName}: cloud scale ${liveShot.scale.toFixed(2)} · ground truth: a mean of ${sidecar.frames} sweeps, model ${hash8}, rendered ${sidecar.generatedAt.slice(0, 10)}</h2>` +
    `<div class="pairs">${[...live.keys()].filter((k) => k !== "band").map((k) => `<div class="pair">${inline(liveCrop(k))}<i></i>${inline(gtCrop(k))}</div>`).join("")}</div>` +
    `<div class="band">${inline(liveCrop("band"))}</div><i class="rule"></i><div class="band">${inline(gtCrop("band"))}</div>`;
  await shootHtml(html, `${OUT}/pair-${id}-gt.png`, 3 * (2 * GT_CELL + PAIR_RULE) + 2 * 40 + 24);
  console.log(`pair-${id}-gt.png: beside ${match.png}`);
};
// T17: every named ground-truth pair, from lab:gt's file of the current model.
for (const id of pairs) await gtPairSheet(id);

// sheet.png: every group as a labelled grid of the shots (and masked.png, the same grid of the masked shots).
const section = (title: string, cells: Shot[], cols: number, width: number, file: (s: Shot) => string) =>
  cells.length
    ? `<h2>${title}</h2><div class="grid" style="grid-template-columns:repeat(${cols},${width}px)">${cells
        .map((s) => `<figure>${image(file(s))}<figcaption>${s.label} · ${s.tier}</figcaption></figure>`)
        .join("")}</div>`
    : "";
const rows = (xs: Shot[]) => [...new Set(xs.map((s) => s.id))].join(" ");
const desktop = shots.filter((s) => s.group === "1440x900" && !s.ref);
const mobile = shots.filter((s) => s.group === "375x812");
const refs = shots.filter((s) => s.ref);
const drift = shots.filter((s) => s.group.startsWith("A drift"));
const unconfirmed = (xs: Shot[]) => xs.some((s) => !s.accumConfirmed);
const SHEET_W = 3 * 460 + 12 * 6 + 24;
const sections = (file: (s: Shot) => string, masked: boolean) =>
  (masked ? "<h2>masked shots · the home page's landscape (SkyFallbackBand, --ink) with its foot on the lab's horizon, at the band's real height · an approximation: the home page places the band at the viewport's foot</h2>" : "") +
  section(`1440×900 DPR 2 — rows ${rows(desktop)}, columns high medium low`, desktop, 3, 460, file) +
  section(`375×812 DPR 3 — rows ${rows(mobile)}, columns high medium low`, mobile, 3, 150, file) +
  section(
    `reference renders — 1440×900 DPR 2, high tier, scale 1, no reprojection, a ${REF_ACCUM}-frame mean${unconfirmed(refs) ? " — NOT in effect: the renderer predates T10, so these are ordinary renders of A and C" : ""}`,
    refs,
    2,
    700,
    file,
  ) +
  section("A drift (10 s apart)", drift, 2, 560, file);
await shootHtml(
  `<!doctype html><meta charset="utf-8"><style>${SHEET_CSS}.grid img{width:100%}</style>` + sections((s) => s.file, false),
  `${OUT}/sheet.png`,
  SHEET_W,
);
await shootHtml(
  `<!doctype html><meta charset="utf-8"><style>${SHEET_CSS}.grid img{width:100%}</style>` + sections((s) => s.masked, true),
  `${OUT}/masked.png`,
  SHEET_W,
);

const notRefs = shots.filter((s) => s.ref && !s.accumConfirmed).map((s) => s.name);
console.log(
  `${OUT} — ${shots.length} shots (${shots.length} masked), ${cropEntries.length} crops${notRefs.length ? `; ${notRefs.join(", ")}: NOT converged references (the mean timed out, or scale, reproject and accum have no effect before T10)` : ""}`,
);
await browser.close();
