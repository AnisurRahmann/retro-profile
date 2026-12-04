/**
 * The ground truth's sweep (T12's gt=1; T15 owns the tiling). Every pixel at scale 1 with VOL_GT's brute-force
 * sampling of the same model, drawn in scissored tiles over many frames; each finished sweep is one sample of the
 * reference mean (fresh() is true on that frame only) and the renderer's accum folds it in.
 *
 * T15: adaptive tiles instead of T12's batches of 4×4. The screen is cut into GT_TILE_START² blocks, and a block into
 * square tiles of the current size (a power of two). One tile is drawn per animation frame, inside its own
 * TIME_ELAPSED query, and the next is drawn only once that query's result is in, so no more than one ground-truth
 * draw is ever queued. A draw over GT_DRAW_MS halves the tile (as many times as its cost asks, a quarter each); a
 * draw under GT_GROW_MS doubles it, back up to GT_TILE_START. A block remembers the tile it ended on and starts the
 * next sweep there. T12's batches lost B's context: a rare 4×4 tile ran for seconds inside a batch of hundreds.
 */
import { GT_MARKER } from "./assemble";
import type { CloudPipeline, PassContext } from "./types";

/** Dev, test and debug builds only: the release bundle folds this to false (DECISIONS #120). */
const DEBUG = process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_SKY_DEBUG === "1" || process.env.NEXT_PUBLIC_E2E === "1";

/** The first tile edge (px), and the largest. */
export const GT_TILE_START = 128;
/** A draw that took longer than this (GPU ms) halves the tile. */
export const GT_DRAW_MS = 50;
/** A draw under this doubles the tile (×4 the area stays under GT_DRAW_MS with room for the cost to vary). */
export const GT_GROW_MS = 10;

/** The shadow map's unit in targets.ts (BSM_UNIT): every pass declares uBsmMap, so the GT binds a dummy there. */
const GT_BSM_UNIT = 12;
const GT_IMAGE_UNIT = 13;

/** The tile after a draw of `tile` px took `ms`: halved until its estimated cost (∝ area) is under GT_DRAW_MS. */
export function gtNextTile(tile: number, ms: number): number {
  let t = tile;
  if (ms > GT_DRAW_MS) {
    for (let c = ms; c > GT_DRAW_MS && t > 1; c /= 4) t >>= 1;
    return t;
  }
  return ms < GT_GROW_MS && t < GT_TILE_START ? t * 2 : t;
}

/** A tile: its lower-left corner (GL px, y up) and its edge before clipping. */
export type GtTile = { x: number; y: number; size: number };
/** A region of the image to sweep (GL px, y up). */
export type GtRect = { x: number; y: number; w: number; h: number };

/**
 * The sweep's work list: the blocks of `rects` (the whole w×h image when empty), each cut into tiles of at most
 * `tileFor(block)` px as it is reached. `take(tile)` returns the next tile no larger than `tile`, clipped to the image;
 * null when the sweep is done. Every pixel of the rects is covered exactly once, whatever sizes are asked for.
 */
export function gtWorkList(w: number, h: number, rects: GtRect[] = []) {
  const regions = rects.length ? rects : [{ x: 0, y: 0, w, h }];
  const blocks: { tile: GtTile; region: GtRect; index: number }[] = [];
  const B = GT_TILE_START;
  const cols = Math.ceil(w / B);
  for (const r of regions)
    for (let y = Math.floor(r.y / B) * B; y < r.y + r.h; y += B)
      for (let x = Math.floor(r.x / B) * B; x < r.x + r.w; x += B) blocks.push({ tile: { x, y, size: B }, region: r, index: Math.floor(y / B) * cols + Math.floor(x / B) });
  let b = 0;
  let stack: GtTile[] = [];
  const clip = (t: GtTile, r: GtRect): GtRect | null => {
    const x0 = Math.max(t.x, r.x, 0);
    const y0 = Math.max(t.y, r.y, 0);
    const x1 = Math.min(t.x + t.size, r.x + r.w, w);
    const y1 = Math.min(t.y + t.size, r.y + r.h, h);
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  };
  return {
    /** The block the next tile comes from (its index in the full image's block grid), or -1 when done. */
    block: (): number => (stack.length ? blocks[b - 1]!.index : b < blocks.length ? blocks[b]!.index : -1),
    take(tile: number): GtRect | null {
      for (;;) {
        if (!stack.length) {
          if (b >= blocks.length) return null;
          stack = [blocks[b++]!.tile];
        }
        const region = blocks[b - 1]!.region;
        const t = stack.pop()!;
        const c = clip(t, region);
        if (!c) continue;
        if (t.size > tile && t.size > 1) {
          const s = t.size / 2;
          // Pushed in reverse so the tiles come out in raster order (bottom-left first).
          stack.push({ x: t.x + s, y: t.y + s, size: s }, { x: t.x, y: t.y + s, size: s }, { x: t.x + s, y: t.y, size: s }, { x: t.x, y: t.y, size: s });
          continue;
        }
        return c;
      }
    },
  };
}

