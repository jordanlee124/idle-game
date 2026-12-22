// The art of the peoples: emblems, band patterns, monuments and painted rocks, drawn from the
// few facts the simulation keeps (which emblem, which pattern, which colours). Used by the map and
// by the "Songs and art" screen.
const CultureArt = (() => {
  const TAU = Math.PI * 2;
  function poly(g, pts) {
    g.beginPath();
    for (const [x, y] of pts) g.lineTo(x, y);
    g.closePath();
    g.fill();
  }
  function dot(g, x, y, r) {
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fill();
  }
  function line(g, pts) {
    g.beginPath();
    for (const [x, y] of pts) g.lineTo(x, y);
    g.stroke();
  }
  function spiral(g, x, y, r, turns, dir = 1) {
    g.beginPath();
    for (let k = 0; k <= turns * 14; k++) {
      const a = (k / 14) * TAU * dir, q = (r * k) / (turns * 14);
      g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    g.stroke();
  }
  // each emblem fills a circle of radius 1 round the origin, in the current fill and stroke colour
  const EMBLEM = {
    sky: (g) => {
      poly(g, [[0, -0.75], [0.14, -0.35], [0.95, -0.55], [0.7, -0.12], [0.2, 0.12], [0.32, 0.8], [0, 0.55], [-0.32, 0.8], [-0.2, 0.12], [-0.7, -0.12], [-0.95, -0.55], [-0.14, -0.35]]);
    },
    bear: (g) => { // a paw
      g.beginPath();
      g.ellipse(0, 0.32, 0.52, 0.42, 0, 0, TAU);
      g.fill();
      for (const [x, y] of [[-0.62, -0.18], [-0.24, -0.5], [0.24, -0.5], [0.62, -0.18]]) dot(g, x, y, 0.2);
      for (const [x, y] of [[-0.74, -0.5], [-0.28, -0.86], [0.28, -0.86], [0.74, -0.5]]) dot(g, x, y, 0.08);
    },
    sun: (g) => {
      dot(g, 0, 0, 0.42);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU;
        poly(g, [[Math.cos(a - 0.2) * 0.54, Math.sin(a - 0.2) * 0.54], [Math.cos(a) * 0.95, Math.sin(a) * 0.95], [Math.cos(a + 0.2) * 0.54, Math.sin(a + 0.2) * 0.54]]);
      }
    },
    river: (g) => {
      for (const y of [-0.45, 0, 0.45]) {
        g.beginPath();
        for (let k = 0; k <= 24; k++) g.lineTo(-0.85 + (k / 24) * 1.7, y + Math.sin((k / 24) * TAU * 1.5) * 0.17);
        g.stroke();
      }
    },
    horned: (g) => {
      poly(g, [[-0.3, -0.12], [0.3, -0.12], [0.18, 0.62], [0, 0.82], [-0.18, 0.62]]);
      for (const d of [-1, 1]) {
        g.beginPath();
        g.moveTo(d * 0.2, -0.08);
        g.quadraticCurveTo(d * 0.95, -0.1, d * 0.66, -0.85);
        g.stroke();
      }
    },
    wolf: (g) => {
      poly(g, [[-0.72, -0.8], [-0.3, -0.42], [0.3, -0.42], [0.72, -0.8], [0.66, 0], [0.22, 0.42], [0, 0.85], [-0.22, 0.42], [-0.66, 0]]);
    },
    moon: (g) => {
      for (const [x, d] of [[-0.62, -1], [0.62, 1]]) {
        g.beginPath();
        g.arc(x, 0, 0.36, -Math.PI / 2, Math.PI / 2, d < 0);
        g.quadraticCurveTo(x + d * 0.1, 0, x, -0.36);
        g.fill();
      }
      dot(g, 0, 0, 0.38);
    },
    thunder: (g) => { // a double axe
      g.fillRect(-0.08, -0.8, 0.16, 1.65);
      for (const d of [-1, 1]) {
        g.beginPath();
        g.moveTo(d * 0.06, -0.42);
        g.lineTo(d * 0.78, -0.82);
        g.quadraticCurveTo(d * 0.98, -0.25, d * 0.78, 0.3);
        g.lineTo(d * 0.06, -0.1);
        g.fill();
      }
    },
    leaf: (g) => {
      for (const [a, k] of [[0, 1], [-0.95, 0.8], [0.95, 0.8]]) {
        g.save();
        g.translate(0, 0.35);
        g.rotate(a);
        g.beginPath();
        g.moveTo(0, 0);
        g.quadraticCurveTo(0.42 * k, -0.6 * k, 0, -1.2 * k);
        g.quadraticCurveTo(-0.42 * k, -0.6 * k, 0, 0);
        g.fill();
        g.restore();
      }
      g.fillRect(-0.05, 0.3, 0.1, 0.6);
    },
    spiral: (g) => spiral(g, 0, 0, 0.88, 2.6),
    raven: (g) => {
      poly(g, [[-0.95, -0.2], [-0.5, -0.5], [-0.12, -0.46], [0.2, -0.1], [0.95, 0.42], [0.42, 0.42], [0.1, 0.52], [-0.28, 0.32], [-0.48, -0.1]]);
      line(g, [[-0.02, 0.45], [-0.08, 0.85]]);
      line(g, [[0.18, 0.45], [0.16, 0.85]]);
    },
    flame: (g) => {
      g.beginPath();
      g.moveTo(0.05, -0.95);
      g.quadraticCurveTo(0.8, -0.1, 0.55, 0.45);
      g.quadraticCurveTo(0.35, 0.9, 0, 0.88);
      g.quadraticCurveTo(-0.62, 0.85, -0.58, 0.2);
      g.quadraticCurveTo(-0.5, -0.12, -0.25, -0.3);
      g.quadraticCurveTo(-0.2, 0, -0.05, 0.05);
      g.quadraticCurveTo(0.18, -0.4, 0.05, -0.95);
      g.fill();
    },
    hand: (g) => {
      g.beginPath();
      g.ellipse(0, 0.32, 0.4, 0.45, 0, 0, TAU);
      g.fill();
      const lw = g.lineWidth;
      g.lineWidth = 0.19;
      for (const [x, y, u, v] of [[-0.28, 0.1, -0.4, -0.55], [-0.1, 0, -0.13, -0.82], [0.1, 0, 0.14, -0.78], [0.27, 0.1, 0.4, -0.5], [-0.3, 0.42, -0.8, 0.1]]) line(g, [[x, y], [u, v]]);
      g.lineWidth = lw;
    },
    fish: (g) => {
      g.beginPath();
      g.moveTo(-0.9, 0);
      g.quadraticCurveTo(-0.2, -0.75, 0.45, 0);
      g.quadraticCurveTo(-0.2, 0.75, -0.9, 0);
      g.fill();
      poly(g, [[0.32, 0], [0.92, -0.48], [0.78, 0], [0.92, 0.48]]);
    },
    eye: (g) => {
      g.beginPath();
      g.moveTo(-0.92, 0);
      g.quadraticCurveTo(0, -0.95, 0.92, 0);
      g.quadraticCurveTo(0, 0.95, -0.92, 0);
      g.stroke();
      dot(g, 0, 0, 0.3);
    },
    stag: (g) => {
      poly(g, [[-0.2, 0.1], [0.2, 0.1], [0.1, 0.8], [-0.1, 0.8]]);
      for (const d of [-1, 1]) {
        line(g, [[d * 0.1, 0.12], [d * 0.42, -0.25], [d * 0.55, -0.85]]);
        line(g, [[d * 0.42, -0.25], [d * 0.85, -0.45]]);
        line(g, [[d * 0.26, -0.08], [d * 0.14, -0.62]]);
      }
    },
  };
  function emblem(g, m, x, y, r, col) {
    g.save();
    g.translate(x, y);
    g.scale(r, r);
    g.fillStyle = g.strokeStyle = col;
    g.lineWidth = 0.2;
    g.lineCap = g.lineJoin = 'round';
    (EMBLEM[m] || EMBLEM.spiral)(g);
    g.restore();
  }
  const lum = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255;
  };
  // the emblem on a painted disc, readable on any ground
  function badge(g, art, x, y, r) {
    const [a, b] = art.col, far = Math.abs(lum(a) - lum(b)) > 0.22;
    g.save();
    g.fillStyle = 'rgba(10,8,6,0.55)';
    dot(g, x, y, r * 1.14);
    g.fillStyle = a;
    dot(g, x, y, r);
    g.restore();
    emblem(g, art.m, x, y, r * 0.72, far ? b : lum(a) > 0.45 ? '#241d18' : '#f1e8d4');
  }
  // one row of a people's pattern, filling the box x, y, w, h
  function band(g, art, x, y, w, h) {
    const [bg, fg0, dye, metal] = art.col, fg = Math.abs(lum(bg) - lum(fg0)) > 0.18 ? fg0 : lum(bg) > 0.45 ? '#2e2723' : '#e8dfcb', hi = dye && Math.abs(lum(bg) - lum(dye)) > 0.1 ? dye : fg;
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.fillStyle = bg;
    g.fillRect(x, y, w, h);
    const n = Math.max(1, Math.round(w / h)), u = w / n, cy = y + h / 2, e = h * 0.32;
    g.lineWidth = Math.max(0.6, h * 0.12);
    g.lineCap = g.lineJoin = 'round';
    for (let k = -1; k <= n; k++) {
      const X = x + k * u, M = X + u / 2;
      g.strokeStyle = g.fillStyle = k & 1 ? hi : fg;
      switch (art.b) {
        case 'chevron':
          for (const d of [-0.18, 0.12]) line(g, [[X, cy + e + d * h], [M, cy - e + d * h], [X + u, cy + e + d * h]]);
          break;
        case 'wave':
          for (const d of [-0.2, 0.05, 0.3]) {
            g.strokeStyle = d > 0 && d < 0.2 ? hi : fg;
            g.beginPath();
            for (let q = 0; q <= 10; q++) g.lineTo(X + (q / 10) * u, cy + d * h + Math.sin((q / 10) * TAU) * h * 0.12 - h * 0.04);
            g.stroke();
          }
          break;
        case 'meander':
          g.strokeStyle = fg;
          line(g, [[X, cy + e], [X, cy - e], [X + u * 0.72, cy - e], [X + u * 0.72, cy + e * 0.35], [X + u * 0.36, cy + e * 0.35], [X + u * 0.36, cy - e * 0.3]]);
          line(g, [[X, cy + e], [X + u, cy + e]]);
          break;
        case 'lattice':
          line(g, [[X, y], [X + u, y + h]]);
          line(g, [[X + u, y], [X, y + h]]);
          g.fillStyle = hi;
          dot(g, X, cy, h * 0.1);
          break;
        case 'dots':
          for (let q = 0; q < 6; q++) dot(g, X + ((q % 3) + 0.5) * (u / 3), cy + (q < 3 ? -1 : 1) * h * 0.2, h * 0.1);
          break;
        case 'spirals':
          spiral(g, M, cy, h * 0.34, 1.9, k & 1 ? -1 : 1);
          line(g, [[M + h * 0.34, cy], [M + u - h * 0.34, cy]]);
          break;
        case 'comb':
          for (let q = 0; q < 5; q++) line(g, k & 1 ? [[X + u * 0.15, y + h * (0.18 + q * 0.16)], [X + u * 0.85, y + h * (0.18 + q * 0.16)]] : [[X + u * (0.18 + q * 0.16), y + h * 0.15], [X + u * (0.18 + q * 0.16), y + h * 0.85]]);
          break;
        case 'knots':
          for (const d of [-1, 1]) {
            g.strokeStyle = d < 0 ? fg : hi;
            g.beginPath();
            for (let q = 0; q <= 12; q++) g.lineTo(X + (q / 12) * u, cy + d * Math.sin((q / 12) * Math.PI) * e * (k & 1 ? 1 : -1));
            g.stroke();
          }
          break;
        case 'steps':
          g.strokeStyle = fg;
          line(g, [[X, cy + e], [X + u * 0.17, cy + e], [X + u * 0.17, cy], [X + u * 0.33, cy], [X + u * 0.33, cy - e], [X + u * 0.67, cy - e], [X + u * 0.67, cy], [X + u * 0.83, cy], [X + u * 0.83, cy + e], [X + u, cy + e]]);
          g.fillStyle = hi;
          dot(g, M, cy + e * 0.5, h * 0.09);
          break;
        default: // hanging triangles
          poly(g, [[X + u * 0.04, y + h * 0.1], [X + u * 0.96, y + h * 0.1], [M, y + h * 0.72]]);
          dot(g, X + u, y + h * 0.75, h * 0.08);
      }
    }
    if (metal) {
      g.fillStyle = metal;
      g.fillRect(x, y, w, Math.max(0.5, h * 0.07));
      g.fillRect(x, y + h - Math.max(0.5, h * 0.07), w, Math.max(0.5, h * 0.07));
    }
    g.restore();
  }

  // ---------- monuments ----------
  // drawn standing, seen a little from the south, the foot at (cx, cy + s * 0.45)
  const ell = (g, x, y, a, b, c) => {
    g.fillStyle = c;
    g.beginPath();
    g.ellipse(x, y, a, b, 0, 0, TAU);
    g.fill();
  };
  const rand = (id, k) => {
    const v = Math.sin(id * 12.9898 + k * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  function carvedStone(g, m, s, id) {
    // a tall slab with the emblem at its head, the pattern as a border and the story below
    const w = s * 0.44, H = s * 1.65;
    const face = (inset, c) => {
      g.fillStyle = c;
      g.beginPath();
      g.moveTo(-w + inset, -inset * 0.4);
      g.lineTo(-w * 0.88 + inset, -H * 0.84);
      g.quadraticCurveTo(0, -H * 1.1 + inset, w * 0.88 - inset, -H * 0.84);
      g.lineTo(w - inset, -inset * 0.4);
      g.closePath();
      g.fill();
    };
    face(0, '#77736a');
    g.save();
    g.translate(-s * 0.05, -s * 0.02);
    face(s * 0.045, '#a8a498');
    g.restore();
    if (s < 9) return;
    const paint = 1 - m.old * 0.65; // the paint wears off over the centuries
    g.save();
    g.globalAlpha *= paint;
    emblem(g, m.art.m, -s * 0.03, -H * 0.73, s * 0.24, lum(m.art.col[0]) > 0.6 ? '#8c3a28' : m.art.col[0]);
    band(g, m.art, -w * 0.78, -H * 0.5, w * 1.5, s * 0.17);
    g.restore();
    // the letters, or the picture of what happened
    g.fillStyle = 'rgba(50,44,38,0.6)';
    for (let r = 0; r < 3; r++) for (let k = 0; k < 6; k++) if (rand(id, r * 7 + k) > 0.14) g.fillRect(-w * 0.72 + k * w * 0.25, -H * 0.31 + r * s * 0.12, w * (0.1 + rand(id, 40 + r * 7 + k) * 0.09), s * 0.06);
    // lichen
    for (let k = 0; k < 5 * m.old; k++) ell(g, (rand(id, 80 + k) - 0.5) * w * 1.5, -rand(id, 90 + k) * H * 0.8, s * 0.07, s * 0.05, 'rgba(178,170,92,0.55)');
  }
  function post(g, m, s, id) {
    // a trunk carved from root to tip: heads one above another, painted, wings at the top
    const w = s * 0.24, H = s * 2.0, [a, b, d] = m.art.col, F = 3;
    g.fillStyle = '#5a3f28';
    g.fillRect(-w, -H, w * 2, H);
    g.fillStyle = '#7d5a3a';
    g.fillRect(-w, -H, w * 1.3, H);
    g.fillStyle = a;
    poly(g, [[-w, -H * 0.95], [-s * 0.72, -H * 0.99], [-s * 0.56, -H * 0.84], [-w, -H * 0.8]]);
    poly(g, [[w, -H * 0.95], [s * 0.72, -H * 0.99], [s * 0.56, -H * 0.84], [w, -H * 0.8]]);
    for (let k = 0; k < F; k++) {
      const y = -H + (k + 0.5) * (H / (F + 0.6)), c = [a, d || b, b][k], hh = H / (F + 0.6);
      g.fillStyle = c;
      g.fillRect(-w * 1.12, y - hh * 0.42, w * 2.24, hh * 0.8);
      const ink = lum(c) > 0.45 ? '#241d18' : '#f1e8d4';
      if (k === 1) {
        emblem(g, m.art.m, 0, y, w * 0.85, ink);
        continue;
      }
      ell(g, -w * 0.5, y - hh * 0.12, w * 0.32, w * 0.26, '#f3ead6');
      ell(g, w * 0.5, y - hh * 0.12, w * 0.32, w * 0.26, '#f3ead6');
      ell(g, -w * 0.5, y - hh * 0.12, w * 0.14, w * 0.14, '#1c1612');
      ell(g, w * 0.5, y - hh * 0.12, w * 0.14, w * 0.14, '#1c1612');
      g.fillStyle = ink;
      if (k) g.fillRect(-w * 0.6, y + hh * 0.18, w * 1.2, hh * 0.09);
      else poly(g, [[-w * 0.24, y], [w * 0.24, y], [0, y + hh * 0.34]]);
    }
    band(g, m.art, -w, -H * 0.17, w * 2, s * 0.15);
  }
  function cairn(g, m, s, id) {
    const rows = [[5, 0.62], [4, 0.48], [3, 0.35], [2, 0.21], [1, 0]];
    rows.forEach(([n, half], r) => {
      for (let k = 0; k < n; k++) {
        const x = n > 1 ? -half * s + (k / (n - 1)) * half * 2 * s : 0, y = -r * s * 0.23 - s * 0.05, q = rand(id, r * 9 + k), c = 118 + Math.floor(q * 48);
        ell(g, x + s * 0.03, y + s * 0.04, s * 0.2, s * 0.145, 'rgba(30,26,22,0.6)');
        ell(g, x, y, s * (0.17 + q * 0.03), s * 0.13, `rgb(${c},${c - 5},${c - 16})`);
        ell(g, x - s * 0.04, y - s * 0.045, s * 0.09, s * 0.05, 'rgba(255,250,235,0.22)');
      }
    });
    if (s >= 9) emblem(g, m.art.m, 0, -s * 0.3, s * 0.15, lum(m.art.col[0]) > 0.6 || lum(m.art.col[0]) < 0.25 ? '#a0402a' : m.art.col[0]);
  }
  function plinth(g, m, s, w, h) {
    g.fillStyle = '#6f6b63';
    g.fillRect(-w - s * 0.08, -s * 0.12, (w + s * 0.08) * 2, s * 0.16);
    g.fillStyle = '#8b867b';
    g.fillRect(-w, -h, w * 2, h - s * 0.1);
    g.fillStyle = '#a9a497';
    g.fillRect(-w, -h, w * 2, s * 0.08);
    if (s >= 9) band(g, m.art, -w * 0.86, -h * 0.72, w * 1.72, s * 0.17);
  }
  function figure(g, m, s, y0, H, c, shade) {
    // a standing ruler: robe, cloak, a raised arm with a staff
    g.fillStyle = shade;
    poly(g, [[-H * 0.2, y0], [-H * 0.15, y0 - H * 0.68], [H * 0.17, y0 - H * 0.68], [H * 0.24, y0]]);
    g.fillStyle = c;
    poly(g, [[-H * 0.2, y0], [-H * 0.15, y0 - H * 0.68], [H * 0.08, y0 - H * 0.7], [H * 0.06, y0]]);
    g.strokeStyle = c;
    g.lineWidth = H * 0.09;
    g.lineCap = 'round';
    line(g, [[H * 0.12, y0 - H * 0.6], [H * 0.3, y0 - H * 0.72]]);
    line(g, [[-H * 0.13, y0 - H * 0.6], [-H * 0.2, y0 - H * 0.36], [-H * 0.04, y0 - H * 0.34]]);
    g.lineWidth = H * 0.045;
    line(g, [[H * 0.32, y0], [H * 0.32, y0 - H * 1.02]]);
    ell(g, 0, y0 - H * 0.83, H * 0.115, H * 0.135, c);
    ell(g, H * 0.04, y0 - H * 0.82, H * 0.07, H * 0.11, shade);
    g.fillStyle = c;
    poly(g, [[-H * 0.12, y0 - H * 0.91], [-H * 0.13, y0 - H * 1.04], [-H * 0.05, y0 - H * 0.97], [0, y0 - H * 1.07], [H * 0.05, y0 - H * 0.97], [H * 0.13, y0 - H * 1.04], [H * 0.12, y0 - H * 0.91]]);
  }
  function statue(g, m, s) {
    plinth(g, m, s, s * 0.46, s * 0.62);
    figure(g, m, s, -s * 0.6, s * 1.25, m.old > 0.25 ? '#7fa892' : '#b98a4c', m.old > 0.25 ? '#56796a' : '#84602f'); // bronze, green with age
  }
  function column(g, m, s) {
    plinth(g, m, s, s * 0.5, s * 0.5);
    const w = s * 0.2, H = s * 1.3, y = -s * 0.48;
    g.fillStyle = '#8f897b';
    g.fillRect(-w, y - H, w * 2, H);
    g.fillStyle = '#c9c2af';
    g.fillRect(-w, y - H, w * 1.25, H);
    if (s >= 9) {
      // the tale of the war winding up the shaft
      g.save();
      g.beginPath();
      g.rect(-w, y - H, w * 2, H);
      g.clip();
      for (let k = 0; k < 6; k++) {
        g.save();
        g.translate(0, y - H * (0.1 + k * 0.165));
        g.rotate(-0.22);
        g.globalAlpha *= k & 1 ? 0.35 : 0.85 - m.old * 0.4;
        band(g, m.art, -w * 1.4, -s * 0.06, w * 2.8, s * 0.12);
        g.restore();
      }
      g.restore();
    }
    g.fillStyle = '#d6cfbb';
    g.fillRect(-w * 1.5, y - H - s * 0.1, w * 3, s * 0.12);
    g.fillStyle = m.art.col[3] || '#d9ab42';
    dot(g, 0, y - H - s * 0.3, s * 0.23);
    emblem(g, m.art.m, 0, y - H - s * 0.3, s * 0.16, '#3c2c14');
  }
  function monument(g, m, cx, cy, s, id) {
    g.save();
    g.translate(cx, cy + s * 0.45);
    // trodden ground round its foot
    ell(g, 0, 0, s * 1.05, s * 0.5, 'rgba(120,104,76,0.32)');
    if (m.down) {
      // thrown down and broken in two, the grass growing over it
      ell(g, s * 0.15, s * 0.05, s * 1.0, s * 0.3, 'rgba(0,0,0,0.22)');
      g.fillStyle = '#6f6b63';
      g.fillRect(-s * 0.32, -s * 0.24, s * 0.5, s * 0.28);
      for (const [x, y, a, k] of [[-s * 0.72, s * 0.08, -1.42, 0.5], [s * 0.72, s * 0.12, 1.75, 0.56]]) {
        g.save();
        g.translate(x, y);
        g.rotate(a);
        if (m.mk === 'statue') figure(g, m, s, s * 0.4, s * k * 1.5, '#7fa892', '#56796a');
        else {
          g.fillStyle = '#7d796f';
          g.fillRect(-s * 0.2, -s * k, s * 0.4, s * k * 1.7);
          g.fillStyle = '#a29d91';
          g.fillRect(-s * 0.2, -s * k, s * 0.26, s * k * 1.7);
          if (s >= 9) band(g, m.art, -s * 0.19, -s * 0.1, s * 0.38, s * 0.15);
        }
        g.restore();
      }
      for (let k = 0; k < 7; k++) ell(g, (rand(id, k) - 0.5) * s * 1.8, (rand(id, 20 + k) - 0.4) * s * 0.55, s * 0.08, s * 0.055, k & 1 ? '#8e897d' : '#6b7f42');
      g.restore();
      return;
    }
    // its shadow, falling away to the lower right
    const tall = { cairn: 0.8, post: 1.7, stone: 1.3, statue: 1.6, column: 1.9 }[m.mk] || 1;
    g.fillStyle = 'rgba(0,0,0,0.24)';
    poly(g, [[-s * 0.36, s * 0.02], [s * 0.36, s * 0.06], [s * (0.3 + tall * 0.52), s * 0.4], [s * (tall * 0.5 - 0.1), s * 0.4]]);
    ({ cairn, post, stone: carvedStone, statue, column }[m.mk] || cairn)(g, m, s, id);
    g.restore();
  }

  // ---------- painted rocks ----------
  const PAINTED = {
    deer: (g, k) => {
      g.beginPath();
      g.ellipse(0, 0, 0.36, 0.15, -0.1, 0, TAU);
      g.fill();
      line(g, [[0.3, -0.06], [0.5, -0.32], [0.62, -0.3]]);
      line(g, [[0.5, -0.32], [0.42, -0.6]]);
      line(g, [[0.5, -0.32], [0.62, -0.58]]);
      for (const [x, u] of [[-0.28, -0.52], [-0.18, -0.12], [0.18, 0.08], [0.26, 0.55]]) line(g, [[x, 0.08], [u, 0.46]]);
    },
    cattle: (g) => {
      g.beginPath();
      g.ellipse(0, 0, 0.46, 0.24, 0, 0, TAU);
      g.fill();
      g.beginPath();
      g.ellipse(0.5, -0.02, 0.16, 0.12, 0.4, 0, TAU);
      g.fill();
      g.beginPath();
      g.arc(0.62, -0.26, 0.16, 0.6, 3.6);
      g.stroke();
      for (const x of [-0.34, -0.2, 0.18, 0.32]) line(g, [[x, 0.12], [x - 0.03, 0.5]]);
    },
    hunters: (g) => {
      for (const x of [-0.42, 0.02, 0.44]) {
        dot(g, x, -0.36, 0.09);
        line(g, [[x, -0.28], [x, 0.08], [x - 0.14, 0.46]]);
        line(g, [[x, 0.08], [x + 0.15, 0.44]]);
        line(g, [[x - 0.12, -0.02], [x, -0.18], [x + 0.18, -0.14]]);
        line(g, [[x + 0.02, 0.1], [x + 0.32, -0.42]]);
      }
    },
    fish: (g) => {
      for (const [x, y] of [[-0.25, -0.22], [0.2, 0.18]]) {
        g.save();
        g.translate(x, y);
        g.scale(0.38, 0.38);
        EMBLEM.fish(g);
        g.restore();
      }
    },
    boat: (g) => {
      g.beginPath();
      g.moveTo(-0.62, -0.05);
      g.quadraticCurveTo(0, 0.45, 0.62, -0.05);
      g.stroke();
      for (let k = 0; k < 6; k++) line(g, [[-0.4 + k * 0.16, 0.14], [-0.4 + k * 0.16, -0.22]]);
    },
    dogs: (g) => {
      for (const [x, y] of [[-0.3, 0.1], [0.28, -0.12]]) {
        line(g, [[x - 0.2, y], [x + 0.16, y], [x + 0.26, y - 0.12]]);
        line(g, [[x - 0.2, y], [x - 0.32, y - 0.14]]);
        for (const u of [-0.18, -0.1, 0.08, 0.15]) line(g, [[x + u, y], [x + u, y + 0.2]]);
      }
    },
    signs: (g) => {
      for (let k = 0; k < 5; k++) dot(g, -0.5 + k * 0.12, -0.25, 0.045);
      spiral(g, 0.32, -0.1, 0.26, 2);
      line(g, [[-0.5, 0.3], [-0.35, 0.05], [-0.2, 0.3], [-0.05, 0.05], [0.1, 0.3]]);
    },
    hands: (g) => {
      for (const [x, y, a] of [[-0.35, 0.05, -0.25], [0.12, -0.12, 0.1], [0.5, 0.16, 0.35]]) {
        g.save();
        g.translate(x, y);
        g.rotate(a);
        g.scale(0.27, 0.27);
        EMBLEM.hand(g);
        g.restore();
      }
    },
  };
  function painting(g, p, x, y, s) {
    const id = p.x * 7 + p.y * 13, R = s * 0.95;
    ell(g, x + s * 0.14, y + s * 0.34, R * 1.08, R * 0.6, 'rgba(20,16,12,0.32)');
    const rock = (k, dx, dy, c) => {
      g.fillStyle = c;
      g.beginPath();
      for (let i = 0; i < 11; i++) {
        const a = (i / 11) * TAU, q = 0.86 + rand(id, i) * 0.22;
        g.lineTo(x + dx + Math.cos(a) * R * q * k, y + dy + Math.sin(a) * R * 0.72 * q * k);
      }
      g.closePath();
      g.fill();
    };
    rock(1, 0, s * 0.08, '#6d665b');
    rock(0.95, 0, -s * 0.04, '#a89e8b');
    rock(0.72, -s * 0.05, -s * 0.09, '#b9af9b');
    if (s < 9) {
      g.fillStyle = p.art.col[0];
      g.fillRect(x - s * 0.3, y - s * 0.2, s * 0.55, s * 0.22);
      return;
    }
    const cols = p.art.col.filter((c) => lum(c) < 0.55).slice(0, 2), ink = cols.length ? cols : ['#a0402a'], n = p.what.length;
    g.save();
    g.globalAlpha *= 0.92 - p.old * 0.4;
    p.what.forEach((k, i) => {
      g.save();
      g.translate(x + (n > 1 ? (i / (n - 1) - 0.5) * s * 0.85 : 0), y - s * 0.06 + (n > 2 && i === 1 ? -s * 0.22 : n > 2 ? s * 0.14 : 0));
      const z = s * (n > 2 ? 0.46 : n > 1 ? 0.58 : 0.92);
      g.scale(z, z);
      g.fillStyle = g.strokeStyle = ink[i % ink.length];
      g.lineWidth = 0.09;
      g.lineCap = g.lineJoin = 'round';
      (PAINTED[k] || PAINTED.signs)(g);
      g.restore();
    });
    g.restore();
  }
  // the song at the evening fire: its name over the fire, a few notes rising with the smoke
  function song(g, title, x, y, s, t, a) {
    g.save();
    g.textAlign = 'center';
    g.font = `italic 600 ${Math.max(11, Math.min(15, s * 0.42))}px Georgia, serif`;
    g.globalAlpha = a;
    const w = g.measureText(title).width;
    g.fillStyle = 'rgba(18,13,8,0.62)';
    g.fillRect(x - w / 2 - 9, y - 13, w + 18, 19);
    g.fillStyle = '#f4dca6';
    g.fillText(title, x, y + 1);
    for (let k = 0; k < 4; k++) {
      const f = (t * 0.22 + k * 0.25) % 1;
      g.globalAlpha = a * Math.sin(f * Math.PI) * 0.9;
      g.font = `${Math.round(Math.max(11, s * 0.5))}px Georgia, serif`;
      g.fillText(k & 1 ? '♫' : '♪', x + Math.sin(f * 5 + k * 1.9) * s * 0.7 + (k - 1.5) * s * 0.45, y + s * 1.9 - f * s * 1.7);
    }
    g.restore();
  }
  return { emblem, badge, band, monument, painting, song };
})();
