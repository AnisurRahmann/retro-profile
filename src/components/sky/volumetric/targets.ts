/**
 * The frame's passes (owner T7; the temporal scheduling T14). Contract: CreatePipeline in types.ts; the GLSL side is
 * reproject.glsl.ts. P = TIERS[tier].pattern (2 or 4), the march rate TIERS[tier].marchHz.
 *
 * A march starts at most marchHz times a second (time-based, on the real clock) and is spread over `spread` frames
 * (60 / marchHz on a 60 Hz display), then its resolve over as many, so no frame carries a whole one (T14):
 *   1. march      one pixel per P×P block of the cloud target (Bayer order, a P² cycle), drawn in row strips into one
 *                 of two march targets (RGBA32F, packed), every strip with the clock and field of the march's first
 *                 frame, so the samples are one image at that time
 *   2. resolve    the previous cloud target, reprojected with the wind and clipped, + the fresh samples → the next one
 *                 (RGBA16F at TIERS[tier].scale × the drawing buffer; ping-pong, swapped after its last strip),
 *                 while the other march target takes the next march's strips
 *   3. background at BG_HZ, on a frame of its own: the full-resolution caches background(rd) (RGBA16F) and
 *                 displayColor of it (RGBA8). background() costs ~3.7 ms at 3840×2160, so it is cached; the stars
 *                 twinkle and the sun breathes at BG_HZ.
 *   A frame that redraws a stale shadow-map cascade (T12) or the background does nothing else: the strips wait.
 * Every frame:
 *   4. composite  at full resolution: displayColor(cloud.rgb + cloud.a × background), the clouds upsampled
 *                 bilaterally and shifted by the wind since the displayed target's march time; clear sky reads the
 *                 display cache.
 * After a reset (start, resize, invalidate) the first frame marches and resolves every offset of the block at once,
 * fills both caches and draws the velocity grid (the cloud field's screen motion, RG16F; only the wind and the camera
 * change it).
 *
 * T11, out=layered: no full-resolution pass at all. The canvas this context draws is the cloud layer, its drawing
 * buffer at s_out × the full size (the browser stretches it), premultiplied over a second canvas, the background
 * layer (createBackgroundLayer, its own context at full resolution). Steps 3 and 4 become:
 *   3. background at s_out (linear RGBA16F, for the layered composite's b), and the background layer
 *   4. layered    every frame, at s_out: reprojectLayered (A = 1 − T, C = D(c + T·b) − T·D(b))
 */
import { blueNoise } from "@/lib/sky/volumetric/noise";
import { assembleFragment, VERTEX_SHADER } from "./assemble";
import { createGtPipeline } from "./gt";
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

/** T7's re-march rate cap (Hz); the tiers' own rate is TIERS[tier].marchHz (T14). */
export const MARCH_HZ = 15;
/** Fresh-sample weight on its own pixel (the history keeps 1 − α). */
export const HISTORY_ALPHA = 0.25;

/**
 * α for the n-th march since a reset: a running mean while a pixel has fewer than 1 / α samples (each pixel gets
 * one every `cycle` marches, the pattern's area), then α. Without it, the first second after a reset shows the block
 * pattern of single, differently jittered samples.
 */
export function historyAlpha(marchesSinceReset: number, cycle = 4, alpha = HISTORY_ALPHA): number {
  return Math.max(alpha, 1 / (Math.floor(marchesSinceReset / cycle) + 1));
}
/** 2×2 order (T7): each pixel of a block is marched once every four marches. */
export const BAYER_2X2: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 1],
  [0, 1],
  [1, 0],
];
/**
 * 4×4 Bayer order (T14): march k draws the pixel whose Bayer index is k, so every 4 marches cover a 2×2 lattice of
 * the block, and the 16 together every pixel once.
 */
export const BAYER_4X4: readonly (readonly [number, number])[] = (() => {
  const m = [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5],
  ];
  const out: [number, number][] = [];
  m.forEach((row, y) => row.forEach((k, x) => (out[k] = [x, y])));
  return out;
})();
/** The block offset of march k for a pattern. */
export const patternOffset = (pattern: 2 | 4, k: number): readonly [number, number] => (pattern === 4 ? BAYER_4X4 : BAYER_2X2)[k % (pattern * pattern)]!;
/**
 * The sub-pixel jitter (cloud-target px, in (−0.5, 0.5)) of march cycle k (T14): the GT's R2 sequence, so a pixel's
 * running mean box-filters its texel instead of point-sampling the centre. Cycle 0 (a reset) is unjittered, so a
 * reprojection-off reference (every frame a reset) stays the centre-sampled render T10 defined.
 */
