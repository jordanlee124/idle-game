// Town walls seen from above: where the towers and gates stand on the ring (layoutOf), and the pictures of
// each stretch of wall, tower and gate (paint). The map keeps the pictures and stamps them down; nothing
// here knows about the camera. Lengths are in tiles, and a picture is painted at q pixels a tile.
const TownWalls = (() => {
  const TAU = Math.PI * 2;
  const WALL_HW = 0.33; // half the thickness of the wall
  const WALL_H = 0.4, TOWER_H = 0.62; // how far the faces drop below the top, as drawn
  const SPAN = 4.6; // tiles between towers, about
  // a main gate has two round towers and a gatehouse over the road; a side gate, two small turrets and an arch
  const GATE = { main: { open: 0.52, r: 0.56 }, side: { open: 0.4, r: 0.4 } };
  const TOWER_R = 0.52;
  // stone by town: grey limestone, warm sandstone, pale chalky stone, dark ragstone
  const STONE = [[158, 153, 142], [172, 156, 126], [182, 177, 162], [138, 135, 129]];
  const ROOF = [['#7b4a38', 'tile'], ['#5f6671', 'slate'], ['#80583a', 'tile']];

  const norm = (t) => ((t % TAU) + TAU) % TAU;
  const turn = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b)); // from b to a, the short way
  function rnd(i, k) {
    let x = Math.imul((i | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(k + 1, 0xc2b2ae35);
    x ^= x >>> 13;
    x = Math.imul(x, 0x27d4eb2f);
    return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
  }

  // ---------- where everything stands ----------
  // ways: [{ pts: [[x, y]...], main }] the streets and roads. A gate stands where one crosses the ring, or
  // where a street ends just inside it. wet(x, y): no wall over water. f: how much of the ring is built, from
  // angle 0 round. Gives { spans, towers, gates, trench } in tiles from the middle of the town.
  function layoutOf({ R, f, ways, reach, wet, seed }) {
    const cross = [];
    const add = (x, y, main) => cross.push({ a: norm(Math.atan2(y, x)), main });
    for (const w of ways) {
      const l = w.pts;
      if (l.length < 2) continue;
      if (!w.road) for (const p of [l[0], l[l.length - 1]]) {
        const d = Math.hypot(p[0], p[1]);
        if (d < R && d >= reach - 0.8) add(p[0], p[1], w.main);
      }
      for (let i = 0; i + 1 < l.length; i++) {
        const [x1, y1] = l[i], [x2, y2] = l[i + 1], dx = x2 - x1, dy = y2 - y1;
        // where the way crosses the circle
        const A = dx * dx + dy * dy, B = 2 * (x1 * dx + y1 * dy), C = x1 * x1 + y1 * y1 - R * R, D = B * B - 4 * A * C;
        if (!A || D < 0) continue;
        for (const e of [-1, 1]) {
          const t = (-B + e * Math.sqrt(D)) / (2 * A);
          if (t >= 0 && t < 1) add(x1 + dx * t, y1 + dy * t, w.main);
        }
      }
    }
    // main ways choose their place first; a way that comes close to a gate already there goes through it
    cross.sort((p, q) => (q.main ? 1 : 0) - (p.main ? 1 : 0) || p.a - q.a);
    const gates = [];
    const isWet = (a) => wet(Math.cos(a) * R, Math.sin(a) * R);
    for (const c of cross) {
      if (isWet(c.a)) continue;
      for (const main of c.main ? [true, false] : [false]) { // no room for a great gate: a small one
        const k = GATE[main ? 'main' : 'side'], half = (k.open + k.r * 2) / R;
        if (gates.some((g) => Math.abs(turn(g.a, c.a)) < g.half + half)) continue;
        gates.push({ a: c.a, main, half, at: (k.open + k.r) / R });
        break;
      }
    }
    const full = f >= 1 - 1e-6, upTo = Math.min(1, f) * TAU;
    // a gate goes up when the wall has come as far as its near tower
    const live = gates.filter((g) => full || norm(g.a) + g.at <= upTo);
    // walk round the ring in small steps: open wall, or a break (water, a gate, not built yet)
    const N = Math.max(48, Math.ceil(R * TAU * 5)), step = TAU / N;
    const kind = (a) => {
      if (isWet(a)) return 'w';
      if (live.some((g) => Math.abs(turn(a, g.a)) < g.at)) return 'g';
      if (!full && norm(a) > upTo) return 'u';
      return 'b';
    };
    const K = Array.from({ length: N }, (_, i) => kind((i + 0.5) * step));
    const at = (a, r = R) => [Math.cos(a) * r, Math.sin(a) * r];
    const towers = [], spans = [], trench = [];
    const runs = [];
    const start = K.findIndex((v, i) => v !== K[(i + N - 1) % N]);
    if (start < 0) runs.push({ k: K[0], a: 0, b: TAU, ring: true });
    else for (let i = 0; i < N;) {
      let n = 1;
      while (i + n < N && K[(start + i + n) % N] === K[(start + i) % N]) n++;
      runs.push({ k: K[(start + i) % N], a: (start + i) * step, b: (start + i + n) * step });
      i += n;
    }
    runs.forEach((r, i) => {
      if (r.k === 'u') trench.push([r.a, r.b]);
      if (r.k !== 'b') return;
      const prev = runs[(i + runs.length - 1) % runs.length].k, next = runs[(i + 1) % runs.length].k;
      const len = (r.b - r.a) * R, n = Math.max(1, Math.round(len / SPAN));
      if (len < 0.5 && !(prev === 'g' && next === 'g')) return; // a scrap of wall between two pools
      for (let k = 0; k < n; k++) {
        const a = r.a + ((r.b - r.a) * k) / n, b = r.a + ((r.b - r.a) * (k + 1)) / n;
        // the end still being built is stepped down, with no tower on it yet
        spans.push({ p: at(a), q: at(b), raw: k === n - 1 && next === 'u', id: Math.round(norm(a) * 1000) + seed * 7919 });
      }
      // gate towers belong to their gates; the wall's own towers stand between, and where it meets the water
      for (let k = r.ring || prev !== 'g' ? 0 : 1; k <= n; k++) {
        if (k === n && (r.ring || next === 'g' || next === 'u')) continue;
        const a = r.a + ((r.b - r.a) * k) / n;
        towers.push({ at: at(a), id: Math.round(norm(a) * 1000) + seed * 104729 });
      }
    });
    return { spans, towers, trench, R, gates: live.map((g) => ({ a: g.a, main: g.main, at: at(g.a), ends: [at(g.a - g.at), at(g.a + g.at)], id: Math.round(g.a * 1000) + seed * 31 })) };
  }

  // ---------- pictures ----------
  let g = null, q = 1, snow = 0, base = STONE[0], old = false, baked = false;
  const tone = (d, w = 0) => { // the stone, lighter or darker by d, with w of the snow on it
    const k = Math.min(1, w * snow);
    return `rgb(${[0, 1, 2].map((i) => Math.round((base[i] + d) * (1 - k) + [234, 239, 246][i] * k)).join(',')})`;
  };
  const poly = (P, c) => {
    g.fillStyle = c;
    g.beginPath();
    for (const p of P) g.lineTo(p[0] * q, p[1] * q);
    g.closePath();
    g.fill();
  };
  const disc = (x, y, r, c) => {
    g.fillStyle = c;
    g.beginPath();
    g.arc(x * q, y * q, Math.max(0.3, r * q), 0, TAU);
    g.fill();
  };
  const line = (P, w, c) => {
    g.strokeStyle = c;
    g.lineWidth = Math.max(0.5, w * q);
    g.beginPath();
    for (const p of P) g.lineTo(p[0] * q, p[1] * q);
    g.stroke();
  };
  const fine = () => q >= 22;

  // an upright face hanging from the edge a-b down by h, laid in courses, lit by the way it looks
  function face(a, b, h, id, slits) {
    if (a[0] > b[0]) [a, b] = [b, a];
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    const lit = -34 - 18 * (dy / L); // a face looking left catches more light than one looking right
    poly([a, b, [b[0], b[1] + h], [a[0], a[1] + h]], tone(lit));
    // darker toward the foot
    poly([[a[0], a[1] + h * 0.68], [b[0], b[1] + h * 0.68], [b[0], b[1] + h], [a[0], a[1] + h]], 'rgba(40,34,26,0.2)');
    if (!fine() || dx < 0.1) return;
    const rows = 4;
    for (let r = 0; r < rows; r++) {
      const y0 = (h * r) / rows, y1 = (h * (r + 1)) / rows, w = 0.24, off = r % 2 ? w / 2 : 0;
      for (let x = -off, k = 0; x < dx; x += w, k++) {
        const u0 = Math.max(0, x) / dx, u1 = Math.min(dx, x + w) / dx;
        if (u1 - u0 < 0.001) continue;
        const v = (rnd(id + r * 97, k) - 0.5) * 24;
        poly([[a[0] + dx * u0, a[1] + dy * u0 + y0], [a[0] + dx * u1, a[1] + dy * u1 + y0], [a[0] + dx * u1, a[1] + dy * u1 + y1], [a[0] + dx * u0, a[1] + dy * u0 + y1]], v > 0 ? `rgba(255,248,230,${v / 90})` : `rgba(30,24,16,${-v / 80})`);
        if (r || q >= 34) line([[a[0] + dx * u0, a[1] + dy * u0 + y0], [a[0] + dx * u0, a[1] + dy * u0 + y1]], 0.012, 'rgba(40,34,26,0.35)');
      }
      if (r) line([[a[0], a[1] + y0], [b[0], b[1] + y0]], 0.014, 'rgba(40,34,26,0.4)');
    }
    if (slits) for (let k = 1; k < slits; k++) {
      const u = k / slits;
      poly([[a[0] + dx * u - 0.022, a[1] + dy * u + h * 0.22], [a[0] + dx * u + 0.022, a[1] + dy * u + h * 0.22], [a[0] + dx * u + 0.022, a[1] + dy * u + h * 0.7], [a[0] + dx * u - 0.022, a[1] + dy * u + h * 0.7]], '#1f1a14');
    }
  }

  // one block of the battlements, standing up a little from the wall: its dark side, then its lit top
  function merlon(x, y, ux, uy, l, w) {
    const vx = -uy, vy = ux;
    const P = [[x - ux * l - vx * w, y - uy * l - vy * w], [x + ux * l - vx * w, y + uy * l - vy * w], [x + ux * l + vx * w, y + uy * l + vy * w], [x - ux * l + vx * w, y - uy * l + vy * w]];
    poly(P.map((p) => [p[0] + 0.03, p[1] + 0.07]), 'rgba(34,28,20,0.55)');
    poly(P.map((p) => [p[0], p[1] + 0.035]), tone(-46));
    poly(P.map((p) => [p[0], p[1] - 0.02]), tone(26, 1));
  }

  // a stretch of wall between two towers; out: which way is outside, as a unit vector
  function paintSpan(sp) {
    const [p0, q0] = [sp.p, sp.q], L = Math.hypot(q0[0] - p0[0], q0[1] - p0[1]) || 0.01;
    const ux = (q0[0] - p0[0]) / L, uy = (q0[1] - p0[1]) / L;
    let nx = uy, ny = -ux; // outward: away from the middle of the town, which lies at 0,0
    if (nx * (p0[0] + q0[0]) + ny * (p0[1] + q0[1]) < 0) {
      nx = -nx;
      ny = -ny;
    }
    const P = (d, o) => [p0[0] + ux * d + nx * o, p0[1] + uy * d + ny * o];
    const hw = WALL_HW, end = sp.raw ? Math.max(0.2, L - 0.9) : L;
    if (baked) poly([P(0, -hw), P(0, hw), P(end, hw), P(end, -hw)].map((p) => [p[0] + 0.22, p[1] + WALL_H + 0.16]), 'rgba(0,0,0,0.26)');
    if (sp.raw) {
      // the end being built: courses stepped down one after another, each a little lower
      for (let k = 2; k >= 0; k--) {
        const d0 = end - 0.05, d1 = end + 0.3 * (k + 1), drop = WALL_H * (0.3 + 0.27 * k), w = hw * 0.92;
        const Q = [P(d0, -w), P(d0, w), P(d1, w), P(d1, -w)].map((p) => [p[0], p[1] + drop]);
        const e = ny > 0 ? [Q[1], Q[2]] : [Q[0], Q[3]];
        face(e[0], e[1], WALL_H - drop + 0.02, sp.id + k, 0);
        poly(Q, tone(4 - k * 9, 0.8));
        if (fine()) for (let j = 0; j < 5; j++) { // loose stones and mortar on the open course
          const c = P(d0 + (d1 - d0) * rnd(sp.id + k, j), (rnd(sp.id + k, j + 9) - 0.5) * w * 1.5);
          disc(c[0], c[1] + drop, 0.05 + rnd(sp.id, j + k * 5) * 0.03, tone(-30 + j * 12, 0.5));
        }
      }
    }
    const lo = ny > 0 ? hw : -hw; // the long side that looks down the screen shows its face
    face(P(0, lo), P(end, lo), WALL_H, sp.id, ny > 0 ? Math.max(2, Math.round(end / 0.9)) : 0);
    if (sp.raw) {
      const e = [P(end, -hw), P(end, hw)];
      face(e[0], e[1], WALL_H * 0.3, sp.id + 5, 0);
    }
    // the wall-walk: flagstones between the battlements and a low kerb
    poly([P(0, -hw), P(0, hw), P(end, hw), P(end, -hw)], tone(-6, 0.85));
    if (fine()) {
      for (let d = 0, k = 0; d < end; k++) {
        const w = 0.26 + rnd(sp.id, k + 40) * 0.2, e = Math.min(end, d + w), v = (rnd(sp.id, k + 80) - 0.5) * 0.16;
        poly([P(d, -hw + 0.07), P(d, hw - 0.14), P(e, hw - 0.14), P(e, -hw + 0.07)], v > 0 ? `rgba(255,250,236,${v * (1 - snow * 0.8)})` : `rgba(40,32,20,${-v * (1 - snow * 0.8)})`);
        line([P(e, -hw + 0.07), P(e, hw - 0.14)], 0.014, `rgba(50,42,32,${0.4 * (1 - snow * 0.8)})`);
        d = e;
      }
      if (snow > 0.05) line([P(0, -0.03), P(end, -0.03)], 0.13, `rgba(150,140,126,${0.5 * snow})`); // the watch's trodden path
    }
    // the parapet's shade falls on the walk where the light comes over it (from the upper left)
    const shade = -nx * 0.55 - ny * 0.8;
    if (shade > 0) line([P(0, hw - 0.2), P(end, hw - 0.2)], 0.12, `rgba(30,24,16,${0.3 * shade})`);
    line([P(0, -hw + 0.035), P(end, -hw + 0.035)], 0.07, tone(14, 1));
    line([P(0, -hw + 0.08), P(end, -hw + 0.08)], 0.02, 'rgba(40,34,26,0.45)');
    line([P(0, hw - 0.07), P(end, hw - 0.07)], 0.14, tone(-22, 0.4));
    const n = Math.max(1, Math.round(end / 0.36)), l = (end / n) * 0.29;
    for (let k = 0; k < n; k++) {
      if (old && rnd(sp.id, k + 200) < 0.3) continue; // an outgrown wall loses its battlements
      const c = P(((k + 0.5) * end) / n, hw - 0.07);
      merlon(c[0], c[1], ux, uy, l, 0.07);
    }
    // a stair up from the town, against the inner side
    if (!sp.raw && L > 3 && fine() && rnd(sp.id, 3) < 0.6) {
      const d0 = L * (0.3 + rnd(sp.id, 4) * 0.25), m = 7, w = 0.13;
      for (let k = 0; k < m; k++) {
        const drop = ny > 0 ? WALL_H * 0.5 * (1 - (k + 1) / m) : WALL_H * (1 - (k + 1) / m), o0 = -hw - 0.24;
        const Q = [P(d0 + k * w, o0), P(d0 + k * w, -hw), P(d0 + (k + 1) * w, -hw), P(d0 + (k + 1) * w, o0)].map((p) => [p[0], p[1] + drop]);
        if (ny <= 0) face(Q[0], Q[3], WALL_H - drop, sp.id + k, 0);
        poly(Q, tone(-14 + k * 5, 0.9));
        line([Q[0], Q[1]], 0.02, 'rgba(40,34,26,0.5)');
      }
    }
    // moss and damp, more of it on an old wall
    if (fine()) for (let k = 0; k < (old ? 16 : 5) * Math.min(1, L / 4); k++) {
      const c = P(rnd(sp.id, k + 300) * end, (rnd(sp.id, k + 340) - 0.5) * hw * 1.7);
      disc(c[0], c[1] + rnd(sp.id, k + 360) * 0.06, 0.03 + rnd(sp.id, k + 380) * (old ? 0.1 : 0.05), `rgba(84,98,48,${(old ? 0.4 : 0.24) * (1 - snow)})`);
    }
  }

  // a round tower: its drum, and on top either battlements round an open platform or a cone of tiles
  function paintTower(x, y, r, id, o) {
    const H = o.h || TOWER_H, top = y - 0.12;
    if (baked) disc(x + 0.24, y + H * 0.8, r, 'rgba(0,0,0,0.26)');
    const lg = g.createLinearGradient((x - r) * q, 0, (x + r) * q, 0);
    lg.addColorStop(0, tone(-26));
    lg.addColorStop(0.3, tone(-8));
    lg.addColorStop(1, tone(-72));
    g.fillStyle = lg;
    g.beginPath();
    g.arc(x * q, (top + H) * q, r * q, 0, Math.PI);
    g.lineTo((x - r) * q, top * q);
    g.lineTo((x + r) * q, top * q);
    g.closePath();
    g.fill();
    if (fine()) {
      const rows = 5;
      for (let k = 1; k <= rows; k++) {
        const yy = top + (H * k) / rows;
        g.strokeStyle = 'rgba(36,30,22,0.32)';
        g.lineWidth = Math.max(0.5, 0.014 * q);
        g.beginPath();
        g.arc(x * q, yy * q, r * q, 0.02, Math.PI - 0.02);
        g.stroke();
        for (let j = 0; j < 8; j++) { // joints, closer together toward the drum's sides
          const a = ((j + (k % 2 ? 0.5 : 0)) / 8) * Math.PI, jx = x + Math.cos(a) * r, jy = yy + Math.sin(a) * r;
          if (a > 0.1 && a < 3.04) line([[jx, jy], [jx, jy - H / rows]], 0.012, 'rgba(36,30,22,0.3)');
        }
      }
      for (const a of [0.9, 1.57, 2.24]) {
        const jx = x + Math.cos(a) * r, jy = top + Math.sin(a) * r + H * 0.32;
        poly([[jx - 0.022, jy], [jx + 0.022, jy], [jx + 0.022, jy + H * 0.36], [jx - 0.022, jy + H * 0.36]], '#1f1a14');
      }
    }
    disc(x, top, r, tone(-20, 0.5));
    if (o.roof) {
      cone(x, top, r * 0.98, o.roof, id);
      return;
    }
    // the platform, sunk behind its parapet, with a trapdoor
    disc(x, top, r * 0.72, tone(-52));
    disc(x + r * 0.04, top + r * 0.08, r * 0.64, tone(-10, 0.95));
    if (fine()) {
      for (let k = 0; k < 9; k++) {
        const a = rnd(id, k) * TAU, d = Math.sqrt(rnd(id, k + 20)) * r * 0.55;
        disc(x + Math.cos(a) * d, top + r * 0.06 + Math.sin(a) * d, 0.05, k % 2 ? `rgba(40,32,20,${0.12 * (1 - snow)})` : `rgba(255,250,236,${0.12 * (1 - snow)})`);
      }
      const tx = x - r * 0.12, ty = top + r * 0.02, w = r * 0.2;
      poly([[tx - w, ty - w], [tx + w, ty - w], [tx + w, ty + w], [tx - w, ty + w]], '#4a3524');
      for (let k = 0; k < 3; k++) line([[tx - w + ((k + 0.5) * w * 2) / 3, ty - w], [tx - w + ((k + 0.5) * w * 2) / 3, ty + w]], 0.02, 'rgba(190,150,100,0.55)');
    }
    const n = Math.max(7, Math.round((TAU * r) / 0.36));
    for (let k = 0; k < n; k++) {
      if (old && rnd(id, k + 60) < 0.3) continue;
      const a = ((k + 0.5) / n) * TAU - Math.PI / 2;
      merlon(x + Math.cos(a) * r * 0.87, top + Math.sin(a) * r * 0.87, -Math.sin(a), Math.cos(a), ((TAU * r) / n) * 0.28, 0.065);
    }
  }

  // a cone roof seen from above and a little in front: slices lit from the upper left, rings of tiles, a finial
  function cone(x, y, r, roof, id) {
    const [hex] = roof, c = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)), n = 20;
    const px = x, py = y - r * 0.28; // the point stands up, so it is drawn a little higher
    disc(x, y + 0.03, r * 1.06, 'rgba(24,18,12,0.5)');
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU, b = ((k + 1.15) / n) * TAU, m = a + Math.PI / n;
      const lit = (-Math.cos(m) * 0.6 - Math.sin(m) * 0.8) * 30 + (rnd(id, k) - 0.5) * 8, w = Math.min(0.88, snow * (0.8 + 0.12 * Math.sin(m + 2)));
      poly([[px, py], [x + Math.cos(a) * r, y + Math.sin(a) * r], [x + Math.cos(b) * r, y + Math.sin(b) * r]], `rgb(${c.map((v, i) => Math.round((v + lit) * (1 - w) + ([232, 237, 244][i] + lit * 0.7) * w)).join(',')})`);
    }
    if (fine()) for (let k = 1; k < 6; k++) {
      const t = k / 6;
      g.strokeStyle = `rgba(24,16,12,${0.3 * (1 - snow * 0.85)})`;
      g.lineWidth = Math.max(0.5, 0.016 * q);
      g.beginPath();
      g.arc((px + (x - px) * t) * q, (py + (y - py) * t) * q, r * t * q, 0, TAU);
      g.stroke();
    }
    g.strokeStyle = 'rgba(24,18,12,0.45)';
    g.lineWidth = Math.max(0.5, 0.025 * q);
    g.beginPath();
    g.arc(x * q, y * q, r * q, 0, TAU);
    g.stroke();
    disc(px, py, 0.05, '#d8bd72');
  }

  const roofOf = (seed) => ROOF[Math.floor(rnd(seed, 11) * ROOF.length)];
  const axes = (gt) => {
    const [a, b] = gt.ends, L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, k = GATE[gt.main ? 'main' : 'side'];
    const d = Math.hypot(gt.at[0], gt.at[1]) || 1;
    return { k, tx: (b[0] - a[0]) / L, ty: (b[1] - a[1]) / L, ox: gt.at[0] / d, oy: gt.at[1] / d };
  };
  // what stands under the arch: the door leaves, swung back against the passage, or shut across it
  function paintDoors(gt, shut) {
    const { k, tx, ty, ox, oy } = axes(gt), [x, y] = gt.at, w = k.open;
    const leaf = (A, B) => {
      line([[A[0] + 0.03, A[1] + 0.12], [B[0] + 0.03, B[1] + 0.12]], 0.12, 'rgba(20,14,8,0.45)');
      line([[A[0], A[1] + 0.07], [B[0], B[1] + 0.07]], 0.1, '#3a281a');
      line([A, B], 0.1, '#7a5836');
      for (const u of [0.25, 0.75]) disc(A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, 0.045, '#2c2620'); // iron straps
    };
    for (const e of [-1, 1]) {
      const hx = x + tx * w * e - ox * 0.3, hy = y + ty * w * e - oy * 0.3; // hung inside, opening inward
      if (shut) leaf([hx, hy], [hx - tx * w * e * 0.98, hy - ty * w * e * 0.98]);
      else leaf([hx, hy], [hx - ox * w * 0.95 - tx * e * 0.04, hy - oy * w * 0.95 - ty * e * 0.04]);
    }
  }
  // the gatehouse over the road, from tower to tower, with the dark arch in the side that faces us
  function paintArch(gt, shut) {
    const { k, tx, ty, ox, oy } = axes(gt), [x, y] = gt.at, w = k.open + 0.18, dp = gt.main ? 0.44 : 0.27, H = gt.main ? TOWER_H * 0.86 : WALL_H, up = gt.main ? 0.1 : 0;
    const P = (a, o) => [x + tx * a + ox * o, y + ty * a + oy * o - up], lo = oy > 0 ? dp : -dp;
    // it runs in behind the two towers, so what they cover is left out
    const TH = gt.main ? TOWER_H * 1.15 : TOWER_H * 0.8;
    for (const e of gt.ends) {
      g.beginPath();
      g.rect(-1e4, -1e4, 2e4, 2e4);
      g.moveTo((e[0] + k.r) * q, (e[1] - 0.12 + TH) * q);
      g.arc(e[0] * q, (e[1] - 0.12 + TH) * q, k.r * q, 0, Math.PI);
      g.arc(e[0] * q, (e[1] - 0.12) * q, k.r * q, Math.PI, TAU);
      g.closePath();
      g.clip('evenodd');
    }
    if (Math.abs(oy) > 0.3) {
      face(P(-w, lo), P(w, lo), H, gt.id, 0);
      // the arch: a round head over the way through, ringed with cut stones
      const A = P(-k.open * 0.8, lo), B = P(k.open * 0.8, lo), m = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], r = Math.abs(B[0] - A[0]) / 2, sl = (B[1] - A[1]) / ((B[0] - A[0]) || 1);
      const arch = (rr, foot) => {
        const Q = [[m[0] - rr, m[1] + H - sl * rr + foot]];
        for (let j = 0; j <= 12; j++) {
          const a = Math.PI + (j / 12) * Math.PI;
          Q.push([m[0] + Math.cos(a) * rr, m[1] + H * 0.72 + Math.sin(a) * H * 0.5 * (rr / r) + sl * Math.cos(a) * rr]);
        }
        Q.push([m[0] + rr, m[1] + H + sl * rr + foot]);
        return Q;
      };
      poly(arch(r + 0.07, 0), tone(8));
      poly(arch(r, 0.01), shut ? '#5a4028' : '#191410');
      if (fine()) {
        const bars = shut ? 7 : 5;
        for (let j = 1; j < bars; j++) {
          const bx = m[0] - r + (2 * r * j) / bars, t = Math.sqrt(Math.max(0, 1 - ((bx - m[0]) / r) ** 2));
          const y0 = m[1] + H * 0.72 - t * H * 0.5 + sl * (bx - m[0]);
          line([[bx, y0], [bx, shut ? m[1] + H + sl * (bx - m[0]) : y0 + H * 0.2]], 0.022, shut ? '#2a1e14' : '#8b8478'); // the portcullis, drawn up
        }
      }
    } else if (ty * (oy >= 0 ? 1 : -1) !== 0) {
      face(P(-w, lo), P(w, lo), H * 0.6, gt.id, 0);
    }
    poly([P(-w, -dp), P(-w, dp), P(w, dp), P(w, -dp)], tone(-6, 0.9));
    if (fine()) for (let j = 1; j < 5; j++) line([P(-w + (2 * w * j) / 5, -dp + 0.1), P(-w + (2 * w * j) / 5, dp - 0.1)], 0.014, `rgba(50,42,32,${0.4 * (1 - snow * 0.8)})`);
    for (const e of gt.main ? [-1, 1] : [1]) {
      line([P(-w, e * (dp - 0.07)), P(w, e * (dp - 0.07))], 0.14, tone(-22, 0.4));
      const n = gt.main ? 4 : 3;
      for (let j = 0; j < n; j++) {
        const c = P(-w + ((j + 0.5) * 2 * w) / n, e * (dp - 0.07));
        merlon(c[0], c[1], tx, ty, (w / n) * 0.58, 0.07);
      }
    }
  }

  // how much room a picture needs, [x0, y0, x1, y1] in tiles from the middle of the town
  function boxOf(kind, o) {
    if (kind === 'span') return [Math.min(o.p[0], o.q[0]) - 0.75, Math.min(o.p[1], o.q[1]) - 0.75, Math.max(o.p[0], o.q[0]) + 0.85, Math.max(o.p[1], o.q[1]) + 1.15];
    const m = kind === 'tower' ? 0.95 : 2.1;
    return [o.at[0] - m, o.at[1] - m, o.at[0] + m, o.at[1] + m + 0.5];
  }
  // kind: span, tower, gate (its towers and doors) or arch (what passes over people's heads)
  function paint(ctx, kind, o, opt) {
    [g, q, snow, old, baked] = [ctx, opt.q, opt.snow, !!opt.old, opt.baked];
    base = STONE[Math.floor(rnd(opt.seed, 5) * STONE.length)].map((v) => v - (old ? 14 : 0));
    g.lineCap = 'butt';
    g.lineJoin = 'miter';
    if (kind === 'span') paintSpan(o);
    else if (kind === 'tower') paintTower(o.at[0], o.at[1], TOWER_R, o.id, { roof: !old && rnd(o.id, 7) < 0.3 ? roofOf(opt.seed) : null });
    else if (kind === 'arch') paintArch(o, opt.shut);
    else {
      paintDoors(o, opt.shut);
      const { k } = axes(o);
      for (const e of [...o.ends].sort((a, b) => a[1] - b[1])) paintTower(e[0], e[1], k.r, o.id + Math.round(e[0] * 10), { roof: o.main && !old ? roofOf(opt.seed) : null, h: o.main ? TOWER_H * 1.15 : TOWER_H * 0.8 });
    }
    g = null;
  }

  return { layoutOf, boxOf, paint, roofOf, stoneOf: (seed) => STONE[Math.floor(rnd(seed, 5) * STONE.length)], WALL_HW, TOWER_R, GATE };
})();
