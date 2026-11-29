/**
 * The lab's image metrics (T9), for comparing runs of `pnpm lab:shots`. They are not pass/fail gates. Each runs on a
 * 100% device-pixel crop of a 1440×900 shot (lab-shots.mts saves them to <run>/crops/), and goes into
 * <run>/metrics.json, one entry per crop. Pure functions over a Raster; tests/unit/vol-lab-metrics.test.ts checks
 * each one on a synthetic image. "Luma" is Rec.709 luma of the sRGB bytes (0..1), "saturation" HSV saturation.
 */
import { GEOMETRY, type LabScene } from "../../src/components/sky/volumetric/types";
import { type Plane, type Raster, crop, luminancePlane, lumaPlane, planesOf, resampleRgb, saturationPlane } from "./lab-image.mjs";

// ─── Crop geometry ────────────────────────────────────────────────────────────────────────────────────────────────

export const CROP_SIZE = 600;
export const BAND_SIZE = 300;
/** The 3×2 grid's centres, as fractions of the frame. */
export const GRID_X = [1 / 6, 1 / 2, 5 / 6] as const;
export const GRID_Y = [0.25, 0.55] as const;

export type CropRect = { name: string; x: number; y: number; w: number; h: number };

/**
 * Where a frame's crops sit, in device px: g0..g5 row-major, then the band, the band px above the horizon. Defined for
 * a 1440×900 DPR 2 frame (2880×1800) or larger at the default sizes; a smaller frame gets a RangeError rather than
 * crops that fall off its edge. T17: `crop` and `band` scale both down for a DPR 1 frame (300 and 150: a ground truth's).
 */
export function cropRects(width: number, height: number, crop = CROP_SIZE, band = BAND_SIZE): CropRect[] {
  const out: CropRect[] = [];
  GRID_Y.forEach((fy, r) =>
    GRID_X.forEach((fx, c) =>
      out.push({ name: `g${r * 3 + c}`, x: Math.round(fx * width) - crop / 2, y: Math.round(fy * height) - crop / 2, w: crop, h: crop }),
    ),
  );
  out.push({ name: "band", x: 0, y: Math.round(GEOMETRY.HORIZON_AT * height) - band, w: width, h: band });
  for (const r of out) {
    if (r.x < 0 || r.y < 0 || r.x + r.w > width || r.y + r.h > height) {
      throw new RangeError(`crops of a ${width}×${height} frame (${crop} px) fall outside it: ${crop}-px crops need at least ${3 * crop}×${Math.ceil(2.25 * crop)} px (2880×1800 is a 1440×900 DPR 2 frame)`);
    }
  }
  return out;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

/** Sobel 3×3 derivatives of a plane (0 on the border row and column). */
function sobel(p: Plane): { gx: Float32Array; gy: Float32Array } {
  const { width: w, height: h, data } = p;
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  for (let j = 1; j < h - 1; j++) {
    for (let i = 1; i < w - 1; i++) {
      const k = j * w + i;
      gx[k] = data[k - w + 1]! + 2 * data[k + 1]! + data[k + w + 1]! - data[k - w - 1]! - 2 * data[k - 1]! - data[k + w - 1]!;
      gy[k] = data[k + w - 1]! + 2 * data[k + w]! + data[k + w + 1]! - data[k - w - 1]! - 2 * data[k - w]! - data[k - w + 1]!;
    }
  }
  return { gx, gy };
}

// ─── lattice ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A 2×2 window counts only when all four texels have a saturation under this. */
export const LATTICE_MAX_SAT = 0.35;
export type Lattice = { lattice: number | null; latticeQuads: number };

/**
 * lattice: the crop box-resampled onto the cloud target's texel grid (`scale`, `origin` = resampleRgb), then the
 * mean absolute response of [[1, −1], [−1, 1]] on luma over 2×2 windows of low-saturation texels (cloud and haze;
 * the blue sky and the sun have real contrast at every scale and would drown it). A 2×2 checkerboard of amplitude A
 * on the texel grid reads 4A; a smooth image reads near 0. latticeQuads is how many windows counted.
 */
export function lattice(img: Raster, scale: number, origin: [number, number]): Lattice {
  const { y, s } = planesOf(resampleRgb(img, scale, origin));
  const { width: w, data: L } = y;
  const { data: S } = s;
  let sum = 0;
  let quads = 0;
  for (let j = 0; j < y.height - 1; j++) {
    for (let i = 0; i < w - 1; i++) {
      const a = j * w + i;
      const b = a + 1;
      const c = a + w;
      const d = c + 1;
      if (S[a]! >= LATTICE_MAX_SAT || S[b]! >= LATTICE_MAX_SAT || S[c]! >= LATTICE_MAX_SAT || S[d]! >= LATTICE_MAX_SAT) continue;
      sum += Math.abs(L[a]! - L[b]! - L[c]! + L[d]!);
      quads++;
    }
  }
  return { lattice: quads ? sum / quads : null, latticeQuads: quads };
}

// ─── edgeWidth ────────────────────────────────────────────────────────────────────────────────────────────────────

/** edgeWidth profiles this share of the pixels (those with the largest gradient magnitude). */
export const EDGE_TOP = 0.01;
/** edgeWidth samples the luma profile this far (device px) either side of the pixel, every EDGE_STEP. */
export const EDGE_HALF = 12;
const EDGE_STEP = 0.5;

export type EdgeWidth = { edgeWidth: number | null; edgeSamples: number };

const catmull = (p0: number, p1: number, p2: number, p3: number, t: number) =>
  p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));

