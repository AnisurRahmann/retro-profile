# Volumetric clouds lab: the brief

Every session on this project reads this file first, then `TASKS.md`, `plan.json` and the hand-offs of its
dependencies (`handoffs/<id>.md`). It is the single source of context. The repo's `CLAUDE.md` still applies in full.

## 1. Why

The owner rejected both earlier attempts at the home page's clouds:

- **The noise sheets** (Weather v6, W1/W2): smeared, marble swirls and banding toward the horizon.
- **The flat paper-cut puffs** (2026-11-27): clip-art.

The target is **photographic realism in every state**, with the sun, moon and stars genuinely **behind** the clouds:
covered where a cloud is thick, glowing through where it is thin. The clouds are built in an isolated lab page first.
**Nothing touches the home page sky until the owner signs off on the lab (after T8).**

## 2. Technique

Real-time volumetric clouds, ray-marched through a spherical shell, after:

- A. Schneider, N. Vos: *The Real-Time Volumetric Cloudscapes of Horizon Zero Dawn* (SIGGRAPH 2015, Advances in
  Real-Time Rendering).
- A. Schneider: *Nubis: Authoring Real-Time Volumetric Cloudscapes with the Decima Engine* (SIGGRAPH 2017), and
  *Nubis, Evolved* (SIGGRAPH 2022).
- S. Hillaire: *Physically Based Sky, Atmosphere and Cloud Rendering in Frostbite* (SIGGRAPH 2016 course), and
  *A Scalable and Production Ready Sky and Atmosphere Rendering Technique* (EGSR 2020).

**Implement from the papers and the maths, never from someone's code.** Do not copy or port code from Shadertoy (its
default licence is CC BY-NC-SA, which this site can't use) or from any source without a permissive licence (MIT, BSD,
Apache, CC0). If a permissive source shaped your code, name it in your hand-off.

