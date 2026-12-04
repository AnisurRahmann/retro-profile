/** I1: the home page's weather → the volumetric renderer's cloud params (src/lib/sky/volumetric/from-weather.ts). */
import { describe, expect, it } from "vitest";
import { CONDITIONS, UNKNOWN_WEATHER, type Condition, type SylhetWeather } from "@/lib/sky/weather";
import { effectiveWeather, parseOverrides, skyStore } from "@/lib/sky/store";
import { dhakaDate } from "@/lib/sky/time";
import { windVelocity } from "@/lib/sky/volumetric/weather-map";
import {
  COVERAGE_RANGE,
  coverageFor,
  dhakaDaySeed,
  precipitationFor,
  volWeatherFrom,
} from "@/lib/sky/volumetric/from-weather";

const AT = dhakaDate(2026, 12, 15, 11 * 60);
const wx = (o: Partial<SylhetWeather>): SylhetWeather => ({ ...UNKNOWN_WEATHER, stale: false, tempC: 22, ...o });

describe("cloud type", () => {
  it("is cumulonimbus for thunderstorm codes 95–99", () => {
    for (const code of [95, 96, 99]) expect(volWeatherFrom(wx({ code, condition: "thunder", cloudCover: 1 }), AT).type).toBe("cumulonimbus");
    // Thunder wins over a full cover.
    expect(volWeatherFrom(wx({ code: 95, condition: "thunder", cloudCover: 0.3 }), AT).type).toBe("cumulonimbus");
  });
  it("is stratus at cover ≥ 85% or for overcast, fog and drizzle codes", () => {
    expect(volWeatherFrom(wx({ code: 2, condition: "partly", cloudCover: 0.85 }), AT).type).toBe("stratus");
    expect(volWeatherFrom(wx({ code: 3, condition: "overcast", cloudCover: 0.5 }), AT).type).toBe("stratus");
    for (const code of [45, 48]) expect(volWeatherFrom(wx({ code, condition: "fog", cloudCover: 0.2 }), AT).type).toBe("stratus");
    for (const code of [51, 53, 55, 56, 57]) expect(volWeatherFrom(wx({ code, condition: "drizzle", cloudCover: 0.4 }), AT).type).toBe("stratus");
  });
  it("is cumulus otherwise", () => {
    expect(volWeatherFrom(wx({ code: 0, condition: "clear", cloudCover: 0.04 }), AT).type).toBe("cumulus");
    expect(volWeatherFrom(wx({ code: 2, condition: "partly", cloudCover: 0.84 }), AT).type).toBe("cumulus");
    expect(volWeatherFrom(wx({ code: 61, condition: "rain", cloudCover: 0.6 }), AT).type).toBe("cumulus");
    // No data (code null, a clear sky).
    expect(volWeatherFrom(UNKNOWN_WEATHER, AT).type).toBe("cumulus");
  });
  it("maps every ?wx= value as the hand-off lists", () => {
    const want: Record<Condition, string> = {
      clear: "cumulus",
      partly: "cumulus",
      overcast: "stratus",
      fog: "stratus",
      drizzle: "stratus",
      rain: "stratus",
      "heavy-rain": "stratus",
      thunder: "cumulonimbus",
    };
    for (const c of CONDITIONS) {
      const o = parseOverrides(`?wx=${c}`);
      const w = effectiveWeather({ ...skyStore.get(), ...o, weather: wx({ code: 0, condition: "clear", cloudCover: 0 }) });
      expect([c, volWeatherFrom(w, AT).type]).toEqual([c, want[c]]);
    }
  });
});

