// The animals: pictures of each kind, painted once per coat, pose and zoom step and then stamped on the map.
// Farm animals, wolves and dogs are seen from straight above and turned to face the way they go, so nothing
// in their shading may say where the light comes from: the back is light and the flanks fall away on both
// sides. Deer are seen from the side, because from above a slim, long-necked beast reads as a beetle; they
// are only mirrored. Everything here only paints; tribe-map.js says where.
// Lengths are in body lengths: 1 is the beast from rump to chest.
const AnimalArt = (() => {
  const TAU = Math.PI * 2;
  const STRIDE = 8; // pictures in one stride
  // len: body length in tiles; wide: tiles across; h: how high it stands, for its shadow;
  // half: the picture reaches this many lengths each way from the middle; pace: pictures of the stride a second
  const KINDS = {
    sheep: { len: 0.5, wide: 0.34, h: 0.22, half: 1, pace: 12 },
    goat: { len: 0.48, wide: 0.24, h: 0.24, half: 1, pace: 13 },
    pig: { len: 0.52, wide: 0.29, h: 0.2, half: 1, pace: 12 },
    cow: { len: 0.76, wide: 0.42, h: 0.38, half: 1.05, pace: 9 },
    horse: { len: 0.82, wide: 0.34, h: 0.45, half: 1.25, pace: 14 },
    donkey: { len: 0.6, wide: 0.26, h: 0.32, half: 1.2, pace: 12 },
    aurochs: { len: 0.9, wide: 0.54, h: 0.45, half: 1, pace: 9 },
    wolf: { len: 0.6, wide: 0.3, h: 0.24, half: 1, pace: 20 },
    dog: { len: 0.46, wide: 0.3, h: 0.18, half: 1, pace: 20 },
    deer: { len: 0.62, wide: 0.3, h: 0.35, half: 1.45, pace: 7 },
  };
  // main colour, the flanks, the dark points (face, feet, mane), and markings
  const COATS = {
    sheep: [
      { main: '#e9e2d0', shade: '#b9ad93', dark: '#2e2824' },
      { main: '#ded2b9', shade: '#b0a17f', dark: '#3a302a' },
      { main: '#efeadd', shade: '#c0b69f', dark: '#cbbfa9' }, // white faced
      { main: '#75604c', shade: '#4c3c2f', dark: '#2a221c' },
      { main: '#433b36', shade: '#262120', dark: '#181412' },
    ],
    goat: [
      { main: '#a4764a', shade: '#74502f', dark: '#2a1d14', stripe: '#2a1d14' },
      { main: '#ddd3bf', shade: '#ab9d84', dark: '#8d7c66' },
      { main: '#4a403a', shade: '#2a2421', dark: '#191513' },
      { main: '#d8ccb4', shade: '#a5967a', dark: '#5e4029', patch: '#75502f' },
      { main: '#8a7f72', shade: '#5d544a', dark: '#2b2622', stripe: '#38302a' },
    ],
    pig: [
      { main: '#c79b87', shade: '#93695a', dark: '#7f5447' },
      { main: '#8a5438', shade: '#5c3522', dark: '#3a2116', ridge: true },
      { main: '#544740', shade: '#322925', dark: '#221b18', ridge: true },
      { main: '#c49c89', shade: '#916a5b', dark: '#4a3a34', belt: '#4b3d37' },
      { main: '#c69a83', shade: '#936a59', dark: '#8a5a4b', patch: '#4a3c36' },
    ],
    cow: [
      { main: '#955f38', shade: '#61391f', dark: '#3a2618' },
      { main: '#b37a46', shade: '#7c4f2b', dark: '#4a3020' },
      { main: '#4a3e38', shade: '#272120', dark: '#171311' },
      { main: '#ddd3c0', shade: '#a89a82', dark: '#5a4030', patch: '#5a3826' },
      { main: '#c9b795', shade: '#93805e', dark: '#5b4733' },
    ],
    horse: [
      { main: '#7d4a2a', shade: '#4d2b18', dark: '#17100b' }, // bay
      { main: '#a1602f', shade: '#6d3c1c', dark: '#8a5028' }, // chestnut
      { main: '#3b302a', shade: '#1f1916', dark: '#120e0c' }, // black
      { main: '#a8a298', shade: '#716b63', dark: '#4e4943' }, // grey
      { main: '#b8935d', shade: '#7f6238', dark: '#2c2118', stripe: '#3c2c1e' }, // dun
    ],
    donkey: [
      { main: '#8d857b', shade: '#5b544c', dark: '#332d28', stripe: '#38322c' },
      { main: '#7a6450', shade: '#4c3d30', dark: '#2a211a', stripe: '#2f251d' },
    ],
    aurochs: [{ main: '#2e2620', shade: '#1e1814', dark: '#0e0b09' }, { main: '#6e4226', shade: '#52301a', dark: '#24160c' }], // the bull black, the cow red-brown
    wolf: [{ main: '#6a655d', shade: '#4e4a44', dark: '#2a2826' }, { main: '#7e766a', shade: '#5e584e', dark: '#2e2a26' }],
    dog: [{ main: '#4a3c30', shade: '#3a2e24', dark: '#1e1812' }, { main: '#c8a070', shade: '#a07c50', dark: '#3a2c20' }],
    // the red summer coat, and the grey-brown one for winter
    deer: [
      { main: '#a36a3e', shade: '#774829', belly: '#c6a27a', leg: '#74482a', far: '#54341f', dark: '#33211a', rump: '#ead9b8', mane: '#86512c' },
      { main: '#8c765f', shade: '#64523f', belly: '#aa9a82', leg: '#5d4b3a', far: '#43362a', dark: '#251d17', rump: '#e2d6bf', mane: '#54432f' },
    ],
  };

  // ---------- the pencils ----------
  const rnd = (i, k = 0) => {
    let x = Math.imul((i | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(k + 1, 0xc2b2ae35);
    x = Math.imul(x ^ (x >>> 13), 0x27d4eb2f);
    return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
  };
  const ell = (g, x, y, rx, ry, c, a = 0) => {
    g.fillStyle = c;
    g.beginPath();
    g.ellipse(x, y, rx, ry, a, 0, TAU);
    g.fill();
  };
  const curve = (g, w, c, x0, y0, ...q) => {
    g.strokeStyle = c;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x0, y0);
    for (let i = 0; i < q.length; i += 4) g.quadraticCurveTo(q[i], q[i + 1], q[i + 2], q[i + 3]);
    g.stroke();
  };
  // a closed outline running smoothly past the given points
  function smooth(g, P) {
    const n = P.length, mid = (k) => [(P[k % n][0] + P[(k + 1) % n][0]) / 2, (P[k % n][1] + P[(k + 1) % n][1]) / 2];
    g.beginPath();
    g.moveTo(...mid(0));
    for (let k = 1; k <= n; k++) g.quadraticCurveTo(P[k % n][0], P[k % n][1], ...mid(k));
    g.closePath();
  }
  // a body seen from above, from its half widths along the back: [[x, half width], ...] from rump to chest.
  // sway: how far the middle of the back bends to one side, as it does at a walk
  const hull = (prof, sway = 0) => {
    const at = (x) => sway * (1 - 4 * x * x);
    return [...prof.map(([x, w]) => [x, at(x) - w]), ...prof.slice().reverse().map(([x, w]) => [x, at(x) + w])];
  };
  function fillBody(g, P, w, C, rim = 'rgba(24,16,10,0.5)') {
    const G = g.createLinearGradient(0, -w, 0, w);
    G.addColorStop(0, C.shade);
    G.addColorStop(0.3, C.main);
    G.addColorStop(0.7, C.main);
    G.addColorStop(1, C.shade);
    smooth(g, P);
    g.fillStyle = G;
    g.fill();
    g.strokeStyle = rim; // a soft dark rim, so the beast stands off grass and snow
    g.lineWidth = 0.028;
    g.stroke();
  }
  // paint only inside the body
  const within = (g, P, fn) => {
    g.save();
    smooth(g, P);
    g.clip();
    fn();
    g.restore();
  };
  // four feet reaching out past the flanks, diagonal pairs together
  function feet(g, ph, go, X, w, rx, ry, c, swing = 0.13) {
    for (const [x, sd, k] of [[X[0], 1, 0], [X[0], -1, 1], [X[1], 1, 1], [X[1], -1, 0]]) ell(g, x + Math.sin(ph + k * Math.PI) * swing * go, sd * w, rx, ry, c);
  }

  // ---------- the farm animals, from above ----------
  // o: { ph: how far through the stride, go: 1 walking, graze: 0, or -1 and 1 with the head down to one side,
  // male, fine: big enough for small marks, v: the coat's number }
  function sheep(g, C, o) {
    const w = 0.33, sw = Math.sin(o.ph) * 0.012 * o.go;
    if (o.go) feet(g, o.ph, 1, [0.27, -0.27], w * 0.86, 0.06, 0.04, C.dark);
    // the fleece: locks round the rim, then locks over the back, lighter toward the middle
    g.fillStyle = C.shade;
    g.strokeStyle = 'rgba(48,38,28,0.55)';
    g.lineWidth = 0.05;
    const rim = () => {
      g.beginPath();
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * TAU + 0.1, x = Math.cos(a) * (0.41 + rnd(k, o.v) * 0.03), y = Math.sin(a) * (w - 0.045 + rnd(k, 9) * 0.02) + sw;
        g.moveTo(x + 0.085, y);
        g.arc(x, y, 0.085, 0, TAU);
      }
    };
    rim();
    g.stroke();
    rim();
    g.fill();
    ell(g, 0, sw, 0.42, w - 0.03, C.shade);
    ell(g, 0, sw, 0.37, w * 0.72, C.main);
    if (o.fine) {
      for (let k = 0; k < 26; k++) {
        const a = rnd(k, 21) * TAU, d = Math.sqrt(rnd(k, 22)), x = Math.cos(a) * d * 0.4, y = Math.sin(a) * d * (w - 0.05) + sw;
        g.strokeStyle = k % 2 ? 'rgba(70,54,36,0.2)' : 'rgba(255,252,240,0.28)';
        g.lineWidth = 0.022;
        g.beginPath();
        g.arc(x, y, 0.05, a, a + 3.6);
        g.stroke();
      }
    }
    ell(g, -0.49, sw, 0.06, 0.05, C.shade); // tail
    const hx = 0.55, hy = o.graze * 0.07, a = o.graze * 0.3;
    g.save();
    g.translate(hx, hy);
    g.rotate(a);
    for (const sd of [1, -1]) ell(g, -0.04, sd * 0.13, 0.04, 0.075, C.dark, -sd * 0.35); // ears, held out
    smooth(g, [[-0.14, -0.1], [0.02, -0.095], [0.2, -0.05], [0.24, 0], [0.2, 0.05], [0.02, 0.095], [-0.14, 0.1]]);
    g.fillStyle = C.dark;
    g.fill();
    g.strokeStyle = 'rgba(24,16,10,0.45)';
    g.lineWidth = 0.022;
    g.stroke();
    ell(g, -0.1, 0, 0.075, 0.085, C.main); // the woolly poll
    if (o.male) for (const sd of [1, -1]) { // a ram's horns, curled round beside the face
      curve(g, 0.065, '#8d7a58', -0.08, sd * 0.05, -0.17, sd * 0.2, 0.0, sd * 0.2, 0.09, sd * 0.19, 0.06, sd * 0.11);
      curve(g, 0.03, '#cbb88f', -0.08, sd * 0.05, -0.16, sd * 0.19, 0.0, sd * 0.19);
    }
    g.restore();
  }
  function goat(g, C, o) {
    const w = 0.225, P = hull([[-0.5, 0.04], [-0.45, 0.14], [-0.32, 0.2], [-0.2, 0.15], [0, 0.27], [0.18, 0.18], [0.32, 0.18], [0.48, 0.07]], Math.sin(o.ph) * 0.02 * o.go);
    feet(g, o.ph, o.go, [0.32, -0.34], 0.2, 0.055, 0.032, C.dark, 0.15);
    curve(g, 0.07, C.dark, -0.48, 0, -0.56, Math.sin(o.ph) * 0.03, -0.62, Math.sin(o.ph) * 0.05); // the short tail
    fillBody(g, P, w, C);
    within(g, P, () => {
      if (C.patch) for (const [x, y, r] of [[-0.3, -0.12, 0.17], [0.12, 0.14, 0.15], [0.42, -0.05, 0.13]]) ell(g, x, y, r, r * 0.8, C.patch, x);
      if (o.fine) { // the long hair hanging from the backbone
        g.strokeStyle = 'rgba(255,244,220,0.13)';
        g.lineWidth = 0.02;
        g.beginPath();
        for (let k = 0; k < 16; k++) {
          const x = -0.42 + k * 0.055, sd = k % 2 ? 1 : -1;
          g.moveTo(x, sd * 0.03);
          g.lineTo(x - 0.05, sd * 0.2);
        }
        g.stroke();
      }
      if (C.stripe) curve(g, 0.055, C.stripe, -0.5, 0, 0, 0, 0.5, 0);
    });
    g.save();
    g.translate(0.46, 0);
    g.rotate(o.graze * 0.35);
    smooth(g, [[-0.08, -0.1], [0.08, -0.07], [0.16, -0.06], [0.16, 0.06], [0.08, 0.07], [-0.08, 0.1]]); // the neck
    g.fillStyle = C.main;
    g.fill();
    const hx = 0.13;
    for (const sd of [1, -1]) ell(g, hx + 0.03, sd * 0.12, 0.035, 0.085, C.shade, -sd * 0.2); // ears, straight out
    smooth(g, [[hx - 0.05, -0.075], [hx + 0.1, -0.07], [hx + 0.26, -0.035], [hx + 0.3, 0], [hx + 0.26, 0.035], [hx + 0.1, 0.07], [hx - 0.05, 0.075]]);
    g.fillStyle = C.patch || C.main;
    g.fill();
    g.strokeStyle = 'rgba(24,16,10,0.5)';
    g.lineWidth = 0.022;
    g.stroke();
    ell(g, hx + 0.26, 0, 0.045, 0.034, C.dark);
    if (C.stripe && o.fine) for (const sd of [1, -1]) curve(g, 0.018, C.stripe, hx + 0.04, sd * 0.045, hx + 0.13, sd * 0.05, hx + 0.22, sd * 0.03);
    // the horns sweep back over the neck and out: what tells a goat from a sheep at a glance
    const L = o.male ? 0.42 : 0.27;
    for (const sd of [1, -1]) {
      curve(g, 0.062, '#3f3527', hx, sd * 0.035, hx - L * 0.5, sd * 0.05, hx - L, sd * (0.09 + L * 0.3));
      curve(g, 0.034, '#b9a67f', hx, sd * 0.035, hx - L * 0.45, sd * 0.05, hx - L * 0.8, sd * (0.06 + L * 0.2));
    }
    g.restore();
  }
  function pig(g, C, o) {
    const w = 0.25, P = hull([[-0.53, 0.03], [-0.48, 0.17], [-0.32, 0.27], [-0.14, 0.23], [0.06, 0.3], [0.26, 0.25], [0.42, 0.17], [0.5, 0.09]], Math.sin(o.ph) * 0.012 * o.go);
    if (o.go) feet(g, o.ph, 1, [0.3, -0.32], 0.215, 0.05, 0.035, C.dark, 0.1);
    curve(g, 0.03, C.shade, -0.5, 0, -0.6, -0.07, -0.61, 0.01, -0.61, 0.07, -0.67, 0.0); // the curled tail
    fillBody(g, P, w, C);
    within(g, P, () => {
      if (C.belt) { ell(g, -0.42, 0, 0.24, 0.3, C.belt); ell(g, 0.46, 0, 0.2, 0.3, C.belt); }
      if (C.patch) for (const [x, y, r] of [[-0.32, 0.1, 0.12], [0.02, -0.13, 0.1], [0.3, 0.12, 0.09]]) ell(g, x, y, r, r * 0.8, C.patch, 0.5);
      if (C.ridge) curve(g, 0.06, C.dark, -0.4, 0, 0, 0, 0.46, 0); // a crest of bristles
      ell(g, -0.05, 0, 0.32, 0.06, 'rgba(255,240,225,0.16)');
      ell(g, -0.33, 0, 0.12, 0.13, 'rgba(255,240,225,0.12)');
    });
    g.save();
    g.translate(0.46, 0);
    g.rotate(o.graze * 0.3);
    smooth(g, [[-0.06, -0.15], [0.08, -0.125], [0.2, -0.065], [0.33, -0.055], [0.33, 0.055], [0.2, 0.065], [0.08, 0.125], [-0.06, 0.15]]); // head running into the snout
    g.fillStyle = C.belt || C.main;
    g.fill();
    g.strokeStyle = 'rgba(24,16,10,0.45)';
    g.lineWidth = 0.024;
    g.stroke();
    ell(g, 0.325, 0, 0.028, 0.052, '#c08476');
    for (const sd of [1, -1]) { // ears flopping forward
      g.fillStyle = C.dark;
      g.beginPath();
      g.moveTo(0.0, sd * 0.05);
      g.quadraticCurveTo(0.03, sd * 0.19, 0.16, sd * 0.15);
      g.quadraticCurveTo(0.12, sd * 0.07, 0.0, sd * 0.05);
      g.fill();
    }
    g.restore();
  }
  function cow(g, C, o) {
    const w = 0.265, roll = Math.sin(o.ph) * 0.02 * o.go;
    const P = hull([[-0.51, 0.1], [-0.47, 0.18], [-0.35, 0.27], [-0.22, 0.17], [-0.02, 0.31], [0.16, 0.24], [0.3, 0.24], [0.42, 0.15], [0.5, 0.1]], roll);
    curve(g, 0.04, C.shade, -0.47, 0, -0.58, Math.sin(o.ph) * 0.05, -0.66, Math.sin(o.ph + 1) * 0.06);
    ell(g, -0.69, Math.sin(o.ph + 1) * 0.06, 0.05, 0.03, C.dark); // the tuft
    fillBody(g, P, w, C);
    within(g, P, () => {
      if (C.patch) for (const [x, y, rx, ry, a] of [[-0.36, -0.14, 0.17, 0.12, 0.4], [-0.02, 0.17, 0.16, 0.13, -0.3], [0.14, -0.2, 0.12, 0.09, 0.2], [0.42, 0.04, 0.12, 0.2, 0]]) ell(g, x, y + roll, rx, ry, C.patch, a);
      for (const sd of [1, -1]) ell(g, -0.33, sd * 0.13, 0.08, 0.05, 'rgba(255,240,220,0.16)', sd * 0.3); // the hip bones
      ell(g, 0.22, 0, 0.17, 0.12, 'rgba(255,240,220,0.12)'); // the shoulders
      curve(g, 0.03, 'rgba(20,12,6,0.2)', -0.44, 0, 0, roll * 2, 0.4, 0); // the backbone
    });
    g.save();
    g.translate(0.47, roll);
    g.rotate(o.graze * 0.3 + Math.sin(o.ph * 2) * 0.05 * o.go);
    smooth(g, [[-0.1, -0.15], [0.08, -0.11], [0.16, -0.09], [0.16, 0.09], [0.08, 0.11], [-0.1, 0.15]]); // neck
    g.fillStyle = C.patch || C.main;
    g.fill();
    const hx = 0.15;
    for (const sd of [1, -1]) ell(g, hx - 0.01, sd * 0.155, 0.032, 0.07, C.shade, -sd * 0.35); // ears, behind the horns
    smooth(g, [[hx - 0.06, -0.1], [hx + 0.08, -0.095], [hx + 0.24, -0.062], [hx + 0.31, -0.03], [hx + 0.31, 0.03], [hx + 0.24, 0.062], [hx + 0.08, 0.095], [hx - 0.06, 0.1]]);
    g.fillStyle = C.main;
    g.fill();
    g.strokeStyle = 'rgba(24,16,10,0.5)';
    g.lineWidth = 0.022;
    g.stroke();
    ell(g, hx + 0.26, 0, 0.055, 0.055, '#b8a08c'); // the pale muzzle
    ell(g, hx + 0.3, 0, 0.018, 0.035, '#4a3a34');
    if (o.fine) ell(g, hx + 0.07, 0, 0.07, 0.035, C.patch ? C.patch : 'rgba(255,240,220,0.2)');
    const H = o.male ? 0.2 : 0.15; // horns out to the sides, the tips turning forward
    for (const sd of [1, -1]) {
      curve(g, 0.05, '#e3d9c1', hx + 0.0, sd * 0.07, hx - 0.03, sd * (0.09 + H * 0.75), hx + 0.1, sd * (0.08 + H));
      curve(g, 0.032, '#4a3f33', hx + 0.06, sd * (0.075 + H * 0.93), hx + 0.09, sd * (0.08 + H * 0.98), hx + 0.12, sd * (0.075 + H));
    }
    g.restore();
  }
  // horse and donkey. o.cloth and o.trim: a knight's horse in a cloth of his colours; o.saddle: a saddle and
  // its blanket; o.pack: a pannier hung on each side, in the colour of the load
  function horse(g, C, o, ass) {
    const w = 0.2, bend = Math.sin(o.ph) * 0.015 * o.go;
    const P = hull([[-0.51, 0.04], [-0.47, 0.15], [-0.34, 0.24], [-0.16, 0.14], [0.02, 0.21], [0.18, 0.16], [0.3, 0.2], [0.42, 0.11], [0.5, 0.08]], bend);
    if (o.go) for (const [x, sd, k] of [[0.34, 1, 0], [0.34, -1, 1], [-0.36, 1, 1], [-0.36, -1, 0]]) { // legs, reaching at a trot
      const q = Math.sin(o.ph + k * Math.PI) * 0.2;
      curve(g, 0.055, C.shade, x, sd * 0.13, x + q * 0.6, sd * 0.18, x + q, sd * 0.185);
      ell(g, x + q + 0.02, sd * 0.185, 0.045, 0.034, '#1c1511');
    }
    // the tail: long and full on a horse, thin with a tuft on a donkey
    const wag = Math.sin(o.ph + 1) * 0.05 * (o.go || 0.5);
    if (ass) {
      curve(g, 0.03, C.shade, -0.48, 0, -0.6, wag, -0.7, wag);
      ell(g, -0.74, wag, 0.06, 0.025, C.dark);
    } else {
      g.fillStyle = C.dark;
      g.beginPath();
      g.moveTo(-0.47, -0.03);
      g.quadraticCurveTo(-0.7, -0.1 + wag, -0.92, wag * 1.8);
      g.quadraticCurveTo(-0.7, 0.09 + wag, -0.47, 0.03);
      g.fill();
    }
    fillBody(g, P, w, C);
    within(g, P, () => {
      ell(g, -0.33, 0, 0.13, 0.1, 'rgba(255,240,220,0.13)'); // the round quarters
      curve(g, C.stripe ? 0.04 : 0.025, C.stripe || 'rgba(20,12,6,0.22)', -0.5, 0, 0, 0, 0.42, 0);
      if (ass) curve(g, 0.045, C.stripe, 0.24, -0.2, 0.24, 0, 0.24, 0.2); // the cross over the shoulders
    });
    if (o.cloth) {
      const Q = hull([[-0.6, 0.16], [-0.58, 0.25], [-0.2, 0.25], [0.2, 0.25], [0.46, 0.2], [0.5, 0.08]], bend);
      fillBody(g, Q, 0.27, { main: o.cloth, shade: o.cloth });
      within(g, Q, () => {
        g.strokeStyle = o.trim;
        g.lineWidth = 0.09;
        smooth(g, Q);
        g.stroke();
        for (const sd of [1, -1]) ell(g, -0.05, sd * 0.24, 0.6, 0.07, 'rgba(0,0,0,0.18)');
      });
    }
    if (o.saddle || o.cloth) {
      if (!o.cloth) {
        g.fillStyle = '#7a3a2c';
        g.fillRect(-0.16, -0.21, 0.32, 0.42);
        g.fillStyle = '#c9a86a';
        g.fillRect(-0.16, -0.21, 0.025, 0.42);
        g.fillRect(0.135, -0.21, 0.025, 0.42);
      }
      ell(g, 0, 0, 0.14, 0.11, '#3f2817');
      ell(g, -0.02, 0, 0.09, 0.065, '#5e3d24');
    }
    if (o.pack) for (const sd of [1, -1]) {
      g.fillStyle = '#4a3722';
      g.fillRect(-0.27, sd > 0 ? 0.14 : -0.36, 0.46, 0.22);
      g.fillStyle = o.pack;
      g.fillRect(-0.24, sd > 0 ? 0.165 : -0.335, 0.4, 0.17);
      g.strokeStyle = '#4a3722';
      g.lineWidth = 0.03;
      g.beginPath();
      for (const x of [-0.14, 0.05]) { g.moveTo(x, sd * 0.02); g.lineTo(x, sd * 0.35); }
      g.stroke();
    }
    // the neck runs out long from the shoulders, the mane falling to one side of it
    g.save();
    g.translate(0.42, bend * 0.5);
    g.rotate(o.graze * 0.22 + Math.sin(o.ph) * 0.03 * o.go);
    const n = ass ? 0.24 : 0.32;
    smooth(g, [[-0.1, -0.12], [n * 0.5, -0.085], [n + 0.02, -0.07], [n + 0.02, 0.07], [n * 0.5, 0.085], [-0.1, 0.12]]);
    g.fillStyle = C.main;
    g.fill();
    g.strokeStyle = 'rgba(24,16,10,0.45)';
    g.lineWidth = 0.022;
    g.stroke();
    if (ass) for (const sd of [1, -1]) ell(g, n - 0.05, sd * 0.1, 0.12, 0.035, C.shade, Math.PI - sd * 0.7); // long ears, laid out and back
    else for (const sd of [1, -1]) ell(g, n + 0.0, sd * 0.06, 0.045, 0.024, C.dark, sd * 0.5);
    smooth(g, [[n - 0.04, -0.06], [n + 0.08, -0.075], [n + 0.24, -0.045], [n + 0.34, -0.035], [n + 0.34, 0.035], [n + 0.24, 0.045], [n + 0.08, 0.075], [n - 0.04, 0.06]]);
    g.fillStyle = C.main;
    g.fill();
    g.stroke();
    ell(g, n + 0.3, 0, 0.05, 0.036, ass ? '#cfc6b8' : C.dark);
    if (o.v === 1 && !ass) curve(g, 0.03, '#eadfcb', n + 0.05, 0, n + 0.12, 0, n + 0.22, 0); // a blaze
    g.fillStyle = C.dark;
    g.beginPath();
    g.moveTo(-0.08, -0.01);
    g.quadraticCurveTo(n * 0.5, -0.02, n + 0.07, 0);
    g.quadraticCurveTo(n * 0.5, ass ? 0.03 : 0.1, -0.06, ass ? 0.02 : 0.07);
    g.fill();
    g.restore();
  }

  // a beast dead of the plague, lying on its side with its legs out stiff
  function carcass(g, kind, C) {
    g.strokeStyle = C.dark;
    g.lineWidth = kind === 'cow' ? 0.06 : 0.045;
    g.beginPath();
    for (const [x, d] of [[-0.36, -0.05], [-0.26, 0.04], [0.24, -0.02], [0.34, 0.07]]) { g.moveTo(x, 0.12); g.lineTo(x + d, 0.52); }
    g.stroke();
    curve(g, 0.035, C.shade, -0.48, -0.1, -0.6, -0.02, -0.62, 0.12);
    const P = [[-0.5, -0.14], [-0.3, -0.24], [0.05, -0.2], [0.34, -0.24], [0.5, -0.1], [0.44, 0.14], [0.1, 0.26], [-0.2, 0.24], [-0.46, 0.14]];
    fillBody(g, P, 0.28, C);
    if (C.patch) within(g, P, () => { ell(g, -0.3, 0, 0.16, 0.14, C.patch, 0.4); ell(g, 0.2, -0.1, 0.14, 0.1, C.patch); });
    smooth(g, [[0.4, -0.2], [0.62, -0.24], [0.84, -0.16], [0.86, -0.06], [0.66, -0.04], [0.44, 0.04]]);
    g.fillStyle = kind === 'sheep' ? C.dark : C.main;
    g.fill();
    g.stroke();
    if (kind === 'cow' || kind === 'goat') curve(g, 0.04, '#d9ceb6', 0.6, -0.22, 0.58, -0.36, 0.7, -0.38);
  }

  // ---------- the wild ones from above ----------
  function wolf(g, C, o, dog) {
    const w = dog ? 0.65 : 0.5, hw = 0.09, hl = 0.2, hx = 0.6;
    feet(g, o.ph, o.go, [0.32, -0.3], w * 0.42, 0.055, 0.045, C.dark, 0.16);
    curve(g, 0.09, C.shade, -0.46, 0, -0.66, 0.06 + Math.sin(o.ph) * 0.05, -0.78, 0.02);
    const P = [[-0.5, 0], [-0.44, -w * 0.32], [-0.1, -w * 0.36], [0.2, -w * 0.42], [0.46, -w * 0.32], [0.55, 0], [0.46, w * 0.32], [0.2, w * 0.42], [-0.1, w * 0.36], [-0.44, w * 0.32]];
    fillBody(g, P, w * 0.42, C, 'rgba(20,14,10,0.35)');
    curve(g, 0.035, 'rgba(0,0,0,0.14)', -0.42, 0, 0, 0, 0.4, 0);
    if (!dog && o.fine) ell(g, 0.05, 0, 0.3, w * 0.22, 'rgba(30,28,26,0.25)'); // the dark saddle
    ell(g, 0.46, 0, 0.1, hw * 0.95, C.shade);
    ell(g, hx, 0, hl, hw, C.shade);
    ell(g, hx + hl * 0.8, 0, hl * 0.45, hw * 0.5, C.dark); // muzzle
    const ex = hx - hl * 0.45;
    for (const sd of [1, -1]) {
      if (dog) ell(g, ex, sd * hw * 1.05, 0.055, 0.03, C.shade, sd * 0.5);
      else {
        g.fillStyle = C.dark;
        g.beginPath();
        g.moveTo(ex + 0.05, sd * hw * 0.4);
        g.lineTo(ex - 0.06, sd * hw * 1.25);
        g.lineTo(ex - 0.04, sd * hw * 0.3);
        g.fill();
      }
    }
  }
  // the wild ox from above: a great hump of shoulder tapering to narrow hips, a pale stripe down the bull's back,
  // a heavy head with a pale muzzle, horns sweeping out and forward, and the legs showing at the flanks as it walks
  function aurochs(g, { main, shade, dark }, o) {
    const w = KINDS.aurochs.wide / KINDS.aurochs.len, ph = o.ph, st = o.go, stag = o.male, graze = !!o.graze, fine = o.fine;
    g.lineCap = 'round';
    // walking: the body rolls a little from side to side (from above the legs are hidden under its bulk)
    const roll = Math.sin(ph) * 0.02 * st;
    // tail with its tuft
    g.strokeStyle = shade;
    g.lineWidth = 0.04;
    g.beginPath();
    g.moveTo(-0.46, 0);
    g.quadraticCurveTo(-0.58, Math.sin(ph) * 0.04, -0.64, Math.sin(ph + 1) * 0.05);
    g.stroke();
    ell(g, -0.66, Math.sin(ph + 1) * 0.05, 0.04, 0.03, dark);
    // the body: broad deep shoulders, narrow hips, the backbone ridge catching the light
    const grad = g.createLinearGradient(0, -w * 0.55, 0, w * 0.55);
    grad.addColorStop(0, shade);
    grad.addColorStop(0.3, main);
    grad.addColorStop(0.7, main);
    grad.addColorStop(1, shade);
    g.fillStyle = grad;
    g.beginPath();
    // square hips, a slight waist, deep broad shoulders, the chest rounding to the neck: smoothed through midpoints
    const P = [[-0.5, 0], [-0.48, -0.38], [-0.3, -0.47], [0, -0.42], [0.24, -0.52], [0.42, -0.36], [0.5, 0], [0.42, 0.36], [0.24, 0.52], [0, 0.42], [-0.3, 0.47], [-0.48, 0.38]];
    const pt = (k) => [P[k % P.length][0], P[k % P.length][1] * w + roll];
    let [x0, y0] = pt(0), [x1, y1] = pt(1);
    g.moveTo((x0 + x1) / 2, (y0 + y1) / 2);
    for (let k = 1; k <= P.length; k++) {
      const [ax, ay] = pt(k), [bx, by] = pt(k + 1);
      g.quadraticCurveTo(ax, ay, (ax + bx) / 2, (ay + by) / 2);
    }
    g.fill();
    g.strokeStyle = 'rgba(10,8,6,0.45)';
    g.lineWidth = 0.022;
    g.stroke();
    // hip bones, the hump over the shoulders
    ell(g, -0.34, -w * 0.2, 0.07, w * 0.09, 'rgba(255,240,220,0.07)');
    ell(g, -0.34, w * 0.2, 0.07, w * 0.09, 'rgba(0,0,0,0.12)');
    ell(g, 0.18, -w * 0.08, 0.2, w * 0.26, 'rgba(255,240,220,0.09)');
    // the pale stripe down the bull's back; the cow's back a little lighter
    g.strokeStyle = stag ? 'rgba(206,176,128,0.75)' : 'rgba(255,220,180,0.12)';
    g.lineWidth = stag ? 0.035 : 0.05;
    g.beginPath();
    g.moveTo(-0.44, 0);
    g.quadraticCurveTo(0.05, -w * 0.04, 0.36, 0);
    g.stroke();
    // a thick neck and a long heavy head reaching out ahead of the shoulders, lowered when grazing
    const hx = graze ? 0.72 : 0.68, hl = 0.2, hw = 0.115;
    ell(g, 0.52, roll, 0.13, w * 0.3, shade);
    ell(g, hx, roll * 1.5, hl, hw, graze ? dark : shade);
    ell(g, hx + hl * 0.72, roll * 1.5, hl * 0.42, hw * 0.7, '#a8987e'); // the pale muzzle
    ell(g, hx + hl * 0.95, roll * 1.5, hl * 0.16, hw * 0.4, '#3a302a'); // nose
    if (fine) ell(g, hx - hl * 0.35, roll * 1.5, hl * 0.38, hw * 0.6, stag ? 'rgba(150,110,70,0.5)' : 'rgba(255,220,180,0.15)'); // curly forelock
    for (const sd of [1, -1]) ell(g, hx - hl * 0.55, roll * 1.5 + sd * hw * 1.15, 0.065, 0.032, shade, sd * 0.5); // ears
    // horns rising from the poll: seen from above they show short, out to the sides and turning forward, pale with dark tips
    const L = stag ? 0.17 : 0.13;
    for (const sd of [1, -1]) {
      const x0 = hx - hl * 0.5, y0 = roll * 1.5 + sd * hw * 0.5, xm = hx - hl * 0.45, ym = y0 + sd * L * 0.9, x2 = hx - hl * 0.05, y2 = y0 + sd * L;
      g.strokeStyle = '#ddd2b8';
      g.lineWidth = 0.05;
      g.beginPath();
      g.moveTo(x0, y0);
      g.quadraticCurveTo(xm, ym, (xm + x2) / 2, (ym + y2) / 2);
      g.stroke();
      g.strokeStyle = '#2a241e';
      g.lineWidth = 0.03;
      g.beginPath();
      g.moveTo((xm + x2) / 2, (ym + y2) / 2);
      g.lineTo(x2, y2);
      g.stroke();
    }
    g.lineCap = 'butt';
  }

  // ---------- the deer, from the side ----------
  // It faces +x, the ground at y = 0.62. o.form: 'hind', 'stag' or 'fawn'; o.antler: 0 none, 1 in velvet, 2 full;
  // o.pose: 'stand', 'walk', 'graze', 'lie'; o.look: the head turned a little up and round, listening
  const FOOT = 0.62;
  function deer(g, C, o) {
    const lie = o.pose === 'lie', graze = o.pose === 'graze', walk = o.pose === 'walk', stag = o.form === 'stag', fawn = o.form === 'fawn';
    const bob = walk ? Math.abs(Math.sin(o.ph)) * 0.018 : 0, by = lie ? 0.33 : fawn ? -0.06 : 0;
    // a leg: the joint below the body, where the knee or hock is, and the hoof
    const leg = (x, y, hind, phase, c, thick) => {
      const u = o.ph + phase, reach = walk ? Math.cos(u) * 0.17 : 0, lift = walk ? Math.max(0, -Math.sin(u)) * 0.1 : 0;
      const hoofX = x + (hind ? -0.03 : 0.02) + reach, hoofY = FOOT - lift;
      const kx = hind ? (x + hoofX) / 2 - 0.075 - lift * 0.3 : (x + hoofX) / 2 + 0.02 + lift * 0.9, ky = (hind ? 0.3 : 0.33) - lift * 0.5;
      g.fillStyle = c;
      g.beginPath(); // the thigh or shoulder, narrowing to the joint
      g.moveTo(x - thick, y);
      g.quadraticCurveTo(x - thick * 0.9, (y + ky) / 2, kx - 0.028, ky);
      g.lineTo(kx + 0.028, ky);
      g.quadraticCurveTo(x + thick * 0.9, (y + ky) / 2, x + thick, y);
      g.fill();
      g.strokeStyle = c;
      g.lineWidth = 0.05;
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(kx, ky);
      g.lineTo(hoofX - 0.005, hoofY - 0.03);
      g.stroke();
      g.strokeStyle = C.dark;
      g.lineWidth = 0.055;
      g.beginPath();
      g.moveTo(hoofX - 0.012, hoofY - 0.015);
      g.lineTo(hoofX + 0.035, hoofY);
      g.stroke();
    };
    g.save();
    g.translate(0, -bob);
    if (lie) { // legs folded under
      curve(g, 0.07, C.far, 0.3, by + 0.16, 0.5, by + 0.2, 0.32, by + 0.27);
      curve(g, 0.07, C.leg, -0.2, by + 0.2, -0.02, by + 0.27, -0.28, by + 0.28);
    } else {
      leg(-0.27, 0.02, true, 0.4, C.far, 0.09);
      leg(0.36, 0.06, false, Math.PI + 0.4, C.far, 0.065);
    }
    // where the head is, and how it is carried
    const [px, py, tilt] = graze ? [0.82, 0.27 + (o.look ? 0.02 : 0), o.look ? 1.0 : 1.2] : lie ? [0.6, by - 0.52, 0.3] : fawn ? [0.56, -0.56, 0.35] : walk ? [0.7, -0.58, 0.42] : [0.63, -0.66, o.look ? 0.12 : 0.42];
    // the antler of the far side goes behind everything
    const antler = (dx, c) => {
      g.save();
      g.translate(px + dx, py);
      g.rotate(tilt - 0.42);
      g.lineCap = 'round';
      const w = o.antler === 1 ? 0.062 : 0.045, k = o.antler === 1 ? 0.72 : 1;
      g.scale(k, k);
      curve(g, w, c, 0, -0.04, -0.26, -0.24, -0.15, -0.46, -0.1, -0.56, 0.03, -0.64); // the beam, back and then up and forward
      curve(g, w * 0.8, c, -0.05, -0.1, 0.09, -0.11, 0.17, -0.26); // the brow tine
      curve(g, w * 0.75, c, -0.16, -0.3, -0.03, -0.31, 0.05, -0.43);
      if (o.antler === 2) { // the crown
        curve(g, w * 0.7, c, -0.14, -0.48, -0.17, -0.6, -0.13, -0.72);
        curve(g, w * 0.7, c, -0.09, -0.56, -0.06, -0.66, 0.0, -0.76);
      }
      g.restore();
    };
    const bone = o.antler === 1 ? '#8a6a4c' : '#c8b184', boneFar = o.antler === 1 ? '#684e38' : '#94805a';
    if (stag && o.antler) antler(0.06, boneFar);
    // tail and the pale rump behind it
    const tone = (y0, y1) => {
      const G = g.createLinearGradient(0, y0, 0, y1);
      G.addColorStop(0, C.main);
      G.addColorStop(0.5, C.main);
      G.addColorStop(0.85, C.shade);
      G.addColorStop(1, C.belly);
      return G;
    };
    const body = () => {
      g.beginPath();
      g.moveTo(-0.5, by - 0.08);
      g.bezierCurveTo(-0.5, by - 0.24, -0.38, by - 0.3, -0.22, by - 0.27);
      g.bezierCurveTo(-0.05, by - 0.235, 0.1, by - 0.24, 0.25, by - 0.285);
      g.bezierCurveTo(0.42, by - 0.28, 0.53, by - 0.14, 0.5, by + 0.02);
      g.bezierCurveTo(0.47, by + 0.15, 0.36, by + 0.21, 0.22, by + 0.2);
      g.bezierCurveTo(0.02, by + 0.2, -0.12, by + 0.13, -0.24, by + 0.12);
      g.bezierCurveTo(-0.38, by + 0.16, -0.5, by + 0.08, -0.5, by - 0.08);
      g.closePath();
    };
    // the neck, from the withers up to the poll and down the throat to the chest (or down to the grass)
    const nw = stag ? 1.25 : fawn ? 0.8 : 1;
    const neck = () => {
      g.beginPath();
      if (graze) {
        g.moveTo(0.18, by - 0.27);
        g.quadraticCurveTo(0.58, by - 0.3 * nw, px + 0.08, py - 0.03);
        g.lineTo(px - 0.06, py + 0.08);
        g.quadraticCurveTo(0.56, by + 0.08 * nw, 0.42, by + 0.13);
      } else {
        g.moveTo(0.16, by - 0.27);
        g.quadraticCurveTo(0.42, by - 0.32 * nw, px - 0.08, py + 0.0);
        g.lineTo(px + 0.06, py + 0.1);
        g.quadraticCurveTo(0.56 + 0.04 * nw, by - 0.2, 0.5, by + 0.04);
      }
      g.closePath();
    };
    g.strokeStyle = 'rgba(28,16,8,0.5)';
    g.lineWidth = 0.035;
    g.lineJoin = 'round';
    body();
    g.stroke();
    neck();
    g.stroke();
    body();
    g.fillStyle = tone(by - 0.29, by + 0.22);
    g.fill();
    g.save();
    body();
    g.clip();
    ell(g, -0.49, by - 0.02, 0.12, 0.17, C.rump, 0.15);
    ell(g, 0.2, by + 0.24, 0.36, 0.08, C.belly);
    if (o.fine) {
      ell(g, -0.24, by - 0.03, 0.16, 0.19, 'rgba(255,236,200,0.09)', 0.3); // the round of the haunch and the shoulder
      ell(g, 0.32, by - 0.03, 0.12, 0.18, 'rgba(255,236,200,0.1)', -0.2);
      curve(g, 0.022, 'rgba(30,16,8,0.22)', -0.1, by - 0.14, -0.03, by + 0.02, -0.14, by + 0.14);
      curve(g, 0.022, 'rgba(30,16,8,0.18)', 0.2, by - 0.12, 0.17, by + 0.04, 0.27, by + 0.16);
    }
    curve(g, 0.05, 'rgba(255,238,206,0.3)', -0.44, by - 0.24, -0.1, by - 0.27, 0.3, by - 0.27); // light along the back
    if (fawn) for (let k = 0; k < 15; k++) ell(g, -0.37 + (k % 5) * 0.17 + ((k / 5) | 0) * 0.055, by - 0.19 + ((k / 5) | 0) * 0.1 + (k % 2) * 0.035, 0.026, 0.022, '#f2e4c4');
    g.restore();
    curve(g, 0.07, C.main, -0.49, by - 0.12, -0.56, by - 0.06, -0.54, by + 0.03); // the tail
    if (!lie) {
      leg(-0.35, 0.0, true, 0, C.leg, 0.12);
      leg(0.29, 0.06, false, Math.PI, C.leg, 0.075);
      ell(g, -0.33, 0.0, 0.13, 0.14, C.main, 0.3); // thigh and shoulder running up into the body
      ell(g, 0.29, 0.03, 0.09, 0.13, C.main);
    } else curve(g, 0.075, C.leg, 0.32, by + 0.17, 0.56, by + 0.2, 0.4, by + 0.28);
    neck();
    g.fillStyle = C.main;
    g.fill();
    g.save();
    neck();
    g.clip();
    if (stag && o.v === 1) { // the shaggy dark neck he grows for the autumn
      neck();
      g.fillStyle = C.mane;
      g.fill();
    }
    if (!graze) curve(g, 0.1, C.belly, px + 0.08, py + 0.1, 0.62, by - 0.18, 0.54, by + 0.02); // the pale throat
    curve(g, 0.05, 'rgba(255,238,206,0.22)', 0.2, by - 0.26, graze ? 0.55 : 0.42, by - 0.3, px - 0.04, py);
    g.restore();
    // the head
    g.save();
    g.translate(px, py);
    g.rotate(tilt);
    if (fawn) g.scale(0.9, 0.9);
    ell(g, -0.1, -0.13, 0.1, 0.04, C.far, 0.7); // the far ear
    g.beginPath();
    g.moveTo(-0.07, -0.04);
    g.quadraticCurveTo(0.02, -0.11, 0.12, -0.065);
    g.quadraticCurveTo(0.21, -0.03, 0.29, -0.015);
    g.quadraticCurveTo(0.33, 0.03, 0.28, 0.06);
    g.quadraticCurveTo(0.16, 0.085, 0.06, 0.1);
    g.quadraticCurveTo(-0.07, 0.11, -0.07, -0.04);
    g.strokeStyle = 'rgba(28,16,8,0.45)';
    g.lineWidth = 0.025;
    g.stroke();
    g.fillStyle = C.main;
    g.fill();
    curve(g, 0.035, C.belly, 0.08, 0.075, 0.17, 0.07, 0.26, 0.05); // chin
    ell(g, 0.295, 0.01, 0.028, 0.035, '#1f1714'); // nose
    if (o.fine) {
      ell(g, 0.085, -0.012, 0.024, 0.02, '#140d0a');
      ell(g, 0.08, -0.02, 0.009, 0.007, '#f4e8d0');
    }
    ell(g, -0.09, -0.07, 0.115, 0.048, C.shade, o.look ? 0.15 : 0.45); // the near ear, laid back or pricked
    ell(g, -0.09, -0.068, 0.075, 0.024, C.belly, o.look ? 0.15 : 0.45);
    g.restore();
    if (stag && o.antler) antler(0, bone);
    g.restore();
  }

  // ---------- pictures ----------
  const PAINT = { sheep, goat, pig, cow, horse, donkey: (g, C, o) => horse(g, C, o, true), aurochs, wolf, dog: (g, C, o) => wolf(g, C, o, true), deer };
  const pics = new Map();
  const STEP = Math.pow(2, 0.25), KEEP = 32e6;
  let bytes = 0;
  // the picture of a beast, px pixels to its length: { c: canvas, half: lengths from the middle to the edge }
  // look: { coat, frame: 0 standing, 1 to STRIDE walking, 'left' or 'right' grazing, 'dead', male, saddle, pack, cloth, trim }
  // and for deer { form, antler, frame: also 'look' or 'lie' }
  function pic(kind, look, px) {
    const K = KINDS[kind], q = Math.pow(STEP, Math.ceil(Math.log(Math.max(4, px)) / Math.log(STEP)));
    const { coat = 0, frame = 0, male = false, form = '', antler = 0, saddle = false, pack = '', cloth = '', trim = '' } = look;
    const key = `${kind}|${coat}|${frame}|${male ? 1 : 0}|${form}|${antler}|${saddle ? 1 : 0}|${pack}|${cloth}|${trim}|${q.toFixed(1)}`;
    let e = pics.get(key);
    if (e) return e;
    const n = Math.max(6, Math.ceil(q * K.half * 2)), c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d'), list = COATS[kind], v = coat % list.length, walking = frame >= 1 && frame <= STRIDE;
    g.setTransform(q, 0, 0, q, n / 2, n / 2);
    g.lineCap = 'round';
    const o = { ph: walking ? ((frame - 1) / STRIDE) * TAU : 0, go: walking ? 1 : 0, graze: frame === 'left' ? -1 : frame === 'right' ? 1 : 0, male, fine: q >= 18, v, form, antler, saddle, pack, cloth, trim };
    if (kind === 'deer') {
      o.pose = walking ? 'walk' : frame === 'lie' ? 'lie' : o.graze ? 'graze' : 'stand';
      o.look = frame === 'look' || frame === 'right';
      g.translate(0, 0.3); // the feet and the antlers both fit
    }
    if (frame === 'dead') carcass(g, kind, list[v]);
    else PAINT[kind](g, list[v], o);
    e = { c, half: K.half };
    if (bytes > KEEP) {
      pics.clear();
      bytes = 0;
    }
    pics.set(key, e);
    bytes += n * n * 4;
    return e;
  }
  return { KINDS, COATS, STRIDE, FOOT: FOOT + 0.3, pic };
})();
