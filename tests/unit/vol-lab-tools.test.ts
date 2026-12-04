/**
 * The T17 probes' pure parts (scripts/probe/lab-model.mts, lab-transmittance.mts and the T17 additions to lab-image
 * and lab-metrics): the model hash, the ground truths keyed by it on disk, the transmittance view's decode, the angles
 * the seed sweep reads, the sweep's criteria, and the tier comparison's block means. The commands themselves
 * (lab-seeds, lab-gt, lab-tiers) need a browser and the lab; these pin the maths they stand on.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { GLSL_CONTRACT } from "../../src/components/sky/volumetric/types";
import { GT_MIN_ACCUM, parseLabState, presetState } from "../../src/lib/sky/volumetric/lab-state";
import { sceneFor } from "../../src/lib/sky/volumetric/scene";
import { boxReduce, meanAbsDiff, quantile, type Plane } from "../../scripts/probe/lab-image.mjs";
import { fmtProgress, GtContextLost, type GtProgress } from "../../scripts/probe/lab-gt.mjs";
import { BAND_SIZE, CROP_SIZE, cropRects } from "../../scripts/probe/lab-metrics.mjs";
import {
  findGroundTruth,
  GT_TIER,
  groundTruths,
  gtName,
  gtPath,
  hashModel,
  isComplete,
  isSidecar,
  modelHash,
  modelSourcePaths,
  REVIEW_IDS,
  reviewState,
  ROOT,
  type ReviewId,
} from "../../scripts/probe/lab-model.mjs";
import {
  angleDeg,
  EDGE_T,
  horizonRow,
  linearToShoulder,
  linearToSrgb,
  measureSunField,
  qualifies,
  rankSeeds,
  transmittanceByte,
  transmittanceOf,
  transmittancePlane,
  viewRayOf,
} from "../../scripts/probe/lab-transmittance.mjs";

const plane = (f: (x: number, y: number) => number, w = 720, h = 450): Plane => {
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = f(x, y);
  return { width: w, height: h, data };
};
const enc = new TextEncoder();

// ─── The model hash ─────────────────────────────────────────────────────────────────────────────────────────────────

describe("the model hash", () => {
  const sources = [
    { file: "a.glsl.ts", bytes: enc.encode("float a = 1.0;\n") },
    { file: "noise-gpu.ts", bytes: enc.encode("export {};\n") },
  ];

  it("is SHA-256 over each source's path, a NUL, its bytes and a NUL, then the URL, with a sha256 per file", () => {
    const manual = createHash("sha256");
    for (const s of sources) {
      manual.update(s.file);
      manual.update("\0");
      manual.update(s.bytes);
      manual.update("\0");
    }
    manual.update("/lab/clouds?gt=1");
    const h = hashModel(sources, "/lab/clouds?gt=1");
    expect(h.hash).toBe(manual.digest("hex"));
    expect(h.hash8).toBe(h.hash.slice(0, 8));
    expect(h.sources).toEqual([
      { file: "a.glsl.ts", sha256: createHash("sha256").update(sources[0]!.bytes).digest("hex") },
      { file: "noise-gpu.ts", sha256: createHash("sha256").update(sources[1]!.bytes).digest("hex") },
    ]);
  });

  it("changes with the order, with one byte, and with the URL", () => {
    const url = "/lab/clouds?t=11:00";
    const h = hashModel(sources, url).hash;
    expect(hashModel(sources, url).hash).toBe(h);
    expect(hashModel([...sources].reverse(), url).hash).not.toBe(h);
    expect(hashModel([sources[0]!, { file: sources[1]!.file, bytes: enc.encode("export {};\n ") }], url).hash).not.toBe(h);
    expect(hashModel(sources, "/lab/clouds?t=12:00").hash).not.toBe(h);
    expect(hashModel(sources).hash).not.toBe(h);
    expect(hashModel(sources).hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("covers every GLSL module of the contract, in name order, then noise-gpu.ts", () => {
    const paths = modelSourcePaths();
    expect(paths).toEqual([...Object.values(GLSL_CONTRACT).map((c) => c.file).sort(), "src/components/sky/volumetric/noise-gpu.ts"]);
    for (const p of paths) expect(fs.statSync(path.join(ROOT, p)).isFile(), p).toBe(true);
    expect(Object.values(GLSL_CONTRACT).map((c) => c.file).sort()).toEqual(paths.slice(0, -1));
  });

  it("reads the working tree, and the ground truth's URL is part of its hash", () => {
    const a = modelHash(gtPath("A"));
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toEqual(modelHash(gtPath("A")));
    expect(a.sources.map((s) => s.file)).toEqual(modelSourcePaths());
    for (const id of REVIEW_IDS) expect(modelHash(gtPath(id)).hash, id).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set(REVIEW_IDS.map((id) => modelHash(gtPath(id)).hash)).size).toBe(REVIEW_IDS.length);
    expect(modelHash().hash).not.toBe(a.hash);
  });
});

// ─── The review states and their ground truths ─────────────────────────────────────────────────────────────────────

const LAB_QUERY = "/lab/clouds?".length;

describe("the ground truths' URLs and names", () => {
  it("gtPath is a state the parser resolves to the ground truth: scale 1, no reprojection, the single output, 64 sweeps", () => {
    for (const id of REVIEW_IDS) {
      const p = gtPath(id);
      expect(p.startsWith("/lab/clouds?")).toBe(true);
      expect(parseLabState(p.slice(LAB_QUERY)), id).toMatchObject({ gt: 1, scale: 1, reproject: 0, out: "single", accum: GT_MIN_ACCUM, tier: GT_TIER, seed: reviewState(id).seed });
    }
    // M4 #297: A (and A-away) carry the seed lab:seeds chose; B and C keep seed 1.
    expect([gtPath("A"), gtPath("A-away"), gtPath("B"), gtPath("C")].map((p) => parseLabState(p.slice(LAB_QUERY)).seed)).toEqual([168, 168, 1, 1]);
  });

  it("each ground truth is its preset's: A-away is A turned 180° from the sun, B keeps its edge cell", () => {
    const of = (id: ReviewId) => parseLabState(gtPath(id).slice(LAB_QUERY));
    expect(reviewState("A")).toEqual(presetState("A"));
    expect(reviewState("A", { seed: 5 })).toEqual({ ...presetState("A"), seed: 5 });
    expect(reviewState("B")).toEqual(presetState("B"));
    expect(of("A")).toMatchObject({ type: "cumulus", cov: 0.38, cloudAtSun: "off", view: null });
    expect(of("B")).toMatchObject({ t: "16:45", cloudAtSun: "edge" });
    expect(of("C")).toMatchObject({ type: "stratus", cov: 0.95 });
    const sunAz = sceneFor(presetState("A")).sun.azDeg;
    expect(Math.abs((((of("A-away").view! - sunAz) % 360) + 360) % 360 - 180)).toBeLessThan(0.01);
    expect(of("A-away")).toMatchObject({ type: "cumulus", cov: 0.38 });
    expect(gtName("A-away", "0a1b2c3d")).toBe("A-away-0a1b2c3d");
  });
});

describe("ground truths on disk", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vol-lab-tools-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  /** A complete sidecar for a ground truth, `extra` overriding fields. */
  const sidecar = (state: string, hash8: string, extra: Record<string, unknown> = {}) => ({
    state,
    hash: hash8.padEnd(64, "0"),
    hash8,
    frames: 64,
    timeMs: 1,
    generatedAt: "2026-11-29T00:00:00.000Z",
    url: "/lab/clouds?gt=1",
    viewport: { width: 1440, height: 900, dpr: 1 },
    tier: "high",
    renderedFrames: 9,
    sweepMs: 0.5,
    sources: [{ file: "a.glsl.ts", sha256: "00" }],
    ...extra,
  });
  /** A "PNG" (the listing never decodes) aged by `age` s, with a sidecar when given. */
  const write = (name: string, ageS: number, json?: unknown) => {
    const png = path.join(dir, `${name}.png`);
    fs.writeFileSync(png, "not decoded");
    const t = (Date.now() - ageS * 1000) / 1000;
    fs.utimesSync(png, t, t);
    if (json !== undefined) fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(json));
  };
  write("A-11111111", 300, sidecar("A", "11111111"));
  write("A-22222222", 100, sidecar("A", "22222222"));
  write("A-away-11111111", 50);
  write("B-aaaaaaaa", 40);
  write("C-bbbbbbbb", 30, sidecar("C", "cccccccc"));
  write("A-33333333", 20);
  write("A-44444444", 15, sidecar("A", "44444444", { generatedAt: 20261129 }));
  write("notes.txt", 10);

  it("lists a state's own files only, newest first", () => {
    expect(groundTruths(path.join(dir, "missing"), "A")).toEqual([]);
    expect(groundTruths(dir, "A").map((g) => g.name)).toEqual(["A-44444444", "A-33333333", "A-22222222", "A-11111111"]);
    expect(groundTruths(dir, "A-away").map((g) => g.name)).toEqual(["A-away-11111111"]);
    expect(groundTruths(dir, "B").map((g) => g.hash8)).toEqual(["aaaaaaaa"]);
  });

  it("a ground truth is complete only with a whole sidecar that names its own model and state", () => {
    const [interrupted, typed, complete, old] = groundTruths(dir, "A");
    expect(isComplete(interrupted!)).toBe(false); // no sidecar
    expect(isComplete(typed!)).toBe(false); // a field that lab:shots puts in its HTML is not a string
    expect(typed!.sidecar).toBeNull();
    expect(isComplete(complete!)).toBe(true);
    expect(isComplete(old!)).toBe(true);
    expect(groundTruths(dir, "C").every((g) => !isComplete(g))).toBe(true); // the sidecar is another model's
    expect(isSidecar(sidecar("A", "11111111"))).toBe(true);
    expect(isSidecar(sidecar("A", "11111111", { sweepMs: null }))).toBe(true);
    for (const bad of [{ frames: "64" }, { viewport: { width: 1440 } }, { tier: "medium" }, { sources: [{ file: "a" }] }, { url: 7 }, { renderedFrames: NaN }]) {
      expect(isSidecar(sidecar("A", "11111111", bad)), JSON.stringify(bad)).toBe(false);
    }
  });

  it("finds the newest one of the current model, and names the newest of another", () => {
    // Newest first: A-44444444 (mistyped sidecar), A-33333333 (none), A-22222222, A-11111111.
    const hit = findGroundTruth(dir, "A", "22222222");
    expect(hit.match?.name).toBe("A-22222222");
    expect(hit.match?.png).toBe(path.join(dir, "A-22222222.png"));
    expect(hit.stale?.name).toBe("A-44444444");
    expect(findGroundTruth(dir, "A", "33333333")).toMatchObject({ match: null, stale: { name: "A-44444444" } }); // no sidecar
    expect(findGroundTruth(dir, "A", "44444444")).toMatchObject({ match: null, stale: { name: "A-33333333" } }); // mistyped sidecar
    expect(findGroundTruth(dir, "A", "11111111").match?.name).toBe("A-11111111"); // an old file of the current model still counts
    expect(findGroundTruth(dir, "B", "aaaaaaaa").match).toBeNull();
    expect(findGroundTruth(dir, "C", "bbbbbbbb").match).toBeNull();
    expect(findGroundTruth(dir, "A-away", "11111111").match).toBeNull();
    expect(findGroundTruth(dir, "A", "99999999")).toMatchObject({ match: null, stale: { name: "A-44444444" } });
    expect(findGroundTruth(path.join(dir, "missing"), "A", "22222222")).toEqual({ match: null, stale: null });
  });
});

