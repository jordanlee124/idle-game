// The map's GPU layer (PixiJS, WebGL). The map is still drawn by tribe-map.js into a 2D canvas; this layer
// takes that picture each frame and finishes it on the graphics card: night lit by real firelight (the light
// falls on the ground and the houses rather than a glow laid over them), moving water with glints of sun,
// the shadows of clouds drifting over the land, golden-hour warmth and a light colour grade.
// Labels, clouds over unknown land and weather are drawn above this, in a second 2D canvas, so they stay crisp.
// If WebGL is missing or anything fails, the map falls back to the plain 2D picture.
const MapGL = (() => {
  let app = null, mesh = null, shader = null, worldTex = null, lightTex = null, waterTex = null, waterCanvas = null, shoreTex = null, shoreCanvas = null;
  let ok = false, failed = false;

  const vertex = `#version 300 es
in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main() {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vUV = aUV;
}`;

  const groundFrag = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uTexture; // the 2D map picture
uniform sampler2D uWater;   // one texel a tile: r 1 on water, g fish left (1 full), b how open the water is round about
uniform sampler2D uShore;   // four texels a tile: r the distance from the shore (tiles, +3 .. -3, water positive)
uniform sampler2D uLand;    // one texel a tile: r the lie of the land (hills), g grass or crops, b crops
uniform sampler2D uMat;     // one texel a tile: how much of the ground is r grass, g bare earth, b sand
uniform sampler2D uDetail;  // tiling close-up relief, four tiles a repeat: r grass blades, g earth clods, b sand grain
uniform sampler2D uSnowD;   // tiling snow, five tiles a repeat: r soft drifts, g sparkle
uniform vec4 uSun;   // where the light comes from (x, y), how high the sun is, how strong the shading
uniform sampler2D uLight;   // firelight and lit doorways, a quarter of the screen's size
uniform vec4 uCam;   // camera x, y (tiles), pixels a tile, time (s)
uniform vec4 uView;  // view width, height (css px), world width, height (tiles)
uniform vec4 uMood;  // dark (0 day .. 1 night), golden-hour warmth, cloud shadow strength, water motion
uniform vec4 uMood2; // vignette, night ambient (how dark the unlit land gets), glint strength, winter
uniform vec4 uMoon;  // where the moonlight comes from (x, y), its strength (0 by day), the strength of the glow (bloom)

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
  for (int k = 0; k < 5; k++) { v += a * noise(p); p = r * p * 2.03 + 11.7; a *= 0.5; }
  return v;
}

float wave(vec2 p, float t) {
  return noise(p + vec2(t * 0.30, t * 0.15)) * 0.6 + noise(p * 2.3 - vec2(t * 0.21, -t * 0.34)) * 0.3 + noise(p * 5.1 + vec2(-t * 0.5, t * 0.4)) * 0.1;
}
float gEmit = 0.0; // light given off (not lit): moon glints
vec3 waterAt(vec2 world, float s, float t, float day) {
  vec2 wuv = world / uView.zw;
  float sd = texture(uShore, wuv).r * 6.0 - 3.0;
  vec3 wf = texture(uWater, wuv).rgb;
  float fish = wf.g, open = wf.b;
  // turquoise shallows by the shore, deep blue further out; fished-out water is greyer
  float d = clamp(0.12 + max(sd, 0.0) / 2.6, 0.0, 1.0), depth = d * (2.0 - d);
  vec3 c = mix(vec3(0.306, 0.588, 0.612), vec3(0.11, 0.29, 0.44), depth);
  float avg = (c.r + c.g + c.b) / 3.0;
  c = mix(c, vec3(avg, avg, avg + 0.02), (1.0 - fish) * 0.45);
  // the surface: moving swells, lit from the top left like the rest of the map
  // (the swells keep to a dozen pixels or more across when far out, so open sea doesn't turn to grain)
  vec2 p = world * clamp(s / 12.0, 0.2, 0.9);
  float e = 0.2;
  float hx = wave(p - vec2(e, 0.0), t) - wave(p + vec2(e, 0.0), t);
  float hy = wave(p - vec2(0.0, e), t) - wave(p + vec2(0.0, e), t);
  vec3 n = normalize(vec3(hx, hy, e * 2.4));
  vec3 L = normalize(vec3(-0.5, -0.6, 0.62));
  c *= 1.0 + (max(dot(n, L), 0.0) - 0.64) * 0.22 * clamp((s - 2.0) / 8.0, 0.35, 1.0);
  float spec = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 140.0);
  c += vec3(1.0, 0.97, 0.88) * spec * 0.3 * uMood2.z * (0.25 + 0.75 * day) * clamp((s - 2.0) / 5.0, 0.0, 1.0);
  // by night the moon glints on the open water, high and cool (kept bright through the dark by the post pass)
  if (uMoon.z > 0.0) {
    vec3 Lm = normalize(vec3(uMoon.xy, 0.55));
    float ms = pow(max(dot(n, normalize(Lm + vec3(0.0, 0.0, 1.0))), 0.0), 120.0);
    float sparkle = smoothstep(0.2, 0.85, noise(world * 3.0 + t * 0.7));
    // (most on the moon's side of the view, a path of light; few when far out, where they'd be a scatter of dots)
    vec2 dv = (world - uCam.xy) * s / uView.y;
    float path = 0.3 + 0.7 * smoothstep(-0.4, 0.7, dot(dv, normalize(uMoon.xy)));
    gEmit += ms * sparkle * path * uMoon.z * smoothstep(0.15, 0.6, open) * clamp((s - 6.0) / 14.0, 0.0, 1.0) * (1.0 - uMood2.w * 0.6);
  }
  // sunlight dancing on the bottom in the shallows
  float sh = 1.0 - smoothstep(0.0, 1.1, sd);
  float ca = abs(noise(world * 2.4 + t * 0.35) - noise(world * 3.1 - t * 0.28));
  c += vec3(0.03, 0.04, 0.03) * smoothstep(0.08, 0.0, ca) * sh * day * clamp((s - 5.0) / 6.0, 0.0, 1.0);
  // foam: a broken line along the shore, and on open coasts the swells breaking as they come in
  float brk = noise(world * 1.7 + vec2(t * 0.3, 0.0));
  float edge = smoothstep(0.16, 0.02, sd - (brk - 0.5) * 0.08);
  float swell = sin(sd * 8.0 - t * 1.5 + noise(world * 0.5) * 6.0);
  float band = smoothstep(0.8, 0.97, swell) * smoothstep(1.1, 0.2, sd) * smoothstep(0.35, 0.6, brk) * smoothstep(0.5, 0.7, open);
  float foam = max(edge * 0.7, band * 0.35 * clamp((s - 4.0) / 6.0, 0.0, 1.0));
  c = mix(c, vec3(0.84, 0.91, 0.92), foam);
  // a slow sheen across open water
  c *= 1.0 + (fbm(world * 0.15 + vec2(t * 0.02, 0.0)) - 0.5) * 0.12;
  // winter: open water dark and still
  c *= 1.0 - uMood2.w * 0.25;
  return c;
}

