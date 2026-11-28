/**
 * The frame's passes (owner T7). Contract: CreatePipeline in types.ts; the GLSL side is reproject.glsl.ts.
 *
 * At most MARCH_HZ times a second (time-based, on the real clock):
 *   1. march      a quarter of the cloud target (one pixel per 2×2 block, Bayer order) → `march` (RGBA32F, packed)
 *   2. resolve    the previous cloud target, reprojected with the wind and clamped, + the fresh samples → the next
 *                 one (RGBA16F at TIERS[tier].scale × the drawing buffer; ping-pong)
 *   3. background on every BG_EVERY-th march, the full-resolution caches: background(rd) (RGBA16F) and
 *                 displayColor of it (RGBA8). background() costs ~3.7 ms at 3840×2160, so it is cached; the stars
 *                 twinkle and the sun breathes at MARCH_HZ / BG_EVERY Hz.
 * Every frame (the only pass of a frame without a march; each render pass has a fixed GPU cost):
 *   4. composite  at full resolution: displayColor(cloud.rgb + cloud.a × background), the clouds upsampled
 *                 bilaterally and shifted by the wind since the last resolve; clear sky reads the display cache.
 * After a reset (start, resize, invalidate) the first frame marches all four offsets, fills both caches and draws
 * the velocity grid (the cloud field's screen motion, RG16F; only the wind and the camera change it).
 *
 * T11, out=layered: no full-resolution pass at all. The canvas this context draws is the cloud layer, its drawing
 * buffer at s_out × the full size (the browser stretches it), premultiplied over a second canvas, the background
 * layer (createBackgroundLayer, its own context at full resolution). Steps 3 and 4 become:
 *   3. background at s_out (linear RGBA16F, for the layered composite's b), and the background layer, on the frame
 *                 after every BG_EVERY-th march (not the march's own frame, so no frame pays for both)
 *   4. layered    every frame, at s_out: reprojectLayered (A = 1 − T, C = D(c + T·b) − T·D(b))
 */
import { blueNoise } from "@/lib/sky/volumetric/noise";
import { assembleFragment, GT_MARKER, VERTEX_SHADER } from "./assemble";
import {
  CLOUD_UNIFORMS,
  GEOMETRY,
  TEXTURE_UNITS,
  TIERS,
  type BackgroundLayer,
  type CloudPipeline,
  type CloudUniforms,
  type Vec3,
  type LabState,
  type PassContext,
  type PipelineOutput,
  type QualityTier,
} from "./types";

export type { BackgroundLayer, PipelineOutput } from "./types";

/** Re-march rate cap (Hz). */
export const MARCH_HZ = 15;
/** Fresh-sample weight on its own pixel (the history keeps 1 − α). */
export const HISTORY_ALPHA = 0.25;

/**
 * α for the n-th march since a reset: a running mean while a pixel has fewer than 1 / HISTORY_ALPHA samples (each
 * pixel gets one every 4 marches), then HISTORY_ALPHA. Without it, the first second after a reset shows the 2×2
 * pattern of four single, differently jittered samples.
 */
export function historyAlpha(marchesSinceReset: number): number {
  return Math.max(HISTORY_ALPHA, 1 / (Math.floor(marchesSinceReset / 4) + 1));
}
/** 2×2 Bayer order: each pixel of a block is marched once every four marches. */
export const BAYER_2X2: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 1],
  [0, 1],
  [1, 0],
];
/** The background caches are redrawn on every this-many-th march. */
export const BG_EVERY = 4;
/** The velocity grid (cells across × down); the field is smooth, the composite samples it bilinearly. */
const VEL_GRID: [number, number] = [64, 36];
/** Slack (ms) so a 60 Hz display marches every 4th frame instead of alternating 3 and 5; the mean stays ≤ hz. */
const MARCH_SLACK_MS = 4;
const UNIT = { march: 4, history: 5, clouds: 6, vel: 7, bg: 8, display: 9 } as const;
/** T12: the Beer shadow map's atlas (10 and 11 are the review mean's, renderer.ts) and the GT image. */
const BSM_UNIT = 12;
const GT_UNIT = 13;
type Unit = keyof typeof UNIT;
const SAMPLER: Record<Unit, string> = { march: "uRpMarch", history: "uRpHistory", clouds: "uRpClouds", vel: "uRpVel", bg: "uRpBg", display: "uRpDisplay" };