// ─── The transmittance view's decode ────────────────────────────────────────────────────────────────────────────────

describe("the transmittance view's decode", () => {
  it("is displayColor backwards: the sRGB curve, then the shoulder", () => {
    expect(linearToSrgb(linearToShoulder(0.5))).toBeCloseTo(0.7354, 3);
    expect(linearToShoulder(0.5)).toBe(0.5);
    expect(linearToShoulder(1)).toBeCloseTo(0.8 + 0.2 * (1 - Math.exp(-1)), 6);
    expect(transmittanceOf(0)).toBeCloseTo(0, 5);
    expect(transmittanceOf(188)).toBeCloseTo(0.5, 2);
    expect(transmittanceOf(247)).toBe(1);
    expect(transmittanceOf(255)).toBe(1);
    for (let b = 1; b < 256; b++) expect(transmittanceOf(b)).toBeGreaterThanOrEqual(transmittanceOf(b - 1));
  });

  it("a transmittance survives the 8-bit view to within a level: 0.006 of T near 0.5, 0.014 near 0.9", () => {
    let worst = 0;
    for (let t = 0; t <= 1; t += 0.001) worst = Math.max(worst, Math.abs(transmittanceOf(transmittanceByte(t)) - t));
    expect(worst).toBeLessThan(0.011);
    expect(transmittanceOf(188) - transmittanceOf(187)).toBeCloseTo(0.006, 2);
    expect(transmittanceOf(242) - transmittanceOf(241)).toBeCloseTo(0.014, 2);
  });

  it("reads the sweep's threshold to a level: byte 240 is T 0.888, byte 241 is T 0.902", () => {
    expect(transmittanceByte(0.9)).toBe(241);
    expect(transmittanceOf(240)).toBeLessThan(0.9);
    expect(transmittanceOf(241)).toBeGreaterThanOrEqual(0.9);
    expect(transmittanceOf(241)).toBeLessThan(0.91);
    expect(transmittanceByte(0.5)).toBe(188);
    expect(transmittanceByte(EDGE_T)).toBe(188);
  });

  it("transmittancePlane reads a grey frame's red channel", () => {
    const data = new Uint8Array(2 * 2 * 4);
    [247, 247, 247, 255, 188, 188, 188, 255, 0, 0, 0, 255, 241, 241, 241, 255].forEach((v, i) => (data[i] = v));
    const t = transmittancePlane({ width: 2, height: 2, data });
    expect([t.width, t.height]).toEqual([2, 2]);
    expect(Array.from(t.data).map((v) => Number(v.toFixed(3)))).toEqual([1, 0.503, 0, 0.902]);
  });
});

