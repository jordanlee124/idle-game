// The public buildings seen from above: well, shrine, temple, market, school, guildhall, monastery,
// university, cathedral and prophet's tomb. tribe-map.js paints each once into a cached picture and hands
// over its brushes (the kit: roof faces, stone courses and so on), so nothing here costs time per frame.
// Everything is measured in tiles from the building's middle, with the light from the upper left.
const CivicArt = (() => {
  const TAU = Math.PI * 2;
  const STONE = '#c8c2b2', SHADE = 'rgba(0,0,0,0.22)', EDGE = 'rgba(0,0,0,0.26)';
  let K = null, g = null, s = 1, id = 0, fine = false;

  // ---- brushes, in tiles ----
  const R = (x, y, w, hh, c) => {
    g.fillStyle = c;
    g.fillRect(x * s, y * s, w * s, hh * s);
  };
  const C = (x, y, r, c) => {
    g.fillStyle = c;
    g.beginPath();
    g.arc(x * s, y * s, r * s, 0, TAU);
    g.fill();
  };
  const E = (x, y, rx, ry, a, c) => {
    g.fillStyle = c;
    g.beginPath();
    g.ellipse(x * s, y * s, rx * s, ry * s, a, 0, TAU);
    g.fill();
  };
  function path(P, open) {
    g.beginPath();
    for (const [x, y] of P) g.lineTo(x * s, y * s);
    if (!open) g.closePath();
  }
  function P(pts, c) {
    g.fillStyle = c;
    path(pts);
    g.fill();
  }
  function L(pts, c, w, open = true) {
    g.strokeStyle = c;
    g.lineWidth = Math.max(0.7, w * s);
    path(pts, open);
    g.stroke();
  }
  const rnd = (k) => K.h(id, k);
  // a colour under the season's snow; lift makes the lit side brighter than the shaded one
  const sn = (c, lift = 0) => K.snowy(c, lift);
  // the ground worn bare round a place where people gather, fading into the grass
  function worn(rx, ry, col, a) {
    g.save();
    g.scale(1, ry / rx);
    const q = g.createRadialGradient(0, 0, rx * s * 0.45, 0, 0, rx * s);
    q.addColorStop(0, `rgba(${col},${a * (1 - K.snow * 0.6)})`);
    q.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = q;
    g.beginPath();
    g.arc(0, 0, rx * s, 0, TAU);
    g.fill();
    g.restore();
  }
  // a wall or a platform seen from above: its top, lit along the north and west, dark along the south and east
  function block(x, y, w, hh, c, e = 0.04, courses = 0) {
    R(x, y, w, hh, c);
    if (fine && courses) K.stoneCourses(x * s, y * s, w * s, hh * s, s * courses, id + Math.round(x * 10), 0.7);
    R(x, y, w, e, 'rgba(255,255,255,0.28)');
    R(x, y, e, hh, 'rgba(255,255,255,0.18)');
    R(x, y + hh - e, w, e, 'rgba(0,0,0,0.24)');
    R(x + w - e, y, e, hh, 'rgba(0,0,0,0.18)');
  }
  // a roof with a gable at each end; along: 'x' the ridge runs across the screen, 'y' up and down it
  function gable(x, y, w, hh, along, c1, c2, mat, k = 0) {
    const x1 = x + w, y1 = y + hh, mx = x + w / 2, my = y + hh / 2;
    const F = along === 'x'
      ? [[[[x, y], [x1, y], [x1, my], [x, my]], 0], [[[x, my], [x1, my], [x1, y1], [x, y1]], 2]]
      : [[[[x, y], [mx, y], [mx, y1], [x, y1]], 3], [[[mx, y], [x1, y], [x1, y1], [mx, y1]], 1]];
    F.forEach(([Q, fall], i) => {
      P(Q, i ? sn(c2, -26) : sn(c1, 6));
      if (fine) K.roofFace(Q.map(([a, b]) => [a * s, b * s]), fall, mat, id + k + fall, s, K.matFade());
    });
    L([[x, y], [x1, y], [x1, y1], [x, y1]], 'rgba(0,0,0,0.3)', 0.025, false);
    const A = along === 'x' ? [x, my, x1, my] : [mx, y, mx, y1];
    if (fine) K.ridgeCap([A.map((v) => v * s)], mat, s, K.matFade());
    else L([[A[0], A[1]], [A[2], A[3]]], 'rgba(0,0,0,0.3)', 0.04);
  }
  // a roof sloping one way only, leaning on the wall behind it; fall as in roofFace
  function lean(x, y, w, hh, fall, c, mat, k = 0) {
    const Q = [[x, y], [x + w, y], [x + w, y + hh], [x, y + hh]];
    P(Q, sn(c, fall === 0 || fall === 3 ? 6 : -22));
    if (fine) K.roofFace(Q.map(([a, b]) => [a * s, b * s]), fall, mat, id + k, s, K.matFade());
    L(Q, 'rgba(0,0,0,0.28)', 0.02, false);
  }
  // a pointed roof with n sides (a spire, a turret), each side lit by the way it faces
  function spire(x, y, r, n, c1, turn = 0) {
    for (let k = 0; k < n; k++) {
      const a = turn + (k / n) * TAU, b = turn + ((k + 1) / n) * TAU, m = (a + b) / 2;
      const lit = -(Math.cos(m) + Math.sin(m)) / Math.SQRT2; // 1 facing the light, -1 away
      const Q = [[x, y], [x + Math.cos(a) * r, y + Math.sin(a) * r], [x + Math.cos(b) * r, y + Math.sin(b) * r]];
      P(Q, sn(c1, lit > 0 ? 6 : -18));
      P(Q, lit > 0 ? `rgba(255,255,255,${0.22 * lit})` : `rgba(0,0,0,${-0.34 * lit})`);
    }
  }
  const gilt = (x, y, r) => {
    C(x + r * 0.3, y + r * 0.35, r, SHADE);
    C(x, y, r, '#d8a84a');
    C(x - r * 0.25, y - r * 0.25, r * 0.4, 'rgba(255,244,200,0.85)');
  };
  // a column from above: its base, shaft and a touch of light
  function column(x, y, r) {
    C(x + r * 0.4, y + r * 0.5, r * 1.1, SHADE);
    R(x - r * 1.15, y - r * 1.15, r * 2.3, r * 2.3, '#cfc8b6');
    C(x, y, r, '#efe9da');
    if (fine) C(x - r * 0.25, y - r * 0.25, r * 0.45, '#fffbef');
  }
  function steps(x, y, w, n, d, c = '#d2ccbc') {
    for (let k = 0; k < n; k++) {
      R(x, y + k * d, w, d, sn(c, -6 * k));
      R(x, y + (k + 1) * d - d * 0.3, w, d * 0.3, 'rgba(0,0,0,0.2)');
    }
  }
  // a small tree in a court
  function tree(x, y, r, c = '#5f8a3e') {
    C(x + r * 0.35, y + r * 0.45, r, SHADE);
    C(x, y, r, sn(c, 0));
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + rnd(800 + k);
      C(x + Math.cos(a) * r * 0.62 - r * 0.1, y + Math.sin(a) * r * 0.62 - r * 0.1, r * 0.42, k % 2 ? 'rgba(255,255,210,0.14)' : 'rgba(10,30,0,0.12)');
    }
    C(x - r * 0.3, y - r * 0.32, r * 0.4, 'rgba(255,255,200,0.2)');
  }
  // paving: flat stones of uneven size, some missing at the edge
  function paving(x, y, w, hh, c, size, seed, ragged) {
    const ny = Math.round(hh / size);
    for (let j = 0; j < ny; j++) {
      let u = x + (j % 2 ? 0 : -size * 0.4), k = 0;
      while (u < x + w) {
        const q = K.h(seed, j * 40 + k++), ww = size * (0.8 + q * 0.9);
        const a = Math.max(x, u), b = Math.min(x + w, u + ww);
        const rim = j === 0 || j === ny - 1 || a === x || b === x + w;
        if (b - a > size * 0.15 && !(ragged && rim && q < 0.45)) {
          R(a, y + j * size, b - a - 0.015, size - 0.015, c);
          const v = K.h(seed + 3, j * 40 + k);
          if (fine) R(a, y + j * size, b - a - 0.015, size - 0.015, v < 0.5 ? `rgba(0,0,0,${v * 0.24})` : `rgba(255,255,255,${(v - 0.5) * 0.3})`);
        }
        u += ww;
      }
    }
  }

  // where a market's stalls stand (x, y, and which way they face in quarter turns), and the place left empty
  const SPOTS = [[-0.68, -0.58, 0], [0.02, -0.64, 0], [0.7, -0.56, 0], [0.76, 0.12, 1], [0.6, 0.72, 2], [-0.12, 0.74, 2], [-0.76, 0.18, 3]];
  const emptySpot = (i) => 3 + Math.floor(K.h(i, 302) * 4);

  // ---- the buildings ----
  const ART = {
    well() { // a stone kerb round dark water, a windlass over it, a bucket on the rim and a trough
      worn(0.72, 0.64, '104,88,62', 0.75);
      C(0.1, 0.12, 0.47, 'rgba(0,0,0,0.25)');
      const n = 11, wood = K.style === 'hide';
      if (wood) { // the first wells were lined with logs
        block(-0.42, -0.42, 0.84, 0.84, sn('#7a5a38', 0), 0.03);
        for (const q of [-0.42, 0.3]) {
          R(-0.5, q, 1, 0.12, sn('#8e6c44', 4));
          R(q, -0.5, 0.12, 1, sn('#84623c', 0));
        }
      } else for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU, b = ((k + 0.92) / n) * TAU, m = (a + b) / 2, ro = 0.45 + rnd(700 + k) * 0.05;
        P([[Math.cos(a) * 0.29, Math.sin(a) * 0.29], [Math.cos(a) * ro, Math.sin(a) * ro], [Math.cos(m) * (ro + 0.02), Math.sin(m) * (ro + 0.02)], [Math.cos(b) * ro, Math.sin(b) * ro], [Math.cos(b) * 0.29, Math.sin(b) * 0.29]], sn(['#a39e92', '#918c80', '#b0ab9e'][Math.floor(rnd(720 + k) * 3)], 0));
      }
      C(0, 0, 0.3, '#17222c');
      C(0.02, 0.03, 0.24, '#28485c');
      E(-0.07, -0.08, 0.1, 0.05, -0.7, 'rgba(190,220,240,0.55)');
      // posts, the windlass with its rope, and the crank
      R(-0.56, 0.03, 1.12, 0.05, SHADE);
      R(-0.56, -0.05, 1.12, 0.1, '#6e5236');
      R(-0.56, -0.05, 1.12, 0.03, 'rgba(255,230,190,0.3)');
      for (const x of [-0.6, 0.5]) block(x, -0.09, 0.1, 0.18, '#58402a', 0.02);
      R(-0.09, -0.065, 0.18, 0.13, '#b99a68');
      if (fine) for (let k = 0; k < 4; k++) R(-0.08 + k * 0.045, -0.065, 0.012, 0.13, 'rgba(70,46,18,0.6)');
      L([[0.62, 0], [0.62, 0.16]], '#4a3420', 0.04);
      C(0.33, 0.33, 0.12, SHADE); // the bucket
      C(0.3, 0.3, 0.115, '#8a6a40');
      C(0.3, 0.3, 0.08, '#3a5a6c');
      block(-0.62, 0.36, 0.44, 0.2, sn('#8f8a7e', 0), 0.03); // the trough for the beasts
      R(-0.58, 0.4, 0.36, 0.12, K.snow > 0.5 ? '#c6d8e4' : '#3f6478');
    },

    shrine() { // a ring of rough standing stones round a flat altar with offerings on it
      worn(0.98, 0.98, '120,104,74', 0.7);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU - 0.3 + rnd(40 + k) * 0.22, x = Math.cos(a) * 0.72, y = Math.sin(a) * 0.72;
        const w = 0.13 + rnd(50 + k) * 0.05, t = a + (rnd(60 + k) - 0.5) * 0.6, c = Math.cos(t), q = Math.sin(t), rise = 0.08 + rnd(70 + k) * 0.05;
        const Q = [[-0.8, -0.6], [-0.2, -0.85], [0.7, -0.55], [0.85, 0.3], [0.2, 0.75], [-0.75, 0.5]].map(([u, v], j) => {
          const f = 0.85 + K.h(id + k, 80 + j) * 0.3, uu = u * w * 0.75 * f, vv = v * w * 1.2 * f;
          return [x + uu * c - vv * q, y + uu * q + vv * c];
        });
        P(Q.map(([u, v]) => [u + 0.07, v + 0.1]), SHADE);
        P(Q.map(([u, v]) => [u + 0.01, v + rise * 0.5]), '#77736a'); // its side
        P(Q.map(([u, v]) => [u, v - rise * 0.4]), sn(['#b4afa2', '#a5a094', '#bfbaad'][k % 3], 4));
        if (fine) {
          L([[Q[5][0], Q[5][1] - rise * 0.4], [Q[0][0], Q[0][1] - rise * 0.4], [Q[1][0], Q[1][1] - rise * 0.4]], 'rgba(255,255,255,0.4)', 0.015);
          if (rnd(90 + k) < 0.5) C(x + 0.02, y, 0.035, 'rgba(110,130,70,0.45)'); // lichen
        }
      }
      P([[-0.24, -0.12], [0.2, -0.17], [0.3, 0.1], [-0.18, 0.19]].map(([u, v]) => [u + 0.05, v + 0.07]), SHADE);
      P([[-0.26, -0.12], [0.2, -0.17], [0.28, 0.12], [-0.2, 0.18]], '#77736a');
      P([[-0.26, -0.15], [0.2, -0.2], [0.28, 0.07], [-0.2, 0.13]], sn('#b0ab9e', 0));
      C(0, -0.03, 0.075, '#8a4a2e'); // a bowl, and what was left beside it
      C(0, -0.03, 0.05, '#2a1810');
      for (let k = 0; k < 5; k++) C(-0.16 + rnd(100 + k) * 0.36, 0.2 + rnd(110 + k) * 0.12, 0.028, ['#c8463a', '#e0c060', '#e8dcc0', '#8a5aa0', '#d88a3a'][k]);
    },

    temple() {
      if (K.style === 'mud') return ziggurat();
      if (K.style === 'hide') return staveTemple();
      // stone: three steps, columns all round, a tiled roof over the god's house, an altar before it
      [['#b9b3a3', 1.1], ['#c8c2b2', 1.02], ['#d8d2c2', 0.94]].forEach(([c, r]) => block(-r, -r, r * 2, r * 2, sn(c, 0), 0.035));
      if (fine) K.stoneCourses(-0.9 * s, -0.9 * s, 1.8 * s, 1.8 * s, s * 1.4, id, 0.5);
      steps(-0.34, 0.86, 0.68, 4, 0.06);
      for (let k = 0; k < 7; k++) for (const x of [-0.8, 0.8]) column(x, -0.8 + k * 0.265, 0.062);
      for (let k = 1; k < 6; k++) column(-0.8 + (k * 1.6) / 6, 0.79, 0.062);
      R(-0.66, -0.76, 1.4, 1.48, SHADE);
      R(-0.72, -0.84, 1.44, 1.5, '#ece6d6'); // the marble gutter round the tiles
      gable(-0.68, -0.8, 1.36, 1.42, 'y', '#b8603e', '#8a4029', 'tile');
      // the painted gable over the front, and gilt at the roof's points
      P([[-0.72, 0.66], [0, 0.6], [0.72, 0.66], [0.72, 0.72], [-0.72, 0.72]], '#f4efe2');
      R(-0.6, 0.665, 1.2, 0.03, '#3a62a0');
      for (const [x, y, r] of [[0, 0.62, 0.075], [-0.7, 0.68, 0.05], [0.7, 0.68, 0.05], [0, -0.82, 0.06]]) gilt(x, y, r);
    },

    market() { // stalls round an open middle, each selling something else, no two markets laid out alike
      const paved = K.style === 'stone';
      worn(1.22, 1.12, '134,112,78', 0.85);
      if (paved) paving(-1.02, -0.92, 2.04, 1.84, sn('#a8a08e', 0), 0.17, id, true);
      else if (fine) for (let k = 0; k < 26; k++) { // straw trodden into the dirt
        const x = (rnd(200 + k) - 0.5) * 1.9, y = (rnd(230 + k) - 0.5) * 1.7, a = rnd(260 + k) * TAU;
        L([[x, y], [x + Math.cos(a) * 0.08, y + Math.sin(a) * 0.08]], 'rgba(226,200,130,0.6)', 0.014);
      }
      const DYE = [['#b5473a', '#e9dcc0'], ['#3f6a94', '#e6dcc6'], ['#cf9f3a', '#f0e6cc'], ['#5c7f4a', '#e9e0c4'], ['#d9ccaa', '#c2b28c'], ['#8a5568', '#e8d8c4']];
      const first = Math.floor(rnd(301) * 6), gap = emptySpot(id);
      SPOTS.forEach(([x, y, face], k) => {
        if (k === gap) return;
        g.save();
        g.translate((x + (rnd(310 + k) - 0.5) * 0.08) * s, (y + (rnd(320 + k) - 0.5) * 0.06) * s);
        g.rotate((face * Math.PI) / 2 + (rnd(330 + k) - 0.5) * 0.2);
        stall(DYE[(first + k * 5) % 6], (first + k) % 6, k);
        g.restore();
      });
      if (paved) { // a market cross on its steps
        for (const [r, c] of [[0.2, '#b0a998'], [0.14, '#c4bdac'], [0.08, '#d8d2c2']]) block(-r, -r, r * 2, r * 2, sn(c, 0), 0.02);
        gilt(0, 0, 0.04);
      } else { // a beam scale on a post, and sacks waiting to be weighed
        L([[-0.2, 0.05], [0.24, 0.0]], SHADE, 0.04);
        L([[-0.22, 0.0], [0.22, -0.05]], '#5a4028', 0.04);
        for (const x of [-0.22, 0.22]) C(x, -x * 0.12, 0.065, '#a8843c');
        C(0, -0.025, 0.04, '#3a2818');
      }
      for (let k = 0; k < 4; k++) sack(-0.3 + rnd(340 + k) * 0.22, 0.24 + rnd(350 + k) * 0.2, 0.065);
      // a handcart, and casks in the empty place
      const [ex, ey] = SPOTS[gap];
      cart(ex * 0.92, ey * 0.92, rnd(360) * 3);
      for (let k = 0; k < 3; k++) cask(0.32 + (k % 2) * 0.13, 0.22 + (k >> 1) * 0.13, 0.062);
    },

    school() { // four ranges under tiles round a paved court with a tree, benches and a sundial
      const w = 2;
      R(-1, -1, w, w, '#c9b48c');
      K.courtRoof(0, 0, w * s, w * 0.56 * s, '#b06444', '#86432e', 'tile', id, s);
      R(-0.56, -0.56, 1.12, 1.12, sn('#c2b596', 0));
      if (fine) paving(-0.56, -0.56, 1.12, 1.12, sn('#c8bb9c', 0), 0.14, id, false);
      R(-0.56, -0.56, 1.12, 0.12, EDGE); // the eaves' shade, and the posts of the walk under them
      R(-0.56, -0.56, 0.1, 1.12, EDGE);
      for (let k = 0; k <= 5; k++) for (const q of [-0.5, 0.5]) {
        C(-0.5 + k * 0.2, q, 0.03, '#eae0c8');
        C(q, -0.5 + k * 0.2, 0.03, '#eae0c8');
      }
      tree(-0.14, -0.12, 0.23);
      for (let k = 0; k < 3; k++) { // the pupils' benches, in rows before the master's seat
        R(0.18 + 0.02, -0.18 + k * 0.17 + 0.025, 0.24, 0.05, SHADE);
        R(0.18, -0.18 + k * 0.17, 0.24, 0.05, sn('#7a5836', 0));
      }
      C(-0.22, 0.32, 0.09, '#a8a294');
      C(-0.22, 0.32, 0.065, sn('#d8d2c2', 0));
      L([[-0.22, 0.32], [-0.18, 0.28]], '#4a3a24', 0.02);
      // the gate, a small gabled porch through the front range
      gable(-0.24, 0.62, 0.48, 0.42, 'y', '#bb6e4c', '#8c4832', 'tile', 3);
      R(-0.2, 1.02, 0.4, 0.05, '#e4d8bc');
      R(-0.1, 0.99, 0.2, 0.08, '#2e2014');
    },

    guildhall() { // a timber-framed hall: a steep roof with dormers and a bell turret, the guilds' banners on its front
      const w = 2.2, y0 = -0.72;
      R(-w / 2, y0, w, 1.45, '#e6dabc');
      // the framed front showing below the eaves
      const T = '#4a3420', fy = 0.44, fh = 0.29;
      R(-w / 2, fy - 0.04, w, 0.06, T);
      R(-w / 2, fy + fh - 0.04, w, 0.05, T);
      for (let k = 0; k <= 8; k++) R(-w / 2 + (k * (w - 0.06)) / 8, fy, 0.06, fh, T);
      if (fine) for (let k = 0; k < 8; k++) {
        const x = -w / 2 + 0.06 + (k * (w - 0.06)) / 8, ww = w / 8 - 0.06;
        if (k === 3 || k === 4) continue;
        if (k % 2) L([[x, fy + fh - 0.04], [x + ww, fy]], T, 0.03);
        else {
          R(x + 0.045, fy + 0.05, ww - 0.09, 0.13, '#28323c');
          R(x + 0.045, fy + 0.05, ww - 0.09, 0.03, 'rgba(200,220,240,0.5)');
          R(x + ww / 2 - 0.008, fy + 0.05, 0.016, 0.13, T);
        }
      }
      R(-0.17, fy + 0.03, 0.34, fh - 0.02, '#2c1c10');
      R(-0.012, fy + 0.03, 0.024, fh - 0.02, '#6a4a2a');
      steps(-0.22, fy + fh, 0.44, 2, 0.04, '#b0aa9c');
      gable(-w / 2 - 0.04, y0 - 0.02, w + 0.08, 1.18, 'x', '#a2553a', '#78382a', 'tile');
      for (const x of [-0.78, -0.42, 0.42, 0.78]) dormer(x, 0.16, '#a2553a', '#78382a');
      for (const x of [-0.9, 0.62]) K.chimney(x * s, -0.42 * s, 0.17 * s, true, s);
      block(-0.15, -0.29, 0.3, 0.3, '#d8cca8', 0.03); // the bell turret on the ridge
      spire(0, -0.14, 0.2, 8, '#6a7078', TAU / 16);
      gilt(0, -0.14, 0.035);
      const B = ['#b5473a', '#3f6a94', '#cf9f3a', '#5c7f4a'];
      for (let k = 0; k < 4; k++) { // one banner for each of the guilds
        const x = [-0.62, -0.29, 0.29, 0.62][k];
        R(x - 0.07 + 0.02, fy + 0.06, 0.12, 0.3, SHADE);
        P([[x - 0.06, fy + 0.02], [x + 0.06, fy + 0.02], [x + 0.06, fy + 0.3], [x, fy + 0.25], [x - 0.06, fy + 0.3]], B[(k + (id % 4)) % 4]);
        C(x, fy + 0.13, 0.026, '#f0e2b8');
      }
    },

    monastery() { // the church along the north with its bell tower, and three ranges round a cloister garden
      R(-1.2, -1.2, 2.4, 2.4, '#b8ae98');
      const c = '#9c5a3e';
      // the garth: grass, crossing paths, a well, beds of herbs in the quarters
      R(-0.68, -0.4, 1.36, 1.1, sn('#6f8f48', 0));
      R(-0.05, -0.4, 0.1, 1.1, sn('#d2c6a4', 0));
      R(-0.68, 0.1, 1.36, 0.1, sn('#d2c6a4', 0));
      C(0, 0.15, 0.16, sn('#d2c6a4', 0));
      C(0, 0.15, 0.1, '#8d8a82');
      C(0, 0.15, 0.06, '#22323e');
      for (const [x, y] of [[-0.54, -0.28], [0.16, -0.28], [-0.54, 0.3], [0.16, 0.3]]) for (let k = 0; k < 3; k++) {
        R(x, y + k * 0.1, 0.38, 0.06, sn('#5a4630', 0));
        if (K.snow < 0.5) for (let j = 0; j < 6; j++) C(x + 0.035 + j * 0.062, y + 0.03 + k * 0.1, 0.028, ['#4f7a34', '#7a8f5a', '#8a6fa8', '#6a9a3e'][(k + j * 3 + id) % 4]);
      }
      // the walks round it, open to the garden through an arcade
      lean(-0.86, -0.58, 1.72, 0.18, 2, '#a86a4a', 'tile', 1);
      lean(-0.86, 0.7, 1.72, 0.16, 0, '#a86a4a', 'tile', 2);
      lean(-0.86, -0.4, 0.18, 1.1, 1, '#a86a4a', 'tile', 3);
      lean(0.68, -0.4, 0.18, 1.1, 3, '#a86a4a', 'tile', 4);
      if (fine) {
        for (let k = 0; k <= 9; k++) for (const y of [-0.39, 0.69]) R(-0.67 + k * 0.146, y - 0.015, 0.03, 0.03, '#efe6cc');
        for (let k = 0; k <= 7; k++) for (const x of [-0.67, 0.67]) R(x - 0.015, -0.38 + k * 0.15, 0.03, 0.03, '#efe6cc');
      }
      // dormitory, refectory and the lay brothers' range
      gable(-1.2, -0.44, 0.36, 1.64, 'y', c, '#74402c', 'tile', 5);
      gable(0.84, -0.44, 0.36, 1.64, 'y', c, '#74402c', 'tile', 6);
      gable(-0.84, 0.85, 1.68, 0.35, 'x', c, '#74402c', 'tile', 7);
      K.chimney(0.5 * s, 0.97 * s, 0.13 * s, true, s); // the kitchen
      // the church: nave, crossing arms, a round east end
      C(1.0, -0.84, 0.26, sn('#a8a08c', 0));
      spire(1.0, -0.84, 0.24, 10, '#8a9098');
      gable(-0.98, -1.12, 2.0, 0.56, 'x', '#8f969c', '#62696f', 'slate', 8);
      gable(0.36, -1.2, 0.34, 0.74, 'y', '#8f969c', '#62696f', 'slate', 9);
      block(-1.24, -1.22, 0.48, 0.52, sn('#b4ab96', 0), 0.04, 0.8); // the bell tower
      spire(-1.0, -0.96, 0.27, 4, '#7a5a48', TAU / 8);
      gilt(-1.0, -0.96, 0.04);
      R(-0.09, 1.16, 0.18, 0.07, '#2e2014'); // the gate
    },

    university() { // a stone quadrangle under slate, its great hall on the north side, a gate tower on the south
      const w = 2.6;
      R(-1.3, -1.3, w, w, '#b7a681');
      K.courtRoof(0, 0, w * s, w * 0.56 * s, '#8b929a', '#646b74', 'slate', id, s);
      const q = 0.728;
      R(-q, -q, q * 2, q * 2, sn('#cdbf9c', 0)); // the gravel walk
      for (const [x, y] of [[-0.62, -0.62], [0.08, -0.62], [-0.62, 0.08], [0.08, 0.08]]) {
        R(x, y, 0.54, 0.54, sn('#6f9548', 0));
        if (fine) for (let k = 0; k < 6; k += 2) R(x + k * 0.09, y, 0.09, 0.54, `rgba(230,255,170,${0.12 * K.matFade()})`);
      }
      R(-q, -q, q * 2, 0.11, EDGE);
      R(-q, -q, 0.09, q * 2, EDGE);
      C(0.03, 0.04, 0.2, SHADE); // the founder's fountain
      C(0, 0, 0.19, sn('#c8bfa8', 0));
      C(0, 0, 0.14, K.snow > 0.5 ? '#c6d8e4' : '#4a7890');
      C(0, 0, 0.05, '#d8d0ba');
      // the great hall, taller than the rest, with buttresses and a lantern
      for (let k = 0; k < 8; k++) block(-1.02 + k * 0.28, -1.36, 0.08, 0.1, '#c4b48e', 0.02);
      gable(-1.12, -1.3, 2.24, 0.66, 'x', '#969da5', '#686f78', 'slate', 4);
      block(-0.11, -1.08, 0.22, 0.22, '#d8ccac', 0.025);
      spire(0, -0.97, 0.15, 8, '#5a7a72', TAU / 16);
      gilt(0, -0.97, 0.03);
      for (const y of [-0.3, 0.1, 0.5]) for (const x of [-1.16, 1.16]) K.chimney(x * s, y * s, 0.12 * s, true, s);
      for (const x of [-0.9, -0.62, 0.62, 0.9]) dormer(x, 1.13, '#8b929a', '#646b74');
      // the gate tower with a turret at each corner
      block(-0.34, 0.76, 0.68, 0.6, sn('#c4b48e', 0), 0.05, 0.8);
      R(-0.22, 0.86, 0.44, 0.38, sn('#8a8a88', -8));
      if (fine) for (let k = 0; k < 5; k++) for (const y of [0.76, 1.29]) R(-0.31 + k * 0.14, y, 0.07, 0.07, '#d8caa4');
      for (const [x, y] of [[-0.34, 0.76], [0.34, 0.76], [-0.34, 1.34], [0.34, 1.34]]) {
        C(x + 0.03, y + 0.04, 0.12, SHADE);
        C(x, y, 0.115, '#c4b48e');
        spire(x, y, 0.1, 8, '#5a7a72');
      }
      R(-0.11, 1.33, 0.22, 0.08, '#2a1c10');
    },

    cathedral() { // a high nave and crossing arms, low aisles held up by flying buttresses, a ring of chapels round the
      // east end, a spire over the crossing and two towers to the west
      const lead = '#93a0a8', dark = '#626f78', st = '#cfc8b6';
      // buttresses, first, so that the aisles cover their feet
      for (let k = 0; k < 8; k++) for (const sg of [-1, 1]) {
        const x = -0.86 + k * 0.23;
        if (x > 0.02 && x < 0.56) continue;
        block(x - 0.035, sg > 0 ? 0.46 : -0.66, 0.07, 0.2, st, 0.018);
      }
      for (let k = 0; k < 5; k++) { // chapels
        const a = -1.2 + k * 0.6, x = 0.95 + Math.cos(a) * 0.42, y = Math.sin(a) * 0.42;
        C(x, y, 0.17, st);
        spire(x, y, 0.145, 8, lead);
      }
      C(0.95, 0, 0.47, st);
      spire(0.95, 0, 0.44, 12, dark);
      R(-1.02, -0.52, 1.98, 1.04, st); // the aisles under lean-to leads
      lean(-1.0, -0.5, 1.94, 0.24, 0, lead, 'lead', 1);
      lean(-1.0, 0.26, 1.94, 0.24, 2, lead, 'lead', 2);
      R(0.05, -1.04, 0.52, 2.08, st); // the crossing arms
      gable(0.08, -1.01, 0.46, 2.02, 'y', lead, dark, 'lead', 3);
      R(-1.0, -0.29, 1.96, 0.58, st); // the high walls of the nave
      C(0.96, 0, 0.29, st);
      spire(0.96, 0, 0.26, 10, lead);
      gable(-1.0, -0.26, 1.98, 0.52, 'x', lead, dark, 'lead', 5);
      if (fine) for (let k = 0; k < 8; k++) for (const sg of [-1, 1]) { // the flying arches over the aisles
        const x = -0.86 + k * 0.23;
        if (x > 0.02 && x < 0.56) continue;
        R(x - 0.015 + 0.02, sg > 0 ? 0.3 : -0.5, 0.03, 0.2, SHADE);
        R(x - 0.015, sg > 0 ? 0.28 : -0.52, 0.03, 0.24, sn('#e2dccb', 0));
        C(x, sg * 0.6, 0.026, '#efe9da');
      }
      block(0.1, -0.21, 0.42, 0.42, st, 0.03); // the crossing tower and its spire
      spire(0.31, 0, 0.23, 8, '#5f7f78', TAU / 16);
      gilt(0.31, 0, 0.04);
      // the west front: a tower each side of the great door
      R(-1.3, -0.34, 0.34, 0.68, sn(st, 0));
      gable(-1.26, -0.2, 0.3, 0.4, 'x', lead, dark, 'lead', 7);
      for (const y of [-0.4, 0.4]) {
        block(-1.36, y - 0.26, 0.52, 0.52, sn('#d6cfbd', 0), 0.04, 0.7);
        spire(-1.1, y, 0.23, 8, '#7d8a92', TAU / 16);
        for (const [ex, ey] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          C(-1.1 + ex * 0.22, y + ey * 0.22, 0.045, '#efe9da');
          C(-1.1 + ex * 0.22, y + ey * 0.22, 0.022, '#a8a08c');
        }
        gilt(-1.1, y, 0.035);
      }
      R(-1.42, -0.1, 0.12, 0.2, sn('#b8b09e', 0));
      R(-1.33, -0.07, 0.06, 0.14, '#2e2014');
    },

    tomb() { // a prophet's tomb: a white dome on a square house, in a walled yard with two cypresses
      block(-0.72, -0.72, 1.44, 1.44, sn('#cdbd98', 0), 0.05);
      R(-0.65, -0.65, 1.3, 1.3, sn('#dccfae', 0));
      if (fine) paving(-0.65, -0.65, 1.3, 1.3, sn('#e0d4b6', 0), 0.16, id, false);
      R(-0.13, 0.6, 0.26, 0.14, sn('#dccfae', 0)); // the way in
      R(-0.38 + 0.07, -0.5 + 0.1, 0.8, 0.8, SHADE);
      block(-0.42, -0.52, 0.84, 0.84, '#efe8d8', 0.035);
      for (const [x, y] of [[-0.38, -0.48], [0.38, -0.48], [-0.38, 0.28], [0.38, 0.28]]) C(x, y, 0.06, '#fffaf0');
      const q = g.createRadialGradient(-0.13 * s, -0.24 * s, 0.03 * s, 0, -0.1 * s, 0.36 * s);
      q.addColorStop(0, '#ffffff');
      q.addColorStop(0.5, '#ece6d8');
      q.addColorStop(1, '#a89f8c');
      C(0, -0.1, 0.34, q);
      if (fine) for (let k = 0; k < 12; k++) {
        const a = (k / 12) * TAU;
        L([[Math.cos(a) * 0.07, -0.1 + Math.sin(a) * 0.07], [Math.cos(a) * 0.33, -0.1 + Math.sin(a) * 0.33]], 'rgba(90,76,50,0.2)', 0.014);
      }
      gilt(0, -0.1, 0.05);
      R(-0.1, 0.3, 0.2, 0.06, '#3a2a1a');
      R(-0.08, 0.36, 0.16, 0.2, '#9a3a34'); // a carpet laid at the door, gifts beside it
      R(-0.06, 0.38, 0.12, 0.16, '#c8743a');
      for (let k = 0; k < 4; k++) C((k < 2 ? -1 : 1) * (0.16 + (k % 2) * 0.08), 0.44 + (k % 2) * 0.06, 0.03, ['#d8a84a', '#8a5aa0', '#e8dcc0', '#c8463a'][k]);
      for (const x of [-0.54, 0.54]) tree(x, 0.44, 0.115, '#3a5e38');
    },
  };

  // a people that builds in clay raises its god's house on a stepped hill of brick, a stair up the front
  function ziggurat() {
    const T = [[1.08, '#b48a58'], [0.82, '#c49a66'], [0.56, '#d2aa76']];
    T.forEach(([r, c], i) => {
      if (i) R(-r + 0.06, -r + 0.09, r * 2, r * 2, SHADE);
      block(-r, -r, r * 2, r * 2, sn(c, 0), 0.04);
      if (!fine) return;
      // the slanting faces: brick buttresses along the south and east, drains, a painted band
      for (let k = 0; k < Math.round(r * 14); k++) {
        const u = -r + 0.05 + (k * (r * 2 - 0.1)) / Math.round(r * 14);
        R(u, r - 0.13, 0.05, 0.13, 'rgba(70,40,14,0.28)');
        R(r - 0.11, u, 0.11, 0.05, 'rgba(70,40,14,0.22)');
        R(u, -r, 0.05, 0.05, 'rgba(255,236,200,0.25)');
      }
      L([[-r + 0.03, r - 0.15], [r - 0.13, r - 0.15], [r - 0.13, -r + 0.03]], 'rgba(255,240,210,0.4)', 0.02);
    });
    R(-0.17 + 0.05, 0.3, 0.34, 0.82, SHADE); // the stair between its parapets
    steps(-0.15, 0.3, 0.3, 14, 0.058, '#dcbc8c');
    for (const x of [-0.2, 0.14]) block(x, 0.28, 0.06, 0.84, '#b98e5c', 0.015);
    R(-0.24, -0.26, 0.58, 0.56, SHADE);
    block(-0.3, -0.34, 0.6, 0.6, '#3f6f98', 0.03); // the shrine at the top, faced in blue glaze
    R(-0.24, -0.28, 0.48, 0.48, sn('#e6d2a4', 0));
    if (fine) for (let k = 0; k < 7; k++) for (const y of [-0.33, 0.215]) R(-0.27 + k * 0.08, y, 0.04, 0.035, '#e0b850');
    R(-0.07, 0.2, 0.14, 0.09, '#2e1c0e');
    gilt(0, -0.05, 0.1);
    if (K.snow < 0.5) for (const [x, y] of [[-0.68, -0.68], [0.68, -0.68], [-0.68, 0.6], [0.66, 0.6]]) tree(x, y, 0.085, '#5f8a3e'); // trees set on the terraces
  }
  // a people of the forest and the tent builds it in timber: roof upon roof of shingles, carved beasts at the gables
  function staveTemple() {
    worn(1.2, 1.2, '112,94,64', 0.7);
    for (let k = 0; k < 28; k++) { // the fence round the holy ground, open to the south
      const u = (k % 7) / 7, e = Math.floor(k / 7), v = -1.05 + u * 2.1;
      const [x, y] = [[v, -1.05], [1.05, v], [-v, 1.05], [-1.05, -v]][e];
      if (e === 2 && Math.abs(x) < 0.3) continue;
      C(x + 0.03, y + 0.04, 0.05, SHADE);
      C(x, y, 0.045, sn('#8a6a44', 0));
    }
    L([[-0.3, 1.05], [-1.05, 1.05], [-1.05, -1.05], [1.05, -1.05], [1.05, 1.05], [0.3, 1.05]], 'rgba(98,72,44,0.8)', 0.025);
    R(-0.78, -0.82, 1.64, 1.56, SHADE);
    K.pyramidRoof(0, -0.06 * s, 1.64 * s, 1.52 * s, '#7c5c3c', '#58402a', 'slate', id, s);
    R(-0.44, -0.5, 1.0, 1.0, SHADE);
    R(-0.52, -0.6, 1.04, 1.08, '#4a3420');
    gable(-0.5, -0.58, 1.0, 1.04, 'y', '#8c6a46', '#624832', 'slate', 2);
    R(-0.16, -0.26, 0.42, 0.42, SHADE);
    block(-0.2, -0.3, 0.4, 0.4, '#5a4028', 0.03);
    spire(0, -0.1, 0.25, 4, '#8c6a46', TAU / 8);
    gilt(0, -0.1, 0.045);
    for (const y of [-0.6, 0.48]) for (const sg of [-1, 1]) L([[0, y], [sg * 0.08, y + Math.sign(y) * 0.08], [sg * 0.2, y + Math.sign(y) * 0.06], [sg * 0.23, y + Math.sign(y) * 0.13]], '#b8863e', 0.035); // the beasts' necks
    gable(-0.2, 0.52, 0.4, 0.36, 'y', '#8c6a46', '#624832', 'slate', 4); // the porch
    R(-0.09, 0.87, 0.18, 0.05, '#20140a');
    for (const x of [-0.42, 0.42]) { // carved and painted god-posts either side of the way in
      C(x + 0.04, 0.98, 0.085, SHADE);
      C(x, 0.94, 0.08, '#9a3e2c');
      C(x, 0.94, 0.05, '#d8a84a');
    }
  }

  // ---- things in the market ----
  function sack(x, y, r) {
    E(x + 0.02, y + 0.03, r, r * 0.9, 0, SHADE);
    E(x, y, r, r * 0.88, 0, sn('#c4a878', 0));
    C(x - r * 0.1, y - r * 0.1, r * 0.35, '#94784c');
  }
  function cask(x, y, r) {
    C(x + 0.02, y + 0.03, r, SHADE);
    C(x, y, r, '#4e3822');
    C(x, y, r * 0.8, sn('#a07a4a', 0));
    if (fine) for (const q of [-0.35, 0.1, 0.45]) R(x + q * r, y - r * 0.7, 0.008, r * 1.4, 'rgba(50,30,12,0.5)');
  }
  function cart(x, y, a) {
    g.save();
    g.translate(x * s, y * s);
    g.rotate(a);
    R(-0.2, -0.1, 0.44, 0.26, SHADE);
    for (const q of [-0.15, 0.11]) R(-0.07, q, 0.18, 0.04, '#3a2818');
    for (const q of [-0.09, 0.07]) R(0.18, q, 0.2, 0.025, '#6e5236');
    block(-0.2, -0.11, 0.4, 0.22, '#8a6a42', 0.025);
    for (let k = 0; k < 6; k++) E(-0.12 + (k % 3) * 0.12, -0.045 + (k > 2 ? 0.09 : 0), 0.05, 0.042, 0, k % 2 ? '#d2b04c' : '#b8963c');
    g.restore();
  }
  // a stall: an awning on poles at the back (-y), a counter of goods in front of it
  function stall([a, b], goods, k) {
    const w = 0.3 + rnd(400 + k) * 0.05;
    if (goods === 4 && k % 2) { // no stall at all, just wares set out on a blanket
      R(-w, -0.14, w * 2, 0.32, SHADE);
      R(-w, -0.17, w * 2, 0.32, a);
      R(-w + 0.03, -0.14, w * 2 - 0.06, 0.26, b);
      wares(goods, w - 0.06, -0.12, 0.22, k);
      return;
    }
    R(-w + 0.05, -0.17, w * 2, 0.44, SHADE);
    R(-w, 0.05, w * 2, 0.17, '#80603a'); // the counter
    R(-w, 0.05, w * 2, 0.02, SHADE);
    wares(goods, w - 0.03, 0.08, 0.12, k);
    // the awning: two slopes from a ridge pole, striped, its hem scalloped
    const y0 = -0.24, y1 = 0.09, m = -0.1, n = 7, d = (w * 2 + 0.06) / n;
    for (let j = 0; j < n; j++) {
      const c = j % 2 ? b : a, x = -w - 0.03 + j * d;
      R(x, y0, d + 0.004, y1 - y0, c);
      E(x + d / 2, y1, d / 2, 0.028, 0, c);
    }
    R(-w - 0.03, y0, w * 2 + 0.06, m - y0, 'rgba(255,250,225,0.16)');
    R(-w - 0.03, m, w * 2 + 0.06, y1 - m, 'rgba(20,10,0,0.14)');
    L([[-w - 0.03, m], [w + 0.03, m]], 'rgba(40,24,10,0.45)', 0.016);
    if (K.snow > 0.02) { // snow lies along the ridge and the back; the cloth shows where it has slid off
      g.save();
      g.globalAlpha = Math.min(0.85, K.snow);
      const top = [[-w - 0.03, y0], [w + 0.03, y0]], low = [];
      for (let j = 0; j <= 8; j++) low.push([w + 0.03 - (j * (w * 2 + 0.06)) / 8, -0.05 + K.h(id + k, 440 + j) * 0.08]);
      P([...top, ...low], '#eef2f7');
      g.restore();
    }
    if (fine) for (const x of [-w, w]) for (const y of [y0, y1]) C(x, y, 0.02, '#4a3420');
  }
  function wares(goods, w, y, d, k) {
    const D = [['#c0392b', '#d8662e', '#c8982e'], ['#5f8f3a', '#7fa848', '#3f7034'], ['#a8553a', '#8c4630', '#c27a50'], ['#3f6a94', '#b5473a', '#cf9f3a', '#e8dcc0'], ['#d8c49a', '#b8925a', '#8a6236'], ['#9fb2bc', '#7d929e', '#c4d0d6']][goods];
    const n = goods === 3 ? 6 : 9;
    for (let j = 0; j < n; j++) {
      const x = -w + ((j + 0.5) * w * 2) / n, c = D[Math.floor(rnd(420 + k * 10 + j) * D.length)];
      if (goods === 3) R(x - w / n + 0.008, y, (w * 2) / n - 0.016, d, c); // rolls of cloth
      else if (goods === 5) for (const v of [0.25, 0.75]) E(x, y + d * v, 0.034, 0.015, 0.5, c); // fish
      else for (const v of d > 0.15 ? [0.2, 0.6, 1] : [0.25, 0.8]) {
        C(x + (rnd(430 + j) - 0.5) * 0.02, y + d * v, 0.03, c);
        if (goods === 2) C(x, y + d * v, 0.014, '#3a1c10'); // the mouths of pots
      }
    }
  }
  // a window in a roof, with a little gable of its own
  function dormer(x, y, c1, c2) {
    R(x - 0.07, y - 0.02, 0.17, 0.18, SHADE);
    P([[x - 0.09, y - 0.04], [x, y - 0.12], [x, y + 0.1], [x - 0.09, y + 0.1]], sn(c1, 10));
    P([[x + 0.09, y - 0.04], [x, y - 0.12], [x, y + 0.1], [x + 0.09, y + 0.1]], sn(c2, -10));
    R(x - 0.07, y + 0.1, 0.14, 0.05, '#e6dabc');
    R(x - 0.04, y + 0.105, 0.08, 0.04, '#28323c');
  }

  // ---- how tall each part stands (tiles), for the sun's shadows: [height, x, y, w, h], or [height, x, y, r] for a round ----
  const box = (z, r) => [z, -r, -r, r * 2, r * 2];
  const ring = (z, o, i) => [[z, -o, -o, o * 2, o - i], [z, -o, i, o * 2, o - i], [z, -o, -i, o - i, i * 2], [z, i, -i, o - i, i * 2]];
  const TALL = {
    well: [[0.14, 0, 0, 0.45], [0.32, -0.56, -0.05, 1.12, 0.1]],
    shrine: Array.from({ length: 8 }, (_, k) => [0.4, Math.cos((k / 8) * TAU - 0.2) * 0.72, Math.sin((k / 8) * TAU - 0.2) * 0.72, 0.11]),
    temple: [box(0.18, 1.1), [0.6, -0.72, -0.84, 1.44, 1.54]],
    temple_mud: [box(0.2, 1.08), box(0.35, 0.82), box(0.5, 0.56), [0.2, -0.2, 0.3, 0.4, 0.82], [0.75, -0.3, -0.34, 0.6, 0.6]],
    temple_hide: [[0.45, -0.82, -0.82, 1.64, 1.52], [0.65, -0.5, -0.58, 1, 1.04], [0.95, -0.2, -0.3, 0.4, 0.4]],
    market: (b) => {
      const gap = emptySpot(b.id);
      return SPOTS.filter((_, k) => k !== gap).map(([x, y, face]) => (face % 2 ? [0.26, x - 0.17, y - 0.32, 0.34, 0.64] : [0.26, x - 0.32, y - 0.17, 0.64, 0.34]));
    },
    school: ring(0.6, 1, 0.56),
    guildhall: [[0.95, -1.12, -0.74, 2.24, 1.45], [1.35, -0.15, -0.29, 0.3, 0.3]],
    monastery: [...ring(0.55, 1.2, 0.84), [0.9, -0.98, -1.12, 2.1, 0.56], [1.4, -1.24, -1.22, 0.48, 0.52]],
    university: [...ring(0.65, 1.3, 0.73), [0.95, -1.12, -1.3, 2.24, 0.66], [1.25, -0.4, 0.74, 0.8, 0.64]],
    cathedral: [[0.5, -1.0, -0.6, 2.2, 1.2], [0.95, 0.05, -1.04, 0.52, 2.08], [1.0, -1, -0.29, 2.2, 0.58], [1.4, 0.1, -0.21, 0.42, 0.42], [1.4, -1.36, -0.66, 0.52, 0.52], [1.4, -1.36, 0.14, 0.52, 0.52]],
    tomb: [box(0.08, 0.72), [0.3, -0.42, -0.52, 0.84, 0.84], [0.5, 0, -0.1, 0.33]],
    castle: [...ring(0.65, 1.3, 1.08), [1.0, -1.3, -1.3, 0.34], [1.0, 1.3, -1.3, 0.34], [1.0, -1.3, 1.3, 0.34], [1.0, 1.3, 1.3, 0.34], box(1.4, 0.62)],
  };

  return {
    has: (kind) => !!ART[kind],
    // paint one building round 0,0 at size px a tile. kit: { ctx, fine, snow, style, h, snowy, matFade, roofFace,
    // ridgeCap, stoneCourses, courtRoof, pyramidRoof, chimney }
    paint(kit, b, size) {
      K = kit;
      g = kit.ctx;
      s = size;
      id = b.id;
      fine = kit.fine;
      ART[b.kind]();
    },
    // stamp its parts into the height mask m (k: pixels a tile; top: the height that alpha 1 stands for)
    mask(m, b, k, top) {
      let T = TALL[b.kind === 'temple' && b.style !== 'stone' ? 'temple_' + b.style : b.kind];
      if (!T) return false;
      if (typeof T === 'function') T = T(b);
      for (const [z, x, y, w, hh] of T) {
        m.beginPath();
        if (hh === undefined) m.arc(x * k, y * k, w * k, 0, TAU);
        else m.rect(x * k, y * k, w * k, hh * k);
        // a taller part takes the place of the lower one under it, and doesn't add to it
        m.globalCompositeOperation = 'destination-out';
        m.globalAlpha = 1;
        m.fill();
        m.globalCompositeOperation = 'source-over';
        m.globalAlpha = Math.min(1, z / top);
        m.fill();
      }
      return true;
    },
  };
})();