/** The cloud target's size for a drawing buffer and a tier scale (at least 2×2, even, so blocks tile it). */
export function cloudTargetSize(width: number, height: number, scale: number): [number, number] {
  const even = (n: number) => Math.max(2, 2 * Math.ceil((n * scale) / 2));
  return [even(width), even(height)];
}

/** March scheduler: true at most `hz` times a second on average; after a stall it restarts instead of bursting. */
export function createMarchClock(hz: number) {
  const interval = 1000 / hz;
  let next = -Infinity;
  return {
    due(nowMs: number): boolean {
      if (nowMs < next - MARCH_SLACK_MS) return false;
      next = nowMs - next > interval ? nowMs + interval : next + interval;
      return true;
    },
    reset() {
      next = -Infinity;
    },
  };
}

const MARCH_MAIN = /* glsl */ `
void main() {
  ivec2 q = ivec2(gl_FragCoord.xy) * 2 + uRpOffset;
  vec4 c = marchClouds(uCamPos, viewRay((vec2(q) + 0.5) / uResolution));
  outColor = reprojectPack(c, gCloudDist);
}
`;
const RESOLVE_MAIN = /* glsl */ `
void main() {
  outColor = reprojectResolve(ivec2(gl_FragCoord.xy));
}
`;
const VELOCITY_MAIN = /* glsl */ `
void main() {
  outColor = vec4(reprojectVelocity(vUv), 0.0, 1.0);
}
`;
const BACKGROUND_MAIN = /* glsl */ `
void main() {
  outColor = vec4(background(viewRay(vUv)), 1.0);
}
`;
const DISPLAY_MAIN = /* glsl */ `
void main() {
  outColor = vec4(displayColor(texelFetch(uRpBg, ivec2(gl_FragCoord.xy), 0).rgb), 1.0);
}
`;
const COMPOSITE_MAIN = /* glsl */ `
void main() {
  outColor = reprojectComposite(vUv, ivec2(gl_FragCoord.xy));
}
`;
const LAYERED_MAIN = /* glsl */ `
void main() {
  outColor = reprojectLayered(vUv, ivec2(gl_FragCoord.xy));
}
`;
/** The background layer's one pass (its own context): what the single composite shows where the sky is clear. */
const BACKGROUND_LAYER_MAIN = /* glsl */ `
void main() {
  outColor = vec4(displayColor(background(viewRay(vUv))), 1.0);
}
`;

// ─── Output mode (T11) ────────────────────────────────────────────────────────────────────────────────────────────

export const SINGLE_OUTPUT: PipelineOutput = { mode: "single", scale: null, sOut: null, lift: false, clampViz: false, hold: false, gt: false };

/**
 * The pipeline's output for a lab state (M2: from LabState, which replaced T11's URL reading). A reference render
 * (accum > 0) and a debug view (debug ≠ "") always use the single output: the mean is taken of the one opaque canvas,
 * and a debug view is a raw readout of the field (the layered composite takes ~10 frames to settle after a reset,
 * which an e2e reading the transmittance view caught). Outside layered mode the layered switches don't apply.
 */
export function outputFor(s: LabState): PipelineOutput {
  // T12: the ground truth is always the single output at scale 1 (parseLabState also forces it in the state).
  if (s.gt === 1) return { ...SINGLE_OUTPUT, scale: 1, gt: true };
  const base = { scale: s.scale, hold: s.hold === 1, gt: false };
  if (s.out !== "layered" || s.accum > 0 || s.debug !== "") return { ...SINGLE_OUTPUT, ...base };
  return { mode: "layered", ...base, sOut: s.sout, lift: s.lift === 1, clampViz: s.clampviz === 1 };
}

/** Whether one pipeline serves both outputs. If not, createPipeline again; a different mode also needs a new context. */
export const sameOutput = (a: PipelineOutput, b: PipelineOutput): boolean =>
  a.mode === b.mode && a.scale === b.scale && a.sOut === b.sOut && a.lift === b.lift && a.clampViz === b.clampViz && a.hold === b.hold && a.gt === b.gt;

/** The layered cloud canvas's drawing buffer for a full drawing buffer and s_out. */
export function layeredSize(width: number, height: number, sOut: number): [number, number] {
  return [Math.max(1, Math.round(width * sOut)), Math.max(1, Math.round(height * sOut))];
}

