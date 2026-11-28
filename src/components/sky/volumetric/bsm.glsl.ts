/**
 * Ported from @takram/three-clouds (MIT), packages/clouds/src/shaders/shadow.frag and clouds.frag
 * (readShadowOpticalDepth), b012ad06d858fc035d88aacfd73f092f93c994e4, re-expressed in km (T12,
 * docs/volumetric/PORT.md). Licence: third_party/three-geospatial/LICENSE.
 *
 * The Beer shadow map (BSM). Contract: GLSL_CONTRACT.bsm. Three cascades centred on the camera's ground point
 * (±6, ±20, ±60 km), side by side in one RGBA16F atlas (3N × N). A texel is the column through the point
 * (x, BSM_PLANE_Y, z) along the key light, an oblique projection, so a low sun keeps the cascade's ground
 * resolution. Each texel holds, for its column marched from the top of the layer toward the ground: the front depth
 * d0 (the transmittance-weighted distance from the top, km), the mean extinction σ̄ over the cloudy samples
 * (km⁻¹) and the column's whole optical depth τmax (with takram's tail estimate). Lookup:
 * τ = min(τmax, σ̄ · max(dTop − offset − d0, 0)).
 *
 * The pipeline (targets.ts) draws a cascade only when it is stale (the wind has moved the field by more than half a
 * texel, or the light by more than 0.1°), at most one per frame, and shifts the lookup by the wind since that draw
 * (uBsmShift). uBsmLight is the light each cascade was drawn with.
 */
export const bsmGlsl = /* glsl */ `
uniform sampler2D uBsmMap;
uniform vec3 uBsmLight[3];
uniform vec2 uBsmShift[3];
uniform float uBsmSize;
uniform int uBsmValid;
uniform int uBsmCascade;

// The cascades' half-extents (km) around the camera's ground point.
const vec3 BSM_EXTENT = vec3(6.0, 20.0, 60.0);
// The projection plane's height (km): the middle of the cumulus layer.
const float BSM_PLANE_Y = 2.75;
// takram's shadow march: ≤ 50 iterations, step = clamp(length / 50, 100 m, 1000 m). takram exits at T ≤ 1e-4 and adds
// a tail estimate; T12 round 1 integrates the whole column instead (to τ ≥ BSM_TAU_MAX): the deepest octave sees τ/128,
// so a column cut at τ ≈ 9 left the bodies far brighter than the ground truth.
const int BSM_STEPS = 50;
const float BSM_MIN_STEP = 0.1;
const float BSM_MAX_STEP = 1.0;
// Inside cloud the column is integrated in fine steps (Nubis switching, like the primary march): takram's coarse step
// finds the cloud with the shape-only probe, steps back once, then BSM_FINE_STEP (or a quarter of the coarse step on a
// long, low-sun column) until BSM_EMPTY_RUN empty samples in a row. With the coarse step alone a dense deck's front
// depth and τmax landed on a per-texel 100 m grid: texel-sized blotches under C's deck (T12 round 4).
const float BSM_FINE_STEP = 0.05;
const int BSM_EMPTY_RUN = 4;
const int BSM_ITER = 160;
const float BSM_TAU_MAX = 300.0;
// Below this light elevation (sin) the oblique projection degenerates: no map (lighting falls back to a march).
const float BSM_MIN_LY = 0.05;
// The moon is the key light when the sun's weight is below this × the moon's (LIGHTING_MOON / LIGHTING_SUN).
const float BSM_MOON_RATIO = 0.05625;

float bsmHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

vec3 bsmKeyLight(out float moon) {
  float sunW = uSunVisible;
  float moonW = uMoonVisible * uMoonFraction * (1.0 - uSunVisible);
  moon = sunW >= moonW * BSM_MOON_RATIO ? 0.0 : 1.0;
  return moon > 0.5 ? uMoonDir : uSunDir;
}

// The layer's outer and inner radii above the ground (km), with T13's base-altitude slack.
float bsmTop() {
  return (uCloudType > 0.75 ? VOL_CB_TOP : VOL_CLOUD_TOP) + 0.5 * DENSITY_BASE_ALT_KM;
}

float bsmBase() {
  return VOL_CLOUD_BASE - 0.5 * DENSITY_BASE_ALT_KM;
}

vec4 bsmColumn(vec2 uv, int c) {
  vec3 l = uBsmLight[c];
  float e = BSM_EXTENT[c];
  vec3 q = vec3((uv.x * 2.0 - 1.0) * e, BSM_PLANE_Y, (uv.y * 2.0 - 1.0) * e);
  vec2 top = raySphere(q, l, VOL_EARTH_R + bsmTop());
  vec3 ro = q + l * top.y;
  vec3 rd = -l;
  vec2 base = raySphere(ro, rd, VOL_EARTH_R + bsmBase());
  float len = min(base.x > 0.0 ? base.x : top.y * 2.0, VOL_MAX_MARCH);
  float dtC = clamp(len / float(BSM_STEPS), BSM_MIN_STEP, BSM_MAX_STEP);
  float dtF = max(BSM_FINE_STEP, 0.25 * dtC);
  float texel = 2.0 * e / uBsmSize;
  // A fixed jitter per texel: temporally stable, like takram's structured sampling.
  float t = dtC * bsmHash(vec3(uv * uBsmSize, float(c) + 0.5));
  float sigmaSum = 0.0;
  float tau = 0.0;
  float tr = 1.0;
  float wd = 0.0;
  float wSum = 0.0;
  int n = 0;
  bool fine = false;
  int empty = 0;
  float back = 0.0;
  for (int i = 0; i < BSM_ITER; i++) {
    if (t > len) break;
    vec3 p = ro + rd * t;
    if (!fine) {
      if (densityProbe(p) > 0.0) {
        fine = true;
        empty = 0;
        t = max(back, t - dtC);
        continue;
      }
      t += dtC;
      continue;
    }
    float sigma = densityAt(p, 0.0, max(texel, densityFootprint(p)));
    if (sigma > 0.0) {
      sigmaSum += sigma;
      tau += sigma * dtF;
      tr *= exp(-sigma * dtF);
      wd += t * tr;
      wSum += tr;
      n++;
      empty = 0;
    } else if (++empty >= BSM_EMPTY_RUN) {
      fine = false;
    }
    if (tau >= BSM_TAU_MAX) break;
    t += dtF;
    back = t;
  }
  if (n == 0) return vec4(len, 0.0, 0.0, 1.0);
  return vec4(min(wd / max(wSum, 1e-6), len), sigmaSum / float(n), tau, 1.0);
}

float bsmOpticalDepth(vec3 p, float offset) {
  if (uBsmValid == 0) return -1.0;
  float m = 1.5 / uBsmSize;
  for (int c = 0; c < 3; c++) {
    vec3 l = uBsmLight[c];
    if (l.y < BSM_MIN_LY) return -1.0;
    vec3 ps = p - vec3(uBsmShift[c].x, 0.0, uBsmShift[c].y);
    vec3 q = ps - l * ((ps.y - BSM_PLANE_Y) / l.y);
    vec2 uv = q.xz / (2.0 * BSM_EXTENT[c]) + 0.5;
    if (any(lessThan(uv, vec2(m))) || any(greaterThan(uv, vec2(1.0 - m)))) continue;
    vec3 s = textureLod(uBsmMap, vec2((float(c) + uv.x) / 3.0, uv.y), 0.0).rgb;
    float dTop = raySphere(ps, l, VOL_EARTH_R + bsmTop()).y;
    return min(s.b, s.g * max(dTop - offset - s.r, 0.0));
  }
  return -1.0;
}
`;
