// How homes look, from a shelter of boughs to a timbered town house. Everything here paints one still
// picture (tribe-map.js keeps it and stamps it down each frame), in tiles, around the middle of the home,
// front towards +y. The light always falls from the top left of the screen, however the house is turned.
const HomeArt = (() => {
  const TAU = Math.PI * 2;
  function hash(a, b) {
    let n = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  // tiles tall, for the shadow each one throws
  const TALL = { bough: 0.3, tent: 0.55, lodge: 0.45, round: 0.55, flat: 0.42, cob: 0.5, stone: 0.65, court: 0.55, timber: 0.9, yurt: 0.42 };
  const TOWN_W = [0.72, 0.94, 0.98]; // a town home's width by how well off the family is

  // which kind of home a family of this people builds. know(id) says what the people have learned
  function kindOf(b, town, know) {
    const w = b.w || 0;
    if (b.style === 'hide') {
      // tents belong to people who still move about; once they farm they build round houses of wattle and thatch
      if (town || know('farming')) return 'round';
      return w === 0 || !know('hides') ? 'bough' : w === 2 ? 'lodge' : 'tent';
    }
    if (b.style === 'mud') return town || know('heavyplough') ? 'cob' : 'flat';
    if (town && know('guilds') && hash(b.id, 5) < 0.75) return 'timber';
    return w === 2 && hash(b.id, 6) < 0.6 ? 'court' : 'stone';
  }

  // ---- the painter's state for the picture being painted ----
  let g, S, id, sn, rot, fine, q;
  const h = (k) => hash(id, k);
  const r = () => hash(id, 1000 + q++);
  const px = (t, min = 1) => Math.max(min / S, t); // a line t tiles wide, never thinner than min pixels
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, a).toFixed(3)})`;
  const shift = (c, d) => c.map((v) => Math.max(0, Math.min(255, v + d)));
  // a surface sloping down towards (nx, ny) in the house's own directions, lit from the top left, under the snow.
  // keep: how much of the snow stays on it (steep and slippery roofs hold less)
  function lit(c, nx, ny, steep = 1, keep = 1) {
    const l = Math.hypot(nx, ny) || 1, wx = (nx * Math.cos(rot) - ny * Math.sin(rot)) / l, wy = (nx * Math.sin(rot) + ny * Math.cos(rot)) / l;
    const f = nx || ny ? (-0.6 * wx - 0.8 * wy) * steep : 0, k = Math.min(0.92, sn * keep), up = 1 + f * 0.24;
    return c.map((v, i) => Math.max(0, Math.min(255, v * up * (1 - k) + (i === 2 ? 246 : i ? 239 : 234) * (1 + f * (i === 2 ? 0.08 : 0.13)) * k)));
  }
  const css = (c) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
  function poly(P) {
    g.beginPath();
    for (let i = 0; i < P.length; i++) i ? g.lineTo(P[i][0], P[i][1]) : g.moveTo(P[i][0], P[i][1]);
    g.closePath();
  }
  function fill(P, c) {
    poly(P);
    g.fillStyle = c;
    g.fill();
  }
  function box(x, y, w, d, c) {
    g.fillStyle = c;
    g.fillRect(x, y, w, d);
  }
  function dot(x, y, rr, c) {
    g.fillStyle = c;
    g.beginPath();
    g.arc(x, y, rr, 0, TAU);
    g.fill();
  }
  function line(P, c, w) {
    g.strokeStyle = c;
    g.lineWidth = w;
    g.beginPath();
    for (let i = 0; i < P.length; i++) i ? g.lineTo(P[i][0], P[i][1]) : g.moveTo(P[i][0], P[i][1]);
    g.stroke();
  }
  // many short strokes in one go: [x1, y1, x2, y2]
  function strokes(L, c, w) {
    g.strokeStyle = c;
    g.lineWidth = w;
    g.beginPath();
    for (const [a, b, x, y] of L) {
      g.moveTo(a, b);
      g.lineTo(x, y);
    }
    g.stroke();
  }

  // ---- roofs ----
  const THATCH = [[196, 162, 100], [180, 148, 92], [166, 138, 92], [206, 174, 112], [158, 134, 98]];
  const TILE = [[154, 88, 66], [140, 78, 60], [166, 104, 78], [132, 82, 68]], SLATE = [[104, 110, 122], [92, 100, 108]];
  // One slope of a roof: polygon P falling towards (nx, ny), with its thatch or tiles laid along the eave.
  // seed keeps two slopes of a roof from having the same straws.
  function slope(P, nx, ny, mat, base) {
    const c = lit(base, nx, ny, 1, mat === 'thatch' ? 1.05 : 0.95), bare = 1 - Math.min(1, sn * 1.1);
    // u runs along the eave, v down the slope
    const us = P.map(([x, y]) => -x * ny + y * nx), vs = P.map(([x, y]) => x * nx + y * ny);
    const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
    const at = (u, v) => [-u * ny + v * nx, u * nx + v * ny];
    const [ax, ay] = at(0, v0), [bx, by] = at(0, v1), G = g.createLinearGradient(ax, ay, bx, by);
    G.addColorStop(0, css(shift(c, 10)));
    G.addColorStop(0.75, css(c));
    G.addColorStop(1, css(shift(c, -16)));
    fill(P, G);
    if (!fine) return;
    g.save();
    poly(P);
    g.clip();
    const seg = (ua, va, ub, vb) => [...at(ua, va), ...at(ub, vb)];
    if (mat === 'thatch') {
      const step = Math.max(2 / S, 0.024), course = 0.13, dark = [], pale = [], lip = [];
      for (let v = v0, i = 0; v < v1; v += course, i++) {
        for (let u = u0 + r() * step; u < u1; u += step * (0.6 + r() * 0.9)) {
          const a = v + (r() - 0.3) * course * 0.4;
          (r() < 0.5 ? dark : pale).push(seg(u, a, u + (r() - 0.5) * step, a + course * (0.5 + r() * 0.6)));
        }
        // the ragged lower edge of the course above, in its own shade
        if (i) for (let u = u0; u < u1; u += 0.05) lip.push(seg(u, v + (r() - 0.5) * 0.016, u + 0.055, v + (r() - 0.5) * 0.016));
      }
      if (bare > 0.03) {
        strokes(dark, `rgba(74,48,18,${(0.26 * bare).toFixed(3)})`, px(0.009, 0.8));
        strokes(pale, `rgba(255,234,176,${(0.3 * bare).toFixed(3)})`, px(0.009, 0.8));
        strokes(lip, `rgba(66,42,16,${(0.22 * bare).toFixed(3)})`, px(0.018));
        // moss where the damp lies, and a patch of fresh straw
        for (let k = 0; k < 3; k++) {
          const [x, y] = at(u0 + r() * (u1 - u0), v1 - r() * r() * (v1 - v0) * 0.7), R = 0.04 + r() * 0.07;
          for (let j = 0; j < 5; j++) dot(x + (r() - 0.5) * R * 2, y + (r() - 0.5) * R * 2, R * (0.3 + r() * 0.4), `rgba(92,110,52,${(0.22 * bare).toFixed(3)})`);
        }
      }
    } else {
      const slate = mat === 'slate', ch = slate ? 0.058 : 0.068, tw = slate ? 0.06 : 0.056, up = [], down = [];
      for (let v = v1, i = 0; v > v0 - ch; v -= ch, i++) {
        up.push(seg(u0, v, u1, v));
        for (let u = u0 - (i % 2) * tw * 0.5; u < u1; u += tw) {
          down.push(seg(u, v - ch, u, v));
          const k = r();
          if (k > 0.34 || bare < 0.05) continue;
          const [x, y] = at(u + tw / 2, v - ch / 2), H = Math.abs(ny) > 0.5;
          box(x - (H ? tw : ch) / 2, y - (H ? ch : tw) / 2, H ? tw : ch, H ? ch : tw, k < 0.15 ? `rgba(255,206,160,${(0.2 * bare).toFixed(3)})` : k < 0.3 ? `rgba(40,14,8,${(0.2 * bare).toFixed(3)})` : `rgba(120,124,70,${(0.3 * bare).toFixed(3)})`);
        }
      }
      strokes(up, slate ? `rgba(16,20,30,${(0.1 + 0.3 * bare).toFixed(3)})` : `rgba(60,18,8,${(0.08 + 0.32 * bare).toFixed(3)})`, px(0.013));
      if (bare > 0.05) strokes(down, slate ? `rgba(16,20,30,${(0.2 * bare).toFixed(3)})` : `rgba(60,18,8,${(0.22 * bare).toFixed(3)})`, px(0.008, 0.7));
    }
    g.restore();
  }
  // the ridge of a roof from a to b, or a hip
  function ridge(a, b, mat, base, w = 0.05) {
    const bare = 1 - Math.min(1, sn), L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.01) return;
    const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L, c = lit(shift(base, mat === 'thatch' ? -14 : -8), 0, 0);
    g.lineCap = 'round';
    line([a, b], css(shift(c, -34)), px(w * 1.35));
    line([a, b], css(shift(c, 14)), px(w * 0.8));
    if (fine && bare > 0.1) {
      // round cap tiles, or the hazel spars that pin a thatched ridge, crossed over it
      const T = [], st = mat === 'thatch' ? 0.075 : 0.06;
      for (let d = st / 2, k = 0; d < L; d += st, k++) {
        const x = a[0] + ((b[0] - a[0]) * d) / L, y = a[1] + ((b[1] - a[1]) * d) / L, o = mat === 'thatch' ? (k % 2 ? 1 : -1) * st * 0.4 : 0, z = w * 0.55;
        T.push([x - nx * z - ny * o, y - ny * z + nx * o, x + nx * z + ny * o, y + ny * z - nx * o]);
      }
      strokes(T, `rgba(50,26,10,${(0.5 * bare).toFixed(3)})`, px(0.01, 0.8));
    }
    g.lineCap = 'butt';
  }
  // A pitched roof over x0..x1, y0..y1. Its ridge runs along x or along y; h0 and h1 are how far each end is
  // hipped in (0 is a plain gable). Returns the ends of the ridge.
  function pitched(x0, y0, x1, y1, along, h0, h1, mat, base) {
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, X = along === 'x';
    const a = X ? [x0 + h0, my] : [mx, y0 + h0], b = X ? [x1 - h1, my] : [mx, y1 - h1];
    const A = [x0, y0], B = [x1, y0], C = [x1, y1], D = [x0, y1];
    if (X) {
      slope([A, B, b, a], 0, -1, mat, base);
      slope([D, C, b, a], 0, 1, mat, base);
      if (h0) slope([A, a, D], -1, 0, mat, base);
      if (h1) slope([B, b, C], 1, 0, mat, base);
    } else {
      slope([A, a, b, D], -1, 0, mat, base);
      slope([B, a, b, C], 1, 0, mat, base);
      if (h0) slope([A, a, B], 0, -1, mat, base);
      if (h1) slope([D, b, C], 0, 1, mat, base);
    }
    const eave = css(shift(lit(base, 0, 0), -62));
    g.lineJoin = 'round';
    poly([A, B, C, D]);
    g.strokeStyle = eave;
    g.lineWidth = px(0.018);
    g.stroke();
    if (h0) { ridge(a, A, mat, base, 0.036); ridge(a, X ? D : B, mat, base, 0.036); }
    if (h1) { ridge(b, C, mat, base, 0.036); ridge(b, X ? B : D, mat, base, 0.036); }
    ridge(a, b, mat, base);
    return [a, b];
  }

  // ---- the parts of a front wall ----
  function door(x, y, w, d, c = '#4a3220') {
    box(x - w / 2 - 0.014, y - 0.012, w + 0.028, d + 0.012, '#2a1c12');
    box(x - w / 2, y, w, d, c);
    if (!fine) return;
    strokes([[x - w / 6, y, x - w / 6, y + d], [x + w / 6, y, x + w / 6, y + d]], 'rgba(0,0,0,0.35)', px(0.008, 0.7));
    box(x - w * 0.62, y + d, w * 1.24, 0.028, css(lit([164, 156, 142], 0, 0, 1, 0.6))); // the step
  }
  const PAINT = ['#4f6b4a', '#45617c', '#7d4030', '#75583a', '#8a7440'];
  function windowIn(x, y, w, d) {
    box(x - w / 2 - 0.01, y - 0.008, w + 0.02, d + 0.016, 'rgba(40,28,18,0.8)');
    box(x - w / 2, y, w, d, '#1d1712');
    if (!fine) return;
    const c = PAINT[(h(31) * PAINT.length) | 0];
    box(x - w * 1.02, y, w * 0.44, d, c);
    box(x + w * 0.58, y, w * 0.44, d, c);
    box(x - w * 0.7, y + d, w * 1.4, 0.014, 'rgba(240,230,205,0.5)');
  }
  function wall(x0, y0, x1, y1, c, kind) {
    const G = g.createLinearGradient(0, y0, 0, y1);
    G.addColorStop(0, css(shift(c, -34))); // in the shade of the eave
    G.addColorStop(0.45, css(c));
    G.addColorStop(1, css(shift(c, -12)));
    box(x0, y0, x1 - x0, y1 - y0, G);
    if (!fine) return;
    if (kind === 'stone') {
      const L = [], c1 = 0.05, bw = 0.1;
      for (let y = y0 + c1, i = 0; y < y1 + c1; y += c1, i++) {
        if (y < y1) L.push([x0, y, x1, y]);
        for (let x = x0 + (i % 2 ? bw / 2 : bw); x < x1; x += bw * (0.8 + r() * 0.4)) L.push([x, y - c1, x, Math.min(y1, y)]);
      }
      strokes(L, 'rgba(40,34,26,0.32)', px(0.008, 0.7));
    } else if (kind === 'timber') {
      const L = [[x0, y0 + 0.012, x1, y0 + 0.012], [x0, y1 - 0.012, x1, y1 - 0.012]], n = Math.max(3, Math.round((x1 - x0) / 0.17));
      for (let k = 0; k <= n; k++) {
        const x = x0 + 0.012 + ((x1 - x0 - 0.024) * k) / n;
        L.push([x, y0, x, y1]);
        if (k === 1) L.push([x, y0, x - (x1 - x0) / n, y1]);
        if (k === n - 1) L.push([x, y0, x + (x1 - x0) / n, y1]);
      }
      strokes(L, '#46301f', px(0.022));
    }
  }
  function chimney(x, y, z, stone) {
    const c = stone ? [146, 140, 130] : [156, 92, 70], R = z * 1.9, G = g.createRadialGradient(x, y, z * 0.4, x, y, R);
    G.addColorStop(0, 'rgba(24,18,12,0.38)'); // soot on the roof about it, and the roof warm enough to melt the snow
    G.addColorStop(1, 'rgba(24,18,12,0)');
    g.fillStyle = G;
    g.fillRect(x - R, y - R, R * 2, R * 2);
    g.save();
    g.translate(x, y);
    box(-z / 2 + z * 0.12, -z / 2 + z * 0.2, z, z, css(shift(c, -52)));
    box(-z / 2, -z / 2, z, z, css(lit(c, 0, 0, 1, 0.8)));
    box(-z * 0.3, -z * 0.3, z * 0.6, z * 0.6, '#19130f');
    g.restore();
  }
  function jar(x, y, z, c = '#b0673f') {
    dot(x + z * 0.25, y + z * 0.3, z, 'rgba(20,12,6,0.3)');
    dot(x, y, z, c);
    dot(x - z * 0.25, y - z * 0.3, z * 0.4, 'rgba(255,230,200,0.35)');
    dot(x, y, z * 0.42, '#2c1a10');
  }
  function logs(x, y, w, n) {
    for (let k = 0; k < n; k++) {
      box(x, y + k * 0.042, w, 0.036, ['#7b5836', '#6b4a2c', '#8a6640'][k % 3]);
      dot(x + w, y + k * 0.042 + 0.018, 0.018, '#c09a68');
    }
    if (sn > 0.1) box(x, y, w, 0.03, `rgba(238,243,249,${sn.toFixed(2)})`);
  }

  // ---- the kinds ----
  const ring = (n, R, wob, k0) => Array.from({ length: n }, (_, k) => {
    const a = (k / n) * TAU + (h(k0 + k) - 0.5) * wob, d = R * (1 - h(k0 + 40 + k) * wob * 0.35);
    return [Math.cos(a) * d, Math.sin(a) * d];
  });
  const KIND = {
    // branches leaned together and heaped with leaves and grass
    bough() {
      const R = 0.62;
      dot(0, 0, R * 1.02, css(lit([92, 72, 44], 0, 0, 1, 0.7)));
      const L = [];
      for (let k = 0; k < 34; k++) {
        const a = r() * TAU, d = R * (0.95 + r() * 0.3);
        if (Math.abs(a - Math.PI / 2) > 0.34) L.push([Math.cos(a) * d, Math.sin(a) * d, -Math.cos(a) * 0.08, -0.12 - Math.sin(a) * 0.08]);
      }
      strokes(L, '#5f4527', px(0.032));
      // the leaves, laid from the ground up so that each layer covers the one below
      const n = fine ? 210 : 60, COL = [[116, 118, 60], [98, 106, 52], [140, 122, 66], [126, 100, 58], [84, 96, 48]];
      for (let k = 0; k < n; k++) {
        const u = 1 - k / n, a = r() * TAU, d = R * Math.sqrt(u) * 0.98, x = Math.cos(a) * d, y = Math.sin(a) * d - (1 - u) * 0.13;
        if (Math.abs(a - Math.PI / 2) < 0.36 && u > 0.22) continue;
        const z = fine ? 0.055 + r() * 0.045 : 0.13;
        g.fillStyle = css(lit(shift(COL[(r() * 5) | 0], (1 - u) * 26 - 6 + (r() - 0.5) * 20), Math.cos(a), Math.sin(a), 1.5 * u + 0.3, r() < 0.8 ? 1 : 0.3));
        g.beginPath();
        g.ellipse(x, y, z * 1.7, z * 0.62, a + (r() - 0.5) * 0.9, 0, TAU);
        g.fill();
      }
      // the way in: low and dark, between two forked posts
      fill([[-0.05, 0.1], [0.05, 0.1], [0.19, 0.6], [-0.19, 0.6]], '#20170e');
      strokes([[-0.21, 0.63, -0.02, 0.02], [0.21, 0.63, 0.03, 0.02]], '#76572f', px(0.04));
      strokes(L.filter((_, k) => k % 4 === 0).map(([a, b, x, y]) => [a * 0.7, b * 0.7 - 0.04, x * 2.2, y - 0.04]), 'rgba(104,78,44,0.9)', px(0.024));
    },
    // a cone of skins over poles, a little seen from the front so that it stands up
    tent(o) {
      const R = 0.74 + h(12) * 0.05, n = 14, top = [0, -0.24], P = ring(n, R, 0.12, 20), base = shift([184, 150, 106], (h(54) - 0.5) * 44);
      // pegs and stones hold the hem down
      for (let k = 0; k < n; k++) dot(P[k][0] * 1.05, P[k][1] * 1.05, 0.032, css(lit(k % 3 ? [120, 114, 104] : [96, 70, 42], 0, 0, 1, 0.7)));
      cone(P, top, base, 0.9);
      if (fine) {
        // the skins overlap in two rows, each its own shade, sewn along their edges
        const S1 = [];
        for (let k = 0; k < n; k += 2) {
          const A = P[k], B = P[(k + 2) % n], M = P[k + 1], cut = 0.42 + h(90 + k) * 0.16, m = (p, t) => [top[0] + (p[0] - top[0]) * t, top[1] + (p[1] - top[1]) * t];
          const d = h(70 + k);
          fill([m(A, cut), m(M, cut * 1.06), m(B, cut), B, M, A], d < 0.35 ? `rgba(88,56,28,${(0.24 * (1 - sn)).toFixed(3)})` : d < 0.65 ? `rgba(255,234,196,${(0.2 * (1 - sn)).toFixed(3)})` : 'rgba(0,0,0,0)');
          S1.push([...m(A, 0.2), ...A], [...m(A, cut), ...m(M, cut * 1.06)], [...m(M, cut * 1.06), ...m(B, cut)]);
        }
        strokes(S1, `rgba(66,42,22,${(0.55 - sn * 0.3).toFixed(3)})`, px(0.013));
        // a painted band round a well-off or an old family's tent
        if (o.w > 0 && h(13) < 0.6) {
          const c = h(14) < 0.6 ? [150, 56, 34] : [44, 36, 32];
          g.globalAlpha = 0.75 * (1 - sn * 0.8);
          for (let k = 0; k < n; k++) {
            const A = P[k], B = P[(k + 1) % n], m = (p, t) => [top[0] + (p[0] - top[0]) * t, top[1] + (p[1] - top[1]) * t], M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
            fill([m(A, 0.86), m(M, 0.72), m(B, 0.86)], css(c));
            line([m(A, 0.92), m(B, 0.92)], css(c), px(0.02));
          }
          g.globalAlpha = 1;
        }
      }
      // the doorway, its flap folded back, and the pins that lace the front above it
      fill([[0, 0.16], [0.15, 0.7], [-0.13, 0.71]], '#1f150d');
      fill([[0, 0.16], [0.15, 0.7], [0.3, 0.64], [0.1, 0.2]], css(lit(shift(base, 14), 1, 1)));
      if (fine) strokes([0, 1, 2, 3, 4].map((k) => [-0.035, -0.1 + k * 0.055, 0.035, -0.1 + k * 0.055]), '#4a3018', px(0.014));
      // the smoke hole between its two ears, and the poles crossed above it
      fill([[-0.075, -0.2], [0.075, -0.2], [0.03, -0.1], [-0.03, -0.1]], '#17100a');
      const L = [];
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU + h(80 + k) * 0.5, l = 0.13 + h(84 + k) * 0.08;
        L.push([-Math.cos(a) * 0.04, -0.23 - Math.sin(a) * 0.03, Math.cos(a) * l, -0.28 + Math.sin(a) * l * 0.8]);
      }
      strokes(L, '#3f2b18', px(0.036));
      strokes(L.map(([a, b, x, y]) => [a - 0.006, b - 0.008, x - 0.006, y - 0.008]), '#9a7648', px(0.018));
    },
    // a long tent for a big household: a ridge pole on forked posts, two fires, two smoke holes
    lodge(o) {
      const a = 0.4, R = 0.5, up = -0.14, base = shift([170, 136, 94], (h(54) - 0.5) * 36), P = [], N = [], m = 7;
      for (let k = 0; k <= m; k++) { const t = -Math.PI / 2 + (k / m) * Math.PI; P.push([a + Math.cos(t) * R * 0.88, Math.sin(t) * R]); N.push([Math.cos(t), Math.sin(t)]); }
      for (let k = 0; k <= m; k++) { const t = Math.PI / 2 + (k / m) * Math.PI; P.push([-a + Math.cos(t) * R * 0.88, Math.sin(t) * R]); N.push([Math.cos(t), Math.sin(t)]); }
      for (const p of P) dot(p[0] * 1.03, p[1] * 1.05, 0.03, css(lit([112, 98, 80], 0, 0, 1, 0.7)));
      const L = [];
      for (let k = 0; k < P.length; k++) {
        const j = (k + 1) % P.length, A = P[k], B = P[j], ta = [k <= m ? a : -a, up], tb = [j <= m ? a : -a, up], T = (h(60 + k) - 0.5) * 22;
        if (k === m || k === P.length - 1) {
          // the long sides, in four widths of hide
          for (let i = 0; i < 4; i++) {
            const mix = (p, w, t) => [p[0] + (w[0] - p[0]) * t, p[1] + (w[1] - p[1]) * t], e = [mix(A, B, i / 4), mix(A, B, (i + 1) / 4), mix(ta, tb, (i + 1) / 4), mix(ta, tb, i / 4)];
            fill(e, css(lit(shift(base, (h(75 + k + i) - 0.5) * 30), 0, N[k][1], 0.95)));
            L.push([...e[0], ...e[3]]);
          }
        } else {
          fill([A, B, ta], css(lit(shift(base, T), N[k][0] + N[j][0], N[k][1] + N[j][1], 0.95)));
          if (k % 2) L.push([...A, ...ta]);
        }
      }
      if (fine) strokes(L, `rgba(66,42,22,${(0.5 - sn * 0.3).toFixed(3)})`, px(0.013));
      fill([[-0.02, 0.06], [0.11, 0.49], [-0.15, 0.49]], '#1f150d');
      fill([[-0.02, 0.06], [0.11, 0.49], [0.24, 0.47], [0.07, 0.08]], css(lit(shift(base, 14), 1, 1)));
      line([[-a - 0.1, up], [a + 0.1, up]], '#4a321c', px(0.04));
      line([[-a - 0.1, up - 0.008], [a + 0.1, up - 0.008]], '#9a7648', px(0.018));
      for (const x of [-0.27, 0.27]) {
        g.fillStyle = '#17100a';
        g.beginPath();
        g.ellipse(x, up, 0.075, 0.045, 0, 0, TAU);
        g.fill();
        strokes([[x - 0.12, up - 0.1, x + 0.1, up + 0.07], [x + 0.12, up - 0.1, x - 0.1, up + 0.07]], '#7c5c36', px(0.022));
      }
      if (fine && o.w > 0) for (let k = 0; k < 6; k++) if (k !== 2 && k !== 3) dot(-0.42 + k * 0.165, 0.3, 0.03, `rgba(146,52,32,${(0.75 * (1 - sn)).toFixed(3)})`);
    },
    // a round house: a low wall of woven sticks and daub under a tall cone of thatch
    round(o) {
      const R = o.town ? 0.47 : 0.76, base = shift(THATCH[(h(16) * 5) | 0], (h(17) - 0.5) * 16), daub = shift([186, 152, 108], (h(18) - 0.5) * 26), top = [0, -R * 0.2], big = o.w > 0;
      // the wall shows below the eave at the front
      g.save();
      g.beginPath();
      g.ellipse(0, R * 0.17, R * 0.88, R * 0.9, 0, 0, TAU);
      g.fillStyle = css(shift(daub, -14));
      g.fill();
      if (fine) {
        g.clip();
        const L = [];
        for (let k = -9; k <= 9; k++) L.push([k * R * 0.1, R * 0.6, k * R * 0.1, R * 1.1]);
        strokes(L, 'rgba(92,62,34,0.4)', px(0.014));
      }
      g.restore();
      const n = fine ? 44 : 18, P = Array.from({ length: n }, (_, k) => {
        const a = (k / n) * TAU, d = R * (0.965 + r() * 0.05);
        return [Math.cos(a) * d, Math.sin(a) * d * 0.98 - R * 0.05];
      });
      cone(P, top, base, 1.15);
      if (fine && sn < 0.95) {
        const dark = [], pale = [], lip = [], bare = 1 - sn, m = Math.round(R * 420);
        const at = (a, t) => { const x = Math.cos(a) * R, y = Math.sin(a) * R * 0.98 - R * 0.05; return [top[0] + (x - top[0]) * t, top[1] + (y - top[1]) * t]; };
        for (let k = 0; k < m; k++) {
          const a = r() * TAU, t = 0.1 + Math.sqrt(r()) * 0.86;
          (k % 2 ? dark : pale).push([...at(a, t), ...at(a + (r() - 0.5) * 0.05, Math.min(1, t + 0.07 + r() * 0.08))]);
        }
        for (const t of R > 0.6 ? [0.3, 0.5, 0.68, 0.85] : [0.36, 0.62, 0.84]) for (let k = 0; k < 48; k++) lip.push([...at((k / 48) * TAU, t + (r() - 0.5) * 0.05), ...at(((k + 1.1) / 48) * TAU, t + (r() - 0.5) * 0.05)]);
        strokes(dark, `rgba(74,48,18,${(0.32 * bare).toFixed(3)})`, px(0.011, 0.8));
        strokes(pale, `rgba(255,234,176,${(0.32 * bare).toFixed(3)})`, px(0.011, 0.8));
        strokes(lip, `rgba(66,42,16,${(0.19 * bare).toFixed(3)})`, px(0.018));
      }
      // the doorway, under a little porch of its own in a better house
      const dw = R * 0.34, y0 = R * 0.62, y1 = R * 1.05;
      if (big) {
        box(-dw * 0.75, y0, dw * 1.5, y1 - y0, css(shift(daub, -30)));
        box(-dw / 2, y1 - R * 0.16, dw, R * 0.17, '#22170e');
        pitched(-dw * 0.95, R * 0.5, dw * 0.95, y1 - R * 0.1, 'y', 0, 0, 'thatch', shift(base, 6));
      } else box(-dw / 2, y1 - R * 0.25, dw, R * 0.26, '#22170e');
      // the top bound tight round a post, dark where the smoke seeps through
      dot(top[0], top[1], R * 0.2, 'rgba(40,26,14,0.22)');
      dot(top[0], top[1], R * 0.115, css(shift(lit(base, 0, 0, 1, 0.7), -46)));
      dot(top[0] - 0.008, top[1] - 0.01, R * 0.075, css(shift(lit(base, 0, 0, 1, 0.7), -8)));
      if (fine && !o.town) h(19) < 0.5 ? jar(R * 0.5, R * 0.98, 0.055) : logs(-R * 0.72, R * 0.88, 0.2, 3);
    },
    // a flat-roofed house of plastered mud brick: the roof is a room too, with grain drying on it
    flat(o) {
      const v = (h(43) - 0.5) * 26, W = 0.56 + h(47) * 0.13, D = 0.45 + h(48) * 0.13, c = [206 + v, 176 + v, 132 + v * 0.8], y0 = -0.16 - D, y1 = -0.16 + D, F = y1 + 0.3;
      const side = h(49) < 0.5 ? -1 : 1, up = o.w === 2, lean = !up && h(50) < 0.45 && W < 0.64;
      if (lean) {
        // a shed of poles and reeds against the side wall
        const a = side * (W - 0.02), b = side * (W + 0.2), x0 = Math.min(a, b), x1 = Math.max(a, b);
        box(x0, y1, x1 - x0, 0.14, '#4a3420');
        slope([[x0, y0 + D * 0.7], [x1, y0 + D * 0.7], [x1, y1 + 0.03], [x0, y1 + 0.03]], side, 0, 'thatch', [172, 150, 96]);
      }
      slab(-W, y0, W, y1, F, c);
      const dx = (h(46) - 0.5) * W * 0.7, wy = y1 + 0.07;
      door(dx, F - 0.2, 0.17, 0.2);
      for (const x of [-W * 0.68, W * 0.68]) if (Math.abs(x - dx) > 0.25) box(x - 0.04, wy, 0.08, 0.075, '#2a1c11');
      if (fine) {
        // beam ends in a row, each with its own small shadow
        const n = 6;
        for (let k = 0; k < n; k++) {
          const x = -W + ((k + 0.5) * W * 2) / n;
          box(x - 0.012, y1 + 0.045, 0.03, 0.05, 'rgba(60,36,18,0.35)');
          box(x - 0.018, y1 + 0.02, 0.036, 0.034, '#6b4a2c');
        }
      }
      let free = [-W + 0.1, y0 + 0.1, W - 0.1, y1 - 0.08];
      if (up) {
        // the well-off have an upper room, and an awning beside it
        const x0 = side < 0 ? -W : W * 0.02, x1 = side < 0 ? -W * 0.02 : W, yb = y0 + D * 1.15;
        slab(x0, y0 - 0.1, x1, yb - 0.12, yb + 0.1, shift(c, 10));
        box((x0 + x1) / 2 - 0.06, yb - 0.04, 0.12, 0.14, '#2f2014');
        free = side < 0 ? [0.06, y0 + 0.1, W - 0.1, y1 - 0.08] : [-W + 0.1, y0 + 0.1, -0.04, y1 - 0.08];
        const ax = free[0] + 0.02, aw = free[2] - free[0] - 0.04, ay = free[1], ah = 0.32, C = [[178, 72, 48], [70, 100, 140], [196, 150, 66]][(h(32) * 3) | 0];
        box(ax + 0.03, ay + 0.05, aw, ah, 'rgba(50,30,14,0.35)');
        for (let k = 0; k < 6; k++) box(ax + (aw * k) / 6, ay, aw / 6 + 0.002, ah, css(lit(k % 2 ? [226, 212, 182] : C, 0, 0, 1, 0.9)));
        for (const [x, y] of [[ax, ay], [ax + aw, ay], [ax, ay + ah], [ax + aw, ay + ah]]) dot(x, y, 0.018, '#4a321c');
        free = [free[0], ay + ah + 0.06, free[2], free[3]];
      }
      if (!fine) return;
      const [fx0, fy0, fx1, fy1] = free, fw = fx1 - fx0, fh = fy1 - fy0;
      if (sn < 0.35) {
        // reed mats with the harvest spread to dry
        const n = up ? 1 : 2;
        for (let k = 0; k < n; k++) {
          const mw = Math.min(0.32, fw * 0.42), mh = Math.min(0.24, fh * 0.6), x = fx0 + (k ? fw - mw : 0) * (up ? 0.3 : 1) + (r() - 0.5) * 0.04, y = fy0 + r() * (fh - mh), K = h(35 + k);
          box(x + 0.01, y + 0.012, mw, mh, 'rgba(70,44,20,0.3)');
          box(x, y, mw, mh, '#b99a62');
          const col = K < 0.4 ? ['#e0b850', '#d0a23c'] : K < 0.65 ? ['#b8402c', '#9c3022'] : K < 0.85 ? ['#7d8c40', '#96a050'] : ['#8a5236', '#74432c'];
          for (let i = 0; i < 40; i++) dot(x + 0.03 + r() * (mw - 0.06), y + 0.03 + r() * (mh - 0.06), 0.013 + r() * 0.008, col[i % 2]);
        }
      }
      // the hatch, with the ladder standing out of it
      if (!up || h(37) < 0.6) {
        const x = fx0 + fw * 0.5 - 0.02, y = fy1 - 0.17;
        box(x - 0.075, y - 0.07, 0.15, 0.14, '#23180f');
        const L = [[x - 0.03, y + 0.05, x - 0.045, y - 0.16], [x + 0.03, y + 0.05, x + 0.045, y - 0.16]];
        for (let k = 0; k < 4; k++) L.push([x - 0.036, y - k * 0.045, x + 0.036, y - k * 0.045]);
        strokes(L, '#8a6538', px(0.016));
      }
      const s2 = dx < 0 ? 1 : -1;
      if (h(38) < 0.5) { jar(dx + s2 * 0.18, F + 0.0, 0.05); jar(dx + s2 * 0.29, F - 0.005, 0.042, '#98593a'); } else if (h(38) < 0.8) logs(dx + (s2 > 0 ? 0.14 : -0.36), F - 0.09, 0.2, 3);
    },
    // a cottage of cob and timber under a deep roof of thatch
    cob(o) {
      const base = shift(THATCH[(h(16) * 5) | 0], (h(17) - 0.5) * 18), daub = shift([[214, 196, 160], [198, 164, 118], [222, 208, 180], [190, 150, 112]][(h(18) * 4) | 0], (h(20) - 0.5) * 14);
      const { x0, x1, y0, y1, f } = plot(o, 0.13), deep = y1 - y0, wide = x1 - x0, end = h(21) < 0.3 && o.town && o.w > 0;
      if (o.wing) wing(o, 'thatch', base);
      wall(x0 + 0.03, y1 - 0.03, x1 - 0.03, f, daub, 'timber');
      front(x0, x1, y1, f, o);
      const hip = () => { const k = r(); return k < 0.4 ? deep * 0.42 : k < 0.75 ? deep * 0.2 : 0; };
      if (end) pitched(x0, y0, x1, y1, 'y', wide * 0.2, h(23) < 0.5 ? wide * 0.34 : 0.001, 'thatch', base);
      else pitched(x0, y0, x1, y1, 'x', hip(), hip(), 'thatch', base);
      // a window under a raised brow of thatch
      if (fine && !end && o.w > 0 && h(24) < 0.65) dormer((h(25) - 0.5) * wide * 0.4, y1 - deep * 0.2, 0.17, 'thatch', base);
      const [cx, cy] = flueOf(o);
      if (h(47) >= 0.3) chimney(cx, cy, 0.11, h(26) < 0.5);
    },
    stone(o) {
      const slate = h(61) < 0.25, mat = slate ? 'slate' : 'tile', base = slate ? SLATE[(h(62) * 2) | 0] : TILE[(h(62) * 4) | 0], c = shift([[172, 166, 152], [186, 174, 148], [156, 152, 144]][(h(18) * 3) | 0], (h(20) - 0.5) * 12);
      const { x0, x1, y0, y1, f } = plot(o, 0.15), deep = y1 - y0, wide = x1 - x0, hip = h(21) < 0.4 ? deep * 0.36 : 0;
      if (o.wing) wing(o, mat, base);
      wall(x0 + 0.02, y1 - 0.03, x1 - 0.02, f, c, 'stone');
      front(x0, x1, y1, f, o);
      pitched(x0, y0, x1, y1, 'x', hip, hip, mat, base);
      if (!hip) for (const x of [x0, x1]) line([[x, y0], [x, y1]], css(shift(lit(c, 0, 0), 4)), px(0.034)); // gables stand proud of the tiles
      if (fine && o.w > 0 && h(24) < 0.7) for (const k of wide > 0.9 ? [-1, 1] : [0]) dormer(k * wide * 0.24, y1 - deep * 0.18, 0.13, mat, base);
      const [cx, cy] = flueOf(o);
      if (h(47) >= 0.3) chimney(cx, cy, 0.12, true);
      if (o.w === 2) chimney(-cx, cy, 0.1, true);
    },
    // a rich family's house: four ranges about a small garden court
    court(o) {
      const base = TILE[(h(62) * 4) | 0], c = [212, 200, 176], { x0, x1, y0, y1, f } = plot({ ...o, deep: 1 }, 0.14), t = (x1 - x0) * 0.3, X0 = x0 + t, X1 = x1 - t, Y0 = y0 + t, Y1 = y1 - t;
      if (o.wing) wing(o, 'tile', base);
      wall(x0 + 0.02, y1 - 0.03, x1 - 0.02, f, c, 'stone');
      front(x0, x1, y1, f, o);
      // the court: paving, a pool or a tree, in the shade of the roofs
      box(X0, Y0, X1 - X0, Y1 - Y0, css(lit([176, 162, 132], 0, 0, 1, 0.9)));
      const mx = (X0 + X1) / 2, my = (Y0 + Y1) / 2, z = (X1 - X0) * 0.24;
      if (h(27) < 0.5) {
        box(mx - z * 1.2, my - z, z * 2.4, z * 2, '#8f8570');
        box(mx - z * 0.9, my - z * 0.7, z * 1.8, z * 1.4, sn > 0.5 ? '#c6d6e2' : '#4c7f94');
      } else {
        dot(mx + 0.02, my + 0.03, z * 1.2, 'rgba(20,24,10,0.35)');
        for (let k = 0; k < 7; k++) dot(mx + Math.cos(k * 0.9) * z * 0.55, my + Math.sin(k * 0.9) * z * 0.55, z * 0.62, css(lit(k % 2 ? [92, 124, 58] : [74, 106, 48], Math.cos(k * 0.9), Math.sin(k * 0.9))));
      }
      // each range slopes outward and inward from its own ridge
      const A = [x0, y0], B = [x1, y0], C = [x1, y1], D = [x0, y1], a = [X0, Y0], b = [X1, Y0], d = [X1, Y1], e = [X0, Y1], m = (p, w) => [(p[0] * 0.55 + w[0] * 0.45), (p[1] * 0.55 + w[1] * 0.45)];
      const Ra = m(A, a), Rb = m(B, b), Rc = m(C, d), Rd = m(D, e);
      for (const [p, w, i, j, ip, iw, nx, ny] of [[A, B, Ra, Rb, a, b, 0, -1], [B, C, Rb, Rc, b, d, 1, 0], [C, D, Rc, Rd, d, e, 0, 1], [D, A, Rd, Ra, e, a, -1, 0]]) {
        slope([p, w, j, i], nx, ny, 'tile', base);
        slope([i, j, iw, ip], -nx, -ny, 'tile', base);
      }
      poly([a, b, d, e]);
      g.strokeStyle = 'rgba(48,24,14,0.7)';
      g.lineWidth = px(0.02);
      g.stroke();
      for (const [i, j] of [[Ra, Rb], [Rb, Rc], [Rc, Rd], [Rd, Ra]]) ridge(i, j, 'tile', base, 0.042);
      const [cx, cy] = flueOf(o);
      if (h(47) >= 0.3) chimney(cx, cy, 0.1, true);
    },
    // a burgher's house: tall, timber-framed, its gables to the street
    timber(o) {
      const slate = h(61) < 0.3, mat = slate ? 'slate' : 'tile', base = slate ? SLATE[(h(62) * 2) | 0] : TILE[(h(62) * 4) | 0], plaster = [[232, 222, 196], [222, 190, 134], [206, 146, 112], [214, 210, 194], [196, 204, 176]][(h(18) * 5) | 0];
      const { x0, x1, y0, y1, f } = plot({ ...o, deep: 1 }, 0.2), wide = x1 - x0, n = o.w === 2 ? 2 : 1, each = wide / n, over = f - 0.075;
      if (o.wing) wing(o, mat, base);
      // the upper floor juts out over the street, and throws the shop front into shade
      wall(x0 + 0.05, over - 0.02, x1 - 0.05, f, [150, 138, 120], 'stone');
      const dx = x0 + wide * (h(46) < 0.5 ? 0.27 : 0.73);
      door(dx, f - 0.075, 0.13, 0.075, PAINT[(h(33) * 5) | 0]);
      box(x0 + 0.03, over, wide - 0.06, 0.02, 'rgba(24,14,8,0.5)');
      wall(x0 + 0.015, y1 - 0.03, x1 - 0.015, over, plaster, 'timber');
      for (let k = 0; k < n * 2; k++) windowIn(x0 + (wide * (k + 0.5)) / (n * 2), y1 + 0.03, 0.075, 0.06);
      for (let k = 0; k < n; k++) {
        const a = x0 + each * k, b = a + each;
        pitched(a, y0, b, y1, 'y', h(22) < 0.4 ? each * 0.24 : 0, 0, mat, base);
        // the carved boards of the gable, coming to a point over the street
        line([[a, y1], [(a + b) / 2, y1 + 0.035], [b, y1]], '#3e2a1a', px(0.034));
        line([[a, y1 - 0.01], [(a + b) / 2, y1 + 0.025], [b, y1 - 0.01]], '#8c6844', px(0.014));
        if (fine && o.w > 0) {
          const e = y0 + (y1 - y0) * (0.4 + r() * 0.2);
          for (const sd of n === 2 ? [k ? 1 : -1] : [-1, 1]) sideDormer((a + b) / 2 + sd * each * 0.27, e, sd, mat, base);
        }
      }
      if (n === 2) line([[x0 + each, y0], [x0 + each, y1]], css(shift(lit(base, 0, 0, 1, 0.8), -58)), px(0.036)); // the gutter between
      const [cx, cy] = flueOf(o);
      if (h(47) >= 0.3) chimney(cx, cy, 0.115, false);
      if (o.w === 2) chimney(-cx, cy - 0.1, 0.1, false);
    },
    // a herder's tent of white felt over a lattice, roped round, its door painted
    yurt() {
      const R = 0.5, felt = shift([232, 224, 206], (h(17) - 0.5) * 22), n = 28, rim = (k) => [Math.cos((k / n) * TAU) * R, Math.sin((k / n) * TAU) * R];
      g.fillStyle = css(shift(lit(felt, 0, 0, 1, 0.5), -44));
      g.beginPath();
      g.ellipse(0, 0.055, R * 0.99, R * 0.99, 0, 0, TAU);
      g.fill();
      cone(Array.from({ length: n }, (_, k) => rim(k)), [0, -0.05], felt, 0.75);
      const at = (a, d) => [Math.cos(a) * R * d, Math.sin(a) * R * d - 0.05 * (1 - d)];
      if (fine) {
        // roof poles showing through the felt, and the ropes that hold it down
        strokes(Array.from({ length: 18 }, (_, k) => [...at((k / 18) * TAU, 0.24), ...at((k / 18) * TAU, 0.95)]), 'rgba(120,100,70,0.2)', px(0.014));
        const L = [];
        for (let k = 0; k < 6; k++) L.push([...at((k / 6) * TAU + 0.2, 0.99), ...at((k / 6) * TAU + 1.45, 0.99)]);
        strokes(L, 'rgba(96,70,44,0.6)', px(0.013));
      }
      g.strokeStyle = ['#a8442e', '#3f6288', '#a8442e', '#7a5a30'][(h(34) * 4) | 0];
      g.lineWidth = px(0.032);
      g.beginPath();
      g.arc(0, 0, R * 0.95, 0, TAU);
      g.stroke();
      box(-0.085, R * 0.9, 0.17, 0.1, '#a8442e');
      box(-0.055, R * 0.9 + 0.015, 0.11, 0.085, '#3a2016');
      // the wooden crown, half covered by its flap
      dot(0, -0.05, R * 0.24, '#6e4c2c');
      dot(0, -0.05, R * 0.19, '#1d140d');
      strokes([0, 1, 2, 3].map((k) => { const a = (k / 4) * Math.PI + 0.3; return [Math.cos(a) * R * 0.2, -0.05 + Math.sin(a) * R * 0.2, -Math.cos(a) * R * 0.2, -0.05 - Math.sin(a) * R * 0.2]; }), '#8a6238', px(0.014));
      fill([at(3.6, 0.27), at(4.7, 0.3), at(5.8, 0.27), at(0.1, 0.03), at(3.2, 0.03)], css(lit(shift(felt, 6), 0, -1, 0.5)));
    },
  };
  // the sides of a cone from its rim P to its top, each lit by the way it faces
  function cone(P, top, base, steep) {
    for (let k = 0; k < P.length; k++) {
      const A = P[k], B = P[(k + 1) % P.length], nx = A[0] + B[0], ny = A[1] + B[1];
      const c = css(lit(base, nx, ny, steep));
      fill([A, B, top], c);
      line([A, top], c, px(0.012)); // no hairline gaps between them
    }
    const G = g.createRadialGradient(top[0], top[1], 0.02, 0, 0, Math.hypot(P[0][0], P[0][1]));
    G.addColorStop(0, 'rgba(255,240,208,0.16)');
    G.addColorStop(0.6, 'rgba(60,36,14,0)');
    G.addColorStop(1, 'rgba(50,28,10,0.24)');
    fill(P, G);
  }
  // a block of mud brick with a flat roof inside a low parapet, its front wall reaching down to F
  function slab(x0, y0, x1, y1, F, c) {
    const R = 0.035, top = css(lit(shift(c, 12), 0, 0)), G = g.createLinearGradient(0, y1, 0, F);
    G.addColorStop(0, css(shift(c, -30)));
    G.addColorStop(0.35, css(shift(c, -22)));
    G.addColorStop(1, css(shift(c, -46)));
    g.fillStyle = G;
    g.beginPath();
    g.roundRect(x0, y1 - 0.06, x1 - x0, F - y1 + 0.06, R * 0.7);
    g.fill();
    if (fine) {
      // plaster worn off in patches, down to the bricks
      for (let k = 0; k < 3; k++) {
        const x = x0 + 0.05 + r() * (x1 - x0 - 0.2), y = y1 + 0.05 + r() * (F - y1) * 0.5;
        for (let i = 0; i < 5; i++) box(x + (i % 3) * 0.045 + (i > 2 ? 0.02 : 0), y + (i > 2 ? 0.032 : 0), 0.038, 0.024, i % 2 ? 'rgba(138,92,54,0.55)' : 'rgba(156,108,66,0.55)');
      }
    }
    g.fillStyle = top;
    g.beginPath();
    g.roundRect(x0, y0, x1 - x0, y1 - y0, R);
    g.fill();
    const p = 0.055, X = x0 + p, Y = y0 + p, w = x1 - x0 - p * 2, d = y1 - y0 - p * 2;
    g.save();
    g.beginPath();
    g.roundRect(X, Y, w, d, R * 0.6);
    g.fillStyle = css(shift(lit([c[0] - 14, c[1] - 18, c[2] - 20], 0, 0), 0));
    g.fill();
    g.clip();
    if (fine && sn < 0.9) {
      for (let k = 0; k < 9; k++) {
        g.fillStyle = k % 2 ? `rgba(240,214,170,${(0.2 * (1 - sn)).toFixed(3)})` : `rgba(116,80,44,${(0.13 * (1 - sn)).toFixed(3)})`;
        g.beginPath();
        g.ellipse(X + r() * w, Y + r() * d, 0.06 + r() * 0.13, 0.04 + r() * 0.07, r() * 3, 0, TAU);
        g.fill();
      }
    }
    // the parapet's shade on the side the light comes from
    box(X, Y, w, 0.045, 'rgba(66,40,18,0.3)');
    box(X, Y, 0.035, d, 'rgba(66,40,18,0.22)');
    g.restore();
    g.strokeStyle = css(shift(lit(c, 0, 0), -52));
    g.lineWidth = px(0.013);
    g.beginPath();
    g.roundRect(x0, y0, x1 - x0, y1 - y0, R);
    g.stroke();
  }
  // Where a house with a pitched roof stands on its plot: its eaves (x0..x1, y0..y1) and the foot of its front
  // wall f, which is up to `show` tiles below the eave. A town home fills the street front of its plot.
  function plot(o, show) {
    if (o.town) {
      const w = TOWN_W[o.w], d = o.deep || o.wing ? 1 : 0.76 + h(28) * 0.24, f = w / 2 + 0.02;
      return { x0: -w / 2, x1: w / 2, y0: Math.max(-w / 2, f - show - w * d), y1: f - show * 0.8, f };
    }
    const W = 0.68 + h(28) * 0.07, D = o.deep ? 0.6 : 0.46 + h(29) * 0.1, m = 0.02;
    return { x0: -W, x1: W, y0: m - D, y1: m + D, f: m + D + show * 1.7 };
  }
  function front(x0, x1, y, f, o) {
    const w = x1 - x0, dx = x0 + w * (0.34 + h(46) * 0.32), d = f - y;
    door(dx, y + d * 0.12, Math.min(0.15, w * 0.17), d * 0.88, PAINT[(h(33) * 5) | 0]);
    for (const x of o.w ? [x0 + w * 0.15, x1 - w * 0.15] : [dx < 0 ? x1 - w * 0.18 : x0 + w * 0.18]) windowIn(x, y + d * 0.25, 0.08, Math.min(0.09, d * 0.5));
  }
  // the back range of a big house, lower than the front one and running into it
  function wing(o, mat, base) {
    const w = TOWN_W[2], b = w * 0.31;
    pitched(-b, -w * 0.9, b, -w * 0.2, 'y', h(29) < 0.5 ? b * 0.7 : 0, 0, mat, shift(base, -8));
  }
  // a window standing up out of the front slope of a roof
  function dormer(x, y, w, mat, base) {
    box(x - w * 0.42, y - 0.005, w * 0.84, 0.055, '#d8cbaa');
    box(x - w * 0.24, y + 0.006, w * 0.48, 0.04, '#1d1712');
    small(() => pitched(x - w / 2, y - w * 0.95, x + w / 2, y + 0.008, 'y', w * 0.4, 0, mat, shift(base, 12)));
  }
  function sideDormer(x, y, sd, mat, base) {
    const w = 0.13, l = 0.13;
    box(sd > 0 ? x + l * 0.5 : x - l * 0.5 - 0.024, y - w * 0.42, 0.024, w * 0.84, '#d8cbaa');
    box(sd > 0 ? x + l * 0.5 + 0.004 : x - l * 0.5 - 0.024, y - w * 0.2, 0.02, w * 0.4, '#1d1712');
    small(() => pitched(x - l / 2, y - w / 2, x + l / 2, y + w / 2, 'x', 0, 0, mat, shift(base, 12)));
  }
  // too small a roof to show its straws or tiles
  function small(fn) {
    const f = fine;
    fine = false;
    fn();
    fine = f;
  }
  // where the smoke leaves, in tiles from the middle, in the house's own directions
  function flueOf(o) {
    const k = hash(o.id, 49);
    if (o.kind === 'tent') return [0, -0.24];
    if (o.kind === 'lodge') return [k < 0.5 ? -0.27 : 0.27, -0.14];
    if (o.kind === 'round') return [0, o.town ? -0.1 : -0.15];
    if (o.kind === 'flat' || o.kind === 'bough') return [(k - 0.5) * 0.3, -0.15];
    const keep = id;
    id = o.id;
    const P = plot(o.kind === 'timber' || o.kind === 'court' ? { ...o, deep: 1 } : o, { cob: 0.13, stone: 0.15, court: 0.14, timber: 0.2 }[o.kind] || 0.14);
    id = keep;
    const w = P.x1 - P.x0, sd = k < 0.5 ? -1 : 1;
    if (o.kind === 'stone') return [sd * w * 0.34, (P.y0 + P.y1) / 2];
    if (o.kind === 'cob') return [sd * w * 0.12, (P.y0 + P.y1) / 2];
    if (o.kind === 'court') return [sd * w * 0.36, P.y0 + w * 0.14];
    return [sd * w * (o.w === 2 ? 0.25 : 0.16), P.y0 + (P.y1 - P.y0) * 0.3];
  }

  // ---- the ground plan of a home: what its shadow, its building site and its ruin follow ----
  const ROUND = { bough: 0.62, tent: 0.74, yurt: 0.5 };
  // where a home's door stands (as the drawings above put it), so that lamplight falls out of it by night
  function doorOf(o) {
    const k = hash(o.id, 46);
    if (o.kind === 'tent') return [0, 0.7];
    if (o.kind === 'bough') return [0, 0.6];
    if (o.kind === 'lodge' || o.kind === 'yurt') return [0, 0.5];
    if (o.kind === 'round') return [0, o.town ? 0.49 : 0.8];
    if (o.kind === 'flat') return [(k - 0.5) * (0.56 + hash(o.id, 47) * 0.13) * 0.7, 0.14 + 0.45 + hash(o.id, 48) * 0.13];
    const keep = id;
    id = o.id;
    const P = plot(o.kind === 'timber' || o.kind === 'court' ? { ...o, deep: 1 } : o, { cob: 0.13, stone: 0.15, court: 0.14, timber: 0.2 }[o.kind] || 0.14);
    id = keep;
    return [P.x0 + (P.x1 - P.x0) * (o.kind === 'timber' ? (k < 0.5 ? 0.27 : 0.73) : 0.34 + k * 0.32), P.f];
  }
  function plan(c, o) {
    c.beginPath();
    if (o.kind === 'lodge') c.roundRect(-0.84, -0.5, 1.68, 1, 0.46);
    else if (o.kind === 'round') c.arc(0, 0, o.town ? 0.47 : 0.76, 0, TAU);
    else if (ROUND[o.kind]) c.arc(0, 0, ROUND[o.kind], 0, TAU);
    else {
      const keep = id;
      id = o.id;
      if (o.kind === 'flat') {
        const W = 0.56 + h(47) * 0.13, D = 0.45 + h(48) * 0.13;
        c.rect(-W, -0.16 - D, W * 2, D * 2 + 0.24);
      } else {
        const P = plot(o.kind === 'timber' || o.kind === 'court' ? { ...o, deep: 1 } : o, 0.14);
        c.rect(P.x0, P.y0, P.x1 - P.x0, P.f - P.y0);
        if (o.wing) c.rect(-TOWN_W[2] * 0.31, -TOWN_W[2] * 0.9, TOWN_W[2] * 0.62, TOWN_W[2] * 0.42);
      }
      id = keep;
    }
  }
  const isRound = (k) => k === 'bough' || k === 'tent' || k === 'round' || k === 'lodge' || k === 'yurt';

  // A home going up, p of the way: the plot cleared and pegged, timber and stone carted in, the walls raised,
  // the rafters set, and the roof laid from one side to the other.
  function site(o, p) {
    const rnd = isRound(o.kind), E = o.kind === 'round' && o.town ? 0.47 : 0.7;
    const wallC = o.style === 'stone' ? [160, 154, 142] : o.style === 'mud' ? [178, 140, 96] : [122, 92, 58];
    g.save();
    plan(g, o);
    g.fillStyle = css(lit([138, 108, 72], 0, 0, 1, 0.75));
    g.fill();
    g.clip();
    for (let k = 0; k < 14; k++) dot((r() - 0.5) * 1.7, (r() - 0.5) * 1.7, 0.03 + r() * 0.07, k % 2 ? 'rgba(90,64,38,0.25)' : 'rgba(200,170,124,0.25)');
    if (p > 0.3) {
      // walls: the trench and first courses, thicker as they rise
      plan(g, o);
      g.strokeStyle = css(shift(wallC, -46));
      g.lineWidth = 0.2;
      g.stroke();
      g.strokeStyle = css(lit(wallC, 0, 0, 1, 0.6));
      g.lineWidth = 0.08 + Math.min(1, (p - 0.3) / 0.3) * 0.08;
      if (p < 0.6) g.setLineDash([0.3 + (p - 0.3) * 2, 0.16]); // not closed yet
      g.stroke();
      g.setLineDash([]);
    }
    g.restore();
    if (p <= 0.3) {
      // pegs and a line run round them
      plan(g, o);
      g.strokeStyle = 'rgba(232,214,170,0.75)';
      g.lineWidth = px(0.014);
      g.stroke();
    }
    const n = rnd ? 9 : 0;
    if (rnd && p > 0.12) for (let k = 0; k < n; k++) dot(Math.cos((k / n) * TAU) * E * 0.94, Math.sin((k / n) * TAU) * E * 0.94 * (o.kind === 'lodge' ? 0.68 : 1), 0.035, '#5a3f24');
    if (p > 0.55) {
      const L = [], m = Math.round(3 + Math.min(1, (p - 0.55) / 0.2) * 7);
      if (rnd) for (let k = 0; k < m; k++) L.push([Math.cos((k / m) * TAU) * E, Math.sin((k / m) * TAU) * E * (o.kind === 'lodge' ? 0.68 : 1), 0, -0.12]);
      else {
        const P = o.kind === 'flat' ? { x0: -0.6, x1: 0.6, y0: -0.6, y1: 0.3 } : plot(o, 0.14), my = (P.y0 + P.y1) / 2;
        for (let k = 0; k < m; k++) L.push([P.x0 + ((P.x1 - P.x0) * (k + 0.5)) / m, P.y0, P.x0 + ((P.x1 - P.x0) * (k + 0.5)) / m, P.y1]);
        L.push([P.x0, my, P.x1, my]);
      }
      strokes(L.map(([a, b, c, d]) => [a + 0.02, b + 0.03, c + 0.02, d + 0.03]), 'rgba(30,18,8,0.35)', px(0.04));
      strokes(L, '#a87e4c', px(0.036));
    }
    if (p > 0.05 && p < 0.8) {
      // what has been carted in and not yet used
      const k = p < 0.4 ? 5 : 3;
      g.save();
      if (o.town) g.scale(0.68, 0.68); // a smaller plot, smaller heaps
      logs(0.04, E * 0.1, 0.36, k);
      if (o.style !== 'hide') for (let i = 0; i < k * 2; i++) box(-0.36 + (i % 3) * 0.1, -0.05 + ((i / 3) | 0) * 0.06, 0.09, 0.05, css(lit(shift(wallC, (i % 2) * 14), 0, 0, 1, 0.5)));
      g.restore();
    }
    if (p > 0.75) {
      g.save();
      g.beginPath();
      g.rect(-1.3, -1.3, 1.3 - E + ((p - 0.75) / 0.25) * E * 2, 2.6);
      g.clip();
      KIND[o.kind](o);
      g.restore();
    }
  }
  // burnt out: black ground, the stumps of the walls and the roof beams fallen in; or thrown down, a heap
  // of the walls it had
  function ruin(o, burnt) {
    const Z = o.town ? 0.66 : 0.98, G = g.createRadialGradient(0, 0, 0.1, 0, 0, Z), stone = o.style === 'stone', mud = o.style === 'mud';
    G.addColorStop(0, burnt ? 'rgba(22,18,16,0.88)' : 'rgba(118,96,70,0.85)');
    G.addColorStop(0.7, burnt ? 'rgba(32,26,22,0.7)' : 'rgba(112,94,70,0.6)');
    G.addColorStop(1, 'rgba(40,32,26,0)');
    dot(0, 0, Z, G);
    const c0 = stone ? [152, 146, 134] : mud ? [176, 138, 96] : [116, 86, 54], c = burnt ? c0.map((v) => 22 + v * 0.3) : c0;
    // what still stands of the walls: broken lengths, some thick, some worn to the footing
    for (let k = 0; k < 2; k++) {
      const gaps = Array.from({ length: 10 }, (_, i) => (i % 2 ? 0.12 + r() * 0.5 : 0.05 + r() * (k ? 0.16 : 0.42)));
      for (const [w, col] of [[k ? 0.15 : 0.1, css(shift(c, burnt ? -18 : -44))], [k ? 0.1 : 0.06, css(lit(c, 0, 0, 1, 0.8))]]) {
        plan(g, o);
        g.setLineDash(gaps);
        g.lineDashOffset = k * 1.7;
        g.lineWidth = stone || mud ? w : w * 0.5;
        g.strokeStyle = col;
        g.stroke();
      }
    }
    g.setLineDash([]);
    g.lineDashOffset = 0;
    const R = o.town ? 0.34 : 0.5;
    if (burnt) for (let k = 0; k < 9; k++) dot((r() - 0.5) * R * 1.8, (r() - 0.5) * R * 1.8, 0.05 + r() * 0.1, `rgba(${k % 2 ? '150,144,138' : '88,82,78'},0.4)`); // ash
    else for (let k = 0; k < 26; k++) {
      const a = r() * TAU, d = Math.sqrt(r()) * R * 1.1, z = 0.05 + r() * 0.07, K = shift(k % 4 === 3 ? (stone ? TILE[1] : [150, 122, 74]) : c, (r() - 0.5) * 30);
      g.save();
      g.translate(Math.cos(a) * d, Math.sin(a) * d);
      g.rotate(r() * 3);
      box(-z / 2 + 0.015, -z * 0.35 + 0.02, z, z * 0.7, 'rgba(30,20,10,0.4)');
      box(-z / 2, -z * 0.35, z, z * 0.7, css(lit(K, 0, 0, 1, 0.8)));
      g.restore();
    }
    const L = [];
    for (let k = 0; k < 6; k++) {
      const a = r() * TAU, x = (r() - 0.5) * R, y = (r() - 0.5) * R, l = R * (0.4 + r() * 0.5);
      L.push([x - Math.cos(a) * l, y - Math.sin(a) * l, x + Math.cos(a) * l, y + Math.sin(a) * l]);
    }
    g.lineCap = 'round';
    strokes(L, burnt ? '#120e0b' : '#4c361f', px(0.05));
    strokes(L.map((e) => e.map((v) => v - 0.008)), burnt ? '#3a322c' : '#8a6a42', px(0.018));
    g.lineCap = 'butt';
  }

  // o: { id, kind, style, w, town, wing, rot, snow, state } where state is undefined for a finished home,
  // 'burnt', 'fell', or a number for how far along the building is. c is moved to the middle of the home,
  // s is its pixels a tile. shade: paint the shadow in too (when nothing else casts one).
  function paint(c, o, s, shade) {
    g = c;
    S = s;
    id = o.id;
    sn = Math.max(0, Math.min(1, o.snow || 0)) * 0.92;
    rot = o.rot || 0;
    fine = s >= 24;
    q = 0;
    g.save();
    g.scale(s, s);
    if (shade && o.state === undefined) {
      g.save();
      g.translate(0.1, 0.14);
      g.rotate(rot);
      plan(g, o);
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fill();
      g.restore();
    }
    g.rotate(rot);
    if (o.state === undefined) KIND[o.kind](o);
    else if (o.state === 'burnt' || o.state === 'fell') ruin(o, o.state === 'burnt');
    else site(o, o.state);
    g.restore();
  }
  return { paint, plan, kindOf, flueOf, doorOf, TALL };
})();
if (typeof module !== 'undefined') module.exports = HomeArt;
