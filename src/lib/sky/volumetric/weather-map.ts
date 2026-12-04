/**
 * The weather map (owner T2): a pure, seeded CPU generator and its WebGL wrapper, typed in
 * src/components/sky/volumetric/types.ts (WeatherMapParams → WeatherMap).
 *
 * Channels (128×128 RGBA8): R coverage · G type (0 stratus, 0.5 cumulus, 1 cumulonimbus) ·
 * B precipitation · A the cloud-base offset (T13): A = 0.5 + offsetKm / BASE_RANGE_KM, with 0.5 the shaders'
 * own GEOMETRY.CLOUD_BASE. Until T12 reads it, the shaders sample .rgb and A changes nothing on screen.
 * The noise lattices wrap and the cells wrap, so the map tiles with no seam under REPEAT.
 * The base offset is a seeded low-frequency field (cells of 13.3 km) scaled by each texel's type; the forced cell
 * and its clear wedge pin it to 0 (A = 0.5).
 *
 * Coverage follows the brief's formula: cov = clamp(n·1.4 − (1 − coverage)·1.1, 0, 1), where n is
 * seeded, wrapped, low-frequency value noise shaped per type:
 * - stratus: one very low octave, levelled around a high mean → a smooth, near-uniform deck;
 * - cumulus: two octaves' product (clusters where both are high), turned into per-map percentiles
 *   and lifted into clear holes + dense clusters. The percentile step pins the histogram, so
 *   `coverage` is what types.ts says it is — the map's mean target — for every seed;
 * - cumulonimbus: the cumulus field with 1–2 seeded gaussian cells (radius 0.12–0.2 of the map)
 *   that raise coverage to 1 and stamp the cumulonimbus type; the patchy field stays cumulus-grade.
 * A forcedCell overrides coverage (≥ 0.95 at its centre) and type (0.5) at a map uv, wrapped across
 * the edges; its optional `clear` wedge (cloudAtSun=edge) zeroes coverage along the body's line of sight first. Precipitation follows the params, concentrated under high-coverage cells.
 */
import {
  CLOUD_TYPE_VALUE,
  GEOMETRY,
  WEATHER_MAP_SIZE,
  type CloudType,
  type CreateWeatherMap,
  type GenerateWeatherMap,
  type Vec2,
  type WeatherMapParams,
} from "@/components/sky/volumetric/types";

/**
 * The wind is time-lapsed so drift is visible in the lab: 15 km/h becomes 0.0625 km/s apparent,
 * crossing the 40-km tile in ~10.7 min (two frames 10 s apart differ by ~2 texels). T8 may retune.
 */
export const WIND_TIMELAPSE = 15;

// ── The generator's constants (tuned over seeds 1–64; see the hand-off) ──────────────────────────

/** Patchy octaves: a broad envelope (freq 4 → ~10 km features) times finer patches (freq 11 → ~3.6 km). */
const PATCHY_FREQ_LO = 4;
const PATCHY_FREQ_HI = 11;
/** n = 1 − LIFT·(1 − percentile)^POW, high-skewed with clear holes: at coverage 0.38 the field is 24% clear, 44% dense (> 0.5), mean 0.377. */
const PATCHY_LIFT = 0.9;
const PATCHY_POW = 2.15;
/** The stratus deck: one smooth swell (freq 3), z-scored to level 0.75 with a ±0.09 σ swing → near-uniform. */
const STRATUS_FREQ = 3;
const STRATUS_LEVEL = 0.75;
const STRATUS_SWING = 0.09;
/** Cell falloff: s = exp(−3·(d/r)²) falls to 5% at the cell's radius. */
const CELL_FALLOFF = 3;
/** Cumulonimbus cells: radius in map uv (the brief: 0.12–0.2 of the map). */
const CELL_MIN_RADIUS = 0.12;
const CELL_RADIUS_SPAN = 0.08;
/** The type channel blends from the field's type to the cell's across this band of cell strength. */
const CELL_TYPE_LO = 0.15;
const CELL_TYPE_HI = 0.6;
/** Precipitation ramps in over this coverage band, so it sits under the dense cells. */
const PRECIP_COVERAGE_LO = 0.45;
const PRECIP_COVERAGE_HI = 0.95;