/** The R2 sequence (Roberts 2018): a sub-pixel offset per sweep, so the mean is box-filtered over each pixel. */
export const gtJitter = (k: number): [number, number] => [(0.5 + k * 0.7548776662) % 1, (0.5 + k * 0.5698402909) % 1];

/**
 * Debug: `gtrect=x,y,w,h[;x,y,w,h…]` (device px from the top left) sweeps only those regions (the rest stays
 * black), so a diagnosis can converge a few crops in minutes instead of a whole frame in hours.
 */
function gtRects(height: number): GtRect[] {
  if (!DEBUG || typeof location === "undefined") return [];
  const v = new URLSearchParams(location.search).get("gtrect");
  if (!v) return [];
  return v
    .split(";")
    .map((s) => s.split(",").map(Number))
    .filter((n) => n.length === 4 && n.every(Number.isFinite))
    .map(([x, y, w, h]) => ({ x: x!, y: height - y! - h!, w: w!, h: h! }));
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

type Timer = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };

/** gt=1's pipeline. The renderer leaves its own per-frame timer query off for it (queries can't nest). */
export function createGtPipeline(gl: WebGL2RenderingContext): CloudPipeline & { tag?(): string } {
  const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2") as Timer | null;
  let img: { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number } | null = null;
  const dummy = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, dummy);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, 1, 1);
  let tile = GT_TILE_START;
  /** Per block (index in the image's block grid): the tile it ended the last sweep on. */
  const blockTile = new Map<number, number>();
  let work: ReturnType<typeof gtWorkList> | null = null;
  let block = -1;
  let inflight: { q: WebGLQuery | null; fence: WebGLSync; at: number } | null = null;
  let sweep = 0;
  let fresh = false;
  let sweepStart = 0;
  let frames = 0;
  let draws = 0;
  let lastMs = 0;
  let maxMs = 0;
  let stats = { sweeps: 0, sweepMs: 0, frames: 0, tilesPerFrame: 1, tile, draws: 0, drawMs: 0, maxDrawMs: 0 };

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
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    img = { tex, fbo, w, h };
    work = null;
  };
  // The rect in flight (GL pixels, bottom-left origin): which region a lost context died in.
  let rect: [number, number, number, number] | null = null;
  const publish = (progress?: number) => {
    if (typeof window === "undefined" || !window.__vol) return;
    window.__vol.gt = { ...stats, tile, draws, drawMs: lastMs, maxDrawMs: maxMs, ...(rect ? { rect } : {}), ...(progress === undefined ? {} : { progress }) };
  };

  /** The finished draw's GPU ms, or null while it is still running. */
  const finished = (now: number): number | null => {
    const f = inflight!;
    if (f.q) {
      if (!gl.getQueryParameter(f.q, gl.QUERY_RESULT_AVAILABLE)) return null;
      const disjoint = gl.getParameter(timer!.GPU_DISJOINT_EXT) as boolean;
      const ns = gl.getQueryParameter(f.q, gl.QUERY_RESULT) as number;
      gl.deleteQuery(f.q);
      gl.deleteSync(f.fence);
      // A disjoint result (the GPU clock changed) is unusable, and so is a nonsense one (seen as ~6e12 ms just
      // before a context loss): the wall time since the submit stands in.
      const ms = ns / 1e6;
      return disjoint || !Number.isFinite(ms) || ms < 0 || ms > 60_000 ? now - f.at : ms;
    }
    // No timer: the wall time from the submit to its fence (one frame's resolution).
    const status = gl.clientWaitSync(f.fence, 0, 0);
    if (status === gl.TIMEOUT_EXPIRED) return null;
    if (status === gl.WAIT_FAILED) throw new Error("[vol] gt: fence failed");
    gl.deleteSync(f.fence);
    return now - f.at;
  };

  return {
    resize,
    invalidate() {
      work = null;
    },
    fresh: () => fresh,
    tag: () => "gt",
    render(ctx: PassContext) {
      resize(ctx.width, ctx.height);
      fresh = false;
      const x = img!;
      // A lost context draws nothing and its queries never finish: without this the sweeps would stall or race.
      if (gl.isContextLost()) throw new Error("[vol] gt: WebGL context lost");
      const now = ctx.frame.nowMs;
      if (inflight) {
        const ms = finished(now);
        if (ms === null) return;
        inflight = null;
        draws++;
        lastMs = ms;
        maxMs = Math.max(maxMs, ms);
        tile = gtNextTile(tile, ms);
      }
      if (!work) {
        work = gtWorkList(x.w, x.h, gtRects(x.h));
        block = -1;
        sweepStart = now;
        frames = 0;
      }
      frames++;
      const nextBlock = work.block();
      if (nextBlock !== block) {
        if (block >= 0) blockTile.set(block, tile);
        block = nextBlock;
        if (block >= 0 && blockTile.has(block)) tile = blockTile.get(block)!;
      }
      const r = work.take(tile);
      if (r) {
        const p = ctx.program("gt", GT_MAIN);
        gl.bindFramebuffer(gl.FRAMEBUFFER, x.fbo);
        gl.viewport(0, 0, x.w, x.h);
        ctx.apply(p, { uResolution: [x.w, x.h], uFrame: sweep });
        gl.uniform2fv(gl.getUniformLocation(p, "uGtJitter"), gtJitter(sweep));
        gl.activeTexture(gl.TEXTURE0 + GT_BSM_UNIT);
        gl.bindTexture(gl.TEXTURE_2D, dummy);
        gl.uniform1i(gl.getUniformLocation(p, "uBsmMap"), GT_BSM_UNIT);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(r.x, r.y, r.w, r.h);
        rect = [r.x, r.y, r.w, r.h];
        const q = timer ? gl.createQuery() : null;
        if (q) gl.beginQuery(timer!.TIME_ELAPSED_EXT, q);
        ctx.fullscreen();
        if (q) gl.endQuery(timer!.TIME_ELAPSED_EXT);
        gl.disable(gl.SCISSOR_TEST);
        inflight = { q, fence: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!, at: now };
        gl.flush();
        publish();
        return;
      }
      // The sweep is complete (its last draw has finished): present it, one sample of the mean.
      if (block >= 0) blockTile.set(block, tile);
      const c = ctx.program("gt-composite", GT_COMPOSITE_MAIN);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, ctx.width, ctx.height);
      ctx.apply(c);
      gl.activeTexture(gl.TEXTURE0 + GT_IMAGE_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, x.tex);
      gl.uniform1i(gl.getUniformLocation(c, "uGtImage"), GT_IMAGE_UNIT);
      ctx.fullscreen();
      fresh = true;
      sweep++;
      work = null;
      stats = { sweeps: sweep, sweepMs: now - sweepStart, frames, tilesPerFrame: 1, tile, draws, drawMs: lastMs, maxDrawMs: maxMs };
      publish();
    },
    dispose() {
      free();
      if (inflight) {
        if (inflight.q) gl.deleteQuery(inflight.q);
        gl.deleteSync(inflight.fence);
      }
      gl.deleteTexture(dummy);
    },
  };
}
