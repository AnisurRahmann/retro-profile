/**
 * T16: the sky's light by direction, as 9 RGB spherical-harmonic coefficients (L2) of its cosine-weighted
 * irradiance E(n), for lighting.glsl.ts (uSkySH0..8).
 *
 * 1. skyRadiance(): a CPU port of background.glsl.ts' skyGradient(): the gradient by elevation, the horizon glow
 *    under the sun at sunrise/sunset with the cool anti-sun horizon opposite it (T16), T10's Mie aureole around the sun (and the moon at night). The constants are the
 *    shader's; tests/unit/vol-sky-sh.test.ts fails if the GLSL's literals change without this file.
 *    Below the horizon it is 0: the ground's light is lighting's separate ground-bounce term.
 * 2. projectSh(): L_lm = 4π/N · Σ L(ωᵢ) Y_lm(ωᵢ) over N Fibonacci directions (SH_POINTS).
 * 3. irradianceSh(): convolved with the clamped cosine (Ramamoorthi & Hanrahan 2001): band weights π, 2π/3, π/4.
 *    E(n) = Σ c_lm Y_lm(n) (evalSh). A constant sky L gives E = π·L in every direction.
 *
 * The basis uses the world axes as they are (+x east, +y up, +z north); L2 irradiance is exact for any orientation.
 */
import type { LabScene, Vec3 } from "@/components/sky/volumetric/types";

/** Everything skyGradient reads. */
export type SkyShInput = {
  zenith: Vec3;
  mid: Vec3;
  horizon: Vec3;
  sunDir: Vec3;
  sunColour: Vec3;
  sunElevDeg: number;
  sunVisible: number;
  coverage: number;
  moonDir: Vec3;
  moonFraction: number;
  moonVisible: number;
};

/** background.glsl.ts' constants (the test pins each against the GLSL source). */
export const SKY_SH_GLSL = {
  MIE_G: 0.76,
  MIE_K: 0.05,
  MIE_LOW: 0.35,
  MIE_TINT: 0.22,
  MOON_E: 0.056,
  OVERCAST_LO: 0.6,
  OVERCAST_HI: 0.95,
  MOON_COL: [0.791, 0.823, 0.888] as Vec3,
  /** The glow: ~76° in azimuth (rad divisor), 25° tall, falloff, strength, horizon gain. */
  GLOW_AZ: 1.3265,
  GLOW_EL: 25,
  GLOW_FALLOFF: 2.2,
  GLOW_MIX: 0.75,
  GLOW_GAIN: 1.331,
  /** T16's anti-sun horizon (with the glow). */
  ANTI_LO: 0.25,
  ANTI_HI: 0.85,
  ANTI_LIFT: 1.6,
  ANTI_WARM: 0.3,
} as const;

/** Fibonacci directions on the sphere. 1024: the aureole (g 0.76) is peaked, and 256 left its share 2–4% off (T16). */
export const SH_POINTS = 1024;
/** Recompute at most this often while the clock runs (setState always recomputes). */
export const SKY_SH_MIN_INTERVAL_MS = 60_000;

const PI = Math.PI;
const LUMA: Vec3 = [0.2126, 0.7152, 0.0722];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const norm2 = (x: number, z: number): [number, number] => {
  const l = Math.hypot(x, z);
  return l > 0 ? [x / l, z / l] : [1, 0];
};

export function skyShInputFor(scene: LabScene, coverage: number): SkyShInput {
  return {
    zenith: scene.sky.zenith,
    mid: scene.sky.mid,
    horizon: scene.sky.horizon,
    sunDir: scene.sun.dir,
    sunColour: scene.sun.colour,
    sunElevDeg: scene.sun.elDeg,
    sunVisible: scene.sun.visible,
    coverage,
    moonDir: scene.moon.dir,
    moonFraction: scene.moon.fraction,
    moonVisible: scene.moon.visible,
  };
}

function miePhase(c: number, g: number): number {
  const g2 = g * g;
  return (0.1193662 * (1 - g2) * (1 + c * c)) / ((2 + g2) * Math.pow(Math.max(1 + g2 - 2 * g * c, 1e-4), 1.5));
}

