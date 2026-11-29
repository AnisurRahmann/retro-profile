/**
 * The registry of JS debug views (owner T0). A task registers its view from its own module, at import time or when
 * its factory runs; renderer.ts shows it for ?debug=<name> instead of the pipeline. See DebugView in types.ts.
 *
 * T15 adds two debug-build-only views (shaders in debug-views.glsl.ts): ?debug=xsection, the cloud field's density on
 * a vertical plane (xsd, xsaz, xsm, xsalt, xsmode), to see whether a pattern on screen is in the field itself or comes
 * from sampling it; ?debug=zenith (zk), the layer's vertical transmittance seen from below, to calibrate the coverage.
 */
import { XSECTION_MAIN, ZENITH_MAIN } from "./debug-views.glsl";
import type { DebugContext, DebugView } from "./types";

/** Dev, test and debug builds only: the release bundle folds this to false (DECISIONS #120). */
const DEBUG = process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_SKY_DEBUG === "1" || process.env.NEXT_PUBLIC_E2E === "1";

const views = new Map<string, DebugView>();

export function registerDebugView(name: string, view: DebugView | ((ctx: DebugContext) => void)): void {
  views.set(name, typeof view === "function" ? { draw: view } : view);
}

export const debugView = (name: string): DebugView | undefined => views.get(name);

// ── ?debug=xsection and ?debug=zenith (T15) ─────────────────────────────────────────────────────────────────────────────────────────

function param(q: URLSearchParams, name: string, fallback: number): number {
  const v = q.get(name);
  const n = v === null || v === "" ? NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

if (DEBUG) {
  registerDebugView("xsection", (ctx) => {
    const { gl, width, height } = ctx;
    const q = new URLSearchParams(location.search);
    const p = ctx.program("xsection", XSECTION_MAIN);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    ctx.apply(p, { uResolution: [width, height] });
    gl.uniform4f(gl.getUniformLocation(p, "uXs"), param(q, "xsd", 8), param(q, "xsm", 5), param(q, "xsalt", 1.2), param(q, "xsmode", 0));
    gl.uniform1f(gl.getUniformLocation(p, "uXsAz"), (param(q, "xsaz", 0) * Math.PI) / 180);
    ctx.fullscreen();
  });
  registerDebugView("zenith", (ctx) => {
    const { gl, width, height } = ctx;
    const p = ctx.program("zenith", ZENITH_MAIN);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    ctx.apply(p, { uResolution: [width, height] });
    gl.uniform1f(gl.getUniformLocation(p, "uZk"), param(new URLSearchParams(location.search), "zk", 40));
    ctx.fullscreen();
  });
}