/** Frames the background layer's amortised GPU time is measured over. */
const BG_STATS_FRAMES = 240;
const BG_PENDING_QUERIES = 4;

/**
 * The background canvas (T11, out=layered): its own WebGL2 context at the full drawing buffer, running background()
 * alone, with its own blue-noise texture and timer query. `uniforms` gives the renderer's values for this frame.
 */
export function createBackgroundLayer(canvas: HTMLCanvasElement, tier: QualityTier, uniforms: () => CloudUniforms | null): BackgroundLayer {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: "high-performance" });
  if (!gl) throw new Error("[vol] WebGL2 unavailable (background layer)");
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("[vol] bg layer compile: " + (gl.getShaderInfoLog(s) ?? "").split("\n")[0]);
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, shader(gl.VERTEX_SHADER, VERTEX_SHADER));
  gl.attachShader(p, shader(gl.FRAGMENT_SHADER, assembleFragment(BACKGROUND_LAYER_MAIN, tier)));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("[vol] bg layer link: " + gl.getProgramInfoLog(p));
  const vao = gl.createVertexArray();
  const blue = gl.createTexture()!;
  const size = Math.round(Math.sqrt(blueNoise().length));
  gl.bindTexture(gl.TEXTURE_2D, blue);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, blueNoise());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  const locs = new Map<string, WebGLUniformLocation | null>();
  const loc = (name: string) => {
    if (!locs.has(name)) locs.set(name, gl.getUniformLocation(p, name));
    return locs.get(name)!;
  };
  gl.useProgram(p);
  // Every sampler on its own unit (types must not share one); only uBlue has a texture.
  for (const [name, unit] of Object.entries(TEXTURE_UNITS)) {
    const l = loc(name);
    if (l) gl.uniform1i(l, unit);
  }
  const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2") as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  const pending: WebGLQuery[] = [];
  const drawMs: number[] = [];
  const drewAt: number[] = [];
  let frame = 0;

  return {
    resize(width, height) {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    },
    present(draw) {
      frame++;
      while (timer && pending.length && gl.getQueryParameter(pending[0]!, gl.QUERY_RESULT_AVAILABLE)) {
        const q = pending.shift()!;
        if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) {
          drawMs.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
          if (drawMs.length > 16) drawMs.shift();
        }
        gl.deleteQuery(q);
      }
      const u = uniforms();
      if (!draw || !u) return;
      drewAt.push(frame);
      while (drewAt.length && drewAt[0]! <= frame - BG_STATS_FRAMES) drewAt.shift();
      const q = timer && pending.length < BG_PENDING_QUERIES ? gl.createQuery() : null;
      if (q) gl.beginQuery(timer!.TIME_ELAPSED_EXT, q);
      gl.useProgram(p);
      const values = { ...u, uResolution: [canvas.width, canvas.height] } as Record<string, number | number[]>;
      for (const [name, v] of Object.entries(values)) {
        const l = loc(name);
        if (!l) continue;
        if (typeof v === "number") (CLOUD_UNIFORMS[name as keyof typeof CLOUD_UNIFORMS] === "int" ? gl.uniform1i : gl.uniform1f).call(gl, l, v);
        else if (v.length === 2) gl.uniform2fv(l, v);
        else if (v.length === 3) gl.uniform3fv(l, v);
        else gl.uniform4fv(l, v);
      }
      gl.activeTexture(gl.TEXTURE0 + TEXTURE_UNITS.uBlue);
      gl.bindTexture(gl.TEXTURE_2D, blue);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (q) {
        gl.endQuery(timer!.TIME_ELAPSED_EXT);
        pending.push(q);
      }
    },
    stats() {
      if (!drawMs.length) return { gpuMs: null, drawMs: [...drawMs] };
      const mean = drawMs.reduce((a, b) => a + b, 0) / drawMs.length;
      return { gpuMs: (mean * drewAt.length) / Math.min(frame, BG_STATS_FRAMES), drawMs: [...drawMs] };
    },
    dispose() {
      pending.forEach((q) => gl.deleteQuery(q));
      gl.deleteProgram(p);
      gl.deleteTexture(blue);
      gl.deleteVertexArray(vao);
    },
  };
}

