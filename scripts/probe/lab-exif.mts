/**
 * The one EXIF value the photo references need (T13): FocalLengthIn35mmFilm, read from a JPEG's APP1 segment by hand,
 * so the probes stay free of image dependencies (T9 D4). Only what that tag needs is parsed: the segment table, the
 * TIFF byte order and magic, and IFD0 with its Exif sub-IFD. Anything unexpected ends the read with null, never a throw:
 * a photo without the value falls back to `hFovDeg` in refs.json (lab-refs.mts).
 *
 * Layout (JEITA CP-3451): FFD8, then segments of (FF, marker, 2-byte length including itself, data) up to the scan
 * (FFDA). The Exif APP1's data is "Exif\0\0" then a TIFF structure: (II | MM, 42, IFD0 offset), offsets from there.
 * An IFD is a 2-byte entry count, 12-byte entries (tag, type, count, 4 bytes of value or offset), a 4-byte next-IFD
 * offset. Cameras put the focal length in the Exif sub-IFD (IFD0's tag 8769); some put it in IFD0.
 */
export const TAG_FOCAL_35MM = 0xa405;
export const TAG_EXIF_IFD = 0x8769;
const EXIF_MAGIC = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"

/** Big-endian u16 at o, or −1 past the end. */
const be16 = (b: Uint8Array, o: number): number => (o + 2 > b.length ? -1 : (b[o]! << 8) | b[o + 1]!);

/** The first Exif APP1's payload after "Exif\0\0" (its TIFF structure), or null when there is none. */
function exifTiff(jpeg: Uint8Array): Uint8Array | null {
  if (be16(jpeg, 0) !== 0xffd8) return null;
  let o = 2;
  while (o + 2 <= jpeg.length) {
    if (jpeg[o] !== 0xff) return null;
    const marker = jpeg[o + 1]!;
    // Fill bytes (FF) may precede a marker.
    if (marker === 0xff) {
      o++;
      continue;
    }
    // Standalone markers (TEM, RSTn), the end (EOI) and the start of the scan (SOS): no Exif segment past here.
    // Everything else up to here (APPn 0xE0–0xEF, COM 0xFE, the tables and frames 0xC0–0xDF) carries a length.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xda)) return null;
    const length = be16(jpeg, o + 2);
    if (length < 2 || o + 2 + length > jpeg.length) return null;
    const data = o + 4;
    if (marker === 0xe1 && length >= 2 + EXIF_MAGIC.length + 8 && EXIF_MAGIC.every((m, i) => jpeg[data + i] === m)) {
      return jpeg.subarray(data + EXIF_MAGIC.length, o + 2 + length);
    }
    o += 2 + length;
  }
  return null;
}

/** FocalLengthIn35mmFilm (mm) of a JPEG's bytes, or null: no Exif, no such tag, or "unknown" (0). */
export function exifFocalLength35(jpeg: Uint8Array): number | null {
  const t = exifTiff(jpeg);
  if (!t || t.length < 8) return null;
  const little = t[0] === 0x49 && t[1] === 0x49;
  if (!little && !(t[0] === 0x4d && t[1] === 0x4d)) return null;
  const view = new DataView(t.buffer, t.byteOffset, t.byteLength);
  // A read past the structure's end gives −1 instead of throwing.
  const u16 = (o: number) => (o < 0 || o + 2 > t.length ? -1 : view.getUint16(o, little));
  const u32 = (o: number) => (o < 0 || o + 4 > t.length ? -1 : view.getUint32(o, little));
  if (u16(2) !== 42) return null;
  /**
   * One IFD at `at`: the tag's value if it holds it (SHORT or LONG), and the offset of its Exif sub-IFD. A count over
   * 256 entries or an entry past the segment is a corrupt structure, which ends the read.
   */
  const readIfd = (at: number): { focal: number | null; exifIfd: number | null } | null => {
    const count = u16(at);
    if (count < 0 || count > 256) return null;
    let focal: number | null = null;
    let exifIfd: number | null = null;
    for (let e = 0; e < count; e++) {
      const p = at + 2 + 12 * e;
      if (p + 12 > t.length) return null;
      const tag = u16(p);
      const type = u16(p + 2);
      const n = u32(p + 4);
      if (tag === TAG_FOCAL_35MM && n >= 1 && (type === 3 || type === 4)) focal = type === 3 ? u16(p + 8) : u32(p + 8);
      if (tag === TAG_EXIF_IFD && type === 4) exifIfd = u32(p + 8);
    }
    return { focal, exifIfd };
  };
  const ifd0 = readIfd(u32(4));
  if (!ifd0) return null;
  // The usual place is the Exif sub-IFD; an offset of 0 or one outside the structure has nothing.
  const sub = ifd0.exifIfd !== null && ifd0.exifIfd >= 8 && ifd0.exifIfd < t.length ? readIfd(ifd0.exifIfd) : null;
  const focal = ifd0.focal ?? sub?.focal ?? null;
  return focal !== null && focal > 0 && focal <= 100000 ? focal : null;
}

/** The horizontal field of view (degrees) of a 35 mm-frame photo whose 35 mm-equivalent focal length is `focalMm`: the frame is 36 mm wide. */
export function hFovDeg35(focalMm: number): number {
  return (2 * Math.atan(18 / focalMm) * 180) / Math.PI;
}