// ── The cloud-base offset (T13): the A channel ────────────────────────────────────────────────────────────────

/**
 * A = 0.5 + offsetKm / BASE_RANGE_KM, clamped to 0..1: the byte's full range spans ±BASE_RANGE_KM around the
 * neutral 0.5. T12's shaders decode offsetKm = (A − 0.5) · BASE_RANGE_KM and lift or lower the cloud base by it.
 */
export const BASE_RANGE_KM = 0.6;
/**
 * The offset's amplitude in km, by the texel's type: how far a base can move. Cumulus the most (fair-weather bases
 * follow the ground), cumulonimbus a little less, stratus nearly flat.
 */
export const BASE_AMPLITUDE_KM: Record<CloudType, number> = { stratus: 0.08, cumulus: 0.25, cumulonimbus: 0.2 };
/**
 * The offset is one octave of value noise on a BASE_FREQ × BASE_FREQ lattice: cells of WEATHER_MAP_KM / BASE_FREQ km
 * (13.3 km), so the clouds of one cluster share a base and the next cluster's differs. On the shipped bytes, the
 * field's autocorrelation length (the tests define it) is 9.2–13.4 km over seeds 1–240, inside the brief's 8–15 km;
 * finer lattices, alone or added to this one, fell under 8 km for some of those seeds.
 */
const BASE_FREQ = 3;

/** offsetKm → the A channel's value (0..1). */
export const encodeBaseOffset = (offsetKm: number): number => clamp01(0.5 + offsetKm / BASE_RANGE_KM);
/** The A channel's value (0..1) → offsetKm (what T12's shaders compute). */
export const decodeBaseOffset = (a: number): number => (a - 0.5) * BASE_RANGE_KM;

const SIZE = WEATHER_MAP_SIZE;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const byte = (v: number) => Math.round(clamp01(v) * 255);
const smoothstep = (lo: number, hi: number, x: number) => {
  const t = clamp01((x - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};

/** A 32-bit mix of (seed, x, y) → [0, 1). x and y fold in multiplicatively, so seed⊕x can't collide. */
function hash01(seed: number, x: number, y: number): number {
  let h = (seed | 0) ^ Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 16), 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2545f491);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** A derived 32-bit lattice seed, so each octave sees a different shuffle of the same weather seed. */
const latticeSeed = (seed: number, salt: number) => (hash01(seed, salt, 0) * 4294967296) | 0;

/** A wrapped lattice of hash values: sampling it with mod-freq indices tiles the map seamlessly. */
function lattice(seed: number, freq: number): Float32Array {
  const a = new Float32Array(freq * freq);
  for (let j = 0; j < freq; j++) for (let i = 0; i < freq; i++) a[j * freq + i] = hash01(seed, i, j);
  return a;
}

/** Smoothstep-bilinear value noise on the wrapped lattice; u, v and u+1, v+1 give the same value. */
function sampleLattice(a: Float32Array, freq: number, u: number, v: number): number {
  const x = u * freq;
  const y = v * freq;
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const i0 = ((i % freq) + freq) % freq;
  const j0 = ((j % freq) + freq) % freq;
  const i1 = (i0 + 1) % freq;
  const j1 = (j0 + 1) % freq;
  const a00 = a[j0 * freq + i0]!;
  const a10 = a[j0 * freq + i1]!;
  const a01 = a[j1 * freq + i0]!;
  const a11 = a[j1 * freq + i1]!;
  return (a00 + (a10 - a00) * sx) * (1 - sy) + (a01 + (a11 - a01) * sx) * sy;
}

/** Each texel's percentile in the map (0..1). The pattern stays the seed's; the histogram is pinned. */
function percentiles(v: Float32Array): Float32Array {
  const sorted = Float32Array.from(v).sort();
  return Float32Array.from(v, (x) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid]! < x) lo = mid + 1;
      else hi = mid;
    }
    return (lo + 0.5) / sorted.length;
  });
}

