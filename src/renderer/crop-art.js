// The fields, from the plough to the stubble: fresh tilth, young blades, tall green corn, corn on the turn, ripe
// grain, grain left too long, and the cut field with its sheaves stooked to dry. tribe-map.js says which field
// is where and how far grown; this file says how it looks. It draws in the field's own frame: u along the rows,
// v across them, P pixels a tile. Edges and rows follow the world, so fields that join read as one.
const CropArt = (() => {
  let h = null, vnoise = null;
  function use(fns) {
    h = fns.h;
    vnoise = fns.vnoise;
  }
  const TAU = Math.PI * 2, STOOK_TICKS = 240; // how long the stooks stand after the reaping (half a day)
  const CUT = 0, SOWN = 1, YOUNG = 2, TALL = 3, TURN = 4, RIPE = 5, OLD = 6;
  const stageOf = (r) => (r <= 0 ? CUT : r < 25 ? SOWN : r < 50 ? YOUNG : r < 75 ? TALL : r < 100 ? TURN : r < 140 ? RIPE : OLD);
  const HIGH = [0.08, 0, 0.2, 0.6, 0.9, 1, 0.7]; // how tall each stage stands
  const heightOf = (r) => HIGH[stageOf(r)];
  // each crop's colours as [dark, body, light, the heads]; green while it grows, its own colour when ripe
  const KINDS = {
    wheat: { green: ['#2f5a22', '#4d7f30', '#7ba84a'], turn: ['#6c7a2c', '#a39a42', '#d0c069', '#dccb78'], ripe: ['#8d6424', '#c4933c', '#e6bd62', '#f6dc92'] },
    barley: { green: ['#3d6a34', '#649446', '#9cbc6c'], turn: ['#848644', '#b8ac5e', '#dccf90', '#e9dfa8'], ripe: ['#987a42', '#cfb06a', '#ecd79c', '#fbefc6'] },
    emmer: { green: ['#2c5530', '#467838', '#6f9c50'], turn: ['#74702e', '#a48a44', '#c9a861', '#d8b872'], ripe: ['#7c5528', '#b58544', '#d3a968', '#e6c691'] },
    beans: { green: ['#1f4a26', '#366b34', '#5c9150'], turn: ['#33502a', '#55703a', '#7f9450', '#8f8a50'], ripe: ['#3a2a1c', '#5f4a30', '#86704a', '#2a1e16'] },
  };
  const OLD_COL = ['#6a5c3c', '#978455', '#b8a678', '#cbbd94'];
  const kindFor = (block, beans) => {
    const q = h(block, 33);
    return beans && q < 0.24 ? 'beans' : q < 0.62 ? 'wheat' : q < 0.84 ? 'barley' : 'emmer';
  };

  // the outline: straight through where the next tile is the same field, wandering where the field ends
  const inset = (a, b, k) => 0.035 + 0.1 * vnoise(a * 1.6, b * 0.9, k);
  function outline(c, P, f, grow) {
    const { u: U, v: V, L, R, A, B } = f, n = P >= 20 ? 6 : 3;
    // where two free edges meet the corner is rounded off
    const turn = (t, lo, hi) => (lo ? Math.max(0, 0.2 - t) ** 2 : 0) + (hi ? Math.max(0, t - 0.8) ** 2 : 0);
    const top = (t) => (A ? 0 : inset(U + t, V, 91) + turn(t, !L, !R) - grow) * P;
    const low = (t) => (B ? 1 : 1 - inset(U + t, V + 1, 92) - turn(t, !L, !R) + grow) * P;
    const left = (t) => (L ? 0 : inset(V + t, U, 93) + turn(t, !A, !B) - grow) * P;
    const right = (t) => (R ? 1 : 1 - inset(V + t, U + 1, 94) - turn(t, !A, !B) + grow) * P;
    c.beginPath();
    const x0 = left(0), x1 = right(0), x2 = right(1), x3 = left(1), span = (a, b, t) => a + (b - a) * t;
    for (let k = 0; k <= n; k++) c.lineTo(span(x0, x1, k / n), top(k / n));
    for (let k = 1; k < n; k++) c.lineTo(right(k / n), k / n * P);
    for (let k = n; k >= 0; k--) c.lineTo(span(x3, x2, k / n), low(k / n));
    for (let k = n - 1; k > 0; k--) c.lineTo(left(k / n), k / n * P);
    c.closePath();
  }

  // many short strokes of one colour in one go: each [u, v, du, dv]
  function strokes(c, list, col, w) {
    if (!list.length) return;
    c.strokeStyle = col;
    c.lineWidth = w;
    c.beginPath();
    for (const [x, y, dx, dy] of list) {
      c.moveTo(x, y);
      c.lineTo(x + dx, y + dy);
    }
    c.stroke();
  }
  function soil(c, P, f, n, stage) {
    const d = P / n, wet = stage === SOWN;
    const q = 0.92 + 0.16 * h(f.block, 5), rgb = wet ? [98, 70, 45] : stage === CUT ? [139, 112, 72] : [108, 82, 53];
    c.fillStyle = `rgb(${rgb.map((x) => Math.round(x * q)).join()})`;
    c.fillRect(-P * 0.1, -P * 0.1, P * 1.2, P * 1.2);
    // damp hollows and dry rises, wandering across the whole field
    const g = P >= 20 ? 5 : 2;
    for (let a = 0; a < g; a++)
      for (let b = 0; b < g; b++) {
        const w = vnoise((f.u + a / g) * 0.9, (f.v + b / g) * 0.9, 95) - 0.5;
        c.fillStyle = w < 0 ? `rgba(44,28,14,${(-w * 0.4).toFixed(3)})` : `rgba(255,232,190,${(w * 0.26).toFixed(3)})`;
        c.fillRect((a * P) / g, (b * P) / g, P / g + 0.5, P / g + 0.5);
      }
    const deep = wet ? 1 : stage === CUT ? 0.35 : 0.7;
    for (let k = 0; k < n; k++) {
      const v = k * d;
      c.fillStyle = `rgba(46,29,15,${0.36 * deep})`;
      c.fillRect(0, v - d * 0.12, P, d * 0.3);
      c.fillStyle = `rgba(255,222,176,${0.15 * deep})`;
      c.fillRect(0, v + d * 0.32, P, d * 0.2);
    }
  }

  // one stook: sheaves leaned together, seen from above, the ears meeting in the middle
  function stook(c, x, y, z, i, col, snow) {
    c.fillStyle = 'rgba(30,20,8,0.34)';
    c.beginPath();
    c.ellipse(x + z * 0.36, y + z * 0.36, z * 1.05, z * 0.9, 0.78, 0, TAU);
    c.fill();
    c.fillStyle = col[0];
    c.beginPath();
    c.arc(x, y, z * 0.9, 0, TAU);
    c.fill();
    const n = 10, a0 = h(i, 61) * TAU;
    for (let k = 0; k < n; k++) {
      const a = a0 + (k / n) * TAU, ca = Math.cos(a), sa = Math.sin(a), lit = -ca - sa, w = z * 0.23, r = z * (0.9 + h(i, 62 + k) * 0.2);
      c.fillStyle = lit > 0.5 ? col[2] : lit > -0.6 ? col[1] : col[0];
      c.beginPath();
      c.moveTo(x - sa * w * 0.3, y + ca * w * 0.3);
      c.lineTo(x + ca * r - sa * w, y + sa * r + ca * w);
      c.lineTo(x + ca * r + sa * w, y + sa * r - ca * w);
      c.lineTo(x + sa * w * 0.3, y - ca * w * 0.3);
      c.fill();
    }
    c.fillStyle = col[3];
    for (let k = 0; k < 6; k++) {
      const a = a0 + k * 1.05, q = z * 0.2;
      c.beginPath();
      c.arc(x + Math.cos(a) * q - z * 0.06, y + Math.sin(a) * q - z * 0.06, z * 0.15, 0, TAU);
      c.fill();
    }
    if (snow > 0.2) {
      c.fillStyle = `rgba(240,245,250,${(snow * 0.8).toFixed(2)})`;
      c.beginPath();
      c.arc(x - z * 0.12, y - z * 0.12, z * 0.6, 0, TAU);
      c.fill();
    }
  }

  // f: u, v the tile in the field's frame; i its number; r how far grown; kind; block; L R A B whether the same field
  // runs on that way; sL sR sA sB whether it is as far grown there; hl, ha how tall the crop stands to the left and above; stooks; snow 0..1
  function field(c, P, f) {
    const { i, r, snow } = f, stage = stageOf(r), K = KINDS[f.kind], fine = P >= 20, n = fine ? 6 : 4, d = P / n, high = HIGH[stage];
    const col = stage === OLD ? OLD_COL : stage === RIPE || stage === CUT ? K.ripe : stage === TURN ? K.turn : K.green;
    const free = !(f.L && f.R && f.A && f.B);
    if (free) {
      // tall corn throws its shadow on the grass beyond, and the plough leaves a rim of trodden earth
      if (high > 0.3 && !(f.R && f.B)) {
        c.save();
        c.translate(P * 0.09 * high, P * 0.09 * high);
        outline(c, P, f, 0);
        c.fillStyle = 'rgba(18,20,8,0.3)';
        c.fill();
        c.restore();
      }
      outline(c, P, f, 0.03);
      c.fillStyle = snow > 0.5 ? 'rgba(150,142,132,0.3)' : 'rgba(84,62,34,0.42)';
      c.fill();
    }
    c.save();
    if (free) outline(c, P, f, 0);
    else {
      c.beginPath();
      c.rect(0, 0, P, P);
    }
    c.clip();
    c.lineCap = 'butt';
    soil(c, P, f, n, stage);
    const bean = f.kind === 'beans', lay = [], mid = [], lit = [], ears = [];
    const blade = (x, y, len, ang, q) => (q < 0.36 ? lay : q < 0.7 ? mid : lit).push([x, y, Math.cos(ang) * len, Math.sin(ang) * len]);
    if (stage === CUT) {
      // stubble in its rows, with loose straw between and a few weeds coming through
      for (let k = 0; k < n; k++) {
        const v = (k + 0.5) * d;
        c.fillStyle = bean ? 'rgba(94,72,44,0.5)' : 'rgba(214,182,112,0.42)';
        c.fillRect(0, v - d * 0.26, P, d * 0.52);
        if (fine) for (let j = 0; j < 11; j++) blade(((j + h(i, 300 + k * 41 + j)) / 11) * P, v + (h(i, 700 + k * 41 + j) - 0.5) * d * 0.4, P * 0.028, -0.9, h(i, 900 + k * 41 + j));
      }
      if (fine) {
        for (let k = 0; k < 16; k++) blade(h(i, 400 + k) * P, h(i, 420 + k) * P, P * (0.05 + h(i, 440 + k) * 0.06), h(i, 460 + k) * Math.PI, 0.5 + h(i, 480 + k) * 0.5);
        strokes(c, lay, col[0], P * 0.022);
        strokes(c, mid, col[1], P * 0.024);
        strokes(c, lit, col[2], P * 0.02);
        const weeds = [];
        for (let k = 0; k < 7; k++) if (h(i, 500 + k) < 0.6) for (let b = -1; b < 2; b++) weeds.push([h(i, 510 + k) * P, h(i, 520 + k) * P, b * P * 0.02, -P * 0.035]);
        if (snow < 0.3) strokes(c, weeds, '#5f7d38', P * 0.016);
      }
    } else if (stage === SOWN) {
      if (fine) {
        // clods and crumbs, darker on their far side, and the first green needles through the tilth
        const dark = [], pale = [];
        for (let k = 0; k < 30; k++) {
          const x = h(i, 40 + k) * P, y = (Math.floor(h(i, 80 + k) * n) + 0.58) * d + (h(i, 120 + k) - 0.5) * d * 0.5, z = P * (0.014 + h(i, 160 + k) * 0.02);
          dark.push([x + z * 0.3, y + z * 0.4, z * 1.2, 0]);
          pale.push([x, y, z, 0]);
        }
        strokes(c, dark, 'rgba(38,24,12,0.6)', P * 0.022);
        strokes(c, pale, 'rgba(158,122,84,0.75)', P * 0.018);
        for (let k = 0; k < n; k++) for (let j = 0; j < 5; j++) if (h(i, 200 + k * 9 + j) < 0.5) lit.push([((j + h(i, 230 + k * 9 + j)) / 5) * P, (k + 0.55) * d, P * 0.006, -P * 0.024]);
        if (snow < 0.3) strokes(c, lit, K.green[2], P * 0.013);
      }
    } else {
      // the standing crop: rows of tufts at first, closing over until only the grain itself shows
      // where the crop beside it is younger or older, a bare furrow wanders between the two
      const plot = { u: f.u, v: f.v, L: f.sL, R: f.sR, A: f.sA, B: f.sB };
      c.save();
      if (!(f.sL && f.sR && f.sA && f.sB)) {
        if (high > 0.3) {
          c.save();
          c.translate(P * 0.06 * high, P * 0.06 * high);
          outline(c, P, plot, 0);
          c.fillStyle = 'rgba(24,18,6,0.34)';
          c.fill();
          c.restore();
        }
        outline(c, P, plot, 0);
        c.clip();
      }
      const fill = stage === YOUNG ? 0.34 : stage === TALL ? 0.8 : 1, bw = d * fill;
      for (let k = 0; k < n; k++) {
        const v = (k + 0.5) * d;
        c.fillStyle = `rgba(24,18,6,${stage >= TURN ? 0.16 : 0.34})`;
        c.fillRect(0, v - bw / 2 + d * 0.13, P, bw);
        c.fillStyle = col[1];
        c.globalAlpha = stage === YOUNG ? 0.7 : 1;
        c.fillRect(0, v - bw / 2, P, bw);
        c.globalAlpha = 1;
        if (!fine) {
          c.globalAlpha = 0.5;
          c.fillStyle = col[2];
          c.fillRect(0, v - bw / 2, P, bw * 0.4);
          c.globalAlpha = 1;
        }
      }
      if (fine && bean) {
        // beans: leafy clumps, black-spotted white flowers, then dry pods
        for (const [t, z, dx] of [[0, 0.62, 0.12], [1, 0.52, 0], [2, 0.3, -0.12]]) {
          c.fillStyle = col[t];
          c.beginPath();
          for (let k = 0; k < n; k++)
            for (let j = 0; j < 7; j++) {
              const x = ((j + h(i, 300 + k * 41 + j) * 0.8) / 7) * P + dx * d, y = (k + 0.5) * d + (h(i, 700 + k * 41 + j) - 0.5) * d * 0.3 + dx * d, q = d * z * (stage === YOUNG ? 0.45 : 0.85);
              c.moveTo(x + q, y);
              c.arc(x, y, q, 0, TAU);
            }
          c.fill();
        }
        if (stage >= TALL) for (let k = 0; k < 26; k++) (stage === TALL ? ears : lay).push([h(i, 540 + k) * P, h(i, 580 + k) * P, P * 0.022, stage === TALL ? 0 : P * 0.03]);
        strokes(c, ears, '#f2efe4', P * 0.022);
        strokes(c, lay, col[3], P * 0.016);
      } else if (fine) {
        // every stalk leans with the wind that has been over the field, so the light runs across it in waves
        const per = stage === YOUNG ? 9 : 13, two = stage === YOUNG ? 1 : 2;
        for (let k = 0; k < n * two; k++)
          for (let j = 0; j < per; j++) {
            const s = k * 41 + j, x = ((j + h(i, 300 + s)) / per) * P, y = ((k + 0.5) / two) * d + (h(i, 1300 + s) - 0.5) * d * (two === 1 ? 0.3 : 0.6), wave = vnoise((f.u + x / P) * 1.3, (f.v + y / P) * 1.3, 96);
            if (stage === YOUNG) {
              for (let b = -1; b < 2; b++) blade(x, y + d * 0.1, P * 0.05, -Math.PI / 2 + b * 0.6 + (wave - 0.5), h(i, 2300 + s * 3 + b));
              continue;
            }
            const fell = stage === OLD && wave > 0.5, ang = (fell ? 0.4 : -1) + (wave - 0.5) * (stage === OLD ? 5 : 1.8), q = h(i, 2300 + s) * 0.6 + wave * 0.42;
            const len = P * (fell ? 0.12 : 0.075);
            blade(x, y, len, ang, q);
            if (stage >= TURN && h(i, 3300 + s) < 0.5) ears.push([x + Math.cos(ang) * len * 0.6, y + Math.sin(ang) * len * 0.6, Math.cos(ang) * P * 0.036, Math.sin(ang) * P * 0.036]);
          }
        const w = P * (stage === YOUNG ? 0.018 : 0.024);
        strokes(c, lay, col[0], w);
        strokes(c, mid, stage === YOUNG ? col[1] : col[1], w * 1.1);
        strokes(c, lit, col[2], w);
        strokes(c, ears, col[3], P * 0.026);
        if ((stage === TURN || stage === TALL) && snow < 0.1 && h(f.block, 34) < 0.6)
          // poppies and cornflowers among the corn, thickest toward the edge
          for (let k = 0; k < 6; k++) {
            if (h(i, 640 + k) > (free ? 0.6 : 0.28)) continue;
            c.fillStyle = h(i, 650 + k) < 0.68 ? '#cc3a28' : '#5a74cc';
            c.beginPath();
            c.arc(h(i, 660 + k) * P, h(i, 670 + k) * P, P * 0.02, 0, TAU);
            c.fill();
          }
      }
      // the lit brow of the crop along its near edges, and the stalks in shade along the far ones
      const e = P * 0.07 * high;
      if (high > 0.3) {
        c.fillStyle = 'rgba(255,246,206,0.2)';
        if (!f.sL) c.fillRect(0, 0, P * 0.07 + e, P);
        if (!f.sA) c.fillRect(0, 0, P, P * 0.07 + e);
        c.fillStyle = 'rgba(38,26,6,0.3)';
        if (!f.sR) c.fillRect(P * 0.93 - e, 0, P, P);
        if (!f.sB) c.fillRect(0, P * 0.93 - e, P, P);
      }
      c.restore();
    }
    // a taller crop next door throws its shade over this one
    for (const [other, along] of [[f.hl, 0], [f.ha, 1]]) {
      const k = other - high;
      if (k < 0.15) continue;
      for (const [w, a] of [[0.2, 0.13], [0.11, 0.2]]) {
        c.fillStyle = `rgba(26,18,6,${a})`;
        if (along) c.fillRect(0, 0, P, P * w * k);
        else c.fillRect(0, 0, P * w * k, P);
      }
    }
    if (snow > 0) snowOn(c, P, f, n, d, stage, col, fine);
    if (stage === CUT && f.stooks && !bean) for (const [x, y] of stooksIn(f)) stook(c, x * P, y * P, P * (fine ? 0.15 : 0.18), i * 3 + (x > 0.5 ? 1 : 0), col, snow);
    c.restore();
  }
  // where a field's stooks stand: two to a tile, in a line down the field
  const stooksIn = ({ i }) => [[0.27, 65], [0.75, 67]].map(([x, k]) => [x + (h(i, k) - 0.5) * 0.12, 0.5 + (h(i, k + 1) - 0.5) * 0.24]);
  // snow lies in the furrows and between the rows; what stands above it shows through
  function snowOn(c, P, f, n, d, stage, col, fine) {
    const { i, snow } = f, tall = HIGH[stage];
    c.fillStyle = `rgba(232,239,246,${(snow * (0.94 - tall * 0.17)).toFixed(2)})`;
    c.fillRect(0, 0, P, P);
    const show = [], drift = [];
    for (let k = 0; k < n; k++) {
      const v = (k + 0.5) * d;
      c.fillStyle = stage === SOWN ? 'rgba(92,70,50,0.36)' : `rgba(150,160,178,${0.2 + tall * 0.1})`;
      c.fillRect(0, v + d * 0.18, P, d * (stage === SOWN ? 0.16 : 0.12));
      if (!fine) {
        if (stage > SOWN) {
          c.globalAlpha = 0.55;
          c.fillStyle = col[1];
          c.fillRect(0, v - d * 0.1, P, d * 0.24);
          c.globalAlpha = 1;
        }
        continue;
      }
      const per = stage === SOWN ? 5 : 12;
      for (let j = 0; j < per; j++) {
        const s = k * 41 + j, x = ((j + h(i, 300 + s)) / per) * P, y = v + (h(i, 700 + s) - 0.5) * d * 0.4;
        if (h(i, 1500 + s) < 0.35 + 0.4 * vnoise((f.u + x / P) * 1.4, (f.v + y / P) * 1.4, 97)) show.push([x, y, P * 0.012, -P * (0.025 + tall * 0.035)]);
        else if (tall > 0.3) drift.push([x, y, P * 0.05, 0]);
      }
    }
    if (stage === SOWN) strokes(c, show, 'rgba(84,62,42,0.7)', P * 0.022);
    else strokes(c, show, stage === CUT ? '#a58a54' : col[1], P * 0.022);
    strokes(c, drift, 'rgba(246,249,253,0.75)', P * 0.035);
  }
  return { use, field, stageOf, heightOf, kindFor, STOOK_TICKS };
})();