void main() {
  vec2 px = vUV * uView.xy;
  float s = uCam.z, t = uCam.w;
  vec2 world = uCam.xy + (px - uView.xy * 0.5) / s;
  float day = 1.0 - uMood.x;
  // the 2D ground leaves the water clear; the water itself is drawn here, under it
  vec4 base = texture(uTexture, vUV);
  vec3 col = base.rgb;
  if (base.a > 0.0 && uSun.w > 0.0) {
    // the lie of the land: slopes toward the sun lit, slopes away in shade (it moves with the sun through the day)
    vec2 wuv = world / uView.zw, e = 0.8 / uView.zw;
    vec4 land = texture(uLand, wuv);
    float hl = texture(uLand, wuv - vec2(e.x, 0.0)).r, hr = texture(uLand, wuv + vec2(e.x, 0.0)).r;
    float hu = texture(uLand, wuv - vec2(0.0, e.y)).r, hd = texture(uLand, wuv + vec2(0.0, e.y)).r;
    vec3 n = normalize(vec3((hl - hr) * 1.5, (hu - hd) * 1.5, 1.0));
    vec3 L = normalize(vec3(uSun.x, uSun.y, 0.35 + uSun.z));
    float shade = dot(n, L) / L.z;
    col *= mix(1.0, clamp(shade, 0.8, 1.14), uSun.w * 0.8);
    // wind running over the grass and the crops in gusts, and a finer stir in the stalks
    float g = land.g * clamp((s - 4.0) / 6.0, 0.0, 1.0);
    if (g > 0.0) {
      vec2 wdir = vec2(1.0, 0.35);
      float gust = fbm(world * 0.07 - wdir * t * 0.12);
      float stir = noise(world * 1.6 - wdir * t * 1.3);
      col *= 1.0 + ((gust - 0.5) * 0.16 + (stir - 0.5) * 0.05 * (1.0 + land.b)) * g * uMood2.z;
    }
  }
  // up close, the ground itself: grass blades, clods and pebbles in bare earth, grain in the sand, drifted snow.
  // Only the brightness is touched (the colour of the season, the soil and the wear stays the 2D map's), and the
  // relief is lit by the same sun as the hills and the trees' shadows. Fixed to the world, so it never swims.
  float zf = smoothstep(10.0, 25.0, s);
  if (base.a > 0.0 && zf > 0.0) {
    vec2 wuv = world / uView.zw;
    vec3 m = texture(uMat, wuv).rgb;
    float snow = clamp(uMood2.w * 1.1, 0.0, 1.0);
    vec3 w = m * vec3(1.15, 1.0, 0.7) / max(m.r + m.g + m.b, 1.0) * (1.0 - snow * 0.85);
    // patchy, so the repeat doesn't show: the relief comes and goes a little over a few tiles
    w *= 0.75 + 0.5 * noise(world * 0.31 + 5.3);
    vec2 duv = world * 0.25, ex = vec2(1.0 / 256.0, 0.0), ey = vec2(0.0, 1.0 / 256.0);
    vec3 d0 = texture(uDetail, duv).rgb - 0.5;
    vec3 gx = texture(uDetail, duv + ex).rgb - texture(uDetail, duv - ex).rgb;
    vec3 gy = texture(uDetail, duv + ey).rgb - texture(uDetail, duv - ey).rgb;
    // a second, turned and larger copy under it, for the tone only
    vec3 d1 = texture(uDetail, mat2(0.8, -0.6, 0.6, 0.8) * world * 0.13 + 0.37).rgb - 0.5;
    float hgt = dot(w, d0 * 0.75 + d1 * 0.35);
    vec3 wl = w * vec3(0.55, 1.0, 0.8); // blades show more by their tone than their relief
    vec2 grad = vec2(dot(wl, gx), dot(wl, gy));
    // snow: soft drifts, lit the same way
    vec2 suv = world * 0.2, sx = vec2(1.5 / 256.0, 0.0), sy = vec2(0.0, 1.5 / 256.0);
    vec2 sn = texture(uSnowD, suv).rg;
    if (snow > 0.0) {
      hgt += (sn.r - 0.5) * 0.35 * snow;
      grad += vec2(texture(uSnowD, suv + sx).r - texture(uSnowD, suv - sx).r, texture(uSnowD, suv + sy).r - texture(uSnowD, suv - sy).r) * 0.5 * snow;
    }
    vec3 L = normalize(vec3(uSun.x, uSun.y, 0.35 + uSun.z));
    float lit = clamp(-(grad.x * L.x + grad.y * L.y) * 3.2 / L.z, -0.6, 0.6);
    col *= 1.0 + (hgt * 0.42 + lit * 0.32 * uSun.w) * zf;
    // the snow glitters here and there in the sun
    if (snow > 0.0) {
      float tw = smoothstep(0.45, 0.8, noise(world * 3.7 + vec2(t * 0.5, -t * 0.3)));
      col += vec3(0.95, 0.97, 1.0) * sn.g * tw * snow * day * 0.45 * zf;
    }
  }
  if (base.a < 0.999 && uMood.w > 0.0) col += waterAt(world, s, t, day) * (1.0 - base.a);
  // alpha carries the light the scene gives off (1 none): whatever is drawn over it covers it again
  finalColor = vec4(col, 1.0 - clamp(gEmit * (1.0 - base.a), 0.0, 0.9));
}`;

  const postHead = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uTexture; // the 2D map picture
uniform sampler2D uWater;   // one texel a tile: r 1 on water, g fish left (1 full), b how open the water is round about
uniform sampler2D uShore;   // four texels a tile: r the distance from the shore (tiles, +3 .. -3, water positive)
uniform sampler2D uLand;    // one texel a tile: r the lie of the land (hills), g grass or crops, b crops
uniform vec4 uSun;   // where the light comes from (x, y), how high the sun is, how strong the shading
uniform sampler2D uLight;   // firelight and lit doorways, a quarter of the screen's size
uniform vec4 uCam;   // camera x, y (tiles), pixels a tile, time (s)
uniform vec4 uView;  // view width, height (css px), world width, height (tiles)
uniform vec4 uMood;  // dark (0 day .. 1 night), golden-hour warmth, cloud shadow strength, water motion
uniform vec4 uMood2; // vignette, night ambient (how dark the unlit land gets), glint strength, winter
uniform vec4 uWeather; // rain (0..1), falling snow (0..1)
uniform vec4 uMoon;  // where the moonlight comes from (x, y), its strength (0 by day), the strength of the glow (bloom)

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
  for (int k = 0; k < 5; k++) { v += a * noise(p); p = r * p * 2.03 + 11.7; a *= 0.5; }
  return v;
}

float wave(vec2 p, float t) {
  return noise(p + vec2(t * 0.30, t * 0.15)) * 0.6 + noise(p * 2.3 - vec2(t * 0.21, -t * 0.34)) * 0.3 + noise(p * 5.1 + vec2(-t * 0.5, t * 0.4)) * 0.1;
}
vec3 waterAt(vec2 world, float s, float t, float day) {
  vec2 wuv = world / uView.zw;
  float sd = texture(uShore, wuv).r * 6.0 - 3.0;
  vec3 wf = texture(uWater, wuv).rgb;
  float fish = wf.g, open = wf.b;
  // turquoise shallows by the shore, deep blue further out; fished-out water is greyer
  float d = clamp(0.12 + max(sd, 0.0) / 2.6, 0.0, 1.0), depth = d * (2.0 - d);
  vec3 c = mix(vec3(0.306, 0.588, 0.612), vec3(0.11, 0.29, 0.44), depth);
  float avg = (c.r + c.g + c.b) / 3.0;
  c = mix(c, vec3(avg, avg, avg + 0.02), (1.0 - fish) * 0.45);
  // the surface: moving swells, lit from the top left like the rest of the map
  // (the swells keep to a dozen pixels or more across when far out, so open sea doesn't turn to grain)
  vec2 p = world * clamp(s / 12.0, 0.2, 0.9);
  float e = 0.2;
  float hx = wave(p - vec2(e, 0.0), t) - wave(p + vec2(e, 0.0), t);
  float hy = wave(p - vec2(0.0, e), t) - wave(p + vec2(0.0, e), t);
  vec3 n = normalize(vec3(hx, hy, e * 2.4));
  vec3 L = normalize(vec3(-0.5, -0.6, 0.62));
  c *= 1.0 + (max(dot(n, L), 0.0) - 0.64) * 0.22 * clamp((s - 2.0) / 8.0, 0.35, 1.0);
  float spec = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 140.0);
  c += vec3(1.0, 0.97, 0.88) * spec * 0.3 * uMood2.z * (0.25 + 0.75 * day) * clamp((s - 2.0) / 5.0, 0.0, 1.0);
  // sunlight dancing on the bottom in the shallows
  float sh = 1.0 - smoothstep(0.0, 1.1, sd);
  float ca = abs(noise(world * 2.4 + t * 0.35) - noise(world * 3.1 - t * 0.28));
  c += vec3(0.03, 0.04, 0.03) * smoothstep(0.08, 0.0, ca) * sh * day * clamp((s - 5.0) / 6.0, 0.0, 1.0);
  // foam: a broken line along the shore, and on open coasts the swells breaking as they come in
  float brk = noise(world * 1.7 + vec2(t * 0.3, 0.0));
  float edge = smoothstep(0.16, 0.02, sd - (brk - 0.5) * 0.08);
  float swell = sin(sd * 8.0 - t * 1.5 + noise(world * 0.5) * 6.0);
  float band = smoothstep(0.8, 0.97, swell) * smoothstep(1.1, 0.2, sd) * smoothstep(0.35, 0.6, brk) * smoothstep(0.5, 0.7, open);
  float foam = max(edge * 0.7, band * 0.35 * clamp((s - 4.0) / 6.0, 0.0, 1.0));
  c = mix(c, vec3(0.84, 0.91, 0.92), foam);
  // a slow sheen across open water
  c *= 1.0 + (fbm(world * 0.15 + vec2(t * 0.02, 0.0)) - 0.5) * 0.12;
  // winter: open water dark and still
  c *= 1.0 - uMood2.w * 0.25;
  return c;
}

// the scene lit: the shadows of clouds, the low sun's colour across the sky, the night with its moon and firelight.
// sc is the scene (alpha: 1 less the light it gives off, such as the moon's glints on water)
vec3 litScene(vec4 sc, vec2 uv, float clouds) {
  vec2 px = uv * uView.xy;
  float s = uCam.z, t = uCam.w;
  vec2 world = uCam.xy + (px - uView.xy * 0.5) / s;
  float dark = uMood.x;
  float day = 1.0 - dark;
  vec3 col = sc.rgb;
  vec2 d = (uv - 0.5) * vec2(uView.x / uView.y, 1.0);

  // the shadows of clouds drifting over the land and sea, by day
  if (clouds > 0.0 && uMood.z > 0.0) {
    float c = fbm(world * 0.028 + vec2(t * 0.010, t * 0.004));
    float sh = smoothstep(0.5, 0.7, c) * uMood.z * day;
    col *= 1.0 - 0.2 * sh;
  }

  // golden hour: warm light raking across at dawn and dusk, warmest on the sun's side of the sky and cooler away
  // from it, with the shadows a little lifted (softer contrast in the low light)
  float w = uMood.y;
  if (w > 0.0) {
    float toward = smoothstep(-0.75, 0.75, dot(d, uSun.xy));
    col = mix(col, col * vec3(1.16, 0.98, 0.78), w * (0.3 + 0.55 * toward));
    col = mix(col, col * vec3(0.93, 0.95, 1.05), w * 0.3 * (1.0 - toward));
    col += vec3(0.15, 0.07, 0.015) * w * toward * toward * 0.25;
    col = mix(col, col * 0.95 + vec3(0.04, 0.03, 0.02), w * 0.4);
  }

  // night: the land falls to a cool, dim blue under the moon, which shows the lie of the land from its side of the
  // sky; firelight and doorways light what is near them in their own colour
  if (dark > 0.0) {
    vec3 L = texture(uLight, uv).rgb;
    float moon = 1.0;
    if (uMoon.z > 0.0) {
      vec2 wuv = world / uView.zw, e = 1.5 / uView.zw; // a wide step: the lie of the land, not every bump
      float hl = texture(uLand, wuv - vec2(e.x, 0.0)).r, hr = texture(uLand, wuv + vec2(e.x, 0.0)).r;
      float hu = texture(uLand, wuv - vec2(0.0, e.y)).r, hd = texture(uLand, wuv + vec2(0.0, e.y)).r;
      vec3 n = normalize(vec3((hl - hr) * 1.6, (hu - hd) * 1.6, 1.0));
      vec3 Lm = normalize(vec3(uMoon.xy, 0.5));
      moon = mix(1.0, clamp(dot(n, Lm) / Lm.z, 0.92, 1.08), uMoon.z) * (1.0 + dot(d, uMoon.xy) * 0.16 * uMoon.z);
      // what the fire doesn't reach loses some of its colour in the moonlight
      float unlit = 1.0 - clamp(dot(L, vec3(0.33)) * 3.0, 0.0, 1.0);
      float g = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, g * vec3(0.92, 1.0, 1.12), 0.3 * dark * unlit * uMoon.z);
    }
    vec3 amb = mix(vec3(1.0), vec3(0.17, 0.21, 0.38) * uMood2.y * (1.0 + 0.2 * uMoon.z) * moon, dark);
    vec3 lit = col * (amb + L * dark * 1.35) + L * L * dark * 0.06;
    // roll off the brightest firelit parts instead of burning them out
    col = lit / (1.0 + max(lit - 0.75, 0.0) * 1.2);
  }
  // light the scene gives off itself
  col += vec3(0.78, 0.86, 1.0) * (1.0 - sc.a) * 0.8;
  return col;
}
`;

  const postFrag = postHead + `
uniform sampler2D uBloom;  // the glow, a quarter of the screen's size
uniform sampler2D uBloom2; // and wider, an eighth
void main() {
  // the whole scene (ground and water, tree shadows and crowns, everything built), lit and graded here
  vec3 col = litScene(texture(uTexture, vUV), vUV, 1.0);

  // the glow of bright light in the air about it: fires and lit doors by night, glints and the low sun by day
  vec3 b = texture(uBloom, vUV).rgb + texture(uBloom2, vUV).rgb * 0.8;
  col += b * uMoon.w * (1.0 - min(col, 1.0) * 0.6);

  float day = 1.0 - uMood.x;
  // under rain the light goes grey and cool; in falling snow a pale haze lies over the land
  if (uWeather.x > 0.0) {
    float wl = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, wl * vec3(0.86, 0.93, 1.06), 0.3 * uWeather.x) * (1.0 - 0.13 * uWeather.x);
  }
  if (uWeather.y > 0.0) col = mix(col, vec3(0.8, 0.84, 0.92) * (0.35 + 0.65 * day), 0.07 * uWeather.y);

  // a light grade: a touch more colour and depth (a little less contrast in the golden hour)
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, 1.08);
  col = (col - 0.5) * (1.05 - uMood.y * 0.03) + 0.5;
  // vignette
  vec2 d = (vUV - 0.5) * vec2(uView.x / uView.y, 1.0);
  col *= 1.0 - uMood2.x * smoothstep(0.45, 1.05, length(d));

  finalColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

  // the bright parts of the lit scene, a quarter of the screen's size (four taps of the full picture each)
  const brightFrag = postHead + `