export const marchJitter = (k: number): [number, number] => (k === 0 ? [0, 0] : [((0.5 + k * 0.7548776662) % 1) - 0.5, ((0.5 + k * 0.5698402909) % 1) - 0.5]);
/** The background caches' refresh rate (Hz): T7's every 4th march at 15 Hz, now on its own clock (T14). */
export const BG_HZ = 3.75;
/** The velocity grid (cells across × down); the field is smooth, the composite samples it bilinearly. */
const VEL_GRID: [number, number] = [64, 36];
/** Slack (ms) so a 60 Hz display marches every 4th frame instead of alternating 3 and 5; the mean stays ≤ hz. */
const MARCH_SLACK_MS = 4;
const UNIT = { march: 4, history: 5, clouds: 6, vel: 7, bg: 8, display: 9 } as const;
/** T12: the Beer shadow map's atlas (10 and 11 are the review mean's, renderer.ts) and the GT image. */
const BSM_UNIT = 12;
type Unit = keyof typeof UNIT;
const SAMPLER: Record<Unit, string> = { march: "uRpMarch", history: "uRpHistory", clouds: "uRpClouds", vel: "uRpVel", bg: "uRpBg", display: "uRpDisplay" };

/** The cloud target's size for a drawing buffer and a tier scale (at least one block, a multiple of it, so blocks tile it). */
export function cloudTargetSize(width: number, height: number, scale: number, block = 2): [number, number] {
  const fit = (n: number) => Math.max(block, block * Math.ceil((n * scale) / block));
  return [fit(width), fit(height)];
}

/** T11's min/max clip-box pad (REPROJECT_BOX_PAD in reproject.glsl.ts). */
const REPROJECT_BOX_PAD = 0.5;
/** T11's bilateral upsample falloff (uRpSharpness in reproject.glsl.ts). */
export const REPROJECT_SHARPNESS = 4;

/**
 * The temporal settings a pipeline runs (T14): the tier's pattern and march rate, T11's resolve, or a lab override
 * from the page's query (TEMP, T14's comparison matrix, until LabState carries them; DECISIONS #247):
 * `pattern=2|4`, `hz`, `alpha` (history α), `spread` (frames per march), `jit=1` (sub-pixel jitter), `clip=1` (the
 * μ ± γσ box) and `gamma`, `pad` (the min/max box's pad), `driftk` (the detail drift's share of the velocity).
 */
