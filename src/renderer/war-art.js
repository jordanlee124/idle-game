// How war looks up close: tents, camp gear, siege engines, banners, shields and weapons, seen from above
// with the light from the top left, like the houses. Everything here only paints; tribe-map.js says where.
// Sizes are in tiles and scaled by s (pixels a tile), unless a painter says otherwise.
const WarArt = (() => {
  const TAU = Math.PI * 2;
  const rgb = (c) => {
    const n = parseInt(c.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  };
  const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  // a toward b by k
  const mix = (a, b, k) => {
    const p = rgb(a), q = rgb(b);
    return `#${hex2(p[0] + (q[0] - p[0]) * k)}${hex2(p[1] + (q[1] - p[1]) * k)}${hex2(p[2] + (q[2] - p[2]) * k)}`;
  };
  const shade = (c, k) => (k < 0 ? mix(c, '#000000', -k) : mix(c, '#ffffff', k));
  const bright = (c) => { const [r, g, b] = rgb(c); return (r * 0.3 + g * 0.59 + b * 0.11) / 255; };
  const rnd = (i, k = 0) => {
    let x = Math.imul((i | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(k + 1, 0xc2b2ae35);
    x = Math.imul(x ^ (x >>> 13), 0x27d4eb2f);
    return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
  };
  const poly = (g, P, c) => {
    g.fillStyle = c;
    g.beginPath();
    P.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fill();
  };
  const disc = (g, x, y, r, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
  const line = (g, x0, y0, x1, y1, w, c) => {
    g.strokeStyle = c;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
  };

  // ---- each people's arms: its own colour, a second colour that stands off it, and a simple device ----
  const armsOf = new Map();
  function arms(id, color) {
    const key = id + color;
    let a = armsOf.get(key);
    if (!a) {
      const pale = bright(color) > 0.55;
      const second = pale ? ['#5a1f1a', '#1f2c4a', '#2b2723'][id % 3] : ['#f0e6cc', '#e8c25a', '#f0e6cc'][id % 3];
      armsOf.set(key, (a = { main: color, second, device: id % 6 }));
    }
    return a;
  }
  // which parts of the cloth's height carry the second colour, u of the way along it
  function deviceAt(d, u) {
    if (d === 0) return Math.abs(u - 0.36) < 0.08 ? [[0, 1]] : [[0.4, 0.6]]; // a cross
    if (d === 1) return [[Math.max(0, u - 0.12), Math.min(1, u + 0.12)]]; // a bend
    if (d === 2) return [[0.36, 0.64]]; // a bar
    if (d === 3) { const q = 0.075 - (u - 0.42) * (u - 0.42); return q > 0 ? [[0.5 - Math.sqrt(q) * 1.15, 0.5 + Math.sqrt(q) * 1.15]] : []; } // a roundel
    if (d === 4) return [[0, 0.2], [0.8, 1]]; // a border above and below
    const v = 0.5 - Math.abs(u - 0.4) * 0.9; // a chevron
    return [[Math.max(0, v), Math.max(0, v + 0.24)]];
  }

  // A standard: a pole with its cloth streaming in the wind. x, y is its foot on the screen, hgt the pole's
  // height and size in pixels. The cloth is hung in strips, each lit by the way it is turned.
  function standard(g, x, y, hgt, a, t, seed = 0, kind = 'banner') {
    g.save();
    g.lineCap = 'round';
    const w = Math.max(1.2, hgt * 0.045), top = y - hgt;
    line(g, x, y, x, top, w + Math.max(0.8, hgt * 0.02), 'rgba(24,16,10,0.75)');
    line(g, x, y, x, top, w, '#7a5a38');
    disc(g, x, top, w * 1.1, '#e0b850');
    const len = hgt * (kind === 'pennon' ? 0.62 : 0.74), ch = hgt * (kind === 'pennon' ? 0.24 : 0.42), n = hgt < 26 ? 8 : hgt < 60 ? 16 : 28;
    const y0 = top + hgt * 0.05, dark = shade(a.main, -0.45);
    const wave = (u) => Math.sin(t * 4.6 - u * 6 + seed) * ch * 0.16 * Math.min(1, u * 1.8) + u * u * ch * 0.12;
    // half the cloth's height, u along it: a pennon tapers, a banner is cut to a swallowtail
    const half = (u) => (kind === 'pennon' ? (1 - u * 0.86) / 2 : 0.5 - u * 0.04);
    const at = (u, v) => [x + u * len * (0.97 + 0.03 * Math.sin(t * 2.3 + seed)), y0 + ch * 0.5 + (v - 0.5) * 2 * half(u) * ch + wave(u)];
    const strip = (u0, u1, v0, v1, c) => poly(g, [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)], c);
    // the dark edge first, so the cloth stands off grass and snow alike
    g.strokeStyle = dark;
    g.lineWidth = Math.max(1, hgt * 0.035);
    g.lineJoin = 'round';
    g.beginPath();
    for (let k = 0; k <= n; k++) { const [px, py] = at(k / n, 0); k ? g.lineTo(px, py) : g.moveTo(px, py); }
    if (kind !== 'pennon') { const [px, py] = at(0.8, 0.5); g.lineTo(px, py); }
    for (let k = n; k >= 0; k--) g.lineTo(...at(k / n, 1));
    g.closePath();
    g.stroke();
    g.clip();
    for (let k = 0; k < n; k++) {
      const u0 = k / n, u1 = Math.min(1, (k + 1) / n + 0.012), um = (k + 0.5) / n;
      const turn = Math.cos(t * 4.6 - um * 6 + seed) * Math.min(1, um * 1.8); // which way this strip leans
      strip(u0, u1, 0, 1, shade(a.main, turn * 0.16));
      if (kind !== 'pennon') for (const [v0, v1] of deviceAt(a.device, um)) if (v1 > v0) strip(u0, u1, v0, v1, shade(a.second, Math.min(0, turn * 0.16)));
    }
    g.restore();
  }

  // ---- pictures painted once and stamped ----
  const pics = new Map();
  let picBytes = 0;
  // a square picture R tiles from middle to edge, at a sharpness a step above the zoom
  function pic(key, px, R, paint) {
    const STEP = Math.pow(2, 0.25), sq = Math.pow(STEP, Math.ceil(Math.log(Math.max(4, px)) / Math.log(STEP)));
    const k = `${key}|${sq.toFixed(1)}`;
    let e = pics.get(k);
    if (e) return e;
    if (picBytes > 20e6) {
      pics.clear();
      picBytes = 0;
    }
    const n = Math.max(6, Math.ceil(sq * R * 2)), c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d');
    g.setTransform(sq, 0, 0, sq, n / 2, n / 2);
    g.lineCap = g.lineJoin = 'round';
    paint(g, sq);
    e = { c, R };
    pics.set(k, e);
    picBytes += n * n * 4;
    return e;
  }
  const stamp = (g, e, x, y, s, k = 1) => g.drawImage(e.c, x - e.R * s * k, y - e.R * s * k, e.R * 2 * s * k, e.R * 2 * s * k);

  // ---- tents ----
  // ridge: a soldier's two-sloped tent. pavilion: a captain's round tent in his people's colours. felt: the
  // round tents of the steppe. rot turns it; the slope toward the top left is always the lit one.
  const CANVAS = ['#c9b88f', '#b89f72', '#d6c8a4', '#a38c66', '#bfa77c'];
  function tent(kind, v, rot, a, snow, px) {
    const sn = Math.round(snow * 6) / 6, ri = ((Math.round((rot / TAU) * 24) % 24) + 24) % 24;
    return pic(`t|${kind}|${v % 5}|${ri}|${kind === 'pavilion' ? a.main : ''}|${sn}`, px, kind === 'pavilion' ? 1.15 : 1, (g, sq) => {
      const r = (ri / 24) * TAU, big = sq >= 16;
      if (kind === 'ridge') ridgeTent(g, v, r, sn, big);
      else roundTent(g, kind, v, r, a, sn, big);
    });
  }
  function ridgeTent(g, v, rot, snow, big) {
    const L = 0.56 + (v % 3) * 0.04, D = 0.4, cloth = mix(CANVAS[v % 5], '#eef2f6', snow * 0.75);
    g.rotate(rot);
    // how each slope is turned to the light
    const lit = (nx, ny) => -(nx * Math.cos(rot) - ny * Math.sin(rot)) * 0.55 - (nx * Math.sin(rot) + ny * Math.cos(rot)) * 0.83;
    const slope = (ny) => shade(cloth, lit(0, ny) * 0.2 - 0.06);
    if (big) {
      // guy ropes out to their pegs
      for (const sx of [-1, -0.35, 0.35, 1]) for (const sy of [-1, 1]) {
        line(g, sx * L * 0.94, sy * D * 0.9, sx * L * 1.02, sy * (D + 0.2), 0.022, 'rgba(70,52,34,0.8)');
        disc(g, sx * L * 1.02, sy * (D + 0.2), 0.03, '#4a3422');
      }
    }
    // the walls sag a little between the poles; the ridge is held taut
    for (const sy of [-1, 1]) {
      g.fillStyle = slope(sy);
      g.beginPath();
      g.moveTo(-L, 0);
      g.lineTo(L, 0);
      g.lineTo(L * 1.02, sy * D);
      g.quadraticCurveTo(0, sy * (D - 0.07), -L * 1.02, sy * D);
      g.closePath();
      g.fill();
      if (big) {
        for (const q of [-0.5, 0, 0.5]) line(g, q * L, sy * 0.03, q * L * 1.03, sy * D * 0.88, 0.02, 'rgba(70,50,30,0.22)'); // seams
        line(g, -L, sy * D * 0.97, L, sy * D * 0.86, 0.025, 'rgba(50,34,20,0.3)');
        if (v % 4 === 1 && sy > 0) poly(g, [[-0.3, 0.12], [-0.12, 0.1], [-0.1, 0.24], [-0.29, 0.26]], shade(CANVAS[(v + 2) % 5], -0.16)); // a patch
      }
    }
    // the open end: dark inside, the flaps folded back
    poly(g, [[L * 0.99, 0], [L * 1.03, D * 0.62], [L * 0.7, 0], [L * 1.03, -D * 0.62]], '#33261b');
    poly(g, [[L * 0.99, 0], [L * 1.03, D * 0.62], [L * 1.22, D * 0.6]], shade(cloth, -0.16));
    poly(g, [[L * 0.99, 0], [L * 1.03, -D * 0.62], [L * 1.22, -D * 0.6]], shade(cloth, -0.1));
    line(g, -L * 1.03, 0, L * 1.03, 0, 0.045, shade(cloth, 0.3));
    disc(g, -L * 1.05, 0, 0.035, '#5a4028');
    disc(g, L * 1.05, 0, 0.035, '#5a4028');
  }
  function roundTent(g, kind, v, rot, a, snow, big) {
    const pav = kind === 'pavilion', R = pav ? 0.72 : 0.5, n = pav ? 12 : 10;
    const cream = mix(pav ? '#ece2c8' : '#e4dac4', '#f2f5f8', snow * 0.7), col = pav ? mix(a.main, '#eef2f6', snow * 0.6) : mix('#cfc2a6', '#eef2f6', snow * 0.7);
    if (pav && big) for (let k = 0; k < n; k++) {
      const q = (k / n) * TAU + rot;
      line(g, Math.cos(q) * R, Math.sin(q) * R, Math.cos(q) * (R + 0.24), Math.sin(q) * (R + 0.24), 0.022, 'rgba(70,52,34,0.8)');
      disc(g, Math.cos(q) * (R + 0.24), Math.sin(q) * (R + 0.24), 0.03, '#4a3422');
    }
    // the wall below the eaves, a darker rim cut in scallops
    for (let k = 0; k < n; k++) {
      const q = ((k + 0.5) / n) * TAU + rot;
      disc(g, Math.cos(q) * (R - 0.08), Math.sin(q) * (R - 0.08), R * (pav ? 0.22 : 0.26), shade(k % 2 ? cream : col, -0.34));
    }
    // the roof in gores, each lit by the way it faces
    for (let k = 0; k < n; k++) {
      const q0 = (k / n) * TAU + rot, q1 = ((k + 1) / n) * TAU + rot + 0.01, m = (q0 + q1) / 2;
      const f = -(Math.cos(m) * 0.55 + Math.sin(m) * 0.83);
      poly(g, [[0, 0], [Math.cos(q0) * R, Math.sin(q0) * R], [Math.cos(m) * R * 0.985, Math.sin(m) * R * 0.985], [Math.cos(q1) * R, Math.sin(q1) * R]], shade(k % 2 ? cream : col, f * 0.2 - 0.05));
    }
    if (!pav) {
      // felt, roped round, with a smoke hole
      g.strokeStyle = 'rgba(110,60,40,0.75)';
      g.lineWidth = 0.045;
      g.beginPath(); g.arc(0, 0, R * 0.8, 0, TAU); g.stroke();
      disc(g, 0, 0, R * 0.24, '#d8ccb2');
      disc(g, 0, 0, R * 0.15, '#2e241b');
    } else {
      g.strokeStyle = shade(a.main, -0.35);
      g.lineWidth = 0.03;
      g.beginPath(); g.arc(0, 0, R * 0.36, 0, TAU); g.stroke();
      disc(g, 0, 0, 0.075, '#8a6a30');
      disc(g, -0.015, -0.015, 0.05, '#f0cc60');
    }
    // the way in
    const c = Math.cos(rot), sn = Math.sin(rot), px = -sn, py = c;
    poly(g, [[c * R * 0.72, sn * R * 0.72], [c * R * 1.06 + px * 0.14, sn * R * 1.06 + py * 0.14], [c * R * 1.06 - px * 0.14, sn * R * 1.06 - py * 0.14]], '#33261b');
  }

  // ---- what lies about a camp ----
  // trodden ground: a ragged brown patch with paler scuffs
  function mud(v, snow, px) {
    const sn = Math.round(snow * 4) / 4;
    return pic(`m|${v % 4}|${sn}`, Math.min(px, 34), 1, (g) => {
      const base = rgb(mix('#75583a', '#8c8478', sn * 0.6));
      for (let k = 0; k < 46; k++) {
        const a = rnd(v * 91 + k, 1) * TAU, d = Math.sqrt(rnd(v * 91 + k, 2)) * 0.66, r = 0.12 + rnd(v * 91 + k, 3) * 0.22, x = Math.cos(a) * d, y = Math.sin(a) * d;
        const gr = g.createRadialGradient(x, y, 0, x, y, r), q = 0.9 + rnd(k, v) * 0.25;
        const c = base.map((b) => Math.min(255, Math.round(b * q))).join(',');
        gr.addColorStop(0, `rgba(${c},0.34)`);
        gr.addColorStop(1, `rgba(${c},0)`);
        g.fillStyle = gr;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
    });
  }
  // a cook fire's still parts: stones, ash, logs drawn up to sit on, and the pot on its three legs
  function hearth(v, px) {
    return pic(`h|${v % 3}`, px, 0.7, (g) => {
      disc(g, 0, 0, 0.24, '#3a322b');
      disc(g, 0, 0, 0.17, '#1e1916');
      for (let k = 0; k < 9; k++) { const a = (k / 9) * TAU + v; disc(g, Math.cos(a) * 0.24, Math.sin(a) * 0.24, 0.05, k % 2 ? '#8d877c' : '#736d63'); }
      for (const a of [0.5 + v, 2.7 + v]) {
        g.save();
        g.rotate(a);
        g.fillStyle = '#4e3822';
        g.fillRect(0.44, -0.24, 0.13, 0.48);
        g.fillStyle = '#7d5c38';
        g.fillRect(0.45, -0.24, 0.05, 0.48);
        g.restore();
      }
    });
  }
  function pot(g, x, y, s) {
    for (const a of [0.3, 2.4, 4.5]) line(g, x, y - s * 0.02, x + Math.cos(a) * s * 0.26, y + Math.sin(a) * s * 0.24, Math.max(1, s * 0.035), '#4a3422');
    disc(g, x, y, s * 0.115, '#1d1b1a');
    disc(g, x, y, s * 0.08, '#6e4a2a');
  }
  // spears leaned together, points up, seen from above
  function spearStack(g, x, y, s, v) {
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + v, c = Math.cos(a), q = Math.sin(a);
      line(g, x + c * s * 0.3, y + q * s * 0.3, x - c * s * 0.08, y - q * s * 0.08 - s * 0.06, Math.max(1, s * 0.04), '#76563a');
      line(g, x - c * s * 0.05, y - q * s * 0.05 - s * 0.05, x - c * s * 0.13, y - q * s * 0.13 - s * 0.08, Math.max(1, s * 0.05), '#cfd2d2');
    }
  }
  // a two-wheeled cart, or barrels and sacks: what the army eats
  function stores(kind, v, px) {
    return pic(`s|${kind}|${v % 3}`, px, 0.8, (g) => {
      if (kind === 'cart') {
        g.rotate(v * 1.3);
        for (const sy of [-1, 1]) { g.fillStyle = '#3a2817'; g.fillRect(-0.2, sy * 0.36 - 0.045, 0.4, 0.09); }
        line(g, 0.3, -0.18, 0.76, -0.1, 0.045, '#5e4229');
        line(g, 0.3, 0.18, 0.76, 0.1, 0.045, '#5e4229');
        g.fillStyle = '#5b4028';
        g.fillRect(-0.42, -0.29, 0.8, 0.58);
        g.fillStyle = '#7d5a38';
        for (let k = 0; k < 4; k++) g.fillRect(-0.39, -0.26 + k * 0.133, 0.74, 0.11);
        for (const [x, y, r] of [[-0.2, -0.1, 0.15], [0.05, 0.08, 0.16], [-0.18, 0.12, 0.13], [0.18, -0.1, 0.13]]) { disc(g, x + 0.02, y + 0.02, r, '#8d7449'); disc(g, x, y, r * 0.88, '#c5a873'); disc(g, x - 0.03, y - 0.03, r * 0.4, '#dac392'); }
      } else {
        for (const [x, y] of [[-0.18, -0.06], [0.12, -0.14], [0.02, 0.16]]) {
          disc(g, x, y, 0.15, '#4a321d');
          disc(g, x, y, 0.12, '#8a6236');
          line(g, x - 0.09, y - 0.04, x + 0.09, y - 0.04, 0.015, '#5e4022');
          line(g, x - 0.1, y + 0.03, x + 0.1, y + 0.03, 0.015, '#5e4022');
        }
        disc(g, 0.34, 0.08, 0.13, '#a78d5c');
        disc(g, 0.33, 0.06, 0.1, '#cdb17c');
      }
    });
  }

  // ---- the works before the walls ----
  // a stretch of low bank with sharpened stakes, facing along +x of the turned context
  function stakes(px) {
    return pic('stk', px, 0.75, (g) => {
      const gr = g.createLinearGradient(-0.24, 0, 0.16, 0);
      gr.addColorStop(0, 'rgba(110,84,54,0)');
      gr.addColorStop(0.45, '#8f6f49');
      gr.addColorStop(0.75, '#5d452d');
      gr.addColorStop(1, 'rgba(60,44,30,0)');
      g.fillStyle = gr;
      g.fillRect(-0.24, -0.62, 0.4, 1.24);
      for (let k = 0; k < 8; k++) {
        const y = -0.54 + k * 0.155, j = (rnd(k, 5) - 0.5) * 0.08;
        line(g, -0.1, y, 0.24 + j, y + j, 0.05, '#4a3320');
        line(g, -0.1, y - 0.012, 0.18 + j, y + j - 0.012, 0.025, '#94714a');
        line(g, 0.2 + j, y + j, 0.27 + j, y + j, 0.022, '#d9c49a');
      }
    });
  }
  // a wicker screen on wheels, for bowmen to shoot from behind; faces +x
  function mantlet(px) {
    return pic('mtl', px, 0.65, (g) => {
      line(g, -0.05, -0.3, -0.36, -0.24, 0.045, '#5a4028');
      line(g, -0.05, 0.3, -0.36, 0.24, 0.045, '#5a4028');
      for (const y of [-0.34, 0.34]) { g.fillStyle = '#33241a'; g.fillRect(-0.18, y - 0.035, 0.26, 0.07); }
      g.fillStyle = '#4c3620';
      g.fillRect(-0.09, -0.5, 0.2, 1);
      for (let k = 0; k < 10; k++) { g.fillStyle = k % 2 ? '#a88453' : '#8a6a40'; g.fillRect(-0.07, -0.48 + k * 0.096, 0.15, 0.085); }
    });
  }
  // a ladder from its foot to its head on the wall
  function ladder(g, x0, y0, x1, y1, s) {
    const l = Math.hypot(x1 - x0, y1 - y0) || 1, nx = (-(y1 - y0) / l) * s * 0.13, ny = ((x1 - x0) / l) * s * 0.13, n = Math.max(5, Math.round(l / (s * 0.2)));
    for (const [w, c] of [[Math.max(2, s * 0.11), 'rgba(34,22,12,0.75)'], [Math.max(1, s * 0.06), '#a37a4a']]) {
      g.strokeStyle = c;
      g.lineWidth = w;
      g.beginPath();
      for (const q of [-1, 1]) { g.moveTo(x0 + nx * q, y0 + ny * q); g.lineTo(x1 + nx * q, y1 + ny * q); }
      for (let k = 1; k < n; k++) { const f = k / n, x = x0 + (x1 - x0) * f, y = y0 + (y1 - y0) * f; g.moveTo(x - nx, y - ny); g.lineTo(x + nx, y + ny); }
      g.stroke();
    }
  }
  // a covered ram, its head toward +x of the turned context; push 0..1 is the swing of the beam
  function ram(g, s, push) {
    const u = s, b = push * 0.34;
    g.save();
    g.lineCap = 'butt';
    // the beam and its iron head, out in front of the shed
    line(g, u * 0.2, 0, u * (0.92 + b), 0, u * 0.2, '#3a2716');
    line(g, u * 0.2, -u * 0.015, u * (0.9 + b), -u * 0.015, u * 0.13, '#8a6238');
    poly(g, [[u * (0.86 + b), -u * 0.13], [u * (1.02 + b), -u * 0.13], [u * (1.13 + b), 0], [u * (1.02 + b), u * 0.13], [u * (0.86 + b), u * 0.13]], '#3f4348');
    poly(g, [[u * (0.88 + b), -u * 0.09], [u * (1.0 + b), -u * 0.09], [u * (1.07 + b), -u * 0.01], [u * (0.88 + b), -u * 0.01]], '#8b9299');
    for (const x of [-0.55, 0.38]) for (const q of [-1, 1]) { g.fillStyle = '#2c1e12'; g.fillRect(u * (x - 0.17), q * u * 0.55 - u * 0.06, u * 0.34, u * 0.12); }
    // the shed: two slopes of planks under wet hides
    for (const q of [-1, 1]) {
      g.fillStyle = q < 0 ? '#8a6746' : '#5f452d';
      g.fillRect(-u * 0.85, q < 0 ? -u * 0.5 : 0, u * 1.55, u * 0.5);
      g.fillStyle = q < 0 ? '#a27c56' : '#735538';
      for (let k = 0; k < 4; k++) g.fillRect(-u * (0.81 - k * 0.38), q < 0 ? -u * 0.46 : u * 0.05, u * 0.33, u * 0.4);
    }
    line(g, -u * 0.87, 0, u * 0.72, 0, u * 0.07, '#3e2a19');
    g.restore();
  }
  // A stone-thrower facing +x of the turned context. p runs 0..1: loosed at 0, the arm then hauled back down.
  function engine(g, s, p) {
    const u = s;
    g.save();
    g.lineCap = 'round';
    for (const q of [-1, 1]) {
      line(g, -u * 0.72, q * u * 0.3, u * 0.55, q * u * 0.3, u * 0.15, '#3a2716');
      line(g, -u * 0.7, q * u * 0.3 - u * 0.02, u * 0.53, q * u * 0.3 - u * 0.02, u * 0.09, '#94704a');
      for (const x of [-0.5, 0.35]) { g.fillStyle = '#2c1e12'; g.fillRect(u * (x - 0.15), q * u * 0.42 - u * 0.05, u * 0.3, u * 0.1); }
    }
    for (const x of [-0.6, 0.12, 0.48]) { line(g, u * x, -u * 0.3, u * x, u * 0.3, u * 0.11, '#3a2716'); line(g, u * x - u * 0.015, -u * 0.29, u * x - u * 0.015, u * 0.29, u * 0.06, '#86633f'); }
    line(g, u * 0.12, -u * 0.2, u * 0.12, u * 0.2, u * 0.15, '#c9b184'); // the twisted ropes
    // the arm, seen from above: long when it lies back, foreshortened as it stands up
    const a = p < 0.04 ? p / 0.04 : p < 0.25 ? 1 : p < 0.8 ? 1 - (p - 0.25) / 0.55 : 0, tip = -0.78 + a * 1.06;
    line(g, u * 0.12, 0, u * tip, -a * u * 0.14, u * 0.12, '#3a2716');
    line(g, u * 0.12, 0, u * tip, -a * u * 0.14, u * 0.07, '#b08a5a');
    disc(g, u * tip, -a * u * 0.14, u * 0.13, '#4a3422');
    if (p > 0.85) disc(g, u * tip, 0, u * 0.095, '#a5a29a');
    g.restore();
  }

  // ---- fighting men: what is in their hands. r is a man's radius in pixels; (fx, fy) the way he faces ----
  function shield(g, x, y, r, a, fine) {
    disc(g, x, y, r * 1.12, '#2c1f15');
    disc(g, x, y, r, a.main);
    if (fine) {
      g.fillStyle = a.second;
      const d = a.device % 4;
      g.beginPath();
      if (d === 0) { g.rect(x - r * 0.16, y - r * 0.92, r * 0.32, r * 1.84); g.rect(x - r * 0.92, y - r * 0.16, r * 1.84, r * 0.32); }
      else if (d === 1) { g.moveTo(x, y); g.arc(x, y, r * 0.94, 0, Math.PI / 2); g.moveTo(x, y); g.arc(x, y, r * 0.94, Math.PI, Math.PI * 1.5); }
      else if (d === 2) g.rect(x - r * 0.9, y - r * 0.22, r * 1.8, r * 0.44);
      else { g.arc(x, y, r * 0.66, 0, TAU); g.moveTo(x + r * 0.42, y); g.arc(x, y, r * 0.42, 0, TAU, true); }
      g.fill();
    }
    disc(g, x, y, r * 0.24, '#c9ccca');
    disc(g, x - r * 0.06, y - r * 0.07, r * 0.11, '#ffffff');
  }
  // a shaft with a leaf of iron at its point
  function spear(g, x0, y0, x1, y1, r) {
    const l = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / l, uy = (y1 - y0) / l, w = Math.max(1, r * 0.13), q = r * 0.17, h = r * 0.55;
    line(g, x0, y0, x1 - ux * h * 0.6, y1 - uy * h * 0.6, w + Math.max(0.7, r * 0.07), 'rgba(30,20,12,0.7)');
    line(g, x0, y0, x1 - ux * h * 0.6, y1 - uy * h * 0.6, w, '#a57f52');
    poly(g, [[x1, y1], [x1 - ux * h * 0.6 - uy * q, y1 - uy * h * 0.6 + ux * q], [x1 - ux * h, y1 - uy * h], [x1 - ux * h * 0.6 + uy * q, y1 - uy * h * 0.6 - ux * q]], '#e2e6e6');
  }
  function sword(g, x, y, ang, r) {
    const c = Math.cos(ang), n = Math.sin(ang), L = r * 1.5;
    line(g, x, y, x + c * L, y + n * L, Math.max(1.6, r * 0.24), 'rgba(28,28,32,0.65)');
    line(g, x, y, x + c * L, y + n * L, Math.max(1, r * 0.14), '#eef1f2');
    line(g, x + c * r * 0.2 - n * r * 0.24, y + n * r * 0.2 + c * r * 0.24, x + c * r * 0.2 + n * r * 0.24, y + n * r * 0.2 - c * r * 0.24, Math.max(1, r * 0.13), '#c09a48');
  }
  function axe(g, x, y, ang, r) {
    const c = Math.cos(ang), n = Math.sin(ang), L = r * 1.35;
    line(g, x - c * r * 0.3, y - n * r * 0.3, x + c * L, y + n * L, Math.max(1.6, r * 0.24), 'rgba(30,20,12,0.7)');
    line(g, x - c * r * 0.3, y - n * r * 0.3, x + c * L, y + n * L, Math.max(1, r * 0.15), '#94704a');
    const hx = x + c * L * 0.86, hy = y + n * L * 0.86;
    poly(g, [[hx - c * r * 0.14, hy - n * r * 0.14], [hx + c * r * 0.14, hy + n * r * 0.14], [hx + c * r * 0.3 - n * r * 0.42, hy + n * r * 0.3 + c * r * 0.42], [hx - c * r * 0.3 - n * r * 0.42, hy - n * r * 0.3 + c * r * 0.42]], '#c3c6c4');
  }
  // drawn 0..1; toward (fx, fy)
  function bow(g, x, y, fx, fy, r, pull, cross) {
    const nx = -fy, ny = fx, w = Math.max(1, r * 0.15);
    if (cross) {
      line(g, x - fx * r * 0.5, y - fy * r * 0.5, x + fx * r * 0.75, y + fy * r * 0.75, w * 1.8, '#5e4229');
      line(g, x + fx * r * 0.6 - nx * r * 0.62, y + fy * r * 0.6 - ny * r * 0.62, x + fx * r * 0.6 + nx * r * 0.62, y + fy * r * 0.6 + ny * r * 0.62, w * 1.2, '#b9bdbd');
      return;
    }
    const c0 = Math.atan2(fy, fx), R = r * 0.95, cx = x - fx * r * 0.35, cy = y - fy * r * 0.35, q = 1.15 - pull * 0.12;
    for (const [lw, c] of [[w + Math.max(0.7, r * 0.09), 'rgba(28,18,10,0.7)'], [w, '#b0824c']]) {
      g.strokeStyle = c;
      g.lineWidth = lw;
      g.beginPath(); g.arc(cx, cy, R, c0 - q, c0 + q); g.stroke();
    }
    const hx = x - fx * r * (0.02 + pull * 0.62), hy = y - fy * r * (0.02 + pull * 0.62);
    g.strokeStyle = 'rgba(240,234,214,0.9)';
    g.lineWidth = Math.max(0.6, r * 0.05);
    g.beginPath();
    g.moveTo(cx + Math.cos(c0 - q) * R, cy + Math.sin(c0 - q) * R);
    g.lineTo(hx, hy);
    g.lineTo(cx + Math.cos(c0 + q) * R, cy + Math.sin(c0 + q) * R);
    g.stroke();
    if (pull > 0.15) line(g, hx, hy, hx + fx * r * 1.25, hy + fy * r * 1.25, Math.max(0.8, r * 0.08), '#e8dcbc');
  }
  // an iron helm over the head, or a leather cap
  function helm(g, x, y, fx, fy, r, iron) {
    disc(g, x, y, r * 0.55, iron ? '#4b4f55' : '#4a3222');
    disc(g, x - r * 0.05, y - r * 0.06, r * 0.45, iron ? '#9ca2a8' : '#7d5838');
    line(g, x - fx * r * 0.42, y - fy * r * 0.42, x + fx * r * 0.5, y + fy * r * 0.5, Math.max(0.8, r * 0.1), iron ? '#5d636a' : '#573c26');
    disc(g, x - r * 0.17, y - r * 0.19, r * 0.14, iron ? '#e3e8ec' : '#a47a52');
  }
  // an arrow in flight, its point at (x, y), flying along (ux, uy)
  function arrow(g, x, y, ux, uy, l) {
    line(g, x - ux * l, y - uy * l, x, y, Math.max(0.8, l * 0.08), '#3d2b1d');
    line(g, x - ux * l * 1.02, y - uy * l * 1.02, x - ux * l * 0.8, y - uy * l * 0.8, Math.max(1, l * 0.13), '#d9cfb8');
    line(g, x - ux * l * 0.12, y - uy * l * 0.12, x, y, Math.max(0.9, l * 0.1), '#c9cdce');
  }
  // light caught on iron: a small four-pointed star
  function glint(g, x, y, r, al) {
    g.globalAlpha = al;
    poly(g, [[x, y - r], [x + r * 0.16, y - r * 0.16], [x + r, y], [x + r * 0.16, y + r * 0.16], [x, y + r], [x - r * 0.16, y + r * 0.16], [x - r, y], [x - r * 0.16, y - r * 0.16]], '#fff6d6');
    g.globalAlpha = 1;
  }

  return { mix, shade, arms, standard, stamp, tent, mud, hearth, pot, spearStack, stores, stakes, mantlet, ladder, ram, engine, shield, spear, sword, axe, bow, helm, arrow, glint, disc, line, rnd };
})();
