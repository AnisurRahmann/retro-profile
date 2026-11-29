/** I1: the volumetric home preview's camera, state and backing cloud (home-view, home-state, home-backing, home-layer). */
import { describe, expect, it } from "vitest";
import { decide, TEXT } from "@/lib/sky/backing";
import { luminance, oklabToRgb, type RGB } from "@/lib/sky/color";
import { skyColors } from "@/lib/sky/gradient";
import { skyModel } from "@/lib/sky/model";
import { arcGeom, stageHeightFor } from "@/lib/sky/arc";
import { dhakaDate } from "@/lib/sky/time";
import { UNKNOWN_WEATHER } from "@/lib/sky/weather";
import { GEOMETRY, LAB_DEFAULTS, type Vec3 } from "@/components/sky/volumetric/types";
import { commonGlsl } from "@/components/sky/volumetric/common.glsl";
import { lightingGlsl } from "@/components/sky/volumetric/lighting.glsl";
import { sceneFor } from "@/lib/sky/volumetric/scene";
import { azElOf, homeCamera, pitchFor, project, unproject } from "@/lib/sky/volumetric/home-view";
import { homeVolState, volStateKey } from "@/lib/sky/volumetric/home-state";
import { BRIGHT_COS, DECK_TAU, octaves, VOL_LIGHTING, VOL_MOON_TINT, volCloudRgb } from "@/lib/sky/volumetric/home-backing";
import type { HomeSkyInput } from "@/lib/sky/volumetric/cloud-layer";
import { labStateFor, sceneWith, tierParam } from "@/components/sky/volumetric/home-layer";

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe("home camera (home-view.ts)", () => {
  it("puts the level ray on the horizon row, at every row", () => {
    for (const h of [0.6, 0.75, 0.82, 1]) {
      const cam = homeCamera(h);
      expect(Math.abs(unproject(0.5, h, cam, 1.6)[1])).toBeLessThan(1e-9);
      expect(unproject(0.5, h - 0.1, cam, 1.6)[1]).toBeGreaterThan(0);
    }
    expect(pitchFor(1)).toBeCloseTo(30, 9);
    expect(pitchFor(0.5)).toBeCloseTo(0, 9);
  });
  it("is scene.ts's camera for the same horizon, FOV and azimuth", () => {
    const lab = sceneFor({ ...LAB_DEFAULTS, view: 180 }).camera;
    const cam = homeCamera(GEOMETRY.HORIZON_AT, GEOMETRY.FOV_Y, 180);
    for (const k of ["forward", "right", "up"] as const) cam[k].forEach((v, i) => expect(v).toBeCloseTo(lab[k][i]!, 12));
    expect(cam.tanHalfFov).toBeCloseTo(lab.tanHalfFov, 12);
  });
  it("faces south: east on the left, west on the right", () => {
    const cam = homeCamera(1);
    expect(azElOf(unproject(0.5, 0.5, cam, 1.6)).azDeg).toBeCloseTo(180, 6);
    expect(unproject(0.08, 0.5, cam, 1.6)[0]).toBeGreaterThan(0); // +x is east
    expect(unproject(0.92, 0.5, cam, 1.6)[0]).toBeLessThan(0);
  });
  it("round-trips screen → direction → screen", () => {
    const cam = homeCamera(0.8);
    for (const [x, y] of [[0.08, 0.1], [0.5, 0.42], [0.92, 0.79], [0.3, 0.95]] as const) {
      const p = project(unproject(x, y, cam, 0.46), cam, 0.46)!;
      expect(p.x).toBeCloseTo(x, 9);
      expect(p.y).toBeCloseTo(y, 9);
    }
  });
});

const input = (at: Date, vw = 1440, vh = 900): HomeSkyInput => {
  const g = arcGeom(vw, vh, stageHeightFor(vw, vh));
  const m = skyModel(at, { ...UNKNOWN_WEATHER, cloudCover: 0.45, code: 2, condition: "partly" }, g);
  return {
    time: at,
    weather: { ...UNKNOWN_WEATHER, cloudCover: 0.45, code: 2, condition: "partly", windKmh: 12, windFromDeg: 300 },
    sunElDeg: m.astro.elevation,
    moonElDeg: m.astro.moon.altitudeDeg,
    colours: m.colors,
    sunScreen: { x: m.sun.x, y: m.sun.y },
    moonScreen: { x: m.moon.x, y: m.moon.y },
    horizon: 1,
    aspect: vw / vh,
    reducedMotion: false,
  };
};