/** Catmull-Rom sample of a plane at (x, y) in pixel-centre coordinates; the 4×4 stencil must lie inside. */
function bicubic(p: Plane, x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const w = p.width;
  const d = p.data;
  const row = (jj: number) => catmull(d[jj * w + i - 1]!, d[jj * w + i]!, d[jj * w + i + 1]!, d[jj * w + i + 2]!, x - i);
  return catmull(row(j - 1), row(j), row(j + 1), row(j + 2), y - j);
}

/** Where the profile first reaches `level` after index `from` (rising: ≥, falling: ≤), in samples; NaN if never. */
function crossing(p: Float64Array, from: number, level: number, rise: boolean): number {
  for (let j = from + 1; j < p.length; j++) {
    if (rise ? p[j]! < level : p[j]! > level) continue;
    return j - 1 + (level - p[j - 1]!) / (p[j]! - p[j - 1]!);
  }
  return NaN;
}

/**
 * edgeWidth: the median 10–90% rise width of the EDGE_TOP strongest Sobel edges, in CSS px (device px / dpr). For
 * each: the luma profile ±EDGE_HALF px along the gradient (bicubic samples every EDGE_STEP), and the distance between
 * where it crosses 10% and 90% of its own range. A profile with no range (flat) doesn't count. Wider is softer.
 *
 * On known erf edges it reads within 1% from about 4 to 10 device px of width. The window bounds it: a wider edge
 * no longer reaches both plateaus at ±12 px and reads narrow (−4% at 12.8 px, −7% at 15.4 px), and a razor-sharp one
 * reads 4% wide from the interpolation's ringing.
 */
