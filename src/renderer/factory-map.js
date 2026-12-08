// Top-down factory map that grows organically.
//
// Every machine you buy is placed on a tile map in the order you bought it (the game keeps a build log).
// Each machine type starts an outpost at its own spot in the world (early tiers on ore patches), then
// spreads outward from there. Each new machine pathfinds a belt to the nearest existing belt or to the hub,
// winding around lakes and other buildings, so the belt network grows into a tree feeding the hub.
// Pure canvas, no image assets.

const FactoryMap = (() => {
  const TIER_COLORS = ['#8a93a6', '#c98b4a', '#e0b13a', '#e0663a', '#6fae5f', '#4d8fd6', '#43c9cf', '#a77bf0', '#d6d6e6', '#a08670', '#f2cf4a', '#ff7ad9'];
  const ORE_COLORS = ['#7d8796', '#b0703a', '#c9a13a', '#a8533a'];
  const FOOT = [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4];
  const R = 90; // world spans -R..R tiles
  const HUB = 2; // hub covers -2..1 on both axes (4x4)
  const TPX = 8; // terrain texture pixels per tile
  const MAX_ITEMS = 700;
  const BELT_SPEED = 2.2; // tiles per second

  let canvas, ctx, W = 0, H = 0, dpr = 1;
  let snap = null;
  let onHubClick = null;
  let seed = 1;
  let terrain = null; // offscreen canvas
  let cells = new Map(); // key -> {kind, ref}
  let machines = [];
  let belts = [];
  let anchors = [];
  let placedLog = [];
  let pendingPlot = null;
  let lastPlotKey = '';
  let items = [];
  let particles = [];
  let floaters = [];
  let hubPulse = 0;
  let cam = null;
  let view = { follow: true };
  let drag = null;
  let lastDraw = 0, lastT = 0, nowT = 0;

  // ---------- deterministic noise ----------
  function hash(x, y, sd = seed) {
    let h = (x * 374761393 + y * 668265263 + sd * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function rand(n) {
    return hash(n | 0, 7919);
  }
  function smooth(x, y, sd) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi, sd), b = hash(xi + 1, yi, sd), c = hash(xi, yi + 1, sd), d = hash(xi + 1, yi + 1, sd);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y, sd) {
    return smooth(x, y, sd) * 0.55 + smooth(x * 2.1, y * 2.1, sd + 1) * 0.3 + smooth(x * 4.3, y * 4.3, sd + 2) * 0.15;
  }

  const key = (x, y) => (x + 512) * 2048 + (y + 512);

  // ---------- world ----------
  function nominalAnchor(tier) {
    const a = rand(seed) * Math.PI * 2 + tier * 2.39996; // golden angle spreads outposts around the hub
    const d = 10 + tier * 5.2;
    return { x: Math.round(Math.cos(a) * d), y: Math.round(Math.sin(a) * d) };
  }
  function nearOre(x, y) {
    for (let i = 0; i < 4; i++) {
      const a = nominalAnchor(i);
      if (Math.hypot(x - a.x, y - a.y) < 9) return true;
    }
    return false;
  }
  function isWater(x, y) {
    if (Math.abs(x) >= R || Math.abs(y) >= R) return true;
    if (Math.hypot(x, y) < 9 || nearOre(x, y)) return false;
    return fbm(x * 0.055, y * 0.055, seed + 11) > 0.64;
  }
  function oreTier(x, y) {
    for (let i = 0; i < 4; i++) {
      const a = nominalAnchor(i);
      const d = Math.hypot(x - a.x, y - a.y);
      if (d < 4.5 + fbm(x * 0.3, y * 0.3, seed + 20 + i) * 3 && hash(x, y, seed + 30) > 0.25) return i;
    }
    return -1;
  }

  function buildTerrain() {
    const size = R * 2 * TPX;
    terrain = document.createElement('canvas');
    terrain.width = size;
    terrain.height = size;
    const t = terrain.getContext('2d');
    for (let y = -R; y < R; y++) {
      for (let x = -R; x < R; x++) {
        const px = (x + R) * TPX, py = (y + R) * TPX;
        if (isWater(x, y)) {
          const deep = fbm(x * 0.055, y * 0.055, seed + 11) > 0.7;
          t.fillStyle = deep ? '#1b3550' : '#24476a';
          t.fillRect(px, py, TPX, TPX);
          if (hash(x, y, seed + 5) > 0.93) {
            t.fillStyle = 'rgba(160,200,230,0.18)';
            t.fillRect(px + 2, py + 3, 4, 1);
          }
          continue;
        }
        const g = fbm(x * 0.08, y * 0.08, seed + 3);
        const n = hash(x, y, seed + 4) * 0.06;
        const l = 15 + g * 7 + n * 40;
        t.fillStyle = `hsl(${95 + g * 25}, 24%, ${l}%)`;
        t.fillRect(px, py, TPX, TPX);
        const ore = oreTier(x, y);
        if (ore >= 0) {
          t.fillStyle = ORE_COLORS[ore];
          for (let k = 0; k < 3; k++) {
            const ox = hash(x, y, seed + 40 + k) * (TPX - 3), oy = hash(x, y, seed + 50 + k) * (TPX - 3);
            t.fillRect(px + ox, py + oy, 3, 3);
          }
        } else if (fbm(x * 0.07, y * 0.07, seed + 60) > 0.58 && hash(x, y, seed + 61) > 0.45 && Math.hypot(x, y) > 6) {
          // tree
          t.fillStyle = 'rgba(0,0,0,0.25)';
          t.beginPath();
          t.arc(px + TPX / 2 + 1, py + TPX / 2 + 1, TPX * 0.45, 0, Math.PI * 2);
          t.fill();
          t.fillStyle = hash(x, y, seed + 62) > 0.5 ? '#2f5232' : '#38603a';
          t.beginPath();
          t.arc(px + TPX / 2, py + TPX / 2, TPX * 0.45, 0, Math.PI * 2);
          t.fill();
        }
      }
    }
  }

  function resetWorld(newSeed) {
    seed = newSeed;
    cells = new Map();
    machines = [];
    belts = [];
    items = [];
    placedLog = [];
    anchors = [];
    for (let x = -HUB; x < HUB; x++) for (let y = -HUB; y < HUB; y++) cells.set(key(x, y), { kind: 'hub' });
    buildTerrain();
  }

  // Can a size x size machine go with its top-left at (x, y)? Keeps `margin` tiles clear of other buildings.
  function fits(x, y, size, margin) {
    for (let yy = y - margin; yy < y + size + margin; yy++) {
      for (let xx = x - margin; xx < x + size + margin; xx++) {
        const inside = xx >= x && xx < x + size && yy >= y && yy < y + size;
        const c = cells.get(key(xx, yy));
        if (inside) {
          if (c || isWater(xx, yy)) return false;
        } else if (c && c.kind !== 'belt') return false;
      }
    }
    return true;
  }

  function spiralFind(cx, cy, size, margin, maxR = 40) {
    for (let r = 0; r <= maxR; r++) {
      let best = null;
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = cx + dx - Math.floor(size / 2), y = cy + dy - Math.floor(size / 2);
          if (fits(x, y, size, margin)) {
            const d = dx * dx + dy * dy + hash(x, y, seed + 70);
            if (!best || d < best.d) best = { x, y, d };
          }
        }
      if (best) return best;
    }
    return null;
  }

  function choosePlot(tier, n) {
    const size = FOOT[tier];
    if (!anchors[tier]) {
      const a = nominalAnchor(tier);
      const spot = spiralFind(a.x, a.y, size, 2);
      if (!spot) return null;
      anchors[tier] = { x: spot.x + size / 2, y: spot.y + size / 2 };
      return spot;
    }
    const anc = anchors[tier];
    let best = null;
    const gap = size + 1; // leave a one-tile lane between neighbours for belts
    for (const m of machines) {
      if (m.tier !== tier) continue;
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          if (!ox && !oy) continue;
          for (const shift of [0, Math.ceil(size / 2)]) {
            const x = m.x + ox * gap + (oy && !ox ? shift : 0);
            const y = m.y + oy * gap + (ox && !oy ? shift : 0);
            if (!fits(x, y, size, 1)) continue;
            const d = Math.hypot(x + size / 2 - anc.x, y + size / 2 - anc.y) + hash(x, y, seed + n) * 3.5;
            if (!best || d < best.d) best = { x, y, d };
          }
        }
    }
    return best || spiralFind(Math.round(anc.x), Math.round(anc.y), size, 1, 60);
  }

  // Breadth-first search from the machine's edge to the nearest belt or the hub.
  function connect(m) {
    const starts = [];
    for (let i = 0; i < m.size; i++) {
      starts.push([m.x + i, m.y - 1], [m.x + i, m.y + m.size], [m.x - 1, m.y + i], [m.x + m.size, m.y + i]);
    }
    // prefer the side facing the hub
    starts.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
    for (const [x, y] of starts) {
      const c = cells.get(key(x, y));
      if (c && c.kind === 'belt') return { out: c.ref, path: [] };
      if (c && c.kind === 'hub') return { out: 'hub', path: [] };
    }
    const prev = new Map();
    const queue = [];
    for (const [x, y] of starts) {
      const k = key(x, y);
      if (!cells.get(k) && !isWater(x, y) && !prev.has(k)) {
        prev.set(k, null);
        queue.push([x, y]);
      }
    }
    const DIRS = [[0, 1], [1, 0], [0, -1], [-1, 0]];
    for (let qi = 0; qi < queue.length && qi < 60000; qi++) {
      const [x, y] = queue[qi];
      // bias direction order towards the hub for straighter belts
      const dirs = DIRS.slice().sort((a, b) => Math.hypot(x + a[0], y + a[1]) - Math.hypot(x + b[0], y + b[1]));
      for (const [dx, dy] of dirs) {
        const nx = x + dx, ny = y + dy;
        const nk = key(nx, ny);
        const c = cells.get(nk);
        if (c && (c.kind === 'belt' || c.kind === 'hub')) {
          const path = [];
          let cur = [x, y];
          while (cur) {
            path.push(cur);
            cur = prev.get(key(cur[0], cur[1]));
          }
          path.reverse(); // from machine to goal
          return { path, goal: c.kind === 'hub' ? 'hub' : c.ref, gx: nx, gy: ny };
        }
        if (c || prev.has(nk) || isWater(nx, ny)) continue;
        prev.set(nk, [x, y]);
        queue.push([nx, ny]);
      }
    }
    return null;
  }

  function place(tier, n, animate) {
    const size = FOOT[tier];
    const spot = choosePlot(tier, n);
    if (!spot) return;
    const m = { tier, x: spot.x, y: spot.y, size, born: animate ? nowT : -99, next: 1 + rand(n) * 2, out: null, seedN: n };
    machines.push(m);
    for (let yy = m.y; yy < m.y + size; yy++) for (let xx = m.x; xx < m.x + size; xx++) cells.set(key(xx, yy), { kind: 'machine', ref: m });
    const c = connect(m);
    if (!c) return;
    if (c.out !== undefined) {
      m.out = c.out;
      return;
    }
    const newBelts = c.path.map(([x, y], i) => ({ x, y, nx: 0, ny: 0, next: null, toHub: false, born: animate ? nowT + 0.35 + i * 0.05 : -99 }));
    newBelts.forEach((b, i) => {
      if (i < newBelts.length - 1) {
        b.next = newBelts[i + 1];
        b.nx = b.next.x;
        b.ny = b.next.y;
      } else {
        b.nx = c.gx;
        b.ny = c.gy;
        if (c.goal === 'hub') b.toHub = true;
        else b.next = c.goal;
      }
      cells.set(key(b.x, b.y), { kind: 'belt', ref: b });
      belts.push(b);
    });
    m.out = newBelts[0];
  }

  function syncLayout() {
    const log = snap.buildLog || [];
    const sd = Math.floor((snap.startedAt || 1) / 1000) % 100000;
    const prefixOk = placedLog.length <= log.length && placedLog.every((t, i) => log[i] === t);
    if (!terrain || sd !== seed || !prefixOk) {
      resetWorld(sd);
      for (let i = 0; i < log.length; i++) place(log[i], i, false);
      placedLog = log.slice();
    } else if (log.length > placedLog.length) {
      for (let i = placedLog.length; i < log.length; i++) place(log[i], i, true);
      placedLog = log.slice();
    }
    // dashed plot for the next machine type you can build
    const gi = snap.generators.findIndex((g) => g.visible && g.owned === 0);
    const plotKey = `${seed}:${placedLog.length}:${gi}`;
    if (plotKey === lastPlotKey) return;
    lastPlotKey = plotKey;
    pendingPlot = null;
    if (gi >= 0) {
      const a = anchors[gi] ? null : nominalAnchor(gi);
      if (a) {
        const spot = spiralFind(a.x, a.y, FOOT[gi], 2);
        if (spot) pendingPlot = { tier: gi, x: spot.x, y: spot.y, size: FOOT[gi] };
      }
    }
  }

  // ---------- canvas helpers ----------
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
  function rect(x, y, w, h, c) {
    ctx.fillStyle = c;
    ctx.fillRect(x, y, w, h);
  }
  function circle(x, y, r, c) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.1, r), 0, Math.PI * 2);
    ctx.fill();
  }
  function roundRect(x, y, w, h, r, c) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.max(0, r));
    ctx.fill();
  }
  function puff(wx, wy, color, size = 0.25, up = true) {
    if (particles.length > 300) return;
    particles.push({
      x: wx, y: wy,
      vx: (Math.random() - 0.5) * 0.6 + (up ? 0.3 : 0),
      vy: (Math.random() - 0.5) * 0.6 - (up ? 0.4 : 0),
      r: size, life: 0, max: 1.6 + Math.random() * 1.4, color,
    });
  }

  function drawMachine(tier, cx, cy, S, t, lvl, wx, wy) {
    const h = S / 2;
    const col = TIER_COLORS[tier];
    roundRect(cx - h, cy - h, S, S, S * 0.12, '#1d2026'); // footprint shadow
    const detail = S >= 14;
    switch (tier) {
      case 0: { // conveyor junction: scrolling rollers
        roundRect(cx - h * 0.9, cy - h * 0.9, S * 0.9, S * 0.9, S * 0.08, '#4a5160');
        if (detail) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(cx - h * 0.8, cy - h * 0.8, S * 0.8, S * 0.8);
          ctx.clip();
          const off = ((t * 0.8) % 1) * (S / 5);
          for (let i = -1; i < 6; i++) rect(cx - h * 0.8, cy - h * 0.8 + i * (S / 5) + off, S * 0.8, S * 0.05, '#6b7385');
          ctx.restore();
          const p = ((t * 0.5 + wx * 0.13) % 1);
          rect(cx - S * 0.12, cy + h * 0.7 - p * S * 1.4 * 0.5 - S * 0.12, S * 0.24, S * 0.24, col);
        }
        break;
      }
      case 1: { // stamping press: square ram pulsing
        roundRect(cx - h * 0.9, cy - h * 0.9, S * 0.9, S * 0.9, S * 0.1, '#5a4636');
        const k = Math.max(0, Math.sin(t * 4 + wx));
        const r = S * (0.22 + 0.1 * k);
        rect(cx - r, cy - r, r * 2, r * 2, col);
        if (detail) rect(cx - r * 0.5, cy - r * 0.5, r, r, '#3a2c22');
        break;
      }
      case 2: { // robot arm: rotating arm over a round base
        circle(cx, cy, h * 0.85, '#4a4636');
        const a = t * 1.4 + wx;
        const ex = cx + Math.cos(a) * h * 0.75, ey = cy + Math.sin(a) * h * 0.75;
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(1, S * 0.12);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        circle(cx, cy, S * 0.12, '#8a8470');
        if (detail) circle(ex, ey, S * 0.08, '#5fe3e8');
        break;
      }
      case 3: { // smelter: glowing core and smoke
        roundRect(cx - h * 0.9, cy - h * 0.9, S * 0.9, S * 0.9, S * 0.1, '#3a3330');
        const f = 0.75 + 0.25 * Math.sin(t * 9 + wx * 3);
        ctx.save();
        ctx.shadowColor = '#ff7a2a';
        ctx.shadowBlur = S * 0.4 * f;
        circle(cx, cy, S * 0.26 * f, col);
        ctx.restore();
        circle(cx, cy, S * 0.12, '#ffd27a');
        if (Math.random() < 0.04) puff(wx + 0.5, wy - 0.5, 'rgba(150,150,160,', 0.3);
        break;
      }
      case 4: { // assembly line: moving parts down a lane
        roundRect(cx - h * 0.9, cy - h * 0.9, S * 0.9, S * 0.9, S * 0.08, '#2f3d32');
        rect(cx - h * 0.8, cy - S * 0.12, S * 0.8, S * 0.24, '#3e4f42');
        if (detail) {
          for (let i = 0; i < 3; i++) {
            const p = ((t * 0.4 + i / 3 + wx * 0.07) % 1);
            rect(cx - h * 0.8 + p * S * 0.7, cy - S * 0.08, S * 0.12, S * 0.16, col);
          }
          for (let i = 0; i < 3; i++) circle(cx - h * 0.5 + i * h * 0.5, cy - h * 0.55, S * 0.06, Math.sin(t * 3 + i + wx) > 0 ? '#ffd27a' : '#4a5a4c');
        }
        break;
      }
      case 5: { // mega plant: roof with chimneys and vents
        roundRect(cx - h * 0.95, cy - h * 0.95, S * 0.95, S * 0.95, S * 0.06, '#2c3a4d');
        if (detail) {
          for (let i = 0; i < 3; i++) rect(cx - h * 0.8, cy - h * 0.6 + i * S * 0.2, S * 0.5, S * 0.06, '#3f5470');
          const fan = t * 4 + wx;
          ctx.strokeStyle = '#6f8fb5';
          ctx.lineWidth = Math.max(1, S * 0.04);
          for (let i = 0; i < 3; i++) {
            const a = fan + (i * Math.PI * 2) / 3;
            ctx.beginPath();
            ctx.moveTo(cx + h * 0.45, cy + h * 0.45);
            ctx.lineTo(cx + h * 0.45 + Math.cos(a) * S * 0.14, cy + h * 0.45 + Math.sin(a) * S * 0.14);
            ctx.stroke();
          }
        }
        circle(cx + h * 0.45, cy - h * 0.45, S * 0.12, col);
        circle(cx + h * 0.45, cy - h * 0.45, S * 0.06, '#1a1f28');
        if (Math.random() < 0.05) puff(wx + 0.45, wy - 0.45, 'rgba(170,170,180,', 0.35);
        break;
      }
      case 6: { // nanofab: clean room with pulsing core
        const g = 0.5 + 0.5 * Math.sin(t * 2 + wx);
        roundRect(cx - h * 0.9, cy - h * 0.9, S * 0.9, S * 0.9, S * 0.25, '#20393d');
        ctx.save();
        ctx.shadowColor = col;
        ctx.shadowBlur = S * 0.5 * g;
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(1, S * 0.06);
        ctx.beginPath();
        ctx.arc(cx, cy, S * (0.15 + 0.1 * g), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 7: { // fusion forge: rotating plasma ring
        circle(cx, cy, h * 0.9, '#2b2440');
        const p = 0.6 + 0.4 * Math.sin(t * 5 + wx);
        ctx.save();
        ctx.shadowColor = col;
        ctx.shadowBlur = S * 0.5 * p;
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(1, S * 0.08);
        ctx.beginPath();
        ctx.arc(cx, cy, h * 0.6, t * 2, t * 2 + Math.PI * 1.5);
        ctx.stroke();
        ctx.restore();
        circle(cx, cy, S * 0.1 * p + 1, '#fff');
        break;
      }
      case 8: { // orbital foundry: launch pad with sweeping dish
        circle(cx, cy, h * 0.9, '#3a3d48');
        ctx.strokeStyle = '#e8e6e1';
        ctx.lineWidth = Math.max(1, S * 0.04);
        ctx.beginPath();
        ctx.arc(cx, cy, h * 0.65, 0, Math.PI * 2);
        ctx.stroke();
        const a = t * 0.8 + wx;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, h * 0.55, a, a + 0.7);
        ctx.fill();
        if (Math.sin(t * 4 + wx) > 0.7) circle(cx + h * 0.65, cy, S * 0.05 + 0.5, '#ff4d4d');
        break;
      }
      case 9: { // asteroid miner: crusher hopper with tumbling rocks
        roundRect(cx - h * 0.9, cy - h * 0.9, S * 0.9, S * 0.9, S * 0.1, '#3d342c');
        for (let i = 0; i < 4; i++) {
          const a = t * 1.5 + i * 1.6 + wx;
          circle(cx + Math.cos(a) * S * 0.2, cy + Math.sin(a) * S * 0.2, S * 0.1, i % 2 ? col : '#7d6a58');
        }
        break;
      }
      case 10: { // dyson collector: glowing solar hex
        ctx.save();
        ctx.shadowColor = col;
        ctx.shadowBlur = S * 0.4;
        ctx.fillStyle = '#3d3520';
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
          const px = cx + Math.cos(a) * h * 0.95, py = cy + Math.sin(a) * h * 0.95;
          i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
        }
        ctx.fill();
        ctx.restore();
        circle(cx, cy, S * (0.22 + 0.04 * Math.sin(t * 3 + wx)), col);
        break;
      }
      case 11: { // reality loom: shifting colours
        const hue = (t * 40 + wx * 20) % 360;
        roundRect(cx - h * 0.9, cy - h * 0.9, S * 0.9, S * 0.9, S * 0.2, `hsl(${hue}, 60%, 30%)`);
        if (detail)
          for (let i = 0; i < 3; i++) {
            ctx.strokeStyle = `hsla(${(hue + i * 60) % 360}, 90%, 70%, 0.8)`;
            ctx.lineWidth = Math.max(1, S * 0.04);
            ctx.beginPath();
            for (let k = 0; k <= 8; k++) {
              const px = cx - h * 0.7 + (k / 8) * S * 0.7;
              const py = cy + (i - 1) * S * 0.2 + Math.sin(k + t * 3 + i) * S * 0.06;
              k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
            }
            ctx.stroke();
          }
        break;
      }
    }
    // upgrade level: little lights along the top edge
    if (lvl && S >= 10) {
      for (let i = 0; i < lvl; i++) circle(cx - h * 0.75 + i * S * 0.13, cy - h * 0.75, Math.max(0.8, S * 0.035), Math.sin(t * 3 + i + wx) > -0.5 ? '#f0a63a' : '#5a4a2a');
    }
  }


  // ---------- frame ----------
  function bounds() {
    let minX = -6, maxX = 6, minY = -6, maxY = 6;
    const add = (x, y, s = 1) => {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + s);
      maxY = Math.max(maxY, y + s);
    };
    for (const m of machines) add(m.x, m.y, m.size);
    for (const b of belts) add(b.x, b.y);
    if (pendingPlot) add(pendingPlot.x, pendingPlot.y, pendingPlot.size);
    const pad = 4;
    return { minX: minX - pad, maxX: maxX + pad, minY: minY - pad, maxY: maxY + pad };
  }

  function drawBelt(b, s, t) {
    const appear = Math.min(1, Math.max(0, (t - b.born) / 0.25));
    if (appear <= 0) return;
    const cx = sx(b.x + 0.5), cy = sy(b.y + 0.5);
    const dx = b.nx - b.x, dy = b.ny - b.y;
    const w = s * 0.62;
    ctx.globalAlpha = appear;
    ctx.fillStyle = '#2b2f37';
    ctx.fillRect(cx - w / 2 - 1, cy - w / 2 - 1, w + 2, w + 2);
    // strip from this tile's centre to the edge it flows out of
    if (dx) ctx.fillRect(Math.min(cx, cx + dx * s * 0.5), cy - w / 2 - 1, s * 0.5 + 1, w + 2);
    else ctx.fillRect(cx - w / 2 - 1, Math.min(cy, cy + dy * s * 0.5), w + 2, s * 0.5 + 1);
    ctx.fillStyle = '#454b57';
    ctx.fillRect(cx - w / 2, cy - w / 2, w, w);
    if (dx) ctx.fillRect(Math.min(cx, cx + dx * s * 0.5), cy - w / 2, s * 0.5, w);
    else ctx.fillRect(cx - w / 2, Math.min(cy, cy + dy * s * 0.5), w, s * 0.5);
    if (s >= 12) {
      // moving chevron shows the direction of flow
      const f = ((t * BELT_SPEED) % 1) - 0.5;
      const ax = cx + dx * f * s, ay = cy + dy * f * s;
      const k = s * 0.14;
      ctx.strokeStyle = '#5c6372';
      ctx.lineWidth = Math.max(1, s * 0.06);
      ctx.beginPath();
      ctx.moveTo(ax - dx * k - dy * k * 1.4, ay - dy * k - dx * k * 1.4);
      ctx.lineTo(ax + dx * k, ay + dy * k);
      ctx.lineTo(ax - dx * k + dy * k * 1.4, ay - dy * k + dx * k * 1.4);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (!snap || !terrain || document.hidden || W === 0) return;
    if (now - lastDraw < 33) return; // ~30 fps keeps CPU low while it runs all day
    lastDraw = now;
    const t = now / 1000;
    nowT = t;
    const dt = Math.min(0.1, lastT ? t - lastT : 0);
    lastT = t;
    const gens = snap.generators;

    // camera: follows the whole factory unless you have panned or zoomed
    const bb = bounds();
    const fit = {
      x: (bb.minX + bb.maxX) / 2,
      y: (bb.minY + bb.maxY) / 2,
      s: Math.min(32, W / (bb.maxX - bb.minX), H / (bb.maxY - bb.minY)),
    };
    if (!cam) cam = { ...fit };
    if (view.follow) {
      const e = 1 - Math.pow(0.08, dt);
      cam.x += (fit.x - cam.x) * e;
      cam.y += (fit.y - cam.y) * e;
      cam.s += (fit.s - cam.s) * e;
    }
    const s = cam.s;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    rect(0, 0, W, H, '#14324d');
    ctx.imageSmoothingEnabled = s < TPX;
    ctx.drawImage(terrain, sx(-R), sy(-R), R * 2 * s, R * 2 * s);
    ctx.imageSmoothingEnabled = true;

    const vis = (x, y, sz = 1) => sx(x + sz) > -4 && sy(y + sz) > -4 && sx(x) < W + 4 && sy(y) < H + 4;

    // belts
    for (const b of belts) if (vis(b.x, b.y)) drawBelt(b, s, t);

    // items: machines push goods onto their belt, belts carry them to the hub
    for (const m of machines) {
      if (!m.out || t - m.born < 1) continue;
      m.next -= dt;
      if (m.next <= 0) {
        const lvl = gens[m.tier].level;
        m.next = (2.8 + rand(m.seedN) * 1.5) / (1 + lvl * 0.35);
        if (m.out === 'hub') hubPulse = Math.max(hubPulse, 0.15);
        else if (items.length < MAX_ITEMS && t >= m.out.born) items.push({ b: m.out, p: 0, c: TIER_COLORS[m.tier] });
      }
    }
    const isz = Math.max(1.5, s * 0.3);
    for (const it of items) {
      it.p += BELT_SPEED * dt;
      while (it.p >= 1 && it.b) {
        it.p -= 1;
        if (it.b.toHub) {
          it.b = null;
          hubPulse = Math.max(hubPulse, 0.12);
        } else it.b = it.b.next;
      }
      if (!it.b) continue;
      const x = it.b.x + 0.5 + (it.b.nx - it.b.x) * it.p, y = it.b.y + 0.5 + (it.b.ny - it.b.y) * it.p;
      if (vis(x - 0.5, y - 0.5)) rect(sx(x) - isz / 2, sy(y) - isz / 2, isz, isz, it.c);
    }
    items = items.filter((it) => it.b);

    // pending construction plot for the next machine type
    if (pendingPlot) {
      const p = pendingPlot;
      ctx.setLineDash([Math.max(2, s * 0.3), Math.max(2, s * 0.3)]);
      ctx.strokeStyle = 'rgba(240,166,58,0.7)';
      ctx.lineWidth = Math.max(1, s * 0.08);
      ctx.strokeRect(sx(p.x), sy(p.y), p.size * s, p.size * s);
      ctx.setLineDash([]);
      if (s >= 6) {
        ctx.fillStyle = 'rgba(240,166,58,0.85)';
        ctx.font = `${Math.round(s * p.size * 0.45)}px Segoe UI, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('?', sx(p.x + p.size / 2), sy(p.y + p.size / 2));
      }
    }

    // machines
    for (const m of machines) {
      if (!vis(m.x, m.y, m.size)) continue;
      let grow = 1;
      if (t - m.born < 0.6) {
        const g = Math.max(0, (t - m.born) / 0.6);
        grow = 1 - Math.pow(1 - g, 3) + Math.sin(g * Math.PI) * 0.18;
        if (Math.random() < 0.6) puff(m.x + Math.random() * m.size, m.y + Math.random() * m.size, 'rgba(240,166,58,', 0.2, false);
      }
      const S = m.size * s * 0.94 * grow;
      if (S > 0.5) drawMachine(m.tier, sx(m.x + m.size / 2), sy(m.y + m.size / 2), S, t + m.seedN * 0.31, gens[m.tier].level, m.x + m.size / 2, m.y + m.size / 2);
    }

    // hub
    hubPulse = Math.max(0, hubPulse - dt * 2);
    const hs = HUB * 2 * s * (1 + hubPulse * 0.06);
    const hx = sx(0), hy = sy(0);
    ctx.save();
    ctx.shadowColor = '#f0a63a';
    ctx.shadowBlur = 8 + hubPulse * 30 + Math.sin(t * 2) * 4;
    roundRect(hx - hs / 2, hy - hs / 2, hs, hs, s * 0.4, '#3d3426');
    ctx.restore();
    roundRect(hx - hs * 0.42, hy - hs * 0.42, hs * 0.84, hs * 0.84, s * 0.3, '#4f4230');
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(t * 0.4 * (snap.rate > 0 ? 1 : 0.1));
    ctx.fillStyle = '#f0a63a';
    ctx.font = `${Math.round(hs * 0.62)}px Segoe UI Symbol, Segoe UI, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⚙', 0, hs * 0.03);
    ctx.restore();

    // particles and +N floaters
    for (const p of particles) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.r += dt * 0.35;
      const a = Math.max(0, 1 - p.life / p.max) * 0.5;
      circle(sx(p.x), sy(p.y), p.r * s, p.color + a + ')');
    }
    particles = particles.filter((p) => p.life < p.max);
    ctx.textAlign = 'center';
    ctx.font = '600 14px Segoe UI, sans-serif';
    for (const f of floaters) {
      f.life += dt;
      ctx.fillStyle = `rgba(255,210,122,${Math.max(0, 1 - f.life)})`;
      ctx.fillText(f.text, f.x, f.y - f.life * 30);
    }
    floaters = floaters.filter((f) => f.life < 1);

    ctx.font = '11px Segoe UI, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(232,230,225,0.45)';
    ctx.fillText(view.follow ? 'Scroll to zoom · drag to pan' : 'Double-click to re-centre', 10, H - 10);
  }

  // ---------- input ----------
  function toWorld(e) {
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    return { x: (px - W / 2) / cam.s + cam.x, y: (py - H / 2) / cam.s + cam.y, px, py };
  }
  const onHub = (w) => w.x >= -HUB && w.x < HUB && w.y >= -HUB && w.y < HUB;

  function wireInput() {
    canvas.addEventListener('wheel', (e) => {
      if (!cam) return;
      e.preventDefault();
      view.follow = false;
      const w = toWorld(e);
      const f = Math.exp(-e.deltaY * 0.0015);
      cam.s = Math.min(60, Math.max(2, cam.s * f));
      cam.x = w.x - (w.px - W / 2) / cam.s;
      cam.y = w.y - (w.py - H / 2) / cam.s;
    }, { passive: false });
    canvas.addEventListener('mousedown', (e) => {
      if (!cam || !snap) return;
      drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false };
    });
    window.addEventListener('mousemove', (e) => {
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
        if (drag.moved) {
          view.follow = false;
          cam.x = drag.cx - dx / cam.s;
          cam.y = drag.cy - dy / cam.s;
          canvas.style.cursor = 'grabbing';
        }
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (drag && !drag.moved && e.target === canvas) {
        const w = toWorld(e);
        if (onHub(w)) {
          hubPulse = 1;
          floaters.push({ x: w.px, y: w.py, text: '+' + fmt(snap.clickValue), life: 0 });
          onHubClick && onHubClick();
        }
      }
      drag = null;
      canvas.style.cursor = 'default';
    });
    canvas.addEventListener('dblclick', () => {
      view.follow = true;
    });
    canvas.addEventListener('mousemove', (e) => {
      if (!cam || !snap || drag) return;
      const w = toWorld(e);
      if (onHub(w)) {
        canvas.style.cursor = 'pointer';
        canvas.title = 'Factory hub: click to assemble by hand';
        return;
      }
      canvas.style.cursor = 'default';
      const c = cells.get(key(Math.floor(w.x), Math.floor(w.y)));
      if (c && c.kind === 'machine') {
        const g = snap.generators[c.ref.tier];
        canvas.title = `${g.name}: ${g.owned} owned, ${fmt(g.rate)}/s`;
      } else if (c && c.kind === 'belt') canvas.title = 'Belt';
      else canvas.title = '';
    });
  }

  return {
    colors: TIER_COLORS,
    init(el, hubClick) {
      canvas = el;
      ctx = canvas.getContext('2d');
      onHubClick = hubClick;
      resize();
      new ResizeObserver(resize).observe(canvas);
      wireInput();
      requestAnimationFrame(frame);
    },
    update(s) {
      snap = s;
      syncLayout();
    },
  };
})();
