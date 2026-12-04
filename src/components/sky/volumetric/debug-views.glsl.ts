/**
 * The GLSL mains of debug-views.ts's T15 views (assembled with the lab's header and modules by DebugContext.program,
 * so density.glsl.ts's functions are available). Kept in a .glsl.ts so the copy scan reads them as shader source.
 */

/**
 * The plane stands across the camera's view azimuth turned `xsaz` degrees to the right (default 0), `xsd` km in front
 * of the camera (default 8), its horizontal axis to the right. One device pixel is `xsm` metres (default 5) on both axes; the bottom row is at `xsalt` km
 * (default 1.2). Ticks on the left edge mark every 100 m of altitude (500 m longer). `xsmode`:
 * - 0: density, grey = 1 − e^(−σ × 20 m), at full detail (the footprint is one pixel of the plane);
 * - 1: the density's vertical derivative (red rising, green falling): a crease in the field, such as a trilinear
 *   facet, is a horizontal line;
 * - 2: density at the footprint the camera's march uses at that distance (its mips and detail fade).
 */
export const XSECTION_MAIN = /* glsl */ `
uniform vec4 uXs;
uniform float uXsAz;
void main() {
  vec2 f0 = length(uCamForward.xz) > 1e-6 ? normalize(uCamForward.xz) : vec2(0.0, 1.0);
  // Turned by uXsAz radians clockwise seen from above (toward the right of the view).
  vec2 fwd = f0 * cos(uXsAz) + vec2(f0.y, -f0.x) * sin(uXsAz);
  vec2 right = vec2(fwd.y, -fwd.x);
  float km = uXs.y * 0.001;
  vec2 xz = uCamPos.xz + fwd * uXs.x + right * (gl_FragCoord.x - 0.5 * uResolution.x) * km;
  float alt = uXs.z + gl_FragCoord.y * km;
  // The point at that altitude over the curved ground (density measures altitude from the planet's centre).
  float y = sqrt((VOL_EARTH_R + alt) * (VOL_EARTH_R + alt) - dot(xz, xz)) - VOL_EARTH_R;
  vec3 p = vec3(xz.x, y, xz.y);
  int mode = int(uXs.w + 0.5);
  float foot = mode == 2 ? densityFootprint(p) : km;
  float d = densityAt(p, 0.0, foot);
  vec3 col;
  if (mode == 1) {
    float g = (densityAt(p + vec3(0.0, km, 0.0), 0.0, foot) - d) / km;
    col = vec3(clamp(g / 4000.0, 0.0, 1.0), clamp(-g / 4000.0, 0.0, 1.0), 0.0) + 0.15 * step(1e-4, d);
  } else {
    col = vec3(1.0 - exp(-d * 0.02));
  }
  float a = alt + 1e-4;
  float len = mod(a, 0.5) < km ? 24.0 : 10.0;
  col = mix(col, vec3(0.9, 0.3, 0.2), step(mod(a, 0.1), km) * step(gl_FragCoord.x, len));
  outColor = vec4(col, 1.0);
}
`;

/**
 * ?debug=zenith (T15): the cloud layer seen from below, orthographically, over a square `zk` km on a side (default 40,
 * one weather-map tile, so the clustering averages out) centred under the camera, east to the right and north up.
 * Each pixel is the transmittance of the vertical column through the layer (25 m steps at full detail): white is
 * clear sky, black an opaque cloud. The covered-sky fraction is the share of pixels darker than 0.5 (T < 0.5).
 * Outside the square: dark red, so a probe can tell the map from the margin.
 */
export const ZENITH_MAIN = /* glsl */ `
uniform float uZk;
void main() {
  float side = min(uResolution.x, uResolution.y);
  vec2 o = 0.5 * (uResolution - side);
  vec2 f = (gl_FragCoord.xy - o) / side;
  if (any(lessThan(f, vec2(0.0))) || any(greaterThan(f, vec2(1.0)))) {
    outColor = vec4(0.3, 0.0, 0.0, 1.0);
    return;
  }
  vec2 xz = uCamPos.xz + (f - 0.5) * uZk;
  float tau = 0.0;
  for (int i = 0; i < 400; i++) {
    float alt = VOL_CLOUD_BASE - 0.3 + (float(i) + 0.5) * 0.025;
    if (alt > VOL_CB_TOP + 0.3) break;
    float y = sqrt((VOL_EARTH_R + alt) * (VOL_EARTH_R + alt) - dot(xz, xz)) - VOL_EARTH_R;
    tau += densityAt(vec3(xz.x, y, xz.y), 0.0, 0.025) * 0.025;
    if (tau > 10.0) break;
  }
  outColor = vec4(vec3(exp(-tau)), 1.0);
}
`;
