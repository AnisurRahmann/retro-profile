/**
 * Ported from @takram/three-clouds (MIT), packages/clouds/src/shaders/clouds.frag (marchClouds: the stepping, the
 * energy-conserving integral, the front depth), b012ad06d858fc035d88aacfd73f092f93c994e4, re-expressed in km (T12,
 * docs/volumetric/PORT.md). Licence: third_party/three-geospatial/LICENSE.
 *
 * The primary march. Contract: GLSL_CONTRACT.march. takram's stepping (50 m minimum, 1 km maximum, the step growing
 * 1% per iteration from 50 m + 1% of the entry distance), with Nubis-style switching (Schneider 2017): coarse steps
 * read only the weather and the shape (densityProbe, an upper bound of the density's support); on the first hit the
 * march steps back once and goes on at the fine step with the full density and lighting; after MARCH_EMPTY_RUN empty
 * fine samples it returns to coarse steps. The start is jittered per pixel per march (blue noise + the golden-ratio
 * sequence). Iterations are capped per tier (VOL_STEPS). Integration: Hillaire's energy-conserving form, each sample
 * adding T · L · (1 − e^(−σ·Δt)).
 *
 * VOL_GT (the ground truth): 10 m (or half a pixel's footprint, if longer) inside the shape's support, each step's
 * length jittered, 50–150 m probes in empty air, ≤ 8000 iterations, a
 * fresh hash jitter every frame, and lighting by brute force (lighting.glsl.ts). T15 fixed its contour lines.
 */