export function edgeWidth(img: Raster, dpr: number): EdgeWidth {
  const Y = lumaPlane(img);
  const { gx, gy } = sobel(Y);
  const { width: w, height: h } = img;
  const m = EDGE_HALF;
  if (w < 2 * m + 5 || h < 2 * m + 5) return { edgeWidth: null, edgeSamples: 0 };
  // Pixels with room for the whole profile and the bicubic stencil.
  const cand: number[] = [];
  for (let j = m + 2; j < h - m - 2; j++) for (let i = m + 2; i < w - m - 2; i++) cand.push(j * w + i);
  const take = Math.max(1, Math.floor(cand.length * EDGE_TOP));
  const mags = Float32Array.from(cand, (k) => Math.hypot(gx[k]!, gy[k]!));
  const threshold = Float32Array.from(mags).sort()[mags.length - take]!;
  const widths: number[] = [];
  const prof = new Float64Array(Math.round((2 * m) / EDGE_STEP) + 1);
  for (let n = 0; n < cand.length && widths.length < take; n++) {
    if (mags[n]! < threshold) continue;
    const k = cand[n]!;
    const ux = gx[k]! / mags[n]!;
    const uy = gy[k]! / mags[n]!;
    const x = k % w;
    const y = (k - x) / w;
    let iMin = 0;
    let iMax = 0;
    for (let i = 0; i < prof.length; i++) {
      const t = i * EDGE_STEP - m;
      prof[i] = bicubic(Y, x + t * ux, y + t * uy);
      if (prof[i]! < prof[iMin]!) iMin = i;
      if (prof[i]! > prof[iMax]!) iMax = i;
    }
    const lo = prof[iMin]!;
    const hi = prof[iMax]!;
    if (hi - lo < 1e-3) continue;
    const rise = iMin < iMax;
    const from = rise ? iMin : iMax;
    const a = crossing(prof, from, lo + 0.1 * (hi - lo), rise);
    const b = crossing(prof, from, lo + 0.9 * (hi - lo), rise);
    if (Number.isFinite(a) && Number.isFinite(b)) widths.push(Math.abs(b - a) * EDGE_STEP);
  }
  return { edgeWidth: widths.length ? median(widths) / dpr : null, edgeSamples: widths.length };
}

// ─── bodyStd ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** bodyStd tiles the crop with boxes of this side (whole pixels, from the top-left corner). */
export const BODY_BOX = 41;
/** A box is a cloud body when its mean saturation is under this. */
export const BODY_MAX_SAT = 0.2;
export type BodyStd = { bodyStd: number | null; bodyBoxes: number };

/**
 * bodyStd: the median, over the BODY_BOX² boxes of whole pixels whose mean saturation is under BODY_MAX_SAT (cloud
 * bodies; sky and sun are excluded), of the standard deviation of luma in the box. Low is flat or smeared.
 */
export function bodyStd(img: Raster): BodyStd {
  const Y = lumaPlane(img);
  const S = saturationPlane(img);
  const nx = Math.floor(img.width / BODY_BOX);
  const ny = Math.floor(img.height / BODY_BOX);
  const n = BODY_BOX * BODY_BOX;
  const stds: number[] = [];
  for (let by = 0; by < ny; by++) {
    for (let bx = 0; bx < nx; bx++) {
      let sat = 0;
      for (let j = 0; j < BODY_BOX; j++) for (let i = 0; i < BODY_BOX; i++) sat += S.data[(by * BODY_BOX + j) * img.width + bx * BODY_BOX + i]!;
      if (sat / n >= BODY_MAX_SAT) continue;
      let sum = 0;
      let sum2 = 0;
      for (let j = 0; j < BODY_BOX; j++) {
        for (let i = 0; i < BODY_BOX; i++) {
          const v = Y.data[(by * BODY_BOX + j) * img.width + bx * BODY_BOX + i]!;
          sum += v;
          sum2 += v * v;
        }
      }
      stds.push(Math.sqrt(Math.max(0, sum2 / n - (sum / n) ** 2)));
    }
  }
  return { bodyStd: stds.length ? median(stds) : null, bodyBoxes: stds.length };
}

// ─── streak (the horizon band) ────────────────────────────────────────────────────────────────────────────────────

/**
 * streak: Σ(dL/dy)² ÷ Σ(dL/dx)² over the band's Sobel gradients. Above 1, luminance changes more down the band than
 * along it: horizontal streaks or banding. Infinity when nothing changes along x; null when nothing changes at all.
 */
export function streak(img: Raster): number | null {
  const { gx, gy } = sobel(lumaPlane(img));
  let along = 0;
  let down = 0;
  for (let i = 0; i < gx.length; i++) {
    along += gx[i]! * gx[i]!;
    down += gy[i]! * gy[i]!;
  }
  if (along === 0) return down === 0 ? null : Infinity;
  return down / along;
}

// ─── All of them, for one crop ────────────────────────────────────────────────────────────────────────────────────

export type CropMetrics = {
  lattice: number | null;
  latticeQuads: number;
  /** CSS px. */
  edgeWidth: number | null;
  edgeSamples: number;
  bodyStd: number | null;
  bodyBoxes: number;
  /** The horizon band only; null elsewhere. */
  streak: number | null;
};