// ─── The angles the seed sweep reads ────────────────────────────────────────────────────────────────────────────────

describe("what the sweep reads off a transmittance view", () => {
  const W = 720;
  const H = 450;
  const scene = sceneFor(reviewState("A"));
  /**
   * The angle from the sun of the ray through a px, written out from viewRay (common.glsl.ts) for this test: the
   * camera's forward, and ndc.x · tan · aspect · right and ndc.y · tan · up, with y up in the shader and down in a frame.
   */
  const angleFromSun = (x: number, y: number): number => {
    const c = scene.camera;
    const kx = ((2 * (x + 0.5)) / W - 1) * c.tanHalfFov * (W / H);
    const ky = (1 - (2 * (y + 0.5)) / H) * c.tanHalfFov;
    const v = [0, 1, 2].map((k) => c.forward[k]! + kx * c.right[k]! + ky * c.up[k]!);
    const dot = v[0]! * scene.sun.dir[0]! + v[1]! * scene.sun.dir[1]! + v[2]! * scene.sun.dir[2]!;
    return (Math.acos(Math.min(1, Math.max(-1, dot / Math.hypot(...v)))) * 180) / Math.PI;
  };

  it("the lab camera faces A's sun, on the frame's centre column, and the horizon is row 369", () => {
    expect(horizonRow(H)).toBe(369);
    expect(horizonRow(900)).toBe(738);
    const f = measureSunField(plane(() => 1), scene);
    expect(f).toMatchObject({ sunT: 1, nearestEdgeDeg: null, nearestEdgePx: null, coveredFraction: 0, coveredPixels: 0, skyPixels: 369 * 720 });
    expect(f.sunPx![0]).toBeCloseTo(W / 2, 6);
    expect(angleFromSun(Math.floor(f.sunPx![0]), Math.floor(f.sunPx![1]))).toBeLessThan(0.08);
  });

  it("viewRayOf and angleDeg give the angles worked out by hand: 5.9085° to the px at (+33, +27) from the sun's", () => {
    expect(angleFromSun(393, 108)).toBeCloseTo(5.9085, 3);
    const ray = viewRayOf(scene.camera, 393, 108, W, H);
    expect(angleDeg(ray, scene.sun.dir)).toBeCloseTo(5.9085, 3);
    // The sun is on a px boundary (x = 360), so the px either side of it are equally far.
    expect(angleFromSun(360, 81)).toBeCloseTo(0.069, 3);
    expect(angleFromSun(359, 81)).toBeCloseTo(0.069, 3);
    // Ten px up is a little less than ten px down: the camera is pitched 20° and px shrink toward the frame's top.
    expect(angleFromSun(360, 71)).toBeCloseTo(1.2832, 3);
    expect(angleFromSun(360, 91)).toBeCloseTo(1.3096, 3);
    expect(angleDeg([1, 0, 0], [0, 1, 0])).toBeCloseTo(90, 6);
    expect(angleDeg([2, 0, 0], [3, 0, 0])).toBe(0);
  });

  it("a sun under a cloud is its own nearest edge; a covered sky is 1", () => {
    const f = measureSunField(plane(() => 0), scene);
    expect(f.sunT).toBe(0);
    expect(f.nearestEdgeDeg).toBeLessThan(0.08);
    expect(f.coveredFraction).toBe(1);
    expect(f.coveredPixels).toBe(369 * 720);
  });

  it("the nearest edge is the nearest covered px's exact angle, wherever it is in the frame", () => {
    // An annulus of covered px 30–40 px from the sun's point: the nearest is the px of the inner rim nearest the sun.
    const sun = measureSunField(plane(() => 1), scene).sunPx!;
    const covered = (x: number, y: number) => {
      const d = Math.hypot(x + 0.5 - sun[0], y + 0.5 - sun[1]);
      return d >= 30 && d <= 40;
    };
    let expected = Infinity;
    for (let y = 0; y < 369; y++) for (let x = 0; x < W; x++) if (covered(x, y)) expected = Math.min(expected, angleFromSun(x, y));
    const f = measureSunField(plane((x, y) => (covered(x, y) ? 0 : 1)), scene);
    expect(f.nearestEdgeDeg).toBeCloseTo(expected, 6);
    expect(f.nearestEdgeDeg).toBeGreaterThan(3);
    expect(f.nearestEdgeDeg).toBeLessThan(4.5);
    expect(angleFromSun(f.nearestEdgePx![0], f.nearestEdgePx![1])).toBeCloseTo(f.nearestEdgeDeg!, 6);
    expect(f.sunT).toBe(1);
    expect(f.coveredFraction).toBeCloseTo(f.coveredPixels / (369 * 720), 12);
    expect(f.coveredPixels).toBeGreaterThan(2000);
  });

  it("counts T < 0.5 as covered, above the horizon only", () => {
    expect(measureSunField(plane((x) => (x < 360 ? 0.5 : 1)), scene).coveredFraction).toBe(0);
    expect(measureSunField(plane((x) => (x < 360 ? 0.499 : 1)), scene).coveredFraction).toBeCloseTo(0.5, 6);
    // Cloud under the horizon (never drawn by the lab) is not sky: the ground rows are left out.
    const below = measureSunField(plane((_x, y) => (y >= 369 ? 0 : 1)), scene);
    expect(below).toMatchObject({ coveredFraction: 0, coveredPixels: 0, nearestEdgeDeg: null });
    // Half a covered sky with the sun clear: the nearest edge is the px beside the sun's, on the covered side.
    const half = measureSunField(plane((x, y) => (y >= 369 ? 1 : x < 360 ? 0 : 1)), scene);
    expect(half.sunT).toBe(1);
    expect(half.nearestEdgePx).toEqual([359, 81]);
    expect(half.coveredFraction).toBeCloseTo(0.5, 6);
  });
});

