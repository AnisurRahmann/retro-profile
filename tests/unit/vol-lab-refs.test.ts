/**
 * The photo-reference tools (T13): the hand-written EXIF reader on JPEG fixtures built here, and the ratio metrics on
 * synthetic images with known answers (sunRatio, baseTop, lumSpread, horizonCalm, with the cloud mask, the box
 * resample, linear luminance and the compositing they use). lab-refs.mts and lab-shots.mts share lab-metrics.mts, so
 * these pin what both write. The browser step (decoding a JPEG's pixels) is the one thing not covered here.
 */
import { describe, expect, it } from "vitest";
import { boxResample, compositeOver, crop, type Raster, luminancePlane } from "../../scripts/probe/lab-image.mjs";
import {
  CLOUD_REGION_MIN_PX,
  HORIZON_CALM_DEG,
  RING_MIN_PX,
  SKY_MIN_SAT,
  SUN_FAR_DEG,
  SUN_FAR_NARROW_DEG,
  SUN_NEAR_DEG,
  baseTop,
  cloudMask,
  horizonCalm,
  labPxPerDeg,
  lumSpread,
  measureRatios,
  streak,
  sunPxOf,
  sunRatio,
} from "../../scripts/probe/lab-metrics.mjs";
import { exifFocalLength35, hFovDeg35 } from "../../scripts/probe/lab-exif.mjs";
import { GEOMETRY } from "../../src/components/sky/volumetric/types";
import { presetState } from "../../src/lib/sky/volumetric/lab-state";
import { sceneFor } from "../../src/lib/sky/volumetric/scene";

type Rgb = [number, number, number];
const image = (width: number, height: number, px: (x: number, y: number) => Rgb): Raster => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const [r, g, b] = px(x, y);
      data[i] = Math.round(r * 255);
      data[i + 1] = Math.round(g * 255);
      data[i + 2] = Math.round(b * 255);
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
};
/** A grey of linear luminance `luminance`, as sRGB bytes. */
const greyOf = (luminance: number): Rgb => {
  const c = luminance <= 0.0031308 ? luminance * 12.92 : 1.055 * luminance ** (1 / 2.4) - 0.055;
  return [c, c, c];
};
/** A sky blue at `k` times the lab's (bytes 51, 102, 217: HSV saturation 0.76, hue 222°), still the same hue and saturation. */
const skyOf = (k: number): Rgb => [Math.min(1, (k * 51) / 255), Math.min(1, (k * 102) / 255), Math.min(1, (k * 217) / 255)];
const SKY: Rgb = skyOf(1);

// ─── EXIF: FocalLengthIn35mmFilm ────────────────────────────────────────────────────────────────────────────────────

const SHORT = 3;
const LONG = 4;
const RATIONAL = 5;
const TAG_FOCAL = 0xa405;
const TAG_EXIF_IFD = 0x8769;
/** An integer as `width` bytes, big- or little-endian. */
const int = (n: number, width: 2 | 4, little: boolean): number[] => {
  const bytes = Array.from({ length: width }, (_, i) => (n / 2 ** (8 * i)) & 255);
  return little ? bytes : bytes.reverse();
};
/** One 12-byte IFD entry. A SHORT's value sits in the first two bytes of the four-byte value field, in both orders. */
const entry = (tag: number, type: number, count: number, value: number, little: boolean): number[] => [
  ...int(tag, 2, little),
  ...int(type, 2, little),
  ...int(count, 4, little),
  ...(type === SHORT ? [...int(value, 2, little), 0, 0] : int(value, 4, little)),
];
const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"
const segment = (marker: number, data: number[]) => [0xff, marker, ...int(data.length + 2, 2, false), ...data];
/**
 * A TIFF structure as a camera writes it: the byte-order mark, magic 42, IFD0 (an Orientation entry, then whatever
 * `place` puts there) and the Exif sub-IFD (ExposureTime as an out-of-line RATIONAL). `focal` is FocalLengthIn35mmFilm.
 */