function aureole(rd: Vec3, l: Vec3, e: Vec3, c: Vec3): Vec3 {
  const ct = dot(rd, l);
  const lum = dot(e, LUMA);
  const cl = Math.max(dot(c, LUMA), 1e-5);
  const hue: Vec3 = [(c[0] / cl) * lum, (c[1] / cl) * lum, (c[2] / cl) * lum];
  const col = mix3(hue, e, Math.exp(-Math.acos(Math.min(1, Math.max(-1, ct))) / SKY_SH_GLSL.MIE_TINT));
  const p = miePhase(ct, SKY_SH_GLSL.MIE_G);
  return [col[0] * p, col[1] * p, col[2] * p];
}

/** background.glsl.ts' backgroundGlow / backgroundNight. */
const glowOf = (elDeg: number) => smoothstep(-8, -2, elDeg) * (1 - smoothstep(4, 10, elDeg));
const nightOf = (elDeg: number) => smoothstep(-6, -14, elDeg);

/** skyGradient(rd) for rd above the horizon; 0 below (the ground is lighting's bounce term). */
export function skyRadiance(s: SkyShInput, rd: Vec3): Vec3 {
  const e = Math.asin(Math.min(1, Math.max(-1, rd[1]))) * 57.29578;
  if (e < 0) return [0, 0, 0];
  const g0 = SKY_SH_GLSL;
  const glow = glowOf(s.sunElevDeg);
  const [sx, sz] = norm2(s.sunDir[0] + 1e-6, s.sunDir[2]);
  const [hx, hz] = norm2(rd[0] + 1e-6, rd[2]);
  let horizon = s.horizon;
  if (glow > 0.001) {
    const anti = smoothstep(g0.ANTI_LO, g0.ANTI_HI, 0.5 - 0.5 * (sx * hx + sz * hz));
    const lifted: Vec3 = [s.mid[0] * g0.ANTI_LIFT, s.mid[1] * g0.ANTI_LIFT, s.mid[2] * g0.ANTI_LIFT];
    horizon = mix3(s.horizon, mix3(lifted, s.horizon, g0.ANTI_WARM), glow * anti);
  }
  const low = mix3(horizon, s.mid, smoothstep(0, 18, e));
  let c = mix3(low, s.zenith, smoothstep(12, 75, e));
  if (glow > 0.001) {
    const daz = Math.acos(Math.min(1, Math.max(-1, sx * hx + sz * hz))) / SKY_SH_GLSL.GLOW_AZ;
    const del = e / SKY_SH_GLSL.GLOW_EL;
    const g = SKY_SH_GLSL.GLOW_GAIN;
    c = mix3(c, [s.horizon[0] * g, s.horizon[1] * g, s.horizon[2] * g], SKY_SH_GLSL.GLOW_MIX * glow * Math.exp(-(daz * daz + del * del) * SKY_SH_GLSL.GLOW_FALLOFF));
  }
  const clear = 1 - smoothstep(SKY_SH_GLSL.OVERCAST_LO, SKY_SH_GLSL.OVERCAST_HI, s.coverage);
  const k = SKY_SH_GLSL.MIE_K * clear * (SKY_SH_GLSL.MIE_LOW + (1 - SKY_SH_GLSL.MIE_LOW) * smoothstep(0, 12, s.sunElevDeg));
  const a = aureole(rd, s.sunDir, s.sunColour, c);
  const out: Vec3 = [c[0] + a[0] * k * s.sunVisible, c[1] + a[1] * k * s.sunVisible, c[2] + a[2] * k * s.sunVisible];
  const moon = nightOf(s.sunElevDeg) * s.moonVisible * s.moonFraction;
  if (moon > 0.001) {
    const me = SKY_SH_GLSL.MOON_COL.map((v) => v * SKY_SH_GLSL.MOON_E) as Vec3;
    const m = aureole(rd, s.moonDir, me, c);
    const w = SKY_SH_GLSL.MIE_K * clear * moon;
    out[0] += m[0] * w;
    out[1] += m[1] * w;
    out[2] += m[2] * w;
  }
  return out;
}