/** The patchy field (cumulus and the cumulonimbus base): the two octaves' product, ranked, lifted. */
function patchyField(seed: number): Float32Array {
  const a = lattice(latticeSeed(seed, 101), PATCHY_FREQ_LO);
  const b = lattice(latticeSeed(seed, 102), PATCHY_FREQ_HI);
  const raw = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    const v0 = (y + 0.5) / SIZE;
    const row = y * SIZE;
    for (let x = 0; x < SIZE; x++) {
      const u0 = (x + 0.5) / SIZE;
      raw[row + x] = 2 * sampleLattice(a, PATCHY_FREQ_LO, u0, v0) * sampleLattice(b, PATCHY_FREQ_HI, u0, v0);
    }
  }
  return Float32Array.from(percentiles(raw), (u) => 1 - PATCHY_LIFT * Math.pow(Math.max(0, 1 - u), PATCHY_POW));
}

/** The stratus deck: one very low octave, z-scored to the same level and width for every seed. */
function stratusField(seed: number): Float32Array {
  const a = lattice(latticeSeed(seed, 103), STRATUS_FREQ);
  const raw = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    const v0 = (y + 0.5) / SIZE;
    const row = y * SIZE;
    for (let x = 0; x < SIZE; x++) raw[row + x] = sampleLattice(a, STRATUS_FREQ, (x + 0.5) / SIZE, v0);
  }
  let mean = 0;
  for (const x of raw) mean += x;
  mean /= raw.length;
  let variance = 0;
  for (const x of raw) variance += (x - mean) * (x - mean);
  const sd = Math.sqrt(variance / raw.length) || 1e-6;
  return Float32Array.from(raw, (x) => clamp01(STRATUS_LEVEL + STRATUS_SWING * ((x - mean) / sd)));
}

/** The patchy field's type: a cumulonimbus sky is a cumulus field with embedded CB cells. */
const fieldType = (t: CloudType) => (t === "stratus" ? CLOUD_TYPE_VALUE.stratus : CLOUD_TYPE_VALUE.cumulus);

/** The amplitude at a type-channel value, interpolated between the three types as the type channel itself blends. */
function baseAmplitudeKm(typeValue: number): number {
  const mid = CLOUD_TYPE_VALUE.cumulus;
  if (typeValue <= mid) {
    const k = typeValue / mid;
    return BASE_AMPLITUDE_KM.stratus + k * (BASE_AMPLITUDE_KM.cumulus - BASE_AMPLITUDE_KM.stratus);
  }
  const k = (typeValue - mid) / (CLOUD_TYPE_VALUE.cumulonimbus - mid);
  return BASE_AMPLITUDE_KM.cumulus + k * (BASE_AMPLITUDE_KM.cumulonimbus - BASE_AMPLITUDE_KM.cumulus);
}

/**
 * The base-offset field, −1..1: smoothstep value noise on a BASE_FREQ lattice, re-scaled per map so that its
 * lowest and highest lattice values are −1 and 1 (the interpolated noise never passes its lattice values). Every
 * seed then spans its whole amplitude.
 */
function baseField(seed: number): Float32Array {
  const a = lattice(latticeSeed(seed, 104), BASE_FREQ);
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of a) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const k = 2 / (hi - lo || 1);
  const out = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    const v0 = (y + 0.5) / SIZE;
    const row = y * SIZE;
    for (let x = 0; x < SIZE; x++) out[row + x] = (sampleLattice(a, BASE_FREQ, (x + 0.5) / SIZE, v0) - lo) * k - 1;
  }
  return out;
}

/**
 * The forced cell pins the base offset (km) to 0 through its footprint: fully where the stamp's strength is still
 * what it is at the cell's radius, fading with the stamp's own tail beyond it.
 */
const CELL_PIN_LO = 0.005;
const CELL_PIN_HI = Math.exp(-CELL_FALLOFF);