const tiff = (o: { order: "II" | "MM"; focal?: number; place?: "ifd0" | "exif"; pointer?: boolean; focalType?: number }): number[] => {
  const little = o.order === "II";
  const focal = () => entry(TAG_FOCAL, o.focalType ?? SHORT, 1, o.focal ?? 0, little);
  const inIfd0 = o.focal !== undefined && (o.place ?? "exif") === "ifd0";
  const pointer = o.pointer ?? true;
  const ifd0: number[][] = [entry(0x0112, SHORT, 1, 6, little), ...(inIfd0 ? [focal()] : []), ...(pointer ? [[]] : [])];
  const exifAt = 8 + 2 + 12 * ifd0.length + 4;
  const exif: number[][] = [[], ...(o.focal !== undefined && !inIfd0 ? [focal()] : [])];
  const dataAt = exifAt + 2 + 12 * exif.length + 4;
  if (pointer) ifd0[ifd0.length - 1] = entry(TAG_EXIF_IFD, LONG, 1, exifAt, little);
  exif[0] = entry(0x829a, RATIONAL, 1, dataAt, little);
  return [
    ...(little ? [0x49, 0x49] : [0x4d, 0x4d]),
    ...int(42, 2, little),
    ...int(8, 4, little),
    ...int(ifd0.length, 2, little),
    ...ifd0.flat(),
    ...int(0, 4, little),
    ...int(exif.length, 2, little),
    ...exif.flat(),
    ...int(0, 4, little),
    ...int(1, 4, little),
    ...int(250, 4, little),
  ];
};
/** A JPEG skeleton: JFIF, (optionally) FF padding, the Exif APP1, an ICC APP2, a DQT, an SOF0, a scan with a restart, and (optionally) an XMP APP1 after the scan's start marker position is past. */
const jpeg = (o: { tiff?: number[] | null; padding?: boolean; xmp?: boolean }): number[] => [
  0xff,
  0xd8,
  ...segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
  ...(o.padding ? [0xff, 0xff] : []),
  ...(o.tiff ? segment(0xe1, [...EXIF_HEADER, ...o.tiff]) : []),
  ...(o.xmp ? segment(0xe1, [...[..."http://ns.adobe.com/xap/1.0/"].map((c) => c.charCodeAt(0)), 0, 0x3c]) : []),
  ...segment(0xe2, [0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0, 1, 2, 3]),
  ...segment(0xdb, new Array<number>(67).fill(1)),
  ...segment(0xc0, [8, 0, 0x07, 0x80, 0x0f, 0x00, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
  0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  0x12, 0x34, 0xff, 0xd0, 0x56,
  0xff, 0xd9,
];
const bytes = (o: Parameters<typeof jpeg>[0]) => Uint8Array.from(jpeg(o));

describe("exifFocalLength35", () => {
  it.each(["II", "MM"] as const)("reads the tag from the Exif sub-IFD of an %s TIFF, past JFIF and padding, before ICC and XMP", (order) => {
    for (const focal of [26, 24, 70, 200, 13]) {
      expect(exifFocalLength35(bytes({ tiff: tiff({ order, focal }), padding: true, xmp: true }))).toBe(focal);
    }
  });

  it("reads it from IFD0 when a camera puts it there, as a SHORT or a LONG", () => {
    expect(exifFocalLength35(bytes({ tiff: tiff({ order: "II", focal: 35, place: "ifd0" }) }))).toBe(35);
    expect(exifFocalLength35(bytes({ tiff: tiff({ order: "MM", focal: 35, place: "ifd0", focalType: LONG }) }))).toBe(35);
    // With no sub-IFD pointer at all.
    expect(exifFocalLength35(bytes({ tiff: tiff({ order: "II", focal: 28, place: "ifd0", pointer: false }) }))).toBe(28);
  });

  it("returns null, without throwing, when there is nothing to read", () => {
    expect(exifFocalLength35(bytes({ tiff: tiff({ order: "II" }) }))).toBeNull(); // no such tag
    expect(exifFocalLength35(bytes({ tiff: null }))).toBeNull(); // no Exif segment
    expect(exifFocalLength35(bytes({ tiff: tiff({ order: "II", focal: 0 }) }))).toBeNull(); // 0 = unknown
    expect(exifFocalLength35(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2]))).toBeNull(); // a PNG
    expect(exifFocalLength35(new Uint8Array(0))).toBeNull();
    expect(exifFocalLength35(Uint8Array.from([0xff, 0xd8, 0x00, 0x12]))).toBeNull(); // not a marker
  });

  it("returns null on a corrupt structure rather than reading past it", () => {
    const good = jpeg({ tiff: tiff({ order: "MM", focal: 26 }) });
    const at = good.indexOf(EXIF_HEADER[0]!); // the start of "Exif\0\0" in the file
    // Truncated inside the Exif IFD's entries, inside IFD0, inside the TIFF header, and inside the marker itself.
    for (const cut of [at + 6 + 8 + 2 + 12 * 3 + 3, at + 6 + 8 + 2 + 14, at + 5, at - 3]) {
      expect(exifFocalLength35(Uint8Array.from(good.slice(0, cut)))).toBeNull();
    }
    // Offsets from the TIFF header: the byte order, the magic, IFD0's count, and IFD0's third entry's value.
    const patch = (offset: number, value: number) => {
      const b = Uint8Array.from(good);
      b[at + 6 + offset] = value;
      return b;
    };
    expect(exifFocalLength35(patch(0, 0x55))).toBeNull(); // a byte order that is neither
    expect(exifFocalLength35(patch(3, 43))).toBeNull(); // magic 43
    expect(exifFocalLength35(patch(8 + 1, 0xff))).toBeNull(); // 255 entries in IFD0, past the segment
    expect(exifFocalLength35(patch(8 + 2 + 12 + 8, 0x7f))).toBeNull(); // the Exif pointer far outside
    expect(exifFocalLength35(patch(4, 0x60))).toBeNull(); // IFD0 itself outside
    // "Exif\0\0" followed by less than a TIFF header (the segment length counts itself).
    const thin = bytes({ tiff: tiff({ order: "II", focal: 26 }) });
    thin[4] = 0;
    thin[5] = 13;
    expect(exifFocalLength35(thin)).toBeNull();
  });
});

