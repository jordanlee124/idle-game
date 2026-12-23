// How work sites look up close: smithies, kilns, workshop yards, mines, quarries, charcoal burners and the
// small things people have in front of them at work. Seen from above with the light from the top left, like
// the houses. Everything here only paints; work-sites.js says what stands where and who works there.
// Sizes are in tiles about the middle of the thing painted; px is how many device pixels a tile gets, so
// the finest marks are left out where they would not show; sn (0 to 1) is the snow lying.
const WorkArt = (() => {
  const TAU = Math.PI * 2;
  const { mix, shade } = WarArt;
  const rnd = (i, k = 0) => {
    let x = Math.imul((i | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(k + 1, 0xc2b2ae35);
    x = Math.imul(x ^ (x >>> 13), 0x27d4eb2f);
    return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
  };
  const disc = (g, x, y, r, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
  const ell = (g, x, y, rx, ry, c, a = 0) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, rx, ry, a, 0, TAU); g.fill(); };
  const box = (g, x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const line = (g, w, c, ...P) => {
    g.strokeStyle = c;
    g.lineWidth = w;
    g.beginPath();
    P.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
  };
  const poly = (g, c, P) => { g.fillStyle = c; g.beginPath(); for (const [x, y] of P) g.lineTo(x, y); g.closePath(); g.fill(); };
  const SHADE = 'rgba(22,16,10,0.34)', EDGE = 'rgba(26,18,10,0.5)';
  // a ragged round outline, the same for the same seed
  function blob(g, x, y, rx, ry, seed, rough = 0.16, n = 14) {
    const P = [];
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU, q = 1 - rough / 2 + rnd(seed, k) * rough;
      P.push([x + Math.cos(a) * rx * q, y + Math.sin(a) * ry * q]);
    }
    g.beginPath();
    for (let k = 0; k <= n; k++) {
      const [ax, ay] = P[k % n], [bx, by] = P[(k + 1) % n];
      if (k) g.quadraticCurveTo(ax, ay, (ax + bx) / 2, (ay + by) / 2);
      else g.moveTo((ax + bx) / 2, (ay + by) / 2);
    }
  }
  // something round standing up, lit from the top left
  function dome(g, x, y, r, c, ry = r, up = 0.25, down = 0.35) {
    const gr = g.createRadialGradient(x - r * 0.4, y - ry * 0.45, 0, x, y, Math.max(r, ry) * 1.05);
    gr.addColorStop(0, shade(c, up));
    gr.addColorStop(0.5, c);
    gr.addColorStop(1, shade(c, -down));
    ell(g, x, y, r, ry, gr);
  }
  // trodden, stained earth fading out at the edge, with flecks of what is worked there
  function floor(g, R, ry, seed, c, a, flecks, sn, n = 40) {
    const rgb = (k) => `rgba(${parseInt(c.slice(1, 3), 16)},${parseInt(c.slice(3, 5), 16)},${parseInt(c.slice(5, 7), 16)},${k})`;
    g.save();
    g.scale(1, ry / R);
    for (let k = 0; k < 6; k++) {
      const an = rnd(seed, 60 + k) * TAU, d = k ? R * 0.26 : 0, r = R * (k ? 0.72 : 0.95), x = Math.cos(an) * d, y = Math.sin(an) * d;
      const gr = g.createRadialGradient(x, y, r * 0.35, x, y, r);
      gr.addColorStop(0, rgb(a * 0.45 * (1 - sn * 0.7)));
      gr.addColorStop(1, rgb(0));
      disc(g, x, y, r, gr);
    }
    for (let k = 0; k < n; k++) {
      const an = rnd(seed, 100 + k) * TAU, d = R * 0.86 * Math.sqrt(rnd(seed, 200 + k)), z = 0.012 + rnd(seed, 300 + k) * 0.02;
      g.globalAlpha = (0.75 - (d / R) * 0.5) * (1 - sn * 0.6);
      ell(g, Math.cos(an) * d, Math.sin(an) * d, z * 1.4, z, flecks[k % flecks.length], an);
    }
    g.restore();
  }
  // a roof that slopes one way, its low edge toward the viewer, on posts along that edge
  const ROOF = { slate: ['#646b76', 0.1], board: ['#7d6243', 0.13], thatch: ['#b3924f', 0.11], hide: ['#a5835a', 0.3] };
  function shed(g, x, y, w, h, kind, seed, px, sn, posts = true) {
    const [base, step] = ROOF[kind], c = sn > 0.05 ? mix(base, '#e9eef5', Math.min(0.86, sn)) : base;
    box(g, x + 0.05, y + 0.08, w, h + 0.02, SHADE);
    if (posts) for (const q of [0.04, 0.5, 0.96]) { disc(g, x + w * q + 0.02, y + h + 0.05, 0.035, SHADE); disc(g, x + w * q, y + h + 0.025, 0.035, '#5d4229'); }
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, shade(c, 0.16));
    gr.addColorStop(0.55, c);
    gr.addColorStop(1, shade(c, -0.24));
    box(g, x, y, w, h, gr);
    if (px >= 16) {
      if (kind === 'board') {
        // boards laid down the slope, no two quite alike
        const n = Math.max(3, Math.round(w / 0.12));
        for (let k = 0; k < n; k++) {
          box(g, x + (k * w) / n, y, w / n, h, rnd(seed, k) < 0.5 ? `rgba(0,0,0,${rnd(seed, k + 20) * 0.16})` : `rgba(255,240,210,${rnd(seed, k + 20) * 0.13})`);
          box(g, x + (k * w) / n, y, 0.012, h, 'rgba(24,14,6,0.45)');
        }
        for (const q of [0.24, 0.78]) box(g, x, y + h * q, w, 0.03, 'rgba(40,26,14,0.4)');
      } else if (kind === 'thatch') {
        g.save();
        g.beginPath(); g.rect(x, y, w, h); g.clip();
        for (let k = 0; k < w * h * 260; k++) {
          const X = x + rnd(seed, 40 + k) * w, Y = y + rnd(seed, 700 + k) * h;
          line(g, 0.014, k % 2 ? 'rgba(50,34,12,0.3)' : 'rgba(255,240,190,0.26)', [X, Y], [X + (rnd(seed, 1400 + k) - 0.5) * 0.03, Y + 0.09]);
        }
        g.restore();
        for (const q of [0.3, 0.72]) line(g, 0.02, 'rgba(70,46,18,0.55)', [x, y + h * q], [x + w, y + h * q]);
      } else if (kind === 'slate') {
        const rows = Math.max(2, Math.round(h / step));
        for (let r = 0; r < rows; r++) {
          const Y = y + (r * h) / rows, n = Math.round(w / 0.13), off = r % 2 ? 0.5 : 0;
          for (let k = -1; k < n + 1; k++) {
            const X0 = Math.max(x, x + ((k + off) * w) / n), X1 = Math.min(x + w, x + ((k + 1 + off) * w) / n);
            if (X1 <= X0) continue;
            const q = rnd(seed + r * 31, k + 3);
            box(g, X0, Y, X1 - X0, h / rows, q < 0.5 ? `rgba(0,0,0,${(0.5 - q) * 0.3})` : `rgba(255,255,255,${(q - 0.5) * 0.22})`);
            box(g, X0, Y, 0.01, h / rows, 'rgba(0,0,0,0.22)');
          }
          box(g, x, Y + h / rows - 0.018, w, 0.018, 'rgba(0,0,0,0.3)');
        }
      } else for (const q of [0.33, 0.66]) line(g, 0.016, 'rgba(60,38,18,0.5)', [x + w * q, y], [x + w * (q + 0.02), y + h]); // seams
    }
    box(g, x, y - 0.02, w, 0.045, shade(c, -0.3)); // the beam along the high side
    g.strokeStyle = EDGE;
    g.lineWidth = 0.018;
    g.strokeRect(x, y - 0.02, w, h + 0.02);
  }
  // a hearth of stone with a bed of coals; how it glows is drawn live over it
  function hearth(g, x, y, w, h, seed) {
    box(g, x - w / 2 + 0.04, y - h / 2 + 0.06, w, h, SHADE);
    box(g, x - w / 2, y - h / 2, w, h, '#7f786d');
    const n = 5, z = Math.min(w, h) * 0.2;
    for (let k = 0; k < n * 4; k++) {
      const u = (k % n) / n, side = Math.floor(k / n);
      const [X, Y, W2, H2] = side === 0 ? [x - w / 2 + u * w, y - h / 2, w / n, z] : side === 1 ? [x - w / 2 + u * w, y + h / 2 - z, w / n, z] : side === 2 ? [x - w / 2, y - h / 2 + u * h, z, h / n] : [x + w / 2 - z, y - h / 2 + u * h, z, h / n];
      box(g, X + 0.005, Y + 0.005, W2 - 0.01, H2 - 0.01, shade('#8d867a', (rnd(seed, 70 + k) - 0.45) * 0.4));
    }
    box(g, x - w * 0.32, y - h * 0.3, w * 0.64, h * 0.6, '#1e1512');
    for (let k = 0; k < 16; k++) disc(g, x + (rnd(seed, 90 + k) - 0.5) * w * 0.56, y + (rnd(seed, 110 + k) - 0.5) * h * 0.5, 0.03, k % 3 ? '#a8401c' : '#38201a');
  }
  function anvil(g, x, y, k = 1) {
    disc(g, x + 0.04 * k, y + 0.05 * k, 0.15 * k, SHADE);
    disc(g, x, y, 0.145 * k, '#6e4f31');
    disc(g, x, y, 0.115 * k, '#8d6942');
    poly(g, '#3b3e45', [[x - 0.2 * k, y], [x - 0.09 * k, y - 0.06 * k], [x + 0.14 * k, y - 0.06 * k], [x + 0.14 * k, y + 0.06 * k], [x - 0.09 * k, y + 0.06 * k]]);
    poly(g, '#8b919b', [[x - 0.17 * k, y - 0.012 * k], [x - 0.08 * k, y - 0.048 * k], [x + 0.125 * k, y - 0.048 * k], [x + 0.125 * k, y + 0.012 * k], [x - 0.08 * k, y + 0.012 * k]]);
  }
  // a tub of planks with something in it
  function tub(g, x, y, r, c) {
    disc(g, x + 0.04, y + 0.05, r, SHADE);
    disc(g, x, y, r, '#4a3220');
    disc(g, x, y, r * 0.92, '#8d6841');
    disc(g, x, y, r * 0.74, shade(c, -0.25));
    disc(g, x + r * 0.05, y + r * 0.07, r * 0.66, c);
    ell(g, x - r * 0.18, y - r * 0.2, r * 0.26, r * 0.13, 'rgba(255,255,255,0.28)', -0.5);
  }
  // a heap of small lumps
  function heap(g, x, y, rx, ry, n, cols, seed, z = 0.045) {
    ell(g, x + rx * 0.14, y + ry * 0.22, rx * 1.02, ry, SHADE);
    ell(g, x, y, rx * 0.95, ry * 0.92, shade(cols[0], -0.4));
    for (let k = 0; k < n; k++) {
      const a = rnd(seed, 130 + k) * TAU, d = Math.sqrt(rnd(seed, 180 + k)) * (1 - (k / n) * 0.35), q = z * (0.75 + rnd(seed, 230 + k) * 0.6);
      const X = x + Math.cos(a) * d * rx * 0.86, Y = y + Math.sin(a) * d * ry * 0.82 - (1 - d) * ry * 0.1, c = cols[k % cols.length], lit = -Math.cos(a) * 0.1 - Math.sin(a) * 0.14;
      ell(g, X + q * 0.25, Y + q * 0.3, q, q * 0.85, 'rgba(0,0,0,0.3)', a);
      ell(g, X, Y, q, q * 0.82, shade(c, lit * d), a);
      ell(g, X - q * 0.25, Y - q * 0.3, q * 0.45, q * 0.32, 'rgba(255,250,235,0.2)', a);
    }
  }
  // cut logs lying side by side, their pale ends to the right
  function logs(g, x, y, len, n, rows, seed, sn = 0) {
    const d = 0.085;
    box(g, x - len / 2 + 0.05, y - (n * d) / 2 + 0.07, len, n * d, SHADE);
    for (let r = 0; r < rows; r++) for (let k = 0; k < n - r; k++) {
      const Y = y - (n * d) / 2 + (k + 0.5 + r * 0.5) * d - r * 0.045, X = x + (rnd(seed, k + r * 9) - 0.5) * 0.05, c = ['#7a5632', '#6b4a2b', '#89653d'][(k + r * 2 + seed) % 3];
      box(g, X - len / 2, Y - d / 2, len, d, shade(c, -0.35));
      box(g, X - len / 2, Y - d / 2, len, d * 0.72, c);
      box(g, X - len / 2, Y - d * 0.4, len, d * 0.2, shade(c, 0.22 + sn * 0.5));
      ell(g, X + len / 2, Y, d * 0.24, d * 0.46, '#e0c08c');
      ell(g, X + len / 2, Y, d * 0.1, d * 0.2, '#b98d57');
    }
  }
  function pot(g, x, y, r, c = '#b8683f') {
    disc(g, x + r * 0.35, y + r * 0.45, r, SHADE);
    dome(g, x, y, r, c);
    disc(g, x, y, r * 0.56, shade(c, 0.12));
    disc(g, x, y, r * 0.42, '#3c1f12');
  }
  // a squared stone, its top lit and its two near faces dark
  function block(g, x, y, w, h, seed, c = '#b9b2a2') {
    const t = shade(c, (rnd(seed, 5) - 0.5) * 0.24);
    box(g, x + 0.045, y + 0.055, w, h, SHADE);
    box(g, x, y, w, h, shade(t, -0.38));
    box(g, x, y, w - 0.03, h - 0.04, t);
    box(g, x, y, w - 0.03, 0.016, shade(t, 0.4));
    box(g, x, y, 0.016, h - 0.04, shade(t, 0.3));
    for (let k = 0; k < 4; k++) { const X = x + 0.03 + rnd(seed, 30 + k) * (w - 0.1), Y = y + 0.03 + rnd(seed, 40 + k) * (h - 0.1); line(g, 0.01, 'rgba(60,54,44,0.4)', [X, Y], [X + 0.035, Y + 0.02]); }
  }
  // a rough boulder, with ore in it if a colour is given
  function boulder(g, x, y, r, seed, ore) {
    ell(g, x + r * 0.28, y + r * 0.34, r * 1.05, r * 0.85, SHADE);
    const n = 6 + (seed % 2), P = [], Q = [];
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU + rnd(seed, 3) * 2, q = r * (0.8 + rnd(seed, 10 + k) * 0.35);
      P.push([x + Math.cos(a) * q, y + Math.sin(a) * q * 0.9]);
      Q.push([x + Math.cos(a) * q * 0.62 - r * 0.14, y + Math.sin(a) * q * 0.56 - r * 0.18]);
    }
    poly(g, '#6d685f', P);
    for (let k = 0; k < n; k++) {
      const a = ((k + 0.5) / n) * TAU + rnd(seed, 3) * 2;
      poly(g, shade('#8b857a', -0.1 - 0.3 * (Math.cos(a) * 0.5 + Math.sin(a) * 0.8)), [P[k], P[(k + 1) % n], Q[(k + 1) % n], Q[k]]);
    }
    poly(g, '#a6a093', Q);
    if (ore) for (let k = 0; k < 4; k++) { const a = rnd(seed, 50 + k) * TAU, d = rnd(seed, 60 + k) * r * 0.62; ell(g, x + Math.cos(a) * d, y + Math.sin(a) * d * 0.9, r * 0.17, r * 0.1, ore[k % 2], a); }
  }
  function sack(g, x, y, r, c = '#cbb488') {
    ell(g, x + r * 0.3, y + r * 0.4, r * 1.05, r * 0.85, SHADE);
    dome(g, x, y, r, c, r * 0.82);
    ell(g, x - r * 0.15, y - r * 0.35, r * 0.24, r * 0.16, shade(c, -0.35));
  }
  // under snow, what lies in the open takes on some of its white
  function whiten(g, R, sn, k = 0.3) {
    if (sn < 0.05) return;
    g.save();
    g.globalCompositeOperation = 'source-atop';
    box(g, -R, -R, R * 2, R * 2, `rgba(232,238,247,${k * sn})`);
    g.restore();
  }

  // ---------- the town's smithy and its potter's kiln ----------
  const FORGE = { hearth: [-0.52, 0.2], stack: [-0.52, -0.3], anvil: [0.0, 0.42] };
  function forge(g, px, sn, style, seed) {
    floor(g, 1.0, 0.95, seed, '#38302a', 0.95, ['#17120f', '#5a4d42', '#7b5138'], sn, 60);
    whiten(g, 1.2, sn);
    shed(g, -0.84, -0.84, 1.68, 0.8, style === 'stone' ? 'slate' : style === 'mud' ? 'board' : 'hide', seed, px, sn);
    // the smoke hood over the hearth, sooted round its mouth
    const [cx, cy] = FORGE.stack;
    disc(g, cx, cy, 0.34, 'rgba(12,9,8,0.28)');
    box(g, cx - 0.19, cy - 0.13, 0.44, 0.4, SHADE);
    box(g, cx - 0.2, cy - 0.2, 0.4, 0.38, '#716a60');
    for (let k = 0; k < 12; k++) box(g, cx - 0.2 + (k % 4) * 0.1 + 0.006, cy - 0.2 + Math.floor(k / 4) * 0.125 + 0.006, 0.088, 0.112, shade('#8c8478', (rnd(seed, 20 + k) - 0.55) * 0.4));
    box(g, cx - 0.115, cy - 0.115, 0.23, 0.21, '#120d0b');
    hearth(g, ...FORGE.hearth, 0.5, 0.4, seed);
    // the water trough where hot iron is quenched
    box(g, 0.44, 0.07, 0.4, 0.2, SHADE);
    box(g, 0.4, 0.03, 0.4, 0.19, '#5c4128');
    box(g, 0.43, 0.06, 0.34, 0.13, '#22323c');
    box(g, 0.45, 0.07, 0.18, 0.025, 'rgba(190,215,230,0.35)');
    // tongs, hammers and new blades hung along the eave
    for (let k = 0; k < 6; k++) {
      const X = -0.12 + k * 0.09;
      line(g, 0.018, k % 2 ? '#6e5236' : '#50545c', [X, -0.02], [X, 0.12]);
      if (k % 2) box(g, X - 0.03, 0.09, 0.06, 0.035, '#5c616a');
      else line(g, 0.024, '#c3c9d1', [X, 0.03], [X, 0.13]);
    }
    heap(g, -0.68, 0.68, 0.17, 0.13, 22, ['#231e1c', '#35302d', '#161211'], seed + 3, 0.034); // charcoal
    for (let k = 0; k < 4; k++) line(g, 0.028, ['#7a4a34', '#8a5a40', '#6a4030', '#83503a'][k], [0.3 + k * 0.035, 0.78 - k * 0.012], [0.66 + k * 0.03, 0.72 - k * 0.012]); // bars
    anvil(g, ...FORGE.anvil, 1.05);
  }
  const KILN = { dome: [-0.2, -0.22], mouth: [-0.2, 0.25], wheel: [0.2, 0.42] };
  function brickDome(g, x, y, r, seed, px) {
    disc(g, x + r * 0.2, y + r * 0.26, r * 1.02, SHADE);
    dome(g, x, y, r, '#a65a3c');
    if (px >= 14) for (let q = 0; q < 4; q++) {
      const R = r * (0.94 - q * 0.19), n = Math.round(R * 34);
      g.strokeStyle = 'rgba(52,22,12,0.42)';
      g.lineWidth = 0.014;
      g.beginPath(); g.arc(x, y, R, 0, TAU); g.stroke();
      g.beginPath();
      for (let k = 0; k < n; k++) { const a = ((k + (q % 2) * 0.5) / n) * TAU; g.moveTo(x + Math.cos(a) * R, y + Math.sin(a) * R); g.lineTo(x + Math.cos(a) * (R - r * 0.19), y + Math.sin(a) * (R - r * 0.19)); }
      g.stroke();
      for (let k = 0; k < 4; k++) { const a = (Math.floor(rnd(seed, q * 7 + k) * n) / n) * TAU; g.strokeStyle = k % 2 ? 'rgba(255,200,150,0.16)' : 'rgba(40,12,6,0.22)'; g.lineWidth = r * 0.17; g.beginPath(); g.arc(x, y, R - r * 0.095, a, a + TAU / n); g.stroke(); }
    }
    disc(g, x, y, r * 0.42, 'rgba(22,12,8,0.4)');
    disc(g, x, y, r * 0.24, '#1b0f0a');
  }
  function kiln(g, px, sn, seed) {
    floor(g, 0.86, 0.84, seed, '#8a5c40', 0.8, ['#c98a5e', '#5b3a28', '#d9b089'], sn, 46);
    whiten(g, 1, sn);
    const [dx, dy] = KILN.dome, [mx, my] = KILN.mouth;
    // the stoke tunnel, its mouth black and hot, ash raked out before it
    ell(g, mx, my + 0.16, 0.2, 0.09, 'rgba(196,190,180,0.6)');
    box(g, mx - 0.13, my - 0.18, 0.3, 0.26, SHADE);
    box(g, mx - 0.15, my - 0.2, 0.3, 0.25, '#8e4c33');
    box(g, mx - 0.15, my - 0.2, 0.3, 0.03, '#b87553');
    box(g, mx - 0.085, my - 0.08, 0.17, 0.13, '#160b07');
    brickDome(g, dx, dy, 0.42, seed, px);
    // pots drying on planks, pale before they are fired
    box(g, 0.39, -0.58, 0.28, 0.8, SHADE);
    box(g, 0.35, -0.63, 0.13, 0.8, '#94724a');
    box(g, 0.5, -0.63, 0.13, 0.8, '#87663f');
    for (let k = 0; k < 10; k++) if (rnd(seed, 80 + k) < 0.86) pot(g, 0.415 + (k % 2) * 0.15, -0.55 + Math.floor(k / 2) * 0.155, 0.056 + rnd(seed, 90 + k) * 0.014, k % 3 === 0 ? '#c9a27c' : k % 3 === 1 ? '#b8683f' : '#d0b08c');
    logs(g, -0.52, 0.48, 0.28, 4, 2, seed, sn);
    ell(g, 0.0, 0.58, 0.12, 0.09, SHADE);
    dome(g, -0.03, 0.55, 0.11, '#a98468', 0.085); // a lump of clay
    disc(g, KILN.wheel[0] + 0.03, KILN.wheel[1] + 0.04, 0.16, SHADE);
    disc(g, ...KILN.wheel, 0.155, '#6e5236');
    disc(g, ...KILN.wheel, 0.13, '#93714a');
  }

  // ---------- the workshop yards behind town houses (0.92 of a tile across, the house on the -y side) ----------
  const YARD = {
    forge(g, px, sn, seed) {
      floor(g, 0.5, 0.5, seed, '#38302a', 0.9, ['#17120f', '#5a4d42'], sn, 30);
      shed(g, -0.42, -0.44, 0.84, 0.34, 'board', seed, px, sn, false);
      hearth(g, -0.24, 0.02, 0.28, 0.22, seed);
      heap(g, -0.3, 0.3, 0.1, 0.08, 14, ['#231e1c', '#35302d', '#161211'], seed + 3, 0.026);
      tub(g, 0.33, 0.02, 0.085, '#2a3d49');
      anvil(g, 0.04, 0.16, 0.72);
      for (let k = 0; k < 3; k++) line(g, 0.02, '#7a4a34', [0.14 + k * 0.03, 0.38], [0.38, 0.33 + k * 0.03]);
    },
    kiln(g, px, sn, seed) {
      floor(g, 0.5, 0.5, seed, '#8a5c40', 0.75, ['#c98a5e', '#5b3a28'], sn, 26);
      box(g, -0.29, -0.06, 0.12, 0.14, '#8e4c33');
      box(g, -0.265, 0.0, 0.07, 0.08, '#160b07');
      brickDome(g, -0.23, -0.2, 0.2, seed, px);
      box(g, 0.05, -0.4, 0.36, 0.11, SHADE);
      box(g, 0.03, -0.42, 0.36, 0.11, '#94724a');
      for (let k = 0; k < 4; k++) pot(g, 0.08 + k * 0.088, -0.365, 0.038, k % 2 ? '#c9a27c' : '#b8683f');
      for (let k = 0; k < 3; k++) pot(g, 0.33 - (k % 2) * 0.09, -0.16 + k * 0.085, 0.044, k % 2 ? '#b8683f' : '#a85a36');
      logs(g, -0.28, 0.32, 0.2, 3, 1, seed, sn);
      disc(g, 0.06, 0.15, 0.1, '#6e5236');
      disc(g, 0.06, 0.15, 0.082, '#93714a');
    },
    loom(g, px, sn, seed) {
      floor(g, 0.48, 0.48, seed, '#86724e', 0.5, ['#d8cfb8', '#b65a4a', '#4a72a8'], sn, 16);
      const C = [['#b04a3c', '#e8d6b0'], ['#40699c', '#e6dcc2'], ['#c29a3e', '#7a3028'], ['#5f8347', '#e9dfc4']][seed % 4];
      // an upright loom: the warp hanging from its beam, half of it already cloth
      box(g, -0.36, -0.38, 0.46, 0.34, SHADE);
      box(g, -0.4, -0.42, 0.46, 0.34, '#efe6cf');
      if (px >= 16) for (let k = 0; k < 14; k++) line(g, 0.01, 'rgba(130,110,76,0.8)', [-0.385 + k * 0.033, -0.4], [-0.385 + k * 0.033, -0.09]);
      box(g, -0.385, -0.4, 0.43, 0.17, C[0]);
      for (let k = 0; k < 3; k++) box(g, -0.385, -0.385 + k * 0.055, 0.43, 0.018, C[1]);
      for (const Y of [-0.44, -0.1]) { box(g, -0.44, Y, 0.54, 0.045, '#4f3821'); box(g, -0.44, Y, 0.54, 0.018, '#8a6540'); }
      for (const X of [-0.43, 0.05]) box(g, X, -0.44, 0.035, 0.38, '#6b4d2f');
      tub(g, 0.27, -0.29, 0.1, ['#7c2f55', '#2f5482', '#b3862c'][seed % 3]); // dye vats
      tub(g, 0.31, -0.06, 0.085, ['#2f5482', '#8c3a2a', '#51713a'][seed % 3]);
      // cloth drying on a line between posts
      line(g, 0.014, '#e8e0cc', [-0.41, 0.26], [0.41, 0.26]);
      const D = ['#b65a4a', '#4a72a8', '#c9a848', '#6a8a4a', '#8a5a86'];
      for (let k = 0; k < 4; k++) {
        const X = -0.37 + k * 0.195, c = D[(seed + k) % 5], w = 0.155, hh = 0.13 + rnd(seed, k) * 0.04;
        box(g, X + 0.025, 0.28, w, hh, SHADE);
        box(g, X, 0.25, w, hh, c);
        for (let q = 0; q < 3; q++) box(g, X + (q + 0.6) * w * 0.3, 0.25, 0.018, hh, q % 2 ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.18)');
      }
      for (const X of [-0.42, 0.42]) disc(g, X, 0.26, 0.028, '#5a4028');
    },
    woodpile(g, px, sn, seed) {
      floor(g, 0.48, 0.48, seed, '#8d7347', 0.6, ['#e2c48e', '#c79f62', '#6a4a28'], sn, 46);
      logs(g, -0.1, -0.26, 0.56, 4, 3, seed, sn);
      logs(g, 0.3, 0.03, 0.2, 3, 1, seed + 2, sn);
      // a log across the sawhorse, and the chopping block with its axe
      for (const X of [-0.3, -0.06]) { line(g, 0.03, '#5a4028', [X - 0.05, 0.02], [X + 0.05, 0.2]); line(g, 0.03, '#6e5033', [X + 0.05, 0.02], [X - 0.05, 0.2]); }
      box(g, -0.4, 0.075, 0.44, 0.08, '#5f4226');
      box(g, -0.4, 0.075, 0.44, 0.05, '#8a6339');
      ell(g, 0.04, 0.115, 0.02, 0.04, '#e0c08c');
      disc(g, 0.24, 0.32, 0.1, SHADE);
      disc(g, 0.21, 0.29, 0.1, '#5f4226');
      disc(g, 0.21, 0.29, 0.085, '#c79c62');
      line(g, 0.022, '#7a5a36', [0.2, 0.28], [0.36, 0.2]);
      poly(g, '#a9aeb6', [[0.17, 0.25], [0.24, 0.24], [0.22, 0.32], [0.17, 0.32]]);
    },
    stones(g, px, sn, seed) {
      floor(g, 0.48, 0.48, seed, '#b3ab98', 0.65, ['#e4dece', '#8a8474', '#cfc8b6'], sn, 54);
      block(g, -0.4, -0.4, 0.26, 0.2, seed);
      block(g, -0.12, -0.41, 0.24, 0.21, seed + 1);
      block(g, -0.28, -0.32, 0.25, 0.19, seed + 2);
      block(g, 0.18, -0.36, 0.2, 0.3, seed + 3, '#a8a295');
      // on the mason's bench, a drum for a pillar half cut
      box(g, -0.3, 0.1, 0.36, 0.22, SHADE);
      box(g, -0.34, 0.06, 0.36, 0.2, '#7d5d3a');
      for (let k = 0; k < 3; k++) box(g, -0.34, 0.06 + k * 0.067, 0.36, 0.01, 'rgba(40,24,10,0.5)');
      disc(g, -0.16, 0.15, 0.095, '#8f897c');
      disc(g, -0.175, 0.135, 0.085, '#d3ccbc');
      heap(g, 0.29, 0.24, 0.12, 0.1, 16, ['#bdb6a5', '#d5cfbf', '#a09888'], seed + 5, 0.028);
    },
    carts(g, px, sn, seed) {
      floor(g, 0.48, 0.48, seed, '#7d6844', 0.5, ['#c9b27c', '#5a4628'], sn, 18);
      // a two-wheeled cart, shafts down
      box(g, -0.36, -0.24, 0.5, 0.34, SHADE);
      for (const Y of [-0.21, -0.05]) line(g, 0.028, '#6b4d2f', [0.08, Y], [0.42, Y + (Y < -0.1 ? 0.03 : -0.03)]);
      for (const Y of [-0.34, 0.06]) { box(g, -0.3, Y, 0.3, 0.05, '#2f2014'); box(g, -0.3, Y, 0.3, 0.02, '#6f5030'); disc(g, -0.15, Y + 0.025, 0.03, '#8a8d92'); }
      box(g, -0.4, -0.28, 0.5, 0.32, '#5a3f25');
      for (let k = 0; k < 5; k++) box(g, -0.385, -0.265 + k * 0.058, 0.47, 0.05, shade('#95703f', (rnd(seed, k) - 0.5) * 0.25));
      sack(g, -0.28, -0.17, 0.085); sack(g, -0.14, -0.08, 0.085, '#bda678'); sack(g, -0.27, -0.04, 0.07, '#d6c296');
      // barrels and a crate waiting
      for (const [X, Y] of [[0.3, 0.16], [0.18, 0.3]]) { disc(g, X + 0.03, Y + 0.04, 0.09, SHADE); disc(g, X, Y, 0.09, '#5c4027'); disc(g, X, Y, 0.072, '#a57c4c'); for (const q of [-0.03, 0, 0.03]) line(g, 0.008, 'rgba(50,30,14,0.6)', [X + q, Y - 0.06], [X + q, Y + 0.06]); }
      box(g, -0.29, 0.2, 0.22, 0.18, SHADE);
      box(g, -0.32, 0.17, 0.22, 0.17, '#a98150');
      line(g, 0.016, '#6b4a28', [-0.32, 0.17], [-0.1, 0.34]);
      g.strokeStyle = '#6b4a28'; g.lineWidth = 0.02; g.strokeRect(-0.31, 0.18, 0.2, 0.15);
    },
    nets(g, px, sn, seed) {
      floor(g, 0.48, 0.48, seed, '#a08d62', 0.4, ['#e8e4d4', '#8fa6b0'], sn, 14);
      // a net hung in a sag between four poles, its floats along the edge
      const at = (u, v) => [-0.38 + u * 0.56 + Math.sin(v * 3.14) * 0.03, -0.38 + v * 0.5 + Math.sin(u * 3.14) * 0.06];
      box(g, -0.34, -0.3, 0.56, 0.52, 'rgba(60,52,38,0.22)');
      const n = px >= 22 ? 9 : 5;
      g.strokeStyle = 'rgba(66,58,42,0.9)';
      g.lineWidth = 0.011;
      g.beginPath();
      for (let k = -n; k <= n; k++) for (const d of [1, -1]) {
        let on = false;
        for (let q = 0; q <= 6; q++) { const v = q / 6, u = k / n + (d > 0 ? v : 1 - v); if (u < -0.001 || u > 1.001) { on = false; continue; } const [X, Y] = at(u, v); if (on) g.lineTo(X, Y); else g.moveTo(X, Y); on = true; }
      }
      g.stroke();
      for (let k = 0; k <= 6; k++) disc(g, ...at(k / 6, 1), 0.02, '#c8894e');
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const [X, Y] = at(u, v); disc(g, X + 0.02, Y + 0.03, 0.03, SHADE); disc(g, X, Y, 0.028, '#6e5033'); }
      // fish split and drying on a rack
      box(g, 0.27, -0.38, 0.025, 0.56, '#6e5033');
      box(g, 0.4, -0.38, 0.025, 0.56, '#6e5033');
      for (let k = 0; k < 7; k++) { const Y = -0.34 + k * 0.078; ell(g, 0.35, Y + 0.012, 0.075, 0.024, SHADE); ell(g, 0.345, Y, 0.072, 0.023, k % 2 ? '#c9b8a0' : '#a9b6ba'); }
      // a wicker trap
      ell(g, -0.17, 0.34, 0.16, 0.075, SHADE);
      ell(g, -0.2, 0.31, 0.16, 0.075, '#a5814e');
      for (let k = 0; k < 5; k++) line(g, 0.01, 'rgba(70,46,20,0.7)', [-0.32 + k * 0.06, 0.25], [-0.32 + k * 0.06, 0.37]);
      ell(g, -0.06, 0.31, 0.03, 0.05, '#3a2816');
    },
    hides(g, px, sn, seed) {
      floor(g, 0.48, 0.48, seed, '#84694a', 0.55, ['#d9c4a0', '#5a4028'], sn, 24);
      const C = ['#b98e5e', '#9a6f47', '#cfae82', '#8a6a52'];
      for (let k = 0; k < 2; k++) {
        // a hide laced into its frame, legs and neck pulled out to the corners
        const X = -0.23 + k * 0.42, Y = -0.18, c = C[(seed + k) % 4];
        box(g, X - 0.16, Y - 0.2, 0.36, 0.46, SHADE);
        const P = [[0, -0.2], [0.05, -0.13], [0.14, -0.17], [0.11, -0.06], [0.11, 0.07], [0.15, 0.17], [0.05, 0.14], [0, 0.2], [-0.05, 0.14], [-0.15, 0.17], [-0.11, 0.07], [-0.11, -0.06], [-0.14, -0.17], [-0.05, -0.13]].map(([a, b]) => [X + a, Y + b]);
        for (const [a, b] of [[0.14, -0.17], [-0.14, -0.17], [0.15, 0.17], [-0.15, 0.17], [0.11, 0], [-0.11, 0], [0, -0.2], [0, 0.2]]) line(g, 0.01, '#e6dcc4', [X + a, Y + b], [X + a * 1.3, Y + b * 1.18]);
        poly(g, c, P);
        ell(g, X, Y, 0.07, 0.12, shade(c, 0.22));
        for (const q of [-1, 1]) { box(g, X + q * 0.18 - 0.016, Y - 0.24, 0.032, 0.48, '#6b4d2f'); box(g, X - 0.19, Y + q * 0.225 - 0.016, 0.38, 0.032, '#7b5a38'); }
      }
      tub(g, -0.26, 0.26, 0.12, '#5d3a20'); // the tan pits, oak bark and water
      tub(g, 0.02, 0.28, 0.1, '#7a4d28');
      heap(g, 0.29, 0.26, 0.11, 0.08, 14, ['#6e4a2c', '#83603c', '#543820'], seed + 4, 0.028);
    },
  };

  // ---------- mines ----------
  // an open working cut down in steps, the ore showing in its sides; sunk ground, so the light falls on the far wall
  function pit(g, px, sn, seed, ore, deep) {
    floor(g, 1.35, 1.2, seed, '#86786a', 0.95, ['#a89c8c', '#5e554a', ore[0], ore[1]], sn, 90);
    for (let k = 0; k < 9; k++) { const a = rnd(seed, 400 + k) * TAU, d = 1.0 + rnd(seed, 410 + k) * 0.12; boulder(g, Math.cos(a) * d, Math.sin(a) * d * 0.88, 0.07 + rnd(seed, 420 + k) * 0.07, seed * 3 + k, k % 2 ? ore : null); }
    const wall = ['#9c8b74', '#8b7a65', '#766656', '#5b5047'], n = deep ? 4 : 3;
    for (let q = 0; q < n; q++) {
      const R = 0.92 - q * 0.21, X = q * 0.035, Y = q * 0.045, ry = 0.86;
      const gr = g.createLinearGradient(X - R * 0.7, Y - R * 0.7, X + R * 0.7, Y + R * 0.7);
      gr.addColorStop(0, shade(wall[q], -0.55));
      gr.addColorStop(0.55, wall[q]);
      gr.addColorStop(1, shade(wall[q], 0.3));
      g.fillStyle = gr;
      blob(g, X, Y, R, R * ry, seed + q * 11, 0.18);
      g.fill();
      g.strokeStyle = q ? 'rgba(24,18,12,0.4)' : 'rgba(40,30,20,0.55)';
      g.lineWidth = 0.022;
      g.stroke();
      // ore in the cut face
      for (let k = 0; k < 9; k++) { const a = rnd(seed, 440 + q * 20 + k) * TAU, r = R * 0.91; ell(g, X + Math.cos(a) * r, Y + Math.sin(a) * r * ry, 0.06 + rnd(seed, 460 + k) * 0.03, 0.022, ore[k % 2], a + Math.PI / 2); }
      const F = R - 0.09;
      g.save();
      blob(g, X + 0.012, Y + 0.02, F, F * ry, seed + q * 11, 0.18);
      g.fillStyle = shade(wall[q], -0.12 - q * 0.05);
      g.fill();
      g.clip();
      const sh = g.createLinearGradient(X - F * 0.75, Y - F * 0.75, X + F * 0.15, Y + F * 0.15);
      sh.addColorStop(0, 'rgba(14,10,8,0.62)');
      sh.addColorStop(1, 'rgba(14,10,8,0)');
      box(g, X - F, Y - F, F * 2, F * 2, sh);
      for (let k = 0; k < 12; k++) disc(g, X + (rnd(seed, 500 + q * 30 + k) - 0.5) * F * 1.9, Y + (rnd(seed, 520 + q * 30 + k) - 0.5) * F * 1.7, 0.014 + rnd(seed, 540 + k) * 0.022, k % 4 === 0 ? ore[0] : k % 2 ? 'rgba(200,186,164,0.55)' : 'rgba(30,24,18,0.5)');
      if (sn > 0.05) box(g, X - F, Y - F, F * 2, F * 2, `rgba(232,238,247,${0.3 * sn * (1 - q * 0.25)})`);
      g.restore();
    }
    // a ladder down into it
    const lx = 0.5, ly = -0.62;
    line(g, 0.03, SHADE, [lx + 0.05, ly + 0.05], [lx - 0.21, ly + 0.55]);
    for (const d of [0, 0.13]) line(g, 0.028, '#8d6a43', [lx + d, ly], [lx - 0.27 + d, ly + 0.5]);
    for (let k = 0; k < 7; k++) { const u = (k + 0.5) / 7; line(g, 0.02, '#b08a5a', [lx - 0.27 * u - 0.01, ly + 0.5 * u], [lx - 0.27 * u + 0.14, ly + 0.5 * u]); }
  }
  // a timbered shaft; the windlass over it is drawn live
  function shaft(g, px, sn, seed, ore) {
    floor(g, 0.72, 0.66, seed, '#7d7063', 0.95, ['#a89c8c', '#564d43', ore[0]], sn, 40);
    whiten(g, 1, sn);
    box(g, -0.3, -0.27, 0.68, 0.64, SHADE);
    for (const [x, y, w, h] of [[-0.36, -0.33, 0.7, 0.11], [-0.36, 0.2, 0.7, 0.11], [-0.33, -0.36, 0.11, 0.7], [0.2, -0.36, 0.11, 0.7]]) { box(g, x, y, w, h, '#5c4329'); box(g, x, y, w > h ? w : w * 0.6, w > h ? h * 0.6 : h, '#8c6a44'); }
    box(g, -0.23, -0.23, 0.44, 0.44, '#0c0907');
    const gr = g.createLinearGradient(-0.2, -0.2, 0.2, 0.2);
    gr.addColorStop(0, 'rgba(0,0,0,0)');
    gr.addColorStop(1, 'rgba(120,98,70,0.6)');
    box(g, -0.23, -0.23, 0.44, 0.44, gr);
    for (const x of [-0.39, 0.39]) { line(g, 0.05, '#4b341f', [x, -0.2], [x, 0.2]); disc(g, x, 0, 0.055, '#9a754b'); }
  }
  // the drum turning between its posts, the crank going round, and the bucket coming up; turn in radians
  function windlass(g, turn, ore) {
    const up = 0.5 + 0.5 * Math.sin(turn * 0.16), z = 0.055 + up * 0.055, c = Math.sin(turn) * 0.11;
    disc(g, 0, 0.05, z, '#4a3420');
    disc(g, 0, 0.05, z * 0.78, up > 0.5 ? ore[0] : '#1d1510');
    box(g, -0.4, -0.055, 0.82, 0.09, '#6b4d2f');
    box(g, -0.4, -0.05, 0.82, 0.03, '#a07a4c');
    for (let k = 0; k < 6; k++) box(g, -0.075 + k * 0.026, -0.06, 0.014, 0.1, k % 2 ? '#d9c8a0' : '#b8a57c');
    line(g, 0.03, '#565a62', [0.42, 0], [0.47, c]);
    line(g, 0.036, '#8d6a43', [0.47, c], [0.57, c]);
  }
  // the waste tipped out beside a working, in fans one over another
  function spoil(g, px, sn, seed, ore) {
    const c = sn > 0.05 ? mix('#8f8474', '#e9eef5', sn * 0.6) : '#8f8474';
    g.fillStyle = 'rgba(22,16,10,0.26)';
    blob(g, 0.08, 0.1, 0.68, 0.5, seed, 0.2);
    g.fill();
    for (let q = 0; q < 4; q++) {
      const R = 0.66 - q * 0.14, X = -q * 0.035, Y = -q * 0.045, gr = g.createLinearGradient(X - R * 0.6, Y - R * 0.5, X + R * 0.6, Y + R * 0.6);
      gr.addColorStop(0, shade(c, 0.26));
      gr.addColorStop(0.5, shade(c, q * 0.03));
      gr.addColorStop(1, shade(c, -0.34));
      g.fillStyle = gr;
      blob(g, X, Y, R, R * 0.72, seed + q * 5, 0.24);
      g.fill();
    }
    for (let k = 0; k < 70; k++) { const a = rnd(seed, 600 + k) * TAU, d = Math.sqrt(rnd(seed, 680 + k)) * 0.6, z = 0.012 + rnd(seed, 760 + k) * 0.026; ell(g, Math.cos(a) * d + 0.01, Math.sin(a) * d * 0.7 + 0.014, z, z * 0.8, 'rgba(20,14,8,0.35)'); ell(g, Math.cos(a) * d, Math.sin(a) * d * 0.7, z, z * 0.75, k % 7 === 0 ? ore[0] : k % 2 ? '#a99e8d' : '#746a5d', a); }
  }
  // picked ore waiting in heaps and baskets, a barrow, and pit props
  function oreYard(g, px, sn, seed, ore) {
    floor(g, 0.6, 0.55, seed, '#7d7063', 0.7, ['#a89c8c', ore[0]], sn, 30);
    whiten(g, 1, sn);
    heap(g, -0.2, -0.12, 0.27, 0.2, 40, [ore[0], shade(ore[0], -0.25), '#857b6d', ore[1]], seed, 0.044);
    for (const [x, y] of [[0.2, -0.24], [0.36, -0.1]]) { tub(g, x, y, 0.1, shade(ore[0], -0.1)); for (let k = 0; k < 5; k++) disc(g, x + (rnd(seed, 30 + k) - 0.5) * 0.1, y + (rnd(seed, 36 + k) - 0.5) * 0.1, 0.028, ore[k % 2]); }
    logs(g, 0.2, 0.26, 0.44, 4, 2, seed, sn);
    // the barrow
    box(g, -0.32, 0.24, 0.3, 0.16, SHADE);
    for (const y of [0.2, 0.34]) line(g, 0.022, '#6b4d2f', [-0.5, y], [-0.08, y + (y < 0.3 ? 0.03 : -0.03)]);
    box(g, -0.36, 0.2, 0.26, 0.15, '#7d5b37');
    box(g, -0.335, 0.22, 0.21, 0.11, shade(ore[0], -0.3));
    for (let k = 0; k < 6; k++) disc(g, -0.31 + (k % 3) * 0.075, 0.25 + Math.floor(k / 3) * 0.055, 0.03, ore[k % 2]);
    box(g, -0.09, 0.255, 0.09, 0.035, '#2f2014');
  }
  // where the workers shelter: a lean-to, a cold fire and tools against the post
  function shelter(g, px, sn, seed, kind) {
    floor(g, 0.6, 0.55, seed, '#7a6748', 0.6, ['#4a3c2a', '#a08c66'], sn, 20);
    whiten(g, 1, sn);
    shed(g, -0.46, -0.42, 0.92, 0.5, kind, seed, px, sn);
    for (let k = 0; k < 7; k++) { const a = (k / 7) * TAU; disc(g, 0.2 + Math.cos(a) * 0.1, 0.32 + Math.sin(a) * 0.08, 0.034, '#8b857a'); }
    disc(g, 0.2, 0.32, 0.066, '#241d19');
    line(g, 0.024, '#7a5a36', [-0.36, 0.14], [-0.16, 0.38]);
    line(g, 0.028, '#767b84', [-0.2, 0.42], [-0.1, 0.33]);
    line(g, 0.024, '#7a5a36', [-0.24, 0.13], [-0.32, 0.4]);
  }

  // ---------- other things won from the ground ----------
  // salt pans: shallow clay basins of brine at every stage of drying, and the salt heaped in white cones
  function saltPans(g, px, sn, seed) {
    floor(g, 1.35, 1.1, seed, '#a99a80', 0.9, ['#efece2', '#d8d2c2'], sn, 80);
    for (let k = 0; k < 6; k++) {
      const x = -1.0 + (k % 3) * 0.6, y = -0.72 + Math.floor(k / 3) * 0.62, dry = ((k * 2 + seed) % 5) / 4;
      box(g, x - 0.035, y - 0.035, 0.6, 0.6, '#7f6c52');
      box(g, x - 0.035, y - 0.035, 0.6, 0.03, '#b09a78');
      box(g, x - 0.035, y - 0.035, 0.03, 0.6, '#a8926f');
      box(g, x, y, 0.53, 0.53, mix('#6d98a0', '#e9e6db', dry));
      box(g, x, y, 0.53, 0.04, 'rgba(30,24,16,0.28)');
      box(g, x, y, 0.04, 0.53, 'rgba(30,24,16,0.22)');
      for (let q = 0; q < 26; q++) ell(g, x + 0.05 + rnd(seed + k, q) * 0.43, y + 0.05 + rnd(seed + k, q + 40) * 0.43, 0.02 + rnd(q, k) * 0.035 * (0.4 + dry), 0.016 + dry * 0.016, `rgba(255,255,252,${0.25 + dry * 0.45})`, q);
      if (dry < 0.5) ell(g, x + 0.16, y + 0.14, 0.12, 0.03, 'rgba(255,255,255,0.32)', -0.6);
    }
    for (const [x, y, r] of [[0.98, -0.5, 0.2], [1.08, -0.12, 0.17], [0.92, 0.2, 0.15]]) { ell(g, x + r * 0.35, y + r * 0.4, r, r * 0.8, SHADE); dome(g, x, y, r, '#eeebe2', r * 0.9, 0.5, 0.2); }
    line(g, 0.024, '#7a5a36', [-0.42, 0.2], [0.14, 0.52]); // the rake left lying
    line(g, 0.04, '#8d6a43', [0.08, 0.62], [0.2, 0.42]);
  }
  // amber gatherers' trenches in the sand, with their sieves
  function amberDig(g, px, sn, seed, ore) {
    floor(g, 1.0, 0.8, seed, '#b49a68', 0.7, ['#e0c890', ore[0], ore[1]], sn, 50);
    for (let k = 0; k < 3; k++) {
      const x = -0.5 + k * 0.48, y = -0.12 + (k % 2) * 0.22;
      ell(g, x + 0.03, y - 0.03, 0.17, 0.36, '#d8c08a', 0.2);
      ell(g, x, y, 0.13, 0.32, '#8d744a', 0.2);
      ell(g, x + 0.02, y + 0.03, 0.095, 0.27, '#4f6d72', 0.2);
      ell(g, x - 0.01, y - 0.08, 0.03, 0.09, 'rgba(220,235,240,0.4)', 0.2);
    }
    for (const [x, y] of [[-0.2, 0.52], [0.3, 0.56]]) { box(g, x - 0.13, y - 0.07, 0.32, 0.22, SHADE); box(g, x - 0.16, y - 0.1, 0.32, 0.22, '#7a5a36'); box(g, x - 0.13, y - 0.07, 0.26, 0.16, '#c9b078'); for (let q = 0; q < 5; q++) line(g, 0.008, 'rgba(80,58,28,0.7)', [x - 0.13 + q * 0.06, y - 0.07], [x - 0.13 + q * 0.06, y + 0.09]); for (let q = 0; q < 5; q++) disc(g, x - 0.1 + rnd(seed, q) * 0.2, y - 0.04 + rnd(seed, q + 9) * 0.1, 0.026, ore[q % 2]); }
  }
  // the dyers' ground: vats, heaps of what gives the colour, and cloth laid out
  function dyeWorks(g, px, sn, seed, ore) {
    floor(g, 1.0, 0.85, seed, '#7a5a5c', 0.7, [ore[0], ore[1], '#d8c8c0'], sn, 50);
    heap(g, 0.55, 0.42, 0.24, 0.17, 32, ['#cdb8b4', '#a88a90', ore[0]], seed, 0.036);
    for (const [x, y, c] of [[-0.5, -0.3, ore[0]], [-0.12, -0.4, ore[1]], [-0.38, 0.06, '#5a2a78']]) tub(g, x, y, 0.17, c);
    [ore[1], '#8a3a86', ore[0]].forEach((c, k) => { const y = -0.42 + k * 0.2; box(g, 0.28, y + 0.03, 0.56, 0.14, SHADE); box(g, 0.25, y, 0.56, 0.14, c); for (let q = 0; q < 5; q++) box(g, 0.28 + q * 0.11, y, 0.03, 0.14, q % 2 ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.14)'); });
  }

  // ---------- the quarry ----------
  // a bench cut into pale rock, squared blocks waiting, one on its rollers
  function quarry(g, px, sn, seed) {
    floor(g, 1.25, 1.05, seed, '#b0a792', 1, ['#e4dece', '#8a8474', '#cfc8b6'], sn, 110);
    const steps = [[-0.98, -0.78, 1.96, 0.42, '#c2baa7'], [-0.86, -0.5, 1.66, 0.36, '#b3ab98'], [-0.7, -0.24, 1.28, 0.3, '#a49c8a']];
    // the uncut ground above the face, ragged along the top
    g.fillStyle = sn > 0.05 ? mix('#8d8a62', '#e9eef5', sn * 0.8) : '#8d8a62';
    blob(g, 0, -0.74, 1.08, 0.24, seed, 0.3);
    g.fill();
    for (const [x, y, w, hh, c] of steps) {
      box(g, x, y, w, hh, sn > 0.05 ? mix(c, '#e9eef5', sn * 0.7) : c);
      box(g, x, y + hh - 0.13, w, 0.13, shade(c, -0.36)); // the face of the step
      for (let k = 0; k < w / 0.17 - 1; k++) { const X = x + (k + rnd(seed, k)) * 0.17; line(g, 0.012, 'rgba(40,34,24,0.4)', [X, y + hh - 0.13], [X, y + hh]); if (rnd(seed, k + 60) < 0.5) line(g, 0.01, 'rgba(70,62,48,0.45)', [X, y + 0.04 + rnd(seed, k + 70) * hh * 0.5], [X + 0.1, y + 0.03 + rnd(seed, k + 80) * hh * 0.5]); }
      box(g, x, y, w, 0.018, shade(c, 0.35));
      box(g, x, y + hh, w, 0.06, 'rgba(22,16,10,0.26)');
    }
    // wedges driven along a line, to split the next block off
    for (let k = 0; k < 6; k++) { disc(g, -0.4 + k * 0.1, -0.16, 0.02, '#4a3a28'); disc(g, -0.405 + k * 0.1, -0.165, 0.011, '#c9a878'); }
    block(g, 0.56, 0.08, 0.34, 0.26, seed + 1); block(g, 0.7, 0.36, 0.3, 0.24, seed + 2); block(g, 0.42, 0.32, 0.26, 0.24, seed + 3, '#c6bfae');
    for (let k = 0; k < 4; k++) { box(g, -0.94 + k * 0.15, 0.36, 0.06, 0.42, '#5c4329'); box(g, -0.94 + k * 0.15, 0.36, 0.03, 0.42, '#96734a'); }
    block(g, -0.88, 0.42, 0.42, 0.28, seed + 4, '#beb7a6');
    heap(g, 0.02, 0.7, 0.3, 0.14, 30, ['#bdb6a5', '#d5cfbf', '#a09888'], seed + 5, 0.036);
  }

  // ---------- charcoal burners and the bloomery ----------
  // kind 0 burning under its turf, 1 being stacked, 2 raked open and black
  function clamp(g, px, sn, seed, kind) {
    floor(g, 0.78, 0.7, seed, '#1f1a17', 1, ['#0d0b0a', '#3a332e', '#5a5048'], kind === 0 ? 0 : sn, 46);
    if (kind === 2) {
      for (let k = 0; k < 90; k++) { const a = rnd(seed, 800 + k) * TAU, d = Math.sqrt(rnd(seed, 900 + k)) * 0.5, x = Math.cos(a) * d, y = Math.sin(a) * d * 0.86; line(g, 0.034, k % 3 ? '#15110f' : '#37302c', [x, y], [x + Math.cos(k * 2.4) * 0.07, y + Math.sin(k * 2.4) * 0.06]); }
      for (let k = 0; k < 10; k++) ell(g, (rnd(seed, 20 + k) - 0.5) * 0.7, (rnd(seed, 40 + k) - 0.5) * 0.6, 0.06, 0.035, 'rgba(178,172,164,0.45)', k);
      return;
    }
    ell(g, 0.1, 0.14, 0.6, 0.54, SHADE);
    if (kind === 1) {
      // split wood set on end round a stake, seen from on top
      disc(g, 0, 0, 0.52, '#33241a');
      for (let q = 0; q < 6; q++) { const R = 0.48 - q * 0.082, n = Math.max(1, Math.round(R * 58)); for (let k = 0; k < n; k++) { const a = ((k + rnd(seed, q)) / n) * TAU, x = Math.cos(a) * R, y = Math.sin(a) * R, c = ['#c69c64', '#b08450', '#d8b480'][Math.floor(rnd(seed, q * 50 + k) * 3)]; ell(g, x, y, 0.045, 0.03, '#4f3822', a); ell(g, x - 0.004, y - 0.004, 0.036, 0.022, shade(c, -(Math.cos(a) + Math.sin(a)) * 0.14), a); } }
      disc(g, 0, 0, 0.035, '#1a120c');
      return;
    }
    dome(g, 0, 0, 0.56, '#5d4c3a', 0.52, 0.28, 0.45);
    for (let k = 0; k < 120; k++) { const a = rnd(seed, 1000 + k) * TAU, d = Math.sqrt(rnd(seed, 1200 + k)) * 0.53; ell(g, Math.cos(a) * d, Math.sin(a) * d * 0.93, 0.035, 0.022, k % 4 === 0 ? 'rgba(96,112,58,0.75)' : k % 2 ? 'rgba(30,22,16,0.4)' : 'rgba(150,126,96,0.3)', a); }
    for (let k = 0; k < 7; k++) { const a = (k / 7) * TAU + 0.3; disc(g, Math.cos(a) * 0.36, Math.sin(a) * 0.33, 0.034, '#120c09'); }
    disc(g, 0, 0, 0.085, '#17100c');
  }
  function cordwood(g, px, sn, seed) {
    floor(g, 0.5, 0.45, seed, '#6e5a3a', 0.6, ['#d8b480', '#8a6a42'], sn, 24);
    logs(g, -0.05, -0.14, 0.62, 4, 3, seed, sn);
    logs(g, 0.06, 0.26, 0.5, 3, 1, seed + 1, sn);
  }
  // a clay shaft furnace: ore and charcoal in at the top, slag run out below
  function bloomery(g, px, sn, seed, ore) {
    floor(g, 0.85, 0.8, seed, '#4a3a30', 1, ['#1a1412', '#7a4a34', ore[0]], sn, 60);
    whiten(g, 1, sn);
    poly(g, '#2a2422', [[-0.08, 0.2], [0.08, 0.2], [0.15, 0.5], [0.04, 0.62], [-0.12, 0.56]]);
    for (let k = 0; k < 10; k++) ell(g, (rnd(seed, 20 + k) - 0.5) * 0.18, 0.26 + rnd(seed, 30 + k) * 0.3, 0.035, 0.022, k % 3 ? '#4c4644' : '#6a3a26', k);
    disc(g, 0.08, 0.1, 0.32, SHADE);
    dome(g, 0, 0, 0.31, '#a4704c');
    for (let k = 0; k < 8; k++) { const a = rnd(seed, 50 + k) * TAU; line(g, 0.012, 'rgba(50,26,14,0.55)', [Math.cos(a) * 0.17, Math.sin(a) * 0.17], [Math.cos(a + 0.2) * 0.29, Math.sin(a + 0.2) * 0.29]); }
    disc(g, 0, 0, 0.165, '#5a3420');
    disc(g, 0, 0, 0.135, '#1c0f0a');
    box(g, -0.07, 0.22, 0.14, 0.1, '#1a0d08');
    heap(g, 0.5, -0.34, 0.2, 0.15, 26, [ore[0], '#7d7366', ore[1]], seed + 2, 0.036);
    heap(g, -0.02, -0.5, 0.19, 0.13, 24, ['#1d1917', '#342e2b', '#120f0e'], seed + 3, 0.034);
  }
  // bellows: two boards and a skin between, open by k (0 to 1), the nozzle to the right
  function bellows(g, k, z = 1) {
    const w = (0.09 + 0.07 * k) * z, L = 0.34 * z;
    ell(g, -L * 0.5 + 0.03, 0.04, L * 0.55, w, SHADE);
    line(g, 0.04 * z, '#55595f', [-0.04 * z, 0], [0.12 * z, 0]);
    g.fillStyle = '#6e4a30';
    g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(-L * 0.4, -w * 1.7, -L, -w * 0.7); g.lineTo(-L, w * 0.7); g.quadraticCurveTo(-L * 0.4, w * 1.7, 0, 0); g.fill();
    for (const q of [-0.45, 0, 0.45]) line(g, 0.012 * z, 'rgba(30,16,8,0.6)', [-0.03 * z, 0], [-L, w * q * 1.3]);
    line(g, 0.03 * z, '#8d6a43', [-L, 0], [-L - 0.14 * z, 0]);
  }

  // ---------- what someone at work has in front of them: +x is the way they face, w is the swing of the work ----------
  const PROPS = {
    // a saddle quern, the upper stone pushed to and fro, meal spilling on a mat
    grind(g, w) {
      ell(g, 0, 0, 0.25, 0.28, '#b79a62');
      ell(g, 0, 0, 0.21, 0.24, '#c9ae76');
      ell(g, 0.03, 0.03, 0.2, 0.13, SHADE);
      ell(g, 0, 0, 0.2, 0.125, '#7e7a70');
      ell(g, -0.01, 0, 0.165, 0.09, '#aaa598');
      ell(g, 0.17, 0, 0.06, 0.09, '#efe4c6');
      ell(g, w * 0.07, 0, 0.045, 0.125, '#5f5b53');
      ell(g, w * 0.07 - 0.012, 0, 0.028, 0.1, '#8b867a');
    },
    // sheaves spread on a beaten floor, and the flail coming down
    thresh(g, w, seed) {
      ell(g, 0.12, 0, 0.44, 0.4, 'rgba(176,146,92,0.75)');
      for (let k = 0; k < 26; k++) { const a = rnd(seed, k) * TAU, d = Math.sqrt(rnd(seed, k + 40)) * 0.33, x = 0.12 + Math.cos(a) * d, y = Math.sin(a) * d * 0.9, q = rnd(seed, k + 80) * 3; line(g, 0.018, k % 3 ? '#e0bd5e' : '#b98f38', [x - Math.cos(q) * 0.08, y - Math.sin(q) * 0.08], [x + Math.cos(q) * 0.08, y + Math.sin(q) * 0.08]); }
      const a = -0.5 + Math.max(0, w) * 0.9;
      line(g, 0.03, '#7a5a36', [-0.22, 0.16], [0.02, 0.06]);
      line(g, 0.042, '#5f4327', [0.02, 0.06], [0.02 + Math.cos(a) * 0.24, 0.06 + Math.sin(a) * 0.24]);
    },
    // a basket of combed wool and the spindle turning on its thread
    spin(g, w, seed, t) {
      ell(g, 0.05, -0.16, 0.12, 0.11, SHADE);
      disc(g, 0.02, -0.18, 0.115, '#8d6a43');
      for (let k = 0; k < 5; k++) disc(g, 0.02 + Math.cos(k * 1.26) * 0.05, -0.18 + Math.sin(k * 1.26) * 0.05, 0.05, k % 2 ? '#efe8d6' : '#ddd3bb');
      line(g, 0.012, '#f2ead6', [-0.14, 0.06], [0.1, 0.14 + w * 0.03]);
      const a = t * 9, y = 0.14 + w * 0.03;
      line(g, 0.022, '#6e5033', [0.1 - Math.cos(a) * 0.07, y - Math.sin(a) * 0.07], [0.1 + Math.cos(a) * 0.07, y + Math.sin(a) * 0.07]);
      disc(g, 0.1, y, 0.036, '#b8683f');
    },
    // a hide or a length of cloth over the knees, half stitched
    sew(g, w, seed) {
      ell(g, 0.03, 0.03, 0.2, 0.25, SHADE);
      g.fillStyle = ['#a97c50', '#b65a4a', '#4a72a8', '#c9a848'][seed % 4];
      blob(g, 0, 0, 0.2, 0.25, seed, 0.3, 9);
      g.fill();
      line(g, 0.012, '#f4ecd8', [-0.1, -0.14], [0.02, 0.0], [0.08, 0.1]);
      line(g, 0.014, '#e8e4d8', [0.05, 0.05 + w * 0.05], [0.13, 0.09 + w * 0.05]);
    },
    // pots built up from coils, one on the mat and others drying
    pot(g, w, seed) {
      ell(g, 0, 0, 0.22, 0.24, '#b79a62');
      pot(g, 0, 0, 0.1, '#a98468');
      for (const [x, y] of [[0.16, -0.22], [0.2, 0.18], [0.04, 0.3]]) pot(g, x, y, 0.058, rnd(seed, 3) < 0.5 ? '#c9a27c' : '#b8683f');
      ell(g, -0.02, -0.22, 0.07, 0.05, '#8f6a50');
    },
    // flakes round a knapper's stone
    craft(g, w, seed) {
      ell(g, 0, 0, 0.23, 0.25, 'rgba(150,120,80,0.8)');
      disc(g, 0.03, 0.03, 0.1, SHADE);
      disc(g, 0, 0, 0.1, '#77726a');
      ell(g, -0.02, -0.02, 0.06, 0.045, '#a5a096');
      for (let k = 0; k < 14; k++) { const a = rnd(seed, k) * TAU, d = 0.11 + rnd(seed, k + 20) * 0.1, x = Math.cos(a) * d, y = Math.sin(a) * d; poly(g, k % 2 ? '#d2cec2' : '#4e4c50', [[x, y], [x + 0.03, y + 0.01], [x + 0.01, y + 0.035]]); }
    },
  };

  return { disc, box, line, forge, kiln, FORGE, KILN, YARD, pit, shaft, windlass, spoil, oreYard, shelter, saltPans, amberDig, dyeWorks, quarry, clamp, cordwood, bloomery, bellows, PROPS };
})();
