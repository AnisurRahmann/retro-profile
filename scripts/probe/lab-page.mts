/**
 * What the T17 probes share to drive the lab page: Chromium on the GPU, the wait for window.__vol, and a screenshot
 * of the canvas alone. LAB_URL is read by each command (lab-url.mts), never here. No browser is launched at import.
 *
 * The evaluate callbacks stay plain, with no const-bound inner functions: tsx (esbuild keepNames) would wrap those in a
 * __name helper that does not exist in the page once Playwright has serialised the callback (T6).
 */
import { chromium, type Browser, type Page } from "@playwright/test";
import type { VolDebug } from "../../src/components/sky/volumetric/types";

/** Chromium on the real GPU: ANGLE/Metal on macOS (the march takes seconds a frame on software GL). */
export const GPU_ARGS: readonly string[] = ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"];
export const openLabBrowser = (): Promise<Browser> => chromium.launch({ args: [...GPU_ARGS] });

/** window.__vol, plus the flag a reference render needs (T10 wired accumReady; see handoffs/T9.md "Requests"). */
export type VolHook = VolDebug & { accumReady?: boolean };

/**
 * Waits until the renderer has drawn more than `minFrames` frames, or set __vol.error, and returns the hook. The
 * frames climb only while the renderer lives, so a disposed StrictMode first instance never satisfies this.
 */
export const waitReady = async (page: Page, minFrames = 40): Promise<VolHook> => {
  await page.waitForFunction(
    (n: number) => {
      const v = (window as { __vol?: VolHook }).__vol;
      return !!v && (v.error !== null || (v.ready && v.frames > n));
    },
    minFrames,
    { timeout: 120_000, polling: 250 },
  );
  const v = await page.evaluate(() => (window as { __vol?: VolHook }).__vol);
  if (!v || v.error) throw new Error(`[vol] ${v?.error ?? "renderer did not start"}`);
  return v;
};

/**
 * The lab's own chrome over the canvas: the controls pill with its ms readout (T3) and Next's dev indicator (dev
 * servers only). A capture that reads pixels, or is kept as a reference, must not have them: the dark pill reads as
 * covered sky in the top right corner.
 */
export const HIDE_CHROME_CSS = "[data-vol-controls],nextjs-portal{display:none!important}";

/** The page as PNG bytes, with the chrome hidden for the capture only (the page itself is left as it was). */
export const shootCanvas = (page: Page): Promise<Buffer> => page.screenshot({ style: HIDE_CHROME_CSS });

/** A duration for a log line: "1h 43m", "35m 02s", "9.4s". */
export const fmtDuration = (ms: number): string => {
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(Math.floor(s % 60)).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
};