/** N points on the unit sphere, evenly spread (the golden-angle spiral). */
export function fibonacciSphere(n: number): Vec3[] {
  const ga = PI * (3 - Math.sqrt(5));
  return Array.from({ length: n }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    return [Math.cos(ga * i) * r, y, Math.sin(ga * i) * r] as Vec3;
  });
}

/** The 9 real SH basis functions (l ≤ 2) at a unit direction. */
export function shBasis(d: Vec3): number[] {
  const [x, y, z] = d;
  return [
    0.282095,
    0.488603 * y,
    0.488603 * z,
    0.488603 * x,
    1.092548 * x * y,
    1.092548 * y * z,
    0.315392 * (3 * z * z - 1),
    1.092548 * x * z,
    0.546274 * (x * x - y * y),
  ];
}

/** The band of each coefficient. */
const BAND = [0, 1, 1, 1, 2, 2, 2, 2, 2];
/** The clamped-cosine kernel per band: π, 2π/3, π/4. */
export const SH_COSINE = [PI, (2 * PI) / 3, PI / 4];

const DIRS = new Map<number, Vec3[]>();
const dirsFor = (n: number) => DIRS.get(n) ?? (DIRS.set(n, fibonacciSphere(n)), DIRS.get(n)!);

/** Radiance → 9 RGB coefficients L_lm. */
export function projectSh(radiance: (d: Vec3) => Vec3, n = SH_POINTS): Vec3[] {
  const out: Vec3[] = Array.from({ length: 9 }, () => [0, 0, 0]);
  const w = (4 * PI) / n;
  for (const d of dirsFor(n)) {
    const l = radiance(d);
    if (l[0] === 0 && l[1] === 0 && l[2] === 0) continue;
    const y = shBasis(d);
    for (let k = 0; k < 9; k++) {
      out[k]![0] += l[0] * y[k]! * w;
      out[k]![1] += l[1] * y[k]! * w;
      out[k]![2] += l[2] * y[k]! * w;
    }
  }
  return out;
}

/** L_lm → the coefficients of the cosine-weighted irradiance E(n). */
export function irradianceSh(l: Vec3[]): Vec3[] {
  return l.map((c, k) => {
    const a = SH_COSINE[BAND[k]!]!;
    return [c[0] * a, c[1] * a, c[2] * a] as Vec3;
  });
}

/** Σ c_lm Y_lm(n), clamped at 0 (L2 rings below a bright hemisphere). */
export function evalSh(c: Vec3[], n: Vec3): Vec3 {
  const y = shBasis(n);
  const out: Vec3 = [0, 0, 0];
  for (let k = 0; k < 9; k++) {
    out[0] += c[k]![0] * y[k]!;
    out[1] += c[k]![1] * y[k]!;
    out[2] += c[k]![2] * y[k]!;
  }
  return [Math.max(0, out[0]), Math.max(0, out[1]), Math.max(0, out[2])];
}

/** The sky's irradiance coefficients (uSkySH0..8). */
export function skyIrradianceSh(s: SkyShInput, n = SH_POINTS): Vec3[] {
  return irradianceSh(projectSh((d) => skyRadiance(s, d), n));
}

/**
 * The renderer's cache: `force` (a new state) recomputes now; otherwise at most once per SKY_SH_MIN_INTERVAL_MS, and
 * only when the input changed (the clock moved the sun).
 */
export function createSkySh() {
  let coeffs: Vec3[] | null = null;
  let key = "";
  let at = -Infinity;
  return {
    get(input: SkyShInput, nowMs: number, force = false): Vec3[] {
      const k = JSON.stringify(input);
      if (!coeffs || force || (k !== key && nowMs - at >= SKY_SH_MIN_INTERVAL_MS)) {
        coeffs = skyIrradianceSh(input);
        key = k;
        at = nowMs;
      }
      return coeffs;
    },
  };
}
