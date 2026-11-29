/**
 * The backing model's cloud term for the volumetric sky (I1, DECISIONS #308). Pure.
 *
 * backing.ts estimates the brightest sky behind each loose text from the renderer's CPU model; it knows the flat
 * clouds, not the volume. In VOL mode the home page gives it one conservative cloud behind every data-on-sky element
 * (any coverage > 0): the brightest plausible cloud for this sun elevation and type, derived from the lighting
 * constants (lighting.glsl.ts, mirrored here and pinned by tests/unit/vol-home.test.ts) and shown through
 * displayColor (common.glsl.ts: exposure 1, the soft shoulder above 0.8, sRGB):
 *
 * - cumulus and cumulonimbus: a sunlit face with no optical depth toward the light (τ = 0, the brightest sample),
 *   seen side-on (cos θ = 0), so radiance = key light × the 8 octaves of the dual-lobe phase, plus the sky light of
 *   a top (zenith × LIGHTING_SKY_SCALE) and the moon's floor. By day this is near-white whatever the hour.
 * - stratus: the deck's base from below at the least optical depth toward the sun the brief gives a deck (30 of
 *   30–120): the octaves at τ 30 plus the two-stream diffuse term 1 / (1 + ¾·τ·(1 − g)) at the zenith (CIE limb 1),
 *   plus the sky light. ~0.27 linear at noon, brighter than the deck measures in M4 (~0.35 display luma), so it errs
 *   toward more backing.
 * - The key light is the sun by day (sun colour by the REAL elevation × visibility × LIGHTING_SUN) or the moon
 *   (LIGHTING_MOON × fraction), whichever is brighter.
 *
 * Not modelled: lightning (off in VOL mode), the aerial haze (it only pulls clouds toward the horizon colour).
 */
import { toGamma, toLinear, type RGB } from "@/lib/sky/color";
import { sunColor } from "@/lib/sky/gradient";
import type { CloudType } from "@/components/sky/volumetric/types";

/** lighting.glsl.ts's constants this term uses (pinned to the shader source by a test). */
export const VOL_LIGHTING = {
  SUN: 16,
  MOON: 0.9,
  OCTAVES: 8,
  MS_A: 0.5,
  MS_B: 0.5,
  MS_C: 0.5,
  G_FORWARD: 0.8,
  G_BACK: -0.2,
  G_MIX: 0.5,
  DIFFUSE_G: 0.8,
  DIFFUSE_NEUTRAL: 0.5,
  SKY_SCALE: 0.25,
} as const;
/** The moonlight's tint in lighting.glsl.ts (vec3(0.75, 0.82, 1.0)). */
export const VOL_MOON_TINT: RGB = [0.75, 0.82, 1];
/** The least optical depth toward the sun the brief gives an overcast deck (BRIEF §5, "a deck's τ … is 30–120"). */
export const DECK_TAU = 30;
/** The brightest plausible view: side-lit (cos θ between the view ray and the light). */
export const BRIGHT_COS = 0;

const LUMA: RGB = [0.2126, 0.7152, 0.0722];
const dot = (a: RGB, b: RGB) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

function hg(c: number, g: number): number {
  const g2 = g * g;
  return (1 - g2) / (4 * Math.PI * Math.pow(Math.max(1 + g2 - 2 * g * c, 1e-4), 1.5));
}
const phase = (c: number, atten: number) =>
  hg(c, VOL_LIGHTING.G_FORWARD * atten) * (1 - VOL_LIGHTING.G_MIX) + hg(c, VOL_LIGHTING.G_BACK * atten) * VOL_LIGHTING.G_MIX;

/** lightingOctaves(τ, cos θ). */
export function octaves(tau: number, cos: number): number {
  let a = 1;
  let b = 1;
  let c = 1;
  let sum = 0;
  for (let k = 0; k < VOL_LIGHTING.OCTAVES; k++) {
    sum += a * Math.exp(-tau * b) * phase(cos, c);
    a *= VOL_LIGHTING.MS_A;
    b *= VOL_LIGHTING.MS_B;
    c *= VOL_LIGHTING.MS_C;
  }
  return sum;
}

/** common.glsl.ts displayColor, one channel (exposure 1): linear → sRGB 0..1. */
export function displayChannel(x: number): number {
  const over = Math.max(x - 0.8, 0);
  const c = Math.min(1, Math.max(0, Math.min(x, 0.8) + 0.2 * (1 - Math.exp(-over / 0.2))));
  return toGamma(c);
}

export type VolCloudInput = {
  type: CloudType;
  /** The real sun elevation (degrees) and the moon's. */
  sunElDeg: number;
  moonElDeg: number;
  moonFraction: number;
  /** The sky's zenith colour, sRGB 0..1 (gradient.ts). */
  zenith: RGB;
};

/** The brightest plausible volumetric cloud, linear RGB (before displayColor). */
export function volCloudLinear(i: VolCloudInput): RGB {
  const sunVis = smoothstep(-1.5, 1, i.sunElDeg);
  const moonW = smoothstep(-1, 1, i.moonElDeg) * i.moonFraction * (1 - sunVis);
  const sunLin = sunColor(Math.max(0, i.sunElDeg)).map(toLinear) as RGB;
  const sunKey = sunLin.map((v) => v * sunVis * VOL_LIGHTING.SUN) as RGB;
  const moonKey = VOL_MOON_TINT.map((v) => v * moonW * VOL_LIGHTING.MOON) as RGB;
  const key = dot(sunKey, LUMA) >= dot(moonKey, LUMA) ? sunKey : moonKey;
  const zen = i.zenith.map(toLinear) as RGB;
  const deck = i.type === "stratus";
  const tau = deck ? DECK_TAU : 0;
  const oct = octaves(tau, BRIGHT_COS);
  const lum = dot(key, LUMA);
  // The two-stream diffuse term (stratus only, lighting.glsl.ts LIGHTING_DIFFUSE_STRATUS 1, cumulus 0), at the zenith.
  const diffuse = deck ? Math.max(1 / (1 + 0.75 * tau * (1 - VOL_LIGHTING.DIFFUSE_G)) - Math.exp(-tau), 0) * (0.25 / Math.PI) : 0;
  return [0, 1, 2].map((k) => {
    const dc = key[k]! + (lum - key[k]!) * VOL_LIGHTING.DIFFUSE_NEUTRAL;
    return key[k]! * oct + dc * diffuse + zen[k]! * VOL_LIGHTING.SKY_SCALE + VOL_MOON_TINT[k]! * moonW * 0.03;
  }) as RGB;
}

/** The same, as displayed: sRGB 0..1 (what backing.ts composites). */
export function volCloudRgb(i: VolCloudInput): RGB {
  return volCloudLinear(i).map(displayChannel) as RGB;
}
