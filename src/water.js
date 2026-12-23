// Water led by people: ditches from the rivers and lakes to the dry fields, dams that hold back the spring
// flood for the summer, stone channels that bring clean water into the towns, and wells enough for everyone.
//
// Water only runs downhill, so a ditch must start upstream of (higher than) the fields it is to water, and
// land that lies too high stays dry until a dam lifts the river. A river only holds so much: in a drought it
// shrinks, those upstream take their share first, and the fields at the end of the line go dry. Ditches silt up
// every year and must be cleared again; where there are no hands to do it, they choke and the fields fail.
//
// st.canals: [{ a: the tile the water comes from, p: the tiles to dig, in order, n: how many are dug,
//   up: the branch it leaves (-1: open water), lvl: how high the water stands, q: how much of the water it
//   needs it gets (0..1), q0: the same in an ordinary year, silt: 0..100 }]
// st.dam: { i: the tile it stands on, dx, dy: the way the river runs, pond: tiles it drowns, work, need, up: it stands }
// st.aqua: { a, p, n }: a stone channel into the town. s.ponds: { tile: settlement } the drowned tiles.
module.exports = (d) => {
  const { T, DAY, YEAR, hash, rnd, log, histMark, setTile, clanOfSt, landOwner, lieOf, inTown, planOf, waterMoved, weatherNow, wxFor, isMine, livingClans, tension, hasCivicAt } = d;
  const NB = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const WET_R = 3; // how far to each side of a ditch the water can be led
  // How fast crops grow against plain rain-fed fields, for a people that knows how to lead water: banked
  // fields hold the rain a little better, and those a ditch reaches do far better still. (Together the land
  // feeds about as many as when every field of such a people grew 1.3 times as fast.)
  const BANKED = +(process.env.WATER_BANKED || 1.1), GREEN = +(process.env.WATER_GREEN || 1);
  const LIFT = 0.06; // how much higher than the water a field may lie: dug a little deeper, or lifted by buckets
  const DAM_HEAD = 0.1; // how much a dam raises the water behind it
  const DIG_R = 24, DIG_MAX = 18, BRANCHES = 8, SILT_YEAR = 16, CLEAN_AT = 25;
  const PER_FIELD = 12; // tiles of land that must drain into a river for each field it can water
  const LOW_WATER = 0.3; // what is left of a river in a drought
  const WELL_FOLK = 45; // people one well can serve
  const WORK = { canal: 90, dredge: 60, dam: 120, aqueduct: 150 };

  const W = () => d.size()[0], H = () => d.size()[1];
  const xy = (i) => [i % W(), (i / W()) | 0];
  const lives = (st) => st.pop > 0 && !st.nomad && !st.steppe;
  const digs = (s, st) => lives(st) && !!clanOfSt(s, st).techs.irrigation;
  const bump = (s) => { s.canalV = (s.canalV || 0) + 1; };

  // ---- fresh water, and how near it is ----
  // (from the lie of the land, not from the tiles, so a bridge changes nothing; the sea is salt)
  const bankC = new WeakMap();
  function banks(s) {
    let m = bankC.get(s);
    if (m) return m;
    const w = W(), h = H(), { sea } = lieOf(s);
    m = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (!isRiver(s, i) || sea[i]) continue;
      const [x, y] = xy(i);
      for (let b = -WET_R; b <= WET_R; b++) for (let a = -WET_R; a <= WET_R; a++) {
        if (a * a + b * b <= WET_R * WET_R + 1 && x + a >= 0 && y + b >= 0 && x + a < w && y + b < h) m[(y + b) * w + x + a] = 1;
      }
    }
    bankC.set(s, m);
    return m;
  }
  const isWet = (t) => t === T.WATER || t === T.BRIDGE || t === T.FORD || t === T.FERRY;
  // natural water: not a pond people made
  const isRiver = (s, i) => isWet(s.tiles[i]) && !(s.ponds && s.ponds[i]);
  const fresh = (s, i) => isWet(s.tiles[i]) && !lieOf(s).sea[i];

  // ---- which ground is watered ----
  const mapC = new WeakMap();
  function levels(s) {
    let c = mapC.get(s);
    if (c && c.v === (s.canalV || 0)) return c;
    const w = W(), h = H();
    c = { v: s.canalV || 0, now: new Float32Array(w * h), norm: new Float32Array(w * h), on: new Uint8Array(w * h) };
    for (const st of s.settlements) {
      for (const b of st.canals || []) {
        const choke = 1 - Math.max(0, b.silt - 30) / 70, now = b.q * choke, norm = b.q0 * choke;
        for (let k = 0; k < b.n; k++) {
          c.on[b.p[k]] = 1;
          if (!(norm > 0)) continue;
          const [x, y] = xy(b.p[k]);
          for (let v = -WET_R; v <= WET_R; v++) for (let u = -WET_R; u <= WET_R; u++) {
            if (u * u + v * v > WET_R * WET_R + 1 || x + u < 0 || y + v < 0 || x + u >= w || y + v >= h) continue;
            const j = (y + v) * w + x + u;
            if (now > c.now[j]) c.now[j] = now;
            if (norm > c.norm[j]) c.norm[j] = norm;
          }
        }
      }
      // (the channel into a town is not for the fields, but nothing is built on it)
      if (st.aqua) for (let k = 0; k < st.aqua.n; k++) c.on[st.aqua.p[k]] = 1;
    }
    mapC.set(s, c);
    return c;
  }
  // how well watered a tile is (0..1): by a ditch, or because its people carry water up from the bank beside it
  function wetAt(s, i, c, usual) {
    if (!c || !c.techs.irrigation) return 0;
    const m = levels(s), k = (usual ? m.norm : m.now)[i];
    return banks(s)[i] ? Math.max(k, usual || weatherNow(s) !== 'drought' ? 0.8 : 0.5) : k;
  }
  // for the crops, asked of every field at once: how much of the rain-fed growth a field makes
  function grower(s, land, rain) {
    const dry = weatherNow(s) === 'drought', ok = new Uint8Array(s.settlements.length + 1);
    let any = false;
    for (const st of s.settlements) if (digs(s, st)) any = ok[st.id] = 1;
    if (!any) return () => 1;
    const m = levels(s).now, bk = banks(s);
    return (i, spared) => {
      if (!ok[land[i]]) return 1;
      const w = bk[i] ? Math.max(m[i], dry ? 0.5 : 0.8) : m[i];
      // a drought leaves a quarter of the rain: water from the river makes up most of the rest
      return dry && !spared ? 1 + 3 * w : BANKED + GREEN * w;
    };
  }
  const usualGrowth = (s, i, c) => (c.techs.irrigation ? BANKED + GREEN * wetAt(s, i, c, true) : 1);
  // a harvest failing for want of rain fails less where the river waters the field
  const dearthEase = (s, x, y, c) => 0.5 * wetAt(s, Math.floor(y) * W() + Math.floor(x), c);
  const on = (s, x, y) => !!levels(s).on[y * W() + x];

  // ---- finding a way for the water ----
  // Spreads out from the sources over ground the water can run down (or that lies at most `lift` above it).
  // from: [{ i, lvl, up }]. Returns what it reached: tile -> { g: how far, f: the tile before, lvl, up }.
  function spread(s, from, lift, max, step) {
    const { elev } = lieOf(s), w = W(), h = H(), seen = new Map(), rows = [];
    const put = (g, i, f, lvl, up) => {
      const o = seen.get(i);
      if (o && o.g <= g) return;
      seen.set(i, { g, f, lvl, up });
      (rows[Math.ceil(g)] = rows[Math.ceil(g)] || []).push([g, i]);
    };
    for (const q of from) put(0, q.i, -1, q.lvl, q.up);
    for (let r = 0; r <= max; r++) {
      const row = rows[r] || [];
      for (let k = 0; k < row.length; k++) { // (the row grows while it is read)
        const [g, i] = row[k], o = seen.get(i);
        if (o.g !== g) continue;
        const [x, y] = xy(i);
        for (const [a, b] of NB) {
          if (x + a < 1 || y + b < 1 || x + a >= w - 1 || y + b >= h - 1) continue;
          const j = (y + b) * w + x + a;
          if (elev[j] > o.lvl + lift) continue;
          const c = step(j, x + a, y + b);
          if (c > 0 && g + c <= max) put(g + c, j, i, o.lvl, o.up);
        }
      }
    }
    return seen;
  }
  function trace(seen, i) {
    const p = [];
    let o = seen.get(i), at = i;
    while (o.f >= 0) {
      p.push(at);
      at = o.f;
      o = seen.get(at);
    }
    return { a: at, p: p.reverse(), up: seen.get(i).up, lvl: seen.get(i).lvl };
  }
  // how high the water stands: a river at its bed, a pond at its dam's lip
  function levelOf(s, i) {
    const { fill } = lieOf(s), id = s.ponds && s.ponds[i], st = id && s.settlements[id - 1];
    return st && st.dam ? fill[st.dam.i] + DAM_HEAD : fill[i];
  }
  // open fresh water within reach, that has land beside it
  function sources(s, st, R) {
    const out = [], w = W(), X = Math.floor(st.x), Y = Math.floor(st.y);
    // the river just above a dam stands as high as the pond does
    const dam = st.dam && st.dam.up ? st.dam : null, high = dam ? new Set([dam.i, ...dam.pond]) : null;
    for (let y = Math.max(1, Y - R); y <= Math.min(H() - 2, Y + R); y++)
      for (let x = Math.max(1, X - R); x <= Math.min(w - 2, X + R); x++) {
        const i = y * w + x;
        if (!fresh(s, i) || !NB.some(([a, b]) => !isWet(s.tiles[i + b * w + a]))) continue;
        out.push({ i, lvl: high && high.has(i) ? levelOf(s, dam.i) + DAM_HEAD * (s.ponds[dam.i] ? 0 : 1) : levelOf(s, i), up: -1 });
      }
    return out;
  }
  const builtNear = (s, st, R) => s.buildings.filter((b) => Math.abs(b.x - st.x) < R && Math.abs(b.y - st.y) < R);

  // ---- a new ditch ----
  function planCanal(s, st) {
    const list = st.canals || [];
    if (list.length >= BRANCHES) return null;
    const w = W(), X = Math.floor(st.x), Y = Math.floor(st.y), R = DIG_R, own = landOwner(s), c = clanOfSt(s, st);
    // the fields still waiting for water, added up so that any square of them is counted at once
    const side = 2 * R + 2, sum = new Int32Array(side * side);
    let dry = 0;
    for (let v = 1; v < side; v++)
      for (let u = 1; u < side; u++) {
        const x = X - R + u - 1, y = Y - R + v - 1, i = y * w + x;
        const f = x >= 0 && y >= 0 && x < w && y < H() && s.tiles[i] === T.FIELD && own[i] === st.id && wetAt(s, i, c, true) < 0.4 ? 1 : 0;
        dry += f;
        sum[v * side + u] = f + sum[(v - 1) * side + u] + sum[v * side + u - 1] - sum[(v - 1) * side + u - 1];
      }
    st.dryFields = dry;
    if (dry < 5) return null;
    const gain = (x, y) => {
      const u0 = Math.max(0, x - X + R - WET_R), u1 = Math.min(side - 1, x - X + R + WET_R + 1), v0 = Math.max(0, y - Y + R - WET_R), v1 = Math.min(side - 1, y - Y + R + WET_R + 1);
      return u1 <= u0 || v1 <= v0 ? 0 : sum[v1 * side + u1] - sum[v0 * side + u1] - sum[v1 * side + u0] + sum[v0 * side + u0];
    };
    const from = sources(s, st, R);
    // or a side ditch off one already dug, while there is water enough in it
    list.forEach((b, k) => {
      if (b.n < b.p.length || b.q0 < 0.75) return;
      for (const i of b.p) from.push({ i, lvl: b.lvl, up: k });
    });
    const homes = builtNear(s, st, R + 2), taken = new Set(list.flatMap((b) => b.p));
    const seen = spread(s, from, LIFT, DIG_MAX, (j, x, y) => {
      const t = s.tiles[j];
      if (isWet(t) || taken.has(j) || (own[j] && own[j] !== st.id) || Math.hypot(x + 0.5 - st.x, y + 0.5 - st.y) < 4 || inTown(s, x, y)) return 0;
      if (homes.some((b) => Math.abs(b.x - x) < 2 && Math.abs(b.y - y) < 2)) return 0;
      return t === T.TREE ? 2 : t === T.BUSH ? 1.5 : 1;
    });
    let best = -1, bv = 0;
    for (const [i, o] of seen) {
      if (o.f < 0) continue;
      const [x, y] = xy(i), g = gain(x, y), v = g / (o.g + 6);
      if (g >= 5 && v > bv + 1e-9) {
        bv = v;
        best = i;
      }
    }
    if (best < 0) return null;
    return { ...trace(seen, best), n: 0, q: 0, q0: 0, silt: 0 };
  }

  // ---- how much water each gets ----
  // The river's size at the intake says how many fields it can water. Whoever is upstream drinks first.
  function share(s) {
    const { to, acc, sea } = lieOf(s), dry = weatherNow(s) === 'drought', own = landOwner(s);
    const heads = [];
    for (const st of s.settlements) {
      if (!st.canals || !st.canals.length) continue;
      st.canals.forEach((b) => { b.q = b.q0 = 0; });
      if (!digs(s, st)) continue; // nobody left to open the gates
      const dam = st.dam && st.dam.up ? st.dam : null;
      const need = new Map();
      st.canals.forEach((b, k) => {
        let r = k;
        while (st.canals[r].up >= 0) r = st.canals[r].up;
        const h = need.get(r) || need.set(r, new Set()).get(r), w = W();
        for (let t = 0; t < b.n; t++) {
          const [x, y] = xy(b.p[t]);
          for (let v = -WET_R; v <= WET_R; v++) for (let u = -WET_R; u <= WET_R; u++) {
            const j = (y + v) * w + x + u;
            if (x + u >= 0 && x + u < w && s.tiles[j] === T.FIELD && own[j] === st.id) h.add(j);
          }
        }
      });
      for (const [r, h] of need) {
        const a = st.canals[r].a;
        // a lake does not run short; a river is as big as the land that drains into it
        const river = s.rivers && !lieOf(s).lake[a] && !(s.ponds && s.ponds[a]), at = s.ponds && s.ponds[a] ? s.settlements[s.ponds[a] - 1].dam.i : bed(s, a);
        heads.push({ st, r, a: at, need: Math.max(1, h.size), acc: river || (s.ponds && s.ponds[a]) ? acc[at] : Infinity, stored: !!dam && (at === dam.i || below(to, dam.i, at)) });
      }
    }
    // upstream first (a river only grows on its way down)
    heads.sort((p, q) => p.acc - q.acc || p.st.id - q.st.id || p.r - q.r);
    const drawn = new Map(); // river tile -> [fields' worth taken above it, in an ordinary year, now, and by whom]
    for (const h of heads) {
      let q0 = 1, q = 1;
      if (h.acc < Infinity) {
        const up = drawn.get(h.a) || [0, 0, 0], cap = h.acc / PER_FIELD, now = cap * (dry ? (h.stored ? 0.85 : LOW_WATER) : 1);
        q0 = Math.max(0.1, Math.min(1, (cap - up[0]) / h.need));
        q = Math.max(0.05, Math.min(1, (now - up[1]) / h.need));
        // what they take is missing all the way down
        for (let i = h.a, k = 0; i >= 0 && k < 400 && !sea[i]; i = to[i], k++) {
          const e = drawn.get(i) || [0, 0, 0];
          drawn.set(i, [e[0] + q0 * h.need, e[1] + q * h.need, h.st.id]);
        }
        if (dry && q < 0.5 && up[2] && up[2] !== h.st.id && up[1] > 0) waterQuarrel(s, h.st, s.settlements[up[2] - 1]);
      }
      if (dry && !h.stored && q < 0.6) h.st.lowAt = s.tick;
      h.st.canals.forEach((b, k) => {
        let r = k;
        while (h.st.canals[r].up >= 0) r = h.st.canals[r].up;
        if (r !== h.r) return;
        b.q = +q.toFixed(3);
        b.q0 = +q0.toFixed(3);
      });
    }
    // a side ditch runs only as well as the one it leaves (which is always dug before it)
    for (const st of s.settlements) for (const b of st.canals || []) if (b.up >= 0) {
      const u = st.canals[b.up], k = 1 - Math.max(0, u.silt - 30) / 70;
      b.q = +(b.q * k).toFixed(3);
      b.q0 = +(b.q0 * k).toFixed(3);
    }
    bump(s);
  }
  // a big river is two spots wide: the water is counted on the one its bed follows
  function bed(s, i) {
    const { acc, lake } = lieOf(s);
    if (lake[i]) return i;
    let best = i;
    for (const [a, b] of NB) {
      const j = i + b * W() + a;
      if (isWet(s.tiles[j]) && !lake[j] && !(s.ponds && s.ponds[j]) && acc[j] > acc[best]) best = j;
    }
    return acc[i] >= 150 ? i : best;
  }
  // does the river run from a to b (a at most 60 tiles above b)?
  function below(to, a, b) {
    for (let i = a, k = 0; i >= 0 && k < 60; i = to[i], k++) if (i === b) return true;
    return false;
  }
  function waterQuarrel(s, low, high) {
    if (!high || !high.pop) return;
    const a = clanOfSt(s, low), b = clanOfSt(s, high);
    if (a === b || (low.waterFeud && s.tick - low.waterFeud < YEAR * 8)) return;
    low.waterFeud = high.waterFeud = s.tick;
    tension(s, a, b, 0.12);
    log(s, `The river runs low at ${low.name}, and upstream ${high.name} is turning what is left onto its own fields. The ${a.name} are bitter against the ${b.name} over the water.`, 'war');
  }

  // ---- dams ----
  // An earth bank across a small river, upstream of where the ditches leave it. Behind it the spring flood
  // stands as a pond through the summer: water in a drought, fish, and a higher river to dig from.
  function planDam(s, st) {
    if (!s.rivers || st.dam) return null;
    const head = (st.canals || []).find((b) => b.up < 0 && b.n === b.p.length && !lieOf(s).lake[b.a]);
    const { to, acc, fill, elev, lake, sea } = lieOf(s), w = W(), R = DIG_R;
    // they build one when the river has failed them, or when fields lie too high for its water
    if (!(st.lowAt && s.tick - st.lowAt < YEAR * 12) && !((st.dryFields || 0) >= 10)) return null;
    const X = Math.floor(st.x), Y = Math.floor(st.y), homes = builtNear(s, st, R + 8), own = landOwner(s), lodes = d.lodeTiles(s);
    let best = null, bv = -1;
    for (let y = Math.max(8, Y - R); y <= Math.min(H() - 9, Y + R); y++)
      for (let x = Math.max(8, X - R); x <= Math.min(w - 9, X + R); x++) {
        const i = y * w + x;
        if (s.tiles[i] !== T.WATER || lake[i] || sea[i] || acc[i] < 150 || acc[i] > 1500 || (s.ponds && s.ponds[i])) continue;
        if (own[i] && own[i] !== st.id) continue;
        const dist = Math.hypot(x - st.x, y - st.y);
        if (dist < 7 || inTown(s, x, y)) continue;
        if (head && !below(to, i, bed(s, head.a))) continue;
        // the way the river runs here
        let e = i;
        for (let k = 0; k < 3 && to[e] >= 0; k++) e = to[e];
        const [ex, ey] = xy(e), l = Math.hypot(ex - x, ey - y);
        if (!l) continue;
        const dx = (ex - x) / l, dy = (ey - y) / l;
        // the ground the water will cover: low, joined to the river, on the upstream side
        const pond = [], q = [i], seen = new Set(q);
        let bad = false;
        while (q.length && pond.length < 14 && !bad) {
          const j = q.shift(), [px, py] = xy(j);
          for (const [a, b] of NB) {
            const m = (py + b) * w + px + a, ox = px + a - x, oy = py + b - y;
            if (seen.has(m) || Math.hypot(ox, oy) > 4.2 || ox * dx + oy * dy > -0.4) continue;
            seen.add(m);
            const t = s.tiles[m];
            if (t === T.BRIDGE || t === T.FORD || t === T.FERRY) bad = true;
            else if (t === T.WATER) q.push(m);
            else if (elev[m] <= fill[i] + DAM_HEAD && pond.length < 14) {
              if (t === T.FIELD || (own[m] && own[m] !== st.id) || lodes.has(m) || inTown(s, px + a, py + b) || d.onRoad(s, px + a, py + b) || homes.some((o) => Math.abs(o.x - px - a) < 3 && Math.abs(o.y - py - b) < 3)) bad = true;
              else {
                pond.push(m);
                q.push(m);
              }
            }
          }
        }
        if (bad || pond.length < 5 || cutsOff(s, pond)) continue;
        const v = pond.length - dist * 0.25 - acc[i] / 600;
        if (v > bv) {
          bv = v;
          best = { i, dx: +dx.toFixed(2), dy: +dy.toFixed(2), pond, work: 0, need: 14 + pond.length * 2, up: false };
        }
      }
    return best;
  }
  // would the pond cut a piece of land off from the rest? (counted in the country close round it)
  function cutsOff(s, pond) {
    const w = W(), P = new Set(pond), [cx, cy] = xy(pond[0]), R = 11;
    const parts = (wet) => {
      const seen = new Set();
      let n = 0;
      for (let y = cy - R; y <= cy + R; y++) for (let x = cx - R; x <= cx + R; x++) {
        const i = y * w + x;
        if (x < 0 || y < 0 || x >= w || y >= H() || seen.has(i) || s.tiles[i] === T.WATER || (wet && P.has(i))) continue;
        n++;
        const q = [i];
        seen.add(i);
        while (q.length) {
          const j = q.pop(), [a, b] = xy(j);
          for (const [u, v] of NB) {
            const m = (b + v) * w + a + u;
            if (Math.abs(a + u - cx) > R || Math.abs(b + v - cy) > R || a + u < 0 || b + v < 0 || a + u >= w || b + v >= H() || seen.has(m) || s.tiles[m] === T.WATER || (wet && P.has(m))) continue;
            seen.add(m);
            q.push(m);
          }
        }
      }
      return n;
    };
    return parts(true) > parts(false);
  }
  function fillPond(s, st) {
    const m = st.dam;
    s.ponds = s.ponds || {};
    const P = new Set(m.pond);
    for (const i of m.pond) {
      if (s.tiles[i] === T.WATER) continue;
      setTile(s, i, T.WATER, 1);
      s.ponds[i] = st.id;
    }
    m.up = true;
    m.at = s.tick;
    delete m.broke;
    waterMoved(s);
    // whoever stood there steps out of the way, and what they were doing there is dropped
    const w = W();
    const dryBy = (x, y) => {
      for (let r = 1; r < 9; r++) for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
        const i = (Math.floor(y) + b) * w + Math.floor(x) + a;
        if (Math.max(Math.abs(a), Math.abs(b)) === r && s.tiles[i] !== undefined && s.tiles[i] !== T.WATER) return [(i % w) + 0.5, ((i / w) | 0) + 0.5];
      }
      return [st.x, st.y];
    };
    const at = (x, y) => P.has(Math.floor(y) * w + Math.floor(x));
    for (const p of s.people) {
      if (at(p.x, p.y)) [p.x, p.y] = dryBy(p.x, p.y);
      if (p.path) p.path = p.pathKey = null;
      if (p.task && p.task.type !== 'raid' && p.task.tx !== undefined && at(p.task.tx, p.task.ty)) p.task = null;
    }
    for (const o of s.deer) {
      if (at(o.x, o.y)) [o.x, o.y] = dryBy(o.x, o.y);
      if (at(o.tx, o.ty)) [o.tx, o.ty] = [o.x, o.y];
    }
    bump(s);
  }
  function breakDam(s, st) {
    const m = st.dam;
    for (const i of m.pond) if (s.ponds && s.ponds[i] === st.id) {
      delete s.ponds[i];
      setTile(s, i, T.GRASS, 0);
    }
    m.up = false;
    m.work = Math.round(m.need * 0.4);
    m.broke = s.tick;
    waterMoved(s);
    bump(s);
  }
  // A spring flood comes down on a place. Its dam may hold the water back, or burst and make it worse.
  // Returns 'held', 'burst' or ''. The flood also fills the ditches with mud.
  function flood(s, st, severe) {
    if (st.canals) for (const b of st.canals) if (b.n) b.silt = Math.min(100, b.silt + (severe ? 40 : 15));
    if (!st.dam || !st.dam.up) return '';
    const c = clanOfSt(s, st), r = rnd(s);
    if (severe && r < (c.techs.mathematics ? 0.12 : 0.3)) {
      breakDam(s, st);
      log(s, `The dam above ${st.name} burst in the night, and all the water behind it came down the valley at once.`, 'hurt');
      histMark(s, 'land', `The dam at ${st.name} burst`);
      return 'burst';
    }
    return r > (severe ? 0.7 : 0.35) ? 'held' : '';
  }

  // ---- clean water for a town ----
  function planAqueduct(s, st) {
    const { elev } = lieOf(s), w = W(), X = Math.floor(st.x), Y = Math.floor(st.y), pl = planOf(s, st), R = (pl ? pl.R : 5) + 3;
    // from well outside, where nobody has fouled it
    const from = sources(s, st, 26).filter(({ i }) => { const [x, y] = xy(i); return Math.hypot(x - st.x, y - st.y) > R; });
    if (!from.length) return null;
    const homes = builtNear(s, st, 30), hill = elev[Y * w + X];
    // and upstream: higher than the water that runs past the houses
    const past = sources(s, st, Math.ceil(R)).reduce((m, q) => Math.max(m, q.lvl), 0);
    const seen = spread(s, from.filter((q) => q.lvl + 0.03 >= hill && q.lvl > past), 0.03, 34, (j, x, y) => (isWet(s.tiles[j]) ? 3 : homes.some((b) => Math.abs(b.x - x) < 2 && Math.abs(b.y - y) < 2) ? 6 : 1));
    let best = -1, bg = Infinity;
    for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) {
      const i = (Y + v) * w + X + u, o = seen.get(i);
      if (!o || o.f < 0 || o.g >= bg || homes.some((b) => Math.abs(b.x - X - u) < 1.5 && Math.abs(b.y - Y - v) < 1.5)) continue;
      bg = o.g;
      best = i;
    }
    if (best < 0) return null;
    const t = trace(seen, best);
    return { a: t.a, p: t.p, n: 0 };
  }
  const piped = (st) => !!st.aqua && st.aqua.n >= st.aqua.p.length;

  // ---- wells ----
  const wellsOf = (s, st) => s.buildings.reduce((n, b) => n + (b.type === 'well' && b.built && b.settle === st.id ? 1 : 0), 0);
  // a town digs another well when the ones it has must serve too many
  function wantsWell(s, st) {
    if (piped(st) || st.pop <= WELL_FOLK * 1.2) return false; // one is enough, and the first is planned with the rest
    let n = 0;
    for (const b of s.buildings) if (b.type === 'well' && b.settle === st.id) n++;
    return n < 5 && st.pop > n * WELL_FOLK * 1.2;
  }
  // how foul the water people drink is (1: straight from the ditch and the pond)
  function foul(s, st) {
    const n = wellsOf(s, st), cover = st.wellDry ? 0 : Math.min(1, (n * WELL_FOLK) / Math.max(1, st.pop));
    return (1 - 0.5 * cover) * (st.wellDry ? 1.2 : 1) * (piped(st) ? 0.35 : 1);
  }
  function wellsDry(s, st) {
    const c = clanOfSt(s, st);
    if (wxFor(s, c) !== 'drought') {
      st.wellDry = undefined;
      return;
    }
    // a stone-lined shaft goes down past the summer's water; a hand-dug hole does not
    if (st.wellDry || st.wellAsked === s.weather.until || c.techs.masonry || piped(st) || !wellsOf(s, st)) return;
    st.wellAsked = s.weather.until;
    if (d.freshNear(s, st, 5) || hash(st.id, s.tick, 5201 + (s.seed | 0)) > 0.4) return;
    st.wellDry = true;
    return isMine(c) || st.pop >= 25; // worth a line in the chronicle
  }

  // ---- once a day ----
  function day(s) {
    const spring = s.tick % YEAR < DAY;
    // a world from before ditches were dug by hand: its peoples have long had them
    if (!s.waterV) {
      s.waterV = 1;
      let any = false;
      for (const st of s.settlements) {
        if (!digs(s, st)) continue;
        for (let k = 0; k < 4; k++) {
          const b = planCanal(s, st);
          if (!b) break;
          b.n = b.p.length;
          b.q0 = b.q = 1;
          for (const i of b.p) if (s.tiles[i] !== T.FIELD) setTile(s, i, T.GRASS, 0);
          (st.canals = st.canals || []).push(b);
          st.canalTold = true;
          bump(s);
          any = true;
        }
        if (clanOfSt(s, st).techs.aqueducts && st.pop >= 30 && (st.aqua = planAqueduct(s, st))) st.aqua.n = st.aqua.p.length;
        if (!st.aqua) st.aqua = undefined;
      }
      if (any) share(s);
    }
    let led = false;
    const dried = [];
    for (const st of s.settlements) {
      if (st.pop && !st.nomad && wellsDry(s, st)) dried.push(st.name);
      const old = st.canals && st.canals.length;
      if (old) led = true;
      if (spring && old) for (const b of st.canals) if (b.n) b.silt = Math.min(100, b.silt + SILT_YEAR);
      if (!lives(st)) {
        // the ditches of a dead place fill and grow over, and its dam gives way
        if (old && spring && st.canals.every((b) => b.silt >= 100)) {
          st.canals = undefined;
          bump(s);
        }
        if (st.dam && st.dam.up && spring && hash(st.id, s.tick, 5207) < 0.1) breakDam(s, st);
        if (st.dam && !st.dam.up) st.dam = undefined;
        continue;
      }
      if (!digs(s, st)) continue;
      const c = clanOfSt(s, st);
      // a choked ditch is told of once
      const worst = old ? Math.max(...st.canals.map((b) => (b.n ? b.silt : 0))) : 0;
      if (worst >= 80 && !st.siltTold) {
        st.siltTold = true;
        if (isMine(c) || st.pop >= 25) log(s, `The ditches of ${st.name} are choked with mud. There have not been hands enough to clear them, and the water no longer reaches the far fields.`, 'farm');
      } else if (worst < 30) st.siltTold = undefined;
      // twice a year they walk the land and settle what to dig next
      if ((Math.floor(s.tick / DAY) + st.id) % 2 || st.pop < 12) continue;
      if (!(st.canals || []).some((b) => b.n < b.p.length) && !(st.canalTried > s.tick)) {
        const b = planCanal(s, st);
        if (b) (st.canals = st.canals || []).push(b);
        else st.canalTried = s.tick + YEAR * 2; // no way for the water: they look again when the fields have spread
      }
      if (c.techs.dams && !st.dam && st.pop >= 25 && (st.canals || []).length && (Math.floor(s.tick / DAY) >> 1) % 4 === st.id % 4) {
        const m = planDam(s, st);
        if (m) st.dam = m;
      }
      if (c.techs.aqueducts && !st.aqua && st.pop >= 30 && planOf(s, st) && !(st.aquaTried > s.tick)) {
        st.aquaTried = s.tick + YEAR * 5;
        const a = planAqueduct(s, st);
        if (a) st.aqua = a;
      }
    }
    if (dried.length) {
      const n = dried.length, where = n > 3 ? `${dried.slice(0, 2).join(', ')} and ${n - 2} other places` : dried.join(', ').replace(/, ([^,]*)$/, ' and $1');
      log(s, `The ${n > 1 ? 'wells' : 'well'} at ${where} ${n > 1 ? 'have' : 'has'} run dry in the drought. People carry water from whatever ponds are left, and the children sicken on it.`, 'hurt');
    }
    if (led) share(s);
  }

  // ---- the work ----
  const spot = (i) => ({ tx: (i % W()) + 0.5, ty: ((i / W()) | 0) + 0.5 });
  function left(s, st) {
    if (!digs(s, st)) return 0;
    let n = 0;
    for (const b of st.canals || []) n += b.p.length - b.n + (b.n && b.silt >= CLEAN_AT ? Math.ceil((b.silt / 100) * b.n) : 0);
    if (st.dam && !st.dam.up) n += st.dam.need - st.dam.work;
    if (st.aqua) n += (st.aqua.p.length - st.aqua.n) * 2;
    return n;
  }
  const stoneLeft = (st) => (st.aqua && !piped(st) ? 2 * (st.aqua.p.length - st.aqua.n) : 0);
  // the next thing to do about the water: clear what is choking, then dig on, then the dam and the channel
  function work(s, st, claimed) {
    if (!digs(s, st)) return null;
    let dirty = null;
    for (const b of st.canals || []) if (b.n && b.silt >= CLEAN_AT && (!dirty || b.silt > dirty.silt)) dirty = b;
    if (dirty) for (let k = 0; k < 4; k++) {
      const i = dirty.p[Math.floor(hash(s.tick, k, st.id + 5211) * dirty.n)];
      if (!claimed.has(i) && !isWet(s.tiles[i])) return { type: 'dredge', i, b: st.canals.indexOf(dirty), ...spot(i) };
    }
    const at = (st.canals || []).findIndex((b) => b.n < b.p.length);
    if (at >= 0) {
      const b = st.canals[at], i = b.p[b.n];
      if (isWet(s.tiles[i]) || s.buildings.some((o) => o.x === i % W() && o.y === ((i / W()) | 0))) {
        // something has come in the way since it was marked out: it ends here
        b.p.length = b.n;
        if (!b.n) st.canals.splice(at, 1);
        bump(s);
        return null;
      }
      if (!claimed.has(i)) return { type: 'canal', i, b: at, ...spot(i) };
    }
    if (st.dam && !st.dam.up) {
      // on the bank beside where it is to stand, one side or the other
      const m = st.dam, [x, y] = xy(m.i);
      for (let k = 0; k < 6; k++) {
        const o = (k % 2 ? -1 : 1) * (1 + (k >> 1) * 0.7), tx = x + 0.5 - m.dy * o, ty = y + 0.5 + m.dx * o, i = Math.floor(ty) * W() + Math.floor(tx);
        if (!claimed.has(i) && s.tiles[i] !== undefined && s.tiles[i] !== T.WATER) return { type: 'dam', i, tx, ty };
      }
    }
    if (st.aqua && !piped(st)) {
      const i = st.aqua.p[st.aqua.n];
      if (s.tiles[i] === T.WATER) { // an arch over the river is built from the last pier
        const j = st.aqua.p[st.aqua.n - 1];
        if (j === undefined) st.aqua = undefined;
        else if ((st.stone || 0) >= 2 && !claimed.has(j) && s.tiles[j] !== T.WATER) return { type: 'aqueduct', i: j, stone: true, n: 2, ...spot(j) };
        else if (s.tiles[j] === T.WATER) st.aqua.n++;
      } else if ((st.stone || 0) >= 2 && !claimed.has(i)) return { type: 'aqueduct', i, stone: true, n: 2, ...spot(i) };
    }
    return null;
  }
  // a stint of that work is done
  function done(s, st, task) {
    const clear = (i) => { if (s.tiles[i] === T.TREE || s.tiles[i] === T.BUSH) setTile(s, i, T.GRASS, 0); };
    if (task.type === 'dredge') {
      const b = (st.canals || [])[task.b];
      if (!b || !b.n || b.p.indexOf(task.i) < 0) return;
      b.silt = Math.max(0, +(b.silt - 200 / b.n).toFixed(1));
      clear(task.i);
      bump(s);
    } else if (task.type === 'canal') {
      const b = (st.canals || [])[task.b];
      if (!b || b.p[b.n] !== task.i) return;
      clear(task.i);
      b.n++;
      if (b.n === b.p.length) {
        share(s);
        if (!st.canalTold) {
          st.canalTold = true;
          log(s, `The people of ${st.name} dug a ditch ${b.p.length * 15} paces long from the water to their dry fields. The green along it can be seen from the hill.`, 'farm');
          histMark(s, 'land', `The first canal at ${st.name}`);
        }
      }
      bump(s);
    } else if (task.type === 'dam') {
      const m = st.dam;
      if (!m || m.up) return;
      if (++m.work < m.need) return;
      // the ground may have changed while they built
      if (m.pond.some((i) => s.tiles[i] === T.FIELD || isWet(s.tiles[i]) || d.onRoad(s, ...xy(i)) || s.buildings.some((o) => Math.abs(o.x - (i % W())) < 2 && Math.abs(o.y - ((i / W()) | 0)) < 2)) || s.tiles[m.i] !== T.WATER || cutsOff(s, m.pond)) {
        st.dam = undefined;
        return;
      }
      const again = !!m.broke;
      fillPond(s, st);
      share(s);
      log(s, again ? `${st.name} has raised its broken dam again.` : `The people of ${st.name} closed their dam. Behind the bank of earth and stone the river is spreading into a pond that will water the fields when the rains fail.`, 'build');
      if (!again) histMark(s, 'land', `The dam at ${st.name}`);
    } else if (task.type === 'aqueduct') {
      if (!st.aqua || piped(st)) return;
      st.aqua.n++;
      bump(s);
      if (piped(st)) {
        log(s, `Clean water runs into ${st.name} through a stone channel ${st.aqua.p.length * 15} paces long, and falls into a basin by the square day and night. Nobody there need drink from the ditch again.`, 'build');
        histMark(s, 'land', `The aqueduct of ${st.name}`);
      }
    }
  }

  // ---- for the map and the panels ----
  function view(s, st) {
    const cs = st.canals || [];
    if (!cs.some((b) => b.n) && !(st.dam && (st.dam.up || st.dam.work || st.dam.broke)) && !(st.aqua && st.aqua.n)) return null;
    const m = st.dam;
    return {
      canals: cs.filter((b) => b.n).map((b) => ({ a: b.a, p: b.p.slice(0, b.n), done: b.n === b.p.length, q: st.pop ? +(b.q * (1 - Math.max(0, b.silt - 30) / 70)).toFixed(2) : 0, silt: Math.round(b.silt / 10) * 10 })),
      dam: m && (m.up || m.work || m.broke) ? { i: m.i, dx: m.dx, dy: m.dy, f: m.up ? 1 : +(m.work / m.need).toFixed(2), up: m.up, broke: !!m.broke } : null,
      aqua: st.aqua && st.aqua.n ? { a: st.aqua.a, p: st.aqua.p.slice(0, st.aqua.n), done: piped(st) } : null,
    };
  }
  // for the settlement list: how much of its land is watered and from what
  function tell(s, st, own) {
    if (!st.pop || st.nomad) return null;
    const c = clanOfSt(s, st), out = { wells: wellsOf(s, st), dry: !!st.wellDry, canal: 0, fields: 0, wet: 0, silt: 0, low: false, dam: st.dam ? (st.dam.up ? 'up' : st.dam.broke ? 'broke' : 'work') : '', aqua: piped(st) };
    for (const b of st.canals || []) {
      out.canal += b.n;
      if (b.n) out.silt = Math.max(out.silt, Math.round(b.silt));
      if (b.n === b.p.length && b.q < 0.6) out.low = true;
    }
    const w = W(), R = 26;
    for (let y = Math.max(0, Math.floor(st.y) - R); y <= Math.min(H() - 1, st.y + R); y++)
      for (let x = Math.max(0, Math.floor(st.x) - R); x <= Math.min(w - 1, st.x + R); x++) {
        const i = y * w + x;
        if (s.tiles[i] !== T.FIELD || own[i] !== st.id) continue;
        out.fields++;
        if (wetAt(s, i, c) >= 0.4) out.wet++;
      }
    return out;
  }

  return { day, wetAt, grower, usualGrowth, dearthEase, on, flood, foul, wantsWell, left, stoneLeft, work, done, view, tell, WORK, _levels: levels, _planCanal: planCanal, _planDam: planDam, _planAqueduct: planAqueduct, _share: share, _fillPond: fillPond, _breakDam: breakDam };
};