// ─── The sweep's criteria ────────────────────────────────────────────────────────────────────────────────────────────

describe("the sweep's criteria", () => {
  const reading = (seed: number, sunT: number | null, nearestEdgeDeg: number | null, coveredFraction: number) => ({ seed, sunT, nearestEdgeDeg, coveredFraction });

  it("a seed qualifies on a clear sun, an edge 3–6° away and 30–46% covered, bounds included", () => {
    expect(qualifies(reading(1, 0.9, 3, 0.3))).toBe(true);
    expect(qualifies(reading(1, 1, 6, 0.46))).toBe(true);
    expect(qualifies(reading(1, 0.899, 4.5, 0.38))).toBe(false);
    expect(qualifies(reading(1, 0.95, 2.99, 0.38))).toBe(false);
    expect(qualifies(reading(1, 0.95, 6.01, 0.38))).toBe(false);
    expect(qualifies(reading(1, 0.95, 4.5, 0.299))).toBe(false);
    expect(qualifies(reading(1, 0.95, 4.5, 0.461))).toBe(false);
    expect(qualifies(reading(1, null, 4.5, 0.38))).toBe(false);
    expect(qualifies(reading(1, 0.95, null, 0.38))).toBe(false);
  });

  it("ranks the qualifying seeds by the edge nearest 4.5°, ties to the lower seed, and drops the rest", () => {
    const ranked = rankSeeds([
      reading(7, 1, 3.0, 0.4),
      reading(2, 1, 4.6, 0.4),
      reading(3, 0.5, 4.5, 0.4), // covered sun
      reading(5, 1, 4.4, 0.4),
      reading(4, 1, 4.5, 0.4),
      reading(6, 1, 4.6, 0.5), // too much sky covered
      reading(1, 1, 4.6, 0.4),
    ]);
    expect(ranked.map((r) => r.seed)).toEqual([4, 1, 2, 5, 7]);
    expect(rankSeeds([])).toEqual([]);
  });
});

