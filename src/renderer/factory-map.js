// Top-down factory map. Pure canvas, no image assets.
//
// Layout (in tiles): a 3x3 hub sits at the origin. A vertical trunk belt runs up and down through it.
// Each machine type owns a production row, alternating above and below the hub, further out for later tiers.
// Machines (2x2 tiles) fill each row outwards, alternating right and left of the trunk, with a belt alongside
// that carries goods to the trunk and into the hub. The factory walls wrap whatever has been built and the
// camera zooms out as the factory grows.

const FactoryMap = (() => {
  const TIER_COLORS = ['#8a93a6', '#c98b4a', '#e0b13a', '#e0663a', '#6fae5f', '#4d8fd6', '#43c9cf', '#a77bf0', '#d6d6e6', '#a08670', '#f2cf4a', '#ff7ad9'];
  const MAX_PER_ROW = 28;
  const MACHINE = 2; // tiles
  const PITCH = 2.25; // tiles between machine centres in a row
  const MAX_PX_PER_TILE = 30;

  let canvas, ctx, W = 0, H = 0, dpr = 1;
  let snap = null;
  let onHubClick = null;
  const prevShown = {};
  const spawnAt = {}; // `${tier}:${index}` -> time
  let particles = [];
  let floaters = [];
  let hubPulse = 0;
  let cam = null; // {x, y, s} current camera, eased towards target
  let lastDraw = 0;
  let lastT = 0;
  let machinesDrawn = []; // for hover lookup: {x, y, tier}

  const trees = Array.from({ length: 500 }, (_, i) => ({ x: (rand(i * 3.7) - 0.5) * 160, y: (rand(i * 9.1) - 0.5) * 120, r: 0.5 + rand(i * 1.9) * 0.7 }));

  function rand(seed) {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  function shownCount(n) {
    if (n <= 0) return 0;
    if (n <= 10) return n;
    return Math.min(MAX_PER_ROW, 10 + Math.floor(Math.log2(n / 10) * 5));
  }

  // ---------- geometry ----------
  function rowSide(tier) {
    return tier % 2 === 0 ? -1 : 1; // even tiers above the hub, odd below
  }
  function rowBeltY(tier) {
    const k = Math.floor(tier / 2);
    return rowSide(tier) * (2.5 + k * 4);
  }
  function rowMachineY(tier) {
    return rowBeltY(tier) + rowSide(tier) * 1.5;
  }
  function machinePos(tier, j) {
    const side = j % 2 === 0 ? 1 : -1;
    const m = Math.floor(j / 2);
    return { x: side * (2 + m * PITCH), y: rowMachineY(tier) };
  }
  function rowHalfLen(n, sideRight) {
    // how far the row extends on one side, in tiles
    const count = sideRight ? Math.ceil(n / 2) : Math.floor(n / 2);
    return count ? 2 + (count - 1) * PITCH + MACHINE / 2 : 0;
  }

  function worldBounds(gens) {
    let minX = -3, maxX = 3, minY = -3, maxY = 3;
    gens.forEach((g, i) => {
      const n = shownCount(g.owned);
      if (!n && !g.visible) return;
      const y = rowMachineY(i);
      minY = Math.min(minY, y - 1.5);
      maxY = Math.max(maxY, y + 1.5);
      const r = Math.max(rowHalfLen(Math.max(n, 1), true), 3);
      const l = Math.max(rowHalfLen(n, false), 3);
      maxX = Math.max(maxX, r + 0.5);
      minX = Math.min(minX, -l - 0.5);
    });
    return { minX: minX - 1.5, maxX: maxX + 1.5, minY: minY - 1.5, maxY: maxY + 1.5 };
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
    ctx.roundRect(x, y, w, h, r);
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

  // ---------- machines, drawn top-down at screen centre (cx, cy), size S px ----------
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

  // ---------- belts ----------
  function drawBeltH(x1, x2, y, s) {
    const a = Math.min(x1, x2), b = Math.max(x1, x2);
    rect(sx(a), sy(y - 0.3), (b - a) * s, 0.6 * s, '#3a3f4b');
    if (s >= 8) {
      ctx.fillStyle = '#454b59';
      for (let x = Math.ceil(a); x < b; x++) ctx.fillRect(sx(x), sy(y - 0.3), Math.max(1, s * 0.06), 0.6 * s);
    }
  }
  function drawBeltV(x, y1, y2, s) {
    const a = Math.min(y1, y2), b = Math.max(y1, y2);
    rect(sx(x - 0.3), sy(a), 0.6 * s, (b - a) * s, '#3a3f4b');
    if (s >= 8) {
      ctx.fillStyle = '#454b59';
      for (let y = Math.ceil(a); y < b; y++) ctx.fillRect(sx(x - 0.3), sy(y), 0.6 * s, Math.max(1, s * 0.06));
    }
  }
  function itemsAlong(len, spacing, speed, t, fn) {
    const off = (t * speed) % spacing;
    for (let d = off; d < len; d += spacing) fn(d);
  }
  function spacingFor(rate) {
    return Math.max(0.55, 3 - Math.log10(rate + 1) * 0.35);
  }

  // ---------- frame ----------
  function frame(now) {
    requestAnimationFrame(frame);
    if (!snap || document.hidden || W === 0) return;
    if (now - lastDraw < 33) return; // ~30 fps keeps CPU low while it runs all day
    lastDraw = now;
    const t = now / 1000;
    const dt = Math.min(0.1, lastT ? t - lastT : 0);
    lastT = t;
    const gens = snap.generators;

    // camera eases to fit everything built so far
    const bb = worldBounds(gens);
    const target = {
      x: (bb.minX + bb.maxX) / 2,
      y: (bb.minY + bb.maxY) / 2,
      s: Math.min(MAX_PX_PER_TILE, W / (bb.maxX - bb.minX), H / (bb.maxY - bb.minY)),
    };
    if (!cam) cam = { ...target };
    const e = 1 - Math.pow(0.05, dt); // smooth
    cam.x += (target.x - cam.x) * e;
    cam.y += (target.y - cam.y) * e;
    cam.s += (target.s - cam.s) * e;
    const s = cam.s;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // outside: grass and trees
    rect(0, 0, W, H, '#1d2a1f');
    const wall = { x1: bb.minX + 0.5, x2: bb.maxX - 0.5, y1: bb.minY + 0.5, y2: bb.maxY - 0.5 };
    for (const tr of trees) {
      if (tr.x > wall.x1 - 1 && tr.x < wall.x2 + 1 && tr.y > wall.y1 - 1 && tr.y < wall.y2 + 1) continue;
      const px = sx(tr.x), py = sy(tr.y);
      if (px < -20 || py < -20 || px > W + 20 || py > H + 20) continue;
      circle(px + s * 0.15, py + s * 0.15, tr.r * s, '#15201a');
      circle(px, py, tr.r * s, '#2c4a30');
      circle(px - tr.r * s * 0.3, py - tr.r * s * 0.3, tr.r * s * 0.45, '#3a5e3d');
    }

    // factory floor with tile grid, and the wall around it
    const fx = sx(wall.x1), fy = sy(wall.y1), fw = (wall.x2 - wall.x1) * s, fh = (wall.y2 - wall.y1) * s;
    rect(fx, fy, fw, fh, '#2a2d33');
    if (s >= 6) {
      ctx.fillStyle = '#30343b';
      for (let x = Math.ceil(wall.x1); x < wall.x2; x++) ctx.fillRect(sx(x), fy, 1, fh);
      for (let y = Math.ceil(wall.y1); y < wall.y2; y++) ctx.fillRect(fx, sy(y), fw, 1);
    }
    ctx.strokeStyle = '#555b66';
    ctx.lineWidth = Math.max(2, s * 0.3);
    ctx.strokeRect(fx, fy, fw, fh);

    // trunk belt runs between the furthest built rows
    let trunkTop = 0, trunkBottom = 0;
    gens.forEach((g, i) => {
      if (!g.owned) return;
      const y = rowBeltY(i);
      trunkTop = Math.min(trunkTop, y);
      trunkBottom = Math.max(trunkBottom, y);
    });
    if (trunkTop < 0) drawBeltV(0, trunkTop - 0.3, -1.5, s);
    if (trunkBottom > 0) drawBeltV(0, 1.5, trunkBottom + 0.3, s);

    // production rows
    machinesDrawn = [];
    const items = [];
    gens.forEach((g, i) => {
      const n = shownCount(g.owned);
      if (prevShown[i] !== undefined && n > prevShown[i]) for (let k = prevShown[i]; k < n; k++) spawnAt[`${i}:${k}`] = t;
      prevShown[i] = n;
      const by = rowBeltY(i);
      if (!n) {
        if (g.visible) {
          // construction plot waiting for the first machine
          const p = machinePos(i, 0);
          ctx.setLineDash([Math.max(2, s * 0.3), Math.max(2, s * 0.3)]);
          ctx.strokeStyle = 'rgba(240,166,58,0.55)';
          ctx.lineWidth = Math.max(1, s * 0.08);
          ctx.strokeRect(sx(p.x - 1), sy(p.y - 1), 2 * s, 2 * s);
          ctx.setLineDash([]);
          if (s >= 8) {
            ctx.fillStyle = 'rgba(240,166,58,0.7)';
            ctx.font = `${Math.round(s * 0.9)}px Segoe UI, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('?', sx(p.x), sy(p.y));
          }
          machinesDrawn.push({ x: p.x, y: p.y, tier: i });
        }
        return;
      }
      const r = rowHalfLen(n, true), l = rowHalfLen(n, false);
      drawBeltH(-l, r, by, s);
      // goods travel along the row towards the trunk
      const sp = spacingFor(g.rate);
      itemsAlong(r, sp, 1.2, t, (d) => items.push({ x: r - d, y: by, c: TIER_COLORS[i] }));
      if (l) itemsAlong(l, sp, 1.2, t, (d) => items.push({ x: -l + d, y: by, c: TIER_COLORS[i] }));
      // goods travel along the trunk from this row to the hub
      const dir = Math.sign(by);
      itemsAlong(Math.abs(by) - 1.5, sp * 1.5, 1.6, t + i * 0.37, (d) => items.push({ x: 0, y: by - dir * d, c: TIER_COLORS[i] }));

      for (let j = 0; j < n; j++) {
        const p = machinePos(i, j);
        const born = spawnAt[`${i}:${j}`];
        let grow = 1;
        if (born !== undefined) {
          grow = Math.min(1, (t - born) / 0.6);
          if (grow >= 1) delete spawnAt[`${i}:${j}`];
          else if (Math.random() < 0.6) puff(p.x + (Math.random() - 0.5) * 2, p.y + (Math.random() - 0.5) * 2, 'rgba(240,166,58,', 0.25, false);
          grow = 1 - Math.pow(1 - grow, 3) + Math.sin(grow * Math.PI) * 0.15; // small overshoot pop
        }
        const S = MACHINE * s * 0.92 * grow;
        if (S > 0.5) drawMachine(i, sx(p.x), sy(p.y), S, t + j * 0.31, g.level, p.x, p.y);
        machinesDrawn.push({ x: p.x, y: p.y, tier: i });
      }
    });
    const isz = Math.max(1.5, s * 0.32);
    for (const it of items) rect(sx(it.x) - isz / 2, sy(it.y) - isz / 2, isz, isz, it.c);

    // hub: click it to assemble by hand
    hubPulse = Math.max(0, hubPulse - dt * 3);
    const hs = 3 * s * (1 + hubPulse * 0.06);
    const hx = sx(0), hy = sy(0);
    ctx.save();
    ctx.shadowColor = '#f0a63a';
    ctx.shadowBlur = 8 + hubPulse * 20 + Math.sin(t * 2) * 4;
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
  }

  function toWorld(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - W / 2) / cam.s + cam.x, y: (e.clientY - r.top - H / 2) / cam.s + cam.y, px: e.clientX - r.left, py: e.clientY - r.top };
  }
  function onHub(w) {
    return Math.abs(w.x) <= 1.6 && Math.abs(w.y) <= 1.6;
  }

  return {
    colors: TIER_COLORS,
    init(el, hubClick) {
      canvas = el;
      ctx = canvas.getContext('2d');
      onHubClick = hubClick;
      resize();
      new ResizeObserver(resize).observe(canvas);
      canvas.addEventListener('mousemove', (e) => {
        if (!cam || !snap) return;
        const w = toWorld(e);
        if (onHub(w)) {
          canvas.style.cursor = 'pointer';
          canvas.title = 'Factory hub: click to assemble by hand';
          return;
        }
        canvas.style.cursor = 'default';
        const m = machinesDrawn.find((m) => Math.abs(m.x - w.x) <= 1 && Math.abs(m.y - w.y) <= 1);
        const g = m && snap.generators[m.tier];
        canvas.title = g ? (g.owned ? `${g.name}: ${g.owned} owned, ${fmt(g.rate)}/s` : `${g.name}: not built yet (${fmt(g.cost)})`) : '';
      });
      canvas.addEventListener('mousedown', (e) => {
        if (!cam || !snap) return;
        const w = toWorld(e);
        if (!onHub(w)) return;
        hubPulse = 1;
        floaters.push({ x: w.px, y: w.py, text: '+' + fmt(snap.clickValue), life: 0 });
        for (let i = 0; i < 2; i++) puff((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, 'rgba(240,166,58,', 0.12, false);
        onHubClick && onHubClick();
      });
      requestAnimationFrame(frame);
    },
    update(s) {
      snap = s;
    },
  };
})();