/** `scale` is the cloud target's scale for the shot (the state's, else the tier's) and `origin` the crop's top-left in the frame. */
export function measureCrop(
  img: Raster,
  opts: { scale: number; origin: [number, number]; dpr: number; band: boolean },
): CropMetrics {
  return {
    ...lattice(img, opts.scale, opts.origin),
    ...edgeWidth(img, opts.dpr),
    ...bodyStd(img),
    streak: opts.band ? streak(img) : null,
  };
}

// ─── The ratio metrics (T13) ──────────────────────────────────────────────────────────────────────────────────────
//
// lab-shots writes one set per shot beside the crop metrics, and lab-refs the same set on photos brought to the lab's
// scale (labPxPerDeg), so the two compare. They are ratios of *linear* luminance (luminancePlane), which a change of
// exposure leaves alone. The cloud segmentation they share holds by day only: the dusk sky is neither blue nor grey.

/** The daytime sky: an HSV saturation of at least this … */
export const SKY_MIN_SAT = 0.3;
/** … and a hue (degrees) from here … */
export const SKY_HUE_LO = 190;
/** … to here. */
export const SKY_HUE_HI = 250;
/** baseTop counts the connected cloud regions of at least this many px: 1.8 deg² at the lab's scale. */
export const CLOUD_REGION_MIN_PX = 2000;
/** The sun's disc and bloom are not cloud: nothing within this many degrees of the sun's px is. */
export const SUN_CLEAR_DEG = 1.5;
/** sunRatio's near ring, in degrees from the sun. */
export const SUN_NEAR_DEG: readonly [number, number] = [4, 6];
/** sunRatio's far ring, in degrees from the sun: the 90° scattering angle, where a clear sky is darkest. */
export const SUN_FAR_DEG: readonly [number, number] = [85, 95];
/** The far ring a frame too narrow for SUN_FAR_DEG gets instead: neither the lab (85°) nor a 1× camera (about 70°) holds 95°. */
export const SUN_FAR_NARROW_DEG: readonly [number, number] = [30, 40];
/** A ring with fewer px than this doesn't count. */
export const RING_MIN_PX = 400;
/** horizonCalm runs on this many degrees above the horizon. */
export const HORIZON_CALM_DEG = 4;

/** The lab camera's px per degree across the width: the width over the horizontal FOV (FOV_Y at this aspect). */
export function labPxPerDeg(width: number, height: number): number {
  const hFovDeg = (2 * Math.atan((width / height) * Math.tan(((GEOMETRY.FOV_Y / 2) * Math.PI) / 180)) * 180) / Math.PI;
  return width / hFovDeg;
}

/** Whether an RGB triple is the daytime sky: saturated, and blue. */
function isSky(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  if (max === 0 || span / max < SKY_MIN_SAT) return false;
  const hue = 60 * (max === r ? ((g - b) / span + 6) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4);
  return hue >= SKY_HUE_LO && hue <= SKY_HUE_HI;
}

/**
 * The cloud mask: 1 on a cloud px, 0 on sky, ground and the sun. Sky is a blue (isSky). At or below `horizonRow` is
 * ground (null: the whole image is sky). Within SUN_CLEAR_DEG of `sunPx` is the sun's disc and bloom (when `pxPerDeg`
 * is given with it).
 */
export function cloudMask(
  img: Raster,
  o: { horizonRow: number | null; sunPx?: readonly [number, number] | null; pxPerDeg?: number | null },
): Uint8Array {
  const { width: w, height: h, data } = img;
  const horizon = o.horizonRow === null ? h : Math.min(h, Math.max(0, Math.round(o.horizonRow)));
  const clear2 = o.sunPx && o.pxPerDeg ? (SUN_CLEAR_DEG * o.pxPerDeg) ** 2 : -1;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < horizon; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!isSky(data[4 * i]!, data[4 * i + 1]!, data[4 * i + 2]!)) {
        if (clear2 < 0 || (x - o.sunPx![0]) ** 2 + (y - o.sunPx![1]) ** 2 >= clear2) mask[i] = 1;
      }
    }
  }
  return mask;
}

