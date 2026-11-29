/**
 * I1: the volumetric home preview, shot for the owner. Against a NEXT_PUBLIC_SKY_VOL=1 build (production: the probe
 * adds preview=1 so ?sky= and ?wx= are honoured, and the "preview HH:MM" badge shows):
 *   NEXT_PUBLIC_SKY_VOL=1 pnpm build && CHAT_MOCK=1 pnpm start -p 3022
 *   pnpm home:vol [base-url]            (or LAB_URL=…; default http://localhost:3022)
 * DATE=YYYY-MM-DD picks the Dhaka day (default today); STATES=1100,2030 picks states.
 *
 * Writes .shots/home-vol/:
 * - <state>-<w>-<top|shipped>-<vol|old>.png: 1440×900 (DPR 1) and 375×812 (DPR 2), the top and "Shipped" at 40% of
 *   the viewport, with the volumetric sky (?vol=1) and the existing one (?vol=0) in the same build;
 * - backing.json: each loose text's backing (data-backing, --halo-a / --chip-a) per shot;
 * - gpu.json: both canvases' GPU ms per frame (window.__vol.frameStats: mean, p99, max) over 5 s at the top and during
 *   a wheel scroll to the footer, at 1440×900 DPR 2 and 375×812 DPR 3, and the main-thread tasks over 50 ms during it;
 * - sheet-1440.jpg, sheet-375.jpg: contact sheets, the volumetric sky beside the old one.
 */
import fs from "node:fs";
import { chromium, type Browser, type Page } from "@playwright/test";

const BASE = (process.argv[2] ?? process.env.LAB_URL ?? "http://localhost:3022").replace(/\/$/, "");
const OUT = process.env.OUT ?? ".shots/home-vol";
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
const DATE = process.env.DATE ?? today;
const ALL = [
  { id: "1100", q: `sky=${DATE}T11:00&wx=partly`, label: "11:00 partly (cumulus)" },
  { id: "1645", q: `sky=${DATE}T16:45&wx=partly`, label: "16:45 partly (cumulus)" },
  { id: "2030", q: `sky=${DATE}T20:30`, label: "20:30 real weather" },
  { id: "1300-overcast", q: `sky=${DATE}T13:00&wx=overcast`, label: "13:00 overcast (stratus)" },
];
const STATES = process.env.STATES ? ALL.filter((s) => process.env.STATES!.split(",").includes(s.id)) : ALL;
const SIZES = [
  { w: 1440, h: 900, dpr: 1 },
  { w: 375, h: 812, dpr: 2 },
];
const GPU_ARGS = ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"];

type Stats = { n: number; mean: number; p99: number; max: number; over8: number } | undefined;
type Hook = { frames: number; ready: boolean; error: string | null; tier: string; gpuMs: number | null; bgGpuMs: number | null; frameStats?: Stats; control?: (c: { resetStats?: boolean }) => void };

fs.mkdirSync(OUT, { recursive: true });
const url = (q: string, vol: 0 | 1, extra = "") => `${BASE}/?${q}&preview=1&vol=${vol}${extra}`;

/** The volumetric layer has drawn (html[data-sky-vol] and 40 frames), or the old sky's canvases are ready. */
async function settle(page: Page, vol: 0 | 1) {
  if (vol)
    await page.waitForFunction(
      () => {
        const v = (window as { __vol?: Hook }).__vol;
        return !!v && (v.error !== null || (v.frames > 40 && "skyVol" in document.documentElement.dataset));
      },
      undefined,
      { timeout: 90_000, polling: 250 },
    );
  else await page.waitForSelector("[data-sky-particles][data-ready]", { timeout: 60_000 });
  // The CSS gradient eases over 4 s once the weather arrives; the backing over 600 ms.
  await page.waitForTimeout(5000);
}

const scrollTo = (page: Page, where: "top" | "shipped" | "bottom") =>
  page.evaluate((w) => {
    if (w === "top") window.scrollTo(0, 0);
    else if (w === "bottom") window.scrollTo(0, document.documentElement.scrollHeight);
    else {
      const el = document.getElementById("shipped")!;
      window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 0.4 * window.innerHeight);
    }
  }, where);

const backingOf = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[data-on-sky]")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;
      })
      .map((el) => ({
        id: el.dataset.onSky || el.tagName.toLowerCase(),
        mode: el.dataset.backing ?? "",
        a: el.style.getPropertyValue(el.dataset.backing === "chip" ? "--chip-a" : "--halo-a"),
      })),
  );

async function shots(browser: Browser) {
  const backing: Record<string, unknown> = {};
  for (const s of STATES)
    for (const z of SIZES)
      for (const vol of [1, 0] as const) {
        const page = await browser.newPage({ viewport: { width: z.w, height: z.h }, deviceScaleFactor: z.dpr });
        await page.goto(url(s.q, vol), { waitUntil: "load" });
        await settle(page, vol);
        for (const spot of ["top", "shipped"] as const) {
          await scrollTo(page, spot);
          await page.waitForTimeout(1500);
          const name = `${s.id}-${z.w}-${spot}-${vol ? "vol" : "old"}`;
          await page.screenshot({ path: `${OUT}/${name}.png` });
          backing[name] = await backingOf(page);
          console.log(`${OUT}/${name}.png`);
        }
        const err = await page.evaluate(() => (window as { __vol?: Hook }).__vol?.error ?? null);
        if (err) console.warn(`[home:vol] ${s.id} ${z.w}: ${err}`);
        await page.close();
      }
  fs.writeFileSync(`${OUT}/backing.json`, `${JSON.stringify(backing, null, 1)}\n`);
}

