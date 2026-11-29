/**
 * The cloud model's hash, and what is keyed by it (T17): the review states' URLs and the ground truths on disk.
 * Pure and Node-only (no browser, no LAB_URL), so the unit tests import it: tests/unit/vol-lab-tools.test.ts.
 *
 * A ground truth (gt=1, T12) takes 35 minutes to 1 h 43 min at 1440×900 DPR 1, so it is rendered once per model and
 * kept: <GT_DIR>/<state>-<hash8>.png with a JSON sidecar. The hash is SHA-256 over the GLSL module sources
 * (src/components/sky/volumetric/*.glsl.ts, in name order) and noise-gpu.ts, each as its path, a NUL, its bytes and a
 * NUL, then the lab URL (the path and the whole query) the state is rendered at. Edit a module and every ground truth
 * is keyed anew: lab:gt renders it again, and lab:shots stops pairing the live render with the old one.
 *
 * The hash is the task's list and nothing more. It does not see the weather-map generator (weather-map.ts), the noise
 * recipes (src/lib/sky/volumetric/noise/*.ts), scene.ts, types.ts (GEOMETRY, TIERS) or the GT passes in targets.ts,
 * each of which also shapes a ground truth. After a change in one of those, delete the ground truths, or add the file
 * to modelSourcePaths.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { GLSL_CONTRACT, LAB_PRESETS, type LabState, type QualityTier } from "../../src/components/sky/volumetric/types";
import { gtState, presetState, serialiseLabState } from "../../src/lib/sky/volumetric/lab-state";
import { sceneFor } from "../../src/lib/sky/volumetric/scene";

/** The repo root: the probes run from it as pnpm scripts and write .shots relative to it. */
export const ROOT = path.resolve(import.meta.dirname, "../..");
export const LAB_PATH = "/lab/clouds";

// ─── The review states ────────────────────────────────────────────────────────────────────────────────────────────

/** BRIEF §7's three states, and A-away (T9): A with its camera turned 180° from the sun. */
export type ReviewId = "A" | "A-away" | "B" | "C";
export const REVIEW_IDS: readonly ReviewId[] = ["A", "A-away", "B", "C"];
type Preset = keyof typeof LAB_PRESETS;
const PRESET_OF: Record<ReviewId, Preset> = { A: "A", "A-away": "A", B: "B", C: "C" };
/** A-away's camera bearing: the sun's bearing for A (sceneFor) plus 180°. */
export const AWAY_AZ = Number(((sceneFor(presetState("A")).sun.azDeg + 180) % 360).toFixed(2));

/** The lab state of a review state: its preset over the defaults, then `extra`. */
export const reviewState = (id: ReviewId, extra: Partial<LabState> = {}): LabState => ({
  ...presetState(PRESET_OF[id]),
  ...(id === "A-away" ? { view: AWAY_AZ } : {}),
  ...extra,
});

// ─── The model hash ───────────────────────────────────────────────────────────────────────────────────────────────

const VOL = "src/components/sky/volumetric";

/**
 * The files the model hash covers, relative to the repo root and in name order: the GLSL modules the shaders are
 * assembled from (GLSL_CONTRACT; T18 merge: T15's debug-views.glsl.ts is a debug readout, not part of the model).
 */
export function modelSourcePaths(root = ROOT): string[] {
  const contract = new Set(Object.values(GLSL_CONTRACT).map((c) => c.file));
  const modules = fs
    .readdirSync(path.join(root, VOL))
    .filter((f) => f.endsWith(".glsl.ts") && contract.has(`${VOL}/${f}`))
    .sort()
    .map((f) => `${VOL}/${f}`);
  return [...modules, `${VOL}/noise-gpu.ts`];
}

export type ModelHash = { hash: string; hash8: string; sources: { file: string; sha256: string }[] };

/**
 * SHA-256 of `sources` (each: path, NUL, bytes, NUL) and then `url`, when given. The same sources in another order,
 * one byte changed, or another URL, give another hash.
 */
export function hashModel(sources: readonly { file: string; bytes: Uint8Array }[], url?: string): ModelHash {
  const whole = createHash("sha256");
  const files = sources.map(({ file, bytes }) => {
    whole.update(file);
    whole.update("\0");
    whole.update(bytes);
    whole.update("\0");
    return { file, sha256: createHash("sha256").update(bytes).digest("hex") };
  });
  if (url !== undefined) whole.update(url);
  const hash = whole.digest("hex");
  return { hash, hash8: hash.slice(0, 8), sources: files };
}

/** The model hash of the working tree's sources, with a lab URL (`gtPath(id)`) or of the sources alone. */
export function modelHash(url?: string, root = ROOT): ModelHash {
  const sources = modelSourcePaths(root).map((file) => ({ file, bytes: new Uint8Array(fs.readFileSync(path.join(root, file))) }));
  return hashModel(sources, url);
}

