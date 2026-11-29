/**
 * The volumetric camera on the home page (I1, DECISIONS #305, #306). Pure.
 *
 * - The camera faces south (azimuth 180°): the home sky's screen convention (src/lib/sky/model.ts), east on the
 *   left and west on the right, where the stylised arc rises and sets.
 * - Its pitch puts the level ray on `horizon` (a fraction of the viewport height from the top): the same row as the
 *   existing atmosphere's horizon at scroll 0 (SkyRenderer: the viewport bottom with the fixed band, the stage scene's
 *   far hills in scene mode). The celestial layer never scrolls, so the camera doesn't either.
 * - Vertical FOV 60° (the lab's GEOMETRY.FOV_Y): the atmosphere is a screen-space gradient with no projection, so
 *   the only angular scale the home sky has is its discs' size, and at 60° background.glsl's sun and moon are the
 *   particle layer's 16 px / 14 px at 900 px tall and ~13 px / ~12 px at 812 (its phone sizes 13 / 12).
 * - The sun and moon are where the particle layer draws them on the arc, un-projected through this camera into a
 *   direction (`unproject`), so the disc in the background and the light on the clouds match the visible sun. That
 *   direction is not the physical azimuth or elevation: colour, irradiance and the aureole use the real elevation.
 *
 * Mirrors scene.ts's camera basis and common.glsl's viewRay(uv) exactly (forward + ndc.x·t·aspect·right +
 * ndc.y·t·up, ndc = 2·uv − 1 with uv.y up).
 */
import type { Vec3 } from "@/components/sky/volumetric/types";

const RAD = Math.PI / 180;
export const HOME_FOV_Y = 60;
export const HOME_VIEW_AZ = 180;

export type HomeCamera = { azDeg: number; pitchDeg: number; forward: Vec3; right: Vec3; up: Vec3; tanHalfFov: number };

export function dirFromAzEl(azDeg: number, elDeg: number): Vec3 {
  const a = azDeg * RAD;
  const e = elDeg * RAD;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
}

export function azElOf(d: Vec3): { azDeg: number; elDeg: number } {
  const az = Math.atan2(d[0], d[2]) / RAD;
  return { azDeg: (az + 360) % 360, elDeg: Math.asin(Math.max(-1, Math.min(1, d[1]))) / RAD };
}

/** The pitch (degrees) that puts the horizon at `horizon` of the height from the top, for the vertical FOV. */
export function pitchFor(horizon: number, fovY = HOME_FOV_Y): number {
  return Math.atan((2 * horizon - 1) * Math.tan((fovY / 2) * RAD)) / RAD;
}

/** scene.ts's basis for an azimuth and pitch. */
export function homeCamera(horizon: number, fovY = HOME_FOV_Y, azDeg = HOME_VIEW_AZ): HomeCamera {
  const pitch = pitchFor(horizon, fovY);
  const forward = dirFromAzEl(azDeg, pitch);
  const right: Vec3 = [Math.cos(azDeg * RAD), 0, -Math.sin(azDeg * RAD)];
  const up: Vec3 = [
    forward[1] * right[2] - forward[2] * right[1],
    forward[2] * right[0] - forward[0] * right[2],
    forward[0] * right[1] - forward[1] * right[0],
  ];
  return { azDeg, pitchDeg: pitch, forward, right, up, tanHalfFov: Math.tan((fovY / 2) * RAD) };
}

const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** The view ray through a screen point (fractions of the viewport, y down from the top), as viewRay draws it. */
export function unproject(x: number, y: number, cam: HomeCamera, aspect: number): Vec3 {
  const nx = 2 * x - 1;
  const ny = 1 - 2 * y;
  const t = cam.tanHalfFov;
  return norm([0, 1, 2].map((i) => cam.forward[i]! + nx * t * aspect * cam.right[i]! + ny * t * cam.up[i]!) as Vec3);
}

/** Where a direction lands on screen (fractions, y down), or null behind the camera. The inverse of unproject. */
export function project(d: Vec3, cam: HomeCamera, aspect: number): { x: number; y: number } | null {
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const f = dot(d, cam.forward);
  if (f <= 1e-6) return null;
  const nx = dot(d, cam.right) / f / (cam.tanHalfFov * aspect);
  const ny = dot(d, cam.up) / f / cam.tanHalfFov;
  return { x: (nx + 1) / 2, y: (1 - ny) / 2 };
}
