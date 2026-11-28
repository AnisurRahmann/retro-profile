/**
 * The ground-truth runner (T17): renders gt=1 (T12's brute-force reference) for the states you name (default A, A-away,
 * B, C), one at a time at DPR 1, 1440×900 CSS px, and keeps each one keyed by the model's hash (lab-model.mts):
 * <GT_DIR>/<state>-<hash8>.png with a JSON sidecar (frames, time taken, hash). A state whose output with the current
 * hash already exists is skipped, so the hours are spent once per model.
 *
 * It waits for window.__vol.accumReady for as long as that takes: there is no overall timeout (on an M2, A is 1 h 43 min
 * and C 35 min; T12's hand-off). Every 30 s it prints the renderer's own progress (window.__vol.gt: the sweeps folded,
 * the current sweep's progress, the last sweep's time). A lost GPU context ends the run with an error: B's ground truth
 * loses it on macOS every time (T12), and a mean must never be written from the blank sweeps that follow one.
 * lab:shots pairs its -gt states with these files instead of rendering its own.
 *
 * Needs a dev or test build running: LAB_URL is required, and there is no default port.
 * Usage: LAB_URL=http://localhost:<port> pnpm lab:gt [A A-away B C …] [--keep-going]   (default: all four)
 *   --keep-going   after a lost context, go on with the next state on a fresh page (a fresh context). Still exits 1.
 *   GT_DIR=<dir>   another output folder.
 *
 * The page's own chrome (the controls pill, Next's dev indicator) is hidden for the capture (lab-page.mts).
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Page } from "@playwright/test";
import { GT_MIN_ACCUM } from "../../src/lib/sky/volumetric/lab-state";
import { decodePng } from "./lab-image.mjs";
import {
  findGroundTruth,
  GT_DIR,
  GT_TIER,
  GT_VIEWPORT,
  gtName,
  gtPath,
  modelHash,
  REVIEW_IDS,
  type GtSidecar,
  type ModelHash,
  type ReviewId,
} from "./lab-model.mjs";
import { fmtDuration, openLabBrowser, shootCanvas, waitReady, type VolHook } from "./lab-page.mjs";
import { labUrl } from "./lab-url.mjs";

/** How often the runner prints the renderer's progress. */
export const PROGRESS_EVERY_MS = 30_000;
const POLL_MS = 1000;
/** One probe of the page must answer within this, or it counts as a stall. */
const PROBE_TIMEOUT_MS = 60_000;
/** This many stalls in a row (so many minutes of a page that does not answer) end the state with an error. */
const MAX_STALLS = 5;

export type GtProgress = {
  /** Sweeps folded into the mean so far, and how many the mean takes (the state's accum). */
  sweeps: number;
  accum: number;
  /** The sweep in progress, 0..1; null before the renderer reports one. */
  progress: number | null;
  /** The last finished sweep's wall time (ms): window.__vol.gt.sweepMs. It swings with the tile batch's size. */
  sweepMs: number | null;
  /**
   * The mean wall time of the sweeps after the first, which the time left is estimated from. The first ramps the tile
   * batch up and is no guide; with one sweep done it is that sweep's time.
   */
  meanSweepMs: number | null;
  /** The frames the renderer has drawn. */
  frames: number;
  tilesPerFrame: number | null;
  /** Wall time since the page was loaded. */
  elapsedMs: number;
};

export type GtResult = {
  /** Sweeps folded into the mean: the state's accum. */
  frames: number;
  accum: number;
  /** Wall time from the page's load to the finished mean. */
  timeMs: number;
  /** The frames the renderer drew in all, and the last sweep's wall time. */
  renderedFrames: number;
  sweepMs: number | null;
  tilesPerFrame: number | null;
};

