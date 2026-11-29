/**
 * The home sky's view → a VolSkyState (I1). Pure: from-weather.ts for the clouds, home-view.ts for the camera and
 * the arc's sun and moon directions, astro.ts for the moon's phase, gradient.ts's colours as linear RGB.
 */
import { moon as moonAt } from "@/lib/sky/astro";
import { oklabToRgb, toLinear, type Lab } from "@/lib/sky/color";
import type { Vec3 } from "@/components/sky/volumetric/types";
import type { HomeSkyInput, VolSkyState } from "./cloud-layer";
import { volWeatherFrom } from "./from-weather";
import { HOME_FOV_Y, HOME_VIEW_AZ, homeCamera, unproject } from "./home-view";

const lin = (c: Lab): Vec3 => oklabToRgb(c).map(toLinear) as Vec3;

export function homeVolState(i: HomeSkyInput): VolSkyState {
  const cam = homeCamera(i.horizon, HOME_FOV_Y, HOME_VIEW_AZ);
  const m = moonAt(i.time);
  return {
    time: i.time,
    sun: { dir: unproject(i.sunScreen.x, i.sunScreen.y, cam, i.aspect), elDeg: i.sunElDeg },
    moon: {
      dir: unproject(i.moonScreen.x, i.moonScreen.y, cam, i.aspect),
      elDeg: i.moonElDeg,
      fraction: m.fraction,
      phase: m.phase,
      angle: m.angle,
    },
    colours: { zenith: lin(i.colours.zenith), mid: lin(i.colours.mid), horizon: lin(i.colours.horizon) },
    ...volWeatherFrom(i.weather, i.time),
    reducedMotion: i.reducedMotion,
    view: { horizon: i.horizon, fovY: HOME_FOV_Y, azDeg: HOME_VIEW_AZ },
  };
}

/** A key that changes when the drawn state does: directions to ~0.05°, colours to 1/1000, the rest as is. */
export function volStateKey(s: VolSkyState): string {
  const r = (x: number, k = 1000) => Math.round(x * k);
  const v = (d: Vec3) => d.map((x) => r(x)).join(",");
  return [
    v(s.sun.dir),
    r(s.sun.elDeg, 10),
    v(s.moon.dir),
    r(s.moon.elDeg, 10),
    r(s.moon.fraction, 100),
    v(s.colours.zenith),
    v(s.colours.mid),
    v(s.colours.horizon),
    s.type,
    r(s.coverage, 100),
    r(s.precipitation, 100),
    r(s.windKmh, 10),
    r(s.windFromDeg),
    s.seed,
    s.reducedMotion ? 1 : 0,
    r(s.view.horizon),
  ].join("|");
}