export function temporalFor(tier: QualityTier): {
  pattern: 2 | 4;
  marchHz: number;
  alpha: number;
  spread: number;
  jitter: boolean;
  clip: number;
  gamma: number;
  pad: number;
  driftK: number;
  bsmTiles: number;
  bsmSize: 512 | 256;
  bgStrips: number;
  sharpness: number;
  sched: "t18" | "t14";
} {
  const t = { pattern: TIERS[tier].pattern, marchHz: TIERS[tier].marchHz, alpha: HISTORY_ALPHA, spread: 0, jitter: false, clip: 0, gamma: 1.25, pad: REPROJECT_BOX_PAD, driftK: 1, bsmTiles: TIERS[tier].bsmTiles, bsmSize: TIERS[tier].bsmSize, bgStrips: TIERS[tier].bgStrips, sharpness: REPROJECT_SHARPNESS, sched: "t18" as "t18" | "t14" };
  const q = typeof location === "undefined" ? null : new URLSearchParams(location.search);
  const p = Number(q?.get("pattern"));
  const hz = Number(q?.get("hz"));
  const a = Number(q?.get("alpha"));
  if (p === 2 || p === 4) t.pattern = p;
  if (hz >= 1 && hz <= 240) t.marchHz = hz;
  if (a > 0 && a <= 1) t.alpha = a;
  const sp = Number(q?.get("spread"));
  if (sp >= 1 && sp <= 8) t.spread = sp;
  if (q?.get("jit") === "1") t.jitter = true;
  if (q?.get("clip") === "1") t.clip = 1;
  const g = Number(q?.get("gamma"));
  if (g > 0 && g <= 4) t.gamma = g;
  const pad = q?.get("pad");
  if (pad !== null && pad !== undefined && Number(pad) >= 0) t.pad = Number(pad);
  const dk = q?.get("driftk");
  if (dk !== null && dk !== undefined && Number(dk) >= 0) t.driftK = Number(dk);
  // T18 (TEMP, its matrix): shadow-map tiles per cascade, and `sched=t14` for T14's schedule (a whole cascade in a
  // frame of its own, the background only on a frame without one) to compare against.
  const bt = Number(q?.get("bsmtiles"));
  if (Number.isInteger(bt) && bt >= 1 && bt <= 64) t.bsmTiles = bt;
  if (q?.get("sched") === "t14") t.sched = "t14";
  const bs = Number(q?.get("bsmsize"));
  if (bs === 256 || bs === 512) t.bsmSize = bs;
  const bgs = Number(q?.get("bgstrips"));
  if (Number.isInteger(bgs) && bgs >= 1 && bgs <= 32) t.bgStrips = bgs;
  const sh = Number(q?.get("sharp"));
  if (sh > 0 && sh <= 256) t.sharpness = sh;
  return t;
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
  ivec2 q = ivec2(gl_FragCoord.xy) * int(uRpBlock + 0.5) + uRpOffset;
  vec4 c = marchClouds(uCamPos, viewRay((vec2(q) + 0.5 + uRpJitter) / uResolution));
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
  const pending: { q: WebGLQuery; frame: number }[] = [];
  const drawMs: number[] = [];
  const drewAt: number[] = [];
  // T18: measured draws by the renderer's frame index, until drain() hands them over.
  const done: { frame: number; ms: number }[] = [];
  let frame = 0;
  // T18: a refresh in strips is drawn here and blitted to the canvas after its last strip (the canvas keeps showing
  // the previous image meanwhile: it isn't touched).
  let back: { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number } | null = null;
  const backFor = (w: number, h: number) => {
    if (back && back.w === w && back.h === h) return back;
    if (back) {
      gl.deleteTexture(back.tex);
      gl.deleteFramebuffer(back.fbo);
    }
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("[vol] bg layer back buffer incomplete");
    return (back = { tex, fbo, w, h });
  };

  return {
    resize(width, height) {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    },
    present(draw, at, strip) {
      frame++;
      while (timer && pending.length && gl.getQueryParameter(pending[0]!.q, gl.QUERY_RESULT_AVAILABLE)) {
        const { q, frame: f } = pending.shift()!;
        if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) {
          const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
          drawMs.push(ms);
          if (drawMs.length > 16) drawMs.shift();
          done.push({ frame: f, ms });
        } else done.push({ frame: f, ms: NaN });
        gl.deleteQuery(q);
      }
      const u = uniforms();
      if (!draw || !u) return;
      drewAt.push(frame);
      while (drewAt.length && drewAt[0]! <= frame - BG_STATS_FRAMES) drewAt.shift();
      const q = timer && pending.length < BG_PENDING_QUERIES ? gl.createQuery() : null;
      if (q) gl.beginQuery(timer!.TIME_ELAPSED_EXT, q);
      else if (at !== undefined) done.push({ frame: at, ms: NaN });
      gl.useProgram(p);
      const values = { ...u, uResolution: [canvas.width, canvas.height], ...(strip ? { uTime: strip.time } : {}) } as Record<string, number | number[]>;
      for (const [name, v] of Object.entries(values)) {
        const l = loc(name);
        if (!l) continue;
        if (typeof v === "number") (CLOUD_UNIFORMS[name as keyof typeof CLOUD_UNIFORMS] === "int" ? gl.uniform1i : gl.uniform1f).call(gl, l, v);
        else if (v.length === 2) gl.uniform2fv(l, v);
        else if (v.length === 3) gl.uniform3fv(l, v);
        else gl.uniform4fv(l, v);
      }
      // The back buffer first: creating it binds its texture to the active unit, which must not stay uBlue's.
      const [w, h] = [canvas.width, canvas.height];
      const b = strip && strip.of > 1 ? backFor(w, h) : null;
      gl.activeTexture(gl.TEXTURE0 + TEXTURE_UNITS.uBlue);
      gl.bindTexture(gl.TEXTURE_2D, blue);
      gl.bindFramebuffer(gl.FRAMEBUFFER, b ? b.fbo : null);
      gl.viewport(0, 0, w, h);
      if (b) {
        gl.enable(gl.SCISSOR_TEST);
        const y0 = Math.floor((strip!.i * h) / strip!.of);
        gl.scissor(0, y0, w, Math.floor(((strip!.i + 1) * h) / strip!.of) - y0);
      }
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (b) {
        gl.disable(gl.SCISSOR_TEST);
        if (strip!.i >= strip!.of - 1) {
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, b.fbo);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
          gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        }
      }
      if (q) {
        gl.endQuery(timer!.TIME_ELAPSED_EXT);
        pending.push({ q, frame: at ?? -1 });
      }
    },
    drain() {
      const out = done.splice(0);
      return { done: out, oldestPending: pending.length ? pending[0]!.frame : Infinity };
    },
    stats() {
      if (!drawMs.length) return { gpuMs: null, drawMs: [...drawMs] };
      const mean = drawMs.reduce((a, b) => a + b, 0) / drawMs.length;
      return { gpuMs: (mean * drewAt.length) / Math.min(frame, BG_STATS_FRAMES), drawMs: [...drawMs] };
    },
    dispose() {
      pending.forEach((x) => gl.deleteQuery(x.q));
      if (back) {
        gl.deleteTexture(back.tex);
        gl.deleteFramebuffer(back.fbo);
      }
      gl.deleteProgram(p);
      gl.deleteTexture(blue);
      gl.deleteVertexArray(vao);
    },
  };
}