// ─── The ground-truth runner's progress line ────────────────────────────────────────────────────────────────────────

describe("the ground-truth runner's progress", () => {
  const at = (p: Partial<GtProgress>): GtProgress => ({ sweeps: 0, accum: 64, progress: null, sweepMs: null, meanSweepMs: null, frames: 7, tilesPerFrame: 7, elapsedMs: 500, ...p });

  it("says so while the first sweep runs, and estimates the rest from the sweeps after it", () => {
    expect(fmtProgress(at({ progress: 0 }))).toBe("0.5s · sweep 0/64, 0% through the next · first sweep · 7 tiles a frame · frame 7");
    expect(fmtProgress(at({ sweeps: 1, progress: 0.51, sweepMs: 94_500, meanSweepMs: 94_500, frames: 6557, tilesPerFrame: 114, elapsedMs: 121_000 }))).toBe(
      "2m 01s · sweep 1/64, 51% through the next · 94.5 s the last sweep, 94.5 s on average · about 1h 38m left · 114 tiles a frame · frame 6557",
    );
    // The mean has come down since the first sweep; the time left follows the mean, not the last sweep.
    const mean = fmtProgress(at({ sweeps: 10, progress: 0.5, sweepMs: 31_000, meanSweepMs: 50_000, elapsedMs: 561_000 }));
    expect(mean).toContain("31.0 s the last sweep, 50.0 s on average · about 44m 35s left");
    expect(fmtProgress(at({ sweeps: 64, sweepMs: 50_000, meanSweepMs: 50_000, elapsedMs: 3_300_000 }))).toBe("55m 00s · sweep 64/64 · 50.0 s the last sweep, 50.0 s on average · about 0.0s left · 7 tiles a frame · frame 7");
    expect(fmtProgress(at({ tilesPerFrame: null }))).toContain("· – tiles a frame ·");
  });

  it("a lost context says when and how far the mean had got", () => {
    const e = new GtContextLost(at({ sweeps: 1, progress: 0.58, elapsedMs: 12_500 }));
    expect(e.name).toBe("GtContextLost");
    expect(e.message).toBe("WebGL context lost after 12.5s, at sweep 1/64 (58% through the next)");
    expect(new GtContextLost(at({ elapsedMs: 754_000 })).message).toBe("WebGL context lost after 12m 34s, at sweep 0/64");
    expect(e.progress.sweeps).toBe(1);
  });
});