describe("hFovDeg35", () => {
  it("is 2·atan(18 / f): 90° at 18 mm, about 69° at a phone's 26 mm, about 10° at 200 mm", () => {
    expect(hFovDeg35(18)).toBeCloseTo(90, 9);
    expect(hFovDeg35(26)).toBeCloseTo(69.4, 1);
    expect(hFovDeg35(200)).toBeCloseTo(10.3, 1);
    expect(hFovDeg35(26)).toBeCloseTo((2 * Math.atan(18 / 26) * 180) / Math.PI, 12);
  });
});

// ─── The image tools the ratio metrics use ─────────────────────────────────────────────────────────────────────────

describe("boxResample", () => {
  it("takes the mean of each footprint, exactly", () => {
    // 4×4 by 1/2: four 2×2 blocks, R rising with x and G with y.
    const img = image(4, 4, (x, y) => [(x * 60) / 255, (y * 60) / 255, 1]);
    const half = boxResample(img, 0.5);
    expect([half.width, half.height]).toEqual([2, 2]);
    for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      expect([half.data[(oy * 2 + ox) * 4], half.data[(oy * 2 + ox) * 4 + 1], half.data[(oy * 2 + ox) * 4 + 3]]).toEqual([120 * ox + 30, 120 * oy + 30, 255]);
    }
    // 3 px by 2/3: footprints [0, 1.5) and [1.5, 3), area-weighted.
    const [a, b, c] = [10, 250, 100];
    const grey = (v: number): Rgb => [v / 255, v / 255, v / 255];
    const out = boxResample(image(3, 1, (x) => [grey(a), grey(b), grey(c)][x]!), 2 / 3);
    expect([out.width, out.height]).toEqual([2, 1]);
    expect([out.data[0], out.data[4]]).toEqual([Math.round((a + 0.5 * b) / 1.5), Math.round((0.5 * b + c) / 1.5)]);
  });

  it("keeps a large image's mean, makes one px of a tiny scale, and gives scale ≥ 1 back unchanged", () => {
    const img = image(64, 48, (x, y) => [((x * 7 + y * 13) % 5) / 4, 0.3, 0.9]);
    const mean = (r: Raster, c: number) => r.data.reduce((s, v, i) => (i % 4 === c ? s + v : s), 0) / (r.width * r.height);
    const out = boxResample(img, 0.37);
    expect([out.width, out.height]).toEqual([24, 18]);
    expect(Math.abs(mean(out, 0) - mean(img, 0))).toBeLessThan(1.5);
    const one = boxResample(img, 0.001);
    expect([one.width, one.height]).toEqual([1, 1]);
    expect(one.data[0]).toBe(Math.round(mean(img, 0)));
    expect(boxResample(img, 1)).toBe(img);
    expect(boxResample(img, 2)).toBe(img);
  });
});

