# Photo references

Photos of real Sylhet skies that the volumetric lab is compared against. `pnpm lab:refs` measures them with the same
numbers `pnpm lab:shots` gives a lab render, so the two can be put side by side.

**The photos are not committed.** Everything in this folder that is a `.jpg` or `.jpeg` is ignored by git: they are the
owner's, and the folder travels as this README and an empty `refs.json`.

## What to shoot

**Camera.** A phone, main camera at **1×** (not the 0.5× ultra-wide, not a telephoto). **HDR off** (it flattens the
clouds' dark bases, which is one of the things being compared). **Exposure locked on a bright cloud**: tap a bright
cloud, then hold until the lock badge shows, and don't change it between shots of the same state. **JPEG, not HEIC**
(iPhone: Settings → Camera → Formats → Most Compatible; for a photo already in HEIC,
`sips -s format jpeg -s formatOptions 95 in.heic --out out.jpg`). Landscape, uncropped, unfiltered, no screenshots.

**Framing.** Facing **south**, phone level (no tilt), the **horizon about 80% of the way down the frame**, and an open
horizon: rooftops, trees and hills that rise above it are read as cloud. Two or three photos per state is enough.

| State | When | What's in frame |
| --- | --- | --- |
| **A** | about **11:00** | Fair-weather cumulus: scattered, puffy, blue sky between |
| **A-away** (optional) | about 11:00 | The same kind of sky, facing north (180° from the sun) |
| **B** | about **16:45** | The **low sun in frame**, a few degrees above the horizon, ideally behind a cloud's edge |
| **C** | midday | Overcast |

Times are Asia/Dhaka, as in the lab. Shoot A and B on the same day if you can.

**Stock photos are fine** when their licence allows reuse (Unsplash, Pexels, Wikimedia Commons and the like). Keep a
note of the source and licence with the file. Stock files are often stripped or cropped: give `hFovDeg` and only use
ones that are uncropped.

## refs.json

One line per photo:

```json
[
  { "file": "a-1100.jpg", "state": "A", "horizonRow": 2419 },
  { "file": "b-1645.jpg", "state": "B", "sunPx": [2016, 2250], "horizonRow": 2400 },
  { "file": "c-overcast.jpg", "state": "C", "horizonRow": 2400, "hFovDeg": 69.4 }
]
```

| Field | Meaning |
| --- | --- |
| `file` | The file name, in this folder |
| `state` | `A`, `A-away`, `B` or `C` |
| `sunPx` | The sun's centre as `[x, y]`, whenever the sun is in frame (it always is for B). For A and C the midday sun is about 40° up, which is right at the top edge of a frame whose horizon is 80% down: give it when the photo has the sun, leave it out when it doesn't (that photo just gives no `sunRatio`) |
| `horizonRow` | The row of the horizon, where the land meets the sky |
| `hFovDeg` | The horizontal field of view in degrees. Only needed when the file has no `FocalLengthIn35mmFilm` in its EXIF |

`sunPx` and `horizonRow` are in the photo's **own pixels**, x from the left and y from the top, as the photo displays.
To read them off, put the photo in this folder and run:

    pnpm lab:refs --grid <photo>

It writes `.shots/volumetric-lab/refs/grid-<photo>.png`: the photo under a grid, a yellow line every 200 px and a white
labelled one every 1000 px. `x` is the sun's column, `y` its row; `horizonRow` is the white or yellow line the horizon
sits on. Within about 50 px is close enough. (For a 4032×3024 phone photo with its horizon 80% down, that is about
2419.)

Without a field of view the script can still measure `baseTop` and `lumSpread`, but it skips `sunRatio` and
`horizonCalm`: they are drawn in degrees.

## What the script does with a photo

1. Reads `FocalLengthIn35mmFilm` from the JPEG's EXIF and takes the field of view as 2·atan(18 / f) across the photo's
   long side (about 69° for a phone's 26 mm). It falls back to `hFovDeg`.
2. Shrinks the photo to the lab's scale, 33.7 px per degree, which is the lab's 1440×900 frame at DPR 2. That is what
   makes a px-based number mean the same on both. Photos over 16 megapixels are first reduced by the browser by a whole
   factor.
3. Measures the sky above `horizonRow`: `edgeWidth`, `bodyStd`, `sunRatio`, `baseTop`, `lumSpread` and `horizonCalm`.
   The definitions are in `BRIEF.md`, "Tools".

It writes `.shots/volumetric-lab/refs/metrics.json` and prints the median and range of each metric per state. Compare
them with the `frames[]` entries of a `lab:shots` run's `metrics.json`, which carry the same names.

The four ratios use linear luminance, so a brighter or darker exposure doesn't move them. `edgeWidth` and `bodyStd`
do depend on exposure: that is what the exposure lock is for.

The sky rule that separates cloud from sky (`baseTop`, `lumSpread`) holds by day only: `B`'s dusk sky is neither blue
nor grey, so those two are left out for it.

## Masked lab shots are an approximation

`pnpm lab:shots` also saves each lab shot as `<name>-masked.png`, with the home page's landscape silhouette over the
foot of the sky. It is the first-paint fallback's band (`SkyFallbackBand`), filled with `--ink`, laid out by the site's
own CSS at the height the home page gives it (18vh from 808 px wide, 14svh below that, clamped to 110–200 px), with its
foot on the lab's horizon line.

It shows what the home page leaves visible, up to that being an approximation:

- The home page pins the band to the **bottom of the viewport**, not to a horizon at 82% of the height. The lab's frame
  and a real home page frame are different pictures; the mask only says how much sky the band takes.
- The band shows its first-paint stand-in, not the canvas the renderer draws a moment later (the same shapes, without
  the night lights, the plane, the glow or the parallax).
- **Phones are the least accurate.** Below 1100 px the home page doesn't draw this band at all: it draws a postcard
  stage with only the tea hills and Keane Bridge in a 200 px scene. The 375×812 masked shots show the band's first
  330 units at 14svh instead, which is a stand-in for a stand-in.
- The lab's own ground below the horizon stays as the lab draws it.

Use the masked shots to judge the strip of sky the home page actually shows above the hills; don't read the phone ones
as the home page.