// ─── The tier comparison's block means ───────────────────────────────────────────────────────────────────────────────

describe("block means and their differences", () => {
  it("boxReduce is whole k×k block means, in floats, dropping a partial block at the right or bottom", () => {
    const r = boxReduce(plane((x, y) => x + 10 * y, 10, 8), 8);
    expect([r.width, r.height]).toEqual([1, 1]);
    expect(r.data[0]).toBe(3.5 + 35);
    expect(boxReduce(plane(() => 0.5, 1440, 900), 8)).toMatchObject({ width: 180, height: 112 });
    const one = plane((x, y) => x + 0.25 * y, 5, 4);
    const same = boxReduce(one, 1);
    expect([same.width, same.height]).toEqual([5, 4]);
    expect(Array.from(same.data)).toEqual(Array.from(one.data));
    expect(() => boxReduce(plane(() => 0, 8, 8), 0)).toThrow(RangeError);
    expect(() => boxReduce(plane(() => 0, 8, 8), 2.5)).toThrow(RangeError);
  });

  it("meanAbsDiff is the mean, the p99 and the max of |a − b| over planes of one size", () => {
    const d = meanAbsDiff(plane((x) => x, 4, 1), plane(() => 0, 4, 1));
    expect(d).toMatchObject({ mean: 1.5, max: 3, n: 4 });
    expect(d.p99).toBeCloseTo(2.97, 9); // 99% of the way from 2 to 3
    expect(meanAbsDiff(plane(() => 0.2, 4, 1), plane(() => 0.2, 4, 1))).toEqual({ mean: 0, p99: 0, max: 0, n: 4 });
    expect(() => meanAbsDiff(plane(() => 0, 4, 1), plane(() => 0, 5, 1))).toThrow(RangeError);
  });

  it("quantile is linear between the two values it falls between", () => {
    expect(quantile([], 0.5)).toBeNaN();
    expect(quantile([3, 1, 2], 0)).toBe(1);
    expect(quantile([3, 1, 2], 0.5)).toBe(2);
    expect(quantile([3, 1, 2], 1)).toBe(3);
    expect(quantile([0, 10], 0.25)).toBeCloseTo(2.5);
  });

  it("cropRects scales to a DPR 1 frame, and its default still refuses one", () => {
    expect([CROP_SIZE, BAND_SIZE]).toEqual([600, 300]);
    const big = cropRects(2880, 1800);
    const small = cropRects(1440, 900, 300, 150);
    expect(small.map((r) => r.name)).toEqual(big.map((r) => r.name));
    expect(small.map((r) => [r.x, r.y, r.w, r.h])).toEqual([
      [90, 75, 300, 300],
      [570, 75, 300, 300],
      [1050, 75, 300, 300],
      [90, 345, 300, 300],
      [570, 345, 300, 300],
      [1050, 345, 300, 300],
      [0, 588, 1440, 150],
    ]);
    small.forEach((r, i) => expect([r.x * 2, r.y * 2, r.w * 2, r.h * 2]).toEqual([big[i]!.x, big[i]!.y, big[i]!.w, big[i]!.h]));
    // The live crops start on even device px, so the pair's 2×2 box filter is exact.
    for (const r of big) expect(r.x % 2, r.name).toBe(0);
    expect(() => cropRects(1440, 900)).toThrow(RangeError);
  });
});
