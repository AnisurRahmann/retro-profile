import { describe, expect, it } from "vitest";
import { backgroundGlsl } from "@/components/sky/volumetric/background.glsl";
import type { Vec3 } from "@/components/sky/volumetric/types";
import { presetState } from "@/lib/sky/volumetric/lab-state";
import { sceneFor } from "@/lib/sky/volumetric/scene";
import {
  createSkySh,
  evalSh,
  fibonacciSphere,
  irradianceSh,
  projectSh,
  SKY_SH_GLSL,
  SKY_SH_MIN_INTERVAL_MS,
  skyIrradianceSh,
  skyRadiance,
  skyShInputFor,
} from "@/lib/sky/volumetric/sky-sh";

const AXES: Vec3[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
  [0.6, 0.48, -0.64],
];

/** The cosine-weighted irradiance by brute force: a fine Fibonacci set over the sphere. */
function bruteE(radiance: (d: Vec3) => Vec3, n: Vec3, count = 200_000): Vec3 {
  const out: Vec3 = [0, 0, 0];
  const w = (4 * Math.PI) / count;
  for (const d of fibonacciSphere(count)) {
    const c = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
    if (c <= 0) continue;
    const l = radiance(d);
    out[0] += l[0] * c * w;
    out[1] += l[1] * c * w;
    out[2] += l[2] * c * w;
  }
  return out;
}

