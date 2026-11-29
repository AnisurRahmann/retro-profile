/**
 * The home page's volumetric cloud layer (I1, DECISIONS #303–#308): the CloudLayer seam
 * (src/lib/sky/volumetric/cloud-layer.ts) implemented with the lab's renderer in its layered output, unchanged: the
 * same cloud model, lighting and pipeline. Only its inputs come from the home sky: the weather (from-weather.ts),
 * the camera on the home page's horizon, and the sun and moon where the arc draws them (home-view.ts).
 *
 * Loaded only by a NEXT_PUBLIC_SKY_VOL=1 build, with a dynamic import from SkyRenderer after first paint. A default
 * build holds none of this (scripts/check-bundle.ts fails on VOL_HOME_MARKER).
 *
 * - setState resets the renderer's temporal history (DECISIONS D8): the host throttles scrubs to 10 Hz.
 * - Reduced motion: the clock and the drift are frozen (LabState.freeze); after each state the renderer draws for
 *   REDUCED_SETTLE_MS, long enough for the 4×4 history to fill, then pauses on that frame.
 */
import { rgbToOklab, oklabToRgb, toLinear, type Lab } from "@/lib/sky/color";
import { smoothstep, sunColor } from "@/lib/sky/gradient";
import { dayOfYear, dhakaParts } from "@/lib/sky/time";
import type { CloudLayer, CloudLayerSlots, HomeSkyInput, VolSkyState } from "@/lib/sky/volumetric/cloud-layer";
import { volCloudRgb } from "@/lib/sky/volumetric/home-backing";
import { homeVolState, volStateKey } from "@/lib/sky/volumetric/home-state";
import { azElOf, homeCamera } from "@/lib/sky/volumetric/home-view";
import { startRenderer } from "./renderer";
import { LAB_DEFAULTS, QUALITY_TIERS, type LabScene, type LabState, type QualityTier, type Vec3, type VolRenderer } from "./types";

/** Marks a page running this module (html[data-sky-vol]); check:bundle looks for it in default builds. */
export const VOL_HOME_MARKER = "sky-vol-home";
/** Reduced motion: how long the renderer draws after a state change before it holds the frame (ms). */
export const REDUCED_SETTLE_MS = 2500;
/** Frames drawn before the layer counts as ready (its canvases fade in). */
const READY_FRAMES = 3;

const pad = (n: number) => String(n).padStart(2, "0");
const lin = (c: [number, number, number]): Vec3 => c.map(toLinear) as Vec3;

/** The lab state that carries a VolSkyState's clouds, clock and tier (layered output, no review params). */
export function labStateFor(s: VolSkyState, tier: QualityTier | "auto"): LabState {
  const p = dhakaParts(s.time);
  return {
    ...LAB_DEFAULTS,
    date: `${p.y}-${pad(p.m)}-${pad(p.d)}`,
    t: `${pad(Math.floor(p.minutes / 60))}:${pad(p.minutes % 60)}`,
    cov: s.coverage,
    type: s.type,
    wind: s.windKmh,
    from: s.windFromDeg,
    precip: s.precipitation,
    tier,
    seed: s.seed,
    freeze: s.reducedMotion,
    view: s.view.azDeg,
    out: "layered",
  };
}

/** sceneFor's scene with the home sky's camera, sun, moon and colours. */
export function sceneWith(base: LabScene, s: VolSkyState): LabScene {
  const cam = homeCamera(s.view.horizon, s.view.fovY, s.view.azDeg);
  const el = s.sun.elDeg;
  return {
    ...base,
    sun: { azDeg: azElOf(s.sun.dir).azDeg, elDeg: el, dir: s.sun.dir, colour: lin(sunColor(Math.max(0, el))), visible: smoothstep(-1.5, 1, el) },
    moon: {
      azDeg: azElOf(s.moon.dir).azDeg,
      elDeg: s.moon.elDeg,
      dir: s.moon.dir,
      fraction: s.moon.fraction,
      phase: s.moon.phase,
      angle: s.moon.angle,
      visible: smoothstep(-1, 1, s.moon.elDeg),
    },
    sky: { ...base.sky, zenith: s.colours.zenith, mid: s.colours.mid, horizon: s.colours.horizon },
    stars: { ...base.stars, alpha: 1 - smoothstep(-10, -3, el), seed: dayOfYear(s.time) },
    camera: cam,
  };
}

export function createVolumetricCloudLayer(): CloudLayer {
  let r: VolRenderer | null = null;
  let cur: VolSkyState | null = null;
  let tier: QualityTier | "auto" = "auto";
  let hold = 0;
  let dead = false;
  const settle = () => {
    if (!r || !cur) return;
    window.clearTimeout(hold);
    r.setPaused(false);
    if (cur.reducedMotion) hold = window.setTimeout(() => r?.setPaused(true), REDUCED_SETTLE_MS);
  };
  return {
    async mount(_container: HTMLElement, layers: CloudLayerSlots, initial: VolSkyState) {
      cur = initial;
      const x = await startRenderer(layers.clouds, labStateFor(initial, tier), { background: layers.background, scene: (b) => (cur ? sceneWith(b, cur) : b) });
      if (dead) return x.dispose();
      r = x;
      document.documentElement.dataset.skyVol = VOL_HOME_MARKER;
      await new Promise<void>((done) => {
        let n = 0;
        const off = x.onFrameTime(() => {
          if (++n < READY_FRAMES) return;
          off();
          done();
        });
      });
      settle();
    },
    setState(s) {
      cur = s;
      r?.setState(labStateFor(s, tier));
      settle();
    },
    setTier(t) {
      tier = t;
      if (cur) r?.setState(labStateFor(cur, t));
      settle();
    },
    destroy() {
      dead = true;
      window.clearTimeout(hold);
      r?.dispose();
      r = null;
      delete document.documentElement.dataset.skyVol;
    },
  };
}

/** `?tier=` (VOL builds, the owner's testing): high, medium, low or auto; anything else is auto. */
export function tierParam(search: string): QualityTier | "auto" {
  const t = new URLSearchParams(search).get("tier");
  return (QUALITY_TIERS as readonly string[]).includes(t ?? "") ? (t as QualityTier) : "auto";
}

/** The backing model's cloud (home-backing.ts) for a state, as OKLab. */
export function backingCloud(s: VolSkyState, zenith: Lab): Lab {
  return rgbToOklab(
    volCloudRgb({ type: s.type, sunElDeg: s.sun.elDeg, moonElDeg: s.moon.elDeg, moonFraction: s.moon.fraction, zenith: oklabToRgb(zenith) }),
  );
}

export const homeVol = { createLayer: createVolumetricCloudLayer, stateFor: (i: HomeSkyInput) => homeVolState(i), key: volStateKey, backingCloud, tierParam };
export type HomeVol = typeof homeVol;
