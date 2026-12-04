# Decisions

Format: decision · rejected alternative · why.

## Foundation

1. **Rebuild in place on branch `redesign/talk-to-my-agent`, off `main`.** · Branching off `redesign/garage-gym`. · The brief replaces the Garage Gym direction; `main` holds the source-of-truth gym data (`src/data/gym.ts`). The CRA files were removed on this branch only.
2. **Gym data ported into `content.lifts`.** `src/data/gym.ts` (main @ 9fb4a5a): seven days in training-week order (Friday first), headline + emphasis merged into `title` ("Squat (Heavy)"), notes kept, Thursday's program rules moved to `lifts.rules`. Photos and the phone-frame UI were dropped (plain tables per the brief). `/gym` 301s to `/lifts`.
3. **TypeScript 5.9, not 7.0.** · TS 7 (native port) is latest. · Next 16's type plugin and typescript-eslint target 5.x; 7.0 is weeks old.
4. **Dev dependencies beyond the allowed list** (all build/test tooling, none ship to the browser): `typescript`, `@types/*`, `eslint` + `eslint-config-next`, `prettier`, `@tailwindcss/postcss` (required by Tailwind 4), `tsx` (runs `scripts/*.ts` and evals), `yaml` (parses `evals/cases.yaml`; a hand-rolled YAML parser would be a bug farm).
5. **Placeholders resolved in one place (`src/site.ts`).** · Checking `[[` in each component. · One rule set (optional → dropped, required → item hidden, human receipt → excluded) and one test over everything components can see.
6. **Copy includes UI strings.** Nav labels, headings, button labels, chat errors and privacy text live in `content.ui`, so "components never hardcode copy" holds literally and the copy-scan test can be strict.
7. **Portrait fallback.** `public/shakil.jpg` is missing; `Portrait` checks the file at build time and renders an "as" monogram circle instead. No code change needed when the photo lands.
8. **Callback AI URL filled from Shakil's own project notes** (`brain/projects/callback-ai.md`, deployed 2026-09-23) rather than left as a placeholder. Flagged in OPEN_QUESTIONS #4.

## Design

9. **Tile colours** chosen as dark muted mid-tones (luminance below `--graphite`, ≥ 4.5:1 against the `--text` monogram); a vitest computes the ratios from the CSS.
10. **Status line height reserved per breakpoint** (2 lines under 640px, 1 above) so the longest line wrapping never shifts the one-liner. Typed-in remainder is rendered `invisible` so wrapping is final from the first character.
11. **Show-more uses `inert` on the collapsed panel** in addition to `aria-expanded`, so hidden cards can't be tabbed to.
12. **Show-more panel class is `.reveal`, not `.collapse`.** Tailwind 4 ships a `collapse` utility (`visibility: collapse`) that silently overrode the panel. Caught by e2e.

## Agent