/** A render target; the canvas is { tex: null, fbo: null }. */
type Target = { tex: WebGLTexture | null; fbo: WebGLFramebuffer | null; w: number; h: number };
/** `display` exists in single mode only; in layered mode `bg` is at s_out. */
type Targets = { march: Target; history: [Target, Target]; vel: Target; bg: Target; display: Target | null };

/** CloudPipeline plus invalidate() (now part of CloudPipeline, T11); kept as an alias for the renderer. */
export type VolPipeline = CloudPipeline;

/**
 * The frame's passes for a tier. `output` picks the single full-resolution composite (T7) or the layered output
 * (T11), which also needs `background`, the background layer.
 */
export function createPipeline(gl: WebGL2RenderingContext, tier: QualityTier, output: PipelineOutput = SINGLE_OUTPUT, background: BackgroundLayer | null = null): VolPipeline {
  if (output.gt) return createGtPipeline(gl);
  const bsm = createBsm(gl, tier);
  // The cloud target's scale: the tier's, or the review's (LabState.scale, T10).
  const scale = output.scale ?? TIERS[tier].scale;
  const layered = output.mode === "layered";
  const sOut = output.sOut ?? scale;
  let t: Targets | null = null;
  let full: [number, number] = [0, 0];
  let valid = false;
  let marches = 0;
  let sinceReset = 0;
  let resolvedAt = 0;
  let bgNext = false;
  const clock = createMarchClock(MARCH_HZ);
  const locs = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();

  const target = (w: number, h: number, internal: number, filter: number): Target => {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, internal, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // Incomplete means no float render targets (EXT_color_buffer_float, which renderer.ts enables).
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`[vol] target incomplete 0x${status.toString(16)}`);
    return { tex, fbo, w, h };
  };
  const freeAll = () => {
    if (!t) return;
    for (const x of [t.march, ...t.history, t.vel, t.bg, ...(t.display ? [t.display] : [])]) {
      gl.deleteTexture(x.tex);
      gl.deleteFramebuffer(x.fbo);
    }
    t = null;
  };

  const resize = (width: number, height: number) => {
    if (t && full[0] === width && full[1] === height) return;
    freeAll();
    full = [width, height];
    const [cw, ch] = cloudTargetSize(width, height, scale);
    const [ow, oh] = layered ? layeredSize(width, height, sOut) : [width, height];
    if (layered) {
      // The cloud canvas is this context's own; the renderer leaves its size to the pipeline in layered mode.
      const c = gl.canvas as HTMLCanvasElement;
      if (c.width !== ow || c.height !== oh) {
        c.width = ow;
        c.height = oh;
      }
      background?.resize(width, height);
    }
    t = {
      march: target(cw / 2, ch / 2, gl.RGBA32F, gl.NEAREST),
      history: [target(cw, ch, gl.RGBA16F, gl.LINEAR), target(cw, ch, gl.RGBA16F, gl.LINEAR)],
      vel: target(VEL_GRID[0], VEL_GRID[1], gl.RG16F, gl.LINEAR),
      bg: target(ow, oh, gl.RGBA16F, gl.NEAREST),
      display: layered ? null : target(width, height, gl.RGBA8, gl.NEAREST),
    };
    valid = false;
  };

  const loc = (p: WebGLProgram, name: string) => {
    let m = locs.get(p);
    if (!m) locs.set(p, (m = new Map()));
    if (!m.has(name)) m.set(name, gl.getUniformLocation(p, name));
    return m.get(name)!;
  };

  /**
   * Draws `main` into `out` with T7's samplers bound and its uRp uniforms set. A sampler whose texture is the
   * pass's own target gets a stand-in, so no pass has a feedback loop. Every pass overwrites its whole target, so
   * it clears first: a tile-based GPU then never loads the old contents.
   */
  const pass = (ctx: PassContext, key: string, main: string, out: Target, u: Record<string, number | [number, number]> = {}, overrides: Partial<CloudUniforms> = {}, extra?: (p: WebGLProgram) => void) => {
    const p = ctx.program(key, main);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo);
    gl.viewport(0, 0, out.w, out.h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    ctx.apply(p, { uResolution: [out.w, out.h], ...overrides });
    const x = t!;
    const tex: Record<Unit, WebGLTexture | null> = { march: x.march.tex, history: x.history[0].tex, clouds: x.history[0].tex, vel: x.vel.tex, bg: x.bg.tex, display: x.display?.tex ?? null };
    const standIn = out.tex === x.history[1].tex ? x.history[0].tex : x.history[1].tex;
    for (const k of Object.keys(UNIT) as Unit[]) {
      gl.activeTexture(gl.TEXTURE0 + UNIT[k]);
      gl.bindTexture(gl.TEXTURE_2D, tex[k] === out.tex ? standIn : tex[k]);
      const l = loc(p, SAMPLER[k]);
      if (l) gl.uniform1i(l, UNIT[k]);
    }
    for (const [name, v] of Object.entries(u)) {
      const l = loc(p, name);
      if (!l) continue;
      if (Array.isArray(v)) gl.uniform2i(l, v[0], v[1]);
      else gl.uniform1f(l, v);
    }
    extra?.(p);
    ctx.fullscreen();
  };

  const marchAndResolve = (ctx: PassContext) => {
    const [prev, next] = t!.history;
    const [ox, oy] = BAYER_2X2[marches % 4]!;
    const offset: [number, number] = [ox, oy];
    // blueNoise() is indexed by the march target's pixel, so the four pixels of a block share its base value. uFrame
    // advances once per 4-march cycle: each pixel then sees the golden-ratio sequence once per update, and no pixel
    // of a block is biased against the others (a per-march uFrame leaves a 2×2 checker on thin cloud).
    // uResolution is the cloud target's.
    pass(ctx, "march", MARCH_MAIN, t!.march, { uRpOffset: offset }, { uResolution: [prev.w, prev.h], uFrame: Math.floor(marches / 4) }, (p) => bsm.bind(p, ctx));
    pass(ctx, "resolve", RESOLVE_MAIN, next, {
      uRpOffset: offset,
      uRpDt: valid ? Math.max(0, ctx.frame.time - resolvedAt) : 0,
      uRpValid: valid ? 1 : 0,
      uRpAlpha: historyAlpha(sinceReset),
    });
    t!.history = [next, prev];
    valid = true;
    marches++;
    sinceReset++;
    resolvedAt = ctx.frame.time;
  };

  return {
    resize,
    invalidate() {
      valid = false;
    },
    render(ctx) {
      resize(ctx.width, ctx.height);
      const reset = !valid;
      if (reset) {
        // A complete first image: every stale shadow cascade, then all four offsets, each replacing what it covers.
        bsm.update(ctx, true);
        clock.reset();
        sinceReset = 0;
        for (let i = 0; i < 4; i++) marchAndResolve(ctx);
      }
      const marched = clock.due(ctx.frame.nowMs) && !reset;
      if (marched) marchAndResolve(ctx);
      // At most one stale shadow cascade, and never on a march frame (T12).
      else if (!reset) bsm.update(ctx, false);
      if (reset) pass(ctx, "velocity", VELOCITY_MAIN, t!.vel);
      const bgDue = marched && marches % BG_EVERY === 0;
      const dt = { uRpDt: Math.max(0, ctx.frame.time - resolvedAt) };
      if (!layered) {
        if (reset || bgDue) {
          pass(ctx, "background", BACKGROUND_MAIN, t!.bg);
          pass(ctx, "display", DISPLAY_MAIN, t!.display!);
        }
        // hold: nothing changed since the last drawn frame, so the canvas keeps showing it.
        if (output.hold && !reset && !marched) return;
        pass(ctx, "composite", COMPOSITE_MAIN, { tex: null, fbo: null, w: ctx.width, h: ctx.height }, dt);
        return;
      }
      // Layered: the background refresh waits for the frame after the march, so no frame pays for both.
      const bgNow = reset || bgNext;
      bgNext = bgDue;
      if (bgNow) pass(ctx, "background", BACKGROUND_MAIN, t!.bg);
      background?.present(bgNow);
      if (output.hold && !reset && !marched && !bgNow) return;
      const [ow, oh] = layeredSize(ctx.width, ctx.height, sOut);
      pass(ctx, "layered", LAYERED_MAIN, { tex: null, fbo: null, w: ow, h: oh }, { ...dt, uRpLift: output.lift ? 1 : 0, uRpClampViz: output.clampViz ? 1 : 0 });
    },
    dispose() {
      freeAll();
      bsm.dispose();
    },
  };
}