/** Both canvases' GPU ms per frame over `ms`, from a fresh window (resets excluded, renderer.ts frameStats). */
async function frameStats(page: Page, during: () => Promise<void>) {
  await page.evaluate(() => (window as { __vol?: Hook }).__vol?.control?.({ resetStats: true }));
  await during();
  // frameStats is recomputed every 30 frames; the last queries land a few frames late.
  await page.waitForTimeout(400);
  return page.evaluate(() => {
    const v = (window as { __vol?: Hook }).__vol!;
    return { tier: v.tier, gpuMs: v.gpuMs, bgGpuMs: v.bgGpuMs, frames: v.frameStats };
  });
}

async function gpu(browser: Browser) {
  const out: Record<string, unknown> = {};
  const s = STATES[0] ?? ALL[0]!;
  for (const z of [
    { w: 1440, h: 900, dpr: 2 },
    { w: 375, h: 812, dpr: 3 },
  ]) {
    const page = await browser.newPage({ viewport: { width: z.w, height: z.h }, deviceScaleFactor: z.dpr });
    await page.goto(url(s.q, 1), { waitUntil: "load" });
    await settle(page, 1);
    const top = await frameStats(page, () => page.waitForTimeout(5000));
    await page.mouse.move(z.w / 2, z.h / 2);
    await page.evaluate(`(() => { const w = window; w.__frames = []; const f = (t) => { w.__frames.push(t); if (w.__frames.length < 100000) requestAnimationFrame(f); }; requestAnimationFrame(f); })()`);
    await browser.startTracing(page, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline"] });
    const scroll = await frameStats(page, async () => {
      for (let i = 0; i < 400; i++) {
        await page.mouse.wheel(0, 120);
        await page.waitForTimeout(40);
        const end = await page.evaluate(() => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2);
        if (end) break;
      }
    });
    const fr = (await page.evaluate(`(() => { const a = window.__frames; const g = a.slice(1).map((t, i) => t - a[i]).sort((x, y) => x - y); return { fps: (a.length - 1) / ((a[a.length - 1] - a[0]) / 1000), p95: g[Math.floor(g.length * 0.95)], max: g[g.length - 1] }; })()`)) as { fps: number; p95: number; max: number };
    const buf = await browser.stopTracing();
    type Ev = { name: string; ph: string; ts: number; dur?: number; tid: number; pid: number; args?: { name?: string } };
    const raw = JSON.parse(buf.toString()) as { traceEvents?: Ev[] } | Ev[];
    const events = Array.isArray(raw) ? raw : (raw.traceEvents ?? []);
    const main = events.find((e) => e.name === "thread_name" && e.args?.name === "CrRendererMain");
    const tasks = events.filter((e) => e.name === "RunTask" && e.ph === "X" && (!main || (e.pid === main.pid && e.tid === main.tid)));
    const long = tasks.filter((t) => (t.dur ?? 0) > 50_000).map((t) => Math.round((t.dur ?? 0) / 100) / 10);
    const key = `${z.w}x${z.h}@${z.dpr}`;
    out[key] = { state: s.id, top, scroll, scrollFps: fr, longTasks: { count: long.length, ms: long, longestMs: Math.max(0, ...tasks.map((t) => t.dur ?? 0)) / 1000 } };
    fs.writeFileSync(`${OUT}/scroll-trace-${z.w}.json`, buf);
    const f = (x?: Stats) => (x ? `${x.mean.toFixed(2)} / ${x.p99.toFixed(2)} / ${x.max.toFixed(2)} ms (n ${x.n}, > 8 ms ${x.over8})` : "n/a");
    console.log(`${key} tier ${top.tier}: top ${f(top.frames)}; scroll ${f(scroll.frames)}; ${fr.fps.toFixed(1)} fps; long tasks ${long.length}`);
    await page.close();
  }
  fs.writeFileSync(`${OUT}/gpu.json`, `${JSON.stringify(out, null, 1)}\n`);
}

async function sheets(browser: Browser) {
  const cell = (f: string, cap: string) =>
    fs.existsSync(f) ? `<figure><img src="data:image/png;base64,${fs.readFileSync(f).toString("base64")}"><figcaption>${cap}</figcaption></figure>` : `<figure><figcaption>${cap}: missing</figcaption></figure>`;
  for (const z of SIZES) {
    const cols = z.w > 1000 ? 2 : 4;
    const w = z.w > 1000 ? 640 : 200;
    const spots = ["top", "shipped"] as const;
    const figs = STATES.flatMap((s) =>
      spots.flatMap((spot) => (["vol", "old"] as const).map((k) => cell(`${OUT}/${s.id}-${z.w}-${spot}-${k}.png`, `${s.label} · ${spot} · ${k === "vol" ? "volumetric" : "old (vol=0)"}`))),
    );
    const page = await browser.newPage({ viewport: { width: cols * w + (cols + 1) * 6, height: 400 } });
    await page.setContent(
      `<style>body{margin:0;background:#222;display:grid;grid-template-columns:repeat(${cols},${w}px);gap:6px;padding:6px;font:11px monospace;color:#ccc}figure{margin:0}img{width:${w}px;display:block}</style>${figs.join("")}`,
    );
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/sheet-${z.w}.jpg`, fullPage: true, type: "jpeg", quality: 70 });
    console.log(`${OUT}/sheet-${z.w}.jpg`);
    await page.close();
  }
}

const browser = await chromium.launch({ args: GPU_ARGS });
const only = process.env.ONLY ?? "shots,gpu,sheets";
if (only.includes("shots")) await shots(browser);
if (only.includes("gpu")) await gpu(browser);
if (only.includes("sheets")) await sheets(browser);
await browser.close();
