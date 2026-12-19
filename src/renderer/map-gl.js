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
  finalColor = vec4(col, 1.0);
}`;

  const postFrag = `#version 300 es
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

void main() {
  vec2 px = vUV * uView.xy;
  float s = uCam.z, t = uCam.w;
  vec2 world = uCam.xy + (px - uView.xy * 0.5) / s;
  float dark = uMood.x;
  float day = 1.0 - dark;

  // the whole scene (ground and water, tree shadows and crowns, everything built), lit and graded here
  vec3 col = texture(uTexture, vUV).rgb;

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

  // under rain the light goes grey and cool; in falling snow a pale haze lies over the land
  if (uWeather.x > 0.0) {
    float wl = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, wl * vec3(0.86, 0.93, 1.06), 0.3 * uWeather.x) * (1.0 - 0.13 * uWeather.x);
  }
  if (uWeather.y > 0.0) col = mix(col, vec3(0.8, 0.84, 0.92) * (0.35 + 0.65 * day), 0.07 * uWeather.y);

  // a light grade: a touch more colour and depth
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, 1.07);
  col = (col - 0.5) * 1.04 + 0.5;
  // vignette
  vec2 d = (vUV - 0.5) * vec2(uView.x / uView.y, 1.0);
  col *= 1.0 - uMood2.x * smoothstep(0.45, 1.05, length(d));

  finalColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;


  let landTex = null, landCanvas = null, objTex = null, sceneRT = null, scene = null, groundMesh = null, postMesh = null, groundShader = null, postShader = null, mood = null;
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
        uWeather: { value: new Float32Array(4), type: 'vec4<f32>' },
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
      initFx(P);
      scene.addChild(smokePC); // smoke over the roofs, lit (and darkened) by the light pass with everything else
      sceneRT = P.RenderTexture.create({ width: 2, height: 2, resolution: window.devicePixelRatio || 1 });
      // then the light and the grade over the whole scene
      postShader = P.Shader.from({ gl: { vertex, fragment: postFrag }, resources: { uTexture: sceneRT.source, uLight: lightTex.source, mood } });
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
  function present(o) {
    if (!ok) return false;
    try {
      const r = o.dpr;
      if (o.W !== lastW || o.H !== lastH || r !== lastR) {
        app.renderer.resize(o.W, o.H, r);
        sceneRT.resize(o.W, o.H, r);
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
      stepFx(o);
      u.uWeather[0] = fxRain;
      u.uWeather[1] = fxSnow;
      u.uSun[0] = o.light[0];
      u.uSun[1] = o.light[1];
      u.uSun[2] = o.light[2];
      u.uSun[3] = o.light[3];
      app.renderer.render({ container: scene, target: sceneRT, clear: true });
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
