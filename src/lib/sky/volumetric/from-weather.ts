/**
 * The home page's weather → the volumetric renderer's cloud params (I1, DECISIONS #304). Pure.
 *
 * Input: exactly what the home page has: /api/sylhet's SylhetWeather (src/lib/sky/weather.ts), with any ?wx= / &cloud=
 * / &wind= / &from= override already applied (store.ts effectiveWeather), and the instant drawn. The API carries the
 * TOTAL cloud cover only (Open-Meteo `cloud_cover`; no low/mid layers), so coverage comes from it.
 *
 * | Field | Rule |
 * | --- | --- |
 * | type | cumulonimbus: WMO 95–99 (or condition "thunder"). stratus: cover ≥ 0.85, or WMO 3 (overcast), 45/48 (fog), 51–57 (drizzle) (or those conditions). Else cumulus |
 * | coverage | cumulus: cover, clamped to 0..0.8 (0.38 ≈ the lab's A: 43% of the zenith covered; above 0.8 the density's broken-sky ramp reads as a deck). stratus: 0.9 + 0.1 × smoothstep(0.85, 1, cover) → 0.9..1 (the lab's C is 0.95). cumulonimbus: 0.55 + 0.25 × cover → 0.55..0.8 (its cells add the towers) |
 * | precipitation | max(1 − e^(−mm / 5), the condition's floor: drizzle 0.1, rain 0.4, heavy rain 0.7, thunder 0.7). 0.5 mm → 0.1, 2 mm → 0.33, 4.6 mm → 0.6 |
 * | windKmh | the API's, clamped to the lab's 0..60 |
 * | windFromDeg | the API's (meteorological FROM bearing, the lab's convention: 270 drifts toward +u, east), wrapped to 0..360 |
 * | seed | FNV-1a of the Asia/Dhaka date "YYYY-MM-DD", folded to 1..2^31−1: one cloud field per Dhaka day |
 */
import type { CloudType } from "@/components/sky/volumetric/types";
import { dhakaParts } from "@/lib/sky/time";
import type { Condition, SylhetWeather } from "@/lib/sky/weather";

export type VolWeather = {
  type: CloudType;
  coverage: number;
  precipitation: number;
  windKmh: number;
  windFromDeg: number;
  seed: number;
};

/** The renderer's coverage range per type (the table above). */
export const COVERAGE_RANGE: Record<CloudType, readonly [number, number]> = {
  cumulus: [0, 0.8],
  stratus: [0.9, 1],
  cumulonimbus: [0.55, 0.8],
};
/** Cover at or above this is a deck (stratus). */
export const STRATUS_COVER = 0.85;
/** Precipitation floors by condition, so a forced ?wx=rain rains even when the API's mm are 0. */
export const PRECIP_FLOOR: Partial<Record<Condition, number>> = { drizzle: 0.1, rain: 0.4, "heavy-rain": 0.7, thunder: 0.7 };
/** mm (the hour's precipitation) → 0..1: 1 − e^(−mm / PRECIP_MM). */
export const PRECIP_MM = 5;
export const WIND_MAX_KMH = 60;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

const isThunder = (code: number | null, c: Condition) => (code !== null && code >= 95 && code <= 99) || c === "thunder";
const isDeckCode = (code: number | null, c: Condition) =>
  (code !== null && (code === 3 || code === 45 || code === 48 || (code >= 51 && code <= 57))) ||
  c === "overcast" ||
  c === "fog" ||
  c === "drizzle";

export function cloudTypeFor(w: Pick<SylhetWeather, "code" | "condition" | "cloudCover">): CloudType {
  if (isThunder(w.code, w.condition)) return "cumulonimbus";
  if (w.cloudCover >= STRATUS_COVER || isDeckCode(w.code, w.condition)) return "stratus";
  return "cumulus";
}

export function coverageFor(type: CloudType, cover: number): number {
  const c = clamp(cover, 0, 1);
  const [lo, hi] = COVERAGE_RANGE[type];
  if (type === "stratus") return lo + (hi - lo) * smoothstep(STRATUS_COVER, 1, c);
  if (type === "cumulonimbus") return lo + (hi - lo) * c;
  return clamp(c, lo, hi);
}

export function precipitationFor(mm: number, c: Condition): number {
  const fromMm = mm > 0 ? 1 - Math.exp(-mm / PRECIP_MM) : 0;
  return clamp(Math.max(fromMm, PRECIP_FLOOR[c] ?? 0), 0, 1);
}

/** FNV-1a (32-bit) of the Dhaka date, folded into 1..2^31 − 1 (never 0). */
export function dhakaDaySeed(at: Date): number {
  const { y, m, d } = dhakaParts(at);
  const key = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h % 0x7ffffffe) + 1;
}

export function volWeatherFrom(w: SylhetWeather, at: Date): VolWeather {
  const type = cloudTypeFor(w);
  return {
    type,
    coverage: coverageFor(type, w.cloudCover),
    precipitation: precipitationFor(w.precipMm, w.condition),
    windKmh: clamp(Number.isFinite(w.windKmh) ? w.windKmh : 0, 0, WIND_MAX_KMH),
    windFromDeg: ((((Number.isFinite(w.windFromDeg) ? w.windFromDeg : 0) % 360) + 360) % 360),
    seed: dhakaDaySeed(at),
  };
}
