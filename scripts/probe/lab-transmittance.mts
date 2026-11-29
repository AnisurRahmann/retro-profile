/**
 * Reading the lab's transmittance view (?debug=transmittance), for the seed sweep (T17, lab-seeds.mts).
 * Pure, so tests/unit/vol-lab-tools.test.ts checks the decode and the angles.
 *
 * What the view shows. marchDebug (march.glsl.ts) returns T as rgb with alpha 0, and reprojectComposite passes it
 * through displayColor (common.glsl.ts): exposure 1, a soft shoulder above 0.8, then the sRGB curve, into an 8-bit
 * canvas. So a byte is T only once both are read backwards (transmittanceOf). Measured, one byte level is 0.006 of T
 * near 0.5 and 0.014 near 0.9, where the shoulder and the top of the sRGB curve compress it: the byte 240 reads
 * T 0.888 and the byte 241 reads 0.902, so a sun at 0.9 is told to within about 0.007. Below the horizon the march
 * finds no cloud shell and the view reads T = 1.
 *
 * The view is the real-time model's, on whatever pipeline the page runs: the sweep's full march (scale 1, no history)
 * or, with LIVE=1, the tier's own cloud target upsampled. It is not the ground truth's. The sweep ranks seeds.
 */
import { GEOMETRY, type LabScene, type Vec3 } from "../../src/components/sky/volumetric/types";
import type { Plane, Raster } from "./lab-image.mjs";
import { sunPxOf } from "./lab-metrics.mjs";

// ─── The decode ────────────────────────────────────────────────────────────────────────────────────────────────────

/** displayColor's shoulder: linear values above this knee are compressed into SHOULDER_SPAN more display value. */
export const SHOULDER_KNEE = 0.8;
export const SHOULDER_SPAN = 0.2;

/** The sRGB curve read backwards: the linear value that encodes to the display value d (0..1). */
export const srgbToLinear = (d: number): number => (d <= 0.04045 ? d / 12.92 : ((d + 0.055) / 1.055) ** 2.4);
/** The sRGB curve (displayColor's last line). */
export const linearToSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
/** The shoulder read backwards: the linear value displayColor maps to c (c ≥ SHOULDER_KNEE). */
export const shoulderToLinear = (c: number): number => SHOULDER_KNEE - SHOULDER_SPAN * Math.log(Math.max(1e-9, (1 - c) / SHOULDER_SPAN));
/** The shoulder (displayColor's third line): c = knee + span · (1 − e^(−over/span)) above the knee. */
export const linearToShoulder = (t: number): number => Math.min(t, SHOULDER_KNEE) + SHOULDER_SPAN * (1 - Math.exp(-Math.max(t - SHOULDER_KNEE, 0) / SHOULDER_SPAN));

/** A byte of the transmittance view → T in [0, 1]. */
export function transmittanceOf(byte: number): number {
  const c = srgbToLinear(byte / 255);
  return Math.min(1, Math.max(0, c <= SHOULDER_KNEE ? c : shoulderToLinear(c)));
}

/** The byte the view shows for a transmittance: displayColor forward, rounded to 8 bits as the canvas stores it. */
export const transmittanceByte = (t: number): number => Math.round(255 * linearToSrgb(linearToShoulder(Math.min(1, Math.max(0, t)))));

const BYTES = Float32Array.from({ length: 256 }, (_, b) => transmittanceOf(b));

/** The view's bytes as T. The view is grey, so the red channel is read (lab-seeds checks that it is). */
export function transmittancePlane(img: Raster): Plane {
  const out = new Float32Array(img.width * img.height);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = BYTES[img.data[j]!]!;
  return { width: img.width, height: img.height, data: out };
}

// ─── The camera and the angles ────────────────────────────────────────────────────────────────────────────────────

/** The first row at or below the horizon (device px): the lab puts the horizon at GEOMETRY.HORIZON_AT of the height. */
export const horizonRow = (height: number): number => Math.round(GEOMETRY.HORIZON_AT * height);

type Camera = LabScene["camera"];

/**
 * The view ray of the pixel (x, y) (device px, y from the top): viewRay (common.glsl.ts) evaluated for the pixel's
 * centre, before its normalize().
 */
export function viewRayOf(cam: Camera, x: number, y: number, width: number, height: number): Vec3 {
  const ndcX = (2 * (x + 0.5)) / width - 1;
  const ndcY = 1 - (2 * (y + 0.5)) / height;
  const kx = ndcX * cam.tanHalfFov * (width / height);
  const ky = ndcY * cam.tanHalfFov;
  const { forward, right, up } = cam;
  return [forward[0] + kx * right[0] + ky * up[0], forward[1] + kx * right[1] + ky * up[1], forward[2] + kx * right[2] + ky * up[2]];
}