// ─── The Beer shadow map (T12, bsm.glsl.ts) ──────────────────────────────────────────────────────────────────────

/** The cascades' half-extents (km), as BSM_EXTENT in bsm.glsl.ts. */
export const BSM_EXTENT_KM = [6, 20, 60] as const;
/** A cascade is redrawn once the wind has moved the field by this many of its texels, or the light by BSM_LIGHT_DEG. */
export const BSM_DRIFT_TEXELS = 0.5;
export const BSM_LIGHT_DEG = 0.1;
/** As BSM_MIN_LY and BSM_MOON_RATIO in bsm.glsl.ts. */
const BSM_MIN_LY = 0.05;
const BSM_MOON_RATIO = 0.05625;
const GEOMETRY_MAP_KM = GEOMETRY.WEATHER_MAP_KM;

const BSM_MAIN = /* glsl */ `
void main() {
  vec2 uv = (gl_FragCoord.xy - vec2(float(uBsmCascade) * uBsmSize, 0.0)) / uBsmSize;
  outColor = bsmColumn(uv, uBsmCascade);
}
`;

/** The key light (bsmKeyLight): the sun by day, the moon when it outweighs the sun. */
export function bsmKeyLight(u: Pick<CloudUniforms, "uSunVisible" | "uMoonVisible" | "uMoonFraction" | "uSunDir" | "uMoonDir">): Vec3 {
  const moonW = u.uMoonVisible * u.uMoonFraction * (1 - u.uSunVisible);
  return u.uSunVisible >= moonW * BSM_MOON_RATIO ? u.uSunDir : u.uMoonDir;
}