/** A render target; the canvas is { tex: null, fbo: null }. */
type Target = { tex: WebGLTexture | null; fbo: WebGLFramebuffer | null; w: number; h: number };
/** `display` exists in single mode only; in layered mode `bg` is at s_out. */
/** T18: `bgNext` (layered) takes a background refresh's strips while `bg` is shown; swapped after its last strip. */
type Targets = { march: [Target, Target]; history: [Target, Target]; vel: Target; bg: Target; bgNext: Target | null; display: Target | null };

/**
 * T14: a march in flight. Its strips are drawn over `spread` frames (and then resolved over as many), all with the
 * clock and field of the frame it started on, so its samples are one consistent image at `time`.
 */
type MarchJob = { k: number; offset: [number, number]; jitter: [number, number]; time: number; offset2d: [number, number]; buf: 0 | 1; strip: number; alpha: number };

/**
 * CloudPipeline plus (T14) tag(): what the last render drew besides its composite, e.g. "march", "march+bsm", "bg",
 * "reset" or "" (the renderer files each frame's GPU time under it: __vol.passes).
 */
export type VolPipeline = CloudPipeline & { tag?(): string };

/**
 * The frame's passes for a tier. `output` picks the single full-resolution composite (T7) or the layered output
 * (T11), which also needs `background`, the background layer.
 */
