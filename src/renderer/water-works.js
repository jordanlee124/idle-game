// The waterworks people build, painted flat on the ground: ditches from the river to the fields, dams across
// small rivers, and the stone channels that carry clean water into the towns. The simulation (src/water.js)
// says where they run and how much water is in them; the pond behind a dam is ordinary water and is not
// drawn here. A caller sets the canvas so that one unit is one tile.
const WaterWorks = (() => {
  const hash = (a, b) => {
    const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const rgba = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const wetTile = (world, x, y) => x >= 0 && y >= 0 && x < world.W && y < world.H && world.tiles[Math.floor(y) * world.W + Math.floor(x)] === 2;

  // a gently curving line through tile centres, nudged a little so it doesn't follow the grid
  function curve(p, pts) {
    p.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k + 1 < pts.length; k++) p.quadraticCurveTo(pts[k][0], pts[k][1], (pts[k][0] + pts[k + 1][0]) / 2, (pts[k][1] + pts[k + 1][1]) / 2);
    const e = pts[pts.length - 1];
    if (pts.length > 1) p.lineTo(e[0], e[1]);
  }
  function points(world, a, tiles, ends) {
    const at = (i, k) => {
      const x = i % world.W, y = (i / world.W) | 0;
      return [x + 0.5 + (k ? (hash(i, 3) - 0.5) * 0.4 : 0), y + 0.5 + (k ? (hash(i, 4) - 0.5) * 0.4 : 0)];
    };
    const pts = tiles.map((i) => at(i, 1)), src = at(a, ends[a] ? 1 : 0), first = pts[0];
    // from open water it starts at the shore, not in the middle of the stream
    const open = !ends[a];
    return { pts: [open ? [(src[0] + first[0]) / 2, (src[1] + first[1]) / 2] : src, ...pts], open, src };
  }

  // Paths are kept until a ditch changes. A place's works: { canals: [...], dam, aqua } as the snapshot sends them.
  const kept = new Map();
  function build(world, id, v) {
    const key = `${world.W}|${v.canals.map((c) => `${c.a}:${c.p.length}:${c.p[c.p.length - 1]}:${c.done}`).join()}|${v.aqua ? `${v.aqua.a}:${v.aqua.p.length}` : ''}`;
    const hit = kept.get(id);
    if (hit && hit.key === key && hit.world === world) return hit;
    const mine = {};
    for (const c of v.canals) for (const i of c.p) mine[i] = 1;
    const out = { key, world, canals: [], aqua: null, x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 };
    const box = (pts) => {
      for (const [x, y] of pts) {
        out.x0 = Math.min(out.x0, x);
        out.y0 = Math.min(out.y0, y);
        out.x1 = Math.max(out.x1, x);
        out.y1 = Math.max(out.y1, y);
      }
    };
    for (const c of v.canals) {
      const L = points(world, c.a, c.p, mine), line = new Path2D(), run = new Path2D(), side = new Path2D();
      box(L.pts);
      curve(line, L.pts);
      curve(run, L.open ? [[L.pts[0][0] + (L.src[0] - L.pts[0][0]) * 0.5, L.pts[0][1] + (L.src[1] - L.pts[0][1]) * 0.5], ...L.pts] : L.pts);
      // little furrows leading off to either side, where the farmers let the water out
      for (let k = 1; k < L.pts.length; k++) {
        const [x, y] = L.pts[k], [px, py] = L.pts[k - 1], l = Math.hypot(x - px, y - py) || 1, nx = -(y - py) / l, ny = (x - px) / l;
        for (const g of [-1, 1]) {
          const n = hash(c.p[k - 1] || k, 7 + g), i = Math.floor(y + ny * g * 1.2) * world.W + Math.floor(x + nx * g * 1.2);
          if (world.tiles[i] !== 4) continue; // only where a field lies beside it
          side.moveTo(x, y);
          side.quadraticCurveTo(x + nx * g * 0.7, y + ny * g * 0.7, x + nx * g * (1.2 + n * 0.6) + (n - 0.5) * 0.5, y + ny * g * (1.2 + n * 0.6) + (n - 0.5) * 0.5);
        }
      }
      out.canals.push({ line, run, side, open: L.open, gate: L.pts[0], toward: L.pts[1] });
    }
    if (v.aqua) {
      const L = points(world, v.aqua.a, v.aqua.p, {}), line = new Path2D(), piers = [];
      // cut stone runs truer than a ditch: straight from one tile to the third after it
      const pts = L.pts.filter((q, k) => k % 3 === 0 || k === L.pts.length - 1);
      pts.forEach(([x, y], k) => (k ? line.lineTo(x, y) : line.moveTo(x, y)));
      for (let k = 1; k < pts.length; k++) {
        const [x, y] = pts[k - 1], dx = pts[k][0] - x, dy = pts[k][1] - y, n = Math.max(1, Math.round(Math.hypot(dx, dy) / 0.7));
        for (let j = 0; j < n; j++) piers.push([x + (dx * j) / n, y + (dy * j) / n, Math.atan2(dy, dx)]);
      }
      box(pts);
      out.aqua = { line, piers, end: pts[pts.length - 1], done: v.aqua.done };
    }
    kept.set(id, out);
    return out;
  }

  // o: { s: pixels a tile, snow: 0..1, view: [x0, y0, x1, y1] }
  function ditches(ctx, world, id, v, o) {
    const b = build(world, id, v), [x0, y0, x1, y1] = o.view;
    if (!b.canals.length || b.x1 < x0 - 2 || b.x0 > x1 + 2 || b.y1 < y0 - 2 || b.y0 > y1 + 2) return;
    const px = 1 / o.s, snow = o.snow, wide = (w, min) => Math.max(w, min * px);
    const lay = (path, w, style) => {
      ctx.lineWidth = w;
      ctx.strokeStyle = style;
      ctx.stroke(path);
    };
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // all of one layer before the next, so that side ditches join the main one cleanly
    const each = (f) => b.canals.forEach((c, k) => f(c, v.canals[k]));
    const water = (q) => mix(mix([112, 92, 62], [52, 104, 128], Math.min(1, 0.25 + q)), [206, 220, 230], snow * 0.8);
    if (o.s < 9) {
      each((c) => lay(c.line, wide(0.34, 1.8), rgba(mix([108, 86, 56], [220, 222, 224], snow * 0.7), 0.6)));
      each((c, m) => lay(c.run, wide(0.18, 1), rgba(water(m.done ? m.q : 0), 0.95)));
      ctx.restore();
      return;
    }
    // the grass stands green along a ditch that runs
    each((c, m) => { if (m.done && m.q > 0.3 && snow < 0.5) for (const w of [1.5, 1.05]) lay(c.line, w, `rgba(70,124,52,${0.13 * m.q * (1 - snow)})`); });
    each((c, m) => {
      if (!m.done) return;
      lay(c.side, 0.11, rgba(mix([104, 80, 50], [214, 216, 218], snow * 0.7), 0.7));
      lay(c.side, 0.05, rgba(water(m.q), 0.85));
    });
    // the earth thrown up on either side, its lit crest, and the cut
    each((c) => lay(c.line, 0.54, rgba(mix([92, 72, 44], [226, 230, 234], snow * 0.8), 0.45)));
    each((c) => lay(c.line, 0.44, rgba(mix([150, 122, 82], [240, 243, 247], snow * 0.85))));
    each((c) => lay(c.line, 0.29, rgba(mix([84, 64, 40], [150, 150, 150], snow * 0.5))));
    each((c, m) => {
      const q = m.done ? m.q : 0;
      lay(c.run, 0.12 + 0.1 * q, rgba(water(q)));
      if (q > 0.3) lay(c.run, 0.05, `rgba(150,196,208,${0.3 * q})`); // light on the water
      // mud banks where it silts up
      if (m.silt >= 40) {
        ctx.setLineDash([0.12, 0.55]);
        lay(c.line, 0.16, rgba([122, 98, 64], Math.min(0.95, m.silt / 90)));
        ctx.setLineDash([]);
      }
    });
    // a plank gate where the water is let in
    each((c, m) => {
      if (!c.open || !m.done) return;
      const a = Math.atan2(c.toward[1] - c.gate[1], c.toward[0] - c.gate[0]);
      ctx.save();
      ctx.translate(c.gate[0] + Math.cos(a) * 0.12, c.gate[1] + Math.sin(a) * 0.12);
      ctx.rotate(a);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(-0.02, -0.24, 0.16, 0.54);
      ctx.fillStyle = '#7d5f3c';
      ctx.fillRect(-0.05, -0.17, 0.1, 0.34);
      ctx.fillStyle = '#4d3822';
      for (const y of [-0.27, 0.17]) ctx.fillRect(-0.08, y, 0.16, 0.1);
      ctx.restore();
    });
    ctx.restore();
  }

  // the bank across the river: earth faced with stone on the side of the pond, and water falling over the spillway
  function dam(ctx, world, m, o) {
    const cx = (m.i % world.W) + 0.5, cy = ((m.i / world.W) | 0) + 0.5, [x0, y0, x1, y1] = o.view;
    if (cx < x0 - 6 || cx > x1 + 6 || cy < y0 - 6 || cy > y1 + 6) return;
    // it reaches from dry ground to dry ground, measured just behind it
    const reach = (g) => {
      let k = 0.5;
      while (k < 4.6 && (wetTile(world, cx - m.dy * g * k - m.dx * 0.7, cy + m.dx * g * k - m.dy * 0.7) || wetTile(world, cx - m.dy * g * k, cy + m.dx * g * k))) k += 0.25;
      return k + 0.45;
    };
    const R = reach(1), L = reach(-1), snow = o.snow, seed = m.i;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.atan2(m.dy, m.dx)); // x runs down the river
    // one side is built, then the other: it closes last in the middle
    const half = m.up ? 1 : Math.max(0.12, m.f);
    const parts = m.up ? [[-L, R]] : [[-L, -L * (1 - half) - 0.15], [R * (1 - half) + 0.15, R]];
    const earth = mix(m.up ? [116, 118, 70] : [138, 110, 72], [236, 240, 245], snow * 0.85), stone = mix([140, 134, 122], [226, 230, 235], snow * 0.6);
    for (const [a, b] of parts) {
      if (b - a < 0.2) continue;
      // (it narrows into the slope at its ends)
      const slim = (y) => Math.sqrt(Math.max(0.12, Math.min(1, (m.up || y < 0 ? y + L : 9) / 0.9, (m.up || y > 0 ? R - y : 9) / 0.9)));
      const bank = (w0, w1, dx, dy) => {
        ctx.beginPath();
        ctx.moveTo(-w0 * slim(a) + dx, a + dy);
        const n = Math.max(2, Math.ceil((b - a) / 0.5));
        for (let k = 1; k <= n; k++) ctx.lineTo(-w0 * slim(a + ((b - a) * k) / n) + dx + (hash(seed, k) - 0.5) * 0.06, a + ((b - a) * k) / n + dy);
        for (let k = n; k >= 0; k--) ctx.lineTo(w1 * slim(a + ((b - a) * k) / n) + dx + (hash(seed, k + 40) - 0.5) * 0.14, a + ((b - a) * k) / n + dy);
        ctx.closePath();
        ctx.fill();
      };
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      bank(0.3, 0.72, 0.05, 0.05);
      ctx.fillStyle = rgba(mix(earth, [30, 30, 20], 0.28));
      bank(0.34, 0.64, 0, 0);
      ctx.fillStyle = rgba(earth);
      bank(0.34, 0.4, 0, 0);
      ctx.fillStyle = rgba(mix([176, 150, 108], [240, 243, 247], snow * 0.85));
      bank(0.2, 0.14, 0, 0); // the trodden way along the top
      if (o.s >= 9) for (let y = a + 0.1, k = 0; y < b - 0.05; y += 0.19, k++) {
        ctx.fillStyle = rgba(mix(stone, [70, 66, 60], hash(seed, k + 80) * 0.45));
        ctx.beginPath();
        ctx.ellipse(-0.31 * slim(y) + (hash(seed, k + 90) - 0.5) * 0.05, y, 0.1, 0.095, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (m.up) {
      // the spillway: two stone cheeks and the water going over
      ctx.fillStyle = rgba(mix([60, 112, 134], [206, 220, 230], snow * 0.5));
      ctx.fillRect(-0.42, -0.17, 1.15, 0.34);
      ctx.fillStyle = 'rgba(236,246,248,0.75)';
      for (let k = 0; k < 5; k++) ctx.fillRect(0.12 + hash(seed, k + 20) * 0.12, -0.15 + k * 0.065, 0.42 + hash(seed, k + 30) * 0.2, 0.025);
      ctx.beginPath();
      ctx.ellipse(0.74, 0, 0.16, 0.22, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(236,246,248,0.4)';
      ctx.fill();
      ctx.fillStyle = rgba(stone);
      for (const y of [-0.27, 0.17]) ctx.fillRect(-0.42, y, 0.98, 0.1);
    } else if (o.s >= 9) {
      // stakes driven across the gap where it will close
      ctx.fillStyle = '#5a4128';
      for (let y = -L * (1 - half); y < R * (1 - half); y += 0.3) ctx.fillRect(-0.03, y, 0.07, 0.07);
    }
    ctx.restore();
  }

  function aqueduct(ctx, world, id, v, o) {
    if (!v.aqua) return;
    const b = build(world, id, v), [x0, y0, x1, y1] = o.view, A = b.aqua;
    if (b.x1 < x0 - 2 || b.x0 > x1 + 2 || b.y1 < y0 - 2 || b.y0 > y1 + 2) return;
    const px = 1 / o.s, snow = o.snow;
    ctx.save();
    ctx.lineJoin = 'miter';
    const lay = (w, min, style) => {
      ctx.lineWidth = Math.max(w, min * px);
      ctx.strokeStyle = style;
      ctx.stroke(A.line);
    };
    if (o.s >= 9) {
      // it stands on low arches: a shadow beside it, broken where the light comes through, and the piers
      ctx.save();
      ctx.translate(0.1, 0.16);
      lay(0.2, 1, 'rgba(0,0,0,0.22)');
      ctx.restore();
      ctx.fillStyle = rgba(mix([122, 114, 100], [200, 204, 208], snow * 0.4));
      for (const [x, y, a] of A.piers) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(a);
        ctx.fillRect(-0.09, -0.21, 0.18, 0.42);
        ctx.restore();
      }
    }
    lay(0.3, 2, rgba(mix([112, 106, 94], [190, 194, 198], snow * 0.5)));
    lay(0.25, 1.6, rgba(mix([188, 180, 162], [238, 241, 245], snow * 0.7)));
    lay(0.11, 0.8, rgba(A.done ? mix([70, 126, 148], [206, 220, 230], snow * 0.6) : [128, 120, 106]));
    if (A.done && o.s >= 9) {
      // the basin it falls into
      const [x, y] = A.end, ring = (r, c) => {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = c;
        ctx.fill();
      };
      ctx.save();
      ctx.translate(0.05, 0.08);
      ring(0.4, 'rgba(0,0,0,0.25)');
      ctx.restore();
      ring(0.38, rgba(mix([150, 142, 126], [226, 230, 234], snow * 0.5)));
      ring(0.33, rgba(mix([196, 188, 170], [240, 243, 247], snow * 0.6)));
      ring(0.26, rgba(mix([62, 118, 142], [206, 220, 230], snow * 0.4)));
      ctx.lineWidth = 0.02;
      ctx.strokeStyle = 'rgba(224,240,244,0.6)';
      for (const r of [0.09, 0.17]) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  return { ditches, dam, aqueduct };
})();
