// Weather on the graphics card, for map-gl.js: rain, snow, fog, wind, lightning, and the smoke and sparks they
// blow about. Two halves:
//   glsl    what the last pass does to the whole picture: sheets of rain, wet ground and puddles, rings on the
//           water, fog lying in the low places, blown snow, the grey light under cloud
//   create  the particles over it (drops, flakes, leaves, smoke, sparks, the lightning bolt), and the wind
// What the weather is comes from sky.js by way of tribe-map.js; nothing here decides it.
const WeatherGL = (() => {
  const WIND_X = 0.944, WIND_Y = 0.33; // the way the wind always blows over the map

  // Showers come in cells that drift with the wind, so rain sweeps over the land and leaves gaps behind it.
  // The same sum is worked out here for the drops and in the shader for the light under them.
  const showerRaw = (x, y, blown) => {
    const px = x - WIND_X * blown, py = y - WIND_Y * blown;
    return Math.sin(px * 0.05 + 1.3 * Math.sin(py * 0.031)) + Math.sin(py * 0.067 + 1.7 * Math.sin(px * 0.023) + 2);
  };
  const smooth = (a, b, v) => {
    const f = Math.max(0, Math.min(1, (v - a) / (b - a)));
    return f * f * (3 - 2 * f);
  };

  const glsl = `
uniform sampler2D uMat;    // one texel a tile: how much of the ground is r grass, g bare earth, b sand
uniform sampler2D uMask;   // alpha: how tall what stands here is
uniform sampler2D uCrown;  // alpha: the crowns of the trees
uniform vec4 uWeather; // rain, falling snow, fog, storm (0..1)
uniform vec4 uAir;     // wind strength, how far it has blown (tiles), lightning, how wet the ground is
uniform vec4 uFront;   // trees drawn (0 or 1), how far the showers have drifted (tiles), slant of the rain, time (s, wrapped)
const vec2 WIND = vec2(${WIND_X}, ${WIND_Y});

float showerRaw(vec2 w) {
  vec2 p = w - WIND * uFront.y;
  return sin(p.x * 0.05 + 1.3 * sin(p.y * 0.031)) + sin(p.y * 0.067 + 1.7 * sin(p.x * 0.023) + 2.0);
}
// one layer of falling streaks: columns of them w pixels apart, each l pixels long
float streaks(vec2 px, float w, float l, float speed, float share) {
  float x = (px.x - px.y * uFront.z) / w, c = floor(x), h = hash(vec2(c, 3.7));
  float y = px.y / l - uFront.w * speed * (0.8 + 0.4 * h) + h * 37.0, r = mod(floor(y), 97.0), f = fract(y);
  float on = step(1.0 - share, hash(vec2(mod(c, 511.0), r)));
  return on * smoothstep(0.0, 0.8, f) * smoothstep(1.0, 0.93, f) * (1.0 - abs(fract(x) - 0.5) * 2.0);
}
// rings spreading where drops strike standing water: one at a time in each cell of the grid
float rings(vec2 p, float share) {
  float v = 0.0;
  for (int k = 0; k < 2; k++) {
    vec2 q = p + float(k) * vec2(0.37, 0.61), c = floor(q);
    float h = hash(c + float(k) * 19.0), a = uFront.w * 1.1 + h * 9.0, n = mod(floor(a), 61.0), f = fract(a);
    if (hash(c + n * 1.7) > share) continue;
    vec2 at = c + 0.3 + 0.4 * vec2(hash(c + n), hash(c + n + 5.0));
    float d = length(q - at), r = f * 0.3;
    v += smoothstep(0.05, 0.0, abs(d - r)) * (1.0 - f) * (1.0 - f);
  }
  return v;
}

// col: the lit picture so far; raw: the same before the night fell on it (what lightning shows)
vec3 weatherOver(vec3 col, vec3 raw, vec2 uv) {
  float wet = uAir.w;
  if (uWeather.x + uWeather.y + uWeather.z + uWeather.w + wet + uAir.z < 0.004) return col;
  vec2 px = uv * uView.xy;
  float s = uCam.z, dark = uMood.x, day = 1.0 - dark;
  vec2 world = uCam.xy + (px - uView.xy * 0.5) / s, wuv = world / uView.zw;
  float close = smoothstep(6.5, 11.0, s); // 1 among the people, 0 out over the land
  float raws = showerRaw(world), cell = mix(smoothstep(0.1, 1.1, raws), smoothstep(-1.3, 0.0, raws), close);
  float R = uWeather.x * mix(cell, 1.0, uWeather.w * 0.6 * close), S = uWeather.y * mix(cell, 1.0, 0.5 * close);
  float tall = texture(uMask, uv).a, crown = uFront.x > 0.0 ? texture(uCrown, uv).a : 0.0;
  float low = (1.0 - smoothstep(0.02, 0.2, tall)) * (1.0 - smoothstep(0.05, 0.5, crown));
  vec3 wf = texture(uWater, wuv).rgb, land = texture(uLand, wuv).rgb;
  float water = smoothstep(0.35, 0.65, wf.r) * low;
  vec3 lamp = dark > 0.0 ? texture(uLight, uv).rgb * dark : vec3(0.0);

  // wet ground: earth darkens most, and water stands in the hollows of trodden ground, giving back the grey sky
  if (wet > 0.0) {
    vec3 m = texture(uMat, wuv).rgb;
    float dry = 1.0 - water;
    col *= 1.0 - wet * dry * mix(0.1, 0.08 * m.r + 0.24 * m.g + 0.2 * m.b, low);
    if (close > 0.0) {
      vec2 hp = mat2(0.8, 0.6, -0.6, 0.8) * world;
      hp += (vec2(noise(world * 1.3), noise(world * 1.3 + 17.0)) - 0.5) * 0.4; // warped, so no puddle lies square to the map
      float hollow = noise(hp * 1.9 + 3.1) * 0.66 + noise(mat2(0.6, -0.8, 0.8, 0.6) * hp * 0.7 + 7.7) * 0.34; // small ones, in clusters
      float edge = mix(0.9, 0.68, wet);
      float pud = smoothstep(edge, edge + 0.035, hollow) * smoothstep(0.3, 0.6, m.g) * (1.0 - 0.9 * land.b) * low * dry * close;
      if (pud > 0.0) {
        vec3 sky = mix(vec3(0.5, 0.56, 0.62), vec3(0.09, 0.11, 0.18), dark) * (0.85 + 0.3 * noise(world * 0.8 + uFront.w * 0.15)) + lamp * vec3(1.5, 1.05, 0.65); // (they shine back the firelight)
        float rim = pud * (1.0 - smoothstep(edge + 0.035, edge + 0.07, hollow));
        col = mix(col, col * 0.45 + sky * 0.42, pud * 0.85) * (1.0 - rim * 0.18);
        col += rings(world * 2.6, 0.75 * R) * pud * (0.12 + 0.2 * day);
      }
    }
  }
  if (water > 0.0) {
    col += rings(world * 1.9, 0.8 * R) * water * close * smoothstep(9.0, 16.0, s) * (0.07 + 0.17 * day);
    // a high wind tears the tops off the waves on open water
    float gale = smoothstep(0.6, 1.2, uAir.x) * smoothstep(0.55, 0.85, wf.b);
    if (gale > 0.0) {
      vec2 q = vec2(dot(world, WIND) - uAir.y * 0.45, dot(world, vec2(-WIND.y, WIND.x)));
      float cap = smoothstep(0.6, 0.78, noise(q * vec2(4.2, 1.8)) * 0.5 + noise(mat2(0.8, 0.6, -0.6, 0.8) * q * 5.5 + 4.0) * 0.5) * smoothstep(0.35, 0.65, noise(world * 0.35 - WIND * uAir.y * 0.12));
      col = mix(col, vec3(0.8, 0.86, 0.88) * (0.3 + 0.7 * day), cap * gale * water * 0.42);
    }
  }

  // the light under cloud: grey, cool and dim, and darker still under a storm
  float g = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, g * vec3(0.86, 0.94, 1.07), 0.34 * R + 0.12 * uWeather.w) * (1.0 - (0.13 * R + 0.17 * uWeather.w) * (0.15 + 0.85 * day));
  // (snow falls out of a leaden sky: the white ground goes dull, so that the flakes show against it)
  col = mix(col, g * vec3(0.9, 0.96, 1.06), 0.35 * S) * (1.0 - 0.24 * S * day);

  // sheets of rain, thick and thin as the gusts bring them
  if (R > 0.0) {
    float gust = 0.45 + 1.1 * noise(world * vec2(0.13, 0.09) - WIND * uFront.w * (1.2 + uAir.x * 1.4));
    float f = streaks(px, 2.6, 34.0, 13.0, 0.3 + 0.3 * R) * 0.6 + streaks(px + 400.0, 4.3, 62.0, 11.0, 0.22 + 0.22 * R);
    vec3 drop = vec3(0.68, 0.77, 0.88) * (0.3 + 0.7 * day) + lamp * 0.6;
    col += (drop - col * 0.5) * f * R * gust * 0.2 * (0.5 + 0.5 * close);
    col = mix(col, drop * 0.72, 0.13 * R * gust * (0.6 + 0.8 * uWeather.w)); // spray hanging in the air
  }
  // snow blown along the ground in streamers, and the air white with it
  if (S > 0.0) {
    float blow = smoothstep(0.55, 1.15, uAir.x) * S;
    vec3 white = vec3(0.9, 0.93, 0.98) * (0.2 + 0.8 * day) + lamp * 0.5;
    if (blow > 0.0) {
      vec2 q = vec2(dot(world, WIND) - uAir.y * 1.5, dot(world, vec2(-WIND.y, WIND.x)));
      q.y += sin(q.x * 0.35) * 0.35;
      float st = smoothstep(0.5, 0.85, noise(q * vec2(0.3, 2.1)) * 0.6 + noise(q * vec2(0.75, 4.6) + 9.0) * 0.4);
      col = mix(col, white, st * blow * 0.5 * (1.0 - 0.6 * smoothstep(0.1, 0.5, tall)));
      col = mix(col, white * 0.9, blow * 0.3 * smoothstep(0.3, 0.75, fbm(world * 0.06 - WIND * uAir.y * 0.05)));
    }
    col = mix(col, white * 0.86, 0.12 * S);
  }
  // fog: thickest over water and in the low ground beside it, drifting, with roofs and crowns standing out of it;
  // it takes the colour of the light about it, gold at sunrise and lamplit round the fires at night
  if (uWeather.z > 0.0) {
    float lie = clamp(0.42 + 0.95 * smoothstep(0.02, 0.45, wf.b) + 0.5 * (0.45 - land.r), 0.2, 1.0);
    vec2 dr = WIND * uFront.w * 0.16;
    float n = fbm(world * 0.09 - dr * 0.5) * 0.62 + fbm(world * vec2(0.2, 0.27) - dr * 1.3 + 31.0) * 0.38;
    float d = uWeather.z * lie * smoothstep(0.24, 0.66, n + lie * 0.12);
    d *= (1.0 - 0.5 * smoothstep(0.1, 0.6, tall)) * (1.0 - 0.45 * crown);
    vec3 fogc = mix(vec3(0.78, 0.82, 0.84) + vec3(0.12, 0.04, -0.06) * uMood.y, vec3(0.1, 0.125, 0.2), dark) + lamp * vec3(0.6, 0.5, 0.4);
    col = mix(col, fogc, clamp(d * 0.86, 0.0, 0.86));
  }
  // seen from far off, the showers themselves: banks of cloud over the land, with the rain hanging below them
  float far = (1.0 - close) * max(uWeather.x, uWeather.y);
  if (far > 0.0) {
    vec2 cp = (world - WIND * uFront.y) * 0.085;
    float puff = fbm(cp), side = fbm(cp + 0.22), core = smoothstep(0.2, 1.7, raws);
    float bank = smoothstep(0.42, 0.95, core * 0.75 + (puff - 0.5) * 1.5 + 0.12) * smoothstep(0.0, 0.3, core);
    vec3 cl = mix(vec3(0.46, 0.51, 0.58), vec3(0.9, 0.92, 0.95), clamp(0.55 + (puff - side) * 3.6, 0.0, 1.0)) * (1.0 - 0.25 * uWeather.w);
    col = mix(col, cl, bank * far * 0.55);
  }
  // lightning: for a moment the land stands out as by day, and cold
  // (among the people only: out over the whole land it would light up the map)
  if (uAir.z > 0.0) col += close * (raw * vec3(0.75, 0.85, 1.1) * (0.3 + 0.4 * dark) + vec3(0.05, 0.06, 0.09)) * uAir.z * (1.0 - 0.85 * smoothstep(0.25, 0.85, g));
  return col;
}
`;

  // ---- the pictures the particles are cut from ----
  const CELLS = { puff: [0, 64], ring: [64, 64], dot: [128, 32], streak: [160, 8], line: [168, 8], leaf: [176, 32], blur: [208, 32] };
  function atlas() {
    const c = document.createElement('canvas');
    c.width = 240;
    c.height = 64;
    const g = c.getContext('2d');
    const blob = (x, y, r, a, mid = 0.55) => {
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(255,255,255,${a})`);
      gr.addColorStop(mid, `rgba(255,255,255,${a * 0.55})`);
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    };
    // a soft puff: a few overlapping blobs so it isn't a perfect disc
    blob(32, 33, 26, 0.6);
    blob(24, 27, 15, 0.4);
    blob(41, 29, 14, 0.38);
    blob(33, 40, 15, 0.32);
    // a drop breaking on the ground: a broken ring with beads thrown out round it
    g.strokeStyle = 'rgba(255,255,255,0.7)';
    g.lineWidth = 4;
    for (let k = 0; k < 5; k++) {
      g.beginPath();
      g.arc(96, 32, 19, k * 1.257, k * 1.257 + 0.75);
      g.stroke();
    }
    for (let k = 0; k < 6; k++) blob(96 + Math.cos(k * 1.05 + 0.4) * 26, 32 + Math.sin(k * 1.05 + 0.4) * 26, 4.5, 1);
    // a soft dot for flakes and sparks
    blob(144, 32, 14, 1);
    // a rain streak: thin, brightest at its head (the bottom)
    {
      const gr = g.createLinearGradient(0, 0, 0, 64);
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(0.8, 'rgba(255,255,255,0.7)');
      gr.addColorStop(1, 'rgba(255,255,255,1)');
      g.fillStyle = gr;
      g.fillRect(163, 0, 2, 64);
      g.fillStyle = 'rgba(255,255,255,0.2)';
      g.fillRect(162, 40, 4, 24);
    }
    // a length of a lightning bolt: even along it, soft across it
    {
      const gr = g.createLinearGradient(168, 0, 176, 0);
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(0.5, 'rgba(255,255,255,1)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(168, 0, 8, 64);
    }
    // a leaf, pointed at both ends, with its rib
    g.fillStyle = '#fff';
    g.beginPath();
    g.moveTo(178, 32);
    g.quadraticCurveTo(191, 20, 206, 32);
    g.quadraticCurveTo(191, 44, 178, 32);
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(178, 32);
    g.lineTo(204, 32);
    g.stroke();
    // a flake close to the eye, out of focus
    blob(224, 32, 15, 0.8, 0.75);
    return c;
  }

  // A fixed pool of particles, made once; a spent one is just made clear (alpha 0) until it is used again.
  class Pool {
    constructor(P, n, into, texture, anchorY, seed) {
      this.items = [];
      this.cur = 0;
      const ps = [];
      for (let k = 0; k < n; k++) {
        const p = new P.Particle({ texture, anchorX: 0.5, anchorY, alpha: 0 });
        this.items.push({ p, on: false, age: 0, life: 1, x: 0, y: 0, vx: 0, vy: 0, z: 0, r: 0, ph: 0, a: 0, ...(seed ? seed(k) : null) });
        ps.push(p);
      }
      into.addParticle(...ps);
    }
    // the next free one (the next in turn is taken over when none near it is free)
    take(life) {
      const n = this.items.length;
      for (let k = 0; k < 8; k++) {
        if (this.items[(this.cur + 1 + k) % n].on) continue;
        this.cur += k;
        break;
      }
      this.cur = (this.cur + 1) % n;
      const d = this.items[this.cur];
      d.on = true;
      d.age = 0;
      d.life = life;
      return d;
    }
    static off(d) {
      if (!d.on && !d.p.alpha) return;
      d.on = false;
      d.p.alpha = 0;
    }
    // ages every live one and hands it to f with how far through its life it is; true if any is left
    each(dt, f) {
      let any = false;
      for (const d of this.items) {
        if (!d.on) continue;
        d.age += dt;
        if (d.age >= d.life) {
          Pool.off(d);
          continue;
        }
        any = true;
        f(d, d.age / d.life);
      }
      return any;
    }
    clear() {
      for (const d of this.items) Pool.off(d);
    }
  }

  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (list) => list[(Math.random() * list.length) | 0];
  const AUTUMN = [0xc8742a, 0xd9a03a, 0xa8482a, 0xb88a3a, 0x8a5a30], GREEN = [0x6a8a3a, 0x86a048, 0x587a34], PETAL = [0xffe6ee, 0xffffff, 0xffd0de];

  class Weather {
    constructor(P) {
      const src = P.Texture.from(atlas()).source, T = {};
      for (const k in CELLS) T[k] = new P.Texture({ source: src, frame: new P.Rectangle(CELLS[k][0], 0, CELLS[k][1], 64) });
      const pc = () => new P.ParticleContainer({ dynamicProperties: { position: true, vertex: true, rotation: true, color: true } });
      this.smokePC = pc(); // among the things on the ground, lit and darkened with them
      this.airPC = pc(); // rain, snow and leaves, over the lit scene
      this.glowPC = pc(); // sparks and lightning
      this.glowPC.blendMode = 'add';
      const anywhere = (k) => ({ x: Math.random(), y: Math.random(), z: Math.random(), ph: k * 2.4 });
      this.smoke = new Pool(P, 2500, this.smokePC, T.puff, 0.5);
      this.splash = new Pool(P, 420, this.airPC, T.ring, 0.5);
      this.leaves = new Pool(P, 220, this.airPC, T.leaf, 0.5);
      this.rain = new Pool(P, 2000, this.airPC, T.streak, 1, anywhere);
      // flakes in depth: most of them small and far, a few near the eye, big and out of focus
      this.snow = new Pool(P, 2200, this.airPC, T.dot, 0.5, (k) => ({ ...anywhere(k), z: Math.pow(Math.random(), 1.6) }));
      this.nearSnow = new Pool(P, 70, this.airPC, T.blur, 0.5, (k) => ({ ...anywhere(k), z: rand(1.3, 2.2) }));
      this.embers = new Pool(P, 500, this.glowPC, T.dot, 0.5);
      this.bolt = new Pool(P, 150, this.glowPC, T.line, 0);
      this.t = -1;
      this.now = { rain: 0, snow: 0, fog: 0, wind: 0.35, storm: 0 };
      this.blown = 0; // how far the wind has blown since the start, in tiles
      this.drift = 0; // and the showers with it
      this.swayA = this.swayB = 0; // the trees' slow and quick sway
      this.wet = 0;
      this.flash = 0;
      this.flashAt = -9;
      this.nextFlash = 0;
      this.splashDue = 0;
      this.water = null;
    }
    // where the water is, one number a tile
    setWater(w, h, wet) {
      this.water = { w, h, wet };
    }
    // The wind at a place: gusts run over the land one after another, so a wood bends in waves
    gustAt(x, y) {
      const a = (x * WIND_X + y * WIND_Y - this.blown) * 0.16, b = (y * 0.11 - x * 0.05) + this.blown * 0.013;
      return this.now.wind * (0.72 + 0.4 * Math.sin(a + 1.4 * Math.sin(b)) * Math.sin(b * 1.7 + a * 0.31) + 0.12 * Math.sin(a * 3.1));
    }
    showerAt(x, y) {
      return smooth(-1.3, 0, showerRaw(x, y, this.drift));
    }

    // o: what map-gl was asked to show (the view, the time, the weather); trees: those drawn, for their leaves
    step(o, trees) {
      const t = o.time, dt = this.t < 0 ? 0 : Math.max(0, Math.min(0.1, t - this.t)), s = o.s, now = this.now;
      this.t = t;
      for (const k in now) now[k] = o[k] || 0;
      this.blown += dt * (0.6 + now.wind * 4.2);
      this.drift += dt * (0.5 + now.wind * 1.2);
      this.swayA += dt * (1.1 + now.wind * 1.6);
      this.swayB += dt * (1.9 + now.wind * 2.2);
      const v = { W: o.W, H: o.H, s, cx: o.W / 2 - o.camX * s, cy: o.H / 2 - o.camY * s, night: o.dark || 0, close: !!o.close, area: (o.W * o.H) / (1200 * 900), panX: 0, panY: 0 };
      // how far the view was dragged since the last frame, in pixels (a jump somewhere else doesn't count)
      if (this.seen && this.seen.s === s) {
        const dx = (o.camX - this.seen.x) * s, dy = (o.camY - this.seen.y) * s;
        if (Math.abs(dx) < o.W && Math.abs(dy) < o.H) [v.panX, v.panY] = [dx, dy];
      }
      this.seen = { x: o.camX, y: o.camY, s };
      // the ground soaks in a few seconds and takes a minute to dry
      const here = now.rain * (v.close ? this.showerAt(o.camX, o.camY) : 1);
      this.wet += dt ? Math.max(-dt / 60, Math.min(dt / 8, Math.min(1, here * 1.4) - this.wet)) : Math.min(1, here * 1.4);
      if (now.snow > 0.3 || (o.winter || 0) > 0.5) this.wet = Math.max(0, this.wet - dt / 6);
      this.slant = 0.1 + now.wind * 0.42;

      this.stepRain(v, dt);
      this.stepSnow(v, dt, t);
      this.stepLeaves(v, dt, t, o, trees);
      this.stepLightning(v, dt, t, trees);
      this.stepFires(v, dt, t, o);
      this.airPC.visible = v.close;
    }

    uniforms(u, treesOn) {
      const n = this.now;
      u.uWeather.set([n.rain, n.snow, n.fog, n.storm]);
      u.uAir.set([n.wind, this.blown, this.flash, this.wet]);
      u.uFront.set([treesOn ? 1 : 0, this.drift, this.slant, this.t % 600]);
    }

    // moves one that fills the screen (a drop, a flake) and brings it back in at the other side
    wrap(d, v, dx, dy, pad) {
      const w = v.W + pad * 2, h = v.H + pad * 2;
      d.x = (((d.x + dx / w) % 1) + 1) % 1;
      d.y = (((d.y + dy / h) % 1) + 1) % 1;
      d.p.x = d.x * w - pad;
      d.p.y = d.y * h - pad;
    }

    // the drops nearest the eye, over the sheets of rain the shader draws, and where they break on the ground
    stepRain(v, dt) {
      const rain = v.close ? this.now.rain : 0, items = this.rain.items, n = Math.min(items.length, Math.round(1000 * v.area * rain));
      const ang = -Math.atan(this.slant), dim = 1 - v.night * 0.55, tint = v.night > 0.5 ? 0x9fb4d8 : 0xd4e2f2;
      for (let k = 0; k < items.length; k++) {
        const d = items[k], p = d.p;
        if (k >= n) {
          Pool.off(d);
          continue;
        }
        d.on = true;
        const fall = (1.3 + d.z * 1.3) * v.H * dt, par = 1 + d.z * 0.35;
        this.wrap(d, v, fall * this.slant - v.panX * par, fall - v.panY * par, 60);
        p.rotation = ang;
        p.scaleX = 0.4 + d.z * 0.5;
        p.scaleY = (16 + d.z * d.z * 44) / 64;
        p.alpha = (0.1 + d.z * 0.26) * dim * this.showerAt((p.x - v.cx) / v.s, (p.y - v.cy) / v.s);
        p.tint = tint;
      }
      if (rain > 0.05 && v.s >= 10) {
        for (this.splashDue += dt * rain * 420 * v.area; this.splashDue >= 1; this.splashDue--) {
          const x = (rand(0, v.W) - v.cx) / v.s, y = (rand(0, v.H) - v.cy) / v.s, w = this.water;
          // (the rings on open water are the shader's)
          if (w && x >= 0 && y >= 0 && x < w.w && y < w.h && w.wet[(y | 0) * w.w + (x | 0)]) continue;
          if (Math.random() > this.showerAt(x, y)) continue;
          const d = this.splash.take(rand(0.16, 0.26));
          d.x = x;
          d.y = y;
          d.r = rand(0.07, 0.13);
          d.ph = rand(0, 6.28);
        }
      } else this.splashDue = 0;
      this.splash.each(dt, (d, f) => {
        const p = d.p, r = Math.max(1.6, d.r * v.s) * (0.35 + 0.65 * Math.sqrt(f));
        p.x = v.cx + d.x * v.s;
        p.y = v.cy + d.y * v.s;
        p.rotation = d.ph;
        p.scaleX = p.scaleY = r / 26;
        p.alpha = 0.75 * (1 - f) * dim;
        p.tint = 0xe2ecf6;
      });
    }

    // flakes drifting and fluttering down; in a high wind they drive across the view, drawn out along their way
    stepSnow(v, dt, t) {
      const snow = v.close ? this.now.snow : 0, wind = this.now.wind, dim = 1 - v.night * 0.45, fast = smooth(0.55, 1.15, wind);
      const move = (pool, n, size, alpha) => {
        for (let k = 0; k < pool.items.length; k++) {
          const d = pool.items[k], p = d.p;
          if (k >= n) {
            Pool.off(d);
            continue;
          }
          d.on = true;
          const z = d.z, down = (26 + z * 62) * (1 + fast * 1.6), across = wind * (26 + z * 70) * (1 + fast * 4.5), par = 0.85 + z * 0.5;
          this.wrap(d, v, across * dt - v.panX * par, down * dt - v.panY * par, 30);
          const flut = (1 - fast * 0.7) * (5 + z * 11);
          p.x += Math.sin(t * (0.8 + (k % 7) * 0.09) + d.ph) * flut + Math.sin(t * 2.1 + d.ph * 3) * flut * 0.25;
          p.y += Math.cos(t * 1.3 + d.ph * 2) * flut * 0.2;
          const sz = size(z);
          p.rotation = Math.atan2(down, across);
          p.scaleX = sz * (1 + fast * (0.7 + z * 0.7));
          p.scaleY = sz * (1 - fast * 0.45);
          p.alpha = alpha(z) * dim * Math.min(1, snow * 2);
        }
      };
      move(this.snow, Math.min(2200, Math.round(1500 * v.area * snow)), (z) => (1.5 + z * 3.4) / 13, (z) => 0.6 + z * 0.4);
      move(this.nearSnow, Math.round(Math.min(70, 40 * v.area) * snow), (z) => (4 + z * 3) / 15, () => 0.5);
    }

    // leaves off the trees in an autumn wind (blossom in spring, green leaves torn off in a storm)
    stepLeaves(v, dt, t, o, trees) {
      const wind = this.now.wind, night = 1 - v.night * 0.6;
      if (v.close && v.s >= 12 && trees.length && o.season !== 3) {
        const rate = o.season === 2 ? Math.max(0, wind - 0.25) * 34 : o.season === 0 ? (o.bloom || 0) * wind * 14 : Math.max(0, wind - 0.8) * 30;
        for (let due = rate * v.area * dt; due > 0; due--) {
          if (Math.random() > due) break;
          const tr = pick(trees), x = v.cx + tr.x * v.s, y = v.cy + tr.y * v.s;
          if (tr.sh === 1 || x < -60 || y < -60 || x > v.W + 20 || y > v.H + 20) continue; // (conifers keep their needles)
          const d = this.leaves.take(rand(2.2, 4.6)), a = rand(0, 6.28);
          d.x = tr.x + Math.cos(a) * tr.rad * 0.8;
          d.y = tr.y + Math.sin(a) * tr.rad * 0.8;
          d.vx = rand(0.7, 1.4);
          d.vy = rand(0.2, 0.7);
          d.ph = a;
          d.r = o.season === 0 ? 0.045 : rand(0.07, 0.11);
          d.p.tint = pick(o.season === 2 ? AUTUMN : o.season === 0 && wind < 0.9 ? PETAL : GREEN);
        }
      }
      this.leaves.each(dt, (d, f) => {
        // carried fast at first, then settling
        const go = this.gustAt(d.x, d.y) * 3.2 * d.vx * (1 - f * f) * dt, p = d.p, r = Math.max(2, d.r * v.s) / 14, lie = smooth(0.8, 0.9, f);
        d.x += go * WIND_X;
        d.y += go * WIND_Y + (d.vy + Math.sin(t * 3 + d.ph) * 0.5) * (1 - lie) * dt;
        p.x = v.cx + d.x * v.s;
        p.y = v.cy + d.y * v.s;
        p.rotation = d.ph + (d.age * 3.4 + Math.sin(d.age * 4 + d.ph)) * (1 - lie * 0.5);
        p.scaleX = r;
        p.scaleY = r * Math.max(lie, Math.abs(Math.cos(d.age * 6 + d.ph))); // turning over as it goes
        p.alpha = Math.min(1, f * 12, (1 - f) * 8) * night;
      });
    }

    // Lightning: now and then in a storm, most of it within the cloud, some striking a tree or the open ground.
    // One smooth pulse of light, seconds apart, never a flicker.
    stepLightning(v, dt, t, trees) {
      const storm = this.now.storm;
      if (storm < 0.5) this.nextFlash = t + rand(1.5, 5);
      else if (t >= this.nextFlash) {
        this.nextFlash = t + rand(5, 15);
        this.flashAt = t;
        this.flashA = rand(0.35, 0.6);
        if (v.close && Math.random() < 0.6) {
          this.flashA = 0.75;
          this.strike(v, trees);
        }
      }
      const f = t - this.flashAt;
      this.flash = f < 0 || f > 1.2 ? 0 : this.flashA * Math.min(1, f / 0.05) * Math.exp(-Math.max(0, f - 0.05) * 5);
      this.bolt.each(dt, (d, g) => {
        d.p.alpha = d.a * (1 - g) * (1 - g);
      });
    }
    strike(v, trees) {
      const inView = trees.map((tr) => [v.cx + tr.x * v.s, v.cy + tr.y * v.s]).filter(([x, y]) => x > 60 && y > v.H * 0.25 && x < v.W - 60 && y < v.H - 40);
      const [X, Y] = inView.length ? pick(inView) : [rand(0.1, 0.9) * v.W, rand(0.35, 0.9) * v.H];
      this.bolt.clear();
      const seg = (x0, y0, x1, y1, w, a) => {
        const len = Math.hypot(x1 - x0, y1 - y0), rot = Math.atan2(y1 - y0, x1 - x0) - Math.PI / 2;
        // a wide faint glow and a thin white heart
        for (const [k, al, tint] of [[3.4, 0.22, 0x8fa8ff], [1, 1, 0xf4f6ff]]) {
          const d = this.bolt.take(0.42), p = d.p;
          p.x = x0;
          p.y = y0;
          p.rotation = rot;
          p.scaleX = (w * k) / 4;
          p.scaleY = (len + 1) / 64;
          p.tint = tint;
          p.alpha = d.a = al * a;
        }
      };
      const run = (x0, y0, x1, y1, n, w, a, depth) => {
        const len = Math.hypot(x1 - x0, y1 - y0);
        let px = x0, py = y0;
        for (let k = 1; k <= n; k++) {
          const f = k / n, j = k < n ? (len / n) * 0.55 : 0;
          const x = x0 + (x1 - x0) * f + rand(-j, j), y = y0 + (y1 - y0) * f + rand(-j, j) * 0.5;
          seg(px, py, x, y, w * (1 - f * 0.35), a);
          if (depth && k > 2 && k < n - 1 && Math.random() < 0.3) run(x, y, x + rand(-0.22, 0.22) * len, y + rand(0.12, 0.28) * len, 5, w * 0.45, a * 0.6, 0);
          px = x;
          py = y;
        }
      };
      run(X + rand(-0.2, 0.2) * v.W, -20, X, Y, 18, 3, 1, 1);
    }

    // smoke and sparks. o.fx: [x, y (tiles), kind (0 town fire, 1 home, 2 forge or kiln, 3 a building burning), rate], o.fxN of them
    stepFires(v, dt, t, o) {
      const fx = o.fx, n = v.close ? o.fxN || 0 : 0, wind = this.now.wind, night = v.night;
      const times = (m, f) => {
        for (; m > 0; m--) if (Math.random() < m) f();
      };
      for (let e = 0; e < n; e++) {
        const ex = fx[e * 4], ey = fx[e * 4 + 1], kind = fx[e * 4 + 2], rate = fx[e * 4 + 3], ablaze = kind === 3;
        // sparks from the fire, best seen at night
        if (kind === 0 || ablaze) {
          times((ablaze ? 24 : 14 * night) * dt, () => {
            const d = this.embers.take(rand(0.8, 2.4));
            d.x = ex + rand(-0.5, 0.5) * (ablaze ? 0.9 : 0.5);
            d.y = ey + rand(-0.15, 0.15) - (ablaze ? 0.4 : 0.1);
            d.vx = rand(-0.3, 0.3);
            d.vy = -rand(0.9, 2.3);
            d.ph = rand(0, 6.283);
            d.r = rand(0.05, 0.11);
            const c = Math.random();
            d.p.tint = c < 0.3 ? 0xffe6a0 : c < 0.6 ? 0xffa040 : 0xff6a20;
          });
        }
        times(rate * dt, () => {
          const big = [1.15, 0.7, 0.85, 1.6][kind], d = this.smoke.take(rand(3.6, 5.8) * (ablaze ? 1.3 : 1));
          d.x = ex + rand(-0.075, 0.075) * big;
          d.y = ey + rand(-0.05, 0.05);
          d.r = big * rand(0.3, 0.42);
          d.vx = rand(-0.06, 0.06);
          d.vy = -rand(0.35, 0.55) * (ablaze ? 1.5 : 1);
          d.ph = rand(0, 6.283);
          d.a = [0.7, 0.6, 0.7, 0.8][kind];
          d.p.tint = [0x9a958e, 0xa4a4ae, 0x6a6662, 0x3a3532][kind];
        });
      }
      this.smokePC.visible = this.smoke.each(dt, (d, f) => {
        // rising and slowing, leaning over downwind as it climbs
        d.x += (d.vx + wind * (0.15 + f * 0.75) * (1 + wind)) * dt;
        d.y += d.vy * (1 - f * 0.6) * dt;
        d.vx *= 1 - dt * 0.5;
        const p = d.p;
        p.x = v.cx + (d.x + Math.sin(t * 0.7 + d.ph) * 0.08 * f) * v.s;
        p.y = v.cy + d.y * v.s;
        p.scaleX = p.scaleY = (d.r * (1 + f * 2.8) * v.s) / 30;
        p.rotation = d.ph + d.age * 0.25;
        p.alpha = d.a * Math.min(1, f * 8) * (1 - f) * (1 - f * 0.4);
      });
      if (!v.close) this.embers.clear();
      this.embers.each(dt, (d, f) => {
        d.x += (d.vx + wind * 0.4 * f + Math.sin(t * 5 + d.ph) * 0.35) * dt;
        d.y += d.vy * dt;
        d.vy *= 1 - dt * 0.6;
        const p = d.p;
        p.x = v.cx + d.x * v.s;
        p.y = v.cy + d.y * v.s;
        p.scaleX = p.scaleY = (Math.max(1.8, d.r * v.s) * (1 - f * 0.5)) / 12;
        p.alpha = (1 - f) * (0.6 + 0.4 * Math.sin(t * 17 + d.ph * 5)) * (0.45 + 0.55 * night);
      });
    }
  }

  return { glsl, create: (P) => new Weather(P) };
})();