/** 16-bit luminance histograms: the p-quantile of the n values (0..1) in `hist`. */
const histQuantile = (hist: Float64Array, n: number, p: number): number => {
  const target = p * (n - 1);
  let seen = 0;
  for (let b = 0; b < hist.length; b++) {
    const c = hist[b]!;
    if (!c) continue;
    if (seen + c > target) return (b + (target - seen) / c) / (hist.length - 1);
    seen += c;
  }
  return NaN;
};
const histOf = (values: Float32Array, take: (i: number) => boolean) => {
  const hist = new Float64Array(65536);
  let n = 0;
  for (let i = 0; i < values.length; i++) {
    if (!take(i)) continue;
    hist[Math.min(65535, Math.max(0, Math.round(values[i]! * 65535)))]!++;
    n++;
  }
  return { hist, n };
};

/**
 * lumSpread: (p95 − p5) / p99 of the cloud px's linear luminance: how far the clouds' brightness range stretches
 * against their bright end. Independent of exposure; low is flat. Null under CLOUD_REGION_MIN_PX cloud px.
 */
export function lumSpread(img: Raster, mask: Uint8Array, Y = luminancePlane(img)): { lumSpread: number | null; cloudPixels: number } {
  const { hist, n } = histOf(Y.data, (i) => mask[i] === 1);
  if (n < CLOUD_REGION_MIN_PX) return { lumSpread: null, cloudPixels: n };
  const p99 = histQuantile(hist, n, 0.99);
  return { lumSpread: p99 > 0 ? (histQuantile(hist, n, 0.95) - histQuantile(hist, n, 0.05)) / p99 : null, cloudPixels: n };
}

/**
 * baseTop: for each connected cloud region (4-neighbour) of at least `minPx` px, the mean linear luminance of its
 * lowest fifth of rows over that of its highest fifth; the median over the regions. Sunlit tops over darker bases read
 * under 1. Null with no region that large (baseTopRegions counts the ones that qualified).
 */
export function baseTop(img: Raster, mask: Uint8Array, minPx = CLOUD_REGION_MIN_PX, Y = luminancePlane(img)): { baseTop: number | null; baseTopRegions: number } {
  const { width: w, height: h } = img;
  const L = Y.data;
  const n = w * h;
  const label = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  const size: number[] = [];
  const top: number[] = [];
  const bottom: number[] = [];
  let regions = 0;
  for (let start = 0; start < n; start++) {
    if (!mask[start] || label[start] !== -1) continue;
    const k = regions++;
    let sp = 0;
    let count = 0;
    let y0 = h;
    let y1 = 0;
    label[start] = k;
    stack[sp++] = start;
    while (sp) {
      const i = stack[--sp]!;
      count++;
      const x = i % w;
      const y = (i - x) / w;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      // The four neighbours, unrolled: this runs once per cloud px.
      for (let side = 0; side < 4; side++) {
        if (side === 0 && x === 0) continue;
        if (side === 1 && x === w - 1) continue;
        if (side === 2 && y === 0) continue;
        if (side === 3 && y === h - 1) continue;
        const j = i + (side === 0 ? -1 : side === 1 ? 1 : side === 2 ? -w : w);
        if (mask[j] && label[j] === -1) {
          label[j] = k;
          stack[sp++] = j;
        }
      }
    }
    size.push(count);
    top.push(y0);
    bottom.push(y1);
  }
  // Row-by-row, run by run: every run of one region's px in a row goes into that region's top or bottom fifth.
  const topSum = new Float64Array(regions);
  const topCount = new Float64Array(regions);
  const bottomSum = new Float64Array(regions);
  const bottomCount = new Float64Array(regions);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; ) {
      const k = label[y * w + x]!;
      if (k === -1) {
        x++;
        continue;
      }
      let x1 = x;
      while (x1 < w && label[y * w + x1] === k) x1++;
      const fifth = Math.max(1, Math.floor((bottom[k]! - top[k]! + 1) / 5));
      const high = y < top[k]! + fifth;
      const low = y > bottom[k]! - fifth;
      if (high || low) {
        let sum = 0;
        for (let i = y * w + x; i < y * w + x1; i++) sum += L[i]!;
        if (high) {
          topSum[k] = topSum[k]! + sum;
          topCount[k] = topCount[k]! + (x1 - x);
        }
        if (low) {
          bottomSum[k] = bottomSum[k]! + sum;
          bottomCount[k] = bottomCount[k]! + (x1 - x);
        }
      }
      x = x1;
    }
  }
  const ratios: number[] = [];
  for (let k = 0; k < regions; k++) {
    if (size[k]! >= minPx && topCount[k]! > 0 && bottomCount[k]! > 0) ratios.push((bottomSum[k]! / bottomCount[k]!) / (topSum[k]! / topCount[k]!));
  }
  return { baseTop: ratios.length ? median(ratios) : null, baseTopRegions: ratios.length };
}