/** a − b on the weather map's wrapped offset, in (−0.5, 0.5]. */
const wrapDelta = (a: number, b: number) => {
  const d = (((a - b) % 1) + 1) % 1;
  return d > 0.5 ? d - 1 : d;
};

/**
 * Whether a cascade drawn with light `drawn` at weather offset `at` is stale now: the light has turned by more than
 * BSM_LIGHT_DEG, or the field has moved by more than BSM_DRIFT_TEXELS of its texels (km per texel `texelKm`).
 */
export function bsmStale(drawn: { light: Vec3; at: [number, number] } | null, light: Vec3, offset: [number, number], texelKm: number, mapKm: number): boolean {
  if (!drawn) return true;
  const dot = drawn.light[0] * light[0] + drawn.light[1] * light[1] + drawn.light[2] * light[2];
  if ((Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI > BSM_LIGHT_DEG) return true;
  const dx = wrapDelta(offset[0], drawn.at[0]) * mapKm;
  const dz = wrapDelta(offset[1], drawn.at[1]) * mapKm;
  return Math.hypot(dx, dz) > BSM_DRIFT_TEXELS * texelKm;
}

function createBsm(gl: WebGL2RenderingContext, tier: QualityTier) {
  const n = TIERS[tier].bsmSize;
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, 3 * n, n);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("[vol] BSM target incomplete");
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  const dummy = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, dummy);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, 1, 1);
  const drawn: ({ light: Vec3; at: [number, number] } | null)[] = [null, null, null];
  const draws = [0, 0, 0];
  let started = -1;
  let lastNow = 0;

  const set = (p: WebGLProgram, light: Vec3[], shift: number[], valid: boolean, cascade: number) => {
    gl.uniform3fv(gl.getUniformLocation(p, "uBsmLight"), light.flat());
    gl.uniform2fv(gl.getUniformLocation(p, "uBsmShift"), shift);
    gl.uniform1f(gl.getUniformLocation(p, "uBsmSize"), n);
    gl.uniform1i(gl.getUniformLocation(p, "uBsmValid"), valid ? 1 : 0);
    gl.uniform1i(gl.getUniformLocation(p, "uBsmCascade"), cascade);
    gl.uniform1i(gl.getUniformLocation(p, "uBsmMap"), BSM_UNIT);
  };
  const lights = (fallback: Vec3) => drawn.map((d) => d?.light ?? fallback);

  const draw = (ctx: PassContext, c: number, light: Vec3) => {
    const p = ctx.program("bsm", BSM_MAIN);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(c * n, 0, n, n);
    ctx.apply(p, { uResolution: [3 * n, n] });
    gl.activeTexture(gl.TEXTURE0 + BSM_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, dummy);
    const l = lights(light);
    l[c] = light;
    set(p, l, [0, 0, 0, 0, 0, 0], false, c);
    ctx.fullscreen();
    drawn[c] = { light: [...light] as Vec3, at: [ctx.weather.offset[0], ctx.weather.offset[1]] };
    draws[c]!++;
  };

  return {
    /** Draws stale cascades: every one (`all`, after a reset) or at most one, the stalest first (near first). */
    update(ctx: PassContext, all: boolean) {
      if (started < 0) started = ctx.frame.nowMs;
      lastNow = ctx.frame.nowMs;
      const u = ctx.uniforms;
      if (!u) return;
      const light = bsmKeyLight(u);
      if (light[1] < BSM_MIN_LY) return;
      for (let c = 0; c < 3; c++) {
        if (!bsmStale(drawn[c]!, light, ctx.weather.offset, (2 * BSM_EXTENT_KM[c]!) / n, GEOMETRY_MAP_KM)) continue;
        draw(ctx, c, light);
        if (!all) break;
      }
      if (typeof window !== "undefined" && window.__vol) window.__vol.bsm = { draws: [...draws], seconds: (lastNow - started) / 1000 };
    },
    /** Binds the atlas and sets the lookup's uniforms on a program that reads it (the march). */
    bind(p: WebGLProgram, ctx: PassContext) {
      const u = ctx.uniforms;
      const light = u ? bsmKeyLight(u) : ([0, 1, 0] as Vec3);
      const valid = drawn.every((d) => d !== null) && light[1] >= BSM_MIN_LY;
      const shift = drawn.flatMap((d) => (d ? [wrapDelta(ctx.weather.offset[0], d.at[0]) * GEOMETRY_MAP_KM, wrapDelta(ctx.weather.offset[1], d.at[1]) * GEOMETRY_MAP_KM] : [0, 0]));
      gl.activeTexture(gl.TEXTURE0 + BSM_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      set(p, lights(light), shift, valid, 0);
    },
    dispose() {
      gl.deleteTexture(tex);
      gl.deleteTexture(dummy);
      gl.deleteFramebuffer(fbo);
    },
  };
}

