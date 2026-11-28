/**
 * Ported from @takram/three-clouds (MIT), packages/clouds/src/shaders/clouds.glsl, b012ad06d858fc035d88aacfd73f092f93c994e4
 * (sampleWeather, shapeAlteringFunction, getLayerDensity, sampleMedia), re-expressed in km for this lab (T12,
 * docs/volumetric/PORT.md). Licence: third_party/three-geospatial/LICENSE.
 *
 * Cloud density. Contract: GLSL_CONTRACT.density. One layer per weather-map type (stratus, cumulus, cumulonimbus):
 * the weather map's coverage (R) is filtered by takram's coverage remap against a height-shaped threshold, the shape
 * noise erodes it (its red channel read as inverse erosion), the detail noise erodes the edges (whippy at the base,
 * fluffy at the top), and the layer's linear density profile scales it. T12 removed T10's edge curve
 * (DENSITY_EDGE_POW / _CUT), the ragged base and the coverage floor: the surface now comes from the coverage filter
 * and the shape, not from a shaping power.
 */
export const densityGlsl = /* glsl */ `
// One SHAPE tile spans this many km (Worley cells of ~2.5 km at its lowest frequency).
const float DENSITY_SHAPE_KM = 10.0;
// A stratus deck samples SHAPE at this tile instead (cells of ~0.8 km), on axes turned by ~37° and mixed with this
// much of the 10-km field (T8), fading into the 10-km field past FAR_LO → FAR_HI km of ground distance.
const float DENSITY_SHAPE_KM_STRATUS = 3.2;
const float DENSITY_STRATUS_BIG = 0.2;
const float DENSITY_STRATUS_FAR_LO = 12.0;
const float DENSITY_STRATUS_FAR_HI = 35.0;
// One DETAIL tile (T10: 0.32 km; its fbm's cells are 160, 80 and 40 m).
const float DENSITY_DETAIL_KM = 0.32;
// takram: σ = density × scatteringCoefficient (1 m⁻¹ = 1000 km⁻¹), density = saturate(d × densityScale × profile).
const float DENSITY_PER_KM = 1000.0;
const float DENSITY_SCALE = 0.2;
// takram's coverage remap: factor = 1 − coverage × heightScale, density = remap(mix(R, 1, WIDTH), factor,
// factor + WIDTH). Our map's R already holds the clustering and the mean coverage (T2), so takram's global coverage is
// LO for broken skies (R = 0 stays clear at the layer's widest, ≤ 1 − WIDTH; R = 1 is a dense core) and rises to HI
// as the scene's coverage goes from OVERCAST_LO to OVERCAST_HI: at LO an overcast deck was broken into cells with
// blue lanes (the remap caps at 0.67 and the shape cuts through it).
const float DENSITY_COVERAGE = 0.4;
const float DENSITY_COVERAGE_HI = 0.9;
const float DENSITY_OVERCAST_LO = 0.6;
const float DENSITY_OVERCAST_HI = 0.95;
const float DENSITY_FILTER_WIDTH = 0.6;
// takram's shapeAlteringBias: heightScale = 1 − (2 h^BIAS − 1)², widest at h = 0.5^(1/BIAS) (14% up), round tops.
const float DENSITY_ALTER_BIAS = 0.35;
// takram's density profile: expTerm 0, linearTerm 0.75, constantTerm 0.25 (denser toward the top).
const float DENSITY_PROFILE_LINEAR = 0.75;
const float DENSITY_PROFILE_CONST = 0.25;
// shapeAmount and shapeDetailAmount (takram 1 and 1); a stratus deck takes half the detail so it stays continuous.
const float DENSITY_SHAPE_AMOUNT = 1.0;
const float DENSITY_DETAIL_AMOUNT = 1.0;
const float DENSITY_DETAIL_AMOUNT_STRATUS = 0.5;
// Layer depth (km) above the base for each type: stratus a thin deck, cumulus to VOL_CLOUD_TOP, Cb to VOL_CB_TOP.
const float DENSITY_DEPTH_STRATUS = 0.6;
// T13's base altitude: the map's A shifts each sample's base and profile by (A − 0.5) × this many km (A = 0.5 is no
// shift; T13 encodes ±0.3 km, cumulus ±0.25, Cb ±0.2, stratus ±0.08). On since the T13 merge; 0 ignores A.
const float DENSITY_BASE_ALT_KM = 0.6;
#define DENSITY_BASE_ALT 1
// Mip LOD (T10): log2(footprint / texel), footprint = distance × the display's pixel angle (T12: uViewport, so the
// ground truth and the real-time path see the same density, whatever the cloud target's scale).
// As DETAIL's LOD runs from LO to HI its fbm fades to MEAN, what its mips converge to (T10).
const float DENSITY_DETAIL_MEAN = 0.45;
const float DENSITY_DETAIL_FADE_LO = 2.0;
const float DENSITY_DETAIL_FADE_HI = 4.0;
// The detail field drifts and boils at this rate (km/s, apparent), on top of the wind.
const float DENSITY_DETAIL_DRIFT = 0.012;
// Tops lean downwind: the shape is sheared by this many km per km of height.
const float DENSITY_SHEAR = 0.35;

// Altitude (km above the ground) of p.
float densityAltitude(vec3 p) {
  return length(p - vec3(0.0, -VOL_EARTH_R, 0.0)) - VOL_EARTH_R;
}

vec4 densityWeather(vec3 p) {
  vec2 uv = p.xz / VOL_WEATHER_MAP_KM - uWeatherOffset;
  // Level 0 explicitly: the map has no mips, and this runs in the march's non-uniform loop (no derivatives).
  return textureLod(uWeather, uv, 0.0);
}

vec3 weatherAt(vec3 p) {
  return densityWeather(p).rgb;
}

// The base's shift (km) for a weather sample (T13's A channel).
float densityBaseOffset(vec4 w) {
#if DENSITY_BASE_ALT
  return (w.a - 0.5) * DENSITY_BASE_ALT_KM;
#else
  return 0.0;
#endif
}

// The layer's depth (km) for a weather-map type.
float densityDepth(float type) {
  float cu = VOL_CLOUD_TOP - VOL_CLOUD_BASE;
  return mix(mix(DENSITY_DEPTH_STRATUS, cu, smoothstep(0.0, 0.5, type)), VOL_CB_TOP - VOL_CLOUD_BASE, smoothstep(0.55, 1.0, type));
}

// Height fraction in the sample's own layer (can leave [0, 1] outside it).
float densityLayerFraction(float alt, vec4 w) {
  return (alt - VOL_CLOUD_BASE - densityBaseOffset(w)) / densityDepth(w.g);
}

float heightFraction(vec3 p) {
  return clamp(densityLayerFraction(densityAltitude(p), densityWeather(p)), 0.0, 1.0);
}

// takram's shapeAlteringFunction: a semicircle in h^bias, 0 at the base and the top.
float densityAlter(float h) {
  float x = clamp(pow(h, DENSITY_ALTER_BIAS) * 2.0 - 1.0, -1.0, 1.0);
  return 1.0 - x * x;
}

// The mip level for a footprint (km) on a texture whose texels are texelKm apart.
float densityLod(float footKm, float texelKm) {
  return log2(max(1.0, footKm / texelKm));
}

// One display pixel's footprint (km) at p.
float densityFootprint(vec3 p) {
  float pixel = 2.0 * atan(uTanHalfFov) / max(uViewport.y, 1.0);
  return length(p - uCamPos) * pixel;
}

vec4 densityShape(vec3 q, float type, float groundKm, float foot, float extra) {
  vec4 big = textureLod(uShape, q / DENSITY_SHAPE_KM, densityLod(foot, DENSITY_SHAPE_KM / VOL_SHAPE_SIZE) + extra);
  float a = max(smoothstep(0.0, 0.5, type), smoothstep(DENSITY_STRATUS_FAR_LO, DENSITY_STRATUS_FAR_HI, groundKm));
  if (a >= 1.0) return big;
  vec3 r = vec3(q.x * 0.8 - q.z * 0.6, q.y, q.x * 0.6 + q.z * 0.8);
  float lodCells = densityLod(foot, DENSITY_SHAPE_KM_STRATUS / VOL_SHAPE_SIZE) + extra;
  vec4 cells = mix(textureLod(uShape, r / DENSITY_SHAPE_KM_STRATUS, lodCells), big, DENSITY_STRATUS_BIG);
  return mix(cells, big, a);
}

// The weather density (takram sampleWeather) at altitude alt: 0 outside the layer.
float densityCoverage(float alt, vec4 w, out float h) {
  h = densityLayerFraction(alt, w);
  if (h <= 0.0 || h >= 1.0) return 0.0;
  // A cumulonimbus spreads into an anvil near its top: the semicircle is held open and the coverage raised.
  float anvil = smoothstep(0.75, 1.0, w.g) * smoothstep(0.62, 0.85, h);
  float hs = mix(densityAlter(h), 1.0, anvil);
  float local = mix(w.r, max(w.r, 0.85), anvil);
  float coverage = mix(DENSITY_COVERAGE, DENSITY_COVERAGE_HI, smoothstep(DENSITY_OVERCAST_LO, DENSITY_OVERCAST_HI, uCoverage));
  float factor = 1.0 - coverage * hs;
  return clamp(remap(mix(local, 1.0, DENSITY_FILTER_WIDTH), factor, factor + DENSITY_FILTER_WIDTH, 0.0, 1.0), 0.0, 1.0);
}

// The wind-advected, sheared sample point for the noise.
vec3 densityAdvect(vec3 p, float alt) {
  vec2 wind = uWeatherOffset * VOL_WEATHER_MAP_KM;
  vec2 windDir = length(uWindVel) > 1e-8 ? normalize(uWindVel) : vec2(0.0);
  return vec3(p.x - wind.x, alt, p.z - wind.y) - vec3(windDir.x, 0.0, windDir.y) * (alt - VOL_CLOUD_BASE) * DENSITY_SHEAR;
}

// Density with an explicit footprint (km): lod 0 full detail, lod ≥ 1 shape only (the detail at its mean) read
// (lod − 1) mip levels coarser. bsm.glsl.ts passes its texel as the footprint.
float densityAt(vec3 p, float lod, float foot) {
  float alt = densityAltitude(p);
  if (alt < VOL_CLOUD_BASE - 0.5 * DENSITY_BASE_ALT_KM || alt > VOL_CB_TOP + 0.5 * DENSITY_BASE_ALT_KM) return 0.0;
  vec4 w = densityWeather(p);
  float h;
  float d = densityCoverage(alt, w, h);
  if (d <= 0.0) return 0.0;

  vec3 q = densityAdvect(p, alt);
  vec4 s = densityShape(q, w.g, length(p.xz), foot, max(lod - 1.0, 0.0));
  // takram's shape channel: the Perlin-Worley remapped by its Worley fbm (our R and GBA), read as inverse erosion.
  float lowFbm = s.g * 0.625 + s.b * 0.25 + s.a * 0.125;
  float shape = clamp(remap(s.r, lowFbm - 1.0, 1.0, 0.0, 1.0), 0.0, 1.0);
  d = clamp(remap(d, (1.0 - shape) * DENSITY_SHAPE_AMOUNT, 1.0, 0.0, 1.0), 0.0, 1.0);
  if (d <= 0.0) return 0.0;

  float lodDetail = densityLod(foot, DENSITY_DETAIL_KM / VOL_DETAIL_SIZE);
  float fade = max(step(1.0, lod), smoothstep(DENSITY_DETAIL_FADE_LO, DENSITY_DETAIL_FADE_HI, lodDetail));
  float detail = DENSITY_DETAIL_MEAN;
  if (fade < 1.0) {
    vec2 windDir = length(uWindVel) > 1e-8 ? normalize(uWindVel) : vec2(0.0);
    vec3 drift = vec3(windDir.x, 0.4, windDir.y) * uTime * DENSITY_DETAIL_DRIFT;
    vec3 dn = textureLod(uDetail, (q - drift) / DENSITY_DETAIL_KM, lodDetail).rgb;
    detail = mix(dn.r * 0.625 + dn.g * 0.25 + dn.b * 0.125, DENSITY_DETAIL_MEAN, fade);
  }
  // Whippy at the bottom (detail⁶), fluffy at the top (1 − detail), takram's 0.2 → 0.4 height band.
  float modifier = mix(pow(detail, 6.0), 1.0 - detail, clamp((h - 0.2) / 0.2, 0.0, 1.0));
  modifier *= mix(DENSITY_DETAIL_AMOUNT_STRATUS, DENSITY_DETAIL_AMOUNT, smoothstep(0.1, 0.5, w.g));
  d = clamp(remap(d * 2.0, modifier * 0.5, 1.0, 0.0, 1.0), 0.0, 1.0);

  float profile = DENSITY_PROFILE_LINEAR * h + DENSITY_PROFILE_CONST;
  // Rain clouds are denser (the precipitation hook; lighting darkens their bases).
  return clamp(d * DENSITY_SCALE * profile, 0.0, 1.0) * DENSITY_PER_KM * (1.0 + w.b);
}

float cloudDensity(vec3 p, float lod) {
  return densityAt(p, lod, densityFootprint(p));
}

// An upper bound of cloudDensity's support for the empty-space probe (march's coarse steps, the GT's 100-m steps):
// weather and shape only, the detail's erosion at its weakest. Zero here means zero at every lod; negative means the
// weather itself is empty here (outside the layer or its coverage), where the march may take takram's long steps.
float densityProbe(vec3 p) {
  float alt = densityAltitude(p);
  if (alt < VOL_CLOUD_BASE - 0.5 * DENSITY_BASE_ALT_KM || alt > VOL_CB_TOP + 0.5 * DENSITY_BASE_ALT_KM) return -1.0;
  vec4 w = densityWeather(p);
  float h;
  float d = densityCoverage(alt, w, h);
  if (d <= 0.0) return -1.0;
  vec4 s = densityShape(densityAdvect(p, alt), w.g, length(p.xz), densityFootprint(p), 0.0);
  float lowFbm = s.g * 0.625 + s.b * 0.25 + s.a * 0.125;
  float shape = clamp(remap(s.r, lowFbm - 1.0, 1.0, 0.0, 1.0), 0.0, 1.0);
  return clamp(remap(d, (1.0 - shape) * DENSITY_SHAPE_AMOUNT, 1.0, 0.0, 1.0), 0.0, 1.0);
}
`;