export const marchGlsl = /* glsl */ `
// takram: minStepSize 50 m, maxStepSize 1000 m, perspectiveStepScale 1.01 (the step starts at 50 m + 1% of the entry
// distance and grows 1% an iteration). T12 calibration round 1: the fine step starts at 50 m + NEAR × the entry
// distance and grows by GROWTH, because takram's 1% gave 100–150-m steps at A's 5–10 km and smeared thin fringes
// against the ground truth; the coarse step keeps takram's growth.
const float MARCH_MIN_STEP = 0.05;
const float MARCH_MAX_STEP = 1.0;
const float MARCH_PERSPECTIVE = 1.01;
const float MARCH_NEAR = 0.003;
const float MARCH_GROWTH = 1.003;
// A coarse step inside the weather's support is this many fine steps (Nubis: 2; round 1: 4 skipped thin fringes); where
// the weather itself is empty, takram's step (50 m + 1% of the distance) × MARCH_SKIP, ≤ MARCH_MAX_STEP. This many
// empty fine samples in a row → coarse again.
const float MARCH_COARSE = 2.0;
const float MARCH_SKIP = 4.0;
const int MARCH_EMPTY_RUN = 8;
// VOL_GT: the fine and empty-air steps (km) and the iteration cap. Inside the shape's support every step is 10 m.
// T15: T12 let the step grow 2× a step up to 100 m in thin cloud, so the sample after a long step landed up to 100 m
// inside the next dense body at a phase the 10-m start jitter barely moved: the skipped surface showed as contour lines
// on lit flanks ("streaks", M3), in the GT only (the real-time reference of the same field has none). Empty air is
// probed at 100 m on average, each probe's length drawn from 50–150 m (the golden-ratio sequence) so a thin sliver of
// support is missed at random, not on a lattice. The cap allows 80 km of 10-m steps (horizon rays through thin cloud).
const float MARCH_GT_FINE = 0.01;
const float MARCH_GT_EMPTY = 0.1;
const int MARCH_GT_ITER = 8000;
// T15: beyond ~16 km a 10-m step is far finer than a pixel (B's horizon rays cross ~300 km of the layer, and one such
// 32-px tile outlasted the GPU's timeout and lost the context), so the fine step is at least this fraction of the
// pixel's footprint at the sample's distance. Every fine step's length is drawn from 0.5–1.5 × that (the R2
// sequence's second axis), so the samples never sit on a lattice either.
const float MARCH_GT_FOOT = 0.5;

// The view ray's span inside the cloud shell (tStart, tEnd); tEnd <= tStart = no clouds on this ray.
vec2 marchSpan(vec3 ro, vec3 rd) {
  float top = VOL_EARTH_R + bsmTop();
  float bottom = VOL_EARTH_R + bsmBase();
  float alt = length(ro - vec3(0.0, -VOL_EARTH_R, 0.0)) - VOL_EARTH_R;
  vec2 ground = raySphere(ro, rd, VOL_EARTH_R);
  vec2 inner = raySphere(ro, rd, bottom);
  vec2 outer = raySphere(ro, rd, top);
  vec2 span = vec2(0.0, -1.0);
  if (alt < bsmBase()) {
    // Below the base (the lab's camera): from the base up to the top, unless the ground is in the way.
    if (ground.x > 0.0) return span;
    span = vec2(inner.y, outer.y);
  } else if (alt < bsmTop()) {
    span = vec2(0.0, inner.x > 0.0 ? inner.x : outer.y);
  } else {
    if (outer.y < 0.0) return span;
    span = vec2(max(outer.x, 0.0), inner.x > 0.0 ? inner.x : outer.y);
  }
  span.x = max(span.x, 0.0);
  span.y = min(span.y, span.x + VOL_MAX_MARCH);
  return span;
}

// The in-shader debug views (SHADER_DEBUG_VIEWS; uDebug = index + 1). rgb is shown on its own (transmittance 0).
vec4 marchDebug(vec3 ro, vec3 rd, vec2 span, float tr, float tau, float light) {
  vec3 p = ro + rd * span.x;
  if (uDebug == 1) return vec4(span.y > span.x ? weatherAt(p) : vec3(0.0), 0.0);
  if (uDebug == 2) return vec4(vec3(1.0 - exp(-tau * 0.25)), 0.0);
  if (uDebug == 3) return vec4(vec3(tr), 0.0);
  if (uDebug == 4) return vec4(vec3(light), 0.0);
  if (uDebug == 6) {
    // The shadow map's atlas, the three cascades side by side: front depth / 10 km, mean σ / 200, τmax / 50.
    vec3 s = textureLod(uBsmMap, gl_FragCoord.xy / uResolution, 0.0).rgb;
    return vec4(s.r / 10.0, s.g / 200.0, s.b / 50.0, 0.0);
  }
  if (uDebug == 7) {
    // T13's base altitude: the weather map's A where the ray enters the layer (0.5 = no shift).
    return vec4(span.y > span.x ? vec3(densityWeather(p).a) : vec3(0.0), 0.0);
  }
  return vec4(vec3(gCloudDist / 120.0), 0.0);
}

float marchJitter() {
#ifdef VOL_GT
  return bsmHash(vec3(gl_FragCoord.xy, float(uFrame) + 0.5));
#else
  return blueNoise(gl_FragCoord.xy);
#endif
}

vec4 marchClouds(vec3 ro, vec3 rd) {
  gCloudDist = 0.0;
  vec2 span = marchSpan(ro, rd);
  vec3 col = vec3(0.0);
  float tr = 1.0;
  float tau = 0.0;
  float light = 0.0;
  float wSum = 0.0;

  if (span.y > span.x) {
    float jitter = marchJitter();
#ifdef VOL_GT
    float fine = MARCH_GT_FINE;
    float growth = 1.0;
    const int iter = MARCH_GT_ITER;
#else
    float fine = MARCH_MIN_STEP + MARCH_NEAR * span.x;
    float growth = MARCH_GROWTH;
    const int iter = VOL_STEPS;
#endif
    bool coarse = true;
    int empty = 0;
    float t = span.x + fine * jitter;
    // The step back after a hit never goes behind the last fine sample (else coarse and fine could ping-pong).
    float sampled = t;
    for (int i = 0; i < iter; i++) {
      if (t > span.y) break;
      vec3 p = ro + rd * t;
      if (coarse) {
        float probe = densityProbe(p);
#ifdef VOL_GT
        float big = MARCH_GT_EMPTY * (0.5 + fract(jitter + float(i) * 0.61803399));
#else
        float big = probe < 0.0 ? min((MARCH_MIN_STEP + (MARCH_PERSPECTIVE - 1.0) * t) * MARCH_SKIP, MARCH_MAX_STEP) : fine * MARCH_COARSE;
#endif
        if (probe > 0.0) {
          // A hit: step back once and go on at the fine step.
          coarse = false;
          empty = 0;
#ifdef VOL_GT
          fine = MARCH_GT_FINE;
#endif
          t = max(sampled, t - big);
          continue;
        }
        t += big;
        fine *= growth;
        continue;
      }
      float sigma = cloudDensity(p, 0.0);
#ifdef VOL_GT
      float dt = max(fine, t * MARCH_GT_FOOT * 2.0 * uTanHalfFov / max(uViewport.y, 1.0)) *
        (0.5 + fract(jitter * 7.31 + float(i) * 0.75487767));
#else
      float dt = fine;
#endif
      if (sigma > 0.0) {
        empty = 0;
        float a = exp(-sigma * dt);
        vec3 L = cloudRadiance(p, rd, sigma);
        float w = tr * (1.0 - a);
        col += L * w;
        gCloudDist += t * w;
        wSum += w;
        light += dot(L, vec3(0.2126, 0.7152, 0.0722)) * w;
        tau += sigma * dt;
        tr *= a;
        if (tr < VOL_MIN_TRANSMITTANCE) break;
      } else if (++empty >= MARCH_EMPTY_RUN) {
        coarse = true;
      }
      t += dt;
      sampled = t;
      fine *= growth;
    }
    gCloudDist = wSum > 0.0 ? gCloudDist / wSum : 0.0;
    light = wSum > 0.0 ? light / wSum : 0.0;
  }

  if (uDebug > 0) return marchDebug(ro, rd, span, tr, tau, light);
  return applyAerial(vec4(col, tr), rd, gCloudDist);
}
`;
