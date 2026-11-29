import { describe, expect, it } from "vitest";
import { GT_DRAW_MS, GT_GROW_MS, GT_TILE_START, gtNextTile, gtWorkList, type GtRect } from "@/components/sky/volumetric/gt";

/** Runs a whole sweep, asking for a tile size from `size(k)` before the k-th take; returns per-pixel hit counts. */
function sweep(w: number, h: number, size: (k: number) => number, rects?: GtRect[]): Uint8Array {
  const hits = new Uint8Array(w * h);
  const work = gtWorkList(w, h, rects);
  for (let k = 0; ; k++) {
    const want = size(k);
    const r = work.take(want);
    if (!r) break;
    expect(r.w).toBeLessThanOrEqual(Math.max(want, 1));
    expect(r.h).toBeLessThanOrEqual(Math.max(want, 1));
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) hits[y * w + x]!++;
  }
  return hits;
}

describe("the ground truth's adaptive tiles (T15)", () => {
  it("starts at 128 px and never grows past it", () => {
    expect(GT_TILE_START).toBe(128);
    expect(gtNextTile(GT_TILE_START, 1)).toBe(GT_TILE_START);
  });
  it("halves a tile whose draw took longer than 50 ms, once per quarter of the excess", () => {
    expect(gtNextTile(128, GT_DRAW_MS + 1)).toBe(64);
    expect(gtNextTile(128, GT_DRAW_MS * 4 + 1)).toBe(32);
    // 3 s at 128²: 3000 → 750 → 188 → 47 ms after three halvings.
    expect(gtNextTile(128, 3000)).toBe(16);
    expect(gtNextTile(2, 1e6)).toBe(1);
    expect(gtNextTile(1, 1e6)).toBe(1);
  });
  it("keeps a tile between the two thresholds and doubles a fast one", () => {
    expect(gtNextTile(32, (GT_DRAW_MS + GT_GROW_MS) / 2)).toBe(32);
    expect(gtNextTile(32, GT_GROW_MS - 1)).toBe(64);
  });
  it("covers every pixel exactly once, whatever sizes are asked for mid-sweep", () => {
    const sizes = [128, 64, 8, 1, 32, 128, 4, 16, 2, 128];
    for (const [w, h] of [
      [300, 200],
      [1440, 900],
      [375, 812],
      [1, 1],
    ] as const) {
      const hits = sweep(w, h, (k) => sizes[(k * 7) % sizes.length]!);
      expect(hits.every((n) => n === 1)).toBe(true);
    }
  });
  it("sweeps only the debug rects when given, each pixel of them once", () => {
    const rects = [
      { x: 90, y: 255, w: 300, h: 300 },
      { x: 1050, y: 255, w: 300, h: 300 },
    ];
    const hits = sweep(1440, 900, (k) => (k % 3 === 0 ? 128 : 32), rects);
    // One assertion over the frame (M4: 1.3 M expect() calls took ~4 s, against vitest's 5 s timeout).
    let inside = 0;
    let wrong = 0;
    for (let y = 0; y < 900; y++)
      for (let x = 0; x < 1440; x++) {
        const inRect = rects.some((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
        if (hits[y * 1440 + x] !== (inRect ? 1 : 0)) wrong++;
        inside += inRect ? 1 : 0;
      }
    expect(wrong).toBe(0);
    expect(inside).toBe(2 * 300 * 300);
  });
  it("names the block a tile comes from, then -1 when the sweep is done", () => {
    const work = gtWorkList(256, 128);
    expect(work.block()).toBe(0);
    expect(work.take(128)).toEqual({ x: 0, y: 0, w: 128, h: 128 });
    expect(work.block()).toBe(1);
    expect(work.take(64)).toEqual({ x: 128, y: 0, w: 64, h: 64 });
    expect(work.block()).toBe(1);
    for (let i = 0; i < 3; i++) expect(work.take(64)).not.toBeNull();
    expect(work.block()).toBe(-1);
    expect(work.take(64)).toBeNull();
  });
});
