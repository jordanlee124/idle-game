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

  const fragment = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uTexture; // the 2D map picture
uniform sampler2D uWater;   // one texel a tile: r 1 on water, g fish left (1 full), b how open the water is round about
uniform sampler2D uShore;   // four texels a tile: r the distance from the shore (tiles, +3 .. -3, water positive)
uniform sampler2D uLight;   // firelight and lit doorways, a quarter of the screen's size
uniform vec4 uCam;   // camera x, y (tiles), pixels a tile, time (s)
uniform vec4 uView;  // view width, height (css px), world width, height (tiles)
uniform vec4 uMood;  // dark (0 day .. 1 night), golden-hour warmth, cloud shadow strength, water motion
uniform vec4 uMood2; // vignette, night ambient (how dark the unlit land gets), glint strength, winter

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
  float band = smoothstep(0.8, 0.97, swell) * smoothstep(1.1, 0.2, sd) * smoothstep(0.35, 0.6, brk) * smoothstep(0.3, 0.5, open);
  float foam = max(edge * 0.7, band * 0.5 * clamp((s - 4.0) / 6.0, 0.0, 1.0));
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
  float dark = uMood.x;
  float day = 1.0 - dark;

  // the 2D picture leaves the water clear; the water itself is drawn here, under it
  vec4 base = texture(uTexture, vUV);
  vec3 col = base.rgb;
  if (base.a < 0.999 && uMood.w > 0.0) col += waterAt(world, s, t, day) * (1.0 - base.a);

  // the shadows of clouds drifting over the land and sea, by day
  if (uMood.z > 0.0) {
    float c = fbm(world * 0.028 + vec2(t * 0.010, t * 0.004));
    float sh = smoothstep(0.5, 0.7, c) * uMood.z * day;
    col *= 1.0 - 0.2 * sh;
  }

  // golden hour: warm light raking across at dawn and dusk
  col = mix(col, col * vec3(1.14, 0.98, 0.8), uMood.y * 0.55);

  // night: the land falls to a cool, dim blue; firelight and doorways light what is near them in their own colour
  if (dark > 0.0) {
    vec3 L = texture(uLight, vUV).rgb;
    vec3 amb = mix(vec3(1.0), vec3(0.17, 0.21, 0.38) * uMood2.y, dark);
    vec3 lit = col * (amb + L * dark * 1.35) + L * L * dark * 0.06;
    // roll off the brightest firelit parts instead of burning them out
    col = lit / (1.0 + max(lit - 0.75, 0.0) * 1.2);
  }

  // a light grade: a touch more colour and depth
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, 1.07);
  col = (col - 0.5) * 1.04 + 0.5;
  // vignette
  vec2 d = (vUV - 0.5) * vec2(uView.x / uView.y, 1.0);
  col *= 1.0 - uMood2.x * smoothstep(0.45, 1.05, length(d));

  finalColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

  async function init(glCanvas, worldCanvas, lightCanvas) {
    if (ok || failed) return ok;
    try {
      if (!window.PIXI) throw new Error('PixiJS not loaded');
      const P = window.PIXI;
      app = new P.Application();
      await app.init({ canvas: glCanvas, preference: 'webgl', autoStart: false, backgroundAlpha: 0, antialias: false, resolution: window.devicePixelRatio || 1, autoDensity: false, width: 2, height: 2 });
      if (!app.renderer || app.renderer.type !== P.RendererType.WEBGL) throw new Error('no WebGL');
      worldTex = P.Texture.from(worldCanvas);
      lightTex = P.Texture.from(lightCanvas);
      waterCanvas = document.createElement('canvas');
      waterCanvas.width = waterCanvas.height = 2;
      waterTex = P.Texture.from(waterCanvas);
      shoreCanvas = document.createElement('canvas');
      shoreCanvas.width = shoreCanvas.height = 2;
      shoreTex = P.Texture.from(shoreCanvas);
      shader = P.Shader.from({
        gl: { vertex, fragment },
        resources: {
          uTexture: worldTex.source,
          uWater: waterTex.source,
          uLight: lightTex.source,
          uShore: shoreTex.source,
          mood: new P.UniformGroup({
            uCam: { value: new Float32Array(4), type: 'vec4<f32>' },
            uView: { value: new Float32Array(4), type: 'vec4<f32>' },
            uMood: { value: new Float32Array(4), type: 'vec4<f32>' },
            uMood2: { value: new Float32Array(4), type: 'vec4<f32>' },
          }),
        },
      });
      const geometry = new P.MeshGeometry({
        positions: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
      });
      mesh = new P.Mesh({ geometry, shader });
      app.stage.addChild(mesh);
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
        lastW = o.W;
        lastH = o.H;
        lastR = r;
      }
      worldTex.source.resize(o.worldCanvas.width, o.worldCanvas.height);
      worldTex.source.update();
      if (o.dark > 0) {
        lightTex.source.resize(o.lightCanvas.width, o.lightCanvas.height);
        lightTex.source.update();
      }
      mesh.scale.set(o.W, o.H);
      const u = shader.resources.mood.uniforms;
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
      app.renderer.render(app.stage);
      return true;
    } catch (e) {
      console.warn('map GPU layer stopped:', e && e.message);
      ok = false;
      failed = true;
      return false;
    }
  }

  return { init, setWater, setShore, present, get on() { return ok; } };
})();