/**
 * One gaussian cell at map uv (u, v), radius in uv, wrapped across the edges (toroidal distance):
 * coverage = max(cov, s) with s = exp(−CELL_FALLOFF·(d/r)²), and the type channel blended to
 * `typeValue` through the dense core. A radius of 0 is a point cell (only its centre texel).
 * With `off` (the base offset in km) the cell also pins it to 0 (T13: the forced cell; the storm cells don't).
 */
function stampCell(
  cov: Float32Array,
  type: Float32Array,
  u: number,
  v: number,
  radius: number,
  typeValue: number,
  off?: Float32Array,
): void {
  const invR2 = radius > 0 ? 1 / (radius * radius) : Number.POSITIVE_INFINITY;
  for (let y = 0; y < SIZE; y++) {
    let dv = Math.abs((y + 0.5) / SIZE - v);
    dv = Math.min(dv, 1 - dv);
    const row = y * SIZE;
    for (let x = 0; x < SIZE; x++) {
      let du = Math.abs((x + 0.5) / SIZE - u);
      du = Math.min(du, 1 - du);
      const d2 = du * du + dv * dv;
      const s = d2 === 0 ? 1 : Math.exp(-CELL_FALLOFF * d2 * invR2);
      const i = row + x;
      if (s > cov[i]!) cov[i] = s;
      const blend = smoothstep(CELL_TYPE_LO, CELL_TYPE_HI, s);
      type[i] = type[i]! + (typeValue - type[i]!) * blend;
      if (off) off[i] = off[i]! * (1 - smoothstep(CELL_PIN_LO, CELL_PIN_HI, s));
    }
  }
}

/** The clear wedge's soft edge: coverage is kept in full beyond its half-width, removed inside this fraction of it. */
const CLEAR_SOFT = 0.45;

/**
 * Clears coverage inside the forced cell's wedge (cloudAtSun=edge): a segment (u0, v0) → (u1, v1) in map uv, half-width
 * r0 → r1 along it, measured to the nearest wrapped copy of each texel (the segment may be most of the map long).
 * The base offset `off` (km) is scaled by the same factor, so it is 0 wherever the wedge clears the sky and the
 * field's again wherever the coverage is kept.
 */
function stampClear(
  cov: Float32Array,
  off: Float32Array,
  c: NonNullable<NonNullable<WeatherMapParams["forcedCell"]>["clear"]>,
): void {
  const su = c.u1 - c.u0;
  const sv = c.v1 - c.v0;
  const len2 = su * su + sv * sv || 1e-12;
  for (let y = 0; y < SIZE; y++) {
    const row = y * SIZE;
    for (let x = 0; x < SIZE; x++) {
      let keep = 1;
      for (let ku = -1; ku <= 1; ku++) {
        for (let kv = -1; kv <= 1; kv++) {
          const pu = (x + 0.5) / SIZE + ku - c.u0;
          const pv = (y + 0.5) / SIZE + kv - c.v0;
          const f = Math.min(1, Math.max(0, (pu * su + pv * sv) / len2));
          const d = Math.hypot(pu - f * su, pv - f * sv);
          const r = c.r0 + (c.r1 - c.r0) * f;
          keep = Math.min(keep, smoothstep(r * CLEAR_SOFT, r, d));
        }
      }
      cov[row + x] = cov[row + x]! * keep;
      off[row + x] = off[row + x]! * keep;
    }
  }
}

/** 1–2 seeded cumulonimbus cells: radius 0.12–0.2 of the map, centres anywhere, type stamped to 1. */
function stampStormCells(cov: Float32Array, type: Float32Array, seed: number): void {
  const count = hash01(seed, 201, 0) < 0.5 ? 1 : 2;
  for (let ci = 0; ci < count; ci++) {
    stampCell(
      cov,
      type,
      hash01(seed, 210 + ci, 1),
      hash01(seed, 210 + ci, 2),
      CELL_MIN_RADIUS + CELL_RADIUS_SPAN * hash01(seed, 210 + ci, 3),
      CLOUD_TYPE_VALUE.cumulonimbus,
    );
  }
}