export function createPipeline(gl: WebGL2RenderingContext, tier: QualityTier, output: PipelineOutput = SINGLE_OUTPUT, background: BackgroundLayer | null = null): VolPipeline {
  if (output.gt) return createGtPipeline(gl);
  // The cloud target's scale: the tier's, or the review's (LabState.scale, T10).
  const scale = output.scale ?? TIERS[tier].scale;
  const layered = output.mode === "layered";
  const sOut = output.sOut ?? scale;
  const temporal = temporalFor(tier);
  const t14 = temporal.sched === "t14";
  const bsm = createBsm(gl, tier, t14 ? 1 : temporal.bsmTiles, temporal.bsmSize);
  // T18: a background refresh in strips (layered only; the single output keeps T14's whole refresh on a frame of its
  // own), each with the clock of the refresh's first frame, so both canvases swap to one image in the same frame.
  const bgStrips = layered && !t14 ? temporal.bgStrips : 1;
  let bgJob: { time: number; strip: number } | null = null;
  // When a background strip and a shadow-map tile both want a frame, they take turns (neither starves the other).
  let bgTurn = false;
  const P = temporal.pattern;
  const cycle = P * P;
  let t: Targets | null = null;
  let full: [number, number] = [0, 0];
  let valid = false;
  let marches = 0;
  let sinceReset = 0;
  let resolvedAt = 0;
  let tag = "";
  // T14: frames a march (and then its resolve) is spread over, so no frame carries a whole one: a march every
  // `spread` frames on a 60 Hz display at the tier's rate.
  const spread = temporal.spread || Math.max(1, Math.round(60 / temporal.marchHz));
  let marching: MarchJob | null = null;
  let resolving: MarchJob | null = null;
  let buf: 0 | 1 = 0;
  const clock = createMarchClock(temporal.marchHz);
  const bgClock = createMarchClock(BG_HZ);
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
    for (const x of [...t.march, ...t.history, t.vel, t.bg, ...(t.bgNext ? [t.bgNext] : []), ...(t.display ? [t.display] : [])]) {
      gl.deleteTexture(x.tex);
      gl.deleteFramebuffer(x.fbo);
    }
    t = null;
  };

  const resize = (width: number, height: number) => {
    if (t && full[0] === width && full[1] === height) return;
    freeAll();
    full = [width, height];
    const [cw, ch] = cloudTargetSize(width, height, scale, P);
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
      march: [target(cw / P, ch / P, gl.RGBA32F, gl.NEAREST), target(cw / P, ch / P, gl.RGBA32F, gl.NEAREST)],
      history: [target(cw, ch, gl.RGBA16F, gl.LINEAR), target(cw, ch, gl.RGBA16F, gl.LINEAR)],
      vel: target(VEL_GRID[0], VEL_GRID[1], gl.RG16F, gl.LINEAR),
      bg: target(ow, oh, gl.RGBA16F, gl.NEAREST),
      bgNext: layered ? target(ow, oh, gl.RGBA16F, gl.NEAREST) : null,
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
  // The march buffer the resolve reads (T14: double-buffered, one is marched while the other is resolved).
  let marchRead: 0 | 1 = 0;
  const pass = (ctx: PassContext, key: string, main: string, out: Target, u: Record<string, number | [number, number] | Float32Array> = {}, overrides: Partial<CloudUniforms> = {}, extra?: (p: WebGLProgram) => void) => {
    const p = ctx.program(key, main);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo);
    gl.viewport(0, 0, out.w, out.h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    ctx.apply(p, { uResolution: [out.w, out.h], ...overrides });
    const x = t!;
    const tex: Record<Unit, WebGLTexture | null> = { march: x.march[marchRead].tex, history: x.history[0].tex, clouds: x.history[0].tex, vel: x.vel.tex, bg: x.bg.tex, display: x.display?.tex ?? null };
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
      if (v instanceof Float32Array) gl.uniform2fv(l, v);
      else if (Array.isArray(v)) gl.uniform2i(l, v[0], v[1]);
      else gl.uniform1f(l, v);
    }
    extra?.(p);
    ctx.fullscreen();
  };

  /** Rows [y0, y1) of strip i of n over h rows. */
  const rows = (h: number, i: number, n: number): [number, number] => [Math.floor((i * h) / n), Math.floor(((i + 1) * h) / n)];
  const scissor = (y: [number, number] | null, w: number) => {
    if (!y) return gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, y[0], w, y[1] - y[0]);
  };
  const newJob = (ctx: PassContext, jitter: boolean): MarchJob => {
    const k = Math.floor(marches / cycle);
    const [ox, oy] = patternOffset(P, marches);
    const job: MarchJob = { k, offset: [ox, oy], jitter: jitter ? marchJitter(k) : [0, 0], time: ctx.frame.time, offset2d: [ctx.weather.offset[0], ctx.weather.offset[1]], buf, strip: 0, alpha: historyAlpha(sinceReset, cycle, temporal.alpha) };
    buf = buf === 0 ? 1 : 0;
    marches++;
    sinceReset++;
    return job;
  };
  const block = (j: MarchJob) => ({ uRpOffset: j.offset, uRpBlock: P, uRpJitter: new Float32Array(j.jitter) });
  /**
   * Strip `strip` of `of` of a march: one pixel per P×P block. blueNoise() is indexed by the march target's pixel,
   * so the pixels of a block share its base value; uFrame advances once per cycle, so each pixel sees the
   * golden-ratio sequence once per update and no pixel of a block is biased against the others (a per-march uFrame
   * leaves a 2×2 checker on thin cloud). The sub-pixel jitter (T14) follows the cycle too. The clock and the field
   * are the job's (T14), uResolution the cloud target's.
   */
  const marchStrip = (ctx: PassContext, j: MarchJob, strip: number, of: number) => {
    const m = t!.march[j.buf];
    const [cw, ch] = [t!.history[0].w, t!.history[0].h];
    scissor(of > 1 ? rows(m.h, strip, of) : null, m.w);
    const wx = ctx.weather;
    const snap = { ...ctx, weather: { ...wx, offset: j.offset2d, velocity: wx.velocity, texture: wx.texture } as typeof wx };
    pass(ctx, "march", MARCH_MAIN, m, block(j), { uResolution: [cw, ch], uFrame: j.k, uTime: j.time, uWeatherOffset: j.offset2d }, (p) => bsm.bind(p, snap));
    scissor(null, 0);
  };
  /** Strip `strip` of `of` of a march's resolve into the next cloud target; the last one swaps it in. */
  const resolveStrip = (ctx: PassContext, j: MarchJob, strip: number, of: number) => {
    const [prev, next] = t!.history;
    marchRead = j.buf;
    scissor(of > 1 ? rows(next.h, strip, of) : null, next.w);
    pass(ctx, "resolve", RESOLVE_MAIN, next, {
      ...block(j),
      uRpDt: valid ? Math.max(0, j.time - resolvedAt) : 0,
      uRpValid: valid ? 1 : 0,
      uRpAlpha: j.alpha,
      uRpClip: temporal.clip,
      uRpGamma: temporal.gamma,
      uRpPad: temporal.pad,
      uRpDriftK: temporal.driftK,
    });
    scissor(null, 0);
    if (strip < of - 1) return;
    t!.history = [next, prev];
    valid = true;
    resolvedAt = j.time;
  };

  return {
    resize,
    invalidate() {
      valid = false;
    },
    tag: () => tag,
    render(ctx) {
      resize(ctx.width, ctx.height);
      const reset = !valid;
      const parts: string[] = [];
      let swapped = false;
      if (reset) {
        // A complete first image: every stale shadow cascade, then every offset of the block, each replacing what it
        // covers, unjittered (a reprojection-off reference is a reset every frame), in one frame.
        ctx.mark?.("reset");
        bsm.update(ctx, true);
        ctx.mark?.("reset");
        clock.reset();
        bgClock.reset();
        bgClock.due(ctx.frame.nowMs);
        marching = resolving = null;
        bgJob = null;
        marches -= marches % cycle;
        sinceReset = 0;
        for (let i = 0; i < cycle; i++) {
          const j = newJob(ctx, false);
          marchStrip(ctx, j, 0, 1);
          resolveStrip(ctx, j, 0, 1);
        }
        parts.push("reset");
        swapped = true;
      }
      // T18. T14's rule (`sched=t14`): a stale cascade, whole, has its frame to itself, else the background refresh,
      // else the strips. T18: a background refresh is drawn in `bgStrips` strips (layered), one a frame beside the
      // march and resolve strips; every other frame may draw one shadow-map tile (TIERS[tier].bsmTiles a cascade)
      // beside them. A frame never draws a background strip and a shadow-map tile, and a finished cascade is copied
      // into the atlas only between two marches. With one strip (the single output) the refresh frame draws nothing else.
      let bsmNow: boolean;
      let bgDue: boolean;
      if (t14) {
        bsmNow = !reset && bsm.update(ctx, false) && bsm.commit();
        bgDue = !reset && !bsmNow && bgClock.due(ctx.frame.nowMs);
        if (bgDue) bgJob = { time: ctx.frame.time, strip: 0 };
      } else {
        if (!reset && !bgJob && bgClock.due(ctx.frame.nowMs)) bgJob = { time: ctx.frame.time, strip: 0 };
        if (!reset && !marching) bsm.commit();
        const bsmWants = !reset && bsm.wants(ctx);
        bgDue = !reset && bgJob !== null && (bgStrips === 1 || !bsmWants || bgTurn);
        if (bgJob && bsmWants && bgStrips > 1) bgTurn = !bgTurn;
        bsmNow = !reset && !bgDue && bsm.update(ctx, false);
      }
      if (bsmNow) parts.push("bsm");
      if (bgDue) parts.push("bg");
      if (!reset && !(bgDue && bgStrips === 1) && !(t14 && bsmNow)) {
        if (!marching && clock.due(ctx.frame.nowMs)) marching = newJob(ctx, temporal.jitter);
        if (resolving) {
          ctx.mark?.("resolve");
          resolveStrip(ctx, resolving, resolving.strip, spread);
          if (++resolving.strip >= spread) {
            resolving = null;
            swapped = true;
          }
          parts.push("resolve");
        }
        if (marching) {
          ctx.mark?.("march");
          marchStrip(ctx, marching, marching.strip, spread);
          parts.push("march");
          if (++marching.strip >= spread) {
            // Its resolve starts next frame (the previous one has had as many frames and is done).
            if (resolving) {
              ctx.mark?.("resolve");
              for (let i = resolving.strip; i < spread; i++) resolveStrip(ctx, resolving, i, spread);
              swapped = true;
            }
            resolving = { ...marching, strip: 0 };
            marching = null;
          }
        }
      }
      const marched = swapped;
      tag = parts.join("+");
      if (reset) pass(ctx, "velocity", VELOCITY_MAIN, t!.vel, { uRpDriftK: temporal.driftK });
      const dt = { uRpDt: Math.max(0, ctx.frame.time - resolvedAt), uRpSharpness: temporal.sharpness };
      if (!layered) {
        if (reset || bgDue) {
          if (!reset) ctx.mark?.("bg");
          pass(ctx, "background", BACKGROUND_MAIN, t!.bg);
          pass(ctx, "display", DISPLAY_MAIN, t!.display!);
          bgJob = null;
        }
        // hold: nothing changed since the last drawn frame, so the canvas keeps showing it.
        if (output.hold && !reset && !marched) return;
        ctx.mark?.("composite");
        pass(ctx, "composite", COMPOSITE_MAIN, { tex: null, fbo: null, w: ctx.width, h: ctx.height }, dt);
        return;
      }
      // Layered: the reset draws both canvases' backgrounds whole; a refresh draws strip i of each into its back buffer,
      // and the last strip swaps both (the cloud context's bg target, the background canvas) in this frame.
      let bgNow = reset;
      if (reset) {
        pass(ctx, "background", BACKGROUND_MAIN, t!.bg);
        background?.present(true, ctx.frame.index);
      } else if (bgDue && bgJob) {
        const j = bgJob;
        ctx.mark?.("bg");
        const nx = t!.bgNext!;
        scissor(bgStrips > 1 ? rows(nx.h, j.strip, bgStrips) : null, nx.w);
        pass(ctx, "background", BACKGROUND_MAIN, nx, {}, { uTime: j.time });
        scissor(null, 0);
        background?.present(true, ctx.frame.index, { i: j.strip, of: bgStrips, time: j.time });
        if (++j.strip >= bgStrips) {
          [t!.bg, t!.bgNext] = [nx, t!.bg];
          bgJob = null;
          bgNow = true;
        }
      } else background?.present(false, ctx.frame.index);
      if (output.hold && !reset && !marched && !bgNow) return;
      const [ow, oh] = layeredSize(ctx.width, ctx.height, sOut);
      ctx.mark?.("layered");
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
/** T18: one cascade into the scratch target (n × n), drawn in row tiles. */
const BSM_TILE_MAIN = /* glsl */ `
void main() {
  outColor = bsmColumn(gl_FragCoord.xy / uBsmSize, uBsmCascade);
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

function createBsm(gl: WebGL2RenderingContext, tier: QualityTier, tileCount = TIERS[tier].bsmTiles, size: number = TIERS[tier].bsmSize) {
  const n = size;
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
  // T18: a stale cascade is redrawn here in TIERS[tier].bsmTiles row tiles (one a frame), every tile with the light,
  // field offset and clock of its first, then copied into the atlas between two marches (commit): the march never
  // reads a half-drawn cascade, and no frame carries a whole one.
  const tiles = Math.max(1, Math.min(n, tileCount));
  const scratch = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, scratch);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, n, n);
  const scratchFbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, scratchFbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scratch, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("[vol] BSM scratch incomplete");
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  type BsmJob = { c: number; light: Vec3; at: [number, number]; time: number; tile: number };
  let job: BsmJob | null = null;
  let ready: BsmJob | null = null;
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

  /** One row tile of the job into the scratch target. */
  const drawTile = (ctx: PassContext, j: BsmJob) => {
    ctx.mark?.(`bsm${j.c}`);
    const p = ctx.program("bsm-tile", BSM_TILE_MAIN);
    gl.bindFramebuffer(gl.FRAMEBUFFER, scratchFbo);
    gl.viewport(0, 0, n, n);
    const y0 = Math.floor((j.tile * n) / tiles);
    const y1 = Math.floor(((j.tile + 1) * n) / tiles);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, y0, n, y1 - y0);
    ctx.apply(p, { uResolution: [n, n], uTime: j.time, uWeatherOffset: j.at });
    gl.activeTexture(gl.TEXTURE0 + BSM_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, dummy);
    const l = lights(j.light);
    l[j.c] = j.light;
    set(p, l, [0, 0, 0, 0, 0, 0], false, j.c);
    ctx.fullscreen();
    gl.disable(gl.SCISSOR_TEST);
    j.tile++;
  };

  return {
    /**
     * Draws stale cascades. `all` (after a reset): every stale one, whole, now. Otherwise (T18) one row tile of the
     * stalest cascade (near first) into the scratch target; the finished cascade waits for commit(). Returns whether
     * it drew (the frame's tag). The refresh triggers are T12's (bsmStale).
     */
    update(ctx: PassContext, all: boolean): boolean {
      if (started < 0) started = ctx.frame.nowMs;
      lastNow = ctx.frame.nowMs;
      const u = ctx.uniforms;
      if (!u) return false;
      const light = bsmKeyLight(u);
      if (light[1] < BSM_MIN_LY) return false;
      let drew = false;
      if (all) {
        job = ready = null;
        for (let c = 0; c < 3; c++) {
          if (!bsmStale(drawn[c]!, light, ctx.weather.offset, (2 * BSM_EXTENT_KM[c]!) / n, GEOMETRY_MAP_KM)) continue;
          ctx.mark?.(`bsm${c}`);
          draw(ctx, c, light);
          drew = true;
        }
      } else if (!ready) {
        if (!job) {
          for (let c = 0; c < 3; c++) {
            if (!bsmStale(drawn[c]!, light, ctx.weather.offset, (2 * BSM_EXTENT_KM[c]!) / n, GEOMETRY_MAP_KM)) continue;
            job = { c, light: [...light] as Vec3, at: [ctx.weather.offset[0], ctx.weather.offset[1]], time: ctx.frame.time, tile: 0 };
            break;
          }
        }
        if (job) {
          drawTile(ctx, job);
          drew = true;
          if (job.tile >= tiles) [ready, job] = [job, null];
        }
      }
      if (typeof window !== "undefined" && window.__vol) window.__vol.bsm = { draws: [...draws], seconds: (lastNow - started) / 1000 };
      return drew;
    },
    /** T18: whether update(ctx, false) would draw a tile now (a job in progress, or a stale cascade and none waiting). */
    wants(ctx: PassContext): boolean {
      if (job) return true;
      const u = ctx.uniforms;
      if (ready || !u) return false;
      const light = bsmKeyLight(u);
      if (light[1] < BSM_MIN_LY) return false;
      return [0, 1, 2].some((c) => bsmStale(drawn[c]!, light, ctx.weather.offset, (2 * BSM_EXTENT_KM[c]!) / n, GEOMETRY_MAP_KM));
    },
    /** T18: copies a finished cascade into the atlas (call between marches, so one march reads one atlas). */
    commit(): boolean {
      if (!ready) return false;
      const j = ready;
      ready = null;
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, scratchFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbo);
      gl.blitFramebuffer(0, 0, n, n, j.c * n, 0, (j.c + 1) * n, n, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      drawn[j.c] = { light: j.light, at: j.at };
      draws[j.c]!++;
      return true;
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
      gl.deleteTexture(scratch);
      gl.deleteFramebuffer(fbo);
      gl.deleteFramebuffer(scratchFbo);
    },
  };
}