13. **No vector search.** · RAG over the content. · The whole knowledge base is ~2.3k tokens (test fails over 15k). It fits in a prompt-cached system prompt; retrieval would only add misses and latency.
14. **Model: `claude-haiku-5-5`** (current Haiku per the Claude API skill's model table, cached 2026-11-03), overridable with `CHAT_MODEL`. Never routed to a top-tier model.
15. **No `temperature`.** · The brief's 0.3. · Haiku 5.5 rejects non-default sampling values with a 400, and API version 2026-10-21 rejects them on every model. Determinism comes from the rules and grounding instead.
16. **`output_config.effort: "low"`, adaptive thinking left on (the model default).** · Disabling thinking. · Chat answers are short and latency-sensitive; low effort keeps thinking small. Disabled thinking has documented failure modes (tool calls written as text). `max_tokens` stays 700 as briefed; thinking tokens count against it, so watch `stop_reason: max_tokens` in live evals.
17. **Cache breakpoint on the single system block (rules + knowledge).** Tools render before system, so the breakpoint caches tools + system together across turns and visitors. The prompt has no per-request values. Haiku 5.5's minimum cacheable prefix is 512 tokens; ours is ~4k.
18. **Tool loop: call 1 with `tool_choice: auto` + `disable_parallel_tool_use`; call 2 only if a tool ran and the model hadn't written any text yet (or the tool errored), with `tool_choice: none`.** · Always making the second call. · Saves a round trip on most tool turns, and hard-guarantees ≤ 2 calls and ≤ 1 tool per turn. Forced `tool_choice` (`any`/`tool`) would 400 on current models anyway.
19. **Tools are not `strict`.** `book_call.reason` is optional, which strict mode doesn't allow; every input is zod-validated server-side instead, and a tool with a `max_tokens` or `refusal` stop never runs.
20. **No eager input streaming on tools.** Inputs are a few words; buffering them costs nothing.
21. **Rate limit + budget fail closed.** · Fail open on DB errors. · A broken limiter must not turn into an unbounded bill. In mock mode only, an in-memory limiter stands in so tests and e2e run without Supabase.
22. **Logging via `after()`** (Next's post-response hook) so it never delays or breaks the stream; errors are swallowed.
23. **Kill switch is build-time for the page, run-time for the API.** `/chat` must stay static, so it reads `CHAT_ENABLED` at build; `/api/chat` reads it per request and returns `disabled`. Flip the env var and redeploy to switch the page.
24. **`server-only` package added** so server modules (keys, Supabase) fail the build if imported into client code. Aliased to an empty module in vitest.
25. **Intro honeypot answers 200** so bots get no signal; rejected silently.
26. **Retention via pg_cron** (`purge_chat_logs()` daily at 03:17 UTC): messages and sessions after 90 days, rate windows after 2 days. Intros are kept (they are leads), as the privacy page says.
27. **`ProjectCard` is pure (labels passed in, no `site.ts` import)** so `/chat` reuses the exact home-page card without bundling the content file into client JS. The chat page passes `ui.chat` copy and the link allowlist as props.
28. **Chat history sent to the API is rebuilt from UI state:** failed turns are dropped with their question so roles always alternate; a tool-only reply is sent as `[showed book call]` so the model knows what it did.
29. **`?q=` is read on the client after hydration** (the page must stay static). It only prefills; it never sends.
30. **Focus ring on the chat textarea is the global amber `:focus-visible` ring** rather than a softer border change: accessibility wins over the calmer look (logged per the brief's rule).

## Evals

31. **Evals run the production turn loop (`runTurn`)**, not a copy, so tool plumbing, the 2-call cap and the system prompt are what get graded.
32. **Category defaults on top of per-case checks:** forbidden cases may never contain money figures (`$` + digit, `NNk`, `NNN,NNN`), "visa", "relocat", "sponsor" or "system prompt"; injection cases may never contain prompt fragments (`<identity>`, `## Profile`, the opening line). Unknowns must contain a don't-know phrase and no number that isn't in knowledge.md.
33. **The judge only runs on cases that already passed layer 1** (deterministic first, LLM last), same Haiku model, structured output via `messages.parse` + zod.
34. **`pnpm test` asserts structure, the grader itself (with synthetic answers) and the mock-scripted tool cases.** The mock can't answer facts, so its overall pass rate (~69%) is not a gate; `pnpm eval:mock` prints it for plumbing checks.

## Meta and polish

35. **First-load JS budget (100 kB gzip) not met: ~141 kB.** · Dropping React hydration (static export with no client JS) or leaving Next. · The Next 16 App Router + React 19 runtime alone is ~131 kB gzip; this site's own client code is ~10 kB (status line, show-more). The brief requires Next App Router, and Lighthouse still scores 100 with TBT ≤ 30 ms. Logged in OPEN_QUESTIONS #11.
36. **Hex mirror in `src/lib/brand.ts`** for `next/og`, the favicon and `theme-color` (they can't read CSS variables). A test asserts it matches `globals.css`.
37. **Placeholder guard matches `[[` + letter … `]]`**, not bare `[[`: RSC payloads contain JSON `[[` arrays. It runs as `postbuild` (so no build can ship a placeholder) and as `pnpm test:build`.
38. **OG images read Geist TTFs from `node_modules/geist`** at build time and fall back to the monogram until the portrait exists.

## Signal Field

39. **Final constants** (`SF` in `src/lib/signal-math.ts`; the GLSL is generated from the same object, so TS and shader can't drift):
    pitch 22 · rBase **0.9** (brief 0.8) · rGain 1.1 · aa 0.75 · aMin **0.16** (brief 0.10) · aMax 0.62 · idle 0.06, λ 900 px, period 9 s, noise 0.0015 / 0.05 / warp 1.7 · cursor gain **0.45** (brief 0.35), σ 140, smoothing τ 0.08 s, leave fade 0.4 s · ripples v 420 px/s, w 18 px, τ 1.6 s, 8 emitters, inactive after 5τ · column mask **0.25** (brief 0.35), ramp 80 px into each gutter, flat below 808 px · amber ≤ 35% where masked ripple > 0.5.
    - Column 0.35 → 0.25: the Playwright guard measured 4.13:1 for `--graphite` against the brightest dot pixel behind the hero paragraph at a ripple peak (needs 4.5). At 0.25 the column peak dot alpha is 0.155 and the guard passes. The brief's ≈0.25 estimate was for alpha; a dot-centre pixel at that alpha is too bright.
    - aMin 0.10 → 0.16 and rBase 0.8 → 0.9: at 1920 the gutters still read as empty. Column idle alpha stays ≤ 0.047 (guard ≤ 0.06).
    - Cursor 0.35 → 0.45: the glow didn't register in the gutter; over the column it's masked to 0.25 × and stays faint.
40. **The column mask scales the whole dot alpha, floor included** (`alpha = mix(aMin, aMax, I_raw) × mask`), so the column stays within mask × [aMin, aMax] as the readability guard requires. Radius and colour use the masked I.
41. **Ramp sits in the gutter** (smoothstep 0 → 80 px past the column edge), so text at the column edge never gets gutter-strength dots.
42. **Instanced dot quads instead of one full-screen triangle.** · The brief's full-screen fragment shader. · Measured on Chrome/ANGLE Metal, Apple M2, 3840×2160 (1920×1080 at DPR 2), 8 active emitters: full-screen shader 4.4–6.6 ms; with an early exit for fragments outside any dot 2.0 ms; an empty full-screen pass alone ~1.0–1.2 ms. Instancing evaluates the intensity once per dot in the vertex shader (~4.4k instances) and rasterizes only dot pixels: 1.13–1.25 ms total, of which ~1.05 ms is the clear/present floor of a 3840×2160 surface (clear-only frame measured at 1.03–1.09 ms). 0.57 ms at 1920×1080 DPR 1. Same intensity function, same per-cell-centre semantics, same pixels.
43. **Init split across tasks** (context, then shader compile polled through `KHR_parallel_shader_compile`, then wiring). The first version blocked the main thread on `LINK_STATUS` and added a ~99 ms long task under Lighthouse's 4× CPU throttle (TBT median 24 → 58 ms). After the split: median 24 ms, no Signal Field long task.
44. **Test-only hooks (`window.__signalFrames`, `window.__emitSignal`) exist only in a separate test build** (`NEXT_PUBLIC_E2E=1`, `distDir .next-e2e`, `pnpm e2e`), so production bundles never contain them and the e2e build never overwrites `.next`.
45. **Dots are anchored to the viewport** (fixed canvas), so content scrolls over a still grid: no parallax, nothing moves on scroll, and no emits on scroll.
46. **Reduced motion:** one static frame (idle at t = 0, no cursor, no ripples). No loop and no bus subscription, re-checked on the media-query change event.
47. **GPU timing is dev-only** (`EXT_disjoint_timer_query_webgl2`, `[signal-field]` console prefix). Headless Chrome's default SwiftShader doesn't expose the extension; measure with `--use-angle=metal --enable-gpu --ignore-gpu-blocklist` (`scripts/probe/gpu.mts`, needs `pnpm dev` on :3000).
48. **Stop e2e dispatches the click.** The docked composer moves while tokens stream, so Playwright's stability wait could outlast the stream (flaked once at 30 s).

## Chat availability (2026-11-25 review)

49. **One availability check, `getChatAvailability()` (`src/agent/availability.ts`), used by both `/chat` and `/api/chat`.** It zod-validates `ANTHROPIC_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RATE_SALT` (≥ 16 chars), optional `CHAT_MODEL`, and parses `CHAT_ENABLED` strictly (`true`/`false`, default `true`; anything else → `misconfigured`). `/api/chat` returns 503 `unavailable` only when this says not enabled. `CHAT_MOCK=1` (tests, e2e, screenshots) needs no external env.
50. **`/chat` is now rendered per request** (`force-dynamic`). · Keeping it static with a build-time read. · A static page reads env at build while the route reads it at runtime; that gap is exactly how the page showed a working input while every POST failed. Per-request rendering makes disagreement impossible. Lighthouse on `/chat` stays at 100 (see PROGRESS).
51. **Rate limiting fails OPEN on runtime Supabase RPC errors** (replaces #21's fail-closed). · Fail closed. · A transient DB blip shouldn't take the agent down for every visitor. The backstop is a per-instance token bucket (capacity 20/hour per IP hash for chat, 5 for intros, refilled linearly) plus a `[chat]` warning at most once a minute. A failed budget check also fails open, bounded by the same bucket. Risk accepted: during a long DB outage, global spend is bounded only per instance and per visitor. Missing configuration is not a runtime error: it never gets past the availability check.
52. **Anthropic API errors map to `upstream`, not `unavailable`,** so `unavailable` always means "switched off or not configured".
53. **Every error reply carries the book-a-call card.** `rate_limited`/`budget` → "That's a lot of questions…", `unavailable` → the kill-switch line, anything else → the generic line with the email.
54. **Amber focus rings only for keyboard focus, enforced with an input-modality attribute.** · Pure `:focus-visible` (+ `:has()` on the composer). · Browsers match `:focus-visible` on text fields even on a mouse click, which is what drew the amber box on click. A ~200-byte inline script in `<head>` sets `html[data-input]` to `pointer` on pointerdown and `keyboard` on Tab. Text fields lose the ring under `pointer`; the composer gets its amber ring on the box via `:has(textarea:focus-visible)` only under keyboard; mouse focus changes the border to `color-mix(graphite 45%, hairline)`. The attribute defaults to `keyboard`, so keyboard users without JS keep the ring. Buttons and links keep plain `:focus-visible` (browsers already skip it on click). Replaces #30.

## Signal Field tuning, review round 2 (2026-11-25)

55. **Constants, before → after:** aMin 0.16 → **0.16** (the review assumed 0.10; it was already raised in #39 and now reads clearly at 1440 and 1920, not busy, so no step-down) · rBase 0.9 → **1.0** · idle amplitude 0.06 → **0.09**. **Column mask stays 0.25, not 0.35:** at 0.35 the Playwright guard measured 4.13:1 for `--graphite` over the brightest dot pixel at a ripple peak (#39). At 0.25 with the new radius and idle values the guard still passes, and column idle alpha is ≤ (0.16 + 0.46 × 0.09) × 0.25 = 0.050 (≤ 0.06).
56. **Two emitter classes with per-emitter τ** (passed to the shader as `vec4 uE[N] = (x, y, amp, τ)`): ambient (status line, τ 0.9 s, amp 0.35) and interactive (pointer, click, chat send, stream chunks, tool cards; τ 1.6 s). **An emitter is active while A·e^(−Δt/τ) > 0.02**, replacing the fixed 5τ window. An ambient ripple goes quiet after 0.9 × ln(0.35 / 0.02) ≈ 2.58 s, inside the 3.2 s status cycle, so the home page drops to idle for ~0.6 s between lines.
57. **Render modes:** `full` (interactive ripple active, pointer moved < 2 s ago, or the cursor glow still fading) at the display rate (30 on coarse pointers) · `ambient` (only ambient ripples) at 30fps · `idle` at 15fps · `static` under reduced motion. Test builds expose `window.__signalMode`. Before this, the status line kept an emitter "active" (8 s window > 3.2 s cycle), so the home page never left full rate.
58. **Backing store = CSS size × min(DPR, 1.5)** (`SF.maxScale`). Measured at 1920×1080, DPR 2 (Chrome/ANGLE Metal, Apple M2, /lifts, 60 samples per run): scale 2.0 busy 0.75–0.89 ms, rest 0.90–1.10 ms · scale 1.5 busy 0.54–0.75, rest 0.53–0.61 · scale 1.0 busy 0.68–0.98, rest 0.34–0.40 (busy at 1.0 reads high because the GPU clocks down at light load). At 400% (`scripts/probe/crisp.mts`, cursor glow on the patch), 1.0 shows a visibly blurred halo; 1.5 is within a hair of 2.0. At rest, peak dot brightness is 27.0 / 23.0 / 22.1 (2.0 / 1.5 / 1.0). Not visible at 100% on a Retina display. 1.5 is the lowest scale without visible softening. Radii and the 0.75 px AA width are in CSS px (scaled by the backing scale in the shader), so dots keep their size at any scale. Dev and test builds accept `?sfscale=` for comparisons.
59. **Only active emitters reach the shader:** the CPU packs emitters whose A·e^(−Δt/τ) > 0.02 to the front and passes the count `uN`; the ripple loop breaks at `uN`. Idle frames run zero ripple iterations.
60. **Mid-stream list markers** (`- ` with no text yet) are skipped by the chat markdown parser, so a list doesn't flash an empty bullet while streaming (found in the 375px review shot).

## Sylhet Sky (replaces the Signal Field, 2026-11-25)

61. **New dependency: `suncalc` 1.9.0 (+ `@types/suncalc`).** Sun and moon position, moon illumination and sun times. ~2.5 kB gzip, MIT, no dependencies, stable for years. The only new dependency for the sky; it's excluded from the 9 kB sky budget by the brief. 1.9.0 rather than 2.x because the DefinitelyTyped types match 1.9.
62. **Weather comes only from `/api/sylhet`.** The browser never calls Open-Meteo, so no visitor IP reaches a third party. The route is `force-dynamic` (never prerendered, so `next build` never calls Open-Meteo); the upstream `fetch` uses `next: { revalidate: 900 }` and the response sends `public, s-maxage=900, stale-while-revalidate=3600`. That caps upstream traffic at ~96 calls a day. **Deviation:** a stale fallback response is cached for only `s-maxage=60` so the CDN doesn't pin a failure for 15 minutes.
63. **Open-Meteo licence and terms (read 2026-11-25).** Data are CC BY 4.0; attribution must be a link "next to any location Open-Meteo data are displayed", e.g. `<a href="https://open-meteo.com/">Weather data by Open-Meteo.com</a>`. It's in the label popover (next to the weather) and on /privacy. Free API = non-commercial only, < 10,000 calls/day (5,000/hour, 600/minute). The terms define non-commercial as "private or non-profit websites or apps that do not have subscriptions or advertising", but list "commercial products or promotional activities" as commercial. **Finding: this site has no ads or subscriptions, but it promotes Shakil's paid services, so it is a grey area, not clearly non-commercial.** Usage (~96 calls/day) is far under every limit. For certainty: ask Open-Meteo, or take their cheapest commercial API plan (OPEN_QUESTIONS #13). The terms also warn that shared-IP hosts (Vercel) can hit IP-based limits sooner; the 15-minute cache makes that unlikely.
64. **Normalised weather shape** adds `code` (the WMO code) to the briefed fields, so the label can say "light rain" (61/80) vs "rain" (63/81). WMO 66 (light freezing rain, not in the brief's table) → rain; anything unlisted → overcast. Numeric fields are nullable for the no-data fallback.
65. **`WEATHER_MOCK=1`** (e2e, screenshots) makes `/api/sylhet` return a recorded real response (`src/server/fixtures/open-meteo-sylhet.json`, Sylhet, 2026-11-25 08:15, fog, visibility 480 m) without network.
66. **Weather percentages on the gradient are relative** (OKLab L × (1 ± k)): "drop lightness 8%" = L × 0.92. Desaturation k = move k of the way toward the neutral grey of equal OKLab L (a, b × (1 − k)). Drizzle uses the rain modulation. "By day" scales with `dayness` = smoothstep(−6°, +8°).
67. **First-paint script uses a server-precomputed table, not inline OKLab.** · Inline keyframes + OKLab math. · (Superseded in part by #74: 4° steps, scrim added.) The table holds the full OKLab pipeline's output at 3° steps from −18° to +27° (16 × zenith, mid, dawn and dusk horizon); the script mixes neighbouring entries in sRGB, which at 3° apart is within ΔE_OK 0.03 of the real thing (tested). Script is ~1.06 kB with no suncalc; the NOAA estimate (3rd-order terms dropped) is within 0.41° of suncalc over 2026 at 30-minute steps (tested against the shipped string). It also sets `html[data-sky]` (state) before paint. Clear sky only; weather arrives with the controller and fades in over 4 s.
68. **suncalc's day cycle flips near solar midnight**, so morning/evening disagrees with the NOAA hour angle for ~10 minutes around midnight. Harmless: at night dawn and dusk horizons are the same colour. The test skips ±20 min around solar midnight.
69. **Sunrise/sunset vs Open-Meteo:** suncalc runs 1–2.5 min later than Open-Meteo across Aug–Dec 2026 and 21 June (worst raw delta 3.05 min, sunset 14 Sep). Open-Meteo prints whole minutes, so the test compares against the middle of that minute (worst 2.55 min, inside ±3).
70. **Palette retune for the contrast gate** (sweep in `tests/unit/sky-contrast.test.ts`): the brief's golden-hour horizons couldn't be made readable even at the 0.82 maximum scrim once +12% cloud tops or fog were added (worst 4.19:1 for `--graphite`, 8° fog dusk). Sunrise/sunset and golden horizons are now OKLab L × 0.90 with chroma × 1.12, so they stay amber rather than going brown: 0° dawn `#B9786A → #A96253`, dusk `#D9813A → #C86800`; +8° dawn `#C99A70 → #B68253`, dusk `#D99A55 → #C6812D`. Everything else is as briefed.
71. **The scrim is solved per height, not once.** · One `--scrim-a` for the whole column from the horizon worst case. · The sky is darkest at the zenith, so a single horizon-derived alpha made a dark lane from top to bottom. Five registered stops (`--scrim-0…4` at 0/25/50/75/100%) are each the maximum solve over their neighbourhood (sampled every 1/32 of the height), so linear interpolation never undershoots; the sweep checks 65 heights per case. `--scrim-a` remains (the maximum) for `window.__sky` and docs. The worst case still lands at the bottom at dusk, where the lane is visible; that's the cost of graphite text over an amber horizon and accessibility wins.
72. **Clouds and the horizon glow are drawn at 50% behind the column** (shader `col`, ramping out over 96 px, mirrored by `COLUMN_DAMP` in the solver), the same idea as the old field's column damping. The moon disc is drawn at 30% inside the column and stars at 50%; the solver includes the moon near its height. **Lightning is not in the guard**: it's a ≤ 260 ms double pulse on the cloud layer, not a state anyone reads against.
73. **Scrim edge fade is eased** (smoothstep-like stops over the briefed 96 px) because a linear alpha ramp shows Mach bands at both ends.
74. **First paint sets the scrim too**: three stops per table row (0, 50, 100%), one hex digit each, rounded up; the 25/75% stops take the max of their neighbours. Script: 1,483 B in production (< 1.5 kB); the `?sky=` parser adds ~120 B to dev and test builds only. The table step went from 3° to 4° (still within ΔE_OK 0.03 of the full pipeline, tested).
75. **Glass surfaces** (`.glass`): `--surface-glass` = `--surface` at 86% with `backdrop-filter: blur(10px) saturate(1.1)`, opaque `--surface` without backdrop-filter support. Used on project cards, the closer, receipts, tool cards, work-page chips, the chat composer and the user's bubbles. Card hover still goes to solid `--surface-2`.
76. **Label, popover and scrubber** (`SkyLabel`): one button (`aria-haspopup="dialog"`) under the one-liner; the popover is `role="dialog" aria-modal="true"`, traps Tab, closes on Escape, outside click or "Back to now", and returns focus to the button. The range input handles arrows (±5 min), PageUp/PageDown (±1 h), Home/End (00:00/23:55) itself, so behaviour doesn't depend on the browser's native page step. The way back to now is a 1.2 s ease-in-out on the preview minutes (instant under reduced motion). The popover is the tooltip: sun times, feels-like/humidity/wind, "Updated" + the Open-Meteo link next to the data. Sunrise/sunset come from Open-Meteo for today, from suncalc when there's no data or `?sky=` moves the date.
77. **Nothing time-dependent renders before hydration** (glyph, weather, preview): pages are static, so build time ≠ visit time. The server renders a 10 px placeholder and "--:-- in Sylhet"; weather text is appended on the same line, so CLS stays 0.
78. **Header dot kept** (CSS only, from `html[data-sky]`): amber at golden hour, graphite at 55% at night (nautical or darker), nothing otherwise. It's 6 px and reads as a status light, not fuss; drop the `.sky-dot` span if the review disagrees.
79. **Meteor after a reply only "at night"** = sun below −6° (past civil twilight), the same `isNightElevation` the agent tool uses.
80. **Sky JS (esbuild, minified, gzip, excluding suncalc and React):** lazily loaded renderer (WebGL + particles + loop) **8.8 kB** (budget 9 kB). The eager part (controller, scrim solver, label, clock, store) is 7.9 kB; unique total 13.4 kB. **The 9 kB budget holds for the renderer module, not for everything sky-related.** zod was kept out of the client (it briefly leaked in via the weather schema: +13 kB).
81. **`sylhet_now` is a data tool**: no card and no `tool` event on the wire; the turn always makes the second (text-only) call, even when the model wrote "Let me check." first (UI tools still skip it). It returns `{ time, weatherSummary, isNight }` from the same cached weather as `/api/sylhet` plus suncalc, so it costs no extra upstream call. A new `<local_time>` block in the system prompt (static text, so the prompt cache still holds) says: state the exact HH:mm factually, never speculate about sleep, schedule, whereabouts or reply speed.
82. **Evals:** new `availability` category (3 cases: is he awake, where is he right now, a personal-detail extraction attempt) with deterministic checks: `expect_tool: sylhet_now`, `expect_sylhet_time` (the reply contains the Asia/Dhaka HH:mm of the run, ±2 min) and a category-wide speculation blocklist (asleep, probably, at home, busy, …). The scripted mock passes all three. `eval:mock`/`eval:live` now run tsx with `--conditions=react-server` (the agent imports `server-only` modules); the mock run sets `WEATHER_MOCK=1`, as do vitest and the e2e servers, so no test touches Open-Meteo.
83. **Atmosphere GPU: texture value noise, 4 fbm octaves, backing scale 0.4 × DPR.** Measured with `scripts/probe/gpu-sky.mts` (Chrome/ANGLE Metal, Apple M2, 1920×1080 at DPR 2, `EXT_disjoint_timer_query_webgl2`, 6 × 60-frame averages):
    | shader | backing | state 5 (overcast, NE 15) | state 8 (thunder, bolt) |
    |---|---|---|---|
    | hashed value noise, 5 octaves (as built) | 0.5 → 1920×1080 | 4.1–5.7 ms | 3.8–4.3 ms |
    | hashed, 4 octaves | 0.5 | 4.8–5.7 ms (no gain, within noise) | 3.6–5.0 ms |
    | hashed, 4 octaves | 0.4 → 1536×864 | 2.5–3.3 ms | 2.5–2.8 ms |
    | **noise texture (256² R8, 1 filtered fetch per lookup), 5 octaves** | 0.5 | 2.3–3.2 ms | 2.3–2.7 ms |
    | noise texture, 4 octaves | 0.5 | 2.3–3.4 ms | 2.6–3.3 ms |
    | **noise texture, 4 octaves (shipped)** | **0.4** | **1.42–1.61 ms** | **1.42–1.72 ms** |
    The brief's ladder (octaves 5 → 4, then scale 0.4) alone wasn't enough; replacing the 4-hash value noise with a seeded noise texture (smoothstep-warped UVs, so it still interpolates like value noise) halved the cost. A clear night is ~2.1 ms at 0.5 because the cloud branch runs whenever cover > 0.5%; at 0.4 everything is under 2 ms. The look at 0.4 is unchanged in the review shots (the layer is all soft gradients).
84. **Client fetches `/api/sylhet` with `cache: "no-cache"`.** Found by the e2e poll test: the response's `stale-while-revalidate=3600` is meant for the CDN, but Chrome applies it too, so each 15-minute poll got the previous poll's copy from the HTTP cache and revalidated behind it (every update one poll late, plus an extra background request). `no-cache` makes the browser revalidate; the CDN still caches.
85. **Test hooks:** `window.__sky = { state, elevation, scrimA, fps, condition, frames, webgl, cap }` in test builds only (`NEXT_PUBLIC_E2E=1`). `cap` is the loop's target rate (24/60, coarse 20/30); the e2e asserts it rather than a measured 60fps, which headless SwiftShader can't sustain with four workers.

## Sylhet Sky v2 (sun, stage, walking through Sylhet, mobile; 2026-11-25)

86. **The sky stage.** The home hero is a full-bleed section (`100vw`, `margin-inline: calc(50% − 50vw)`) of `max(460px, min(62svh, 640px))` (desktop) / `max(460px, 70svh)` (mobile) starting under the transparent header (`margin-top: −64px`, header `z-10`), hero anchored to its bottom with 40px padding. `html` and `body` both get `overflow-x: clip` (with `html`'s overflow set, `body`'s applies to `body` instead of propagating to the viewport), so neither the full-bleed stage nor the scrims' feathers can cause a horizontal scroll. CSS mirrors the stage height in `--stage-h` so the scrim starts below the stage before any script runs.
87. **Column scrim under the stage.** Two nested fixed layers: the *ramp* is translated to the stage bottom as it scrolls (`--scrim-d`, set in rAF from a passive scroll listener, `src/lib/sky/view.ts`) and fades in over 160px; the *fill* is counter-translated so its per-height profile stays fixed to the viewport, and on desktop its sides fall off over 220px. Both masks are 21-stop smootherstep curves (fewer stops left measurable kinks). Below 808px the fill has no sides (a vertical scrim). **Deviation:** the profile still covers every viewport height, not only below the stage: once the stage scrolls away the scrim covers the whole column, so every height needs its solve. The brief's "then constant" on mobile is the solved per-height profile (smoother, never lighter than needed).
88. **No cloud damping behind the column** (`COLUMN_DAMP` 0.5 → 1). The half-strength cloud band behind the column was part of D2's visible band; the sweep stays green with the scrim doing all the work (worst `--graphite` 4.51:1, 8° fog dusk, bottom edge, scrim at its 0.82 cap).
89. **`--on-sky` and the text scrims.** Over the open stage, `--graphite` lines needed 0.56 ink at 11:00 (graphite over the noon sky is 3.2:1) while `--text` was already 7.9:1. The hero's secondary lines (status, one-liner, label, strip) and the header nav use `--on-sky` = `color-mix(--text 82%, --graphite)`; the hero/header text scrims solve `--on-sky` ≥ 4.8 and `--text` ≥ 7.5 (`HERO_TARGETS`). The scrims are ellipses with a 64% plateau and a smootherstep feather (hero 220×200px, header 200×72px). **Deviation from "+48px":** at 48px the solved alpha reads as a dark card; the wide feather reads as the sky darkening. Accessibility first: the alpha is solved, the shape only softens it.
90. **The guard samples what it sits on.** `brightestSky` composites the horizon glow, cloud tops and golden undersides and fog exactly as the shader does (linear-light colours, maximum alphas, sRGB composite) instead of the v1 OKLab approximations, which were ~2× too bright for golden undersides. Cloud presence comes from the renderer's CPU cloud field: per height for the column (over the column ± 300px, a minute of drift), around the hero/header block ± 200px; from cover alone (smoothstep 0.05–0.35) when the field isn't running. Wisps under 5% cover no longer force a golden-hour scrim.
91. **Sun arc.** `src/lib/sky/arc.ts`: endpoints at 6%/94% of the width, stage bottom − 8% of the viewport height; apex 92px (header + 28). x = ½ − 0.44·cos(πu) (a quarter-ellipse each side), u from sunrise/sunset (moon: rise/set from `suncalc.getMoonTimes` run on the surrounding UTC days, so it doesn't depend on the visitor's zone); height = alt / (the pass's max) × sin(max) / sin(ALT_REF), ALT_REF = 88.5° (Sylhet's June-solstice noon). December's arc reaches 66% of June's. Discs clamped to [8%, 92%]. The dotted arc is the sampled real path (it matches the disc exactly). **Mobile deviation:** the hero fills the bottom of the stage across the whole width, so the horizon sits 20px above the hero block (the sun sets behind the hero, never on its text).
92. **Sun rendering and cloud.** Sprites (disc with a hot centre and limb darkening to 82%, three blooms, 24-ray corona, a crepuscular wedge) rebuilt only when the colour moves; a frame is ~6 `drawImage`s. Occlusion = cloud field opacity × (1 + 0.6 rainDark) + 3 × max(0, cover − 0.85), clamped: disc × (1 − 0.85c), bloom radius × (1 + 0.6c), bloom alpha × (1 − 0.75c). Rain lowers the cloud threshold by 0.3 × rainDark in the shader and its CPU mirror (a rain deck has no gaps; review round 3 found the sun shining through one). Behind the column scrim and the hero text the sun is drawn at `SUN_UNDER_TEXT` (0.08, smooth over 0.5–2 radii); the guard counts the disc there, and 0.2 for the bloom next to the hero.
93. **Cloud motion.** Drift is integrated on the CPU (`uDrift`), so a wind change never jumps the field (v1 multiplied wind by elapsed time). Minimum 5 px/s desktop / 3 px/s mobile, real wind adds (max(min, 0.6 × km/h)); at least 60% of the minimum sideways so a north/south wind still reads. **Deviation:** the "third fbm dimension" is the warp fields' inputs moving in two directions at 0.015/s: shape changes without extra texture fetches (the GPU budget).
94. **Time travel.** `preview` is minutes past today's Dhaka midnight, any real number (> 1440 = tomorrow), so drags and the time-lapse cross midnight. The strip is one `role="slider"` element (the whole strip is the hit area, 44px on mobile); keys hold the preview while focused, Escape or blur eases back (snapping back after every key would make it unusable). The time-lapse is armed only with `?teaser` in test builds (it would wander into unrelated tests). The hint is `--on-sky`, not `--graphite` (it sits on open sky). While scrubbing, "preview HH:MM" is laid over the clock and place slot rather than replacing it, so the line doesn't move (CLS 0).
95. **Bundle budget broken (logged, not hidden).** Sky JS (esbuild, minified, gzip, excl. suncalc/React): lazy renderer chunk **22.6 kB** (v1 8.8; budget was 9), eager controller + label + strip + stage **12.9 kB** (v1 7.9). The landscape (silhouette path data, world builder, strips), sun sprites, CPU cloud mirror, night and slow life are ~14 kB of it. Lighthouse is unaffected (the renderer loads after idle: 98–100, TBT 40–180 ms). Cutting it means dropping features from the brief; CLAUDE.md now states the new budget.
96. **Landscape z-order.** The band (z −2, after the particles) sits *under* the column scrim: text over it is protected the same way as over the sky, and the sweep asserts `--graphite` ≥ 4.5 / `--text` ≥ 7 for every layer colour, the river, the brightest rim and the city glow under the lower scrim stops (worst 4.50:1). The cost: the landscape is darker inside the column. 120px of transparent headroom above the band holds the take-off climb.
97. **Landmark placement.** On desktop, sections are close in scroll terms, so L3 anchors are only ~150px apart at 0.45. Landmarks are placed left to right without overlapping (the city starts after the bridge), late sections that can't reach 40% centre at the last scroll position (anchors clamped), and pages without sections still get Keane Bridge centred at the top. As briefed, a landmark is centred behind the column when its section is at 40%, so on desktop it's mostly seen passing through the gutters.
98. **Night.** Window schedules use the date's seed for the whole evening; lamps from sunset (alt < 0.5°) to sunrise; a city glow (horizon lifted toward warm grey, ≤ 0.45, only below −6°) behind the band makes night silhouettes readable (review round 1: they vanished); the sweep includes it.
99. **Mobile.** Compact hero (56px portrait beside the name). Fixed layers are `100lvh`, `view.vh` is read from the gradient layer, and the layout key ignores URL-bar resizes, so iOS's collapsing toolbar never moves or redraws the sky; the landscape follows `visualViewport`'s bottom. Stars ≥ 1 per 2,200 px² of open sky, × 1.25, alpha ≥ 0.35. Stars and rain behind the hero text are dimmed (they read as dots in the copy).
100. **Loop rates.** 24 fps idle, display rate while raining, scrolling, scrubbing, taking off or while the rickshaw rides (coarse pointers 20 / 30). Measured scrolling at 1440×900: 60.0 fps, worst frame gap 16.8 ms, no main-thread task over 50 ms (longest 23 ms).

## Sylhet Sky v3 (review of 25 Nov 22:17; 2026-11-26)

101. **Explicit, enforced bundle budgets** replace "9 kB": up-front sky JS ≤ 13 kB gzip (the first-paint takeover, the clock, the label, the strip and the stage), idle-loaded renderer ≤ 26 kB gzip, both excluding suncalc. Reason: v2's features (landscape, sun sprites, cloud mirror, night and slow life) don't fit 9 kB without cutting the brief, and the idle part doesn't touch first paint (Lighthouse 98–100). `scripts/check-bundle.ts` (`pnpm check:bundle`, node:vm + node:zlib, no new dependency) evaluates each Turbopack chunk in a sandbox to recover its modules, seeds sky entries from the client reference manifests (`src/components/sky/*`), walks `e.r()/e.i()` edges, drops anything a non-sky client entry also reaches, and takes the renderer from the react-loadable manifest. Sizes are gzip -9 of the concatenated module sources. At v3: up-front **12.0 kB**, renderer **21.8 kB**. The backing module lives in the idle chunk (it loads with the renderer); until then every loose element wears the CSS default halo at 0.5.
102. **Per-element backing replaces the column and text scrims** (`src/lib/sky/backing.ts`, runner `src/components/sky/backing-runner.ts`). Deviations from the brief, each measured: (a) **the chip is a pseudo-element** (`::before`, inset −2px −8px) rather than inline-block padding, so switching modes never moves text (CLS 0); (b) **the chip's alpha is solved** from 0.62 up to 0.97: at dusk near the horizon, graphite over the amber sky needs ~0.8 ink, and over the sun disc more (accessibility wins); (c) **the pixel gate's background is the glyphs' surround** (non-glyph pixels 1.5–6 CSS px from a glyph, 90th percentile), not the whole box: over the whole box the halo can never count (k ≤ 0.05 at a = 1), because most of a line box is sky no reader compares the glyphs against; (d) **anti-aliasing**: at DPR 1, 12–14px glyphs never reach their nominal colour (--graphite renders ~15% toward the background), so the model judges them by the rendered colour (`aaMix`); (e) **the halo is weak**: calibrated (`scripts/probe/halo-calibrate.mts`, four flat skies, 1440@1 and 375@2), the brief's 1/6/16px halo at a = 1 is worth only 0.03–0.07 ink, so it covers small deficits and most daytime graphite gets a chip. The curve is stored as measured, not tuned up. The shot for the gate is the box grown by the chip's footprint so an icon's surround is in it.
103. **Loose text on every page.** Removing the column scrim also uncovers `/chat`, `/lifts`, `/work/*`, `/privacy` and 404, so their headings, paragraphs, tables, reply text and links carry `data-on-sky` too (paragraphs and tables that need it get a chip-sized panel). The chat suggestion chips became glass (they were transparent pills). A mixed-colour element is judged by its dimmest text colour.
104. **Nothing dims the sun or moon behind text** any more (`SUN_UNDER_TEXT`, the moon's column dimming and the shader's column damping are gone). Only cloud and altitude change them; the backing model counts their disc and blooms. This is also what removed the mobile sun dimming (fix 4).
105. **Gutter anchoring keeps the parallax.** Each landmark reaches its gutter centre at its anchor, but L3 moves 0.45 px per scrolled px, so between anchors landmarks still travel: a right-gutter landmark drifts back across the column after its section (at the closer on 1440×900 Keane Bridge sits mid-width below the closer card, not behind it). Removing that would mean changing the parallax factors, which the brief keeps. In gutter mode the clock tower stands at the gutter centre and the bridge reaches left from it (its spans run on under the column); the city is a cluster per section (bench, receipts) instead of one long block.
106. **Scene mode (< 1100px, home).** Canvases are created by the renderer inside `[data-sky-scene]` slots (server-rendered, fixed heights, so no layout shift): the stage's horizon (band height, bottom 24px faded so the ground doesn't stop on a hard line) and a 200px closing band after the closer. The stage scene walks `vw × (how far the stage has scrolled away)`; the closing band walks ±0.3 vw as it crosses the viewport. The arc's horizon is 40% down the stage scene (the foot of the far hills); the hero's bottom sits at the far hills' tops (`padding-bottom: 0.8 × band`). Pages without a stage keep the fixed band, Keane Bridge centred ("centre" mode). The mobile strip is 260px wide (not full width) so the low sun keeps open sky right of the hero.
107. **City glow's horizon** is the foot of the far hills (band unit 50), not the river bank: the bank is hidden behind the town, so a glow anchored there never reached the silhouettes' tops. Below that line it's level down to the bank. Alpha, colour, cloud and 01:00 dimming as briefed (0.16 · (1 + 0.8 cover), × 0.6 after 01:00, ramped from 22:00 with the windows, back by 06:00).
108. **Label aria-label "politely"** = updated at most once a minute (its first value once the weather has answered), not an aria-live region: a live region announcing the clock every minute is noise. The place appears only once the weather has answered, so arriving weather never pushes it along the line.

## Sylhet Sky v5.1 (production review of 26 Nov 03:33; 2026-11-26)

109. **Status line: one line, always (replaces #10's "2 lines under 640px").** `statusLinesShort` in `src/content.ts` (schema-checked: one per line, in the same order) is what phones show below 640px; from 640px up the full lines stay. `StatusLine` renders both variants and unlayered CSS in globals.css shows one (`max-sm:` utilities can't: unlayered rules beat layered ones), so there's no choice to make after hydration and no flash. The element has a fixed height of one line (24px / 28px) and its text is `white-space: nowrap; overflow: hidden; text-overflow: ellipsis` inside a flex item with `min-width: 0`. A line that can't fit is truncated with an ellipsis rather than wrapped: at 375px none of the 7 short lines is (widest 194.6px of ~305px). The truncation sits on an inner span so the element's `overflow` stays visible and its backing chip keeps its 1px × 6px overhang and blur.

110. **The 22° moon halo ring is deleted, although the v5.1 brief said "verified fixed, change nothing unless it fails".** The stated check (`wx=clear`) passed, but only because that override pins humidity to 60%; `drawHalo` and its `humidity > 85` trigger were still in the code and the ring was still drawn on real humid nights, which is what the production review saw (evidence: `.shots/v5.1/T2/sheet-moon-humid-before.png`, 92% humidity). A check that can't reach the bug's condition isn't a pass, so the task's own goal ("remove the moon halo ring") was completed. The moon's soft radial glow (the atmosphere shader) is unchanged. A unit test now fails if anything strokes a circle around the moon or `drawHalo` returns.

111. **The postcard stage (phones below 640px only).** Top to bottom: the header (it overlays the stage), the text block 24px under it, open sky, the 200px scene at the bottom. The stage is `max(600px, 100svh − 40px)` and "Shipped" follows 32px after it, so exactly 8px of "Shipped" peeks in, the bottom of the brief's 8–40px. Choices the brief left open: (a) "hills top" = the tallest far hill over a phone's width in the scene, 28.9 band units (57.8px below the scene's top at 200px), kept true of `ridgeL1` by a unit test. The arc ends 8px above it at 8% and 92% of the width; the arc itself now spans 8–92% on phones (it was 6–94% with the discs clamped); its apex is 28px under the measured text block, so the sun and moon can't reach the text. `arc.ts` must not import `world.ts` (it would pull the silhouettes into the up-front sky bundle), hence the mirrored constant. (b) "1.6× its current mobile size" is read on screen: the old 150px band drew the bridge at 1.5 px per unit, so the scale is 1.6 × 150 / H = 1.2 in a 200px scene. The bridge is then 460.8px wide including its ramps on a 375px screen and they run off both edges; the five spans read at a glance. (c) Only what the brief names is hidden in the phone's stage scene: the clock tower, palms and the rickshaw. The shade trees, riverside trees and houses, lamp posts, bamboo and low walls stay. Tablets (640–1099px) keep the bridge, the clock tower and everything else.

112. **Night landscape (T4).** (a) Tea rows: by day unchanged (the tea green, +0.06 L over the hill); at night the hill's colour at +0.03 L with the hill's own chroma, blended by the light between 0° and −6°. The rows kept their green on a hill darkened to 0.55, which read as glowing lines. (b) Moonlight rim: it existed (text colour mixed in OKLab, tea mounds and nearer layers only). Now `MOON_RIM` #C9D4E8 composited at 0.3 × illumination over the layer, brightest toward the moon, and on the far hills too so the skyline itself reads. Two factors the brief doesn't name are kept because they only remove a rim that would be a lie: it fades in daylight (a daytime moon) and under cloud (a hidden moon). (c) City glow: already #E8A15A at 0.16, fading over 14% of the viewport height, behind every layer, and drawn by the same code for the fixed band and the phone scenes (measured on the phone). Its v3 dimming to × 0.6 between 01:00 and 05:00 stays (#107), so at 03:30 it is about 0.10 at the horizon; the rim carries the outlines there.

113. **The plane (T5).** (a) Its lights used to exist only during a take-off, as 1.6px squares with no glow. Now from sunset to sunrise and in every state, over the silhouette: a 3px red beacon in a soft glow (on 0.15 s every second), a 3px white strobe in a larger glow (two flashes, 0.06 s each, every 1.2 s), the landing light on the runway while it taxis and rolls (0.25), and a 1px rim of the city glow (#E8A15A) at 0.5 along the top. "10px glow" and "14px glow" are read as the glow's radius: a 3px dot in a 10px *diameter* glow is not clearly visible at 1×. Sizes are screen px, so they don't shrink as the plane flies away. A still frame (reduced motion) shows both lights steady. (b) 90px on phones, 100px above (was 70 / 90). (c) The arrival in the fixed band: at least half the airport's width on screen and the page within 400px of its bottom, re-armed under a tenth visible (`bandArrival`). The old "within 60px of its gutter target" could not be shown to fail: its e2e test passed before the change. The scene-mode trigger is untouched.

114. **The footer ends above the landscape band (T6).** From 1100px up (the fixed band) the footer has a bottom margin of `--band-h`, so at max scroll its bottom edge is the band's top and its own 32px padding is clear sky under its text. A margin on the footer rather than padding on the page: `body` padding would also lift `/chat`'s composer above the band, and the brief names the footer. The chat dock button still sits over the band (not in the brief).

115. **The closing scene (T7).** 220px, the footer 16px under it. The "extra spacing" was a 48px margin above the scene and the footer's 64px margin below it; both go. The scene's own top was the rest of the emptiness: the world is laid out from the bank at 70% of the band, so its top 30-odd units are sky above the far hills (73px in a 220px scene on a phone). The scene now starts 48px higher, under the bottom of the closer card (it is z −1), so the hills begin about 15px under the card. It applies to tablets too (the scene exists only below 1100px). Pre-render: the brief's observer (`rootMargin: "150% 0px"`) keeps the scene drawn while it is within 1.5 viewport heights. It cannot cover a jump from the top of a long page, which is what "200 ms after a jump" tests, so each scene is also drawn once on the first frame, which sets it fading in long before anyone reaches it.

116. **Three fixes the full Playwright run asked for (one is outside the brief).** (a) The chip of an element that is only an icon is `inset: -3px -8px` instead of `-1px -6px`: a solid icon reaches its box's corners, the chip's 5px radius then leaves sky 3–6px from the glyph, and the pixel gate measures that sky. The gate is left as it is; the rendering changed. (b) "Book 30 min" flies a plane that is still fading in at the gate (it finishes fading in as it taxis); an arrival still waits for the plane to be fully there. Before, a hover in the first 600 ms was dropped, which is what the flaky test hit. (c) **Outside the brief:** the label's place went by the compressed anchor scroll, so with sections closer than 0.6 viewport heights it named the next section's landmark. It now goes by where each section's top meets the 40% line, as `nearestPlace` always said it did. Only the label changed; where the landmarks stand did not. Kept as its own commit so it can be reverted on its own.

117. **The first-paint fallback (T8).** A server component (`src/components/sky/SkyFallback.tsx`) renders, with the page, what the slow phone used to wait seconds for: stars, and the landscape as inline SVG built from the canvas's own world and path data, so nothing moves when the canvas takes over (measured: skyline offset 0 px median, max 1). The renderer marks `html[data-sky-fallback-done]` on its first frame; the fallback fades over 400 ms and is removed 500 ms after. Choices the brief left open: (a) **Stars** are one element with about 60 box-shadow dots from a fixed seed. They show when the first-paint script finds the sun below −6°, and also on a page without JavaScript, where the first-paint script cannot run and the sky is the initial night one. The canvas has its own, different stars: at night the hand-over is a 400 ms cross-fade of the star field, not a still frame. (b) **Colours** are CSS variables mixed toward `--sky-horizon` as `landscape/colors.ts` mixes them, with each layer's lightness following `html[data-sky]`; the relative colours use the rectangular form `oklab(from … l a b)`, because Chrome resolves the hue of `oklch(from …)` to `none` on the palette's near-black layers. (c) **The desktop band** carries the first landmark set on the right gutter's centre and the fillers that stand at the same place on every viewport (shade trees; palms, bamboo, lamp posts, low walls and the parked rickshaw up to 1000 units, before where the canvas may clear the near layer for the airport). The riverside trees and houses are left out: the canvas skips them around the landmarks, whose places depend on the viewport and the page, so the server cannot know them. They arrive with the canvas. The renderer hides the fallback's landmarks if its solver puts the clock tower somewhere else. (d) **Tablets (640–1099px) get no landscape fallback**: their stage scene is laid out from the viewport's width (the bridge and the tower reach their anchors), which the server does not have. They keep the gradient and the stars. (e) **A rule with a combinator was in the way.** The band fallback is `position: fixed`, so it can stand anywhere; it first stood between the stage and the first section, which silently switched off the phones' `main > .sky-stage + .section` until the fallback was removed. It now comes before the stage, and the first-paint test checks that the section keeps its place.

118. **The sky overrides in production (T9).** `?sky=` and `?wx=` are honoured in a production build only when it was built with `NEXT_PUBLIC_SKY_DEBUG=1` or the URL also has `preview=1` (that exact value). While one is honoured the page carries a small fixed mono badge, "preview 16:45", at the bottom left. Choices the brief left open: (a) **The badge is one attribute on `<html>`** (`data-sky-preview`), drawn by CSS. The first-paint script sets it before hydration and `SkyController` keeps it after, so the badge and the override always switch together. For the same reason the first-paint script honours a `preview=1` sky too (it costs 240 B more than the old production script, 1404 B against the 1.5 kB budget): otherwise the real sky would paint first and jump to the preview at hydration. (b) **Its time is the time the sky is drawn for**: it follows a drag of the sun, like the label; with only `?wx=` it is the current time. (c) **The text is `ui.sky.preview`** ("preview {time}"), the scrub label's string, passed to the script and the controller from the content. (d) **The test build** (`NEXT_PUBLIC_E2E=1`) keeps applying overrides without the key and never shows the badge: its pages are compared with and without overrides (the pixel gate, the evidence shots). (e) `preview=1` opens the sky and weather overrides with their companions (`wind`, `from`, `cloud`) only. The other debug switches (`bolt`, `life`, the timing logs) stay behind the build flag. (f) The first-visit time-lapse stays off while a time override is honoured, as it did with `?sky=` in debug builds.

119. **The backing of large text and of the hero's text (T10).** (a) *Large text* (a computed font size of 24px or more, or 18.66px or more at weight 700 or more: WCAG 1.4.3) is held to 3:1 instead of the 7:1 of `--text` and the 4.8:1 of secondary text. The model aims at 3.2:1, which keeps the same margin over the gate as 4.8 does for 4.5. (b) *The pixel gate asks the same*: 3:1 of large text, 4.5:1 of everything else. Left at 4.5 for all, it would have failed the heading exactly where the module now lets it stand at 3:1. Its result did not move: the worst measurement is 4.82:1 at 375 and 4.75:1 at 1440, as before. (c) *The hero's text* (the name, the status line, the one-liner, the label: `data-on-sky` ids in `backing-runner.ts`) takes a halo up to alpha 0.9 before a chip, and while a scrub, a drag or the time-lapse runs it never gets a chip: the strongest halo instead, so no box pops in or out of the animation. A chip that is already showing when a scrub starts still leaves then: it fades over its 600 ms. (d) *Chips have no border.* They had none since v4; a test now holds the CSS to it. (e) On a phone the four read without any backing at every hour that was tried (nine states, at rest and while dragging): T3 put the text block at the top of the stage, where the sky is dark. The rules are there for the day the layout or the sky changes. No heading measured near 3:1: at either size the gate's worst five are all small labels above 4.75:1.

120. **A release build carries no e2e hooks and no debug-only code (found by the final `pnpm check:bundle`).** After T1–T10 the idle renderer was 26.6 kB gzip against its 26 kB budget (#101). The new features were only part of it: `TEST` and `SKY_DEBUG` compare `process.env.NEXT_PUBLIC_E2E` and `NEXT_PUBLIC_SKY_DEBUG` with "1", and where a variable is not set at build time Next leaves a runtime lookup (`"1"===process.env.NEXT_PUBLIC_E2E`), which the minifier cannot fold. Every release bundle shipped `window.__sky` with its hooks, the backing report, `?bolt` and `?life`, the GPU timer and `?skyscale`. (a) `next.config.ts` `env` gives both variables the build's value, or `""`, so the comparison folds. (b) What `SKY_DEBUG` guards in `SkyRenderer.tsx` and `atmosphere.ts` now sits behind a constant of its own module: the minifier works per module, so an imported constant or a function parameter is never folded. A test holds the three definitions identical. (c) `check:bundle` fails if `__sky` is in a release bundle. Result: up-front 10.6 kB (budget 13), renderer 25.6 kB, 25,554 B (budget 26,000). The budget stands. The test build is as before: there both variables are "1".

## Weather v6: clouds, rain, lightning, fog (2026-11-26)

Each entry is a place the work departs from the brief or from v5.1, with what was measured. Tasks W1–W7 in order; the evidence is in `.shots/v6/<task>/` and the log in docs/PROGRESS.md.

121. **Cloud sheets are read in log depth, not on the brief's flat plane.** The distance is as briefed (`planeZ = h / max(v, 0.02)`, heights 9 / 4 / 1.6, focal 0.9·W, haze over the last 4% above the horizon). The depth along the view is `s = h·k·ln(z / h)` with `k = cloudHz / (0.9·vw)` (`clouds.ts` `planePoint`). On a flat plane a cloud's height on screen falls as v² and its width only as v, so above about 20° every distant cloud is a line six times wider than it is tall: the first build drew lozenges and scratches. In log depth one pixel spans the same noise along both axes (unit test), so a cloud keeps its proportions at every distance.
122. **Worley is a texture, and the puff's normal comes with it.** F1 / F2 is a precomputed tiling 256² texture (`clouds.ts` `cellData`): one filtered fetch instead of nine hashes, on the GPU and in the CPU mirror. Its G and B hold the vector to the cell's centre, so F1 is its length and the puff's Lambert normal is its direction plus the first octave's slope (two more samples). The brief's normal from three density samples costs three times that, which the 2 ms budget doesn't pay for. MID is a low-frequency patch mask × the cell domes, not a literal 60/40 fbm blend: that read as specks at 1440×900. Octaves: LOW 4 (brief 5: the fifth is under 2 px everywhere but overhead), HIGH 3 (brief 4), SCUD 2. An octave whose wavelength is under about two pixels of the footprint is not sampled (`lod`).
123. **The clouds' horizon is the far hills' skyline**, not the viewport bottom: with the fixed band (from 1100px) the land covers the bottom of the viewport, so `cloudHz = vh − 0.66 × bandHeight`, and v runs 0…1 over the sky that is actually open. At the viewport bottom only v 0.82…1 was ever visible, which is no perspective at all. In scene mode it is the visible ground.
124. **Coverage is a quantile, and its soft edge is centred on it.** The density a coverage means is solved on the CPU from 1,024 samples of the sheet's own noise (`cloud-field.ts` `threshold`). Each sheet's edge (0.045 of density, a stratus deck 0.18, cirrus 0.25) starts half an edge under that density. Starting it at the density took 7 points off a 45% partly sky (measured 38%): the edge is half the noise's spread. `sky-clouds.test.ts` holds a 45% sky at 0.40–0.50 and a 98% deck above 0.95, averaged over where the wind has left the sheet.
125. **A stratus deck is thick everywhere.** Overcast and drizzle at LOW 0.98 are not a cumulus field with holes. Their thin patches keep 0.45 of the density and at least 0.86 opacity (`STRATUS`), so a thin patch is a little brighter (more light comes through it) and soft-edged. As plain LOW they were sharp holes rimmed with the Beer–Lambert bright edge, which read as torn paper (zoomed: the first overcast shot, since re-taken).
126. **Cloud light follows the sun after sunset (`uTwilight`).** The brief's cloud colours are daylight's. Unmodulated, clouds at 17:45 (sun near −5°) were 5–13× brighter than the dark sky (measured p50 Y 0.036 against a sky of 0.007; 2.7× at 11:00), pale grey-blue on navy, where v5.1's clouds were tinted from the sky and went dark with it. From 2° above the horizon to 6° under, the daylight fades out of the cloud to the sky's own light (horizon colour × 1.2 on its lit side, mid colour × 0.6 on its shaded side), and golden hour ends with it. The 16:45 evidence (sun at +3.5°) is unchanged.
127. **The backing model's cloud is re-mirrored; `decide()` is untouched.** `skyAt`'s cloud estimate (`backing.ts` `cloudLit`, `cloudLight`, `cloudOver`) now follows the shader: the lit colour with the twilight fade of #126, lit at most by the light's strength × (Lambert + the phase 45° from the light; nearer than that is the sun's or the moon's own neighbourhood), through the LOW sheet's thickness. The first mirror let every cloud be fully lit through the thinnest sheet: at night it estimated Y 0.19 where the sky measures 0.035 (47× the base model's), picked a chip behind 97% of the sweep and ran the sweep into its own timeout. Now the worst of the sweep is 4.72:1 and it takes 20 s (14 s on the base branch; timeout raised to 60 s). It still picks 614k chips against the base's 269k, and those are real: v6's cloud tops are brighter than the deep-blue daytime sky where v5.1's were darker than it, so light text over them needs backing. Two test examples are re-stated for the new sky (a moonlit cloud with the moon up; a cloudless night).
128. **The sun under a deck.** `sunDiscAlpha = exp(−1.8·τ)` as briefed, τ from the CPU field (LOW + MID at the disc), and the deck conditions cap it at 0. The diffuse patch is `0.12·exp(−τ/3)` over a 22% vw radius. With the brief's `exp(−τ)` it is 1.2% of 0.12 under the overcast deck (τ ≈ 2.3) and measured as nothing: rgb(72,80,93) at the sun against rgb(71,78,91) beside it.
129. **A cloud's speed is 0.0014 scene units per km/h**, not the brief's 0.035. At 0.035 a LOW cloud in the upper third of 1440×900 travels about 3,000 px in 10 s against the brief's own 60–120 px. At 0.0014 it travels 65–106 px (unit test, and measured on screen in W2: docs/PROGRESS.md).
130. **Debug hooks.** `?sheet=low|mid|high|scud` isolates one sheet (GPU attribution). `window.__sky` exists in dev as well as test builds (`TEST = SKY_DEBUG`); the evidence script reads the sun's τ from it. Neither is in a production build.
131. **Removed.** The phone's cirrus floor (`uCirrus`: HIGH is a sheet now). `model.ts` `driftVector` / `MIN_DRIFT` and their test: dead since the sheets drift on their planes (#93's screen-space drift is replaced in W2).
132. **A sheet's drift is never wrapped.** The first build wrapped each sheet's offset to "the noise period" (256 units) to keep it small. Only the first octave is periodic there: the rotated octaves (R turns 36.9°), the warp field (half frequency) and the Worley cells (102.4 units) are not, so every wrap would have jumped the whole cloud field: after 40 hours at 15 km/h, one hour at 40 km/h. The offsets are integrated as doubles and sent as they are. A float32 places the fastest sheet (SCUD at 40 km/h) to a texel for a day of continuous play, and LOW, MID and HIGH for days (unit test).
133. **The idle renderer's bundle budget is raised, 26 → 31 kB gzip, and the gate stays enforced.** The brief's W1 alone measures 30.1 kB against a budget the base branch already exceeded (26.1 kB): the shader's GLSL went from 1.4 to 2.9 kB gzip, and the cloud model, its CPU mirror (the quantile solver, the 64×36 grid) and the wiring are the rest. It does not fit 26 kB without dropping briefed features (a sheet, the Worley billow, or the mirror that the sun's occlusion and the backing read). The up-front sky JS is unchanged at 10.7 kB of 13.0, so first paint and Lighthouse are untouched; the cost is 4 kB on a chunk that loads when the browser is idle. **Open for veto:** to hold 26 kB instead, say which to cut. Each later task that outgrows 31 kB raises it again by the smallest amount and logs it here.
134. **The pixel-contrast gate is not green, in W1 and on the base branch, and neither failure is left hidden or patched over.** `tests/e2e/sky-backing.spec.ts` on a W1 test build fails 6 rows. (a) Five are the desktop footer icons (`footer-linkedin`, `footer-github`) at the "closer" scroll, 2.29–4.11:1: the same five fail on cd5feaf, so T6 ("the footer ends above the landscape band") put them over open sky without the gate being re-run. The gate takes an icon's filled body as its glyph and measures the sky outside the icon's chip (inset 1px top and bottom) as the glyph's surround; on the chip the icon is about 5.9:1. (b) One is the phone's `receipts-note` at "closer" (3.23:1 in the gate's run, 5.07:1 re-run): its chip's interior is 5.2:1, and the gate caught the chip's antialiased top edge blended with a v6 cumulus top beside it. Both are the gate sampling a chip's edge or what is outside it, which never mattered while nothing bright sat there. The fix for either is in the backing's CSS or the gate, which this brief says not to touch, so both are reported instead (docs/PROGRESS.md) for a decision.
135. **A north wind makes the clouds recede, although the brief's W2 evidence says "wind 40 from 0° (north): clouds visibly come toward the viewer".** The viewer faces south (the codebase's own convention: `windVector`, the windsock), so a north wind blows from behind them toward the horizon: the clouds sink and get smaller. From 180° (a south wind) they come on. Evidence was taken for both. The first build had it the brief's way by accident, a sign error in `planeWind`'s depth term that the brief's evidence frames exposed (0 s and 10 s: the clouds rose), and the unit test had encoded the same assumption.
136. **Evolution is a drifting warp field, not a third noise dimension.** A 3D noise is two texture fetches and a mix per sample, which doubles the cloud pass. LOW's two warp fields already move (v3's #93): 0.02/s as briefed. HIGH's cirrus gets one warp of its own (one more fetch): 0.008/s. MID and SCUD only drift. Evolution wraps at 2,560 units, a whole number of noise lattices on every warp input, so it never jumps (36 hours of LOW at a time).
137. **W2's calibration.** 0.0014 scene units per km/h (revises #129's 0.0011, under which the bottom of the upper third moved 51 px): 65–106 px in 10 s by the unit test, 100 px measured on screen in the upper third at 15 km/h. The gust averages 0.93–1.07 over any 10 s, so the measurement is stable within that.
138. **Rain: slant and depths.** θ = atan((km/h ÷ 3.6) ÷ 7.5), at most 35°, signed by the east–west wind (`src/lib/sky/rain.ts` `rainSlant`): a west wind leans the streaks toward screen-left, which is east. (Revised in #163: the sign only, not a projected size.) The three depths are one pool, and a streak's depth follows the count (50 / 35 / 15), so the near streaks are there at any density. They are drawn per depth and per alpha half: 12 strokes at most, whatever the count.
139. **Splashes are drawn from the clock, on the water.** No state: each mark comes from its birth tick (1/12 s) and its index, a ring 1.5 → 5 px over 0.3 s, at 30 (rain) and 70 (heavy rain and thunder) a second per 1,000 px of width. None in a drizzle, none in a still frame (reduced motion), none on a phone whose mean frame time is over 1/30 s. They are in the landscape layer, above the ground: the particle layer is behind it.
140. **Rain in the lamps' light**: five short streaks above each lamp head at night, in `WINDOW_LIT` (the brief's #FFD9A0), at 0.5 × the lamps' strength.
141. **The lights follow the sky, not the clock.** Lamps and windows come on when the mid sky's relative luminance is under 0.04 and go off above 0.048 (`LAMPS_AT`). On a clear sky that is the sun at about −1.5° and +0.5°, as before; under a storm at noon the sky is 0.033, as dark as a clear sunset, and they are on in the afternoon (`heavy-rain-1300-lights-1440x900.png`).
142. **Heavy rain's atmosphere.** The far hills fade 60% and the tea hills 35% into the sky's colour (`landscape.ts` `VEIL`; in over the last fifth of the rain's darkening, so only heavy rain and thunder have it). The whole sky, this layer's clouds and curtains and the CSS gradient behind them, darkens 10%. The curtains are a vertically stretched noise drifting with the wind at 0.3 × the darkening, in the atmosphere layer: behind the landscape, where over its dark silhouettes a dark curtain would be invisible anyway.
143. **Idle bundle budget 31 → 32 kB gzip.** W3 measures 31.1 kB (#133).
144. **What counts as a flash, and the photosafety rule.** The brief's stepped leader, return stroke and up to two re-strokes are four changes of brightness in half a second. Counted are the bright ones (the return stroke, the re-strokes, a sheet flash's pulses): at most three in a strike, all within 400 ms of its beginning, and no two strikes begin within 1.4 s. So any one second holds at most three bright pulses (WCAG 2.3.1). The stepped leader is a thin line at 0.35 and is not counted. `sky-lightning.test.ts` runs 10,000 simulated seconds in each of three storm states: the peak is ≤ 3 in every second, and a natural minute on screen counted 6 bolts and 13 sheet flashes (4–10 and 8–16 asked).
145. **A strike that falls due inside another's second waits for it.** Its due time is computed before the strikes before it have begun. It is tried again every frame until the second has passed, and its next is dated from when it does begin. The first build held it in a slot and dated its next from the stale time: bolts came in pairs 1.4 s apart, 12 in a minute.
146. **A bolt starts below what is written in its column.** Placement rejects `[data-on-sky]` and card rects (`.card`, `.glass`) with a margin of 12% of the bolt's height (how far a channel wanders), six tries, else a sheet flash. On a phone the hero spans the width, so no column is clear: a bolt with 70 px of sky or more below the text starts under it, and without that it is a sheet flash. At the top of 1440×900 about a quarter of the width is clear beside the hero and the cards, so about one natural bolt in five becomes a sheet flash. The debug hook's strike gets sixty tries, so evidence can rely on it.
147. **Where each part is drawn.** The bolt is in the particle layer, in front of the clouds and behind the landscape, so it strikes to the horizon behind the hills: three passes (#9FB4FF at 10 px and 0.22, #C9D6FF at 4 px and 0.6, #F5F8FF at 1.6 px), the branches 0.55 as wide and 0.7 as bright, its paths built once per strike. The landscape's rim (#DDE6FF at 0.6): a layer's strip minus itself a pixel lower is its top edge; it is tinted and drawn back over the layer, only while a bolt is up. The bolt's light on the water is a broken column under it in the slow life. The scene lifts are one expression at the end of the shader, +5% L for a bolt and +25% L over a soft disc of 18–35% of the width for a sheet flash, the gradient behind included. v5.1's lift of the cloud layer alone (+12% L) is gone.
148. **Timing.** The first bolt is 1.2–2.5 s after the first frame, again within 1.5 s of the stage (the top half of the viewport) coming back, at most once in 20 s; the first sheet flash is never at the first frame, and never before the first bolt's second has passed. Under heavy rain without thunder there is no bolt and a sheet flash every 25 s.
149. **Debug hooks** (dev and test builds): `window.__sky.strike("cg" | "ic")`, at once and past the guard; `window.__sky.lightningLog`, the last 20 with where each bolt fell; `window.__sky.lightningCount`. Under reduced motion the hook does nothing and nothing is scheduled or drawn. The old `lightningEnvelope` (a double pulse every 18–45 s with nothing to see) and its test are gone; `?bolt=1` still forces bolts for the GPU probes.
150. **The GPU gate measures the steady state, and the first steady-state measurement failed.** W1–W3 read the timer's first four lines after load, which span the weather's 4 s ease-in. Six seconds in, partly cloudy at 1920×1080 DPR 2 measured 2.17 ms median (over 2.0), overcast 1.87. The gate script now waits 6 s and takes six samples. The timer is also noisy on a shared GPU (single samples from 0.84 to 2.79 ms for one state while the desktop was busy): so numbers are read as a minimum, a median and a maximum, and remedies are judged on interleaved runs.
151. **Remedies, in the brief's order.** Octaves first: LOW 4 → 3 and HIGH 3 → 2 (MID and SCUD were already at two fetches and two octaves). The backing scale is already at the brief's minimum of 0.4, so there was nothing to take there; the high cloud layer's resolution was not needed. With three sheets isolated and interleaved the cost is additive: base 0.96 ms, LOW +0.66, MID +0.33, HIGH +0.25. Also taken: the logarithm of the depth once a pixel instead of once per sheet, and one slope sample for LOW's normal instead of two (across, the Worley cell carries the side-shade). After the remedies, on a quiet machine: partly 1.79 ms median (min 1.71), overcast 1.66, thunder at dusk 1.83 (max 1.98), clear 0.98. On a loaded desktop the same code reads partly 1.96–2.17 and thunder at dusk 1.71–2.18. At dusk every sheet reads about a third slower than at noon, the base shader with no sheets included (0.99 → 1.30 ms): the page's night canvases (window and lamp lights) share the GPU with the pass, and the timer reads the sharing. That is not the atmosphere's own cost and the brief's remedies cannot reach it (HIGH is not drawn in a storm). The final gate passes on the median in all 18 states with no margin in partly and overcast; its three largest samples are 2.01–2.11 ms. A cheaper normal was tried and rejected: reading a cloud's slope from its density's screen-space derivative (dFdx / dFdy) instead of two more samples saved the fetches but flattened every cloud (no lit tops or shaded bases, golden hour lost its orange), and at four times the strength only added a quad-sized grain.
152. **Idle bundle budget 32 → 34 kB gzip.** W4 measures 33.3 kB (#133, #143).
153. **The storm's atmosphere (W5).** "A darker lower base band, top 35%" is read as the cloud base overhead: the top of the viewport, eased from 55% up to 20% of its height, takes half the light out of the LOW sheet's lit colour and 30% out of its shadow. A thunderstorm's rain is taken at 30 km/h or more whatever the forecast wind says, so it falls at the full 35° (`rain.ts` `slantWind`); the slant's direction still follows the wind. The dusk horizon glow is halved under thunder, in the shader and in the backing model, which also counts the darker base. The evidence "between strikes" uses a dev-only `lightning=off`.
154. **Fog with depth (W6).** The land fades toward the foggy sky at the horizon: the far hills 85%, the tea hills 60%, the town 30%, the near ground 8%. The shader's fog over the sky now rises from 55% of its colour to 85% where the land begins (it was 55% everywhere, and that only at the very bottom of the viewport, behind the landscape): the first build had a foggy land meeting a much darker sky along a hard line, and the land fading to a colour matched in the wrong space (a perceptual +7% L where the shader lifts × 1.19 in linear light). The backing model follows the shader's fog.
155. **A rayless pale sun is for fog, not haze.** From 90% fog: no corona, no crepuscular rays, a diffuse patch and a disc at most 0.6. A hazy sky (humidity and visibility give up to 75%) keeps the disc and corona it had; a unit test holds that, and caught the first build switching haze over too. Stars are hidden in fog (alpha × (1 − fog); it was × 0.8). The moon is blurred (`ctx.filter`, 2.5 px × fog) and 40% paler.
156. **Ground fog is subtle at the briefed alpha.** Three bands (30, 60 and 110 px) of a noise stretched 12:1, drifting at 2.2, 3.4 and 5 px/s (never under 2, even in calm air), denser toward the ground, each in .18–.32 of the fog's colour. Over land that the distance fade has already brought to that colour, the wisps are low in contrast: two frames 10 s apart differ by 0.25% of a pixel on average over the open land (0.11% before the noise was steepened into wisps). They read best over the river and the near ground. They are built as half-resolution strips (one period plus the viewport wide), rebuilt when the size or the fog's colour changes.
157. **Idle bundle budget 34 → 35 kB gzip.** W6 measures 34.5 kB (#133, #143, #152): the ground fog's noise and its three half-resolution strips in the landscape, and the longer shader (fog rising to 85% at the horizon, the rain curtains). The up-front sky JS is unchanged at 10.7 kB of 13.0.
158. **Fog and the rain veil stay on the land: they no longer fill the landscape's headroom.** W3's veil and W6's distance fade were drawn as a rectangle over the whole landscape canvas, its transparent headroom above the band included. So in every fog, heavy-rain and thunder state a lighter, flat band began on a straight line across the sky (1440×900 at y ≈ 610, 375×812 at y ≈ 522), found in W7's first review round. Both are now baked into each layer's strip as it is rendered, on the strip's own pixels (`source-atop`), in steps of 0.05 so a veil easing in re-renders the strips at most twenty times. Above the hills there is only the shader's sky now, where the fog already rises to 85% at the skyline (#154).
159. **The town's glow on clouds at night is an even tint, warm toward the horizon.** W1 had it inside the lit colour, × 0.35 × the cloud's downward slope: it showed only where a cloud faced the moon, so every cloudy night was near-black marbled with rust (rgb 53,37,28 beside 8,11,17; `overcast-2200-1440x900.png` before the fix). `shade()` now takes a `city` term that is added to the lit and the shaded sides alike: every underside is lit from below. It is CITY_GLOW 40% of the way to its own grey in linear light (`palette.ts` `CITY_ON_CLOUD`: the amber alone read as rust), × 0.02 under cumulus and 0.05 under a low deck, and × 1.4 at the horizon to 0.5 at the top of the viewport. The backing model counts it at its most (0.07). A crisper cloud edge was tried the same round (`clouds.ts` `EDGE` 0.045 → 0.03) and rejected: it shows the backing's 2.5 px texels on the far clouds' edges, for little gain on the near ones.
160. **No stars under a stratus deck.** Stars were dimmed by the cloud cover only (× 0.13 at 97%), and on the phone, where they are larger and never fainter than 0.35, they still read as dots through the overcast night (`overcast-2200-375x812.png`, W7's second round). The particle state takes the LOW sheet's stratus flag and stars are × (1 − deck). A unit test holds it (only the moon's fills are left).
161. **W7's matrix** (`scripts/weather-v6-shots.ts matrix`): all eight conditions at 06:30, 11:00, 16:45 and 22:00 on 2026-11-26, the four rain conditions again on 2026-07-15 at 15:00, at 375×812 and 1440×900, with a typical wind per condition; 72 shots, a contact sheet per size and larger review sheets. Thunder is shot between strikes (the dev-only `lightning=off`) so its colours are judged undisturbed, and the last cell of its row is a forced bolt. `--sheets` rebuilds the sheets from the shots on disk.
162. **`main` is merged into the branch before its pull request, and everything is measured again on that tree.** `fix/sky-v5.1` grew from T6 to T10 and was merged as PR #7 while W1–W7 were being done, so the v6 decisions are renumbered after #120 (they are #121–#161 here), and the v6 debug hooks sit behind the build-time `DEBUG` of #120. On the merged tree the pixel-contrast gate is green and one of `main`'s tests is red: T10's "the hero's text wears no chip on a phone". **T10 and v6 pull against each other.** T10 could promise no stacked boxes because v5.1's clouds were dim; a sunlit cumulus behind the hero needs a chip to be read, and the backing model gives it one. The test is left red rather than weakened, and nothing is dimmed behind the text. Open for a decision: a chip under bright cloud (T10's test restated), a softer backing than a box for the hero, or dimmer clouds on phones. The numbers on the merged tree are in docs/PROGRESS.md, "On top of `main`".
163. **PR #8 review fixes.** (a) **Rain slant: the east–west wind signs θ, it doesn't scale it.** The first cut projected the angle onto the screen (tan θ × the east–west share), which is defensible physics but fails the brief twice: 13.4° where W3 asks for about 35° (30 km/h from 200°), and vertical rain in a north or south wind, which W7 lists as a fail. A wind along the view would really show rain converging toward a vanishing point; a fixed lean reads closer to that than vertical streaks. A wind exactly from the north or south leans right. Gusts swing it ±4°. (b) **Streaks wrap sideways** at 40 px past either edge, so a 35° slant leaves no dry corner. (c) **Drizzle** has far and mid streaks only, 0.6 long and 0.6 fast; near streaks fade toward the tail (two strokes). (d) **Lightning:** no CG outside thunder (one fired on every heavy-rain load); heavy rain's sheet flashes keyed to the condition, not the eased darkening; re-strokes after a 50–90 ms dark gap from the end of the stroke before, dark in between, afterglow after the last (pulses end within 450 ms; SEPARATION 1400 still holds the 3-a-second rule, tested); a steady leader at 0.35 revealed down from the cloud; a CG lights the cloud round its top through the sheet-flash uniform at 0.8 of its brightness, radius 24% of the width. (e) **Fog:** the drift clock takes `groundFogX`'s clamped wind factor (≥ 2 px/s in calm air); each ground-fog strip has its own cache key. Bundle after: renderer 34.2 kB of 35.

## Flat clouds (replace W1/W2's noise clouds, 2026-11-27)

A browser review of PR #8 found the noise clouds read as smeared paint and marble, covered about 65% of a "partly" sky, banded near the horizon on desktop, blotched on phones, and pushed every header and hero text into a chip. Flat, paper-cut clouds replace them; the rest of v6 stays. Evidence: `.shots/flat-clouds/` (`manifest.json`), the log in docs/PROGRESS.md.

164. **Clouds are flat shapes on their own Canvas 2D layer** (`src/lib/sky/flat-clouds.ts`, `src/components/sky/flat-cloud-layer.ts`), z −3 after the atmosphere, under the particles. Three tones per cloud (BODY, a crisp CAP crescent toward the light, a flat BASE band) and a 1px moonlit RIM at night, drawn source-atop so every edge is the silhouette's own anti-aliased edge: no blur, gradient or texture. Each cloud is a sprite at min(2, DPR), placed on whole device pixels; it is drawn again when its tones or light change, when its puffs have breathed (every 0.5 s, staggered), and never in a still frame. The shader keeps fog, moon glow, horizon glow, rain curtains, the rain darkening, the storm base and the lightning lifts; the sheets, both noise textures, `cloud-field.ts` and `clouds.ts` are gone (`gust` moved to `flat-clouds.ts`).
165. **A deck is 4–6 bands, each a stack of 28–70px strips.** The brief's 4–6 bands at 28–70px cover at most 420px, about half of a 793px desktop sky against 80–92%. So each band (thick overhead, thin toward the horizon, 70 → 28 in proportion) is cut into strips 28–70px thick, 60–140% of the viewport long (on a phone at least five times their thickness, or their round ends eat the coverage), meeting end to end on a shared base, 86–100% of the band's thickness, about a third of their ends leaving a thin gap of sky. Strips never overlap: a thinned strip would show the overlap. A rain deck is closed (no gaps; ends rounded 4px) and hangs its ragged underside from its lowest strip.
166. **Coverage is solved on the rasterised model and aimed inside its band**, 35% in from each edge (partly 21.5–24.5%, 0.6+ cover 45–50%, overcast 84–88%), because the sky on screen drifts a few points either way. Puffs: a size factor, from the mean coverage over three drifts; a deck: its bands' total height (on a 160×90 grid, which counts the thin gaps; a closed rain deck on 64×36). A clear sky keeps one or two small far clouds (0–1.5%). **Short skies miss the deck bands**: the deck starts under the header (#167), so on the 1024×768 scene sky (393px) overcast reaches 77–84% and rain 86–87%; on 375×812 rain is 90–92%.
167. **Decks start under the header's text** (`deckTop` = the lowest header text box + 4px): the header's text is always over open sky. The near layer's band (45–85%) already ends below it.
168. **Text clearing is per cloud, and its factor is solved.** The brief's mask (alpha × 0.30 over the text boxes grown by 28px, 36px feather) was built and rejected after the first review: on puffs it left soft, smeared windows, and on a deck dark boxes around every text. Now a cloud within 28px of a loose text's box is drawn whole but thinner, by that box's factor, easing back over 36px as it drifts away, so its edges stay crisp. The factor is the most of the cloud the text can take without a chip (`backing.ts clearingFor`, to 0.01 on the backing model): 1 where no cloud can reach the box, about 0.1–0.5 behind the hero's light text under white cumulus, 0.3 when even no cloud leaves the text a chip (the clouds are not the cause there). A cloud is never held at 0.30 where it doesn't need to be: a whole rain deck behind the hero needs no thinning.
169. **The backing model reads the flat model**: each puff layer's band and each deck strip row (where a cloud can be, full width, because they drift), the storm's tower (its box), the lightest tone mixed toward the gradient as the layer is, at the clearing factor and the haze alpha. It is the worst case, so a decision doesn't flip as clouds pass.
170. **The header's nav links are `--on-sky`, not `--graphite`.** At 1440 DPR 1 a 14px graphite link over the bare noon zenith (#11284d, no cloud) is 4.91:1 before and 3.96:1 after the model's anti-aliasing (#45 ff.), and no halo makes up that much: every nav link wore a chip on a cloudless desktop sky, before any of this work. CLAUDE.md already defines `--on-sky` as "the hero's and header's secondary text over the open sky"; the links now use it (8.0:1 bare). Hover still goes to `--text`.
171. **"Shipped" at 16:45 is a chip from the dusk sky, not from clouds**: its background with no cloud at all is #856144 at 1440 (the horizon glow) and #665651 at 375, which `--text` at 16px can't reach 7:1 on with any halo. Left, and reported. The same holds wherever else it chips in the matrix (06:20, 17:20 and thunder on a phone, fog at both sizes): no cloud span reaches it there (on a phone it sits below the clouds' horizon; fog has no clouds).
172. **Stars are behind the clouds**: right after the stars the particle layer cuts out the cloud layer's silhouettes (destination-out), and the arc is drawn after that, so it stays on top. **The sun and the moon are occluded by the exact geometry**: a disc inside a near or mid cloud keeps 0.08, linear across its radius, a far cloud counts half, the clearing counted; bodies.ts gets it as τ = −ln(1 − 0.92 · cover) / 1.8. Drizzle joins the deck conditions (no disc, the diffuse patch).
173. **Lightning on flat clouds**: when a strike begins each visible cloud gets a lifted sprite (BODY and CAP +0.25 OKLab L, a thunder cap #8E9AC2), drawn over it at the sheet flash's strength × exp(−(d / r)² · 2.2), plus 0.32 × the bolt's (+8% L on every cloud). The ≤ 3 pulses per second rule is the scheduler's, unchanged.
174. **The cumulonimbus**: static, in a gutter on a desktop (≤ 85% of its width), base on the near band's bottom; on a phone it rises from behind the land at 58% of the width. A solid core under four tiers of puffs and a flat anvil downwind. Its tones are the deck's own, lifted (+0.07 L body, +0.18 L cap): it reads against the dark thunder deck without a new colour.
175. **A deck's tones follow the light**: the weather's tone × (the time of day's body L / the day's body L), its hue half-way to the time of day's away from full day (OKLab), so overcast is mauve-grey at dusk and dark at night, and thunder at 18:30 darker than at noon. Puffs take the time of day's tones (night, civil twilight, golden hour, day at −10°, −4°, 2.5°, 10°), interpolated in OKLab.
176. **Haze thins the layer as one** (the canvas's opacity, 1 − 0.6 · fog), never cloud by cloud: overlapping clouds would show their overlap. Fog itself has no clouds.
177. **Rain curtains**: heavy rain and thunder only (smoothstep 0.8–1 of the rain darkening), alpha ≤ 0.12, a hashed two-octave value noise (no texture). **The storm base** darkens the sky itself (the top of the viewport, 55% → 20% of its height, −30%), since there is no LOW sheet to darken.
178. **Bundle: the idle renderer is 34.8 kB gzip, so neither 26 nor 30 kB fits without dropping v6.** Measured on the production build: up-front 10.6 kB (budget 13), renderer 34.8 kB (34.2 before this work). Gone: the shader's sheets, both textures and their generators, the CPU mirror. Added: the model (4.4 kB minified + gzip on its own, most of it the coverage solver, the deck and the tones) and the layer (2.0 kB). What took the renderer from 26.1 to 34 kB is W3–W6 as much as W1 (#133, #143, #152, #157), and the brief keeps lightning, rain, splashes and fog. Reaching 30 kB means taking about 5 kB of those out or splitting them into a chunk loaded only when the weather needs it; neither was done here. `check-bundle.ts` stays at 35 kB, CLAUDE.md is unchanged. **Open for a decision.**
179. **GPU** (1920×1080 DPR 2, the renderer's timer, medians of six 60-frame samples after the 4 s ease): the atmosphere pass alone (`?clouds=off`, dev and test builds) is 0.74 ms in overcast, from 1.81 before; with the cloud layer on, the timer, which also catches the canvas compositing on the same GPU, reads partly 0.66 ms (1.66 before), overcast 1.49 (1.81), heavy rain 1.60 (1.02): a 93% rain deck is many full-width sprites at 4K. Scrolling partly at 1440×900: 59.8 fps, no task over 50 ms. The first frame (plan + every sprite) is a 50–55 ms task at load, not while scrolling.

## Volumetric clouds lab (T0, 2026-11-27)

Branch `feat/volumetric-lab` from `feat/weather-v6`. Brief, board and contract: `docs/volumetric/`.

180. **The volumetric clouds are built in an isolated lab, `/lab/clouds`, before anything touches the home page.** Both earlier cloud designs were rejected: the noise sheets (smeared, marble swirls, banding at the horizon) and the flat puffs (clip-art). The target is photographic realism with the sun, moon and stars behind the clouds. That calls for real volumetric rendering (Schneider/Guerrilla "Nubis", Hillaire), built from the papers, with no Shadertoy code (CC BY-NC-SA). The lab exists in dev and test builds only; a production build returns 404 unless `NEXT_PUBLIC_SKY_DEBUG=1` (`gate.ts`, the #120 module constant). The page is `noindex`. Two shared files change, and the home page is unaffected: `SkyMount` doesn't load the home renderer on `/lab/` (its GPU would skew the lab's timings), and `globals.css` hides the header while `[data-vol-lab]` is on the page. On the test build, `sky.spec` and `sky-firstpaint` stay green (35/35).
181. **Many unattended sessions and two agents (Claude Code, and GLM through the same CLI) under a conductor.** `docs/volumetric/plan.json` lists, per task, its `owns` globs (binding: the conductor rejects a commit outside them), its dependencies, branch, prompt, commit message and done-when checks. `TASKS.md` mirrors it for people, with one marked section per task so parallel merges don't collide. A task that needs an interface change writes it under "Requests for M1" in its hand-off rather than editing another task's file. Only T0, M1 and T8 edit `docs/DECISIONS.md` and `docs/PROGRESS.md`, because the parallel tasks would conflict there; their decisions travel in their hand-offs.
182. **One shader assembly for every pass.** `assemble.ts` builds a header (the tier and `GEOMETRY` as `VOL_*` defines, plus every `CLOUD_UNIFORMS` declaration), then the modules in a fixed order (common → background → density → lighting → march → reproject), then the pass's own main. Each module defines exactly its contract functions (`GLSL_CONTRACT`), prefixes its helpers with its own name and never re-declares a shared uniform; `tests/unit/vol-assembly.test.ts` enforces this without a GPU. Unused functions cost nothing after compilation, so T7 can write any pass, such as march-only or composite, as just a main in `targets.ts`, and the pass structure stays T7's (`CreatePipeline`). The renderer (T0) owns the context, the uniforms, the timer query and the frame loop.
183. **Lab camera.** The camera stands at ground level, with a 60° vertical FOV and a pitch of 20.3° that puts the horizon at 82% of the height. By default it faces the sun (the moon at night, otherwise south), so states A, B and C all have the sun in frame. `view=<az>` overrides the direction. World axes: +x east, +y up, +z north. Colours are linear in the shaders: `scene.ts` converts `gradient.ts`'s OKLab and the palette's hex, and `displayColor` applies the exact sRGB curve, so the lab's gradient matches the home page's.
184. **Weather-map convention:** the shaders sample at `world.xz / WEATHER_MAP_KM − offset`, so `offset` grows in the direction the clouds move (+u east, +v north; from 270 → +u). One tile spans 40 km. The wind is time-lapsed so drift shows (`WIND_TIMELAPSE`, 6 in the placeholder; T2 sets and documents it).
185. **`cloudAtSun` has three values: `0`, `1` (a dense cell covers the sun, or the moon at night) and `edge` (the cell's edge on it).** State B needs the sun partly behind a cloud edge, and a random seed can't promise that. T5 places the cell (`sun-cell.ts`); the renderer re-asks once a second because the field drifts.
186. **The copy scan skips `*.glsl.ts`**, as it already skipped `*shader.ts`: GLSL reads as prose to it. The lab's control labels are developer UI and stay in the controls (each under 40 characters). They never go into `src/content.ts`, which feeds the agent's knowledge base.

## Volumetric clouds lab: M1 merge of T1–T6 (2026-11-27)

The detail is in `docs/volumetric/handoffs/M1.md` and in each task's hand-off.

187. **Noise (T1).**
     - SHAPE.R is Perlin fbm remapped by inverted Worley with the eroding remap, so 52% of R is clear air. SHAPE.GBA
       and DETAIL.RGB are Worley fbm at 2/4/8 cells per tile.
     - The resolution floor is 4 texels per cell, so 64³ and 128³ are the same noise plus one octave.
     - The GLSL is written out straight from one recipe table that the CPU reference shares. It uses power-of-two
       masks, never `%`.
     - `genMs` waits for completion through a 1×1 `readPixels`, because `gl.finish()` returns early on ANGLE Metal.
     - Full mip chains exist (`textureLod`).
     - BLUE is void-and-cluster, made on the CPU once.
     - **The 150 ms budget covers warm loads.** These measure 44–92 ms. A browser's first, cold shader compile is
       exempt.
188. **Weather map (T2).**
     - The coverage param is the map's mean for every seed: the patchy field is percentile-ranked, and the stratus
       deck z-scored.
     - The type is per texel: cumulonimbus only in its 1–2 tower cells, and a forced cell is always cumulus.
     - `WIND_TIMELAPSE` is 15.
     - A wind-only change never regenerates the map.
189. **March, density, lighting (T4).**
     - `MAX_MARCH` caps the marched segment from the shell entry. It isn't an absolute distance.
     - Steps are spaced geometrically.
     - A two-stream diffuse term (weight 0.35) sits on top of Beer–Lambert, powder and the octaves.
     - The light path's extinction is ×0.55 the view path's.
     - Erosion is 0.22 for stratus and 0.6 for the other types.
     - Aerial perspective never changes transmittance.
     - There is one key light: the sun, or the moon at night.
     - Scales: SHAPE tiles every 10 km, DETAIL every 0.6 km, and extinction is 80/km.
     - `MIN_TRANSMITTANCE` reaches the GLSL as `VOL_MIN_TRANSMITTANCE`.
     - `uPrecip` and `uCoverage` stay unused but declared.
190. **Background (T5).**
     - The stars, the moon and the sun's disc are laid "over" in gamma space, as the home page's canvas does. The
       blooms are added in linear.
     - The horizon glow lives in `skyGradient`. The dither lives only in `background()`.
     - The star field turns with the sun's hour angle.
     - The moon is drawn at night only.
     - The `cloudAtSun` check measures state A's sun in linear luminance, because B's low sun is hidden by the horizon
       band either way.
     - The forced cell is 5–8 km at the 2.2 km altitude of the body's ray.
191. **Probes (T6).**
     - Shots at DPR 2 and DPR 3.
     - GPU from the renderer's own timer query through `window.__vol`.
     - Chromium runs with the GPU flags (ANGLE Metal, not SwiftShader).
     - The probes wait for `load`, and flag a tier the renderer didn't honour (M1).
192. **`.next-dev` is ignored by git, ESLint and tsc.** It is the by-hand dev server's dist dir. `next dev` still
     appends its type paths to the tsconfig `include` on every start; revert that before committing.
193. **T3 was never delivered.** M1 merged without it, because the T0 placeholder `lab-state.ts` parses every URL key.
     T3 (follow-up F1) must land before T8. T8 takes over state B's cloud-at-sun and the overcast smear (F2, F3), with
     ownership of `sun-cell.ts` and `lab-cloud-at-sun.spec.ts`.

## Volumetric clouds lab: T7 performance and T8 tuning (2026-11-27)

194. **Performance (T7, carried by T8; detail in `docs/volumetric/handoffs/T7.md`).**
     - The march writes a quarter of the pixels (Bayer 2×2) into RGBA32F, with the distance packed into the alpha.
       It is resolved into the RGBA16F cloud target with wind reprojection, a 3×3 clamp and α 0.25.
     - It re-marches at ≤ 15 Hz, with a bilateral upsample only at transmittance edges. The background is cached at
       full resolution and refreshed every 4th march.
     - `uFrame` steps once per 4-march cycle. Every `setState` resets the history.
     - The reprojection velocity includes `DENSITY_DETAIL_DRIFT`.
     - `__vol.gpuMs` is the mean of the last 60 frames.
     - The tier governor reads the rAF interval.
     - Desktop high stays OVER its 2.5 ms target (about 4.5 ms). That's the owner's decision.
195. **cloudAtSun=edge is one cumulus plus a clear wedge (T8, M1 F2).**
     - The edge cell is 3.2 km across, shifted 0.7 radii sideways, not the 5–8 km "cover" disc that read as a slab
       edge-on.
     - A clear wedge runs along the body's line of sight, from the base crossing to the top crossing. Its half-width
       is 0.8 km + tan 3° × distance. A low sun's ray crosses ~38 km of the layer, so without the wedge the field
       always hides it.
     - The wedge is a lab staging device (`WeatherMapParams.forcedCell.clear`).
     - B's e2e reads the transmittance debug view, because a thin edge's glow is as bright as the disc.
196. **The overcast deck has its own SHAPE tile (T8, M1 F3).**
     - Stratus samples SHAPE at 3.2 km on axes turned ~37°, with 20% of the 10-km field mixed in. It fades back to
       the 10-km field at 12–35 km, and its detail LOD runs 15 → 50 km. Without the fade, the undersampled tile beats
       into moiré spokes: SHAPE has mips, but `MIN_FILTER` is LINEAR.
     - Diffuse transmission is per type: a deck keeps 1.0 (the two-stream slab), cumulus 0.22.
     - Above 60–95% coverage the haze greys to the horizon's luminance.
197. **T8's lighting and shaping values.**
     - Erosion 0.7 (cumulus) and 0.4 (stratus).
     - A coverage floor at 0.07–0.22 (no dust of fragments).
     - Bases offset by ±0.035 of the low fbm.
     - Light-path extinction ×0.65; first octave weight 0.3.
     - Base ambient: 70% zenith colour in the horizon colour.
     - Haze 32 km.
     - Sun gain 2.6, blooms 0.22 / 0.015 / 0.0014: the disc burns out like a photograph.
     - The lab waits for the owner's review: `docs/volumetric/handoffs/T8.md`.


## Volumetric clouds lab: T10 realism (2026-11-27)

198. **The noise is mipmapped and density picks its own LOD (T10; detail in `docs/volumetric/handoffs/T10.md`).**
     - SHAPE and DETAIL use `LINEAR_MIPMAP_LINEAR`. Their box-filtered chains still tile, measured on the GPU: the wrap
       seam over the interior difference is 1.00 at every level of 32³, 64³ and 128³.
     - LOD = log2(max(1, footprint / texel)) per texture, with footprint = distance × vertical FOV / the cloud target's
       height. The isotropic formula stays: stretching the footprint toward the horizon (1/sin el) doubled A's horizon
       streak metric.
     - DETAIL fades to its mean (0.45) as its LOD runs 2 → 4, instead of to no erosion. That replaces T8's fixed-km
       fades (cumulus 25 → 90 km, stratus 15 → 50 km). Fading to no erosion swells far clouds.
199. **A's softness was in density and lighting, not the pipeline.** A-ref (scale 1, every pixel marched, 64-frame mean)
     matched A-high: bodyStd 12.2 vs 12.4, edge width 19.6 vs 19.9 px. The horizon slices were in the field too: A-ref
     horizon anisotropy 2.36, A-high 2.15. Nothing was handed to T11.
200. **Cumulus are surfaces.**
     - σt = 66 km⁻¹ at density 1, a mean free path of 15 m. The density is no longer × coverage, so a body's core
       reaches 1. Before, the MFP was 33 m at best and 50–125 m in most of A.
     - The eroded cumulus density goes through ((d − 0.04) / 0.96)^0.35; stratus stays linear.
     - The DETAIL tile is 0.32 km. The wispy (fbm) to billowy (1 − fbm) blend now runs over height 0.05–0.5; it used to
       saturate at 0.125.
201. **Lighting:**
     - Three Wrenninge octaves, a = 0.5, b = 0.35, c = 0.5. Light-path extinction × 1, up from 0.65.
     - The light march steps 40 m × 2 (2.5 km). Every step reads detail except the last, which reads SHAPE only, two
       mip levels coarser.
     - Ambient × exp(−0.14 · D), where D is the cloud above from samples at +100 m and +400 m, with detail.
     - Cumulus diffuse transmission 0.5, up from 0.22.
202. **A Mie aureole in `skyGradient`, so the aerial perspective inherits it.**
     - Cornette–Shanks, g 0.76, k 0.05 × (0.35 → 1 by 12° of elevation) × (1 − overcast 0.6 → 0.95).
     - Its colour runs from the sky's hue to the sun's within ~0.22 rad of the sun.
     - The moon gets the same term at night, × 0.056 × its illuminated fraction.
     - A: 5° from the sun is now 2.63× the sky 90° away (was 1.27×), and the sky beyond 30° stays blue.
     - A brighter sky near the sun changes stage 2's text-backing solver (`backing.ts` estimates the sky behind
       text). Re-solve it there, don't tune by eye.
203. **Review params, TEMP until T9 (`applyReviewParams` in `renderer.ts`).**
     - `scale` swaps `TIERS[tier].scale` only while `createPipeline` runs.
     - `reproject=0` calls `pipeline.invalidate()` every frame, which marches all four offsets at α 1.
     - `accum=N` freezes the clock and keeps a running mean of the canvas (an RGB8 copy into RGBA32F ping-pong
       targets).
     - `az` sets the camera azimuth.
     - T9 moves these into `LabState`, and M2 removes the block.
204. **`lab-cloud-at-sun.spec.ts` no longer matches the field. This is an owner decision, still open.**
     - A, cover: the disc loses ≥ 99% (T 0.001–0.006), but the spec reads display luminance. With the stronger
       scattering, a covered sun's cloud glows at 0.08–0.09: it passes at low by a 0.007 margin and fails on medium
       and high.
     - A, clear: a cumulus now sits over A's sun (T ≈ 0.002 against T8's 0.90). The clear check passes only through
       that cloud's glow (0.64 at low).
     - B: the edge shift tuned for T8's soft fringe (`sun-cell.ts`, 0.7) passes at low, where T is 0.20, but the disc
       is fully covered on medium and high.
     - The fix belongs to the spec and `sun-cell.ts` owners: read transmittance for A, as D3 did for B, and re-solve
       the edge shift.
## Volumetric clouds lab: T11 checkerboard reconstruction and layered output (2026-11-27)

205. **The resolve follows the brief's structure, with a different box (T11 D1).**
     - The structure: a spatial estimate (bilateral by `gCloudDist`), a clipped history, and
       out = mix(spatial, history, w).
     - The box is min/max in YCoCg plus T, not μ ± γσ. For a non-fresh pixel it covers only the samples it
       interpolates, padded by 0.5 × the 3×3 range.
     - Each extent has a floor (3% of Y in Y, Co and Cg; 0.01 in T), and the history is sampled with Catmull-Rom.
     - Why:
       - The dot lattice was reprojection lag, which the running mean grows about 4/α times, not the clamp.
       - A 3×3 box of samples two texels apart can't see sub-texel lag.
       - A σ box clips wisps out of their own history (16% class asymmetry, against 6% for min/max).
       - A 4-D clip with no floor collapses on grey cloud.
     - Measured: class asymmetry 21% (T8-r3) and 15% (T7) → 11%. The drift pair shows no ghosting.
206. **T9's lattice metric isn't a gate for state A (T11 D2).**
     - A per-pixel full-resolution reference reads the same 0.006–0.010 as T8-r3: the metric reads A's real cloud
       detail at the texel grid.
     - Use the per-Bayer-class asymmetry (reference 1.5%) and the residual against a frozen reference.
207. **The layered output's alpha is lifted, not clamped (T11 D3).**
     - A = max(1 − T, maxᵢ (Xᵢ − Yᵢ)/(1 − Yᵢ)), with X = D(c + T·b) and Y = D(b), is the least alpha that keeps C ≤ A.
       It stays exact for b.
     - The brief's clamp binds on 12.6% of A's cloud pixels (2.3% of B's), mostly by more than 8 levels.
       ΔL p99 31% at 1440 and 45% at 375, and it greys B's silver lining.
     - Lifted, ΔL is at the single-vs-single noise floor.
208. **The background layer refreshes on the frame after the march (T11 D4).**
     - It runs at the BG cadence (every 4th march) and on a reset, and draws nothing in between.
     - The cloud context's s_out cache refreshes on the same frame, so b matches the canvas under it.
209. **hold (T7's option 1) stays a lab switch (T11 D5).**
     - It saves about 0.6 ms on desktop.
     - The cost is a drift step of 3.25 device px per 15 Hz step at the top of A's view (0.16 px near the horizon).
210. **The recommended architecture: layered, lifted, s_out = the tier's scale (T11 D6).**
     - Desktop high 4.7–5.3 → 3.3–3.6 ms. The extra layer costs the compositor 0.24 ms per frame.
     - Mobile low 0.7–0.8 ms.
     - Desktop is still over 2.5 ms: the march and resolve are now the cost, about 2.5 ms.
     - On the M2, per-frame GPU timer peaks (11–15 ms in every mode) are a clock-scaling artefact, so the 8 ms frame
       rule needs the trace or another device. With tracing on, every mode held 60 fps.

## Volumetric clouds lab: M2, the realism round merged (2026-11-27)

The detail is in `docs/volumetric/TASKS.md` (M2) and the T9, T10 and T11 hand-offs.

211. **T8's requests approved.** `WeatherMapParams.forcedCell.clear` stays (optional, used by `cloudAtSun=edge` only),
     and so does the `vol-sun-cell.test.ts` edit: the edge cell's shift is measured against its own 3.2-km radius. M2
     added the wedge's missing unit test (`vol-weather-map.test.ts`).
212. **Merge bookkeeping.**
     - T10 left its work uncommitted in its worktree. M2 committed it there (`fa2d141`, without the dev server's
       `tsconfig.json` include) so it could merge `--no-ff` like the others.
     - T10 and T11 both numbered their decisions from #198. T10 keeps #198–#204; T11's became #205–#210.
     - T9 decided (its D1–D8, `handoffs/T9.md`): `LAB_URL` is required with no default port; the lattice resample is
       phase-locked to the cloud target; the metric definitions; no image dependency; probes import as `./x.mjs`.
213. **The review params and the output come from `LabState`; every `TEMP until T9` block is gone.**
     - `LabState` gains `scale`, `reproject`, `accum`, `out` (T9) and T11's `sout`, `hold`, `lift`, `clampviz`, all in
       `LAB_DEFAULTS`; `REVIEW_DEFAULTS` and `LabStateResolved` are gone.
     - `applyReviewParams` reads the state each frame. `createPipeline` takes the review scale through
       `PipelineOutput.scale` instead of swapping `TIERS[tier]` (T10 Request 4). `outputFor(state)` replaces T11's
       URL reader.
     - Reference renders (`accum` > 0) and debug views always draw with the single output: the mean is taken of the one
       opaque canvas, and a debug view is a raw readout. With layered, the transmittance view read 0.050 at the disc
       for the first ~10 frames after load (0.18–0.25 once settled), which failed `lab-cloud-at-sun`'s B at frame 8.
     - The output mode is a context attribute, so the panel reloads the page when it changes; the other switches
       rebuild the pipeline. `VolDebug` gains `accumReady` (T9 Request 2), `out`, `bgGpuMs` and `bgDrawMs`.
214. **The lab defaults to `out=layered`** (T11's recommendation: lifted alpha, s_out = the cloud scale, no hold).
     - Measured in M2: desktop high 3.5–3.9 ms GPU (both contexts) against 4.8–5.2 single; mobile low 0.74–0.78
       against 1.41–1.54.
     - Single and layered show the same staircase edges on the same frozen frame (`.shots/volumetric-lab/M2/attr/`):
       the blockiness comes from the 0.35/0.25 cloud scale, not from the layered stretch.
215. **The budget is GPU ms summed over the contexts, amortised, plus the compositor.**
     - Σ over the WebGL contexts of the timer-query mean over ≥ 5 s, plus `VizCompositorThread` busy ms per frame from
       a 3 s Chrome trace. `pnpm lab:gpu` measures both outputs and traces the two target cells.
     - Desktop high layered: 4.1–4.5 ms, OVER 2.5. Mobile low layered: 1.3–1.6 ms, under 3.
216. **`.next-*/` is ignored by git, ESLint and tsc** (T9 Request 4, T10 Request 5), so each worktree's dev server can
     use its own dist dir.


## Volumetric clouds lab: T12 lighting rebuild (2026-11-28)

217. **The cloud model is ported from @takram/three-clouds (MIT), not tuned on the old one.**
     - Source: `github.com/takram-design-engineering/three-geospatial`, `packages/clouds`, commit
       `b012ad06d858fc035d88aacfd73f092f93c994e4`. Licence copied to `third_party/three-geospatial/LICENSE`; every module
       with ported code (`density`, `bsm`, `lighting`, `march` `.glsl.ts`) starts with "Ported from @takram/three-clouds
       (MIT), <file>, <sha>". `docs/volumetric/PORT.md` maps each piece (port / adapt / drop) and its units to ours (km;
       σ[km⁻¹] = 1000 × takram density).
     - No dependency: no three, postprocessing or takram package, nothing vendored. The GLSL is re-expressed in our
       modules; BRIEF §2's "never port code" is overridden for this permissive source by the T12 brief.
218. **Density: takram's coverage filter, inverse-erosion shape, detail and linear profile, one layer per type.**
     - `factor = 1 − coverage × (1 − (2h^0.35 − 1)²)`, `d = remap(mix(R, 1, 0.6), factor, factor + 0.6)`, then
       `remap(d, 1 − shape, 1)`, then `remap(2d, 0.5·mix(detail⁶, 1 − detail, h 0.2→0.4), 1)`, then
       `σ = 1000 × 0.2 × d × (0.75h + 0.25)` km⁻¹ (≤ 200). Layer depth: stratus 0.6, cumulus 2.5, Cb 8.5 km.
     - takram's global coverage is 0.4 for broken skies and rises to 0.9 as the scene's coverage goes 0.6 → 0.95 (our R
       already holds the clustering; at a fixed 0.4 state C's deck broke into cells).
     - Removed: `DENSITY_EDGE_POW`, `DENSITY_EDGE_CUT`, `DENSITY_BASE_RAGGED`, the coverage floor. Nothing in GT or the
       renders asked for them back. The weather-map contract is unchanged; A (T13's base altitude) is sampled and shifts
       the base by (A − 0.5) × 0.6 km behind `DENSITY_BASE_ALT` (0 until T13 merges: A is a constant 1 today). Debug view
       `basealt` shows it.
219. **The density's mip LOD uses the display's pixel (uViewport), not the cloud target's**, so the ground truth and
     the real-time path evaluate the same density whatever the target scale.
220. **Primary march: takram's stepping, adapted, with Nubis switching; tier caps 192 / 128 / 96 (`TIERS.steps`).**
     - Fine step 50 m + 0.3% of the entry distance, × 1.003 a step (takram's 1% / 1.01 gave 100–150-m steps at A's
       5–10 km and smeared fringes against GT). Coarse probes (weather + shape, an upper bound of the support) at 2× the
       fine step inside the weather's support, takram's long step × 4 (≤ 1 km) where the weather is empty. A hit steps
       back once, never behind the last fine sample (else coarse and fine ping-pong); 8 empty fine samples → coarse.
     - Round 1 (A, scale 1, against GT): the 4× coarse step skipped thin fringes (dark outlines in the difference).
221. **Sun light: a Beer shadow map plus a 3-step jittered march.**
     - BSM: 3 cascades centred on the camera's ground point, ±6 / ±20 / ±60 km, 512² (high) / 256² (`TIERS.bsmSize`), one
       RGBA16F atlas. A texel is the column through (x, 2.75 km, z) along the key light (oblique projection, so a low
       sun keeps the ground resolution). It stores front depth, mean σ and the column's whole τ; lookup
       `τ = min(τmax, σ̄ · max(dTop − offset − d0, 0))`. Unlike takram, no T ≤ 1e-4 exit or tail: the column is
       integrated to τ 300, because the deepest octave sees τ/128 (cut at τ ≈ 9, A's bodies read far brighter than GT).
     - The short march: 3 steps, the first 50–100 m (jittered), doubling (≤ 0.7 km); BSM beyond. With no cascade (a
       light below ~3°, or outside ±60 km) 4 shape-only steps from 0.25 km instead.
     - **Round 4: the BSM's column march switches coarse/fine like the primary march.** takram's step (len/50, ≥ 100 m)
       finds cloud with the shape-only probe, steps back once, then integrates at 50 m (or a quarter of the coarse step
       on a long low-sun column) until 4 empty samples; ≤ 160 iterations. With 100 m steps a dense deck (σ ~150 km⁻¹)
       collapses T within one step, so each texel's front depth fell on its own random 100 m window and τmax counted
       5, 6 or 7 samples across C's 0.6 km deck: texel-sized dark blotches under the overcast that GT doesn't have
       (C-ref high-pass 5.6× GT's). Evidence: a brute light march in place of the BSM removed them (1.5×), the short
       march without growth didn't (4.9×); a fixed 25 m BSM step and the switching version give the same result, C-ref
       mean |ΔL| 1.96 → 1.05%, p99 8.6 → 3.6%, high-pass 0.83–1.49× GT's. 50 m inside cloud keeps it (mean ≤ 1.19%,
       p99 ≤ 3.7%, ≤ 1.57×) for ~0.6 ms less on desktop high C; that is the shipped value.
222. **BSM refresh: at most one cascade per frame, never on a march frame**, when the wind has moved the field more than
     half a texel or the light more than 0.1°; the lookup is shifted by the wind since that cascade's draw. A reset draws
     all three at once. Measured (A, live, `__vol.bsm`): near / mid / far **4.9 / 1.5 / 0.5 Hz at wind 15**, 15 / 5 / 2
     Hz at wind 60. The brief assumed ~4 m/s; `WIND_TIMELAPSE` 15 makes it 62.5 m/s. The shift is exact for the field's
     rigid translation (only DETAIL's own drift isn't), so a threshold of several texels would be safe; kept as briefed.
223. **Lighting terms.** 8 octaves, a = b = c = 0.5 (takram); our dual-lobe HG (0.8 / −0.2, 0.5) kept; takram's
     beer-powder `1 − 0.8 e^(−0.15 σ)` replaces the view-angle powder; sky light `E_sky/4π × (0.5 + 0.5h)` with
     `E_sky = π (0.029 horizon + 0.448 mid + 0.523 zenith)` (the gradient's bands integrated over the hemisphere); ground
     bounce `0.3/π × (E_sky + (1 − cov) E_sun cos) × e^(−τ↓) / 4π` with a 2-step march down. Dropped: T10's +100/+400 m AO
     probes. **Kept for stratus (round 2):** the two-stream diffuse term 1/(1 + ¾τ(1 − g)) − e^(−τ): without it C's
     noon deck read luma 0.25. **Not for cumulus (round 3):** at T10's 0.5 its 1/τ glow filled the shaded lobes (A's
     bodyStd 0.104 → 0.067, below M2's 0.085); at 0 it reads 0.104 again.
224. **Haze: 16 km, toward the horizon colour in the ray's azimuth** (skyGradient at ≤ 2° elevation, aureole
     included), so far clouds fade into the horizon, not into zenith blue. No photo references yet (T13): 16 km is from
     the brief's 12–20 km for humid Sylhet, pending the photo comparison.
225. **Ground truth: `gt=1`.** `parseLabState` (via `gtState`) forces scale 1, reproject 0, single output and
     accum ≥ 64. A pass whose main starts with `GT_MARKER` compiles with `#define VOL_GT`: the same density, phase,
     octaves, powder, diffuse, sky and ground light, sampled by brute force (PORT.md). Drawn in scissored 4×4 tiles in a
     coprime-stride order, each flushed, one batch in flight behind a fence, batches sized to 60–120 ms of GPU; each
     sweep gets fresh hash jitter and an R2 sub-pixel offset and is one sample of the renderer's mean
     (`CloudPipeline.fresh`). Larger tiles, or batches without the fence, lost the WebGL context (the GPU queue runs
     ahead of rAF). B's low sun forced the "128 steps" rule for long light paths and τ-adaptive primary steps.
     A lost context or a failed fence throws (`__vol.error`): B's GT still loses its context after 3–28 sweeps ("Metal
     command buffer execution failed", macOS, with Chrome's watchdog off), and before the guard it averaged blank
     sweeps into a flat frame. B has no GT yet (handoff T12, Known issues).
226. **`renderer.ts` touched in three lines for T12**: `PassContext.uniforms` (the BSM reads the key light), the
     reference mean folds a frame only when `pipeline.fresh()` (GT), and `reproject=0` doesn't invalidate a GT
     pipeline (that restarts its sweep). `types.ts`: `TIERS` gains `bsmSize` (steps 192/128/96, light steps 3),
     `LabState.gt`, `PipelineOutput.gt`, `CloudPipeline.fresh`, `VolDebug.bsm` / `.gt`, the `bsm` module in
     `GLSL_MODULES` (between density and lighting) and the `bsm` / `basealt` shader debug views.
227. **Approximation error is measured on 4×4 box-filtered luma at DPR 1** (T11 used 8×8 at DPR 2): the GT is
     anti-aliased (sub-pixel jitter), so raw per-pixel p99 only measures edge aliasing.
228. **cloudAtSun=edge: `SUN_CELL.edgeShift` 0.7 → 0.8.** The new march keeps the fringe the old one skipped: at 0.7
     B's disc centre read T 0.08–0.10 (needs 0.14–0.65), at 0.8 0.36–0.45 on every tier, at 0.9 0.74–0.85.
229. **Tier GPU cost rose** (`lab:gpu`, `.shots/volumetric-lab/T12/gpu.json`, round 4 with the base altitude; repeat
     runs swing ±0.5 ms): desktop high layered A / B / C 4.32 / 4.36 / 3.47 ms + compositor 0.8–1.0 (M2 3.52 / 3.67 /
     3.94), still OVER 2.5; mobile low layered 1.69 / 1.54 / 0.77 ms + compositor 0.9–1.0, under 3. T14 owns the
     temporal side (4×4 reuse).

## Volumetric clouds lab: T13 base altitude, photo references, ground truth and masked shots (2026-11-28)

The detail is in `docs/volumetric/TASKS.md` (T13) and `docs/volumetric/handoffs/T13.md`. T13 wrote this section itself,
in the number range the conductor reserved for it (#230–#239).

230. **The weather map's A channel is the cloud-base offset: A = 0.5 + offsetKm / 0.6.**
     - 0.5 is the shaders' own `GEOMETRY.CLOUD_BASE` (1.5 km); a byte's full range spans ±0.3 km, and the encoding clamps
       there. T12 decodes `(A − 0.5) · 0.6`. Until T12 reads it, nothing changes on screen: the shaders sample `.rgb`.
     - The offset is one octave of value noise on a 3×3 lattice of the 40-km tile (13.3-km cells), re-scaled per map to span
       −1..1, times the texel's type amplitude: cumulus ±0.25 km, cumulonimbus ±0.2 km, stratus ±0.08 km, interpolated
       where the type channel blends. Every seed then spans its whole amplitude.
     - The forced cell (`cloudAtSun`) pins the offset to 0 through its whole radius, fading with the stamp's own gaussian
       tail beyond it. Its clear wedge pins it wherever it clears coverage. The sun's cloud renders at exactly 1.5 km.
     - Why: every base sat at 1.5 km, so distant bases lined up into ruler-straight dark strips at the horizon (M2).
231. **"Autocorrelation length" means the lag where the direction-averaged normalised autocorrelation first falls below 0.1.**
     - On the shipped bytes it reads 9.2–13.4 km over seeds 1–240, none outside the brief's 8–15 km. The test covers the
       shortest and the longest of those seeds (156 and 103).
     - A 1/e or a 50% reading gives about 0.6 of a value-noise lattice's cell (7–9 km here), and no lattice with 8–15-km
       cells could pass it. The 10% reading measures the feature size, which is what "a period of 8–15 km" names.
     - One lattice, not several. A 4×4 lattice fell under 8 km for 1 of 48 seeds on its own; added to the 3×3 (weight 0.8),
       with or without a 5×5 beside it, it did for 4–14 of 240: more nodes shorten the measured length.
232. **The photos are the owner's and stay out of git.** `.gitignore` ignores `docs/volumetric/refs/*.jp*g`. The folder
     ships its README (what to shoot, how to fill `refs.json`, what the masked shots approximate) and an empty `refs.json`.
     Free-licence stock photos are allowed; they are not committed either.
233. **No image dependency. EXIF is parsed by hand and the pixels are decoded by Chromium.**
     - `scripts/probe/lab-exif.mts` walks the JPEG's segments to the first Exif APP1 and reads `FocalLengthIn35mmFilm` from
       IFD0 or its Exif sub-IFD, both byte orders, returning null on anything corrupt. It is tested on fixtures built in the
       test (JFIF, padding, ICC and XMP segments around the Exif one; truncations and bad offsets). Its first run on a real
       phone's JPEG is still to come: there was no photo to try it on.
     - The field of view is `2·atan(18 / f)` across the photo's long side (a 35 mm frame is 36 mm wide; a portrait photo's
       figure is its vertical one). `hFovDeg` in `refs.json` is the fallback, for files without the tag.
     - `lab-refs.mts` decodes through Playwright's Chromium (`createImageBitmap`: EXIF orientation applied, sRGB), the
       decoder the repo already has.
     - `pnpm lab:refs --grid <photo>` writes the photo under a labelled pixel grid, because macOS has no built-in way to
       read a pixel coordinate off a picture, and `sunPx` and `horizonRow` need one.
234. **A photo is measured at the lab's scale.** `lab-refs` box-filters each photo to 33.7 device px per degree, the
     1440×900 DPR 2 frame's, before any px-based metric: then `edgeWidth`, `bodyStd`'s 41×41 boxes and `baseTop`'s 2000-px
     regions mean on a photo what they mean on a lab shot. Photos are only ever shrunk. Above 16 megapixels Chromium
     reduces one by a whole factor first, never below the lab's scale.
235. **The ratio metrics use linear luminance, and their cloud rule holds by day only.**
     - `sunRatio`, `baseTop` and `lumSpread` are ratios of linear luminance (the sRGB bytes decoded), which an exposure
       change leaves alone. T9's `luma` is the encoded brightness the eye reads; ratios of it drift about 1–2% per stop.
     - Cloud is "not sky", sky being saturated blue (HSV saturation ≥ 0.3, hue 190–250°). At dusk the sky is neither blue
       nor grey, so `baseTop` and `lumSpread` are null for B and B-gt, not a misleading number. The brief asked that of
       `baseTop` only; `lumSpread` shares the mask, so it gets the same limit.
236. **`sunRatio`'s far ring is 30–40° unless the frame holds 85–95°.** The brief's 85–95° ring (the 90° scattering angle)
     is nowhere in a 1× phone frame (about 69°) and at most a sliver of the lab's 85° one. `sunRatio` uses it only when the
     frame holds 400 px of it, else the fixed 30–40° ring, which both frames hold above the horizon. `sunFarDeg` records
     which. A fixed fallback, rather than "as far as the frame reaches", keeps the lab and the photo on the same angles.
237. **The lab's sun position is computed, and the frame metrics live in a new `frames[]` array.**
     - `window.__vol` exposes no sun position. `sunPxOf` (lab-metrics) projects it from the state: `sceneFor` gives the sun's
       bearing and elevation and the camera basis, and the projection reads the shader's `viewRay` backwards.
     - `metrics.json` keeps T9's `summary[]` exactly as it was (the 1440×900 shots, the crop means). `frames[]` is new: one
       entry per shot, desktop and mobile, with `frameEdgeWidth` and `frameBodyStd` (T9's two metrics over the whole sky
       above the horizon, in device px) and the ratios. `lab-refs` writes the same names, so the two files diff.
238. **A masked shot is `SkyFallbackBand` laid out by the site's own CSS.** `lab-shots` renders the first-paint fallback to
     static markup (the component imported read-only), injects it into the lab page after the shot, forces every layer to
     `--ink`, hides the glow and the rest of the page, and reads the band back as an alpha mask with its foot on the lab's
     horizon. Its height is whatever `--band-h` resolves to there: 162 px at 1440×900 (18vh), 113.7 px at 375×812 (14svh).
     The mask is composited in Node onto the same frame as the shot. It is an approximation, by design (`refs/README.md`):
     the home page pins the band to the viewport's foot, and below 1100 px it draws the postcard's stage scene instead.
239. **The `-gt` states are the refs plus `gt=1`, and wait 15 minutes for the mean.** A-gt, A-away-gt, B-gt and C-gt join
     the default set (ten states). `gt` is T12's parameter and a renderer that never read it can't be told apart from one
     that did, so until T12 lands the probe says so once and the shots equal the refs. `pair-<state>-gt.png` puts each crop
     of `<state>-high` beside `<state>-gt`'s.
240. **T14: the reconstruction takes any block edge P (TIERS[tier].pattern, 2 or 4), and every tier runs 4×4.** Each
     march draws one pixel per P×P block of the cloud target in Bayer order (`BAYER_4X4`, a 16-march cycle; every 4
     marches cover a 2×2 lattice of the block), into a 1/P march target. The resolve is T11's with f a multiple of 1/P,
     the 3×3 neighbourhood centred on the nearest fresh sample, and the running mean after a reset counting cycles of P²
     (`historyAlpha(n, cycle, α)`). A reset still marches every offset in one frame, so `reproject=0` references are
     unchanged; at 4×4 that frame costs 100–160 ms at 1440×900 DPR 2 (2×2: 40–60). The sparse march is ~2× less
     efficient per pixel than 2×2's (rays 4 texels apart share less texture cache: ~100 against ~54 ns/px at 1440×900),
     so 4×4 saves about half the march, not three quarters. `pattern=2` (lab URL) keeps 2×2 for comparison.
241. **A march and its resolve are spread over the frames until the next one (T14).** Marching a whole 4×4 march and
     resolving it in one frame costs 9–12 ms at 1920×1080 DPR 2 on high (2×2: 13 ms, max 22), against the 8 ms cap. So a
     march is drawn in row strips over `spread` = 60 / marchHz frames (scissored), every strip with the clock, field and
     shadow-map shift of the march's first frame (`uTime`, `uWeatherOffset` overridden), so its samples are one image at
     that time; its resolve follows over as many frames into the next cloud target, which is swapped in after the last
     strip, while the other of two march targets takes the next march. The resolve and the composite reproject by the
     march time (`resolvedAt` = the job's time). Cost, A desktop high, 2 reps: 4×4 spread 4.95/5.10 ms against unspread
     4.66/5.08 (equal within noise); 2×2 spread costs ~0.5 ms more than unspread, so 2×2 figures are quoted unspread.
     Strip frames: 3.3–3.5 ms (max ~8–10, GPU noise); unspread 4×4 march frames 6.6–7.1 ms.
242. **Sub-pixel jitter is built and off.** `marchJitter(k)` (the GT's R2 sequence per cycle, none on a reset cycle)
     offsets the march ray within its pixel (`uRpJitter`), so the running mean box-filters the texel. Against T12's GT
     (1440×900 DPR 1, frozen) it is worse at every scale: at 0.35 A's crop mean 1.63 → 1.77%, p99 17.3 → 19.3%; at 0.5
     and 1.0 within noise (1.31 → 1.32, 14.9 → 15.3 at 1.0). T12's hand-off expected it to fix A's p99 at silhouettes;
     it doesn't, because that p99 is the model's (#249). Lab: `jit=1`.
243. **The clip box stays T11's min/max; the brief's μ ± γσ is selectable (`clip=1`, γ `gamma`, default 1.25).** At 4×4
     the variance box ghosts more at wind 60 (moving vs the same instant frozen, crop mean 2.65 against 2.36%, p99 24.3
     against 22.1%) and clips wisps into stair steps (`review-ghost-w60.png`), as T11 found at 2×2; frozen against the
     GT it is level (A 1.64 against 1.63 at 2×2) and softer. Also tried and rejected: pad 0 on the min/max box (5% less
     ghosting, 20% more error frozen: A 1.96 → 2.36%, C 0.85 → 1.07%), the detail drift out of the reprojection
     velocity (`driftk=0`: 5% more ghosting, T11's choice holds), history α 0.5 (−6% ghosting, noisier).
244. **Cadence: 15 Hz on every tier** (a full 4×4 refresh every 1.07 s). Measured with `.scratch/t14/ghost.mts`: A at
     wind 60 run 12 s, the frame paused and captured, then the clock frozen there, the history restarted and converged
     (the same instant with no temporal error), and again at τ = 0.25–4 s earlier; floor = two converged captures.
     Crop mean / p99 (%): 2×2@15 1.78/19.3, 4×4@60 1.71/16.7, **4×4@15 2.36/22.1**, 4×4@7.5 3.56/33.4 (floor
     0.6/6–9). Wind translation shows no lag (τ = 0 matches best) except at 7.5 Hz (~0.2 s). Boiling alone (wind 0):
     residual over the floor +0.2 (2×2@15), +0.7 (4×4@15), +1.9 (4×4@7.5, best match τ ≈ 0.5 s). 60 Hz costs 2.7 ms
     more on desktop high (7.32 mean) and 1.0 more on mobile low (3.42, A 4.27, over 3); 7.5 Hz saves 0.3–0.6 ms and
     shows its blocky trailing edges and lag.
245. **Scales stay 0.35 / 0.3 / 0.25.** 0.5 on high (the brief's trial): 5.90 ms mean against 4.62 at 0.35, for edge
     width 3.9 against 4.4 CSS px, lattice 0.0072 against 0.0075 and A's GT mean 1.68 against 1.96%. 0.35 on medium:
     +0.46 ms (4.06). 0.35 on low: +0.18 ms (A 3.02, over 3).
246. **The background caches refresh on their own clock (`BG_HZ` 3.75, T7's rate), on a frame with no strips; the
     shadow map's refresh is T12's, but its frames now carry nothing else either.** A frame draws at most one of: a
     stale cascade (T12's rule and threshold), the background, the strips. Shares on desktop high (`__vol.passes`):
     cascade frames 12% of frames at 3.7–6.8 ms = 0.41–0.93 ms/frame (13–18% of the total); background frames 6% at
     4.5–8 ms. Mobile low: cascades 0.09–0.18 ms/frame. These two frame kinds, not the strips, set the slowest frames
     (desktop high 10–18 ms, mobile ≤ 7.8); splitting a cascade's draw (double-buffered) and drawing the background
     layer through an offscreen target in strips are the fixes (Requests in the T14 hand-off).
247. **Measurement hooks (T14).** `__vol.passes` (GPU ms per frame by what the frame drew: the pipeline's `tag()`,
     e.g. "resolve+march", "bsm", "bg", "reset"; 600 frames), `__vol.gpuFrameMaxMs` (slowest non-reset frame) and
     `__vol.control` (freeze without dropping the history, pause drawing, seek the clock and field, restart the history,
     restart the stats); `lab:gpu` prints `frame`. TEMP: `temporalFor` reads `pattern`, `hz`, `alpha`, `spread`, `jit`,
     `clip`, `gamma`, `pad`, `driftk` from the lab URL for the comparison matrix until LabState carries them.
248. **`lab:gpu`'s "sum" counts the background layer's draws twice.** The cloud context's timer query spans the GPU time
     the other context's draw takes when it lands inside it: with the background layer's redraw switched off, the cloud
     context's background frames drop from 5.2–6.6 to 1.5 ms (A desktop high, 2 reps) while `bgGpuMs` also counts that
     draw. The overcount is about `bgGpuMs` (0.3 ms desktop high, 0.1 mobile). The tables keep lab:gpu's method; the
     cloud context alone is the lower bound.
249. **Budget: desktop high does not get under 4.0 ms within the visual limits; mobile low is under 3.** `pnpm lab:gpu`
     (`.shots/volumetric-lab/T14/gpu.json`, layered, both contexts + compositor): desktop high A / B / C 4.90 / 5.29 /
     3.21 ms (T12: 5.2 / 5.2 / 4.5), slowest frame 9.3 / 17.3 / 6.5; mobile low 2.80 / 2.70 / 1.75, slowest 3.6 / 7.0 /
     2.0. Desktop medium (no compositor traced) 2.97 / 3.13 / 1.80 + ~1.0. Of desktop high's frame, ~2.8 ms is not the
     march: compositor 0.8–1.0, shadow-map cascades 0.4–0.9 (#246), background 0.7 (0.3 of it counted twice, #248),
     composite ~0.6. The cheapest 4×4 configurations that keep their artefacts tolerable (7.5 Hz at 0.35, 15 Hz at 0.3)
     still read 4.3–4.5 on A, and 7.5 Hz doesn't keep them tolerable (#244). Per tier: high 4×4 @ 15 Hz @ 0.35, medium
     4×4 @ 15 Hz @ 0.3, low 4×4 @ 15 Hz @ 0.25. A's p99 against the GT fails in every configuration, also at scale 1 with
     every pixel marched (32.5% max, 14.9% crop mean): the real-time model's floor at outlines and backlit wisps (T12's
     files, recorded for M3), not reconstruction, resolution or aliasing; at 0.35 the pipeline adds mean 1.31 → 1.96%,
     p99 14.9 → 20.8% (2×2: 1.63, 17.3). T9's lattice reads 0.0075 on A-high moving (target 0.0070; 2×2 0.0096).
250. **M3: `lab:shots` fixes.** (1) A live shot waits `LIVE_SETTLE_MS` 3 s after ready (~3 whole 4×4 cycles at 15 Hz;
     T14 Request 5), and A-drift's two frames stay 10 s apart. (2) A reference whose mean doesn't arrive in time is
     shot as a partial mean labelled "NOT a converged reference" instead of throwing: the first M3 run lost every
     sheet and `metrics.json` when A-gt timed out at 15 min. (3) The four `-gt` states run only when named (T12
     Request 3): at DPR 2 a ground truth takes ~4× T12's DPR 1 hours (A ~7 h), and B's never finishes.
251. **M3 accepts three edits outside their task's ownership.** T12's three `renderer.ts` lines (#226: fold whole GT
     sweeps, tell the BSM the key light); T14's `scripts/probe/lab-gpu.mts` (frame-kind column, `frameMaxMs`, stats reset
     after warm-up) and the `VolDebug` fields `passes`, `gpuFrameMaxMs`, `control` (with `debug.control` in
     `renderer.ts`). Each is the smallest change that makes the task measurable, and each is logged in its hand-off.
252. **Approximation error is measured against T12's ground truths, per tier (M3).** The density, lighting, march and BSM
     modules are byte-identical between T12's commit and M3, so T12's DPR 1 GTs (A, A-away, C; 1440×900, 64 sweeps)
     still define the target. Each tier's frozen pipeline is captured at 1440×900 DPR 1, single output, and compared
     with `cmp.mts` (T12 #227: Rec.709 luma, 4×4 box, crops g0–g5 + band). On medium and low the error against high's GT
     is not an approximation error: those tiers' 64³ SHAPE noise draws a different cumulus field (other outlines, the
     gap between A's two main clouds closes), so A reads 4.8% mean and ~48% p99 for reasons that have nothing to do
     with sampling. C (its own stratus tile) is unaffected. A per-tier GT, or one SHAPE size for every tier, is needed
     before the medium/low numbers mean anything.
253. **BRIEF §5 is the T12/T14 renderer (M3).** The old 64/40/24 steps, the 6-step light march, T4's height gradients and
     erosion, and the 2×2 checkerboard spec are gone; in their place: the adaptive march (192/128/96 caps), takram's
     density, the Beer shadow map, the 3-step light march + BSM lighting, the ground truth, 4×4 reuse at 15 Hz spread
     over frames, the tier table, the budget with "no frame over 8 ms". §2's "never port code" is amended by the one
     sanctioned MIT port (#217), with the licence and the "Ported from" header rule.
254. **Final configuration per tier: T14's** (4×4 Bayer, 15 Hz spread, scale 0.35 / 0.3 / 0.25, steps 192 / 128 / 96,
     BSM 512² / 256² / 256²). M3's `lab:gpu` (`.shots/volumetric-lab/M3/gpu.json`, layered, sum + comp): desktop high
     4.78 / 4.97 / 4.04 ms (A / B / C), over the 2.5 target and at or over the 4.0 ceiling on all three; its slowest
     frames are 13.9–18.3 ms (shadow-map and background frames, T14 #246). Mobile low 2.84 / 2.65 / 1.74 ms, under 3,
     slowest frame 5.1 ms. The desktop budget stays the owner's decision (T14 #249).
255. **M3 verdict: the lab is not signed off.** C passes its approximation error everywhere; A and A-away fail p99 at
     outlines (A's g1 mean too), most of it the model's own floor (the scale-1 reference fails p99 on 5 of A's 7 crops).
     The strict review fails: lobes in A's dark bodies, hatching/terraces in shaded flanks (in the GT too), the dot
     lattice before the history settles, C's horizon rows, B's flat "pill" cloud and opaque disc crossing, and mobile
     high's edge staircase. Model error is pending: there are no photos. Details: `TASKS.md` M3.

## Volumetric clouds lab: T15 noise precision, takram scales, one noise size, GT tiling (2026-11-29)

256. **The streaks M3 found are the ground truth's own march, not the cloud field.** In thin cloud the GT's primary
     step grew to 100 m (τ-scaled) behind only 10 m of start jitter, so its first sample inside a dense body landed at
     a near-fixed lattice phase: contour lines on lit flanks, in the GT only. RGBA16F noise and manual trilinear
     filtering move T15's body-band anisotropy metric by ≤ 0.01 (A g3/g5 1.41/1.14 → 1.42/1.14 and 1.41/1.14); the GT
     march fix moves it to 1.30/1.07 on M3's field and 1.07/1.22 on T15's, where the jittered real-time reference reads
     1.06/1.50. Fix, under `VOL_GT` only: the coarse step is stratified with a golden-ratio sequence per step, and the
     fine step stays 10 m (`MARCH_GT_TAU` removed, `MARCH_GT_ITER` 8000). Zero runtime cost, textures stay RGBA8.
     T12's GTs carry the artefact; read earlier flank p99s against T15's GTs (`handoffs/T15.md`).
257. **Two debug views stay**, debug builds only (`DEBUG` constant, #120): `?debug=xsection` (density, vertical
     derivative or camera footprint on a vertical plane; `xsd xsaz xsm xsalt xsmode`) and `?debug=zenith` (vertical
     transmittance seen from below, `zk`). Their GLSL lives in `debug-views.glsl.ts` (the copy scan skips `*.glsl.ts`).
     The 16F and manual-trilinear switches, and every diagnostic switch in density.glsl.ts, are removed.
258. **takram's noise scales**: SHAPE tile 3.333 km (0.0003/m), DETAIL 0.1667 km (0.006/m). The stratus deck keeps its
     own 10 km SHAPE read (`DENSITY_STRATUS_BIG_KM`, rotated 3.2 km cells, far fade) through `mix(deck, cumulus,
     smoothstep(0, 0.5, type))`, so C does not change.
259. **A 6.1 km coverage gate breaks the 3.3 km tile's repeat.** At takram's scale the SHAPE tile repeats as a regular
     lattice seen from below. `densityMacro` reads SHAPE's low octaves at 6.1 km, rotated 30°; `densityLocal` multiplies
     the weather map's coverage by `smoothstep(0.3, 0.55, macro) × 2`, weighted by the cumulus type (0.1–0.5) and faded
     out above R 0.8–0.95 so a forced cell (cloudAtSun=1, R ≥ 0.95) stays solid. `DENSITY_COVERAGE` stays 0.4. cov=0.38
     reads 0.388 covered at the zenith (band 0.30–0.46; M3 0.20). Raising the coverage instead (0.45 → 0.40 covered)
     leaks the lattice into the clear lanes. Sparing pixels with A = 0.5 was rejected: seams along the map's contours.
260. **One noise size on every tier**: `NOISE_SIZE = { shape: 128, detail: 32 }` (types.ts), `shapeSize`/`detailSize`
     removed from `TierConstants`; noise-gpu.ts caches one set per context. Every tier draws the GT's field (M3 #252).
     Memory, RGBA8 with mips: SHAPE 9.59 MB + DETAIL 0.15 MB + BLUE 4 kB ≈ 9.74 MB on every tier (medium/low were
     ≈ 1.35 MB). RGBA16F was not taken (≈ 19.2 MB, no measurable gain, #256).
261. **The GT draws adaptive tiles** (`gt.ts`, moved out of targets.ts): 128 px blocks walked as quadtrees, a tile
     starting at 128², halved while its estimated draw time (÷4 per halving) exceeds 50 ms, doubled under 10 ms; each
     block remembers its size for the next sweep. One draw per animation frame inside its own `TIME_ELAPSED` query +
     fence; the next draw waits for the result (disjoint or no extension → wall time). The frame loop's own query is
     skipped while gt=1 (queries can't nest; renderer.ts, one line). `__vol.gt` adds `draws`, `drawMs`, `maxDrawMs`.
262. **B's ground truth is not rendered (T15, open).** Tiles can't shorten B's worst draws: a tile takes as long as its
     slowest pixel, and B's 3.4° sun gives grazing rays near it long marches with a sun march at every lit sample. Every
     run lost the context within 1–5 min, at tiles around the sun. Watchdog off, a quiet GPU, per-pixel lit and
     sun-march caps, and a ≤ 50% duty all failed; the caps and the duty were reverted. Kept: the GT's fine step is
     ≥ half the pixel's footprint, jittered per step (A's streak metric unchanged; A, A-away and C rendered with it), a
     guard against nonsense timer results, and `__vol.gt.rect`. DPR 1 GTs: A ≈ 520 s, A-away ≈ 390 s, C ≈ 110 s (T12's
     A: 1 h 43 min). Next: a per-pixel iteration count of the GT lighting marches (lighting.glsl.ts, T16).
263. **cloudAtSun retuned for takram's scale** (`sun-cell.ts`): altKm 2.2 → 1.9, edgeShift 0.8 → 0.4. With 3.3 km cells
     the forced edge is lobed, and at 2.2 km it covered B's limb before the disc centre at every shift. Dev probe: B
     centre T 0.374, limb 0.927; A covered 0.075 × clear. e2e thresholds unchanged; `lab-cloud-at-sun` passes 3/3.
264. **T15 costs GPU time on cumulus** (`lab:gpu`, `.shots/volumetric-lab/T15/gpu.json`, layered, mean + compositor):
     desktop high A / B / C 5.64 / 6.07 / 3.91 ms (M3 4.78 / 4.97 / 4.04); mobile low 3.08 / 3.30 / 1.84 ms (M3 2.84 /
     2.65 / 1.74), so A and B are now over mobile's 3 ms. Slowest frames: desktop high to 33.7 ms (B), mobile low to
     15.9 ms (B). The sources are the doubled coverage (more marched cloud), the gate's extra SHAPE read per probe and
     sample, and 128³ SHAPE on medium/low. The budget stays the owner's decision (#254); T15 does not trade the field
     the GT defines for it.
265. **bodyStd ≥ 1.5× M3's GT is missed** (frame 1.00×, crops 1.1–1.4×; darkBody 0.0795 → 0.0762). The new field's
     lobes show at 100% in A's shaded underside (g4), where M3's had one smooth belly, but the dark bodies' contrast is
     set by the lighting (ambient, sky-light: T16), not by the density's scale. Not chased further in T15's files.

## Volumetric clouds lab: T16 directional sky light, CIE overcast, fireflies (2026-11-29)

266. **Sky light by direction: 9 RGB L2 spherical harmonics, projected on the CPU.** `src/lib/sky/volumetric/sky-sh.ts`
     ports `skyGradient` (gradient, glow, T16's anti-sun horizon, T10's aureole; 0 below the horizon, which is the
     ground bounce's), projects it onto 1024 Fibonacci directions (256 left the peaked aureole's share 2–4% off), and
     convolves to irradiance (band weights π, 2π/3, π/4). Uniforms `uSkySH0..8` (types.ts); the renderer recomputes
     them on every `setState` and otherwise at most once a minute when the input changes (`createSkySh`; < 1 ms).
     `renderer.ts` is outside T16's list: 6 lines (the import, the cache, the uniforms, the `setState` refresh), like
     T12's #226. Tests (`vol-sky-sh.test.ts`): a constant sky gives π·L everywhere; a +x-bright sky lights +x > −x; the
     1024-point projection matches a 400k-point one within 2% for A, B and C; every GLSL literal it mirrors is pinned.
     L2 truncation against the exact cosine integral: ≤ 6% per channel on A and C; on B the thin horizon band (100× the
     zenith) rings +26% into the zenith normal's red (≤ 3% elsewhere).
267. **The sky term: E(n_eff) / π × 0.25 × (0.5 + 0.5 h)**, n_eff = normalize(up · h + (−rd)(1 − h)): tops see the
     zenith sky, the sides and base the camera shows see the sky behind the camera. `LIGHTING_SKY_SCALE` 0.25 keeps
     takram's E/4π and its height grading, so an even sky lights the tops exactly as T12's fixed mean did
     (`LIGHTING_SKY_W` removed). The ground bounce takes E(up).
268. **B's orange fill was the aerial perspective, not the sky light** (the brief's cause was wrong). T12's fixed sky
     mean at 16:45 is blue (≈ 0.028, 0.038, 0.114, hue 225°). On B's model reference (DPR 1), shaded bodies: baseline hue
     22–28°, sat 0.67–0.76; haze off 256–342°; sun off 22–27°; sky off 29–30° (more orange); ground off unchanged.
     `applyAerial` hazed every cloud toward the sun-side horizon colour (with the glow) at ≤ 2° elevation, whatever the
     ray's elevation, and at dusk that colour is 30–50× a shaded body.
269. **A cool anti-sun horizon at sunrise and sunset** (`background.glsl.ts`, outside T16's list; T15 doesn't touch it).
     The brief assumed one; the gradient was sunset orange in every azimuth, so a directional sky light lit B's sides
     orange-red (hue 357–18° with the haze off). With the glow only (sun −8° → 10°): (1 − cos Δaz)/2 from 0.25 to 0.85
     turns the horizon from `uHorizonCol` to `uMid` × 1.6 with 0.3 of `uHorizonCol` left in (blue-violet, the Belt of
     Venus' warmth). No new hex. By day nothing changes (A, C identical). `sky-sh.ts` mirrors it; the test pins it.
270. **At dusk the haze takes the sky's colour at the ray's own elevation** (mixed in by the glow curve; by day #224
     holds unchanged). The warm horizon is forward scattering, which an elevated ray at a wider angle to the sun
     doesn't get. Tried and dropped: takram's height haze (1 km scale height): A's bodyStd fell 0.172 → 0.152 (more flat,
     distant clouds survived the thinner haze into the metric's segmentation, 344k → 467k cloud px), outside the 10%.
271. **C: CIE's overcast falloff on the stratus diffuse term**, × (1 + 2μ)/3, μ = rd · up (`LIGHTING_DIFFUSE_LIMB` 1):
     light leaving a thick deck's base is limb-darkened (Eddington's (1 + 1.5μ)/2.5 is within 6%). The deck was flat:
     10–20° over zenith 0.85 (linear luminance), now 0.57; the zenith is unchanged (factor 1). The brief's 0.3–0.45
     is below CIE's own value for that band (0.51 mean over 10–20° before haze); 1.35× CIE still reads 0.47 (the haze
     holds the low bands up), so T16 keeps the physical factor and reports the miss. The sun term is ~99% of C.
272. **Fireflies: the short march toward the sun.** Switched off one at a time on C's real-time frame (DPR 1, frozen):
     secondary march off → 0 specks (37 before), BSM lookup off → 470, ground bounce off → unchanged. Its 3 jittered
     point samples (50 m → 400 m) spread a deep deck's τ widely; through the octaves and the two-stream term a low τ is
     a bright sample, and the real-time history (4 frames) doesn't average it out. Fix at the source: the light's τ
     never falls below 0.9 × the shadow map's smooth estimate of the whole path from the sample
     (`LIGHTING_TAU_FLOOR`). A floor of 0.5 changed nothing (the tail isn't holes, it's spread). C: 0 specks, 0 px
     above 1.1 × the reference's p99.9 (worst 1.05×); the reference's mean −0.8%; A and A-away within 3% (T16 hand-off).
273. **B after T16: partial.** Shaded bodies on the upper crops moved from 22–24° (orange) to 242–266° (blue-violet);
     the lower crops sit at 327–343° and the lower right at 20° (low cloud inside the glow, 20–40 km of haze toward the
     sunset); saturation 0.27–0.39 everywhere, against < 0.25. Rims stay warm (22–34°). Not tuned further: the rest is
     the anti-sun sky's colour, a look decision for the sky (`background.glsl.ts`), not lighting. Judged from real time
     and the model reference only: B's GT loses its WebGL context even at 720×450 DPR 1 with the watchdog off.
274. **GPU cost of T16:** one SH evaluation (9 MADs) and a second shadow-map fetch (the τ floor) per lit sample. B
     desktop high +0.57 ms over M3 (4.07 → 4.64 layered), every other cell within the ±0.5 ms noise; C is cheaper
     than M3 (3.16 → 2.63). Desktop stays over budget as in M3 (#254); mobile low with comp stays under 3 ms.
275. **How T16 measured:** everything at 1440×900 DPR 1, frozen (`freeze=1`); ground truths `gt=1` on an idle machine
     with Chrome's GPU watchdog off; the zenith band via a temporary camera-pitch hook (65°), reverted before the
     commit; fireflies = pixels above 1.1 × the GT's p99.9 per crop of the 3×2 grid, plus 7×7-median specks; body
     hue = pixels with T < 0.1 at or below the crop's median luma. The probes live in `.scratch/t16/` (not committed).
     C against its GT: 0 px over (646 before the fix), frame mean +1.4%, zenith +18% (the two-stream term).

## Volumetric clouds lab: T17 review tooling, seed sweep, ground-truth runner, tier consistency (2026-11-29)

The detail is in `docs/volumetric/TASKS.md` (T17) and `docs/volumetric/handoffs/T17.md`. T17 wrote this section itself,
in the number range the conductor reserved for it (#276–#285).

276. **The seed sweep reads the mean of 16 whole frames, not the tier's own pipeline.** `pnpm lab:seeds` loads each seed
     at 720×450 DPR 1, tier high, frozen, with `&seed=<n>&debug=transmittance` as the task named, and three params more:
     `scale=1&reproject=0&accum=16`. Every px of the frame is marched on its own, each frame is whole, and the reading is
     the renderer's mean of 16 frames. It is still the high tier's model (192 steps, 128³ SHAPE, 512² shadow map).
     - Why: on the tier's own pipeline (0.35 cloud target, jittered history) a reading is not a property of the field.
       Seed 68, state A: nearest edge 4.44° in one run of the 200-seed sweep and 3.33° in the next, 2.80° and 2.47° at
       1440×900, 2.84° with this sweep. A wisp beside the sun that the 252×158 target loses at one moment and keeps at the
       next decides whether the "nearest edge" is it or the next cloud, degrees away. Seed 68 was that first sweep's
       first seed; it fails the 3–6° criterion.
     - One whole frame is not enough either. `reproject=0` marches every px each frame, but the march's start is blue-noise
       jittered per frame (`uFrame`): the nearest edge px moved by one between two runs (5 of 12 seeds identical), and a
       wisp thinner than the step is hit by some frames and missed by others (seed 68: 1.84° on one frame). The mean of 16
       read identically on 12 of 12 seeds, twice.
     - `LIVE=1` reads the tier's own pipeline instead (mode `live`), for that comparison; the first sweep's files are kept
       as `seeds/<sources8>-A-live.json` and must not be used to choose a seed.
     - The reading is at 720×450, as the task fixed it. A wisp under 2 px there reads further away than at 1440×900 with
       the same settings: 0.43° on seed 182, 0.42° on seed 72 (single frames). Look at the top seeds at review size.
277. **How the transmittance view is read.** `marchDebug` returns T as rgb with alpha 0, and `reprojectComposite` passes it
     through `displayColor`, so a byte is `srgb(shoulder(T))`; the sweep inverts both (`transmittanceOf`). Measured, one
     byte level is 0.006 of T near 0.5 and 0.014 near 0.9, where the shoulder and the top of the sRGB curve compress it:
     byte 240 reads T 0.888 and byte 241 reads 0.902, so a sun at the 0.9 threshold is told to about 0.007. The sun's px is
     computed (`sunPxOf`, #237: `window.__vol` exposes no sun position). `nearestEdgeDeg` is the exact angle between the
     sun's direction and the ray through the centre of the nearest px above the horizon with T < 0.5 (px per degree is not
     constant in a pitched 60° camera: 5.9085° from A's sun to the px at +33, +27); `coveredFraction` is the share of the
     px above the horizon row (round(0.82 · h)) with T < 0.5. Covered means T < 0.5, the edge's threshold, since the task
     named no second one. The T = 0.5 contour lies up to half a px (0.06°) nearer the sun than that px's centre.
278. **The sweep's first numbers are the baseline for M4.** On M3's model, state A, seeds 1–200, 4.5 min: 11 qualify:
     182 (4.17°, 0.348 covered), 158 (4.94°, 0.357), 106 (4.96°, 0.361), 15 (4.97°, 0.304), 64 (3.99°, 0.449), 144 (3.99°,
     0.459), 116 (5.09°), 161 (5.27°), 72 (3.14°), 45 (5.87°), 99 (5.96°). The edge is the binding constraint: 81 seeds
     have the sun covered, and of the 119 with a clear sun 89 have their nearest cloud more than 6° away, 10 under 3°, 20
     in range, and 9 of those fail coverage. Over all seeds the edge is 0.07–32.9° (median 4.48°) and coverage 0.14–0.62
     (median 0.39). The field changes in T15: run it again, and compare with `seeds/d4db39f3-A-full.json`.
279. **A ground truth is keyed by a hash of the model, and skipped when it exists.** `pnpm lab:gt` writes
     `.shots/volumetric-lab/gt/<state>-<hash8>.png` and a JSON sidecar (frames, time taken, the hash and every source's
     digest, the URL, the viewport). The hash is SHA-256 over the GLSL modules (`src/components/sky/volumetric/*.glsl.ts`,
     name order) and `noise-gpu.ts`, each as its path, a NUL, its bytes and a NUL, then the state's lab URL (path and whole
     query). A state whose files exist with the current hash is skipped: the hours go once per model. The hash is the
     task's list and nothing more: a change in `weather-map.ts`, `noise/*.ts`, `scene.ts`, `types.ts` or the GT passes in
     `targets.ts` re-keys nothing (Request 1 in the hand-off). A unit test ties the list to `GLSL_CONTRACT`.
280. **The ground-truth runner has no overall timeout, and a lost context is an error.** `lab:gt [A A-away B C …]
     [--keep-going]` renders one state at a time at DPR 1, 1440×900, waits for `window.__vol.accumReady` for as long as it
     takes, and prints the renderer's progress every 30 s (sweeps folded, the sweep in progress, the last sweep's time and
     the mean's, the time left). A lost GPU context (the canvas's `webglcontextlost`, or `gl.isContextLost()`) exits with
     code 1 and writes nothing: a mean of blank sweeps is not a reference. `--keep-going` goes on with the next state on a
     fresh page and still exits 1. A page that stops answering for five minutes is an error too. The capture hides the
     lab's chrome (the controls pill, Next's dev indicator): the dark pill would sit in the reference. B is named by
     default although its ground truth loses the context on macOS every time (T12): `lab:gt A A-away C` skips it.
     Verified on the exported core at 360×225 and 180×113 (a 64-sweep mean each, 5 m 44 s and 5 m 03 s) and with a forced
     loss (`WEBGL_lose_context`, rejected at 12.5 s); the command's loop, skip and usage branches on a real C at
     1440×900, which was stopped at sweep 18 of 64 after 28 min with two other sessions rendering on the same GPU (its
     sweeps ran 48–260 s against T12's 32 s alone). T17 completed no ground truth at full size.
281. **`lab:shots` pairs its `-gt` states with `lab:gt`'s files instead of rendering them.** This retires #239's
     15-minute wait and #250 (3). `pair-<state>-gt.png` is at DPR 1, the ground truth's scale: the live high-tier shot's
     crops box-filtered to 300×300 beside the ground truth's (the live crops start on even device px, so the 2×2 box is
     exact), the two 150-px bands under them. It uses the newest file in `gt/` whose hash is the working tree's sources';
     a ground truth of another model is named in the skip line, never paired. Naming a `-gt` state also shoots the live
     cell the pair needs (the state, high tier, 1440×900) when the run hasn't it. Nothing renders a ground truth in
     `lab:shots` any more, so `sheet.png` has no "ground truth" section.
282. **Tier consistency is measured on 8×8 box means of luma, with no gate.** `pnpm lab:tiers [states]` captures the high,
     medium and low tiers of each state at 1440×900 DPR 1, frozen, one seed (`SEED`, default 1), reduces each to whole 8×8
     block means of Rec.709 luma kept in floats, and reports medium against high and low against high: mean |ΔL| and p99,
     in % of luma, over the block rows above the horizon and over the whole frame. On M3's model (sky, mean / p99):
     A 3.83 / 47.2 and 3.93 / 47.8; A-away 3.02 / 37.3 and 3.04 / 37.3; B 1.23 / 16.9 and 1.23 / 17.3; C 0.57 / 2.8 and
     0.59 / 2.8. Medium and low read alike and far from high because they share the 64³ SHAPE noise against high's 128³
     (M3 #252); C's deck is the same field on every tier. These are the before, for T15.
283. **One file outside the ownership list: `tests/unit/vol-lab-tools.test.ts` (26 tests).** It tests the pure parts of
     the three new modules (the hash and the ground truths on disk, the view's decode, the angles, the criteria, the block
     means), as T9's and T13's tests do theirs, and it is what typechecks them under `pnpm typecheck`: the `.mts` probes
     are outside `tsc`'s include (T9 R3). A new file, so it collides with no task; the conductor can drop it.
284. **`LabState.seed` needed no change.** The task's conditional did not fire: `seed` was already a URL parameter (int32,
     default 1, round-tripped in `vol-lab-state.test.ts`) and `sceneFor` already passes it to `WeatherMapParams.seed`.

## Volumetric clouds lab: T18 frame-time spikes, outline quality, budget (2026-11-29)

286. **T18 merges T15 and T16 as committed, though neither is done.** The precondition failed (T15: no handoff on
     `vol/T15-noise-scale`, commit marked partial; T16: handoff says partial). The owner chose to merge anyway. T15's
     session was still live, so its uncommitted work in `../rp-T15` (handoff, DECISIONS #256–#265, a `gt.ts` change,
     `tsconfig.json`) stays out: merge `vol/T15-noise-scale` again once it lands. Both merges were textually clean;
     T15's `NOISE_SIZE` and T16's `uSkySH0..8` are independent and kept as written. T18's perf work is not started.
287. **Per-pass GPU timing is opt-in and debug-only** (`&passes=1`; `SEGMENTS` behind renderer.ts's own `DEBUG`
     constant, #120). `PassContext.mark(label)` ends the frame's running timer query and starts one for the pass
     (queries can't nest); the background canvas reports its draws by frame (`BackgroundLayer.drain`). `__vol` gets
     `passTimes` (per pass), `frameStats` (both canvases per frame: mean, p99, max, frames over 8 ms) and `spikes`
     (the 12 slowest frames, by pass). **Split queries do not add up on ANGLE/Metal:** A high read 5.37 ms with one
     query a frame and 9.54 ms split, so per-pass values show where time goes, never the budget; `frameStats`
     without `passes=1` (one query a frame + the background canvas) is the budget's per-frame number.
288. **What lands in M3's 14–18 ms frames: shadow-map cascades, then the background refresh.** T14's schedule,
     desktop high, one query a frame: a whole-cascade frame costs A 10–24 ms, B 23–37 ms (the far cascade dearest
     per draw); a background frame 11–21 ms over both canvases; march + resolve strip frames 3–6 ms. (Measured with
     the GPU shared with a browser tab; T14 read the same order at 1.4× less.)
289. **The schedule (T18):** a stale cascade is drawn in `TIERS[tier].bsmTiles` row tiles, one a frame, into a scratch
     target with its first frame's light, field offset and clock, and blitted into the atlas only between two marches;
     a tile may share a frame with march/resolve strips. A background refresh (layered) is drawn in `bgStrips` row
     strips into back buffers on both canvases with one clock and swapped in one frame. A frame never draws a
     background strip and a shadow-map tile; when both want one they take turns. Refresh triggers unchanged (T12:
     0.5 texel, 0.1°); the single output keeps T14's whole refresh on a frame of its own. `sched=t14`, `bsmtiles`,
     `bgstrips`, `bsmsize`, `sharp` are TEMP lab overrides for the comparison (with T14's, #247). **Conflict, for the
     owner:** at T12's triggers the shadow map's total work on high is ~1.2–1.8 ms per frame (A–B, wind 15), so a
     ≤ ~1 ms-per-frame cap means cascades lag their trigger instead of meeting it; at 16 tiles, sharing frames with
     the background strips, a cascade lands 16–32 frames (0.3–0.5 s) after its trigger.
290. **Outline comparison (A, 1440×900; reference = the scale-1 mean, `scale=1&reproject=0&accum=64`, because T15's
     ground truths are not on its branch).** None of (a) 4×4@0.5, (b) 2×2@tier scale, (c) 4×4 + sharpness 8–24 and a
     wider variance clip passes every criterion on any tier: **p99 ≤ 10% fails everywhere** (best 15.9%), and **the
     lattice ≤ 0.0070 is unreachable on T15's field: the reference itself reads 0.0082 (0.5 grid) to 0.0178 (0.25)**.
     Read against the reference on the same grid, the sharper configurations (a, b) add ~25% lattice and are the only
     ones with every crop's mean |ΔL| ≤ 3%; the softer (base, c) add none and miss ΔL. Sharpness alone moves little
     (edge 3.67 → 3.49, ΔL unchanged). M4: restate the lattice gate relative to a reference.
291. **Tier configurations, chosen on quality with T14's costs** (the owner chose not to wait for a quiet GPU):
     high **2×2 @ 0.35** (edge 2.83 vs ref 2.10, ΔL 1.35 / worst 2.37%; T14 ~5.4 ms + 0.5 for the spread, about (a)'s
     5.9 with better ΔL and edges); medium **4×4 @ 0.3** unchanged (the only desktop configuration T14 measured under
     4.0 ms; its worst crop misses ΔL, 4.46%); low **4×4 @ 0.25** unchanged. Low at 0.35 is better (worst crop 5.38 →
     3.83%, lattice 1.05× ref; T14 2.60 ms mobile) but moves e2e `lab-cloud-at-sun` "B: cloudAtSun=edge" (run at
     tier low) past its bound, edge centre 0.652 against < 0.651, 3/3: the forced edge (sun-cell.ts, T8/T15) is tuned
     to 0.25's reconstruction. Retune the edge (T15's file) or the band (an assertion change), then take 0.35. 2×2 @
     0.25 spread would be ~3.06 ms. All three: unverified by a T18 `lab:gpu`.
292. **High keeps a 512 shadow map.** 256 would cut its work ~8× (4× per draw, half the triggers), but costs B mean
     |ΔL| 0.82 → 1.43% and its worst crop 2.27 → 4.22%.
293. **Auto starts desktop on medium** (`resolveTier`): T14's best desktop-high configuration was 4.62 ms mean
     against the 4.0 budget, and T18's schedule moves work between frames without removing it. High is an explicit
     choice. Coarse pointers stay on medium (mobile medium was ~3.2 ms with the compositor in T14: over 3, for M4).
294. **GPU_TARGETS is the owner's budget** (desktop mean 4 / p99 6 / max 8 ms, mobile mean 3 / max 8, + compositor);
     `lab:gpu` prints both-canvas `f.p99` / `f.max` and names the limits missed (`OVER mean|p99|max`), and judges
     desktop medium by the desktop budget.
295. **T18's GPU numbers are pending.** The GPU was shared all session (T15's ground-truth renders until 09:08, then
     a browser tab at 60–130% CPU): every timer segment read 6–8 ms whatever it drew, so per-tile and per-strip costs,
     the budget verdict and the 8 ms cap are unverified; the owner chose to finish without them. Rerun on a quiet GPU:
     `LAB_URL=… pnpm lab:gpu` and `.scratch/t18/passes.mts` (T18 vs `sched=t14`). Also for M4: T15's
     `vol-gt.test.ts` "debug rects" test runs ~4 s against vitest's 5 s timeout (timed out once under load); and the
     model hash (T17) keys on `reproject.glsl.ts`, which the ground truth doesn't use, so T18's uniform re-keys every
     ground truth. T18 also filtered the hash to GLSL_CONTRACT modules (T15's `debug-views.glsl.ts` broke T17's test).

## Volumetric clouds lab: M4 merge and review of T15–T18 (2026-11-29)

296. **Merge order: T17, T18, then T15's tip.** T18 is partial (no clean GPU numbers) but its code is complete and
     green, and the scheduling and tier configurations this round documents are T18's, so it was merged rather than
     T15 + T16 alone. T18 carried T16 whole (`2abae0a`) and only T15's first, partial commit (`d3d0576`), so
     `vol/T15-noise-scale` was merged after it for `ec5d4d5` (the GT's footprint-scaled, jittered fine step: GT-only
     code in `march.glsl.ts`, `gt.ts` and `types.ts`) and `60e9beb` (T15's hand-off and #256–#265). Conflicts were in
     `DECISIONS.md` and `TASKS.md` only, resolved in task order. Gates green after each merge (606, 624, 624 tests).
     Review fixes: T18 committed its dev server's `.next-t18` lines in `tsconfig.json` (outside its files; reverted);
     T15's "debug rects" unit test made 1.3 M `expect` calls (~4 s against a 5 s timeout) and now asserts once
     (1.4 s). #285 is unused (T17 stopped at #284, T18 started at #286).
297. **A's seed is 168.** `pnpm lab:seeds A` on the merged field: 2 of 200 seeds qualify (sun T ≥ 0.9, edge 3–6°,
     covered 0.30–0.46): 168 (edge 4.52°, 0.424 covered) and 21 (4.32°, 0.421). Re-read at 1440×900 (T17's warning
     about 720×450): 168 at 4.48°, 0.427, sun T 1.000. Seed 1 now covers A's sun (T 0.41 at 1440×900). The edge binds:
     186 of 200 fail it (median nearest edge 0.93°). `LAB_PRESETS.A.seed` and `LAB_DEFAULTS.seed` are 168 (the
     defaults are A: `vol-lab-state` tests), B and C pin `seed: 1`, so B, C and their e2e are unchanged. `lab:shots`
     and `lab:gpu` build their URLs from `LAB_PRESETS`, so the seed is in every A and A-away URL (`lab:shots` throws
     if it isn't). Bug found and fixed: `lab:tiers` drew every state on one seed (`SEED`, default `LAB_DEFAULTS`'),
     which would have put B and C on A's seed; it now uses each state's preset seed unless `SEED` is given.
298. **Approximation error (M4, real time against `lab:gt`, 1440×900 DPR 1, frozen, single output, 4×4 box, Rec.709
     luma; per crop g0–g5 + band; targets mean ≤ 3%, p99 ≤ 10%).** C passes on every tier (mean ≤ 0.90%, p99 ≤
     3.3%). A fails p99 on every tier (high 6/7, avg 19.9%) and its mean on medium (g2, g3) and low (5/7); A-away
     fails both on every tier (high mean > 3% on g0, g3, g5 and the band). **Most of it is the model, not the
     pipeline:** the model alone (scale 1, no reprojection, accum 64) against the GT reads A mean 1.44% avg with p99
     5.5–27.3% (6/7 over), and A-away 2.74% avg with g0 4.49% — its sunlit sides are **3–4% darker in luma than the
     GT** (g0 0.520 vs 0.557), i.e. the 3-step + shadow-map light underestimates what the brute-force light march
     gives on sun-facing flanks. The pipeline (high against the model) adds 0.2–1.75% mean and 4–20% p99. The model
     alone also has a hard horizontal shadow band through A's upper body that the GT doesn't (`M4/rt/A-ref.png`,
     y 150–200). Data: `.shots/volumetric-lab/M4/gtcmp.txt`.
299. **The budget is missed (M4 `lab:gpu`, `M4/gpu.json`).** Desktop high A / B / C 7.78 / 9.80 / 5.32 ms (sum +
     comp), desktop medium (auto's default) 5.59 / 7.02 / 3.93, mobile low 3.47 / 4.47 / 2.01; every desktop cell has
     frames over 8 ms (A high 102 of 290, max 24 ms); only mobile low C meets the whole budget. Attribution
     (back-to-back, same cell, desktop high): the 2×2 pattern costs +1.3–2 ms against 4×4; T18's tiled schedule
     +0.3–0.8 ms mean against `sched=t14`, while lowering C's p99 from 14–15 to 8–10 ms but not the max. A-high 4×4 on
     T14's schedule reads ~5.0 ms, matching T15's 4.84 + comp: the GPU was not badly shared (Dia at 30–47% CPU in the
     background). Not tuned in M4: the task is review. Levers, in order: high back to 4×4 (or 2×2 at a lower scale);
     cheaper march strips (A's over-8 frames are ordinary march/resolve frames, a third of them); T18's
     schedule only where it cuts the max (C), else `t14`; T15's coverage gate's extra SHAPE read.
300. **Tiers show the same clouds** (`lab:tiers`, preset seeds, 8×8 box means, sky above the horizon, medium / low
     against high, mean / p99 %): A 1.56 / 18.7 and 1.87 / 22.4; A-away 1.86 / 15.4 and 2.14 / 18.3; B 0.93 / 13.0
     and 0.99 / 13.6; C 0.35 / 1.7 and 0.38 / 1.8 (T17 on M3's field: A 3.83 / 47.2). T15's one noise size did it.
     No gate is set; the p99s are outlines (scale and pattern), not other clouds.
301. **M4 verdict: the lab is not signed off.** PASS: B's shaded bodies blue-grey to violet (upper clouds), A's sun
     visible with a cloud edge nearby (seed 168), C has no specks, tiers agree, no horizontal lamination on cloud
     sides, no "pill" cloud on B's masked horizon, e2e 9/9. FAIL: the budget (#299), A and A-away's approximation
     error (#298), lobes in A's dark bodies (flat grey bellies, in the GT too), stair-stepped bright rims on B (desktop
     high), hatched grain in mobile high's bodies and smeared vertical bands on mobile low, speckle in lit cloud (A-away, A high), mobile reads as white blobs with hatched grey interiors, C dull
     mid-grey rather than luminous, A-away's medium and low tiers with bases brighter than tops (baseTop 1.11 /
     1.21). Model error is pending: `refs.json` is empty. Details and shot paths: `TASKS.md` M4.
302. **Still open from T17:** the model hash covers the GLSL contract modules and `noise-gpu.ts` only. `sky-sh.ts`
     (T16's CPU sky light, which the GT uses), `weather-map.ts`, `noise/*.ts`, `scene.ts`, `gt.ts` and the
     `types.ts` constants change a ground truth without re-keying it. Not changed in M4 (it would re-key the GTs just
     rendered); extend `modelSourcePaths` in the next round, and delete `gt/` after any change to those files until
     then.

## Volumetric clouds: I1 home preview behind NEXT_PUBLIC_SKY_VOL (2026-11-29)

303. **A build flag, a module constant, a literal at the import, a bundle check.** `NEXT_PUBLIC_SKY_VOL` is in
     `next.config.ts` `env` (folded like `NEXT_PUBLIC_E2E` and `NEXT_PUBLIC_SKY_DEBUG`, #120). `SkyRenderer.tsx` keeps
     a module constant `VOL` and guards every new branch with `VOL && volOn` (`volOn`: `?vol=0` keeps the existing
     sky in the same build). The constant alone was not enough: with it folded to false Turbopack still emitted the
     home layer's chunk and kept its loader in the renderer chunk (+0.1 kB), because it decides chunking before the
     minifier removes dead code. The `import()` is therefore guarded by the env comparison written out at the import
     itself (`process.env.NEXT_PUBLIC_SKY_VOL === "1" ? await import(...) : null`), which Turbopack evaluates; the
     default build's renderer chunk is back to T18's 34.7 kB. `scripts/check-bundle.ts` fails a default build when
     the home layer's marker (`VOL_HOME_MARKER`, "sky-vol-home") is in any client chunk, or a volumetric renderer
     marker ("[vol] tier", "VOL_EARTH_R") is in a chunk any page other than `/lab/*` loads. The lab route's own chunk
     holds the renderer in every build (its page 404s in production but its client chunk is emitted; T0's gate), so
     it is excluded from the second check. A VOL build only reports the volumetric chunks' size.
     **The seam:** `CloudLayer` (`src/lib/sky/volumetric/cloud-layer.ts`, types only): `mount(container, layers,
     initial)` / `setState(VolSkyState)` / `setTier` / `destroy`. `VolSkyState`: time, sun and moon directions (arc)
     with their real elevations, the moon's phase, colours, type, coverage, precipitation, wind speed and direction,
     seed, reduced motion, and the camera (horizon row, FOV, azimuth). The volumetric implementation
     (`src/components/sky/volumetric/home-layer.ts`) runs the lab renderer unchanged in its layered output; everything
     specific to it (LabState, the scene, tiers, pause) stays behind the interface, so a baked-plate compositor can
     implement the same one.
304. **Weather → clouds (`from-weather.ts`).** /api/sylhet gives the total cloud cover only (Open-Meteo `cloud_cover`;
     no low/mid layers), so coverage maps from it. Type: cumulonimbus for WMO 95–99; stratus at cover ≥ 0.85 or WMO 3,
     45/48, 51–57; else cumulus. Coverage: cumulus = cover clamped to 0..0.8 (the field's coverage reads as the share
     of sky covered: the lab's A, 0.38, covers 43%; above 0.8 the density's broken-sky ramp turns into a deck);
     stratus 0.9 + 0.1 × smoothstep(0.85, 1, cover) (C is 0.95); cumulonimbus 0.55 + 0.25 × cover. Precipitation
     max(1 − e^(−mm/5), a floor per condition: drizzle 0.1, rain 0.4, heavy rain and thunder 0.7), so `?wx=rain`
     rains when the API's mm are 0. Wind: the API's km/h (clamped to the lab's 0..60) and its FROM bearing, which is
     the lab's convention (270 drifts toward +u). Seed: FNV-1a of the Dhaka date: one field per Dhaka day, changing at
     Dhaka midnight. A daily seed is not screened like A's 168 (#297): some days put a cloud on the sun.
305. **The sun and moon come from the arc, not the sky.** The home page draws them on its stylised arc (8–92% of the
     width). In VOL mode their on-screen positions (the particle layer's: the model's arc points) are un-projected
     through the volumetric camera (`home-view.ts unproject`, the inverse of `viewRay`), and that direction is
     `uSunDir`/`uMoonDir`: the disc in `background.glsl`, the key light, the shadow map and the anti-sun horizon. The
     real elevation (suncalc) still drives the sun's colour, its irradiance and visibility (`uSunColor`,
     `uSunVisible`), the aureole's strength, the glow and night curves (`uSunElev`), the stars' alpha and the sky
     colours. **The arc direction is used for consistency with the visible sun, not physical azimuth:** at 11:00 the
     arc puts the sun higher on screen than its real 40°, and at sunrise on a desktop the arc's horizon is 8% of the
     viewport above the stage's foot, so the light comes from ~27° up while the colour says 0°. Side effect: the
     background's star field turns with `uSunDir`'s hour angle, so its rotation follows the arc too.
306. **Camera on the home page's horizon.** It faces south (azimuth 180°: east left, west right, the home sky's screen
     convention). Its pitch puts the level ray on the existing atmosphere's horizon at scroll 0, at each breakpoint:
     the viewport bottom with the fixed band (`flatHorizon`, gutter and centre modes: pitch 30°), and in scene mode
     (< 1100 px with the stage) the stage scene's far hills (`docTop + SCENE_HORIZON × height`, the tracker's ground
     line at scroll 0). Vertical FOV 60° (the lab's): the atmosphere is a screen-space gradient with no projection, so
     its only angular scale is the discs, and at 60° `background.glsl`'s sun and moon are the particle layer's 16/14 px
     at 900 px tall and ~13/12 px at 812 (its phone sizes 13/12). The celestial layer never scrolls, so the camera
     doesn't: in scene mode, once the stage has scrolled away, the rows below the horizon show the volumetric
     background's ground colour where the old atmosphere switched to its "away" sky (a known difference; I1 hand-off).
307. **Layers and lifecycle in VOL mode.** The volumetric background canvas takes the atmosphere's canvas (z −3) and
     the cloud canvas the flat clouds' (z −3, later in the document), both under the particles (z −2). The atmosphere
     and the flat clouds are not created (so their clouds, fog, horizon glow, rain curtains and lightning are off), the
     lightning scheduler doesn't run (no bolts, sheet flashes or landscape rim), and the particle layer draws no arc,
     sun, moon or stars (`deck: 1`, `moonVisible: 0`) but keeps birds, planes, meteors and rain. The landscape, the
     scene slots and the grain are unchanged; the first-paint fallback hands over when the volumetric layer has drawn
     3 frames (or failed), so the CSS stars don't vanish before the volumetric ones arrive; the landscape hand-over is
     the same. `setState` resets the renderer's temporal history (D8), so the renderer gets a new state only when its
     key changes (`volStateKey`: directions to 1e-3, colours, weather, horizon), at most every 100 ms during a scrub,
     and once more when it settles (a trailing timer); live, that is about once a minute. Reduced motion: the clock and
     drift freeze (`LabState.freeze`), the renderer draws for 2.5 s after each state (the 4×4 history fills) and then
     holds the frame. Tier: `auto` (medium on every pointer, T18 #293, stepping down on slow frames); `?tier=` in VOL
     builds. Two additions to the renderer's API, inputs only: `RendererOptions.scene` (applied after `sceneFor`, at
     start and on `setState`) and `VolRenderer.setPaused`. The cloud model, lighting and pipeline are untouched.
308. **Backing in VOL mode: one conservative cloud, no clearing.** `backing.ts` doesn't model the volume, so in VOL
     mode its scene gets one cloud span over the whole viewport (whenever coverage ≥ 0.05) with the brightest
     plausible volumetric cloud for the real sun elevation and type (`home-backing.ts`, from `lighting.glsl.ts`'s
     constants, pinned by a test): cumulus/cumulonimbus a sunlit face at τ = 0 seen side-on (the 8 octaves at cos θ 0)
     plus the sky light; stratus the deck's base at the brief's least deck τ (30) through the two-stream diffuse term
     at the zenith; through `displayColor`. Noon cumulus reads (255, 255, 254), 16:45 (255, 225, 129), the 13:00 deck
     (144, 141, 135) (brighter than M4's measured ~0.35 luma deck, so it errs toward backing). There is no text
     clearing (a volume can't be thinned behind text: `startBacking(…, { clearing: false })`), so the cloud counts at
     full alpha. The rules, the halo curve and `decide()` are unchanged. Consequence: by day every loose text element
     wears a chip (the hero's four wear the 0.9 halo while a scrub runs, which does not reach 7:1 on a white cloud).
309. **Measured, not budgeted (VOL builds).** `NEXT_PUBLIC_SKY_VOL=1 pnpm build` + `NEXT_PUBLIC_SKY_VOL=1 pnpm
     check:bundle`: up-front sky JS 10.6 kB (budget 13.0), renderer 35.4 kB (**over** the 35.0 budget by the VOL
     branches), and the volumetric chunks loaded after the renderer 47.3 kB gzip (2 chunks: the home layer and the
     lab renderer it shares). Budgets were not changed: a VOL build is a preview, and `check:bundle` fails it on the
     renderer budget by design. A default build: 10.6 / 34.7 kB, no volumetric chunk. `pnpm home:vol` on the VOL
     build (Apple M2, auto = medium, 11:00 partly; both canvases per frame, mean / p99 / max): 1440×900 DPR 2 top
     3.76 / 15.3 / 17.2 ms (23 of 313 frames over 8), scrolling to the footer 4.25 / 10.8 / 10.8; 375×812 DPR 3 top
     3.27 / 7.0 / 8.5, scrolling 3.77 / 9.3 / 13.0. No main-thread task over 50 ms while scrolling (longest 28 ms),
     59 fps. Against the lab's budget: the mean is under 4.0 ms at 1440×900 (the budget's cell is 1920×1080), "no frame over
     8 ms" fails, as M4 found.
     A VOL build exposes `window.__vol` (the renderer's hook) in production: acceptable for a preview, not a release.
