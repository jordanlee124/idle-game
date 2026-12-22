// The map seen from far off, as an atlas would show it: little drawn places instead of plain marks, borders
// traced as smooth lines, and names that make room for each other. Everything here only paints or measures;
// tribe-map.js says where. Sizes are in css pixels.
const FarArt = (() => {
  const TAU = Math.PI * 2;
  const INK = 'rgba(24,18,12,0.85)';
  const { mix, shade } = WarArt;

  // ---------- the places ----------
  // What each kind of place is built of: roof, wall and door colours by how its people build
  const LOOK = {
    hide: { roof: '#a5804e', wall: '#8a673c', tent: true },
    mud: { roof: '#c79a5c', wall: '#e2c79a' },
    stone: { roof: '#b4553a', wall: '#dcd6c8' },
  };
  // a house seen a little from above: its front, and the slope of its roof running back to the right
  function house(g, x, y, w, L, snow, lit) {
    const h = w * 0.5, r = w * 0.52, d = w * 0.62; // wall height, roof height, half front width is w * 0.32
    const f = w * 0.34, roof = mix(L.roof, '#eef3f8', snow * 0.85);
    g.lineWidth = 0.9;
    g.lineJoin = 'round';
    g.strokeStyle = INK;
    // side wall and roof slope
    g.fillStyle = shade(L.wall, -0.28);
    g.beginPath();
    g.rect(x, y - h, d, h);
    g.fill();
    g.stroke();
    g.fillStyle = shade(roof, -0.12);
    g.beginPath();
    g.moveTo(x - f, y - h - r);
    g.lineTo(x - f + d, y - h - r);
    g.lineTo(x + d + f * 0.25, y - h);
    g.lineTo(x + f * 0.1, y - h);
    g.closePath();
    g.fill();
    g.stroke();
    // the gable end, facing the light
    g.fillStyle = L.wall;
    g.beginPath();
    g.moveTo(x - f * 2, y);
    g.lineTo(x - f * 2, y - h);
    g.lineTo(x - f, y - h - r);
    g.lineTo(x, y - h);
    g.lineTo(x, y);
    g.closePath();
    g.fill();
    g.stroke();
    g.strokeStyle = shade(roof, 0.18);
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(x - f * 2.1, y - h + 0.3);
    g.lineTo(x - f, y - h - r);
    g.stroke();
    g.fillStyle = lit ? '#ffcf6a' : '#4a3524';
    g.fillRect(x - f * 1.35, y - h * 0.72, f * 0.7, h * 0.72);
    if (lit) g.fillRect(x + d * 0.45, y - h * 0.68, 1.4, 1.4);
  }
  function tent(g, x, y, w, L, snow, lit) {
    const h = w * 0.95;
    const side = mix(L.roof, '#eef3f8', snow * 0.7);
    g.lineWidth = 0.9;
    g.lineJoin = 'round';
    g.strokeStyle = INK;
    // the poles crossing at the top
    g.beginPath();
    g.moveTo(x - w * 0.1, y - h * 1.16);
    g.lineTo(x + w * 0.05, y - h * 0.9);
    g.moveTo(x + w * 0.12, y - h * 1.16);
    g.lineTo(x - w * 0.05, y - h * 0.9);
    g.stroke();
    g.fillStyle = side;
    g.beginPath();
    g.moveTo(x, y - h);
    g.lineTo(x + w * 0.52, y);
    g.quadraticCurveTo(x, y + w * 0.12, x - w * 0.52, y);
    g.closePath();
    g.fill();
    g.stroke();
    g.fillStyle = 'rgba(40,24,10,0.3)';
    g.beginPath();
    g.moveTo(x, y - h);
    g.lineTo(x + w * 0.5, y);
    g.lineTo(x + w * 0.16, y + w * 0.05);
    g.closePath();
    g.fill();
    g.fillStyle = lit ? '#ffcf6a' : '#3a2818';
    g.beginPath();
    g.moveTo(x - w * 0.04, y - h * 0.55);
    g.lineTo(x + w * 0.12, y + w * 0.05);
    g.lineTo(x - w * 0.18, y + w * 0.05);
    g.closePath();
    g.fill();
  }
  // a herders' round felt tent
  function yurt(g, x, y, w, snow, lit) {
    g.lineWidth = 0.9;
    g.strokeStyle = INK;
    g.fillStyle = '#e8dfca';
    g.beginPath();
    g.moveTo(x - w * 0.5, y);
    g.lineTo(x - w * 0.5, y - w * 0.36);
    g.quadraticCurveTo(x - w * 0.3, y - w * 0.66, x, y - w * 0.72);
    g.quadraticCurveTo(x + w * 0.3, y - w * 0.66, x + w * 0.5, y - w * 0.36);
    g.lineTo(x + w * 0.5, y);
    g.quadraticCurveTo(x, y + w * 0.14, x - w * 0.5, y);
    g.fill();
    g.stroke();
    g.fillStyle = 'rgba(60,44,26,0.22)';
    g.fillRect(x + w * 0.14, y - w * 0.5, w * 0.34, w * 0.5);
    g.strokeStyle = '#a8553a';
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(x - w * 0.48, y - w * 0.34);
    g.quadraticCurveTo(x, y - w * 0.24, x + w * 0.48, y - w * 0.34);
    g.stroke();
    g.fillStyle = lit ? '#ffcf6a' : '#5a3a26';
    g.fillRect(x - w * 0.1, y - w * 0.27, w * 0.2, w * 0.31);
  }
  // a tower: round or square on plan, it reads the same from this far
  function tower(g, x, y, w, h, wall, roof, lit) {
    g.lineWidth = 0.9;
    g.strokeStyle = INK;
    const gr = g.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
    gr.addColorStop(0, shade(wall, 0.12));
    gr.addColorStop(1, shade(wall, -0.35));
    g.fillStyle = gr;
    g.beginPath();
    g.rect(x - w / 2, y - h, w, h);
    g.fill();
    g.stroke();
    if (roof) {
      g.fillStyle = roof;
      g.beginPath();
      g.moveTo(x - w * 0.68, y - h);
      g.lineTo(x, y - h - w * 1.25);
      g.lineTo(x + w * 0.68, y - h);
      g.closePath();
      g.fill();
      g.stroke();
    } else for (const k of [-1, 0, 1]) {
      g.fillStyle = wall;
      g.fillRect(x + k * w * 0.36 - w * 0.13, y - h - w * 0.24, w * 0.26, w * 0.26);
    }
    if (lit) {
      g.fillStyle = '#ffcf6a';
      g.fillRect(x - 0.8, y - h * 0.72, 1.6, 2);
    }
  }
  // the town wall in front of the houses, with its gate
  function wall(g, x, y, w, stone, lit) {
    const h = w * 0.15, c = stone ? '#c9c3b4' : '#8e6b42';
    g.lineWidth = 0.9;
    g.strokeStyle = INK;
    g.fillStyle = c;
    g.beginPath();
    g.moveTo(x - w * 0.5, y - h * 1.5);
    g.quadraticCurveTo(x, y - h * 0.2, x + w * 0.5, y - h * 1.5);
    g.lineTo(x + w * 0.5, y - h * 0.3);
    g.quadraticCurveTo(x, y + h * 1.1, x - w * 0.5, y - h * 0.3);
    g.closePath();
    g.fill();
    g.stroke();
    // battlements, or the heads of the stakes
    g.fillStyle = shade(c, 0.15);
    for (let k = -4; k <= 4; k++) {
      const u = k / 4.5, yy = y - h * 1.5 + (1 - u * u) * h * 0.65;
      g.fillRect(x + u * w * 0.5 - 0.9, yy - 1.5, 1.8, 1.9);
    }
    g.fillStyle = lit ? '#ffb84a' : '#2e2218';
    g.beginPath();
    g.arc(x, y - h * 0.05, h * 0.42, Math.PI, 0);
    g.lineTo(x + h * 0.42, y + h * 0.38);
    g.lineTo(x - h * 0.42, y + h * 0.38);
    g.fill();
  }

  // How wide each kind of place is drawn
  const WIDE = { ruins: 17, camp: 17, village: 23, town: 30, city: 39 };
  const pics = new Map();
  // o: tier, style, color (its people's), walled (0 none, 1 stakes, 2 stone), steppe, nomad, snow 0..1, night
  // returns { c, w, h, ax, ay }: the picture, its size, and where in it the place's own spot is
  function place(o, dpr) {
    const snow = Math.round((o.snow || 0) * 2) / 2, k = [o.tier, o.style, o.color, o.walled, o.steppe ? 1 : 0, snow, o.night ? 1 : 0, dpr].join('|');
    let e = pics.get(k);
    if (e) return e;
    if (pics.size > 160) pics.clear();
    const w = WIDE[o.tier] || WIDE.village, W = w + 10, H = w + 16, c = document.createElement('canvas');
    c.width = Math.ceil(W * dpr);
    c.height = Math.ceil(H * dpr);
    const g = c.getContext('2d'), x = W / 2, y = H - w * 0.3 - 4, L = LOOK[o.style] || LOOK.mud, lit = o.night;
    g.scale(dpr, dpr);
    // it stands on a round of ground in its people's colour, so whose it is reads before anything else
    const dead = o.tier === 'ruins', rx = w * 0.5 + 2, ry = w * 0.27 + 1.5;
    g.fillStyle = 'rgba(10,8,5,0.4)';
    g.beginPath();
    g.ellipse(x + 1, y + 2, rx + 1.5, ry + 1.5, 0, 0, TAU);
    g.fill();
    if (!dead) {
      g.fillStyle = shade(o.color, -0.55);
      g.beginPath();
      g.ellipse(x, y + 1.4, rx, ry, 0, 0, TAU);
      g.fill();
      const gr = g.createLinearGradient(0, y - ry, 0, y + ry);
      gr.addColorStop(0, shade(o.color, -0.12));
      gr.addColorStop(1, shade(o.color, 0.12));
      g.fillStyle = gr;
      g.strokeStyle = INK;
      g.lineWidth = 0.9;
      g.beginPath();
      g.ellipse(x, y, rx, ry, 0, 0, TAU);
      g.fill();
      g.stroke();
    }
    const home = L.tent ? tent : house;
    if (dead) {
      // broken walls in the grass
      g.fillStyle = '#6f6a58';
      g.beginPath();
      g.ellipse(x, y, rx * 0.95, ry * 0.9, 0, 0, TAU);
      g.fill();
      g.strokeStyle = INK;
      g.lineWidth = 0.9;
      for (const [dx, dy, ww, hh] of [[-5.5, -0.5, 4, 7], [-0.5, -1.5, 3, 4], [3, 1, 4, 5.5]]) {
        g.fillStyle = '#a39d8e';
        g.beginPath();
        g.moveTo(x + dx, y + dy);
        g.lineTo(x + dx, y + dy - hh);
        g.lineTo(x + dx + ww * 0.45, y + dy - hh * 0.7);
        g.lineTo(x + dx + ww, y + dy - hh * 0.85);
        g.lineTo(x + dx + ww, y + dy);
        g.closePath();
        g.fill();
        g.stroke();
      }
    } else if (o.steppe) {
      yurt(g, x + 3.5, y - 2, 9, snow, lit);
      yurt(g, x - 3, y + 1.5, 10.5, snow, lit);
    } else if (o.tier === 'camp') {
      tent(g, x + 3.6, y - 1, 8.5, LOOK.hide, snow, lit);
      tent(g, x - 3, y + 1.6, 10, LOOK.hide, snow, lit);
    } else if (o.tier === 'village') {
      home(g, x + 1, y - 2.6, 9, L, snow, lit);
      home(g, x - 3.4, y + 1.6, 9.5, L, snow, lit);
      home(g, x + 6, y + 2.6, 9, L, snow, lit);
    } else if (o.tier === 'town') {
      tower(g, x + 1.5, y - 4, 5, 11, L.wall, mix(shade(L.roof, -0.2), '#eef3f8', snow * 0.8), lit);
      home(g, x - 5.5, y - 2.6, 9.5, L, snow, lit);
      home(g, x + 9, y - 1.6, 9, L, snow, lit);
      home(g, x + 1, y + 1.4, 10, L, snow, lit);
      home(g, x - 7, y + 3, 9.5, L, snow, lit);
      home(g, x + 8.5, y + 4, 9.5, L, snow, lit);
      if (o.walled) wall(g, x, y + 5.4, w * 0.92, o.walled > 1, lit);
    } else {
      const top = mix(shade(L.roof, -0.25), '#eef3f8', snow * 0.8);
      tower(g, x + 9, y - 5, 5, 12, L.wall, top, lit);
      // the keep, with the people's colours over it
      tower(g, x, y - 3, 9, 16, shade(L.wall, -0.05), null, lit);
      home(g, x - 10, y - 3, 10, L, snow, lit);
      home(g, x + 15, y - 1, 9.5, L, snow, lit);
      home(g, x + 5.5, y + 1.6, 10.5, L, snow, lit);
      home(g, x - 3.6, y + 2.4, 10.5, L, snow, lit);
      home(g, x - 12.5, y + 3, 9.5, L, snow, lit);
      home(g, x + 13, y + 4.4, 9.5, L, snow, lit);
      if (o.walled) {
        wall(g, x, y + 7.6, w * 0.9, o.walled > 1, lit);
        const wc = o.walled > 1 ? '#c9c3b4' : '#8e6b42';
        for (const sd of [-1, 1]) tower(g, x + sd * w * 0.44, y + 6, 4.5, 9, wc, null, false);
      }
      g.strokeStyle = INK;
      g.lineWidth = 1.1;
      g.beginPath();
      g.moveTo(x, y - 20);
      g.lineTo(x, y - 30);
      g.stroke();
      g.fillStyle = o.color;
      g.lineWidth = 0.8;
      g.beginPath();
      g.moveTo(x, y - 30);
      g.lineTo(x + 9, y - 27.6);
      g.lineTo(x, y - 25);
      g.closePath();
      g.fill();
      g.stroke();
    }
    e = { c, w: W, h: H, ax: x, ay: y, half: rx, up: o.tier === 'city' ? 30 : o.tier === 'town' ? 22 : o.tier === 'village' ? 13 : 12, down: ry + 2 };
    pics.set(k, e);
    return e;
  }

  // a people's shield: its colour, its second colour as a simple device, a gold edge for a rich place
  function shield(g, x, y, size, arms, rich) {
    const w = size * 0.42, h = size * 0.5;
    const edge = () => {
      g.beginPath();
      g.moveTo(x - w, y - h);
      g.lineTo(x + w, y - h);
      g.lineTo(x + w, y);
      g.quadraticCurveTo(x + w * 0.8, y + h * 0.75, x, y + h * 1.12);
      g.quadraticCurveTo(x - w * 0.8, y + h * 0.75, x - w, y);
      g.closePath();
    };
    g.save();
    edge();
    g.strokeStyle = 'rgba(18,13,8,0.9)';
    g.lineWidth = rich ? 4.4 : 3;
    g.lineJoin = 'round';
    g.stroke();
    if (rich) {
      g.strokeStyle = '#ffd766';
      g.lineWidth = 2.4;
      g.stroke();
    }
    g.fillStyle = arms.main;
    g.fill();
    g.clip();
    g.fillStyle = arms.second;
    const d = arms.device;
    if (d === 0) {
      g.fillRect(x - w * 0.18, y - h, w * 0.36, h * 2.2);
      g.fillRect(x - w, y - h * 0.4, w * 2, h * 0.34);
    } else if (d === 1) {
      g.beginPath();
      g.moveTo(x - w, y - h);
      g.lineTo(x - w * 0.4, y - h);
      g.lineTo(x + w, y + h * 0.5);
      g.lineTo(x + w, y + h);
      g.closePath();
      g.fill();
    } else if (d === 2) g.fillRect(x - w, y - h * 0.3, w * 2, h * 0.5);
    else if (d === 3) {
      g.beginPath();
      g.arc(x, y - h * 0.08, w * 0.5, 0, TAU);
      g.fill();
    } else if (d === 4) g.fillRect(x - w, y - h, w * 2, h * 0.55);
    else {
      g.beginPath();
      g.moveTo(x, y - h * 0.45);
      g.lineTo(x + w, y + h * 0.35);
      g.lineTo(x + w, y + h * 0.8);
      g.lineTo(x, y + h * 0.05);
      g.lineTo(x - w, y + h * 0.8);
      g.lineTo(x - w, y + h * 0.35);
      g.closePath();
      g.fill();
    }
    g.restore();
  }

  // ---------- the borders ----------
  // Whose each piece of land is, traced as smooth lines. live: [{ x, y, r, clan }]; wob(x, y) is how the lie of the
  // land stretches a reach there; atWar(a, b) and open(x, y) (out on wide water) tell what kind of line to draw.
  // Every people's line runs just inside its own land, so two neighbours' colours lie side by side.
  const Q = 2, PAST = 2.5, INSET = 0.35; // samples a tile, how far beyond a reach to measure (tiles), how far inside the line runs
  // wobs: how the reach stretches at each sample, kept by the caller from one tracing to the next (NaN: not yet known)
  const samples = (W, H) => new Float32Array((W * Q + 1) * (H * Q + 1)).fill(NaN);
  function borders(W, H, live, wob, wobs, atWar, open) {
    const w = W * Q + 1, h = H * Q + 1, n = w * h;
    // the two peoples that hold each spot most deeply
    const c1 = new Int16Array(n), c2 = new Int16Array(n), d1 = new Float32Array(n).fill(-PAST), d2 = new Float32Array(n).fill(-PAST);
    for (const st of live) {
      const R = st.r * 1.18 + PAST, x0 = Math.max(0, Math.floor((st.x - R) * Q)), x1 = Math.min(w - 1, Math.ceil((st.x + R) * Q));
      const y0 = Math.max(0, Math.floor((st.y - R) * Q)), y1 = Math.min(h - 1, Math.ceil((st.y + R) * Q));
      for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
        const i = py * w + px, fx = px / Q, fy = py / Q;
        const away = Math.sqrt((fx - st.x) * (fx - st.x) + (fy - st.y) * (fy - st.y));
        if (away > R) continue;
        if (wobs[i] !== wobs[i]) wobs[i] = wob(fx, fy);
        const d = st.r * wobs[i] - away, c = st.clan;
        if (d <= -PAST) continue;
        if (c === c1[i]) {
          if (d > d1[i]) d1[i] = d;
        } else if (d > d1[i]) {
          c2[i] = c1[i];
          d2[i] = d1[i];
          c1[i] = c;
          d1[i] = d;
        } else if (d > d2[i]) {
          c2[i] = c;
          d2[i] = d;
        }
      }
    }
    // how deep inside clan c's own land a spot is (below nought: outside it)
    const inside = (i, c) => (c1[i] === c ? d1[i] - Math.max(0, d2[i]) : c2[i] === c ? d2[i] - Math.max(0, d1[i]) : -PAST);
    const lines = new Map(); // clan -> pieces [x0, y0, x1, y1, kind]
    const cut = (a, b) => a / (a - b);
    for (let py = 0; py < h - 1; py++) for (let px = 0; px < w - 1; px++) {
      const i = py * w + px, a = c1[i];
      // most squares lie wholly inside one land or wholly in the wild: nothing to trace
      if (a === c1[i + 1] && a === c1[i + w] && a === c1[i + w + 1]) {
        if (!a) continue;
        const s0 = inside(i, a) - INSET > 0;
        if (s0 === inside(i + 1, a) - INSET > 0 && s0 === inside(i + w, a) - INSET > 0 && s0 === inside(i + w + 1, a) - INSET > 0) continue;
      }
      const near = [];
      for (const j of [i, i + 1, i + w + 1, i + w]) for (const c of [c1[j], c2[j]]) if (c && !near.includes(c)) near.push(c);
      for (const c of near) {
        const v0 = inside(i, c) - INSET, v1 = inside(i + 1, c) - INSET, v2 = inside(i + w + 1, c) - INSET, v3 = inside(i + w, c) - INSET;
        const code = (v0 > 0 ? 1 : 0) | (v1 > 0 ? 2 : 0) | (v2 > 0 ? 4 : 0) | (v3 > 0 ? 8 : 0);
        if (code === 0 || code === 15) continue;
        const e = [];
        if ((v0 > 0) !== (v1 > 0)) e.push([px + cut(v0, v1), py]);
        if ((v1 > 0) !== (v2 > 0)) e.push([px + 1, py + cut(v1, v2)]);
        if ((v2 > 0) !== (v3 > 0)) e.push([px + 1 - cut(v2, v3), py + 1]);
        if ((v3 > 0) !== (v0 > 0)) e.push([px, py + 1 - cut(v3, v0)]);
        for (let k = 0; k + 1 < e.length; k += 2) {
          const mx = (e[k][0] + e[k + 1][0]) / 2 / Q, my = (e[k][1] + e[k + 1][1]) / 2 / Q;
          if (open(mx, my)) continue; // nobody draws a line on the sea
          let other = 0;
          for (const j of [i, i + 1, i + w + 1, i + w]) for (const [q, d] of [[c1[j], d1[j]], [c2[j], d2[j]]]) if (q && q !== c && d > -0.3) other = q;
          const kind = other ? (atWar(c, other) ? 2 : 1) : 0;
          if (!lines.has(c)) lines.set(c, []);
          lines.get(c).push([e[k][0] / Q, e[k][1] / Q, e[k + 1][0] / Q, e[k + 1][1] / Q, kind]);
        }
      }
    }
    const out = [];
    for (const [clan, segs] of lines) out.push({ clan, paths: chains(segs) });
    const owner = (x, y) => {
      const i = Math.round(y * Q) * w + Math.round(x * Q);
      return x >= 0 && y >= 0 && x <= W && y <= H && d1[i] > 0 ? c1[i] : 0;
    };
    return { lines: out, owner, w, h, Q, c1, depth: (i) => d1[i] - Math.max(0, d2[i]) };
  }
  // short pieces joined end to end into long lines, one path for each kind (0 the wild, 1 a neighbour, 2 an enemy)
  function chains(segs) {
    const key = (x, y) => Math.round(x * 512) * 1048576 + Math.round(y * 512), paths = [null, null, null];
    for (let kind = 0; kind < 3; kind++) {
      const mine = segs.filter((s) => s[4] === kind), ends = new Map(), used = new Uint8Array(mine.length);
      if (!mine.length) continue;
      mine.forEach((s, k) => {
        for (const q of [key(s[0], s[1]), key(s[2], s[3])]) {
          if (ends.has(q)) ends.get(q).push(k);
          else ends.set(q, [k]);
        }
      });
      const go = (x, y) => {
        const pts = [];
        for (;;) {
          const k = (ends.get(key(x, y)) || []).find((q) => !used[q]);
          if (k === undefined) return pts;
          used[k] = 1;
          const s = mine[k];
          [x, y] = key(s[0], s[1]) === key(x, y) ? [s[2], s[3]] : [s[0], s[1]];
          pts.push([x, y]);
        }
      };
      const p = new Path2D();
      mine.forEach((s, k) => {
        if (used[k]) return;
        used[k] = 1;
        const line = [...go(s[0], s[1]).reverse(), [s[0], s[1]], [s[2], s[3]], ...go(s[2], s[3])];
        if (line.length < 5) return; // crumbs
        p.moveTo(line[0][0], line[0][1]);
        for (let q = 1; q < line.length - 1; q++) p.quadraticCurveTo(line[q][0], line[q][1], (line[q][0] + line[q + 1][0]) / 2, (line[q][1] + line[q + 1][1]) / 2);
        p.lineTo(line[line.length - 1][0], line[line.length - 1][1]);
      });
      paths[kind] = p;
    }
    return paths;
  }

  // ---------- names ----------
  // Writing on the map: dark edges round pale letters, readable over snow, woods and water alike
  function write(g, txt, x, y, color, edge = 3) {
    g.lineJoin = 'round';
    g.lineWidth = edge;
    g.strokeStyle = 'rgba(20,15,10,0.78)';
    g.strokeText(txt, x, y);
    g.fillStyle = color;
    g.fillText(txt, x, y);
  }
  // Letters set out one by one along a gentle arc: centre x, y, slope ang, bend (radians from end to end)
  function writeArc(g, txt, x, y, ang, bend, gap, color, edge) {
    const wide = [...txt].map((c) => g.measureText(c).width + gap), total = wide.reduce((a, b) => a + b, 0) - gap;
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    for (const pass of [0, 1]) {
      let at = -total / 2;
      [...txt].forEach((c, k) => {
        const m = at + (wide[k] - gap) / 2, u = m / total;
        at += wide[k];
        g.save();
        g.translate(m, bend * total * (u * u - 1 / 12));
        g.rotate(Math.atan(2 * bend * u));
        if (pass) {
          g.fillStyle = color;
          g.fillText(c, 0, 0);
        } else {
          g.lineWidth = edge;
          g.strokeStyle = 'rgba(20,15,10,0.6)';
          g.strokeText(c, 0, 0);
        }
        g.restore();
      });
    }
    g.restore();
  }
  // The same, painted once and kept as a picture: a name is dozens of strokes, and stays the same for minutes
  const arcs = new Map();
  function stampArc(g, txt, x, y, ang, bend, gap, color, edge, wide, size, dpr) {
    const key = [txt, g.font, ang.toFixed(3), color, dpr].join('|');
    let e = arcs.get(key);
    if (!e) {
      if (arcs.size > 60) arcs.clear();
      const w = Math.abs(Math.cos(ang)) * wide + size * 3, h = Math.abs(Math.sin(ang)) * wide + bend * wide + size * 3, c = document.createElement('canvas');
      c.width = Math.ceil(w * dpr);
      c.height = Math.ceil(h * dpr);
      const q = c.getContext('2d');
      q.scale(dpr, dpr);
      q.font = g.font;
      writeArc(q, txt, w / 2, h / 2, ang, bend, gap, color, edge);
      arcs.set(key, (e = { c, w: c.width / dpr, h: c.height / dpr, ax: w / 2, ay: h / 2 }));
    }
    // on whole pixels, or the letters blur
    g.drawImage(e.c, Math.round((x - e.ax) * dpr) / dpr, Math.round((y - e.ay) * dpr) / dpr, e.w, e.h);
  }
  function arcWide(g, txt, gap) {
    let t = -gap;
    for (const c of txt) t += g.measureText(c).width + gap;
    return t;
  }

  // Room on the map: boxes [x0, y0, x1, y1] already taken, and what stood where last time, so that names keep
  // their side of a place from one frame to the next instead of hopping about
  function room() {
    let taken = [];
    const last = new Map();
    const free = (b) => !taken.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
    return {
      start(boxes) {
        taken = boxes;
      },
      take: (b) => taken.push(b),
      free,
      // the first of the spots (each [box, ...]) that is free; remembered under id
      find(id, spots) {
        const was = last.get(id);
        for (const k of was === undefined ? spots.keys() : [was, ...spots.keys()]) {
          if (!spots[k] || !free(spots[k][0])) continue;
          last.set(id, k);
          taken.push(spots[k][0]);
          return spots[k];
        }
        last.delete(id);
        return null;
      },
    };
  }

  return { place, shield, borders, samples, write, stampArc, arcWide, room, WIDE };
})();