/** The angle between two directions, in degrees (either may be unnormalised). */
export function angleDeg(a: Vec3, b: Vec3): number {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const len = Math.hypot(...a) * Math.hypot(...b);
  return (Math.acos(Math.min(1, Math.max(-1, dot / Math.max(len, 1e-12)))) * 180) / Math.PI;
}

// ─── What the sweep reads off one frame ────────────────────────────────────────────────────────────────────────────

/** A px is covered, and is an edge of a cloud, below this transmittance. */
export const EDGE_T = 0.5;

export type SunField = {
  /** The sun's px (device px, y from the top); null when the sun is behind the camera or below the horizon. */
  sunPx: [number, number] | null;
  /** Transmittance at the sun's px; null with sunPx. */
  sunT: number | null;
  /** Degrees from the sun to the centre of the nearest px above the horizon with T < EDGE_T; null when there is none. */
  nearestEdgeDeg: number | null;
  nearestEdgePx: [number, number] | null;
  /** The share of the px above the horizon with T < EDGE_T. */
  coveredFraction: number;
  skyPixels: number;
  coveredPixels: number;
};

/**
 * The sun's transmittance, its distance to the nearest cloud edge and the covered share of the sky, from a decoded
 * transmittance view. window.__vol exposes no sun position, so it is computed: sceneFor(state) gives the sun's
 * direction and the camera basis, and sunPxOf (lab-metrics) reads the shader's viewRay backwards (BRIEF "Tools").
 * The edge distance is the exact angle between the sun's direction and the pixel's ray, so it holds away from the
 * frame's centre, where px per degree is not constant. It is the angle to the nearest covered pixel's centre: the
 * T = 0.5 contour lies up to half a px (0.06° at 720×450) nearer the sun.
 */
export function measureSunField(t: Plane, scene: LabScene, horizon = horizonRow(t.height)): SunField {
  const { width: w } = t;
  const sunPx = sunPxOf(scene, w, t.height);
  const inSky = sunPx !== null && sunPx[0] >= 0 && sunPx[0] < w && sunPx[1] >= 0 && sunPx[1] < horizon;
  const sunT = inSky ? t.data[Math.floor(sunPx[1]) * w + Math.floor(sunPx[0])]! : null;
  const dir = scene.sun.dir;
  let covered = 0;
  let best = Infinity;
  let nearest: [number, number] | null = null;
  for (let y = 0; y < horizon; y++) {
    for (let x = 0; x < w; x++) {
      if (t.data[y * w + x]! >= EDGE_T) continue;
      covered++;
      const deg = angleDeg(viewRayOf(scene.camera, x, y, w, t.height), dir);
      if (deg < best) {
        best = deg;
        nearest = [x, y];
      }
    }
  }
  const skyPixels = horizon * w;
  return {
    sunPx: inSky ? sunPx : null,
    sunT,
    nearestEdgeDeg: nearest ? best : null,
    nearestEdgePx: nearest,
    coveredFraction: skyPixels ? covered / skyPixels : 0,
    skyPixels,
    coveredPixels: covered,
  };
}

// ─── The sweep's criteria ────────────────────────────────────────────────────────────────────────────────────────

/** A seed qualifies when its sun is this clear … */
export const SUN_T_MIN = 0.9;
/** … its nearest cloud edge is this far from the sun (degrees) … */
export const EDGE_DEG: readonly [number, number] = [3, 6];
/** … the best distance, which the qualifying seeds are ranked by, and … */
export const EDGE_BEST_DEG = 4.5;
/** … this share of the sky above the horizon is covered. */
export const COVERED: readonly [number, number] = [0.3, 0.46];

export type SeedReading = { seed: number; sunT: number | null; nearestEdgeDeg: number | null; coveredFraction: number };

export const qualifies = (r: Pick<SeedReading, "sunT" | "nearestEdgeDeg" | "coveredFraction">): boolean =>
  r.sunT !== null &&
  r.sunT >= SUN_T_MIN &&
  r.nearestEdgeDeg !== null &&
  r.nearestEdgeDeg >= EDGE_DEG[0] &&
  r.nearestEdgeDeg <= EDGE_DEG[1] &&
  r.coveredFraction >= COVERED[0] &&
  r.coveredFraction <= COVERED[1];

/** The qualifying readings, the edge nearest EDGE_BEST_DEG first; ties go to the lower seed. */
export const rankSeeds = <T extends SeedReading>(readings: readonly T[]): T[] =>
  readings
    .filter((r) => qualifies(r))
    .sort((a, b) => Math.abs(a.nearestEdgeDeg! - EDGE_BEST_DEG) - Math.abs(b.nearestEdgeDeg! - EDGE_BEST_DEG) || a.seed - b.seed);
