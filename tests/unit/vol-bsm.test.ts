/** T12: the Beer shadow map's refresh rule and key light, and the ground truth's tiling helpers (targets.ts). */
import { describe, expect, it } from "vitest";
import { BSM_DRIFT_TEXELS, BSM_EXTENT_KM, bsmKeyLight, bsmStale, gtJitter, gtStride } from "@/components/sky/volumetric/targets";
import { GEOMETRY, TIERS, type Vec3 } from "@/components/sky/volumetric/types";

const SUN: Vec3 = [0, Math.sin(0.7), Math.cos(0.7)];
const KM = GEOMETRY.WEATHER_MAP_KM;

describe("bsmStale", () => {
  const texel = (2 * BSM_EXTENT_KM[0]) / TIERS.high.bsmSize;
  it("redraws a cascade never drawn", () => {
    expect(bsmStale(null, SUN, [0, 0], texel, KM)).toBe(true);
  });
  it("keeps a cascade until the field has moved half a texel", () => {
    const drawn = { light: SUN, at: [0.2, 0.3] as [number, number] };
    const du = (0.49 * BSM_DRIFT_TEXELS * 2 * texel) / KM;
    expect(bsmStale(drawn, SUN, [0.2 + du, 0.3], texel, KM)).toBe(false);
    expect(bsmStale(drawn, SUN, [0.2 + 2.1 * du, 0.3], texel, KM)).toBe(true);
  });
  it("measures the drift across the offset's wrap at 1", () => {
    const drawn = { light: SUN, at: [0.99995, 0] as [number, number] };
    expect(bsmStale(drawn, SUN, [0.00001, 0], texel, KM)).toBe(false);
  });
  it("redraws when the light turns by more than 0.1°", () => {
    const drawn = { light: SUN, at: [0, 0] as [number, number] };
    const turn = (deg: number): Vec3 => {
      const a = 0.7 + (deg * Math.PI) / 180;
      return [0, Math.sin(a), Math.cos(a)];
    };
    expect(bsmStale(drawn, turn(0.05), [0, 0], texel, KM)).toBe(false);
    expect(bsmStale(drawn, turn(0.15), [0, 0], texel, KM)).toBe(true);
  });
  it("the far cascade tolerates 10× the near one's drift", () => {
    const drawn = { light: SUN, at: [0, 0] as [number, number] };
    const far = (2 * BSM_EXTENT_KM[2]) / TIERS.high.bsmSize;
    expect(bsmStale(drawn, SUN, [(0.2 * far) / KM, 0], far, KM)).toBe(false);
    expect(bsmStale(drawn, SUN, [(0.2 * far) / KM, 0], texel, KM)).toBe(true);
  });
});

describe("bsmKeyLight", () => {
  const moon: Vec3 = [1, 0, 0];
  it("is the sun by day and the moon at night", () => {
    expect(bsmKeyLight({ uSunVisible: 1, uMoonVisible: 1, uMoonFraction: 1, uSunDir: SUN, uMoonDir: moon })).toBe(SUN);
    expect(bsmKeyLight({ uSunVisible: 0, uMoonVisible: 1, uMoonFraction: 0.5, uSunDir: SUN, uMoonDir: moon })).toBe(moon);
  });
});

describe("the ground truth's tiles", () => {
  it("visits every tile once in a sweep (the stride is coprime to the count)", () => {
    for (const count of [1, 7, 5063, 7919 * 2, 3600]) {
      const s = gtStride(count);
      const seen = new Set<number>();
      for (let n = 0; n < count; n++) seen.add((n * s) % count);
      expect(seen.size).toBe(count);
    }
  });
  it("jitters inside the pixel, differently every sweep", () => {
    const js = Array.from({ length: 64 }, (_, k) => gtJitter(k));
    for (const [x, y] of js) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThan(1);
    }
    expect(new Set(js.map(([x, y]) => `${x.toFixed(4)},${y.toFixed(4)}`)).size).toBe(64);
  });
});
