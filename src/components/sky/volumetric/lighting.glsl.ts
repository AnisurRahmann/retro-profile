/**
 * Ported from @takram/three-clouds (MIT), packages/clouds/src/shaders/clouds.frag (marchOpticalDepth,
 * approximateMultipleScattering, approximateRadianceFromGround, the sky-light and powder terms of marchClouds),
 * b012ad06d858fc035d88aacfd73f092f93c994e4, re-expressed in km (T12, docs/volumetric/PORT.md). Licence:
 * third_party/three-geospatial/LICENSE.
 *
 * Cloud lighting. Contract: GLSL_CONTRACT.lighting. Per sample: the key light through the optical depth of a short
 * jittered march toward it plus the Beer shadow map beyond (bsm.glsl.ts), turned into radiance by 8 multiple-
 * scattering octaves of the dual-lobe phase; the sky's irradiance, graded by height; the ground's bounce through a
 * 2-step march down; takram's beer-powder. Under VOL_GT the same terms are sampled by brute force (no shadow map).
 *
 * Radiance is in the same linear units as the sky gradient (uZenith, uHorizonCol ≈ 0..1), so the sun's
 * irradiance is a constant multiple of uSunColor (LIGHTING_SUN).
 */
export const lightingGlsl = /* glsl */ `
const float LIGHTING_PI = 3.14159265;
// Sun and moon irradiance relative to the gradient's colours.
const float LIGHTING_SUN = 16.0;
const float LIGHTING_MOON = 0.9;
// Multiple-scattering octaves (Wrenninge 2013 via takram): octave i scatters aⁱ, sees the optical depth × bⁱ and the
// phase's g × cⁱ. takram: a = b = c = 0.5, 8 octaves.
const int LIGHTING_OCTAVES = 8;
const float LIGHTING_MS_A = 0.5;
const float LIGHTING_MS_B = 0.5;
const float LIGHTING_MS_C = 0.5;
// The dual-lobe phase (ours since T4): HG g 0.8 and −0.2, mixed 0.5.
const float LIGHTING_G_FORWARD = 0.8;
const float LIGHTING_G_BACK = -0.2;
const float LIGHTING_G_MIX = 0.5;
// The short march toward the light: 3 steps (VOL_LIGHT_STEPS), the first 50–100 m (jittered), each double the last;
// the shadow map covers the rest of the path.
const float LIGHTING_STEP0_LO = 0.05;
const float LIGHTING_STEP0_HI = 0.1;
const float LIGHTING_GROWTH = 2.0;
// T16: the light's optical depth never falls below this × the shadow map's estimate of the whole path from the sample.
const float LIGHTING_TAU_FLOOR = 0.9;
// Without a shadow map (a light below ~3°, or outside the cascades): this many shape-only steps, from STEP_FAR km.
const int LIGHTING_FAR_STEPS = 4;
const float LIGHTING_STEP_FAR = 0.25;
// takram's beer-powder: × (1 − SCALE · e^(−σ · KM)) (powderScale 0.8, powderExponent 150 m).
const float LIGHTING_POWDER_SCALE = 0.8;
const float LIGHTING_POWDER_KM = 0.15;
// Sky light (T16): E(n_eff) / π × SKY_SCALE × (0.5 + 0.5 h), E from the sky's SH (uSkySH*, sky-sh.ts) toward
// n_eff = normalize(up · h + (−rd) · (1 − h)). SKY_SCALE 0.25 keeps takram's 1/(4π) (E_sky / 4π × (0.5 + 0.5 h)):
// for an even sky the tops get what T12's fixed cosine-weighted mean gave them.
const float LIGHTING_SKY_SCALE = 0.25;
// takram's ground bounce: albedo 0.3, 2 steps toward the ground (50 m, then 100 m).
const float LIGHTING_GROUND_ALBEDO = 0.3;
const float LIGHTING_GROUND_SCALE = 1.0;
const float LIGHTING_GROUND_STEP0 = 0.05;
// Calibration round 2 (kept from T4/T10, not in takram): diffuse transmission through thick cloud, the two-stream
// T ≈ 1 / (1 + ¾·τ·(1 − g)) beyond what the octaves keep. Without it the overcast deck (C, 13:00) read luma 0.25,
// storm-dark: the deepest octave sees τ/128, and a deck's τ toward the sun is 30–120. A stratus deck (close to the
// two-stream's infinite slab) keeps all of it. A cumulus keeps none (round 3): at T10's 0.5 its smooth 1/τ glow filled
// the shaded lobes (A's bodyStd 0.104 → 0.067, below M2's 0.085); its light leaks out of its sides, and the octaves and
// sky light already carry it. Its tint is half neutral (deep inside, the light has mixed with skylight).
const float LIGHTING_DIFFUSE = 0.0;
const float LIGHTING_DIFFUSE_STRATUS = 1.0;
const float LIGHTING_DIFFUSE_G = 0.8;
const float LIGHTING_DIFFUSE_NEUTRAL = 0.5;
// T16: how much of CIE's view-angle falloff the diffuse term takes (1 = all of it).
const float LIGHTING_DIFFUSE_LIMB = 1.0;
// Aerial perspective: e-folding distance (km) of the humid Sylhet haze between the camera and the clouds. The haze
// takes the horizon's colour in the ray's azimuth (with the aureole), not the gradient at the ray's elevation.
const float LIGHTING_HAZE_KM = 16.0;
const float LIGHTING_HAZE_EL = 0.035;
// Under an overcast deck the haze greys toward this × the horizon's luminance as the coverage rises from LO to HI.
const float LIGHTING_OVERCAST_HAZE = 0.85;
const float LIGHTING_OVERCAST_LO = 0.6;
const float LIGHTING_OVERCAST_HI = 0.95;
// Precipitation darkens the base by up to this much.
const float LIGHTING_PRECIP_DARK = 0.65;
// VOL_GT: the light march's step inside the shape's support (≤ 25 m, or the path / LIGHTING_GT_STEPS when that is
// longer) and in empty air, and its iteration cap.
const int LIGHTING_GT_STEPS = 128;
const float LIGHTING_GT_STEP = 0.025;
const float LIGHTING_GT_EMPTY = 0.1;
// VOL_GT's march to the ground (the small bounce term): ≤ 50 m steps.
const float LIGHTING_GT_GROUND_STEP = 0.05;
const int LIGHTING_GT_ITER = 2048;
// VOL_GT stops once τ passes this: the deepest octave (b⁷ = 1/128) keeps e^(−2.3) × 1/128 of the light, < 0.1% of the
// sky term in shade.
const float LIGHTING_GT_TAU_MAX = 300.0;
// VOL_GT leaves the fine steps after this many empty ones (100 m).
const int LIGHTING_GT_EMPTY_RUN = 4;

float lightingHG(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * LIGHTING_PI * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}

float lightingPhase(float c, float atten) {
  return mix(lightingHG(c, LIGHTING_G_FORWARD * atten), lightingHG(c, LIGHTING_G_BACK * atten), LIGHTING_G_MIX);
}

float cloudPhase(float cosTheta) {
  return lightingPhase(cosTheta, 1.0);
}

// takram's approximateMultipleScattering.
float lightingOctaves(float tau, float cosTheta) {
  float a = 1.0;
  float b = 1.0;
  float c = 1.0;
  float sum = 0.0;
  for (int k = 0; k < LIGHTING_OCTAVES; k++) {
    sum += a * exp(-tau * b) * lightingPhase(cosTheta, c);
    a *= LIGHTING_MS_A;
    b *= LIGHTING_MS_B;
    c *= LIGHTING_MS_C;
  }
  return sum;
}

// A per-pixel value for the secondary marches, decorrelated from the primary jitter. VOL_GT: a fresh hash per frame.
float lightingJitter(float salt) {
#ifdef VOL_GT
  return bsmHash(vec3(gl_FragCoord.xy, float(uFrame) * 7.31 + salt));
#else
  return fract(blueNoise(gl_FragCoord.xy) + 0.38196601 + salt * 0.61803399);
#endif
}

// n jittered steps from p along dir, the first step0 km long, each LIGHTING_GROWTH × the last; returns the optical
// depth and the distance covered.
float lightingShortMarch(vec3 p, vec3 dir, float step0, int n, float lod, out float covered) {
  float tau = 0.0;
  float ds = step0;
  float t = 0.0;
  float j = lightingJitter(lod);
  for (int i = 0; i < 4; i++) {
    if (i >= n) break;
    tau += cloudDensity(p + dir * (t + ds * j), lod) * ds;
    t += ds;
    ds *= LIGHTING_GROWTH;
  }
  covered = t;
  return tau;
}

// Brute force (VOL_GT): to the layer's top (up) or base (down), ≤ LIGHTING_GT_STEP inside the shape's support and
// LIGHTING_GT_EMPTY in empty air (stepping back on a hit), jittered.
float lightingBruteDepth(vec3 p, vec3 dir, float salt, float stepKm) {
  vec2 top = raySphere(p, dir, VOL_EARTH_R + bsmTop());
  vec2 base = raySphere(p, dir, VOL_EARTH_R + bsmBase());
  float len = top.y;
  if (base.x > 0.0) len = min(len, base.x);
  len = min(len, VOL_MAX_MARCH);
  // 128 steps over the path, each ≤ stepKm unless the path is longer than 128 × stepKm (a low sun: B's ~36 km).
  stepKm = max(stepKm, len / float(LIGHTING_GT_STEPS));
  float j = lightingJitter(salt);
  float t = stepKm * j;
  float tau = 0.0;
  bool fine = false;
  int empty = 0;
  float sampled = t;
  for (int i = 0; i < LIGHTING_GT_ITER; i++) {
    if (t > len || tau > LIGHTING_GT_TAU_MAX) break;
    vec3 q = p + dir * t;
    if (!fine) {
      if (densityProbe(q) > 0.0) {
        fine = true;
        empty = 0;
        t = max(sampled, t - LIGHTING_GT_EMPTY);
        continue;
      }
      t += LIGHTING_GT_EMPTY;
      continue;
    }
    float s = cloudDensity(q, 0.0);
    tau += s * stepKm;
    empty = s > 0.0 ? 0 : empty + 1;
    if (empty >= LIGHTING_GT_EMPTY_RUN) fine = false;
    t += stepKm;
    sampled = t;
  }
  return tau;
}

// Optical depth toward the key light l from p.
float lightingLightDepth(vec3 p, vec3 l) {
#ifdef VOL_GT
  return lightingBruteDepth(p, l, 1.0, LIGHTING_GT_STEP);
#else
  float covered;
  float step0 = mix(LIGHTING_STEP0_LO, LIGHTING_STEP0_HI, lightingJitter(2.0));
  float tau = lightingShortMarch(p, l, step0, VOL_LIGHT_STEPS, 0.0, covered);
  float far = bsmOpticalDepth(p, covered);
  if (far < 0.0) {
    float c2;
    far = lightingShortMarch(p + l * covered, l, LIGHTING_STEP_FAR, LIGHTING_FAR_STEPS, 3.0, c2);
    return tau + far;
  }
  // T16: the short march's 3 point samples can all land in the detail's holes, and a deck's τ of 30–120 then reads a
  // few: a firefly. The shadow map's own estimate of the whole path (smooth, mean extinction × depth) floors it.
  return max(tau + far, LIGHTING_TAU_FLOOR * bsmOpticalDepth(p, 0.0));
#endif
}

// Optical depth from p straight down to the base.
float lightingGroundDepth(vec3 p, vec3 up) {
#ifdef VOL_GT
  return lightingBruteDepth(p, -up, 3.0, LIGHTING_GT_GROUND_STEP);
#else
  float covered;
  return lightingShortMarch(p, -up, LIGHTING_GROUND_STEP0, 2, 0.0, covered);
#endif
}

// T16: the sky's cosine-weighted irradiance E(n) toward the unit normal n, from the 9 L2 SH coefficients sky-sh.ts
// projects (the gradient, glow and aureole above the horizon; 0 below). Clamped: L2 rings under a bright band.
vec3 lightingSkyIrradiance(vec3 n) {
  vec3 e = uSkySH0 * 0.282095
    + 0.488603 * (uSkySH1 * n.y + uSkySH2 * n.z + uSkySH3 * n.x)
    + 1.092548 * (uSkySH4 * (n.x * n.y) + uSkySH5 * (n.y * n.z) + uSkySH7 * (n.x * n.z))
    + uSkySH6 * (0.315392 * (3.0 * n.z * n.z - 1.0))
    + uSkySH8 * (0.546274 * (n.x * n.x - n.y * n.y));
  return max(e, vec3(0.0));
}

// T16: the normal a sample's sky light comes through: the zenith for the tops (w = the height fraction), the
// camera's side (−rd) for the sides and base it shows the camera, the sky behind the camera.
vec3 lightingSkyNormal(vec3 up, vec3 rd, float w) {
  vec3 n = up * w - rd * (1.0 - w);
  return dot(n, n) > 1e-8 ? normalize(n) : up;
}

vec3 cloudRadiance(vec3 p, vec3 rd, float density) {
  vec3 w = weatherAt(p);
  float h = heightFraction(p);
  vec3 up = normalize(p - vec3(0.0, -VOL_EARTH_R, 0.0));

  // The key light: the sun by day, the moon at night.
  float moon;
  vec3 l = bsmKeyLight(moon);
  float moonW = uMoonVisible * uMoonFraction * (1.0 - uSunVisible);
  vec3 lightCol = moon > 0.5 ? vec3(0.75, 0.82, 1.0) * moonW * LIGHTING_MOON : uSunColor * uSunVisible * LIGHTING_SUN;

  float cosTheta = dot(rd, l);
  float tauL = lightingLightDepth(p, l);
  vec3 radiance = lightCol * lightingOctaves(tauL, cosTheta);
  float diffuseT = 1.0 / (1.0 + 0.75 * tauL * (1.0 - LIGHTING_DIFFUSE_G));
  float diffuse = mix(LIGHTING_DIFFUSE_STRATUS, LIGHTING_DIFFUSE, smoothstep(0.0, 0.5, w.g));
  vec3 diffuseCol = mix(lightCol, vec3(dot(lightCol, vec3(0.2126, 0.7152, 0.0722))), LIGHTING_DIFFUSE_NEUTRAL);
  // T16: light diffusing out of a thick deck's base is limb-darkened, CIE's overcast (1 + 2·cos θ) / 3 (θ from the
  // zenith; Eddington's (1 + 1.5 μ) / 2.5 is within 6%): 1 overhead, 1/3 toward the horizon.
  float mu = clamp(dot(rd, up), 0.0, 1.0);
  float limb = mix(1.0, (1.0 + 2.0 * mu) / 3.0, LIGHTING_DIFFUSE_LIMB);
  radiance += diffuseCol * max(diffuseT - exp(-tauL), 0.0) * (0.25 / LIGHTING_PI) * diffuse * limb;

  // Sky light by direction (T16): E(n_eff) / π × SKY_SCALE, graded by height as takram does; the ground's bounce
  // takes the sky's irradiance on a level ground, E(up).
  vec3 sky = lightingSkyIrradiance(lightingSkyNormal(up, rd, h));
  radiance += sky / LIGHTING_PI * LIGHTING_SKY_SCALE * (0.5 + 0.5 * h);
  vec3 ground = lightingSkyIrradiance(up) + (1.0 - uCoverage) * lightCol * max(dot(l, up), 0.0);
  float tauG = lightingGroundDepth(p, up);
  radiance += LIGHTING_GROUND_ALBEDO / LIGHTING_PI * ground * exp(-tauG) * (0.25 / LIGHTING_PI) * LIGHTING_GROUND_SCALE;
  radiance += vec3(0.75, 0.82, 1.0) * moonW * 0.03;

  // takram's beer-powder: thin, low-density cloud has had little in-scattering yet.
  radiance *= 1.0 - LIGHTING_POWDER_SCALE * exp(-density * LIGHTING_POWDER_KM);

  // The precipitation hook: rain shafts and wet bases darken.
  return radiance * (1.0 - LIGHTING_PRECIP_DARK * w.b * (1.0 - h));
}

vec4 applyAerial(vec4 cloud, vec3 rd, float dist) {
  if (dist <= 0.0) return cloud;
  float f = 1.0 - exp(-dist / LIGHTING_HAZE_KM);
  // The haze in front of the cloud fills its covered fraction with the horizon's colour in that azimuth.
  vec3 air = skyGradient(normalize(vec3(rd.x, min(max(rd.y, 0.0), LIGHTING_HAZE_EL), rd.z)));
  // T16: at sunrise and sunset the warm horizon is forward scattering, which an elevated ray at a wider angle to the
  // sun doesn't get: with the glow, the haze takes the sky's colour at the ray's own elevation.
  float glow = backgroundGlow();
  if (glow > 0.001) air = mix(air, skyGradient(normalize(vec3(rd.x, max(rd.y, 0.0), rd.z))), glow);
  float overcast = smoothstep(LIGHTING_OVERCAST_LO, LIGHTING_OVERCAST_HI, uCoverage);
  air = mix(air, vec3(dot(air, vec3(0.2126, 0.7152, 0.0722)) * LIGHTING_OVERCAST_HAZE), overcast);
  vec3 haze = air * (1.0 - cloud.a);
  return vec4(mix(cloud.rgb, haze, f), cloud.a);
}
`;
