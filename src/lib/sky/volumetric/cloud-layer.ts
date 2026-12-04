/**
 * The home page's cloud-source seam (I1, DECISIONS #303): what the home sky hands a cloud layer, and what a cloud
 * layer offers. Types only, so the home renderer can name them without pulling any volumetric code into a default
 * build. The real-time volumetric renderer implements it (src/components/sky/volumetric/home-layer.ts); a future
 * baked-plate compositor implements the same interface, so nothing specific to the renderer leaks out of it.
 */
import type { CloudType, QualityTier, Vec3 } from "@/components/sky/volumetric/types";
import type { SkyColors } from "@/lib/sky/gradient";
import type { SylhetWeather } from "@/lib/sky/weather";

/** One state of the home sky for a cloud layer. Directions are world unit vectors (+x east, +y up, +z north). */
export type VolSkyState = {
  /** The instant drawn (scrubbed or live). */
  time: Date;
  /**
   * The sun: `dir` is the stylised arc's on-screen position un-projected through the camera (where the disc is
   * drawn and where the clouds are lit from, #305); `elDeg` is the REAL elevation (suncalc), which drives the
   * colours, the irradiance, the aureole and visibility.
   */
  sun: { dir: Vec3; elDeg: number };
  /** The moon, likewise: arc direction, real elevation; phase and bright-limb angle from suncalc. */
  moon: { dir: Vec3; elDeg: number; fraction: number; phase: number; angle: number };
  /** Linear RGB from gradient.ts at the real sun elevation and the home page's condition (the CSS gradient's). */
  colours: { zenith: Vec3; mid: Vec3; horizon: Vec3 };
  type: CloudType;
  /** The renderer's coverage, 0..1 (from-weather.ts). */
  coverage: number;
  /** 0..1. */
  precipitation: number;
  windKmh: number;
  /** The bearing the wind blows FROM (meteorological; 270 = clouds move east). */
  windFromDeg: number;
  /** Weather-map seed: a hash of the Asia/Dhaka date, stable for the day. */
  seed: number;
  /** prefers-reduced-motion: cloud time and drift frozen, one render per state change. */
  reducedMotion: boolean;
  /**
   * The camera: the horizon row as a fraction of the viewport height from the top, the vertical field of view and
   * the azimuth it faces (the home page faces south: east on the left, west on the right).
   */
  view: { horizon: number; fovY: number; azDeg: number };
};

/** The two canvases the host gives a cloud layer, already in the page in z order (background under clouds). */
export type CloudLayerSlots = { background: HTMLCanvasElement; clouds: HTMLCanvasElement };

export type CloudLayer = {
  /** Start drawing into the slots. Rejects when the layer can't run here (no WebGL2, a shader error). */
  mount(container: HTMLElement, layers: CloudLayerSlots, initial: VolSkyState): Promise<void>;
  /** A new sky state. A volumetric layer resets its temporal history on each call: throttle scrubs. */
  setState(s: VolSkyState): void;
  setTier(t: QualityTier | "auto"): void;
  destroy(): void;
};

/** The host's view of the sky, from which the cloud module builds a VolSkyState (home-state.ts). */
export type HomeSkyInput = {
  time: Date;
  /** The effective weather (/api/sylhet with any ?wx override). */
  weather: SylhetWeather;
  /** Real elevations (suncalc) and the home page's sky colours (OKLab, gradient.ts). */
  sunElDeg: number;
  moonElDeg: number;
  colours: SkyColors;
  /** The sun's and moon's on-screen positions as the particle layer draws them: fractions of the viewport. */
  sunScreen: { x: number; y: number };
  moonScreen: { x: number; y: number };
  /** The horizon row at scroll 0, a fraction of the viewport height from the top; the viewport's aspect (w / h). */
  horizon: number;
  aspect: number;
  reducedMotion: boolean;
};