export const generateWeatherMap: GenerateWeatherMap = (p) => {
  const n = p.type === "stratus" ? stratusField(p.seed) : patchyField(p.seed);
  const texels = SIZE * SIZE;
  const cov = new Float32Array(texels);
  // The brief's formula: coverage = clamp(lowFreqNoise·1.4 − (1 − coverage)·1.1, 0, 1).
  for (let i = 0; i < texels; i++) cov[i] = clamp01(n[i]! * 1.4 - (1 - p.coverage) * 1.1);
  const type = new Float32Array(texels).fill(fieldType(p.type));
  if (p.type === "cumulonimbus") stampStormCells(cov, type, p.seed);
  // The base offset (T13) is the field scaled by the type each texel ended up with.
  const base = baseField(p.seed);
  const off = Float32Array.from(type, (t, i) => baseAmplitudeKm(t) * base[i]!);
  if (p.forcedCell?.clear) stampClear(cov, off, p.forcedCell.clear);
  if (p.forcedCell) stampCell(cov, type, p.forcedCell.u, p.forcedCell.v, p.forcedCell.radius, CLOUD_TYPE_VALUE.cumulus, off);
  const out = new Uint8Array(texels * 4);
  for (let i = 0; i < texels; i++) {
    out[4 * i] = byte(cov[i]!);
    out[4 * i + 1] = byte(type[i]!);
    out[4 * i + 2] = byte(p.precipitation * smoothstep(PRECIP_COVERAGE_LO, PRECIP_COVERAGE_HI, cov[i]!));
    out[4 * i + 3] = byte(encodeBaseOffset(off[i]!));
  }
  return out;
};

// ── The WebGL wrapper ────────────────────────────────────────────────────────────────────────────

/** The field's velocity in map uv per second: the wind blows toward fromDeg + 180 (u east, v north). */
export function windVelocity(windKmh: number, windFromDeg: number): Vec2 {
  const to = ((windFromDeg + 180) * Math.PI) / 180;
  const uvPerSec = ((windKmh / 3600) * WIND_TIMELAPSE) / GEOMETRY.WEATHER_MAP_KM;
  return [Math.sin(to) * uvPerSec, Math.cos(to) * uvPerSec];
}

/** The params that change the map's bytes. The wind only scrolls the field, so it never regenerates. */
const fieldChanged = (a: WeatherMapParams | null, b: WeatherMapParams): boolean =>
  !a ||
  a.type !== b.type ||
  a.coverage !== b.coverage ||
  a.precipitation !== b.precipitation ||
  a.seed !== b.seed ||
  a.forcedCell?.u !== b.forcedCell?.u ||
  a.forcedCell?.v !== b.forcedCell?.v ||
  a.forcedCell?.radius !== b.forcedCell?.radius ||
  JSON.stringify(a.forcedCell?.clear) !== JSON.stringify(b.forcedCell?.clear);

export const createWeatherMap: CreateWeatherMap = (gl, initial) => {
  const texture = gl.createTexture()!;
  let params: WeatherMapParams | null = null;
  const upload = (p: WeatherMapParams) => {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      WEATHER_MAP_SIZE,
      WEATHER_MAP_SIZE,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      generateWeatherMap(p),
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  };
  const wrap = (x: number) => ((x % 1) + 1) % 1;
  const map = {
    texture,
    offset: [0, 0] as [number, number],
    velocity: [0, 0] as [number, number],
    update(dtSec: number) {
      map.offset[0] = wrap(map.offset[0] + map.velocity[0] * dtSec);
      map.offset[1] = wrap(map.offset[1] + map.velocity[1] * dtSec);
    },
    setParams(p: WeatherMapParams) {
      map.velocity = windVelocity(p.windKmh, p.windFromDeg);
      if (!fieldChanged(params, p)) return;
      params = { ...p };
      upload(p);
    },
    dispose() {
      gl.deleteTexture(texture);
    },
  };
  map.setParams(initial);
  return map;
};
