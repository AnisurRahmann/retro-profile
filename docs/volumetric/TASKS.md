# Volumetric clouds lab: task board

Read `BRIEF.md` first. `plan.json` is the machine-readable copy of this board, and its `owns` globs are binding. The
table below is static. Each task updates only its own section, between its `<!-- Tn -->` markers, so parallel merges
don't collide. The detail goes in `handoffs/<id>.md`.

| Task | Agent | Depends on | Owns (summary) | Prompt |
| --- | --- | --- | --- | --- |
| **T0** Brief, interfaces, lab skeleton | Claude Code | none | `types.ts`, `renderer.ts`, `assemble.ts`, `debug-views.ts`, `common.glsl.ts`, `scene.ts`, `gate.ts`, the lab page shell, docs | `prompts/T0.md` |
| **T1** Noise textures on the GPU | GLM | T0 | `src/lib/sky/volumetric/noise/**`, `noise-gpu.ts`, `vol-noise.test.ts` | `prompts/T1.md` |
| **T2** Weather map | GLM | T0 | `src/lib/sky/volumetric/weather-map.ts`, `vol-weather-map.test.ts` | `prompts/T2.md` |
| **T3** Lab controls and URL state | GLM | T0 | `src/app/lab/clouds/controls/**`, `lab-state.ts`, `vol-lab-state.test.ts` | `prompts/T3.md` |
| **T4** March, density, lighting | Claude Code | T0 | `march.glsl.ts`, `density.glsl.ts`, `lighting.glsl.ts` | `prompts/T4.md` |
| **T5** Sun, moon, stars behind the clouds | Claude Code | T0, T4 | `background.glsl.ts`, `sun-cell.ts`, `lab-cloud-at-sun.spec.ts` | `prompts/T5.md` |
| **T6** Lab screenshots and GPU probe | GLM | T0, T3 | `scripts/probe/lab-*.mts`, `package.json` scripts, BRIEF "Tools" (append) | `prompts/T6.md` |
| **M1** Review of T1–T6 | Claude Code | T1–T6 | everything volumetric (review fixes), DECISIONS, PROGRESS | `prompts/M1.md` |
| **T7** Performance | Claude Code | M1 | `targets.ts`, `reproject.glsl.ts`, `tiers.ts`, `vol-tiers.test.ts` | `prompts/T7.md` |
| **T8** Visual tuning, then the owner's review | Claude Code | T7 | the `*.glsl.ts` constants and shaping, `weather-map.ts` coverage mapping, DECISIONS, PROGRESS | `prompts/T8.md` |
| **T9** Review tooling for the realism round | GLM | T8 | the `LabState` type in `types.ts`, `lab-state.ts` + tests, `controls/**`, `scripts/probe/lab-*.mts`, BRIEF "Tools" (append) | inline (the conductor's prompt) |
| **T10** Realism: LOD, scattering, aureole | Claude Code | T8 | `density`, `lighting`, `march`, `background` `.glsl.ts`, `noise-gpu.ts` filtering, `applyReviewParams` in `renderer.ts` | (session brief) |
| **T11** Checkerboard reconstruction, layered output | Claude Code | T8 | `reproject.glsl.ts`, `targets.ts`, `tiers.ts`, `CloudPipeline` in `types.ts`, the lab page shell, the output wiring in `renderer.ts` | (session brief) |
| **M2** Merge and review of T9–T11 | Claude Code | T9–T11 | everything volumetric (review fixes), BRIEF, DECISIONS | inline |
| **T13** Base altitude, photo refs, GT and masked shots | GLM | M2 | `weather-map.ts` + tests, `scripts/probe/lab-*.mts` + package scripts, `docs/volumetric/refs/**`, BRIEF "Tools" (append), `.gitignore` (one line) | inline (the conductor's prompt) |
| **T12** Lighting and sampling rebuild (BSM, adaptive march, GT) | Claude Code | M2 | `density`, `lighting`, `march`, `bsm` `.glsl.ts`, the BSM and GT parts of `targets.ts`, `TIERS` steps/BSM in `types.ts`, `lab-state.ts` `gt`, `sun-cell.ts`, `PORT.md`, `third_party/three-geospatial/` | inline (the conductor's prompt) |
| **T14** 4×4 temporal reuse, tier configs, the budget | Claude Code | T12, T13 | `reproject.glsl.ts`, the temporal parts of `targets.ts`, `tiers.ts`, `TIERS` in `types.ts`, the frame-loop wiring in `renderer.ts` | inline (the conductor's prompt) |
| **M3** Merge and review of T12–T14 | Claude Code | T12–T14 | everything volumetric (review fixes), BRIEF, DECISIONS | inline |
| **T15** Noise precision, takram scales, one noise size, GT tiling | Claude Code | M3 | `density`/`march` `.glsl.ts` (GT parts), `noise-gpu.ts`, `NOISE_SIZE` in `types.ts`, `gt.ts`, `debug-views*`, `sun-cell.ts` | inline |
| **T16** Directional sky light, CIE overcast, fireflies | Claude Code | M3 | `lighting.glsl.ts`, `sky-sh.ts` + tests, `uSkySH*` in `types.ts` (+ `background.glsl.ts`, `renderer.ts` lines, #269) | inline |
| **T17** Seed sweep, GT runner, tier consistency | GLM | M3 | `scripts/probe/lab-*.mts` + package scripts, BRIEF "Tools" (append) | inline (the conductor's prompt) |
| **T18** Frame-time spikes, outline quality, budget | Claude Code | T15–T17 | `targets.ts`, `reproject.glsl.ts`, `tiers.ts`, `TIERS`/`GPU_TARGETS` in `types.ts`, frame loop in `renderer.ts`, `lab-gpu.mts` | inline |
| **M4** Merge and review of T15–T18 | Claude Code | T15–T18 | everything volumetric (review fixes), BRIEF, DECISIONS | inline |
| **I1** Home preview behind `NEXT_PUBLIC_SKY_VOL` | Claude Code | M4 | `next.config.ts` env, `SkyRenderer.tsx` (VOL branches), `backing-runner.ts` option, `home-layer.ts`, `cloud-layer.ts`, `from-weather.ts`, `home-view.ts`, `home-state.ts`, `home-backing.ts`, `RendererOptions.scene` / `setPaused`, `check-bundle.ts`, `home-vol.mts`, DECISIONS #303–#309 | inline |

**Order.** T1, T2, T3 and T4 can run in parallel once T0 is merged. T5 needs T4, and T6 needs T3. M1 waits for all
six. Then T7, then T8. T8 ends with status `needs-human`: the owner reviews the lab before anything reaches the home
page.

**Statuses:** `todo` · `in-progress` · `done` · `partial` · `blocked` · `needs-human`.

---

<!-- T0 -->
### T0: brief, interfaces, lab skeleton

**Status:** done (2026-11-27, `feat/volumetric-lab`)

**Files:**
- `docs/volumetric/{BRIEF.md, TASKS.md, plan.json, handoffs/T0.md}`
- `src/components/sky/volumetric/{types, renderer, assemble, debug-views, common.glsl}.ts`
- `src/lib/sky/volumetric/{scene, gate}.ts`
- `src/app/lab/clouds/{page, LabClient}.tsx`
- Typed placeholders in every later task's file
- Tests: `tests/unit/vol-{assembly, gate, scene}.test.ts`, `tests/e2e/lab-smoke.spec.ts`

**Done when:**
- The gates are green.
- `/lab/clouds` draws the gradient with a placeholder sun.
- `lab-smoke` passes.
- Every later task's file exists as a typed placeholder.
- The assembly test enforces the GLSL contract.

**How to verify:**
- `pnpm vitest run tests/unit/vol-*.test.ts`
- `pnpm e2e:only tests/e2e/lab-smoke.spec.ts` after `pnpm build:e2e`
- Open `http://localhost:<port>/lab/clouds`

**Notes for the next tasks:**
- Contract and placeholder notes: see `handoffs/T0.md`.
- The gradient bands in 8 bits until T5 dithers it.
- T4 starts on flat noise, so it needs `VOL_TEMP_NOISE`.
<!-- /T0 -->

<!-- T1 -->
### T1: noise textures on the GPU

**Status:** done (2026-11-27, `vol/T1-noise`)

**Files:**
- `src/lib/sky/volumetric/noise/recipes.ts`: the octave tables and two contrast constants; one table drives GPU and CPU
- `src/lib/sky/volumetric/noise/reference.ts`: the CPU reference (hash, Perlin, Worley, the channel recipes)
- `src/lib/sky/volumetric/noise/glsl.ts`: the fragment sources, written out from the recipes; the slice viewer's main
- `src/lib/sky/volumetric/noise/blue.ts`: void-and-cluster blue noise, made once per session
- `src/lib/sky/volumetric/noise/layout.ts`: the slice viewer's tile layout (pure)
- `src/lib/sky/volumetric/noise/index.ts`: the barrel
- `src/components/sky/volumetric/noise-gpu.ts`: `createNoiseTextures` (slices through a framebuffer, mipmaps, timing,
  a per-context cache) and the `noise` debug view
- Tests: `tests/unit/vol-noise.test.ts` (59)
- `docs/volumetric/handoffs/T1.md`

**How to verify:**
- `pnpm vitest run tests/unit/vol-noise.test.ts`: tileability, range, hash quality, recipes, GLSL, blue noise, layout
- With a dev server: `http://localhost:<port>/lab/clouds?debug=noise` (add `&tier=medium` or `&tier=low`). Eight labelled
  slices and a z slider (keyboard: Home, End, arrows). The console has one `[vol] noise <tier>: … ms` line per load.
- `.shots/volumetric-lab/T1-noise.png` (1440×900).
- GPU against CPU: 0.5/255 apart, the numbers are in `handoffs/T1.md`.

**Notes for the next task:**
- T4: `texture(uShape, p).r` is Perlin-Worley, `.gba` Worley fbm from 2, 4 and 8 cells per tile; `texture(uDetail, p).rgb`
  is Worley fbm from 2, 4 and 8. Every channel spans 0..1. R is 0 in 52% of the volume (clear air) and reaches 1 in
  its dense cores; the Worley fbm channels have their median at 0.45.
- Mip chains exist, for `textureLod` on far steps. MIN_FILTER stays LINEAR, so `texture()` reads level 0.
- 64³ and 128³ are the same noise; 128³ adds one octave each to SHAPE's R (Perlin at 32) and A.
- A browser's first load compiles the shaders, which took 160–900 ms here; every load after is under 100 ms. See
  "Known issues" in the hand-off.
<!-- /T1 -->

<!-- T2 -->
### T2: weather map

**Status:** done (2026-11-27, `vol/T2-weather-map`)

**Files:**
- `src/lib/sky/volumetric/weather-map.ts`: `generateWeatherMap` (pure, seeded, tileable), `windVelocity` +
  `WIND_TIMELAPSE` (15, documented), `createWeatherMap` (LINEAR/REPEAT upload; regenerates only when the field
  params change — the wind only scrolls)
- Tests: `tests/unit/vol-weather-map.test.ts` (30)
- `docs/volumetric/handoffs/T2.md`

**How to verify:**
- `pnpm vitest run tests/unit/vol-weather-map.test.ts`: determinism, the mean windows (cumulus@0.38, stratus@0.95),
  the cumulonimbus cells, the forcedCell wrap, precipitation concentration, the wind scroll, regeneration
- All five gates green, plus `pnpm build:e2e` + `pnpm e2e:only tests/e2e/lab-smoke.spec.ts` (the real WebGL path)
- No lab screenshot: `?debug=weather` is T4's in-shader view, so T2 ships no JS view of its own

**Notes for the next task:**
- T4: `weatherAt` gives (coverage, type, precipitation) per texel, and the type channel varies per texel: stratus 0,
  cumulus 0.5; a cumulonimbus sky is a cumulus-grade field with its 1–2 seeded cells stamped to type 1, and a
  forcedCell stamps type 0.5. Read the map's G, not just `uCloudType`.
- Measured statistics (bytes, every seed): cumulus@0.38 → mean 0.377, 24% clear (< 0.02), 44% cores (> 0.5), ceiling
  0.718; stratus@0.95 → mean 0.94–0.95, deck 0.66–1.0, no holes. Precipitation = param × smoothstep(0.45, 0.95, cov).
- The generator calibrates the noise per map (percentile rank for the patchy field, z-score for stratus), so
  `coverage` is the map's mean target for every seed — which is what types.ts documents the param to be.
- `WIND_TIMELAPSE` went 6 → 15: 15 km/h crosses the 40-km tile in ~10.7 min, so T6's frames 10 s apart drift ~2 texels.
<!-- /T2 -->

<!-- T3 -->
### T3: lab controls and URL state

**Status:** done (2026-11-27, `vol/T3-lab-controls`, M1 follow-up F1)

**Files:**
- `src/lib/sky/volumetric/lab-state.ts`: parse/serialise with clamping to the documented ranges, real calendar dates,
  strict `HH:MM`, integer seeds; `cloudAtSun` accepts `cover` as a synonym for `1` (F1); `presetState` = defaults +
  `LAB_PRESETS`, i.e. the §7 acceptance URLs.
- `src/app/lab/clouds/controls/index.tsx`: the panel — presets A–C and every `LabState` field, the real sun's
  elevation (Asia/Dhaka, `astro.ts`), the frame-time readout (timer-query GPU ms, else rAF ms, plus tier), collapse
  remembered per session. Every change → one `renderer.setState` + `history.replaceState` per animation frame (T7's
  throttle note).
- `src/app/lab/clouds/controls/widgets.tsx`: the labelled primitives (Section, Slider, Seg, Toggle, NumField,
  SelectField, DateField, FrameReadout).
- Tests: `tests/unit/vol-lab-state.test.ts` (16).
- `docs/volumetric/handoffs/T3.md`

**How to verify:**
- `pnpm vitest run tests/unit/vol-lab-state.test.ts`; all five gates green.
- Open the lab, click "controls +": drag a slider, click a preset — the URL and the render follow (`window.__vol.state`).
- `.shots/volumetric-lab/T3-controls.png` (1440×900, panel expanded over state A).

**Notes for the next task:**
- The panel starts **collapsed** (sessionStorage) so `lab:shots` / `lab:gpu` keep a clean corner; only the small
  "controls +" pill and the ms readout show.
- Preset buttons apply the §7 acceptance states exactly, so `debug`, `view` and `tier` reset with them.
- The type group abbreviates cumulonimbus as "cb" (title has the full word); the debug select lists
  `SHADER_DEBUG_VIEWS` + "noise".
- Keyboard: native inputs and buttons throughout; sliders arrow-step (time 5 min, coverage 0.01).
<!-- /T3 -->

<!-- T4 -->
### T4: march, density, lighting

**Status:** done (2026-11-27, `vol/T4-core`)

**Done when:**
- State A shows lit tops, darker bases, clouds shrinking to the horizon and no banding. Use `VOL_TEMP_NOISE` (in
  `density.glsl.ts`, helpers prefixed `density`) until T1 and T2 are merged.
- The contract functions are implemented and the assembly test is green.
- `.shots/volumetric-lab/T4-*.png` at 1440×900 have been looked at.
- The hand-off lists the uniforms used and where `VOL_TEMP_NOISE` must be removed.

**Files:**
- `march.glsl.ts`: shell span, geometric steps, blue-noise jitter, early exit, debug views.
- `density.glsl.ts`: per-type gradient, anvil, coverage remap, erosion, wind and shear, temporary noise.
- `lighting.glsl.ts`: 6-step light march, multi-scatter octaves, dual-lobe HG, powder, two-stream diffuse term,
  ambient, aerial perspective.

**How to verify:**
- `pnpm vitest run tests/unit/vol-assembly.test.ts`
- `/lab/clouds?t=11:00&type=cumulus&cov=0.38&freeze=1`, with `&view=345` or `&debug=weather|density|transmittance|light|depth`
- Shots, from `.shots/volumetric-lab/`:
  - `T4-{A,A-away,A-side,B,C,night}.png`: temporary noise.
  - `T4-real-*.png`: on T1's and T2's real textures, overlaid temporarily and not committed.
  - `T4-debug-views.png`.

**Known issues:**
- Per-frame jitter grain until T7's reprojection.
- GPU at full resolution: 6–11 ms on the real textures, 32–95 ms on the temporary noise.
- Dusk shadow sides are a little brown, and night clouds are a little bright (T8).

**Uniforms per module:**
- density: `uWeather`, `uWeatherOffset`, `uWindVel`, `uTime`, `uShape`, `uDetail`.
- lighting: `uSunDir`, `uSunColor`, `uSunVisible`, `uMoonDir`, `uMoonVisible`, `uMoonFraction`, `uZenith`, `uMid`,
  `uHorizonCol` (and `skyGradient`).
- march: `uCloudType`, `uDebug`, `uBlue` and `uFrame` (through `blueNoise`).
- Unused: `uPrecip` and `uCoverage` (map channels instead).

**Notes for the next task:**
- M1 removes `VOL_TEMP_NOISE`. The exact lines are in `handoffs/T4.md`.
- T5: transmittance hides the sun, and `applyAerial` calls `skyGradient`.
- T7: reproject with `gCloudDist`.
- Requests for M1: emit `VOL_MIN_TRANSMITTANCE`, and decide on `uPrecip` and `uCoverage`.
<!-- /T4 -->

<!-- T5 -->
### T5: sun, moon and stars behind the clouds

**Status:** done (2026-11-27, `vol/T5-background`). The e2e check skips, with the reason, until M1 merges T2 and
removes `VOL_TEMP_NOISE`.

**Done when:**
- The sun (limb darkening, bloom at 3 radii), the moon (phase, terminator, earthshine, glow) and the seeded,
  twinkling stars match the look of `bodies.ts` and `particles.ts`.
- The gradient is dithered.
- `final = cloud.rgb + cloud.a × background`.
- `forcedCellFor` (in `sun-cell.ts`) handles `cover` and `edge`.
- `tests/e2e/lab-cloud-at-sun.spec.ts` passes: the disc centre loses at least 85% of its brightness.
- Screenshots in `.shots/volumetric-lab/T5-*.png`: B with and without `cloudAtSun`, and 20:30 with the moon.

**Files:**
- `background.glsl.ts`:
  - The gradient, with the horizon glow and a blue-noise dither (in `background()` only).
  - Stars: a cube-mapped field seeded per day that twinkles and turns with the sun's hour angle.
  - The moon: a sphere lit from the sun's side, with `uMoonFraction`, earthshine and glow.
  - The sun: a limb-darkened disc with three blooms.
- `sun-cell.ts`: `forcedCellFor`, with the cell on the sun's (or the moon's) ray at 2.2 km, 5–8 km in radius, and
  `edge` shifted 0.4 radii sideways.
- Tests: `tests/unit/vol-sun-cell.test.ts` and `tests/e2e/lab-cloud-at-sun.spec.ts`.
- `renderer.ts` is unchanged: T0 already calls `forcedCellFor`.

**How to verify:**
- `pnpm vitest run tests/unit/vol-sun-cell.test.ts tests/unit/vol-assembly.test.ts`
- `pnpm build:e2e && pnpm e2e:only tests/e2e/lab-cloud-at-sun.spec.ts`. It asks for the GPU, and skips until T2 and
  M1 are in.
- Shots: `.shots/volumetric-lab/T5-{B,B-edge,B-cover,A,A-edge,A-cover,night,night-cover,night-clear,sun-clear-1100,sun-clear-1645}.png`
  and `T5-sheet.png`.
- Disc centre with cloudAtSun 0 → 1, in linear luminance: A goes from 1.00 to 0.099 (−90%).

**Notes for the next task:**
- **M1:** once T2 and the `VOL_TEMP_NOISE` removal are in, the cloud-at-sun check runs.
  - With T1 and T2 overlaid and the define off, it was run with GPU args. Result: it passed in 1.0 s, with the disc at −90%.
  - `lab-smoke` (T0) times out in `locator.screenshot` on the e2e build. Playwright's default Chromium uses software
    GL, on which the march takes seconds per frame. It needs GPU args, as `lab-cloud-at-sun` has, or T7's cost
    cuts.
- **B can't show the sun.** B's 3.4° sun is hidden by the horizon cloud band whatever `cloudAtSun` says. See the
  hand-off's request: a forced clear gap.
- **T7:** draw `background()` in the full-resolution composite.
- **T8:** the tunables are `BACKGROUND_*` and `SUN_CELL`.
<!-- /T5 -->

<!-- T6 -->
### T6: lab screenshots and GPU probe

**Status:** done (2026-11-27, `vol/T6-probes`)

**Files:**
- `scripts/probe/lab-shots.mts`: states A–C (from `LAB_PRESETS`) × tiers high/medium/low × 1440×900 DPR 2 and
  375×812 DPR 3, plus two frames of A 10 s apart, into `.shots/volumetric-lab/run-<ts>/`, with a `sheet.png`
  contact sheet (an HTML grid screenshotted by Playwright).
- `scripts/probe/lab-gpu.mts`: GPU ms/frame per state × tier at 1920×1080 DPR 2 and 375×812 DPR 3, 5 s per cell,
  from `window.__vol` (the renderer's per-frame EXT_disjoint_timer_query_webgl2 query); prints a table with the
  §5 targets marked `OVER` and writes `<run>/gpu.json` (`RUN_DIR` files it beside a shots run).
- `package.json`: `lab:shots`, `lab:gpu`. `docs/volumetric/BRIEF.md`: §11 "Tools" (appended).

**How to verify:**
- With the dev server up (`WEATHER_MOCK=1 CHAT_MOCK=1 NEXT_DIST_DIR=.next-dev pnpm dev -p 3005`):
  `pnpm lab:shots && RUN_DIR=$(ls -td .shots/volumetric-lab/run-* | head -1) pnpm lab:gpu`.
- Full run against the T1–T5 code: `.shots/volumetric-lab/run-20261127-072009/` (20 shots, sheet.png, gpu.json).

**Notes for the next task:**
- Pre-T7 numbers are far over the §5 targets (100–400 ms desktop, 33–124 ms mobile) on the real GPU (verified
  ANGLE Metal, Apple M2) — expected: the placeholder pipeline marches at full resolution every frame. `OVER`
  marks the two target cells.
- In several cells `gpuMs` exceeds `rafMs`; the timer-query semantics are T7's to interpret before trusting the
  absolute values (see the hand-off).
- Details and the tsx `__name` pitfall for `page.evaluate`: `handoffs/T6.md`.
<!-- /T6 -->

<!-- M1 -->
### M1: review of T1–T6

**Status:** done (2026-11-27, `feat/volumetric-lab`). No follow-up blocks T7. **T3 was never delivered** (no branch
exists): see F1.

**Merged** (each with `--no-ff`; gates green after each):
- `vol/T1-noise`
- `vol/T2-weather-map`
- `vol/T4-core`
- T5's commit `20df856` (the `vol/T5-background` ref was stale)
- `vol/T6-probes`

**Fixed:**
- `VOL_TEMP_NOISE` removed. `weatherAt` uses `textureLod`.
- `VOL_MIN_TRANSMITTANCE` define (T4).
- Probes: `load` instead of `networkidle`, and a tier-mismatch flag (T6).
- `types.ts` documents the mip chains (T1).
- `.next-dev` ignored by git, ESLint and tsc (T1, T6).

**How to verify:**
- Gates: `pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm check:bundle`.
- e2e: `pnpm build:e2e && pnpm e2e:only tests/e2e/lab-cloud-at-sun.spec.ts tests/e2e/lab-smoke.spec.ts` (both pass;
  cloud-at-sun no longer skips).
- Shots: `.shots/volumetric-lab/run-20261127-074508/` (20 shots, `sheet.png`). GPU table: `…/gpu.json`.

**GPU after M1** (mean ms, ANGLE Metal on an M2, full-resolution march):

| Viewport | Tier | A | B | C |
| --- | --- | --- | --- | --- |
| 1920×1080 DPR 2 | high | 58.4 | 55.9 | 35.6 |
| 1920×1080 DPR 2 | medium | 39.2 | 38.0 | 25.4 |
| 1920×1080 DPR 2 | low | 27.5 | 26.4 | 20.2 |
| 375×812 DPR 3 | high | 21.1 | 19.7 | 12.4 |
| 375×812 DPR 3 | medium | 14.7 | 13.7 | 10.0 |
| 375×812 DPR 3 | low | 10.7 | 10.1 | 9.4 |

All four target cells are OVER (high ≤ 2.5, low ≤ 3). That's T7's job. On the temp noise it was 102–412 ms.

**Follow-ups** (detail in `handoffs/M1.md`):

| ID | Owner | Blocks | Task |
| --- | --- | --- | --- |
| F1 | GLM (T3) | T8 | Deliver T3 as specified: the controls panel, clamping, `vol-lab-state` tests; accept `cloudAtSun=cover` |
| F2 | Claude Code (T8) | sign-off | B: the `edge` cell reads as a flat slab on the horizon, and the low sun is always hidden. Add the `forcedCell.clear` gap, shape the cell, extend `lab-cloud-at-sun` to B |
| F3 | Claude Code (T8) | sign-off | C: the overcast deck streaks and swirls toward the horizon (the rejected look). Needs cellular texture with no smear |
| F4 | GLM | nothing | `scripts/probe/lab-noise.mts`: GPU-vs-CPU noise readback probe |

**Notes for T7:**
- `gpuMs` > `rafMs` in heavy cells: check the timer semantics.
- `WeatherMap.offset` wraps, so reproject with `velocity`.
- The forced cell regenerates the map once a second (~1.5 ms).
- Draw `background()` at full resolution.
<!-- /M1 -->

<!-- T7 -->
### T7: performance

**Done when:**
- Clouds render to an RGBA16F target at the tier scale.
- 2×2 checkerboard reprojection with α 0.25 and a neighbourhood clamp.
- Re-march at ≤ 15 Hz, with a bilateral upsample.
- Automatic tiers step down after 20 ms for 3 s, and the change is logged.
- `pnpm lab:gpu`: high ≤ 2.5 ms (1920×1080 DPR 2) and low ≤ 3 ms (375×812 DPR 3), with a before/after table.
- Two frames 10 s apart show no ghosting.

**Status:** partial (2026-11-27, `vol/T7-perf`). Everything is built. The mobile target is met. The desktop high target
is **OVER** (4.3–4.5 ms against ≤ 2.5), and closing it needs an owner decision (`handoffs/T7.md`, "Why desktop high
is still OVER").

**Files:**
- `targets.ts`: the passes, in order:
  - march: a quarter of the pixels, Bayer 2×2, into RGBA32F with the distance packed into the alpha.
  - resolve: into the RGBA16F cloud target at the tier scale, with wind reprojection, the 3×3 clamp and α 0.25.
  - full-resolution background caches, every 4th march.
  - the full-resolution composite, every frame.
  - Plus the ≤ 15 Hz march clock and `invalidate()`.
- `reproject.glsl.ts`: `cloudsAt` (bilateral only at transmittance edges, and the wind shift since the last resolve),
  the resolve, velocity and composite helpers, and the `REPROJECT_*` tunables.
- `tiers.ts`: `auto` starts high, or medium on a coarse pointer, and steps down when the median rAF interval is over
  20 ms for 3 s (logged).
- `renderer.ts` (wiring):
  - The governor gets the rAF interval.
  - `setState` calls `invalidate()`.
  - `__vol.gpuMs` = the mean of the last 60 measured frames (it was one frame, which aliased with the 15 Hz march in
    `lab:gpu`).
- `tests/unit/vol-tiers.test.ts`: 19 tests.

**GPU, before → after** (`pnpm lab:gpu`, mean ms, ANGLE Metal on an M2):

| Viewport | Tier | A | B | C |
| --- | --- | --- | --- | --- |
| 1920×1080 DPR 2 | high | 58.75 → **4.45** | 56.99 → **4.37** | 36.73 → **4.26** |
| 1920×1080 DPR 2 | medium | 40.19 → 4.15 | 38.92 → 3.85 | 26.22 → 3.63 |
| 1920×1080 DPR 2 | low | 28.31 → 3.53 | 26.96 → 3.46 | 20.64 → 3.83 |
| 375×812 DPR 3 | high | 20.48 → 2.15 | 18.65 → 2.01 | 12.62 → 1.64 |
| 375×812 DPR 3 | medium | 14.21 → 1.94 | 12.80 → 1.71 | 9.58 → 1.37 |
| 375×812 DPR 3 | low | 10.80 → **1.40** | 9.73 → **1.43** | 8.95 → **1.24** |

- High ≤ 2.5: OVER.
- Low ≤ 3: met.
- The desktop floor is a full-resolution pass at 3840×2160: 0.83 ms writing a constant, 1.2–1.6 ms copying a cache.

**How to verify:**
- Gates; `pnpm vitest run tests/unit/vol-tiers.test.ts`.
- e2e: `pnpm build:e2e && pnpm e2e:only tests/e2e/lab-cloud-at-sun.spec.ts tests/e2e/lab-smoke.spec.ts`. 2 passed.
- With the dev server on :3005: `pnpm lab:shots && RUN_DIR=$(ls -td .shots/volumetric-lab/run-* | head -1) pnpm lab:gpu`.
  - Final run: `.shots/volumetric-lab/run-20261127-090543/`. Before: `.shots/volumetric-lab/T7-before/gpu.json`.
  - Ghosting: `A-drift-0s.png` vs `A-drift-10s.png`. No trails, no smear, and no stripes on thin cloud.

**Notes for the next task:**
- **T8:**
  - The `REPROJECT_*` constants, `HISTORY_ALPHA`, `MARCH_HZ` (≤ 15) and `BG_EVERY` are tunable.
  - At 0.35 scale, edges are softer than the old full-res march. Judge checklist item 2 with that in mind.
  - `reprojectWorldVelocity` uses `DENSITY_DETAIL_DRIFT`.
- **T3:** every `setState` resets the history (four marches), so throttle drags to one call per frame.
- **M1:**
  - Requests: `CloudPipeline.invalidate`, the `VolDebug.gpuMs` doc, and, optionally, an `outColor` location and
    `textureGather` in the assembly test.
  - The desktop target needs an owner decision.
<!-- /T7 -->

<!-- T8 -->
### T8: visual tuning, then the owner's review

**Done when:**
- Two review rounds are recorded: PASS/FAIL per checklist item, per state and size, with shot paths.
- Only constants and shaping functions were changed.
- The `pnpm lab:gpu` budgets still hold.
- The hand-off lists the 3 URLs, the contact sheet, the GPU table and an honest list of what still doesn't look real.
- Status `needs-human`; nothing integrated into the home page.

**Status:** needs-human (2026-11-27, `vol/T8-tuning`, branched from `feat/volumetric-lab` after the T7 merge).

**Files:**
- `density.glsl.ts`: the stratus SHAPE tile, its far fade, erosion, the coverage floor and ragged bases.
- `lighting.glsl.ts`: diffuse per type with a neutral tint, ambient, light path, octaves, and the haze with its
  overcast grey.
- `march.glsl.ts`: the per-type detail LOD.
- `background.glsl.ts`: sun gain and blooms.
- `sun-cell.ts`, `weather-map.ts`, and `forcedCell.clear` in `types.ts` (F2).
- `lab-cloud-at-sun.spec.ts`: B.
- `vol-sun-cell.test.ts`: one line.

**Review rounds** (full tables in `handoffs/T8.md`; shots in `.shots/volumetric-lab/T8-r{0,1,2,3}/`; sheet
`T8-r3/sheet.png`). Final round, A / B / C at 1440 and 375, all tiers alike:

| # | Item | A | B | C |
| --- | --- | --- | --- | --- |
| 1 | Sunlit tops, darker bases | PASS | PASS | – |
| 2 | Detailed edges, no smear | FAIL (soft at 0.35 scale) | PASS | FAIL (soft streaks overhead) |
| 3 | Shrink to horizon, no banding | PASS | PASS | PASS (faint spokes at full res) |
| 4 | Warm undersides, silver lining (B) | – | PASS | – |
| 5 | Sun hidden / bleeds through | PASS (e2e, cloudAtSun=1) | PASS (e2e + shots) | – |
| 6 | Overcast deck, no tiling (C) | – | – | PASS |
| 7 | Mobile equally real | PASS | PASS | PASS |

**GPU** (`T8-r3/gpu.json`):
- Desktop high: 4.42–4.70 ms, still OVER 2.5, as after T7.
- Mobile low: 1.38–1.50 ms, which meets its ≤ 3 target.

**How to verify:**
- Gates; then `pnpm build:e2e && E2E_PORT=3111 pnpm e2e:only tests/e2e/lab-cloud-at-sun.spec.ts tests/e2e/lab-smoke.spec.ts`.
- `pnpm lab:shots` / `pnpm lab:gpu` with `LAB_URL` pointing at a lab dev server.

**Notes for the owner:**
- Review the three URLs in `handoffs/T8.md`.
- Open decisions: the desktop GPU target (T7), A's soft edges at the 0.35 scale, and the cloudAtSun=edge staging
  wedge.
- T1 should switch the noise to mipmapped filtering, which would clear C's last spokes.
<!-- /T8 -->

<!-- T9 -->
### T9: review tooling for the realism round

**Status:** done (2026-11-27, `vol/T9-review-tools`, from `feat/volumetric-lab` after the T8 merge).
**The four new params (`scale`, `reproject`, `accum`, `out`) change nothing on screen until T10 (scale, reproject,
accum) and T11 (out) merge.** T9 parses them, puts them in the panel and measures their absence.

**Files:**
- `src/components/sky/volumetric/types.ts`: the `LabState` type only. Four optional fields: `scale?: number | null`
  (0.25..1; null = the tier's), `reproject?: 0 | 1` (default 1), `accum?: number` (integer 0..256, default 0),
  `out?: "single" | "layered"`. Optional because `LAB_DEFAULTS`, in the same file, is not T9's to edit.
- `src/lib/sky/volumetric/lab-state.ts`: parse, serialise and clamp for all four, like the earlier params, plus
  `REVIEW_DEFAULTS`, `LabStateResolved = Required<LabState>`, `SCALE_RANGE` and `ACCUM_MAX`.
- `src/app/lab/clouds/controls/`: a "review" section (cloud scale slider with "use tier scale", reprojection toggle,
  accum frames field, output select); the camera-view slider gains a typed "view azimuth" field.
- `scripts/probe/lab-image.mts`: PNG decode/encode with no image dependency, exact crops, the texel-aligned box
  resample. `lab-metrics.mts`: the crop geometry and `lattice`, `edgeWidth`, `bodyStd`, `streak`.
  `lab-url.mts`: `LAB_URL` is required. `lab-shots.mts`: A-away, A-ref, C-ref, `crops/`, `crops.png`, `pair-A.png`,
  `metrics.json`. `lab-gpu.mts`: only the `LAB_URL` change.
- Tests: `tests/unit/vol-lab-state.test.ts` (25, was 16), `tests/unit/vol-lab-metrics.test.ts` (34, new).
- `docs/volumetric/BRIEF.md`: the "Tools" section, appended.

**How to verify:**
- Gates. The `.mts` probes are outside `tsc`'s include: `lab-image`, `lab-metrics` and `lab-url` are typechecked
  through the test that imports them; for all of them, `tsc --noEmit` on a tsconfig that includes `scripts/probe/lab-*.mts`.
- `pnpm lab:shots` or `pnpm lab:gpu` without `LAB_URL` exits 2 with "LAB_URL is not set … no default port".
- With a lab dev server: `LAB_URL=http://localhost:<port> RUN_DIR=<dir> pnpm lab:shots`, then the same for
  `pnpm lab:gpu`. Run: `.shots/volumetric-lab/T9-run/` (28 shots, 112 crops, both sheets, `metrics.json`, `gpu.json`).
- `.shots/volumetric-lab/T9-controls.png`: the panel at 1440×1080 with every new control in use.

**Notes for the next task:**
- **T10:** read `state.scale ?? TIERS[tier].scale`, `state.reproject !== 0` and `state.accum ?? 0`. A reference render
  must set `window.__vol.accumReady` (false while averaging, true once N frames are in); `lab:shots` waits on it and,
  without it, labels the ref shots "NOT a reference render". T10's temporary `scale` (0.1..1) and `az` URL parsing
  is superseded: `scale` clamps to 0.25..1, and the camera azimuth is `view`.
- **T11:** `state.out === "layered"`. `crops.png` only needs the single output; `out` is not captured yet.
- **M2:** fold `REVIEW_DEFAULTS` into `LAB_DEFAULTS` and drop the four `?` (Request 1). `plan.json` has no T9 entry.
  Detail: `handoffs/T9.md`.
<!-- /T9 -->

<!-- T10 -->
### T10: realism (LOD, scattering, aureole)

**Status:** partial (2026-11-27, `vol/T10-realism`, from `feat/volumetric-lab` at the T8 merge; T9 had no commits, so
the review params sit behind `// TEMP until T9` in `renderer.ts`).

**Files:**
- `density.glsl.ts`: footprint LOD for SHAPE and DETAIL; DETAIL fades to its mean by LOD 2 → 4; σt 66 km⁻¹ without the
  × coverage; the cumulus edge curve; the 0.32-km DETAIL tile; the wispy-to-billowy blend over height 0.05–0.5.
- `lighting.glsl.ts`: octaves 0.5 / 0.35 / 0.5; the 40 m × 2 light march (detail on every step but the last, which
  reads SHAPE at LOD + 2); AO from +100 m and +400 m; cumulus diffuse 0.5.
- `march.glsl.ts`: the fixed-km detail fades are gone.
- `background.glsl.ts`: the Cornette–Shanks aureole (sun and moon) in `skyGradient`.
- `noise-gpu.ts`: `LINEAR_MIPMAP_LINEAR` (filtering only).
- `renderer.ts`: `applyReviewParams` only (`scale`, `reproject=0`, `accum=N`, `az`).

**Diagnosis:**
- A-ref (scale 1, reproject=0, accum=64) matched A-high: bodyStd 12.2 vs 12.4, edge 19.6 vs 19.9 px. The softness was in
  density and lighting.
- The horizon slices persist in A-ref, so they were in the field.
- Nothing is handed to T11 for the pipeline.

**Results:** the full tables are in `handoffs/T10.md`; shots in `.shots/volumetric-lab/T10-r0` (baseline) to `T10-r4`
(final), each with `metrics.json`, `crops.png` and `pair-A.png`.

**Open (owner):**
- `lab-cloud-at-sun.spec.ts` **fails on the e2e build**: A's clear precondition reads 0.551 against > 0.6, the same on every run (B and smoke pass). It also fails on medium and high:
  - A's cover check reads luminance, and with the new scattering a covered sun's cloud glows. T shows ≥ 99% of the disc
    hidden.
  - A's ordinary field now has a cumulus over the sun.
  - B's edge shift (`sun-cell.ts`) fully covers the disc on medium and high.
- See hand-off Requests 1–2 and DECISIONS #204.

**Notes for T11 (desktop GPU):**
- T10 adds detail to light-march steps 2–4 and two AO density samples per lit sample.
- Measured, same day and machine: desktop high A +0.50, B −0.22, C +0.96 ms (mobile low ≤ +0.27, 1.27–1.44 ms). C pays the most, because almost every
  sample of a 95% deck is lit cloud.
- Cheaper AO (shape only, or one sample) is the first lever. It costs some lobe contrast in backlit bodies.
<!-- /T10 -->
<!-- T11 -->
### T11: checkerboard reconstruction, layered output

**Status:** partial (2026-11-27, `vol/T11-pipeline`). The lattice is gone, and layered output is built and recommended.
Three pass lines are not met: T9's lattice number (it reads cloud detail, see the hand-off), A's p99 ΔL (it sits at
A's run-to-run noise floor), and desktop high ≤ 2.5 ms (the best is 2.7–2.9; the march now dominates).

**Files:**
- `reproject.glsl.ts`: the new resolve and `reprojectLayered`.
  - The resolve has a spatial estimate (bilateral by depth) and a min/max box (tight for non-fresh pixels, with an
    extent floor). The history is Catmull-Rom, clipped, and mixed with w = 1 − off/τ.
  - `reprojectLayered` gives A = 1 − T, lifted so that C ≤ A, and C = D(c + T·b) − (1 − A)·D(b).
- `targets.ts`:
  - `readOutput` (`out`, `sout`, `lift`, `clampviz`, `hold`; TEMP until T9), `layeredSize`, `createBackgroundLayer`.
  - The layered branch and `hold` in `createPipeline`.
- `types.ts`: `CloudPipeline.invalidate`.
- `renderer.ts`: the output wiring.
- `LabClient.tsx`: the background canvas.
- `tests/unit/vol-output.test.ts`.

**How to verify:**
- `/lab/clouds?…&out=layered`. Add `&clampviz=1&lift=0` to see where the brief's clamp binds.
- Review sheets: `.shots/volumetric-lab/T11/review/`.
- Probes: `.scratch/t11/` (listed in the hand-off).

**Recommendation:** layered, lifted alpha, s_out = the tier's scale, no hold. Desktop is −30% GPU (about 3.4 ms), with
no visible difference from single. The decision table is in `handoffs/T11.md`.

**Notes for the next task:**
- The remaining desktop cost is the march and resolve (about 2.5 ms amortised).
- The remaining motion artefact is reprojection lag across the wind (cause not found).
<!-- /T11 -->

<!-- M2 -->
### M2: merge and review of T9–T11

**Status:** done (2026-11-27, `feat/volumetric-lab`). The lab is **not** signed off: most realism checks still FAIL
(below). Nothing touches the home page.

**Merged** (each `--no-ff`, gates green after each):
- `vol/T9-review-tools` (`13231b9`).
- `vol/T10-realism`: T10 left its work uncommitted in its worktree (status partial). M2 committed it there as
  `fa2d141` (without the dev server's `tsconfig.json` include) and merged that.
- `vol/T11-pipeline` (`7596206`). Conflicts in `renderer.ts`, `TASKS.md` and `DECISIONS.md` (T11's #198–#203 → #205–#210).

**Step 1 (T8's requests):** approved `WeatherMapParams.forcedCell.clear` and the one-line `vol-sun-cell.test.ts` edit
(the shift is measured against the edge cell's own 3.2-km radius, which is right). Added the missing test:
`vol-weather-map.test.ts` "clear … zeroes coverage on the wedge's spine, keeps it beyond its half-width".

**Review of the branches:**
- **T9:** inside its ownership (the `LabState` type only in `types.ts`). Tests are real (the metrics are checked on
  synthetic patterns with known answers; the codec is byte-exact). Weak spot: `lattice` reads sharpness as lattice
  (T11 D2), and `streak` says A's band improved (3.28 → 1.52) while the slices are still plainly visible at 100%.
- **T10:** shaders, `noise-gpu.ts` filtering and `applyReviewParams` only. **No tests and no committed metrics
  tooling**; its numbers come from scratch scripts in its worktree. Left `lab-cloud-at-sun.spec.ts` failing (DECISIONS #204).
- **T11:** inside its row. `vol-output.test.ts` only tested the TEMP URL parser; M2 replaced it with `outputFor` /
  `sameOutput` tests. Its key measures (class asymmetry, residual, ΔL) are scratch, not in `lab:shots`.

**Integration (renderer.ts and friends):** every `// TEMP until T9` block is gone. The review params and T11's output
switches are `LabState` fields (`scale`, `reproject`, `accum`, `out`, `sout`, `hold`, `lift`, `clampviz`), all in
`LAB_DEFAULTS` (T9 Request 1). `applyReviewParams` reads the state; `createPipeline` gets the review scale through
`PipelineOutput.scale` (no more swapping `TIERS[tier]`, T10 Request 4). `accum > 0` and debug views always draw the single output.
The output mode is a context attribute, so the panel reloads on a mode change; the other switches rebuild the
pipeline. `VolDebug` gained `accumReady` (T9 Request 2), `out`, `bgGpuMs`, `bgDrawMs` (T11 Request 1). The panel has
the T11 switches. `.next-*/` is ignored by git, ESLint and tsc (T9 Request 4, T10 Request 5). `lab:gpu` measures both
outputs, sums the contexts and traces the compositor on the target cells.

**Default output:** `out=layered` (T11's recommendation: lifted alpha, s_out = the cloud scale, no hold).
Attribution check (`.shots/volumetric-lab/M2/attr/`, frozen, same frame): the staircase edges and the 375 low
blockiness are the same in `out=single`, so they come from the 0.35/0.25 cloud scale with T10's crisp edges and
T11's sharp history, not from the layered stretch.

**Run:** `.shots/volumetric-lab/M2/` — 28 shots, `sheet.png`, `crops.png`, `pair-A.png`, `metrics.json`, `gpu.json`.
A-ref and C-ref are true references (`accumConfirmed: true`, scale 1).

**GPU** (`M2/gpu.json`, mean ms/frame, ANGLE Metal on an M2; sum = both contexts, comp = VizCompositorThread):

| Viewport | Tier | Out | A | B | C | comp (A / B / C) |
| --- | --- | --- | --- | --- | --- | --- |
| 1920×1080 DPR 2 | high | single | 4.80 | 4.87 | 5.24 | 0.79 / 0.76 / 0.63 |
| 1920×1080 DPR 2 | high | layered | 3.52 (3.26 + 0.26) | 3.67 | 3.94 | 0.57 / 0.56 / 0.60 |
| 375×812 DPR 3 | low | single | 1.41 | 1.50 | 1.54 | 0.91 / 0.77 / 0.74 |
| 375×812 DPR 3 | low | layered | 0.74 (0.65 + 0.09) | 0.78 | 0.75 | 0.54 / 0.79 / 0.76 |

Budget (sum + comp): desktop high layered **4.1–4.5 ms, OVER 2.5**; mobile low layered 1.3–1.6 ms, under 3.

**Metrics, T8-r3 → M2** (`T9-run/metrics.json` is T8-r3's code under T9's metric code; 1440×900, means of 6 crops;
`streak` on the band):

| Shot | lattice | edgeWidth (CSS px) | bodyStd | streak |
| --- | --- | --- | --- | --- |
| A high | 0.0070 → 0.0165 | 4.07 → **1.84** | 0.0885 → 0.0850 | 3.28 → 1.52 |
| A low | 0.0163 → 0.0262 | 3.88 → 2.14 | 0.0750 → 0.0842 | 2.99 → 1.32 |
| A-ref (real only in M2) | – → 0.0109 | – → 2.01 | – → 0.0836 | – → 1.98 |
| A-away high | 0.0047 → 0.0118 | 5.29 → 3.20 | 0.0491 → 0.0528 | 3.09 → 1.59 |
| B high | 0.0009 → 0.0036 | 4.97 → 2.89 | 0.0019 → 0.0127 | 2.37 → 1.33 |
| C high | 0.0008 → 0.0023 | 6.39 → 5.88 | 0.0182 → 0.0390 | 25.0 → 12.4 |
| C-ref (real only in M2) | – → 0.0018 | – → 5.53 | – → 0.0391 | – → 21.5 |

Edges are 2.2× crisper, and A-high is now crisper than its own reference (1.84 vs 2.01): the extra is aliasing, which
`lattice` (1.5× the reference) also shows.

**Review (strict photographer, 100% crops; shot paths under `.shots/volumetric-lab/M2/`).** The tiers look alike
except that medium and low are progressively blockier; a verdict holds for every tier unless noted.

| # | Item | A 1440 | A 375 | B 1440 | B 375 | C 1440 | C 375 | A-away 1440 | A-away 375 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Sunlit tops, darker bases | PASS | PASS | PASS | PASS | – | – | PASS | PASS |
| 2 | Detailed edges, no smear | FAIL: staircase on the 0.35 texel grid, dark specks under motion (`crops/A-high-1440x900-g1`, `-g4`) | FAIL: low is blocky (`A-low-375x812`) | FAIL: staircase rims, blotchy bodies (`crops/B-high-1440x900-g4`) | FAIL: rims break into squares at low (`B-low-375x812`) | FAIL: overhead is formless mush (`crops/C-high-1440x900-g1`) | FAIL: dotted rows (`C-high-375x812`) | FAIL: far field granular, "sugar" (`crops/A-away-high-1440x900-band`); near clouds PASS (`-g0`) | FAIL: granular (`A-away-high-375x812`) |
| 3 | Shrink to horizon, no banding | FAIL: horizontal slices (`crops/A-high-1440x900-band`, also `A-ref`) | FAIL | FAIL: slices + a vertical comb under the right-hand cloud (`B-high-1440x900`, x 2100–2700, y 1100–1520) | FAIL | FAIL: rows + dotted rows (`crops/C-high-1440x900-band`) | FAIL | FAIL: slices (`crops/A-away-high-1440x900-band`) | FAIL |
| 4 | Warm undersides, silver lining | – | – | PASS | PASS high/medium, FAIL low | – | – | – | – |
| 5 | Sun hidden / bleeds through | e2e: see below | – | FAIL: the disc is a flat sticker with an opaque block across it, no bleed (`B-high-1440x900`, x 1150–1750, y 1100–1520) | FAIL (`B-low-375x812`) | – | – | – | – |
| 6 | Overcast deck, no tiling | – | – | – | – | FAIL: continuous, no tile repeat, but dotted bright rows (pipeline; absent in `C-ref`) | FAIL | – | – |
| 7 | Mobile equally real | – | FAIL (low) | – | FAIL | – | PASS (as desktop) | – | PASS (as desktop) |

| Explicit check | Verdict | Evidence |
| --- | --- | --- |
| No dot lattice on thin cloud | **FAIL** | Dark specks and blocky dots in thin bright cloud: `crops/A-high-1440x900-g1.png`, `-g4.png`. `A-ref` instead shows a fine diagonal hatch on thin shaded flanks (`crops/A-ref-high-1440x900-g4.png`, lower right): the field, not the pipeline |
| No horizontal slices in the horizon band | **FAIL** | Ruler-straight dark strips: `crops/A-high-1440x900-band.png`, `A-ref-…-band`, `A-away-…-band`, `B-high-1440x900.png`. Present in the reference, so in the field |
| A visible bright glow around the sun in A | **FAIL** | The sun sits behind the main cumulus at the top centre; only a faint brightening beside the cloud, no disc, no bloom (`A-high-1440x900.png`, x 1200–1800, y 0–450) |
| Lobe structure in A's dark bodies | **FAIL** | Lobes on the lit flanks only; the dark bellies are smooth grey slabs (`crops/A-high-1440x900-g3.png`, `-g4.png`); bodyStd 0.0885 → 0.0850 |
| No spokes or repeated rows in C | **FAIL** | No radial spokes. Rows of elongated cells march to the horizon in `C-high` and `C-ref` (field); dotted bright rows in `C-high` and `C-high-375x812` only (pipeline) |

**e2e** (`pnpm build:e2e && E2E_PORT=3111 pnpm e2e:only tests/e2e/lab-cloud-at-sun.spec.ts tests/e2e/lab-smoke.spec.ts
--repeat-each=3 --workers=1`): **3 passed, 6 failed.**
- `lab-smoke`: 3/3 PASS.
- `lab-cloud-at-sun` A: 0/3, the "clear" precondition reads 0.443–0.455 against > 0.6 (T10's known failure, a cumulus
  now sits over A's sun; it read 0.551 at T10). The ≥ 85% cover check never runs (by transmittance it held at T10).
- `lab-cloud-at-sun` B: 0/3, the disc centre's T reads 0.082 against 0.14–0.65 (too covered). With `out=layered` it
  read 0.050: a layered start-up transient of the debug view, fixed by drawing debug views with the single output
  (DECISIONS #213). The rest is DECISIONS #204: the 0.7 edge shift was tuned for T8's soft fringe, and T10's crisp
  fringe plus T11's sharper history leave it covering the centre. Re-solving it is the owner's call (T10 Request 2).
- So item 5 has no passing automated check in M2.

**Requests left open (not M2's to settle, or not needed yet):** T9 R3 (typecheck the probes in `pnpm typecheck`),
T9 R6 (`LAB_PRESETS` entries for A-away / A-ref / C-ref), T10 R1–R2 (the cloud-at-sun spec and the edge shift),
T11 R3 (adopt its scratch probes: class asymmetry, residual, ΔL; the compositor trace is now in `lab:gpu`).

**Open (owner):** the desktop budget (4.1–4.5 against 2.5, even layered); whether to raise the cloud scale (the
staircase); A's preset with the sun covered; the cloud-at-sun spec (DECISIONS #204); the field's horizontal slices
and C's rows (T10's LOD did not remove them).
<!-- /M2 -->

<!-- T12 -->
### T12: lighting and sampling rebuild (BSM, adaptive march, ground truth)

**Status:** done, with known misses (`handoffs/T12.md`: photo comparison pending, no photos yet; desktop high over
budget; A's p99 at silhouettes, T14's). Branch `vol/T12-lighting-rebuild`, from `feat/volumetric-lab` at `acafdb5`,
T13 merged.

**What:** the cloud model and its sampling, replaced rather than tuned: takram's density, Beer shadow map, octaves and
beer-powder ported (MIT, `docs/volumetric/PORT.md`, `third_party/three-geospatial/LICENSE`), an adaptive primary march
with Nubis switching, and `gt=1`, a tiled brute-force ground truth of the same model. DECISIONS #217–#229.

**Files:** `density`, `bsm` (new), `lighting`, `march` `.glsl.ts`; `assemble.ts` (`GT_MARKER`, `VOL_BSM_SIZE`);
`targets.ts` (the BSM pass and atlas, `createGtPipeline`, `outputFor` with `gt`); `types.ts` (`TIERS`, `LabState.gt`,
`PipelineOutput.gt`, `CloudPipeline.fresh`, `PassContext.uniforms`, `VolDebug.bsm/gt`, the `bsm` module, two debug
views); `lab-state.ts` (`gt`, `gtState`); `sun-cell.ts` (`edgeShift` 0.8); three lines of `renderer.ts` (#226); tests
`vol-bsm.test.ts` (new), `vol-lab-state`, `vol-output`, `vol-assembly`.

**Verify:** `/lab/clouds?…&gt=1` (ground truth; minutes at 720×450, B much longer), `&debug=bsm`, `&debug=basealt`;
`LAB_URL=… RUN_DIR=.shots/volumetric-lab/T12 pnpm lab:shots A B C A-away A-ref C-ref` and `pnpm lab:gpu`; GT pairs in
`.shots/volumetric-lab/T12/gt/`.

**Next:** the photo calibration once `refs.json` has photos (on `gt=1` only); T14 (temporal reuse and sub-pixel jitter:
the real-time path's remaining error is the 0.35 target, the four-sample history and silhouette aliasing, not the
model); M3: the shape noise's terraces (handoff, honest list #8).
<!-- /T12 -->

---

<!-- T13 -->
### T13: base altitude in the weather map, photo references, ground-truth and masked shots

**Status:** done (2026-11-28, `vol/T13-refs-basealt`, from `feat/volumetric-lab` at the M2 merge). The A channel is in and
tested; it changes nothing on screen until T12 decodes it. The photo tools are built, but have only run on synthetic
JPEGs: `refs.json` is empty until the owner shoots the photos (`refs/README.md`), so the lab-against-photo comparison
is still to be made. `gt=1` is inert until T12 reads it, so the `-gt` shots are the refs again for now.

**Files:**
- `src/lib/sky/volumetric/weather-map.ts`: the A channel. `BASE_RANGE_KM` (0.6), `BASE_AMPLITUDE_KM`, `encodeBaseOffset` /
  `decodeBaseOffset`, the base-offset field (one value-noise octave, a 3×3 lattice), the amplitude by the texel's type, and
  the forced cell's and the clear wedge's pin. R, G and B are byte-identical to M2's.
- Tests: `tests/unit/vol-weather-map.test.ts` (40, was 30).
- `scripts/probe/lab-exif.mts`: `exifFocalLength35` (the APP1 segment by hand), `hFovDeg35`.
- `scripts/probe/lab-image.mts`: `boxResample`, `luminancePlane`, `compositeOver`.
- `scripts/probe/lab-metrics.mts`: `cloudMask`, `lumSpread`, `baseTop`, `sunRatio`, `horizonCalm`, `measureRatios`,
  `sunPxOf`, `labPxPerDeg`, `roundedRatios`, with their constants.
- `scripts/probe/lab-refs.mts`: `pnpm lab:refs`, and `--grid <photo>`.
- `scripts/probe/lab-shots.mts`: the `-gt` states, `pair-<state>-gt.png`, `<name>-masked.png` and `masked.png`,
  `frames[]` in `metrics.json`.
- Tests: `tests/unit/vol-lab-refs.test.ts` (23, new).
- `package.json`: `lab:refs`. `.gitignore`: one line. `docs/volumetric/refs/README.md`, `refs.json` (`[]`).
- `docs/volumetric/BRIEF.md`: "Tools", appended. `docs/DECISIONS.md`: #230–#239.
- `docs/volumetric/handoffs/T13.md`.

**The A channel (the contract with T12).**
- `A = 0.5 + offsetKm / 0.6`, clamped to 0..1, so 0.5 is the shaders' own 1.5 km and a byte spans ±0.3 km. Decode:
  `offsetKm = (A − 0.5) · 0.6`. The neutral is byte 128, which decodes to +1 m.
- The offset is a seeded field with 13.3-km cells, ±1 at its extreme lattice values, times the texel's amplitude:
  cumulus ±0.25 km, cumulonimbus ±0.2 km, stratus ±0.08 km.
- The forced cell (`cloudAtSun`) and its clear wedge are exactly 0.5: the cell through its whole radius, then a fade
  along its own tail; the wedge wherever it clears coverage.
- Measured on the shipped bytes, the field's autocorrelation length is 9.2–13.4 km over seeds 1–240 (#231).

**The ratio metrics.** They are for comparing runs and photos, not gates. The full definitions are in BRIEF "Tools";
these are the short forms, with the lab's numbers to calibrate an eye. All use **linear** luminance.

| Metric | What it reads | A high | A-ref | B high | C high | C-ref | A-away high |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `frameEdgeWidth` | T9's `edgeWidth` in device px, over the whole sky above the horizon | 4.25 | 3.56 | 4.64 | 4.95 | 3.83 | 5.35 |
| `frameBodyStd` | T9's `bodyStd`, same region | 0.0722 | 0.0733 | 0.0049 | 0.0355 | 0.0370 | 0.0544 |
| `sunRatio` | sky 4–6° from the sun over sky 30–40° from it | 1.34 | 1.37 | 4.11 | 2.42 | 2.40 | – |
| `baseTop` | each cloud region's lowest fifth of rows over its highest; median | 0.79 | 0.88 | – | 0.42 | 0.42 | 0.65 |
| `lumSpread` | (p95 − p5) / p99 of the cloud px | 0.94 | 0.93 | – | 0.83 | 0.83 | 0.93 |
| `horizonCalm` | the streak metric on the 4° above the horizon | 1.65 | 2.51 | 1.36 | 9.99 | 39.9 | 1.77 |

- `sunRatio`'s far ring is 30–40°, not the 85–95° the task named: no 1× frame and hardly the lab's holds 95° (#236).
- `baseTop` and `lumSpread` need a blue sky to find the clouds, so they are null for B (#235).
- Two things the first numbers already say. The reference's horizon is **less** calm than the live render's (C: 39.9
  against 10.0; A: 2.51 against 1.65), so C's rows and A's slices are in the field, as M2 found. And A's `baseTop` is
  0.79–1.00 across tiers: its cloud regions are, on the whole, no darker at the bottom than at the top.

**How to verify:**
- Gates: `pnpm typecheck && pnpm lint && pnpm test`. Then `pnpm vitest run tests/unit/vol-weather-map.test.ts
  tests/unit/vol-lab-refs.test.ts`.
- The `.mts` probes are outside `tsc`'s include. Write `{ "extends": "../tsconfig.json", "include": ["../next-env.d.ts",
  "../scripts/probe/lab-*.mts"] }` to `.scratch/tsconfig.probes.json` and run `pnpm exec tsc --noEmit -p
  .scratch/tsconfig.probes.json` (T9's recipe).
- With a dev server: `LAB_URL=http://localhost:<port> RUN_DIR=.shots/volumetric-lab/<dir> pnpm lab:shots`. The run for
  this task is `.shots/volumetric-lab/T13-run/`: 32 shots, 32 masked, 140 crops, `crops.png` and `crops-2.png`,
  `pair-A.png`, `pair-{A,A-away,B,C}-gt.png`, `sheet.png`, `masked.png`, `metrics.json`.
- The A channel on its own: `pnpm vitest run tests/unit/vol-weather-map.test.ts -t "cloud-base offset"`.
- The photos: `pnpm lab:refs` with `docs/volumetric/refs/refs.json` filled (`REFS_DIR=<dir>` for another folder). It
  writes `.shots/volumetric-lab/refs/metrics.json`. Without photos it says so and writes an empty file. There are none
  to run it on yet.

**Notes for the next task:**
- **T12:** decode `(A − 0.5) · 0.6` from `textureLod(uWeather, …).a` and move the base by it. The map is LINEAR, so the
  texel-size steps of the forced cell's pin are interpolated; the field itself is smooth at texel scale. `?debug=weather`
  shows `.rgb`; a look at A needs T12's own view. `types.ts` still says "A unused" in the `WeatherMap` doc: it isn't.
- **T12:** `gt=1` is sent by `lab:shots`' `-gt` states with `scale=1&reproject=0&accum=64`, at 1440×900 DPR 2 on high. The
  probe waits 15 minutes per gt shot. It cannot tell whether the renderer read the parameter.
- **Whoever compares with photos:** `lab-refs`' `edgeWidth` and `bodyStd` are `frames[].frameEdgeWidth` and
  `frameBodyStd` of a lab shot, not T9's per-crop `summary[]` numbers.
- The EXIF reader has met generated fixtures only. On the first real photo check the line `lab:refs` prints per file:
  the scale (`→ 2338×1754 at 33.7 px/deg` for a 4032-px phone photo at 26 mm) and `fov.source` in `metrics.json`
  (`exif`, `hFovDeg`, or null).
- `lab:refs` reads JPEG, PNG and WebP. It cannot read HEIC; the README says how to convert.
<!-- /T13 -->

### T14: 4×4 temporal reuse, tier configs, the budget decision
<!-- T14 -->
**Status:** done, budget missed (`handoffs/T14.md`). Branch `vol/T14-temporal`, stacked on `vol/T12-lighting-rebuild`
(`c8b8d6a`). DECISIONS #240–#249.

- Every tier now marches one pixel per 4×4 block per march (`TIERS[tier].pattern`, 2 still selectable) at 15 Hz
  (`marchHz`), each march and its resolve spread over the frames until the next one (row strips, one time snapshot),
  scales unchanged (0.35 / 0.3 / 0.25).
- `lab:gpu`, layered, with the compositor: desktop high A / B / C 4.90 / 5.29 / 3.21 ms (over 2.5, and over the 4.0
  ceiling on A and B; T12 5.2 / 5.2 / 4.5); mobile low 2.80 / 2.70 / 1.75 (under 3). Desktop high can't get under 4.0
  within the visual limits; ~2.8 ms of its frame is compositor, shadow-map cascades, background and composite.
- Slowest frames: the shadow-map cascade and background refresh frames (desktop high to 17 ms); the strips 3.3–3.5 ms.
- Against T12's GT, A's p99 fails in every configuration including scale 1: the real-time model's floor (M3), not
  aliasing. Sub-pixel jitter and the brief's variance clip are built, measured worse, and off.
- T9's lattice on A-high: 0.0075 (target 0.0070). Edge width 4.4 CSS px (2×2 3.7). 4×4 ghosts more than 2×2 at wind
  60 (crop mean 2.36 against 1.78%).

**Next:** M-review: the budget decision (accept, desktop on medium, or cut the fixed costs: cascade and background
draws split over frames), fold T14's TEMP URL overrides into LabState; M3: A's p99 floor and the terraces.
<!-- /T14 -->

<!-- M3 -->
### M3: merge and review of T12–T14

**Status:** done (2026-11-29, `feat/volumetric-lab`, worktree `../rp-M3`). The lab is **not** signed off (below).
Nothing touches the home page.

**Merged** (`--no-ff`, gates green after each): `vol/T13-refs-basealt` (`40ce84a`; 563 tests), then
`vol/T14-temporal` (`39540d0`, which carries T12 `c8b8d6a`; 580 tests; sky up-front 10.6 kB, renderer idle 34.7 / 35.0 kB).
No conflicts. T14 is done (budget missed and said so), so T12 came in through it.

**Review of the branches** (no prompts in `prompts/` for T12–T14; ownership from the conductor's prompts and hand-offs):
- **T13:** 16 files, all in its list. Tests are real: EXIF on fixtures built in the test (both byte orders, truncation),
  each ratio metric on a synthetic image with a known answer, nine A-channel tests. Weak spot: `lab-shots.mts` /
  `lab-refs.mts` are outside `pnpm typecheck` (T9 R3, T13 R3, still open).
- **T12:** model modules, BSM, GT, `lab-state`, `sun-cell`, `PORT.md`, the licence. Outside its list: three
  `renderer.ts` lines (#226), accepted (#251). `vol-bsm.test.ts` pins the refresh rule, the key light, tile coverage
  and the jitter bounds. Nothing unit-tests the GLSL (the GT pairs and e2e do).
- **T14:** `reproject.glsl.ts`, temporal `targets.ts`, `TIERS`, frame-loop wiring. Outside its list: `lab-gpu.mts`
  and the `VolDebug` measurement fields (#251), accepted. Its tests pin Bayer coverage, block-multiple sizing, the
  history weighting and the jitter; "every tier names a pattern" is only a smoke check. The shader maths (clip,
  P-generalised resolve) is untested by units.
- **Licence:** `third_party/three-geospatial/LICENSE` (MIT, Shota Matsuda) is present; `density`, `bsm`, `lighting`
  and `march` `.glsl.ts` each open with "Ported from @takram/three-clouds (MIT) …". No other module holds ported code
  (the cascade layout in `targets.ts` is ours, `PORT.md` "Adapt").

**M3's own changes:** BRIEF §2/§3/§5/§6/§11 to the T12/T14 renderer (#253); `lab-shots.mts`: live settle 3 s, a
timed-out mean no longer ends the run, `-gt` states only when named (#250); the board rows for T12, T14, M3.

**Run** (`.shots/volumetric-lab/M3/`, `LAB_URL=http://localhost:3014`): `lab:shots` (28 shots + 28 masked, 112 crops,
`sheet.png`, `crops.png`, `masked.png`, `pair-A.png`, `metrics.json`), `lab:gpu` (`gpu.json`), `lab:refs`
(`refs/`: no photos). The first `lab:shots` run with all ten states died at A-gt's 15-min wait (#250). The GT pairs come
from T12's converged DPR 1 GTs (`t12-gt/`), unchanged model (#252): `pair-A-gt.png`, `pair-A-away-gt.png`,
`pair-C-gt.png` (+ `-band`), each 300×300 DPR 1 crop of the high-tier pipeline beside the GT's; per-tier captures
and ΔL in `gtcmp/<tier>/`; `gtcmp/tier-vs-gt-A.png` shows the medium/low field difference.

**GPU** (`M3/gpu.json`, layered, mean ms/frame; comp traced on the target cells only; frame = slowest frame by kind):

| Viewport | Tier | A | B | C | comp A / B / C | slowest frame A / B / C |
| --- | --- | --- | --- | --- | --- | --- |
| 1920×1080 DPR 2 | high | 3.98 | 4.07 | 3.16 | 0.80 / 0.90 / 0.88 | 18.3 / 17.0 / 13.9 |
| 1920×1080 DPR 2 | medium | 3.52 | 3.36 | 2.65 | – | 17.8 / 11.0 / 18.3 |
| 1920×1080 DPR 2 | low | 3.22 | 3.80 | 1.85 | – | 18.5 / 14.7 / 16.6 |
| 375×812 DPR 3 | high | 2.95 | 2.78 | 1.44 | – | 7.9 / 16.5 / 5.8 |
| 375×812 DPR 3 | medium | 2.43 | 2.03 | 0.89 | – | 5.1 / 6.4 / 2.1 |
| 375×812 DPR 3 | low | 1.93 | 1.81 | 0.84 | 0.91 / 0.84 / 0.90 | 4.2 / 5.1 / 2.8 |

Budget (sum + comp): desktop high **4.78 / 4.97 / 4.04, OVER** 2.5 and at/over the 4.0 ceiling; every desktop cell has
frames over 8 ms. Mobile low **2.84 / 2.65 / 1.74**, under 3, no frame over 8 ms.

**Approximation error** (real-time against GT; ΔL per crop g0–g5 + band, mean / p99, targets 3% / 10%):

| State | Config | mean range (avg) | p99 range (avg) | p99 fails | Verdict |
| --- | --- | --- | --- | --- | --- |
| A | high pipeline | 1.03–3.27 (1.96) | 13.0–37.6 (20.8) | 7/7 | FAIL (g1 mean, all p99) |
| A | model alone (scale 1, accum 64) | 0.59–2.36 (1.17) | 5.9–27.3 (13.5) | 5/7 | FAIL p99 (the model's floor) |
| A-away | high pipeline | 1.07–1.87 (1.45) | 10.2–15.1 (12.2) | 7/7 | FAIL p99 |
| A-away | model alone | 0.80–1.35 (1.07) | 6.9–14.1 (9.8) | 2/7 | FAIL p99 |
| C | high / medium / low | ≤ 1.04 (0.85) | 3.1–4.1 (3.4) | 0/7 | **PASS** |
| C | model alone | 0.44–1.19 (0.97) | 2.4–3.7 (3.2) | 0/7 | PASS |
| A, A-away | medium, low | 3.6–4.9 avg | 36–48 avg | 7/7 | not comparable (#252: other field) |
| B | – | – | – | – | no GT (T12) |

**Model error** (GT/lab against photos): **pending**, `refs.json` is `[]`. The lab's own ratios for that comparison are
in `metrics.json` `frames[]` (A-high 1440: frameEdgeWidth 7.75 device px, frameBodyStd 0.097, sunRatio 1.45, baseTop
0.90, lumSpread 0.91, horizonCalm 1.75; C-high: 5.05, 0.007, 1.21, 0.62, 0.50, 1.89; B-high: sunRatio 3.94).

**Metrics** (`metrics.json` summary, 1440×900 mean of 6 crops): A-high lattice 0.0082 at the 3 s settle, 0.0068 at
A-drift-10s (target 0.0070); edgeWidth A-high 4.17 CSS px (A-ref 2.74), medium 4.36, low 4.64; A-away high 5.80;
C-high bandStreak 2.78 (C-ref 21.1).

**Review (strict photographer, 100% crops; paths under `.shots/volumetric-lab/M3/`; verdicts hold for every tier
unless noted).**

| # | Item | A 1440 | A 375 | B 1440 | B 375 | C 1440 | C 375 | A-away 1440 | A-away 375 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Sunlit tops, darker bases | PASS (baseTop 0.90) | PASS | PASS | PASS | – | – | PASS (0.77) | PASS (0.58) |
| 2 | Detailed edges, no smear | FAIL: staircase on outlines, grain in thin cloud (`crops/A-high-1440x900-g1`, `-g4`) | FAIL: staircase + hatched smear in bodies (`A-high-375x812`, y 700–1150); low blurred | FAIL: stepped rims, flat fills (`crops/B-high-1440x900-g4`) | FAIL | PASS overhead (`crops/C-high-1440x900-g1`) | PASS | PASS, soft (edge 5.8 px) | PASS, soft |
| 3 | Shrink to horizon, no banding | PASS (`A-high-1440x900-masked`) | PASS | FAIL: flat-based "pill" cloud above the horizon (`B-high-1440x900-masked`, `B-high-375x812-masked`) | FAIL | FAIL: horizontal rows (`C-high-1440x900-masked`, `crops/C-high-1440x900-band`) | FAIL (low worst, horizonCalm 9.8) | PASS | PASS |
| 4 | Warm undersides, silver lining | – | – | PASS (rims present; interiors flat) | PASS | – | – | – | – |
| 5 | Sun hidden / bleeds through | the disc sits under the cumulus top, glow above it (`A-high-1440x900`, x 1215–1665, y 0–450) | same | FAIL: partly covered by an opaque fragment, hard disc, no bleed (`B-high-1440x900`, x 1215–1665, y 1148–1598) | FAIL (`B-low-375x812`) | – | – | – | – |
| 6 | Overcast deck, no tiling | – | – | – | – | FAIL: continuous, no tile repeat, rows toward the horizon | FAIL | – | – |
| 7 | Mobile equally real | – | FAIL (high staircase, low a different field) | – | FAIL | – | FAIL (rows) | – | PASS |

| Explicit check | Verdict | Evidence |
| --- | --- | --- |
| No contour plateaus or hatching in shaded bodies | **FAIL** | Horizontal striations on A's flanks in the pipeline **and the GT** (`pair-A-gt.png` g2, g5: the shape noise's terraces, T12 #8); hatched smear in mobile high's dark bodies (`A-high-375x812`) |
| No dot lattice | **FAIL (borderline)** | lattice 0.0082 on A-high at 3 s, 0.0068 settled (A-drift-10s) against 0.0070; faint speckle in thin lit cloud (`crops/A-high-1440x900-g1`) |
| No ruler-straight base strips at the horizon (masked) | **FAIL** on B and C, PASS on A and A-away | `masked.png`: B's flat pill cloud; C's rows. A and A-away bases are ragged |
| A's sun visible whenever no cloud covers it | **FAIL (preset)** | In A's preset the disc is covered by the main cumulus's top (sunPx 1440, 326 lies under the fringe); only a soft glow shows above it. No uncovered moment to judge (owner, T10 R2) |
| B's sun partly covered, light bleeding through | **FAIL** | Partly covered, yes; the covering fragment is opaque and the disc's edge stays hard (`B-high-1440x900`, `B-low-375x812`). The e2e's transmittance band passes |
| Lobes in A's dark bodies | **FAIL** | Smooth grey bellies (`crops/A-high-1440x900-g4`, `pair-A-gt.png` g4): in the GT too, so the model |

**e2e** (`pnpm build:e2e && E2E_PORT=3111 pnpm e2e:only tests/e2e/lab-cloud-at-sun.spec.ts tests/e2e/lab-smoke.spec.ts
--repeat-each=3 --workers=1`): **9/9 PASS** (lab-smoke 3/3; cloud-at-sun "cloudAtSun=1 hides the disc" 3/3, "B: edge" 3/3).

**Open (owner):** the desktop budget (#254, T14 #249); per-tier SHAPE size or per-tier GTs (#252); A's preset with its sun
covered; photos for the model error; B's ground truth (a resumable GT, T12 R0). **For M4:** the shape noise's terraces
(finer shape tile or tricubic reads, re-render every GT), lobes in dark bellies, C's horizon rows, B's pill cloud and
flat backlit fills, the 4×4 staircase on outlines, shadow-map/background frames over 8 ms.
<!-- /M3 -->

<!-- T15 -->
### T15: noise precision, takram scales, one noise size, GT tiling

**Status:** partial: B's GT doesn't render; bodyStd and mobile-low GPU missed (`handoffs/T15.md`). Branch `vol/T15-noise-scale` from `feat/weather-v6` (`a6158a0`). DECISIONS #256–#265.

- **The streaks were the GT's march, not the field** (#256). RGBA16F noise and manual trilinear filtering leave T15's
  body-band anisotropy unchanged (A g3/g5 1.41/1.14). A stratified GT march fixes it on M3's field (1.30/1.07) and on
  T15's (1.07/1.22; the jittered real-time reference reads 1.06/1.50). Textures stay RGBA8. Debug views `xsection`
  and `zenith` are kept.
- **takram's scales**: SHAPE 3.33 km, DETAIL 0.167 km. The stratus deck keeps its 10 km tile, so C is unchanged. A
  6.1 km coverage gate breaks up the 3.3 km repeat, and cov=0.38 reads 0.388 covered at the zenith (M3 0.20).
- **One noise size**: SHAPE 128³ + DETAIL 32³ on every tier (≈ 9.74 MB). Generation under mobile emulation (4× CPU)
  takes 72–74 ms warm and 108 ms cold (budget 150 ms).
- **GT tiling** (`gt.ts`): adaptive tiles from 128², halved over 50 ms, one draw per frame, each draw timed. B's
  horizon rays outlasted the GPU's timeout on any tile size (the slowest ray sets the draw time), so the GT's fine
  step is now ≥ half a pixel's footprint, jittered per step. DPR 1 GTs: A ≈ 520 s, A-away ≈ 390 s, C ≈ 110 s (T12's A:
  1 h 43 min). **B's GT still loses the context** around its 3.4° sun (#262); lit and sun-march caps and a ≤ 50% duty
  didn't help.
- **cloudAtSun**: altKm 1.9, edgeShift 0.4. e2e lab-cloud-at-sun and lab-smoke pass 9/9.
- **GPU** (`lab:gpu`, layered, mean + compositor):
  - Desktop high A / B / C: 5.64 / 6.07 / 3.91 ms (M3 4.78 / 4.97 / 4.04).
  - Mobile low: 3.08 / 3.30 / 1.84 ms (M3 2.84 / 2.65 / 1.74), so A and B are over 3.
  - Medium and low against A's GT: 2.6–5.2% mean, 20–35% p99 (M3 4.8% and ~48%, when they drew another field).
- **Missed:** bodyStd ≥ 1.5× M3's GT (frame 1.00×, crops 1.1–1.4×). The dark bodies' contrast is the lighting's (T16).

**Next:** M4 merges T15 with T16 (lighting) and T18 (targets.ts: the GT section moved to gt.ts). Re-read flank p99s
against T15's GTs (T12's carry the march artefact). RG8 SHAPE as a follow-up (~4.8 MB).
<!-- /T15 -->

<!-- T16 -->
## T16: directional sky light, CIE overcast, fireflies (`vol/T16-sky-light`, hand-off `handoffs/T16.md`)

| # | Task | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Sky light from 9 RGB L2 SH, irradiance-convolved, E(n_eff)/π | **DONE** | `sky-sh.ts`, 10 unit tests (π·L, +x > −x, projection within 2%); CPU sky vs GPU mean \|Δ\| ≤ 0.76% |
| 1b | B: shaded bodies 220–290°, sat < 0.25, rims warm, no body in 15–45° | **PARTIAL** | g0–g2 242–266° ✓; g3–g4 327–343°, g5 20° ✗; sat 0.27–0.39 ✗; rims 22–34° ✓. No GT (context lost) |
| 1c | A / A-away: bodyStd and base/top within 10% | **DONE** | A −1.2% / +0.6%; A-away −2.7% / +0.8% |
| 2 | C overcast against CIE | **PARTIAL** | (10–20°)/zenith 0.85 → 0.57 (CIE 0.51; target 0.30–0.45 ✗, #271); zenith 1.18× A's clear horizon ✓ |
| 3 | Fireflies: source, fix | **DONE** | short march toward the sun; τ floor 0.9 × BSM (#272); C vs GT: 646 → 0 px over 1.1 × p99.9 |
| 4 | cloudAtSun A, B (3 runs) | **DONE** | e2e 9/9 incl. lab-smoke |
| 5 | Shots, GTs, pairs, `lab:gpu` | **DONE** (B GT ✗) | `.shots/volumetric-lab/T16/`, `gt/pair-C.png`, `gpu.json`; desktop still over budget (#274) |
| 6 | Gates, docs | **DONE** | typecheck, lint, test, build, check:bundle green; DECISIONS #266–#275 |
<!-- /T16 -->

<!-- T17 -->
### T17: seed sweep, ground-truth runner, tier consistency

**Status:** done (2026-11-29, `vol/T17-tools`, from `feat/weather-v6` at `a6158a0`). Three probes on three shared modules,
each run once end to end on the current field. Two departures from the task's letter, both deliberate and logged
(DECISIONS #276, #283): the sweep reads the mean of 16 whole frames (`scale=1&reproject=0&accum=16`) rather than the
tier's own pipeline, because a reading on the pipeline is not reproducible from one run to the next; and one test file
sits outside the ownership list. `lab-state.ts` is untouched: `LabState.seed` was already there.

**Files:**
- `scripts/probe/lab-model.mts`: the review states' URLs (`reviewState`, `A-away` = A turned 180° from the sun), the
  ground truth's (`gtPath`, `gtStateOf`), the model hash (`modelSourcePaths`, `hashModel`, `modelHash`), the ground
  truths on disk (`GT_DIR`, `gtName`, `groundTruths`, `isComplete`, `findGroundTruth`).
- `scripts/probe/lab-transmittance.mts`: the view's decode (`displayColor` backwards: `transmittanceOf`,
  `transmittancePlane`), the camera (`viewRayOf`, `angleDeg`, `horizonRow`), what one frame reads (`measureSunField`)
  and the sweep's criteria (`qualifies`, `rankSeeds`).
- `scripts/probe/lab-page.mts`: Chromium on the GPU, `waitReady`, `shootCanvas` (the chrome hidden), `fmtDuration`.
- `scripts/probe/lab-seeds.mts`: `pnpm lab:seeds`. `scripts/probe/lab-gt.mts`: `pnpm lab:gt` (its core,
  `renderGroundTruth` and `saveGroundTruth`, is exported: a scratch harness drove it at 360×225 and forced a context
  loss). `scripts/probe/lab-tiers.mts`: `pnpm lab:tiers`.
- `scripts/probe/lab-shots.mts`: the four `-gt` states are pairs from `lab:gt`'s files (T17); no ground-truth render, no
  `GT_TIMEOUT_MS`, no "ground truth" section in `sheet.png`.
- `scripts/probe/lab-image.mts`: `boxReduce`, `quantile`, `meanAbsDiff` (T17's section at the end). `lab-metrics.mts`:
  `cropRects` takes a crop and a band size.
- Tests: `tests/unit/vol-lab-tools.test.ts` (26, new).
- `package.json`: `lab:seeds`, `lab:gt`, `lab:tiers`. `docs/volumetric/BRIEF.md`: "Tools", appended.
  `docs/DECISIONS.md`: #276–#284. `docs/volumetric/handoffs/T17.md`.

**How to verify:**
- Gates: `pnpm typecheck && pnpm lint && pnpm test`. Then `pnpm vitest run tests/unit/vol-lab-tools.test.ts`.
- Every probe typechecks under T9's recipe (`.scratch/tsconfig.probes.json`: `include` the `lab-*.mts`), `strict` and
  `noUncheckedIndexedAccess`.
- Without `LAB_URL` each of the three exits 2, as the other probes do.
- With a dev server (`WEATHER_MOCK=1 CHAT_MOCK=1 NEXT_DIST_DIR=.next-t17 pnpm dev -p 3017`), `LAB_URL=http://localhost:3017`:
  - `pnpm lab:seeds` (200 seeds, 4.5 min): 11 qualify on M3's model, 182 first (4.17°, 0.348). `.shots/volumetric-lab/seeds.json`,
    the copy under `seeds/d4db39f3-A-full.json`; `LIVE=1 pnpm lab:seeds` is the tier's own pipeline (`…-A-live.json`: 12, 68 first).
    Run it twice: the readings are identical to the last digit.
  - `pnpm lab:tiers` (53 s): the table below, `.shots/volumetric-lab/tiers.json`, the 12 captures in `tiers/`.
  - `pnpm lab:gt C` (35 min on an M2 alone, T12; far longer with another render on the GPU):
    `.shots/volumetric-lab/gt/C-d01947a3.png` and `.json`; a second `pnpm lab:gt C` skips. **T17 finished none at full
    size:** its C was stopped at sweep 18 of 64 while two other sessions rendered on the same GPU. The runner is verified
    on a 360×225 and a 180×113 C (64 sweeps each, a forced context loss rejected), and its skip and usage branches with
    the command itself.
  - `pnpm lab:shots` (7 min, default six): `.shots/volumetric-lab/T17-run/`, 28 shots, 112 crops, the numbers of M3 within run
    noise. `RUN_DIR=.shots/volumetric-lab/T17-run pnpm lab:shots C-gt` then gives `pair-C-gt.png` from the ground truth
    above. (In T17 the pair path ran against a fixture, a 1440×900 image with a valid sidecar. That found a layout bug,
    since fixed; the sheet was looked at.)

**Tiers on the current field** (`lab:tiers`, 8×8 box means of luma, mean |ΔL| / p99 in %, the sky above the horizon):

| State | medium vs high | low vs high |
| --- | --- | --- |
| A | 3.83 / 47.2 | 3.93 / 47.8 |
| A-away | 3.02 / 37.3 | 3.04 / 37.3 |
| B | 1.23 / 16.9 | 1.23 / 17.3 |
| C | 0.57 / 2.8 | 0.59 / 2.8 |

**Notes for the next task:**
- **T15 and M4:** run `lab:seeds` again once the field changes; the 11 seeds above are the baseline. The edge is the
  binding constraint (89 of 119 sun-clear seeds have their nearest cloud over 6° away). Look at the top seeds at 1440×900
  before picking one: the reading is at 720×450.
- **Re-render every ground truth after T15:** a change in any `*.glsl.ts` or `noise-gpu.ts` re-keys them, so `lab:gt`
  renders again and `lab:shots` stops pairing with the old ones. A change in `weather-map.ts`, `noise/*.ts`, `scene.ts`,
  `types.ts` or `targets.ts` does **not** re-key them: delete `gt/` or add the file to `modelSourcePaths`.
- B's ground truth still loses its context; `pnpm lab:gt` names it by default, so `pnpm lab:gt A A-away C` or `--keep-going`.
- The model hash does not cover the viewport: a ground truth is 1440×900 by definition, and `lab:shots` refuses another size.
<!-- /T17 -->

<!-- T18 -->
## T18: frame-time spikes, outline quality, budget (`vol/T18-perf`, hand-off `handoffs/T18.md`)

**Status: partial.** Code in, gates green; no T18 GPU numbers: the GPU was shared all session and the owner chose to
finish without them (#295).

| # | Task | Status | Evidence |
| --- | --- | --- | --- |
| 0 | Precondition: T15, T16 done | **FAIL** → merged as committed (#286) | T15 no handoff on branch; T16 partial. T17 merged for `lab:tiers` |
| 1 | Per-pass timer queries (debug) | **DONE** | `&passes=1`, `__vol.passTimes` / `frameStats` / `spikes` (#287). Spike frames = whole cascades (A 10–24, B 23–37 ms) and background refreshes (11–21 ms) (#288) |
| 2 | BSM tiles, background off BSM/march frames | **DONE, unmeasured** | tiled cascades + scratch + commit between marches; background in strips on both canvases, swapped together; turns (#289). ≤ 1 ms BSM/frame conflicts with T12's triggers (#289) |
| 3 | Outlines (a)/(b)/(c) per tier | **DONE, nothing passes** | vs the scale-1 mean (no T15 GT on branch); lattice ≤ 0.0070 unreachable on T15's field (ref 0.0082–0.0178), p99 ≤ 10% fails everywhere (#290) |
| 4 | Decision table, per-tier config, desktop default | **PARTIAL** | table with T14's costs; high 2×2 @ 0.35, medium 4×4 @ 0.3, low 4×4 @ 0.25 (0.35 recommended, blocked by e2e B edge); auto → medium (#291–#293) |
| 5 | Shots, `lab:gpu`, `lab:tiers` | **PARTIAL** | `.shots/volumetric-lab/T18/` (lab:shots), `tiers.json` (lab:tiers: A 1.5/1.3%, M3 ~4.8%); `lab:gpu` not run (#295) |
| 6 | Gates, e2e, docs | **DONE** | typecheck, lint, test (624), build, check:bundle; e2e lab-smoke + lab-cloud-at-sun ×3 9/9; DECISIONS #286–#295 |
<!-- /T18 -->

<!-- M4 -->
### M4: merge and review of T15–T18

**Status:** done (2026-11-29, `vol/M4`, worktree `../rp-M4`, merged into `feat/weather-v6`). The lab is **not** signed
off (below). Nothing touches the home page. DECISIONS #296–#302.

**Merged** (`--no-ff`, gates green after each): `vol/T17-tools` (`180f341`; 606 tests), `vol/T18-perf` (`55d3a28`,
which carries T16 `2abae0a` and T15's first commit `d3d0576`; 624 tests), then `vol/T15-noise-scale` (`60e9beb`) for
the two T15 commits T18 lacked (#296). T18 is partial (no clean GPU numbers); it was merged because the scheduling
and tiers this round documents are its own. Conflicts: `DECISIONS.md` and `TASKS.md` only.

**Review of the branches** (ownership from the hand-offs):
- **T15:** density, GT march (`MARCH_GT_*`), `gt.ts` (moved out of `targets.ts`, its Request 1), `noise-gpu.ts`,
  `NOISE_SIZE`, debug views, `sun-cell.ts`; 1 `renderer.ts` line. `vol-gt.test.ts` is real (coverage with mixed
  tile sizes, the halving rule, rects); its rect test was ~4 s of `expect` calls and now asserts once (#296).
- **T16:** `lighting.glsl.ts`, `sky-sh.ts`; outside its list `background.glsl.ts` (the anti-sun horizon, #269) and 6
  `renderer.ts` lines, accepted. `vol-sky-sh.test.ts` is meaningful: constant sky → πL, a one-sided sky against the
  exact cap integral, 1024 vs 400k projections, every mirrored GLSL literal pinned to `backgroundGlsl`.
- **T17:** probes, package scripts, BRIEF "Tools"; `vol-lab-tools.test.ts` outside its list (T9/T13 precedent),
  accepted: 26 tests on the pure parts (decoding, angles, ranking, sidecar validation, hash).
- **T18:** `targets.ts`, `reproject.glsl.ts`, `tiers.ts`, `TIERS`/`GPU_TARGETS`, the frame loop, `lab-gpu.mts`, and a
  fix in T17's `lab-model.mts` (hash only GLSL contract modules), accepted. **Outside its list and reverted:** its dev
  server's `.next-t18` lines in `tsconfig.json`. Its tests pin configuration (tiles, strips, targets, override
  parsing); the turn-taking between background strips and shadow-map tiles and the commit-between-marches rule have
  no unit test.

**M4's own changes:** A's seed 168 (`LAB_PRESETS`, `LAB_DEFAULTS`; B and C pin seed 1; #297); `lab:tiers` per-state
seeds (a bug the seed change exposed, #297); `lab-shots.mts` guards A's seed; the `vol-gt` test fix; BRIEF §3/§5/§7
(noise format and scales, coverage gate, directional sky light, overcast calibration, fireflies, GT, scheduling, tier
table, budget, measured numbers, A's URLs); the board rows T15–T18 and M4.

**Run** (`.shots/volumetric-lab/M4/`, `LAB_URL=http://localhost:3019`):
- `lab:seeds A` → `M4/seeds.json` (2 of 200 qualify: 168, 21; #297).
- `lab:gt A A-away B C --keep-going` → `.shots/volumetric-lab/gt/`: `A-2f0a7a82.png` (5 min 42 s), `A-away-30282810.png`
  (5 min 32 s), `C-3eac43d6.png` (1 min 53 s). **B lost its WebGL context after 8.6 s** (sweep 0): no B ground truth.
- `lab:shots A B C A-away A-ref C-ref A-gt A-away-gt B-gt C-gt`: 28 shots + 28 masked, 112 crops; `sheet.png`,
  `crops.png`, `masked.png`, `pair-A.png`, `pair-A-gt.png`, `pair-A-away-gt.png`, `pair-C-gt.png` (`pair-B-gt` skipped:
  no GT), `metrics.json`.
- `lab:gpu` → `M4/gpu.json`. `lab:tiers` → `M4/tiers.json`, `M4/tiers/`. `lab:refs`: not run, `refs.json` is `[]`.
- Approximation error: `M4/rt/` (real time per tier and the model alone, DPR 1, frozen, single) against the GTs,
  `M4/gtcmp.txt`; probes `M4/{rt,ref,cmp,sched}.mts`.

**GPU** (`M4/gpu.json`, layered, sum + comp on the budget cells; frames = both canvases, p99 / max ms; budget: desktop
mean ≤ 4.0, mobile mean ≤ 3.0, no frame over 8 ms):

| Cell | A | B | C |
| --- | --- | --- | --- |
| Desktop high (2×2 @ 0.35) | **7.78** · 17.9 / 24.0 | **9.80** · 21.1 / 26.2 | **5.32** · 11.9 / 15.2 |
| Desktop medium (auto) | **5.59** · 10.8 / 19.7 | **7.02** · 15.1 / 22.4 | **3.93** · 10.8 / 13.2 |
| Desktop low (sum only) | 4.49 · 19.6 / 22.6 | 5.82 · 17.2 / 44.4 | 2.63 · 12.2 / 15.7 |
| Mobile high (sum only) | 4.77 · 11.8 / 13.0 | 6.55 · 15.6 / 16.2 | 2.25 · 7.0 / 8.4 |
| Mobile medium (sum only) | 3.27 · 8.2 / 10.4 | 4.27 · 10.6 / 15.5 | 1.71 · 6.2 / 7.2 |
| Mobile low (4×4 @ 0.25) | **3.47** · 6.0 / 8.6 | **4.47** · 11.2 / 13.5 | **2.01** · 3.9 / 5.3 ✓ |

Attribution (#299): 2×2 on high +1.3–2 ms over 4×4; T18's schedule +0.3–0.8 ms mean over `sched=t14`, lower p99 on C,
no cell under 8 ms max on desktop.

**Approximation error** (real time against the GT, mean |ΔL| / p99 %, per crop g0–g5 + band; targets 3 / 10):

| State | Config | mean range (avg) | p99 range (avg) | fails | Verdict |
| --- | --- | --- | --- | --- | --- |
| A | high | 0.38–2.84 (1.81) | 9.2–27.8 (19.9) | p99 6/7 | **FAIL** (p99) |
| A | medium | 0.47–3.59 (2.59) | 14.9–35.4 (28.0) | mean g2, g3; p99 7/7 | **FAIL** |
| A | low | 0.51–3.97 (2.85) | 16.9–41.4 (31.1) | mean 5/7; p99 7/7 | **FAIL** |
| A | model alone | 0.26–2.62 (1.44) | 5.5–27.3 (17.0) | p99 6/7 | FAIL p99 (the model's floor) |
| A-away | high | 0.64–4.72 (3.00) | 12.8–38.5 (23.2) | mean g0, g3, g5, band; p99 7/7 | **FAIL** |
| A-away | medium / low | avg 3.89 / 4.20 | avg 28.0 / 30.3 | mean 5/7; p99 7/7 | **FAIL** |
| A-away | model alone | 0.52–4.49 (2.74) | 11.3–39.1 (22.7) | mean g0, g3, g5; p99 7/7 | FAIL (sunlit sides 3–4% dark) |
| C | high / medium / low | ≤ 0.90 (0.67–0.72) | 1.8–3.3 (2.6) | 0/7 | **PASS** |
| B | – | – | – | – | no GT (context lost) |

**Model error** (against photos): **pending**, `refs.json` is `[]`.

**Tier consistency** (`lab:tiers`, sky, medium / low against high, mean / p99 %): A 1.56 / 18.7, 1.87 / 22.4 · A-away
1.86 / 15.4, 2.14 / 18.3 · B 0.93 / 13.0, 0.99 / 13.6 · C 0.35 / 1.7, 0.38 / 1.8 (T17 on M3's field: A 3.83 / 47.2).

**Metrics** (`metrics.json`, 1440×900): edgeWidth A high / medium / low 2.44 / 3.28 / 3.65 CSS px (A-ref 1.53; M3
4.17); lattice A-high 0.0154 (A-ref 0.0198: not a gate); baseTop A 0.76 / 0.80 / 0.83, A-away 0.92 / **1.11 / 1.21**;
C-high bandStreak 3.31, horizonCalm 1.75 (low 2.99); B sunRatio 10.9.

**Review (strict photographer, 100% crops, masked shots and GT pairs; paths under `.shots/volumetric-lab/M4/`;
"all tiers" unless noted).**

| # | Item | A 1440 | A 375 | B 1440 | B 375 | C 1440 | C 375 | A-away 1440 | A-away 375 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Sunlit tops, darker bases | PASS (baseTop 0.76–0.83) | PASS | PASS | PASS | – | – | PASS high (0.92); **FAIL** medium/low (1.11, 1.21) | PASS (`A-away-high-375x812`) |
| 2 | Detailed edges, no smear | PASS outlines (edge 2.44 px); speckle in dark bodies (`A-high-1440x900`, x 1040–1840, y 60–620) | **FAIL**: hatched grain (high), smeared vertical bands (low) (`A-high/low-375x812`, x 150–770, y 780–1200) | **FAIL**: stair-stepped bright rims (`B-high-1440x900`, x 1040–1840, y 1080–1600) | **FAIL**: 4×4 blocks on rims, worst on low (`B-low-375x812`, x 250–870, y 1500–1920) | PASS (`crops/C-high-1440x900-g1`) | PASS | PASS lobes; salt speckle on lit faces (`crops/A-away-high-1440x900-g3`, `-g4`) | PASS |
| 3 | Shrink to horizon, no banding | PASS (`A-high-1440x900-masked`) | PASS | PASS: ragged bases, no pill (`B-high-1440x900-masked`) | PASS | PASS: stretched texture, no repeated rows (`C-high-1440x900`, y 1100–1500) | PASS | PASS | PASS |
| 4 | Warm undersides, silver lining | – | – | PASS (gold rims, `B-high-1440x900`) | PASS | – | – | – | – |
| 5 | Sun hidden / bleeds through | PASS: disc clear, edge 4.5° (`A-high-1440x900`, x 1040–1840, y 60–620); e2e cloudAtSun=1 3/3 | PASS (`A-*-375x812`) | PASS: half covered, lit rim over the covered half; hard lower limb (`B-high-1440x900`) | PASS (`B-high-375x812`) | – | – | – | – |
| 6 | Overcast deck, no tiling | – | – | – | – | PASS continuous, no tiling; **FAIL luminous**: dull mid-grey (luma ~0.35) | same | – | – |
| 7 | Mobile equally real | – | **FAIL**: white blob, grey hatched interior | – | **FAIL**: blocks | – | PASS (dull as desktop) | – | PASS |

| Explicit check | Verdict | Evidence |
| --- | --- | --- |
| No horizontal streaks on cloud sides | **PASS** (one caveat) | No lamination at 100% in `crops/A-away-high-1440x900-g3/g4` or A's flanks; one long straight dark shelf (an upper body's flat base) in A-away g3, y 330–370 |
| Lobes in A's dark bodies | **FAIL** | Flat grey bellies in real time, the model alone and the GT (`rt/A-high.png`, `rt/A-ref.png`, `gt/A-2f0a7a82.png`, x 780–1200, y 20–420); the model alone adds a hard horizontal shadow band the GT lacks |
| A's sun visible with a cloud edge nearby | **PASS** | Seed 168: sun T 1.000, nearest edge 4.48° (`A-high-1440x900`, x 1040–1840, y 60–620) |
| B's shaded bodies blue-grey to violet-grey, not orange | **PASS** upper / **FAIL** low | Upper bodies slate blue-violet (`B-high-1440x900`, top half); low clouds inside the glow brown-orange through 20–40 km of haze (T16 g5) |
| C luminous with no specks | **FAIL** (luminous) / PASS (specks) | No specks at 100% (`crops/C-high-1440x900-g1`, `crops/C-low-1440x900-g4`); the deck is mid-grey, not bright |
| No stepped outlines | **FAIL** | B's rims at DPR 2 (`B-high-1440x900`); 4×4 blocks on mobile low (`B-low-375x812`); A's outlines on desktop high are clean (2×2) |
| Tiers show the same clouds | **PASS** | `lab:tiers` above; `tiers/A-high.png` vs `A-low.png` |
| No frame over 8 ms | **FAIL** | Every desktop cell, mobile low A (8.6) and B (13.5); only mobile low C passes |
| Approximation error ≤ 3% / 10% | **FAIL** A, A-away; **PASS** C; B n/a | table above |
| Model error against photos | **pending** | `refs.json` is `[]` |

**e2e** (`pnpm build:e2e && E2E_PORT=3119 pnpm e2e:only tests/e2e/lab-cloud-at-sun.spec.ts tests/e2e/lab-smoke.spec.ts
--repeat-each=3 --workers=1`): **9/9 PASS**.

**Open (owner):** the budget (#299): high back to 4×4 or cheaper strips, desktop medium is over too; A-away's sunlit
sides 3–4% dark against the GT (the short light march + BSM, #298); lobes in dark bellies (lighting, T15 #265); C's
brightness (T16 kept CIE's physical limb; a brighter deck is an exposure/look call); stepped rims and mobile 4×4 blocks;
B's ground truth (context loss, T15 Request 2); the model hash's coverage (#302); photos for the model error.
<!-- /M4 -->

<!-- I1 -->
### I1: the volumetric clouds on the home page, behind `NEXT_PUBLIC_SKY_VOL`

**Status:** done as a preview (2026-11-29, `vol/I1-home-preview`, worktree `../rp-I1`; not merged, not pushed).
DECISIONS #303–#309. Hand-off: `handoffs/I1.md` (how to run, the mapping table, the layer order, the sun/arc decision,
shots, GPU and scroll numbers, known gaps).

**What it is.** A `NEXT_PUBLIC_SKY_VOL=1` build draws the home page's sky with the lab renderer (unchanged, layered
output, tier auto = medium, `?tier=`), driven by `/api/sylhet` through `from-weather.ts` and the live sun; `?vol=0` is
the existing sky in the same build. The sun and moon are the arc's, un-projected through a south-facing camera on the
atmosphere's horizon (#305, #306). The particle layer keeps birds, planes, meteors and rain; the atmosphere, the flat
clouds and lightning are off (#307). Backing gets one conservative cloud behind every loose text: chips everywhere by
day (#308). A default build holds no volumetric code (`check:bundle`, #303).

**Verify.** Default build: `pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm check:bundle` (650 tests;
10.6 / 34.7 kB; "sky volumetric: none"), `pnpm build:e2e && pnpm e2e:only` (70 passed). VOL build:
`NEXT_PUBLIC_SKY_VOL=1 pnpm build && CHAT_MOCK=1 pnpm start -p 3022`, then `pnpm home:vol http://localhost:3022`
(`.shots/home-vol/sheet-1440.jpg`, `sheet-375.jpg`, `gpu.json`). `NEXT_PUBLIC_SKY_VOL=1 pnpm check:bundle` reports
the volumetric chunks (47.3 kB gzip) and fails on the renderer budget (35.4 / 35.0 kB) by design.

**Open (owner).** Scene mode after scrolling shows a dark ground band under the cards (the fixed camera, #306; three
options in the hand-off); blocky cloud edges at DPR 1 on medium; the deck's warm grey and 4×4 hatching; no lightning;
the conservative backing; frames over 8 ms on desktop.
<!-- /I1 -->
