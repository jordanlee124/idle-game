// Hills and mountains, for the eye only: the simulation's gentle "lie of the land" (0..100 a tile) made into land
// one can see. On the graphics card, once a world, a relief picture is worked out from it: smooth downs, spurs and
// gullies on the slopes, sharp ridges where it is highest, flat ground by the water. Each frame the ground pass
// lights it, throws the hills' shadows, bares the rock on the crests and leaves snow lying on the tops.
// tribe-map.js strews boulders, scree and heather on the high ground in the close-up squares (strew, below).
const Hills = (() => {
  const PX = 6; // relief pixels a tile
  const RISE = 3; // how many tiles high the relief's 1 stands
  const SLOPE = 2.4; // the steepest slope the picture can hold (tiles up a tile across)
  const TOP = 1.5; // the highest the relief goes

  const noise = `
float hHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float hNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hHash(i), hHash(i + vec2(1.0, 0.0)), u.x), mix(hHash(i + vec2(0.0, 1.0)), hHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
const mat2 hTurn = mat2(0.8, 0.6, -0.6, 0.8);
`;

  // red and green the slope (across, down), blue how craggy, alpha how high (of TOP)
  const bakeFrag = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform sampler2D uLand;  // red: the lie of the land, one texel a tile
uniform sampler2D uShore; // red: the distance from the shore (tiles, +3 .. -3, water positive)
uniform vec4 uSize;       // the world's width and height in tiles
${noise}
// a noise of slopes rather than heights: its folds run every way, so no ridge follows the tile grid
vec2 hDir(vec2 p) { float a = hHash(p) * 6.2832; return vec2(cos(a), sin(a)); }
float gNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return clamp(0.5 + 0.72 * mix(mix(dot(hDir(i), f), dot(hDir(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
    mix(dot(hDir(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)), dot(hDir(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x), u.y), 0.0, 1.0);
}
// a smooth curve through the tiles, so no facets show in the light
float lie(vec2 w) {
  vec2 p = w - 0.5, i = floor(p), f = p - i;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec4 wx = vec4(w0.x, w1.x, w2.x, w3.x), wy = vec4(w0.y, w1.y, w2.y, w3.y);
  ivec2 top = ivec2(uSize.xy) - 1;
  float h = 0.0;
  // (tile by tile: the card's own blending between texels is too coarse here, and shows as a weave on the slopes)
  for (int y = 0; y < 4; y++)
    for (int x = 0; x < 4; x++) h += wx[x] * wy[y] * texelFetch(uLand, clamp(ivec2(i) + ivec2(x, y) - 1, ivec2(0), top), 0).r;
  return h;
}
// how high the ground stands (x) and how craggy it is (y)
vec2 heightAt(vec2 w) {
  float base = lie(w);
  float dry = smoothstep(0.1, 2.9, 3.0 - texture(uShore, w / uSize.xy).r * 6.0);
  float mount = smoothstep(0.62, 0.97, base) * dry, slope = smoothstep(0.12, 0.5, base) * dry;
  // ridges: the folds of a slow noise, each finer set clinging to the crests of the one before
  vec2 p = (w + vec2(gNoise(w * 0.21 + 3.1), gNoise(w * 0.21 + 47.7)) * 3.0) * 0.19;
  float ridge = 0.0, amp = 0.55, keep = 1.0;
  for (int k = 0; k < 4; k++) {
    float r = 1.0 - abs(2.0 * gNoise(p) - 1.0);
    r *= r * keep;
    ridge += r * amp;
    keep = clamp(r * 1.6, 0.0, 1.0);
    amp *= 0.5;
    p = hTurn * p * 2.1 + 13.7;
  }
  // the downs: soft swells, with gullies running into them
  float swell = gNoise(hTurn * w * 0.24 + 20.0) - 0.5, gully = abs(gNoise(w * 0.38 + 71.0) - 0.5) * 1.4 - 0.15;
  float h = base * mix(0.45, 0.8, dry) + slope * (swell * 0.16 + gully * 0.12 * (1.0 - mount)) + mount * ridge * 0.72;
  return vec2(h, mount * smoothstep(0.1, 0.6, ridge));
}
void main() {
  vec2 w = vUV * uSize.xy;
  float e = 0.12;
  vec2 c = heightAt(w);
  vec2 g = vec2(heightAt(w + vec2(e, 0.0)).x - heightAt(w - vec2(e, 0.0)).x, heightAt(w + vec2(0.0, e)).x - heightAt(w - vec2(0.0, e)).x) / (2.0 * e) * ${RISE.toFixed(1)};
  finalColor = vec4(clamp(g / ${(2 * SLOPE).toFixed(2)} + 0.5, 0.0, 1.0), clamp(c.y, 0.0, 1.0), clamp(c.x / ${TOP.toFixed(2)}, 0.0, 1.0));
}`;

  // for the passes that draw the land: hillLight for whatever stands on it, hillGround for the ground itself
  const glsl = `${noise}
uniform sampler2D uRelief;
uniform sampler2D uTame; // red: how settled a tile is; houses stand on levelled ground, clear of rock
uniform vec4 uHill; // how high the snow lies down to (the relief's height), how strong it all is (0: no relief yet)
vec4 hillAt(vec2 world) {
  vec4 r = texture(uRelief, world / uView.zw);
  return vec4((r.rg - 0.5) * ${(2 * SLOPE).toFixed(2)}, r.b, r.a * ${TOP.toFixed(2)});
}
// the light on a slope, 1 on the flat
float hillLit(vec2 slope) {
  vec3 L = normalize(vec3(uSun.xy, 0.55 + uSun.z));
  float l = dot(normalize(vec3(-slope, 1.0)), L) / L.z;
  return 1.0 + (clamp(l, 0.42, 1.34) - 1.0) * uSun.w;
}
// 1 in the shadow of higher ground toward the sun
float hillShade(vec2 world, float h) {
  float rise = 0.38 + uSun.z * 1.1, sh = 0.0; // how fast the sun's rays climb, tiles a tile
  for (float k = 1.0; k <= 7.0; k += 1.0) {
    float d = k * (0.35 + k * 0.07);
    sh = max(sh, (texture(uRelief, (world + uSun.xy * d) / uView.zw).a * ${TOP.toFixed(2)} - h) * ${RISE.toFixed(1)} - d * rise);
  }
  return smoothstep(0.0, 0.45, sh);
}
float hillLight(vec2 world) {
  vec4 r = hillAt(world);
  return mix(1.0, hillLit(r.xy * 0.7 * (1.0 - 0.7 * texture(uTame, world / uView.zw).r)), uHill.y);
}
// earth: what the ground is made of (r grass, g bare earth, b sand); winter: how much snow lies on everything
vec3 hillGround(vec3 col, vec2 world, vec3 earth, float winter, float s) {
  vec4 r = hillAt(world);
  float tame = smoothstep(0.0, 0.9, texture(uTame, world / uView.zw).r);
  vec2 slope = r.xy * (1.0 - 0.55 * smoothstep(0.1, 0.7, earth.g)) * (1.0 - 0.75 * tame); // fields and trodden ground lie smoother
  slope *= 1.0 + 0.35 * smoothstep(7.0, 3.0, s); // seen from far up, a little steeper than life
  float steep = length(slope), wild = smoothstep(0.55, 0.92, earth.r) * (1.0 - tame);
  float close = smoothstep(7.0, 20.0, s);
  // the turf: lusher in the hollows, dry and pale on the heights
  float up = smoothstep(0.35, 0.95, r.w);
  col *= mix(vec3(1.0), mix(vec3(0.93, 0.98, 0.95), vec3(1.13, 1.05, 0.93), up), (1.0 - winter) * wild);
  // rock, where it is craggy and steep, ragged at its edge
  float rag = hNoise(world * 1.3 + 9.0) * 0.6 + hNoise(world * 3.7 + 31.0) * 0.4;
  float rock = smoothstep(0.32, 0.62, r.z * 0.75 + steep * 0.22 + (rag - 0.5) * 0.55) * smoothstep(0.12, 0.3, r.z) * wild;
  // snow on the tops: down to the slopes in spring and autumn, only the highest crests in summer
  float cap = smoothstep(0.0, 0.10, r.w - uHill.x + (rag - 0.5) * 0.22 - max(steep - 0.8, 0.0) * 0.12) * wild * (1.0 - winter);
  // in winter only the steepest faces shake off the snow
  float bare = rock * mix(1.0, 0.75 * smoothstep(0.45, 1.1, steep + (rag - 0.5) * 0.5), winter);
  if (bare > 0.0) {
    // beds of stone lying aslant, split by cracks
    vec2 q = world + (hNoise(world * 0.8) - 0.5) * 0.9;
    float bed = hNoise(vec2(dot(q, vec2(0.45, 0.89)) * 4.2, dot(q, vec2(0.89, -0.45)) * 0.8));
    float grit = hNoise(world * 9.0), tone = hNoise(world * 0.23 + 60.0);
    vec3 stone = mix(vec3(0.50, 0.485, 0.455), vec3(0.60, 0.565, 0.50), tone) * (0.80 + bed * 0.34 + (grit - 0.5) * 0.16 * close);
    if (close > 0.0) {
      // broken into blocks, each tilting its own way to the light, with dark cracks between
      vec2 v = q * 1.7, vi = floor(v), at = vi;
      float near = 9.0, next = 9.0;
      for (float y = -1.0; y <= 1.0; y += 1.0)
        for (float x = -1.0; x <= 1.0; x += 1.0) {
          vec2 c = vi + vec2(x, y), o = c + vec2(hHash(c + 3.7), hHash(c + 19.3)) - v;
          float d = dot(o, o);
          if (d < near) { next = near; near = d; at = c; } else next = min(next, d);
        }
      float gap = sqrt(next) - sqrt(near);
      stone *= (0.88 + 0.24 * hHash(at + 7.1)) * (1.0 - 0.5 * close * smoothstep(0.09, 0.0, gap));
      slope += (vec2(hHash(at + 41.0), hHash(at + 57.0)) - 0.5) * 0.9 * close * bare * (1.0 - cap);
      // lichen and moss in patches
      stone = mix(stone, vec3(0.45, 0.48, 0.32), 0.45 * close * smoothstep(0.58, 0.75, hNoise(world * 1.9 + 80.0)));
    }
    col = mix(col, stone, bare);
  }
  col = mix(col, vec3(0.93, 0.95, 0.98), cap * 0.94);
  float shade = hillShade(world, r.w) * uSun.w * (1.0 - tame);
  float lit = min(hillLit(slope), 1.34 - 0.36 * max(winter, cap)); // snow is as bright as it gets lying flat
  vec3 to = col * lit;
  to = mix(to, to * vec3(0.60, 0.66, 0.80), shade * 0.75); // shadows a little blue, from the sky
  return mix(col, to, uHill.y);
}
`;

  // How settled the land is, one texel a tile: full by every building, fading out over a few tiles. Returns the
  // tiles that turned from wild to settled or back (their boulders come or go), or null if nothing changed.
  let tameCanvas = null, tameTex = null, tame = null, tameKey = '';
  function setTame(W, H, buildings) {
    let sum = 0;
    for (const b of buildings) sum = (Math.imul(sum, 31) + ((b.x * 512 + b.y) | 0)) | 0;
    const key = `${W}|${H}|${buildings.length}|${sum}`;
    if (key === tameKey || !tameTex) return null;
    tameKey = key;
    const was = tame && tame.length === W * H ? tame : new Uint8Array(W * H), now = new Uint8Array(W * H), R = 5;
    for (const b of buildings) {
      const bx = Math.floor(b.x), by = Math.floor(b.y);
      for (let y = Math.max(0, by - R); y <= Math.min(H - 1, by + R); y++)
        for (let x = Math.max(0, bx - R); x <= Math.min(W - 1, bx + R); x++) {
          const v = Math.max(0, Math.min(1, (R + 0.5 - Math.hypot(x - bx, y - by)) / 3)) * 255;
          if (v > now[y * W + x]) now[y * W + x] = v;
        }
    }
    tame = now;
    tameCanvas.width = W;
    tameCanvas.height = H;
    const g = tameCanvas.getContext('2d'), img = g.createImageData(W, H), turned = [];
    for (let i = 0; i < W * H; i++) {
      img.data[i * 4] = now[i];
      img.data[i * 4 + 3] = 255;
      if (now[i] > 100 !== was[i] > 100) turned.push(i);
    }
    g.putImageData(img, 0, 0);
    tameTex.source.resize(W, H);
    tameTex.source.update();
    return turned;
  }

  let P = null, mesh = null, size = null, rt = null;
  function create(pixi, vertex, landTex, shoreTex) {
    P = pixi;
    size = new P.UniformGroup({ uSize: { value: new Float32Array(4), type: 'vec4<f32>' } });
    const geometry = new P.MeshGeometry({ positions: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), indices: new Uint32Array([0, 1, 2, 0, 2, 3]) });
    mesh = new P.Mesh({ geometry, shader: P.Shader.from({ gl: { vertex, fragment: bakeFrag }, resources: { uLand: landTex.source, uShore: shoreTex.source, size } }) });
    const c = document.createElement('canvas');
    c.width = c.height = 2;
    tameCanvas = document.createElement('canvas');
    tameCanvas.width = tameCanvas.height = 2;
    tameTex = P.Texture.from(tameCanvas);
    return { uRelief: P.Texture.from(c).source, uTame: tameTex.source }; // no relief until the first bake
  }
  // work the relief out again (a new world, or its waters changed); returns the picture for the shaders
  function bake(renderer, W, H) {
    const px = Math.min(PX, 4096 / Math.max(W, H)), w = Math.round(W * px), h = Math.round(H * px);
    if (!rt || rt.width !== w || rt.height !== h) {
      if (rt) rt.destroy(true);
      // smaller copies too, so the ridges don't glitter on the far map
      rt = P.RenderTexture.create({ width: w, height: h, resolution: 1, autoGenerateMipmaps: true, mipmapFilter: 'linear', scaleMode: 'linear' });
    }
    const z = size.uniforms.uSize;
    z[0] = W;
    z[1] = H;
    size.update();
    mesh.scale.set(w, h);
    renderer.render({ container: mesh, target: rt, clear: true });
    rt.source.updateMipmaps();
    return rt.source;
  }
  // how low the snow lies on the heights through the year (0 the start of spring .. 1 the end of winter)
  function snowLine(year) {
    const cold = 0.5 + 0.5 * Math.cos((year - 0.92) * Math.PI * 2);
    return 1.33 - 0.39 * cold * cold;
  }

  // ---- up close: what lies on the high ground, drawn into the close-up squares ----
  let h = null, vnoise = null;
  function use(fns) {
    h = fns.h;
    vnoise = fns.vnoise;
  }
  const ROCK = [[139, 134, 123], [158, 149, 132], [122, 120, 114], [150, 146, 138]];
  const rgb = (c, l) => `rgb(${c.map((v) => Math.max(0, Math.min(255, Math.round(v * l)))).join(',')})`;
  // a boulder: an uneven block with a lit top, a dark side away from the light and a soft shadow; snow caps it
  function boulder(c, x, y, r, k, snow) {
    const n = 7 + ((h(k, 301) * 3) | 0), col = ROCK[(h(k, 302) * 4) | 0], turn = h(k, 303) * 6.283, flat = 0.72 + h(k, 304) * 0.2;
    const ring = (dx, dy, m) => {
      c.beginPath();
      for (let j = 0; j < n; j++) {
        const a = turn + (j / n) * 6.283, d = r * m * (0.82 + h(k * 11 + j, 305) * 0.3);
        c[j ? 'lineTo' : 'moveTo'](x + dx + Math.cos(a) * d, y + dy + Math.sin(a) * d * flat);
      }
      c.closePath();
    };
    c.fillStyle = 'rgba(30,28,22,0.32)';
    ring(r * 0.22, r * 0.28, 1.08);
    c.fill();
    c.fillStyle = rgb(col, 0.7);
    ring(0, 0, 1);
    c.fill();
    c.fillStyle = rgb(col, 1.02);
    ring(-r * 0.09, -r * 0.12, 0.8);
    c.fill();
    c.fillStyle = snow > 0.3 ? 'rgba(244,248,252,0.94)' : rgb(col, 1.2);
    ring(-r * 0.17, -r * 0.2, snow > 0.3 ? 0.68 : 0.46);
    c.fill();
    if (r > 3 && snow <= 0.3) {
      // a crack across, and a spot of lichen
      const a = turn * 1.7;
      c.strokeStyle = 'rgba(45,42,36,0.45)';
      c.lineWidth = Math.max(0.6, r * 0.06);
      c.beginPath();
      c.moveTo(x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.5);
      c.lineTo(x - r * 0.05, y + r * 0.06);
      c.lineTo(x - Math.cos(a + 0.5) * r * 0.5, y - Math.sin(a + 0.5) * r * 0.42);
      c.stroke();
      if (h(k, 306) < 0.5) {
        c.fillStyle = 'rgba(146,150,84,0.55)';
        c.beginPath();
        c.ellipse(x - r * 0.25, y + r * 0.1, r * 0.2, r * 0.14, turn, 0, 6.283);
        c.fill();
      }
    }
  }
  // a low cushion of heather (purple in late summer and autumn) or gorse
  function heather(c, x, y, r, k, autumn, snow) {
    const bloom = autumn > 0.2, cols = snow > 0.3 ? ['#6a6152', '#d9e0e4'] : bloom ? ['#5a4a3c', '#8c6078'] : ['#4c5a2e', '#6d7a40'];
    for (let j = 0; j < 9; j++) {
      const a = h(k * 13 + j, 311) * 6.283, d = Math.sqrt(h(k * 13 + j, 312)) * r;
      c.fillStyle = cols[j > 3 ? 1 : 0];
      c.globalAlpha = 0.8;
      c.beginPath();
      c.arc(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.8, r * (0.2 + h(k * 13 + j, 313) * 0.18), 0, 6.283);
      c.fill();
    }
    c.globalAlpha = 1;
  }
  // what lies on one tile: height 0..100, P pixels a tile, season { snow, autumn } or null
  function strew(c, x, y, i, P, height, season) {
    if (height < 52 || (tame && tame[i] > 100)) return;
    const snow = season ? season.snow : 0, autumn = season ? season.autumn : 0;
    const up = (height - 52) / 48, patch = vnoise(x * 0.33, y * 0.33, 300);
    // boulders lie in fields, thickest near the tops, a few big ones among many small
    const stones = patch * 1.5 + up * 0.8 - 1.05;
    for (let k = 0; k < 4; k++) {
      const j = i * 5 + k;
      if (h(j, 307) > stones * 0.8) continue;
      const big = h(j, 308), r = P * (0.05 + big * big * big * 0.24);
      boulder(c, (x + h(j, 309)) * P, (y + h(j, 310)) * P, r, j, snow);
    }
    const moor = vnoise(x * 0.27, y * 0.27, 314);
    if (moor > 0.52 && h(i, 315) < (moor - 0.42) * 2) heather(c, (x + h(i, 316)) * P, (y + h(i, 317)) * P, P * (0.12 + h(i, 318) * 0.13), i, autumn, snow);
  }

  return { glsl, create, bake, setTame, snowLine, use, strew };
})();