describe("home state (home-state.ts)", () => {
  it("lights from the arc's disc and keeps the real elevation for colour", () => {
    const i = input(dhakaDate(2026, 12, 15, 11 * 60));
    const s = homeVolState(i);
    const p = project(s.sun.dir, homeCamera(1), i.aspect)!;
    expect(p.x).toBeCloseTo(i.sunScreen.x, 9);
    expect(p.y).toBeCloseTo(i.sunScreen.y, 9);
    expect(s.sun.elDeg).toBe(i.sunElDeg);
    // The arc's direction is not the physical sun's (#305): at 11:00 it sits higher on screen than 39° would.
    expect(azElOf(s.sun.dir).elDeg).toBeGreaterThan(i.sunElDeg);
    expect([s.type, s.coverage, s.windKmh, s.windFromDeg]).toEqual(["cumulus", 0.45, 12, 300]);
  });
  it("has a key that ignores nothing drawn and changes when the sun moves", () => {
    const a = homeVolState(input(dhakaDate(2026, 12, 15, 11 * 60)));
    expect(volStateKey(a)).toBe(volStateKey(homeVolState(input(dhakaDate(2026, 12, 15, 11 * 60)))));
    expect(volStateKey(a)).not.toBe(volStateKey(homeVolState(input(dhakaDate(2026, 12, 15, 11 * 60 + 5)))));
    expect(volStateKey(a)).not.toBe(volStateKey({ ...a, reducedMotion: true }));
    expect(volStateKey(a)).not.toBe(volStateKey({ ...a, view: { ...a.view, horizon: 0.8 } }));
  });
});

describe("home layer (home-layer.ts)", () => {
  const s = homeVolState(input(dhakaDate(2026, 12, 15, 16 * 60 + 45)));
  it("carries the clouds and the Dhaka clock in a layered lab state", () => {
    const l = labStateFor(s, "auto");
    expect([l.date, l.t, l.type, l.cov, l.wind, l.from, l.seed, l.out, l.tier, l.freeze]).toEqual([
      "2026-12-15", "16:45", s.type, s.coverage, s.windKmh, s.windFromDeg, s.seed, "layered", "auto", false,
    ]);
    expect(labStateFor({ ...s, reducedMotion: true }, "high").freeze).toBe(true);
  });
  it("replaces the camera, the sun and moon directions and the colours, keeping the real elevation", () => {
    const base = sceneFor(labStateFor(s, "auto"));
    const sc = sceneWith(base, s);
    expect(sc.sun.dir).toEqual(s.sun.dir);
    expect(sc.sun.elDeg).toBe(s.sun.elDeg);
    expect(sc.moon.dir).toEqual(s.moon.dir);
    expect(sc.camera.pitchDeg).toBeCloseTo(30, 9);
    expect(sc.sky.zenith).toEqual(s.colours.zenith);
    expect(sc.weather).toEqual(base.weather);
    expect(Math.abs(dot(sc.camera.forward, sc.camera.up))).toBeLessThan(1e-12);
  });
  it("reads ?tier=", () => {
    expect(tierParam("?tier=high")).toBe("high");
    expect(tierParam("?tier=low&vol=1")).toBe("low");
    expect(tierParam("?tier=ultra")).toBe("auto");
    expect(tierParam("")).toBe("auto");
  });
});

describe("backing cloud (home-backing.ts)", () => {
  it("mirrors lighting.glsl.ts's constants", () => {
    const glsl = (name: string) => Number(lightingGlsl.match(new RegExp(`const (?:float|int) LIGHTING_${name} = ([-\\d.]+);`))![1]);
    for (const [k, v] of Object.entries(VOL_LIGHTING)) expect([k, glsl(k)]).toEqual([k, v]);
    expect(lightingGlsl).toContain(`vec3(${VOL_MOON_TINT.map((v) => v.toFixed(2).replace(/0$/, "").replace(/\.$/, ".0")).join(", ")}) * moonW * LIGHTING_MOON`);
    expect(lightingGlsl).toContain("1.0 / (1.0 + 0.75 * tauL * (1.0 - LIGHTING_DIFFUSE_G))");
    expect(commonGlsl).toContain("max(c - 0.8, 0.0)");
    expect(commonGlsl).toContain("0.2 * (1.0 - exp(-over / 0.2))");
    expect([DECK_TAU, BRIGHT_COS]).toEqual([30, 0]);
  });
  const zen = (el: number): RGB => oklabToRgb(skyColors(el, "morning", "partly").zenith);
  const cloud = (type: "cumulus" | "stratus" | "cumulonimbus", sunEl: number, moonEl = -10, f = 0) =>
    volCloudRgb({ type, sunElDeg: sunEl, moonElDeg: moonEl, moonFraction: f, zenith: zen(sunEl) });
  it("puts a near-white cumulus behind the text by day, and a dimmer deck", () => {
    const cu = cloud("cumulus", 40);
    for (const c of cu) expect(c).toBeGreaterThan(0.9);
    const st = cloud("stratus", 40);
    expect(luminance(st)).toBeLessThan(luminance(cu));
    expect(luminance(st)).toBeGreaterThan(0.15);
    expect(octaves(DECK_TAU, 0)).toBeLessThan(octaves(0, 0) / 10);
  });
  it("is dark at night without a moon, lit by a full moon", () => {
    expect(luminance(cloud("cumulus", -30))).toBeLessThan(0.02);
    expect(luminance(cloud("cumulus", -30, 50, 1))).toBeGreaterThan(luminance(cloud("cumulus", -30)));
  });
  it("makes decide() back --text by day (the term is conservative)", () => {
    expect(decide(cloud("cumulus", 40), TEXT, 16, 2).mode).toBe("chip");
    expect(decide(cloud("cumulus", -30), TEXT, 16, 2).mode).toBe("none");
  });
});
