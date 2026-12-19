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
      vec2 wuv = world / uView.zw, e = 0.8 / uView.zw;
      float hl = texture(uLand, wuv - vec2(e.x, 0.0)).r, hr = texture(uLand, wuv + vec2(e.x, 0.0)).r;
      float hu = texture(uLand, wuv - vec2(0.0, e.y)).r, hd = texture(uLand, wuv + vec2(0.0, e.y)).r;
      vec3 n = normalize(vec3((hl - hr) * 1.6, (hu - hd) * 1.6, 1.0));
      vec3 Lm = normalize(vec3(uMoon.xy, 0.5));
      moon = mix(1.0, clamp(dot(n, Lm) / Lm.z, 0.55, 1.5), uMoon.z) * (1.0 + dot(d, uMoon.xy) * 0.16 * uMoon.z);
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
  float thr = mix(0.8 + 0.15 * uMood2.w, 0.36, dark), knee = 0.18;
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
  let atlasTex = null, cellTex = [], shadowTex = null, crownPC = null, shadowPC = null, objSprite = null, trees = [];
  async function init(glCanvas, groundCanvas, objCanvas, lightCanvas) {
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
      mood = new P.UniformGroup({
        uSun: { value: new Float32Array(4), type: 'vec4<f32>' },
        uCam: { value: new Float32Array(4), type: 'vec4<f32>' },
        uView: { value: new Float32Array(4), type: 'vec4<f32>' },
        uMood: { value: new Float32Array(4), type: 'vec4<f32>' },
        uMood2: { value: new Float32Array(4), type: 'vec4<f32>' },
        uMoon: { value: new Float32Array(4), type: 'vec4<f32>' },
      });
      const quad = () => new P.MeshGeometry({
        positions: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
      });
      // the scene, drawn into a texture: ground and water, then tree shadows and crowns, then everything built
      groundShader = P.Shader.from({ gl: { vertex, fragment: groundFrag }, resources: { uTexture: worldTex.source, uWater: waterTex.source, uShore: shoreTex.source, uLand: landTex.source, mood } });
      groundMesh = new P.Mesh({ geometry: quad(), shader: groundShader });
      shadowPC = new P.ParticleContainer({ dynamicProperties: { position: true, vertex: true, rotation: true, color: false } });
      crownPC = new P.ParticleContainer({ dynamicProperties: { position: true, vertex: true, rotation: false, color: false } });
      objSprite = new P.Sprite(objTex);
      scene = new P.Container();
      scene.addChild(groundMesh, shadowPC, crownPC, objSprite);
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
      app.stage.addChild(postMesh);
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

  // the trees' pictures: one cell each, drawn by tribe-map.js in the season (shadow in cell 0)
  function setTreeAtlas(canvas, cell, n) {
    if (!ok) return;
    const P = window.PIXI;
    if (!atlasTex) atlasTex = P.Texture.from(canvas);
    atlasTex.source.resize(canvas.width, canvas.height);
    atlasTex.source.update();
    const cols = Math.floor(canvas.width / cell);
    cellTex = [];
    for (let k = 0; k < n; k++) cellTex.push(new P.Texture({ source: atlasTex.source, frame: new P.Rectangle((k % cols) * cell, Math.floor(k / cols) * cell, cell, cell) }));
    shadowTex = cellTex[0];
    for (const t of trees) {
      t.crown.texture = cellTex[t.cell] || cellTex[1];
      t.shadow.texture = shadowTex;
    }
    crownPC.update();
    shadowPC.update();
  }
  // the trees in view: [x, y (tiles, the crown's middle), radius (tiles), cell, phase]
  function setTrees(list) {
    if (!ok || !cellTex.length) return;
    const P = window.PIXI;
    crownPC.removeParticles();
    shadowPC.removeParticles();
    trees = list.map(([x, y, rad, cell, ph]) => ({
      x, y, rad, cell, ph,
      crown: new P.Particle({ texture: cellTex[cell] || cellTex[1], anchorX: 0.5, anchorY: 0.5 }),
      shadow: new P.Particle({ texture: shadowTex, anchorX: 0.5, anchorY: 0.5 }),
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

  let lastW = 0, lastH = 0, lastR = 0;
  function present(o) {
    if (!ok) return false;
    try {
      const r = o.dpr;
      if (o.W !== lastW || o.H !== lastH || r !== lastR) {
        app.renderer.resize(o.W, o.H, r);
        sceneRT.resize(o.W, o.H, r);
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
      worldTex.source.resize(o.groundCanvas.width, o.groundCanvas.height);
      worldTex.source.update();
      objTex.source.resize(o.objCanvas.width, o.objCanvas.height);
      objTex.source.update();
      if (o.dark > 0) {
        lightTex.source.resize(o.lightCanvas.width, o.lightCanvas.height);
        lightTex.source.update();
      }
      groundMesh.scale.set(o.W, o.H);
      postMesh.scale.set(o.W, o.H);
      objSprite.width = o.W;
      objSprite.height = o.H;
      // the trees: each crown sways a little in the wind; its shadow falls away from the sun
      const s = o.s, cx = o.W / 2 - o.camX * s, cy = o.H / 2 - o.camY * s, t = o.time;
      const on = o.trees && trees.length;
      crownPC.visible = shadowPC.visible = !!on;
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
      u.uSun[0] = o.light[0];
      u.uSun[1] = o.light[1];
      u.uSun[2] = o.light[2];
      // by night the sun's shading gives way to the moon's (from the upper right of the view), and the glow grows
      u.uSun[3] = o.light[3] * (1 - 0.7 * o.dark);
      u.uMoon[0] = 0.62;
      u.uMoon[1] = -0.5;
      u.uMoon[2] = o.dark;
      u.uMoon[3] = 0.16 * (1 - 0.6 * (o.winter || 0)) * (1 - o.dark) + 0.75 * o.dark + 0.18 * o.warm;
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

  return { init, setWater, setShore, setLand, setTreeAtlas, setTrees, present, get on() { return ok; } };
})();