export type RingStat = { deg: readonly [number, number]; px: number; median: number };
export type SunRatio = { sunRatio: number | null; near: RingStat | null; far: RingStat | null; sunNote: string | null };

/**
 * sunRatio: the median linear luminance of the sky SUN_NEAR_DEG from the sun over that SUN_FAR_DEG from it, rings
 * drawn with `pxPerDeg` and cut at `horizonRow` (null: the whole image is sky). The far ring is SUN_FAR_DEG where the
 * frame holds it, else SUN_FAR_NARROW_DEG: the ring actually used is in the result. Null, with `sunNote`, when the sun's
 * near ring is not in the frame (it is behind the camera, or off an edge).
 */
export function sunRatio(
  img: Raster,
  o: { sunPx: readonly [number, number]; pxPerDeg: number; horizonRow: number | null },
  Y = luminancePlane(img),
): SunRatio {
  const { width: w, height: h } = img;
  const horizon = o.horizonRow === null ? h : Math.min(h, Math.max(0, Math.round(o.horizonRow)));
  const [sx, sy] = o.sunPx;
  const ppd = o.pxPerDeg;
  // Degrees from the sun of every px above the horizon, and a quarter-degree histogram of them.
  const dist = new Float32Array(w * h);
  let reach = 0;
  for (const [cx, cy] of [[0, 0], [w, 0], [0, horizon], [w, horizon]] as const) reach = Math.max(reach, Math.hypot(cx - sx, cy - sy) / ppd);
  const bins = Math.ceil(reach * 4) + 1;
  const count = new Float64Array(bins);
  for (let y = 0; y < horizon; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - sx, y - sy) / ppd;
      dist[y * w + x] = d;
      count[Math.min(bins - 1, Math.floor(d * 4))]!++;
    }
  }
  const inBand = ([lo, hi]: readonly [number, number]) => {
    let n = 0;
    for (let b = Math.ceil(lo * 4); b < hi * 4 && b < bins; b++) n += count[b]!;
    return n;
  };
  const farDeg = inBand(SUN_FAR_DEG) >= RING_MIN_PX ? SUN_FAR_DEG : SUN_FAR_NARROW_DEG;
  const ring = (deg: readonly [number, number]): RingStat | null => {
    const { hist, n } = histOf(Y.data, (i) => dist[i]! >= deg[0] && dist[i]! <= deg[1]);
    return n >= RING_MIN_PX ? { deg, px: n, median: histQuantile(hist, n, 0.5) } : null;
  };
  const near = ring(SUN_NEAR_DEG);
  const far = ring(farDeg);
  if (!near || !far) return { sunRatio: null, near, far, sunNote: "the sun's ring is not in the frame" };
  return { sunRatio: far.median > 0 ? near.median / far.median : null, near, far, sunNote: null };
}

/** horizonCalm: the streak metric (Σ(dL/dy)² ÷ Σ(dL/dx)² of Sobel gradients) on the HORIZON_CALM_DEG above the horizon. Null if the band doesn't fit. */
export function horizonCalm(img: Raster, horizonRow: number, pxPerDeg: number): number | null {
  const band = Math.round(HORIZON_CALM_DEG * pxPerDeg);
  const bottom = Math.min(img.height, Math.max(0, Math.round(horizonRow)));
  if (band < 3 || bottom - band < 0) return null;
  const s = streak(crop(img, 0, bottom - band, img.width, band));
  return s === null || !Number.isFinite(s) ? null : s;
}