const lum = (c: Vec3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

describe("sky SH (T16)", () => {
  it("a constant sky gives E = π·L in every direction", () => {
    const L: Vec3 = [0.3, 0.5, 0.9];
    const c = irradianceSh(projectSh(() => L));
    for (const n of AXES) {
      const e = evalSh(c, n);
      for (let k = 0; k < 3; k++) expect(e[k]! / (Math.PI * L[k]!)).toBeCloseTo(1, 3);
    }
  });

  it("a sky bright only toward +x lights +x more than −x", () => {
    const c = irradianceSh(projectSh((d) => (d[0] > 0.5 ? [1, 1, 1] : [0, 0, 0])));
    const plus = evalSh(c, [1, 0, 0]);
    const minus = evalSh(c, [-1, 0, 0]);
    expect(plus[0]).toBeGreaterThan(0.5);
    expect(plus[0]).toBeGreaterThan(10 * minus[0]);
    // And L2 is close to the exact cosine integral (π/4 for a cap of half-angle 60° seen head-on: π·sin²60°).
    expect(plus[0] / (Math.PI * 0.75)).toBeGreaterThan(0.9);
  });

  // Normals from straight up to below the horizon, toward and away from the sun: what the clouds' n_eff spans.
  const normals = (sun: Vec3): Vec3[] => {
    const h = Math.hypot(sun[0], sun[2]);
    return [90, 60, 30, 0, -30].flatMap((el) =>
      [1, -1].map((sign) => {
        const r = (el * Math.PI) / 180;
        return [(sign * sun[0] * Math.cos(r)) / h, Math.sin(r), (sign * sun[2] * Math.cos(r)) / h] as Vec3;
      }),
    );
  };

  for (const p of ["A", "B", "C"] as const) {
    it(`preset ${p}: the ${1024}-point projection of the shader's sky matches a converged one within 2%`, () => {
      const input = skyShInputFor(sceneFor(presetState(p)), presetState(p).cov);
      const c = skyIrradianceSh(input);
      const ref = skyIrradianceSh(input, 400_000);
      for (const n of normals(input.sunDir)) {
        const got = evalSh(c, n);
        const want = evalSh(ref, n);
        for (let k = 0; k < 3; k++) expect(Math.abs(got[k]! - want[k]!) / Math.max(want[k]!, lum(want))).toBeLessThan(0.02);
      }
    });
  }

  it("L2 truncation against the exact cosine integral: ≤ 6% per channel on A and C (worst: A, 30° below the horizon); B's zenith red ≤ 30%", () => {
    for (const p of ["A", "B", "C"] as const) {
      const input = skyShInputFor(sceneFor(presetState(p)), presetState(p).cov);
      const c = skyIrradianceSh(input);
      for (const n of normals(input.sunDir)) {
        const want = bruteE((d) => skyRadiance(input, d), n, 60_000);
        const got = evalSh(c, n);
        // B: a thin horizon band 100× the zenith's brightness rings into the zenith normal's red (+26%, T16 handoff).
        for (let k = 0; k < 3; k++) expect(Math.abs(got[k]! - want[k]!) / want[k]!).toBeLessThan(p === "B" ? 0.3 : 0.06);
      }
    }
  });

  it("B's sky light is bluer toward the anti-sun zenith than the sun-side horizon", () => {
    const input = skyShInputFor(sceneFor(presetState("B")), presetState("B").cov);
    const c = skyIrradianceSh(input);
    const s = input.sunDir;
    const sunSide = evalSh(c, [s[0], 0.1, s[2]]);
    const up = evalSh(c, [0, 1, 0]);
    expect(sunSide[0] / sunSide[2]).toBeGreaterThan(up[0] / up[2]);
  });

  it("is 0 below the horizon (the ground is the bounce term)", () => {
    const input = skyShInputFor(sceneFor(presetState("A")), 0.38);
    expect(skyRadiance(input, [0, -0.2, 0.98])).toEqual([0, 0, 0]);
  });

  it("pins every constant to background.glsl.ts", () => {
    const g = SKY_SH_GLSL;
    for (const [name, v] of [
      ["MIE_G", g.MIE_G],
      ["MIE_K", g.MIE_K],
      ["MIE_LOW", g.MIE_LOW],
      ["MIE_TINT", g.MIE_TINT],
      ["MOON_E", g.MOON_E],
      ["OVERCAST_LO", g.OVERCAST_LO],
      ["OVERCAST_HI", g.OVERCAST_HI],
      ["ANTI_LO", g.ANTI_LO],
      ["ANTI_HI", g.ANTI_HI],
      ["ANTI_LIFT", g.ANTI_LIFT],
      ["ANTI_WARM", g.ANTI_WARM],
    ] as const) {
      expect(backgroundGlsl).toContain(`const float BACKGROUND_${name} = ${v};`);
    }
    expect(backgroundGlsl).toContain(`const vec3 BACKGROUND_MOON_COL = vec3(${g.MOON_COL.join(", ")});`);
    expect(backgroundGlsl).toContain(`/ ${g.GLOW_AZ};`);
    expect(backgroundGlsl).toContain(`float del = e / ${g.GLOW_EL}.0;`);
    expect(backgroundGlsl).toContain(`uHorizonCol * ${g.GLOW_GAIN}, ${g.GLOW_MIX} * glow * exp(-(daz * daz + del * del) * ${g.GLOW_FALLOFF}));`);
    expect(backgroundGlsl).toContain("vec3 low = mix(horizon, uMid, smoothstep(0.0, 18.0, e));");
    expect(backgroundGlsl).toContain("float anti = smoothstep(BACKGROUND_ANTI_LO, BACKGROUND_ANTI_HI, 0.5 - 0.5 * dot(s, h));");
    expect(backgroundGlsl).toContain("horizon = mix(uHorizonCol, mix(uMid * BACKGROUND_ANTI_LIFT, uHorizonCol, BACKGROUND_ANTI_WARM), glow * anti);");
    expect(backgroundGlsl).toContain("vec3 c = mix(low, uZenith, smoothstep(12.0, 75.0, e));");
    expect(backgroundGlsl).toContain("return smoothstep(-8.0, -2.0, uSunElev) * (1.0 - smoothstep(4.0, 10.0, uSunElev));");
    expect(backgroundGlsl).toContain("return smoothstep(-6.0, -14.0, uSunElev);");
  });

  it("the cache recomputes on force, and otherwise at most once a minute", () => {
    const sh = createSkySh();
    const a = skyShInputFor(sceneFor(presetState("A")), 0.38);
    const b = skyShInputFor(sceneFor({ ...presetState("A"), t: "11:01" }), 0.38);
    const first = sh.get(a, 0);
    expect(sh.get(b, 1000)).toBe(first);
    const later = sh.get(b, SKY_SH_MIN_INTERVAL_MS);
    expect(later).not.toBe(first);
    expect(sh.get(a, SKY_SH_MIN_INTERVAL_MS + 1, true)).not.toBe(later);
  });
});
