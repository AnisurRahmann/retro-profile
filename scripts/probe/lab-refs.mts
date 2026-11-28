/**
 * Photo references (T13): the image metrics of photos of real skies, the same ones lab:shots writes, so a lab render
 * and a photo compare like for like. The photos are the owner's (docs/volumetric/refs/README.md says what to shoot)
 * and stay out of git; refs.json beside them lists them:
 *
 *   [{ "file": "a-1100.jpg", "state": "A", "sunPx": [1800, 600], "horizonRow": 2400, "hFovDeg": 69.4 }, …]
 *
 * - state: A, A-away, B or C, the lab state the photo stands for.
 * - sunPx: the sun's px (x from the left, y from the top) when it is in frame. horizonRow: the row of the horizon.
 *   Both in the photo's own px, as it displays (its EXIF orientation applied), before any crop.
 * - The field of view comes from the JPEG's EXIF (FocalLengthIn35mmFilm, parsed here by hand: hFOV = 2·atan(18 / f)),
 *   else from hFovDeg. With neither, sunRatio and horizonCalm are skipped: they are drawn in degrees.
 *
 * Each photo is decoded by Chromium (the decoder the repo already has through Playwright, so there is no image
 * dependency), brought to the lab's px per degree (the 1440×900 DPR 2 frame: 33.7) with a box filter, and measured over
 * the sky above its horizon: edgeWidth and bodyStd as lab:shots computes them on a frame, and the ratio metrics
 * sunRatio, baseTop, lumSpread and horizonCalm (lab-metrics.mts, which defines them).
 *
 * Writes .shots/volumetric-lab/refs/metrics.json and prints the median and range per state.
 * Usage: pnpm lab:refs    REFS_DIR=<dir> reads another folder (default: docs/volumetric/refs)
 *        pnpm lab:refs --grid <photo>   writes .shots/volumetric-lab/refs/grid-<photo>.png: the photo under a grid
 *                                        labelled in its own px, to read sunPx and horizonRow off for refs.json
 */
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";
import { boxResample, crop, type Raster } from "./lab-image.mjs";
import { bodyStd, edgeWidth, labPxPerDeg, measureRatios, roundedRatios } from "./lab-metrics.mjs";
import { exifFocalLength35, hFovDeg35 } from "./lab-exif.mjs";

const DIR = path.resolve(process.env.REFS_DIR ?? "docs/volumetric/refs");
const INDEX = path.join(DIR, "refs.json");
const OUT = ".shots/volumetric-lab/refs/metrics.json";
/** Photos are brought to the px per degree of the lab's 1440×900 DPR 2 frame, the one the review crops come from. */
const LAB_PPD = labPxPerDeg(1440 * 2, 900 * 2);
/** Above this many megapixels the browser reduces a photo by a whole factor before it leaves the page (a 48 MP frame is 190 MB of px). */
const MAX_DECODE_MP = 16;
/** With no field of view to bound it, a reduction still leaves this many px across: about 75° at the lab's scale. */
const MIN_WIDTH_NO_FOV = Math.ceil(LAB_PPD * 75);
const STATES = ["A", "A-away", "B", "C"] as const;
type State = (typeof STATES)[number];
/** The states whose sky is blue by day: the cloud segmentation (lab-metrics.mts) holds for them only. */
const DAYTIME = new Set<State>(["A", "A-away", "C"]);

type Entry = { file: string; state: State; sunPx?: [number, number]; horizonRow?: number; hFovDeg?: number };
const round = (x: number, d = 4) => Number(x.toFixed(d));
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isPair = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number" && Number.isFinite(n));
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isAngle = (v: unknown): v is number => isNum(v) && v > 0 && v < 180;

