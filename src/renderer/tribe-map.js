// Top-down view of the tribe's world. Pure canvas, no image assets.
// Terrain is painted once into an offscreen canvas and patched tile by tile as the world changes.
// People and deer are interpolated between simulation snapshots so movement looks smooth.

const TribeMap = (() => {
  const TPX = 8; // terrain texture pixels per tile
  // Three zoom phases, by pixels per tile: people (close), settlements (middle), world (far)
  const CLOSE = 13;
  const MID = 4.6;
  const ZOOM_TARGETS = { people: 30, settlements: 8 };
  const T = { GRASS: 0, TREE: 1, WATER: 2, BUSH: 3, FIELD: 4, SAND: 5 };

  let canvas, ctx, W = 0, H = 0, dpr = 1;
  let world = null;
  let terrain = null, tctx = null;
  let snap = null, prevPos = new Map(), curPos = new Map(), snapAt = 0;
  let deerPrev = [], deerCur = [];
  let cam = null;
  let land = null; // land value overlay
  let follow = null; // person id the camera follows
  let selected = null;
  let onSelect = null;
  let drag = null;
  let lastDraw = 0;
  let fog = null, fogKey = '';
  let zoomAnim = null;
  const rain = Array.from({ length: 140 }, (_, i) => ({ x: Math.random(), y: Math.random(), v: 0.6 + Math.random() * 0.6 }));

  function h(i, k = 0) {
    let x = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b) ^ k * 0xc2b2ae35;
    x ^= x >>> 13;
    x = Math.imul(x, 0x27d4eb2f);
    return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
  }

  // ---------- terrain ----------
  // richer soil is a deeper green, poor soil yellower and paler
  function grassColor(i) {
    const n = h(i, 1);
    const soil = world.soil ? world.soil[i] / 9 : 0.5;
    return `hsl(${70 + soil * 32 + n * 10}, ${24 + soil * 16 + n * 6}%, ${27 - soil * 5 + n * 4}%)`;
  }
  function paintTile(i) {
    const x = i % world.W, y = Math.floor(i / world.W);
    const px = x * TPX, py = y * TPX;
    const t = world.tiles[i], r = world.res[i];
    const c = tctx;
    if (t === T.WATER) {
      // fished-out water is greyer; well-stocked water shows fish
      const f = Math.min(10, r) / 10;
      c.fillStyle = `hsl(${205 - (1 - f) * 15}, ${30 + f * 22}%, ${30 + (h(i, 2) > 0.5 ? 1 : 0)}%)`;
      c.fillRect(px, py, TPX, TPX);
      if (h(i, 3) > 0.85) {
        c.fillStyle = 'rgba(200,230,255,0.18)';
        c.fillRect(px + 3, py + 5, 6, 1);
      }
      if (f >= 0.6 && h(i, 9) < f - 0.45) {
        c.fillStyle = 'rgba(190,220,235,0.55)';
        const fx = px + 2 + h(i, 10) * 5, fy = py + 2 + h(i, 11) * 5;
        c.fillRect(fx, fy, 3, 1);
        c.fillRect(fx + 3, fy - 0.5, 1, 2);
      }
      return;
    }
    if (t === T.SAND) {
      c.fillStyle = h(i, 2) > 0.5 ? '#b8a67a' : '#bfae80';
      c.fillRect(px, py, TPX, TPX);
      return;
    }
    c.fillStyle = grassColor(i);
    c.fillRect(px, py, TPX, TPX);
    if (h(i, 4) > 0.8) {
      c.fillStyle = 'rgba(255,255,255,0.05)';
      c.fillRect(px + h(i, 5) * 9, py + h(i, 6) * 9, 2, 2);
    }
    if (t === T.TREE) {
      const s = 0.3 + 0.07 * r;
      c.fillStyle = 'rgba(0,0,0,0.25)';
      c.beginPath();
      c.arc(px + TPX / 2 + 1.5, py + TPX / 2 + 1.5, TPX * s, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = h(i, 7) > 0.5 ? '#2d5a2e' : '#356634';
      c.beginPath();
      c.arc(px + TPX / 2, py + TPX / 2, TPX * s, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = 'rgba(255,255,255,0.08)';
      c.beginPath();
      c.arc(px + TPX / 2 - 2, py + TPX / 2 - 2, TPX * s * 0.45, 0, Math.PI * 2);
      c.fill();
    } else if (t === T.BUSH) {
      c.fillStyle = '#3f6b33';
      c.beginPath();
      c.arc(px + TPX / 2, py + TPX / 2, TPX * 0.33, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#d8434e';
      for (let k = 0; k < r; k++) {
        const a = (k / 5) * Math.PI * 2 + h(i, 8) * 6;
        c.fillRect(px + TPX / 2 + Math.cos(a) * 2.6 - 1, py + TPX / 2 + Math.sin(a) * 2.6 - 1, 2, 2);
      }
    } else if (t === T.FIELD) {
      c.fillStyle = '#6b5236';
      c.fillRect(px, py, TPX, TPX);
      c.fillStyle = '#5a4430';
      for (let k = 1; k < 4; k++) c.fillRect(px, py + k * 3, TPX, 1);
      if (r > 0) {
        const ripe = r >= 100;
        c.fillStyle = ripe ? '#e2c25a' : `hsl(${100 - r * 0.3}, 50%, ${30 + r * 0.15}%)`;
        const hgt = Math.max(1, Math.round((r / 100) * 3));
        for (let k = 0; k < 4; k++) for (let j = 0; j < 3; j++) c.fillRect(px + 1 + k * 3, py + 2 + j * 3 - hgt + 1, 1.5, hgt);
      }
    }
  }
  function buildTerrain() {
    terrain = document.createElement('canvas');
    terrain.width = world.W * TPX;
    terrain.height = world.H * TPX;
    tctx = terrain.getContext('2d');
    for (let i = 0; i < world.tiles.length; i++) paintTile(i);
  }

  // ---------- seasons: overlays painted from the tiles, faded in and out ----------
  const SPX = 4; // overlay pixels per tile
  let over = null, overAt = 0, overDirty = false;
  function buildOverlays() {
    const w = world.W * SPX, hh = world.H * SPX;
    const mk = () => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = hh;
      const g = c.getContext('2d');
      return { c, g, img: g.createImageData(w, hh) };
    };
    const snow = mk(), autumn = mk(), bloom = mk(), dry = mk();
    const put = (o, k, r, g, b, a) => {
      o.img.data[k] = r;
      o.img.data[k + 1] = g;
      o.img.data[k + 2] = b;
      o.img.data[k + 3] = a;
    };
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
      const tx = (x / SPX) | 0, ty = (y / SPX) | 0, i = ty * world.W + tx, t = world.tiles[i];
      const k = (y * w + x) * 4;
      const n = h(x * 7919 + y, 31);
      const fx = (x % SPX) / SPX - 0.4, fy = (y % SPX) / SPX - 0.4, inCrown = fx * fx + fy * fy < 0.16;
      if (t === T.WATER) {
        // ice creeps out from the shore
        const shore = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => {
          const j = (ty + b) * world.W + tx + a;
          return tx + a >= 0 && tx + a < world.W && ty + b >= 0 && ty + b < world.H && world.tiles[j] !== T.WATER;
        });
        if (shore) put(snow, k, 215, 232, 245, 150 + n * 60);
        continue;
      }
      if (t === T.TREE) {
        put(snow, k, 245, 248, 252, n < 0.55 ? 235 : 70);
        if (inCrown || n < 0.3) {
          const hue = h(i, 33);
          const c = hue < 0.4 ? [214, 112, 40] : hue < 0.7 ? [226, 170, 48] : [176, 62, 38];
          put(autumn, k, c[0], c[1], c[2], 200);
        }
      } else {
        put(snow, k, 240 + n * 12, 244 + n * 10, 250, 225 + n * 30);
        put(autumn, k, 176, 140, 64, 46);
        put(dry, k, 196, 164, 86, t === T.FIELD ? 70 : 110);
        if (t === T.GRASS && n > 0.985) put(bloom, k, n > 0.993 ? 250 : 240, n > 0.993 ? 250 : 170, n > 0.993 ? 240 : 200, 230);
        if (t === T.BUSH && n > 0.8) put(bloom, k, 250, 245, 235, 230);
      }
    }
    for (const o of [snow, autumn, bloom, dry]) o.g.putImageData(o.img, 0, 0);
    over = { snow: snow.c, autumn: autumn.c, bloom: bloom.c, dry: dry.c };
    overAt = performance.now();
  }
  function seasonAmounts() {
    const se = snap.season, p = snap.seasonP || 0;
    const ramp = (v) => Math.max(0, Math.min(1, v));
    return {
      snow: (se === 3 ? ramp(p / 0.15) : se === 0 ? ramp(1 - p / 0.25) : 0) * (snap.weather === 'harsh' ? 0.92 : 0.8),
      autumn: se === 2 ? ramp(p / 0.3) : se === 3 ? ramp(1 - p / 0.15) : 0,
      bloom: se === 0 ? Math.sin(Math.PI * p) : 0,
      dry: snap.weather === 'drought' ? 1 : 0,
    };
  }
  function drawSeason(s) {
    if (snap.season === undefined) return;
    if (!over || (overDirty && performance.now() - overAt > 15000)) {
      overDirty = false;
      buildOverlays();
    }
    const a = seasonAmounts();
    ctx.save();
    ctx.imageSmoothingEnabled = s < SPX;
    for (const k of ['dry', 'autumn', 'bloom', 'snow']) {
      if (a[k] <= 0.01) continue;
      ctx.globalAlpha = a[k];
      ctx.drawImage(over[k], sx(0), sy(0), world.W * s, world.H * s);
    }
    ctx.restore();
  }
  const flakes = Array.from({ length: 220 }, () => ({ x: Math.random(), y: Math.random(), v: 0.04 + Math.random() * 0.08, w: Math.random() * 6 }));

  // ---------- helpers ----------
  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    W = r.width;
    H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  const sx = (x) => W / 2 + (x - cam.x) * cam.s;
  const sy = (y) => H / 2 + (y - cam.y) * cam.s;
  function circle(x, y, r, c) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.3, r), 0, Math.PI * 2);
    ctx.fill();
  }

  function personPos(id, a) {
    const c = curPos.get(id);
    const p = prevPos.get(id) || c;
    return { x: p.x + (c.x - p.x) * a, y: p.y + (c.y - p.y) * a };
  }

  const SKIN = ['#f1c9a5', '#d9a77c', '#b07a52', '#8a5a3a', '#e8b98f'];
  const CLOTH = ['#a8553a', '#5a7a9c', '#7c8a4a', '#9a6aa0', '#c49a45', '#4f8a80', '#b0705a'];

  function nearWater(x, y) {
    if (!world || !world.tiles) return null;
    const ix = Math.floor(x), iy = Math.floor(y);
    let best = null, bd = 9;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const tx = ix + dx, ty = iy + dy;
      if (tx < 0 || ty < 0 || tx >= world.W || ty >= world.H || world.tiles[ty * world.W + tx] !== 2) continue;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = { x: tx + 0.5, y: ty + 0.5 }; }
    }
    return best;
  }

  function drawPerson(pr, x, y, s, t) {
    const [id, , , sex, age, carry, task, asleep, name, boat] = pr;
    const size = age < 3 ? 0.2 : age < 12 ? 0.26 + age * 0.006 : 0.36;
    const r = size * s;
    const wet = world && world.tiles[Math.floor(y) * world.W + Math.floor(x)] === 2;
    if (boat === 1 || boat === 2) {
      // out on the water: move a fisher onto the nearest water tile, and give anyone afloat a hull
      if (!wet) {
        const w = nearWater(x, y);
        if (w) { x = w.x; y = w.y; }
      }
      const bx = sx(x), by = sy(y), rock = Math.sin(t * 2 + id) * 0.08;
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(rock + h(id, 14) * Math.PI);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath(); ctx.ellipse(r * 0.2, r * 0.25, r * 2.2, r * 0.8, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#6e4a28';
      ctx.beginPath(); ctx.ellipse(0, 0, r * 2.2, r * 0.8, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#4e3218';
      ctx.beginPath(); ctx.ellipse(0, 0, r * 1.7, r * 0.5, 0, 0, Math.PI * 2); ctx.fill();
      if (boat === 2) {
        ctx.fillStyle = '#f0ead8';
        ctx.beginPath(); ctx.moveTo(r * 0.3, -r * 0.1); ctx.lineTo(r * 0.3, -r * 2.2); ctx.lineTo(r * 1.6, -r * 0.2); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#4e3218'; ctx.lineWidth = Math.max(1, r * 0.12);
        ctx.beginPath(); ctx.moveTo(r * 0.3, 0); ctx.lineTo(r * 0.3, -r * 2.3); ctx.stroke();
      }
      ctx.restore();
    } else if (boat === 3 && !asleep) {
      // an ox pulling the plough ahead of its driver
      const ox = sx(x) + r * 2.6, oy = sy(y) - r * 0.2, sw = Math.sin(t * 4 + id) * r * 0.08;
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath(); ctx.ellipse(ox + r * 0.2, oy + r * 0.3, r * 1.5, r * 0.85, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#7a5a3a';
      ctx.beginPath(); ctx.ellipse(ox, oy + sw, r * 1.5, r * 0.85, 0, 0, Math.PI * 2); ctx.fill();
      circle(ox + r * 1.5, oy + sw, r * 0.55, '#6a4a2e');
      ctx.strokeStyle = '#e8dcc0'; ctx.lineWidth = Math.max(1, r * 0.15);
      ctx.beginPath(); ctx.moveTo(ox + r * 1.6, oy - r * 0.4 + sw); ctx.lineTo(ox + r * 2.1, oy - r * 0.8 + sw);
      ctx.moveTo(ox + r * 1.6, oy + r * 0.4 + sw); ctx.lineTo(ox + r * 2.1, oy + r * 0.8 + sw); ctx.stroke();
      ctx.strokeStyle = '#5a4228'; ctx.lineWidth = Math.max(1, r * 0.2);
      ctx.beginPath(); ctx.moveTo(sx(x) + r * 0.5, sy(y)); ctx.lineTo(ox - r * 1.4, oy); ctx.stroke();
    }
    const skin = SKIN[Math.floor(h(id, 11) * SKIN.length)];
    const cloth = CLOTH[Math.floor(h(id, 12) * CLOTH.length)];
    const px = sx(x), py = sy(y);
    if (asleep) {
      ctx.fillStyle = cloth;
      ctx.beginPath();
      ctx.ellipse(px, py, r * 1.2, r * 0.6, 0.3, 0, Math.PI * 2);
      ctx.fill();
      circle(px - r * 0.9, py - r * 0.3, r * 0.45, skin);
      if (s > 18 && Math.sin(t * 1.5 + id) > 0.6) {
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.font = `${Math.round(r)}px Segoe UI`;
        ctx.fillText('z', px + r, py - r - Math.sin(t + id) * 2);
      }
      return;
    }
    const bob = (task && task !== 'socialize' ? Math.sin(t * 10 + id) : 0) * r * 0.08;
    circle(px + r * 0.15, py + r * 0.2, r, 'rgba(0,0,0,0.25)');
    circle(px, py + bob, r, cloth);
    circle(px, py - r * 0.15 + bob, r * 0.55, skin);
    // hair
    ctx.fillStyle = age > 55 ? '#d8d8d8' : h(id, 13) > 0.5 ? '#3b2618' : '#1e1611';
    ctx.beginPath();
    ctx.arc(px, py - r * 0.3 + bob, r * 0.5, Math.PI, 0);
    ctx.fill();
    if (sex === 'f' && age >= 12) {
      ctx.fillRect(px - r * 0.55, py - r * 0.3 + bob, r * 0.18, r * 0.6);
      ctx.fillRect(px + r * 0.37, py - r * 0.3 + bob, r * 0.18, r * 0.6);
    }
    if (carry) {
      const c = carry === 'wood' ? '#8a5a2b' : '#d8434e';
      ctx.fillStyle = c;
      ctx.fillRect(px + r * 0.6, py - r * 0.1 + bob, r * 0.6, r * 0.5);
    }
    if (selected === id) {
      ctx.strokeStyle = '#ffd27a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, r * 1.6, 0, Math.PI * 2);
      ctx.stroke();
    }
    if ((s >= 26 && snap.people.length <= 12) || s >= 40 || selected === id) {
      ctx.font = `${selected === id ? '600 ' : ''}11px Segoe UI, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillText(name, px + 1, py - r * 1.5 + 1);
      ctx.fillStyle = selected === id ? '#ffd27a' : 'rgba(255,255,255,0.85)';
      ctx.fillText(name, px, py - r * 1.5);
    }
  }

  const CIVIC_COL = { shrine: '#c8c4b8', granary: '#d9b25a', kiln: '#b0583a', forge: '#4a4440', hall: '#c8a060', temple: '#ece4cf', market: '#c8463a', mill: '#9a7a44', school: '#8a4a36' };
  const STYLE_COL = { hide: '#8b6a3e', mud: '#b98c5a', stone: '#9a9890' };
  function rect(x, y, w, hh, c) { ctx.fillStyle = c; ctx.fillRect(x, y, w, hh); }
  function roofPitched(cx, cy, w, hh, c1, c2) {
    // seen from above: two roof halves split along a ridge
    rect(cx - w / 2, cy - hh / 2, w, hh / 2, c1);
    rect(cx - w / 2, cy, w, hh / 2, c2);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(cx - w / 2, cy - hh / 2, w, hh);
  }

  function drawHome(style, cx, cy, s, id) {
    const r = s * 0.85;
    if (style === 'mud') {
      const w = r * 1.7;
      rect(cx - w / 2 + s * 0.12, cy - w / 2 + s * 0.15, w, w, 'rgba(0,0,0,0.3)');
      const v = Math.round((h(id, 43) - 0.5) * 24);
      rect(cx - w / 2, cy - w / 2, w, w, `rgb(${196 + v},${154 + v},${102 + v})`);
      rect(cx - w / 2 + w * 0.1, cy - w / 2 + w * 0.1, w * 0.8, w * 0.8, `rgb(${180 + v},${134 + v},${84 + v})`); // flat roof
      ctx.strokeStyle = '#8f6a40';
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.strokeRect(cx - w / 2, cy - w / 2, w, w);
      rect(cx + (h(id, 44) > 0.5 ? w * 0.12 : -w * 0.3), cy + (h(id, 45) > 0.5 ? -w * 0.25 : w * 0.08), w * 0.18, w * 0.18, '#6e5236'); // roof hatch
      return;
    }
    if (style === 'stone') {
      const w = r * 1.8, hh = r * 1.5;
      rect(cx - w / 2 + s * 0.12, cy - hh / 2 + s * 0.15, w, hh, 'rgba(0,0,0,0.3)');
      rect(cx - w / 2, cy - hh / 2, w, hh, '#8d8a82');
      roofPitched(cx, cy, w * 0.92, hh * 0.92, h(id, 21) > 0.5 ? '#a0543c' : '#8a4a36', '#6e3a2a');
      rect(cx + w * 0.22, cy - hh * 0.38, w * 0.12, w * 0.12, '#5a5650'); // chimney
      return;
    }
    circle(cx + s * 0.12, cy + s * 0.15, r, 'rgba(0,0,0,0.3)');
    circle(cx, cy, r, '#8b6a3e');
    ctx.strokeStyle = '#6e5230';
    ctx.lineWidth = Math.max(1, s * 0.05);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.stroke();
    }
    circle(cx, cy, r * 0.22, '#5a4228');
    ctx.strokeStyle = '#a3814e';
    ctx.lineWidth = Math.max(1, s * 0.04);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.6, 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawCivic(b, cx, cy, s, t) {
    const lw = Math.max(1, s * 0.05);
    const stone = b.style === 'stone', wall = stone ? '#8d8a82' : b.style === 'mud' ? '#c49a66' : '#8b6a3e';
    const shadow = (w, hh) => rect(cx - w / 2 + s * 0.15, cy - hh / 2 + s * 0.18, w, hh, 'rgba(0,0,0,0.3)');
    switch (b.kind) {
      case 'shrine': { // a ring of standing stones around a flat altar
        circle(cx, cy, s * 0.9, 'rgba(120,110,90,0.35)');
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * Math.PI * 2;
          const px = cx + Math.cos(a) * s * 0.75, py = cy + Math.sin(a) * s * 0.75;
          rect(px - s * 0.12 + s * 0.06, py - s * 0.18 + s * 0.08, s * 0.24, s * 0.36, 'rgba(0,0,0,0.3)');
          rect(px - s * 0.12, py - s * 0.18, s * 0.24, s * 0.36, '#b8b4a8');
        }
        rect(cx - s * 0.25, cy - s * 0.15, s * 0.5, s * 0.3, '#9a958a');
        return;
      }
      case 'granary': { // round store on stilts
        for (const [dx, dy] of [[-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55], [0.55, 0.55]]) rect(cx + dx * s - s * 0.08, cy + dy * s - s * 0.08, s * 0.16, s * 0.16, '#5a4228');
        circle(cx + s * 0.18, cy + s * 0.22, s * 0.75, 'rgba(0,0,0,0.3)');
        circle(cx, cy, s * 0.75, '#d9b25a');
        circle(cx, cy, s * 0.45, '#c79c44');
        circle(cx, cy, s * 0.15, '#a37c30');
        return;
      }
      case 'kiln': { // clay dome with a smoking vent
        circle(cx + s * 0.15, cy + s * 0.18, s * 0.7, 'rgba(0,0,0,0.3)');
        circle(cx, cy, s * 0.7, '#a6533a');
        circle(cx, cy, s * 0.45, '#8c4430');
        circle(cx, cy, s * 0.2, '#ff8a3a');
        for (let k = 0; k < 3; k++) {
          const ph = (t * 0.4 + k / 3) % 1;
          ctx.globalAlpha = 0.45 * (1 - ph);
          circle(cx + Math.sin(t + k) * s * 0.2, cy - s * (0.3 + ph * 1.6), s * (0.18 + ph * 0.35), '#cfcac2');
          ctx.globalAlpha = 1;
        }
        return;
      }
      case 'forge': { // dark smithy with a glowing hearth
        const w = s * 1.7;
        shadow(w, w);
        rect(cx - w / 2, cy - w / 2, w, w, '#4a4440');
        roofPitched(cx, cy, w * 0.9, w * 0.9, '#5e5650', '#45403c');
        ctx.save();
        ctx.shadowColor = '#ff8a2a';
        ctx.shadowBlur = s * (0.6 + 0.3 * Math.sin(t * 6));
        circle(cx + w * 0.3, cy + w * 0.3, s * 0.2, '#ffa040');
        ctx.restore();
        return;
      }
      case 'hall': { // the chief's long hall
        const w = s * 2.8, hh = s * 1.5;
        shadow(w, hh);
        rect(cx - w / 2, cy - hh / 2, w, hh, wall);
        roofPitched(cx, cy, w * 0.94, hh * 0.9, stone ? '#a0543c' : '#9a7a44', stone ? '#6e3a2a' : '#7a5e32');
        rect(cx - s * 0.12, cy + hh / 2 - s * 0.05, s * 0.24, s * 0.3, '#3a2a1a');
        rect(cx - w * 0.38, cy - hh / 2 - s * 0.5, s * 0.08, s * 0.55, '#5a4228'); // banner pole
        rect(cx - w * 0.38 + s * 0.08, cy - hh / 2 - s * 0.5, s * 0.35, s * 0.25, clanColor((snap.settlements[b.settle - 1] || {}).clan));
        return;
      }
      case 'temple': { // stone platform with columns and a raised centre
        const w = s * 2.2;
        shadow(w, w);
        rect(cx - w / 2, cy - w / 2, w, w, '#c8c2b2');
        rect(cx - w * 0.3, cy - w * 0.3, w * 0.6, w * 0.6, '#e2dccb');
        for (let k = 0; k < 4; k++) {
          const off = -w * 0.42 + k * w * 0.28;
          for (const yy of [-w * 0.42, w * 0.42]) circle(cx + off, cy + yy, s * 0.1, '#f4efe2');
          for (const xx of [-w * 0.42, w * 0.42]) circle(cx + xx, cy + off, s * 0.1, '#f4efe2');
        }
        circle(cx, cy, s * 0.18, '#d8a84a');
        return;
      }
      case 'market': { // a cluster of striped awnings
        const cols = ['#c8463a', '#3a7ac8', '#d8b03a', '#4aa06a'];
        for (let k = 0; k < 4; k++) {
          const dx = (k % 2 ? 0.5 : -0.5) * s, dy = (k < 2 ? -0.5 : 0.5) * s;
          rect(cx + dx - s * 0.4 + s * 0.1, cy + dy - s * 0.35 + s * 0.12, s * 0.8, s * 0.7, 'rgba(0,0,0,0.25)');
          rect(cx + dx - s * 0.4, cy + dy - s * 0.35, s * 0.8, s * 0.7, cols[(k + b.id) % 4]);
          rect(cx + dx - s * 0.4, cy + dy - s * 0.05, s * 0.8, s * 0.1, '#f4efe2');
        }
        return;
      }
      case 'mill': { // mill house with a turning water wheel
        const w = s * 1.5;
        shadow(w, w);
        rect(cx - w / 2, cy - w / 2, w, w, wall);
        roofPitched(cx, cy, w * 0.9, w * 0.9, '#9a7a44', '#7a5e32');
        const wx = cx + w * 0.75, wy = cy, wr = s * 0.6;
        ctx.strokeStyle = '#5a4228';
        ctx.lineWidth = Math.max(1, s * 0.1);
        ctx.beginPath();
        ctx.arc(wx, wy, wr, 0, Math.PI * 2);
        ctx.stroke();
        for (let k = 0; k < 6; k++) {
          const a = t * 1.5 + (k / 6) * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(wx, wy);
          ctx.lineTo(wx + Math.cos(a) * wr, wy + Math.sin(a) * wr);
          ctx.stroke();
        }
        return;
      }
      case 'school': { // courtyard building
        const w = s * 2;
        shadow(w, w);
        rect(cx - w / 2, cy - w / 2, w, w, '#8a4a36');
        rect(cx - w * 0.28, cy - w * 0.28, w * 0.56, w * 0.56, '#7a9a4a'); // yard
        circle(cx, cy, s * 0.2, '#5a7a3a');
        ctx.strokeStyle = 'rgba(0,0,0,0.35)';
        ctx.lineWidth = lw;
        ctx.strokeRect(cx - w / 2, cy - w / 2, w, w);
        return;
      }
    }
    drawHome(b.style, cx, cy, s, b.id);
  }

  let snowNow = 0;
  function roofSnow(b, cx, cy, s) {
    if (snowNow <= 0.02 || b.kind === 'market' || b.kind === 'shrine') return;
    ctx.save();
    ctx.globalAlpha = snowNow * 0.5;
    ctx.fillStyle = '#f2f5f8';
    const r = s * (b.kind === 'hut' ? 0.6 : b.kind === 'hall' ? 0.9 : 0.65);
    if (b.kind === 'hut' && b.style === 'hide' || b.kind === 'granary' || b.kind === 'kiln') {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (b.kind === 'hall') ctx.fillRect(cx - r * 1.3, cy - r * 0.65, r * 2.6, r * 1.3);
    else ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.restore();
  }

  function drawHut(b, s, t) {
    const cx = sx(b.x + 0.5), cy = sy(b.y + 0.5), r = s * 0.85 * (b.kind === 'hut' ? 1 : 1.2);
    if (!b.built) {
      ctx.strokeStyle = '#a07a4a';
      ctx.lineWidth = Math.max(1, s * 0.08);
      ctx.setLineDash([Math.max(2, s * 0.15), Math.max(2, s * 0.15)]);
      ctx.beginPath();
      if (b.kind === 'hut' && b.style === 'hide') ctx.arc(cx, cy, r, 0, Math.PI * 2);
      else ctx.rect(cx - r, cy - r, r * 2, r * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(160,122,74,0.5)';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r * 0.9, -Math.PI / 2, -Math.PI / 2 + b.progress * Math.PI * 2);
      ctx.fill();
      return;
    }
    if (b.kind === 'hut') {
      // nudge and resize each home a little so a town does not look stamped out
      const jx = (h(b.id, 40) - 0.5) * 0.5 * s, jy = (h(b.id, 41) - 0.5) * 0.5 * s, k = 0.85 + h(b.id, 42) * 0.3;
      ctx.save();
      ctx.translate(cx + jx, cy + jy);
      ctx.scale(k, k);
      drawHome(b.style, 0, 0, s, b.id);
      roofSnow(b, 0, 0, s);
      ctx.restore();
    } else {
      drawCivic(b, cx, cy, s, t);
      roofSnow(b, cx, cy, s);
    }
  }

  function drawFire(st, s, t, night) {
    const fx = sx(st.x), fy = sy(st.y);
    if (!st.fire) {
      // no fire yet: a ring of sleeping hollows in the grass
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + 0.4;
        circle(fx + Math.cos(a) * s * 0.6, fy + Math.sin(a) * s * 0.6, s * 0.2, '#5d6b3a');
      }
      return;
    }
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      circle(fx + Math.cos(a) * s * 0.55, fy + Math.sin(a) * s * 0.55, s * 0.14, '#6e6a62');
    }
    const f = 0.8 + 0.2 * Math.sin(t * 11) * Math.sin(t * 7.3);
    ctx.save();
    ctx.shadowColor = '#ff9a3a';
    ctx.shadowBlur = s * (night ? 2 : 0.8);
    circle(fx, fy, s * 0.38 * f, '#ff7a2a');
    circle(fx, fy - s * 0.05, s * 0.22 * f, '#ffc04a');
    ctx.restore();
    if (Math.random() < 0.3) sparks.push({ x: st.x + (Math.random() - 0.5) * 0.3, y: st.y, life: 0 });
  }
  let sparks = [];

  function drawNight(tod, s) {
    // darkness from dusk to dawn, with light around the fire and huts
    let dark = 0;
    if (tod > 0.7) dark = Math.min(1, (tod - 0.7) / 0.08);
    if (tod < 0.06) dark = 1 - tod / 0.06;
    if (tod > 0.97) dark = 1 - (tod - 0.97) / 0.03;
    if (dark <= 0) return;
    ctx.save();
    ctx.fillStyle = `rgba(10,14,40,${(snap.hasFire ? 0.55 : 0.7) * dark})`;
    ctx.fillRect(0, 0, W, H);
    if (!snap.hasFire) {
      ctx.restore();
      return; // nothing to light the night yet
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const st of snap.settlements) {
      if (!st.pop || !st.fire) continue;
      const fx = sx(st.x), fy = sy(st.y);
      if (fx < -s * 8 || fy < -s * 8 || fx > W + s * 8 || fy > H + s * 8) continue;
      const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, s * 7);
      g.addColorStop(0, `rgba(255,150,60,${0.35 * dark})`);
      g.addColorStop(1, 'rgba(255,150,60,0)');
      ctx.fillStyle = g;
      ctx.fillRect(fx - s * 7, fy - s * 7, s * 14, s * 14);
    }
    for (const b of snap.buildings) {
      if (!b.built) continue;
      const bx = sx(b.x + 0.5), by = sy(b.y + 0.5);
      if (bx < -s * 3 || by < -s * 3 || bx > W + s * 3 || by > H + s * 3) continue;
      const gg = ctx.createRadialGradient(bx, by, 0, bx, by, s * 2);
      gg.addColorStop(0, `rgba(255,190,100,${0.18 * dark})`);
      gg.addColorStop(1, 'rgba(255,190,100,0)');
      ctx.fillStyle = gg;
      ctx.fillRect(bx - s * 2, by - s * 2, s * 4, s * 4);
    }
    ctx.restore();
  }

  // ---------- fog of war: land within reach of any settlement is known ----------
  function buildFog() {
    const key = snap.settlements.length + ':' + world.W + ':' + snap.settlements.map((t) => `${t.x},${t.y}`).join(';');
    if (key === fogKey) return;
    fogKey = key;
    fog = document.createElement('canvas');
    fog.width = world.W;
    fog.height = world.H;
    const f = fog.getContext('2d');
    f.fillStyle = 'rgba(12,14,20,1)';
    f.fillRect(0, 0, world.W, world.H);
    f.globalCompositeOperation = 'destination-out';
    const spots = [];
    for (const st of snap.settlements) {
      spots.push(st);
      if (st.trail) spots.push(...st.trail); // land a wandering band has passed through stays known
    }
    for (const st of spots) {
      const g = f.createRadialGradient(st.x, st.y, 18, st.x, st.y, 34);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      f.fillStyle = g;
      f.fillRect(st.x - 34, st.y - 34, 68, 68);
    }
  }

  const clanColor = (id) => (snap.clans[id - 1] || {}).color || '#f0a63a';
  const radiusOf = (st) => 4 + Math.sqrt(Math.max(st.pop, 1)) * 1.6;
  const TIER_ICON = { camp: 1, village: 2, town: 3, city: 4, ruins: 0 };

  function drawRoads(s, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    for (const st of snap.settlements) {
      if (!st.parent) continue;
      const p = snap.settlements[st.parent - 1];
      const paved = st.roads && p.roads;
      ctx.beginPath();
      ctx.moveTo(sx(p.x), sy(p.y));
      ctx.lineTo(sx(st.x), sy(st.y));
      if (paved) {
        // a paved road: dark edge, pale stone top
        ctx.setLineDash([]);
        ctx.strokeStyle = '#6a6458';
        ctx.lineWidth = Math.max(2.4, s * 0.5);
        ctx.stroke();
        ctx.strokeStyle = '#bdb6a4';
        ctx.lineWidth = Math.max(1.4, s * 0.34);
        ctx.stroke();
      } else {
        ctx.strokeStyle = '#c9a070';
        ctx.lineWidth = Math.max(1.2, s * 0.25);
        ctx.setLineDash([Math.max(3, s * 0.8), Math.max(3, s * 0.6)]);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // the wandering band's past camps, joined by a faint dotted trail
  function drawTrails(s) {
    for (const st of snap.settlements) {
      if (!st.trail || !st.trail.length) continue;
      const pts = [...st.trail, { x: st.x, y: st.y }];
      ctx.save();
      ctx.strokeStyle = 'rgba(240,220,170,0.6)';
      ctx.lineWidth = Math.max(1, s * 0.12);
      ctx.setLineDash([Math.max(2, s * 0.3), Math.max(3, s * 0.5)]);
      ctx.beginPath();
      pts.forEach((p, k) => (k ? ctx.lineTo(sx(p.x), sy(p.y)) : ctx.moveTo(sx(p.x), sy(p.y))));
      ctx.stroke();
      ctx.setLineDash([]);
      st.trail.forEach((p, k) => {
        // an old camp: a dark ring of cold ashes
        ctx.globalAlpha = 0.25 + 0.5 * (k / st.trail.length);
        circle(sx(p.x), sy(p.y), Math.max(1.5, s * 0.35), '#3a3430');
      });
      ctx.restore();
    }
  }

  function drawTerritories(s, alpha) {
    ctx.save();
    for (const st of snap.settlements) {
      if (!st.pop) continue;
      const r = radiusOf(st) * s;
      ctx.globalAlpha = alpha * 0.22;
      circle(sx(st.x), sy(st.y), r, clanColor(st.clan));
      ctx.globalAlpha = alpha * 0.7;
      ctx.strokeStyle = clanColor(st.clan);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx(st.x), sy(st.y), r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawSettlementIcon(st, x, y, size, color) {
    const tier = TIER_ICON[st.tier];
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.arc(x + 1, y + 1, size * 0.75, 0, Math.PI * 2);
    ctx.fill();
    if (tier === 0) {
      ctx.strokeStyle = '#8a8070';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x - size / 2, y - size / 2);
      ctx.lineTo(x + size / 2, y + size / 2);
      ctx.moveTo(x + size / 2, y - size / 2);
      ctx.lineTo(x - size / 2, y + size / 2);
      ctx.stroke();
      return;
    }
    ctx.fillStyle = '#2a241c';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, size * 0.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    // little roofs: one per tier
    for (let k = 0; k < tier; k++) {
      const a = (k / tier) * Math.PI * 2 - Math.PI / 2;
      const off = tier === 1 ? 0 : size * 0.3;
      const hx = x + Math.cos(a) * off, hy = y + Math.sin(a) * off + size * 0.1;
      const r = size * (tier === 1 ? 0.35 : 0.22);
      ctx.beginPath();
      ctx.moveTo(hx - r, hy + r * 0.6);
      ctx.lineTo(hx, hy - r);
      ctx.lineTo(hx + r, hy + r * 0.6);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawLabels(s, alpha, world) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    for (const st of snap.settlements) {
      if (world && st.tier === 'camp' && !st.nomad) continue;
      const x = sx(st.x), y = sy(st.y);
      if (x < -60 || y < -40 || x > W + 60 || y > H + 40) continue;
      const size = world ? 8 + TIER_ICON[st.tier] * 2.5 : 14 + TIER_ICON[st.tier] * 2;
      drawSettlementIcon(st, x, y, size, clanColor(st.clan));
      ctx.font = `600 ${world ? 11 : 13}px Segoe UI, sans-serif`;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillText(st.name, x + 1, y - size - 3);
      ctx.fillStyle = st.pop ? '#fff' : '#a09888';
      ctx.fillText(st.name, x, y - size - 4);
      if (!world) {
        ctx.font = '11px Segoe UI, sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.fillText(st.pop ? `${st.nomad ? 'wandering band' : st.tier} · ${st.pop}` : 'ruins', x, y + size + 12);
      }
    }
    ctx.restore();
  }

  function drawClanNames(s, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    for (const c of snap.clans) {
      const sts = snap.settlements.filter((t) => t.clan === c.id && t.pop);
      if (!sts.length) continue;
      const x = sts.reduce((n, t) => n + t.x, 0) / sts.length, y = sts.reduce((n, t) => n + t.y, 0) / sts.length;
      ctx.font = '700 16px Segoe UI, sans-serif';
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillText(c.name.toUpperCase(), sx(x) + 1, sy(y) + 27);
      ctx.fillStyle = c.color;
      ctx.fillText(c.name.toUpperCase(), sx(x), sy(y) + 26);
    }
    // legend
    const live = snap.clans.filter((c) => c.pop > 0);
    ctx.globalAlpha = alpha * 0.92;
    ctx.fillStyle = 'rgba(21,19,15,0.85)';
    ctx.fillRect(W - 190, 10, 180, 26 + live.length * 18);
    ctx.textAlign = 'left';
    ctx.font = '600 11px Segoe UI, sans-serif';
    ctx.fillStyle = '#9d9282';
    ctx.fillText('TRIBE GROUPS', W - 180, 27);
    live.forEach((c, k) => {
      ctx.fillStyle = c.color;
      ctx.fillRect(W - 180, 37 + k * 18, 10, 10);
      ctx.fillStyle = '#ece4d6';
      ctx.font = '12px Segoe UI, sans-serif';
      ctx.fillText(`${c.name} · ${c.pop} in ${c.settlements}`, W - 164, 46 + k * 18);
    });
    ctx.restore();
  }

  // ---------- frame ----------
  function frame(now) {
    requestAnimationFrame(frame);
    if (!snap || !terrain || document.hidden || W === 0) return;
    if (now - lastDraw < 33) return;
    const dt = Math.min(0.1, (now - lastDraw) / 1000);
    lastDraw = now;
    const t = now / 1000;
    const a = Math.min(1, (performance.now() - snapAt) / 250);

    if (!cam) cam = { x: snap.settlements[0].x, y: snap.settlements[0].y, s: 30 };
    const minS = Math.min(W / world.W, H / world.H);
    if (zoomAnim) {
      const k = 0.15;
      cam.s += (zoomAnim.s - cam.s) * k;
      cam.x += (zoomAnim.x - cam.x) * k;
      cam.y += (zoomAnim.y - cam.y) * k;
      if (Math.abs(zoomAnim.s - cam.s) < 0.02 * zoomAnim.s) zoomAnim = null;
    }
    cam.s = Math.max(minS, cam.s);
    buildFog();
    if (follow !== null && curPos.has(follow)) {
      const p = personPos(follow, a);
      cam.x += (p.x - cam.x) * 0.15;
      cam.y += (p.y - cam.y) * 0.15;
    } else if (follow !== null) follow = null;
    const s = cam.s;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#1f4c6b';
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = s < TPX;
    ctx.drawImage(terrain, sx(0), sy(0), world.W * s, world.H * s);
    ctx.imageSmoothingEnabled = true;
    drawSeason(s);
    snowNow = snap.season === undefined ? 0 : seasonAmounts().snow;

    const close = Math.min(1, Math.max(0, (s - CLOSE * 0.75) / (CLOSE * 0.25))); // 1 when fully in people view
    const far = Math.min(1, Math.max(0, (MID * 1.3 - s) / (MID * 0.5))); // 1 when fully in world view
    const mid = 1 - close;

    if (mid > 0) {
      drawTerritories(s, mid);
      drawRoads(s, mid);
    }
    drawTrails(s);
    if (s >= CLOSE * 0.6) {
      for (const b of snap.buildings) drawHut(b, s, t);
      for (const st of snap.settlements) if (st.pop) drawFire(st, s, t, snap.night);
    } else if (far < 1) {
      ctx.globalAlpha = 1 - far;
      for (const b of snap.buildings) if (b.built) {
        const big = b.kind !== 'hut';
        ctx.fillStyle = big ? (CIVIC_COL[b.kind] || '#d8c8a0') : STYLE_COL[b.style] || '#8b6a3e';
        const z = Math.max(big ? 2.5 : 1.5, s * (big ? 1.4 : 0.8));
        ctx.fillRect(sx(b.x + 0.5) - z / 2, sy(b.y + 0.5) - z / 2, z, z);
      }
      ctx.globalAlpha = 1;
    }
    if (s < CLOSE * 0.6 && far < 1) {
      // people as dots at the middle zoom
      ctx.globalAlpha = 0.9 * (1 - far);
      for (const pr of snap.people) {
        const p = curPos.get(pr[0]);
        ctx.fillStyle = pr[4] < 13 ? '#ffe3a8' : '#fff4dc';
        ctx.fillRect(sx(p.x) - 1, sy(p.y) - 1, 2, 2);
      }
      ctx.globalAlpha = 1;
    }
    if (s < CLOSE * 0.6) {
      drawAfter = () => {
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(fog, sx(0), sy(0), world.W * s, world.H * s);
        ctx.restore();
        drawLabels(s, 1, far > 0.5);
        if (far > 0) drawClanNames(s, far);
      };
    } else drawAfter = null;
    if (s < CLOSE * 0.6) {
      drawAfter();
      drawHint(s);
      return;
    }

    // deer
    for (let k = 0; k < deerCur.length; k++) {
      const c = deerCur[k], p = deerPrev[k] || c;
      const x = p[0] + (c[0] - p[0]) * a, y = p[1] + (c[1] - p[1]) * a;
      const px = sx(x), py = sy(y);
      ctx.fillStyle = '#8a6440';
      ctx.beginPath();
      ctx.ellipse(px, py, s * 0.35, s * 0.2, 0, 0, Math.PI * 2);
      ctx.fill();
      circle(px + s * 0.32, py - s * 0.08, s * 0.12, '#7a5636');
    }

    // people, sorted by y so nearer ones overlap
    const list = snap.people.map((pr) => ({ pr, ...personPos(pr[0], a) })).sort((p, q) => p.y - q.y);
    for (const o of list) drawPerson(o.pr, o.x, o.y, s, t);

    // sparks
    for (const sp of sparks) {
      sp.life += dt;
      sp.y -= dt * 0.8;
      sp.x += Math.sin(sp.life * 9) * dt * 0.3;
      circle(sx(sp.x), sy(sp.y), Math.max(0.8, s * 0.04), `rgba(255,200,90,${1 - sp.life})`);
    }
    sparks = sparks.filter((sp) => sp.life < 1);

    drawNight(snap.tod, s);
    if (land) {
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(land.canvas, sx(0), sy(0), land.w * land.cell * s, land.h * land.cell * s);
      ctx.restore();
    }
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.drawImage(fog, sx(0), sy(0), world.W * s, world.H * s);
    ctx.restore();
    if (mid > 0) drawLabels(s, mid, false);

    if (snap.season === 3 || (snap.season === 0 && seasonAmounts().snow > 0.5)) {
      // falling snow
      const n = snap.weather === 'harsh' ? flakes.length : flakes.length * 0.45;
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      for (let k = 0; k < n; k++) {
        const d = flakes[k];
        d.y += d.v * dt;
        if (d.y > 1) d.y -= 1;
        const x = (d.x + Math.sin(performance.now() / 900 + d.w) * 0.01) * W, y = d.y * H;
        ctx.fillRect(x, y, d.w > 3 ? 2 : 1.5, d.w > 3 ? 2 : 1.5);
      }
    }
    if (snap.rain || snap.weather === 'flood') {
      ctx.strokeStyle = 'rgba(180,210,255,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const d of rain) {
        d.y += d.v * dt;
        if (d.y > 1) d.y -= 1;
        const x = d.x * W, y = d.y * H;
        ctx.moveTo(x, y);
        ctx.lineTo(x - 2, y + 9);
      }
      ctx.stroke();
    }

    drawHint(s);
  }
  let drawAfter = null;

  function drawHint(s) {
    ctx.font = '11px Segoe UI, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    const txt = follow !== null ? 'Following · click empty ground to stop'
      : s >= CLOSE ? 'People · scroll to zoom out · drag to pan · click a person'
      : s >= MID ? 'Settlements · scroll in to see people, out for the world'
      : 'World · scroll in to see settlements';
    ctx.fillText(txt, 10, H - 10);
    if (phaseCb) phaseCb(s >= CLOSE ? 'people' : s >= MID ? 'settlements' : 'world');
  }
  let phaseCb = null;

  // ---------- input ----------
  function toWorld(e) {
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    return { x: (px - W / 2) / cam.s + cam.x, y: (py - H / 2) / cam.s + cam.y };
  }
  function personAt(w) {
    let best = null, bd = 0.7;
    for (const pr of snap.people) {
      const p = curPos.get(pr[0]);
      const d = Math.hypot(p.x - w.x, p.y - w.y);
      if (d < bd) {
        bd = d;
        best = pr[0];
      }
    }
    return best;
  }
  function wireInput() {
    canvas.addEventListener('wheel', (e) => {
      if (!cam) return;
      e.preventDefault();
      const w = toWorld(e);
      const r = canvas.getBoundingClientRect();
      zoomAnim = null;
      cam.s = Math.min(60, Math.max(Math.min(W / world.W, H / world.H), cam.s * Math.exp(-e.deltaY * 0.0015)));
      cam.x = w.x - (e.clientX - r.left - W / 2) / cam.s;
      cam.y = w.y - (e.clientY - r.top - H / 2) / cam.s;
    }, { passive: false });
    canvas.addEventListener('mousedown', (e) => {
      if (cam) drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false };
    });
    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      if (drag.moved) {
        follow = null;
        cam.x = drag.cx - dx / cam.s;
        cam.y = drag.cy - dy / cam.s;
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (drag && !drag.moved && e.target === canvas && snap && cam.s >= CLOSE) {
        const id = personAt(toWorld(e));
        selected = id;
        if (id === null) follow = null;
        onSelect && onSelect(id);
      }
      drag = null;
    });
    canvas.addEventListener('mousemove', (e) => {
      if (!snap || drag) return;
      canvas.style.cursor = cam.s >= CLOSE && personAt(toWorld(e)) !== null ? 'pointer' : 'default';
      if (cam.s < CLOSE) {
        const w = toWorld(e);
        const st = snap.settlements.find((t) => Math.hypot(t.x - w.x, t.y - w.y) < Math.max(3, 10 / cam.s));
        canvas.title = st ? `${st.name}: ${st.pop ? `${st.tier} of ${st.pop}, ${st.food} food, ${(snap.clans[st.clan - 1] || {}).name}` : 'abandoned'}` : '';
      } else canvas.title = '';
    });
  }

  return {
    init(el, selectFn) {
      canvas = el;
      ctx = canvas.getContext('2d');
      onSelect = selectFn;
      resize();
      new ResizeObserver(resize).observe(canvas);
      wireInput();
      requestAnimationFrame(frame);
    },
    // land value overlay: poor land reddish, rich land green
    setLand(m) {
      if (!m) {
        land = null;
        return;
      }
      const c = document.createElement('canvas');
      c.width = m.w;
      c.height = m.h;
      const g = c.getContext('2d');
      const img = g.createImageData(m.w, m.h);
      for (let i = 0; i < m.v.length; i++) {
        const v = m.v[i];
        let r, gg, b, a;
        if (v <= 0) [r, gg, b, a] = [60, 30, 30, 90];
        else if (v < 0.5) [r, gg, b, a] = [200, 80 + v * 2 * 120, 50, 110];
        else [r, gg, b, a] = [200 - (v - 0.5) * 2 * 140, 200 + (v - 0.5) * 2 * 40, 60, 120 + (v - 0.5) * 2 * 50];
        img.data.set([r, gg, b, a], i * 4);
      }
      g.putImageData(img, 0, 0);
      land = { canvas: c, w: m.w, h: m.h, cell: m.cell };
    },
    setWorld(w) {
      world = { W: w.W, H: w.H, tiles: w.tiles.slice(), res: w.res.slice(), soil: w.soil || null };
      buildTerrain();
      over = null;
      prevPos.clear();
      curPos.clear();
    },
    update(s) {
      if (!world) return;
      if (s.tileChanges) {
        if (s.tileChanges.length) overDirty = true;
        for (const [i, t, r] of s.tileChanges) {
          world.tiles[i] = t;
          world.res[i] = r;
          paintTile(i);
        }
      }
      prevPos = curPos;
      curPos = new Map();
      for (const pr of s.people) curPos.set(pr[0], { x: pr[1], y: pr[2] });
      deerPrev = deerCur;
      deerCur = s.deer;
      if (deerPrev.length !== deerCur.length) deerPrev = deerCur;
      snapAt = performance.now();
      snap = s;
      if (selected !== null && !curPos.has(selected)) {
        selected = null;
        follow = null;
        onSelect && onSelect(null);
      }
    },
    follow(id) {
      follow = id;
      selected = id;
    },
    centre() {
      if (snap && cam) {
        follow = null;
        zoomAnim = { x: snap.settlements[0].x, y: snap.settlements[0].y, s: Math.max(cam.s, ZOOM_TARGETS.people) };
      }
    },
    zoomTo(level) {
      if (!snap || !cam) return;
      follow = null;
      if (level === 'world') zoomAnim = { x: world.W / 2, y: world.H / 2, s: Math.min(W / world.W, H / world.H) };
      else zoomAnim = { x: cam.x, y: cam.y, s: ZOOM_TARGETS[level] };
    },
    onPhase(fn) {
      phaseCb = fn;
    },
  };
})();