describe("luminancePlane", () => {
  it("decodes sRGB to linear light before the Rec.709 weights", () => {
    const img = image(5, 1, (x) => [[0, 0, 0], [1, 1, 1], [128 / 255, 128 / 255, 128 / 255], [1, 0, 0], [0, 1, 0]][x] as Rgb);
    const y = luminancePlane(img).data;
    expect(y[0]).toBe(0);
    expect(y[1]).toBeCloseTo(1, 6);
    expect(y[2]).toBeCloseTo(0.2158, 3); // the mid grey decodes to 0.216
    expect(y[3]).toBeCloseTo(0.2126, 3);
    expect(y[4]).toBeCloseTo(0.7152, 3);
  });
});

describe("compositeOver", () => {
  it("paints a straight-alpha image over a copy of the base, clipped to it", () => {
    const base = image(4, 3, () => [1, 1, 1]);
    // Ink, opaque, except a half-transparent px at (1, 0), a red but fully transparent px at (2, 0), and (2, 1) clear.
    const top: Raster = { width: 3, height: 3, data: Uint8Array.from(new Array<number>(36).fill(0)) };
    const alphaAt = (x: number, y: number, a: number) => (top.data[(y * 3 + x) * 4 + 3] = a);
    alphaAt(0, 0, 255);
    alphaAt(1, 0, 128);
    top.data[2 * 4] = 200;
    alphaAt(0, 1, 255);
    alphaAt(1, 1, 255);
    alphaAt(0, 2, 255);
    const out = compositeOver(base, top, 1, 1);
    expect(out.data).not.toBe(base.data);
    expect(base.data.every((v) => v === 255)).toBe(true);
    // Covered: the base's rows 1–2 and columns 1–3. (0, 2) of the top falls below the base.
    const px = (x: number, y: number) => [...out.data.slice((y * 4 + x) * 4, (y * 4 + x) * 4 + 4)];
    expect(px(0, 0)).toEqual([255, 255, 255, 255]);
    expect(px(1, 1)).toEqual([0, 0, 0, 255]); // opaque ink
    expect(px(2, 1)).toEqual([127, 127, 127, 255]); // half ink over white
    expect(px(3, 1)).toEqual([255, 255, 255, 255]); // transparent whatever its colour
    expect(px(1, 2)).toEqual([0, 0, 0, 255]);
    expect(px(2, 2)).toEqual([0, 0, 0, 255]);
    expect(px(3, 2)).toEqual([255, 255, 255, 255]);
    // Off every edge: a copy and nothing else.
    expect([...compositeOver(base, top, 10, 10).data]).toEqual([...base.data]);
    expect([...compositeOver(base, top, -10, -10).data]).toEqual([...base.data]);
  });
});

// ─── The cloud mask ────────────────────────────────────────────────────────────────────────────────────────────────

