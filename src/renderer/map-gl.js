// The map's GPU layer (PixiJS, WebGL). The map is still drawn by tribe-map.js into a 2D canvas; this layer
// takes that picture each frame and finishes it on the graphics card: night lit by real firelight (the light
// falls on the ground and the houses rather than a glow laid over them), moving water with glints of sun,
// the shadows of clouds drifting over the land, golden-hour warmth and a light colour grade.
// Labels, clouds over unknown land and weather are drawn above this, in a second 2D canvas, so they stay crisp.
// If WebGL is missing or anything fails, the map falls back to the plain 2D picture.
const MapGL = (() => {
  let app = null, mesh = null, shader = null, worldTex = null, lightTex = null, waterTex = null, waterCanvas = null;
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
uniform sampler2D uWater;   // one texel a tile: 1 on open water
uniform sampler2D uLight;   // firelight and lit doorways, a quarter of the screen's size
uniform vec4 uCam;   // camera x, y (tiles), pixels a tile, time (s)
uniform vec4 uView;  // view width, height (css px), world width, height (tiles)
uniform vec4 uMood;  // dark (0 day .. 1 night), golden-hour warmth, cloud shadow strength, water motion
uniform vec4 uMood2; // vignette, night ambient (how dark the unlit land gets), glint strength, unused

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

void main() {
  vec2 px = vUV * uView.xy;
  float s = uCam.z, t = uCam.w;
  vec2 world = uCam.xy + (px - uView.xy * 0.5) / s;
  float dark = uMood.x;
  float day = 1.0 - dark;

  // water: is this pixel over open water (soft at the shore)?
  float m = smoothstep(0.3, 0.7, texture(uWater, world / uView.zw).r);
  vec2 uv = vUV;
  if (m > 0.0 && uMood.w > 0.0) {
    // the surface moves: the picture under the water is pushed about by two slow swells crossing
    vec2 q = world * 1.1;
    float a = noise(q + vec2(t * 0.32, t * 0.18)), b = noise(q * 1.7 - vec2(t * 0.22, -t * 0.27));
    float amp = clamp(s * 0.045, 0.0, 1.6) * uMood.w; // in screen pixels, none when far out
    uv += (vec2(a, b) - 0.5) * 2.0 * amp * m / uView.xy;
  }
  vec3 col = texture(uTexture, uv).rgb;

  if (m > 0.0 && uMood.w > 0.0) {
    // glints where the sun catches the ripples (by day), silver under the night sky
    // (a few pixels across whatever the zoom, so they read as glints and not as foam)
    vec2 gp = world * min(s, 40.0) / 3.5;
    float g = noise(gp + vec2(t * 1.4, t * 0.5)) * noise(gp * 0.77 - vec2(t * 0.9, t * 1.1));
    float wide = fbm(world * 0.4 + vec2(t * 0.05, 0.0)); // glints come in patches where the wind ruffles the water
    float spark = smoothstep(0.62, 0.8, g) * smoothstep(0.45, 0.7, wide) * m * uMood2.z * clamp((s - 3.0) / 6.0, 0.0, 1.0);
    col += vec3(1.0, 0.98, 0.9) * spark * (0.45 * day + 0.08);
    // a slow sheen across open water
    float sheen = fbm(world * 0.15 + vec2(t * 0.02, 0.0));
    col *= 1.0 + (sheen - 0.5) * 0.12 * m;
  }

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
      shader = P.Shader.from({
        gl: { vertex, fragment },
        resources: {
          uTexture: worldTex.source,
          uWater: waterTex.source,
          uLight: lightTex.source,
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

  // where the open water is: one pixel a tile, smoothed by the GPU between tiles
  function setWater(W, H, tiles, WATER) {
    if (!ok) return;
    waterCanvas.width = W;
    waterCanvas.height = H;
    const g = waterCanvas.getContext('2d'), img = g.createImageData(W, H);
    for (let i = 0; i < W * H; i++) {
      const v = tiles[i] === WATER ? 255 : 0;
      img.data[i * 4] = v;
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    waterTex.source.resize(W, H);
    waterTex.source.update();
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
      app.renderer.render(app.stage);
      return true;
    } catch (e) {
      console.warn('map GPU layer stopped:', e && e.message);
      ok = false;
      failed = true;
      return false;
    }
  }

  return { init, setWater, present, get on() { return ok; } };
})();