/** refs.json's entries, dropping the bad ones with a message. */
function readEntries(): Entry[] {
  if (!fs.existsSync(INDEX)) {
    console.error(`[refs] ${INDEX} not found. It lists the photos: see docs/volumetric/refs/README.md.`);
    process.exit(2);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(INDEX, "utf8"));
  } catch (e) {
    console.error(`[refs] ${INDEX} is not JSON: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
  if (!Array.isArray(raw)) {
    console.error(`[refs] ${INDEX} must be a list of entries; REFS_DIR=${DIR}`);
    process.exit(2);
  }
  const entries: Entry[] = [];
  raw.forEach((v, i) => {
    // A bare name in this folder: nothing with a path separator, so an entry can't reach outside it.
    if (!isRecord(v) || typeof v.file !== "string" || !v.file || /[\\/]/.test(v.file) || v.file === ".") {
      return console.warn(`[refs] entry ${i}: "file" must be a plain file name in ${DIR}, got ${JSON.stringify(isRecord(v) ? v.file : v)}; skipped`);
    }
    const state = v.state;
    if (typeof state !== "string" || !(STATES as readonly string[]).includes(state)) {
      return console.warn(`[refs] ${v.file}: state ${JSON.stringify(v.state)} is not one of ${STATES.join(" ")}, skipped`);
    }
    // An optional field that is present but malformed is ignored, with a message; the photo still counts.
    // (A function declaration, not a generic arrow: .mts reserves that syntax.)
    function optional<T>(name: string, ok: (x: unknown) => x is T, want: string): T | undefined {
      const x = v[name];
      if (x === undefined) return undefined;
      if (ok(x)) return x;
      console.warn(`[refs] ${v.file}: ${name} ${JSON.stringify(x)} is not ${want}; ignored`);
      return undefined;
    }
    entries.push({
      file: v.file,
      state: state as State,
      sunPx: optional("sunPx", isPair, "an [x, y] pair of numbers"),
      horizonRow: optional("horizonRow", isNum, "a number"),
      hFovDeg: optional("hFovDeg", isAngle, "an angle in (0, 180)"),
    });
  });
  return entries;
}

type Decoded = Raster & { source: [number, number]; reducedBy: number };

/**
 * The photo's px as displayed (EXIF orientation applied), in sRGB, through Chromium. Above MAX_DECODE_MP it is first
 * reduced by a whole factor, never below `minWidth` px wide. The callback stays an anonymous arrow with no named
 * function inside it (tsx's __name helper doesn't exist in the page: handoffs/T6.md).
 */
const decodeImage = (page: Page, data: Uint8Array, minWidth: number): Promise<Decoded> =>
  page.evaluate(
    async ({ bytes, maxPixels, min }: { bytes: Uint8Array; maxPixels: number; min: number }) => {
      const bitmap = await createImageBitmap(new Blob([bytes.buffer as ArrayBuffer]), { imageOrientation: "from-image" });
      let k = 1;
      while ((bitmap.width / (k + 1)) * (bitmap.height / (k + 1)) > maxPixels && Math.floor(bitmap.width / (k + 1)) >= min) k++;
      const w = Math.floor(bitmap.width / k);
      const h = Math.floor(bitmap.height / k);
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" });
      if (!ctx) throw new Error("Chromium gave no 2D context");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, w, h);
      return { width: w, height: h, data: new Uint8Array(ctx.getImageData(0, 0, w, h).data.buffer), source: [bitmap.width, bitmap.height], reducedBy: k };
    },
    { bytes: data, maxPixels: MAX_DECODE_MP * 1e6, min: minWidth },
  );

/**
 * --grid <photo>: the photo under a grid, a line every GRID_STEP of its own px (white every fifth one, yellow between,
 * the white ones labelled in the photo's px: x from the left, y from the top), scaled to GRID_WIDE px wide. It is how
 * sunPx and horizonRow get read off for refs.json. Exits after writing.
 */
const GRID_STEP = 200;
const GRID_WIDE = 1400;
const MIME: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
async function writeGrid(photo: string): Promise<void> {
  const file = path.resolve(photo);
  const mime = MIME[path.extname(photo).toLowerCase()];
  if (!mime || !fs.existsSync(file)) {
    console.error(`[refs] --grid needs a .jpg, .jpeg, .png or .webp file that exists; got ${JSON.stringify(photo)}`);
    process.exit(2);
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    const [width, height] = await page.evaluate(async (bytes: Uint8Array) => {
      const bitmap = await createImageBitmap(new Blob([bytes.buffer as ArrayBuffer]), { imageOrientation: "from-image" });
      return [bitmap.width, bitmap.height];
    }, new Uint8Array(fs.readFileSync(file)));
    // The photo's px, as displayed, shrunk to fit the width.
    const k = Math.min(1, GRID_WIDE / width);
    const w = Math.round(width * k);
    const h = Math.round(height * k);
    await page.setViewportSize({ width: w, height: h });
    // A label sits at its line's top or left end, except at the far right or bottom edge, where it is pulled in.
    const label = (at: number, axis: "x" | "y", text: number) => {
      const edge = axis === "x" ? at > w - 70 : at > h - 24;
      const x = axis === "x" ? at + (edge ? -3 : 2) : 2;
      const y = axis === "y" ? at + (edge ? -6 : 13) : 13;
      return `<text x="${x}" y="${y}"${axis === "x" && edge ? ' text-anchor="end"' : ""} font-size="12">${text}</text>`;
    };
    let lines = "";
    for (let x = GRID_STEP; x < width; x += GRID_STEP) {
      const at = Math.round(x * k);
      const heavy = x % (5 * GRID_STEP) === 0;
      lines += `<line x1="${at}" y1="0" x2="${at}" y2="${h}" stroke="${heavy ? "white" : "yellow"}" stroke-width="${heavy ? 1.5 : 0.75}" opacity="0.9"/>`;
      if (heavy) lines += label(at, "x", x);
    }
    for (let y = GRID_STEP; y < height; y += GRID_STEP) {
      const at = Math.round(y * k);
      const heavy = y % (5 * GRID_STEP) === 0;
      lines += `<line x1="0" y1="${at}" x2="${w}" y2="${at}" stroke="${heavy ? "white" : "yellow"}" stroke-width="${heavy ? 1.5 : 0.75}" opacity="0.9"/>`;
      if (heavy) lines += label(at, "y", y);
    }
    await page.setContent(
      `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:black}img{display:block;width:${w}px;height:${h}px}` +
        `svg{position:absolute;inset:0;width:${w}px;height:${h}px;font-family:monospace;paint-order:stroke;stroke:black;stroke-width:3px</style>` +
        `<img src="data:${mime};base64,${fs.readFileSync(file).toString("base64")}"><svg viewBox="0 0 ${w} ${h}">${lines}</svg>`,
    );
    await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
    const out = path.join(path.dirname(OUT), `grid-${path.basename(photo, path.extname(photo))}.png`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await page.screenshot({ path: out, clip: { x: 0, y: 0, width: w, height: h } });
    console.log(`${out} — ${width}×${height} px, a line every ${GRID_STEP} px, labels in the photo's own px (x from the left, y from the top)`);
  } finally {
    await browser.close();
  }
}