describe("cloudMask", () => {
  it("takes everything that is not a daytime-sky blue, above the horizon, outside the sun's disc", () => {
    const orange: Rgb = [230 / 255, 120 / 255, 40 / 255]; // dusk: hue 26°, saturation 0.83
    const violet: Rgb = [140 / 255, 120 / 255, 230 / 255]; // hue 251°, saturation 0.48: just past the sky's range
    const img = image(8, 6, (x) => (x < 2 ? SKY : x < 4 ? [0.8, 0.8, 0.8] : x < 6 ? orange : violet));
    // At 2 px/deg the sun's 1.5° clears a 3-px disc around (6, 1).
    expect([...cloudMask(img, { horizonRow: 4, sunPx: [6, 1], pxPerDeg: 2 })]).toEqual([
      0, 0, 1, 1, 0, 0, 0, 0, // y = 0
      0, 0, 1, 1, 0, 0, 0, 0, // y = 1
      0, 0, 1, 1, 0, 0, 0, 0, // y = 2: (3, 2) is 3.16 px out
      0, 0, 1, 1, 0, 0, 0, 0, // y = 3
      0, 0, 0, 0, 0, 0, 0, 0, // y = 4: the horizon row is ground
      0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    // No horizon given: the whole image is sky, ground included. No sun given: nothing is cleared.
    expect(cloudMask(img, { horizonRow: null }).reduce((a, b) => a + b, 0)).toBe(36);
    expect(cloudMask(img, { horizonRow: 4 })[6]!).toBe(1);
  });

  it("draws the line at saturation 0.3 inside hue 190–250", () => {
    const blueEnough: Rgb = [150 / 255, 170 / 255, 230 / 255]; // hue 223°, saturation 0.35: sky
    const tooGrey: Rgb = [180 / 255, 190 / 255, 220 / 255]; // hue 225°, saturation 0.18: cloud
    const cyanSide: Rgb = [0, 190 / 255, 255 / 255]; // hue 195°: still sky
    const pastBlue: Rgb = [200 / 255, 100 / 255, 255 / 255]; // hue 278.8°: not sky
    expect(SKY_MIN_SAT).toBe(0.3);
    expect([...cloudMask(image(4, 1, (x) => [blueEnough, tooGrey, cyanSide, pastBlue][x]!), { horizonRow: null })]).toEqual([0, 1, 0, 1]);
  });
});

// ─── lumSpread ──────────────────────────────────────────────────────────────────────────────────────────────────────

describe("lumSpread", () => {
  it("is (p95 − p5) / p99 of the cloud px's linear luminance", () => {
    // A 100×40 cloud: half at 0.1, 30% at 0.3, 20% at 0.6 → p5 0.1, p95 and p99 0.6. Sky columns beside it.
    const img = image(120, 40, (x, y) => (x < 100 ? greyOf(x < 50 ? 0.1 : y < 12 ? 0.3 : 0.6) : SKY));
    const mask = cloudMask(img, { horizonRow: null });
    const { lumSpread: s, cloudPixels } = lumSpread(img, mask);
    expect(cloudPixels).toBe(4000);
    expect(s!).toBeCloseTo((0.6 - 0.1) / 0.6, 2);
    // No cloud px, or under the minimum, is no reading.
    expect(lumSpread(img, new Uint8Array(120))).toEqual({ lumSpread: null, cloudPixels: 0 });
    const few = new Uint8Array(120 * 40);
    few.fill(1, 24, 34);
    expect(lumSpread(img, few)).toEqual({ lumSpread: null, cloudPixels: 10 });
    expect(CLOUD_REGION_MIN_PX).toBeGreaterThan(100);
  });
});

// ─── baseTop ────────────────────────────────────────────────────────────────────────────────────────────────────────

describe("baseTop", () => {
  // A 50×40 cloud at x 10–59, y 10–49 (2000 px): its top 8 rows 0.8, its bottom 8 rows 0.4, the rest 0.6.
  const cloud = (_x: number, y: number) => greyOf(y < 18 ? 0.8 : y > 41 ? 0.4 : 0.6);
  const inside = (x: number, y: number) => x >= 10 && x < 60 && y >= 10 && y < 50;

  it("reads each region's lowest fifth of rows over its highest fifth", () => {
    const img = image(100, 100, (x, y) => (inside(x, y) ? cloud(x, y) : SKY));
    const one = baseTop(img, cloudMask(img, { horizonRow: null }), 2000);
    expect(one.baseTop).toBeCloseTo(0.5, 2); // bytes: 0.402 over 0.799
    expect(one.baseTopRegions).toBe(1);
    // No region that large.
    expect(baseTop(img, cloudMask(img, { horizonRow: null }), 2001)).toEqual({ baseTop: null, baseTopRegions: 0 });
  });

  it("takes the median over the regions that count, and leaves specks out", () => {
    const two = image(100, 100, (x, y) => {
      if (inside(x, y)) return cloud(x, y);
      // A second cloud, 25×40, upside down (it reads 2.0 on its own), and a 2×2 speck.
      if (x >= 70 && x < 95 && y >= 10 && y < 50) return greyOf(y < 18 ? 0.4 : y > 41 ? 0.8 : 0.6);
      if (x >= 65 && x < 67 && y >= 60 && y < 62) return greyOf(0.9);
      return SKY;
    });
    const mask = cloudMask(two, { horizonRow: null });
    const both = baseTop(two, mask, 1000);
    expect(both.baseTop).toBeCloseTo(1.25, 2); // the median of 0.5 and 2.0
    expect(both.baseTopRegions).toBe(2);
    const bigOnly = baseTop(two, mask, 1250);
    expect(bigOnly.baseTop).toBeCloseTo(0.5, 2);
    expect(bigOnly.baseTopRegions).toBe(1);
    // A sky column splits a cloud in two (4-neighbour regions).
    const split = image(100, 100, (x, y) => (inside(x, y) && x !== 35 ? cloud(x, y) : SKY));
    expect(baseTop(split, cloudMask(split, { horizonRow: null }), 500).baseTopRegions).toBe(2);
  });
});

// ─── sunRatio ────────────────────────────────────────────────────────────────────────────────────────────────────────

describe("sunRatio", () => {
  // 6 px per degree: the near ring at 24–36 px, the narrow far ring at 180–240 px, the far one at 510–570 px. A 600×600
  // sky around a centred sun reaches 70.7° at its corners (small images: this suite used to time out under load).
  const PPD = 6;
  const NEAR_PX = Math.PI * (36 ** 2 - 24 ** 2);
  const NARROW_PX = Math.PI * (240 ** 2 - 180 ** 2);
  /** A 600×600 sky around a sun: each ring flat at its own luminance, the rest at `rest`. */
  const sky = (near: number, far: number, deg: readonly [number, number], rest = 0.3, sun: readonly [number, number] = [300, 300]) =>
    image(600, 600, (x, y) => {
      const d = Math.hypot(x - sun[0], y - sun[1]) / PPD;
      return greyOf(d >= SUN_NEAR_DEG[0] && d <= SUN_NEAR_DEG[1] ? near : d >= deg[0] && d <= deg[1] ? far : rest);
    });
  const CENTRED = { sunPx: [300, 300] as const, pxPerDeg: PPD, horizonRow: null };

  it("is the near ring's median over the far ring's", () => {
    const r = sunRatio(sky(0.5, 0.125, SUN_FAR_NARROW_DEG), CENTRED);
    expect(r.sunRatio!).toBeCloseTo(4, 1);
    expect(r.near!.deg).toEqual(SUN_NEAR_DEG);
    expect(r.sunNote).toBeNull();
    // The rings are areas: near π·(36² − 24²) px and π·(240² − 180²) px, the pixel edges within a few hundred.
    expect(Math.abs(r.near!.px - NEAR_PX)).toBeLessThan(150);
    expect(Math.abs(r.far!.px - NARROW_PX)).toBeLessThan(800);
  });

  it("uses the 90° ring only when the frame holds it, and the 30–40° ring otherwise", () => {
    // The centred 600 px reach 70.7°: no px is 85–95° from the sun.
    const narrow = sunRatio(sky(0.5, 0.125, SUN_FAR_NARROW_DEG), CENTRED);
    expect(narrow.far!.deg).toEqual(SUN_FAR_NARROW_DEG);
    expect(narrow.far!.px).toBeGreaterThan(RING_MIN_PX);
    // 1200×420 with the sun centred: the sides reach 106°, so a lobe of the 85–95° annulus is in the frame.
    const wide = sunRatio(
      image(1200, 420, (x, y) => {
        const d = Math.hypot(x - 600, y - 210) / PPD;
        return greyOf(d >= 4 && d <= 6 ? 0.5 : d >= 85 && d <= 95 ? 0.25 : 0.3);
      }),
      { sunPx: [600, 210], pxPerDeg: PPD, horizonRow: null },
    );
    expect(wide.far!.deg).toEqual(SUN_FAR_DEG);
    expect(wide.far!.px).toBeGreaterThan(RING_MIN_PX);
    expect(wide.sunRatio!).toBeCloseTo(2, 1);
  });

  it("counts only the sky above the horizon", () => {
    // The lower half of the frame is bright ground: it must not touch either median.
    const img = image(600, 600, (x, y) => {
      if (y >= 300) return greyOf(1);
      const d = Math.hypot(x - 300, y - 300) / PPD;
      return greyOf(d >= 4 && d <= 6 ? 0.5 : d >= 30 && d <= 40 ? 0.125 : 0.3);
    });
    const r = sunRatio(img, { sunPx: [300, 300], pxPerDeg: PPD, horizonRow: 300 });
    expect(r.sunRatio!).toBeCloseTo(4, 1);
    expect(Math.abs(r.near!.px - NEAR_PX / 2)).toBeLessThan(150);
  });

  it("is null, with a note, when the sun's ring is not in the frame", () => {
    const img = sky(0.5, 0.125, SUN_FAR_DEG);
    // The sun far out to the left: the frame still holds a slice of the 85–95° ring, but nothing of the near one.
    expect(sunRatio(img, { sunPx: [-500, 300], pxPerDeg: PPD, horizonRow: null })).toEqual({
      sunRatio: null,
      near: null,
      far: expect.objectContaining({ deg: SUN_FAR_DEG }),
      sunNote: "the sun's ring is not in the frame",
    });
    // In a corner (the frame reaches 141° from it, so the 90° ring is the one used): a quarter of each ring is in
    // frame, which is still a reading of both.
    const corner = sunRatio(sky(0.5, 0.125, SUN_FAR_DEG, 0.3, [599, 599]), { sunPx: [599, 599], pxPerDeg: PPD, horizonRow: null });
    expect(corner.sunRatio!).toBeCloseTo(4, 1);
    expect(Math.abs(corner.near!.px - NEAR_PX / 4)).toBeLessThan(120);
    expect(corner.far!.deg).toEqual(SUN_FAR_DEG);
  });
});

// ─── horizonCalm ────────────────────────────────────────────────────────────────────────────────────────────────────

describe("horizonCalm", () => {
  it("is the streak metric on the HORIZON_CALM_DEG above the horizon", () => {
    const PPD = 10; // the band is 40 px
    // Horizontal stripes with a slow variation along x, on rows 220–259 only; flat grey elsewhere.
    const img = image(400, 300, (x, y) => {
      if (y < 220 || y >= 260) return greyOf(0.5);
      const v = (y % 8 < 4 ? 0.2 : 0.8) + 0.01 * Math.sin(x / 3);
      return [v, v, v];
    });
    expect(HORIZON_CALM_DEG).toBe(4);
    const band = streak(crop(img, 0, 220, 400, 40))!;
    expect(band).toBeGreaterThan(50);
    expect(horizonCalm(img, 260, PPD)).toBe(band);
    // A horizon row past the frame's foot measures the frame's last band; a band that doesn't fit is null.
    expect(horizonCalm(img, 10_000, PPD)).toBe(streak(crop(img, 0, 260, 400, 40)));
    expect(horizonCalm(img, 10, PPD)).toBeNull();
    expect(horizonCalm(img, 260, 0.1)).toBeNull();
  });
});

// ─── labPxPerDeg and measureRatios ──────────────────────────────────────────────────────────────────────────────────

describe("labPxPerDeg", () => {
  it("is the frame's width over its horizontal FOV (60° vertical, at the aspect): 33.7 px/deg at 1440×900 DPR 2", () => {
    const fov = (aspect: number) => (2 * Math.atan(aspect * Math.tan(Math.PI / 6)) * 180) / Math.PI;
    expect(labPxPerDeg(2880, 1800)).toBeCloseTo(2880 / fov(1.6), 6);
    expect(labPxPerDeg(2880, 1800)).toBeCloseTo(33.7, 1);
    expect(labPxPerDeg(1125, 2436)).toBeCloseTo(1125 / fov(1125 / 2436), 6);
    expect(labPxPerDeg(1125, 2436)).toBeCloseTo(37.7, 1);
  });
});

describe("sunPxOf", () => {
  it("puts the sun where the shader's viewRay finds it, and returns null behind the camera", () => {
    const W = 2880;
    const H = 1800;
    const a = sceneFor(presetState("A"));
    const px = sunPxOf(a, W, H)!;
    // A faces the sun's bearing: centred. Across the optical axis: tan(elevation − pitch) × the focal length.
    expect(px[0]).toBeCloseTo(W / 2, 6);
    const f = H / 2 / Math.tan(Math.PI / 6);
    expect(px[1]).toBeCloseTo(H / 2 - f * Math.tan((a.sun.elDeg * Math.PI) / 180 - (a.camera.pitchDeg * Math.PI) / 180), 6);
    // A sun on the horizon, faced squarely, lands on the lab's horizon row.
    const onTheHorizon = sceneFor({ ...presetState("A"), sunAz: 170, sunEl: 0, view: 170 });
    expect(sunPxOf(onTheHorizon, W, H)![1]).toBeCloseTo(GEOMETRY.HORIZON_AT * H, 6);
    const away = sceneFor({ ...presetState("A"), view: (a.sun.azDeg + 180) % 360 });
    expect(sunPxOf(away, W, H)).toBeNull();
  });
});

describe("measureRatios", () => {
  it("writes every ratio, and nulls what the state can't measure", () => {
    const PPD = 10;
    // Ground below row 640; the sun at (500, 160); one 50×40 cloud (2000 px) at x 100–149, y 400–439, well outside
    // both rings, with bright rows on top and dark below.
    const img = image(1000, 800, (x, y) => {
      if (y >= 640) return greyOf(0.02);
      const d = Math.hypot(x - 500, y - 160) / PPD;
      if (d >= 4 && d <= 6) return skyOf(1.4);
      if (d >= 30 && d <= 40) return skyOf(0.5);
      if (x >= 100 && x < 150 && y >= 400 && y < 440) return greyOf(y < 408 ? 0.8 : y > 431 ? 0.4 : 0.6);
      return SKY;
    });
    const day = measureRatios(img, { pxPerDeg: PPD, horizonRow: 640, sunPx: [500, 160], daytime: true });
    expect(Object.keys(day).sort()).toEqual([
      "baseTop",
      "baseTopRegions",
      "cloudPixels",
      "horizonCalm",
      "lumSpread",
      "sunFarDeg",
      "sunFarPx",
      "sunNearPx",
      "sunNote",
      "sunRatio",
    ]);
    expect(day.sunRatio).toBeCloseTo(luminancePlane(image(1, 1, () => skyOf(1.4))).data[0]! / luminancePlane(image(1, 1, () => skyOf(0.5))).data[0]!, 2);
    expect(day.sunFarDeg).toEqual(SUN_FAR_NARROW_DEG);
    expect(day.sunNote).toBeNull();
    expect(day.baseTop).toBeCloseTo(0.5, 2);
    expect(day.baseTopRegions).toBe(1);
    expect(day.cloudPixels).toBe(2000);
    expect(day.lumSpread).toBeCloseTo((0.8 - 0.4) / 0.8, 2);
    expect(day.horizonCalm).toBe(streak(crop(img, 0, 600, 1000, 40)));
    // A dusk state: the mask can't be trusted, so the two that need it are null; the rest is the same.
    const dusk = measureRatios(img, { pxPerDeg: PPD, horizonRow: 640, sunPx: [500, 160], daytime: false });
    expect(dusk).toEqual({ ...day, baseTop: null, baseTopRegions: 0, lumSpread: null, cloudPixels: 0 });
    // No sun given, no horizon given.
    expect(measureRatios(img, { pxPerDeg: PPD, horizonRow: 640, daytime: true })).toMatchObject({ sunRatio: null, sunNote: "no sun position given", sunFarDeg: null });
    expect(measureRatios(img, { pxPerDeg: PPD, horizonRow: null, daytime: true }).horizonCalm).toBeNull();
    // A photo with no field of view: the px-based two still run, the ones drawn in degrees don't.
    const noFov = measureRatios(img, { pxPerDeg: null, horizonRow: 640, sunPx: [500, 160], daytime: true });
    expect(noFov).toMatchObject({ sunRatio: null, sunNote: "no field of view: the ring can't be drawn", horizonCalm: null, baseTopRegions: 1 });
    expect(noFov.baseTop).toBeCloseTo(0.5, 2);
    expect(noFov.lumSpread).toBeCloseTo(day.lumSpread!, 6);
  });
});