// ─── The ground truth (T12, gt=1) ────────────────────────────────────────────────────────────────────────────────

/**
 * GT tiles (px): small enough that one draw through the worst cloud stays far under the watchdog (a 64² tile through
 * thin fringe lost the context, and B's low sun lost it at 16²). Tiles per frame adapt to the frame's GPU time (or
 * its interval, whichever is longer): up while < GT_FAST_MS, halved above GT_SLOW_MS. Each tile is flushed as its
 * own submission.
 */
const GT_TILE = 4;
const GT_FAST_MS = 60;
const GT_SLOW_MS = 120;
const GT_MAX_PER_FRAME = 1024;

/** The tile order: a stride coprime to the count, so each frame's tiles are spread over the screen (even cost). */
export function gtStride(count: number): number {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  for (const p of [7919, 7907, 7901, 6007, 4999]) if (gcd(p, count) === 1) return p;
  return 1;
}

const GT_MAIN = `${GT_MARKER}
uniform vec2 uGtJitter;
void main() {
  outColor = marchClouds(uCamPos, viewRay((gl_FragCoord.xy - 0.5 + uGtJitter) / uResolution));
}
`;
const GT_COMPOSITE_MAIN = /* glsl */ `
uniform sampler2D uGtImage;
void main() {
  vec4 c = texelFetch(uGtImage, ivec2(gl_FragCoord.xy), 0);
  outColor = vec4(displayColor(c.rgb + c.a * background(viewRay(vUv))), 1.0);
}
`;

/** The R2 sequence (Roberts 2018): a sub-pixel offset per sweep, so the mean is box-filtered over each pixel. */
export const gtJitter = (k: number): [number, number] => [(0.5 + k * 0.7548776662) % 1, (0.5 + k * 0.5698402909) % 1];

/**
 * gt=1: every pixel at scale 1 with VOL_GT's brute-force sampling, drawn in scissored tiles over several frames (one
 * long draw trips the GPU watchdog and loses the context on macOS). Each finished sweep is one sample of the
 * reference mean (fresh() is true on that frame only); the renderer's accum folds it in.
 */