const gridAt = process.argv.indexOf("--grid");
if (gridAt !== -1) {
  await writeGrid(process.argv[gridAt + 1] ?? "");
  process.exit(0);
}

const entries = readEntries();
const photos: Record<string, unknown>[] = [];
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto("about:blank");
  for (const e of entries) {
    const file = path.join(DIR, e.file);
    if (!fs.existsSync(file)) {
      console.warn(`[refs] ${e.file} (${e.state}): not found in ${DIR}, skipped`);
      continue;
    }
    const bytes = new Uint8Array(fs.readFileSync(file));
    const jpeg = bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
    const focal = jpeg ? exifFocalLength35(bytes) : null;
    const fovDeg = focal ? hFovDeg35(focal) : (e.hFovDeg ?? null);
    if (!focal && e.hFovDeg === undefined) {
      console.warn(`[refs] ${e.file}: no FocalLengthIn35mmFilm in its EXIF and no hFovDeg: sunRatio and horizonCalm need degrees, so they are skipped`);
    }
    const decoded = await decodeImage(page, bytes, fovDeg ? Math.ceil(LAB_PPD * fovDeg) : MIN_WIDTH_NO_FOV);
    // The 35 mm frame's 36 mm is the photo's long side (so a portrait photo's figure is its vertical FOV); hFovDeg is the width as displayed.
    const side = focal ? Math.max(decoded.width, decoded.height) : decoded.width;
    const nativePpd = fovDeg ? side / fovDeg : null;
    const scale = nativePpd ? Math.min(1, LAB_PPD / nativePpd) : 1;
    const img = boxResample(decoded, scale);
    const kx = img.width / decoded.source[0];
    const ky = img.height / decoded.source[1];
    const ppd = fovDeg ? (focal ? Math.max(img.width, img.height) : img.width) / fovDeg : null;
    const sunPx: [number, number] | null = e.sunPx ? [e.sunPx[0] * kx, e.sunPx[1] * ky] : null;
    const horizonRow = e.horizonRow === undefined ? null : e.horizonRow * ky;
    const sky = crop(img, 0, 0, img.width, Math.max(1, Math.min(img.height, Math.round(horizonRow ?? img.height))));
    const edge = edgeWidth(sky, 1);
    const body = bodyStd(sky);
    const ratios = measureRatios(img, { pxPerDeg: ppd, horizonRow, sunPx, daytime: DAYTIME.has(e.state) });
    photos.push({
      file: e.file,
      state: e.state,
      /** The file's own px, as displayed. */
      size: decoded.source,
      reducedBy: decoded.reducedBy,
      fov: { source: focal ? "exif" : e.hFovDeg !== undefined ? "hFovDeg" : null, focal35mm: focal, deg: fovDeg === null ? null : round(fovDeg, 2) },
      /** To the lab's px per degree (1: already there, or no field of view to scale by). */
      scale: round(scale, 4),
      labSize: [img.width, img.height],
      pxPerDeg: ppd === null ? null : round(ppd, 3),
      sunPx: sunPx ? sunPx.map((v) => Math.round(v)) : null,
      horizonRow: horizonRow === null ? null : round(horizonRow, 1),
      edgeWidth: edge.edgeWidth === null ? null : round(edge.edgeWidth, 3),
      edgeSamples: edge.edgeSamples,
      bodyStd: body.bodyStd === null ? null : round(body.bodyStd, 5),
      bodyBoxes: body.bodyBoxes,
      ...roundedRatios(ratios),
    });
    console.log(`${e.file} (${e.state}): ${decoded.source.join("×")}${decoded.reducedBy > 1 ? ` reduced 1/${decoded.reducedBy}` : ""} → ${img.width}×${img.height} at ${ppd ? `${ppd.toFixed(1)} px/deg` : "an unknown scale"} · edge ${edge.edgeWidth?.toFixed(2) ?? "n/a"} · bodyStd ${body.bodyStd?.toFixed(4) ?? "n/a"} · sunRatio ${ratios.sunRatio?.toFixed(3) ?? "–"} · baseTop ${ratios.baseTop?.toFixed(3) ?? "–"} · lumSpread ${ratios.lumSpread?.toFixed(3) ?? "–"} · horizonCalm ${ratios.horizonCalm?.toFixed(2) ?? "–"}`);
  }
} finally {
  await browser.close();
}