// ─── Ground truths on disk ───────────────────────────────────────────────────────────────────────────────────────

/** Where lab:gt writes, relative to the working directory (the repo root). GT_DIR moves it. */
export const GT_DIR = ".shots/volumetric-lab/gt";
/** A ground truth is rendered at DPR 1, 1440×900 CSS px (T12: a DPR 2 one is ~4× the time). */
export const GT_VIEWPORT = { width: 1440, height: 900, dpr: 1 } as const;
export const GT_TIER: QualityTier = "high";

/** gt=1 as parseLabState resolves it: scale 1, reproject 0, the single output and accum GT_MIN_ACCUM. */
export const gtStateOf = (id: ReviewId): LabState => gtState(reviewState(id, { tier: GT_TIER, gt: 1 }));
/** The lab URL a ground truth is rendered at: the state URL the model hash is keyed by. */
export const gtPath = (id: ReviewId): string => `${LAB_PATH}?${serialiseLabState(gtStateOf(id))}`;
/** `<state>-<hash8>`: the name of a ground truth's PNG and of its sidecar (`.json`). */
export const gtName = (id: ReviewId, hash8: string): string => `${id}-${hash8}`;

export type GtSidecar = {
  state: ReviewId;
  hash: string;
  hash8: string;
  /** Sweeps folded into the mean: the state's accum. */
  frames: number;
  /** Wall time from the page's load to the finished mean (ms). */
  timeMs: number;
  generatedAt: string;
  url: string;
  viewport: { width: number; height: number; dpr: number };
  tier: QualityTier;
  /** The frames the renderer drew in all, and the last sweep's wall time (ms). */
  renderedFrames: number;
  sweepMs: number | null;
  /** The sources the hash was taken over. */
  sources: { file: string; sha256: string }[];
};

export type GroundTruth = {
  state: ReviewId;
  hash8: string;
  /** `<state>-<hash8>`, without an extension. */
  name: string;
  png: string;
  json: string;
  mtimeMs: number;
  sidecar: GtSidecar | null;
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Whether a parsed sidecar has every field of a GtSidecar, with the right type: lab-shots puts some of them in HTML. */
export const isSidecar = (j: unknown): j is GtSidecar => {
  if (!isRecord(j)) return false;
  const { viewport, sources } = j;
  return (
    typeof j.state === "string" &&
    typeof j.hash === "string" &&
    typeof j.hash8 === "string" &&
    isNum(j.frames) &&
    isNum(j.timeMs) &&
    typeof j.generatedAt === "string" &&
    typeof j.url === "string" &&
    isRecord(viewport) &&
    isNum(viewport.width) &&
    isNum(viewport.height) &&
    isNum(viewport.dpr) &&
    j.tier === GT_TIER &&
    isNum(j.renderedFrames) &&
    (j.sweepMs === null || isNum(j.sweepMs)) &&
    Array.isArray(sources) &&
    sources.every((s) => isRecord(s) && typeof s.file === "string" && typeof s.sha256 === "string")
  );
};

/** The sidecar next to a ground truth, or null when it is missing, unreadable or not shaped like one. */
export const readSidecar = (file: string): GtSidecar | null => {
  try {
    const j: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    return isSidecar(j) ? j : null;
  } catch {
    return null;
  }
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every ground truth of `id` in `dir`, newest first (by the PNG's modification time). */
export function groundTruths(dir: string, id: ReviewId): GroundTruth[] {
  if (!fs.existsSync(dir)) return [];
  const re = new RegExp(`^${escapeRe(id)}-([0-9a-f]{8})\\.png$`);
  const out: GroundTruth[] = [];
  for (const f of fs.readdirSync(dir)) {
    const m = re.exec(f);
    if (!m) continue;
    const png = path.join(dir, f);
    const st = fs.statSync(png);
    if (!st.isFile()) continue;
    const json = png.replace(/\.png$/, ".json");
    out.push({ state: id, hash8: m[1]!, name: f.slice(0, -4), png, json, mtimeMs: st.mtimeMs, sidecar: readSidecar(json) });
  }
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/** The PNG and a sidecar that names the model of its own file name: what a finished render leaves behind. */
export const isComplete = (g: GroundTruth): boolean => g.sidecar !== null && g.sidecar.hash8 === g.hash8 && g.sidecar.state === g.state;

/**
 * The newest ground truth of `id` in `dir` that was rendered by the model `hash8` (`match`), and the newest one of any
 * other model (`stale`): the one lab:shots must not pair with the current sources, but which is worth naming.
 */
export function findGroundTruth(dir: string, id: ReviewId, hash8: string): { match: GroundTruth | null; stale: GroundTruth | null } {
  const all = groundTruths(dir, id);
  return {
    match: all.find((g) => g.hash8 === hash8 && isComplete(g)) ?? null,
    stale: all.find((g) => g.hash8 !== hash8) ?? null,
  };
}
