// Rivers, lakes and the sea. Two halves: field() works out from the map what each stretch of water is (which way a
// river runs and how strongly, what is a lake and what is the sea, how far out from land, where a river's silt
// clouds the water it runs into), and glsl is the part of the ground shader (map-gl.js) that paints it.
const WaterGL = (() => {
  const FAR = 30; // tiles from land beyond which the sea is as deep as it gets
  const CORE = 2.6; // water with a spot this far from land is a lake or the sea; anything narrower is a river or a pond
  const STEP4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  // the distance of every water tile from the nearest land, in tiles (1 beside the shore), up to FAR
  function fromLand(W, H, wet) {
    const d = new Float32Array(W * H), D = Math.SQRT2;
    for (let i = 0; i < W * H; i++) d[i] = wet[i] ? FAR : 0;
    const pass = (y0, y1, dy, x0, x1, dx) => {
      for (let y = y0; y !== y1; y += dy)
        for (let x = x0; x !== x1; x += dx) {
          const i = y * W + x, py = y - dy, px = x - dx, nx = x + dx;
          let v = d[i];
          const inX = px >= 0 && px < W, inN = nx >= 0 && nx < W, inY = py >= 0 && py < H;
          if (inX) v = Math.min(v, d[y * W + px] + 1);
          if (inY) {
            v = Math.min(v, d[py * W + x] + 1);
            if (inX) v = Math.min(v, d[py * W + px] + D);
            if (inN) v = Math.min(v, d[py * W + nx] + D);
          }
          d[i] = v;
        }
    };
    pass(0, H, 1, 0, W, 1);
    pass(H - 1, -1, -1, W - 1, -1, -1);
    return d;
  }

  // What the water is, tile by tile. wetAt(i) says whether a tile is water, fords lists the tiles where it can be
  // waded, hills (0..100, may be missing) how steep the land is. Gives kind (0 land, 1 sea, 2 lake, 3 river), the
  // current (fx, fy: its length is how fast it runs, 0..1), far (tiles from land), silt (0..1), shoal (0..1), next (the
  // tile it runs on to) and head (1 where a river rises).
  function field(W, H, wetAt, fords, hills) {
    const n = W * H, wet = new Uint8Array(n);
    for (let i = 0; i < n; i++) wet[i] = wetAt(i) ? 1 : 0;
    const far = fromLand(W, H, wet), kind = new Uint8Array(n);
    const round = (i, fn) => {
      const x = i % W, y = (i / W) | 0;
      for (const [a, b] of STEP4) {
        const u = x + a, v = y + b;
        if (u >= 0 && v >= 0 && u < W && v < H) fn(v * W + u);
      }
    };
    // spread out over the water from the tiles in q, a step at a time, no further than max; at(j, i) is asked at each
    const spread = (q, dist, max, may) => {
      for (let k = 0; k < q.length; k++) {
        const i = q[k];
        if (dist[i] >= max) continue;
        round(i, (j) => {
          if (!wet[j] || dist[j] >= 0 || !may(j)) return;
          dist[j] = dist[i] + 1;
          q.push(j);
        });
      }
      return q;
    };

    // broad water: near a spot well out from land, or with water most of the way round (the channels between the
    // islands of a lake belong to the lake)
    const broad = new Int32Array(n).fill(-1), cores = [], sum = new Int32Array((W + 1) * (H + 1)), R = 4;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) sum[(y + 1) * (W + 1) + x + 1] = wet[y * W + x] + sum[y * (W + 1) + x + 1] + sum[(y + 1) * (W + 1) + x] - sum[y * (W + 1) + x];
    const open = (i) => {
      const x = i % W, y = (i / W) | 0, x0 = Math.max(0, x - R), y0 = Math.max(0, y - R), x1 = Math.min(W, x + R + 1), y1 = Math.min(H, y + R + 1);
      return (sum[y1 * (W + 1) + x1] - sum[y0 * (W + 1) + x1] - sum[y1 * (W + 1) + x0] + sum[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    };
    for (let i = 0; i < n; i++) if (far[i] >= CORE || (wet[i] && open(i) > 0.5)) {
      broad[i] = 0;
      cores.push(i);
    }
    spread(cores, broad, 3, () => true);
    // each body of it: the sea if it reaches the edge of the map, or else a lake; and narrow water is a river if it
    // leads anywhere, or else a pond
    const seen = new Int32Array(n).fill(-1), off = new Int32Array(n).fill(-1);
    // how far a stretch of narrow water runs back from the broad water it opens on
    const reach = (body) => {
      const from = [];
      for (const j of body) round(j, (k) => {
        if (broad[k] < 0 || off[j] >= 0) return;
        off[j] = 1;
        from.push(j);
      });
      const all = spread(from, off, Infinity, (j) => broad[j] < 0);
      return off[all[all.length - 1]];
    };
    for (let i = 0; i < n; i++) {
      if (!wet[i] || seen[i] >= 0) continue;
      const isBroad = broad[i] >= 0;
      seen[i] = 0;
      const body = spread([i], seen, Infinity, (j) => broad[j] >= 0 === isBroad);
      let edge = false, big = 0; // (big: the kind of broad water a small nook opens on)
      for (const j of body) {
        const x = j % W, y = (j / W) | 0;
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) edge = true;
        if (!isBroad) round(j, (k) => { if (broad[k] >= 0) big = k + 1; });
      }
      const k = isBroad ? (edge ? 1 : 2) : edge ? 1 : big ? (reach(body) <= 3 ? -big : 3) : body.length < 5 ? 2 : 3;
      for (const j of body) kind[j] = k > 0 ? k : 0;
      if (k < 0) for (const j of body) broad[j] = k; // a nook: settled below, once its neighbour is known
    }
    for (let i = 0; i < n; i++) if (wet[i] && !kind[i]) kind[i] = kind[-broad[i] - 1] || 2;

    // the way down to the sea: every river and lake tile runs to the neighbour nearest the sea by water
    const down = new Int32Array(n).fill(-1), q = [], head = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (kind[i] === 1) {
      down[i] = 0;
      q.push(i);
    }
    spread(q, down, Infinity, () => true);
    const next = new Int32Array(n).fill(-1);
    for (const i of q) if (down[i] > 0) round(i, (j) => {
      // (in broad water, away from the bank rather than along it)
      if (wet[j] && down[j] >= 0 && down[j] < down[i] && (next[i] < 0 || far[j] > far[next[i]])) next[i] = j;
    });
    // how much river lies upstream of each tile, and where a river comes out into a lake or the sea
    const flow = new Float32Array(n), mouths = [];
    for (let k = q.length - 1; k >= 0; k--) {
      const i = q[k], j = next[i];
      if (j < 0) continue;
      if (kind[i] === 3) flow[i] += 1;
      flow[j] += flow[i];
      if (kind[i] === 3 && kind[j] !== 3) mouths.push([j, flow[i]]);
    }

    // a river's head: the tip of the water, with land on every side but the one it leaves by
    for (let i = 0; i < n; i++) {
      if (kind[i] !== 3 || next[i] < 0) continue;
      let c = 0;
      round(i, (j) => { c += wet[j]; });
      if (c === 1) head[i] = 1;
    }

    // the current: from a couple of tiles upstream to a couple downstream, faster in the hills and at the fords
    const fx = new Float32Array(n), fy = new Float32Array(n), shoal = new Float32Array(n);
    for (const i of fords || []) shoal[i] = 1;
    const rx = new Float32Array(n), ry = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (kind[i] !== 3 || next[i] < 0) continue;
      let j = next[i];
      if (next[j] >= 0) j = next[j];
      const x = (j % W) - (i % W), y = ((j / W) | 0) - ((i / W) | 0);
      const l = Math.hypot(x, y) || 1;
      rx[i] = x / l;
      ry[i] = y / l;
    }
    for (let i = 0; i < n; i++) {
      if (kind[i] !== 3) continue;
      const x = i % W, y = (i / W) | 0;
      let a = 0, b = 0, wide = 0, c = 0;
      for (let v = -1; v <= 1; v++)
        for (let u = -1; u <= 1; u++) {
          if (x + u < 0 || y + v < 0 || x + u >= W || y + v >= H) continue;
          const j = (y + v) * W + x + u, w = (u ? 1 : 2) * (v ? 1 : 2);
          a += rx[j] * w;
          b += ry[j] * w;
          if (wet[j]) {
            wide += far[j];
            c++;
          }
        }
      const l = Math.hypot(a, b);
      if (l < 0.01) continue; // no way out: standing water
      // (it slackens where the river opens out into a pool)
      const v = Math.min(1, 0.55 + (hills ? hills[i] / 250 : 0.1) + 0.25 * shoal[i]) * Math.min(1, Math.pow(1.35 / (wide / c), 1.5));
      fx[i] = (a / l) * v;
      fy[i] = (b / l) * v;
    }

    // it runs on a little way into the lake or the sea, spreading and dying away
    for (const [m] of mouths) {
      let a = 0, b = 0;
      round(m, (j) => {
        if (kind[j] !== 3 || next[j] !== m) return;
        a += fx[j];
        b += fy[j];
      });
      const v = Math.min(0.8, Math.hypot(a, b)), l = Math.hypot(a, b) || 1, mx = m % W, my = (m / W) | 0;
      for (let y = Math.max(0, my - 5); y <= Math.min(H - 1, my + 5); y++)
        for (let x = Math.max(0, mx - 5); x <= Math.min(W - 1, mx + 5); x++) {
          const i = y * W + x, along = ((x - mx) * a + (y - my) * b) / l, off = Math.abs((x - mx) * b - (y - my) * a) / l;
          if (kind[i] === 3 || !wet[i] || along < -1) continue;
          const k = v * Math.max(0, 1 - Math.max(0, along) / 5) * Math.max(0, 1 - off / (1.6 + Math.max(0, along) * 0.35));
          if (k <= Math.hypot(fx[i], fy[i])) continue;
          fx[i] = (a / l) * k;
          fy[i] = (b / l) * k;
        }
    }

    // the silt a river carries out: thickest at the mouth, thinning away over a dozen tiles
    const silt = new Float32Array(n);
    for (const [m, f] of mouths) {
      const size = Math.min(1, 0.25 + Math.sqrt(f) / 14), reach = 3 + size * 9, dist = new Map([[m, 0]]), out = [m];
      for (let k = 0; k < out.length; k++) {
        const i = out[k], d = dist.get(i);
        silt[i] = Math.max(silt[i], size * Math.pow(1 - d / reach, 1.4));
        if (d + 1 < reach) round(i, (j) => {
          if (!wet[j] || kind[j] === 3 || dist.has(j)) return;
          dist.set(j, d + 1);
          out.push(j);
        });
      }
    }
    return { kind, fx, fy, far, silt, shoal, next, head };
  }

  // the field as two pictures, one texel a tile. flow: r, g the current (half is still), b how far from land (as a
  // square root). body: r inland (a lake
  // or a river, not the sea), g silt, b shoal. What lies on the water runs on over the banks for two tiles, so
  // the smoothing between tiles doesn't thin it out along the edge.
  function pictures(W, H, f, flow, body) {
    const n = W * H, val = [f.fx.slice(), f.fy.slice(), new Float32Array(n), f.silt.slice(), f.shoal.slice()];
    let known = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      known[i] = f.kind[i] ? 1 : 0;
      val[2][i] = f.kind[i] > 1 ? 1 : 0;
    }
    for (let step = 0; step < 2; step++) {
      const was = known.slice();
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          if (was[i]) continue;
          let c = 0;
          const sum = [0, 0, 0, 0, 0];
          for (let v = -1; v <= 1; v++)
            for (let u = -1; u <= 1; u++) {
              if (x + u < 0 || y + v < 0 || x + u >= W || y + v >= H) continue;
              const j = i + v * W + u;
              if (!was[j]) continue;
              c++;
              for (let k = 0; k < 5; k++) sum[k] += val[k][j];
            }
          if (!c) continue;
          for (let k = 0; k < 5; k++) val[k][i] = sum[k] / c;
          known[i] = 1;
        }
    }
    for (let i = 0; i < n; i++) {
      const k = i * 4;
      flow[k] = Math.round(128 + val[0][i] * 127);
      flow[k + 1] = Math.round(128 + val[1][i] * 127);
      flow[k + 2] = Math.sqrt(f.far[i] / FAR) * 255;
      flow[k + 3] = 255;
      body[k] = val[2][i] * 255;
      body[k + 1] = val[3][i] * 255;
      body[k + 2] = val[4][i] * 255;
      body[k + 3] = 255;
    }
  }

  // needs hash, noise, fbm, the camera and mood uniforms, uWater and uShore (map-gl.js)
  const glsl = `
uniform sampler2D uFlow; // one texel a tile: r, g which way the water runs and how fast, b how far out from land
uniform sampler2D uBody; // one texel a tile: r inland water (not the sea), g silt from a river, b shoal (a ford)
float gEmit = 0.0; // light given off (not lit): moon glints

float shoreD(vec2 world) { return texture(uShore, world / uView.zw).r * 6.0 - 3.0; }

// the sea's swell: long crests lying across the wind, with a second train across them and a chop on top
float swellH(vec2 p, float t) {
  vec2 q = vec2(p.x * 0.944 + p.y * 0.33, p.y * 0.944 - p.x * 0.33);
  q.x += (noise(p * 0.45) - 0.5) * 1.6; // (bent, so no crest is a straight line)
  return noise(vec2(q.x * 1.5 - t * 0.55, q.y * 0.5)) * 0.55
       + noise(vec2(q.x * 1.9 + q.y * 1.3 - t * 0.6, q.y * 1.1 - q.x * 0.6)) * 0.28
       + noise(q * 4.3 + vec2(-t * 0.9, t * 0.3)) * 0.13;
}
// still water: small ripples with no way of their own
float lapH(vec2 p, float t) {
  return noise(p * 1.7 + vec2(t * 0.22, t * 0.16)) * 0.5 + noise(p * 3.3 - vec2(t * 0.2, -t * 0.27)) * 0.35;
}
// the grain of running water, drawn out along the current
float streak(vec2 p, vec2 dir) {
  float v = 0.0;
  for (int k = -2; k <= 2; k++) v += noise(p * 5.5 + dir * float(k) * 0.95);
  return v * 0.2;
}

vec3 waterAt(vec2 world, float s, float t, float day) {
  vec2 wuv = world / uView.zw;
  float sd = shoreD(world);
  vec3 wf = texture(uWater, wuv).rgb, fl = texture(uFlow, wuv).rgb, bd = texture(uBody, wuv).rgb;
  float fish = wf.g, open = wf.b;
  vec2 cur = (fl.rg - 0.50196) * 2.0;
  float speed = length(cur), river = smoothstep(0.08, 0.34, speed);
  float lake = bd.r * (1.0 - river), sea = (1.0 - bd.r) * (1.0 - river);
  float close = smoothstep(7.0, 14.0, s), warm = uMood.y, dark = uMood.x;

  // how deep: by the shore line close in, by the distance from land further out, over an uneven bottom
  float out1 = fl.b * fl.b * ${FAR.toFixed(1)} - 0.5;
  float deep = mix(max(sd, 0.0), max(out1, 0.0), smoothstep(1.6, 2.7, sd));
  float bottom = fbm(world * 0.13 + 4.0);
  deep *= 0.55 + 0.9 * bottom;
  deep *= 1.0 + 0.8 * bd.r * smoothstep(9.0, 4.0, s); // (from high up a lake is seen for its depths, not its edge)

  // the sea: pale green over the sand, turquoise, then blue, then dark where the shelf falls away
  vec3 cs = mix(vec3(0.42, 0.69, 0.64), vec3(0.17, 0.47, 0.58), smoothstep(0.0, 1.5, deep));
  cs = mix(cs, vec3(0.105, 0.315, 0.485), smoothstep(1.2, 5.5, deep));
  cs = mix(cs, vec3(0.06, 0.205, 0.37), smoothstep(5.0, 17.0, deep));
  // a lake: clear and green at the edge, dark and still in the middle
  vec3 cl = mix(vec3(0.41, 0.58, 0.46), vec3(0.17, 0.41, 0.43), smoothstep(0.0, 1.2, deep));
  cl = mix(cl, vec3(0.075, 0.235, 0.31), smoothstep(0.9, 4.2, deep));
  // a river: brown-green over its gravel, deeper down the middle
  // (bluer from high up, where a brown thread would pass for a road)
  vec3 cr = mix(vec3(0.44, 0.52, 0.41), vec3(0.17, 0.39, 0.43), smoothstep(0.0, 0.45, sd));
  cr = mix(cr, vec3(0.105, 0.30, 0.39), smoothstep(0.45, 1.2, sd));
  cr = mix(vec3(0.17, 0.43, 0.58), cr, smoothstep(4.0, 15.0, s));
  vec3 c = cs * sea + cl * lake + cr * river;

  // the bottom seen through the shallows: weed and rock in dark patches, bars of pale sand
  float see = (1.0 - river) * smoothstep(0.12, 0.5, sd) * (1.0 - smoothstep(1.8, 4.5, deep));
  if (see > 0.0) {
    vec2 q = mat2(0.8, 0.6, -0.6, 0.8) * world; // (turned, so no patch lies square to the map)
    float patchy = fbm(q * 0.85 + vec2(noise(world * 1.1), noise(world * 1.1 + 31.0)) * 0.6 + 21.0) * 1.03;
    c = mix(c, c * vec3(0.62, 0.76, 0.70), smoothstep(0.5, 0.72, patchy) * see * 0.75 * (1.0 - 0.8 * uMood2.w));
    c = mix(c, c * vec3(1.2, 1.13, 1.04) + 0.015, smoothstep(0.42, 0.28, patchy) * see * 0.6);
  }
  // silt: the brown water a river brings down, drifting and curling as it thins
  if (bd.g > 0.01) {
    float curl = fbm(world * 0.6 + vec2(noise(world * 0.4 + t * 0.03), noise(world * 0.4 - t * 0.03 + 9.0)) * 1.6);
    c = mix(c, vec3(0.42, 0.47, 0.37), smoothstep(0.05, 0.75, bd.g * (0.45 + 1.1 * curl)) * 0.62 * (1.0 - river));
  }
  // fished-out water is greyer
  float avg = (c.r + c.g + c.b) / 3.0;
  c = mix(c, vec3(avg, avg, avg + 0.02), (1.0 - fish) * 0.35);

  vec3 L = normalize(vec3(-0.5, -0.6, 0.62)), n = vec3(0.0, 0.0, 1.0);
  float broad = 1.0 - river, foam = 0.0;
  // (gustier or stormier weather roughens the open water)
  float blow = 0.7 + 0.5 * uAir.x;
  if (broad > 0.01) {
    // the surface, lit from the top left like the rest of the map (the waves keep to a dozen pixels or more across
    // when far out, so open sea doesn't turn to grain)
    vec2 p = world * clamp(s / 12.0, 0.2, 0.9);
    float e = 0.2, hx, hy;
    if (bd.r > 0.5) {
      hx = lapH(p - vec2(e, 0.0), t) - lapH(p + vec2(e, 0.0), t);
      hy = lapH(p - vec2(0.0, e), t) - lapH(p + vec2(0.0, e), t);
      // cat's paws: the breeze ruffles a lake in patches, and lies glassy between them
      float paw = smoothstep(0.35, 0.65, noise(world * 0.22 - vec2(0.944, 0.33) * uAir.y * 0.06));
      float amp = (0.25 + 0.75 * paw) * blow * 0.75;
      hx *= amp;
      hy *= amp;
      c *= 1.03 - 0.06 * paw;
    } else {
      float amp = blow * (0.55 + 0.45 * smoothstep(0.4, 0.9, open));
      hx = (swellH(p - vec2(e, 0.0), t) - swellH(p + vec2(e, 0.0), t)) * amp;
      hy = (swellH(p - vec2(0.0, e), t) - swellH(p + vec2(0.0, e), t)) * amp;
    }
    n = normalize(vec3(hx * broad, hy * broad, e * 2.4));
    float fade = clamp((s - 2.0) / 8.0, 0.35, 1.0);
    c *= 1.0 + (max(dot(n, L), 0.0) - 0.64) * 0.34 * fade;
    // the sky given back: more off the slopes that face away
    vec3 sky = mix(vec3(0.60, 0.71, 0.80), vec3(0.95, 0.66, 0.46), warm);
    c = mix(c, sky, clamp(0.05 + (n.y * 0.5 + 0.06) * 0.35, 0.0, 0.2) * broad * day * uMood2.z);
    float spec = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 150.0);
    c += vec3(1.0, 0.97, 0.88) * spec * 0.2 * smoothstep(0.3, 0.75, noise(world * 7.0 + t * 0.8)) * broad * uMood2.z * (0.25 + 0.75 * day) * clamp((s - 2.0) / 5.0, 0.0, 1.0);
    vec2 dv = (world - uCam.xy) * s / uView.y;
    // the low sun lays a glittering path across the water
    if (warm > 0.0 && day > 0.2) {
      vec2 to = normalize(uSun.xy + vec2(0.0001));
      float glit = pow(max(dot(n, normalize(vec3(to * 0.9, 0.5) + vec3(0.0, 0.0, 1.0))), 0.0), 40.0);
      float path = smoothstep(-0.5, 0.75, dot(dv, to)) * smoothstep(0.75, 0.1, abs(dot(dv, vec2(-to.y, to.x))));
      c += vec3(1.0, 0.66, 0.34) * glit * path * smoothstep(0.3, 0.8, noise(world * 2.6 + t * 0.6)) * warm * day * 0.55 * broad * uMood2.z;
    }
    // by night the moon glints on the open water, high and cool (kept bright through the dark by the post pass)
    if (uMoon.z > 0.0) {
      float ms = pow(max(dot(n, normalize(normalize(vec3(uMoon.xy, 0.55)) + vec3(0.0, 0.0, 1.0))), 0.0), 120.0);
      float sparkle = smoothstep(0.2, 0.85, noise(world * 3.0 + t * 0.7));
      // (most on the moon's side of the view, a path of light; few when far out, where they'd be a scatter of dots)
      float path = 0.3 + 0.7 * smoothstep(-0.4, 0.7, dot(dv, normalize(uMoon.xy)));
      gEmit += ms * sparkle * path * uMoon.z * smoothstep(0.15, 0.6, open) * broad * clamp((s - 6.0) / 14.0, 0.0, 1.0) * (1.0 - uMood2.w * 0.6);
    }
    // sunlight dancing on the bottom in the shallows
    float ca = abs(noise(world * 2.4 + t * 0.35) - noise(world * 3.1 - t * 0.28));
    c += vec3(0.045, 0.055, 0.04) * smoothstep(0.09, 0.0, ca) * (1.0 - smoothstep(0.1, 1.5, sd)) * broad * day * uMood2.z * clamp((s - 5.0) / 6.0, 0.0, 1.0);
  }

  // running water: streaks carried down by the current. Two copies of the grain, each let go and taken up again in
  // turn, so it is always moving and never drawn out of shape
  if (river > 0.01) {
    vec2 dir = cur / max(speed, 0.001);
    float g = 0.5, fine = 0.5, mid = smoothstep(0.05, 0.4, sd);
    if (s > 5.0) {
      g = fine = 0.0;
      for (int k = 0; k < 2; k++) {
        float f = fract(t * 0.42 + float(k) * 0.5 + noise(world * 0.4) * 0.7);
        float w = 1.0 - abs(2.0 * f - 1.0);
        vec2 at = world - cur * (f - 0.5) * 2.6 + float(k) * 7.3;
        g += streak(at, dir) * w;
        if (s > 14.0) fine += streak(at * 2.7, dir) * w; else fine += 0.5 * w;
      }
    }
    float show = river * smoothstep(5.0, 11.0, s);
    c *= 1.0 + ((g - 0.5) * 0.6 + (fine - 0.5) * 0.5) * show * (0.4 + 0.6 * mid);
    c += vec3(0.75, 0.84, 0.86) * smoothstep(0.58, 0.74, g * 0.55 + fine * 0.45) * 0.34 * show * mid * (0.35 + 0.65 * day) * (0.5 + 0.5 * uMood2.z);
    // gravel on the bed by the banks
    float grav = noise(world * 9.0) * 0.6 + noise(world * 17.0) * 0.4;
    c *= 1.0 + (grav - 0.5) * 0.4 * (1.0 - smoothstep(0.05, 0.45, sd - bd.b * 0.35)) * river * smoothstep(14.0, 26.0, s);
    // a ford: shallow over pale stones, the water breaking white as it runs across
    if (bd.b > 0.02) {
      float sh = smoothstep(0.15, 0.8, bd.b) * river;
      c = mix(c, vec3(0.50, 0.53, 0.42) * (0.86 + 0.28 * grav), sh * 0.5);
      foam = max(foam, smoothstep(0.52, 0.66, g * 0.4 + fine * 0.4 + noise(world * 13.0) * 0.2) * sh * 0.55 * smoothstep(5.0, 11.0, s));
    }
  }

  // the bank's own shade on still and running water, on the side the light comes from
  float inland = 1.0 - sea;
  if (inland > 0.01 && s > 5.0) c *= 1.0 - 0.3 * inland * day * smoothstep(0.02, -0.1, shoreD(world + L.xy * 0.24)) * smoothstep(5.0, 10.0, s);

  // where water meets land. The sea: breakers rolling in, each a sharp white front with lace trailing behind it,
  // and the last of the wave running up the sand and back. Rivers and lakes: only a thin, broken line of light
  float brk = noise(world * 1.7 + vec2(t * 0.25, 0.0));
  float lap = smoothstep(0.075, 0.015, sd - (brk - 0.5) * 0.05) * smoothstep(0.3, 0.7, brk + 0.12);
  foam = max(foam, lap * inland * 0.38);
  if (sea > 0.01) {
    float surf = sea * smoothstep(0.3, 0.68, open) * clamp(0.65 + 0.45 * uAir.x, 0.0, 1.2);
    float run = sin(t * 0.8 + noise(world * 0.35) * 9.0) * 0.06 * surf;
    foam = max(foam, smoothstep(0.15 + run, 0.02 + run * 0.6, sd - (brk - 0.5) * 0.09) * sea * (0.5 + 0.25 * surf));
    if (s > 4.0 && sd < 2.2) {
      float lace = noise(world * 6.3 + 3.0) * 0.6 + noise(world * 12.0) * 0.4;
      float ph = sd * 0.85 + t * 0.13 + noise(world * 0.42) * 1.5, x = fract(ph); // 0 at the front of a wave, 1 far behind it
      float along = smoothstep(0.38, 0.6, noise(world * 0.6 + floor(ph) * 5.7)); // each breaks here and there, not all along
      float front = smoothstep(0.0, 0.03, x) * smoothstep(0.13, 0.04, x);
      float trail = smoothstep(0.45, 0.05, x) * smoothstep(0.46, 0.62, lace + 0.1 - x * 0.35);
      float zone = smoothstep(1.9, 0.7, sd) * smoothstep(0.02, 0.12, sd);
      foam = max(foam, max(front * (0.55 + 0.45 * lace), trail * 0.55) * along * zone * surf * clamp((s - 4.0) / 6.0, 0.0, 1.0));
      // the wave stands up dark just before it breaks
      c *= 1.0 - smoothstep(0.86, 1.0, x) * along * zone * surf * 0.16 * close;
    }
  }
  c = mix(c, vec3(0.87, 0.93, 0.93), clamp(foam, 0.0, 0.92));
  // a slow sheen across open water
  c *= 1.0 + (fbm(world * 0.15 + vec2(t * 0.02, 0.0)) - 0.5) * 0.12 * broad;
  // winter: open water dark and still, its colour gone to slate
  c = mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))) * vec3(0.72, 0.98, 1.22), uMood2.w * 0.6);
  c *= 1.0 - uMood2.w * 0.25;
  return c;
}
`;

  return { field, pictures, glsl, FAR };
})();
if (typeof module !== 'undefined') module.exports = WaterGL;