// ─── Per state: the median and the range of each metric ───────────────────────────────────────────────────────────

const METRICS = ["edgeWidth", "bodyStd", "sunRatio", "baseTop", "lumSpread", "horizonCalm"] as const;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};
const stats = (xs: unknown[]) => {
  const v = xs.filter(isNum);
  return v.length ? { n: v.length, median: round(median(v)), min: round(Math.min(...v)), max: round(Math.max(...v)) } : { n: 0, median: null, min: null, max: null };
};
const states = Object.fromEntries(
  STATES.map((state) => {
    const own = photos.filter((p) => p.state === state);
    return [state, { photos: own.length, metrics: Object.fromEntries(METRICS.map((m) => [m, stats(own.map((p) => p[m]))])) }];
  }),
);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(
  OUT,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      refsDir: DIR,
      note: [
        "The same metrics lab:shots writes (metrics.json frames[]), computed on photos brought to the lab's px per degree, for comparing",
        "a lab render with a photo of a real sky. They are not pass/fail gates. The photos are the owner's and are not in git",
        "(docs/volumetric/refs/README.md).",
        "fov: from the JPEG's FocalLengthIn35mmFilm (hFOV = 2·atan(18 / f), the photo's long side), else refs.json's hFovDeg (the width).",
        "scale: the box filter that brought the photo to the lab's 1440×900 DPR 2 scale; 1 with no field of view (then px-based metrics",
        "are at the photo's own scale, and sunRatio and horizonCalm are null). sunPx and horizonRow: in the scaled image's px.",
        "edgeWidth (device px at that scale) and bodyStd: over the sky above the horizon, as lab:shots' frameEdgeWidth and frameBodyStd.",
        "sunRatio: median linear luminance 4–6° from the sun over that 30–40° from it (85–95° where the frame holds it: sunFarDeg",
        "  says which), rings cut at the horizon. sunNearPx and sunFarPx: the px counted.",
        "baseTop (daytime states A, A-away, C): per connected cloud region of ≥ 2000 px, the mean luminance of its lowest fifth of",
        "  rows over its highest fifth; the median over regions (baseTopRegions). Under 1: darker bases.",
        "lumSpread (daytime states): (p95 − p5) / p99 of the cloud px's linear luminance. cloudPixels: how many counted.",
        "horizonCalm: the streak metric on the 4° above horizonRow.",
        "  Cloud = not sky (HSV saturation < 0.3 or hue outside 190–250°), above the horizon, outside 1.5° of the sun. Luminance is",
        "  linear (sRGB decoded), so the four ratios don't move with exposure. B is not a daytime state: baseTop and lumSpread are null.",
        "states: per state, the photos and each metric's n, median, min and max over the photos that produced a value.",
      ].join("\n"),
      photos,
      states,
    },
    null,
    2,
  )}\n`,
);

/** `median (min–max)` of one metric, or n/a, in a column `wide` characters wide. */
const cell = (s: { n: number; median: number | null; min: number | null; max: number | null }, d: number, wide: number) =>
  (s.n ? `${s.median!.toFixed(d)} (${s.min!.toFixed(d)}–${s.max!.toFixed(d)})` : "n/a").padStart(wide);
const COLS: [keyof typeof states[string]["metrics"], number, number, string][] = [
  ["edgeWidth", 2, 22, "edge px"],
  ["bodyStd", 4, 24, "bodyStd"],
  ["sunRatio", 3, 20, "sunRatio"],
  ["baseTop", 3, 20, "baseTop"],
  ["lumSpread", 3, 20, "lumSpread"],
  ["horizonCalm", 2, 22, "horizonCalm"],
];
console.log(`\n${"state".padEnd(8)}${"n".padStart(2)}${COLS.map(([, , wide, name]) => name.padStart(wide + 2)).join("")}   median (min–max)`);
for (const state of STATES) {
  const s = states[state]!;
  console.log(`${state.padEnd(8)}${String(s.photos).padStart(2)}${COLS.map(([m, d, wide]) => cell(s.metrics[m]!, d, wide + 2)).join("")}`);
}
console.log(OUT);
if (!photos.length) {
  console.log(`\nNo photos measured. ${entries.length ? "Fix the files above." : `${INDEX} is empty: add entries as docs/volumetric/refs/README.md describes.`}`);
  process.exitCode = entries.length ? 1 : 0;
}