/** The sun's px in a lab frame (device px; y from the top), or null when it is behind the camera. */
export function sunPxOf(scene: LabScene, width: number, height: number): [number, number] | null {
  const { dir } = scene.sun;
  const { right, up, forward, tanHalfFov } = scene.camera;
  const dot = (a: readonly [number, number, number], b: readonly [number, number, number]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // viewRay (common.glsl.ts) read backwards: rd ∝ forward + ndc.x · tan · aspect · right + ndc.y · tan · up.
  const z = dot(dir, forward);
  if (z <= 0) return null;
  const x = dot(dir, right) / z;
  const y = dot(dir, up) / z;
  return [((0.5 + x / (2 * tanHalfFov * (width / height))) * width), (0.5 - y / (2 * tanHalfFov)) * height];
}

export type RatioMetrics = {
  sunRatio: number | null;
  sunNearPx: number | null;
  sunFarDeg: readonly [number, number] | null;
  sunFarPx: number | null;
  sunNote: string | null;
  baseTop: number | null;
  baseTopRegions: number;
  lumSpread: number | null;
  cloudPixels: number;
  horizonCalm: number | null;
};

/**
 * All four on one frame: a lab shot (lab-shots.mts) or a photo at the lab's scale (lab-refs.mts). `horizonRow` and
 * `sunPx` are device px (a null horizonRow: no ground in the image). Without `daytime` cloud can't be told from sky,
 * so baseTop and lumSpread are null (horizonCalm, the band alone, still runs). Without `pxPerDeg` (a photo with no
 * field of view) the two metrics drawn in degrees are null as well.
 */
export function measureRatios(
  img: Raster,
  o: { pxPerDeg: number | null; horizonRow: number | null; sunPx?: readonly [number, number] | null; daytime: boolean },
): RatioMetrics {
  const Y = luminancePlane(img);
  const sun = o.sunPx && o.pxPerDeg ? sunRatio(img, { sunPx: o.sunPx, pxPerDeg: o.pxPerDeg, horizonRow: o.horizonRow }, Y) : null;
  const mask = cloudMask(img, {
    horizonRow: o.horizonRow,
    sunPx: o.daytime && o.pxPerDeg ? (o.sunPx ?? null) : null,
    pxPerDeg: o.pxPerDeg,
  });
  const regions = o.daytime ? baseTop(img, mask, CLOUD_REGION_MIN_PX, Y) : { baseTop: null, baseTopRegions: 0 };
  const spread = lumSpread(img, mask, Y);
  const noFov = !o.sunPx ? "no sun position given" : !o.pxPerDeg ? "no field of view: the ring can't be drawn" : null;
  return {
    sunRatio: sun ? sun.sunRatio : null,
    sunNearPx: sun?.near?.px ?? null,
    sunFarDeg: sun?.far?.deg ?? null,
    sunFarPx: sun?.far?.px ?? null,
    sunNote: o.sunPx && o.pxPerDeg ? (sun?.sunNote ?? null) : noFov,
    baseTop: regions.baseTop,
    baseTopRegions: regions.baseTopRegions,
    lumSpread: o.daytime ? spread.lumSpread : null,
    cloudPixels: o.daytime ? spread.cloudPixels : 0,
    horizonCalm: o.horizonRow === null || !o.pxPerDeg ? null : horizonCalm(img, o.horizonRow, o.pxPerDeg),
  };
}

/** `r` with its numbers rounded to `d` places, as lab-shots and lab-refs both write it (JSON-safe: no Infinity). */
export function roundedRatios(r: RatioMetrics, d = 4): RatioMetrics {
  const rnd = (x: number | null) => (x === null || !Number.isFinite(x) ? null : Number(x.toFixed(d)));
  return {
    ...r,
    sunRatio: rnd(r.sunRatio),
    sunFarDeg: r.sunFarDeg === null ? null : [r.sunFarDeg[0], r.sunFarDeg[1]],
    baseTop: rnd(r.baseTop),
    lumSpread: rnd(r.lumSpread),
    horizonCalm: rnd(r.horizonCalm),
  };
}