/** The WebGL context was lost (the canvas fired webglcontextlost, or gl.isContextLost()): the GPU gave up a command buffer. */
export class GtContextLost extends Error {
  readonly progress: GtProgress;
  constructor(progress: GtProgress) {
    super(
      `WebGL context lost after ${fmtDuration(progress.elapsedMs)}, at sweep ${progress.sweeps}/${progress.accum}` +
        (progress.progress === null ? "" : ` (${Math.round(progress.progress * 100)}% through the next)`),
    );
    this.name = "GtContextLost";
    this.progress = progress;
  }
}

type Probe = {
  error: string | null;
  lost: boolean;
  accumReady: boolean;
  frames: number;
  accum: number;
  gt: { sweeps: number; sweepMs: number; frames: number; tilesPerFrame: number; tile: number; progress?: number } | null;
};

type GtOptions = {
  onProgress?: (p: GtProgress) => void;
  progressEveryMs?: number;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Flags the canvas's context-lost event, which fires before the renderer could notice on its next frame. */
const markContextLost = (page: Page): Promise<void> =>
  page.evaluate(() => {
    document.querySelector("canvas[data-vol-canvas]")?.addEventListener("webglcontextlost", () => {
      (window as unknown as { __labContextLost?: boolean }).__labContextLost = true;
    });
  });

const probe = (page: Page): Promise<Probe> =>
  page.evaluate(() => {
    const v = (window as { __vol?: VolHook }).__vol;
    const canvas = document.querySelector("canvas[data-vol-canvas]") as HTMLCanvasElement | null;
    // The context the canvas already has: getContext hands it back whatever attributes are passed.
    const gl = canvas ? canvas.getContext("webgl2") : null;
    return {
      error: v ? v.error : null,
      lost: (window as unknown as { __labContextLost?: boolean }).__labContextLost === true || (gl !== null && gl.isContextLost()),
      accumReady: !!v && v.accumReady === true,
      frames: v ? v.frames : 0,
      accum: v ? v.state.accum : 0,
      gt: v && v.gt ? { ...v.gt } : null,
    };
  });

/**
 * A probe that gives up after PROBE_TIMEOUT_MS: a page whose main thread is stuck behind the GPU must not wait forever.
 * A probe that outlives its timeout is left a catch, so its late rejection (the page closing) is not an unhandled one.
 */
const probeWithin = async (page: Page): Promise<Probe> => {
  let timer: NodeJS.Timeout | undefined;
  const attempt = probe(page);
  attempt.catch(() => undefined);
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the page did not answer within ${PROBE_TIMEOUT_MS / 1000} s`)), PROBE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([attempt, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Loads `url`, waits for window.__vol.accumReady however long it takes, and shoots the canvas. Throws GtContextLost when
 * the GPU context is lost, and an Error for any other renderer error or a page that stops answering. `onProgress` is
 * called at the first probe and then about every `progressEveryMs`.
 */
export async function renderGroundTruth(page: Page, url: string, o: GtOptions = {}): Promise<{ png: Buffer; result: GtResult }> {
  const every = o.progressEveryMs ?? PROGRESS_EVERY_MS;
  const t0 = Date.now();
  await page.goto(url, { waitUntil: "load" });
  await markContextLost(page);
  const first = await waitReady(page, 5);
  // A renderer that isn't running the ground truth would say accumReady at once (it is always true when accum is 0),
  // and an ordinary frame would be kept as a reference.
  if (first.state.gt !== 1 || first.state.accum < GT_MIN_ACCUM || !first.gt) {
    throw new Error(`[lab:gt] the renderer is not running the ground truth (its state says gt=${first.state.gt}, accum=${first.state.accum}; window.__vol.gt is ${first.gt ? "set" : "unset"})`);
  }
  // When the first sweep was seen finished (ms since load), for the mean that leaves its ramp-up out.
  let firstDoneMs = -1;
  const progress = (p: Probe): GtProgress => {
    const elapsedMs = Date.now() - t0;
    const sweeps = p.gt?.sweeps ?? 0;
    const done = sweeps > 0 && p.gt ? p.gt.sweepMs : null;
    return {
      sweeps,
      accum: p.accum,
      progress: p.gt?.progress ?? null,
      // The renderer reports sweepMs 0 until the first sweep is done: not a measurement yet.
      sweepMs: done,
      meanSweepMs: sweeps > 1 && firstDoneMs > 0 ? (elapsedMs - firstDoneMs) / (sweeps - 1) : done,
      frames: p.frames,
      tilesPerFrame: p.gt?.tilesPerFrame ?? null,
      elapsedMs,
    };
  };

  let lastPrint = -Infinity;
  let stalls = 0;
  for (;;) {
    let p: Probe;
    try {
      p = await probeWithin(page);
    } catch (e) {
      // A page that does not answer is not a verdict yet: the GPU can hold its main thread for a moment.
      if (++stalls >= MAX_STALLS) throw new Error(`[lab:gt] the page stopped answering after ${fmtDuration(Date.now() - t0)}: ${message(e)}`);
      await sleep(POLL_MS);
      continue;
    }
    stalls = 0;
    if ((p.gt?.sweeps ?? 0) >= 1 && firstDoneMs < 0) firstDoneMs = Date.now() - t0;
    const g = progress(p);
    if (p.lost) throw new GtContextLost(g);
    if (p.error) throw new Error(`[lab:gt] ${p.error}`);
    if (p.accumReady) {
      const png = await shootCanvas(page);
      return { png, result: { frames: p.gt?.sweeps ?? g.sweeps, accum: p.accum, timeMs: Date.now() - t0, renderedFrames: p.frames, sweepMs: g.sweepMs, tilesPerFrame: g.tilesPerFrame } };
    }
    if (g.elapsedMs - lastPrint >= every) {
      lastPrint = g.elapsedMs;
      o.onProgress?.(g);
    }
    await sleep(POLL_MS);
  }
}

/** The renderer's progress as one line: what is done, how long a sweep takes, and what is left. */
export function fmtProgress(p: GtProgress): string {
  const left = Math.max(0, p.accum - p.sweeps - (p.progress ?? 0));
  const through = p.progress === null ? "" : `, ${Math.round(p.progress * 100)}% through the next`;
  // The estimate leaves the first sweep out (it ramps the tile batch up) and does not follow the last one's time,
  // which swings with the batch the renderer settled on.
  const eta = p.meanSweepMs === null ? "" : ` · about ${fmtDuration(left * p.meanSweepMs)} left`;
  const pace = p.meanSweepMs === null ? "first sweep" : `${(p.sweepMs! / 1000).toFixed(1)} s the last sweep, ${(p.meanSweepMs / 1000).toFixed(1)} s on average`;
  return `${fmtDuration(p.elapsedMs)} · sweep ${p.sweeps}/${p.accum}${through} · ${pace}${eta} · ${p.tilesPerFrame ?? "–"} tiles a frame · frame ${p.frames}`;
}

/** Writes a finished ground truth and its sidecar under their final names (a PNG without its sidecar is not a ground truth, so the PNG goes first). */
export function saveGroundTruth(dir: string, id: ReviewId, model: ModelHash, png: Buffer, result: GtResult, url: string, viewport: { width: number; height: number; dpr: number }): GtSidecar {
  const img = decodePng(png);
  if (img.width !== viewport.width || img.height !== viewport.height) {
    throw new Error(`[lab:gt] ${id}: the capture is ${img.width}×${img.height}, expected ${viewport.width}×${viewport.height}`);
  }
  const name = gtName(id, model.hash8);
  const file = `${path.join(dir, name)}.png`;
  const sidecarFile = `${path.join(dir, name)}.json`;
  const sidecar: GtSidecar = {
    state: id,
    hash: model.hash,
    hash8: model.hash8,
    frames: result.frames,
    timeMs: result.timeMs,
    generatedAt: new Date().toISOString(),
    url,
    viewport,
    tier: GT_TIER,
    renderedFrames: result.renderedFrames,
    sweepMs: result.sweepMs,
    sources: model.sources,
  };
  fs.writeFileSync(`${file}.tmp`, png);
  fs.writeFileSync(`${sidecarFile}.tmp`, `${JSON.stringify(sidecar, null, 2)}\n`);
  fs.renameSync(`${file}.tmp`, file);
  fs.renameSync(`${sidecarFile}.tmp`, sidecarFile);
  return sidecar;
}

// ─── The command ────────────────────────────────────────────────────────────────────────────────────────────────────

const usage = "Usage: LAB_URL=http://localhost:<port> pnpm lab:gt [A A-away B C …] [--keep-going]   (default: all four)";

async function main(): Promise<void> {
  const BASE = labUrl();
  const keepGoing = process.argv.includes("--keep-going");
  const wanted = process.argv.slice(2).filter((a) => a !== "--keep-going");
  const unknown = wanted.filter((a) => !(REVIEW_IDS as readonly string[]).includes(a));
  if (unknown.length) {
    console.error(`[lab] unknown state ${unknown.join(", ")}: choose from ${REVIEW_IDS.join(" ")}, or --keep-going. ${usage}`);
    process.exit(2);
  }
  const states = wanted.map((a) => a as ReviewId);
  const todo = states.length ? states : [...REVIEW_IDS];
  const dir = process.env.GT_DIR ?? GT_DIR;
  fs.mkdirSync(dir, { recursive: true });

  console.log(`Ground truths · ${BASE} · ${GT_VIEWPORT.width}×${GT_VIEWPORT.height} DPR ${GT_VIEWPORT.dpr} · high tier · a mean of ${GT_MIN_ACCUM} sweeps · into ${dir}`);
  console.log(`states ${todo.join(" ")}${keepGoing ? " · --keep-going" : ""}`);
  const browser = await openLabBrowser();
  const lost: ReviewId[] = [];
  try {
    for (const id of todo) {
      const url = gtPath(id);
      const model = modelHash(url);
      const found = findGroundTruth(dir, id, model.hash8);
      if (found.match) {
        console.log(`[lab:gt] ${id}: skip, ${found.match.png} already is the current model (${found.match.sidecar!.frames} frames, ${fmtDuration(found.match.sidecar!.timeMs)})`);
        continue;
      }
      if (found.stale) console.log(`[lab:gt] ${id}: the newest ground truth, ${found.stale.png}, is another model's (${found.stale.hash8}); the current model is ${model.hash8}`);
      const page = await browser.newPage({ viewport: { width: GT_VIEWPORT.width, height: GT_VIEWPORT.height }, deviceScaleFactor: GT_VIEWPORT.dpr });
      try {
        console.log(`[lab:gt] ${id}: rendering ${gtName(id, model.hash8)} · ${BASE}${url}`);
        const { png, result } = await renderGroundTruth(page, `${BASE}${url}`, { onProgress: (p) => console.log(`[lab:gt] ${id}: ${fmtProgress(p)}`) });
        const sidecar = saveGroundTruth(dir, id, model, png, result, url, GT_VIEWPORT);
        console.log(`[lab:gt] ${id}: ${dir}/${gtName(id, model.hash8)}.png · ${sidecar.frames} frames · ${fmtDuration(sidecar.timeMs)}`);
      } catch (e) {
        if (!(e instanceof GtContextLost)) throw e;
        // Nothing is written: a mean of blank sweeps is not a reference.
        console.error(`[lab:gt] ${id}: ${e.message}. No ground truth written.`);
        lost.push(id);
        if (!keepGoing) break;
      } finally {
        await page.close().catch(() => undefined);
      }
    }
  } finally {
    await browser.close();
  }
  if (lost.length) {
    console.error(
      `[lab:gt] ${lost.length} state(s) lost their GPU context: ${lost.join(", ")}. ` +
        (lost.includes("B") ? "B's ground truth loses it on macOS every time (T12's hand-off). " : "") +
        "Name the others to skip it, or pass --keep-going to go on and still exit with an error.",
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