**One sanctioned port (T12, DECISIONS #217):** the density, lighting and shadow-map maths of @takram/three-clouds
(`three-geospatial`, commit `b012ad06`, MIT), re-expressed in our modules in km, never added as a package. The licence
is `third_party/three-geospatial/LICENSE`; every module with ported code starts with a "Ported from" line
(`density`, `bsm`, `lighting`, `march`); `docs/volumetric/PORT.md` maps each piece (ported, adapted, dropped).

## 3. The lab

- **Route:** `/lab/clouds`. It exists in dev and test builds only. A production build returns 404 unless it was
  built with `NEXT_PUBLIC_SKY_DEBUG=1`. The gate is `src/lib/sky/volumetric/gate.ts`: a module constant the build
  folds (DECISIONS #120), plus a pure `labEnabled()` the tests cover.
- **The page:** a full-viewport canvas, no site chrome (the header is hidden by `globals.css`, and `SkyMount` doesn't
  load the home renderer on `/lab/`), a debug overlay and a controls panel (T3).
- **Hooks for tests and probes:** `window.__vol` (`VolDebug` in `types.ts`): frames, ready, tier, gpuMs, the last 120
  frame times, the state, the noise generation ms and any error.
- **URL state:** every field of `LabState` (`types.ts`) is a URL parameter of the same name. For example:
  `/lab/clouds?t=11:00&cov=0.38&type=cumulus&wind=15&from=270&tier=high&sunAz=&sunEl=&cloudAtSun=0&debug=`

| Param | Values | Default | Meaning |
| --- | --- | --- | --- |
| `date` | `YYYY-MM-DD` | 2026-12-15 | The Dhaka calendar day |
| `t` | `HH:MM` | 11:00 | Dhaka wall clock. Sun and moon come from `src/lib/sky/astro.ts` |
| `cov` | 0..1 | 0.38 | Coverage |
| `type` | stratus, cumulus, cumulonimbus | cumulus | Cloud type |
| `wind` | 0..60 | 15 | km/h |
| `from` | 0..359 | 270 | The bearing the wind blows from (270 means clouds move east) |
| `precip` | 0..1 | 0 | Precipitation |
| `tier` | high, medium, low, auto | high | Quality tier (`TIERS`) |
| `sunAz`, `sunEl` | degrees or empty | empty | Sun override. Empty means the real sun |
| `cloudAtSun` | 0, 1, edge | 0 | A forced cell over the sun (the moon at night): `1` covers it, `edge` puts the cell's edge on it |
| `freeze` | 0, 1 | 0 | Stops the animation clock (wind scroll, detail evolution) |
| `seed` | integer | 1 | Weather-map seed |
| `view` | degrees or empty | empty | Camera azimuth. Empty faces the sun (the moon at night, else south) |
| `debug` | empty, a JS view, or a shader view | empty | `registerDebugView` names, or `SHADER_DEBUG_VIEWS` (weather, density, transmittance, light, depth) |
| `scale` | 0.25..1 or empty | empty | The cloud target's scale instead of `TIERS[tier].scale` (T9, T10) |
| `reproject` | 0, 1 | 1 | 0: march every pixel every frame, no checkerboard, no history |
| `accum` | integer 0..256 | 0 | > 0: freeze time and show the mean of N frames (a reference render). Always drawn with `out=single`, like every `debug` view |
| `out` | layered, single | **layered** | The output (§5). Changing it needs a new WebGL context, so the panel reloads the page |
| `sout` | 0.2..1 or empty | empty | layered: the cloud canvas's scale; empty = the cloud target's |
| `hold` | 0, 1 | 0 | 1: draw the clouds only on march frames (T7 option 1; judders ~3 px per step) |
| `lift` | 0, 1 | 1 | layered: 1 lifts the alpha so C ≤ A holds exactly; 0 clamps C (the rejected original) |
| `clampviz` | 0, 1 | 0 | layered: paint where the C ≤ A clamp would bind (a diagnostic) |
| `gt` | 0, 1 | 0 | 1: the ground truth (T12): forces scale 1, reproject 0, single output, accum ≥ 64, and the brute-force march (§5) |

Temporal overrides (T14, read by `temporalFor` in `targets.ts`, lab experiments only, not `LabState`): `pattern=2|4`,
`hz` (march rate), `alpha` (history α), `spread` (frames per march), `jit=1` (R2 sub-pixel jitter), `clip=1` (μ ± γσ
box) with `gamma`, `pad` (the min/max box's pad), `driftk` (the detail drift's share of the velocity). Defaults are the
tier's (§5); `debug=bsm` shows the shadow-map atlas and `debug=basealt` the base-altitude channel.

## 4. Conventions

- **Units:** km for distances. Degrees in TypeScript, radians in GLSL. Colours are linear RGB in the shaders and in
  the uniforms. `displayColor()` (common) does exposure, a soft shoulder and the sRGB encoding at the very end.
- **World axes:** +x east, +y up, +z north. The camera is at `(0, CAMERA_ALT, 0)`. The planet's centre is
  `(0, −EARTH_R, 0)`. A bearing `az` and an elevation `el` give the direction
  `(sin az · cos el, sin el, cos az · cos el)` (`dirFromAzEl` in `scene.ts`).
- **Weather map:** shaders sample it at `uv = world.xz / WEATHER_MAP_KM − uWeatherOffset`. `offset` grows in the
  direction the clouds move (u east, v north). A map feature at uv `c` sits over world
  `xz = WEATHER_MAP_KM · (c + offset)`.
- **Hex:** none in this project's code. Colours come from `src/lib/sky/palette.ts` and `gradient.ts` through
  `scene.ts` and the uniforms. GLSL float constants (`vec3(1.0, 0.96, 0.9)`) are allowed. A new palette colour is a
  "Request for M1".
- **Copy:** the lab is a developer tool, not site copy, so its labels stay in the controls. Keep each string literal
  under 40 characters (`tests/unit/copy-scan.test.ts`). Never put lab strings in `src/content.ts`, because that file
  feeds the agent's knowledge.
- **No new dependencies.** No Three.js, no glslify, no noise libraries.

## 5. Renderer spec

**Noise (T1, one size since T15).** Generate the noise on the GPU at startup into 3D textures, once per context.

- **One size on every tier** (`NOISE_SIZE`, T15 #260): every tier draws the same field as the ground truth (M3 #252:
  medium and low's 64³ SHAPE drew other clouds). ≈ 9.74 MB with mip chains on every tier (SHAPE 9.59, DETAIL 0.15,
  BLUE 4 KB).
- **Format: RGBA8, LINEAR + mips.** T15 measured RGBA16F and manual trilinear filtering against RGBA8: 0.07% and
  0.03% mean ΔL, no change to the streak metric (the streaks were the GT's march, not the noise, #256). 16F would
  double the memory for nothing.
- **SHAPE:** 128³, RGBA8. R is Perlin-Worley (Perlin fbm remapped by inverted Worley). GBA are inverted Worley fbm at
  three rising frequencies.
- **DETAIL:** 32³, RGB inverted Worley fbm at three frequencies.
- Every channel tiles seamlessly in x, y and z.
- **BLUE:** a 64×64 blue-noise 2D texture (R8, NEAREST, REPEAT).
- Generation must take under 150 ms: 57–102 ms on the M2 desktop; 108 ms cold, 73 ms warm in mobile emulation (4×
  CPU throttle, desktop GPU; T15).

**Weather map (T2).** 2D, 128×128 RGBA8, LINEAR, REPEAT.

- Channels: R coverage. G type (0 stratus, 0.5 cumulus, 1 cumulonimbus). B precipitation. A the cloud-base offset
  (T13): `A = 0.5 + offsetKm / 0.6` (±0.3 km a byte span; cumulus ±0.25, Cb ±0.2, stratus ±0.08 km), decoded by the
  density as `(A − 0.5) × 0.6` km (`DENSITY_BASE_ALT 1`). The forced cell and its wedge are exactly 0.5.
- It is generated on the CPU from `WeatherMapParams` (deterministic per seed), clustered rather than uniform, and
  scrolled with the wind (`offset`, `velocity`).
- The wind is time-lapsed (`WIND_TIMELAPSE`, T2 documents it) so drift is visible.

**Geometry (T4).**

- The camera is at ground level.
- The cloud shell is spherical: earth radius 6,360 km, base 1.5 km, top 4 km. Cumulonimbus reaches 10 km.
- Vertical FOV is 60°, with the horizon at 82% of the viewport height from the top. `scene.ts` pitches the camera to
  do this; `viewRay(uv)` returns the ray.
- March between the shell intersections, clamped to `MAX_MARCH` (60 km).

**Primary march (T12, `march.glsl.ts`): adaptive, Nubis switching.**

- Fine steps in cloud: 50 m + 0.3% of the entry distance, × 1.003 a step (`MARCH_MIN_STEP`, `MARCH_NEAR`,
  `MARCH_GROWTH`). Coarse, shape-only probes at 2× the fine step inside the weather's support, and takram's long step
  (× 4, ≤ 1 km) where the weather is empty. On a hit, step back once and go fine; 8 empty fine samples → coarse again.
- Iteration caps per tier (`VOL_STEPS`): high 192, medium 128, low 96.
- Start jittered with blue noise + golden ratio; exit at T < 0.01.

**Density (T12, `density.glsl.ts`, takram's model, one layer per type).**

- Coverage filter and shape-altering function: heightScale = 1 − (2·h^0.35 − 1)², `density = remapClamped(mix(weather,
  1, 0.6), factor, factor + 0.6)` with takram's coverage 0.4 for broken skies → 0.9 as the scene's coverage goes 0.6 →
  0.95. Linear profile 0.75·h + 0.25. σ = 1000 × 0.2 × profile km⁻¹ (≤ 200).
- **Scales (T15 #258, takram's):** SHAPE tiles every 3.33 km (`DENSITY_SHAPE_KM`, takram's 0.0003/m), DETAIL every
  0.167 km (`DENSITY_DETAIL_KM`, 0.006/m). The stratus deck keeps its own 10 km tile (`DENSITY_STRATUS_BIG_KM`, 3.2 km
  rotated cells, the far fade), mixed in by type: `mix(deck, cumulus, smoothstep(0, 0.5, type))`, so C is unchanged.
- **Coverage gate (T15 #259):** a 3.33 km tile repeats visibly from below, so `densityMacro` reads SHAPE's low octaves
  once more at 6.1 km, rotated 30°, and scales the weather map's coverage by `smoothstep(0.3, 0.55, macro) × 2` where
  the type is cumulus (fading out over R 0.8–0.95, so the forced `cloudAtSun=1` cell stays solid). cov 0.38 → 0.388
  of the zenith covered (M3: 0.20).
- Shape as inverse erosion (SHAPE R remapped by its low fbm); DETAIL modifier (detail⁶ → 1 − detail by height) with
  T10's footprint LOD fade to the mean (2 → 4 km).
- Layer depths: stratus 0.6 km, cumulus 2.5 km, cumulonimbus 8.5 km, base 1.5 km moved by the weather map's A.
- DETAIL evolves slowly with `uTime`. Precipitation darkens the base (the hook stays for later).

**Shadow map (T12, `bsm.glsl.ts` + the pass in `targets.ts`).**

- A Beer shadow map: 3 fixed cascades centred on the camera's ground point, ±6 / ±20 / ±60 km, in one RGBA16F atlas,
  512² a cascade on high, 256² on medium and low (`bsmSize`). Each texel is the column through a plane at 2.75 km,
  projected obliquely along the sun; it stores the front depth, mean extinction and max optical depth of the whole
  column (to τ 300, no early exit), marched coarse to find cloud and 50 m inside it.
- Refresh: at most one cascade per frame, when the field has drifted half a texel (`BSM_DRIFT_TEXELS`, the far
  cascade tolerates 10×) or the light has turned 0.1°; between redraws the lookup is shifted by the wind.

**Lighting (T12, `lighting.glsl.ts`).**

- Toward the sun (the moon at night): a 3-step march (`VOL_LIGHT_STEPS`, 50–100 m jittered, doubling, ≤ 0.7 km), then
  the shadow map's optical depth beyond it. There is no long light march in the real-time path.
- Multiple scattering: Wrenninge octaves (8; a = b = c = 0.5) on the total τ. Phase: dual-lobe Henyey–Greenstein (g 0.8
  and −0.2, mixed 0.5), attenuated per octave. Beer-powder × (1 − 0.8 e^(−σ × 0.15 km)).
- **Directional sky light (T16, #266–#267):** the sky's radiance (`skyGradient` exactly: gradient, glow, the anti-sun
  horizon, the sun's and moon's aureole; 0 below the horizon) is projected on the CPU (`sky-sh.ts`, 1024 Fibonacci
  directions) into 9 RGB L2 spherical harmonics, convolved with the clamped cosine, as `uSkySH0..8`. Recomputed on
  `setState`, otherwise at most once a minute. The shader evaluates E(n_eff) with n_eff = normalize(up·h + (−rd)(1 −
  h)), and the sky term is E(n_eff)/π × 0.25 (`LIGHTING_SKY_SCALE`, takram's 1/4π) × (0.5 + 0.5·h). Ground bounce
  E(up) (albedo 0.3, a 2-step march to the base). CPU port against the GPU sky: mean |Δ| 0.5–0.8%.
- **The anti-sun horizon (T16, #269):** with the dusk glow (sun −8° → 10°) the gradient's horizon cools away from the
  sun, so B's shaded sides read blue-grey to violet-grey instead of the glow's orange. At dusk the haze takes the
  horizon colour at the ray's own elevation.
- **Overcast calibration (T16, #271):** the stratus two-stream diffuse term carries the CIE standard overcast limb,
  (1 + 2 sin el)/3 (`LIGHTING_DIFFUSE_LIMB` 1.0). C's 10–20° band ÷ zenith reads 0.57 in real time (0.64 in the GT;
  CIE itself 0.51); C's zenith is 1.18× A's clear horizon on screen. No exposure change.
- **Fireflies (T16, #272):** the short light march's τ is floored at 0.9 × the shadow map's whole-path τ
  (`LIGHTING_TAU_FLOOR`): 0 px over 1.1 × the GT's p99.9 on C (was 646).
- Sun colour by elevation (`uSunColor`). Haze/aerial perspective e^(−d / 16 km) toward the horizon colour of the ray's
  azimuth.
- Output: premultiplied colour, plus transmittance.

**Ground truth (T12, rebuilt T15; `gt=1`, `VOL_GT`, `gt.ts`).** The same density, phase, octaves, powder, sky and
ground light, sampled by brute force: primary steps of 10 m inside the shape's support (or half a pixel's footprint at
the sample's distance, if longer, each step's length jittered 0.5–1.5×: `MARCH_GT_FOOT`), a golden-ratio stratified
coarse step in empty air (T15 #256: T12's doubling step drew contour lines on lit flanks, in the GT only), ≤ 8000
iterations; light marched to the top of the layer (to τ 300) and to the ground, no shadow map; fresh jitter and an R2
sub-pixel offset each sweep. `createGtPipeline` (`gt.ts`) draws adaptive tiles, one per animation frame, each in its
own timer query plus a fence: a tile starts at 128², halves while its draw is over 50 ms and doubles under 10 ms.
The reference is the mean of 64 whole sweeps (`__vol.accumReady`); `pnpm lab:gt` renders and files them (§11).
Times at 1440×900 DPR 1 (M4, `lab:gt`, M2): A 5 min 42 s, A-away 5 min 32 s, C 1 min 53 s. B loses its WebGL context
near its 3.4° sun on every tile size (M4: after 8.6 s) and has no ground truth. The ground truth defines the approximation error; photos (`lab:refs`) define the model error.

**Background (T5), in the same pass, before the clouds.**

- The sky gradient (`gradient.ts` through `uZenith`, `uMid` and `uHorizonCol`), dithered with blue noise so it doesn't
  band.
- Stars: seeded per day, twinkling, hidden by day (`uStarAlpha`).
- The moon: phase-correct, from the existing astro inputs, with terminator, earthshine and a soft glow.
- The sun: limb darkening, bloom at three radii, colour by elevation.
- Port the look of `src/components/sky/bodies.ts` and `particles.ts`.
- Clouds composite over all of this with their transmittance: `final = cloud.rgb + cloud.a × background`.

**Performance (T7, T11, T14, T18).**

- Clouds render into an RGBA16F target at 0.35 / 0.3 / 0.25 × the drawing buffer (high / medium / low), sized to a
  multiple of the block.
- **Temporal reuse** (`TIERS[tier].pattern`): **2×2 on high** (T18 #290–#291: the crispest outlines, 2.83 CSS px
  against 4×4's 3.67, and the lowest ΔL against the scale-1 reference), **4×4 on medium and low** (T14). Each march
  draws one pixel of every block, in Bayer order, so a pixel is fresh once per 4 (2×2) or 16 (4×4) marches. History is reprojected
  with `reprojectWorldVelocity` (wind + the detail drift), α 0.25 (`historyAlpha` counts whole cycles after a reset).
- **Cadence:** a march every 15 Hz (`marchHz`) on every tier, **spread** over the frames until the next one: each
  frame draws a scissored row strip of the march and of the previous march's resolve, from a snapshot of time and the
  wind offset (double-buffered march targets, ping-pong history). No frame carries a whole march.
- **Spike-free scheduling (T18 #289).** No frame carries a whole shadow-map cascade or a whole background refresh:
  - **Shadow map:** a stale cascade is drawn in `bsmTiles` row tiles (high 16, medium and low 4), one a frame, into
    an n×n scratch target with its first frame's light, field offset and clock, and blitted into the atlas only
    between two marches (`commit()`), so a march never reads a half-drawn cascade. A tile may share a frame with the
    march and resolve strips.
  - **Background (layered):** a refresh is drawn in `bgStrips` row strips (high and medium 8, low 4) into back
    buffers on both canvases with one clock; after the last strip both canvases swap in the same frame.
  - A frame never draws a background strip and a shadow-map tile; when both want one they take turns (otherwise the
    shadow map starved). Refresh triggers are T12's (wind > 0.5 texel, sun > 0.1°). The single output keeps T14's
    whole refresh on a frame of its own. `sched=t14` reproduces T14's schedule; `bsmtiles`, `bgstrips`, `bsmsize`,
    `sharp` are lab-only overrides (`temporalFor`).
  - The price: a cascade lands up to 16–32 frames (0.3–0.5 s) after its trigger on high.
- `&passes=1` (debug builds) splits the frame's timer query by pass (`__vol.passTimes`, `__vol.spikes`); on
  ANGLE/Metal split queries inflate the total, so use it to attribute time only. `__vol.frameStats` holds both
  canvases' per-frame mean / p99 / max / frames over 8 ms (resets excluded).
- **Resolve (T11, generalised to 4×4 by T14).** A spatial estimate (the pixel's fresh sample, else the depth-bilateral
  mix of the fresh samples around it), a min/max box in YCoCg + T from the march target's 3×3 (pad 0.5, tight for
  non-fresh pixels), and a Catmull-Rom history clipped into it; out = mix(spatial, history, w). The μ ± γσ box (`clip=1`,
  γ 1.25) and R2 sub-pixel jitter (`jit=1`) are built and **off**: both measured worse (T14 #242, #243).
- Bilateral upsample to the output; with `out=layered` the background layer redraws at 3.75 Hz (`BG_HZ`).
- Automatic tiers (T18 #293): **auto starts medium on every pointer** (desktop high is over the budget; high is an
  explicit choice). Step down when the median frame time is over 20 ms for 3 s.

| Tier | Scale | Pattern | March | Steps | Light | BSM | BSM tiles | BG strips | Noise |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| high | 0.35 | 2×2 | 15 Hz, spread | 192 | 3 + BSM | 3 × 512² | 16 | 8 | 128³ / 32³ |
| medium | 0.3 | 4×4 | 15 Hz, spread | 128 | 3 + BSM | 3 × 256² | 4 | 8 | 128³ / 32³ |
| low | 0.25 | 4×4 | 15 Hz, spread | 96 | 3 + BSM | 3 × 256² | 4 | 4 | 128³ / 32³ |

T18 recommended low at 0.35 (ΔL 2.04 against 2.73 for 0.25); it stays 0.25 because 0.35 moves the e2e "B:
cloudAtSun=edge" past its bound (the forced edge is tuned to 0.25's reconstruction, #291).

**The output architecture (T11, the lab's default since M2: `out=layered`).**

- Two canvases, both fixed and full-viewport. Underneath, the **background layer**: its own WebGL2 context at the full
  drawing buffer, running `displayColor(background(viewRay))` alone. It redraws on a reset and on its own clock (`BG_HZ`
  3.75 Hz, T14 #246), on a frame that draws no march strip; the browser keeps showing it in between.
- Above it, the **cloud layer**: the march context, its canvas `{alpha: true, premultipliedAlpha: true}` with its
  drawing buffer at s_out × the full one (s_out = the cloud target's scale, 0.35 on high), stretched by the browser.
  It writes A = 1 − T and C = D(c + T·b) − T·D(b), with b a background cache at s_out, and the alpha **lifted** to the
  least value that keeps every channel C ≤ A (exact for that b). No full-resolution pass runs in the cloud context.
- `out=single` (T7's) stays as the reference and fallback: one opaque canvas, the full-resolution composite every
  frame. Reference renders (`accum` > 0) and debug views always use it.
- The home page already composes fixed layers this way, so stage 2 can keep the split.

**The budget (M2).** A frame's cost is what every context and the browser spend on it:

> **budget ms** = Σ over the WebGL contexts of the GPU ms per frame, **amortised** (the timer-query mean over ≥ 5 s, so
> the 15 Hz march and the ¼-rate background are spread over the frames between them) **+ the compositor's** busy ms
> per frame (Chrome's `VizCompositorThread` task time over a 3 s trace ÷ frames drawn).

- `pnpm lab:gpu` measures both outputs: `sum` (cloud `gpuMs` + background `bgGpuMs`), `comp` on the two target
  cells, and `OVER` against sum + comp. Single output has one context, so its sum is its `gpuMs`.
- **The budget (the owner's, T18 #294, `GPU_TARGETS`):** desktop (1920×1080 DPR 2) **mean ≤ 4.0 ms** (sum + comp),
  p99 ≤ 6 ms; mobile low (375×812 DPR 3) mean ≤ 3.0 ms; and **no frame over 8 ms** on either, both canvases counted
  per frame (`__vol.frameStats`, resets excluded). It replaces the 2.5 ms target and 4.0 ceiling. Desktop medium is
  judged by the desktop budget. Measure with `pnpm lab:gpu`, layered output: it prints both-canvas `f.p99` / `f.max`
  and names the limits missed (`OVER mean|p99|max`).
- `sum` double-counts part of the background layer (a timer query spans the other context's GPU work, ~0.3 ms on
  desktop, T14 #248). The numbers below keep `lab:gpu`'s sum as it is.
- **Measured numbers (M4, `.shots/volumetric-lab/M4/gpu.json`, Apple M2, layered; sum + comp on the budget cells;
  frames = both canvases per frame, mean / p99 / max ms):**

| Cell | A | B | C | Verdict |
| --- | --- | --- | --- | --- |
| Desktop high (2×2 @ 0.35) | 6.96 + 0.82 = **7.78** · 17.9 / 24.0 | 9.04 + 0.76 = **9.80** · 21.1 / 26.2 | 4.52 + 0.81 = **5.32** · 11.9 / 15.2 | **OVER** mean, p99, max |
| Desktop medium (auto's default) | 4.61 + 0.98 = **5.59** · 10.8 / 19.7 | 6.15 + 0.87 = **7.02** · 15.1 / 22.4 | 3.13 + 0.80 = **3.93** · 10.8 / 13.2 | **OVER** (C: p99, max) |
| Mobile low (4×4 @ 0.25) | 2.65 + 0.82 = **3.47** · 6.0 / 8.6 | 3.68 + 0.79 = **4.47** · 11.2 / 13.5 | 1.19 + 0.82 = **2.01** · 3.9 / 5.3 | **OVER** on A and B; C passes |

- **Where it goes (M4, `.scratch` probe `sched.mts`, filed in `M4/`):** on desktop high, the 2×2 pattern costs
  +1.3–2 ms over 4×4, and T18's tiled schedule +0.3–0.8 ms mean over `sched=t14`, while its slowest frames stay
  13–24 ms (C's p99 drops from 14–15 to 8–10 ms). A third of A-high's frames are over 8 ms under either schedule
  (102 of 290 in `lab:gpu`), so ordinary march/resolve frames, not only shadow-map and background frames, break the
  cap (not split by pass in M4: `&passes=1` inflates totals on ANGLE). No configuration measured meets "no frame over
  8 ms" on desktop.
- On the M2 the per-frame timer peaks are partly the GPU clock dropping between bursts (T11 D6); judge spikes with
  the trace as well as the timer.

## 6. Architecture: how the pieces plug together

```
src/app/lab/clouds/page.tsx        T0  server page: the gate, metadata (noindex)
src/app/lab/clouds/LabClient.tsx   T0  canvas + overlay; parseLabState → startRenderer → <Controls>
src/app/lab/clouds/controls/**     T3  the panel; calls renderer.setState and history.replaceState
src/components/sky/volumetric/
  types.ts         T0  THE CONTRACT: every type, constant, uniform and GLSL function signature
  renderer.ts      T0  context, tier, noise, weather map, uniforms, timer query, frame loop, hook API
  assemble.ts      T0  header (+ #defines + uniforms) + modules in order + a pass's main
  debug-views.ts   T0  registerDebugView registry (?debug=<name>)
  common.glsl.ts   T0  viewRay, blueNoise, raySphere, remap, displayColor, gCloudDist
  background.glsl.ts  T5   density.glsl.ts / lighting.glsl.ts / march.glsl.ts  T4, rebuilt T12   bsm.glsl.ts  T12
  reproject.glsl.ts, targets.ts, tiers.ts  T7      noise-gpu.ts  T1
src/lib/sky/volumetric/
  scene.ts   T0  LabState → sun, moon, sky colours, stars, camera, weather params (pure)
  gate.ts    T0  labEnabled / LAB_ENABLED
  lab-state.ts T3   weather-map.ts T2   noise/** T1   sun-cell.ts T5
```

**A frame** (`renderer.ts`):

1. Advance the clock (unless frozen).
2. `weather.update(dt)`. Once a second, `weather.setParams` with `forcedCellFor(...)` (T5).
3. `sceneFor(state)` → `CloudUniforms`.
4. Begin the GPU timer query.
5. Either a registered debug view's `draw(ctx)`, or `pipeline.render(ctx)` (T7's `targets.ts`, with the output from
   `outputFor(state)`), wrapped by `applyReviewParams` (T10: `reproject=0` invalidates first; `accum` folds the canvas
   into the running mean). With `out=layered` the pipeline also tells the background layer when to redraw.
6. End the query, then notify `onFrameTime` listeners and the tier governor. `__vol` gets `gpuMs`, `bgGpuMs`,
   `out` and `accumReady`.

**Shaders.**

- There is one assembly for every pass: `header(tier)` + `common` → `background` → `density` → `lighting` →
  `march` → `reproject` + the pass's `main`.
- The header declares every `CLOUD_UNIFORMS` name and the `VOL_*` defines (`GEOMETRY`, tier steps and sizes).
- Modules never declare those uniforms. A module's own uniforms (T7's history textures) use its own prefix (`uRp…`).
- A module may call only functions from modules earlier in the order. It defines exactly its contract functions
  (`GLSL_CONTRACT`), and every helper it adds starts with the module's name (`densityRemap`, `marchStep`, …).
- `tests/unit/vol-assembly.test.ts` enforces all of this.
- `PassContext.program(key, main)` compiles and caches. `apply(p, overrides)` sets every uniform and binds the
  textures (units: `TEXTURE_UNITS`; T7 uses 4 and up). `fullscreen()` draws the triangle.
- A compile error prints the numbered assembled source to the console and sets `window.__vol.error`.

**The hook API** (`VolRenderer`):

- `setState(state)`
- `registerDebugView(name, view)` (also importable from `debug-views.ts`, so a task registers its view from its own
  file)
- `onFrameTime(cb)`, returning the unsubscribe; each call receives `{ gpuMs, cpuMs, rafMs, tier }`
- `tier`, `gl` and `dispose()`

## 7. Acceptance

The three states:

| | URL | What it shows |
| --- | --- | --- |
| **A** | `/lab/clouds?t=11:00&type=cumulus&cov=0.38&wind=15&from=270&seed=168` | Late-morning fair-weather cumulus, the sun clear with a cloud edge 4.5° from it |
| **B** | `/lab/clouds?t=16:45&type=cumulus&cov=0.4&wind=10&from=300&cloudAtSun=edge&seed=1` | Low sun, partly behind a cloud edge |
| **C** | `/lab/clouds?t=13:00&type=stratus&cov=0.95&wind=15&from=270&seed=1` | Overcast deck |

(`LAB_PRESETS` in `types.ts`. Date 2026-12-15. A's seed is 168 (M4 #297: `pnpm lab:seeds`' top qualifying seed on the
T15–T18 field, checked at 1440×900: sun T 1.000, nearest edge 4.48°, 0.427 covered; seed 1 covers A's sun). B and C
keep seed 1. `LAB_DEFAULTS` is A, so its seed is 168 too. A new field needs a new sweep.)

Review states (T9, in `scripts/probe/lab-shots.mts`):

| | URL | What it is |
| --- | --- | --- |
| **A-away** | `/lab/clouds?t=11:00&type=cumulus&cov=0.38&wind=15&from=270&seed=168&view=345.56` | A with the camera 180° from the sun (165.56°): the sunlit sides, the tops-vs-bases check |
| **A-ref** | A + `&tier=high&scale=1&reproject=0&accum=64` | Every pixel marched, no history, 64-frame mean, single output: what A should converge to |
| **C-ref** | C + the same | The overcast reference |

The refs are shot at 1440×900 DPR 2 on the high tier only. The probe waits for `window.__vol.accumReady`.

**Metrics** (`metrics.json`, from the 100% crops; for comparing runs, not gates):

- `lattice` (T9): the 2×2 checkerboard response on the cloud target's texel grid. It reads real edge detail too, so
  for A it is **not** a pass gate (T11 D2); the reference itself reads 0.008.
- `edgeWidth` (T9): median 10–90% rise of the strongest 1% of edges, CSS px. Lower is crisper.
- `bodyStd` (T9): luma σ over low-saturation 41×41 boxes: lobe structure inside cloud bodies.
- `streak` (T9): Σ(∂y)² ÷ Σ(∂x)² over the 300 px above the horizon. Above ~3: horizontal slices.
- T10 and T11 used scratch measures too (anisotropy and coherence of the horizon band, class asymmetry, the residual
  against A-ref, ΔL single vs layered); their numbers are in `handoffs/T10.md` and `T11.md`, not in `metrics.json`.

Explicit checks on top of the checklist (M2): no dot lattice on thin cloud; no horizontal slices in the horizon band;
a visible bright glow around the sun in A; lobe structure in A's dark bodies; no spokes or repeated rows in C.

**Checklist.** Each item is judged PASS or FAIL per state, at 1440×900 and at 375×812, on every tier:

1. Sunlit tops and darker bases.
2. Detailed edges with no smear.
3. Clouds shrink toward the horizon, with no banding.
4. Warm undersides and a silver lining at dusk (B).
5. The sun is hidden where it is covered, and light bleeds through thin edges (B, and `cloudAtSun=1`, where the
   disc's centre loses at least 85%).
6. Overcast is a continuous, textured deck with no visible tiling (C).
7. Mobile looks equally real.

Plus the GPU targets in §5.

## 8. Ownership

- `plan.json` `owns` is the source of truth (globs per task). The conductor rejects a task whose commit touches
  anything else.
- **Never edit another task's files.** If you need an interface change (a type, a uniform, a contract function, a
  palette colour, something in `renderer.ts`), write it under **"Requests for M1"** in your hand-off and work around
  it in your own files meanwhile.
- `docs/DECISIONS.md` and `docs/PROGRESS.md` are written by T0, M1 and T8 only, because parallel tasks would collide
  there. Every other task records its decisions in its hand-off, and M1 or T8 carries them over.
- Each task owns its own section of `TASKS.md` (between its `<!-- Tn -->` markers) and its hand-off file.

## 9. Workflow (every session is unattended)

1. **Setup.** The conductor prepares your worktree on the branch `vol/<id>-<name>` (from `feat/weather-v6`, the
   integration branch, PR #8; it merges back into it) and a dev server at `http://localhost:$VOL_PORT`. If you run a session by hand, create the branch yourself and start a
   dev server: `WEATHER_MOCK=1 CHAT_MOCK=1 NEXT_DIST_DIR=.next-dev pnpm dev -p 3005`, checking the port first.
2. **Read** `CLAUDE.md`, this brief, `TASKS.md`, `plan.json`, and your dependencies' hand-offs.
3. **One task per session.** Implement only the files your task owns.
4. **Screenshots** where your task asks for them, into `.shots/volumetric-lab/`:
   `pnpm exec playwright screenshot --viewport-size=W,H "<url>" <file>` against the running server. Look at them.
   For several shots, make one contact sheet (`npx tsx scripts/probe/sheet.mts out.png <cols> <w> <files…>`) and
   read that.
5. **Update your section of `TASKS.md`** (status, files, how to verify, notes for the next task). **Write
   `handoffs/<id>.md`**, using the template below.
6. **Gates before the commit** (CLAUDE.md): `pnpm typecheck && pnpm lint && pnpm test && pnpm build &&
   pnpm check:bundle`.
7. **Commit** once: `feat(vol): <id> …` (T7 uses `perf(vol)`, M1 uses `chore(vol)`).
8. **Never** push, deploy, merge, create other branches or worktrees, or start or stop servers you didn't start.

**Hand-off template** (`handoffs/<id>.md`):

```
# <id> hand-off
Status: done | partial | blocked | needs-human
## What I built
## Files (each owned file and what it holds)
## How to verify (commands, URLs, shot paths)
## Decisions (for M1/T8 to carry into docs/DECISIONS.md)
## Known issues
## Requests for M1 (interface changes, with the reason)
## Notes for the next task
```

## 10. Rules carried from CLAUDE.md

- No push, no deploy. Never touch `main`.
- Hex only in `palette.ts` and `globals.css`.
- Gates green before every commit.
- No new dependencies without a DECISIONS entry (here: a Request for M1).
- Accessibility beats design: the controls are keyboard-usable and labelled.
- **Do not change the home page sky** (`src/components/sky/*` outside `volumetric/`, and `src/lib/sky/*` outside
  `volumetric/`). The volumetric code may import from the home page's sky code; never the other way round.
- Never call the real Anthropic API, never hit Open-Meteo, never put keys anywhere but `.env.local`.

## 11. Tools (T6)

Both probes run against a dev or test build of the lab (any build where the gate is open) and take the base URL
from `LAB_URL`, defaulting to `http://localhost:$VOL_PORT`, else `http://localhost:3005`. No new dependencies:
Playwright through tsx, like the other `scripts/probe/` tools.

- `pnpm lab:shots [A B C …]` — review shots into `.shots/volumetric-lab/run-<ts>/`: every state (§7, from
  `LAB_PRESETS`) × tier (high, medium, low) × 1440×900 DPR 2 and 375×812 DPR 3, plus two frames of A 10 s apart
  (wind drift), and `sheet.png`, a contact sheet of the whole run (an HTML grid screenshotted by Playwright).
- `pnpm lab:gpu [A B C …]` — GPU ms/frame per state × tier at 1920×1080 DPR 2 and 375×812 DPR 3 (`GPU_TARGETS`),
  5 s per cell, read through `window.__vol` from the renderer's per-frame `EXT_disjoint_timer_query_webgl2` query
  (the probe samples the latest finished result every 100 ms). Prints a table (mean / p95 / max, rows over the §5
  targets marked `OVER`) and writes `<run>/gpu.json`. `RUN_DIR=<shots run> pnpm lab:gpu` files the JSON next to
  that run's shots.

**T9: review tooling for the realism round.** `scale`, `reproject`, `accum` and `out` are URL state (`lab-state.ts`)
and controls in the panel's "review" section, wired since M2 (§3 holds the full table, with T11's `sout`, `hold`,
`lift` and `clampviz`). The camera azimuth is the existing `view`.

| Param | Values | Default | Meaning |
| --- | --- | --- | --- |
| `scale` | 0.25..1 or empty | empty | The cloud target's scale instead of `TIERS[tier].scale` |
| `reproject` | 0, 1 | 1 | 0: march every pixel every frame, with no checkerboard and no history |
| `accum` | integer 0..256 | 0 | > 0: the renderer freezes time and averages N frames (a reference render) |
| `out` | single, layered | single | `layered`: clouds and background as separate outputs |

- **`LAB_URL` is required** by both probes, and there is no default port:
  `LAB_URL=http://localhost:<port> pnpm lab:shots`. `VOL_PORT` no longer stands in, so a probe can never shoot
  another session's server.
- `pnpm lab:shots [A B C A-away A-ref C-ref …]` — the default is all six. A, B and C are unchanged. New:
  - **A-away**: state A with the camera 180° from the sun (`view=` is the sun's bearing + 180°), captured like A–C.
  - **A-ref**, **C-ref**: `scale=1&reproject=0&accum=64`, at 1440×900 DPR 2 on the high tier only: every pixel
    marched, no reprojection, a 64-frame mean. The probe waits for the mean through `window.__vol.accumReady`, which
    T10 exposes. A renderer without the flag ignores the params, so the probe warns and labels the shots "NOT a
    reference render": they are ordinary renders of the preset at the tier's scale.
- `crops/` — a 100% crop of every 1440×900 shot, unscaled device px (byte-exact; no resampling):
  `<shot>-g0.png` … `<shot>-g5.png`, six 600×600 crops with their centres at 1/6, 1/2 and 5/6 of the width and at
  25% and 55% of the height (row-major), and `<shot>-band.png`, the 300 device px above the horizon.
  `crops.png`: one row per shot, the six crops side by side and the band under them.
  `pair-A.png`: each crop of A-high beside the same crop of A-ref.
- `metrics.json` — one entry per crop, plus a per-shot `summary`. The numbers are for comparing runs; they are not
  gates. Luma is Rec.709 luma of the sRGB bytes; saturation is HSV saturation.
  - `lattice`: the crop box-resampled onto the cloud target's texel grid (texel k covers device px
    [k/scale, (k+1)/scale), in phase with the frame), then the mean absolute response of [[1, −1], [−1, 1]] on luma
    over the 2×2 windows whose four texels all have saturation < 0.35. A 2×2 checkerboard of amplitude A on that grid
    reads 4A. `latticeQuads` is how many windows counted.
  - `edgeWidth`: the median 10–90% rise width in CSS px of the strongest 1% of Sobel edges, each profiled ±12 device
    px along its gradient. Within 1% from about 4 to 10 device px of width; a wider edge is cut off by the window and
    reads narrow (−7% at 15 px).
  - `bodyStd`: the median standard deviation of luma over the 41×41-pixel boxes whose mean saturation is < 0.2.
  - `streak` (the band only): Σ(dL/dy)² ÷ Σ(dL/dx)² of the band's Sobel gradients. Above 1: horizontal streaks.
- The image code is Node-only, with no image dependency: `scripts/probe/lab-image.mts` decodes and encodes PNG
  (verified byte-exact against Chromium on a lab screenshot) and `lab-metrics.mts` holds the metrics.
  `tests/unit/vol-lab-metrics.test.ts` checks each one on a 2×2 checkerboard, a step edge blurred with a known
  sigma, and stripes.

**T13: photo references, ground truth and masked shots.**

- `pnpm lab:shots [A B C A-away A-ref C-ref A-gt A-away-gt B-gt C-gt …]` — the default is the six real-time states; the four `-gt` states run only when named (M3 #250: at DPR 2 a ground truth takes hours, and a timed-out mean is shot as a partial, labelled NOT converged, instead of ending the run). New since T9:
  - **A-gt, A-away-gt, B-gt, C-gt**: the refs plus `gt=1` (T12's parameter, a ground-truth march). A renderer without the
    parameter ignores it, so until T12 lands they are the refs again. Captured like the refs (1440×900 DPR 2, high tier),
    waiting for `window.__vol.accumReady` with a **15-minute** timeout: ground-truth frames take seconds, and the mean wants 64.
  - `pair-<state>-gt.png`: each crop of `<state>-high` beside the same crop of `<state>-gt`, the two bands under them.
    `pair-A.png` (A-high beside A-ref) is unchanged.
  - `<name>-masked.png` for every shot, desktop and mobile, and `masked.png`, a sheet of them: the home page's landscape in
    `--ink` over the foot of the sky. It is `SkyFallbackBand` (the first-paint fallback, built from the same world and path
    data as the canvas), rendered into the lab page and laid out by the site's own CSS, so its height is `--band-h` there
    (18vh from 808 px wide, else 14svh, 110–200 px), with its foot on the lab's horizon row. It is an approximation: the
    home page pins the band to the viewport's foot, and phones draw another scene (`refs/README.md`).
- `pnpm lab:refs` — the photo references (`refs/README.md` says what to shoot, `refs.json` lists them): the same metrics on
  photos of real skies. Each photo is decoded by Chromium (no image dependency), its field of view read from the JPEG's EXIF
  (`FocalLengthIn35mmFilm`, parsed by hand: `hFOV = 2·atan(18 / f)` across the long side; else `hFovDeg`), and it is brought to
  the lab's scale, 33.7 px per degree (the 1440×900 DPR 2 frame), with a box filter, so a number in px means the same on both.
  Writes `.shots/volumetric-lab/refs/metrics.json` and prints the median and range per state.
  `pnpm lab:refs --grid <photo>` writes a labelled pixel grid over a photo, to read `sunPx` and `horizonRow` off.
- **The ratio metrics** (T13): one set per shot in `metrics.json`'s `frames[]` (every shot, the whole frame), and in the refs'
  `metrics.json` under the same names. They compare runs and photos. They are not gates.
  - `edgeWidth` (refs) is `frameEdgeWidth` (lab): T9's `edgeWidth` in **device px** over the whole sky above the horizon.
    `bodyStd` is `frameBodyStd`: likewise. T9's per-crop `edgeWidth` and `bodyStd` in `summary[]` are unchanged.
  - `sunRatio`: the median linear luminance 4–6° from the sun over that 30–40° from it, the rings cut at the horizon and
    drawn with the frame's px per degree (`pxPerDeg`). The far ring the brief names, 85–95°, is used only where the frame
    holds it (a panorama): neither the lab's 85° frame nor a 1× camera reaches 95°. `sunFarDeg` records which was used,
    `sunNearPx` and `sunFarPx` how many px counted.
  - `baseTop` (daytime states): cloud px are those that are not sky (HSV saturation < 0.3, or hue outside 190–250°), above
    the horizon and outside 1.5° of the sun. For each connected region of ≥ 2000 px, the mean luminance of its lowest fifth
    of rows over its highest fifth; the median over the regions (`baseTopRegions`). Under 1: darker bases.
  - `lumSpread` (daytime states): (p95 − p5) / p99 of the cloud px's linear luminance (`cloudPixels`).
  - `horizonCalm`: the streak metric on the 4° above the horizon. (`bandStreak` is T9's, on the 300-device-px band.)
  - Luminance is linear, the sRGB bytes decoded: that is what makes the four ratios independent of exposure. The sky rule
    holds by day only. B's dusk sky is neither blue nor grey, so `baseTop` and `lumSpread` are null for B.
  - A photo with no field of view (no EXIF focal length and no `hFovDeg`) gives no `sunRatio` and no `horizonCalm`.

**T17: seed sweep, ground-truth runner, tier consistency.** Three commands on three shared modules. `lab-model.mts` holds the
model hash, the review states' URLs (A, A-away, B, C) and the ground truths on disk; `lab-transmittance.mts` reads the
transmittance view (`displayColor` backwards, the sun's px, the angles, the sweep's criteria); `lab-page.mts` launches
Chromium on the GPU, waits for `window.__vol` and captures the canvas **with the lab's chrome hidden** (the controls pill
and Next's dev indicator sit over the canvas: the dark pill reads as covered sky). Their pure parts are tested in
`tests/unit/vol-lab-tools.test.ts` (26). All need `LAB_URL`.

- `pnpm lab:seeds [A|A-away|B|C] [N]` — the seed sweep: which weather-map seeds give a state with a clear sun, a cloud edge
  3–6° from it and 30–46% of the sky covered. For seeds 1..N (default 200; 1.3 s a seed) it loads the lab at 720×450 DPR 1,
  tier high, frozen, with `&seed=<n>&debug=transmittance&scale=1&reproject=0&accum=16`, and reads `sunT` (the transmittance
  at the sun's px), `nearestEdgeDeg` (the angle from the sun to the centre of the nearest px with T < 0.5) and
  `coveredFraction` (the px above the horizon with T < 0.5). A seed qualifies on sun T ≥ 0.9, edge 3–6°, covered 0.30–0.46;
  the qualifying seeds are printed, the edge nearest 4.5° first, and written with every reading to
  `.shots/volumetric-lab/seeds.json` (a copy under `seeds/<sources8>-<state>-<mode>.json`).
  - **Why `scale=1&reproject=0&accum=16`, three params more than the brief named.** On the tier's own pipeline (0.35 cloud
    target, jittered history) the reading is not a property of the field: a wisp beside the sun that the 252×158 target
    loses at one moment and keeps at the next moved seed 68's nearest edge from 4.44° to 3.33° between two runs, where
    the sweep reads 2.84°. One whole frame is not enough either: the march's start is blue-noise jittered per frame, and
    a wisp thinner than the step is hit by some frames and missed by others (seed 68: 1.84° on one frame; the nearest
    edge px moved by one between runs). The mean of 16 whole frames reads identically on every run (12 of 12 seeds, twice).
    `LIVE=1` reads the tier's own pipeline instead, for that comparison (mode `live`).
  - The reading is still at 720×450: a wisp under 2 px there reads further away than at 1440×900 (0.4° over seeds 182 and
    72, on single frames). Look at the top seeds at review size before choosing one.
  - The sun's px is computed (`sunPxOf`: `window.__vol` exposes no sun position), and the edge distance is the exact angle
    between the sun's direction and the px's ray, so it holds away from the frame's centre. The T = 0.5 contour lies up to
    half a px (0.06°) nearer the sun than the nearest covered px's centre.
  - **T17's run on the current field (M3's model):** 11 of 200 qualify: 182 (4.17°, 0.348), 158 (4.94°, 0.357), 106 (4.96°,
    0.361), 15 (4.97°, 0.304), 64 (3.99°, 0.449), 144 (3.99°, 0.459), 116, 161, 72 (3.14°), 45, 99. The edge is the binding
    constraint: of the 119 seeds with a clear sun, 89 have their nearest cloud more than 6° away, 10 under 3°, 20 in
    range, and 9 of those fail coverage. Over all seeds the edge is 0.07–32.9° (median 4.48°) and coverage 0.14–0.62
    (median 0.39). The field changes in T15: run it again in M4.
- `pnpm lab:gt [A A-away B C …] [--keep-going]` — the ground-truth runner (default all four). It renders `gt=1` for each
  state, one at a time at DPR 1, 1440×900 CSS px, high tier, a mean of 64 sweeps, and keeps it as
  `.shots/volumetric-lab/gt/<state>-<hash8>.png` with a JSON sidecar (frames, time taken, the hash and every source's
  digest, the URL, the viewport). `GT_DIR=<dir>` moves the folder.
  - **The model hash** is SHA-256 over the GLSL modules (`src/components/sky/volumetric/*.glsl.ts`, name order) and
    `noise-gpu.ts`, each as its path, a NUL, its bytes and a NUL, then the state's lab URL (`gtPath`, the whole query). A
    state whose `<state>-<hash8>.png` and sidecar exist is skipped, so the hours are spent once per model. It does **not**
    cover `weather-map.ts`, `noise/*.ts`, `scene.ts`, `types.ts` or the GT passes in `targets.ts`: after a change there,
    delete the folder or add the file to `modelSourcePaths`.
  - It waits for `window.__vol.accumReady` with no overall timeout and prints the renderer's progress every 30 s (the
    sweeps folded, the sweep in progress, the last sweep's time, the time left). A lost GPU context ends the run with exit
    code 1 and writes nothing: the canvas's `webglcontextlost` event or `gl.isContextLost()`. B's ground truth loses it on
    macOS every time (T12), so name the others, or pass `--keep-going` to go on with the next state on a fresh page and
    still exit 1. A page that stops answering for 5 minutes is an error too.
  - T12's timings at full size on an M2 alone: C 35 min, A 1 h 43 min, A-away 1 h 20 min. **T17 completed none at full
    size:** its C render was stopped at sweep 18 of 64 after 28 min, with two other sessions rendering on the same GPU
    (sweeps of 48–260 s). The runner is verified on a 360×225 and a 180×113 C (a 64-sweep mean each) and with a forced
    context loss; `gt/` stays empty until `lab:gt` runs with the GPU to itself.
- `pnpm lab:shots [A B C A-away A-ref C-ref A-gt A-away-gt B-gt C-gt …]` — the four `-gt` states are no longer rendered
  (at DPR 2 a ground truth never finishes). Each is now `pair-<state>-gt.png` from the newest ground truth in `gt/` whose
  hash matches the working tree's sources, at DPR 1: the live high-tier shot's crops box-filtered to 300×300 beside the
  ground truth's, the two 150-px bands under them. Naming one also shoots the live cell it needs (the state, high tier,
  1440×900) when the run hasn't it. Without a current ground truth the pair is skipped and the line says to run `lab:gt`.
  The default is the six rendered states.
- `pnpm lab:tiers [A A-away B C …]` — tier consistency (`SEED=<n>`, default 1). It captures the high, medium and low tiers
  of each state at 1440×900 DPR 1, frozen, into `.shots/volumetric-lab/tiers/<state>-<tier>.png`, reduces each to whole 8×8
  box means of Rec.709 luma (the floats, not re-quantised), and reports medium against high and low against high: the mean
  |ΔL| and the p99 in % of luma, over the block rows above the horizon (`sky`) and over the whole frame (`frame`). It writes
  `.shots/volumetric-lab/tiers.json` (a copy under `tiers/` by the model's sources). **There is no gate.**
  - T17's run on the current field (sky, mean / p99, medium vs high · low vs high): A 3.83 / 47.2 · 3.93 / 47.8; A-away 3.02
    / 37.3 · 3.04 / 37.3; B 1.23 / 16.9 · 1.23 / 17.3; C 0.57 / 2.8 · 0.59 / 2.8. Medium and low read alike and far from
    high because they share the 64³ SHAPE noise against high's 128³ (M3 #252); C's deck is the same field on every tier.
    After T15 the tiers should show the same clouds: the numbers are the before.