void main() {
  vec2 o = 1.0 / uView.xy;
  vec4 sc = (texture(uTexture, vUV + vec2(-o.x, -o.y)) + texture(uTexture, vUV + vec2(o.x, -o.y)) +
             texture(uTexture, vUV + vec2(-o.x, o.y)) + texture(uTexture, vUV + vec2(o.x, o.y))) * 0.25;
  vec3 c = litScene(sc, vUV, 0.0);
  float dark = uMood.x;
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  // a soft knee over the threshold: high by day (and higher on snow) so only real highlights glow, low at night
  float thr = mix(0.8 + 0.15 * uMood2.w, 0.36 + 0.24 * uMood2.w, dark), knee = 0.18;
  float k = clamp(lum - thr + knee, 0.0, 2.0 * knee);
  float f = max(k * k / (4.0 * knee), lum - thr) / max(lum, 1e-4);
  vec3 br = c * f;
  // firelight scatters in the night air a little of itself
  vec3 L = texture(uLight, vUV).rgb;
  br += L * L * dark * 0.22;
  finalColor = vec4(br, 1.0);
}`;

  // a separable Gaussian (nine taps in five), along uDir; when the source is larger, it shrinks as it blurs
  const blurFrag = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uDir; // one step along the blur, in the source's uv
void main() {
  vec3 c = texture(uTexture, vUV).rgb * 0.2270270;
  c += (texture(uTexture, vUV + uDir.xy * 1.3846154).rgb + texture(uTexture, vUV - uDir.xy * 1.3846154).rgb) * 0.3162162;
  c += (texture(uTexture, vUV + uDir.xy * 3.2307692).rgb + texture(uTexture, vUV - uDir.xy * 3.2307692).rgb) * 0.0702703;
  finalColor = vec4(c, 1.0);
}`;


  let landTex = null, landCanvas = null, objTex = null, sceneRT = null, scene = null, groundMesh = null, postMesh = null, groundShader = null, postShader = null, mood = null;
  let bloomRT = [], bloomMesh = [], bloomDir = [], brightMesh = null;
  let maskTex = null;
  let atlasTex = null, cellTex = [], crownPC = null, canopyRT = null, canopyMesh = null, shadowPC = null, objSprite = null, shadeRT = [], shadeMesh = null, shadeBlur = [], trees = [];
  let matTex = null, matCanvas = null, detailTex = null, snowTex = null;

  // the close-up ground's relief, drawn once: small tiling height maps (bright high, dark low), one material a channel.
  // Everything is drawn wrapped round the edges, so the pictures tile without a seam.
  const DN = 256;
  function rng(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }
  // tiling value noise, -1..1, with cells across the picture
  function tnoise(cells, rnd) {
    const lat = new Float32Array(cells * cells).map(() => rnd() * 2 - 1), out = new Float32Array(DN * DN);
    for (let y = 0; y < DN; y++)
      for (let x = 0; x < DN; x++) {
        const fx = (x / DN) * cells, fy = (y / DN) * cells, ix = Math.floor(fx), iy = Math.floor(fy);
        let u = fx - ix, v = fy - iy;
        u = u * u * (3 - 2 * u);
        v = v * v * (3 - 2 * v);
        const a = lat[iy * cells + ix], b = lat[iy * cells + ((ix + 1) % cells)];
        const c = lat[((iy + 1) % cells) * cells + ix], d = lat[((iy + 1) % cells) * cells + ((ix + 1) % cells)];
        out[y * DN + x] = (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
      }
    return out;
  }
  function grayCanvas(base) {
    const c = document.createElement('canvas');
    c.width = c.height = DN;
    const g = c.getContext('2d'), img = g.createImageData(DN, DN);
    for (let i = 0; i < DN * DN; i++) {
      const v = Math.max(0, Math.min(255, 128 + base(i)));
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return g;
  }
  // draw something at (x, y), and again across each edge it crosses
  function wrapped(x, y, r, fn) {
    for (const ox of [-DN, 0, DN])
      for (const oy of [-DN, 0, DN]) if (x + ox > -r && x + ox < DN + r && y + oy > -r && y + oy < DN + r) fn(x + ox, y + oy);
  }
  const grey = (v) => `rgb(${v | 0},${v | 0},${v | 0})`;
  function makeDetail() {
    const rnd = rng(9137);
    // grass: tufts of short blades fanning out from their roots, darker ground showing between, and loose blades
    const n1 = tnoise(8, rnd), n2 = tnoise(24, rnd);
    const gr = grayCanvas((i) => n1[i] * 18 + n2[i] * 8 - 34);
    gr.lineCap = 'round';
    const blade = (x, y, a, l, v, wd) =>
      wrapped(x, y, 12, (px, py) => {
        const bx = px + Math.cos(a) * l, by = py + Math.sin(a) * l;
        gr.strokeStyle = grey(v * 0.72);
        gr.lineWidth = wd * 1.25;
        gr.beginPath();
        gr.moveTo(px, py);
        gr.lineTo((px + bx) / 2, (py + by) / 2);
        gr.stroke();
        gr.strokeStyle = grey(v);
        gr.lineWidth = wd;
        gr.beginPath();
        gr.moveTo((px * 2 + bx) / 3, (py * 2 + by) / 3);
        gr.quadraticCurveTo((px + bx) / 2 + 0.8, (py + by) / 2, bx, by);
        gr.stroke();
      });
    for (let k = 0; k < 760; k++) {
      const x = rnd() * DN, y = rnd() * DN, nb = 4 + ((rnd() * 6) | 0), lean = (rnd() - 0.5) * 0.8, v0 = 150 + rnd() * 50;
      for (let b = 0; b < nb; b++) {
        const a = -Math.PI / 2 + lean + (rnd() - 0.5) * 2.0;
        blade(x + (rnd() - 0.5) * 2, y + (rnd() - 0.5) * 1.5, a, 3.5 + rnd() * 5.5, v0 + rnd() * 50, 0.7 + rnd() * 0.6);
      }
    }
    for (let k = 0; k < 1400; k++) blade(rnd() * DN, rnd() * DN, -Math.PI / 2 + (rnd() - 0.5) * 2.4, 2.5 + rnd() * 4, 135 + rnd() * 70, 0.7 + rnd() * 0.5);
    // bare earth: lumpy clods with dark cracks between, small stones lying on it
    const e1 = tnoise(16, rnd), e2 = tnoise(48, rnd), e3 = tnoise(6, rnd);
    const ea = grayCanvas((i) => e3[i] * 14 + e1[i] * 20 + e2[i] * 12);
    for (let k = 0; k < 520; k++) {
      const x = rnd() * DN, y = rnd() * DN, r = 2 + rnd() * 5, v = 130 + rnd() * 60;
      wrapped(x, y, r + 1, (px, py) => {
        const gd = ea.createRadialGradient(px - r * 0.2, py - r * 0.2, 0, px, py, r);
        gd.addColorStop(0, grey(v));
        gd.addColorStop(1, 'rgba(128,128,128,0)');
        ea.fillStyle = gd;
        ea.fillRect(px - r, py - r, r * 2, r * 2);
      });
    }
    ea.fillStyle = grey(70);
    for (let k = 0; k < 900; k++) wrapped(rnd() * DN, rnd() * DN, 2, (px, py) => ea.fillRect(px, py, 1, 1));
    for (let k = 0; k < 150; k++) {
      const x = rnd() * DN, y = rnd() * DN, r = 0.9 + rnd() * 1.8, v = 205 + rnd() * 50, q = 0.6 + rnd() * 0.4, rot = rnd() * 3;
      wrapped(x, y, r + 1, (px, py) => {
        ea.fillStyle = grey(v);
        ea.beginPath();
        ea.ellipse(px, py, r, r * q, rot, 0, Math.PI * 2);
        ea.fill();
      });
    }
    // sand: a fine grain, faint ripples laid by the wind, a few pebbles
    const s1 = tnoise(8, rnd), s2 = tnoise(4, rnd);
    const sa = grayCanvas((i) => {
      const x = i % DN, y = (i / DN) | 0;
      return (rnd() - 0.5) * 34 + s1[i] * 10 + Math.sin(((y + x * 0.25) / DN) * Math.PI * 2 * 22 + s2[i] * 3) * 8;
    });
    for (let k = 0; k < 40; k++) {
      const x = rnd() * DN, y = rnd() * DN, r = 0.8 + rnd() * 1.3, v = 200 + rnd() * 40;
      wrapped(x, y, r + 1, (px, py) => {
        sa.fillStyle = grey(v);
        sa.beginPath();
        sa.arc(px, py, r, 0, Math.PI * 2);
        sa.fill();
      });
    }
    // snow: soft drifts, and here and there a crystal catching the light
    const w1 = tnoise(4, rnd), w2 = tnoise(10, rnd);
    const sw = grayCanvas((i) => w1[i] * 40 + w2[i] * 16);
    const merge = (chs, fill) => {
      const c = document.createElement('canvas');
      c.width = c.height = DN;
      const g = c.getContext('2d'), img = g.createImageData(DN, DN), src = chs.map((x) => x && x.getImageData(0, 0, DN, DN).data);
      // each relief averages mid grey, so it never makes the ground lighter or darker on the whole
      const mid = src.map((d) => {
        if (!d) return 0;
        let a = 0;
        for (let i = 0; i < DN * DN; i++) a += d[i * 4];
        return 128 - a / (DN * DN);
      });
      for (let i = 0; i < DN * DN; i++) {
        for (let k = 0; k < 3; k++) img.data[i * 4 + k] = src[k] ? src[k][i * 4] + mid[k] : 0;
        img.data[i * 4 + 3] = 255;
      }
      if (fill) fill(img.data);
      g.putImageData(img, 0, 0);
      return c;
    };
    const detail = merge([gr, ea, sa]);
    const snowC = merge([sw, null, null], (d) => {
      for (let k = 0; k < 700; k++) {
        const x = (rnd() * DN) | 0, y = (rnd() * DN) | 0, v = 140 + rnd() * 115;
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) d[(((y + dy) % DN) * DN + ((x + dx) % DN)) * 4 + 1] = v;
      }
    });
    return [detail, snowC];
  }
  // Everything built and alive, from the 2D objects picture, with the sun on it: shadows cast from the height
  // mask (how tall what stands there is) away from the sun, long in the morning and evening and short at noon,
  // falling on the ground and on anything lower; and the edges facing the sun a little lit, those away shaded.
  // the tree crowns, laid over everything standing under them: where something stands beneath (the height mask),
  // the canopy thins so it can still be seen, as if through the leaves
  const canopyFrag = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uTexture; // the crowns (premultiplied)
uniform sampler2D uMask;    // alpha: something stands here
uniform vec4 uView;
void main() {
  vec4 c = texture(uTexture, vUV);
  if (c.a <= 0.0) { finalColor = vec4(0.0); return; }
  vec2 px = vec2(2.5 / uView.x, 0.0), py = vec2(0.0, 2.5 / uView.y);
  float m = texture(uMask, vUV).a * 2.0 + texture(uMask, vUV + px).a + texture(uMask, vUV - px).a + texture(uMask, vUV + py).a + texture(uMask, vUV - py).a;
  float under = smoothstep(0.03, 0.35, m / 6.0);
  float tall = smoothstep(0.53, 0.56, m / 6.0); // over walls, towers and the great halls hardly a leaf is left
  finalColor = c * (1.0 - 0.62 * under) * (1.0 - 0.8 * tall);
}`;
  // Where the sun's shadows fall, worked out once a frame into a picture of its own (shadeRT), then smoothed along
  // and across (shadeBlurFrag), so no edge shows the steps it was found with: red is how deep the shadow is, green
  // how far it fell to get there (of HMAX), blue the height of what it fell on (of HMAX).
  const HMAX = 1.4; // tiles; the same as MASK_H in tribe-map.js
  const shadeFrag = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uMask;    // alpha: height, 1 = HMAX tiles
uniform vec4 uCam;
uniform vec4 uView;
uniform vec4 uShade; // which way shadows fall (tiles across per tile of height), shadow strength, edge light strength
const float HMAX = ${HMAX};
float hAt(vec2 uv) { return textureLod(uMask, uv, 0.0).a * HMAX; }
void main() {
  float here = hAt(vUV);
  vec2 sv = uShade.xy * 1.7;
  sv *= min(1.0, 1.6 / max(length(sv), 1e-4)); // long low-sun shadows capped, so the steps along them stay small
  vec2 px = sv * uCam.z; // pixels the shadow moves for each tile of height
  // in shadow if something along the line towards the sun stands taller than the distance to it allows; the steps
  // lie closest together near at hand, where the edge is sharpest, and there are more of them the closer the view
  float n = clamp(ceil(length(px) * HMAX / 1.5), 16.0, 44.0);
  float sh = 0.0, far = 0.0;
  for (float k = 1.0; k <= n; k += 1.0) {
    float f = k / n, d = f * (0.4 + 0.6 * f) * HMAX;
    float m = hAt(vUV - px * d / uView.xy);
    // the shadow lightens toward its far end
    float v = smoothstep(d - 0.14, d + 0.06, m) * smoothstep(here, here + 0.12, m) * (1.0 - 0.45 * d / HMAX);
    if (v > sh) {
      sh = v;
      far = d / HMAX;
    }
  }
  finalColor = vec4(sh, far, here / HMAX, 1.0);
}`;
  // one direction of the smoothing: a shadow is crisp at the foot of what casts it and softer the farther it falls,
  // and it never runs from the ground onto a roof beside it (only places of about the same height are mixed)
  const shadeBlurFrag = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uCam;
uniform vec4 uView;
uniform vec4 uDir; // across (1, 0) or down (0, 1)
float soft(float far) { return max(1.2, uCam.z * (0.02 + 0.065 * far)); } // pixels
void main() {
  vec4 c = texture(uTexture, vUV);
  float rc = c.r > 0.0 ? soft(c.g) : 0.0, reach = soft(1.0);
  float w = 1.0;
  vec2 sum = c.rg, far = vec2(c.g * c.r, c.r);
  for (float k = 1.0; k <= 6.0; k += 1.0) {
    float off = reach * pow(k / 6.0, 1.5); // closer together near the middle
    float gap = reach * 1.5 * sqrt(k / 6.0) / 6.0; // each stands for the stretch around it
    vec2 o = uDir.xy * off / uView.xy;
    for (float side = -1.0; side <= 1.0; side += 2.0) {
      vec4 t = texture(uTexture, vUV + o * side);
      float r = max(rc, t.r > 0.0 ? soft(t.g) : 0.0);
      if (r <= 0.0) continue;
      float a = exp(-2.0 * off * off / (r * r)) * max(gap, 0.01) * (1.0 - smoothstep(0.02, 0.09, abs(t.b - c.b)));
      sum.r += t.r * a;
      far += vec2(t.g * t.r, t.r) * a;
      w += a;
    }
  }
  finalColor = vec4(sum.r / w, far.y > 0.0 ? far.x / far.y : 0.0, c.b, 1.0);
}`;
  const objFrag = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uTexture; // the objects picture (premultiplied)
uniform sampler2D uMask;    // alpha: height, 1 = HMAX tiles
uniform sampler2D uShadeT;  // red: the shadows, smoothed
uniform vec4 uCam;
uniform vec4 uView;
uniform vec4 uSun;   // towards the sun (x, y), elevation, strength
uniform vec4 uShade; // which way shadows fall (tiles across per tile of height), shadow strength, edge light strength
const float HMAX = ${HMAX};
float hAt(vec2 uv) { return texture(uMask, uv).a * HMAX; }
void main() {
  vec4 o = texture(uTexture, vUV);
  float here = hAt(vUV);
  float sh = uShade.z > 0.01 ? texture(uShadeT, vUV).r * uShade.z : 0.0;
  // edge light: the slope of the mask (blurred over a fifth of a tile) against the sun
  float e = 0.2 * uCam.z;
  vec2 dx = vec2(e / uView.x, 0.0), dy = vec2(0.0, e / uView.y);
  vec2 g = vec2(hAt(vUV + dx) - hAt(vUV - dx), hAt(vUV + dy) - hAt(vUV - dy));
  float lit = 1.0 - clamp(dot(g, uSun.xy) * 1.6, -1.0, 1.0) * uShade.w * step(0.01, here);
  vec3 rgb = o.rgb * lit * (1.0 - sh * 0.5);
  finalColor = vec4(rgb, o.a + sh * 0.5 * (1.0 - o.a));
}`;  // ---- the ground, built on the graphics card (no picture of the whole screen sent each frame) ----
  // The baked terrain (12 px a tile) is held in 1024 px pieces and sent again only where it changes; the close-up
  // squares are sent once each when painted; the season tints of the far map (drought, autumn, bare woods, snow)
  // are laid over the terrain in one pass, the way the 2D map lays them ('color' blend for autumn and bare).
  const seasonFrag = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uTexture; // the terrain, premultiplied
uniform sampler2D uDry;
uniform sampler2D uAutumn;
uniform sampler2D uBare;
uniform sampler2D uSnowO;
uniform vec4 uCam;
uniform vec4 uView;
uniform vec4 uSeason; // how much: drought, autumn, bare woods, snow
float lumOf(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
vec3 clipColor(vec3 c) {
  float l = lumOf(c), n = min(min(c.r, c.g), c.b), x = max(max(c.r, c.g), c.b);
  if (n < 0.0) c = l + (c - l) * l / max(l - n, 1e-5);
  if (x > 1.0) c = l + (c - l) * (1.0 - l) / max(x - l, 1e-5);
  return c;
}
vec3 setLum(vec3 c, float l) { return clipColor(c + (l - lumOf(c))); }
// lay one tint (premultiplied, alpha scaled by amt) over what is there: normal, or the 'color' blend
vec4 lay(vec4 dst, vec4 src, float amt, bool color) {
  float as = src.a * amt;
  if (as <= 0.0) return dst;
  vec3 cs = src.rgb / max(src.a, 1e-5), cb = dst.rgb / max(dst.a, 1e-5);
  vec3 mixed = color ? (1.0 - dst.a) * cs + dst.a * setLum(cs, lumOf(cb)) : cs;
  return vec4(as * mixed + (1.0 - as) * dst.rgb, as + dst.a * (1.0 - as));
}
void main() {
  vec4 c = texture(uTexture, vUV);
  if (dot(uSeason, vec4(1.0)) > 0.0) {
    vec2 world = uCam.xy + (vUV * uView.xy - uView.xy * 0.5) / uCam.z;
    vec2 ouv = world / uView.zw;
    if (ouv.x >= 0.0 && ouv.y >= 0.0 && ouv.x <= 1.0 && ouv.y <= 1.0) {
      c = lay(c, texture(uDry, ouv), uSeason.x, false);
      c = lay(c, texture(uAutumn, ouv), uSeason.y, true);
      c = lay(c, texture(uBare, ouv), uSeason.z, true);
      c = lay(c, texture(uSnowO, ouv), uSeason.w, false);
    }
  }
  finalColor = c;
}`;
  let terrRT = null, groundRT = null, terrBox = null, detailBox = null, seasonMesh = null, seasonU = null, Pref = null;
  let terrSrc = null, terrChunks = [], terrVerSeen = -1, overVerSeen = -1, overTex = {}, gpuGroundOn = false;
  const detailSprites = new Map();
  let detailFrameN = 0;
  const CHUNK = 1024;
  function buildChunks(o) {
    const P = Pref, c = o.terrain;
    for (const ch of terrChunks) {
      ch.sprite.destroy();
      ch.tex.destroy(true);
    }
    terrChunks = [];
    for (let y = 0; y < c.height; y += CHUNK)
      for (let x = 0; x < c.width; x += CHUNK) {
        const cv = document.createElement('canvas');
        cv.width = Math.min(CHUNK, c.width - x);
        cv.height = Math.min(CHUNK, c.height - y);
        cv.getContext('2d').drawImage(c, x, y, cv.width, cv.height, 0, 0, cv.width, cv.height);
        const tex = P.Texture.from(cv), sprite = new P.Sprite(tex);
        sprite.position.set(x / o.tpx, y / o.tpx);
        sprite.width = cv.width / o.tpx;
        sprite.height = cv.height / o.tpx;
        terrBox.addChild(sprite);
        terrChunks.push({ x, y, cv, tex, sprite });
      }
    terrSrc = c;
  }
  function groundOnGPU(o, g) {
    const P = Pref;
    if (g.terrain !== terrSrc || g.terrVer !== terrVerSeen) {
      buildChunks({ terrain: g.terrain, tpx: g.tpx });
      terrVerSeen = g.terrVer;
    } else if (g.dirty && g.dirty.length) {
      // pieces where the land changed: copy them again from the baked terrain and send only those
      for (const [x0, y0, x1, y1] of g.dirty)
        for (const ch of terrChunks) {
          if (x1 < ch.x || y1 < ch.y || x0 >= ch.x + ch.cv.width || y0 >= ch.y + ch.cv.height) continue;
          if (ch.stamp === detailFrameN) continue;
          ch.stamp = detailFrameN;
          const cx = ch.cv.getContext('2d');
          cx.clearRect(0, 0, ch.cv.width, ch.cv.height);
          cx.drawImage(g.terrain, ch.x, ch.y, ch.cv.width, ch.cv.height, 0, 0, ch.cv.width, ch.cv.height);
          ch.tex.source.update();
        }
    }
    if (g.over && g.overVer !== overVerSeen) {
      overVerSeen = g.overVer;
      for (const [k, u] of [['dry', 'uDry'], ['autumn', 'uAutumn'], ['bare', 'uBare'], ['snow', 'uSnowO']]) {
        const cv = g.over[k].c;
        if (!overTex[k] || overTex[k].cv !== cv) {
          if (overTex[k]) overTex[k].tex.destroy(true);
          overTex[k] = { cv, tex: P.Texture.from(cv) };
          seasonMesh.shader.resources[u] = overTex[k].tex.source;
        } else overTex[k].tex.source.update();
      }
    }
    const su = seasonU.uniforms.uSeason, a = g.season || [0, 0, 0, 0];
    for (let k = 0; k < 4; k++) su[k] = g.over ? a[k] : 0;
    seasonU.update();
    // the close-up squares, each sent to the card once when painted
    detailFrameN++;
    for (const [key, cv, ver, x, y, w, hh] of g.detail || []) {
      let e = detailSprites.get(key);
      if (e && e.cv !== cv) {
        e.sprite.destroy();
        e.tex.destroy(true);
        detailSprites.delete(key);
        e = null;
      }
      if (!e) {
        const tex = P.Texture.from(cv);
        e = { cv, tex, sprite: new P.Sprite(tex), ver };
        detailBox.addChild(e.sprite);
        detailSprites.set(key, e);
      } else if (e.ver !== ver) {
        e.ver = ver;
        e.tex.source.update();
      }
      e.seen = detailFrameN;
      e.sprite.visible = true;
      e.sprite.position.set(x, y);
      e.sprite.width = w;
      e.sprite.height = hh;
    }
    for (const [key, e] of detailSprites) {
      if (e.seen === detailFrameN) continue;
      e.sprite.visible = false;
      if (detailFrameN - e.seen > 240) {
        e.sprite.destroy();
        e.tex.destroy(true);
        detailSprites.delete(key);
      }
    }
    const s = o.s, ox = o.W / 2 - o.camX * s, oy = o.H / 2 - o.camY * s;
    terrBox.position.set(ox, oy);
    terrBox.scale.set(s);
    detailBox.position.set(ox, oy);
    detailBox.scale.set(s);
    seasonMesh.scale.set(o.W, o.H);
    app.renderer.render({ container: terrBox, target: terrRT, clear: true });
    app.renderer.render({ container: seasonMesh, target: groundRT, clear: true });
    app.renderer.render({ container: detailBox, target: groundRT, clear: false });
  }
  // the cached pictures of buildings, each sent to the card once (and again only when painted again),
  // stamped as sprites between the kept ground marks and the objects picture into objRT, which the objects pass then shades and lights
  let objRT = null, objCopy = null, picBox = null, underTex = null, underCopy = null, picsOn = false, picFrameN = 0;
  const picTex = new Map(), picPool = [];
  function picsOnGPU(o) {
    const P = Pref;
    picFrameN++;
    const list = o.pics || [];
    let n = 0;
    for (const [cv, ver, x, y, w, h] of list) {
      let e = picTex.get(cv);
      if (!e) {
        e = { tex: new P.Texture({ source: new P.CanvasSource({ resource: cv }) }), ver, w: cv.width, h: cv.height };
        picTex.set(cv, e);
      } else if (e.ver !== ver) {
        e.ver = ver;
        if (e.w !== cv.width || e.h !== cv.height) {
          e.w = cv.width;
          e.h = cv.height;
          e.tex.source.resize(cv.width, cv.height);
        }
        e.tex.source.update();
      }
      e.seen = picFrameN;
      let sp = picPool[n];
      if (!sp) {
        sp = new P.Sprite(e.tex);
        picPool.push(sp);
        picBox.addChild(sp);
      } else if (sp.texture !== e.tex) sp.texture = e.tex;
      sp.visible = true;
      sp.position.set(x, y);
      sp.width = w;
      sp.height = h;
      n++;
    }
    for (let k = n; k < picPool.length; k++) picPool[k].visible = false;
    if (picFrameN % 60 === 0)
      for (const [cv, e] of picTex)
        if (picFrameN - e.seen > 240) {
          e.tex.destroy(true);
          picTex.delete(cv);
        }
    const uc = o.under.canvas;
    if (!underTex || underTex.source.resource !== uc) {
      if (underTex) underTex.destroy(true);
      underTex = new P.Texture({ source: new P.CanvasSource({ resource: uc }) });
      underCopy.texture = underTex;
    } else if (o.under.fresh) {
      underTex.source.resize(uc.width, uc.height);
      underTex.source.update();
    }
    underCopy.width = objCopy.width = o.W;
    underCopy.height = objCopy.height = o.H;
    app.renderer.render({ container: underCopy, target: objRT, clear: true });
    app.renderer.render({ container: picBox, target: objRT, clear: false });
    app.renderer.render({ container: objCopy, target: objRT, clear: false });
  }
  async function init(glCanvas, groundCanvas, objCanvas, lightCanvas, maskCanvas) {
    if (ok || failed) return ok;
    try {
      if (!window.PIXI) throw new Error('PixiJS not loaded');
      const P = window.PIXI;
      // the browser build of the no-eval add-on patches its own copy of the particle buffer, not PixiJS's
      if (P.ParticleBuffer && P.generateParticleUpdatePolyfill) P.ParticleBuffer.prototype.generateParticleUpdate = P.generateParticleUpdatePolyfill;
      app = new P.Application();
      await app.init({ canvas: glCanvas, preference: 'webgl', autoStart: false, backgroundAlpha: 0, antialias: false, resolution: window.devicePixelRatio || 1, autoDensity: false, width: 2, height: 2 });
      if (!app.renderer || app.renderer.type !== P.RendererType.WEBGL) throw new Error('no WebGL');
      worldTex = P.Texture.from(groundCanvas);
      objTex = P.Texture.from(objCanvas);
      lightTex = P.Texture.from(lightCanvas);
      maskTex = P.Texture.from(maskCanvas);
      const blank = () => {
        const c = document.createElement('canvas');
        c.width = c.height = 2;
        return c;
      };
      waterCanvas = blank();
      waterTex = P.Texture.from(waterCanvas);
      shoreCanvas = blank();
      shoreTex = P.Texture.from(shoreCanvas);
      landCanvas = blank();
      landTex = P.Texture.from(landCanvas);
      matCanvas = blank();
      matTex = P.Texture.from(matCanvas);
      // the ground's relief repeats across the world: wrapped, smoothed, with mipmaps so it doesn't shimmer further out
      const tiling = (c) => new P.Texture({ source: new P.CanvasSource({ resource: c, addressMode: 'repeat', scaleMode: 'linear', mipmapFilter: 'linear', autoGenerateMipmaps: true, maxAnisotropy: 4 }) });
      const [detailC, snowC] = makeDetail();
      detailTex = tiling(detailC);
      snowTex = tiling(snowC);
      mood = new P.UniformGroup({
        uSun: { value: new Float32Array(4), type: 'vec4<f32>' },
        uCam: { value: new Float32Array(4), type: 'vec4<f32>' },
        uView: { value: new Float32Array(4), type: 'vec4<f32>' },
        uMood: { value: new Float32Array(4), type: 'vec4<f32>' },
        uMood2: { value: new Float32Array(4), type: 'vec4<f32>' },
        uWeather: { value: new Float32Array(4), type: 'vec4<f32>' },
        uMoon: { value: new Float32Array(4), type: 'vec4<f32>' },
        uShade: { value: new Float32Array(4), type: 'vec4<f32>' },
      });
      const quad = () => new P.MeshGeometry({
        positions: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
      });
      // the scene, drawn into a texture: ground and water, then tree shadows and crowns, then everything built
      groundShader = P.Shader.from({ gl: { vertex, fragment: groundFrag }, resources: { uTexture: worldTex.source, uWater: waterTex.source, uShore: shoreTex.source, uLand: landTex.source, uMat: matTex.source, uDetail: detailTex.source, uSnowD: snowTex.source, mood } });
      groundMesh = new P.Mesh({ geometry: quad(), shader: groundShader });
      Pref = P;
      terrRT = P.RenderTexture.create({ width: 2, height: 2, resolution: window.devicePixelRatio || 1 });
      groundRT = P.RenderTexture.create({ width: 2, height: 2, resolution: window.devicePixelRatio || 1 });
      terrBox = new P.Container();
      detailBox = new P.Container();
      seasonU = new P.UniformGroup({ uSeason: { value: new Float32Array(4), type: 'vec4<f32>' } });
      const blankTex = P.Texture.from(blank());
      seasonMesh = new P.Mesh({ geometry: quad(), shader: P.Shader.from({ gl: { vertex, fragment: seasonFrag }, resources: { uTexture: terrRT.source, uDry: blankTex.source, uAutumn: blankTex.source, uBare: blankTex.source, uSnowO: blankTex.source, mood, seasonU } }) });
      shadowPC = new P.ParticleContainer({ dynamicProperties: { position: true, vertex: true, rotation: true, color: false } });
      crownPC = new P.ParticleContainer({ dynamicProperties: { position: true, vertex: true, rotation: false, color: false } });
      // the sun's shadows: found from the height mask into [0], smoothed across into [1] and down into [0] again
      for (let k = 0; k < 2; k++) shadeRT.push(P.RenderTexture.create({ width: 2, height: 2, resolution: 1 }));
      shadeMesh = new P.Mesh({ geometry: quad(), shader: P.Shader.from({ gl: { vertex, fragment: shadeFrag }, resources: { uMask: maskTex.source, mood } }) });
      for (let k = 0; k < 2; k++) {
        const dir = new P.UniformGroup({ uDir: { value: new Float32Array(k ? [0, 1, 0, 0] : [1, 0, 0, 0]), type: 'vec4<f32>' } });
        shadeBlur.push(new P.Mesh({ geometry: quad(), shader: P.Shader.from({ gl: { vertex, fragment: shadeBlurFrag }, resources: { uTexture: shadeRT[k].source, mood, dir } }) }));
      }
      objSprite = new P.Mesh({ geometry: quad(), shader: P.Shader.from({ gl: { vertex, fragment: objFrag }, resources: { uTexture: objTex.source, uMask: maskTex.source, uShadeT: shadeRT[0].source, mood } }) });
      objRT = P.RenderTexture.create({ width: 2, height: 2, resolution: window.devicePixelRatio || 1 });
      objCopy = new P.Sprite(objTex);
      underCopy = new P.Sprite(P.Texture.EMPTY);
      picBox = new P.Container();
      scene = new P.Container();
      canopyRT = P.RenderTexture.create({ width: 2, height: 2, resolution: window.devicePixelRatio || 1 });
      canopyMesh = new P.Mesh({ geometry: quad(), shader: P.Shader.from({ gl: { vertex, fragment: canopyFrag }, resources: { uTexture: canopyRT.source, uMask: maskTex.source, mood } }) });
      scene.addChild(groundMesh, shadowPC, objSprite, canopyMesh);
      initFx(P);
      scene.addChild(smokePC); // smoke over the roofs, lit (and darkened) by the light pass with everything else
      sceneRT = P.RenderTexture.create({ width: 2, height: 2, resolution: window.devicePixelRatio || 1 });
      // the glow: the bright parts of the lit scene at a quarter size, blurred across, then down (and on into an
      // eighth size for a wider halo); [0] and [1] a quarter of the screen, [2] and [3] an eighth
      for (let k = 0; k < 4; k++) bloomRT.push(P.RenderTexture.create({ width: 2, height: 2, resolution: 1 }));
      brightMesh = new P.Mesh({ geometry: quad(), shader: P.Shader.from({ gl: { vertex, fragment: brightFrag }, resources: { uTexture: sceneRT.source, uLight: lightTex.source, uLand: landTex.source, mood } }) });
      // [0] -> [1] across, [1] -> [0] down, [0] -> [2] across (shrinking), [2] -> [3] down
      for (const src of [0, 1, 0, 2]) {
        const dir = new P.UniformGroup({ uDir: { value: new Float32Array(4), type: 'vec4<f32>' } });
        bloomDir.push(dir);
        bloomMesh.push(new P.Mesh({ geometry: quad(), shader: P.Shader.from({ gl: { vertex, fragment: blurFrag }, resources: { uTexture: bloomRT[src].source, dir } }) }));
      }
      // then the light and the grade over the whole scene, and the glow added
      postShader = P.Shader.from({ gl: { vertex, fragment: postFrag }, resources: { uTexture: sceneRT.source, uLight: lightTex.source, uLand: landTex.source, uBloom: bloomRT[0].source, uBloom2: bloomRT[3].source, mood } });
      postMesh = new P.Mesh({ geometry: quad(), shader: postShader });
      app.stage.addChild(postMesh, weatherPC, emberPC); // rain, snow and sparks over the lit scene
      ok = true;
    } catch (e) {
      console.warn('map GPU layer off:', e && e.message);
      failed = true;
      ok = false;
      try { if (app) app.destroy(); } catch (_) { /* nothing to undo */ }
      app = null;
    }
    return ok;
  }

  // the trees' pictures: one cell each, drawn by tribe-map.js in the season (shadows in cells 0, broadleaf, and 1, conifer)
  function setTreeAtlas(canvas, cell, n) {
    if (!ok) return;
    const P = window.PIXI;
    if (!atlasTex) {
      // smaller copies for the zooms where a crown is only a few pixels wide, so its boughs don't turn to grain
      atlasTex = P.Texture.from(canvas);
      atlasTex.source.autoGenerateMipmaps = true;
      atlasTex.source.style.mipmapFilter = 'linear';
    }
    atlasTex.source.resize(canvas.width, canvas.height);
    atlasTex.source.update();
    const cols = Math.floor(canvas.width / cell);
    cellTex = [];
    for (let k = 0; k < n; k++) cellTex.push(new P.Texture({ source: atlasTex.source, frame: new P.Rectangle((k % cols) * cell, Math.floor(k / cols) * cell, cell, cell) }));
    for (const t of trees) {
      t.crown.texture = cellTex[t.cell] || cellTex[2];
      t.shadow.texture = cellTex[t.sh];
    }
    crownPC.update();
    shadowPC.update();
  }
  // the trees in view: [x, y (tiles, the crown's middle), radius (tiles), cell, phase, shadow cell, tint]
  function setTrees(list) {
    if (!ok || !cellTex.length) return;
    const P = window.PIXI;
    crownPC.removeParticles();
    shadowPC.removeParticles();
    trees = list.map(([x, y, rad, cell, ph, sh, tint]) => ({
      x, y, rad, cell, ph, sh,
      crown: new P.Particle({ texture: cellTex[cell] || cellTex[2], anchorX: 0.5, anchorY: 0.5, tint }),
      shadow: new P.Particle({ texture: cellTex[sh], anchorX: 0.5, anchorY: 0.5 }),
    }));
    for (let k = 0; k < trees.length; k += 2000) {
      shadowPC.addParticle(...trees.slice(k, k + 2000).map((t) => t.shadow));
      crownPC.addParticle(...trees.slice(k, k + 2000).map((t) => t.crown));
    }
  }

  // where the water is (one pixel a tile, smoothed by the GPU between tiles): r water, g fish, b open water
  function setWater(W, H, tiles, WATER, fish) {
    if (!ok) return;
    waterCanvas.width = W;
    waterCanvas.height = H;
    const g = waterCanvas.getContext('2d'), img = g.createImageData(W, H);
    // how much of the ground within four tiles is water: wide on coasts and lakes, thin along rivers
    const wet = new Float32Array(W * H), row = new Float32Array(W * H), R = 4;
    for (let i = 0; i < W * H; i++) wet[i] = tiles[i] === WATER ? 1 : 0;
    for (let y = 0; y < H; y++) {
      let acc = 0;
      for (let x = -R; x < W; x++) {
        if (x + R < W) acc += wet[y * W + x + R];
        if (x - R - 1 >= 0) acc -= wet[y * W + x - R - 1];
        if (x >= 0) row[y * W + x] = acc;
      }
    }
    for (let x = 0; x < W; x++) {
      let acc = 0;
      for (let y = -R; y < H; y++) {
        if (y + R < H) acc += row[(y + R) * W + x];
        if (y - R - 1 >= 0) acc -= row[(y - R - 1) * W + x];
        if (y >= 0) img.data[(y * W + x) * 4 + 2] = Math.min(255, (acc / ((2 * R + 1) * (2 * R + 1))) * 255);
      }
    }
    wetW = W;
    wetH = H;
    wetMap = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) wetMap[i] = wet[i];
    for (let i = 0; i < W * H; i++) {
      img.data[i * 4] = wet[i] * 255;
      img.data[i * 4 + 1] = (fish ? fish(i) : 1) * 255;
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    waterTex.source.resize(W, H);
    waterTex.source.update();
  }
  // the lie of the land and where grass and crops grow, one texel a tile
  function setLand(W, H, hills, grass) {
    if (!ok) return;
    landCanvas.width = W;
    landCanvas.height = H;
    const g = landCanvas.getContext('2d'), img = g.createImageData(W, H);
    for (let i = 0; i < W * H; i++) {
      img.data[i * 4] = hills ? hills[i] * 2.55 : 128;
      const k = grass(i);
      img.data[i * 4 + 1] = k > 0 ? 255 * Math.min(1, k) : 0;
      img.data[i * 4 + 2] = k > 1 ? 255 : 0;
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    landTex.source.resize(W, H);
    landTex.source.update();
  }
  // what the ground is made of, one texel a tile: fill writes r grass, g bare earth, b sand (0..255)
  function setGround(W, H, fill) {
    if (!ok) return;
    matCanvas.width = W;
    matCanvas.height = H;
    const g = matCanvas.getContext('2d'), img = g.createImageData(W, H);
    fill(img.data);
    g.putImageData(img, 0, 0);
    matTex.source.resize(W, H);
    matTex.source.update();
  }
  // the distance from the shore, four texels a tile, as the 2D map works it out (so the foam meets its beaches)
  function setShore(w, h, fill) {
    if (!ok) return;
    shoreCanvas.width = w;
    shoreCanvas.height = h;
    const g = shoreCanvas.getContext('2d'), img = g.createImageData(w, h);
    fill(img.data);
    g.putImageData(img, 0, 0);
    shoreTex.source.resize(w, h);
    shoreTex.source.update();
  }

  // ---- weather and particles: rain, splashes, snow, chimney and fire smoke, sparks ----
  // Every particle lives in a fixed pool, made once; a spent one is just made clear (alpha 0) until it is reused.
  // Smoke and sparks are kept in world tiles so they stay with the ground; rain and snow fill the screen,
  // nearer drops and flakes moving more as the view pans.
  let smokePC = null, weatherPC = null, emberPC = null, wetMap = null, wetW = 0, wetH = 0;
  let fxRain = 0, fxSnow = 0, fxT = -1, fxCamX = 0, fxCamY = 0;
  const RAIN_N = 1100, SPLASH_N = 220, SNOW_N = 1000, SMOKE_N = 2500, EMBER_N = 500;
  const rain = [], splash = [], snow = [], smoke = [], ember = [];
  let splashAt = 0, splashCur = 0, splashLive = 0, smokeAt = 0, emberAt = 0, rainTint = -1;
  const PUFF = 64, RING = 64, DOT = 32, STREAK = [8, 64]; // sizes of the pictures in the little atlas
  function fxAtlas() {
    const c = document.createElement('canvas');
    c.width = PUFF + RING + DOT + STREAK[0];
    c.height = 64;
    const g = c.getContext('2d');
    // a soft puff: a few overlapping blobs so it isn't a perfect disc
    const blob = (x, y, r, a) => {
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(255,255,255,${a})`);
      gr.addColorStop(0.55, `rgba(255,255,255,${a * 0.55})`);
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    };
    blob(32, 33, 26, 0.6);
    blob(24, 27, 15, 0.4);
    blob(41, 29, 14, 0.38);
    blob(33, 40, 15, 0.32);
    // a ring for splashes and ripples
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(PUFF + 32, 32, 26, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.3)';
    g.lineWidth = 6;
    g.stroke();
    // a soft dot for flakes and sparks
    {
      const x = PUFF + RING + 16, gr = g.createRadialGradient(x, 32, 0, x, 32, 14);
      gr.addColorStop(0, 'rgba(255,255,255,1)');
      gr.addColorStop(0.4, 'rgba(255,255,255,0.8)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(x - 16, 16, 32, 32);
    }
    // a rain streak: thin, brightest at its head (the bottom)
    {
      const x = PUFF + RING + DOT, gr = g.createLinearGradient(0, 0, 0, 64);
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(0.8, 'rgba(255,255,255,0.75)');
      gr.addColorStop(1, 'rgba(255,255,255,1)');
      g.fillStyle = gr;
      g.fillRect(x + 3, 0, 2, 64);
      g.fillStyle = 'rgba(255,255,255,0.2)';
      g.fillRect(x + 2, 40, 4, 24);
    }
    return c;
  }
  function initFx(P) {
    const src = P.Texture.from(fxAtlas()).source;
    const tex = (x, w, h) => new P.Texture({ source: src, frame: new P.Rectangle(x, 0, w, h) });
    const tPuff = tex(0, PUFF, 64), tRing = tex(PUFF, RING, 64), tDot = tex(PUFF + RING, DOT, 64), tStreak = tex(PUFF + RING + DOT, STREAK[0], STREAK[1]);
    const dyn = { position: true, vertex: true, rotation: true, color: true };
    smokePC = new P.ParticleContainer({ dynamicProperties: dyn });
    weatherPC = new P.ParticleContainer({ dynamicProperties: dyn });
    emberPC = new P.ParticleContainer({ dynamicProperties: dyn });
    emberPC.blendMode = 'add';
    const fill = (pool, n, pc, t, ay, f) => {
      const ps = [];
      for (let k = 0; k < n; k++) {
        const p = new P.Particle({ texture: t, anchorX: 0.5, anchorY: ay, alpha: 0 });
        pool.push(Object.assign({ p, on: false, age: 0, life: 1, x: 0, y: 0, vx: 0, vy: 0, z: 0, r: 0, ph: 0, a: 0 }, f ? f(k) : null));
        ps.push(p);
      }
      pc.addParticle(...ps);
    };
    fill(smoke, SMOKE_N, smokePC, tPuff, 0.5);
    fill(splash, SPLASH_N, weatherPC, tRing, 0.5);
    fill(rain, RAIN_N, weatherPC, tStreak, 1, () => ({ x: Math.random(), y: Math.random(), z: Math.random() }));
    // snow in three layers: far (small, slow, nearly with the ground), middle, near (big, quick, moving most when panned)
    fill(snow, SNOW_N, weatherPC, tDot, 0.5, (k) => ({ x: Math.random(), y: Math.random(), z: (k % 3) / 2 + Math.random() * 0.15, ph: Math.random() * 6.283 }));
    fill(ember, EMBER_N, emberPC, tDot, 0.5);
    for (const d of snow) d.p.tint = 0xffffff;
  }
  const off = (d) => {
    if (d.on || d.p.alpha) {
      d.on = false;
      d.p.alpha = 0;
    }
  };
  // the next slot in a pool (the oldest is taken over when all are in use)
  function take(pool, cur) {
    const n = pool.length;
    for (let k = 0; k < 8; k++) {
      const d = pool[(cur + k) % n];
      if (!d.on) return (cur + k) % n;
    }
    return cur % n;
  }
  // o.fx: emitters [x, y (tiles), kind (0 town fire, 1 home, 2 forge or kiln, 3 a building burning), rate], o.fxN of them
  function stepFx(o) {
    const t = o.time, dt = fxT < 0 ? 0 : Math.max(0, Math.min(0.1, t - fxT));
    fxT = t;
    const s = o.s, W = o.W, H = o.H, cx = W / 2 - o.camX * s, cy = H / 2 - o.camY * s, wind = o.wind || 0.35;
    let pdx = (o.camX - fxCamX) * s, pdy = (o.camY - fxCamY) * s; // how far the view panned, in pixels
    fxCamX = o.camX;
    fxCamY = o.camY;
    if (Math.abs(pdx) > W || Math.abs(pdy) > H) pdx = pdy = 0;
    const close = !!o.close;
    const night = o.dark || 0;
    // rain and snow come and go over a second or two, and darken the light with them
    const rainTo = close ? o.rain || 0 : 0, snowTo = close ? o.snow || 0 : 0;
    fxRain += Math.max(-dt * 0.7, Math.min(dt * 0.7, rainTo - fxRain));
    fxSnow += Math.max(-dt * 0.7, Math.min(dt * 0.7, snowTo - fxSnow));
    const slant = 0.12 + wind * 0.28; // sideways for each pixel down, downwind
    // rain: streaks, the near ones longer, quicker and brighter
    const area = (W * H) / (1200 * 900);
    const nRain = Math.min(RAIN_N, Math.round(RAIN_N * fxRain * area));
    weatherPC.visible = nRain > 0 || fxSnow > 0.01 || splashLive > 0;
    const tint = night > 0.5 ? 0x9fb4d8 : 0xc8dcf5, retint = tint !== rainTint;
    rainTint = tint;
    const ang = -Math.atan(slant), dim = 1 - night * 0.55;
    for (let k = 0; k < RAIN_N; k++) {
      const d = rain[k];
      if (k >= nRain) {
        off(d);
        continue;
      }
      const fresh = !d.on;
      d.on = true;
      const v = (1.1 + d.z * 1.1) * H; // pixels a second
      const par = 1 + d.z * 0.35;
      let x = d.x * W + v * slant * dt - pdx * par, y = d.y * H + v * dt - pdy * par;
      x = ((x % (W + 40)) + W + 40) % (W + 40);
      y = ((y % (H + 40)) + H + 40) % (H + 40);
      d.x = x / W;
      d.y = y / H;
      const p = d.p;
      p.x = x - 20;
      p.y = y - 20;
      p.rotation = ang;
      p.scaleX = 0.5 + d.z * 0.5;
      p.scaleY = (9 + d.z * 20) / STREAK[1];
      p.alpha = (0.16 + d.z * 0.34) * dim * Math.min(1, fxRain * 1.5);
      if (retint || fresh) p.tint = tint;
    }
    // splashes: little rings on the ground, wider slower ripples on water (up close only)
    if (fxRain > 0.05 && s >= 8) {
      splashAt += dt * fxRain * 260 * area;
      while (splashAt >= 1) {
        splashAt -= 1;
        splashCur = take(splash, splashCur + 1);
        const d = splash[splashCur];
        const px = Math.random() * W, py = Math.random() * H;
        const wx = (px - cx) / s, wy = (py - cy) / s;
        const wi = (wy | 0) * wetW + (wx | 0);
        const water = wetMap && wx >= 0 && wy >= 0 && wx < wetW && wy < wetH && wetMap[wi];
        d.on = true;
        d.x = wx;
        d.y = wy;
        d.age = 0;
        d.life = water ? 0.9 + Math.random() * 0.4 : 0.28 + Math.random() * 0.12;
        d.r = water ? 0.45 + Math.random() * 0.3 : 0.16 + Math.random() * 0.08;
        d.a = water ? 0.55 : 0.7;
      }
    } else splashAt = 0;
    splashLive = 0;
    for (const d of splash) {
      if (!d.on) continue;
      splashLive++;
      d.age += dt;
      if (d.age >= d.life) {
        off(d);
        continue;
      }
      const f = d.age / d.life, r = Math.max(2.5, d.r * s) * (0.25 + 0.75 * Math.sqrt(f));
      const p = d.p;
      p.x = cx + d.x * s;
      p.y = cy + d.y * s;
      p.scaleX = r / 26;
      p.scaleY = (r / 26) * 0.7;
      p.alpha = d.a * (1 - f) * (1 - f) * dim;
      p.tint = 0xdbe8f5;
    }
    // snow: flakes drifting down and fluttering, in three layers that move apart when the view pans
    const nSnow = Math.min(SNOW_N, Math.round(SNOW_N * fxSnow * area));
    const harsh = (o.snow || 0) > 0.8;
    for (let k = 0; k < SNOW_N; k++) {
      const d = snow[k];
      if (k >= nSnow) {
        off(d);
        continue;
      }
      d.on = true;
      const z = d.z, v = (16 + z * 34) * (harsh ? 1.7 : 1), par = 0.75 + z * 0.6;
      const side = (harsh ? 60 : 14) * wind * (0.5 + z);
      let x = d.x * W + side * dt - pdx * par, y = d.y * H + v * dt - pdy * par;
      x = ((x % (W + 20)) + W + 20) % (W + 20);
      y = ((y % (H + 20)) + H + 20) % (H + 20);
      d.x = x / W;
      d.y = y / H;
      const flut = Math.sin(t * (0.9 + z * 0.8) + d.ph) * (6 + z * 10) + Math.sin(t * 2.3 + d.ph * 3) * 2;
      const p = d.p;
      p.x = x - 10 + flut;
      p.y = y - 10;
      const sz = 1.3 + z * z * 3.2;
      p.scaleX = p.scaleY = sz / 12;
      p.alpha = (0.45 + z * 0.45) * (1 - night * 0.45) * Math.min(1, fxSnow * 1.5);
    }
    // smoke and sparks from the emitters on screen
    const fx = o.fx, n = close ? o.fxN || 0 : 0;
    for (let e = 0; e < n; e++) {
      const ex = fx[e * 4], ey = fx[e * 4 + 1], kind = fx[e * 4 + 2], rate = fx[e * 4 + 3];
      let m = rate * dt;
      if (kind === 0 || kind === 3) {
        // sparks from the fire, best seen at night
        let me = (kind === 3 ? 24 : 14 * night) * dt;
        while (me > 0) {
          if (Math.random() < me) {
            emberAt = take(ember, emberAt + 1);
            const d = ember[emberAt];
            d.on = true;
            d.age = 0;
            d.life = 0.8 + Math.random() * 1.6;
            d.x = ex + (Math.random() - 0.5) * (kind === 3 ? 0.9 : 0.5);
            d.y = ey + (Math.random() - 0.5) * 0.3 - (kind === 3 ? 0.4 : 0.1);
            d.vx = (Math.random() - 0.5) * 0.6;
            d.vy = -(0.9 + Math.random() * 1.4);
            d.ph = Math.random() * 6.283;
            d.r = 0.05 + Math.random() * 0.06;
            d.p.tint = Math.random() < 0.3 ? 0xffe6a0 : Math.random() < 0.6 ? 0xffa040 : 0xff6a20;
          }
          me -= 1;
        }
      }
      while (m > 0) {
        if (Math.random() < m) {
          smokeAt = take(smoke, smokeAt + 1);
          const d = smoke[smokeAt];
          d.on = true;
          d.age = 0;
          const big = kind === 3 ? 1.6 : kind === 0 ? 1.15 : kind === 2 ? 0.85 : 0.7;
          d.life = (3.6 + Math.random() * 2.2) * (kind === 3 ? 1.3 : 1);
          d.x = ex + (Math.random() - 0.5) * 0.15 * big;
          d.y = ey + (Math.random() - 0.5) * 0.1;
          d.r = big * (0.3 + Math.random() * 0.12);
          d.vx = (Math.random() - 0.5) * 0.12;
          d.vy = -(0.35 + Math.random() * 0.2) * (kind === 3 ? 1.5 : 1);
          d.ph = Math.random() * 6.283;
          d.a = kind === 3 ? 0.8 : kind === 1 ? 0.6 : 0.7;
          d.p.tint = kind === 3 ? 0x3a3532 : kind === 2 ? 0x6a6662 : kind === 0 ? 0x9a958e : 0xa4a4ae;
        }
        m -= 1;
      }
    }
    let anySmoke = false;
    for (const d of smoke) {
      if (!d.on) continue;
      d.age += dt;
      if (d.age >= d.life) {
        off(d);
        continue;
      }
      anySmoke = true;
      const f = d.age / d.life;
      // rising and slowing, leaning over downwind as it climbs
      d.x += (d.vx + wind * (0.15 + f * 0.75)) * dt;
      d.y += d.vy * (1 - f * 0.6) * dt;
      d.vx *= 1 - dt * 0.5;
      const p = d.p, sz = d.r * (1 + f * 2.8) * s;
      p.x = cx + (d.x + Math.sin(t * 0.7 + d.ph) * 0.08 * f) * s;
      p.y = cy + d.y * s;
      p.scaleX = p.scaleY = sz / 30;
      p.rotation = d.ph + d.age * 0.25;
      p.alpha = d.a * Math.min(1, f * 8) * (1 - f) * (1 - f * 0.4);
    }
    smokePC.visible = anySmoke;
    let anyEmber = false;
    for (const d of ember) {
      if (!d.on) continue;
      d.age += dt;
      if (d.age >= d.life || !close) {
        off(d);
        continue;
      }
      anyEmber = true;
      const f = d.age / d.life;
      d.x += (d.vx + wind * 0.4 * f + Math.sin(t * 5 + d.ph) * 0.35) * dt;
      d.y += d.vy * dt;
      d.vy *= 1 - dt * 0.6;
      const p = d.p, sz = Math.max(1.8, d.r * s) * (1 - f * 0.5);
      p.x = cx + d.x * s;
      p.y = cy + d.y * s;
      p.scaleX = p.scaleY = sz / 12;
      p.alpha = (1 - f) * (0.6 + 0.4 * Math.sin(t * 17 + d.ph * 5)) * (0.45 + 0.55 * night);
    }
    emberPC.visible = anyEmber;
  }

  let lastW = 0, lastH = 0, lastR = 0;
  let groundW = 0, groundH = 0;
  function present(o) {
    if (!ok) return false;
    try {
      const r = o.dpr;
      if (o.W !== lastW || o.H !== lastH || r !== lastR) {
        app.renderer.resize(o.W, o.H, r);
        sceneRT.resize(o.W, o.H, r);
        terrRT.resize(o.W, o.H, r);
        groundRT.resize(o.W, o.H, r);
        objRT.resize(o.W, o.H, r);
        canopyRT.resize(o.W, o.H, r);
        for (const t of shadeRT) t.resize(o.W, o.H, 1); // as fine as the height mask; finer would only cost more
        const qw = Math.max(1, Math.ceil(o.W / 4)), qh = Math.max(1, Math.ceil(o.H / 4));
        const ew = Math.max(1, Math.ceil(o.W / 8)), eh = Math.max(1, Math.ceil(o.H / 8));
        bloomRT[0].resize(qw, qh, 1);
        bloomRT[1].resize(qw, qh, 1);
        bloomRT[2].resize(ew, eh, 1);
        bloomRT[3].resize(ew, eh, 1);
        brightMesh.scale.set(qw, qh);
        // each pass: its target's size, and one step along the blur in its source's uv
        const pass = [[qw, qh, 1 / qw, 0], [qw, qh, 0, 1 / qh], [ew, eh, 1 / qw, 0], [ew, eh, 0, 1 / eh]];
        pass.forEach(([w, h, dx, dy], k) => {
          bloomMesh[k].scale.set(w, h);
          const d = bloomDir[k].uniforms.uDir;
          d[0] = dx * (k === 2 ? 1.5 : 1);
          d[1] = dy;
          bloomDir[k].update();
        });
        lastW = o.W;
        lastH = o.H;
        lastR = r;
      }
      // the ground picture is sent only when it was drawn again (or the canvas changed size)
      if (o.gpuGround) {
        if (!gpuGroundOn) {
          groundShader.resources.uTexture = groundRT.source;
          gpuGroundOn = true;
        }
      } else if (gpuGroundOn) {
        groundShader.resources.uTexture = worldTex.source;
        gpuGroundOn = false;
        groundW = 0;
      }
      if (!o.gpuGround && (!o.groundSame || groundW !== o.groundCanvas.width || groundH !== o.groundCanvas.height)) {
        groundW = o.groundCanvas.width;
        groundH = o.groundCanvas.height;
        worldTex.source.resize(o.groundCanvas.width, o.groundCanvas.height);
        worldTex.source.update();
      }
      objTex.source.resize(o.objCanvas.width, o.objCanvas.height);
      objTex.source.update();
      if (o.dark > 0) {
        lightTex.source.resize(o.lightCanvas.width, o.lightCanvas.height);
        lightTex.source.update();
      }
      groundMesh.scale.set(o.W, o.H);
      postMesh.scale.set(o.W, o.H);
      objSprite.scale.set(o.W, o.H);
      shadeMesh.scale.set(o.W, o.H);
      for (const m of shadeBlur) m.scale.set(o.W, o.H);
      if (o.maskCanvas) {
        maskTex.source.resize(o.maskCanvas.width, o.maskCanvas.height);
        maskTex.source.update();
      }
      // the trees: each crown sways a little in the wind; its shadow falls away from the sun
      const s = o.s, cx = o.W / 2 - o.camX * s, cy = o.H / 2 - o.camY * s, t = o.time;
      const on = o.trees && trees.length;
      crownPC.visible = shadowPC.visible = canopyMesh.visible = !!on;
      canopyMesh.scale.set(o.W, o.H);
      if (on) {
        const cell = o.treeCell, k = 1 / o.treeR; // the crown's radius in the cell, in cell pixels
        const [sdx, sdy] = o.sun, slen = Math.hypot(sdx, sdy), sang = Math.atan2(sdy, sdx);
        shadowPC.alpha = o.shadowA;
        for (const tr of trees) {
          const sc = tr.rad * s * k, w = o.wind;
          const sway = Math.sin(t * (1.3 + w) + tr.ph) * 0.5 + Math.sin(t * (2.1 + w) + tr.ph * 1.7) * 0.25;
          const px = cx + tr.x * s, py = cy + tr.y * s;
          tr.crown.x = px + sway * tr.rad * s * 0.05 * (0.5 + w);
          tr.crown.y = py + sway * tr.rad * s * 0.02 * (0.5 + w);
          tr.crown.scaleX = tr.crown.scaleY = sc;
          tr.shadow.x = px + sdx * tr.rad * s;
          tr.shadow.y = py + sdy * tr.rad * s;
          tr.shadow.rotation = sang;
          tr.shadow.scaleX = sc * (1 + slen * 0.9);
          tr.shadow.scaleY = sc * 0.92;
        }
      }
      const u = mood.uniforms;
      u.uCam[0] = o.camX;
      u.uCam[1] = o.camY;
      u.uCam[2] = o.s;
      u.uCam[3] = o.time;
      u.uView[0] = o.W;
      u.uView[1] = o.H;
      u.uView[2] = o.worldW;
      u.uView[3] = o.worldH;
      u.uMood[0] = o.dark;
      u.uMood[1] = o.warm;
      u.uMood[2] = o.cloud;
      u.uMood[3] = o.water;
      u.uMood2[0] = o.vignette;
      u.uMood2[1] = o.ambient;
      u.uMood2[2] = o.glint;
      u.uMood2[3] = o.winter || 0;
      stepFx(o);
      u.uWeather[0] = fxRain;
      u.uWeather[1] = fxSnow;
      u.uSun[0] = o.light[0];
      u.uSun[1] = o.light[1];
      u.uSun[2] = o.light[2];
      // by night the sun's shading gives way to the moon's (from the upper right of the view), and the glow grows
      u.uSun[3] = o.light[3] * (1 - 0.7 * o.dark);
      u.uShade[0] = o.sun[0];
      u.uShade[1] = o.sun[1];
      u.uShade[2] = o.maskCanvas ? o.shadowA * (o.close ? 1 : 0.8) : 0;
      u.uShade[3] = 0.16 * (1 - o.dark);
      u.uMoon[0] = 0.62;
      u.uMoon[1] = -0.5;
      u.uMoon[2] = o.dark;
      u.uMoon[3] = (0.16 * (1 - o.dark) + 0.6 * o.dark) * (1 - 0.55 * (o.winter || 0)) + 0.18 * o.warm;
      if (!!o.under !== picsOn) {
        picsOn = !!o.under;
        objSprite.shader.resources.uTexture = picsOn ? objRT.source : objTex.source;
      }
      if (picsOn) picsOnGPU(o);
      if (canopyMesh.visible) app.renderer.render({ container: crownPC, target: canopyRT, clear: true });
      if (o.gpuGround) groundOnGPU(o, o.gpuGround); // after the uniforms, so the season pass sees this frame's camera
      if (u.uShade[2] > 0.01) {
        app.renderer.render({ container: shadeMesh, target: shadeRT[0], clear: true });
        app.renderer.render({ container: shadeBlur[0], target: shadeRT[1], clear: true });
        app.renderer.render({ container: shadeBlur[1], target: shadeRT[0], clear: true });
      }
      app.renderer.render({ container: scene, target: sceneRT, clear: true });
      app.renderer.render({ container: brightMesh, target: bloomRT[0], clear: true });
      app.renderer.render({ container: bloomMesh[0], target: bloomRT[1], clear: true });
      app.renderer.render({ container: bloomMesh[1], target: bloomRT[0], clear: true });
      app.renderer.render({ container: bloomMesh[2], target: bloomRT[2], clear: true });
      app.renderer.render({ container: bloomMesh[3], target: bloomRT[3], clear: true });
      app.renderer.render(app.stage);
      return true;
    } catch (e) {
      console.warn('map GPU layer stopped:', e && e.message);
      ok = false;
      failed = true;
      return false;
    }
  }

  return { init, setWater, setShore, setLand, setGround, setTreeAtlas, setTrees, present, get on() { return ok; } };
})();