describe("coverage", () => {
  it("stays inside each type's range for any cover", () => {
    for (const type of ["cumulus", "stratus", "cumulonimbus"] as const)
      for (let i = -2; i <= 12; i++) {
        const c = coverageFor(type, i / 10);
        expect(c).toBeGreaterThanOrEqual(COVERAGE_RANGE[type][0]);
        expect(c).toBeLessThanOrEqual(COVERAGE_RANGE[type][1]);
      }
  });
  it("follows the cover for cumulus (the lab's A at 0.38) and reaches the lab's C for a full deck", () => {
    expect(coverageFor("cumulus", 0.38)).toBeCloseTo(0.38, 9);
    expect(coverageFor("cumulus", 0)).toBe(0);
    expect(coverageFor("cumulus", 1)).toBe(0.8);
    expect(coverageFor("stratus", 0.85)).toBe(0.9);
    expect(coverageFor("stratus", 0.97)).toBeGreaterThan(0.95);
    expect(coverageFor("stratus", 1)).toBe(1);
    expect(coverageFor("cumulonimbus", 1)).toBe(0.8);
  });
  it("is monotonic in the cover", () => {
    for (const type of ["cumulus", "stratus", "cumulonimbus"] as const)
      for (let i = 0; i < 20; i++) expect(coverageFor(type, (i + 1) / 20)).toBeGreaterThanOrEqual(coverageFor(type, i / 20));
  });
});

describe("precipitation and wind", () => {
  it("rises with the mm and keeps a floor per rainy condition", () => {
    expect(precipitationFor(0, "clear")).toBe(0);
    expect(precipitationFor(2, "partly")).toBeCloseTo(1 - Math.exp(-0.4), 9);
    expect(precipitationFor(0, "rain")).toBe(0.4);
    expect(precipitationFor(0, "thunder")).toBe(0.7);
    expect(precipitationFor(50, "rain")).toBeLessThanOrEqual(1);
  });
  it("passes the wind through in the lab's convention: from 270 drifts toward +u (east)", () => {
    const v = volWeatherFrom(wx({ windKmh: 15, windFromDeg: 270 }), AT);
    expect([v.windKmh, v.windFromDeg]).toEqual([15, 270]);
    const [u, w] = windVelocity(v.windKmh, v.windFromDeg);
    expect(u).toBeGreaterThan(0);
    expect(Math.abs(w)).toBeLessThan(1e-12);
    // From the north: toward −v (south).
    expect(windVelocity(15, volWeatherFrom(wx({ windKmh: 15, windFromDeg: 360 }), AT).windFromDeg)[1]).toBeLessThan(0);
  });
  it("clamps the wind to the lab's 0..60 km/h", () => {
    expect(volWeatherFrom(wx({ windKmh: 90 }), AT).windKmh).toBe(60);
    expect(volWeatherFrom(wx({ windKmh: -3 }), AT).windKmh).toBe(0);
  });
});

describe("seed", () => {
  it("is stable within an Asia/Dhaka day", () => {
    const a = dhakaDaySeed(dhakaDate(2026, 12, 15, 0));
    expect(dhakaDaySeed(dhakaDate(2026, 12, 15, 11 * 60))).toBe(a);
    expect(dhakaDaySeed(dhakaDate(2026, 12, 15, 23 * 60 + 59))).toBe(a);
    expect(volWeatherFrom(wx({}), dhakaDate(2026, 12, 15, 17 * 60)).seed).toBe(a);
  });
  it("changes across Dhaka days, at Dhaka midnight (not UTC's)", () => {
    const late = dhakaDate(2026, 12, 15, 23 * 60 + 30); // 17:30 UTC on the 15th
    const early = dhakaDate(2026, 12, 16, 30); // 18:30 UTC, still the 15th in UTC
    expect(late.getUTCDate()).toBe(early.getUTCDate());
    expect(dhakaDaySeed(early)).not.toBe(dhakaDaySeed(late));
    const seen = new Set<number>();
    for (let d = 1; d <= 31; d++) seen.add(dhakaDaySeed(dhakaDate(2026, 12, d, 600)));
    expect(seen.size).toBe(31);
  });
  it("is a positive 31-bit integer", () => {
    for (let d = 1; d <= 28; d++) {
      const s = dhakaDaySeed(dhakaDate(2027, 2, d, 0));
      expect(Number.isInteger(s) && s >= 1 && s < 2 ** 31).toBe(true);
    }
  });
});
