// Animated factory scene. Pure canvas drawing, no image assets.
// Each machine type owns a lot on the ground (or a slot in the sky for late tiers).
// More copies appear as you buy more, upgrades add lights, and the main belt speeds up with your rate.

const Scene = (() => {
  const GROUND_TIERS = 8; // tiers 0-7 on the ground, 8-11 in the sky
  const MAX_SHOWN = 8;
  const SLOT_ORDER = [5, 6, 1, 2, 4, 7, 0, 3]; // front row is 4-7, back row 0-3
  const COLORS = {
    steel: '#4a5160',
    steelDark: '#343a46',
    steelLight: '#6b7385',
    accent: '#f0a63a',
    glow: '#ff7a2a',
    cyan: '#5fe3e8',
    violet: '#b48cff',
    window: '#ffd27a',
    red: '#ff4d4d',
  };

  let canvas, ctx, W = 0, H = 0, dpr = 1;
  let snap = null;
  const shownPrev = {};
  const spawnAt = {}; // `${gen}:${i}` -> time it appeared
  let smoke = [];
  let beltOffset = 0;
  let lastT = 0;
  let lastDraw = 0;
  const stars = Array.from({ length: 70 }, (_, i) => ({ x: rand(i * 3.1), y: rand(i * 7.7) * 0.6, r: rand(i * 1.3) }));
  const city = Array.from({ length: 40 }, (_, i) => ({ w: 0.02 + rand(i * 2.3) * 0.03, h: rand(i * 5.9) }));

  function rand(seed) {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  function shownCount(n) {
    if (n <= 0) return 0;
    if (n <= 4) return n;
    return Math.min(MAX_SHOWN, 4 + Math.floor(Math.log2(n / 4) * 1.5));
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    W = r.width;
    H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }

  // ---------- helpers ----------
  function rect(x, y, w, h, c) {
    ctx.fillStyle = c;
    ctx.fillRect(x, y, w, h);
  }
  function circle(x, y, r, c) {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  function lights(x, y, n, t, c = COLORS.accent) {
    // upgrade level shown as a row of little blinking lights
    for (let i = 0; i < n; i++) {
      const on = Math.sin(t * 3 + i * 1.7) > -0.6;
      circle(x + i * 4, y, 1.3, on ? c : '#5a4a2a');
    }
  }
  function puff(x, y, warm) {
    if (smoke.length > 260) return;
    smoke.push({ x, y, vx: 4 + Math.random() * 6, vy: -10 - Math.random() * 8, life: 0, max: 2.5 + Math.random() * 2, r: 2 + Math.random() * 2, warm });
  }

  // ---------- machine drawings (x = centre, y = ground, s = scale) ----------
  const DRAW = [
    // 0 Conveyor Belt
    (x, y, s, t, lvl) => {
      const w = 26 * s;
      rect(x - w / 2, y - 6 * s, w, 4 * s, COLORS.steelDark);
      for (let i = 0; i < 4; i++) circle(x - w / 2 + (i + 0.5) * (w / 4), y - 2 * s, 1.8 * s, COLORS.steel);
      const p = ((t * 0.6 + x * 0.01) % 1) * w;
      rect(x - w / 2 + p - 3 * s, y - 11 * s, 6 * s, 5 * s, '#a87a3c');
      lights(x - w / 2, y - 14 * s, lvl, t);
    },
    // 1 Stamping Press
    (x, y, s, t, lvl) => {
      rect(x - 9 * s, y - 26 * s, 18 * s, 4 * s, COLORS.steelLight);
      rect(x - 9 * s, y - 26 * s, 3 * s, 26 * s, COLORS.steel);
      rect(x + 6 * s, y - 26 * s, 3 * s, 26 * s, COLORS.steel);
      const k = Math.max(0, Math.sin(t * 4 + x));
      rect(x - 5 * s, y - 22 * s + k * 10 * s, 10 * s, 6 * s, COLORS.accent);
      rect(x - 7 * s, y - 4 * s, 14 * s, 4 * s, COLORS.steelDark);
      lights(x - 6 * s, y - 29 * s, lvl, t);
    },
    // 2 Robot Arm
    (x, y, s, t, lvl) => {
      rect(x - 6 * s, y - 5 * s, 12 * s, 5 * s, COLORS.steelDark);
      const a1 = -Math.PI / 2 + Math.sin(t * 1.5 + x) * 0.6;
      const a2 = a1 + 0.9 + Math.sin(t * 2.1 + x) * 0.7;
      const jx = x + Math.cos(a1) * 14 * s, jy = y - 5 * s + Math.sin(a1) * 14 * s;
      const hx = jx + Math.cos(a2) * 11 * s, hy = jy + Math.sin(a2) * 11 * s;
      ctx.strokeStyle = COLORS.accent;
      ctx.lineWidth = 3 * s;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y - 5 * s);
      ctx.lineTo(jx, jy);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      circle(jx, jy, 2.2 * s, COLORS.steelLight);
      circle(hx, hy, 1.8 * s, COLORS.cyan);
      lights(x - 5 * s, y - 8 * s, lvl, t);
    },
    // 3 Smelter
    (x, y, s, t, lvl) => {
      rect(x - 11 * s, y - 20 * s, 22 * s, 20 * s, COLORS.steel);
      rect(x + 4 * s, y - 36 * s, 5 * s, 16 * s, COLORS.steelDark);
      const f = 0.7 + 0.3 * Math.sin(t * 9 + x);
      ctx.globalAlpha = f;
      rect(x - 6 * s, y - 10 * s, 9 * s, 7 * s, COLORS.glow);
      ctx.globalAlpha = 1;
      if (Math.random() < 0.08) puff(x + 6.5 * s, y - 36 * s, false);
      lights(x - 10 * s, y - 23 * s, lvl, t);
    },
    // 4 Assembly Line
    (x, y, s, t, lvl) => {
      const w = 34 * s;
      rect(x - w / 2, y - 16 * s, w, 16 * s, COLORS.steelDark);
      ctx.fillStyle = COLORS.steel;
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const bx = x - w / 2 + (i * w) / 3;
        ctx.moveTo(bx, y - 16 * s);
        ctx.lineTo(bx + w / 3, y - 24 * s);
        ctx.lineTo(bx + w / 3, y - 16 * s);
      }
      ctx.fill();
      for (let i = 0; i < 4; i++) {
        const lit = Math.sin(t * 0.7 + i * 2 + x) > -0.3;
        rect(x - w / 2 + 3 * s + i * 8 * s, y - 12 * s, 5 * s, 4 * s, lit ? COLORS.window : '#2a2d35');
      }
      lights(x - w / 2 + 2 * s, y - 27 * s, lvl, t);
    },
    // 5 Mega Plant
    (x, y, s, t, lvl) => {
      rect(x - 14 * s, y - 40 * s, 28 * s, 40 * s, COLORS.steel);
      rect(x - 10 * s, y - 56 * s, 5 * s, 16 * s, COLORS.steelDark);
      rect(x + 4 * s, y - 52 * s, 5 * s, 12 * s, COLORS.steelDark);
      for (let r = 0; r < 4; r++)
        for (let c = 0; c < 3; c++) {
          const lit = rand(r * 7 + c * 3 + Math.floor(t / 4 + x)) > 0.3;
          rect(x - 10 * s + c * 7 * s, y - 34 * s + r * 8 * s, 4 * s, 4 * s, lit ? COLORS.window : '#2a2d35');
        }
      if (Math.sin(t * 3) > 0.6) circle(x - 7.5 * s, y - 58 * s, 1.6 * s, COLORS.red);
      if (Math.random() < 0.1) puff(x - 7.5 * s, y - 56 * s, false);
      if (Math.random() < 0.07) puff(x + 6.5 * s, y - 52 * s, false);
      lights(x - 12 * s, y - 43 * s, lvl, t);
    },
    // 6 Nanofab
    (x, y, s, t, lvl) => {
      const g = 0.5 + 0.5 * Math.sin(t * 2 + x);
      ctx.save();
      ctx.shadowColor = COLORS.cyan;
      ctx.shadowBlur = 10 * g * s;
      ctx.fillStyle = '#2f5d66';
      ctx.beginPath();
      ctx.arc(x, y, 15 * s, Math.PI, 0);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = `rgba(95,227,232,${0.4 + 0.5 * g})`;
      ctx.lineWidth = 1.2 * s;
      ctx.beginPath();
      ctx.arc(x, y, 10 * s, Math.PI, 0);
      ctx.stroke();
      lights(x - 6 * s, y - 18 * s, lvl, t, COLORS.cyan);
    },
    // 7 Fusion Forge
    (x, y, s, t, lvl) => {
      rect(x - 5 * s, y - 44 * s, 10 * s, 44 * s, COLORS.steelDark);
      rect(x - 9 * s, y - 8 * s, 18 * s, 8 * s, COLORS.steel);
      const p = 0.6 + 0.4 * Math.sin(t * 5 + x);
      ctx.save();
      ctx.shadowColor = COLORS.violet;
      ctx.shadowBlur = 14 * p * s;
      ctx.strokeStyle = COLORS.violet;
      ctx.lineWidth = 2.5 * s;
      ctx.beginPath();
      ctx.ellipse(x, y - 34 * s, 14 * s, 5 * s, Math.sin(t * 0.8) * 0.3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      circle(x, y - 34 * s, 3 * s * p, '#fff');
      lights(x - 6 * s, y - 47 * s, lvl, t, COLORS.violet);
    },
  ];

  // ---------- sky tiers ----------
  function drawSky(gens, t, groundY) {
    const orb = gens[8], ast = gens[9], dys = gens[10], loom = gens[11];
    // Reality Loom: aurora ribbons across the top
    if (loom && loom.owned) {
      const n = shownCount(loom.owned);
      for (let k = 0; k < n; k++) {
        ctx.strokeStyle = `hsla(${(t * 20 + k * 40) % 360}, 80%, 65%, ${0.12 + 0.03 * n})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (let x = 0; x <= W; x += 8) {
          const yy = 14 + k * 5 + Math.sin(x * 0.015 + t * (0.6 + k * 0.1) + k) * 6;
          x === 0 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }
    }
    // Dyson Smelter: a sun with a growing shell of panels
    if (dys && (dys.owned || dys.visible)) {
      const cx = W - 50, cy = 46, r = 18;
      ctx.save();
      ctx.shadowColor = '#ffcc55';
      ctx.shadowBlur = 25;
      circle(cx, cy, r, dys.owned ? '#ffd76a' : 'rgba(255,215,106,0.25)');
      ctx.restore();
      const n = dys.owned ? 2 + shownCount(dys.owned) * 2 : 0;
      for (let i = 0; i < n; i++) {
        const a = (i / 18) * Math.PI * 2 + t * 0.1;
        ctx.strokeStyle = COLORS.steelLight;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, r + 8, a, a + 0.25);
        ctx.stroke();
      }
    }
    // Orbital Foundry: stations orbiting overhead
    if (orb && orb.owned) {
      const n = shownCount(orb.owned);
      for (let i = 0; i < n; i++) {
        const a = t * 0.25 + (i / n) * Math.PI * 2;
        const x = W * 0.45 + Math.cos(a) * W * 0.3;
        const y = 50 + Math.sin(a) * 18;
        rect(x - 6, y - 1.5, 12, 3, COLORS.steelLight);
        rect(x - 2, y - 3, 4, 6, COLORS.accent);
        circle(x + 7, y, 1, Math.sin(t * 4 + i) > 0 ? COLORS.red : COLORS.steel);
      }
    }
    // Asteroid Miner: drifting rocks with mining beams
    if (ast && ast.owned) {
      const n = shownCount(ast.owned);
      for (let i = 0; i < n; i++) {
        const x = ((rand(i * 4.1) * W + t * (6 + i)) % (W + 40)) - 20;
        const y = 30 + rand(i * 9.3) * (groundY * 0.35);
        circle(x, y, 5 + rand(i) * 3, '#6d6257');
        circle(x - 2, y - 1, 1.5, '#584e45');
        const mx = x + 14, my = y + 6;
        rect(mx - 3, my - 2, 6, 4, COLORS.steelLight);
        if (Math.sin(t * 6 + i * 2) > 0) {
          ctx.strokeStyle = 'rgba(95,227,232,0.8)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(mx - 3, my);
          ctx.lineTo(x + 4, y + 1);
          ctx.stroke();
        }
      }
    }
  }

  // ---------- frame ----------
  function frame(now) {
    requestAnimationFrame(frame);
    if (!snap || document.hidden || W === 0) return;
    if (now - lastDraw < 33) return; // ~30 fps is plenty and keeps CPU low all day
    lastDraw = now;
    const t = now / 1000;
    const dt = Math.min(0.1, lastT ? t - lastT : 0);
    lastT = t;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const gens = snap.generators;
    const tiersOwned = gens.filter((g) => g.owned > 0).length;
    const groundY = H - 44;

    // sky
    const sky = ctx.createLinearGradient(0, 0, 0, groundY);
    sky.addColorStop(0, '#0d1018');
    sky.addColorStop(1, '#2a2230');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, groundY);
    for (const s of stars) {
      ctx.globalAlpha = 0.25 + 0.35 * Math.abs(Math.sin(t * 0.5 + s.r * 10));
      circle(s.x * W, s.y * groundY, 0.6 + s.r * 0.6, '#fff');
    }
    ctx.globalAlpha = 1;

    // distant city grows with the number of machine types you own
    const cityH = 10 + (tiersOwned / gens.length) * groundY * 0.45;
    let cx = 0;
    ctx.fillStyle = '#1b1d26';
    for (let i = 0; cx < W; i++) {
      const b = city[i % city.length];
      const w = b.w * W;
      const h = cityH * (0.4 + b.h * 0.6);
      ctx.fillRect(cx, groundY - h, w - 2, h);
      cx += w;
    }

    drawSky(gens, t, groundY);

    // ground
    rect(0, groundY, W, H - groundY, '#22252c');
    rect(0, groundY, W, 2, '#30343e');

    // ground lots
    const zw = W / GROUND_TIERS;
    const s = Math.max(0.8, Math.min(2.2, zw / 72, groundY / 95));
    for (let gi = 0; gi < GROUND_TIERS; gi++) {
      const g = gens[gi];
      const zx = gi * zw;
      const n = shownCount(g.owned);
      if (shownPrev[g.id] !== undefined && n > shownPrev[g.id]) {
        for (let k = shownPrev[g.id]; k < n; k++) spawnAt[`${g.id}:${k}`] = t;
      }
      shownPrev[g.id] = n;

      if (!n) {
        if (g.visible) {
          // empty lot waiting for its first machine
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(240,166,58,0.35)';
          ctx.strokeRect(zx + zw * 0.2, groundY - 26 * s, zw * 0.6, 24 * s);
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(240,166,58,0.5)';
          ctx.font = `${11 * s}px Segoe UI, sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText('?', zx + zw / 2, groundY - 10 * s);
        }
        continue;
      }
      const slots = SLOT_ORDER.slice(0, n).sort((a, b) => a - b); // back row first
      for (const slot of slots) {
        const back = slot < 4;
        const col = slot % 4;
        const k = SLOT_ORDER.indexOf(slot);
        const born = spawnAt[`${g.id}:${k}`];
        let grow = 1;
        if (born !== undefined) {
          grow = Math.min(1, (t - born) / 0.5);
          grow = 1 - Math.pow(1 - grow, 3);
          if (grow >= 1) delete spawnAt[`${g.id}:${k}`];
          else if (Math.random() < 0.5) puff(zx + zw * (0.16 + 0.23 * col), groundY - 4, true);
        }
        const x = zx + zw * (0.16 + 0.23 * col) + (back ? zw * 0.1 : 0);
        const y = back ? groundY + 4 : groundY + 18;
        const sc = s * (back ? 0.72 : 0.9) * grow;
        ctx.globalAlpha = back ? 0.75 : 1;
        if (sc > 0.01) DRAW[gi](x, y, sc, t + col * 0.37, g.level);
        ctx.globalAlpha = 1;
      }
      // owned count under each lot
      ctx.fillStyle = 'rgba(232,230,225,0.55)';
      ctx.font = '10px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(g.owned, zx + zw / 2, H - 3);
    }

    // smoke
    for (const p of smoke) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.r += dt * 2.5;
      const a = Math.max(0, 1 - p.life / p.max) * (p.warm ? 0.6 : 0.35);
      circle(p.x, p.y, p.r, p.warm ? `rgba(240,166,58,${a})` : `rgba(160,160,170,${a})`);
    }
    smoke = smoke.filter((p) => p.life < p.max);

    // main belt along the bottom: faster and busier as your rate grows
    const beltY = H - 16;
    rect(0, beltY, W, 3, '#3a3f4b');
    const lg = Math.log10(snap.rate + 1);
    const speed = 15 + lg * 12;
    const gap = Math.max(18, 90 - lg * 10);
    beltOffset = (beltOffset + speed * dt) % gap;
    if (snap.rate > 0) {
      const topTier = gens.reduce((m, g, i) => (g.owned ? i : m), 0);
      const hue = 30 + topTier * 25;
      for (let x = -gap + beltOffset; x < W; x += gap) rect(x, beltY - 5, 6, 5, `hsl(${hue}, 55%, 55%)`);
    }
  }

  function hoverTitle(e) {
    if (!snap) return;
    const r = canvas.getBoundingClientRect();
    const gi = Math.floor(((e.clientX - r.left) / r.width) * GROUND_TIERS);
    const g = snap.generators[gi];
    canvas.title = g && (g.owned || g.visible) ? `${g.name}: ${g.owned} owned, ${fmt(g.rate)}/s` : '';
  }

  return {
    init(el) {
      canvas = el;
      ctx = canvas.getContext('2d');
      resize();
      new ResizeObserver(resize).observe(canvas);
      canvas.addEventListener('mousemove', hoverTitle);
      requestAnimationFrame(frame);
    },
    update(s) {
      snap = s;
    },
  };
})();
