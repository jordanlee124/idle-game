// Pictures of boats and of the places they land, seen from above. Pure drawing: every function paints into the
// 2D context it is given and knows nothing of the world. Boats point along +x and are 1 unit long, so
// the map can paint each once, keep the picture, and turn and scale it as it sails (see "boats" in tribe-map.js).

const BoatArt = (() => {
  // each kind: its length and beam in tiles, and how high its side stands (for the shadow it casts)
  const KIND = {
    raft: { len: 1.9, beam: 1.05, h: 0.12 },
    dugout: { len: 2.4, beam: 0.68, h: 0.16 },
    canoe: { len: 2.9, beam: 0.72, h: 0.18 }, // the trader's longer dugout, two paddling
    skiff: { len: 2.3, beam: 0.92, h: 0.22 },
    trader: { len: 3.6, beam: 1.36, h: 0.4 },
    longship: { len: 4.1, beam: 0.92, h: 0.32 },
    ferry: { len: 1.6, beam: 1.05, h: 0.16 },
  };
  const LOAD = { food: '#d6b25e', wood: '#8a5a2b', tools: '#9aa0a8', hides: '#a8784a', clothes: '#c8574a', pots: '#b0603a', ore: '#6a5a52', stone: '#bab4a6', tin: '#c8ccd2', salt: '#f2efe6', amber: '#e89a2a', dye: '#7a3a8a', horses: '#6a4a30' };
  const SHIELD = ['#b8342a', '#dcb948', '#2f5c94', '#457a40', '#e2dac2', '#3a3230'];

  const hash = (i, k) => {
    const v = Math.sin(i * 127.1 + k * 311.7 + 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const dot = (g, x, y, r, c) => {
    g.fillStyle = c;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  };
  const line = (g, x0, y0, x1, y1) => {
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
  };

  // half the beam at a point along the hull (u from -1 at the stern to 1 at the stem)
  const SHAPE = {
    dugout: (u) => Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 3.2)), 0.6),
    canoe: (u) => Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 2.6)), 0.7),
    skiff: (u) => (u < -0.1 ? 0.72 + 0.28 * Math.sqrt(Math.max(0, 1 - Math.pow((u + 0.1) / 0.9, 2))) : Math.pow(Math.max(0, 1 - Math.pow((u + 0.1) / 1.1, 2.2)), 0.75)),
    trader: (u) => (u < 0 ? Math.pow(Math.max(0, 1 - Math.pow(-u, 3)), 0.5) : Math.pow(Math.max(0, 1 - Math.pow(u, 2.5)), 0.68)),
    longship: (u) => Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 2.3)), 0.85),
  };
  function hullPath(g, kind, w, inset = 0) {
    const f = SHAPE[kind], n = 22, L = 0.5 - inset;
    g.beginPath();
    for (let k = 0; k <= n; k++) {
      const u = -1 + (2 * k) / n;
      g.lineTo(u * L, -Math.max(0, f(u) * w - inset));
    }
    for (let k = n; k >= 0; k--) {
      const u = -1 + (2 * k) / n;
      g.lineTo(u * L, Math.max(0, f(u) * w - inset));
    }
    g.closePath();
  }

  // a plank hull: strakes outside, the rail, and the dark of the inside with its floor boards
  function plankHull(g, kind, w, px, c) {
    hullPath(g, kind, w);
    g.fillStyle = c.side;
    g.fill();
    // strakes: thin seams following the side
    if (px > 40) {
      g.strokeStyle = 'rgba(20,10,4,0.45)';
      g.lineWidth = 0.004;
      for (const i of [0.014, 0.028]) {
        hullPath(g, kind, w, i);
        g.stroke();
      }
    }
    hullPath(g, kind, w, 0.03);
    g.strokeStyle = c.rail;
    g.lineWidth = 0.02;
    g.stroke();
    g.fillStyle = c.floor;
    g.fill();
    g.save();
    hullPath(g, kind, w, 0.04);
    g.clip();
    // floor boards along the keel, and the shade under the near side
    if (px > 30) {
      g.strokeStyle = 'rgba(30,16,6,0.4)';
      g.lineWidth = 0.005;
      g.beginPath();
      for (let k = -5; k <= 5; k++) line(g, -0.5, (k * w) / 5.5, 0.5, (k * w) / 5.5);
      g.stroke();
    }
    const sh = g.createLinearGradient(0, -w, 0, w);
    sh.addColorStop(0, 'rgba(16,8,2,0.55)');
    sh.addColorStop(0.32, 'rgba(16,8,2,0.1)');
    sh.addColorStop(0.75, 'rgba(255,220,160,0.08)');
    sh.addColorStop(1, 'rgba(16,8,2,0.4)');
    g.fillStyle = sh;
    g.fillRect(-0.5, -w, 1, w * 2);
    g.restore();
  }
  function thwarts(g, kind, w, xs, c, th = 0.026) {
    for (const x of xs) {
      const y = SHAPE[kind](x * 2) * w - 0.035;
      g.fillStyle = 'rgba(16,8,2,0.4)';
      g.fillRect(x - th / 2 - 0.012, -y, th, y * 2);
      g.fillStyle = c;
      g.fillRect(x - th / 2, -y, th, y * 2);
    }
  }

  // goods stowed in a box from x0 to x1, h either side of the keel
  function cargo(g, good, x0, x1, h, px) {
    const col = LOAD[good] || LOAD.food, w = x1 - x0;
    g.fillStyle = 'rgba(12,6,2,0.45)';
    g.fillRect(x0 - 0.012, -h - 0.006, w + 0.03, h * 2 + 0.02);
    if (good === 'wood') {
      for (let k = 0; k < 6; k++) {
        const y = -h + ((k + 0.5) * h) / 3;
        g.fillStyle = k % 2 ? '#8f6236' : '#75491f';
        g.fillRect(x0 + hash(k, 3) * 0.02, y - h / 6.4, w - hash(k, 4) * 0.03, h / 3.2);
        dot(g, x1 - hash(k, 4) * 0.03, y, h / 7, '#d2a873');
      }
    } else if (good === 'pots' || good === 'salt' || good === 'amber' || good === 'dye') {
      const r = h / 2.7, nx = Math.max(2, Math.round(w / (r * 2)));
      for (let k = 0; k < nx; k++) for (let j = -1; j <= 1; j++) {
        const x = x0 + ((k + 0.5) * w) / nx, y = (j * h) / 1.45;
        dot(g, x, y, r * 0.95, 'rgba(30,14,6,0.6)');
        dot(g, x - r * 0.08, y - r * 0.08, r * 0.85, col);
        if (px > 60) dot(g, x - r * 0.08, y - r * 0.08, r * 0.42, 'rgba(40,18,8,0.55)');
      }
    } else if (good === 'stone' || good === 'ore' || good === 'tin' || good === 'tools') {
      const n = Math.max(2, Math.round(w / h));
      for (let k = 0; k < n; k++) for (let j = 0; j < 2; j++) {
        const s = 0.8 + hash(k * 2 + j, 9) * 0.18;
        g.fillStyle = (k + j) % 2 ? col : '#8f887c';
        g.fillRect(x0 + (k * w) / n + 0.004, -h + j * h + 0.004, (w / n) * s, h * s);
        g.fillStyle = 'rgba(255,255,255,0.16)';
        g.fillRect(x0 + (k * w) / n + 0.004, -h + j * h + 0.004, (w / n) * s, h * 0.18);
      }
    } else if (good === 'horses') {
      for (const j of [-1, 1]) {
        g.fillStyle = j < 0 ? '#6b4429' : '#8a6540';
        g.beginPath();
        g.ellipse(x0 + w * 0.45, j * h * 0.48, w * 0.36, h * 0.34, 0, 0, Math.PI * 2);
        g.fill();
        g.beginPath();
        g.ellipse(x0 + w * 0.88, j * h * 0.48, w * 0.13, h * 0.17, 0, 0, Math.PI * 2);
        g.fill();
      }
    } else {
      // sacks, bales and rolled hides under a lashing
      const n = Math.max(2, Math.round(w / (h * 0.95)));
      for (let k = 0; k < n; k++) for (let j = 0; j < 2; j++) {
        const x = x0 + ((k + 0.5) * w) / n, y = (j - 0.5) * h * 0.98;
        g.fillStyle = (k + j) % 3 === 1 ? '#c9ab6c' : col;
        g.beginPath();
        g.ellipse(x, y, (w / n) * 0.5, h * 0.47, (hash(k, j) - 0.5) * 0.3, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = 'rgba(255,240,200,0.18)';
        g.beginPath();
        g.ellipse(x - w * 0.02, y - h * 0.12, (w / n) * 0.3, h * 0.2, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
    if (good !== 'horses' && px > 60) {
      g.strokeStyle = 'rgba(214,190,140,0.8)';
      g.lineWidth = 0.007;
      g.beginPath();
      line(g, x0 + w * 0.33, -h, x0 + w * 0.33, h);
      line(g, x0 + w * 0.7, -h, x0 + w * 0.7, h);
      g.stroke();
    }
  }

  // the boat itself. px: device pixels a boat's length, to leave out what would not show.
  // o.good: what it carries; o.furled: the sail lashed along the yard down the middle; o.net: nets heaped in the stern
  function boat(g, kind, px, o = {}) {
    const K = KIND[kind], w = K.beam / K.len / 2;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    if (kind === 'raft') {
      // logs of uneven length lashed to two cross poles
      const n = 7;
      for (let k = 0; k < n; k++) {
        const y = -w + ((k + 0.5) * w * 2) / n, a = -0.5 + hash(k, 1) * 0.07, b = 0.5 - hash(k, 2) * 0.07, r = w / n;
        g.fillStyle = ['#8a6539', '#7a5630', '#94703f'][k % 3];
        g.fillRect(a, y - r * 0.94, b - a, r * 1.88);
        g.fillStyle = 'rgba(255,226,170,0.2)';
        g.fillRect(a, y - r * 0.6, b - a, r * 0.45);
        g.fillStyle = 'rgba(24,12,4,0.45)';
        g.fillRect(a, y + r * 0.5, b - a, r * 0.44);
        dot(g, b, y, r * 0.85, '#c79c66');
        dot(g, a, y, r * 0.8, '#a88050');
      }
      for (const x of [-0.32, 0.32]) {
        g.fillStyle = '#4e351b';
        g.fillRect(x - 0.022, -w * 1.02, 0.044, w * 2.04);
        g.fillStyle = '#c9b184';
        for (let k = 1; k < n; k++) g.fillRect(x - 0.03, -w + (k * w * 2) / n - 0.007, 0.06, 0.014);
      }
      if (o.good) cargo(g, o.good, -0.22, 0.16, w * 0.62, px);
      return;
    }
    if (kind === 'ferry') {
      // a flat scow with a ramp at each end and a rail each side
      g.fillStyle = '#5a3f24';
      g.fillRect(-0.5, -w * 0.8, 1, w * 1.6);
      g.fillStyle = '#7d5a35';
      g.fillRect(-0.4, -w, 0.8, w * 2);
      for (let k = 0; k < 9; k++) {
        g.fillStyle = k % 2 ? '#a07b4c' : '#93703f';
        g.fillRect(-0.36 + k * 0.08, -w * 0.84, 0.074, w * 1.68);
      }
      g.strokeStyle = 'rgba(30,16,6,0.5)';
      g.lineWidth = 0.01;
      g.beginPath();
      for (const x of [-0.46, -0.42, 0.42, 0.46]) line(g, x, -w * 0.78, x, w * 0.78);
      g.stroke();
      g.strokeStyle = '#4a321a';
      g.lineWidth = 0.035;
      g.beginPath();
      line(g, -0.38, -w * 0.95, 0.38, -w * 0.95);
      line(g, -0.38, w * 0.95, 0.38, w * 0.95);
      g.stroke();
      for (const x of [-0.38, 0, 0.38]) for (const y of [-1, 1]) dot(g, x, y * w * 0.95, 0.03, '#6e4d2a');
      return;
    }
    if (kind === 'dugout' || kind === 'canoe') {
      // one hollowed log: rounded ends, the burnt and scraped inside dark, adze marks along the rim
      hullPath(g, kind, w);
      const c = g.createLinearGradient(0, -w, 0, w);
      c.addColorStop(0, '#a37a4a');
      c.addColorStop(0.5, '#7d5630');
      c.addColorStop(1, '#4e331a');
      g.fillStyle = c;
      g.fill();
      if (px > 50) {
        g.strokeStyle = 'rgba(40,22,8,0.4)';
        g.lineWidth = 0.005;
        g.beginPath();
        for (let k = 0; k < 9; k++) {
          const s = k % 2 ? 1 : -1, x = -0.44 + k * 0.1;
          line(g, x, s * SHAPE[kind](x * 2) * w * 0.9, x + 0.09, s * SHAPE[kind](x * 2 + 0.1) * w * 0.88);
        }
        g.stroke();
      }
      g.save();
      g.scale(0.84, 1);
      hullPath(g, kind, w * 0.76);
      g.restore();
      const d = g.createLinearGradient(0, -w, 0, w);
      d.addColorStop(0, '#24150a');
      d.addColorStop(0.55, '#4a301a');
      d.addColorStop(1, '#6b4a2a');
      g.fillStyle = d;
      g.fill();
      thwarts(g, kind, w * 0.86, kind === 'canoe' ? [-0.3, 0.28] : [-0.22, 0.2], '#8f6a3f');
      if (o.good) cargo(g, o.good, -0.19, 0.17, w * 0.52, px);
      if (o.net) {
        dot(g, 0.31, 0, w * 0.42, '#6b5836'); // a basket for the catch, and the silver in it
        dot(g, 0.31, 0, w * 0.3, '#33281a');
        for (let k = 0; k < 4; k++) {
          g.fillStyle = k % 2 ? '#c4d0d6' : '#93a6b0';
          g.fillRect(0.285 + (k % 2) * 0.02, -0.02 + (k >> 1) * 0.022, 0.032, 0.012);
        }
      }
      return;
    }
    if (kind === 'skiff') {
      plankHull(g, kind, w, px, { side: '#6d4826', rail: '#a47c4c', floor: '#7f5c36' });
      thwarts(g, kind, w, [-0.3, 0.02, 0.24], '#a8814f', 0.034);
      if (o.net) {
        // a brown net heaped forward with its cork floats
        g.fillStyle = '#6a5a3c';
        g.beginPath();
        g.ellipse(0.13, 0, 0.07, w * 0.6, 0.2, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = 'rgba(214,200,160,0.55)';
        g.lineWidth = 0.006;
        g.beginPath();
        for (let k = -2; k <= 2; k++) {
          line(g, 0.07, k * w * 0.2, 0.19, k * w * 0.2 + 0.02);
          line(g, 0.13 + k * 0.022, -w * 0.5, 0.13 + k * 0.022, w * 0.5);
        }
        g.stroke();
        for (let k = 0; k < 6; k++) dot(g, 0.08 + hash(k, 5) * 0.11, (hash(k, 6) - 0.5) * w, 0.011, '#dcc48e');
      }
      dot(g, 0.2, 0, 0.018, '#3a2614'); // the mast's foot
      if (o.furled) furled(g, -0.24, 0.3, 0.02, '#e6dcc2', null, w * 0.42);
      return;
    }
    if (kind === 'trader') {
      plankHull(g, kind, w, px, { side: '#5e3f22', rail: '#9b7343', floor: '#8a6640' });
      // decks fore and aft with an open hold between
      const deck = (a, b) => {
        g.save();
        hullPath(g, kind, w, 0.036);
        g.clip();
        g.fillStyle = '#a57f50';
        g.fillRect(a, -w, b - a, w * 2);
        g.strokeStyle = 'rgba(54,32,12,0.5)';
        g.lineWidth = 0.005;
        g.beginPath();
        for (let x = a; x <= b + 1e-6; x += 0.032) line(g, x, -w, x, w);
        g.stroke();
        g.fillStyle = 'rgba(20,10,4,0.5)';
        g.fillRect(a < 0 ? b : a - 0.014, -w, 0.014, w * 2);
        g.restore();
      };
      deck(-0.48, -0.24);
      deck(0.25, 0.48);
      if (o.good) cargo(g, o.good, -0.2, 0.2, w * 0.6, px);
      else thwarts(g, kind, w, [-0.12, 0.1], '#8a6640');
      // the heavy beams that hold the sides, and the steering oar over the quarter
      g.fillStyle = '#5a3c20';
      for (const x of [-0.235, 0.235]) g.fillRect(x - 0.011, -SHAPE.trader(x * 2) * w - 0.012, 0.022, SHAPE.trader(x * 2) * w * 2 + 0.024);
      g.strokeStyle = '#3e2813';
      g.lineWidth = 0.018;
      g.beginPath();
      line(g, -0.34, w * 0.5, -0.45, w * 1.12);
      g.stroke();
      g.fillStyle = '#4e331a';
      g.beginPath();
      g.ellipse(-0.47, w * 1.22, 0.04, 0.014, 0.9, 0, Math.PI * 2);
      g.fill();
      // coiled rope on the fore deck
      g.strokeStyle = '#d8c290';
      g.lineWidth = 0.007;
      for (const r of [0.012, 0.022]) {
        g.beginPath();
        g.arc(0.34, 0.02, r, 0, Math.PI * 2);
        g.stroke();
      }
      dot(g, 0.06, 0, 0.017, '#3a2614');
      if (o.furled) furled(g, -0.28, 0.3, 0.028, '#ece2c8', null, 0);
      return;
    }
    // a long ship: low and lean, shields along the rail, benches from end to end, a beast's head at the stem
    g.strokeStyle = '#2e1c0d';
    g.lineWidth = 0.026;
    g.beginPath();
    line(g, -0.5, 0, -0.545, 0);
    line(g, 0.48, 0, 0.545, 0);
    g.stroke();
    plankHull(g, kind, w, px, { side: '#4a2f19', rail: '#8a6236', floor: '#75522e' });
    thwarts(g, kind, w, [-0.3, -0.22, -0.14, -0.06, 0.02, 0.1, 0.18, 0.26], '#9a7444', 0.02);
    // the curled stem with its head, gilded eyes and jaw, and the curled tail
    g.fillStyle = '#5a3a1c';
    g.beginPath();
    g.moveTo(0.5, -0.02);
    g.lineTo(0.555, -0.026);
    g.lineTo(0.605, -0.008);
    g.lineTo(0.605, 0.008);
    g.lineTo(0.555, 0.026);
    g.lineTo(0.5, 0.02);
    g.closePath();
    g.fill();
    dot(g, 0.556, -0.014, 0.007, '#e8c24a');
    dot(g, 0.556, 0.014, 0.007, '#e8c24a');
    dot(g, -0.55, 0, 0.02, '#5a3a1c');
    dot(g, -0.55, 0, 0.009, '#c79a4a');
    if (px > 26) {
      const r = 0.024;
      for (let j = 0; j < 9; j++) for (const sd of [-1, 1]) {
        const x = -0.32 + j * 0.078, y = sd * (SHAPE.longship(x * 2) * w - 0.008);
        dot(g, x, y, r, '#24160a');
        dot(g, x, y, r * 0.86, SHIELD[(j * 2 + (sd > 0 ? 3 : 0) + (o.v || 0)) % SHIELD.length]);
        if (px > 90) {
          dot(g, x, y, r * 0.34, '#a4a6ac');
          dot(g, x - r * 0.1, y - r * 0.12, r * 0.14, '#e2e4e8');
        }
      }
    }
    dot(g, 0.04, 0, 0.018, '#24160a');
    if (o.furled) furled(g, -0.24, 0.28, 0.022, '#e4d8bc', '#b0332a', 0);
  }
  // the yard let down along the ship with the sail rolled and lashed to it
  function furled(g, x0, x1, r, col, stripe, y) {
    g.strokeStyle = 'rgba(12,6,2,0.4)';
    g.lineWidth = r * 2;
    g.beginPath();
    line(g, x0 + 0.01, y + 0.012, x1 + 0.01, y + 0.012);
    g.stroke();
    g.strokeStyle = col;
    g.beginPath();
    line(g, x0 + 0.02, y, x1 - 0.02, y);
    g.stroke();
    if (stripe) {
      g.fillStyle = stripe;
      for (let x = x0 + 0.05; x < x1 - 0.03; x += 0.09) g.fillRect(x, y - r, 0.04, r * 2);
    }
    g.strokeStyle = '#3a2614';
    g.lineWidth = r * 0.5;
    g.beginPath();
    line(g, x0, y - r * 0.5, x1, y - r * 0.5);
    for (let x = x0 + 0.06; x < x1; x += 0.11) line(g, x, y - r, x + 0.008, y + r);
    g.stroke();
  }

  // a square sail on its yard, from above and a little ahead: it bellies out along +x from the yard at x = 0.
  // 1 unit across the yard; look 'plain', 'patched' or 'striped'
  function sail(g, look, px) {
    const D = 0.36; // how deep it bellies
    const edge = (k, d) => D * d * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(k), 2.4)), 0.75) + 0.02 * d;
    const n = 20;
    const band = (a, b, d, c) => {
      g.fillStyle = c;
      g.beginPath();
      for (let k = 0; k <= n; k++) {
        const u = a + ((b - a) * k) / n;
        g.lineTo(edge(u, d), u * 0.5);
      }
      g.lineTo(-0.02, b * 0.5);
      g.lineTo(-0.02, a * 0.5);
      g.closePath();
      g.fill();
    };
    const stripes = look === 'striped' ? 9 : look === 'patched' ? 5 : 6;
    for (let j = 0; j < stripes; j++) {
      const a = -1 + (2 * j) / stripes, b = -1 + (2 * (j + 1)) / stripes;
      band(a, b, 1, look === 'striped' ? (j % 2 ? '#efe4ca' : '#b23429') : look === 'patched' && j === 1 ? '#d2bd8e' : j % 2 ? '#efe6cf' : '#e8ddc3');
    }
    // rounded by the light: bright along the belly, dim where it falls away to the yard and the foot
    const sh = g.createLinearGradient(-0.02, 0, D, 0);
    sh.addColorStop(0, 'rgba(40,26,14,0.5)');
    sh.addColorStop(0.35, 'rgba(60,44,26,0.12)');
    sh.addColorStop(0.7, 'rgba(255,252,238,0.3)');
    sh.addColorStop(1, 'rgba(70,56,40,0.35)');
    g.save();
    g.beginPath();
    for (let k = 0; k <= n; k++) {
      const u = -1 + (2 * k) / n;
      g.lineTo(edge(u, 1), u * 0.5);
    }
    g.lineTo(-0.02, 0.5);
    g.lineTo(-0.02, -0.5);
    g.closePath();
    g.clip();
    g.fillStyle = sh;
    g.fillRect(-0.05, -0.5, D + 0.1, 1);
    if (px > 30) {
      // seams between the cloths
      g.strokeStyle = 'rgba(90,70,44,0.35)';
      g.lineWidth = 0.008;
      g.beginPath();
      for (let j = 1; j < stripes; j++) {
        const u = -1 + (2 * j) / stripes;
        line(g, -0.02, u * 0.5, edge(u, 1), u * 0.5);
      }
      g.stroke();
    }
    g.restore();
    g.strokeStyle = 'rgba(70,50,30,0.6)';
    g.lineWidth = 0.01;
    g.beginPath();
    for (let k = 0; k <= n; k++) {
      const u = -1 + (2 * k) / n;
      g.lineTo(edge(u, 1), u * 0.5);
    }
    g.stroke();
    // the yard, thicker in the middle where it is lashed to the mast
    g.lineCap = 'round';
    g.strokeStyle = '#3c2813';
    g.lineWidth = 0.035;
    g.beginPath();
    line(g, -0.02, -0.54, -0.02, 0.54);
    g.stroke();
    g.lineWidth = 0.055;
    g.beginPath();
    line(g, -0.02, -0.2, -0.02, 0.2);
    g.stroke();
    dot(g, -0.03, 0, 0.045, '#6a4a2a');
  }

  // ---------- on the shore ----------
  // these are painted straight into a landing's own picture, one unit a tile

  // a plank walk on piles from (0,0) out along +x, w wide; snow 0..1
  function jetty(g, len, w, snow, i, px) {
    const n = Math.max(3, Math.round(len / 0.19));
    // piles stand out past the planks in pairs
    for (let x = 0.45; x <= len + 0.01; x += 0.85) for (const s of [-1, 1]) {
      dot(g, x + 0.03, s * (w / 2 + 0.05) + 0.03, 0.095, 'rgba(8,20,30,0.4)');
      dot(g, x, s * (w / 2 + 0.05), 0.085, '#4a3219');
      dot(g, x - 0.012, s * (w / 2 + 0.05) - 0.012, 0.055, snow > 0.3 ? '#eef2f6' : '#8d6a40');
    }
    g.fillStyle = '#3a2612';
    g.fillRect(-0.12, -w / 2 + 0.05, len + 0.12, w - 0.1);
    for (let k = 0; k < n; k++) {
      const x = -0.1 + ((len + 0.1) * k) / n, pw = (len + 0.1) / n, v = hash(k + i * 17, 11);
      if (v > 0.965 && k > 2 && k < n - 2) continue; // a board gone here and there
      const out = (hash(k + i * 17, 12) - 0.5) * 0.07;
      g.fillStyle = ['#9c7a4e', '#8b6b43', '#a98659', '#7e613c'][Math.floor(v * 4)];
      g.fillRect(x, -w / 2 + out, pw * 0.88, w);
      if (px > 24) {
        g.fillStyle = 'rgba(255,236,196,0.18)';
        g.fillRect(x, -w / 2 + out, pw * 0.2, w);
      }
      if (snow > 0) {
        g.fillStyle = `rgba(240,245,250,${snow * 0.8})`;
        g.fillRect(x, -w / 2 + out, pw * 0.88, w);
      }
    }
    if (snow > 0.3) {
      // a trodden line down the middle
      g.fillStyle = `rgba(150,128,100,${snow * 0.45})`;
      g.fillRect(-0.1, -w * 0.17, len, w * 0.34);
    }
  }
  // a rack of poles with split fish drying on it, along x
  function rack(g, len, snow, i) {
    g.strokeStyle = 'rgba(20,14,6,0.28)';
    g.lineWidth = 0.2;
    g.beginPath();
    line(g, -len / 2 + 0.06, 0.1, len / 2 + 0.06, 0.1);
    g.stroke();
    g.strokeStyle = '#5c4224';
    g.lineWidth = 0.055;
    g.lineCap = 'round';
    g.beginPath();
    for (const x of [-len / 2, len / 2]) {
      line(g, x - 0.07, -0.27, x + 0.05, 0.27);
      line(g, x + 0.07, -0.27, x - 0.05, 0.27);
    }
    line(g, -len / 2 - 0.1, -0.13, len / 2 + 0.1, -0.13);
    line(g, -len / 2 - 0.1, 0.13, len / 2 + 0.1, 0.13);
    g.stroke();
    if (snow > 0.5) return;
    for (const y of [-0.13, 0.13])
      for (let x = -len / 2 + 0.1; x < len / 2 - 0.04; x += 0.115) {
        const q = hash(Math.round(x * 40) + i, y > 0 ? 21 : 22);
        if (q < 0.12) continue;
        g.fillStyle = q > 0.6 ? '#c9b184' : q > 0.35 ? '#b0bcc0' : '#d6c6a0';
        g.beginPath();
        g.ellipse(x, y + 0.03, 0.036, 0.11, (q - 0.5) * 0.4, 0, Math.PI * 2);
        g.fill();
      }
  }
  // a net spread to dry between poles
  function net(g, w, h, i) {
    g.fillStyle = 'rgba(96,78,48,0.34)';
    g.beginPath();
    g.moveTo(-w / 2, -h / 2);
    g.quadraticCurveTo(0, -h / 2 + 0.12, w / 2, -h / 2 + 0.04);
    g.quadraticCurveTo(w / 2 - 0.08, 0, w / 2 + 0.05, h / 2);
    g.quadraticCurveTo(0, h / 2 - 0.14, -w / 2 + 0.03, h / 2 - 0.05);
    g.quadraticCurveTo(-w / 2 + 0.1, 0, -w / 2, -h / 2);
    g.closePath();
    g.fill();
    g.save();
    g.clip();
    g.strokeStyle = 'rgba(216,200,158,0.6)';
    g.lineWidth = 0.016;
    g.beginPath();
    for (let k = -14; k < 14; k++) {
      line(g, k * 0.12 - h / 2, -h / 2, k * 0.12 + h / 2, h / 2);
      line(g, k * 0.12 + h / 2, -h / 2, k * 0.12 - h / 2, h / 2);
    }
    g.stroke();
    g.restore();
    for (let k = 0; k < 7; k++) dot(g, -w / 2 + 0.05 + (k * (w - 0.05)) / 6, -h / 2 + 0.03 + 0.05 * Math.sin((k / 6) * Math.PI), 0.04, '#d9bf86');
    for (const [x, y] of [[-w / 2, -h / 2], [w / 2, -h / 2 + 0.04], [w / 2 + 0.05, h / 2], [-w / 2 + 0.03, h / 2 - 0.05]]) dot(g, x, y, 0.05, '#4c3419');
  }
  const barrel = (g, x, y, r) => {
    dot(g, x + r * 0.3, y + r * 0.3, r, 'rgba(14,8,2,0.35)');
    dot(g, x, y, r, '#5a3c1e');
    dot(g, x, y, r * 0.78, '#a07a48');
    g.strokeStyle = 'rgba(60,36,14,0.6)';
    g.lineWidth = r * 0.13;
    g.beginPath();
    for (const k of [-0.35, 0, 0.35]) line(g, x + k * r, y - r * 0.65, x + k * r, y + r * 0.65);
    g.stroke();
  };
  const crate = (g, x, y, r, c) => {
    g.fillStyle = 'rgba(14,8,2,0.35)';
    g.fillRect(x - r + r * 0.3, y - r + r * 0.3, r * 2, r * 2);
    g.fillStyle = c || '#96713f';
    g.fillRect(x - r, y - r, r * 2, r * 2);
    g.strokeStyle = '#5a3f20';
    g.lineWidth = r * 0.24;
    g.strokeRect(x - r * 0.88, y - r * 0.88, r * 1.76, r * 1.76);
    g.beginPath();
    line(g, x - r * 0.8, y - r * 0.8, x + r * 0.8, y + r * 0.8);
    g.stroke();
  };
  const sack = (g, x, y, r, a) => {
    g.fillStyle = 'rgba(14,8,2,0.3)';
    g.beginPath();
    g.ellipse(x + r * 0.25, y + r * 0.3, r * 1.2, r * 0.8, a, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#c8aa6c';
    g.beginPath();
    g.ellipse(x, y, r * 1.2, r * 0.8, a, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,244,210,0.3)';
    g.beginPath();
    g.ellipse(x - r * 0.2, y - r * 0.2, r * 0.7, r * 0.35, a, 0, Math.PI * 2);
    g.fill();
  };
  // goods waiting on the shore: n things scattered over about a tile and a half
  function goods(g, n, i) {
    for (let k = 0; k < n; k++) {
      const x = (hash(i + k, 31) - 0.5) * 1.3, y = (hash(i + k, 32) - 0.5) * 0.8, q = hash(i + k, 33);
      if (q < 0.4) barrel(g, x, y, 0.13);
      else if (q < 0.65) crate(g, x, y, 0.13);
      else sack(g, x, y, 0.13, q * 9);
    }
  }
  // a hull keel up on trestles, half its planks renewed, with a heap of shavings
  function repair(g, snow) {
    g.fillStyle = 'rgba(14,8,2,0.3)';
    g.beginPath();
    g.ellipse(0.12, 0.14, 1.25, 0.5, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#4e3519';
    for (const x of [-0.7, 0.6]) g.fillRect(x - 0.05, -0.62, 0.1, 1.24);
    g.save();
    g.scale(2.4, 2.4);
    hullPath(g, 'skiff', 0.19);
    const c = g.createLinearGradient(0, -0.19, 0, 0.19);
    c.addColorStop(0, '#a87f4e');
    c.addColorStop(0.45, '#8c6337');
    c.addColorStop(1, '#4e331a');
    g.fillStyle = c;
    g.fill();
    g.strokeStyle = 'rgba(40,22,8,0.6)';
    g.lineWidth = 0.008;
    for (const k of [0.75, 0.48, 0.22]) {
      hullPath(g, 'skiff', 0.19 * k);
      g.stroke();
    }
    g.fillStyle = 'rgba(214,176,118,0.9)'; // the new strakes, still pale
    g.fillRect(-0.12, -0.125, 0.34, 0.03);
    g.fillRect(-0.02, 0.06, 0.26, 0.03);
    g.strokeStyle = '#3a2410';
    g.lineWidth = 0.02;
    g.beginPath();
    line(g, -0.48, 0, 0.5, 0);
    g.stroke();
    if (snow > 0.2) {
      hullPath(g, 'skiff', 0.15);
      g.fillStyle = `rgba(242,246,250,${snow * 0.8})`;
      g.fill();
    }
    g.restore();
    if (snow < 0.4) for (let k = 0; k < 14; k++) dot(g, -0.4 + hash(k, 41) * 1.1, 0.62 + hash(k, 42) * 0.25, 0.03, '#dcc08a');
  }
  // the treadwheel crane on a town's quay, its arm out over the water along +x
  function crane(g, snow) {
    g.fillStyle = 'rgba(14,8,2,0.35)';
    g.fillRect(-0.62, -0.4, 1.1, 1.0);
    g.fillStyle = '#6a4826';
    g.fillRect(-0.72, -0.5, 1.05, 1.0);
    const c = g.createLinearGradient(0, -0.5, 0, 0.5);
    c.addColorStop(0, '#a9834f');
    c.addColorStop(0.49, '#8f6a3b');
    c.addColorStop(0.51, '#6d4d29');
    c.addColorStop(1, '#5a3e20');
    g.fillStyle = c;
    g.fillRect(-0.68, -0.46, 0.97, 0.92);
    g.strokeStyle = 'rgba(40,24,8,0.4)';
    g.lineWidth = 0.02;
    g.beginPath();
    for (let x = -0.6; x < 0.28; x += 0.11) line(g, x, -0.46, x, 0.46);
    g.stroke();
    if (snow > 0) {
      g.fillStyle = `rgba(242,246,250,${snow * 0.85})`;
      g.fillRect(-0.68, -0.46, 0.97, 0.92);
    }
    g.strokeStyle = '#4a3016';
    g.lineCap = 'round';
    g.lineWidth = 0.13;
    g.beginPath();
    line(g, 0.1, 0, 1.3, 0);
    g.stroke();
    g.strokeStyle = '#8a673a';
    g.lineWidth = 0.06;
    g.beginPath();
    line(g, 0.1, -0.015, 1.3, -0.015);
    line(g, 0.25, -0.3, 0.8, 0);
    line(g, 0.25, 0.3, 0.8, 0);
    g.stroke();
    crate(g, 1.3, 0.02, 0.14, '#a88450');
  }
  // a log ramp down into the water at a ferry's bank, along +x
  function ramp(g, w, snow) {
    for (let k = 0; k < 6; k++) {
      const x = -0.55 + k * 0.17;
      g.fillStyle = 'rgba(14,8,2,0.35)';
      g.fillRect(x + 0.03, -w / 2 + 0.04, 0.15, w);
      g.fillStyle = k % 2 ? '#8a6840' : '#77572f';
      g.fillRect(x, -w / 2, 0.145, w);
      g.fillStyle = snow > 0.3 ? 'rgba(242,246,250,0.75)' : 'rgba(255,230,180,0.2)';
      g.fillRect(x, -w / 2, 0.05, w);
    }
  }

  return { KIND, SHAPE, boat, sail, jetty, rack, net, barrel, crate, sack, goods, repair, crane, ramp, hash, dot };
})();
if (typeof module !== 'undefined') module.exports = BoatArt;