function createGtPipeline(gl: WebGL2RenderingContext): VolPipeline {
  let img: { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number } | null = null;
  const dummy = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, dummy);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, 1, 1);
  const tile = GT_TILE;
  let perFrame = 1;
  let lastNow = -1;
  let fence: WebGLSync | null = null;
  let next = 0;
  let sweep = 0;
  let fresh = false;
  let sweepStart = 0;
  let frames = 0;
  let stats = { sweeps: 0, sweepMs: 0, frames: 0, tilesPerFrame: perFrame, tile };

  const free = () => {
    if (!img) return;
    gl.deleteTexture(img.tex);
    gl.deleteFramebuffer(img.fbo);
    img = null;
  };
  const resize = (w: number, h: number) => {
    if (img && img.w === w && img.h === h) return;
    free();
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    img = { tex, fbo, w, h };
    next = 0;
  };

  return {
    resize,
    invalidate() {
      next = 0;
    },
    fresh: () => fresh,
    render(ctx) {
      resize(ctx.width, ctx.height);
      fresh = false;
      const x = img!;
      const cols = Math.ceil(x.w / tile);
      const count = cols * Math.ceil(x.h / tile);
      if (next === 0) {
        sweepStart = ctx.frame.nowMs;
        frames = 0;
      }
      frames++;
      // One batch in flight at a time: rAF runs at 60 Hz whatever the GPU's backlog, and a growing queue is what trips
      // the watchdog. The batch's wall time from submit to its fence (≈ its GPU time) sizes the next one.
      // A lost context draws nothing and its fences fail at once: without this the sweeps would race through and the
      // mean would fold in blank images (B's GT did, twice).
      if (gl.isContextLost()) throw new Error("[vol] gt: WebGL context lost");
      if (fence) {
        const status = gl.clientWaitSync(fence, 0, 0);
        if (status === gl.TIMEOUT_EXPIRED) return;
        if (status === gl.WAIT_FAILED) throw new Error("[vol] gt: fence failed");
        gl.deleteSync(fence);
        fence = null;
        const cost = ctx.frame.nowMs - lastNow;
        if (cost > GT_SLOW_MS) perFrame = Math.max(1, perFrame >> 1);
        else if (cost < GT_FAST_MS) perFrame = Math.min(GT_MAX_PER_FRAME, perFrame + Math.max(1, perFrame >> 3));
      }
      lastNow = ctx.frame.nowMs;
      const p = ctx.program("gt", GT_MAIN);
      gl.bindFramebuffer(gl.FRAMEBUFFER, x.fbo);
      gl.viewport(0, 0, x.w, x.h);
      ctx.apply(p, { uResolution: [x.w, x.h], uFrame: sweep });
      gl.uniform2fv(gl.getUniformLocation(p, "uGtJitter"), gtJitter(sweep));
      gl.activeTexture(gl.TEXTURE0 + BSM_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, dummy);
      gl.uniform1i(gl.getUniformLocation(p, "uBsmMap"), BSM_UNIT);
      gl.enable(gl.SCISSOR_TEST);
      const stride = gtStride(count);
      for (let k = 0; k < perFrame && next < count; k++, next++) {
        const i = (next * stride) % count;
        gl.scissor((i % cols) * tile, Math.floor(i / cols) * tile, tile, tile);
        ctx.fullscreen();
        // Each tile its own command buffer, so no single submission runs into the GPU watchdog.
        gl.flush();
      }
      gl.disable(gl.SCISSOR_TEST);
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (next < count) {
        if (typeof window !== "undefined" && window.__vol) window.__vol.gt = { ...stats, progress: next / count, tilesPerFrame: perFrame };
        return;
      }
      // A sweep is complete: present it (one sample of the mean).
      const c = ctx.program("gt-composite", GT_COMPOSITE_MAIN);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, ctx.width, ctx.height);
      ctx.apply(c);
      gl.activeTexture(gl.TEXTURE0 + GT_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, x.tex);
      gl.uniform1i(gl.getUniformLocation(c, "uGtImage"), GT_UNIT);
      ctx.fullscreen();
      fresh = true;
      sweep++;
      next = 0;
      const ms = ctx.frame.nowMs - sweepStart;
      stats = { sweeps: sweep, sweepMs: ms, frames, tilesPerFrame: perFrame, tile };
      if (typeof window !== "undefined" && window.__vol) window.__vol.gt = stats;
    },
    dispose() {
      free();
      if (fence) gl.deleteSync(fence);
      gl.deleteTexture(dummy);
    },
  };
}
