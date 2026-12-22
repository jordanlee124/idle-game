// Tribe simulation. Pure logic, no Electron, so it runs headless for tests and catch-up.
//
// Time runs in fixed ticks (TICK_MS of real time each). Every person is simulated individually:
// they get hungry, forage, hunt, fish, farm, chop wood, build huts, pair up, have children, age and die.
// The tribe slowly discovers technologies. The player watches as a spirit who earns faith from believers
// and spends it on permanent upgrades.

const TICK_MS = 250;
const DAY = 480; // ticks per day (2 real minutes)
const YEAR = DAY * 4; // 8 real minutes
const SEASONS = ['spring', 'summer', 'autumn', 'winter']; // each season is one day, so a year is 4 days
const GROW = [1.35, 1.2, 0.75, 0]; // how fast plants and crops grow in each season
const seasonOf = (s) => Math.floor((s.tick % YEAR) / DAY);
const weatherNow = (s) => (s.weather && s.weather.until > s.tick ? s.weather.kind : '');
const NIGHT_START = 0.76; // fraction of the day when people go to sleep
const DUSK = 0.64; // fraction of the day when work ends and people come home for supper and the fire
const DUSK_REACH = 24; // tiles from home within which people come back at dusk; farther out they camp
const SUPPER = 75; // at dusk, anyone this hungry or more eats before sitting down
const TOWN_HEARTH = 40; // in a place this big, families sit by their own doors, not round one fire
const TOWN_FIRE = 0.15; // of townsfolk sitting out, the share who go to the fire in the square
// The world's size in tiles, kept in each save. New worlds are 260 x 180; worlds started with v0.92 to
// v0.97 are 368 x 255 and keep that size. One world is worked on at a time: useWorld sets these from it.
const OLD_W = 260, OLD_H = 180, NEW_W = 350, NEW_H = 245;
const CONT_LAND = 0.55; // a continents world has about 39% land against an old world's 71%
let W = OLD_W;
let H = OLD_H;
let AREA = 1; // the world's area against an old world's: ore lodes, counted per world, scale with it
function useWorld(s) {
  const w = (s && s.W) || OLD_W, h = (s && s.H) || OLD_H;
  // a world of continents is mostly sea: what scales with the world (ore lodes, the safety cap on people) goes by its land
  AREA = ((w * h) / (OLD_W * OLD_H)) * (s && s.continents ? CONT_LAND : 1);
  if (w === W && h === H) return;
  W = w;
  H = h;
  CW = Math.ceil(W / CHB);
  CH = Math.ceil(H / CHB);
  SEEN_W = Math.ceil(W / SEEN_BS);
  SEEN_H = Math.ceil(H / SEEN_BS);
  pfG = pfFrom = pfStamp = null; // the path finder's scratch arrays are sized to the world
}
const MAX_LOG = 200;

const T = { GRASS: 0, TREE: 1, WATER: 2, BUSH: 3, FIELD: 4, SAND: 5, BRIDGE: 6, FORD: 7, FERRY: 8 }; // a bridge is water with a way over it; a ford, shallows one can wade; a ferry, a crossing where a boat takes people over
const FISH_MAX = 10; // fish stock of one water tile (kept in res)
// the map greys water with fewer fish than this; more looks the same, so the map is not told of it (since the
// v0.110 worlds are mostly open sea, every fish born out there used to repaint the map and slowed the game)
const FISH_SHOWN = 5;

const { ERAS, TECHS, BY_ID, effects, available, migrateKnown } = require('./techs');
const { Ties } = require('./ties');
const { GODS, godInfo, WOES, reckon, trustWord, feastsOf, feastFat, FORBIDS } = require('./faiths');

// Effects of known technologies, recomputed only when a technology is discovered.
const fxCache = new WeakMap();
const openCache = new WeakMap();
// Each tribe group (clan) holds its own knowledge: techs, research, ideas.
function openOf(c) {
  let o = openCache.get(c);
  if (!o) {
    o = available(c.techs);
    openCache.set(c, o);
  }
  return o;
}
function fxOf(c) {
  let e = fxCache.get(c);
  if (!e) {
    e = effects(c.techs);
    fxCache.set(c, e);
  }
  return e;
}
const clanOfSt = (s, st) => s.clans[st.clan - 1];
const kp = (s, p) => clanOfSt(s, stOf(s, p));
const freshKnowledge = () => ({ techs: {}, research: null, insight: {}, sparked: {}, knowledge: 0, deathAvg: 0, deathsToday: 0 });

const { UPGRADES, UPGRADE_GROWTH, GIFT_AT, tallyWord, tallySince } = require('./blessings');

// ---------- random ----------
function hash(x, y, sd) {
  let h = (x * 374761393 + y * 668265263 + sd * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function smooth(x, y, sd) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, sd), b = hash(xi + 1, yi, sd), c = hash(xi, yi + 1, sd), d = hash(xi + 1, yi + 1, sd);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, sd) {
  return smooth(x, y, sd) * 0.55 + smooth(x * 2.1, y * 2.1, sd + 1) * 0.3 + smooth(x * 4.3, y * 4.3, sd + 2) * 0.15;
}
// Small seeded PRNG kept in state so a simulation is reproducible.
function rnd(s) {
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let t = s.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (s, arr) => arr[Math.floor(rnd(s) * arr.length)];

// ---------- names ----------
const SYL_A = ['A', 'Ba', 'Da', 'E', 'Ka', 'La', 'Ma', 'Na', 'O', 'Ra', 'Sa', 'Ta', 'U', 'Ya', 'Zo', 'Ki', 'Mi', 'Te', 'Lu', 'Ro'];
const SYL_B = ['ra', 'ni', 'ko', 'la', 'mi', 'su', 'ta', 'ri', 'no', 'ka', 'lo', 'shi', 've', 'ru', 'da'];
const END_F = ['a', 'i', 'e', 'ya', 'ra', 'el', 'is'];
const END_M = ['n', 'k', 'r', 'o', 'us', 'an', 'ek', 'or'];
function makeName(s, sex) {
  const n = pick(s, SYL_A) + (rnd(s) < 0.6 ? pick(s, SYL_B) : '') + pick(s, sex === 'f' ? END_F : END_M);
  return n.charAt(0).toUpperCase() + n.slice(1);
}

// ---------- world ----------
const idx = (x, y) => y * W + x;
const inMap = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

function genWorld(s) {
  const sd = s.seed;
  const tiles = new Array(W * H).fill(T.GRASS);
  const res = new Array(W * H).fill(0);
  const low = new Float32Array(W * H); // how low-lying each spot is: the lakes and the sea lie in the lowest
  const lands = s.continents ? landmasses(s) : null;
  const isles = lands ? lands.isles : s.isles ? isleSpots(s) : null;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      const edge = Math.min(x, y, W - 1 - x, H - 1 - y);
      let wet = fbm(x * 0.06, y * 0.06, sd + 11) + (edge < 6 ? (6 - edge) * 0.08 : 0);
      if (lands) wet = landWet(s, lands, x, y, wet);
      else if (isles) wet = isleWet(s, isles, x, y, wet);
      low[i] = wet;
      const forest = fbm(x * 0.09, y * 0.09, sd + 23);
      if (wet > 0.67) {
        tiles[i] = T.WATER;
        res[i] = 4 + Math.floor(hash(x, y, sd + 71) * 7); // fish
      }
      else if (wet > 0.63) tiles[i] = T.SAND;
      else if (forest > 0.56) {
        tiles[i] = T.TREE;
        res[i] = 3;
      } else if (forest > 0.47 && hash(x, y, sd + 31) < 0.07) {
        tiles[i] = T.BUSH;
        res[i] = 5;
      }
    }
  if (s.rivers) carveRivers(s, tiles, res, low);
  if (isles) s.isles = isles.map(({ id, name, x, y, r }) => ({ id, name, x, y, r }));
  s.tiles = tiles;
  s.res = res;
  // the first pair arrive somewhere good, not at the centre of the map
  const start = pickStart(s);
  s.start = start;
  const cx = start.x, cy = start.y;
  for (let y = cy - 2; y <= cy + 2; y++) for (let x = cx - 2; x <= cx + 2; x++) if (tiles[idx(x, y)] === T.TREE) {
    tiles[idx(x, y)] = T.GRASS;
    res[idx(x, y)] = 0;
  }
  // guarantee enough food bushes near the start
  let near = 0;
  for (let y = cy - 12; y <= cy + 12; y++) for (let x = cx - 12; x <= cx + 12; x++) if (tiles[idx(x, y)] === T.BUSH) near++;
  for (let k = 0; near < 14 && k < 2000; k++) {
    const x = Math.round(cx + (hash(k, 1, sd + 40) - 0.5) * 22), y = Math.round(cy + (hash(k, 2, sd + 40) - 0.5) * 22);
    const i = idx(x, y);
    if (tiles[i] === T.GRASS && Math.hypot(x - cx, y - cy) > 3) {
      tiles[i] = T.BUSH;
      res[i] = 5;
      near++;
    }
  }
}

// ---- islands ----
// Along one side of the land the coast falls away to the open sea, and out in it lie a few islands,
// too far to paddle to in a dugout. Nobody lives on them until a people learns to sail: then crowded
// coastal towns send families across to found villages there (see isleYear).
const ISLE_SEA = 32; // how far the open sea reaches in from that side
const ISLE_NAMES = ['Gull Isle', 'Sealholm', 'Thornay', 'Ravensey', 'Skerry Mor', 'Hollow Isle', 'Lambholm', 'Wrenay', 'Cold Isle', 'Brandsey'];
function isleSpots(s) {
  const sd = s.seed, h = (a, b) => hash(a, b, sd + 4601);
  const side = h(1, 1) < 0.5 ? 0 : 1; // the west or the east
  const n = 2 + Math.floor(h(1, 2) * 3), out = [];
  const names = ISLE_NAMES.slice();
  for (let k = 0; k < n; k++) {
    const r = 6 + Math.floor(h(k, 3) * 4);
    const d = Math.max(r + 1, 8 + Math.floor(h(k, 4) * 5)), far = Math.min(d, 20 - r);
    const band = (H - 30) / n, y = Math.round(15 + band * k + band * (0.25 + 0.5 * h(k, 5)));
    const x = side ? W - 1 - far : far;
    const name = names.splice(Math.floor(h(k, 6) * names.length), 1)[0];
    out.push({ id: k + 1, name, x, y, r, side });
  }
  return out;
}
function isleWet(s, isles, x, y, wet) {
  const side = isles[0].side, d = side ? W - 1 - x : x;
  if (d < ISLE_SEA) wet += Math.min(1, (ISLE_SEA - d) / 12) * 0.6;
  for (const I of isles) {
    const e = Math.hypot(x - I.x, y - I.y) / I.r + 0.5 * (fbm(x * 0.15, y * 0.15, s.seed + 4611 + I.id) - 0.5);
    if (e < 1) wet = Math.min(wet, 0.4 + 0.25 * e);
  }
  return wet;
}
// ---- continents ----
// New worlds: one great land in the middle of the sea, made of a few overlapping lobes so it has
// peninsulas and bays, and two to four smaller lands across open water from it. The smaller lands
// count as islands: nobody lives there at first, and they are settled once a people can sail.
const CONT_GAP = 18; // open sea between the great land and the smaller ones, in tiles (more than the coasts wander toward each other)
function landmasses(s) {
  const sd = s.seed, h = (a, b) => hash(a, b, sd + 4701);
  // the great land sits toward one side; the open sea and the smaller lands lie on the other
  const side = h(1, 1) < 0.5 ? -1 : 1;
  const cx = W * (0.5 - side * (0.12 + 0.04 * h(1, 2))), cy = H * (0.46 + 0.08 * h(1, 3));
  const rx = W * 0.3, ry = H * 0.37;
  const main = [{ x: cx, y: cy, rx, ry }];
  // lobes pushing out from the middle: peninsulas, and the bays between them
  for (let k = 0; k < 3; k++) {
    const a = h(k, 4) * Math.PI * 2, f = 0.55 + 0.2 * h(k, 5);
    main.push({ x: cx + Math.cos(a) * rx * f, y: cy + Math.sin(a) * ry * f, rx: rx * (0.45 + 0.2 * h(k, 6)), ry: ry * (0.45 + 0.2 * h(k, 7)) });
  }
  // how far a point lies inside an oval, in tiles (negative outside)
  const inside = (e, x, y) => Math.sqrt(e.rx * e.ry) * (1 - Math.hypot((x - e.x) / e.rx, (y - e.y) / e.ry));
  const mainIn = (x, y) => Math.max(...main.map((e) => inside(e, x, y)));
  // the smaller lands, out across the sea, well clear of the great land and of each other
  const n = 2 + Math.floor(h(1, 8) * 3), small = [], names = ISLE_NAMES.slice();
  for (let t = 0; t < 200 && small.length < n; t++) {
    const r = Math.min(W, H) * (0.09 + 0.07 * h(t, 9)), rxs = r * (0.75 + 0.5 * h(t, 12)), rys = r * (0.75 + 0.5 * h(t, 13));
    const x = rxs + 12 + h(t, 10) * (W - 2 * rxs - 24), y = rys + 12 + h(t, 11) * (H - 2 * rys - 24);
    if (mainIn(x, y) > -(Math.max(rxs, rys) + CONT_GAP)) continue;
    if (small.some((o) => Math.hypot(o.x - x, o.y - y) < Math.max(o.rx, o.ry) + Math.max(rxs, rys) + CONT_GAP)) continue;
    const name = names.splice(Math.floor(h(t, 14) * names.length), 1)[0];
    small.push({ id: small.length + 1, name, x: Math.round(x), y: Math.round(y), rx: rxs, ry: rys });
  }
  return { main, small, inside, isles: small.map(({ id, name, x, y, rx, ry }) => ({ id, name, x, y, r: Math.round(Math.max(rx, ry)) + 5 })) };
}
function landWet(s, L, x, y, wet) {
  // the coast wanders: big bays and headlands, and a ragged edge on them
  const k = W / OLD_W, wob = 26 * k * (fbm((x * 0.03) / k, (y * 0.03) / k, s.seed + 4711) - 0.5) + 8 * (fbm(x * 0.1, y * 0.1, s.seed + 4712) - 0.5);
  let land = -1e9;
  for (const e of L.main) land = Math.max(land, L.inside(e, x, y));
  for (const e of L.small) land = Math.max(land, L.inside(e, x, y));
  land += wob;
  const edge = Math.min(x, y, W - 1 - x, H - 1 - y);
  if (edge < 8) land -= (8 - edge) * 2; // open sea all round the edge of the map
  // inland: the old lakes and marshes, a little drier; at the coast: sand, then the sea
  return Math.max(wet - 0.03, 0.68 - land * 0.03);
}
// the island a spot is on (or just off), if any
function isleAt(s, x, y) {
  if (!s.isles || !s.isles.length) return null;
  for (const I of s.isles) if (Math.hypot(x - I.x, y - I.y) <= I.r + 3) return I;
  return null;
}

// Rivers rise in the uplands and run down the valleys to a lake or the sea, joining as they go: brooks
// one can step across, then streams, then rivers too deep to wade except at a ford. Worked out once,
// when the world is made: each spot's way down to the water is found by spreading out from every lake
// and shore, cheapest through low ground, and a river follows it back down from its spring.
const FORD_MAX = 4; // the widest water a ford runs across
function carveRivers(s, tiles, res, low) {
  const sd = s.seed;
  const A_RIVER = 150, A_WIDE = 900; // how much land must drain through a spot for a river, and for a wide one
  // the lie of the land: low where the lakes are, rising from the coast toward the middle, a little rough
  const elev = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) elev[idx(x, y)] = 1 - low[idx(x, y)] + 0.5 * Math.min(x, y, W - 1 - x, H - 1 - y) / (90 * H / OLD_H) + 0.12 * fbm(x * 0.18, y * 0.18, sd + 97);
  // the sea: water joined to the edge of the map
  const sea = new Uint8Array(W * H), q = [];
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = (i / W) | 0;
    if (tiles[i] === T.WATER && (x === 0 || y === 0 || x === W - 1 || y === H - 1)) {
      sea[i] = 1;
      q.push(i);
    }
  }
  while (q.length) {
    const i = q.pop(), x = i % W, y = (i / W) | 0;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (!inMap(x + a, y + b)) continue;
      const j = idx(x + a, y + b);
      if (tiles[j] === T.WATER && !sea[j]) {
        sea[j] = 1;
        q.push(j);
      }
    }
  }
  // where the rain on each spot runs: filling every hollow until it spills, out from the sea (a lake
  // fills its basin and spills over at its lowest rim)
  const heap = [];
  const push = (d, i) => {
    heap.push([d, i]);
    for (let c = heap.length - 1; c > 0; ) {
      const p = (c - 1) >> 1;
      if (heap[p][0] <= heap[c][0]) break;
      [heap[p], heap[c]] = [heap[c], heap[p]];
      c = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let c = 0; ; ) {
        const l = 2 * c + 1, r = l + 1;
        let m = c;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c], heap[m]];
        c = m;
      }
    }
    return top;
  };
  const to = new Int32Array(W * H).fill(-1), seen = new Uint8Array(W * H), order = [];
  for (let i = 0; i < W * H; i++) if (sea[i]) {
    seen[i] = 1;
    push(elev[i], i);
  }
  while (heap.length) {
    const [h, i] = pop();
    if (!sea[i]) order.push(i);
    const x = i % W, y = (i / W) | 0;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (!inMap(x + a, y + b)) continue;
      const j = idx(x + a, y + b);
      if (seen[j]) continue;
      seen[j] = 1;
      to[j] = i;
      push(Math.max(elev[j], h + 1e-5), j);
    }
  }
  // how much land drains through each spot
  const acc = new Float32Array(W * H);
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k];
    acc[i] += 1;
    if (to[i] >= 0 && !sea[to[i]]) acc[to[i]] += acc[i];
  }
  const river = new Uint8Array(W * H);
  for (const i of order) {
    if (tiles[i] === T.WATER || acc[i] < A_RIVER) continue;
    river[i] = 1;
    tiles[i] = T.WATER;
    res[i] = 2 + Math.floor(hash(i % W, (i / W) | 0, sd + 73) * 4);
  }
  // a big river is two spots wide
  for (const i of order) {
    if (river[i] !== 1 || acc[i] < A_WIDE || to[i] < 0) continue;
    const x = i % W, y = (i / W) | 0, j = to[i];
    const along = Math.abs((j % W) - x) > 0 ? [0, 1] : [1, 0]; // widen across the way the water runs
    if (!inMap(x + along[0], y + along[1])) continue;
    const k = idx(x + along[0], y + along[1]);
    if (tiles[k] !== T.WATER) {
      tiles[k] = T.WATER;
      res[k] = res[i];
      river[k] = 2;
    }
  }
  // fords: a brook can be waded almost anywhere, a stream every few hundred paces, a big river seldom
  for (const i of order) {
    if (river[i] !== 1) continue;
    const every = acc[i] < A_RIVER * 2 ? 3 : acc[i] < A_WIDE ? 8 : 14;
    if (hash(i % W, (i / W) | 0, sd + 409) >= 1 / every) continue;
    // the shallows run right across, from dry land to dry land, the short way over; where the water
    // is too wide that way (two channels side by side, or the mouth of a lake) there is no ford
    const x = i % W, y = (i / W) | 0;
    let best = null;
    for (const [a, b] of [[1, 0], [0, 1]]) {
      const run = [i];
      let ok = true;
      for (const sg of [1, -1]) {
        let k = 1;
        for (; k <= FORD_MAX; k++) {
          const nx = x + a * k * sg, ny = y + b * k * sg;
          if (!inMap(nx, ny)) { ok = false; break; }
          const j = idx(nx, ny);
          if (tiles[j] !== T.WATER && tiles[j] !== T.FORD) break;
          run.push(j);
        }
        if (k > FORD_MAX) ok = false;
      }
      if (ok && run.length <= FORD_MAX && (!best || run.length < best.length)) best = run;
    }
    if (best) for (const j of best) tiles[j] = T.FORD;
  }
}

// ---------- fish ----------
// Take up to `want` fish from the water within reach of a shore tile. Boats reach further out.
function catchFish(s, c, x, y, want) {
  const r = c.techs.sailing ? 7 : c.techs.canoes ? 4 : 2;
  let got = 0;
  for (let ring = 1; ring <= r && got < want; ring++)
    for (let dy = -ring; dy <= ring && got < want; dy++)
      for (let dx = -ring; dx <= ring && got < want; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring || !inMap(x + dx, y + dy)) continue;
        const i = idx(x + dx, y + dy);
        if (s.tiles[i] !== T.WATER || s.res[i] < 1) continue;
        const take = Math.min(want - got, Math.floor(s.res[i]));
        s.res[i] -= take;
        got += take;
        s.dirty.push(i);
      }
  return got;
}

// Fish breed back slowly where some remain, and drift in from neighbouring water. Emptied water recovers
// only from its edges, so a lake fished to nothing takes a long time to come back.
function growFish(s, i, K = 1, wl = 0) {
  const f = s.res[i];
  if (f >= FISH_MAX) return;
  if (f >= 1) {
    if (hash(i, s.tick, 5) < 0.02 * K * (f / FISH_MAX) * (1 - f / FISH_MAX) * 4 * (1 + 0.3 * wl)) {
      if (wl && hash(i, s.tick, 5) >= 0.02 * K * (f / FISH_MAX) * (1 - f / FISH_MAX) * 4) didBless(s, 'waters');
      s.res[i] = f + 1;
      if (f + 1 <= FISH_SHOWN) s.dirty.push(i); // above that the water already looks full: no repaint
    }
    return;
  }
  const x = i % W, y = (i / W) | 0;
  if (hash(i, s.tick, 6) > 0.01 * K * (1 + 0.3 * wl)) return;
  for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    if (!inMap(x + a, y + b)) continue;
    const j = idx(x + a, y + b);
    if (s.tiles[j] === T.WATER && s.res[j] >= 4) {
      s.res[i] = 1;
      s.dirty.push(i);
      return;
    }
  }
}

function fishedOut(s, st) {
  st.noFish = (st.noFish || 0) + 1;
}

// Once a day: note in the chronicle when a settlement's waters are emptied, and when the fish come back.
function watchFish(s) {
  for (const st of s.settlements) {
    if (!st.pop || !clanOfSt(s, st).techs.fishing) continue;
    let f = 0, cap = 0;
    for (let dy = -10; dy <= 10; dy++)
      for (let dx = -10; dx <= 10; dx++) {
        const x = Math.floor(st.x) + dx, y = Math.floor(st.y) + dy;
        if (!inMap(x, y) || dx * dx + dy * dy > 100) continue;
        const i = idx(x, y);
        if (s.tiles[i] !== T.WATER) continue;
        f += s.res[i];
        cap += FISH_MAX;
      }
    if (cap < 60) continue; // hardly any water here
    const share = f / cap;
    if (!st.fishLow && share < 0.2) {
      st.fishLow = true;
      log(s, `The waters around ${st.name} are fished out. Its fishers walk further and come home with less.`, 'hurt');
    } else if (st.fishLow && share > 0.55) {
      st.fishLow = false;
      log(s, `Fish have returned to the waters around ${st.name}.`, 'info');
    }
  }
}

// ---------- land ----------
// Soil fertility (0..1) from the seed: rich river valleys, poor dry uplands. Not saved; rebuilt from the seed.
const soilCache = new WeakMap();
function soilOf(s) {
  let soil = soilCache.get(s);
  if (soil && soil.length === W * H) return soil;
  soil = new Float32Array(W * H);
  const wet = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) if (s.tiles[i] === T.WATER) wet[i] = 1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let v = fbm(x * 0.05, y * 0.05, s.seed + 51) * 1.7 - 0.45;
      // land next to water is richer
      let nearWater = false;
      for (let dy = -3; dy <= 3 && !nearWater; dy++) for (let dx = -3; dx <= 3; dx++) if (inMap(x + dx, y + dy) && wet[idx(x + dx, y + dy)]) {
        nearWater = true;
        break;
      }
      if (nearWater) v += 0.25;
      soil[idx(x, y)] = Math.max(0.05, Math.min(1, v));
    }
  soilCache.set(s, soil);
  return soil;
}

// Metal lies where it lies. Copper is found in a handful of hill sites, tin in only two or three far
// apart, iron (bog and hill ore) in many places. A place can only mine what lies in its own land within
// a day's walk; the rest comes by trade or war. Bronze needs tin, so peoples without it buy it, fight for
// it or make do with copper, until iron, which is found nearly everywhere, puts metal in every hand.
// Placed from the seed like the soil, so not saved.
// Other riches lie in a few places only, placed after the metals: salt springs inland (the sea coast
// has its salt pans anywhere), amber washed up on a few shores of the sea, and the shellfish and
// plants that give the costly dyes.
const LODES = { copper: { code: 1, n: 9, apart: 26, hills: true }, tin: { code: 2, n: 3, apart: 70 }, iron: { code: 3, n: 24, apart: 12 }, salt: { code: 4, n: 4, apart: 45 }, amber: { code: 5, n: 3, apart: 50, shore: true }, dye: { code: 6, n: 4, apart: 40 } };
const LODE_KIND = [null, 'copper', 'tin', 'iron', 'salt', 'amber', 'dye'];
const LODE_REACH = 24;
const lodeW = new WeakMap();
function lodesOf(s) {
  let L = lodeW.get(s);
  if (L) return L;
  const grid = new Uint8Array(W * H), list = [];
  for (const [kind, d] of Object.entries(LODES)) {
    const mine = [];
    const n = Math.round(d.n * AREA);
    for (let k = 0; k < Math.round((d.shore ? 4000 : 600) * AREA) && mine.length < n; k++) {
      const x = 4 + Math.floor(hash(k, d.code * 31, s.seed + 313) * (W - 8)), y = 4 + Math.floor(hash(k, d.code * 37, s.seed + 317) * (H - 8));
      const t = s.tiles[idx(x, y)];
      if (t === T.WATER || (t === T.SAND && !d.shore)) continue;
      if (d.shore && !(nearWater(s, x, y, 2) && Math.min(x, y, W - 1 - x, H - 1 - y) < 30)) continue; // a beach of the sea
      if (d.hills && slopeOf(s, x, y) < 0.3 && k < 400) continue;
      if (mine.some((m) => Math.hypot(m.x - x, m.y - y) < d.apart) || list.some((m) => Math.hypot(m.x - x, m.y - y) < 6)) continue;
      mine.push({ kind, x, y });
    }
    for (const m of mine) {
      list.push(m);
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) if (inMap(m.x + dx, m.y + dy) && s.tiles[idx(m.x + dx, m.y + dy)] !== T.WATER) grid[idx(m.x + dx, m.y + dy)] = d.code;
    }
  }
  L = { grid, list };
  lodeW.set(s, L);
  return L;
}
// once a day: which lodes each place can work, and whether its smiths have tin for bronze
// Fuel. Smelting ore takes charcoal, burned from wood in the woods nearby: three loads for copper
// or bronze, five for iron. A place with a busy forge eats its woods, the woodcutters walk ever
// farther for each load, wood grows dear, and when it runs out the forge stands cold. Foresters keep
// coppiced woods near a forge, and wood comes in by trade from places that still have trees.
const smeltFuel = (c) => (c.techs.iron ? 4 : 2.5);
// Arms. Before chiefs every man fights with his own hunting spear or bow. Once a people has chiefs
// and wars, weapons are made for war (spears, swords, shields, helmets): the smiths forge them, the
// town chest pays for them, and each place keeps arms for its fighting men. A man without them goes
// to war with an axe or a club, and is worth about half as much. Arms rust and break slowly, are
// lost with the men who carry them, and are taken by the victors.
const UNARMED = 0.55;
function armsDay(s, st, first) {
  const c = clanOfSt(s, st);
  const men = c.techs.chiefdom && !st.steppe ? fighters(s, st).length : 0;
  st.armsWant = Math.round(men * (isState(c) ? 0.8 : 0.4));
  if (first && st.armsWant) st.arms = st.armsWant * 0.8; // a world from before arms were counted: the men are armed already
  st.arms = Math.max(0, (st.arms || 0) * 0.995);
  st.armsMadeDay = st.armsMade || 0;
  st.armsMade = 0;
  st.smeltedDay = st.smelted || 0;
  st.smelted = 0;
  st.spunDay = +(st.spun || 0).toFixed(1);
  st.spun = 0;
  st.wovenDay = st.woven || 0;
  st.woven = 0;
  // wool and flax keep a while (moths), yarn longer
  st.fibre = Math.min((st.fibre || 0) * 0.99, Math.max(10, st.pop * 3));
  st.yarn = (st.yarn || 0) * 0.995;
}
// the share of a body of men with real weapons, from the arms kept in their home places
function armedMul(s, c, men) {
  if (!c.techs.chiefdom || c.steppe || !men.length) return 1;
  const by = new Map();
  for (const p of men) by.set(p.settle, (by.get(p.settle) || 0) + 1);
  let armed = 0;
  for (const [id, n] of by) {
    const t = s.settlements[id - 1];
    armed += Math.min(n, t ? t.arms || 0 : 0);
  }
  const a = armed / men.length;
  return a + (1 - a) * UNARMED;
}
// the dead lose their weapons, and the winners pick some of them up
function armsLost(s, dead, c, winnerAt) {
  if (!c.techs.chiefdom) return;
  let lost = 0;
  for (const p of dead) {
    const t = s.settlements[p.settle - 1];
    if (t && (t.arms || 0) >= 1) {
      t.arms -= 1;
      lost++;
    }
  }
  if (winnerAt && lost) winnerAt.arms = (winnerAt.arms || 0) + lost * 0.5;
}
function fuelDay(s, st) {
  st.smelt = +(0.6 * (st.smelt || 0) + 0.4 * (st.smeltToday || 0)).toFixed(1);
  st.smeltToday = 0;
  st.coldForge = Math.max(0, (st.coldForge || 0) - 2);
  // where the charcoal is burned: a clearing at the edge of the nearest woods
  if (st.smelt > 1) {
    const ok = (x, y) => s.tiles[idx(x, y)] === T.GRASS && treesAround(s, x, y, 1) >= 3;
    if (!st.clamp || !ok(st.clamp[0], st.clamp[1])) {
      const t = nearestTile(s, st.x, st.y, (i, x, y) => Math.hypot(x - st.x, y - st.y) > 7 && ok(x, y) && !onRoad(s, x, y) && !inTown(s, x, y), 30);
      st.clamp = t ? [t.x, t.y] : null;
    }
  } else if (st.clamp) st.clamp = null;
  // the woods are cut back far: firewood and charcoal come from a long way off
  if ((st.chopD || 0) >= 26 && st.pop >= 30 && !st.farWoodTold) {
    st.farWoodTold = true;
    log(s, `The woods around ${st.name} are cut back far. Woodcutters walk half a day for each load${st.smelt > 2 ? ', and the charcoal for the forge comes from farther still' : ''}, and wood is dear.`, 'hurt');
  }
}
function lodeDay(s) {
  const L = lodesOf(s), owner = landOwner(s);
  for (const c of livingClans(s)) c.tinOk = false;
  const armFirst = !s.armed;
  s.armed = true;
  for (const st of s.settlements) {
    if (!st.pop || st.nomad) continue;
    fuelDay(s, st);
    armsDay(s, st, armFirst);
    const c = clanOfSt(s, st);
    const got = {};
    for (const m of L.list) {
      const d = Math.hypot(m.x - st.x, m.y - st.y);
      if (d > LODE_REACH || owner[idx(m.x, m.y)] !== st.id) continue;
      if (!got[m.kind] || d < got[m.kind].d) got[m.kind] = { x: m.x, y: m.y, d };
    }
    const first = st.lodes === undefined;
    st.lodes = got;
    // the chronicle notes metal found where a people can use it
    const told = (st.lodeTold = st.lodeTold || {});
    for (const k of Object.keys(got)) {
      const usable = k === 'copper' ? c.techs.copper : k === 'tin' ? c.techs.bronze : k === 'iron' ? c.techs.iron : RARE_OK[k] && RARE_OK[k](c);
      if (!usable || told[k]) continue;
      told[k] = true;
      if (first) continue; // an older world already knew its mines
      if (k === 'tin') log(s, `Tin was found in the hills near ${st.name}. There is little of it anywhere, and every people that casts bronze will want it.`, 'work');
      else if (k === 'copper') log(s, `Green copper ore was found near ${st.name}, and its miners began to dig.`, 'work');
      else if (k === 'amber') log(s, `The people of ${st.name} gather amber on the beach after storms. Far inland, the rich will pay a great deal for it.`, 'trade');
      else if (k === 'dye') log(s, `Near ${st.name} grows what gives the costly dyes. Cloth dyed deep red and purple is worn by chiefs and the rich, and traders carry it far.`, 'trade');
      else if (k === 'salt') log(s, `There is a salt spring near ${st.name}. They boil the brine in pots, and salt will be wanted everywhere.`, 'trade');
    }
    regionalMake(s, st, c, got);
    st.tinWant = c.techs.bronze && !c.techs.iron ? Math.max(1, st.pop * 0.08) : 0;
    st.bronzeOk = (st.tin || 0) >= 0.5 || st.bronzeAt > s.tick - DAY * 4;
    if (st.bronzeOk) c.tinOk = true;
  }
}
const lodeView = (s) => lodesOf(s).list.map((m) => [m.x, m.y, m.kind]);
// ---- goods only some lands have ----
// Salt is wanted everywhere, to keep meat and fish and for the flocks, but made only on the sea coast
// and at a few salt springs. Amber and the costly dyes come from a few places only, and the rich and
// the chiefs crave them. Horses are bred on the steppe, and the armies of the great realms want them.
// So these go far by trade: caravans carry them from one people to the next, and towns on the way
// grow rich on it, while rulers take a toll from every caravan that crosses their land.
const RARE_OK = { salt: (c) => c.techs.pottery, amber: (c) => c.techs.barter, dye: (c) => c.techs.weaving || c.techs.hides };
function regionalMake(s, st, c, got) {
  const se = seasonOf(s);
  // salt pans on the sea shore (summer sun does the work), or brine boiled at a spring
  const sea = coastOf(s, st) === 'sea' && c.techs.fire;
  if (sea || (got.salt && RARE_OK.salt(c))) {
    st.saltSrc = sea ? 'sea' : 'spring';
    made(s, st, null, 'salt', (1 + st.pop * 0.03) * (sea ? [1, 1.6, 1, 0.3][se] : 1));
  } else st.saltSrc = null;
  if (got.amber && RARE_OK.amber(c)) made(s, st, null, 'amber', 0.3 + st.pop * 0.004);
  if (got.dye && RARE_OK.dye(c)) made(s, st, null, 'dye', 0.3 + st.pop * 0.004);
  // the herders of the steppe breed horses
  if (st.steppe) made(s, st, null, 'horses', 0.4 + st.pop * 0.01);
  // what each place wants: salt for every table once anyone nearby makes it, horses for a realm's army
  st.saltWant = s.saltKnown || st.saltSrc ? Math.max(1, st.pop * 0.2) : 0;
  if (st.saltSrc) s.saltKnown = true;
  const seat = seatOf(s, c) === st;
  st.horseWant = isState(c) && seat ? 8 + st.pop * 0.05 : 0;
  if (seat && !st.steppe) {
    const had = c.horses;
    c.horses = isState(c) && (st.horses || 0) >= 8;
    if (c.horses && !had && !c.horseTold) {
      c.horseTold = true;
      log(s, `The ${c.name} have bought horses from the herders of the steppe, and their army now has riders.`, 'war');
    }
  }
  // a town on the caravan roads: trade from far lands meets in its market
  st.caravans = +((st.caravans || 0) * 0.97).toFixed(1);
  if (!st.tradeTown && st.caravans >= 260 && st.pop >= 40) {
    st.tradeTown = true;
    log(s, `${st.name} has become a trading town. Caravans from far lands meet in its market, and its merchants grow rich on what passes through.`, 'trade');
    histMark(s, 'found', `${st.name} a trading town`);
  } else if (st.tradeTown && st.caravans < 80) st.tradeTown = false;
}

// How good a place is to live, for a group that knows `techs`: fresh water, berries, timber,
// fertile open ground (which matters far more once they farm), and fish if they can catch them.
function landValue(s, x, y, techs = {}) {
  if (!inMap(x, y) || x < 4 || y < 4 || x > W - 5 || y > H - 5) return -1;
  const here = s.tiles[idx(x, y)];
  if (here === T.WATER || here === T.SAND) return -1;
  const soil = soilOf(s);
  const bk = s.rivers ? banks(s) : null, my = bk ? bankAt(s, x, y) : -1; // what lies over a river counts for less
  let wd = 99, waterN = 0, land = 0, bushes = 0, trees = 0, soilSum = 0;
  for (let dy = -7; dy <= 7; dy++)
    for (let dx = -7; dx <= 7; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 > 49) continue;
      const tx = x + dx, ty = y + dy;
      if (!inMap(tx, ty)) continue;
      const i = idx(tx, ty), t = s.tiles[i];
      if (t === T.WATER) {
        waterN += s.res[i] / FISH_MAX;
        wd = Math.min(wd, Math.sqrt(d2));
        continue;
      }
      const k = bk && bk[i] !== my ? farShare(s, x, y, i, Math.sqrt(d2)) : 1;
      land += k;
      if (t === T.BUSH) bushes += k;
      else if (t === T.TREE) trees += k;
      else if (t === T.GRASS || t === T.FIELD) soilSum += soilLeft(s, soil, i) * k;
    }
  if (land < 60) return 0; // a spit of land in a lake
  let v = wd <= 3 ? 10 : wd <= 7 ? 6 : 0;
  if (techs.fishing) v += Math.min(waterN, 40) * (techs.canoes ? 0.15 : 0.08);
  v += bushes * 2.2 * (techs.plantlore ? 1.2 : 1);
  v += Math.min(trees, 30) * (techs.woodworking ? 0.35 : 0.25);
  v += soilSum * (techs.farming ? 0.35 : 0.08);
  return v;
}

// Look over the whole land and pick one of the best places to begin. Uses the seed, not the game's dice,
// so the start screen preview shows exactly where the pair will arrive.
function pickStart(s) {
  const cand = [];
  for (let k = 0; k < 400; k++) {
    const x = 20 + Math.floor(hash(k, 7, s.seed + 61) * (W - 40)), y = 20 + Math.floor(hash(k, 8, s.seed + 61) * (H - 40));
    const v = isleAt(s, x, y) ? 0 : landValue(s, x, y);
    if (v > 0) cand.push({ x, y, v });
  }
  if (!cand.length) return { x: W >> 1, y: H >> 1 };
  cand.sort((a, b) => b.v - a.v);
  const top = cand.slice(0, Math.max(1, Math.ceil(cand.length * 0.08)));
  return top[Math.floor(hash(1, 9, s.seed + 62) * top.length)];
}

// Coarse map of land value for the overlay, as one group sees it (0..1).
function landMap(s, clanId) {
  const c = (clanId && s.clans[clanId - 1]) || s.clans[0];
  const CELL = 4, gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL);
  const v = new Array(gw * gh);
  let max = 1;
  for (let gy = 0; gy < gh; gy++)
    for (let gx = 0; gx < gw; gx++) {
      const x = gx * CELL + 2, y = gy * CELL + 2;
      const val = Math.max(0, landValue(s, x, y, c.techs));
      v[gy * gw + gx] = val;
      if (val > max) max = val;
    }
  return { cell: CELL, w: gw, h: gh, v: v.map((n) => +(n / max).toFixed(2)), clan: c.name };
}

function newTribe(now = Date.now(), seed) {
  const s = {
    version: 3,
    seed: seed ?? Math.floor(Math.random() * 1e6),
    rng: 0,
    tick: 0,
    startedAt: now,
    lastUpdate: now,
    tiles: null,
    res: null,
    settlements: [],
    clans: [],
    people: [],
    deer: [],
    buildings: [],
    nextId: 1,
    knowledge: 0,

    faith: 20,
    upgrades: {},
    faithEarned: 0,
    born: 0,
    died: 0,
    peak: 0,
    generation: 1,
    rainUntil: -1,
    fertilityUntil: -1,
    weather: null,
    log: [],
    fishV: 1,
    buildV: 1, // streets and roads are built by workers
    dirty: [], // tile indices changed since the renderer last synced
    rivers: true, // the land has rivers (worlds from before have only lakes and the sea)
    isles: [], // open sea along one side, with islands out in it (worlds from before have none)
    continents: true, // one great land and a few smaller ones across the sea (worlds from before: one land, sea on one side)
  };
  s.rng = s.seed | 0;
  s.W = NEW_W;
  s.H = NEW_H;
  useWorld(s);
  genWorld(s);
  const clan = newClan(s);
  const home = foundSettlement(s, s.start.x, s.start.y, clan.id, null);
  home.nomad = true; // the first band wanders until it is big enough to settle
  home.lastMove = 0;
  home.trail = [];
  home.food = 20;
  home.wood = 4;
  // a family on its own: a couple in their thirties and the three or four children they have raised so far
  const a = addPerson(s, 'f', -30 * YEAR - Math.floor(rnd(s) * YEAR * 3), null, null);
  const b = addPerson(s, 'm', -31 * YEAR - Math.floor(rnd(s) * YEAR * 3), null, null);
  a.partner = b.id;
  b.partner = a.id;
  a.gen = b.gen = 1;
  const kids = rnd(s) < 0.5 ? 3 : 4;
  for (let k = 0; k < kids; k++) {
    const age = [12, 8, 4, 1][4 - kids + k] + Math.floor(rnd(s) * 3);
    const c = addPerson(s, k % 2 ? 'f' : 'm', -age * YEAR - Math.floor(rnd(s) * YEAR), a, b);
    c.gen = 2;
    a.children++;
    b.children++;
  }
  s.generation = Math.max(s.generation || 1, 2);
  s.peopled = true;
  s.ownMaps = 1; // each people knows only what its own folk have seen
  s.grainLands = wildGrain(s);
  peopleTheLand(s);
  countSettlements(s);
  for (let i = 0; i < 6; i++) spawnDeer(s);
  log(s, `${a.name} and ${b.name} arrive in a wide land with their ${kids} children and nothing else. Other bands roam it, strangers who speak other tongues. The family wanders, sleeping where the food is. The nights are cold and dark.`, 'start');
  return s;
}

// ---- the other bands ----
// The land is not empty when the first pair arrive: a handful of other bands roam it, each its own
// people with its own tongue. They know no more than the newcomers, and they grow, settle, learn,
// trade, marry and fight like anyone else. Young people pass between neighbouring bands as husbands
// and wives; nobody walks in out of empty country.
const BANDS = 4;
const HABITAT_MIN = { forest: 0.45, coast: 0.18 };
// how much of the ground around a spot is woods, or water
function habitatAt(s, x, y, kind) {
  let n = 0, k = 0;
  for (let dy = -8; dy <= 8; dy += 2) for (let dx = -8; dx <= 8; dx += 2) {
    if (!inMap(x + dx, y + dy) || dx * dx + dy * dy > 64) continue;
    n++;
    const t = s.tiles[idx(x + dx, y + dy)];
    if (kind === 'forest' ? t === T.TREE : t === T.WATER) k++;
  }
  return n ? k / n : 0;
}
const BAND_KNOWS = ['fire', 'plantlore', 'knapping', 'cordage', 'digging', 'cooking', 'spears', 'snares'];
function peopleTheLand(s) {
  const placed = [s.start], cand = [];
  for (let k = 0; k < Math.round(600 * AREA); k++) {
    const x = 12 + Math.floor(hash(k, 17, s.seed + 63) * (W - 24)), y = 12 + Math.floor(hash(k, 18, s.seed + 63) * (H - 24));
    const v = isleAt(s, x, y) ? 0 : landValue(s, x, y);
    if (v > 0) cand.push({ x, y, v });
  }
  cand.sort((p, q) => q.v - p.v);
  // Not every band lives on the best land: one keeps to the deep woods and one to the shore, and
  // they live the way their land lets them for a long time after their neighbours take to the fields.
  const want = ['forest', 'coast'];
  while (want.length < BANDS) want.push(null);
  const fits = (q) => !(Math.hypot(q.x - s.start.x, q.y - s.start.y) < 50 || placed.some((o) => Math.hypot(o.x - q.x, o.y - q.y) < 45));
  const habitat = (kind) => (kind ? cand.filter((q) => habitatAt(s, q.x, q.y, kind) >= HABITAT_MIN[kind]).sort((p, q) => q.v * habitatAt(s, q.x, q.y, kind) - p.v * habitatAt(s, p.x, p.y, kind)) : cand);
  for (const kind of want) {
    const found = habitat(kind).find(fits) || (kind && cand.find(fits));
    if (!found) continue;
    const q = { ...found, kind: found && kind && habitatAt(s, found.x, found.y, kind) >= HABITAT_MIN[kind] ? kind : null };
    placed.push(q);
    const c = newClan(s);
    c.stranger = true;
    if (q.kind) c.habitat = q.kind;
    // hunters and gatherers who have lived here for generations: they keep fire, knap stone, twist
    // cord, cook, and know the plants, the snares and the spear
    for (const id of BAND_KNOWS) c.techs[id] = true;
    const st = foundSettlement(s, q.x, q.y, c.id, null);
    st.nomad = true;
    st.lastMove = 0;
    st.trail = [];
    st.food = 40;
    st.wood = 6;
    // a few families and a grandparent or two
    const size = 14 + Math.floor(rnd(s) * 8);
    let n = 0;
    while (n < size) {
      if (n && rnd(s) < 0.12) {
        addPerson(s, rnd(s) < 0.6 ? 'f' : 'm', -(45 + Math.floor(rnd(s) * 15)) * YEAR, null, null, st.id).gen = 1;
        n++;
        continue;
      }
      const wa = 18 + Math.floor(rnd(s) * 18), ha = wa + 1 + Math.floor(rnd(s) * 5);
      const wife = addPerson(s, 'f', -wa * YEAR - Math.floor(rnd(s) * YEAR), null, null, st.id), man = addPerson(s, 'm', -ha * YEAR - Math.floor(rnd(s) * YEAR), null, null, st.id);
      wife.partner = man.id;
      man.partner = wife.id;
      wife.gen = man.gen = 1;
      n += 2;
      const kids = Math.min(size - n, Math.floor(rnd(s) * Math.min(4, (wa - 16) / 3 + 1)));
      for (let k = 0; k < kids; k++) {
        const kid = addPerson(s, rnd(s) < 0.5 ? 'f' : 'm', -Math.floor(rnd(s) * Math.min(14, wa - 16)) * YEAR - Math.floor(rnd(s) * YEAR), wife, man, st.id);
        wife.children++;
        man.children++;
        kid.x = st.x + (rnd(s) - 0.5) * 3;
        kid.y = st.y + (rnd(s) - 0.5) * 3;
        n++;
      }
    }
  }
}
// Stands of wild wheat and barley: one a few days' walk from where the first pair arrive, and one or
// two far away. Farming began where they grew. A people far from any learns it much more slowly,
// unless a neighbour who farms teaches them.
const FAR_GRAIN = 2.5;
function wildGrain(s) {
  const far = [];
  for (let k = 0; k < 800; k++) {
    const x = 10 + Math.floor(hash(k, 27, s.seed + 64) * (W - 20)), y = 10 + Math.floor(hash(k, 28, s.seed + 64) * (H - 20));
    if (s.tiles[idx(x, y)] !== T.GRASS) continue;
    const v = landValue(s, x, y);
    if (v <= 0) continue;
    const d = Math.hypot(x - s.start.x, y - s.start.y);
    if (d > 70) far.push({ x, y, v });
  }
  far.sort((p, q) => q.v - p.v);
  const out = [];
  for (const q of far) {
    if (out.length >= 2) break;
    if (out.every((o) => Math.hypot(o.x - q.x, o.y - q.y) > 60)) out.push(q);
  }
  return out.map((q) => ({ x: q.x, y: q.y, r: 12 }));
}
// The first villages grew up where wild wheat and barley stood thick enough to live on: where the
// spirit's own band settles for good, such a stand grows, if none is near already.
function grainHome(s, st, c) {
  if (!s.grainLands || s.grainHome) return;
  s.grainHome = true;
  if (nearGrain(s, c)) return;
  let best = null;
  for (let k = 0; k < 60; k++) {
    const a = hash(k, 29, s.seed) * Math.PI * 2, r = 3 + hash(k, 30, s.seed) * 8;
    const x = Math.floor(st.x + Math.cos(a) * r), y = Math.floor(st.y + Math.sin(a) * r);
    if (!inMap(x, y) || s.tiles[idx(x, y)] !== T.GRASS) continue;
    best = { x, y, r: 12 };
    break;
  }
  if (!best) best = { x: Math.floor(st.x), y: Math.floor(st.y), r: 12 };
  s.grainLands.push(best);
  log(s, `Wild wheat and barley stand thick around ${st.name}: one reason the band stayed. They gather its grain, and in time they may learn to sow it.`, 'tech');
  c.grainSeen = true;
}
function othersNear(s, st, x, y, r) {
  return s.settlements.some((t) => t !== st && t.pop && t.clan !== st.clan && Math.hypot(t.x - x, t.y - y) < r);
}
const KEEP_APART = 26, RAID_MIN = 20; // villages under RAID_MIN are not raided unless a state is involved
function grainPull(s, x, y) {
  let m = 1;
  for (const g of s.grainLands || []) {
    const d = Math.hypot(g.x - x, g.y - y);
    if (d < GRAIN_SEEN) m = Math.max(m, d <= g.r ? 1.8 : 1 + 0.8 * (GRAIN_SEEN - d) / (GRAIN_SEEN - g.r));
  }
  return m;
}
const GRAIN_SEEN = 45;
function nearGrain(s, c) {
  if (!s.grainLands) return true; // a world from before: grain everywhere, as it was
  return s.settlements.some((t) => t.clan === c.id && t.pop && s.grainLands.some((g) => Math.hypot(g.x - t.x, g.y - t.y) <= g.r + 14));
}
const costOf = (s, c, t) => (t.cost * (t.id === 'farming' && !nearGrain(s, c) ? FAR_GRAIN : 1) * reinvent(s, c, t)) / wayFit(s, c, t) ** 2;
// Most peoples invented little: nearly everything they knew came to them from neighbours, and ideas
// crept across the land over many lifetimes. Working out for oneself what another people already
// knows is slow; the people that first finds something new finds it as fast as ever.
const REINVENT = +(process.env.REINVENT || 5);
function reinvent(s, c, t) {
  if (!s.peopled || t.era < 2) return 1; // the old skills of hunters and gatherers every band works out
  for (const o of s.clans) if (o !== c && o.techs[t.id] && s.settlements.some((st) => st.clan === o.id && st.pop)) return REINVENT;
  return 1;
}
// the player's own people: everyone not of a stranger band (or a people sprung from one)
const isMine = (c) => !!c && !c.stranger;
const minePeople = (s) => s.people.filter((p) => isMine(s.clans[(s.settlements[p.settle - 1] || {}).clan - 1]));

// ---------- settlements and clans ----------
const PLACE_A = ['Ash', 'Bel', 'Cor', 'Dun', 'El', 'Fen', 'Gar', 'Hol', 'Ir', 'Kel', 'Lor', 'Mar', 'Nor', 'Os', 'Pell', 'Rav', 'Sel', 'Tor', 'Ul', 'Ves', 'Wyn', 'Yar'];
const PLACE_B = ['ford', 'mere', 'holt', 'stead', 'brook', 'hollow', 'ridge', 'wick', 'dale', 'fell', 'moor', 'reach', 'water', 'stone', 'glen'];
const CLAN_A = ['Ember', 'River', 'Stone', 'Oak', 'Hawk', 'Wolf', 'Reed', 'Sun', 'Moon', 'Thorn', 'Elk', 'Frost', 'Salt', 'Fern', 'Bear', 'Crow'];
const CLAN_COLORS = ['#f0a63a', '#5fb3d9', '#c97be0', '#7bc96f', '#e06a5a', '#e0d05a', '#5ad0b0', '#d98aa8', '#9aa6ff', '#c9a070'];

function newClan(s, parent) {
  const used = new Set(s.clans.map((c) => c.name));
  let name;
  // no two peoples share a name's root (no Saltkin beside a Salt folk)
  const roots = new Set(s.clans.map((c) => c.name.replace(/kin$| folk$/, '')));
  const free = CLAN_A.filter((r) => !roots.has(r));
  for (let k = 0; k < 20; k++) {
    name = (free.length ? pick(s, free) : pick(s, CLAN_A)) + (rnd(s) < 0.5 ? 'kin' : ' folk');
    if (!used.has(name)) break;
  }
  // a name every people has already had may still be worn by a living one: take a free one instead,
  // so two peoples on the map never share a name
  const living = new Set(s.clans.filter((c) => s.settlements.some((t) => t.pop && t.clan === c.id)).map((c) => c.name));
  if (living.has(name)) name = CLAN_A.flatMap((r) => [r + 'kin', r + ' folk']).find((n) => !living.has(n)) || name;
  const c = { id: s.clans.length + 1, name, color: CLAN_COLORS[s.clans.length % CLAN_COLORS.length], parent: parent || null, founded: s.tick, ...freshKnowledge() };
  const from = parent && s.clans[parent - 1];
  if (from && from.stranger) c.stranger = true;
  if (from && from.habitat) c.habitat = from.habitat;
  if (from) {
    // they are still the same people, with the same tongue, until the years make them strangers
    c.folk = folkOfClan(from);
    // settlers take what their people knew, and half-formed ideas, with them
    c.techs = { ...from.techs };
    if (from.cures) c.cures = { ...from.cures };
    // and the gods they prayed to
    c.gods = (from.gods || []).slice();
    c.trust = from.trust;
    c.sparked = { ...from.sparked };
    for (const [id, v] of Object.entries(from.insight)) c.insight[id] = v * 0.5;
    if (from.research) c.insight[from.research.id] = (c.insight[from.research.id] || 0) + from.research.progress * 0.5;
    // and the land they know, the peoples they have met, the places the scouts told of
    if (from.known) c.known = from.known.slice();
    c.met = { ...(from.met || {}), [from.id]: s.tick };
    if (from.farKnown) c.farKnown = from.farKnown.slice();
  }
  s.clans.push(c);
  return c;
}

function foundSettlement(s, x, y, clanId, parentId) {
  const used = new Set(s.settlements.map((t) => t.name));
  let name;
  for (let k = 0; k < 30; k++) {
    name = pick(s, PLACE_A) + pick(s, PLACE_B);
    if (!used.has(name)) break;
  }
  const st = { id: s.settlements.length + 1, name, x: Math.floor(x) + 0.5, y: Math.floor(y) + 0.5, food: 0, wood: 0, fields: 0, clan: clanId, parent: parentId, founded: s.tick, pop: 0, peak: 0 };
  s.settlements.push(st);
  return st;
}

const stById = (s, id) => s.settlements[id - 1];
const stOf = (s, p) => s.settlements[(p.settle || 1) - 1];

// Every person has the same fields in the same order (unset ones are undefined), so the engine can
// read them fast: people whose fields were added in different orders made the per-person loop
// several times slower in a big world.
const PERSON_KEYS = ['settle', 'id', 'name', 'sex', 'born', 'x', 'y', 'hunger', 'health', 'partner', 'mother', 'father', 'line', 'gp', 'gen', 'home', 'pregnantUntil', 'children', 'task', 'carry', 'cause', 'pathKey', 'path', 'folk', 'income', 'incToday', 'content', 'piety', 'steerI', 'steerK', 'steer', 'lore', 'wealth', 'sick', 'tends', 'tendedAt', 'pulled', 'immune', 'job', 'xp', 'lux', 'lean', 'alms', 'nursingUntil', 'bridePrice', 'mourning', 'renown', 'dowry', 'foster', 'came', 'fosterWord', 'wetTries', 'owes', 'reads', 'debt', 'debtTo', 'orphanAt', 'loans', 'unfree', 'outlaw', 'estate', 'bond', 'refugee', 'wetWait', 'prophet', 'deeds', 'deedKind', 'deedAt', 'surname', 'cowife', 'hurt', 'life', 'fledFrom', 'circle', 'sweet', 'sweetOn', 'sweetAt', 'barred', 'lost', 'mate', 'wedHow', 'grief'];
function shaped(p) {
  const o = {};
  for (const k of PERSON_KEYS) o[k] = p[k];
  for (const k in p) if (!(k in o)) o[k] = p[k];
  return o;
}
function addPerson(s, sex, bornTick, mother, father, settle) {
  const st = stById(s, settle || (mother && mother.settle) || 1);
  const p = shaped({
    settle: st.id,
    id: s.nextId++,
    name: makeName(s, sex),
    sex,
    born: bornTick,
    x: st.x + (rnd(s) - 0.5) * 3,
    y: st.y + (rnd(s) - 0.5) * 3,
    hunger: 80,
    health: 100,
    partner: null,
    mother: mother ? mother.id : null,
    father: father ? father.id : null,
    // the family line runs through the father (else the mother); grandparents are remembered by name
    line: father ? lineOf(father) : mother ? lineOf(mother) : null,
    gp: [mother && mother.mother, mother && mother.father, father && father.mother, father && father.father].filter(Boolean),
    gen: mother ? (mother.gen || 1) + 1 : 1,
    home: mother ? mother.home : null,
    pregnantUntil: -1,
    children: 0,
    task: null,
    carry: null,
    cause: null,
  });
  if (mother) {
    p.x = mother.x;
    p.y = mother.y;
    // the family name passes to the children (or a new one, from the father's name)
    p.surname = (father && father.surname) || mother.surname || (father && clanOfSt(s, st).bynames === 'fixed' ? `${father.name}son` : null);
    // a child named after a hero of their people
    if (s.legends && s.legends.length && hash(p.id, 3, 4251) < 0.05) {
      const hs = s.legends.filter((L) => L.clan === st.clan && L.sex === sex);
      if (hs.length) p.name = hs[Math.floor(hash(p.id, 4, 4251) * hs.length)].name;
    }
  }
  lifeBorn(s, p, mother, father, st);
  s.people.push(p);
  peopleIndex.delete(s.people);
  s.peak = Math.max(s.peak, s.peopled ? s.minePop || 0 : s.people.length);
  return p;
}

function log(s, text, kind = 'info') {
  if (s.people.length >= BUSY_WORLD && foldLine(s, text, kind)) return;
  s.log.push({ tick: s.tick, text, kind });
  if (s.log.length > MAX_LOG) s.log.splice(0, s.log.length - MAX_LOG);
}
// In a big world the everyday lines (births, weddings, new homes, deaths from sickness and age) would
// bury everything else, so they are counted through the day and told in one line when it ends.
const BUSY_WORLD = 150;
const FOLD = [
  ['born', 'birth', / was born to /],
  ['wed', 'love', / became partners\.$| married .* went to live (in|among) /],
  ['wed', 'join', /, to marry\.$/],
  ['homes', 'build', /'s family moved into a new /],
];
function foldLine(s, text, kind) {
  const t = (s.dayTally = s.dayTally || {});
  if (kind === 'death') {
    const m = / died of (.+) at \d+\.$/.exec(text);
    if (!m || /raid|siege|battle|outlaw|quarrel/.test(m[1])) return false;
    const why = /fever in infancy|childhood fever/.test(m[1]) ? 'childhood fevers' : m[1].replace(/^(a|an) /, '');
    (t.why = t.why || {})[why] = (t.why[why] || 0) + 1;
    t.died = (t.died || 0) + 1;
    return true;
  }
  const f = FOLD.find(([, k, re]) => k === kind && re.test(text));
  if (!f) return false;
  t[f[0]] = (t[f[0]] || 0) + 1;
  return true;
}
function tallyLine(s) {
  const t = s.dayTally;
  s.dayTally = null;
  if (!t) return;
  const n = (k, one, many) => (t[k] ? `${t[k]} ${t[k] === 1 ? one : many}` : '');
  const why = Object.entries(t.why || {}).sort((a, b) => b[1] - a[1]);
  const top = why.slice(0, 3).map(([w, k]) => `${k} of ${w}`), rest = why.slice(3).reduce((a, [, k]) => a + k, 0);
  const died = t.died ? `${t.died} died (${top.concat(rest ? [`${rest} of other causes`] : []).join(', ')})` : '';
  const parts = [n('born', 'born', 'born'), died, n('wed', 'wedding', 'weddings'), n('homes', 'family in a new home', 'families in new homes'), n('feasts', 'place feasted', 'places feasted'), n('stones', 'people met at its great stones for midsummer', 'other peoples met at their great stones for midsummer')].filter(Boolean);
  if (!parts.length) return;
  const txt = parts.join(', ');
  s.log.push({ tick: s.tick - 1, text: `The day across the land: ${txt}.`, kind: 'tally' });
  if (s.log.length > MAX_LOG) s.log.splice(0, s.log.length - MAX_LOG);
}

const ageYears = (s, p) => (s.tick - p.born) / YEAR;
const dayOf = (s) => Math.floor(s.tick / DAY) + 1;
const timeOfDay = (s) => (s.tick % DAY) / DAY;
const isNight = (s) => timeOfDay(s) >= NIGHT_START;
// people by id, rebuilt whenever someone is born or dies
const peopleIndex = new WeakMap();
function byId(s, id) {
  let m = peopleIndex.get(s.people);
  if (!m) {
    m = new Map();
    for (const p of s.people) m.set(p.id, p);
    peopleIndex.set(s.people, m);
  }
  return m.get(id);
}

function setTile(s, i, t, r) {
  s.tiles[i] = t;
  s.res[i] = r;
  s.dirty.push(i);
}

function spawnDeer(s, st) {
  if (!st) {
    const live = s.settlements.filter((t) => t.pop > 0);
    if (!live.length) return;
    st = pick(s, live);
  }
  const g = gameOf(s);
  for (let k = 0; k < 50; k++) {
    const a = rnd(s) * Math.PI * 2, r = 14 + rnd(s) * 22;
    const x = Math.floor(st.x + Math.cos(a) * r), y = Math.floor(st.y + Math.sin(a) * r);
    if (!inMap(x, y)) continue;
    const t = s.tiles[idx(x, y)];
    // deer show up where there are animals to see: a hunted-out wood stays empty
    if ((t === T.GRASS || t === T.TREE) && rnd(s) * 6 < g[blockOf(x, y)]) {
      s.deer.push({ x: x + 0.5, y: y + 0.5, tx: x + 0.5, ty: y + 0.5 });
      return;
    }
  }
}

// ---------- searching ----------
// Where food can be had, by 8x8 block, so a search skips empty ground without looking at every tile.
// Rebuilt every 10 ticks; a search still checks each tile, so a stale block only costs time.
const CHB = 8;
let CW = Math.ceil(W / CHB);
const foodCache = new WeakMap();
function foodBlocks(s) {
  const tb = Math.floor(s.tick / 10);
  let c = foodCache.get(s);
  if (c && c.tb === tb) return c;
  const n = CW * Math.ceil(H / CHB);
  c = c || { bush: new Uint8Array(n), field: new Uint8Array(n), shore: new Uint8Array(n), fishy: new Uint8Array(W * H) };
  c.tb = tb;
  c.bush.fill(0);
  c.field.fill(0);
  c.shore.fill(0);
  c.fishy.fill(0);
  const tiles = s.tiles, res = s.res, bush = c.bush, field = c.field, shore = c.shore, fishy = c.fishy;
  const BUSH = T.BUSH, FIELD = T.FIELD, WATER = T.WATER;
  // a shore tile beside fished water: the tile and its 8x8 block are marked
  const fish = (nx, ny) => {
    const j = ny * W + nx;
    if (tiles[j] === WATER) return;
    fishy[j] = 1;
    shore[(ny >> 3) * CW + (nx >> 3)] = 1;
  };
  for (let y = 0, i = 0; y < H; y++) {
    const row = (y >> 3) * CW;
    for (let x = 0; x < W; x++, i++) {
      const t = tiles[i];
      if (t === BUSH) {
        if (res[i] > 0) bush[row + (x >> 3)] = 1;
      } else if (t === FIELD) {
        const r = res[i];
        if (r >= 100 || r === 0) field[row + (x >> 3)] = 1;
      } else if (t === WATER && res[i] >= 2) {
        if (x + 1 < W) fish(x + 1, y);
        if (x > 0) fish(x - 1, y);
        if (y + 1 < H) fish(x, y + 1);
        if (y > 0) fish(x, y - 1);
      }
    }
  }
  foodCache.set(s, c);
  return c;
}
const NB4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
let blocks = null; // set around a search: skip 8x8 blocks with nothing of the kind wanted

function nearestTile(s, x, y, pred, maxR = 40) {
  const cx = Math.floor(x), cy = Math.floor(y);
  const blk = blocks;
  blocks = null;
  const own = landOf || landClan ? landOwner(s) : null, reg = reach !== null ? regions(s) : null;
  // across a river is further than it looks: the way goes by a ford or a bridge
  const bk = reg && s.rivers ? banks(s) : null, myBank = bk ? bankAt(s, x, y) : -1;
  let far = null, farR = Infinity;
  for (let r = 0; r <= maxR; r++) {
    let best = null, bd = Infinity;
    for (let dy = -r; dy <= r; dy++) {
      const ring = Math.abs(dy) === r;
      for (let dx = -r; dx <= r; dx += ring ? 1 : 2 * r || 1) {
        const tx = cx + dx, ty = cy + dy;
        if (!inMap(tx, ty)) continue;
        if (blk && !blk[(ty >> 3) * CW + (tx >> 3)]) continue;
        const i = idx(tx, ty);
        if (reg && reg[i] !== reach) continue;
        if (avoid && avoid.has(i)) continue;
        if (landOf && own[i] !== landOf) continue;
        if (landClan) {
          const o = own[i];
          if (o && s.settlements[o - 1].clan !== landClan) continue;
        }
        if (!pred(i, tx, ty)) continue;
        const d = dx * dx + dy * dy;
        if (bk && myBank >= 0 && bk[i] !== myBank) {
          // over the water: it is as far as the way round by the nearest fords
          const e = Math.max(r, crossWay(s, x, y, i));
          if (e < farR) {
            farR = e;
            far = { x: tx, y: ty, i };
          }
          continue;
        }
        if (d < bd) {
          bd = d;
          best = { x: tx, y: ty, i };
        }
      }
    }
    if (best) return best;
    if (far && r >= farR) return far;
  }
  return far && farR <= maxR * 1.3 ? far : null;
}

let avoid = null; // tiles a builder has already found unusable this time
const claimed = new Set(); // tile indices someone is already heading to (rebuilt each tick)

function speedOf(s, p) {
  const kx = kp(s, p);
  const a = ageYears(s, p);
  let v = a < 12 ? 0.22 : a > 60 ? 0.2 : 0.32;
  if (p.health < 40) v *= 0.7;
  if (p.hurt && hurtNow(s, p)) v *= p.hurt.until < 0 ? 0.8 : 0.65; // a limp
  v *= (1 + 0.05 * mlvl(s, kx, 'backs')) * (gifted(s, kx, 'backs', 'feet') ? 1.25 : 1) * fxOf(kx).walk;
  const t = s.tiles[idx(Math.floor(p.x), Math.floor(p.y))];
  if (t === T.WATER) v *= canBoat(kx) ? 1 : 0.35; // paddling is as quick as walking
  else if (t === T.FORD) v *= 0.55; // wading
  else if (t === T.FERRY) v *= 0.8; // rowed over
  return v;
}

// Move towards (tx, ty). Returns true on arrival.
// ---------- getting around water ----------
// Land is split into regions that can be walked between without crossing water. Water never
// appears or disappears, so the regions are worked out once per world.
const regionCache = new WeakMap();
function regions(s) {
  let r = regionCache.get(s.tiles);
  if (r) return r;
  r = new Int32Array(W * H).fill(-1);
  let next = 0;
  const q = new Int32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    if (r[i] !== -1 || s.tiles[i] === T.WATER) continue;
    let head = 0, tail = 0;
    q[tail++] = i;
    r[i] = next;
    while (head < tail) {
      const j = q[head++], x = j % W, y = (j / W) | 0;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (!inMap(x + a, y + b)) continue;
        const k = idx(x + a, y + b);
        if (r[k] === -1 && s.tiles[k] !== T.WATER) {
          r[k] = next;
          q[tail++] = k;
        }
      }
    }
    next++;
  }
  regionCache.set(s.tiles, r);
  return r;
}
// the land region at a point; someone standing in water belongs to the nearest land
function regionAt(s, x, y) {
  const r = regions(s), cx = Math.floor(x), cy = Math.floor(y);
  for (let d = 0; d <= 4; d++)
    for (let dy = -d; dy <= d; dy++)
      for (let dx = -d; dx <= d; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== d || !inMap(cx + dx, cy + dy)) continue;
        const v = r[idx(cx + dx, cy + dy)];
        if (v >= 0) return v;
      }
  return -1;
}
const canBoat = (c) => !!(c && c.techs.canoes);
// The banks: land split by every river and lake, fords included (a bridge joins them).
const FAR_EAT = 10; // tiles from the camp beyond which the hungry feed themselves
const MARCH_EAT = 15; // how hungry someone far from home gets before they eat from their bag or ask at a village
const ROAD_HOST = 12; // how far off the way a village of their own people may be for a traveller to ask there
// the nearest village of the traveller's own people, near the road, with food to spare
function roadHost(s, p, kx) {
  let best = null, bd = ROAD_HOST;
  for (const t of s.settlements) {
    if (!t.pop || t.clan !== kx.id || t.food < 2) continue;
    const d = Math.hypot(t.x - p.x, t.y - p.y);
    if (d < bd) {
      bd = d;
      best = t;
    }
  }
  return best;
}
const FAR_BANK = 0.15; // the least that what lies on a far bank counts for, to a camp or a village, when the way round is long
const bankCache = new WeakMap();
function banks(s) {
  let r = bankCache.get(s.tiles);
  if (r) return r;
  r = new Int32Array(W * H).fill(-1);
  let next = 0;
  const q = new Int32Array(W * H), open = (i) => s.tiles[i] !== T.WATER && s.tiles[i] !== T.FORD;
  for (let i = 0; i < W * H; i++) {
    if (r[i] !== -1 || !open(i)) continue;
    let head = 0, tail = 0;
    q[tail++] = i;
    r[i] = next;
    while (head < tail) {
      const j = q[head++], x = j % W, y = (j / W) | 0;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (!inMap(x + a, y + b)) continue;
        const k = idx(x + a, y + b);
        if (r[k] === -1 && open(k)) {
          r[k] = next;
          q[tail++] = k;
        }
      }
    }
    next++;
  }
  bankCache.set(s.tiles, r);
  return r;
}
function bankAt(s, x, y) {
  const r = banks(s), cx = Math.floor(x), cy = Math.floor(y);
  for (let d = 0; d <= 3; d++)
    for (let dy = -d; dy <= d; dy++)
      for (let dx = -d; dx <= d; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== d || !inMap(cx + dx, cy + dy)) continue;
        const v = r[idx(cx + dx, cy + dy)];
        if (v >= 0) return v;
      }
  return -1;
}
// How far each spot is from the nearest ford, over its own bank: the way to anything on another
// bank is at least the way to a ford from here plus the way from a ford to there.
const crossCache = new WeakMap();
const NO_FORD = 9999;
function crossDist(s) {
  let r = crossCache.get(s.tiles);
  if (r) return r;
  r = new Uint16Array(W * H).fill(NO_FORD);
  const q = new Int32Array(W * H);
  let head = 0, tail = 0;
  for (let i = 0; i < W * H; i++)
    if (s.tiles[i] === T.FORD) {
      r[i] = 0;
      q[tail++] = i;
    }
  while (head < tail) {
    const j = q[head++], x = j % W, y = (j / W) | 0;
    for (let b = -1; b <= 1; b++)
      for (let a = -1; a <= 1; a++) {
        if ((!a && !b) || !inMap(x + a, y + b)) continue;
        const k = idx(x + a, y + b);
        if (r[k] !== NO_FORD || s.tiles[k] === T.WATER) continue;
        r[k] = r[j] + 1;
        q[tail++] = k;
      }
  }
  crossCache.set(s.tiles, r);
  return r;
}
// the shortest the way from (x, y) to tile i on another bank can be
const crossWay = (s, x, y, i) => {
  const c = crossDist(s), here = c[idx(Math.floor(x), Math.floor(y))];
  return here >= NO_FORD || c[i] >= NO_FORD ? NO_FORD : here + c[i] + 2;
};
// what lies over the water counts for as much as its way round lets it
const farShare = (s, x, y, i, d) => Math.max(FAR_BANK, Math.min(1, (d + 3) / (crossWay(s, x, y, i) + 3)));
let reach = null; // while choosing work: the land region a person can reach on foot (null = anywhere)

// does the straight line between two points cross water (not counting where it starts and ends)?
function lineWet(s, x0, y0, x1, y1) {
  // every tile the straight way touches, corners too: a walker going by the corner of a pond
  // steps into it as surely as one going through the middle
  let x = Math.floor(x0), y = Math.floor(y0);
  const ex = Math.floor(x1), ey = Math.floor(y1), a = idx(x, y), b = idx(ex, ey);
  const dx = x1 - x0, dy = y1 - y0, sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
  const tdx = dx ? Math.abs(1 / dx) : Infinity, tdy = dy ? Math.abs(1 / dy) : Infinity;
  let tmx = dx ? (dx > 0 ? x + 1 - x0 : x0 - x) * tdx : Infinity;
  let tmy = dy ? (dy > 0 ? y + 1 - y0 : y0 - y) * tdy : Infinity;
  const wet = (u, v) => {
    if (!inMap(u, v)) return false;
    const i = idx(u, v);
    return i !== a && i !== b && s.tiles[i] === T.WATER;
  };
  for (let n = 0; n < 1000 && (x !== ex || y !== ey) && Math.min(tmx, tmy) <= 1; n++) {
    if (Math.abs(tmx - tmy) < 1e-9) {
      // right through a corner: both tiles beside it count
      if (wet(x + sx, y) || wet(x, y + sy)) return true;
      x += sx;
      y += sy;
      tmx += tdx;
      tmy += tdy;
    } else if (tmx < tmy) {
      x += sx;
      tmx += tdx;
    } else {
      y += sy;
      tmy += tdy;
    }
    if (wet(x, y)) return true;
  }
  return false;
}

// ---- bridges ----
// Where a road meets water narrow enough to span, a people that can builds a bridge: at first a few
// logs over a stream, with bronze or iron tools a timber bridge on piles, and with Roads a stone
// bridge on arches. A bridge is a way over the water for everyone on foot, friend or foe. A spring
// flood can carry a timber bridge away; stone ones stand.
const BRIDGE_COST = 6; // a tile of bridge is worth building only to save a long way round
const BRIDGE_WOOD = 3, BRIDGE_STONE = 3; // per tile of water spanned
const FERRY_MAX = 8, FERRY_COST = 8, FERRY_WOOD = 4; // a ferry crosses water too wide to bridge, if not too wide to row over and back all day
const spanCache = new WeakMap();
// how wide the water is at each water tile: the shorter of its runs across and down that have land at
// both ends (0: wider than any ferry, or open sea)
function spans(s) {
  let a = spanCache.get(s);
  if (a) return a;
  a = new Uint8Array(W * H);
  const wet = (i) => s.tiles[i] === T.WATER || s.tiles[i] === T.BRIDGE || s.tiles[i] === T.FORD || s.tiles[i] === T.FERRY;
  const run = (len, at) => {
    for (let u = 0; u < len; ) {
      if (!wet(at(u))) {
        u++;
        continue;
      }
      let e = u;
      while (e < len && wet(at(e))) e++;
      const n = e - u;
      if (u > 0 && e < len && n <= FERRY_MAX) for (let k = u; k < e; k++) a[at(k)] = a[at(k)] ? Math.min(a[at(k)], n) : n;
      u = e;
    }
  };
  for (let y = 0; y < H; y++) run(W, (x) => idx(x, y));
  for (let x = 0; x < W; x++) run(H, (y) => idx(x, y));
  spanCache.set(s, a);
  return a;
}
// the widest water a people can bridge
const bridgeSpan = (c) => (!c ? 0 : c.techs.roads ? 4 : c.techs.bronzetools || c.techs.iron ? 3 : c.techs.woodworking && c.techs.farming ? 1 : 0);
// the land changed under the walkers' feet: work out who can reach where again
function waterMoved(s) {
  regionCache.delete(s.tiles);
  bankCache.delete(s.tiles);
  crossCache.delete(s.tiles);
  walkRoutes.clear();
}

// A* over tiles. Without boats water is closed; with canoes it is open but costs 3x, so people
// still walk round a lake unless rowing across saves a long way.
let pfG = null, pfFrom = null, pfStamp = null, pfRun = 0, pfHF = new Float64Array(4096), pfHI = new Int32Array(4096);
function findPath(s, x0, y0, x1, y1, boat, worn, cross) {
  const sp = cross && (cross.b || cross.f) && !boat ? spans(s) : null; // a road may cross water narrow enough to bridge, or to keep a ferry over
  if (!pfG) {
    pfG = new Float32Array(W * H);
    pfFrom = new Int32Array(W * H);
    pfStamp = new Int32Array(W * H);
  }
  pfRun++;
  const start = idx(Math.floor(x0), Math.floor(y0)), goal = idx(Math.floor(x1), Math.floor(y1));
  if (!inMap(Math.floor(x0), Math.floor(y0)) || !inMap(Math.floor(x1), Math.floor(y1))) return null; // no way to or from beyond the edge of the map
  const gx = goal % W, gy = (goal / W) | 0;
  // a binary heap kept in two flat arrays (cost, tile), so the search allocates nothing per step
  let hn = 0;
  const push = (f, i) => {
    if (hn === pfHF.length) {
      const nf = new Float64Array(hn * 2), ni = new Int32Array(hn * 2);
      nf.set(pfHF);
      ni.set(pfHI);
      pfHF = nf;
      pfHI = ni;
    }
    const hf = pfHF, hi = pfHI;
    let c = hn++;
    hf[c] = f;
    hi[c] = i;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (hf[p] <= hf[c]) break;
      const tf = hf[p], ti = hi[p];
      hf[p] = hf[c];
      hi[p] = hi[c];
      hf[c] = tf;
      hi[c] = ti;
      c = p;
    }
  };
  let popF = 0, popI = 0;
  const pop = () => {
    const hf = pfHF, hi = pfHI;
    popF = hf[0];
    popI = hi[0];
    hn--;
    if (hn) {
      hf[0] = hf[hn];
      hi[0] = hi[hn];
      let c = 0;
      for (;;) {
        const l = 2 * c + 1, r = l + 1;
        let m = c;
        if (l < hn && hf[l] < hf[m]) m = l;
        if (r < hn && hf[r] < hf[m]) m = r;
        if (m === c) break;
        const tf = hf[m], ti = hi[m];
        hf[m] = hf[c];
        hi[m] = hi[c];
        hf[c] = tf;
        hi[c] = ti;
        c = m;
      }
    }
  };
  const h = (i) => {
    const dx = Math.abs((i % W) - gx), dy = Math.abs(((i / W) | 0) - gy);
    return Math.max(dx, dy) + 0.414 * Math.min(dx, dy);
  };
  pfStamp[start] = pfRun;
  pfG[start] = 0;
  pfFrom[start] = -1;
  push(h(start), start);
  let found = false, expanded = 0;
  while (hn && expanded < 25000) {
    pop();
    const f = popF, i = popI;
    if (i === goal) {
      found = true;
      break;
    }
    if (f - h(i) > pfG[i] + 1e-3) continue; // stale entry (pfG keeps only seven digits, so on a long way a tighter margin threw good steps away)
    expanded++;
    const x = i % W, y = (i / W) | 0;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (!inMap(nx, ny)) continue;
        const j = idx(nx, ny);
        const wet = s.tiles[j] === T.WATER && j !== goal;
        const over = wet && sp && sp[j] ? (sp[j] <= cross.b ? BRIDGE_COST : sp[j] <= cross.f ? FERRY_COST : 0) : 0;
        if (wet && !boat && !over) continue;
        // no cutting corners past water on foot; a bridge goes straight across
        if (dx && dy && !boat && (s.tiles[idx(x + dx, y)] === T.WATER || s.tiles[idx(x, y + dy)] === T.WATER || (sp && (wet || s.tiles[i] === T.WATER)))) continue;
        // a road's route keeps to the tracks people have already worn, where there are any
        const g = pfG[i] + (dx && dy ? 1.414 : 1) * (over || (wet ? 3 : s.tiles[j] === T.FORD ? 2 : 1)) * (worn && worn[j] >= WEAR_SEEN ? 0.5 : 1); // wading a ford is slow
        if (pfStamp[j] === pfRun && pfG[j] <= g) continue;
        pfStamp[j] = pfRun;
        pfG[j] = g;
        pfFrom[j] = i;
        push(g + h(j), j);
      }
  }
  if (!found) return null;
  const tiles = [];
  for (let i = goal; i !== -1 && i !== start; i = pfFrom[i]) tiles.push(i);
  tiles.reverse();
  if (worn) return tiles.map((i) => ({ x: (i % W) + 0.5, y: ((i / W) | 0) + 0.5 }));
  // straighten: skip ahead to the furthest point still in a dry straight line
  const pts = tiles.map((i) => ({ x: (i % W) + 0.5, y: ((i / W) | 0) + 0.5 }));
  const out = [];
  let cx = x0, cy = y0, k = 0;
  while (k < pts.length) {
    let far = k;
    for (let m = Math.min(pts.length - 1, k + 40); m > k; m--) {
      if (!lineWet(s, cx, cy, pts[m].x, pts[m].y) && s.tiles[idx(Math.floor(pts[m].x), Math.floor(pts[m].y))] !== T.WATER) {
        far = m;
        break;
      }
    }
    out.push(pts[far]);
    cx = pts[far].x;
    cy = pts[far].y;
    k = far + 1;
  }
  // the walk ends at the middle of the goal tile and then the exact target in it, so the last
  // stretch never clips the corner of water on the way to a point off the middle
  return out;
}

// Many people walk the same ways round the same lakes: routes from tile to tile are remembered.
const walkRoutes = new Map();
let walkRoutesOf = null;
function routeAround(s, x0, y0, x1, y1, boat) {
  if (walkRoutesOf !== s || walkRoutes.size > 4000) {
    walkRoutes.clear();
    walkRoutesOf = s;
  }
  const key = (idx(Math.floor(x0), Math.floor(y0)) * W * H + idx(Math.floor(x1), Math.floor(y1))) * 2 + (boat ? 1 : 0);
  let r = walkRoutes.get(key);
  if (r === undefined) {
    r = findPath(s, x0, y0, x1, y1, boat) || [];
    walkRoutes.set(key, r);
  }
  return r.slice();
}
function walk(s, p, tx, ty) {
  // nobody walks off the edge of the map: a spot beyond it means the nearest one on it
  tx = Math.min(W - 0.01, Math.max(0, tx));
  ty = Math.min(H - 0.01, Math.max(0, ty));
  // without boats, a spot in the water means the nearest dry ground to it
  if (inMap(Math.floor(tx), Math.floor(ty)) && s.tiles[idx(Math.floor(tx), Math.floor(ty))] === T.WATER && !canBoat(kp(s, p))) {
    const r = regions(s), home = regionAt(s, p.x, p.y);
    let best = null, bd = Infinity;
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const x = Math.floor(tx) + dx, y = Math.floor(ty) + dy;
        if (!inMap(x, y) || r[idx(x, y)] !== home) continue;
        const d = dx * dx + dy * dy;
        if (d < bd) {
          bd = d;
          best = { x: x + 0.5, y: y + 0.5 };
        }
      }
    if (best) {
      tx = best.x;
      ty = best.y;
    }
  }
  // a route is planned only when the straight way crosses water; moving targets replan every 2 tiles
  const key = Math.floor(tx / 2) * 1000 + Math.floor(ty / 2);
  if (p.pathKey !== key || !p.path) {
    p.pathKey = key;
    p.path = lineWet(s, p.x, p.y, tx, ty) ? routeAround(s, p.x, p.y, tx, ty, canBoat(kp(s, p))) : [];
  }
  let gx = tx, gy = ty;
  if (p.path.length) {
    gx = p.path[0].x;
    gy = p.path[0].y;
  }
  const dx = gx - p.x, dy = gy - p.y;
  const d = Math.hypot(dx, dy);
  const v = speedOf(s, p) * STRIDE;
  if (d <= v) {
    p.x = gx;
    p.y = gy;
    if (p.path.length) {
      p.path.shift();
      return false;
    }
    p.path = null;
    return true;
  }
  let ux = dx / d, uy = dy / d;
  const w = wearOf(s), here = idx(Math.floor(p.x), Math.floor(p.y));
  if (p.steerI === here && p.steerK === key) {
    // same tile, same goal: keep the way chosen on entering it
    if (p.steer) {
      const a = Math.atan2(uy, ux) + p.steer;
      ux = Math.cos(a);
      uy = Math.sin(a);
    }
  } else if (!p.path.length && d > 2.5 && s.tiles[here] !== T.WATER) {
    p.steerI = here;
    p.steerK = key;
    p.steer = 0;
    // look a little ahead: straight on, and a bit to either side. A track that runs roughly the
    // right way pulls the walker onto it, as long as it doesn't take them far off course.
    const a0 = Math.atan2(uy, ux);
    let best = 0, bs = -1;
    for (const off of [0, 0.4, -0.4, 0.8, -0.8]) {
      const r = Math.min(d, off > 0.5 || off < -0.5 ? 1.6 : 2.4);
      const lx = Math.floor(p.x + Math.cos(a0 + off) * r), ly = Math.floor(p.y + Math.sin(a0 + off) * r);
      if (!inMap(lx, ly)) continue;
      const i = idx(lx, ly), t = s.tiles[i];
      if (t === T.WATER) continue;
      const k = w[i];
      const sc = k / (k + 12) - Math.abs(off) * 0.25 - (t === T.TREE ? 0.15 : 0) - (t === T.FIELD ? 0.1 : 0);
      if (sc > bs) {
        bs = sc;
        best = off;
      }
    }
    if (best) {
      p.steer = best * 0.6;
      const a = a0 + best * 0.6;
      ux = Math.cos(a);
      uy = Math.sin(a);
    }
  }
  const nx = p.x + ux * v, ny = p.y + uy * v;
  // trampling: wild ground, grass and scrub take the wear; fields and streets don't keep it
  {
    const t = s.tiles[here];
    if (t !== T.WATER && t !== T.FIELD && w[here] < 120) w[here] += v * (ageYears(s, p) < 5 ? 0.4 : 1);
  }
  // a moving target can pull the straight way over water after the route was planned: plan again
  if (!p.path.length && s.tiles[idx(Math.floor(nx), Math.floor(ny))] === T.WATER && s.tiles[idx(Math.floor(p.x), Math.floor(p.y))] !== T.WATER && !canBoat(kp(s, p))) {
    p.steer = 0; // a sidestep onto a track must never lead into the water: go straight again
    if (p.wetWait > s.tick) return false;
    const way = findPath(s, p.x, p.y, tx, ty, false);
    p.path = way || [];
    if (!way) {
      // no dry way there: wait a while before looking again, and after a few tries give it up
      p.wetWait = s.tick + 20;
      if ((p.wetTries = (p.wetTries || 0) + 1) >= 3) {
        p.wetTries = 0;
        p.wetWait = 0;
        p.task = null;
      }
    } else p.wetTries = 0;
    return false;
  }
  p.x = nx;
  p.y = ny;
  return false;
}

const lvl = (s, id) => (s.upgrades && s.upgrades[id]) || 0;
// Blessings answer the spirit's own people only: their rivals get nothing from them.
const mlvl = (s, c, id) => (isMine(c) ? lvl(s, id) : 0);
// which way a blessing was made to grow (see GIFT_AT in blessings.js), again for the spirit's own people only
const gifted = (s, c, id, gift) => !!s.gifts && s.gifts[id] === gift && isMine(c);
// Each blessing keeps count of what only happened because of it. Nothing here rolls the dice.
function didBless(s, id, n = 1) {
  const b = s.blessed || (s.blessed = {});
  b[id] = (b[id] || 0) + n;
}
// Someone who would have died but for a blessing. It goes into their own story once, and the
// chronicle tells of the first and then of the round numbers.
const SPARED_TOLD = new Set([1, 10, 50, 100, 250, 500, 1000, 2500, 5000, 10000]);
function spared(s, p, id, from) {
  didBless(s, id);
  const a = Math.floor(ageYears(s, p)), n = Math.round(s.blessed.health || 0) + Math.round(s.blessed.mercy || 0);
  s.lastSpared = { name: p.name, age: a, tick: s.tick, id };
  if (!(p.life || []).some((e) => e[1] === 'spared')) lifeAdd(s, p, 'spared', `Lay close to death ${from}, and lived. The people say the spirit would not let ${p.sex === 'f' ? 'her' : 'him'} go.`);
  if (SPARED_TOLD.has(n)) log(s, n === 1 ? `${p.name}, ${a}, lay close to death ${from}, and lived. The people say a spirit watches over them.` : `${p.name}, ${a}, lay close to death ${from}, and lived. That is ${n.toLocaleString('en-US')} times now that death has passed the spirit's people by.`, 'power');
}
// tiles of the spirit's own people's land (the borders the map draws); wild land and others' land are not blessed
function mineLand(s, own = landOwner(s)) {
  const m = new Uint8Array(s.settlements.length + 1);
  for (const st of s.settlements) if (st.pop && isMine(clanOfSt(s, st))) m[st.id] = 1;
  return (i) => m[own[i]] === 1;
}
// the weather as one people feels it: Gentle rains can spare the spirit's own land a drought or a harsh winter
const wxFor = (s, c) => {
  const w = weatherNow(s);
  return w && s.weather.spare && isMine(c) ? '' : w;
};
// ---- wounds that last, and old age ----
// A gored leg, a spear wound or a bad fall took a year or two to mend, and many never mended: the
// lame and the scarred were everywhere. A wound is p.hurt {k: what, until: tick it heals, or -1 for
// life}. Herbs and healers shorten the mending; nothing helps a crippled leg.
function wound(s, p, k, years, forLife) {
  const kx = kp(s, p), heal = fxOf(kx).heal || 1, here = s.people.some((q) => q.job === 'healer' && q.settle === p.settle);
  if (rnd(s) < forLife * (here ? 0.7 : 1)) p.hurt = { k, until: -1 };
  else p.hurt = { k, until: s.tick + Math.round((years * YEAR) / Math.sqrt(heal) / (here ? 1.3 : 1) / (gifted(s, kx, 'fertile', 'herbs') ? 1.5 : 1)) };
  lifeAdd(s, p, 'hurt', `${cap1(k)}${p.hurt.until < 0 ? `, and lame for the rest of ${hisHer(p)} life` : ''}.`);
  return p.hurt.until < 0;
}
const hurtNow = (s, p) => !!p.hurt && (p.hurt.until < 0 || p.hurt.until > s.tick);
// from the middle fifties the body slows; past sixty the old leave the heavy work to the young
const OLD_SLOW = 55, OLD_LIGHT = 60;
// years by which a hale old age puts off the slowing of the body
const spryOf = (s, p) => (s.gifts && gifted(s, kp(s, p), 'health', 'elders') ? 10 : 0);
const HEAVY = new Set(['hunter', 'forester', 'builder', 'miner']);
function bodyMul(s, p) {
  let m = 1;
  if (hurtNow(s, p)) m *= p.hurt.until < 0 ? 1.25 : 1.45;
  const a = ageYears(s, p) - spryOf(s, p);
  if (a > OLD_SLOW) m *= Math.min(1.9, 1 + (a - OLD_SLOW) * 0.03);
  return m;
}
const unfit = (s, p) => hurtNow(s, p) || ageYears(s, p) - spryOf(s, p) >= OLD_LIGHT;
// how long work takes: knowledge, blessings, the settlement's tools, and the worker's own trade and skill
function workMul(s, c, p) {
  const backs = Math.pow(0.92, mlvl(s, c, 'backs'));
  let m = fxOf(c).work * backs;
  if (!p) return m;
  if (backs < 1) didBless(s, 'backs', ((1 / backs - 1) * STRIDE) / (DAY * NIGHT_START)); // in whole days of work
  const st = stOf(s, p);
  if ((st.tools || 0) >= st.pop * 0.5 && st.pop) m *= 0.85; // enough good tools to go round
  const kc = kp(s, p);
  if (kc.techs.bronzetools && !kc.techs.iron && st.bronzeOk === false) m *= 1.15; // no tin: copper tools, not bronze (iron, once known, needs none)
  else if (fxOf(kp(s, p)).work && kp(s, p).techs.knapping && (st.tools || 0) < st.pop * 0.15) m *= 1.15; // making do with bare hands
  if (p.content != null) m *= p.content > 75 ? 0.95 : p.content < 30 ? 1.12 : 1; // content people work with a will
  if (p.sick) m *= 1.6; // the sick drag themselves through the day
  if (p.hurt || ageYears(s, p) > OLD_SLOW) m *= bodyMul(s, p);
  const job = p.job && JOBS[p.job];
  if (job && p.task && job.tasks.includes(p.task.type)) {
    p.xp = (p.xp || 0) + (gifted(s, c, 'backs', 'hands') ? 0.02 : 0.01) * STRIDE;
    m *= 0.8 - Math.min(0.2, p.xp * 0.002); // a specialist, more skilled with every year at it
  }
  return m;
}
const canHunt = (c) => !!(c.techs.spears || c.techs.archery);

// ---------- professions ----------
// Adults take up a trade once the tribe knows it. Each settlement shares out its people by what it needs.
// Once a village lives by its fields (a field or so for every three of its people), nobody makes a
// living picking berries any more: the gatherers of the old days have become farmers, and berrying
// is something done on the side, by the children, the poor and everyone in the hungry months.
const LIVE_BY_FIELDS = +(process.env.LIVE_BY_FIELDS || 0.3); // fields per head at which a village lives by them
// The first farmers dug small garden plots with the hoe and the digging stick, beside their berrying,
// fishing and herding; only with the plough do whole villages live by broad fields, and the year turn
// on the ploughing, the reaping and the beasts
const fieldAge = (c) => !!(c.techs.farming && c.techs.plough);
const livesByFields = (c, st) => fieldAge(c) && !st.nomad && (st.fields || 0) >= Math.max(3, (st.pop || 0) * LIVE_BY_FIELDS);
const commonJob = (c, st) => (livesByFields(c, st) ? 'farmer' : 'gatherer'); // what someone with no other trade does
const JOBS = {
  gatherer: { tasks: ['forage'], ok: (c, st) => !livesByFields(c, st), food: true },
  hunter: { tasks: ['hunt'], ok: (c) => canHunt(c), food: true },
  fisher: { tasks: ['fish'], ok: (c) => !!c.techs.fishing, food: true },
  farmer: { tasks: ['till', 'farm', 'hoe', 'thresh', 'hay'], ok: (c, st) => !!c.techs.farming && !st.nomad, food: true },
  herder: { tasks: ['herd'], ok: (c, st) => !!c.techs.husbandry && !st.nomad, food: true },
  forester: { tasks: ['chop', 'plant'], ok: () => true },
  builder: { tasks: ['haul', 'build', 'mend'], ok: (c, st) => !!c.techs.shelter && !st.nomad },
  toolmaker: { tasks: ['craft', 'smelt'], ok: (c) => !!c.techs.knapping },
  healer: { tasks: ['heal', 'nurse'], ok: (c) => !!c.techs.herbalism },
  tailor: { tasks: ['sew'], ok: (c) => !!c.techs.hides },
  potter: { tasks: ['pot'], ok: (c, st) => !!c.techs.pottery && !st.nomad },
  miner: { tasks: ['mine', 'smelt'], ok: (c, st) => !!c.techs.mining && !st.nomad },
  trader: { tasks: ['trade'], ok: (c, st) => !!c.techs.barter && !st.nomad },
  priest: { tasks: ['pray'], ok: (c, st) => !!c.techs.burial && !st.nomad },
};
// what each trade uses and what it makes (shown in the side panel)
const JOB_IO = {
  gatherer: '→ food', hunter: '→ food, hides', fisher: '→ food', farmer: 'tools → food', herder: '→ milk, meat, wool',
  forester: '→ wood', builder: 'wood → homes', toolmaker: 'ore + charcoal → metal; metal + wood → tools, arms', healer: '→ health',
  tailor: 'yarn or hides → clothes', potter: 'wood → pots', miner: '→ ore, metal', trader: 'surplus here → shortage there', priest: '→ belief, festivals',
};
function jobName(job, c) {
  if (job === 'toolmaker') return c.techs.iron ? 'Smith' : c.techs.copper ? 'Coppersmith' : c.techs.woodworking ? 'Toolmaker' : 'Flint knapper';
  if (job === 'forester') return c.techs.woodworking ? 'Forester' : 'Woodcutter';
  if (job === 'healer') return c.techs.physicians ? 'Physician' : 'Healer';
  if (job === 'tailor') return c.techs.weaving ? 'Weaver' : 'Tailor';
  if (job === 'potter') return 'Potter';
  if (job === 'miner') return 'Miner';
  if (job === 'trader') return c.techs.coinage ? 'Merchant' : c.techs.wheel ? 'Carter' : 'Trader';
  if (job === 'priest') return c.techs.temples ? 'Priest' : 'Shaman';
  return { gatherer: 'Gatherer', hunter: 'Hunter', fisher: 'Fisher', farmer: 'Farmer', herder: 'Herder', builder: 'Builder' }[job];
}
// ---- who does what ----
// Nearly every people split its work by sex, and children and the old had work of their own. Men
// hunted, mined, felled timber, built, worked metal and went away to trade; women gathered, kept
// the hearth, potted, spun and wove, and were the midwives and herb healers. Some of it moved with
// new ways: hoe gardens were women's work, but the plough and its oxen took men into the fields; the
// potter's wheel, the physician's learning, the temple priesthood and the guild loom became men's.
// Each number is the share of a trade's people who were men. Anyone may still take up any trade
// when no one else will, but people lean to what their own sex does.
function menShare(j, c) {
  switch (j) {
    case 'hunter': return 0.95;
    case 'miner': return 0.97;
    case 'toolmaker': return 0.96;
    case 'builder': return 0.9;
    case 'forester': return 0.88;
    case 'trader': return 0.85;
    case 'fisher': return 0.8;
    case 'herder': return 0.6;
    case 'priest': return c.techs.temples ? 0.85 : 0.6;
    case 'farmer': return c.techs.plough ? 0.65 : 0.35;
    case 'healer': return c.techs.physicians ? 0.6 : 0.2;
    case 'potter': return c.techs.wheel ? 0.75 : 0.2;
    case 'tailor': return c.techs.guilds ? 0.55 : 0.15;
    case 'gatherer': return 0.15;
  }
  return 0.5;
}
// how well a trade suits a person: 1 for their own sex's work, down to 0.15 for the other's
const fitOf = (j, p, c) => {
  const m = menShare(j, c);
  return Math.min(1, 0.1 + 1.8 * (p.sex === 'm' ? m : 1 - m));
};
// a woman with a baby at the breast or near her time stays close to home
const tiedHome = (s, p) => p.sex === 'f' && (p.nursingUntil > s.tick || (p.pregnantUntil > 0 && p.pregnantUntil - s.tick < YEAR * 0.3));
// a boy learns his father's trade from thirteen, a girl her mother's (not the priesthood or the road)
const PRENTICE = new Set(['gatherer', 'hunter', 'fisher', 'farmer', 'herder', 'forester', 'builder', 'toolmaker', 'tailor', 'potter', 'miner', 'healer']);
function prenticeOf(s, p) {
  let par = byId(s, p.sex === 'm' ? p.father : p.mother);
  if (!par && p.foster) {
    const f = byId(s, p.foster);
    if (f && f.sex === p.sex) par = f; // an orphan learns the trade of the kin who raise them
  }
  return par && par.job && par.settle === p.settle && PRENTICE.has(par.job) ? par.job : null;
}
const JOB_CODE = { gatherer: 1, hunter: 2, fisher: 3, farmer: 4, herder: 5, forester: 6, builder: 7, toolmaker: 8, healer: 9, tailor: 10, potter: 11, miner: 12, trader: 13, priest: 14 };
const nearWaterSt = (s, st) => nearWater(s, Math.floor(st.x), Math.floor(st.y), 12);

// how many of each trade a settlement wants today
function jobTargets(s, st, adults) {
  const c = clanOfSt(s, st);
  const n = adults.length;
  const want = {};
  const can = (j) => JOBS[j].ok(c, st);
  const homesNeeded = st.homeless > 0 || s.buildings.some((b) => !b.built && !b.slow && b.settle === st.id);
  if (can('builder')) want.builder = homesNeeded ? Math.max(1, n * 0.15) : n * 0.05;
  // streets and roads still to lay take a road gang
  const works = worksLeft(s, st);
  if (can('builder') && works) want.builder += Math.min(4, 1 + works / 40);
  if (can('builder') && s.buildings.some((b) => b.slow && !b.built && b.settle === st.id)) want.builder += 2; // masons for a great work
  // firewood is burned every night, so woodcutters keep pace with the hearths
  want.forester = st.wood < Math.max(20, st.pop * 2) + (st.smelt || 0) * 2 ? n * 0.16 : n * 0.07;
  // with the storerooms overflowing, a trade takes no one on until stocks come down
  if (can('tailor')) want.tailor = (st.clothes || 0) < st.pop ? Math.max(1, n * 0.07) : glutted(st, 'clothes') ? 0 : n * 0.02;
  if (can('potter')) want.potter = (st.pots || 0) < st.pop * 0.5 ? Math.max(1, n * 0.05) : glutted(st, 'pots') ? 0 : n * 0.02;
  const lode = st.lodes || {}, digs = (lode.copper && c.techs.copper) || (lode.iron && c.techs.iron), tins = lode.tin && c.techs.bronze;
  if (can('miner') && c.techs.copper && digs) want.miner = (st.ore || 0) < st.pop * 0.3 ? Math.max(1, n * 0.05) : glutted(st, 'ore') ? 0 : n * 0.02;
  if (can('miner') && tins) want.miner = (want.miner || 0) + ((st.tin || 0) < Math.max(4, st.pop * 0.3) ? Math.max(1, n * 0.03) : glutted(st, 'tin') ? 0 : n * 0.01);
  if (can('miner') && c.techs.masonry && (st.stone || 0) < (st.stoneWant || 0)) want.miner = (want.miner || 0) + Math.min(3, 1 + (st.stoneWant || 0) / 40);
  if (can('toolmaker')) want.toolmaker = glutted(st, 'tools') ? 0 : Math.max(n >= 4 ? 1 : 0, (st.tools || 0) < st.pop * 0.6 ? n * 0.08 : n * 0.03);
  if (can('healer')) want.healer = st.pop >= 8 ? 1 + Math.floor(st.pop / 30) : 0;
  if (can('herder')) want.herder = Math.max(1, (st.herd || 0) / HERD_PER);
  if (can('priest') && st.pop >= 15 && (hasCivic(s, st, 'shrine') || hasCivic(s, st, 'temple'))) want.priest = 1 + Math.floor(st.pop / 60) + (st.monk ? 2 : 0);
  if (can('trader') && st.orders && st.orders.length) want.trader = Math.min(4, 1 + st.orders.length / 4 + st.pop / 50);
  // when the stores run low, craftsmen put down their tools and go to the fields
  if (st.food < keepOf(st, 'food') * 0.5) for (const j of Object.keys(want)) if (j !== 'healer') want[j] *= 0.4;
  let rest = n - Object.values(want).reduce((a, b) => a + b, 0);
  // the rest feed everyone, split by what this place offers
  const fw = {
    gatherer: livesByFields(c, st) ? 0 : c.techs.farming && !st.nomad ? 0.4 : 1.2,
    hunter: can('hunter') ? 0.8 : 0,
    fisher: can('fisher') && nearWaterSt(s, st) ? 1 : 0,
    farmer: can('farmer') ? 2.4 : 0,
  };
  const tot = Object.values(fw).reduce((a, b) => a + b, 0);
  for (const [j, w] of Object.entries(fw)) if (w > 0) want[j] = (want[j] || 0) + (Math.max(0, rest) * w) / tot;
  return want;
}
function assignJobs(s) {
  // what each person earned yesterday, smoothed over a few days, and what each trade pays group-wide
  const wide = new Map();
  for (const p of s.people) {
    p.income = +((p.income || 0) * 0.7 + (p.incToday || 0) * 0.3).toFixed(2);
    p.incToday = 0;
    if (!p.job || ageYears(s, p) < 16) continue;
    const st = s.settlements[p.settle - 1];
    if (!st) continue;
    const k = st.clan + '|' + p.job, e = wide.get(k) || [0, 0];
    e[0] += p.income;
    e[1]++;
    wide.set(k, e);
  }
  for (const c of s.clans) c.payWide = {};
  for (const [k, [sum, n]] of wide) {
    const [cl, j] = k.split('|');
    const c = s.clans[cl - 1];
    if (c) c.payWide[j] = sum / n;
  }
  // a world from before professions takes them up quietly; after that each new trade is news
  const fresh = new Set(s.clans.filter((c) => !c.firstJob).map((c) => c.id));
  for (const st of s.settlements) {
    if (!st.pop) continue;
    const c = clanOfSt(s, st);
    const adults = s.people.filter((p) => p.settle === st.id && ageYears(s, p) >= 16 && !p.outlaw);
    if (!adults.length) continue;
    for (const p of adults) if (p.job && (!JOBS[p.job].ok(c, st) || (HEAVY.has(p.job) && unfit(s, p)))) p.job = null;
    const quiet = fresh.has(c.id);
    c.firstJob = c.firstJob || {};
    const want = jobTargets(s, st, adults);
    const have = {};
    for (const p of adults) if (p.job) have[p.job] = (have[p.job] || 0) + 1;
    // the trade most wanted (for a given person: weighed by how well it suits them)
    const short = (p) => {
      let best = null, sc = 0;
      for (const [j, w] of Object.entries(want)) {
        const g = w - (have[j] || 0);
        if (g <= 0.5) continue;
        const v = g * (p ? fitOf(j, p, c) * (HEAVY.has(j) && unfit(s, p) ? 0.05 : 1) : 1);
        if (v > sc) {
          sc = v;
          best = j;
        }
      }
      return best;
    };
    const give = (p, j) => {
      if (p.job) have[p.job]--;
      p.job = j;
      p.xp = (p.came && p.came.skill) || 0; // a skilled stranger takes up the trade they already know
      if (p.xp) delete p.came.skill;
      have[j] = (have[j] || 0) + 1;
      if (!c.firstJob[j]) {
        c.firstJob[j] = true;
        if (j !== 'gatherer' && !quiet) log(s, `${p.name} became the ${c.name}'s first ${jobName(j, c).toLowerCase()}.`, 'work');
      }
    };
    if (marketOf(s, st)) {
      marketJobs(s, st, c, adults, want, have, give);
      continue;
    }
    // newcomers to adulthood: a parent's trade if it is wanted, otherwise whatever is most needed
    for (const p of adults) {
      if (p.job) continue;
      const par = byId(s, p.sex === 'm' ? p.father : p.mother) || byId(s, p.father) || byId(s, p.mother);
      const j = par && par.job && (want[par.job] || 0) > (have[par.job] || 0) && fitOf(par.job, p, c) >= 0.5 ? par.job : short(p) || (p.sex === 'm' && JOBS.hunter.ok(c, st) ? 'hunter' : commonJob(c, st));
      give(p, j);
    }
    // a few people a day change trade, the least practised first
    let moves = Math.max(1, Math.round(adults.length * 0.08));
    while (moves-- > 0) {
      const j = short();
      if (!j) break;
      const spare = adults.filter((p) => p.job && p.job !== j && (have[p.job] || 0) > (want[p.job] || 0) + 0.5).sort((a, b) => fitOf(j, b, c) - fitOf(j, a, c) || (a.xp || 0) - (b.xp || 0))[0];
      if (!spare) break;
      give(spare, j);
    }
    // someone doing the other sex's work trades places with one who would rather do it
    let swaps = 2;
    for (const p of adults) {
      if (swaps <= 0) break;
      if (!p.job || fitOf(p.job, p, c) >= 0.5) continue;
      const q = adults.find((q) => q.job && q.job !== p.job && q.sex !== p.sex && fitOf(q.job, q, c) < fitOf(p.job, q, c) && fitOf(q.job, p, c) > fitOf(p.job, p, c));
      if (!q) continue;
      const a = p.job, b = q.job;
      give(p, b);
      give(q, a);
      swaps--;
    }
  }
}

// ---- in a market, people follow the pay ----
// Each trade's pay is what its people have earned over the last few days. Young people take up a
// parent's trade unless something else pays far better; each day a few of the worst paid move to the
// best paid trade they can enter. Skilled crafts take apprentices only as fast as their masters can
// teach (one a day for every three), so they stay scarce and earn more. A few needs are not left to pay: everyone turns to the
// fields when the stores run low, a place with people to house always has a builder, and the number
// of priests and healers is set by the shrines and the sick.
const CRAFT = new Set(['toolmaker', 'tailor', 'potter', 'healer', 'miner']);
const GLUT_TRADES = new Set(['tailor', 'potter', 'toolmaker']); // trades that give up workers when their goods lie unsold
const GLUT_LEAVE = +(process.env.GLUT_LEAVE || 0.03); // the share of a place's grown people who may leave a crowded trade in a day
const TRADE_ROOM = +(process.env.TRADE_ROOM || 2); // a trade holds up to this many times the hands its work wants (pay sorts out the rest)
const tradeRoom = (want, j) => Math.max(1, Math.ceil((want[j] || 0) * TRADE_ROOM));
const GOOD_OF = { gatherer: 'food', hunter: 'food', fisher: 'food', farmer: 'food', herder: 'food', forester: 'wood', toolmaker: 'tools', tailor: 'clothes', potter: 'pots', miner: 'ore' };
function payOf(s, st, c, adults) {
  const sum = {}, n = {};
  for (const p of adults) if (p.job) {
    sum[p.job] = (sum[p.job] || 0) + (p.income || 0);
    n[p.job] = (n[p.job] || 0) + 1;
  }
  // a trade with few or no people here is judged by what it pays in the group's other places
  const wide = c.payWide || {};
  const all = Object.keys(sum).map((j) => sum[j] / n[j]).sort((a, b) => a - b);
  const mid = all.length ? all[Math.floor(all.length / 2)] : 1;
  const pay = {};
  for (const j of Object.keys(JOBS)) {
    if (!JOBS[j].ok(c, st)) continue;
    const here = n[j] || 0, w = wide[j];
    if (here >= 3 || (here && w == null)) pay[j] = sum[j] / here;
    else if (w != null) pay[j] = ((here ? sum[j] : 0) + w) / (here + 1); // the group-wide pay counts as one more voice
    else {
      // nobody does it anywhere: judge by how dear its goods are here
      const g = GOOD_OF[j];
      pay[j] = g ? mid * Math.min(2, priceOf(st, g) / BASE_PRICE[g]) : mid * 0.6;
    }
  }
  return pay;
}
function marketJobs(s, st, c, adults, want, have, give) {
  const pay = payOf(s, st, c, adults);
  const open = (j) => pay[j] != null;
  // places in the trades that are not set by pay
  const cap = { priest: Math.ceil(want.priest || 0), healer: Math.ceil(want.healer || 0), trader: Math.ceil((want.trader || 0) * 1.5), builder: Math.max(1, Math.ceil(want.builder || 0)) };
  // where goods are swapped in kind, a craft is part-time work: a village keeps one of each for every ten grown people
  if (econStage(c) === 1) for (const j of ['toolmaker', 'tailor', 'potter', 'miner']) cap[j] = Math.max(1, Math.ceil(adults.length / 10));
  const room = (j) => cap[j] == null || (have[j] || 0) < cap[j];
  // a craft takes on one apprentice a day for every three masters (at least one)
  const taken = {};
  // a guild keeps its numbers down: one apprentice for every six masters, and none from outside while there are fewer
  const per = st.guild ? 6 : 3;
  const canEnter = (j) => open(j) && room(j) && (!CRAFT.has(j) || (taken[j] || 0) < (st.guild && GUILD_GOODS.has(GOOD_OF[j]) ? Math.max((have[j] || 0) < 2 ? 1 : 0, Math.floor((have[j] || 0) / per)) : Math.max(1, Math.floor((have[j] || 0) / per))));
  // the best paid trade a person can enter, weighed by how well it suits them
  const val = (j, p) => (pay[j] || 0) * (p ? fitOf(j, p, c) : 1);
  const best = (except, p) => {
    let b = null;
    for (const j of Object.keys(pay)) if (j !== except && canEnter(j) && (!b || val(j, p) > val(b, p))) b = j;
    return b;
  };
  const enter = (p, j) => {
    taken[j] = (taken[j] || 0) + 1;
    give(p, j);
  };
  // newcomers: a parent's trade unless another pays far better
  for (const p of adults) {
    if (p.job) continue;
    const par = byId(s, p.sex === 'm' ? p.father : p.mother) || byId(s, p.father) || byId(s, p.mother);
    const b = best(null, p) || commonJob(c, st);
    const pj = par && par.job && open(par.job) && room(par.job) && !(GLUT_TRADES.has(par.job) && (have[par.job] || 0) >= tradeRoom(want, par.job)) ? par.job : null;
    enter(p, pj && val(pj, p) >= val(b, p) * 0.75 ? pj : b);
  }
  // the stores are running low: people leave other work for the fields
  const foodJobs = ['farmer', 'gatherer', 'fisher', 'hunter', 'herder'].filter(open);
  if (st.food < keepOf(st, 'food') * 0.4 && foodJobs.length) {
    const fj = foodJobs.filter((j) => j !== 'herder');
    const off = adults.filter((p) => p.job && !JOBS[p.job].food && p.job !== 'healer').sort((a, b) => (a.income || 0) - (b.income || 0));
    for (const p of off.slice(0, Math.ceil(adults.length * 0.12))) enter(p, fj.sort((a, b) => val(b, p) - val(a, p))[0] || foodJobs[0]);
  }
  // a place with people to house always has a builder
  if (open('builder') && !(have.builder > 0) && (st.homeless > 0 || s.buildings.some((b) => !b.built && !b.slow && b.settle === st.id))) {
    const p = adults.filter((q) => q.job !== 'healer' && q.job !== 'priest').sort((a, b) => fitOf('builder', b, c) - fitOf('builder', a, c) || (a.income || 0) - (b.income || 0))[0];
    if (p) enter(p, 'builder');
  }
  // and every village has someone who knows the herbs, paid well or not: beside her other work, as it always was
  if (open('healer') && cap.healer > 0 && !(have.healer > 0)) {
    const p = adults.filter((q) => q.job !== 'builder' && q.job !== 'priest' && !q.unfree).sort((a, b) => fitOf('healer', b, c) - fitOf('healer', a, c) || (a.income || 0) - (b.income || 0) || a.id - b.id)[0];
    if (p) enter(p, 'healer');
  }
  // priests and healers beyond what the shrines and the sick need go back to other work
  for (const j of ['priest', 'healer', 'trader', 'builder', 'toolmaker', 'tailor', 'potter', 'miner']) {
    if (cap[j] == null) continue;
    while ((have[j] || 0) > (cap[j] || 0) + 0.5) {
      const p = adults.filter((q) => q.job === j).sort((a, b) => (a.xp || 0) - (b.xp || 0))[0];
      const b = p && best(j, p);
      if (!p || !b) break;
      enter(p, b);
    }
  }
  // a village needs only so many weavers, potters and smiths: more than its people buy from, and the
  // trade has too little work to go round. Each day a few of the least practised give it up for the
  // best paid work that is not as crowded (most often the fields)
  const over = (j) => (have[j] || 0) - tradeRoom(want, j);
  const glut = (j) => GLUT_TRADES.has(j) && over(j) > 0;
  for (const j of GLUT_TRADES) {
    if (!glut(j)) continue;
    let n = Math.min(Math.ceil(over(j)), Math.max(1, Math.round(adults.length * GLUT_LEAVE)));
    while (n-- > 0) {
      const p = adults.filter((q) => q.job === j).sort((a, b) => (a.xp || 0) - (b.xp || 0))[0];
      if (!p) break;
      let b = null;
      for (const k of Object.keys(pay)) if (k !== j && canEnter(k) && !(GLUT_TRADES.has(k) && over(k) >= 0) && (!b || val(k, p) > val(b, p))) b = k;
      if (!b) break;
      enter(p, b);
    }
  }
  // each day a few of the worst paid move to the best paid trade they can enter
  let moves = Math.max(1, Math.round(adults.length * 0.06));
  const poorest = adults.filter((p) => p.job).sort((a, b) => (a.income || 0) - (b.income || 0));
  for (const p of poorest) {
    if (moves <= 0) break;
    if (p.job === 'healer' && (have.healer || 0) <= 1) continue; // the only one here who knows the herbs
    const b = best(p.job, p);
    if (!b) continue;
    // it must pay clearly more than the trade they know (skill counts for something)
    if (val(b, p) < val(p.job, p) * 1.35 + 0.5) continue;
    enter(p, b);
    moves--;
  }
}

// ---------- decisions ----------
const homeAt = (s, p) => {
  const h = homeSpot(s, p);
  return { tx: h.x, ty: h.y };
};
// A spot on dry ground in a ring of radius r (give or take) round (x, y).
function ringSpot(s, x, y, r) {
  for (let k = 0; k < 6; k++) {
    const a = rnd(s) * Math.PI * 2, d = r * (0.75 + rnd(s) * 0.4);
    const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
    if (inMap(Math.floor(px), Math.floor(py)) && s.tiles[idx(Math.floor(px), Math.floor(py))] !== T.WATER) return { x: px, y: py };
  }
  return { x: x + 0.8, y: y + 0.8 };
}
// at someone's door: just outside the house, on the side away from the roof
const doorOf = (s, b) => ({ x: b.x + 0.5 + (rnd(s) - 0.5) * 1.2, y: b.y + 1.15 + rnd(s) * 0.35 });
const builtHome = (s, p) => p.home && s.buildings.find((b) => b.id === p.home && b.built);
// Where someone sits and talks. A band or village has one fire, and folk sit round it in a ring
// that widens with their number. A town is too big for that: most sit at their own door or a
// neighbour's, some stand about the streets, and only a few go to the fire in the square.
function gatherSpot(s, p, st) {
  const R = 1.1 + Math.sqrt(Math.max(1, st.pop)) * 0.22;
  if (st.pop < TOWN_HEARTH) return ringSpot(s, st.x, st.y, R);
  const r = rnd(s);
  if (r < TOWN_FIRE) return ringSpot(s, st.x, st.y, 1.6 + rnd(s) * 0.6);
  const h = builtHome(s, p);
  if (h && r < 0.7) return doorOf(s, h);
  return ringSpot(s, st.x, st.y, 2.5 + rnd(s) * Math.max(1, ringOf(st) - 2.5)); // out in the streets
}
// where someone spends the evening: round the fire in a band or village; in a town at their own
// door, with a few at the fire in the square
function eveningSpot(s, p, st) {
  const h = st.pop >= TOWN_HEARTH && builtHome(s, p);
  if (h && rnd(s) >= TOWN_FIRE) return doorOf(s, h);
  return gatherSpot(s, p, st);
}
// where someone eats: by the fire, or in a town at home
function mealSpot(s, p, st) {
  const h = st.pop >= TOWN_HEARTH && builtHome(s, p);
  if (h) return doorOf(s, h);
  const m = ringSpot(s, st.x, st.y, 1.2 + Math.sqrt(Math.max(1, st.pop)) * 0.15);
  return m;
}

function homeSpot(s, p) {
  const h = p.home && s.buildings.find((b) => b.id === p.home && b.built);
  if (h) return { x: h.x + 0.5 + (rnd(s) - 0.5) * 0.6, y: h.y + 0.5 + (rnd(s) - 0.5) * 0.6 };
  const st = stOf(s, p);
  for (let k = 0; k < 8; k++) {
    const a = rnd(s) * Math.PI * 2, r = 1.2 + rnd(s) * 1.5;
    const x = st.x + Math.cos(a) * r, y = st.y + Math.sin(a) * r;
    if (inMap(Math.floor(x), Math.floor(y)) && s.tiles[idx(Math.floor(x), Math.floor(y))] !== T.WATER) return { x, y };
  }
  return { x: st.x, y: st.y };
}

const foodMiss = new Map();
// (only: 'farm' looks only for fields to sow or reap)
function foodTarget(s, p, only) {
  if (foodMiss.size > 5000) foodMiss.clear();
  const kx = kp(s, p);
  const fb = foodBlocks(s);
  const mine = p.job && JOBS[p.job] ? JOBS[p.job].tasks : [];
  const mul = (type) => (mine.includes(type) ? 0.25 : 1); // a fisher goes fishing even if berries are closer
  // the nearest food, weighed by kind: hunting first (no search needed), then each search only
  // as far out as could still beat the best found so far
  let best = null;
  if (!only && canHunt(kx) && s.deer.length) {
    const range = (kx.techs.archery ? 34 : 20) + fxOf(kx).huntRange;
    let near = null;
    const own = landOwner(s);
    for (const d of s.deer) {
      if (d.hunted || Math.abs(d.x - p.x) > range || Math.abs(d.y - p.y) > range || (reach !== null && regionAt(s, d.x, d.y) !== reach)) continue;
      const lo = own[idx(Math.floor(d.x), Math.floor(d.y))];
      if (lo && s.settlements[lo - 1].clan !== kx.id) continue; // another group's game
      const dd = Math.hypot(d.x - p.x, d.y - p.y);
      if (!near || dd < near.d) near = { deer: d, d: dd };
    }
    // a tiny band cannot afford to lose a hunter to a stag: with only spears they hunt less
    const few = stOf(s, p).pop < 8 && !kx.techs.archery;
    // women hunt little, and not at all with a baby at the breast
    const she = p.sex === 'f' ? (tiedHome(s, p) ? 6 : 2.5) : 1;
    if (near && near.d < range) best = { type: 'hunt', deer: near.deer, d: near.d * (few ? 2 : 0.7) * mul('hunt') * she };
  }
  // a household works its own fields first, and rents others' only when its own need nothing
  const landBy = landByW.get(s);
  if (kx.techs.farming && landBy && landBy.size && (landBy.has(p.id) || landBy.has(p.partner))) {
    for (const o of [p.id, p.partner]) {
      for (const i of (o && landBy.get(o)) || []) {
        if (s.tiles[i] !== T.FIELD || !(s.res[i] >= 100 || s.res[i] === 0) || claimed.has(i)) continue;
        const x = i % W, y = (i / W) | 0, d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
        if (d > 20 || (reach !== null && regionAt(s, x + 0.5, y + 0.5) !== reach)) continue;
        const sc = d * 0.3 * mul('farm');
        if (!best || sc < best.d) best = { type: 'farm', tx: x + 0.5, ty: y + 0.5, i, d: sc };
      }
    }
  }
  // once a village lives by its fields, berrying is a thing for the children, the poor and the
  // hungry months: a fed household walks a good way farther to its own crop than to the bushes,
  // and picks only what grows close at hand
  const st = stOf(s, p);
  const berryW = livesByFields(kx, st) && st.food >= st.pop * 10 && !((p.wealth || 0) < 2 && marketOf(s, st)) ? BERRY_W : 1;
  const searches = only ? [] : [{ type: 'forage', w: berryW, r: berryW > 1 ? BERRY_R : 30, blk: fb.bush, ok: (i) => s.tiles[i] === T.BUSH && s.res[i] > 0 && !claimed.has(i) }];
  if (kx.techs.farming) searches.push({ type: 'farm', w: 0.5, r: 20, blk: fb.field, ok: (i) => s.tiles[i] === T.FIELD && (s.res[i] >= 100 || s.res[i] === 0) && !claimed.has(i) });
  // a shore where the water in front still has fish
  if (kx.techs.fishing && !only) searches.push({ type: 'fish', w: 0.9, r: 30, blk: fb.shore, ok: (i) => fb.fishy[i] === 1 && !claimed.has(i) });
  for (const q of searches) q.w *= mul(q.type);
  searches.sort((a, b) => a.w - b.w);
  const from = (Math.floor(p.y) >> 2) * 100 + (Math.floor(p.x) >> 2);
  for (const q of searches) {
    const r = best ? Math.min(q.r, Math.ceil(best.d / q.w) + 1) : q.r;
    if (r < 0) continue;
    // nothing of this kind was found from round here a moment ago: don't search again yet
    const fk = `${q.type}|${from}|${r}|${reach}|${kx.id}`;
    if (foodMiss.get(fk) > s.tick) continue;
    blocks = q.blk;
    const t = nearestTile(s, p.x, p.y, q.ok, r);
    blocks = null;
    if (!t) {
      foodMiss.set(fk, s.tick + 20);
      continue;
    }
    const d = Math.hypot(t.x - p.x, t.y - p.y) * q.w;
    if (!best || d < best.d) best = { type: q.type, tx: t.x + 0.5, ty: t.y + 0.5, i: t.i, d };
  }
  return best;
}

const GOODS = ['food', 'wood', 'tools', 'hides', 'clothes', 'pots', 'ore', 'stone', 'tin', 'salt', 'amber', 'dye', 'horses'];
function goodsOf(s, c) {
  const g = {};
  for (const k of GOODS) g[k] = 0;
  for (const st of s.settlements) if (st.clan === c.id && st.pop) for (const k of GOODS) g[k] += st[k] || 0;
  return g;
}

// ---------- nature ----------
// Wild game lives across the land in herds that grow back slowly. Each 8x8 block of land has a
// number of animals that its woods and meadows can carry; people nearby frighten them off, and
// every kill takes one away. Hunted-out land is empty until animals wander back from wilder
// country around it.
let CH = Math.ceil(H / CHB);
function habitatOf(s, b) {
  const bx = (b % CW) * CHB, by = Math.floor(b / CW) * CHB;
  let k = 0, n = 0;
  for (let y = by; y < Math.min(H, by + CHB); y++)
    for (let x = bx; x < Math.min(W, bx + CHB); x++) {
      const t = s.tiles[y * W + x];
      n++;
      k += t === T.TREE ? 1 : t === T.GRASS ? 0.6 : t === T.BUSH ? 0.4 : 0;
    }
  return n ? (10 * k) / n : 0;
}
// every block's habitat, worked out once a day
const habCache = new WeakMap();
function habitats(s) {
  const day = dayOf(s);
  let c = habCache.get(s);
  if (c && c.day === day) return c.h;
  const h = new Float32Array(CW * CH);
  for (let b = 0; b < h.length; b++) h[b] = habitatOf(s, b);
  habCache.set(s, { day, h });
  return h;
}
function gameOf(s) {
  if (!s.game || s.game.length !== CW * CH) {
    s.game = [];
    for (let b = 0; b < CW * CH; b++) s.game.push(+habitatOf(s, b).toFixed(2));
  }
  return s.game;
}
const blockOf = (x, y) => (Math.floor(y) >> 3) * CW + (Math.floor(x) >> 3);
function gameDay(s) {
  const g = gameOf(s);
  // how much people disturb each block: settlements frighten game off the land around them
  const fear = new Float32Array(CW * CH);
  // Quiet woods: the game round the spirit's own places breeds faster and is less easily frightened off
  const quiet = !!s.gifts && s.gifts.game === 'woods', calm = quiet ? new Uint8Array(CW * CH) : null;
  for (const st of s.settlements) {
    if (!st.pop) continue;
    const r = 6 + Math.sqrt(st.pop) * 2;
    for (let by = Math.max(0, Math.floor((st.y - r) / CHB)); by <= Math.min(CH - 1, Math.floor((st.y + r) / CHB)); by++)
      for (let bx = Math.max(0, Math.floor((st.x - r) / CHB)); bx <= Math.min(CW - 1, Math.floor((st.x + r) / CHB)); bx++) {
        const d = Math.hypot(bx * CHB + 4 - st.x, by * CHB + 4 - st.y);
        if (d < r) fear[by * CW + bx] += (1 - d / r) * Math.min(1, st.pop / 25) * (quiet && isMine(clanOfSt(s, st)) ? 0.6 : 1);
      }
    if (quiet && isMine(clanOfSt(s, st)))
      for (let b = 0; b < calm.length; b++) if (Math.hypot((b % CW) * CHB + 4 - st.x, Math.floor(b / CW) * CHB + 4 - st.y) < 24) calm[b] = 1;
  }
  const winter = seasonOf(s) === 3;
  const hab = habitats(s);
  const next = g.slice();
  for (let b = 0; b < g.length; b++) {
    const K = hab[b] * Math.max(0.05, 1 - fear[b]);
    const bx = b % CW, by = Math.floor(b / CW);
    let nb = 0, nn = 0;
    for (const [dx, dy] of NB4) {
      const x = bx + dx, y = by + dy;
      if (x < 0 || y < 0 || x >= CW || y >= CH) continue;
      nb += g[y * CW + x];
      nn++;
    }
    let v = g[b];
    if (!winter) v += (quiet && calm[b] ? 0.24 : 0.12) * v * (1 - v / Math.max(0.01, K)); // births in spring and summer
    if (v > K) v -= (v - K) * 0.3; // frightened or starving animals leave
    v += 0.06 * ((nb / Math.max(1, nn)) - v) * (K > 0.5 ? 1 : 0.2); // they wander in from wilder land
    next[b] = +Math.max(0, v).toFixed(2);
  }
  s.game = next;
  // the chronicle notes when a place's hunters find the land emptied, and when the herds come back
  for (const st of s.settlements) {
    if (!st.pop || st.nomad || !canHunt(clanOfSt(s, st))) continue;
    let have = 0, could = 0;
    for (let by = Math.max(0, Math.floor((st.y - 24) / CHB)); by <= Math.min(CH - 1, Math.floor((st.y + 24) / CHB)); by++)
      for (let bx = Math.max(0, Math.floor((st.x - 24) / CHB)); bx <= Math.min(CW - 1, Math.floor((st.x + 24) / CHB)); bx++) {
        have += next[by * CW + bx];
        could += hab[by * CW + bx];
      }
    if (could < 20) continue;
    const share = have / could;
    st.gameShare = +share.toFixed(2);
    if (!st.gameLow && share < 0.15) {
      st.gameLow = true;
      log(s, `The deer have been hunted out around ${st.name}. Its hunters must go far and often come home empty-handed.`, 'hurt');
    } else if (st.gameLow && share > 0.4) {
      st.gameLow = false;
      log(s, `Deer have come back to the woods around ${st.name}.`, 'info');
    }
  }
}

// Soil that is ploughed and left bare washes and blows away. It goes fastest on slopes and where
// no trees are left to hold it, and ploughs loosen it more. Lost soil comes back only over
// generations under forest. s.erode is how much of a tile's soil is gone (0-100).
function erodeOf(s) {
  if (!s.erode || s.erode.length !== W * H) s.erode = new Array(W * H).fill(0);
  return s.erode;
}
const slopeOf = (s, x, y) => Math.max(0, Math.min(1, fbm(x * 0.09, y * 0.09, s.seed + 77) * 2 - 0.5)); // rolling hills
function treeCover(s, x, y) {
  let t = 0, n = 0;
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++) {
      if (!inMap(x + dx, y + dy)) continue;
      n++;
      if (s.tiles[idx(x + dx, y + dy)] === T.TREE) t++;
    }
  return n ? t / n : 0;
}
function erodeField(s, c, i) {
  const e = erodeOf(s), x = i % W, y = Math.floor(i / W);
  const roots = Math.pow(0.8, mlvl(s, c, 'roots'));
  const loss = 1.2 * (0.25 + slopeOf(s, x, y)) * (1 - Math.min(1, treeCover(s, x, y) * 3)) * (c.techs.plough ? 1.5 : 1) * roots;
  if (roots < 1) didBless(s, 'roots', (loss / roots - loss) / 100);
  e[i] = Math.min(100, +(e[i] + loss).toFixed(1));
}
// ---- salt and flood ----
// Water led onto the fields soaks in and dries off, leaving its salts behind. Where the land is flat
// and the water stands near the surface it cannot drain away, so every irrigated harvest leaves a
// little more salt; on sloping ground and fields far from the water (which the ditches cannot reach)
// little or none builds up. Salty fields bear less; once the salt is bad, farmers sow barley instead
// of wheat because it bears salt better, and fields that turn white are given up. Salt washes out
// only slowly, over generations of lying fallow, or with the floods.
// Floods: where the woods on the hills around a place have been cut, the rain runs straight off the
// bare slopes, so the rivers rise more often and higher, washing out crops and sweeping away houses
// by the water. Floodwater also leaves fresh silt on the fields and washes salt out of them.
const SALT_GAIN = 1.5, SALT_QUIT = 55, SALT_TILL = 25, SALT_SEEN = 15;
function saltOf(s) {
  if (!s.salt || s.salt.length !== W * H) s.salt = new Array(W * H).fill(0);
  return s.salt;
}
const saltAt = (s, i) => (s.salt ? s.salt[i] || 0 : 0);
// what a field still bears for its salt: barley bears it better than wheat
const saltYield = (s, st, i) => Math.max(0.1, 1 - (saltAt(s, i) / 100) * (st && st.barley ? 0.6 : 1));
function waterNear(s, x, y, r) {
  let best = Infinity;
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const tx = x + dx, ty = y + dy;
      if (inMap(tx, ty) && s.tiles[idx(tx, ty)] === T.WATER) best = Math.min(best, Math.hypot(dx, dy));
    }
  return best;
}
function saltField(s, c, i) {
  if (!c.techs.irrigation) return;
  const x = i % W, y = Math.floor(i / W), d = waterNear(s, x, y, 8);
  if (d > 8) return; // too far for the ditches: rain-fed
  const drain = Math.max(0.15, 1.2 - slopeOf(s, x, y) * 1.2) * (d <= 3 ? 1.3 : 1);
  const a = saltOf(s);
  a[i] = Math.min(100, +(a[i] + SALT_GAIN * drain).toFixed(1));
}
// the woods that stood on the land before anyone cut them (from the seed, like the soil)
const woodsW = new WeakMap();
function wildWoods(s) {
  let w = woodsW.get(s);
  if (w) return w;
  w = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const edge = Math.min(x, y, W - 1 - x, H - 1 - y);
      const wet = fbm(x * 0.06, y * 0.06, s.seed + 11) + (edge < 6 ? (6 - edge) * 0.08 : 0);
      if (wet <= 0.63 && fbm(x * 0.09, y * 0.09, s.seed + 23) > 0.56) w[idx(x, y)] = 1;
    }
  woodsW.set(s, w);
  return w;
}
// how much of the woods that once stood around a place are still there (1 where there were few)
function woodsLeft(s, x, y, r = 16) {
  const w = wildWoods(s);
  let was = 0, now = 0;
  x = Math.round(x);
  y = Math.round(y);
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const tx = x + dx, ty = y + dy;
      if (!inMap(tx, ty) || dx * dx + dy * dy > r * r) continue;
      const i = idx(tx, ty);
      if (!w[i]) continue;
      was++;
      if (s.tiles[i] === T.TREE) now++;
    }
  return was >= 20 ? now / was : 1;
}
function springFloods(s) {
  const wetYear = rnd(s) < 0.25 * climateFx(s, 'flood'); // a wet spring swells every river at once
  // and the low pastures stay sodden all summer; now and then (a warm wet summer, the snails thick in the grass) the rot comes after
  if (wetYear) {
    s.wetAt = s.tick;
    s.rotYear = hash(s.tick, 7, 4133 + (s.seed | 0)) < ROT_YEAR;
  }
  const plain = [];
  let plainLost = 0, any = false;
  const owner = landOwner(s), f = fertOf(s);
  for (const st of s.settlements) {
    if (!st.pop || st.nomad || waterNear(s, Math.round(st.x), Math.round(st.y), 8) > 8) continue;
    const bare = 1 - woodsLeft(s, st.x, st.y);
    if (rnd(s) > (wetYear ? 0.3 + 0.3 * bare : 0.03 + 0.12 * bare)) continue;
    any = true;
    const c = clanOfSt(s, st);
    const severe = wetYear && bare >= 0.35 && rnd(s) < 0.3 * bare; // a flood of a lifetime
    const reach = 2 + (bare >= 0.35 ? 1 : 0) + (bare >= 0.7 ? 1 : 0);
    let lost = 0;
    const R = 26, x0 = Math.round(st.x), y0 = Math.round(st.y);
    for (let dy = -R; dy <= R; dy++)
      for (let dx = -R; dx <= R; dx++) {
        const x = x0 + dx, y = y0 + dy;
        if (!inMap(x, y)) continue;
        const i = idx(x, y);
        if (s.tiles[i] !== T.FIELD || owner[i] !== st.id || waterNear(s, x, y, reach) > reach) continue;
        // the water leaves fresh silt and carries salt away
        f[i] = Math.min(100, f[i] + 8);
        if (s.salt && s.salt[i]) s.salt[i] = Math.max(0, +(s.salt[i] - 12).toFixed(1));
        if (s.res[i] <= 1) continue;
        // ditches carry some of it off, though not a great flood
        if (c.techs.irrigation && rnd(s) < (severe ? 0.3 : 0.6)) continue;
        s.res[i] = 1;
        s.dirty.push(i);
        lost++;
      }
    st.floods = (st.floods || 0) + 1;
    const gone = floodBridges(s, st, severe);
    if (gone) log(s, `The flood at ${st.name} carried away ${gone > 1 ? `${gone} timber bridges` : 'a timber bridge'}.`, 'weather');
    if (!severe) {
      if (lost || st.fields > 0) plain.push(st.name); // nobody remarks on a river rising where nothing is sown
      plainLost += lost;
      continue;
    }
    // a great flood: houses by the water are swept away, and someone may drown
    const homes = s.buildings.filter((b) => b.built && b.settle === st.id && (!b.type || b.type === 'hut') && !b.fire && waterNear(s, Math.floor(b.x), Math.floor(b.y), 2) <= 1.5);
    let swept = 0;
    for (const b of homes) {
      if (swept >= 3 || rnd(s) > 0.4) continue;
      b.built = false;
      b.wood = 0;
      b.work = 0;
      swept++;
    }
    let drowned = null;
    if (rnd(s) < 0.3) {
      const here = s.people.filter((p) => p.settle === st.id);
      drowned = here.length ? here[Math.floor(rnd(s) * here.length)] : null;
      if (drowned) die(s, drowned, 'drowned in a flood');
    }
    const what = [lost ? `${lost} field${lost > 1 ? 's' : ''} washed out` : '', swept ? `${swept} house${swept > 1 ? 's' : ''} swept away` : ''].filter(Boolean).join(' and ');
    if (!what && !drowned) {
      plain.push(st.name);
      continue;
    }
    log(s, `A great flood at ${st.name}. With the woods on the hills around it cut down, the rain ran straight off the bare slopes and the river rose higher than anyone remembered${what ? `: ${what}` : ''}${drowned ? `, and ${drowned.name} drowned` : ''}.`, 'weather');
    histMark(s, 'land', `Great flood at ${st.name}`);
    Culture.recall(s, clanOfSt(s, st), 'flood', { at: st.name });
  }
  if (any) s.weather = { kind: 'flood', until: s.tick + Math.floor(DAY * 0.5) };
  if (plain.length) {
    const where = plain.length <= 3 ? plain.join(', ').replace(/, ([^,]*)$/, ' and $1') : `${plain.slice(0, 2).join(', ')} and ${plain.length - 2} other places`;
    log(s, `Spring floods. The rivers rose at ${where}${plainLost ? ` and ${plainLost} field${plainLost > 1 ? 's were' : ' was'} washed out, though the water left fresh silt behind` : ', leaving fresh silt on the fields'}.`, 'weather');
  }
}
// once a day: salt washes slowly out of land left fallow; each place's fields and woods are taken stock of
function saltDay(s) {
  if (s.salt) {
    const a = s.salt;
    for (let i = 0; i < a.length; i++) if (a[i] && s.tiles[i] !== T.FIELD) a[i] = a[i] <= 0.1 ? 0 : +(a[i] - 0.1).toFixed(1);
  }
  const owner = landOwner(s), sum = {}, n = {};
  if (s.salt) for (let i = 0; i < W * H; i++) {
    if (s.tiles[i] !== T.FIELD || !owner[i]) continue;
    sum[owner[i]] = (sum[owner[i]] || 0) + s.salt[i];
    n[owner[i]] = (n[owner[i]] || 0) + 1;
  }
  for (const st of s.settlements) {
    if (!st.pop || st.nomad) continue;
    const first = st.woods == null;
    st.woods = Math.round(woodsLeft(s, st.x, st.y) * 100);
    if (first && st.woods <= 30) st.bareTold = true; // cut long ago, before anyone thought to say so
    if (st.woods <= 30 && !st.bareTold && st.fields > 0) {
      st.bareTold = true;
      log(s, `The woods around ${st.name} are nearly all cut. With nothing to hold it, the rain runs straight off the hills, carrying the soil with it, and the river floods more often.`, 'hurt');
    }
    st.salty = n[st.id] >= 4 ? Math.round(sum[st.id] / n[st.id]) : 0;
    if (st.salty >= 20 && !st.barley) {
      st.barley = true;
      log(s, `The farmers of ${st.name} now sow barley instead of wheat. Barley bears the salt in their fields better, though its bread is coarser.`, 'farm');
    }
  }
}
// the soil a tile has left: its natural richness less what has washed away
// ---- foot traffic ----
// Every step wears the ground a little. Where people keep walking the grass dies back to a bare
// track; where they stop, it grows over again within a year or two. Walkers drift onto tracks that
// already lie roughly their way, so the busiest routes deepen and side tracks merge into them.
const WEAR_SEEN = 6; // below this the grass hides it
function wearOf(s) {
  if (!s.wear || s.wear.length !== W * H) s.wear = new Array(W * H).fill(0);
  return s.wear;
}
function wearDay(s) {
  const w = wearOf(s);
  for (let i = 0; i < w.length; i++) {
    if (!w[i]) continue;
    // grass grows back over ground that is only now and then walked on; only a way trodden
    // day after day stays bare, and a deep, bare track takes longest to grow over
    w[i] = w[i] * (w[i] > 40 ? 0.88 : 0.82) - 1.8;
    if (w[i] < 0.2 || s.tiles[i] === T.WATER || s.tiles[i] === T.FIELD) w[i] = 0;
  }
  s.wearV = (s.wearV || 0) + 1;
}
// land that has lost much of its soil, for the map: [tile, level 1-3, ...]
function erodeView(s) {
  const e = s.erode, out = [];
  if (!e) return out;
  const a = s.salt;
  for (let i = 0; i < e.length; i++) {
    // salt crust (4-6) shows over washed-out soil
    if (a && a[i] >= SALT_SEEN) out.push(i, a[i] < 30 ? 4 : a[i] < SALT_QUIT ? 5 : 6);
    else if (e[i] >= 15) out.push(i, e[i] < 35 ? 1 : e[i] < 60 ? 2 : 3);
  }
  return out;
}
// the worn tiles the map shows: [tile, level 1-4, ...]
// ---------- the known world ----------
// Each people knows only the land its own folk have seen or been told of: around its places (further as
// they grow and as it learns roads, carts, sails and the stars), wherever its people have walked, what
// its scouts and ships come home to tell, and the country of the peoples it trades with. The map shows
// what the spirit's own people know (s.seen); what they have once known is never forgotten.
const SEEN_BS = 4;
let SEEN_W = Math.ceil(W / SEEN_BS), SEEN_H = Math.ceil(H / SEEN_BS);
const KBITS = 30; // a people's map is kept as bits, this many to a number, so that saves stay small
const cellAt = (x, y) => Math.floor(y / SEEN_BS) * SEEN_W + Math.floor(x / SEEN_BS);
function seenOf(s) {
  if (!s.seen || s.seen.length !== SEEN_W * SEEN_H) {
    s.seen = new Array(SEEN_W * SEEN_H).fill(0);
    s.ownMaps = 1;
    exploreDay(s); // an older world knows what its places can see, and where its bands went
    for (const st of s.settlements) for (const t of st.trail || []) reveal(s, clanOfSt(s, st), t.x, t.y, 30);
  }
  if (!s.ownMaps) {
    // a world from when all peoples shared one map: they all keep what was on it, and know each other
    s.ownMaps = 1;
    const live = livingClans(s);
    for (const c of live) {
      const k = knownOf(s, c);
      for (let i = 0; i < s.seen.length; i++) if (s.seen[i]) k[(i / KBITS) | 0] |= 1 << (i % KBITS);
      c.met = Object.fromEntries(live.filter((o) => o !== c).map((o) => [o.id, s.tick]));
    }
    s.farOld = 1;
  }
  return s.seen;
}
function knownOf(s, c) {
  const n = Math.ceil((SEEN_W * SEEN_H) / KBITS);
  if (!c.known || c.known.length !== n) c.known = new Array(n).fill(0);
  return c.known;
}
const cellKnown = (k, i) => (k[(i / KBITS) | 0] >> (i % KBITS)) & 1;
const knows = (s, c, x, y) => inMap(x, y) && !!cellKnown(knownOf(s, c), cellAt(x, y));
function cellsIn(x, y, r, fn) {
  const bx0 = Math.max(0, Math.floor((x - r) / SEEN_BS)), bx1 = Math.min(SEEN_W - 1, Math.floor((x + r) / SEEN_BS));
  const by0 = Math.max(0, Math.floor((y - r) / SEEN_BS)), by1 = Math.min(SEEN_H - 1, Math.floor((y + r) / SEEN_BS));
  for (let by = by0; by <= by1; by++)
    for (let bx = bx0; bx <= bx1; bx++) if (Math.hypot((bx + 0.5) * SEEN_BS - x, (by + 0.5) * SEEN_BS - y) <= r) fn(by * SEEN_W + bx);
}
// a people comes to know some spots (cells of the map); returns how many were new to it
function learnCells(s, c, cells) {
  const k = knownOf(s, c), mine = isMine(c);
  let n = 0, m = 0;
  for (const i of cells) {
    if (!cellKnown(k, i)) {
      k[(i / KBITS) | 0] |= 1 << (i % KBITS);
      n++;
    }
    if (mine && !s.seen[i]) {
      s.seen[i] = 1;
      m++;
    }
  }
  if (m) s.seenV = (s.seenV || 0) + 1;
  return n;
}
function reveal(s, c, x, y, r) {
  const k = knownOf(s, c), mine = isMine(c), fresh = [];
  cellsIn(x, y, r, (i) => {
    if (!cellKnown(k, i) || (mine && !s.seen[i])) fresh.push(i);
  });
  return fresh.length ? learnCells(s, c, fresh) : 0;
}
const sightOf = (s, st) => {
  const c = clanOfSt(s, st);
  return 24 + 2.5 * Math.sqrt(st.pop) + 6 * clanEra(c) + (c.techs.roads ? 6 : 0) + (c.techs.wheel ? 6 : 0) + (c.techs.sailing ? 10 : 0) + (c.techs.astronomy ? 10 : 0);
};
function exploreDay(s) {
  if (!s.seen || !s.ownMaps) return seenOf(s);
  for (const st of s.settlements) if (st.pop) reveal(s, clanOfSt(s, st), st.x, st.y, sightOf(s, st));
  // what a people newly the spirit's own knows (a daughter people, or the one it turned to) joins the map
  for (const c of livingClans(s)) {
    if (!isMine(c)) continue;
    const k = knownOf(s, c), more = [];
    for (let i = 0; i < s.seen.length; i++) if (!s.seen[i] && cellKnown(k, i)) more.push(i);
    if (more.length) learnCells(s, c, more);
  }
}
function explorePeople(s) {
  seenOf(s);
  const trips = new Map((s.trips || []).map((q) => [q.id, q]));
  for (const p of s.people) {
    const k = p.task && p.task.type;
    if (k === 'voyage') continue; // what a ship sees is told when it comes home
    const T = k === 'scout' ? trips.get(p.task.trip) : null;
    if (T) tripLook(s, T, p);
    else reveal(s, kp(s, p), p.x, p.y, 7);
  }
}
const seenView = (s) => ({ bs: SEEN_BS, gw: SEEN_W, gh: SEEN_H, cells: seenOf(s) });

// for the Country tab: how much of the world a people knows, who is out exploring, the places told of.
// How many lands lie over the water is only counted once it has found one itself.
function landsView(s, c) {
  seenOf(s);
  const k = knownOf(s, c);
  let n = 0, got = 0;
  for (let i = 0; i < SEEN_W * SEEN_H; i++) {
    const x = Math.min(W - 1, (i % SEEN_W) * SEEN_BS + 2), y = Math.min(H - 1, Math.floor(i / SEEN_W) * SEEN_BS + 2);
    if (s.tiles[idx(x, y)] === T.WATER || isleAt(s, x, y)) continue;
    n++;
    got += cellKnown(k, i);
  }
  const isles = (s.isles || []).filter((I) => cellKnown(k, cellAt(I.x, I.y))).length;
  const trip = (s.trips || []).find((q) => q.clan === c.id && !q.done), ship = (s.voyages || []).find((v) => v.kind === 'explore' && !v.told && v.clan === c.id);
  const home = seatOf(s, c) || s.settlements.find((t) => t.clan === c.id && t.pop);
  return {
    known: Math.round((100 * got) / Math.max(1, n)), isles: [isles, isles ? s.isles.length : 0],
    far: (c.farKnown || []).map((id) => (s.farLands || []).find((L) => L.id === id)).filter(Boolean).map((L) => L.name),
    out: [trip && `${trip.lead} and ${trip.party.length - 1} more, on foot`, ship && `${ship.lead} with a ship out of ${s.settlements[ship.st - 1].name}`].filter(Boolean).join(' · ') || null,
    sites: (c.sites || []).slice(-2).map((q) => ({ by: q.by, years: Math.floor((s.tick - q.at) / YEAR), where: `${home ? `${dirWord(q.x - home.x, q.y - home.y)} of ${home.name}, ` : ''}${landWord(s, q.x, q.y)}` })),
  };
}

// ---- scouts ----
// Now and then, and oftener when the land at home is filling up or the ruler is bold, a place sends two
// or three of its people out past the edge of what they know. They walk for days, sleep where they are,
// look about, and turn for home; only then does their people learn what they saw: good land nobody
// holds, wild grain, ore, the sea, another people. Some never come back, and what they saw is lost with
// them. When a village next outgrows its land, its young families can go to the best place the scouts
// told of, even a long way off.
const SCOUT_P = 0.04; // a day, for a people with unknown land in reach and enough hands
const SCOUT_LOOK = 13; // how far off the path scouts see
const SCOUT_LOSS = 0.05; // the whole party comes to grief
const SITE_FAR = 100; // the farthest from home young families will follow a scout's tale
const SITE_KEEP = 30; // years the tale of a good place is remembered
const ORE_WORD = { copper: 'copper ore in the rocks', tin: 'tin in a stream bed', iron: 'iron ore', salt: 'a salt spring', amber: 'amber on the shore', dye: 'plants that give a strong dye' };
const ORE_TECH = { copper: 'copper', tin: 'bronze', iron: 'iron', salt: 'pottery', amber: 'barter', dye: 'weaving' };
const dirWord = (dx, dy) => {
  const a = Math.atan2(dy, dx) / (Math.PI / 4);
  return ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'][((Math.round(a) % 8) + 8) % 8];
};
const onTrip = (p) => !!p.task && (p.task.type === 'scout' || p.task.type === 'voyage');
function tripLook(s, T, p) {
  const have = new Set(T.seen);
  cellsIn(p.x, p.y, SCOUT_LOOK, (i) => {
    if (!have.has(i)) T.seen.push(i);
  });
  const l = T.track[T.track.length - 1];
  if (p.id === T.party[0] && (!l || Math.hypot(l[0] - p.x, l[1] - p.y) > 4) && T.track.length < 80) T.track.push([+p.x.toFixed(1), +p.y.toFixed(1)]);
}
// a spot beyond the known land that can be walked to, the nearer the likelier
function scoutGoal(s, c, x, y, near, far, salt, trip) {
  const k = knownOf(s, c), here = regionAt(s, x, y), boat = canBoat(c), had = trip ? new Set(trip.seen) : null;
  let best = null;
  for (let n = 0; n < 40; n++) {
    const a = hash(n, salt, 4711) * Math.PI * 2, r = near + hash(n, salt, 4713) * (far - near);
    const gx = Math.floor(x + Math.cos(a) * r), gy = Math.floor(y + Math.sin(a) * r);
    if (gx < 3 || gy < 3 || gx > W - 4 || gy > H - 4 || s.tiles[idx(gx, gy)] === T.WATER || isleAt(s, gx, gy)) continue;
    const i = cellAt(gx, gy);
    if (cellKnown(k, i) || (had && had.has(i)) || (!boat && regions(s)[idx(gx, gy)] !== here)) continue;
    const sc = hash(n, salt, 4715) - r / 140;
    if (!best || sc > best.sc) best = { x: gx + 0.5, y: gy + 0.5, sc };
  }
  return best;
}
function scoutsDay(s) {
  seenOf(s);
  s.trips = s.trips || [];
  for (const T of s.trips) {
    if (T.done) continue;
    const alive = T.party.map((id) => byId(s, id)).filter(Boolean);
    if (!alive.length) scoutsLost(s, T);
    else if (!alive.some((p) => onTrip(p) && p.task.trip === T.id)) scoutsHome(s, T, alive); // called away on the road home: they tell what they saw all the same
  }
  s.trips = s.trips.filter((T) => !T.done);
  if (seasonOf(s) === 3) return;
  for (const c of livingClans(s)) {
    if (s.trips.some((T) => T.clan === c.id) || c.scoutRest > s.tick) continue;
    const own = s.settlements.filter((t) => t.clan === c.id && t.pop >= 12 && !t.nomad && !t.steppe);
    if (!own.length) continue;
    const st = own[Math.floor(hash(c.id, s.tick, 4701) * own.length)], tr = c.techs.chiefdom ? trait(s, c) : null;
    const q = SCOUT_P * (crowdOf(s, st) > 0.8 ? 2 : 1) * (tr === 'bold' ? 1.6 : tr === 'cautious' ? 0.6 : 1) * (isleAt(s, st.x, st.y) ? 0.3 : 1);
    if (hash(c.id, s.tick, 4703) >= q || st.siege) continue;
    const goal = scoutGoal(s, c, st.x, st.y, 25, 75 + 12 * clanEra(c), s.tick + c.id);
    if (!goal) {
      // nothing unknown in reach of this village; after a few tries, a people stops asking
      if ((c.scoutMiss = (c.scoutMiss || 0) + 1) >= 4) {
        c.scoutMiss = 0;
        c.scoutRest = s.tick + YEAR * 8;
      }
      continue;
    }
    c.scoutMiss = 0;
    const party = s.people.filter((p) => p.settle === st.id && !p.outlaw && !p.unfree && !p.carry && !p.sick && !p.hurt && p.id !== c.ruler && !tiedHome(s, p) && !(p.task && (p.task.type === 'raid' || p.task.type === 'defend' || p.task.type === 'pilgrim' || onTrip(p))) && ageYears(s, p) >= 16 && ageYears(s, p) <= 45)
      .map((p) => ({ p, v: hash(p.id, s.tick, 4705) + (p.sex === 'm' ? 0.6 : 0) + (p.job === 'hunter' ? 0.8 : 0) + (p.partner ? 0 : 0.3) }))
      .sort((a, b) => b.v - a.v).slice(0, st.pop >= 25 ? 3 : 2).map((o) => o.p);
    if (party.length < 2) continue;
    const T = { id: (s.nextTrip = (s.nextTrip || 0) + 1), clan: c.id, st: st.id, party: party.map((p) => p.id), lead: party[0].name, at: s.tick, legs: 0, tx: goal.x, ty: goal.y, seen: [], track: [] };
    s.trips.push(T);
    for (const p of party) {
      cancel(p);
      p.task = { type: 'scout', trip: T.id, stage: 0, t: 0 };
    }
    if (isMine(c) && !c.scoutedOnce) {
      c.scoutedOnce = 1;
      log(s, `${andList(party.map((p) => p.name))} left ${st.name} to see what lies to the ${dirWord(goal.x - st.x, goal.y - st.y)}, where none of the ${c.name} have ever been.`, 'found');
    }
  }
}
// one scout's day on the road
function scoutStep(s, p, task) {
  const T = (s.trips || []).find((q) => q.id === task.trip), st = stOf(s, p);
  if (isNight(s)) {
    task.asleep = true;
    return false;
  }
  task.asleep = false;
  if (!T || T.done) return walk(s, p, st.x, st.y + 1);
  const k = T.party.indexOf(p.id);
  if (task.stage === 0) {
    task.leg = task.leg || 0;
    if (task.leg < T.legs) {
      task.leg = T.legs;
      task.t = 0;
      if (T.back) task.stage = 1;
      return false;
    }
    if (!task.t && !walk(s, p, T.tx + (k - 1) * 0.8, T.ty + (k % 2) * 0.7)) return false;
    // there: look about for a while, and then on, a little further each time, or home
    if ((task.t = (task.t || 0) + STRIDE) < 45 || T.party.find((id) => byId(s, id) && byId(s, id).task && byId(s, id).task.trip === T.id) !== p.id) return false;
    T.legs++;
    if (T.legs === 1 && hash(T.id, T.at, 4721) < SCOUT_LOSS) {
      const why = seasonOf(s) === 0 || p.y > H * 0.7 ? 'a flood far from home' : 'wild beasts far from home';
      for (const id of T.party) {
        const q = byId(s, id);
        if (q && q.task && q.task.trip === T.id) die(s, q, why, true);
      }
      return true;
    }
    const next = T.legs < 3 ? scoutGoal(s, kp(s, p), p.x, p.y, 10, 30, s.tick + T.id, T) : null;
    if (next) {
      T.tx = next.x;
      T.ty = next.y;
    } else T.back = true;
    return false;
  }
  if (!walk(s, p, st.x + (k - 1) * 0.8, st.y + 1)) return false;
  if (!T.done) scoutsHome(s, T, [p]);
  return true;
}
function scoutsLost(s, T) {
  T.done = true;
  const c = s.clans[T.clan - 1], st = s.settlements[T.st - 1];
  if (isMine(c)) log(s, `${T.lead} and the others who went out from ${st.name} to look for new land never came back. Nobody knows how far they got.`, 'hurt');
}
function scoutsHome(s, T, back) {
  T.done = true;
  const c = kp(s, back[0]), st = s.settlements[T.st - 1], known = knownOf(s, c);
  const fresh = T.seen.filter((i) => !cellKnown(known, i));
  learnCells(s, c, T.seen);
  if (!st || !fresh.length) return;
  const cells = new Set(fresh), at = (x, y) => cells.has(cellAt(x, y)), tale = [];
  for (const o of meetPeoples(s, c, st)) tale.push(`a people they had never met, the ${o.name}, ${o.pop >= 3 ? `in ${o.pop > 60 ? 'many houses' : 'their houses'} at ${o.place}` : `near ${o.place}`}`);
  const grain = (s.grainLands || []).find((g) => at(g.x, g.y));
  if (grain) tale.push('wide stands of wild wheat');
  const ore = lodesOf(s).list.find((m) => at(m.x, m.y) && c.techs[ORE_TECH[m.kind]]);
  if (ore) tale.push(ORE_WORD[ore.kind]);
  // the best land they saw that nobody holds
  const own = landOwner(s);
  let best = null;
  for (const i of fresh) {
    const x = (i % SEEN_W) * SEEN_BS + 2, y = Math.floor(i / SEEN_W) * SEEN_BS + 2;
    if (!inMap(x, y) || own[idx(x, y)] || isleAt(s, x, y) || s.settlements.some((o) => o.pop && Math.hypot(o.x - x, o.y - y) < 18)) continue;
    let v = landValue(s, x, y, c.techs);
    if (v <= 0) continue;
    if (grain && Math.hypot(grain.x - x, grain.y - y) < grain.r + 8) v *= 1.3;
    if (ore && Math.hypot(ore.x - x, ore.y - y) < LODE_REACH) v *= 1.2;
    if (!best || v > best.v) best = { x, y, v };
  }
  const lead = back[0];
  if (best && best.v > 0.75 * landValue(s, Math.floor(st.x), Math.floor(st.y), c.techs)) {
    c.sites = (c.sites || []).filter((q) => s.tick - q.at < YEAR * SITE_KEEP && Math.hypot(q.x - best.x, q.y - best.y) > 14).slice(-5);
    c.sites.push({ x: best.x, y: best.y, by: T.lead, at: s.tick });
    tale.push(`good empty land ${landWord(s, best.x, best.y)}`);
  }
  for (const id of T.party) {
    const p = byId(s, id);
    if (p) lifeAdd(s, p, 'deed', `Went out from ${st.name} as a scout and came home with word of ${tale.length ? andList(tale) : 'the country beyond'}.`);
  }
  if (!isMine(c)) return;
  const way = dirWord(T.track.length ? T.track[T.track.length >> 1][0] - st.x : T.tx - st.x, T.track.length ? T.track[T.track.length >> 1][1] - st.y : T.ty - st.y);
  const gone = T.party.length - T.party.filter((id) => byId(s, id)).length;
  const who = byId(s, T.party[0]) ? T.lead : lead.name;
  if (tale.length || hash(T.id, 3, 4723) < 0.35) log(s, `${who} came home to ${st.name} from the country to the ${way}${tale.length ? ` and told of ${andList(tale)}` : '. There was nothing there but more of the same'}.${gone ? ` ${gone === 1 ? 'One of the scouts' : `${gone} of the scouts`} did not live to see home.` : ''}`, 'found');
}
// what kind of country a good place lies in, in a few words
function landWord(s, x, y) {
  let wood = 0, wet = 0, sea = 0;
  const m = seaMask(s);
  for (let dy = -8; dy <= 8; dy += 2) for (let dx = -8; dx <= 8; dx += 2) {
    if (!inMap(x + dx, y + dy)) continue;
    const i = idx(x + dx, y + dy);
    if (m[i]) sea++;
    else if (s.tiles[i] === T.WATER) wet++;
    else if (s.tiles[i] === T.TREE) wood++;
  }
  return sea > 4 ? 'by the sea' : wet > 1 ? 'by the water' : wood > 30 ? 'in the deep woods' : wood > 14 ? 'at the edge of the woods' : 'on open ground';
}
// peoples whose places a people now knows and had never met
function meetPeoples(s, c, st) {
  const out = [];
  c.met = c.met || {};
  for (const o of livingClans(s)) {
    if (o === c || c.met[o.id]) continue;
    const t = s.settlements.find((q) => q.clan === o.id && q.pop && knows(s, c, Math.floor(q.x), Math.floor(q.y)));
    if (!t) continue;
    c.met[o.id] = s.tick;
    const kinOf = o.parent === c.id || c.parent === o.id || (o.parent && c.met[o.parent]) || (c.folk && c.folk === o.folk);
    o.met = o.met || {};
    o.met[c.id] = o.met[c.id] || s.tick;
    if (!kinOf) out.push({ id: o.id, name: o.name, place: t.name, pop: t.nomad ? 0 : t.pop, x: t.x, y: t.y });
  }
  return out;
}
// Once a day the spirit's own people take note of strangers they have come upon by themselves; once a
// year peoples who deal with each other tell of their own country.
function contactDay(s) {
  const live = livingClans(s), told = new Set();
  for (const c of live) {
    const met = meetPeoples(s, c);
    if (!isMine(c)) continue;
    for (const o of met) {
      if (live.some((k) => k !== c && isMine(k) && k.met && k.met[o.id] && k.met[o.id] < s.tick)) continue; // their kin have told them already
      if (told.has(o.id)) continue;
      told.add(o.id);
      log(s, `The ${c.name} have come upon another people, the ${o.name}${o.pop ? `, living at ${o.place}` : ', wandering the land as they do'}.`, 'found');
      if (!s.metOnce) {
        s.metOnce = 1;
        histMark(s, 'found', `The ${c.name} first met another people, the ${o.name}`);
      }
    }
  }
  if (s.tick % YEAR >= DAY) return;
  for (const c of s.clans) if (c.known && !live.includes(c)) delete c.known; // a people that is gone takes its map with it
  for (const c of live)
    for (const o of live) {
      if (o === c || !heard(s, c, o)) continue;
      const rel = s.rel && s.rel[relKey(c, o)], deal = (rel && rel.ally) || c.lord === o.id || o.lord === c.id || (c.econ && c.econ.partners.includes(o.name));
      if (!deal) continue;
      const r = c.techs.writing && o.techs.writing ? 26 : 14; // letters and road lists tell more than talk
      for (const t of s.settlements) if (t.clan === o.id && t.pop) reveal(s, c, t.x, t.y, r);
      for (const id of o.farKnown || []) if (hash(c.id * 31 + id, s.tick, 4727) < 0.15) (c.farKnown = c.farKnown || []).includes(id) || c.farKnown.push(id);
    }
}

function wearView(s) {
  const w = wearOf(s), out = [];
  for (let i = 0; i < w.length; i++) {
    const v = w[i];
    if (v < WEAR_SEEN) continue;
    out.push(i, v < 12 ? 1 : v < 28 ? 2 : v < 60 ? 3 : 4);
  }
  return out;
}
const soilLeft = (s, soil, i) => soil[i] * (1 - (s.erode ? s.erode[i] || 0 : 0) * 0.008);
function erodeDay(s) {
  const e = erodeOf(s);
  s.erodeV = (s.erodeV || 0) + 1;
  // big flocks graze the land bare around their pasture
  for (const st of s.settlements) {
    if (!st.pop || !st.pasture || (st.herd || 0) < 20) continue;
    const g = grazeAt(s, st);
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++) {
        const x = g.x + dx, y = g.y + dy;
        if (!inMap(x, y) || s.tiles[idx(x, y)] !== T.GRASS) continue;
        const i = idx(x, y);
        e[i] = Math.min(100, +(e[i] + 0.15 * (st.herd / 40) * (0.25 + slopeOf(s, x, y)) * Math.pow(0.8, mlvl(s, clanOfSt(s, st), 'roots'))).toFixed(2));
      }
  }
  // forest slowly builds soil back
  for (let k = 0; k < 400; k++) {
    const i = Math.floor(rnd(s) * W * H);
    if (e[i] > 0 && s.tiles[i] === T.TREE) e[i] = Math.max(0, +(e[i] - 0.5).toFixed(1));
  }
  // the chronicle notes when a place's fields are washing away
  const sum = {}, n = {};
  for (let i = 0; i < W * H; i++) {
    if (s.tiles[i] !== T.FIELD) continue;
    const o = landOwner(s)[i];
    if (!o) continue;
    sum[o] = (sum[o] || 0) + e[i];
    n[o] = (n[o] || 0) + 1;
  }
  for (const st of s.settlements) {
    if (!st.pop || !n[st.id] || n[st.id] < 4) continue;
    const avg = sum[st.id] / n[st.id];
    st.soilLost = Math.round(avg);
    if (!st.soilThin && avg > 35) {
      st.soilThin = true;
      log(s, `The fields of ${st.name} are washing away. Bare slopes lose their soil to the rain and harvests are thinner.`, 'hurt');
    } else if (st.soilThin && avg < 20) st.soilThin = false;
  }
}

// ---------- rulers, ranks and belief ----------
// Every tribe group has someone it listens to. Before Chiefdoms it is the most respected elder,
// chosen afresh when one dies. With Chiefdoms leadership becomes hereditary: the chief's eldest
// son (or daughter, if there is no son) takes over, the chief's family becomes a noble house that
// takes a share of everyone's savings as tribute, and a chief with no grown heir leaves a quarrel
// behind in which a far-off settlement may break away. A large group with Codes of law crowns a king
// or queen. Each ruler has a character that shapes the group: bold rulers raid, cautious ones keep the
// peace, wise ones favour learning, greedy ones take more tribute, pious ones build up belief and
// just ones make people content.
const TRAITS = ['bold', 'cautious', 'wise', 'greedy', 'pious', 'just'];
const traitOf = (s, p) => TRAITS[Math.floor(hash(p.id, 733, s.seed) * TRAITS.length)];
const rulerOf = (s, c) => (c.ruler ? byId(s, c.ruler) : null);
const trait = (s, c) => (c.ruler ? c.rulerTrait : null);
function titleOf(s, c, p) {
  const pop = s.settlements.reduce((n, t) => n + (t.clan === c.id ? t.pop : 0), 0);
  if (c.techs.law && pop >= 150) return p.sex === 'f' ? 'Queen' : 'King';
  if (c.techs.chiefdom) return 'Chief';
  return 'Elder';
}
const inClan = (s, c, p) => p.settle && s.settlements[p.settle - 1] && s.settlements[p.settle - 1].clan === c.id;
function respect(s, p) {
  const a = ageYears(s, p);
  const kin = s.people.filter((q) => q.mother === p.id || q.father === p.id || q.id === p.partner).length;
  return a + (p.lore || 0) * 0.05 + kin * 3 + (p.wealth || 0) * 0.01 + (p.xp || 0) * 0.1;
}
// A tribe group of a handful of people cannot stand alone: if its mother people live nearby,
// it rejoins them.
function rejoinDay(s) {
  for (const c of livingClans(s)) {
    if (!c.parent || c.rebelOf || s.tick - (c.founded || 0) < DAY * 3) continue;
    const mine = s.settlements.filter((t) => t.clan === c.id && t.pop);
    const pop = mine.reduce((n, t) => n + t.pop, 0);
    if (pop >= 12) continue;
    const parent = s.clans[c.parent - 1];
    const theirs = parent && s.settlements.filter((t) => t.clan === parent.id && t.pop);
    if (!theirs || !theirs.length) continue;
    const d = Math.min(...mine.flatMap((a) => theirs.map((b) => Math.hypot(a.x - b.x, a.y - b.y))));
    if (d > 60 || (!parent.techs.canoes && !mine.some((a) => theirs.some((b) => regionAt(s, a.x, a.y) === regionAt(s, b.x, b.y))))) continue;
    for (const t of mine) t.clan = parent.id;
    if (c.ruler === parent.ruler) c.ruler = null;
    log(s, `The ${c.name}, too few to stand alone, rejoined the ${parent.name}.`, 'rule');
  }
}
// Over generations, settlements far from the group's heart drift apart: different ways of talking,
// their own elders, their own quarrels. A cluster of far places with enough people becomes a people
// of its own, more readily without a chief to hold them, less with roads and law.
// How far a people's rule reaches from its seat. A council of elders holds together a few villages
// within a day's walk; a chief with his sworn men holds more; writing, laws, roads, carts and coin let
// a ruler send orders, collect dues and march soldiers much further, and kingdoms grew with them.
function ruleReach(c) {
  const t = c.techs;
  return 40 + (t.chiefdom ? 10 : 0) + (t.writing ? 15 : 0) + (t.law ? 10 : 0) + (t.roads ? 20 : 0) + (t.carts ? 10 : 0) + (t.coinage ? 10 : 0);
}
function driftDay(s) {
  for (const c of livingClans(s)) {
    const mine = s.settlements.filter((t) => t.clan === c.id && t.pop && !t.nomad);
    if (mine.length < 4 || civilOf(s, c)) continue;
    const r = rulerOf(s, c);
    const seat = (r && stOf(s, r)) || mine.reduce((a, b) => (b.pop > a.pop ? b : a));
    const reach = ruleReach(c);
    const far = mine.filter((t) => Math.hypot(t.x - seat.x, t.y - seat.y) > reach);
    if (!far.length) continue;
    const core = far.reduce((a, b) => (b.pop > a.pop ? b : a));
    const cluster = far.filter((t) => Math.hypot(t.x - core.x, t.y - core.y) < 25);
    const pop = cluster.reduce((n, t) => n + t.pop, 0);
    if (pop < 25) continue;
    const hold = (c.techs.chiefdom ? 0.5 : 1) * (c.techs.roads ? 0.6 : 1) * (c.techs.law ? 0.6 : 1) * (cluster.some((t) => t.scouted && s.tick - t.founded < YEAR * 40) ? 0.4 : 1); // a young colony still looks to the people who sent it
    if (rnd(s) > 0.02 * hold) continue; // places drift apart over generations, not in a season
    const n = newClan(s, c.id);
    n.god = rnd(s) < 0.5 ? c.god : null; // some keep the old god, some find a new one
    for (const t of cluster) t.clan = n.id;
    s.rel = s.rel || {};
    s.rel[relKey(c, n)] = { t: 0.2, truce: 0, raids: 0, taken: 0 };
    log(s, `The settlements around ${core.name}, far from ${seat.name}, have drifted apart and become a people of their own: the ${n.name}.`, 'rule');
    histMark(s, 'rule', `The ${n.name} became a people of their own`);
  }
}
// A child heir: the child is crowned, and a regent rules until they come of age at 16 - the child's
// mother if she lives, else an uncle, else the greatest man of the people. A minority is a weak time:
// neighbours grow bold, subject peoples rise, far towns go their own way, and an uncle who rules
// for a boy may come to want the crown for himself.
const COME_OF_AGE = 16;
const regentOf = (s, c) => (c.regent ? byId(s, c.regent) : null);
const pronoun = (p) => (p.sex === 'f' ? 'she' : 'he');
function pickRegent(s, c, child, prev) {
  const grown = (p) => p && inClan(s, c, p) && !p.unfree && ageYears(s, p) >= 18 && p.id !== child.id;
  const mother = child.mother !== prev ? byId(s, child.mother) : null, father = child.father !== prev ? byId(s, child.father) : null;
  if (grown(mother)) return [mother, 'mother'];
  if (grown(father)) return [father, 'father'];
  // the dead ruler's brothers and sisters (the ruler is gone from the people by now, so the parents are kept)
  const dead = c.deadKin && c.deadKin.id === prev ? c.deadKin : byId(s, prev);
  const uncles = s.people.filter((p) => grown(p) && p.id !== prev && dead && ((dead.mother && p.mother === dead.mother) || (dead.father && p.father === dead.father))).sort((a, b) => (b.sex === 'm') - (a.sex === 'm') || a.born - b.born);
  if (uncles.length) return [uncles[0], uncles[0].sex === 'f' ? 'aunt' : 'uncle'];
  const adults = s.people.filter(grown);
  if (!adults.length) return [null, ''];
  return [adults.reduce((a, b) => (respect(s, b) > respect(s, a) ? b : a)), 'lord'];
}
function regency(s, c, child, prev) {
  const [reg, kin] = pickRegent(s, c, child, prev);
  if (!reg) return false;
  c.ruler = child.id;
  c.rulerSince = s.tick;
  c.rulerTrait = traitOf(s, reg); // the regent rules in fact
  c.rulerTitle = titleOf(s, c, child);
  c.regent = reg.id;
  c.regentName = reg.name;
  c.regentKin = kin;
  c.came = `inherited as a child, with ${reg.name} as regent`;
  c.minorSince = s.tick;
  c.minors = (c.minors || 0) + 1;
  if (!c.house) c.house = (c.deadKin && c.deadKin.name) || child.name;
  const age = Math.floor(ageYears(s, child)), title = c.rulerTitle.toLowerCase();
  log(s, `${child.name}, a child of ${age < 1 ? 'less than a year' : age}, succeeded as ${title} of the ${c.name}, the ${ordinal(++c.reign)} of the house of ${c.house}. Until ${pronoun(child)} is grown, ${reg.name}${kin === 'lord' ? ', the greatest of the elders,' : `, ${pronoun(child) === 'she' ? 'her' : 'his'} ${kin},`} will rule as regent.`, 'rule');
  if (c.techs.law || age < 6) histMark(s, 'rule', `${child.name} became ${title} of the ${c.name} as a child, with ${reg.name} as regent`);
  return true;
}
// a day of a regency: the child grows (or dies), the regent rules (or reaches for the crown)
function regencyDay(s, c) {
  const child = rulerOf(s, c);
  let reg = regentOf(s, c);
  if (!child || !inClan(s, c, child)) {
    // the child died before coming of age: a regent of the blood takes the crown
    if (reg && inClan(s, c, reg) && (c.regentKin === 'uncle' || c.regentKin === 'aunt')) {
      c.ruler = reg.id;
      c.rulerSince = s.tick;
      c.rulerTrait = traitOf(s, reg);
      c.rulerTitle = titleOf(s, c, reg);
      log(s, `The young ${c.rulerTitle.toLowerCase()} of the ${c.name} is dead, and ${reg.name}, who ruled for ${child ? (child.sex === 'f' ? 'her' : 'him') : 'the child'}, now wears the crown. Not everyone believes the death was natural.`, 'rule');
      histMark(s, 'rule', `${reg.name} took the crown of the ${c.name} after the young heir died`);
      c.reign++;
      c.came = 'regent, after the young heir died';
      c.usurper = reg.id;
    } else {
      log(s, `The young ${(c.rulerTitle || 'chief').toLowerCase()} of the ${c.name} died before coming of age.`, 'rule');
      c.ruler = c.lastRuler;
    } // the crown goes back to the dead ruler's other children: the ordinary succession runs from here
    c.regent = null;
    c.minorSince = null;
    return;
  }
  if (!reg || !inClan(s, c, reg)) {
    const [n, kin] = pickRegent(s, c, child, c.lastRuler);
    if (!n) return;
    c.regent = n.id;
    c.regentName = n.name;
    c.regentKin = kin === 'mother' || kin === 'father' ? kin : 'lord';
    c.rulerTrait = traitOf(s, n);
    log(s, `${reg || c.regentName ? `${(reg || {}).name || c.regentName}, regent of the ${c.name}, is ${reg ? 'gone' : 'dead'}` : `The ${c.name} had no regent`}; ${n.name} will rule for the young ${c.rulerTitle.toLowerCase()} ${child.name} now.`, 'rule');
    return;
  }
  if (ageYears(s, child) >= COME_OF_AGE) {
    // coming of age: most regents hand over; a grasping uncle may not
    if (c.regentKin === 'uncle' && (c.rulerTrait === 'greedy' || c.rulerTrait === 'bold') && rnd(s) < 0.4) {
      const won = respect(s, reg) * (0.6 + rnd(s)) > respect(s, child) * (0.6 + rnd(s)) * 1.3;
      if (won) {
        log(s, `${child.name} came of age, but ${reg.name}, who had ruled for ${child.sex === 'f' ? 'her' : 'him'}, would not give up the crown. ${child.name} was shut away, and ${reg.name} rules the ${c.name} now.`, 'rule');
        c.ruler = reg.id;
        c.rulerTitle = titleOf(s, c, reg);
        c.rulerSince = s.tick;
        c.came = 'regent, who kept the crown';
        c.fell = 'shut away by the regent';
        c.usurper = reg.id;
        c.quarrelAt = s.tick;
        breakAway(s, c, reg);
        histMark(s, 'rule', `${reg.name} seized the crown of the ${c.name} from ${child.name}`);
      } else {
        log(s, `${child.name} came of age, and ${reg.name}, who had ruled for ${child.sex === 'f' ? 'her' : 'him'}, tried to keep the crown. The great men of the ${c.name} stood by ${child.name}, and ${reg.name} was driven out.`, 'rule');
        c.rulerTrait = traitOf(s, child);
        c.quarrelAt = s.tick;
      }
    } else {
      c.rulerTrait = traitOf(s, child);
      log(s, `${child.name} came of age and now rules the ${c.name} in ${pronoun(child) === 'she' ? 'her' : 'his'} own right. ${reg.name}, who ruled for ${pronoun(child) === 'she' ? 'her' : 'him'} for ${(() => { const y = Math.round((s.tick - (c.minorSince || s.tick)) / YEAR); return y <= 1 ? 'a year' : `${y} years`; })()}, stepped aside. ${cap1(pronoun(child))} is known as ${c.rulerTrait}.`, 'rule');
    }
    c.regent = null;
    c.minorSince = null;
    return;
  }
  // an uncle who rules for a boy may decide to rule for himself
  if (c.regentKin === 'uncle' && rnd(s) < (c.rulerTrait === 'greedy' || c.rulerTrait === 'bold' ? 0.01 : 0.003)) {
    log(s, `${reg.name}, regent of the ${c.name}, had ${child.name}, the young ${c.rulerTitle.toLowerCase()}, declared unfit to rule and took the crown. The child was not seen again.`, 'rule');
    histMark(s, 'rule', `${reg.name} usurped the crown of the ${c.name}`);
    die(s, child, 'was done away with, it was whispered, on the regent\'s orders', true);
    c.ruler = reg.id;
    c.rulerSince = s.tick;
    c.rulerTitle = titleOf(s, c, reg);
    c.came = 'regent, who took the crown';
    c.usurper = reg.id;
    c.reign++;
    c.regent = null;
    c.minorSince = null;
    c.quarrelAt = s.tick;
    return;
  }
  // a weak time: far places may go their own way under a child
  if (rnd(s) < 0.01) breakAway(s, c, child);
}
function rulersDay(s) {
  for (const c of livingClans(s)) {
    if (c.regent || (c.minorSince && c.ruler)) regencyDay(s, c);
    let r = rulerOf(s, c);
    if (r && !inClan(s, c, r)) r = null; // gone to another people
    if (!r) {
      const prev = c.ruler;
      c.lastRuler = prev;
      closeReign(s, c);
      const adults = s.people.filter((p) => inClan(s, c, p) && ageYears(s, p) >= (c.techs.chiefdom ? 16 : 35));
      if (!adults.length) continue;
      let heir = null, how = '';
      if (c.techs.chiefdom && prev) {
        const kids = adults.filter((p) => (p.father === prev || p.mother === prev)).sort((a, b) => a.born - b.born);
        heir = kids.find((p) => p.sex === 'm') || kids[0] || null;
        if (heir) how = 'inherit';
        if (!heir) {
          // only a child: the child is crowned, and someone rules for them until they are grown
          const small = s.people.filter((p) => inClan(s, c, p) && !p.unfree && (p.father === prev || p.mother === prev) && ageYears(s, p) < 16).sort((a, b) => a.born - b.born);
          const child = small.find((p) => p.sex === 'm') || small[0];
          if (child && regency(s, c, child, prev)) {
            c.hold = Math.max(5, 25 + gripOf(c) * 0.4);
            disputeCrown(s, c, child, prev);
            continue;
          }
        }
      }
      if (!heir && c.techs.chiefdom && c.deadKin && c.deadKin.id === prev) {
        // no child at all: a brother of the dead ruler, or a sister if there is none
        const k = c.deadKin, sib = adults.filter((p) => !p.unfree && !p.outlaw && ((k.father && p.father === k.father) || (k.mother && p.mother === k.mother))).sort((a, b) => (b.sex === 'm') - (a.sex === 'm') || a.born - b.born)[0];
        if (sib) {
          heir = sib;
          how = 'inherit';
          c.came = `${sib.sex === 'f' ? 'sister' : 'brother'} of the last ruler`;
        }
      }
      if (!heir && c.techs.chiefdom && prev) {
        // no heir at home: a son or daughter married abroad, or their child, may inherit
        const kids = s.people.filter((p) => p.father === prev || p.mother === prev);
        const desc = [...kids, ...s.people.filter((p) => kids.some((k) => p.father === k.id || p.mother === k.id))].filter((p) => ageYears(s, p) >= 16 && !p.unfree && !inClan(s, c, p));
        const other = (p) => clanOfSt(s, stOf(s, p));
        const king = desc.find((p) => other(p) !== c && other(p).ruler === p.id && livingClans(s).includes(other(p)));
        if (king) {
          unionCrowns(s, c, other(king), king, prev);
          continue;
        }
        const h = desc.sort((a, b) => (b.sex === 'm') - (a.sex === 'm') || a.born - b.born)[0];
        const seat = s.settlements.filter((t) => t.clan === c.id && t.pop && !t.nomad).sort((a, b) => b.pop - a.pop)[0];
        if (h && seat) {
          const from = other(h);
          for (const q of [h, byId(s, h.partner), ...s.people.filter((q) => (q.mother === h.id || q.father === h.id) && ageYears(s, q) < 16)]) {
            if (!q || q.settle !== h.settle) continue;
            cancel(q);
            q.settle = seat.id;
            q.home = null;
            q.task = { type: 'homeward', tx: seat.x, ty: seat.y };
            q.path = null;
          }
          log(s, `With no heir at home, the ${c.name} sent for ${h.name}, of their late ruler's blood, from the ${from.name}.`, 'rule');
          heir = h;
          how = 'inherit';
        }
        // or one who fled when he lost his claim, and still has friends at home
        const ex = !heir && seat && exilesOf(s, c).filter((p) => ageYears(s, p) >= 16 && !p.unfree).sort((a, b) => a.claim.at - b.claim.at || a.id - b.id)[0];
        if (ex) {
          const from = kp(s, ex), y = Math.max(1, Math.round((s.tick - ex.claim.at) / YEAR));
          if (ex.claim.house && ex.claim.house !== c.house) {
            c.house = ex.claim.house;
            c.reign = 0;
          }
          delete ex.claim;
          moveCourt(s, ex, seat);
          log(s, `With no heir at home, the ${c.name} sent to the ${from.name} for ${ex.name}, ${y === 1 ? 'a year' : `${y} years`} in exile there, to come back and rule them.`, 'rule');
          lifeAdd(s, ex, 'claim', `Called home from exile to rule the ${c.name}.`);
          heir = ex;
          how = 'inherit';
          c.came = 'called home from exile';
        }
      }
      if (!heir) {
        heir = adults.reduce((a, b) => (respect(s, b) > respect(s, a) ? b : a));
        how = c.techs.chiefdom && prev ? 'quarrel' : 'chosen';
      }
      c.ruler = heir.id;
      c.rulerSince = s.tick;
      c.rulerTrait = traitOf(s, heir);
      const title = titleOf(s, c, heir);
      c.rulerTitle = title;
      if (c.techs.chiefdom) pardonOutlaws(s, c, heir);
      if (how === 'inherit' && !c.house) c.house = (c.deadKin && c.deadKin.name) || heir.name;
      if (how === 'inherit') log(s, `${fullName(s, heir)} succeeded as ${title.toLowerCase()} of the ${c.name}, the ${ordinal(++c.reign)} of the house of ${c.house}. ${heir.sex === 'f' ? 'She' : 'He'} is known as ${c.rulerTrait}.`, 'rule');
      else {
        c.house = c.techs.chiefdom ? heir.name : null;
        c.reign = 1;
        log(s, how === 'quarrel' ? `With no grown heir, the ${c.name} quarrelled over who should lead. ${heir.name} won and became ${title.toLowerCase()}. ${heir.sex === 'f' ? 'She' : 'He'} is known as ${c.rulerTrait}.` : `The ${c.name} now look to ${heir.name} as their ${title.toLowerCase()}. ${heir.sex === 'f' ? 'She' : 'He'} is known as ${c.rulerTrait}.`, 'rule');
        if (how === 'quarrel') {
          c.quarrelAt = s.tick;
          breakAway(s, c, heir);
        }
      }
      if (c.techs.chiefdom && prev) {
        // part of the old ruler's standing passes on: more of it to a son than to whoever won a quarrel
        c.hold = Math.max(5, Math.min(95, how === 'inherit' ? 22 + gripOf(c) * 0.55 : 38));
        if (!c.came) c.came = how === 'inherit' ? 'inherited' : how === 'quarrel' ? 'won a quarrel over it' : 'chosen';
        disputeCrown(s, c, heir, prev);
      }
    } else {
      // an elder's people grow into chiefdoms and kingdoms around them
      const title = titleOf(s, c, r);
      if (title !== c.rulerTitle) {
        if (title === 'Chief' && !c.house) {
          c.house = r.name;
          c.reign = 1;
        }
        log(s, title === 'Chief' ? `${r.name} is now chief of the ${c.name}, and the house of ${r.name} will rule after ${r.sex === 'f' ? 'her' : 'him'}.` : `${r.name} was crowned ${title.toLowerCase()} of the ${c.name}.`, 'rule');
        const rank = title === 'Chief' ? 'chief' : title === 'Elder' ? '' : 'king';
        if (rank && !(c.marked || (c.marked = {}))[rank]) {
          c.marked[rank] = 1;
          histMark(s, 'rule', rank === 'chief' ? `The ${c.name} gained a chief` : `${r.name} was crowned ${title.toLowerCase()} of the ${c.name}`);
        }
        c.rulerTitle = title;
      }
    }
    // the ruling house takes tribute from everyone's savings
    if (c.techs.chiefdom && c.ruler) {
      const ruler = rulerOf(s, c);
      if (!ruler) continue;
      const house = s.people.filter((p) => inClan(s, c, p) && (p === ruler || p.id === ruler.partner || p.mother === ruler.id || p.father === ruler.id || (ruler.mother && p.mother === ruler.mother)));
      const rate = (c.rulerTrait === 'greedy' ? 0.02 : 0.01) * (c.techs.law ? 0.8 : 1) * (0.7 + gripOf(c) * 0.006); // a ruler with a weak hold collects less
      let take = 0;
      for (const p of s.people) {
        if (!inClan(s, c, p) || house.includes(p) || !(p.wealth > 0)) continue;
        const t = p.wealth * rate;
        p.wealth -= t;
        take += t;
      }
      for (const p of house) p.wealth = (p.wealth || 0) + take / house.length;
      c.tribute = Math.round(take);
      c.nobles = house.map((p) => p.id);
    } else c.nobles = [];
  }
  for (const c of livingClans(s)) {
    if (!c.techs.chiefdom || !c.ruler) continue;
    const mine = s.settlements.filter((t) => t.clan === c.id && t.pop), r = rulerOf(s, c);
    gripDay(s, c, mine, mine.reduce((n, t) => n + t.pop, 0));
    lineDay(s, c);
    if (r) c.deadKin = { id: r.id, name: r.name, mother: r.mother, father: r.father }; // who the ruler's brothers are, for when he is gone
  }
  exilesDay(s);
}
// two peoples under one crown: the heir of one already rules the other
function unionCrowns(s, c, o, king, prev) {
  for (const t of s.settlements) if (t.clan === c.id) t.clan = o.id;
  for (const k in c.techs) o.techs[k] = true;
  for (const x of livingClans(s)) if (x.lord === c.id) x.lord = o.id;
  if (o.lord === c.id) delete o.lord;
  c.ruler = null;
  const blood = king.father === prev || king.mother === prev ? (king.sex === 'f' ? 'daughter' : 'son') : king.sex === 'f' ? 'granddaughter' : 'grandson';
  log(s, `With no heir at home, the ${c.name} took ${king.name}, ${blood} of their late ruler and ${(o.rulerTitle || 'chief').toLowerCase()} of the ${o.name}, as their ruler. The two peoples are now one realm under the ${o.name}.`, 'rule');
  histMark(s, 'rule', `The ${c.name} and the ${o.name} united under ${king.name}`);
}
const ordinal = (n) => (n === 1 ? 'first' : n === 2 ? 'second' : n === 3 ? 'third' : n === 4 ? 'fourth' : n === 5 ? 'fifth' : `${n}th`);
// in a quarrel over the succession, the settlement furthest from the ruler may go its own way
function breakAway(s, c, ruler) {
  const sts = s.settlements.filter((t) => t.clan === c.id && t.pop >= 15 && !t.nomad);
  if (sts.length < 3 || rnd(s) > 0.3) return;
  const seat = stOf(s, ruler);
  const far = sts.filter((t) => t !== seat).sort((a, b) => Math.hypot(b.x - seat.x, b.y - seat.y) - Math.hypot(a.x - seat.x, a.y - seat.y))[0];
  if (!far || Math.hypot(far.x - seat.x, far.y - seat.y) < 35) return;
  const n = newClan(s, c.id);
  n.god = c.god;
  far.clan = n.id;
  s.rel = s.rel || {};
  s.rel[relKey(c, n)] = { t: 0.5, truce: 0, raids: 0, taken: 0 };
  log(s, `${far.name} would not accept ${ruler.name} and broke away. Its people now call themselves the ${n.name}.`, 'rule');
  histMark(s, 'rule', `${far.name} broke away as the ${n.name}`);
}

// ---- the hold of a ruler on the realm ----
// A crown is only as strong as the men who obey it. Victories, full barns and quiet years make a ruler's
// word heavy; defeats, hunger, angry towns and a crown taken by force make it light. A firm hold passes in
// part to the heir. A ruler whose hold is slipping collects less, is defied more readily by his lords, and
// leaves a throne that others think they can take.
const HOLD_WORD = (h) => (h >= 70 ? 'firm' : h >= 50 ? 'steady' : h >= 32 ? 'shaky' : 'slipping');
const gripOf = (c) => (c.hold == null ? 50 : c.hold);
function gripDay(s, c, mine, pop) {
  const r = rulerOf(s, c);
  if (!r) return;
  const years = (s.tick - (c.rulerSince || s.tick)) / YEAR;
  const unrest = mine.reduce((n, t) => n + (t.unrest || 0) * t.pop, 0) / Math.max(1, pop);
  const hungry = mine.reduce((n, t) => n + (t.hungry ? t.pop : 0), 0) / Math.max(1, pop);
  let to = 50 + { just: 8, wise: 6, pious: 4, bold: 2, cautious: 0, greedy: -8 }[c.rulerTrait || 'cautious'];
  to += Math.min(14, years) - unrest * 0.5 - hungry * 20;
  if (c.regent) to -= 15;
  if (c.usurper === c.ruler) to -= 12;
  if (c.triumphAt > s.tick - YEAR * 5) to += 14;
  if (c.beatenAt > s.tick - YEAR * 3) to -= 14;
  if (c.lord) to -= 6;
  c.hold = +(gripOf(c) + (Math.max(5, Math.min(95, to)) - gripOf(c)) * 0.06).toFixed(2);
}
// ---- the line of rulers ----
// Each people keeps the memory of who ruled it, how they came to it, and how they left it.
const LINE_MAX = 40;
const realmSize = (s, c) => s.settlements.reduce((n, t) => (t.clan === c.id && t.pop ? [n[0] + t.pop, n[1] + 1] : n), [0, 0]);
// the reign that has ended is written down, and a long one is summed up
function closeReign(s, c) {
  const L = c.kings, open = L && L.length && L[L.length - 1].to == null ? L[L.length - 1] : null;
  if (!open) return;
  const [pop, places] = realmSize(s, c), p = byId(s, open.id);
  open.to = s.tick;
  open.pop1 = pop;
  open.places1 = places;
  open.won = (c.fieldsWon || 0) - open.won0;
  open.lost = (c.fieldsLost || 0) - open.lost0;
  open.end = c.fell || (p ? (inClan(s, c, p) ? 'lost the rule' : 'left for another people') : 'died');
  c.fell = null;
  const y = Math.round((open.to - open.from) / YEAR);
  if (y < 10 || !isMine(c)) return;
  const size = pop > open.pop0 * 1.15 ? `grew from ${open.pop0} people to ${pop}` : pop < open.pop0 * 0.85 ? `shrank from ${open.pop0} people to ${pop}` : `stayed about as many, ${pop}`;
  const fights = [open.won ? `won ${open.won === 1 ? 'a battle' : `${open.won} battles`}` : '', open.lost ? `lost ${open.lost === 1 ? (open.won ? 'one' : 'a battle') : `${open.lost}${open.won ? '' : ' battles'}`}` : ''].filter(Boolean).join(' and ');
  log(s, `${open.name} had led the ${c.name} for ${y} years, and was known as ${open.trait}. In that time they ${size}${fights ? `, and ${fights}` : ''}.`, 'rule');
}
function lineDay(s, c) {
  const L = (c.kings = c.kings || []), cur = L[L.length - 1];
  if (cur && cur.to == null) {
    if (cur.id === c.ruler) {
      cur.title = c.rulerTitle;
      if (!c.regent) cur.trait = c.rulerTrait;
      return;
    }
    closeReign(s, c);
  }
  const [pop, places] = realmSize(s, c), r = rulerOf(s, c);
  if (r) L.push({ id: r.id, name: r.name, title: c.rulerTitle, trait: c.rulerTrait, house: c.house, from: L.length ? s.tick : c.rulerSince || s.tick, to: null, how: c.came || (L.length ? 'chosen' : c.reign > 1 ? 'inherited' : 'the first of the house'), pop0: pop, places0: places, won0: c.fieldsWon || 0, lost0: c.fieldsLost || 0 });
  c.came = null;
  if (L.length > LINE_MAX) L.splice(0, L.length - LINE_MAX);
}
// ---- claimants, civil wars and exiles ----
// An heir did not always inherit in peace. Brothers of the dead ruler, younger sons and great lords had
// claims or thought they had, and the weaker the heir and the hold of the crown, the likelier one of them
// was to try. Most were bought off with land, or fled to a foreign court. One with places behind him might
// raise his banner: the realm splits, its towns choose sides, and the two halves fight until one of the
// two is beaten, or both are too tired and the realm stays divided. An exile waits at his host's court,
// and a host who sees the throne at home grow weak may bring him back at the head of an army.
const CLAIM_P = +(process.env.CLAIM_P || 0.3), CIVIL_YEARS = 5, EXILE_YEARS = 30;
const civilOf = (s, c) => (s.wars || []).find((w) => w.civil && (w.a === c.id || w.b === c.id)) || null;
const claimFit = (s, p) => p && p.sex === 'm' && !p.unfree && !p.outlaw && ageYears(s, p) >= 17 && ageYears(s, p) < 60;
// how a man's claim looks to the great men: his blood, his age, his temper, his fights
function claimPower(s, c, p) {
  const a = ageYears(s, p), t = traitOf(s, p);
  let w = { bold: 1.4, greedy: 1.25, wise: 1, just: 0.9, pious: 0.8, cautious: 0.6 }[t];
  if (a < 22) w *= 0.8;
  if (a > 48) w *= 0.7;
  if (p.warRec) w *= 1 + Math.min(0.6, 0.25 * p.warRec.w);
  if (p.estate) w *= 1.4;
  return w;
}
function claimants(s, c, heir, prev) {
  const dead = { id: prev, mother: c.deadKin && c.deadKin.id === prev ? c.deadKin.mother : null, father: c.deadKin && c.deadKin.id === prev ? c.deadKin.father : null };
  const out = [];
  for (const p of s.people) {
    if (p === heir || p.id === c.regent || !claimFit(s, p) || !inClan(s, c, p)) continue;
    const kin = p.father === prev || p.mother === prev ? 'son' : (dead.father && p.father === dead.father) || (dead.mother && p.mother === dead.mother) ? 'brother' : p.estate && s.settlements[p.estate - 1] && s.settlements[p.estate - 1].holder === p.id ? 'lord' : null;
    if (kin) out.push({ p, kin, w: claimPower(s, c, p) * (kin === 'lord' ? 0.5 : 1) });
  }
  return out.sort((a, b) => b.w - a.w || a.p.id - b.p.id);
}
const KIN_SAY = { son: 'a younger son of the dead ruler', brother: 'brother of the dead ruler', lord: 'one of the great lords' };
// after a succession: does anyone dispute it?
function disputeCrown(s, c, heir, prev) {
  if (!c.techs.chiefdom || civilOf(s, c)) return;
  const best = claimants(s, c, heir, prev)[0];
  if (!best) return;
  const h = gripOf(c), age = ageYears(s, heir);
  const weak = (c.regent ? 1.8 : age < 22 ? 1.3 : 1) * (h >= 70 ? 0.5 : h >= 50 ? 0.9 : h >= 32 ? 1.4 : 2) * (c.techs.law ? 0.75 : 1);
  if (rnd(s) > Math.min(0.75, CLAIM_P * best.w * weak)) return;
  const { p, kin } = best, title = (c.rulerTitle || 'Chief').toLowerCase();
  if (raiseBanner(s, c, p, heir, KIN_SAY[kin], kin === 'lord')) return;
  // no town behind him: a place of his own to keep him quiet, or the road
  const seat = stOf(s, heir);
  const land = s.settlements.find((t) => t.clan === c.id && t.pop >= 20 && t !== seat && !t.holder && !t.nomad && !t.steppe);
  if (land && !p.estate && (c.rulerTrait === 'wise' || c.rulerTrait === 'just' || c.rulerTrait === 'cautious' || rnd(s) < 0.4)) {
    moveCourt(s, p, land);
    land.holder = p.id;
    land.lordSince = s.tick;
    land.pardonAt = s.tick; // content for now
    p.estate = land.id;
    log(s, `${p.name}, ${KIN_SAY[kin]}, said the rule of the ${c.name} should be his. ${c.regent ? 'The regent' : heir.name} bought him off with ${land.name} for an estate.`, 'rule');
    lifeAdd(s, p, 'claim', `Claimed the rule of the ${c.name}, and was given ${land.name} to give it up.`);
    c.hold = Math.max(5, gripOf(c) - 4);
    return;
  }
  if (goExile(s, c, p, `${p.name}, ${KIN_SAY[kin]}, spoke against ${heir.name} becoming ${title} of the ${c.name} and found no town to stand with him.`, false, kin === 'lord')) c.hold = Math.min(95, gripOf(c) + 3);
}
// a household moves: the man, his wife and his small children
function moveCourt(s, p, to) {
  const from = p.settle, w = byId(s, p.partner);
  const kids = s.people.filter((q) => (q.father === p.id || q.mother === p.id) && q.settle === from && ageYears(s, q) < 16);
  for (const q of [p, w && w.settle === from ? w : null, ...kids]) {
    if (!q || q.settle === to.id) continue;
    if (q !== p && (q.unfree || q.outlaw)) continue;
    cancel(q);
    q.settle = to.id;
    q.home = null;
    q.task = { type: 'homeward', tx: to.x, ty: to.y };
    q.path = null;
  }
}
// The realm splits. Each place stands with the claimant or with the ruler: the near ones follow the
// near lord, the angry ones follow whoever is against the crown.
function raiseBanner(s, c, p, heir, who, stranger) {
  const seat = stOf(s, heir), mine = s.settlements.filter((t) => t.clan === c.id && t.pop && !t.nomad && !t.steppe);
  if (mine.length < 2 || !seat.pop || seat.nomad || seat.steppe) return false;
  const pop = mine.reduce((n, t) => n + t.pop, 0), h = gripOf(c);
  const lead = (t) => (t.id === p.estate ? 40 : 0) + (t.id === p.settle ? 25 : 0) + (t.unrest || 0) + (t.defiant ? 30 : 0) + Math.min(30, t.pop * 0.5);
  const base = mine.filter((t) => t !== seat && t.pop >= 14).sort((a, b) => lead(b) - lead(a) || a.id - b.id)[0];
  if (!base) return false;
  const side = mine.filter((t) => {
    if (t === base) return true;
    if (t === seat) return false;
    const db = Math.hypot(t.x - base.x, t.y - base.y), ds = Math.hypot(t.x - seat.x, t.y - seat.y);
    const lord = t.holder && t.holder !== p.id ? (t.defiant ? 0.2 : -0.1) : 0;
    return rnd(s) < 0.5 + (ds - db) / (ds + db + 1) * 0.6 + ((t.unrest || 0) - 15) / 120 + (45 - h) / 150 + lord;
  });
  const behind = side.reduce((n, t) => n + t.pop, 0);
  if (behind < pop * 0.2 || behind < 25) return false;
  const n = newClan(s, c.id);
  n.freeName = n.name; // what they will call themselves if they are never brought back
  n.name = `${c.name} of ${base.name}`;
  n.god = c.god;
  n.faith = c.faith;
  for (const k of ['house', 'coinFine', 'horses', 'met', 'heard', 'bynames', 'marked']) if (c[k] != null) n[k] = typeof c[k] === 'object' ? { ...c[k] } : c[k];
  moveCourt(s, p, base);
  if (p.estate) {
    const e = s.settlements[p.estate - 1];
    if (e && e.holder === p.id) endEstate(s, e);
  }
  for (const t of side) {
    t.clan = n.id;
    t.defiant = false;
  }
  if (stranger) n.house = p.name; // a great lord founds a house of his own
  n.ruler = p.id;
  n.rulerSince = s.tick;
  n.rulerTrait = traitOf(s, p);
  n.rulerTitle = titleOf(s, n, p);
  n.reign = 1;
  n.came = 'raised his banner';
  n.hold = 45;
  n.rebelOf = c.id;
  c.hold = Math.max(5, h - 12);
  s.rel = s.rel || {};
  s.rel[relKey(c, n)] = { t: 0.8, truce: 0, raids: 0, taken: 0 };
  s.wars = s.wars || [];
  s.wars.push({ id: (s.nextWar = (s.nextWar || 0) + 1), a: n.id, b: c.id, goal: 'throne', civil: true, target: seat.id, claimant: p.id, at: s.tick, score: 0, camp: 0, lastCamp: 0, men0: menOf(s, n), lost: 0 });
  const names = side.filter((t) => t !== base).map((t) => t.name);
  log(s, `Civil war among the ${c.name}. ${p.name}, ${who}, would not have ${heir.name} for ${(c.rulerTitle || 'chief').toLowerCase()} and raised his banner at ${base.name}.${names.length ? ` ${andList(names)} ${names.length === 1 ? 'stands' : 'stand'} with him,` : ' It stands alone with him,'} ${behind} people against ${pop - behind}.`, 'rule');
  histMark(s, 'war', `Civil war among the ${c.name}`);
  lifeAdd(s, p, 'claim', `Raised his banner at ${base.name} and claimed the rule of the ${c.name}.`);
  return true;
}
// a day of a civil war (called from warsDay): true when it is over
function civilDay(s, w, a, b) {
  const rebels = s.settlements.filter((t) => t.clan === a.id && t.pop), loyal = s.settlements.filter((t) => t.clan === b.id && t.pop);
  const p = byId(s, w.claimant), r = rulerOf(s, b);
  if (w.crowned) return endCivil(s, w, a, b, w.crowned);
  if (!rebels.length) return endCivil(s, w, a, b, 'crown');
  if (!loyal.length) return endCivil(s, w, a, b, 'claimant');
  if (!p || !inClan(s, a, p)) {
    // the claimant is dead: his cause dies with him, unless a grown son takes it up
    const son = s.people.filter((q) => q.father === w.claimant && claimFit(s, q) && inClan(s, a, q)).sort((x, y) => x.born - y.born)[0];
    if (!son) return endCivil(s, w, a, b, 'crown', 'dead');
    w.claimant = son.id;
    a.ruler = son.id;
    a.rulerSince = s.tick;
    a.rulerTrait = traitOf(s, son);
    a.rulerTitle = titleOf(s, a, son);
    a.regent = a.minorSince = null;
    a.came = 'took up his father\'s claim';
    log(s, `The claimant of the ${b.name} is dead, but his son ${son.name} has taken up the claim and fights on.`, 'rule');
    return false;
  }
  // the ruler is dead without a child to follow: there is nobody left to fight for
  if (!r && !s.people.some((q) => (q.father === b.ruler || q.mother === b.ruler) && inClan(s, b, q))) return endCivil(s, w, a, b, 'claimant', 'dead');
  if ((s.raids || []).some((q) => !q.done && q.war === w.id)) return false;
  if (w.score <= -5) return endCivil(s, w, a, b, 'crown');
  if (w.score >= 5) return endCivil(s, w, a, b, 'claimant');
  if ((s.tick - w.at) / YEAR >= CIVIL_YEARS || (w.men0 && w.lost > w.men0 * 0.45)) return endCivil(s, w, a, b, Math.abs(w.score) < 2 ? 'split' : w.score > 0 ? 'claimant' : 'crown');
  // towns go over to the side that is winning
  if (Math.abs(w.score) >= 2 && rnd(s) < 0.06) {
    const [from, to, list, oth] = w.score > 0 ? [b, a, loyal, rebels] : [a, b, rebels, loyal];
    const seat = seatOf(s, from);
    const t = list.filter((x) => x !== seat && !x.nomad).sort((x, y) => Math.min(...oth.map((o) => Math.hypot(o.x - x.x, o.y - x.y))) - Math.min(...oth.map((o) => Math.hypot(o.x - y.x, o.y - y.y))))[0];
    if (t) {
      t.clan = to.id;
      log(s, `${t.name} opened its gates to ${(rulerOf(s, to) || {}).name || `the ${to.name}`}: it no longer believes the ${from.name} can win.`, 'war');
    }
  }
  return false;
}
// the end of a civil war: one side wins the whole realm, or it stays split
// a ruler of the old house is the next of its line; one of another house begins his own
function newHouse(c, house) {
  if (house && house !== c.house) {
    c.house = house;
    c.reign = 1;
  } else c.reign = (c.reign || 0) + 1;
}
function endCivil(s, w, a, b, how, dead) {
  const p = byId(s, w.claimant), old = rulerOf(s, b), years = Math.round((s.tick - w.at) / YEAR);
  const ran = `after ${years < 1 ? 'a few months' : years === 1 ? 'a year' : `${years} years`} of war`;
  for (const r of s.raids || []) if (r.war === w.id && !r.done && how !== 'split') {
    r.done = true;
    for (const id of r.party) {
      const q = byId(s, id);
      if (!q || !q.task || q.task.raid !== r.id) continue;
      const home = stOf(s, q);
      q.task = { type: 'homeward', tx: home.x, ty: home.y };
      q.path = null;
    }
  }
  const rel = (s.rel[relKey(a, b)] = s.rel[relKey(a, b)] || { t: 0, truce: 0, raids: 0, taken: 0 });
  if (how === 'split') {
    const was = a.name;
    a.name = a.freeName || a.name;
    delete a.rebelOf;
    rel.t = 0.3;
    rel.truce = s.tick + YEAR * 8;
    rel.treaty = { until: rel.truce, at: s.tick, by: 0 };
    a.hold = Math.max(gripOf(a), 50);
    log(s, `Neither side could win. ${ran.charAt(0).toUpperCase() + ran.slice(1)} the realm of the ${b.name} stays divided: ${p ? p.name : 'the claimant'} rules the ${was} as a people of their own, the ${a.name}, and both sides swore to leave it so.`, 'rule');
    histMark(s, 'rule', `The ${b.name} split in two: the ${a.name}`);
    return true;
  }
  // the realm is whole again under its old name
  const title = b.rulerTitle || 'Chief';
  if (a.lord === b.id) delete a.lord;
  if (b.lord === a.id) delete b.lord;
  for (const x of livingClans(s)) if (x.lord === a.id) x.lord = b.id;
  for (const t of s.settlements) if (t.clan === a.id) {
    t.clan = b.id;
    t.conquered = null;
  }
  a.ruler = a.regent = a.minorSince = null;
  delete a.rebelOf;
  if (how === 'claimant' && p) {
    b.ruler = p.id;
    b.rulerSince = s.tick;
    b.rulerTrait = traitOf(s, p);
    b.rulerTitle = titleOf(s, b, p);
    b.regent = b.minorSince = null;
    b.usurper = p.id;
    b.came = 'won it in a civil war';
    newHouse(b, a.house);
    b.hold = 45;
    b.triumphAt = s.tick;
    const seat = s.settlements[w.target - 1];
    if (seat && seat.pop && seat.clan === b.id) moveCourt(s, p, seat);
    let fate = '';
    if (dead || !old) fate = '';
    else if (ageYears(s, old) < 16) {
      b.fell = 'put aside as a child';
      fate = ` The child ${old.name} was spared and sent back to ${hisHer(old)} kin.`;
    } else if (rnd(s) < 0.4) {
      b.fell = 'killed in a civil war';
      fate = ` ${old.name} was killed.`;
      die(s, old, 'was killed when the realm fell to a rival', true);
    } else if (goExile(s, b, old, '', true)) {
      b.fell = 'driven into exile';
      fate = ` ${old.name} got away to ${stOf(s, old).name}, among the ${kp(s, old).name}.`;
    } else {
      b.fell = 'made to give up the rule';
      fate = ` ${old.name} was made to swear never to rule again.`;
    }
    log(s, dead
      ? `${title} ${b.lastName || ''} of the ${b.name} is dead and left no child. The great men sent to ${p.name}, who had fought for the rule, and the civil war is over.`.replace('  ', ' ')
      : `The civil war of the ${b.name} is over. ${ran.charAt(0).toUpperCase() + ran.slice(1)} ${p.name} rules the whole realm.${fate}`, 'rule');
    histMark(s, 'rule', `${p.name} won the rule of the ${b.name}`);
    lifeAdd(s, p, 'claim', `Won the civil war, and the rule of the ${b.name}.`);
    return true;
  }
  b.triumphAt = s.tick;
  b.hold = Math.min(95, gripOf(b) + 15);
  let fate = '';
  if (p && inClan(s, b, p)) {
    const hard = b.rulerTrait === 'bold' || b.rulerTrait === 'greedy' ? 0.65 : b.rulerTrait === 'just' || b.rulerTrait === 'pious' ? 0.2 : 0.4;
    if (rnd(s) < hard) {
      fate = ` ${p.name} was taken and put to death.`;
      die(s, p, 'was put to death for raising war against his ruler', true);
    } else if (goExile(s, b, p, '', true, a.house !== b.house)) fate = ` ${p.name} got away to ${stOf(s, p).name}, among the ${kp(s, p).name}.`;
    else fate = ` ${p.name} knelt and was pardoned.`;
  }
  log(s, `The civil war of the ${b.name} is over. ${dead ? 'The claimant is dead, and' : `${ran.charAt(0).toUpperCase() + ran.slice(1)}`} his towns came back to ${old ? `${title.toLowerCase()} ${old.name}` : 'the realm'}.${fate}`, 'rule');
  histMark(s, 'rule', `The ${b.name} are one realm again`);
  return true;
}
// a man who lost a throne goes to a foreign court, to one that has no love for his own people if he can
function goExile(s, c, p, why, quiet, stranger) {
  const at = stOf(s, p);
  let host = null, best = 0;
  for (const o of livingClans(s)) {
    if (o === c || o.rebelOf || !o.techs.chiefdom || o.lord === c.id || c.lord === o.id || isAlly(s, o, c)) continue;
    const seat = seatOf(s, o);
    if (!seat || !seat.pop || seat.nomad || seat.steppe) continue;
    const d = Math.hypot(seat.x - at.x, seat.y - at.y);
    if (d > 150 || (!c.techs.canoes && regionAt(s, seat.x, seat.y) !== regionAt(s, at.x, at.y))) continue;
    const v = (1 - d / 200) * (0.6 + ((s.rel[relKey(o, c)] || {}).t || 0));
    if (v > best) [host, best] = [o, v];
  }
  if (!host) return false;
  if (p.estate) {
    const e = s.settlements[p.estate - 1];
    if (e && e.holder === p.id) endEstate(s, e);
    delete p.estate;
  }
  const seat = seatOf(s, host), ru = rulerOf(s, host);
  moveCourt(s, p, seat);
  p.claim = { c: c.id, at: s.tick, house: stranger ? p.name : c.house };
  if (!quiet) log(s, `${why} He fled to ${seat.name}, to the court of ${host.rulerTitle || 'Chief'} ${ru.name} of the ${host.name}.`, 'rule');
  lifeAdd(s, p, 'claim', `Fled into exile at ${seat.name}, among the ${host.name}, still claiming the rule of the ${c.name}.`);
  const rel = (s.rel[relKey(host, c)] = s.rel[relKey(host, c)] || { t: 0, truce: 0, raids: 0, taken: 0 });
  rel.t = Math.min(1, rel.t + 0.1); // his old people do not like to see him fed there
  return true;
}
// who would follow if the ruler died today
function nextInLine(s, c) {
  const r = rulerOf(s, c);
  if (!r || !c.techs.chiefdom) return null;
  const pickOne = (list) => list.sort((a, b) => (b.sex === 'm') - (a.sex === 'm') || a.born - b.born)[0];
  const home = s.people.filter((p) => p !== r && !p.unfree && inClan(s, c, p));
  const kids = home.filter((p) => p.father === r.id || p.mother === r.id);
  const p = pickOne(kids.filter((q) => ageYears(s, q) >= 16)) || pickOne(kids) || pickOne(home.filter((q) => ageYears(s, q) >= 16 && !q.outlaw && ((r.father && q.father === r.father) || (r.mother && q.mother === r.mother))));
  if (!p) return null;
  const kin = p.father === r.id || p.mother === r.id ? kidWord(p) : p.sex === 'f' ? 'sister' : 'brother';
  return { name: p.name, kin, age: Math.floor(ageYears(s, p)) };
}
// the throne and its fortunes, for the People page (read only)
function crownView(s, c) {
  if (!c.techs.chiefdom || !rulerOf(s, c)) return null;
  const w = civilOf(s, c), y = (t) => Math.floor(t / YEAR);
  const other = w && s.clans[(w.a === c.id ? w.b : w.a) - 1], ru = other && rulerOf(s, other);
  const how = w ? (w.a === c.id ? w.score : -w.score) : 0;
  return {
    hold: HOLD_WORD(gripOf(c)), grip: Math.round(gripOf(c)), heir: nextInLine(s, c),
    civil: w ? { rival: ru ? ru.name : other.name, at: ru ? stOf(s, ru).name : null, years: y(s.tick - w.at), going: how > 0 ? 'going well for them' : how < 0 ? 'going badly for them' : 'in the balance', people: realmSize(s, other)[0] } : null,
    exiles: exilesOf(s, c).map((p) => ({ name: p.name, place: stOf(s, p).name, among: kp(s, p).name })),
    guests: s.people.filter((p) => p.claim && inClan(s, c, p) && s.clans[p.claim.c - 1]).map((p) => ({ name: p.name, of: s.clans[p.claim.c - 1].name })),
    line: (c.kings || []).slice(-14).reverse().map((k) => {
      const [pop, places] = k.to == null ? realmSize(s, c) : [k.pop1, k.places1];
      return {
        name: `${k.title || 'Chief'} ${k.name}`, trait: k.trait, from: y(k.from), to: k.to == null ? null : y(k.to), years: y((k.to == null ? s.tick : k.to) - k.from),
        how: k.how, end: k.to == null ? null : k.end, pop0: k.pop0, pop, places0: k.places0, places,
        won: k.to == null ? (c.fieldsWon || 0) - k.won0 : k.won, lost: k.to == null ? (c.fieldsLost || 0) - k.lost0 : k.lost,
      };
    }),
  };
}
const exilesOf = (s, c) => s.people.filter((p) => p.claim && p.claim.c === c.id);
// a throne that looks ready to fall
const throneWeak = (s, c) => !!(c.regent || civilOf(s, c) || gripOf(c) < 38 || (c.rulerSince > s.tick - YEAR * 1.5));
function exilesDay(s) {
  const live = livingClans(s);
  for (const p of s.people) {
    if (!p.claim) continue;
    const c = s.clans[p.claim.c - 1], host = kp(s, p);
    if (!live.includes(c) || host === c || p.unfree || p.outlaw || ageYears(s, p) > 65 || s.tick - p.claim.at > YEAR * EXILE_YEARS) {
      delete p.claim;
      continue;
    }
    // the host brings him home with an army, in the season for it, when the throne there is weak
    const rel = (s.rel[relKey(host, c)] = s.rel[relKey(host, c)] || { t: 0, truce: 0, raids: 0, taken: 0 });
    if (!isState(host) || host.regent || civilOf(s, host) || host.lord === c.id || c.lord === host.id || !throneWeak(s, c)) continue;
    if (warBetween(s, host, c) || isAlly(s, host, c) || s.tick < rel.truce || (rel.treaty && s.tick < rel.treaty.until) || !campaignSeason(s, host)) continue;
    if (s.wars && s.wars.some((w) => w.a === host.id)) continue;
    const seat = seatOf(s, c), ours = realmSize(s, host)[0], theirs = realmSize(s, c)[0];
    if (!seat || !seat.pop || ours < theirs * 0.6) continue;
    const from = s.settlements.filter((t) => t.clan === host.id && t.pop && !t.nomad).sort((a, b) => Math.hypot(a.x - seat.x, a.y - seat.y) - Math.hypot(b.x - seat.x, b.y - seat.y))[0];
    if (!from || Math.hypot(from.x - seat.x, from.y - seat.y) >= 90 || (!host.techs.canoes && regionAt(s, from.x, from.y) !== regionAt(s, seat.x, seat.y))) continue;
    if (rnd(s) > 0.06 * (host.rulerTrait === 'bold' ? 1.8 : host.rulerTrait === 'cautious' ? 0.4 : 1) * (0.5 + rel.t)) continue;
    const w = { id: (s.nextWar = (s.nextWar || 0) + 1), a: host.id, b: c.id, goal: 'throne', claimant: p.id, target: seat.id, at: s.tick, score: 0, camp: 1, lastCamp: s.tick, men0: menOf(s, host), lost: 0 };
    (s.wars = s.wars || []).push(w);
    const y = Math.max(1, Math.round((s.tick - p.claim.at) / YEAR)), hr = rulerOf(s, host);
    log(s, `${host.rulerTitle || 'Chief'} ${hr.name} of the ${host.name} declared war on the ${c.name}, to bring ${p.name} home after ${y === 1 ? 'a year' : `${y} years`} in exile and make him their ruler. ${c.regent ? 'A child is on their throne' : 'Their ruler sits badly'}, and the exile has friends there still.`, 'war');
    histMark(s, 'war', `War: the ${host.name} for the exile ${p.name}`);
    launchWar(s, host, from, seat, rel, w);
  }
}
// the exile comes home behind foreign spears, and owes them for it
function crownExile(s, w, a, b) {
  const p = byId(s, w.claimant), seat = s.settlements[w.target - 1], old = rulerOf(s, b);
  if (!p || !seat || !seat.pop) return '';
  const house = p.claim ? p.claim.house : null;
  moveCourt(s, p, seat);
  delete p.claim;
  b.regent = b.minorSince = null;
  b.ruler = p.id;
  b.rulerSince = s.tick;
  b.rulerTrait = traitOf(s, p);
  b.rulerTitle = titleOf(s, b, p);
  b.usurper = p.id;
  b.came = `came home from exile with the ${a.name}`;
  newHouse(b, house);
  b.hold = 38;
  const mine = seatOf(s, a), silver = Math.max(0, seat.chest || 0) * 0.3;
  if (mine && silver > 0) {
    seat.chest -= silver;
    mine.chest = (mine.chest || 0) + silver;
  }
  makeAlly(s, a, b, 'pact'); // (first, so that the fallen ruler does not flee to the very people who threw him out)
  let fate = '';
  if (old && old !== p && ageYears(s, old) >= 16) {
    if (goExile(s, b, old, '', true)) {
      b.fell = 'driven into exile';
      fate = `; ${old.name} is the exile now, at ${stOf(s, old).name}`;
    } else b.fell = 'made to give up the rule';
  } else if (old) b.fell = 'put aside as a child';
  lifeAdd(s, p, 'claim', `Came home from exile with an army of the ${a.name}, and rules the ${b.name}.`);
  histMark(s, 'rule', `${p.name} came home to rule the ${b.name}`);
  return `${p.name} is home from exile and rules the ${b.name}, sworn to stand with the ${a.name}${silver >= 1 ? ` and ${Math.round(silver)} silver the poorer for their help` : ''}${fate}`;
}

// Belief. Each group worships its own god. People's devotion grows with shrines, temples and
// priests, and in hard times (sickness, hunger, raids), and fades a little with philosophy. Devout
// people are a little more content, and the spirit's faith comes from them. Once a year, after the
// harvest, every place with a shrine holds a festival: everyone gathers at the square to feast. A
// harvest home lasts a few days, not the whole autumn: the ploughing and sowing wait for nobody.
const FEAST_LEN = +(process.env.FEAST_LEN || 0.15); // how much of the autumn the festival takes once the plough is in (before it, all of it)
const godOf = (s, c) => (c.god = c.god || (c.parent && s.clans[c.parent - 1] && s.clans[c.parent - 1].god) || GODS[Math.floor(hash(c.id, 909, s.seed) * GODS.length)]);
const hasCivic = (s, st, kind) => s.buildings.some((b) => b.built && b.settle === st.id && b.type === kind);
function beliefDay(s) {
  let sum = 0, n = 0;
  const priests = {}, holy = {};
  for (const p of s.people) if (p.job === 'priest') priests[p.settle] = (priests[p.settle] || 0) + 1;
  for (const b of s.buildings) if (b.built && (b.type === 'shrine' || b.type === 'temple')) (holy[b.settle] = holy[b.settle] || {})[b.type] = true;
  for (const c of livingClans(s)) woesDay(s, c);
  for (const st of s.settlements) {
    if (!st.pop) continue;
    const c = clanOfSt(s, st), h = holy[st.id] || {};
    godOf(s, c);
    keeperDay(s, st, c, h.shrine || h.temple);
    let aim = 35 + (c.techs.burial ? 8 : 0) + (h.shrine ? 8 : 0) + (st.barrow ? 4 : 0) + (st.henge ? 8 : 0) + (h.temple ? 12 : 0) + (st.cathedral ? 12 : 0) + (st.holyFame >= 25 ? 6 : 0) + Math.min(15, (priests[st.id] || 0) * 6);
    if (st.keeper) aim += 3;
    if (st.outbreak) aim += 15; // the frightened pray
    if (st.food / st.pop < 3) aim += 10;
    if (st.raided && s.tick - st.raided < DAY * 3) aim += 8;
    if (trait(s, c) === 'pious') aim += 8;
    if (c.techs.philosophy) aim -= 10;
    aim += (trustOf(c) - 55) * 0.25; // a god that fails its people is prayed to less
    st.pietyAim = aim;
  }
  feastsDay(s, holy);
  for (const p of s.people) {
    const st = stOf(s, p);
    if (!st || !st.pop) continue;
    if (p.piety == null) p.piety = 40 + rnd(s) * 30;
    const aim = (st.pietyAim || 45) + (hash(p.id, 911, s.seed) - 0.5) * 30; // some are more devout than others
    p.piety = +(p.piety + (aim - p.piety) * 0.05).toFixed(1);
    sum += p.piety;
    n++;
  }
  s.piety = n ? sum / n : 50;
}

// ---- trust in the gods ----
// A people judges its god by how its troubles end. All year the troubles it meets are noted (hunger,
// sickness, war, killing cold, drought) and those they kill are counted; in spring the reckoning is
// made. A people that begins to doubt first thinks it has given too little, and makes a great offering.
// If that does not help either, it turns to another god: one a neighbour does well by, or one better
// suited to the trouble. The old god is not cast out but kept in second place, as the old peoples did.
const trustOf = (c) => c.trust ?? 55;
const woeOfDeath = (cause) => (SICK_NAMES.has(cause) ? 'sickness' : /raid|defending|siege|storming|battle/.test(cause) ? 'war' : /cold/.test(cause) ? 'cold' : /hunger|famine/.test(cause) ? 'hunger' : null);
function woesDay(s, c) {
  const W = (c.woes = c.woes || {}), met = (k) => (W[k] = W[k] || 0);
  const sts = s.settlements.filter((t) => t.clan === c.id && t.pop);
  const w = weatherNow(s);
  if (w === 'drought' && wxFor(s, c)) met('drought');
  if (w === 'harsh' && wxFor(s, c)) met('cold');
  for (const t of sts) {
    if (t.outbreak) met('sickness');
    if (t.food < t.pop) met('hunger');
    if (t.raided && s.tick - t.raided < DAY) met('war');
  }
  const yr = Math.floor(s.tick / YEAR);
  if (seasonOf(s) !== 0 || c.trustYear === yr) return;
  c.trustYear = yr;
  const pop = sts.reduce((n, t) => n + t.pop, 0);
  const share = Object.fromEntries(Object.entries(W).map(([k, n]) => [k, n / Math.max(1, pop)]));
  // the thirst itself kills nobody: a drought is judged by the hunger that follows it
  if (share.drought != null) share.drought = Math.max(share.drought, share.hunger || 0);
  c.woes = {};
  if (pop < 8) return;
  const god = godOf(s, c), { trust, worst } = reckon(god, trustOf(c), share);
  c.trust = +trust.toFixed(1);
  if (worst) c.woe = { k: worst, at: s.tick };
  if (c.trust >= 38 || !c.woe || !c.techs.burial) return;
  if (!(c.offerAt > s.tick - YEAR * 6)) {
    // the first thought: we have given too little
    c.offerAt = s.tick;
    c.trust = Math.min(60, c.trust + 12);
    // (out of what they can spare: a handful of people in spring gives a token, not its seed corn)
    for (const t of sts) t.food -= Math.min(t.pop * 0.5, Math.max(0, t.food - t.pop * 5) * 0.1);
    for (const t of sts) if (t.beasts && !t.steppe && t.beasts[mainBeast(t)] >= 6) t.beasts[mainBeast(t)] -= 1; // and one beast, the best of the herd
    if (isMine(c) || pop >= 150) log(s, `After ${WOES[c.woe.k].after}, the ${c.name} feared they had given ${god} too little. They killed their best beasts at the shrine and prayed for ${WOES[c.woe.k].for}.`, 'faith');
  } else if (c.trust < 28 && faithOfClan(s, c).old && !(c.turnAt > s.tick - YEAR * 25) && rnd(s) < 0.35) turnToGod(s, c, sts);
}
function turnToGod(s, c, sts) {
  const was = godOf(s, c), woe = c.woe.k, list = [];
  // what the neighbours swear by: the better they fare under a god, the more it is worth trying
  for (const o of livingClans(s)) {
    if (o === c || godOf(s, o) === was || !faithOfClan(s, o).old || trustOf(o) < 50) continue;
    if (!s.settlements.some((t) => t.clan === o.id && t.pop && sts.some((m) => Math.hypot(t.x - m.x, t.y - m.y) < 60))) continue;
    const rel = s.rel && s.rel[relKey(c, o)];
    list.push({ god: o.god, from: o, w: (trustOf(o) / 50) * (godInfo(o.god) && godInfo(o.god).helps.includes(woe) ? 2 : 1) * (rel && (rel.wed || rel.ally) ? 1.5 : 1) });
  }
  // or a god seen in a dream, who answers to just this trouble
  const fit = GODS.filter((g) => g !== was && godInfo(g).helps.includes(woe));
  list.push({ god: pick(s, fit), w: 0.8 });
  const to = pickBy(s, list, (q) => q.w), old = faithOfClan(s, c), nf = oldFaith(s, to.god);
  c.gods = [was, ...(c.gods || []).filter((g) => g !== was && g !== to.god)].slice(0, 3);
  c.god = to.god;
  c.faith = nf.id;
  c.trust = 55;
  for (const t of sts) {
    const fs = faithsAt(s, t);
    if (!fs[old.id]) continue;
    fs[nf.id] = (fs[nf.id] || 0) + fs[old.id];
    delete fs[old.id];
  }
  c.turned = (c.turned || 0) + 1;
  c.turnAt = s.tick; // a people does not change its god twice in one generation
  log(s, `After ${WOES[woe].after}, the ${c.name} lost trust in ${was}. ${to.from ? `They saw that the ${to.from.name} fared better under ${to.god}, and now pray there first` : `Their keepers dreamed of ${to.god}, and now pray there first`}. ${cap1(was)} keeps a smaller place at the shrine.`, 'faith');
  histMark(s, 'rule', `The ${c.name} turned to ${to.god}`);
}

// ---- the keeper of the shrine ----
// Every shrine is kept by one of the place's elders: someone devout and respected, who tends the fire,
// speaks the prayers and leads the feasts. It is no trade; a keeper works like everyone else.
function keeperDay(s, st, c, shrine) {
  if (!shrine || st.nomad) {
    st.keeper = 0;
    return;
  }
  const now = st.keeper && byId(s, st.keeper);
  if (now && now.settle === st.id) return;
  if (st.keeper) {
    st.keeper = 0; // the shrine stands without a keeper until tomorrow
    return;
  }
  let best = null, sc = 0;
  for (const p of s.people) {
    if (p.settle !== st.id || p.unfree || p.outlaw || p.id === c.ruler) continue;
    const a = ageYears(s, p);
    if (a < 30) continue;
    const v = (p.piety ?? 50) + Math.min(a, 65) * 0.6 + (p.job === 'priest' ? 30 : 0);
    if (v > sc) {
      sc = v;
      best = p;
    }
  }
  if (!best) return;
  st.keeper = best.id;
  lifeAdd(s, best, 'faith', `Became keeper of the shrine at ${st.name}.`);
  if (isMine(c) && !st.keeperTold) {
    st.keeperTold = true;
    log(s, `${best.name} of ${st.name} was chosen to keep the shrine: to tend its fire, speak the prayers to ${godOf(s, c)} and lead the feasts.`, 'faith');
  }
}

// ---- the feasts of the year ----
// Harvest home, the midwinter fires, and the god's own great feast. All but harvest home are held at
// dusk, so they cost food but no work. What is on the table depends on the stores: a rich feast is
// talked about for days, a thin one is a sad thing, and in a hungry year there is none. To the great
// feast the neighbours are asked, and peoples who have eaten together are slower to quarrel.
const FEAST_DUSK = DUSK, FEAST_NIGHT = 0.8; // when an evening feast begins and ends (part of the day)
function feastsDay(s, holy) {
  const se = seasonOf(s), day = s.tick - (s.tick % DAY);
  for (const c of livingClans(s)) {
    const f = feastsOf(godOf(s, c)).find((q) => q.season === se);
    if (!f) continue;
    const mine = isMine(c), held = [];
    let lean = 0, fat = 0;
    const guests = new Set();
    for (const st of s.settlements) {
      if (!st.pop || st.clan !== c.id || st.pop < 10 || st.nomad || !holy[st.id]) continue;
      st.feastFat = feastFat(st.food / st.pop);
      if (se === 2) {
        st.feastFrom = s.tick;
        st.feastLen = fieldAge(c) ? FEAST_LEN : 1; // a village of garden plots can spare the autumn for it
        st.feastUntil = s.tick + Math.round(DAY * st.feastLen);
        const feast = Math.min(st.food * 0.2, st.pop * 0.5);
        st.food -= feast;
      } else {
        if (st.feastFat <= 0) {
          lean++; // nothing to feast on
          continue;
        }
        st.feastFrom = day + Math.round(DAY * FEAST_DUSK);
        st.feastUntil = day + Math.round(DAY * FEAST_NIGHT);
        st.feastLen = FEAST_NIGHT - FEAST_DUSK;
        const feast = st.pop * (f.great ? 0.35 : 0.2) * st.feastFat;
        st.food -= feast;
        // what is eaten at the feast is not eaten at home
        const fill = (feast / st.pop) * 12 * fxOf(c).meal;
        for (const p of s.people) if (p.settle === st.id) p.hunger = Math.min(100, p.hunger + fill);
      }
      st.feastName = f.name;
      st.feastSeason = se;
      held.push(st);
      fat += st.feastFat;
      if (f.great && st.feastFat >= 0.5) for (const g of feastGuests(s, c, st)) guests.add(g);
    }
    if (!held.length) {
      if (lean && mine) log(s, `The stores are too low for ${f.name}. The fires were lit, but there was nothing to share round them.`, 'faith');
      continue;
    }
    fat /= held.length;
    const seen = (c.feastTold = c.feastTold || {});
    const thin = fat < 0.35;
    const last = c.feastSay == null ? -1e9 : c.feastSay;
    // a feast is told when there is something to tell: the first of its name, a thin year, guests from abroad
    if (mine && (!seen[f.name] || (s.tick - last > YEAR * 4 && (thin || guests.size)))) {
      seen[f.name] = true;
      c.feastSay = s.tick;
      const where = held.length === 1 ? held[0].name : `${held.length} places`;
      log(s, `The ${c.name} held ${f.name}${/of/.test(f.name) && !godInfo(c.god) ? '' : ` for ${c.god}`} in ${where}${thin ? '. It was a thin feast: the stores are low, and nobody asked for more' : guests.size ? `, and the ${andList([...guests].map((g) => g.name))} came as guests. Peoples who eat together are slower to quarrel` : f.great ? ', the greatest feast of their year' : ''}.`, 'faith');
    } else {
      s.dayTally = s.dayTally || {};
      s.dayTally.feasts = (s.dayTally.feasts || 0) + held.length;
    }
  }
}
// who comes to a great feast from other peoples: those near, not at each other's throats, who keep old gods
// too or the same faith. The quarrel between them cools.
function feastGuests(s, c, st) {
  const out = [], f = faithOfClan(s, c);
  for (const o of livingClans(s)) {
    if (o === c) continue;
    const g = faithOfClan(s, o), rel = s.rel && s.rel[relKey(c, o)];
    if (!rel || rel.t >= 0.7 || !(g === f || (g.old && f.old)) || warBetween(s, c, o)) continue;
    if (!s.settlements.some((t) => t.clan === o.id && t.pop && !t.nomad && Math.hypot(t.x - st.x, t.y - st.y) < 30)) continue;
    if (rel.guestYear !== Math.floor(s.tick / YEAR)) {
      rel.guestYear = Math.floor(s.tick / YEAR);
      rel.t = Math.max(0, rel.t - 0.05);
    }
    out.push(o);
  }
  return out;
}
// where someone stands at a feast: in a ring round the fire, wider for a bigger place
function feastSpot(s, st) {
  const a = rnd(s) * Math.PI * 2, r = 1.9 + Math.sqrt(rnd(s)) * (0.8 + Math.sqrt(st.pop) * 0.16);
  return { x: st.x + Math.cos(a) * r, y: st.y + Math.sin(a) * r };
}
// While a people keeps its god's great feast, others who pray to the same god do not raid it
const godsPeace = (s, a, b) => !!a.faith && a.faith === b.faith && feastsOf(godOf(s, a)).some((f) => f.great && f.season === seasonOf(s));
// feasting now; and the good a feast does while people still talk about it (a thin one half as much)
const feasting = (s, st) => st.feastUntil > s.tick && !(st.feastFrom > s.tick);
const feastGlow = (s, st) => (st.feastUntil > s.tick - DAY * (3 - (st.feastLen || 1)) ? 0.5 + 0.5 * (st.feastFat ?? 1) : 0);

// ---- a ruler and a new faith ----
// When a new faith takes hold among a people whose ruler keeps another, the ruler must choose: let it be,
// or forbid it. Forbidden, it grows slowly near the ruler's seat, and now and then a believer dies for it.
// But the dead are remembered as martyrs, and those who flee carry the faith to the places that take them in.
function stanceYear(s, c, sts) {
  const ru = c.ruler && rulerOf(s, c), pop = sts.reduce((n, t) => n + t.pop, 0);
  if (!ru || pop < 20) return;
  c.stance = c.stance || {};
  for (const f of faithsOf(s)) {
    if (f.old) continue;
    if (f.id === c.faith) {
      delete c.stance[f.id];
      continue;
    }
    const share = sts.reduce((n, t) => n + ((t.fs && t.fs[f.id]) || 0) * t.pop, 0) / pop;
    let q = c.stance[f.id];
    if (share < 0.05) continue;
    if (!q || q.by !== ru.id) {
      const ban = share < 0.6 && rnd(s) < (FORBIDS[c.rulerTrait] ?? 0.4);
      const same = q && q.ban === ban;
      c.stance[f.id] = q = { ban, by: ru.id, since: same ? q.since : s.tick, dead: same ? q.dead : 0 };
      if (!same) {
        log(s, `${titleOf(s, c, ru)} ${ru.name} of the ${c.name} ${ban ? `forbade ${f.name}: whoever keeps it must meet in secret, or leave` : `let ${f.name} be. Its followers may meet by daylight`}.`, 'faith');
        if (ban) histMark(s, 'rule', `The ${c.name} forbade ${f.name}`);
      }
    }
    if (!q.ban) continue;
    for (const st of sts) {
      const fs = st.fs || {};
      if (!(fs[f.id] >= 0.1) || st.pop < 15 || rnd(s) > 0.12) continue;
      const who = s.people.filter((p) => p.settle === st.id && p.id !== c.ruler && !(p.task && p.task.type === 'raid') && ageYears(s, p) >= 18 && ageYears(s, p) <= 65 && faithOfPerson(s, fs, p) === f.id);
      if (!who.length) continue;
      const p = pick(s, who);
      q.dead++;
      f.martyrs = (f.martyrs || 0) + 1;
      st.martyrAt = s.tick;
      log(s, `${p.name} of ${st.name} was put to death for keeping ${f.name}, and would not deny it. Those who watched will not forget.`, 'faith');
      die(s, p, `was put to death for keeping ${f.name}`);
      if (rnd(s) < 0.5 && refugeesFlee(s, st, 'faith', 0.05, c)) for (const t of s.settlements) if (t.pop && t.refugeesAt === s.tick && t.refugeesFrom === st.name) {
        faithsAt(s, t);
        seedFaith(t, f.id, 0.06);
      }
    }
  }
}
// what a stance does to a faith's growth in a place: weaker close to the ruler's seat, stronger where a martyr died
function stancePull(s, st, c, f, seat) {
  const q = c.stance && c.stance[f.id];
  let d = st.martyrAt > s.tick - YEAR * 5 ? 0.03 : 0;
  if (q && q.ban) d -= seat && Math.hypot(seat.x - st.x, seat.y - st.y) < 25 ? 0.06 : 0.025;
  return d;
}

// ---- faiths that spread and split ----
// Each people starts with the worship of its own god. Now and then, in hard and angry times, a prophet
// arises and preaches a new faith. It wins the poor and the discontented first, then spreads along the
// trade roads, with refugees and with brides married into foreign courts. When most of a ruler's own
// seat has turned, the ruler may take it up too, and then the whole realm follows faster. Where two
// faiths are both strong they quarrel, and peoples of different faiths trust each other less; a faith
// held by several peoples may split over how it should be kept. Temples are given land by the devout,
// and live from its rent.
const NEW_GODS = ['the One God', 'the Unseen Light', 'the Lord of Heaven', 'the Mother of All', 'the Eternal Fire', 'the Living Word'];
const faithsOf = (s) => s.faiths || (s.faiths = []);
const faithById = (s, id) => faithsOf(s).find((f) => f.id === id);
function oldFaith(s, god) {
  let f = faithsOf(s).find((x) => x.old && x.god === god);
  if (!f) faithsOf(s).push((f = { id: faithsOf(s).length + 1, name: `the worship of ${god}`, god, old: true }));
  return f;
}
function faithOfClan(s, c) {
  let f = c.faith && faithById(s, c.faith);
  if (!f) {
    f = oldFaith(s, godOf(s, c));
    c.faith = f.id;
  }
  return f;
}
// a place's faiths and their shares (all of the place keeps its people's faith until something changes)
function faithsAt(s, st) {
  if (!st.fs || !Object.keys(st.fs).length) st.fs = { [faithOfClan(s, clanOfSt(s, st)).id]: 1 };
  return st.fs;
}
const topFaith = (fs) => Object.entries(fs).sort((a, b) => b[1] - a[1])[0];
function seedFaith(st, id, x) {
  if (st.fs[id]) return false;
  for (const k in st.fs) st.fs[k] *= 1 - x;
  st.fs[id] = x;
  return true;
}
function faithDay(s) {
  const live = livingClans(s);
  for (const c of live) faithOfClan(s, c);
  const sts = s.settlements.filter((t) => t.pop && !t.nomad);
  const seats = new Map(live.map((c) => [c.id, seatOf(s, c)]));
  if (seasonOf(s) === 0 && faithsOf(s).some((f) => !f.old)) for (const c of live) stanceYear(s, c, sts.filter((t) => t.clan === c.id));
  // a prophet arises in a hard and angry place, once in a long while
  const lastProphet = Math.max(0, ...faithsOf(s).filter((f) => !f.old).map((f) => f.at));
  if (sts.some((t) => clanOfSt(s, t).techs.temples) && s.tick - lastProphet > YEAR * 20 && rnd(s) < 0.006) {
    const at = pickBy(s, sts.filter((t) => t.pop >= 30 && clanOfSt(s, t).techs.temples), (t) => 1 + Math.max(0, (t.unrest || 0) - 20) + (t.outbreak ? 20 : 0) + (t.starvedAt > s.tick - YEAR ? 20 : 0));
    if (at) prophet(s, at);
  }
  const stBy = new Map(sts.map((t) => [t.id, t]));
  for (const st of sts) {
    const fs = faithsAt(s, st), c = clanOfSt(s, st), cf = c.faith;
    // each faith wins or loses ground: the ruler's faith has the temples and the law behind it, and a
    // new faith wins the poor and the angry
    for (const k in fs) {
      const f = faithById(s, +k);
      if (!f) {
        delete fs[k];
        continue;
      }
      const x = fs[k];
      let pull = 0.01;
      if (+k === cf) pull += f.old ? 0.01 : 0.04;
      if (!f.old && s.tick - f.at < YEAR * 60) pull += 0.08 + 0.04 * Math.min(1, Math.max(0, (st.unrest || 0) - 20) / 40);
      if (!f.old && +k !== cf) pull += stancePull(s, st, c, f, seats.get(c.id));
      fs[k] = x + pull * x * (1 - x);
    }
    let tot = 0;
    for (const k in fs) tot += fs[k];
    for (const k in fs) {
      fs[k] /= tot;
      if (fs[k] < 0.015) delete fs[k];
    }
    // a faith spreads to the places near, and along the roads
    for (const [k, x] of Object.entries(fs)) {
      if (x < 0.15) continue;
      const f = faithById(s, +k);
      if (f.old && +k !== cf) continue; // the old gods are not preached abroad
      for (const t of sts) {
        if (t === st || (t.fs && t.fs[k]) || Math.hypot(t.x - st.x, t.y - st.y) > 40) continue;
        if (rnd(s) < 0.05 * x * (f.old ? 0.3 : 1)) {
          faithsAt(s, t);
          seedFaith(t, +k, 0.06);
          if (!f.old && !(f.told || {})[t.clan] && t.clan !== st.clan) {
            (f.told = f.told || {})[t.clan] = true;
            log(s, `${cap1(f.name)} has reached ${t.name}, among the ${clanOfSt(s, t).name}, carried by traders from ${st.name}.`, 'faith');
          }
        }
      }
    }
    // where two faiths are both strong, they quarrel
    const sorted = Object.values(fs).sort((a, b) => b - a);
    // (two old gods in one town are no quarrel: people with many gods make room for one more)
    const top2 = Object.entries(fs).sort((p, q) => q[1] - p[1]).slice(0, 2);
    st.faithClash = sorted.length >= 2 && sorted[1] >= 0.25 && top2.some(([k]) => !faithById(s, +k).old);
    if (st.faithClash && st.pop >= 20 && !(st.clashAt > s.tick - YEAR) && rnd(s) < 0.03) {
      st.clashAt = s.tick;
      const [a, b] = Object.entries(fs).sort((p, q) => q[1] - p[1]).map(([k]) => faithById(s, +k));
      log(s, `Followers of ${a.name} and of ${b.name} came to blows in the streets of ${st.name}.`, 'war');
    }
  }
  // traders carry trade goods and faiths between peoples
  for (const tr of s.trades || []) {
    const A = stBy.get(tr[0]), B = stBy.get(tr[1]);
    if (!A || !B || rnd(s) > 0.05) continue;
    for (const [from, to] of [[A, B], [B, A]]) {
      const [k, x] = topFaith(faithsAt(s, from));
      const f = faithById(s, +k);
      if (f && !f.old && x >= 0.3 && faithsAt(s, to) && seedFaith(to, +k, 0.03) && !(f.told || {})[to.clan]) {
        (f.told = f.told || {})[to.clan] = true;
        log(s, `Traders from ${from.name} brought ${f.name} to ${to.name}.`, 'faith');
      }
    }
  }
  for (const c of live) {
    const seat = seatOf(s, c), ru = c.ruler && rulerOf(s, c);
    // a queen married into a foreign court brings her priests
    for (const o of live) {
      const r = s.rel && s.rel[relKey(c, o)];
      if (!seat || !r || !r.wed || o.faith === c.faith || rnd(s) > 0.01) continue;
      const f = faithById(s, o.faith);
      if (f && !f.old && faithsAt(s, seat) && seedFaith(seat, f.id, 0.05)) log(s, `A bride from the ${o.name} brought her priests of ${f.name} to the court at ${seat.name}.`, 'faith');
    }
    // the ruler turns to the faith most of the seat now holds
    if (seat && ru) {
      const [k, x] = topFaith(faithsAt(s, seat));
      if (+k !== c.faith && x >= 0.45 && rnd(s) < 0.03 * (c.rulerTrait === 'pious' ? 0.5 : 1)) convertRealm(s, c, faithById(s, +k), ru);
    }
  }
  // a faith held by several peoples splits over how it should be kept
  for (const f of faithsOf(s)) {
    if (f.old || s.tick - f.at < YEAR * 30) continue;
    const holders = live.filter((c) => c.faith === f.id);
    if (holders.length < 2 || rnd(s) > 0.003) continue;
    const c = holders.find((h) => h.name !== f.from) || holders[1];
    const kids = faithsOf(s).filter((x) => x.parent === f.id).length;
    const nf = { id: faithsOf(s).length + 1, name: `the ${['True', 'Old', 'Pure', 'New'][kids % 4]} Way of ${f.prophet}`, god: f.god, at: s.tick, prophet: f.prophet, parent: f.id, home: (seatOf(s, c) || {}).name };
    faithsOf(s).push(nf);
    c.faith = nf.id;
    for (const st of sts) if (st.clan === c.id && st.fs && st.fs[f.id]) {
      st.fs[nf.id] = (st.fs[nf.id] || 0) + st.fs[f.id];
      delete st.fs[f.id];
    }
    log(s, `${cap1(f.name)} has split. The priests of the ${c.name} say the others keep it wrongly, and now follow ${nf.name}.`, 'faith');
    histMark(s, 'rule', `Schism: ${nf.name}`);
  }
}
function prophet(s, at) {
  const who = s.people.filter((p) => p.settle === at.id && ageYears(s, p) >= 25 && ageYears(s, p) <= 50 && !p.unfree && !p.outlaw);
  if (!who.length) return null;
  const p = pick(s, who), god = NEW_GODS[faithsOf(s).filter((f) => !f.old).length % NEW_GODS.length];
  const f = { id: faithsOf(s).length + 1, name: `the Way of ${p.name}`, god, at: s.tick, prophet: p.name, home: at.name };
  faithsOf(s).push(f);
  faithsAt(s, at);
  seedFaith(at, f.id, 0.1);
  p.prophet = f.id;
  log(s, `${p.name} of ${at.name} began to preach of ${god}: that the old gods are nothing, and that the poor and the rich are alike before ${god}. A few listened. They call it ${f.name}.`, 'faith');
  histMark(s, 'rule', `${p.name} preached ${f.name}`);
  return f;
}
function convertRealm(s, c, f, ru) {
  const was = faithById(s, c.faith);
  if (was && was.old) c.gods = [was.god, ...(c.gods || []).filter((g) => g !== was.god && g !== f.god)].slice(0, 3);
  c.faith = f.id;
  c.god = f.god;
  c.trust = 60;
  if (!f.from) f.from = c.name;
  log(s, `${titleOf(s, c, ru)} ${ru.name} of the ${c.name} has taken up ${f.name}${was ? `, and turned from ${was.name}` : ''}. ${f.old ? `${cap1(f.god)} is now prayed to first` : `The ${s.buildings.some((b) => b.built && b.type === 'temple' && s.settlements[b.settle - 1].clan === c.id) ? 'temples are given to the priests' : 'shrines are given to the preachers'} of ${f.god}`}, and the realm will follow.${f.old ? '' : ' The midwinter fires will still be lit, but in a new name.'}`, 'faith');
  histMark(s, 'rule', `The ${c.name} took up ${f.name}`);
}
// the devout leave land to the temple: once a year in a place whose temple keeps the ruler's faith
function templeLand(s, st, L) {
  if (seasonOf(s) !== 0 || st.templeYear === Math.floor(s.tick / YEAR) || !hasCivic(s, st, 'temple') || !st.landShared) return;
  st.templeYear = Math.floor(s.tick / YEAR);
  const fs = faithsAt(s, st), c = clanOfSt(s, st);
  if (!((fs[c.faith] || 0) >= 0.6)) return;
  const F = fieldsOf(s), have = (L.temple.get(st.id) || []).length;
  const common = L.common.get(st.id) || [];
  if (!common.length || have >= Math.max(2, (st.fields || 0) * 0.15)) return;
  F[common[0]] = -st.id;
  if (!st.templeTold) {
    st.templeTold = true;
    log(s, `The temple of ${st.name} now holds land of its own, given by the devout. Its tenants pay the temple a third of the harvest.`, 'faith');
  }
}

// ---------- feeding the towns ----------
// Towns and cities lived on grain from the villages around them: rents, tithes and dues paid in
// kind, and food sold at market. Each day every village of a group that farms sends part of its
// spare food to the nearest town, city or ruler's seat of its own people. Hauling is costly: porters
// eat much of what they carry on a long walk, carts on finished roads lose far less, and boats lose
// least, which is why great cities grew on rivers and coasts. A town that already has plenty asks
// for nothing. Bearers can be seen carrying the food in.
// villages pay the nearest town, towns the nearest city, and cities the ruler's seat
function rankOf(s, c, t) {
  const r = rulerOf(s, c);
  if (r && c.techs.chiefdom && r.settle === t.id) return 3;
  return t.tierName === 'city' ? 2 : t.tierName === 'town' ? 1 : 0;
}
// share of a load lost per tile of the way, by how it travels
function haulLoss(s, c, a, b) {
  const water = (c.techs.canoes || c.techs.sailing) && nearWaterSt(s, a) && nearWaterSt(s, b);
  const roadDone = (t) => t.road && t.road.len && t.road.done >= t.road.len;
  const road = c.techs.wheel && (roadDone(a) || roadDone(b));
  const perTile = water ? (c.techs.sailing ? 0.0015 : 0.003) : road ? 0.004 : c.techs.wheel ? 0.007 : 0.012;
  const far = perTile * Math.hypot(a.x - b.x, a.y - b.y);
  return { loss: Math.min(0.7, far * Math.pow(0.85, mlvl(s, c, 'ways'))), plain: Math.min(0.7, far), how: water ? 'boat' : road ? 'cart' : c.techs.wheel ? 'cart' : 'porter' };
}
function supplyDay(s) {
  for (const st of s.settlements) {
    st.duesIn = 0;
    st.duesOut = 0;
    st.soldTown = 0;
    st.duesTo = 0;
  }
  for (const c of livingClans(s)) {
    if (!c.techs.farming) continue;
    const all = s.settlements.filter((t) => t.clan === c.id && t.pop && !t.nomad);
    const rank = new Map(all.map((t) => [t.id, rankOf(s, c, t)]));
    if (all.every((t) => rank.get(t.id) === rank.get(all[0].id))) continue;
    const want = new Map(all.map((h) => [h.id, Math.max(0, keepOf(h, 'food') * 2 - h.food)])); // about twelve days' food in store
    // the smallest pay first, so food flows up from the villages through the towns
    for (const v of all.slice().sort((a, b) => rank.get(a.id) - rank.get(b.id))) {
      const reach = (h) => rank.get(h.id) > rank.get(v.id) && (c.techs.canoes || regionAt(s, h.x, h.y) === regionAt(s, v.x, v.y));
      const h = all.filter(reach).sort((a, b) => Math.hypot(a.x - v.x, a.y - v.y) - Math.hypot(b.x - v.x, b.y - v.y))[0];
      if (!h || !want.get(h.id)) continue;
      const { loss, plain, how } = haulLoss(s, c, v, h);
      if (loss >= 0.7) continue; // too far to be worth carrying
      // dues are owed whatever the year: a tithe of the harvest, and more when there is plenty to spare.
      // Villagers keep enough to eat a few days and their seed corn; in a bad year the countryside goes hungry first
      const spare = v.food - keepOf(v, 'food') * 1.5;
      // only villages owe a tithe of their harvest; towns and cities pass on just what they can spare
      const tithe = rank.get(v.id) === 0 && !v.defiant && !v.freeLord ? ((v.made || {}).food || 0) * (c.techs.chiefdom ? 0.2 : 0.12) : 0; // a defiant lord keeps the dues
      const canGive = v.food - keepOf(v, 'food') * 0.5;
      const send = Math.min(canGive, Math.max(tithe, spare * (c.techs.chiefdom ? 0.4 : 0.3)), want.get(h.id) / (1 - loss));
      if (send <= 2) continue;
      const arrive = send * (1 - loss);
      // the tithe is owed; grain sent beyond it is sold in the town's market, and the villagers who
      // grew it are paid when the townspeople buy it (so silver comes back to the countryside)
      const sold = send - Math.min(send, tithe);
      if (sold > 0 && marketOf(s, v) && marketOf(s, h) && v.food > 0) {
        const vc = (v.claim && v.claim.food) || {}, f = Math.min(1, sold / v.food);
        let moved = 0;
        for (const k in vc) {
          const m = vc[k] * f;
          vc[k] -= m;
          addClaim(h, 'food', k, m * (1 - loss));
          moved += m;
        }
        v.soldTown = (v.soldTown || 0) + moved;
      }
      v.food -= send;
      h.food += arrive;
      if (plain > loss) didBless(s, 'ways', send * (plain - loss));
      want.set(h.id, want.get(h.id) - arrive);
      tally(v, 'ex', 'food', send);
      tally(h, 'im', 'food', arrive);
      v.duesOut += send;
      v.duesTo = h.id;
      h.duesIn += arrive;
      v.duesHow = how;
      if (!v.duesFirst) {
        v.duesFirst = true;
        if (rnd(s) < 0.5) log(s, `${v.name} began sending grain to ${h.name} by ${how}.`, 'trade');
      }
      // someone carries a load in, for all to see
      const bearer = s.people.find((p) => p.settle === v.id && !p.carry && ageYears(s, p) >= 16 && ageYears(s, p) < 50 && (!p.task || p.task.type === 'socialize'));
      if (bearer && send >= 3) {
        bearer.task = { type: 'dues', to: h.id, tx: h.x + (rnd(s) - 0.5) * 2, ty: h.y + (rnd(s) - 0.5) * 2, stage: 1 };
        bearer.carry = { kind: 'food', n: 0, show: true };
        bearer.path = null;
      }
    }
  }
}

// ---------- what the land can feed ----------
// Each place works the land within a walk of home (further with ploughs and oxen). Land held by
// another group doesn't count, and land two of a group's own places could both reach goes to the
// nearer. Each tile feeds a share of a person a year: berry thickets and fishing shores most for
// foragers, good soil most once people farm, better with every farming advance and worse as the
// soil tires. A crowded place has fewer children (people marry later when there's no land to
// give them), draws no newcomers and sends families off to new land; once the land is all taken,
// the population stops growing. A group that trades moves food between its places, so towns and
// cities can outgrow their own fields while the villages around them have spare.
const reachOf = (c) => (c.techs.plough ? (c.techs.heavyplough ? 19 : 17) : 15); // the heavy plough's teams break ground further out
// Better farming feeds more mouths from the same land: iron hoes and shares work the ground deeper,
// beans and fallow rest it and put back what the grain takes, and three fields more so.
const farmMul = (c) => (c.techs.irontools ? FARM_IRON : 1) * (c.techs.legumes ? FARM_BEANS : 1) * (c.techs.rotation ? FARM_THREE : 1);
const FARM_IRON = +(process.env.FARM_IRON || 1.15), FARM_BEANS = +(process.env.FARM_BEANS || 1.2), FARM_THREE = +(process.env.FARM_THREE || 1.33);
// Infields: with muck and infields, the dung of the byres and the waste of every household go onto
// the fields nearest home, which bear far more and never wear out. The ring is wider round a big
// place and one with many beasts.
const INFIELD = +(process.env.INFIELD || 1.8);
// The ring starts where the houses (and a town's streets and walls) end.
function infieldR(s, c, st) {
  if (!c.techs.manuring || !st.pop || st.nomad) return 0;
  const plan = planOf(s, st);
  return (plan ? plan.R + 3 : 4) + 2 + 0.35 * Math.sqrt(st.pop) + Math.min(3, (st.herd || 0) / 15);
}
function infieldCount(s, st) {
  const r = infieldR(s, clanOfSt(s, st), st), own = landOwner(s);
  let n = 0;
  if (r) for (let y = Math.max(0, Math.floor(st.y - r)); y <= Math.min(H - 1, Math.ceil(st.y + r)); y++)
    for (let x = Math.max(0, Math.floor(st.x - r)); x <= Math.min(W - 1, Math.ceil(st.x + r)); x++)
      if (s.tiles[y * W + x] === T.FIELD && own[y * W + x] === st.id && Math.hypot(x + 0.5 - st.x, y + 0.5 - st.y) <= r) n++;
  return n;
}
// how its people farm, for the panel
const farmWord = (c) => (c.techs.rotation ? 'three fields' : c.techs.legumes ? 'beans and fallow' : null);
const infieldMul = (s, c, st, x, y) => { const r = infieldR(s, c, st); return r && Math.hypot(x + 0.5 - st.x, y + 0.5 - st.y) <= r ? INFIELD : 1; };
// Low, flat ground near the water: heavy wet clay that the old scratch plough could hardly break.
// With the heavy plough it is the best land there is.
const heavyW = new WeakMap();
function heavyLand(s) {
  let m = heavyW.get(s);
  if (m) return m;
  m = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (s.tiles[idx(x, y)] !== T.WATER) continue;
      for (let dy = -4; dy <= 4; dy++)
        for (let dx = -4; dx <= 4; dx++) {
          const xx = x + dx, yy = y + dy;
          if (inMap(xx, yy) && !m[idx(xx, yy)] && dx * dx + dy * dy <= 16 && slopeOf(s, xx, yy) < 0.35) m[idx(xx, yy)] = 1;
        }
    }
  heavyW.set(s, m);
  return m;
}
const HEAVY_YIELD = +(process.env.HEAVY_YIELD || 1.5);
const heavyOf = (s, c, i) => (c.techs.heavyplough && heavyLand(s)[i] ? HEAVY_YIELD : 1);
function tileYield(s, c, fx, i, soil, fert, fishy, farmF = 1) {
  const t = s.tiles[i];
  if (t === T.WATER) return 0;
  let y = t === T.SAND ? 0.003 : 0;
  if (t === T.BUSH) y += 0.2 * fx.regrow;
  if (t === T.TREE) y += 0.015;
  if (canHunt(c) && (t === T.TREE || t === T.GRASS)) {
    // what hunting gives depends on the game left nearby
    const b = (Math.floor(i / W) >> 3) * CW + ((i % W) >> 3), K = habitats(s)[b];
    y += 0.02 * (K > 0.5 ? Math.min(1, (s.game ? s.game[b] : K) / K) : 0);
  }
  if (t === T.GRASS || t === T.FIELD) {
    if (c.techs.farming) y += 0.03 * (0.4 + 1.2 * soilLeft(s, soil, i)) * (0.35 + 0.65 * fert[i] / 100) * (1 - saltAt(s, i) / 100) * fx.crop * (c.techs.plough ? 1.25 : 1) * heavyOf(s, c, i) * farmF + (c.techs.husbandry ? 0.008 : 0);
    else y += 0.012;
  }
  if (c.techs.fishing && fishy[i]) y += 0.15 * fx.fish;
  return y;
}
function capacityDay(s) {
  const own = landOwner(s), soil = soilOf(s), fert = fertOf(s), fishy = foodBlocks(s).fishy;
  const who = new Int16Array(W * H), bd = new Float32Array(W * H).fill(1e9);
  const live = s.settlements.filter((st) => st.pop);
  for (const st of live) {
    const R = reachOf(clanOfSt(s, st));
    for (let y = Math.max(0, Math.floor(st.y - R)); y <= Math.min(H - 1, Math.ceil(st.y + R)); y++)
      for (let x = Math.max(0, Math.floor(st.x - R)); x <= Math.min(W - 1, Math.ceil(st.x + R)); x++) {
        const d = Math.hypot(x + 0.5 - st.x, y + 0.5 - st.y), i = y * W + x;
        if (d > R || d >= bd[i]) continue;
        const o = own[i];
        if (o && s.settlements[o - 1].clan !== st.clan) continue; // someone else's land
        if (who[i] && s.settlements[who[i] - 1].clan !== st.clan) continue; // first come
        who[i] = st.id;
        bd[i] = d;
      }
  }
  const cap = {}, infR = new Map();
  for (let i = 0; i < W * H; i++) {
    if (!who[i]) continue;
    const st = s.settlements[who[i] - 1], c = clanOfSt(s, st);
    let r = infR.get(st.id);
    if (r === undefined) infR.set(st.id, (r = infieldR(s, c, st)));
    const fm = c.techs.irontools || c.techs.manuring ? farmMul(c) * (bd[i] <= r ? INFIELD : 1) : 1;
    cap[st.id] = (cap[st.id] || 0) + tileYield(s, c, fxOf(c), i, soil, fert, fishy, fm);
  }
  for (const st of s.settlements) st.cap = st.pop ? Math.max(1, Math.round(cap[st.id] || 0)) : 0;
  for (const c of s.clans) {
    c.cap = 0;
    c.capPop = 0;
  }
  for (const st of live) {
    const c = clanOfSt(s, st);
    c.cap += st.cap;
    c.capPop += st.pop;
  }
}
// How crowded a place is for its land: 1 = all the land can feed. Trade spreads the load.
function crowdOf(s, st) {
  if (!st.cap) return 0;
  const local = st.pop / st.cap;
  const c = clanOfSt(s, st);
  if (!c.techs.barter || !c.cap) return local;
  const pooled = c.capPop / c.cap;
  return Math.max(pooled, local * (c.techs.wheel ? 0.35 : 0.5));
}
// ---------- births and deaths ----------
// The chance of dying within a year, by age, before hunger, cold, sickness and war are counted:
// about what parish records and studies of farming and foraging peoples show before modern
// medicine. A fifth of babies die in their first year and many more before five; adults die now and
// then of wounds, falls and fevers; from fifty the old die more every year. Fire, hides, weaving,
// midwives, medicine and physicians all lower it; hunger raises it, and a baby whose mother has
// died is in great danger unless there are goats or cows to give milk.
function hazard(a) {
  if (a < 1) return 0.2;
  if (a < 5) return 0.045;
  if (a < 15) return 0.01;
  return 0.007 + 0.00012 * Math.exp(0.095 * a);
}
// chance a married woman conceives in a season (a quarter of a year) when she is not nursing
const CONCEIVE = +(process.env.CONCEIVE || 0.3);
// Mothers nurse for years, and rarely conceive while they do. Foragers have little soft food for a
// toddler, so children come about four years apart; porridge and animal milk let farmers wean sooner.
const nursingYears = (c) => (c.techs.farming ? (c.techs.husbandry ? 1.4 : 1.7) : 2.6);
// childbirth was dangerous: about one birth in a hundred killed the mother
const birthRisk = (c, here) => 0.01 * (c.techs.midwifery ? 0.6 : 1) * (c.techs.medicine ? 0.8 : 1) * (here ? 0.8 : 1);

// fewer children as the land fills up
const crowdBirth = (k) => (k <= 0.7 ? 1 : Math.max(0.05, 1 - (k - 0.7) * 2.4));
// a ceiling far above where the land stops most worlds, so the simulation stays quick on any PC
// (1,200 people on an old-sized world; a bigger world holds as many more as it has more land)
const SAFE_POP = +(process.env.MAX_POP || 1200);
// The ceiling rises with the age the world has reached: bronze-age lands feed more than first
// farmers', iron ploughs and towns more again, and the castle age most of all.
const AGE_CAP = (process.env.AGE_CAP || '1,1,1,1.3,1.75,2.2').split(',').map(Number);
const capMemo = new WeakMap();
function popCap(s) {
  const d = Math.floor(s.tick / DAY);
  const m = capMemo.get(s);
  if (m && m.d === d) return m.cap;
  let era = 0;
  const live = new Set();
  for (const t of s.settlements) if (t.pop) live.add(t.clan);
  // worked out here, not with clanEra: its memo must not be filled early in a tick
  for (const c of s.clans) if (live.has(c.id)) for (const id in c.techs) if (BY_ID[id] && BY_ID[id].era > era) era = BY_ID[id].era;
  const cap = Math.round((SAFE_POP * AREA * (AGE_CAP[Math.min(era, AGE_CAP.length - 1)] || 1)) / 100) * 100;
  capMemo.set(s, { d, cap });
  return cap;
}
const roomLeft = (s, pop) => Math.max(0, Math.min(1, (popCap(s) - pop) / 100));

// ---------- conflict ----------
// Tribe groups whose lands touch grow wary of each other, faster when they are hungry or crowded or one
// is much stronger, slower when they trade or live under law. Past a point the bolder side sends a raid:
// its warriors walk to the other place and fight. Raiders who win carry off food and goods; a much
// bigger group that wins decisively takes the place over. Every raid is followed by an uneasy truce.
const relKey = (a, b) => (a.id < b.id ? `${a.id}-${b.id}` : `${b.id}-${a.id}`);
const temper = (s, c) => 0.6 + hash(c.id, 401, s.seed) * 0.9; // some peoples are bolder than others
// a bold ruler makes a bolder people, a cautious one a quieter one
const rulerTemper = (s, c) => temper(s, c) * (trait(s, c) === 'bold' ? 1.35 : trait(s, c) === 'cautious' ? 0.7 : 1);
function arms(c) {
  const a = c.techs.iron ? 2 : c.techs.bronze ? (c.tinOk !== false ? 1.6 : 1.35) : c.techs.archery ? 1.25 : c.techs.spears ? 1 : 0.6; // bronze arms need tin
  // horsemen; a realm with horses for its army, and with stirrups and lances its knights
  return c.steppe ? a * HORDE_ARMS : c.horses ? a * (c.techs.knights ? 1.35 : 1.12) : c.techs.knights ? a * 1.08 : a;
}
// how much harder a place is to take: townsmen with crossbows on the walls, and a castle to hold out in
function holdOf(s, st, c) {
  return (c.techs.crossbows ? 1.3 : 1) * (st.castle ? 1.5 : 1);
}
const fighters = (s, st) => s.people.filter((p) => p.settle === st.id && p.sex === 'm' && !(p.task && p.task.type === 'raid') && !onTrip(p) && ageYears(s, p) >= 16 && ageYears(s, p) <= 50 && !hurtNow(s, p));
function conflictDay(s) {
  s.rel = s.rel || {};
  s.raids = (s.raids || []).filter((r) => s.tick - r.at < DAY * 2 || (r.army && s.tick - r.at < DAY * (SIEGE_DAYS + 4))); // a raid that never arrived is called off
  const live = livingClans(s);
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      const rel = (s.rel[relKey(a, b)] = s.rel[relKey(a, b)] || { t: 0, truce: 0, raids: 0, taken: 0 });
      const pair = closestPair(s, a, b);
      if (!pair) continue;
      const [A, B] = pair.st;
      const touching = pair.d < terrRadius(A) + terrRadius(B) + 8 + (A.steppe || B.steppe ? 25 : 0); // horsemen ride far
      if (!touching) {
        rel.t *= 0.9;
        continue;
      }
      if (a.lord === b.id || b.lord === a.id) {
        rel.t *= 0.8; // a subject people does not raid its overlord while it pays
        continue;
      }
      if (rel.ally) {
        rel.t *= 0.85; // allies settle their quarrels by talking
        continue;
      }
      const hungry = (st) => st.food / Math.max(1, st.pop) < 4;
      const pa = s.settlements.reduce((n, t) => n + (t.clan === a.id ? t.pop : 0), 0), pb = s.settlements.reduce((n, t) => n + (t.clan === b.id ? t.pop : 0), 0);
      const trading = (a.partnersToday || []).includes(b.name) || (a.econ && a.econ.partners.includes(b.name));
      // a bronze people without tin covets a neighbour's tin
      const tinPlace = (x, y) => x.techs.bronze && !x.techs.iron && !x.tinOk && s.settlements.some((t) => t.clan === y.id && t.pop && t.lodes && t.lodes.tin);
      // herders covet the farmers' grain and goods, the more so when the grass is thin
      const horde = (a.steppe && !b.steppe) || (b.steppe && !a.steppe) ? 0.04 + (s.climate && s.climate.kind !== 'wet' ? 0.04 : 0) : 0;
      let dt = 0.03 + horde + (hungry(A) || hungry(B) ? 0.05 : 0) + (tinPlace(a, b) || tinPlace(b, a) ? 0.03 : 0) + (Math.max(pa, pb) > 1.6 * Math.min(pa, pb) ? 0.03 : 0) - (trading ? 0.06 : 0);
      dt *= (rulerTemper(s, a) + rulerTemper(s, b)) / 2;
      if ((a.regent || b.regent || civilOf(s, a) || civilOf(s, b)) && dt > 0) dt *= 1.3; // a child on the throne, or a realm at war with itself, tempts the neighbours
      if (a.techs.law && b.techs.law) dt -= 0.02; // agreed ways of settling quarrels
      dt += 0.02 * (grudgeOf(rel, a) + grudgeOf(rel, b)); // old wrongs are remembered
      if (rel.treaty && s.tick < rel.treaty.until) dt *= 0.3; // a sworn peace is kept, mostly
      // a zealous young faith does not trust unbelievers; peoples of one faith trust each other more
      if (a.faith && b.faith) {
        const fa = faithById(s, a.faith), fb = faithById(s, b.faith);
        if (a.faith === b.faith) dt -= 0.01;
        else if ((fa && !fa.old && s.tick - fa.at < YEAR * 50) || (fb && !fb.old && s.tick - fb.at < YEAR * 50)) dt += 0.015;
      }
      const calm = 0.15 * Math.max(mlvl(s, a, 'peace'), mlvl(s, b, 'peace')); // only quarrels with the spirit's own people
      if (dt > 0 && calm) {
        if (rel.t < 1) didBless(s, 'peace', (dt * calm) / 0.6); // bad blood turns to raids at 0.6
        dt *= 1 - calm;
      }
      rel.t = Math.max(0, Math.min(1, rel.t + dt));
      if (rel.t < 0.6 || s.tick < rel.truce || rnd(s) > 0.3) continue;
      if (!a.techs.canoes && !b.techs.canoes && regionAt(s, A.x, A.y) !== regionAt(s, B.x, B.y)) continue;
      if (Math.min(A.pop, B.pop) < RAID_MIN && !isState(a) && !isState(b)) continue; // a handful of people moves off rather than fight
      if (godsPeace(s, a, b)) continue; // not while both keep the great feast of one god
      // the bolder, stronger side strikes first
      const score = (c, n) => n * arms(c) * rulerTemper(s, c);
      const [atk, from, to] = score(a, pa) >= score(b, pb) ? [a, A, B] : [b, B, A];
      // a state at its angriest goes to war with an army
      // already at war: the war's own campaigns go on (see warsDay), and young men still raid
      if (!warBetween(s, a, b) && isState(atk) && rel.t >= 0.75 && !(s.raids || []).some((r) => r.army && !r.done && r.clan === atk.id) && rnd(s) < 0.5) {
        // a state at its angriest declares war, with an aim. A levy marches in spring and summer, after the
        // sowing and before the harvest; an army paid in coin can march in autumn too. Out of season the
        // quarrel waits, or a few young men raid.
        if (campaignSeason(s, atk)) {
          const w = declareWar(s, atk, atk === a ? b : a, from, to, rel);
          w.lastCamp = s.tick;
          w.camp++;
          launchWar(s, atk, from, s.settlements[w.target - 1], rel, w);
        } else if (rnd(s) < 0.3) launchRaid(s, atk, from, to, rel);
      }
      else launchRaid(s, atk, from, to, rel);
    }
}
function launchRaid(s, c, from, to, rel, war) {
  const men = fighters(s, from);
  const n = Math.min(men.length, Math.max(2, Math.round(from.pop * (from.steppe ? 0.3 : 0.12))));
  if (n < 2) return;
  const party = men.sort((p, q) => (q.health || 0) - (p.health || 0)).slice(0, n);
  const id = (s.nextRaid = (s.nextRaid || 0) + 1);
  for (const p of party) {
    p.task = { type: 'raid', raid: id, tx: to.x + (rnd(s) - 0.5) * 3, ty: to.y + (rnd(s) - 0.5) * 3 };
    p.path = null;
  }
  s.raids.push({ id, from: from.id, to: to.id, clan: c.id, party: party.map((p) => p.id), at: s.tick, done: false, kinds: makeup(s, c, party, false), war: war ? war.id : 0 });
  rel.truce = s.tick + DAY; // no second raid while this one is under way
  log(s, `${n} warriors of ${from.name} set out to raid ${to.name}.`, 'war');
  histCount(s, 'raids');
}
// ---- battles fought out on the ground ----
// A fight is not one throw of the dice. The defenders march out to the best ground they can find on
// the enemy's road: a slope to hold, a stream in front of them, woods where horsemen cannot charge.
// Both sides form lines (spears in front, bowmen behind, riders on the wings) and the archers loose
// their volleys first; then the lines meet and push and hack at each other, round after round, men
// falling one by one, until one side's nerve breaks. It runs, and the winners cut down the slowest.
// The dead lie where they fell until a day later, when they have been carried off and buried.
// Who wins is still decided by numbers, arms, makeup and ground; the fight only takes time to play out.
const BATTLE_FORM = 40, BATTLE_VOLLEY = 48, BATTLE_ROUND = 24, BATTLE_ROUT = 48;
// what a man fights as: 1 spearman, 2 bowman, 3 horseman, 4 man-at-arms, 5 crossbowman, 6 knight, 7 horse archer, 0 a man with a club or an axe
const KIND = { club: 0, spear: 1, bow: 2, horse: 3, heavy: 4, xbow: 5, knight: 6, hbow: 7 };
const KIND_NAME = ['axemen', 'spearmen', 'bowmen', 'horsemen', 'men-at-arms', 'crossbowmen', 'knights', 'horse archers'];
// An army's makeup comes from what its people knows and what its men can afford: the rich ride or
// wear mail, hunters bring their bows, everyone else carries a spear (or, before spears, whatever
// they have). A raiding party is young men with what they own; an army is called up and armed.
function makeup(s, c, men, army) {
  const out = {}, n = men.length;
  if (!n) return out;
  const base = c.techs.spears ? KIND.spear : KIND.club;
  const rich = [...men].sort((a, b) => (b.wealth || 0) - (a.wealth || 0) || a.id - b.id);
  const left = new Set(men.map((p) => p.id));
  const give = (list, k, q) => {
    let m = 0;
    for (const p of list) {
      if (m >= q) break;
      if (!left.has(p.id)) continue;
      left.delete(p.id);
      out[p.id] = k;
      m++;
    }
  };
  if (c.steppe) give(rich, KIND.hbow, Math.round(n * 0.7));
  if (army && c.techs.knights && c.horses) give(rich, KIND.knight, Math.max(1, Math.round(n * 0.1)));
  if (c.horses && !c.steppe) give(rich, KIND.horse, Math.round(n * (army ? 0.15 : 0.1)));
  if (army && c.techs.iron && c.techs.chiefdom) give(rich, KIND.heavy, Math.round(n * 0.2));
  const hunters = men.filter((p) => p.job === 'hunter').concat([...men].sort((a, b) => hash(a.id, 61, s.seed) - hash(b.id, 61, s.seed)));
  if (c.techs.crossbows) give(hunters, KIND.xbow, Math.round(n * 0.25));
  else if (c.techs.archery) give(hunters, KIND.bow, Math.max(men.filter((p) => p.job === 'hunter').length, Math.round(n * 0.25)));
  for (const id of left) out[id] = base;
  return out;
}
// the share of each kind of man in a body of men
function mixOf(kinds, ids) {
  const m = { club: 0, spear: 0, bow: 0, horse: 0, heavy: 0, xbow: 0, knight: 0, hbow: 0 }, names = Object.keys(KIND);
  if (!ids.length) return m;
  for (const id of ids) m[names[kinds[id] || 0]] += 1 / ids.length;
  return m;
}
// the ground a battle is fought on: woods, broken hilly ground, and water between the lines
function groundAt(s, x, y, ax, ay) {
  let trees = 0, n = 0;
  for (let dy = -3; dy <= 3; dy++)
    for (let dx = -3; dx <= 3; dx++) {
      const tx = Math.floor(x + dx), ty = Math.floor(y + dy);
      if (!inMap(tx, ty) || dx * dx + dy * dy > 9) continue;
      n++;
      if (s.tiles[idx(tx, ty)] === T.TREE) trees++;
    }
  const wood = n ? trees / n : 0, rough = slopeOf(s, Math.floor(x), Math.floor(y));
  // a stream or a lake shore between where the defenders stand and the way the enemy comes
  let river = false;
  const L = Math.hypot(ax - x, ay - y) || 1;
  for (let k = 0.6; k <= L + 2; k += 0.5) {
    const tx = Math.floor(x + ((ax - x) / L) * k), ty = Math.floor(y + ((ay - y) / L) * k);
    if (inMap(tx, ty) && s.tiles[idx(tx, ty)] === T.WATER) river = true;
  }
  const open = Math.max(0, Math.min(1, 1 - wood * 1.6 - rough * 0.6));
  return { wood: +wood.toFixed(2), rough: +rough.toFixed(2), river, open: +open.toFixed(2) };
}
// how much a side's makeup is worth on this ground against that enemy
function mixMul(m, foe, g, defending) {
  let k = 1;
  k += (m.bow * 0.12 + m.xbow * 0.18) * (1 - g.wood); // arrows are wasted among trees
  const spearWall = foe.spear + foe.heavy + foe.xbow > 0.55 ? 0.6 : 1; // a hedge of spears stops a charge
  k += (m.horse * 0.25 + m.knight * 0.45) * (g.open * 1.2 - 0.45) * spearWall; // riders need open ground
  k += m.hbow * 0.3 * g.open;
  k += m.heavy * 0.15;
  if (defending) k *= 1 + 0.25 * g.rough + (g.river ? 0.3 : 0) + 0.1 * g.wood; // holding a slope, a stream, a wood's edge
  return k;
}
const groundWord = (g) => (g.river ? 'across a stream' : g.rough > 0.55 ? 'on a hillside' : g.wood > 0.35 ? 'among the trees' : g.open > 0.7 ? 'on open ground' : '');
// the defenders choose where to stand: on the enemy's road out from the place, the best ground near it
function pickField(s, to, ax, ay, theirHorse, ourHorse) {
  const d0 = Math.hypot(ax - to.x, ay - to.y);
  const ang = Math.atan2(ay - to.y, ax - to.x), cx = Math.cos(ang), cy = Math.sin(ang);
  let best = null;
  const far = Math.min(7, d0 - 1.5);
  for (let d = 1.5; d <= far; d += 1)
    for (const off of [-2, 0, 2]) {
      const x = to.x + cx * d - cy * off, y = to.y + cy * d + cx * off;
      if (!inMap(Math.floor(x), Math.floor(y)) || s.tiles[idx(Math.floor(x), Math.floor(y))] === T.WATER) continue;
      const g = groundAt(s, x, y, x + cx * 2.6, y + cy * 2.6);
      const sc = g.rough * 1.2 + (g.river ? 1 : 0) + (theirHorse > ourHorse ? g.wood * 0.8 : 0) + Math.min(d, 4) * 0.1 - Math.abs(off) * 0.05; // out past the houses if they can
      if (!best || sc > best.sc) best = { x, y, sc };
    }
  if (!best) return { x: (to.x + ax) / 2, y: (to.y + ay) / 2, ang };
  return { x: best.x, y: best.y, ang };
}
// places in a line of battle: spears and mail in front, bows a step behind, riders on the wings
function lineUp(ids, kinds, cx, cy, fx, fy) {
  const px = -fy, py = fx, out = {};
  const front = ids.filter((id) => ![KIND.bow, KIND.xbow, KIND.horse, KIND.knight, KIND.hbow].includes(kinds[id]));
  const back = ids.filter((id) => kinds[id] === KIND.bow || kinds[id] === KIND.xbow);
  const wing = ids.filter((id) => [KIND.horse, KIND.knight, KIND.hbow].includes(kinds[id]));
  const per = Math.max(6, Math.min(16, Math.ceil(Math.sqrt(front.length * 3))));
  const place = (list, depth0, wide) => {
    list.forEach((id, k) => {
      const row = Math.floor(k / wide), file = (k % wide) - (Math.min(wide, list.length - row * wide) - 1) / 2;
      out[id] = [+(cx - fx * (depth0 + row * 0.55) + px * file * 0.6).toFixed(2), +(cy - fy * (depth0 + row * 0.55) + py * file * 0.6).toFixed(2)];
    });
  };
  place(front, 0, per);
  place(back, 0.6 + Math.ceil(front.length / per) * 0.55, Math.max(per, 6));
  const half = (Math.min(per, front.length) / 2) * 0.6 + 1;
  wing.forEach((id, k) => {
    const side = k % 2 ? 1 : -1, j = Math.floor(k / 2), row = Math.floor(j / 3), col = j % 3;
    out[id] = [+(cx - fx * (0.3 + row * 0.6) + px * side * (half + col * 0.6)).toFixed(2), +(cy - fy * (0.3 + row * 0.6) + py * side * (half + col * 0.6)).toFixed(2)];
  });
  return out;
}
// field: a battle in open country against the defenders' own army (see raiseHost), not at the town:
// { men, x, y, ang, hold: 'd' the host chose the ground / 'a' the besiegers hold their camp / null, host, relief }
function startBattle(s, r, x, y, field) {
  const to = s.settlements[r.to - 1], from = s.settlements[r.from - 1];
  const ca = s.clans[r.clan - 1], cb = clanOfSt(s, to);
  const atk = r.party.map((id) => byId(s, id)).filter((p) => p && (!field || (p.task && p.task.raid === r.id)));
  const def = field ? field.men : fighters(s, to);
  const host = field && (s.raids || []).find((q) => q.id === field.host);
  r.kinds = r.kinds || makeup(s, ca, atk, !!r.army);
  Object.assign(r.kinds, host && host.kinds ? host.kinds : makeup(s, cb, def, !!r.army || isState(cb)));
  const ids = atk.map((p) => p.id), dids = def.map((p) => p.id);
  const am = mixOf(r.kinds, ids), dm = mixOf(r.kinds, dids);
  // the defenders march out to good ground on the enemy's road
  const f = field ? { x: field.x, y: field.y, ang: field.ang } : pickField(s, to, x, y, am.horse + am.knight + am.hbow, dm.horse + dm.knight + dm.hbow);
  const fx = Math.cos(f.ang), fy = Math.sin(f.ang); // from the defenders toward the enemy
  const ax = f.x + fx * 2.4, ay = f.y + fy * 2.4;
  const g = groundAt(s, f.x, f.y, ax, ay);
  // who wins, as before: numbers, arms, walls and allies, now with makeup and ground. In the field there
  // are no walls: the side that chose its ground (the host on its hill, the besiegers in their camp) holds it
  const wall = field ? 0 : wallNowOf(to), help = field ? { n: 0, str: 0, names: [] } : allyHelp(s, cb, to, ca);
  const holdA = !!field && field.hold === 'a', holdD = !field || field.hold === 'd';
  // who leads each side: the army's captain; for a town, its ruler or the man it looks to
  const leadOf = (list, c) => {
    const ru = list.find((p) => p.id === c.ruler);
    if (ru) return ru;
    let best = null;
    for (const p of list) if (!best || (p.deeds || 0) * 10 + (p.wealth || 0) > (best.deeds || 0) * 10 + (best.wealth || 0)) best = p;
    return best;
  };
  const cmdA = r.army ? atk.find((p) => p.id === r.cmd) || leadOf(atk, ca) : null, cmdD = r.army ? (host && def.find((p) => p.id === host.cmd)) || leadOf(def, cb) : null;
  const sa = atk.length * arms(ca) * armedMul(s, ca, atk) * heroBoost(s, ca) * mixMul(am, dm, g, holdA) * (holdA ? 1.2 : 1) * genSkill(s, cmdA);
  const sd = genSkill(s, cmdD) * (Math.max(0.5, def.length) * arms(cb) * armedMul(s, cb, def) * heroBoost(s, cb) + help.str) * (holdD ? 1.2 : 1) * (1 + wall * 0.9) * (field ? 1 : holdOf(s, to, cb)) * mixMul(dm, am, g, holdD);
  // an army's battle is fought out round by round (see liveStep): nobody knows the winner when the lines form
  const live = !!r.army && def.length > 0 && LIVE_BATTLES;
  const won = live ? null : rnd(s) < sa / (sa + sd);
  // a close fight lasts longer; a raid is a short scuffle
  const close = 1 - Math.abs(sa - sd) / (sa + sd);
  const rounds = def.length ? (r.army ? 3 + Math.round(5 * close) : 1 + Math.round(3 * close)) : 0;
  const t0 = s.tick, volley = def.length && (am.bow + am.xbow + am.hbow > 0 || dm.bow + dm.xbow > 0) ? BATTLE_VOLLEY : 0;
  const meleeAt = t0 + BATTLE_FORM + volley, breakAt = live ? t0 + 1e9 : meleeAt + rounds * BATTLE_ROUND;
  // who falls, and when: arrows in the volleys, blows in the press, and the slowest of the side that broke
  const [aW, aL, dW, dL] = r.army ? RAID_DEAD.army : RAID_DEAD.raid;
  const doom = [];
  const fate = (list, share, foeBows, lost, side) => {
    for (const p of list) {
      if (rnd(s) >= share) continue;
      const u = rnd(s);
      let at, how;
      if (volley && u < foeBows * 0.5) [at, how] = [t0 + BATTLE_FORM + Math.floor(rnd(s) * volley), 'arrow'];
      else if (lost && u > 0.6) [at, how] = [breakAt + Math.floor(rnd(s) * BATTLE_ROUT * 0.8), 'rout'];
      else [at, how] = [meleeAt + Math.floor(rnd(s) * Math.max(1, breakAt - meleeAt)), 'blow'];
      if (lost && how !== 'arrow' && rnd(s) < quarterOf(side === 0 ? cb : ca)) how = 'yield'; // taken alive (an arrow spares no one)
      doom.push([p.id, at, side, how]);
    }
  };
  if (!live) {
    fate(atk, won ? aW : aL, dm.bow + dm.xbow, !won, 0);
    fate(def, won ? dL : dW, am.bow + am.xbow + am.hbow, won, 1);
    doom.sort((a, b) => a[1] - b[1]);
  }
  r.battle = {
    x: +f.x.toFixed(1), y: +f.y.toFixed(1), ax: +ax.toFixed(1), ay: +ay.toFixed(1), at: t0, meleeAt, breakAt, until: breakAt + BATTLE_ROUT,
    won, sa: +sa.toFixed(2), sd: +sd.toFixed(2), g, doom, lostA: 0, lostD: 0, n0: [atk.length, def.length], def: dids, help: help.n ? { n: help.n, names: help.names } : null,
  };
  if (live) {
    const horse = (m) => m.horse + m.knight + m.hbow, wallOf = (m) => m.spear + m.heavy + m.xbow > 0.55;
    const heart = (c, list, mine, cmd) => Math.min(0.95, 0.68 + (mine ? 0.08 : 0) + (list.some((p) => p.id === c.ruler) ? 0.05 : 0) + (heroBoost(s, c) - 1) * 1.5 + (c.beatenAt > s.tick - YEAR * 3 ? -0.06 : 0) + genNerve(s, cmd));
    r.battle.live = {
      m: [heart(ca, atk, holdA, cmdA), heart(cb, def, !field || field.hold !== 'a', cmdD)], per: [sa / Math.max(1, atk.length), sd / Math.max(1, def.length)],
      next: volley ? t0 + BATTLE_FORM : meleeAt, round: 0, out: [], lead: [cmdA ? cmdA.id : 0, cmdD ? cmdD.id : 0], flank: [0, 0], rally: [0, 0],
      horse: [horse(am), horse(dm)], bows: [am.bow + am.xbow * 1.4 + am.hbow, dm.bow + dm.xbow * 1.4], wall: [wallOf(am), wallOf(dm)], news: '',
    };
  }
  if (cmdD) r.battle.cmdD = cmdD.id;
  if (field) {
    const near = nearPlace(s, f.x, f.y) || to;
    r.battle.field = { host: field.host, relief: !!field.relief, near: near.name, where: fieldWord(g, near) };
  }
  // everyone to his place in the line
  const aPos = lineUp(ids, r.kinds, ax, ay, -fx, -fy), dPos = lineUp(dids.filter((id) => { const p = byId(s, id); return p && (field ? Math.hypot(p.x - f.x, p.y - f.y) <= 14 : Math.hypot(p.x - to.x, p.y - to.y) <= 25); }), r.kinds, f.x, f.y, fx, fy);
  for (const p of atk) if (p.task && p.task.raid === r.id && aPos[p.id]) [p.task.tx, p.task.ty] = aPos[p.id];
  for (const p of def) {
    if (!dPos[p.id]) continue; // too far afield to hear the alarm
    cancel(p);
    p.carry = null;
    p.task = { type: 'defend', raid: r.id, tx: dPos[p.id][0], ty: dPos[p.id][1] };
    p.path = null;
  }
  const word = groundWord(g);
  if (field) {
    const mix = (m) => andList(Object.keys(m).filter((k) => m[k] >= 0.12).sort((a, b) => m[b] - m[a]).map((k) => KIND_NAME[KIND[k]]));
    const bf = r.battle.field;
    if (field.relief) log(s, `The host of the ${cb.name} came to relieve ${to.name} and fell on the siege camp of the ${ca.name} ${bf.where}: ${def.length} ${mix(dm) || 'men'} against ${atk.length} ${mix(am) || 'men'}.`, 'war');
    else log(s, `The host of the ${cb.name} ${field.hold === 'd' ? 'stood' : 'was caught on the march'} ${bf.where}, across the road of the army of the ${ca.name}${field.hold === 'd' && word ? `, drawn up ${word}` : ''}: ${def.length} ${mix(dm) || 'men'} against ${atk.length} ${mix(am) || 'men'}.`, 'war');
  } else if (r.army && def.length >= 4) {
    const mix = (m) => andList(Object.keys(m).filter((k) => m[k] >= 0.12).sort((a, b) => m[b] - m[a]).map((k) => KIND_NAME[KIND[k]]));
    log(s, `The men of ${to.name} marched out to meet the army of the ${ca.name}${word ? ` and drew up ${word}` : ''}: ${def.length} ${mix(dm) || 'men'} against ${atk.length} ${mix(am) || 'men'}.`, 'war');
  }
}
// each tick: the battles going on move from one stage to the next, and men fall
function battlesTick(s) {
  while (s.fallen && s.fallen.length && s.fallen[0][4] < s.tick - DAY) s.fallen.shift(); // carried off and buried
  if (!s.raids || !s.raids.length) return;
  for (const r of s.raids) {
    const b = r.battle;
    if (!b || r.done || b.meleeAt == null) continue;
    const to = s.settlements[r.to - 1];
    if (b.live && b.won == null && s.tick >= b.live.next) liveStep(s, r, b);
    while (b.doom.length && b.doom[0][1] <= s.tick) {
      const [id, , side, how] = b.doom.shift();
      const p = byId(s, id);
      if (!p) continue;
      if (how === 'wound') {
        wound(s, p, 'wounded in the fighting', 0.5 + rnd(s) * 1.5, 0.15);
        continue;
      }
      if (how === 'yield') {
        yieldTo(s, p, side === 0 ? clanOfSt(s, to) : s.clans[r.clan - 1], to.name);
        if (side === 0) b.yA = (b.yA || 0) + 1;
        else b.yD = (b.yD || 0) + 1;
        continue;
      }
      fallen(s, p, side, r.kinds[id] || 0);
      // the dead lose their weapons, and the winners pick some of them up
      armsLost(s, [p], side === 0 ? s.clans[r.clan - 1] : clanOfSt(s, to), side === 0 ? (b.won ? null : to) : b.won ? s.settlements[r.from - 1] : null);
      const at = r.army ? `the battle at ${to.name}` : `the raid on ${to.name}`;
      die(s, p, side === 1 ? `defending ${to.name}${how === 'arrow' ? ', shot by an arrow' : ''}` : how === 'arrow' ? `an arrow in ${at}` : how === 'rout' ? `cut down fleeing ${at}` : `wounds from ${at}`);
      if (side === 0) b.lostA++;
      else b.lostD++;
    }
    // one side's nerve breaks: it runs, and the winners go after it
    if (s.tick >= b.breakAt && !b.routed) {
      b.routed = true;
      const home = s.settlements[r.from - 1];
      for (const id of r.party) {
        const p = byId(s, id);
        if (!p || !p.task || p.task.raid !== r.id) continue;
        if (!b.won) {
          p.task = { type: 'homeward', tx: home.x + (rnd(s) - 0.5) * 2, ty: home.y + (rnd(s) - 0.5) * 2 };
          p.path = null;
        } else {
          p.task.tx = to.x + (rnd(s) - 0.5) * 3;
          p.task.ty = to.y + (rnd(s) - 0.5) * 3;
        }
      }
      for (const id of b.def) {
        const p = byId(s, id);
        if (!p || !p.task || p.task.raid !== r.id) continue;
        if (b.won) {
          p.task = { type: 'homeward', tx: to.x + (rnd(s) - 0.5) * 2, ty: to.y + (rnd(s) - 0.5) * 2 };
          p.path = null;
        } else {
          p.task.tx = b.ax + (b.ax - b.x) * 1.5 + (rnd(s) - 0.5) * 2;
          p.task.ty = b.ay + (b.ay - b.y) * 1.5 + (rnd(s) - 0.5) * 2;
        }
      }
    }
    if (s.tick >= b.until && !b.doom.length) {
      if (b.field) resolveField(s, r);
      else resolveRaid(s, r);
    }
  }
}
// ---- generals and famous battles ----
// Every army has a man at its head. A ruler in his fighting years may lead it himself (a bold one
// mostly does); otherwise the captain is the man the levy trusts most: the one with the most deeds, a
// lord before a commoner. His temper shows: a bold captain will not turn back and his men stand longer,
// a cautious one turns back from a bigger army, a wise one picks his moment. Men follow a captain who has
// won before, and doubt one who has lost. Battles are remembered by name (the Battle of Selmoor Ford),
// the field is pointed out for generations, and a captain who keeps winning takes the name of his victory.
const GEN_RULER = +(process.env.GEN_RULER || 0.35);
const tempOf = (s, p) => {
  const c = p && kp(s, p);
  return !p ? null : c && c.ruler === p.id ? c.rulerTrait : traitOf(s, p);
};
const genName = (s, p) => {
  if (!p) return '';
  const c = kp(s, p);
  const nm = p.epithet ? `${p.name} ${p.epithet}` : p.name;
  return c && c.ruler === p.id && c.techs.chiefdom ? `${c.rulerTitle || 'Chief'} ${nm}` : nm;
};
// how much the men trust their captain: his temper and his record
function genNerve(s, p) {
  if (!p) return 0;
  const t = tempOf(s, p), g = p.warRec || { w: 0, l: 0 };
  return (t === 'bold' ? 0.05 : t === 'wise' ? 0.03 : 0) + 0.03 * Math.min(4, g.w) - 0.03 * Math.min(3, g.l);
}
const genSkill = (s, p) => (p && tempOf(s, p) === 'wise' ? 1.08 : 1) * (p && p.warRec ? 1 + 0.02 * Math.min(4, p.warRec.w) : 1);
// choose who leads: the ruler himself, or the best captain of the levy (who joins it if he is not in it)
function pickCommander(s, c, party, to) {
  const ru = rulerOf(s, c);
  const fit = (p) => p && p.sex === 'm' && ageYears(s, p) >= 18 && ageYears(s, p) <= 55 && !hurtNow(s, p) && !p.unfree;
  if (fit(ru) && !c.regent && Math.hypot(ru.x - to.x, ru.y - to.y) < 110 && (c.rulerTrait === 'bold' || rnd(s) < GEN_RULER)) {
    if (!party.includes(ru)) party.push(ru);
    return ru;
  }
  let best = null, bs = -1;
  const nobles = new Set(c.nobles || []);
  for (const p of party) {
    const sc = (p.deeds || 0) + (p.warRec ? p.warRec.w * 4 - p.warRec.l : 0) + (nobles.has(p.id) ? 6 : 0) + Math.min(10, (p.wealth || 0) / 20) + ageYears(s, p) / 20;
    if (sc > bs) [best, bs] = [p, sc];
  }
  return best;
}
// a name for the battle: the place it was fought near, and what the ground was
function battleName(s, near, g, field) {
  const base = field ? `${near}${g.river ? ' Ford' : g.rough > 0.55 ? ' Hill' : g.wood > 0.35 ? ' Wood' : ' Field'}` : near;
  s.battleNames = s.battleNames || {};
  const k = (s.battleNames[base] = (s.battleNames[base] || 0) + 1);
  return { full: `the ${k > 1 ? ['', '', 'Second ', 'Third ', 'Fourth ', 'Fifth '][Math.min(5, k)] || `${k}th ` : ''}Battle of ${base}`, base };
}
// a battle between armies is over: the captains' records, the name it is remembered by, the field
function battleDone(s, r, b, near, field, ca, cb) {
  const n0 = b.live && b.live.n0 ? b.live.n0 : b.n0;
  if (!r.army || Math.min(n0[0], n0[1]) < 2) return; // marching into an undefended place is no battle
  const ga = r.cmd ? byId(s, r.cmd) : null, gd = b.cmdD ? byId(s, b.cmdD) : null;
  const nm = battleName(s, near, b.g, field);
  const [W, Lc, gw, gl] = b.won ? [ca, cb, ga, gd] : [cb, ca, gd, ga];
  for (const [p, won] of [[gw, true], [gl, false]]) {
    if (!p) continue;
    p.warRec = p.warRec || { b: 0, w: 0, l: 0 };
    p.warRec.b++;
    if (won) p.warRec.w++;
    else p.warRec.l++;
  }
  if (gw) {
    credit(s, gw, 4, 'general', nm.full);
    if (!gw.epithet && gw.warRec.w >= 2) {
      gw.epithet = `of ${nm.base}`;
      log(s, `Men now call ${gw.name} of the ${W.name} "${gw.name} of ${nm.base}", for the battle he won there.`, 'legend');
    }
  }
  W.fieldsWon = (W.fieldsWon || 0) + 1;
  Lc.fieldsLost = (Lc.fieldsLost || 0) + 1;
  if (r.war) W.triumphAt = s.tick;
  const dead = b.lostA + b.lostD, taken = (b.yA || 0) + (b.yD || 0);
  log(s, `So ended ${nm.full}: the ${W.name}${gw ? ` under ${genName(s, gw)}` : ''} beat the ${Lc.name}${gl ? ` under ${genName(s, gl)}${byId(s, gl.id) === gl ? '' : ', who fell there'}` : ''}. ${dead} ${dead === 1 ? 'man' : 'men'} died${taken ? ` and ${taken} ${taken === 1 ? 'was' : 'were'} taken` : ''}.`, 'war');
  histMark(s, 'war', nm.full.charAt(0).toUpperCase() + nm.full.slice(1));
  Culture.recall(s, W, 'won', { at: nm.base, foe: Lc, n: dead, who: gw ? gw.name : null });
  Culture.recall(s, Lc, 'lost', { at: nm.base, foe: W, n: dead });
  s.famous = (s.famous || []).concat([{ name: nm.full.charAt(0).toUpperCase() + nm.full.slice(1), x: b.x, y: b.y, tick: s.tick, w: W.id, l: Lc.id, dead, gw: gw ? genName(s, gw) : null }]).slice(-60);
}
// ---- a battle fought out round by round ----
// Nobody knows how a battle will go when the lines form. Each side has its numbers, its arms and its
// ground (the strength worked out in startBattle), and its nerve. The archers loose first; then the lines
// meet, and every round men fall on both sides, more on the side that is pressed. Losses and being pushed
// back wear down a side's nerve. Riders may get round a flank where the ground is open and no hedge of
// spears faces them; a captain may fall, and his men waver; or he may rally a wavering line. When one
// side's nerve goes it breaks and runs, and the winners cut down the slowest; if neither breaks by
// nightfall, the side worse off draws off in fair order. So a smaller army with its blood up, holding a
// hill, can beat a bigger one, and a battle that looked won can turn.
const LIVE_BATTLES = process.env.LIVE_BATTLES !== '0';
const LIVE_K = +(process.env.LIVE_K || 0.025), LIVE_TIRE = +(process.env.LIVE_TIRE || 0.07), LIVE_SMALL = +(process.env.LIVE_SMALL || 10), LIVE_ARROW = +(process.env.LIVE_ARROW || 0.05), LIVE_ROUNDS = 9, LIVE_BREAK = 0.2, LIVE_ROUT = +(process.env.LIVE_ROUT || 0.12), LIVE_DIE = 0.65;
const sideMen = (s, r, b, side) => {
  const out = new Set(b.live.out);
  return (side === 0 ? r.party : b.def).map((id) => byId(s, id)).filter((p) => p && !out.has(p.id) && p.task && p.task.raid === r.id && (side === 0 ? p.task.type === 'raid' : p.task.type === 'defend'));
};
function liveStep(s, r, b) {
  const L = b.live, to = s.settlements[r.to - 1];
  const ca = s.clans[r.clan - 1], cb = clanOfSt(s, to);
  const names = [ca.name, cb.name];
  const men = [sideMen(s, r, b, 0), sideMen(s, r, b, 1)];
  const n = [men[0].length, men[1].length];
  if (!L.n0) {
    // the men actually in the lines (some of a town's men were too far off to hear the alarm): the side's
    // strength is theirs
    L.n0 = n.slice();
    L.per = [b.sa / Math.max(1, n[0]), b.sd / Math.max(1, n[1])];
  }
  const nerveN = (side) => Math.max(LIVE_SMALL, L.n0[side]); // one man down in a handful does not break a war band at once
  const news = (text) => {
    L.news = text;
    log(s, text, 'war');
  };
  // men fall over the coming round; most die, some are carried off wounded
  const strike = (side, k, how, span) => {
    const list = men[side].filter((p) => !L.out.includes(p.id));
    let hit = 0;
    for (let j = 0; j < k && list.length; j++) {
      const p = list.splice(Math.floor(rnd(s) * list.length), 1)[0];
      L.out.push(p.id);
      b.doom.push([p.id, s.tick + Math.floor(rnd(s) * span), side, how === 'arrow' || rnd(s) < LIVE_DIE ? how : 'wound']);
      hit++;
    }
    return hit;
  };
  const leaderOf = (side) => (L.lead[side] && men[side].some((p) => p.id === L.lead[side]) ? byId(s, L.lead[side]) : null);
  const title = (side, p) => genName(s, p);
  if (s.tick < b.meleeAt) {
    // the volleys: each side's archers loose at the other line
    const g = b.g;
    for (const side of [0, 1]) {
      const shots = n[side] * L.bows[side] * (1 - g.wood * 0.8);
      if (shots < 0.5) continue;
      const k = Math.floor(shots * LIVE_ARROW + rnd(s));
      const hit = strike(1 - side, k, 'arrow', b.meleeAt - s.tick);
      L.m[1 - side] -= (2 * hit) / nerveN(1 - side) + 0.03;
    }
    L.next = b.meleeAt;
    return;
  }
  L.round++;
  const pow = [n[0] * L.per[0] * Math.max(0.3, L.m[0] + 0.3), n[1] * L.per[1] * Math.max(0.3, L.m[1] + 0.3)], tot = pow[0] + pow[1] || 1;
  const press = Math.min(n[0], n[1]) * LIVE_K * 2;
  const lost = [0, 0];
  for (const side of [0, 1]) {
    const k = Math.floor(press * (pow[1 - side] / tot) * (0.6 + rnd(s) * 0.8) + rnd(s));
    lost[side] = strike(side, k, 'blow', BATTLE_ROUND);
  }
  for (const side of [0, 1]) L.m[side] -= (2.2 * lost[side]) / nerveN(side) + LIVE_TIRE + 0.12 * (pow[1 - side] - pow[side]) / tot;
  // riders round a flank
  for (const side of [0, 1]) {
    // a hedge of spears holds riders off, until the line behind it starts to waver
    if (L.flank[side] || L.round < 2 || L.horse[side] < 0.1 || b.g.open < 0.5 || (L.wall[1 - side] && L.m[1 - side] > 0.45) || rnd(s) > 0.3) continue;
    L.flank[side] = 1;
    L.m[1 - side] -= 0.15 + 0.5 * L.horse[side];
    strike(1 - side, Math.max(1, Math.round(n[1 - side] * 0.05)), 'blow', BATTLE_ROUND);
    const kn = men[side].some((p) => (r.kinds || {})[p.id] === KIND.knight), at = b.field ? b.field.where : `before ${to.name}`;
    news(`${at[0].toUpperCase() + at.slice(1)}, the ${kn ? 'knights' : 'horsemen'} of the ${names[side]} rode round the flank of the ${names[1 - side]} and fell on them from the side.`);
  }
  // a captain falls, or rallies his men
  for (const side of [0, 1]) {
    const lp = leaderOf(side);
    if (!lp) continue;
    if (rnd(s) < (L.m[side] < 0.4 ? 0.06 : 0.03)) {
      L.out.push(lp.id);
      b.doom.push([lp.id, s.tick + 1, side, 'blow']);
      L.m[side] -= 0.2;
      news(`${title(side, lp)}, who led the ${names[side]}, was cut down in the press, and his men wavered.`);
    } else if (!L.rally[side] && L.m[side] < 0.35 && L.m[side] > LIVE_BREAK && rnd(s) < 0.35) {
      L.rally[side] = 1;
      L.m[side] += 0.18;
      news(`The line of the ${names[side]} was giving way when ${title(side, lp)} rallied it, and they stood again.`);
    }
  }
  b.doom.sort((x, y) => x[1] - y[1]);
  // the line that is winning pushes the other back a little
  const shove = Math.max(-0.5, Math.min(0.5, (L.m[0] - L.m[1]) * 0.6));
  if (Math.abs(shove) > 0.05) {
    const fx = b.ax - b.x, fy = b.ay - b.y, l = Math.hypot(fx, fy) || 1, dx = (-fx / l) * shove, dy = (-fy / l) * shove;
    b.x = +(b.x + dx).toFixed(2);
    b.y = +(b.y + dy).toFixed(2);
    b.ax = +(b.ax + dx).toFixed(2);
    b.ay = +(b.ay + dy).toFixed(2);
    for (const side of [0, 1]) for (const p of men[side]) if (p.task) {
      p.task.tx += dx;
      p.task.ty += dy;
    }
  }
  // one side breaks; or the day ends and the side worse off draws off
  const left = [n[0] - lost[0], n[1] - lost[1]];
  const broke = [0, 1].filter((side) => L.m[side] <= LIVE_BREAK || left[side] < L.n0[side] * 0.35 || left[side] <= 0);
  const over = L.round >= LIVE_ROUNDS;
  if (!broke.length && !over) {
    L.next = s.tick + BATTLE_ROUND;
    return;
  }
  const loser = broke.length === 2 || !broke.length ? (L.m[0] <= L.m[1] ? 0 : 1) : broke[0];
  b.won = loser === 1;
  b.breakAt = s.tick + BATTLE_ROUND;
  b.until = b.breakAt + BATTLE_ROUT;
  const flight = broke.length ? LIVE_ROUT : LIVE_ROUT / 3;
  const q = quarterOf([ca, cb][1 - loser]);
  for (const p of men[loser]) {
    if (L.out.includes(p.id) || rnd(s) >= flight) continue;
    L.out.push(p.id);
    b.doom.push([p.id, b.breakAt + Math.floor(rnd(s) * BATTLE_ROUT * 0.8), loser, rnd(s) < q ? 'yield' : 'rout']);
  }
  b.doom.sort((x, y) => x[1] - y[1]);
  const upset = (loser === 0 ? b.sa > b.sd * 1.25 : b.sd > b.sa * 1.25);
  if (broke.length) news(`After ${L.round} round${L.round > 1 ? 's' : ''} of fighting the ${names[loser]} broke and ran${upset ? `, though they had the stronger army` : ''}.`);
  else news(`Neither side broke; as the day ended the ${names[loser]} drew off, worse off of the two.`);
}
// the dead of a battle lie where they fell for a day
const FALLEN_MAX = 400;
function fallen(s, p, side, kind) {
  s.fallen = s.fallen || [];
  s.fallen.push([+p.x.toFixed(2), +p.y.toFixed(2), side, kind, s.tick, p.id % 8]);
  if (s.fallen.length > FALLEN_MAX) s.fallen.splice(0, s.fallen.length - FALLEN_MAX);
}
// raiders who win set a few roofs alight on their way out
function burnSome(s, to, x, y, n, why = 'raid') {
  const homes = s.buildings.filter((b) => b.built && !b.fire && b.settle === to.id && (!b.type || b.type === 'hut')).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
  for (const b of homes.slice(0, n)) catchFire(s, b, why);
  return Math.min(n, homes.length);
}
// ---- fire in the town ----
// Every hearth, oven, kiln and forge could set a roof alight. In a village the houses stand apart and
// a fire takes one home; in a crowded town of thatch and timber it leaps from roof to roof, downwind,
// faster in a dry summer or a drought, while the neighbours run with buckets to beat it out (fewer of
// them at night, when it is found late). Stone walls and slate hardly burn. Those asleep in a house
// that catches may not wake. After a great fire a people with laws makes rules: hearths covered at the
// curfew bell, buckets at every door, no thatch inside the town; and what burned is built again in
// the new way.
const IGNITE = 0.0012; // a building catching fire, per day: about one in two hundred a year
const SPREAD = { hide: 0.08, mud: 0.07, stone: 0.05 }; // a burning roof setting a neighbour's alight, per check (20 ticks): stone houses still have timber floors and roofs
const SPREAD_R = 3.3, BURN_TIME = Math.floor(DAY * 0.25), GREAT_FIRE = 10;
const FIERY = { forge: 3, kiln: 3 }; // the fires that were always lit
const windOf = (s) => hash(Math.floor(s.tick / (DAY / 2)), 977, s.seed) * Math.PI * 2; // the wind turns twice a day
const MONUMENT = new Set(['barrow', 'mound', 'henge', 'spring', 'tomb', 'memorial']);
function chiefMound(s, p, c, st) {
  const spot = civicSite(s, st, 'mound');
  if (!spot) return;
  const goods = (p.wealth || 0) > 0 ? Math.round(p.wealth * 0.4) : 0;
  p.wealth = (p.wealth || 0) - goods;
  const b = { id: s.nextId++, type: 'mound', style: 'stone', settle: st.id, x: spot.x, y: spot.y, wood: 0, need: 0, work: 0, built: true, owner: null, who: p.name };
  s.buildings.push(b);
  clearPlot(s, b);
  const with_ = c.techs.iron ? `${p.sex === 'f' ? 'her' : 'his'} ${p.sex === 'f' ? 'gold brooches and a silver cup' : 'iron sword, a gilded helmet'} and ${p.sex === 'f' ? 'fine cloth' : 'his horse'}` : c.techs.bronze ? `${p.sex === 'f' ? 'her' : 'his'} bronze ${p.sex === 'f' ? 'mirror' : 'sword'} and gold` : c.techs.copper ? `${p.sex === 'f' ? 'her' : 'his'} copper ${p.sex === 'f' ? 'ornaments' : 'axe'} and amber` : `${p.sex === 'f' ? 'her' : 'his'} finest stone axe and strings of beads`;
  log(s, `${p.name}, ${(c.rulerTitle || 'chief').toLowerCase()} of the ${c.name}, was laid under a great mound outside ${st.name}, with ${with_} beside ${p.sex === 'f' ? 'her' : 'him'}${goods >= 20 ? `: ${goods} in grave goods went into the earth` : ''}.`, 'death');
}
// ---- holy places and pilgrims ----
// Some places are holier than others: a spring where a people's god is said to dwell, the great
// stones, the grave of a prophet, a cathedral. Once a year, at midsummer, some of the devout walk to
// the holiest place of their faith within reach: to pray, to leave an offering, and the sick to be
// healed. Many sick pilgrims do get better (most would have anyway), each cure spreads the fame of
// the place, and its fame draws more pilgrims, from further off, the next year. The place feeds the
// pilgrims and keeps their offerings; they carry home the sicknesses of the crowd; outlaws wait for
// them on the roads. When a people turns to a new faith, its holy springs become holy wells of the new
// god; old stones of a forsaken faith are left to the sheep.
const CURE = { spring: 0.3, tomb: 0.25, henge: 0.1, cathedral: 0.2 }; // a fatally sick pilgrim who gets well there
const holyOf = (s) => s.holy || (s.holy = []);
const holyById = (s, id) => (s.holy || []).find((h) => h.id === id);
function addHoly(s, b, kind, faith, name, fame) {
  const h = { id: (s.nextHoly = (s.nextHoly || 0) + 1), b: b.id, kind, faith, name, fame, x: b.x + 0.5, y: b.y + 0.5, st: b.settle, since: s.tick, n: 0, cured: 0, gifts: 0, from: [], last: null };
  holyOf(s).push(h);
  return h;
}
// a spring a little way out from the village: at the water's edge if there is water near, else where
// it wells up out of the hillside, in a grove if there is one
function springSite(s, st) {
  const ok = (wet, maxD) => (i, x, y) => {
    const d = Math.hypot(x - st.x, y - st.y);
    if (d < 4 || d > maxD || s.tiles[i] === T.FIELD || s.tiles[i] === T.WATER || inTown(s, x, y) || (wet && !nearWater(s, x, y, 1))) return false;
    return civicFree(s, x, y, 2);
  };
  const a = rnd(s) * Math.PI * 2;
  return nearestTile(s, st.x + Math.cos(a) * 9, st.y + Math.sin(a) * 9, ok(true, 20), 12) || nearestTile(s, st.x, st.y, ok(true, 20), 20) || nearestTile(s, st.x + Math.cos(a) * 9, st.y + Math.sin(a) * 9, ok(false, 18), 10);
}
function prophetTomb(s, f, st, who) {
  const spot = civicSite(s, st, 'tomb');
  if (!spot) return;
  const b = { id: s.nextId++, type: 'tomb', style: 'stone', settle: st.id, x: spot.x, y: spot.y, wood: 0, need: 0, work: 0, built: true, owner: null, who };
  s.buildings.push(b);
  clearPlot(s, b);
  addHoly(s, b, 'tomb', f.id, `the tomb of ${who} at ${st.name}`, 35);
  log(s, `The followers of ${f.name} raised a shrine over the grave of ${who} at ${st.name}. The faithful come from far away to pray there.`, 'faith');
}
// which of a place's faiths a person keeps (a place's shares, dealt out by birth)
function faithOfPerson(s, fs, p) {
  const ks = Object.keys(fs).sort();
  let u = hash(p.id, 313, s.seed), k = ks[0];
  for (const x of ks) {
    k = x;
    if ((u -= fs[x]) < 0) break;
  }
  return +k;
}
function holyDay(s) {
  const H = holyOf(s);
  // a holy place whose stones are gone is forgotten
  for (let k = H.length - 1; k >= 0; k--) if (!s.buildings.some((b) => b.id === H[k].b && b.built)) H.splice(k, 1);
  const has = new Set(H.map((h) => h.b));
  // the great stones and the cathedrals
  for (const b of s.buildings) {
    if (!b.built || has.has(b.id) || (b.type !== 'henge' && b.type !== 'cathedral')) continue;
    const st = s.settlements[b.settle - 1];
    if (!st || !st.pop) continue;
    const c = clanOfSt(s, st), f = (b.type === 'cathedral' && faithById(s, +topFaith(faithsAt(s, st))[0])) || faithOfClan(s, c);
    addHoly(s, b, b.type, f.id, b.type === 'henge' ? `the great stones near ${st.name}` : `the cathedral of ${st.name}`, b.type === 'henge' ? 25 : 30);
  }
  // a spring sacred to its god for each people that buries its dead with rites, by its biggest village
  for (const c of livingClans(s)) {
    if (!c.techs.burial || c.springTry > s.tick - YEAR || H.some((h) => h.kind === 'spring' && h.clan === c.id) || rnd(s) > 0.15) continue;
    const st = s.settlements.filter((t) => t.pop >= 15 && t.clan === c.id && !t.nomad && !t.steppe).sort((a, b) => b.pop - a.pop)[0];
    if (!st) continue;
    // one holy spring serves a faith for a long way round
    if (H.some((h) => h.faith === faithOfClan(s, c).id && Math.hypot(h.x - st.x, h.y - st.y) < 45)) {
      c.springTry = s.tick;
      continue;
    }
    const spot = springSite(s, st);
    if (!spot) {
      c.springTry = s.tick; // no spring near: look again in a year
      continue;
    }
    const b = { id: s.nextId++, type: 'spring', style: 'stone', settle: st.id, x: spot.x, y: spot.y, wood: 0, need: 0, work: 0, built: true, owner: null };
    s.buildings.push(b);
    const f = faithOfClan(s, c), h = addHoly(s, b, 'spring', f.id, `the holy spring by ${st.name}`, 15);
    h.clan = c.id;
    log(s, `The people of ${st.name} hold the spring below the village sacred to ${f.god}. They tie rags to the tree beside it and drop offerings in the water, and the sick are brought to bathe there.`, 'faith');
  }
  // the grave of a prophet who died before there were tombs to raise (in worlds from before)
  for (const f of faithsOf(s)) {
    if (f.old || !f.prophet || f.tomb || s.people.some((p) => p.prophet === f.id)) continue;
    f.tomb = true;
    const st = s.settlements.find((t) => t.pop && !t.nomad && t.name === f.home);
    if (st) prophetTomb(s, f, st, f.prophet);
  }
  const yr = Math.floor(s.tick / YEAR);
  if (seasonOf(s) === 0 && s.holyYear !== yr) {
    s.holyYear = yr;
    for (const h of H) {
      h.last = { n: h.n, cured: h.cured, gifts: Math.round(h.gifts * 10) / 10, from: h.from.length };
      h.n = h.cured = h.gifts = 0;
      h.from = [];
      h.fame *= 0.9; // fame fades unless the pilgrims keep coming
      const st = s.settlements[h.st - 1];
      if (!st || !st.pop) {
        h.fame *= 0.85;
        continue;
      }
      // the place round it has turned to another faith
      const fs = faithsAt(s, st), top = +topFaith(fs)[0];
      if (top === h.faith || fs[top] < 0.6) continue;
      const nf = faithById(s, top), of = faithById(s, h.faith);
      if (h.kind === 'spring' && nf && !nf.old) {
        h.faith = top;
        h.name = h.name.replace('the holy spring', 'the holy well');
        log(s, `The spring by ${st.name}, once sacred to ${of ? of.god : 'the old gods'}, is now a holy well of ${nf.god}. The rags still hang on the tree.`, 'faith');
      } else if (h.kind === 'cathedral') h.faith = top;
      else h.fame *= 0.6; // a forsaken faith's holy place: fewer come every year
    }
    for (const st of s.settlements) {
      st.pilLast = st.pilOut || null;
      st.pilOut = null;
    }
  }
  for (const st of s.settlements) st.holyFame = 0;
  for (const h of H) {
    const st = s.settlements[h.st - 1];
    if (st) st.holyFame = Math.max(st.holyFame, h.fame);
  }
  if (seasonOf(s) === 1 && s.pilYear !== yr && H.length) {
    s.pilYear = yr;
    pilgrimsGo(s, H);
  }
  if (s.pilTrips) s.pilTrips = s.pilTrips.filter((t) => s.tick - t[2] < DAY * 2);
}
// midsummer: who sets out, and for where
function pilgrimsGo(s, H) {
  const byFaith = new Map();
  for (const h of H) (byFaith.get(h.faith) || byFaith.set(h.faith, []).get(h.faith)).push(h);
  const regs = regions(s), out = new Map();
  for (const st of s.settlements) {
    if (st.pop < 8 || st.nomad || st.steppe) continue;
    const c = clanOfSt(s, st), fs = faithsAt(s, st), boat = canBoat(c), here = regs[idx(Math.floor(st.x), Math.floor(st.y))];
    const goTo = {};
    for (const k of Object.keys(fs)) {
      let best = null, bs = 0;
      for (const h of byFaith.get(+k) || []) {
        const d = Math.hypot(h.x - st.x, h.y - st.y);
        if (d < 6 || d > 30 + h.fame) continue; // their own holy place is no pilgrimage
        if (!boat && regs[idx(Math.floor(h.x), Math.floor(h.y))] !== here) continue;
        const sc = (h.fame + 10) / (d + 15);
        if (sc > bs) {
          bs = sc;
          best = h;
        }
      }
      if (best) goTo[k] = best;
    }
    if (!Object.keys(goTo).length) continue;
    const cap = Math.max(1, Math.ceil(st.pop * 0.06));
    let well = 0, sick = 0;
    for (const p of s.people) {
      if (p.settle !== st.id || p.outlaw || p.unfree || p.carry || tiedHome(s, p)) continue;
      const a = ageYears(s, p);
      if (a < 15 || a > 65 || (p.task && (p.task.type === 'raid' || p.task.type === 'defend' || p.task.type === 'pilgrim' || onTrip(p)))) continue;
      if ((p.piety ?? 50) < 50 && !p.sick) continue;
      const h = goTo[faithOfPerson(s, fs, p)];
      if (!h || (p.sick ? sick >= 2 : well >= cap)) continue;
      if (rnd(s) > (0.05 + (0.15 * h.fame) / 100) * (p.sick ? 3 : 1) * ((p.piety ?? 50) > 75 ? 1.5 : 1) * (c.techs.philosophy ? 0.6 : 1)) continue;
      if (p.sick) sick++;
      else well++;
      const j = () => (rnd(s) - 0.5) * 2.5;
      p.task = { type: 'pilgrim', holy: h.id, stage: 0, tx: h.x + j(), ty: h.y + 1.2 + j() };
      p.path = null;
      st.pilOut = st.pilOut || { n: 0, to: h.name };
      st.pilOut.n++;
      if (isMine(c)) out.set(h, (out.get(h) || 0) + 1);
    }
  }
  // the spirit's own people on the road
  for (const [h, n] of out) {
    if (!h.told) {
      h.told = true;
      log(s, `${n === 1 ? 'A pilgrim' : `${n} pilgrims`} set out at midsummer for ${h.name}${CURE[h.kind] && n > 1 ? ', some of them sick and hoping to be healed' : ''}.`, 'faith');
    }
  }
}
// at the holy place: prayers, an offering, and for the sick a hope of healing
function pilgrimVisit(s, p, h, task) {
  const host = s.settlements[h.st - 1], home = stOf(s, p);
  h.n++;
  h.fame = Math.min(100, h.fame + 0.6 * (1 - h.fame / 100));
  if (home && !h.from.includes(home.id)) h.from.push(home.id);
  p.piety = Math.min(100, (p.piety ?? 50) + 15);
  const gift = Math.min(1.5, Math.max(0, (p.wealth || 0) * 0.08));
  if (gift > 0) {
    p.wealth -= gift;
    h.gifts += gift;
    if (host && host.pop) host.chest = (host.chest || 0) + gift; // where nobody keeps the place, the offerings go into the water
  }
  if (p.sick) {
    turnSick(s, p); // the long road brings the sickness to its turn
    const fatal = p.sick.fatal;
    if (!fatal || rnd(s) < CURE[h.kind] * (0.6 + h.fame / 125)) {
      // rest, clean water, care, and faith: the sick go home well, and the tale goes with them
      p.sick.fatal = false;
      h.cured++;
      h.fame = Math.min(100, h.fame + (fatal ? 4 : 1.5));
      task.cured = true;
      if (fatal && isMine(kp(s, p)) && h.toldCure !== Math.floor(s.tick / YEAR)) {
        h.toldCure = Math.floor(s.tick / YEAR);
        log(s, `${p.name} of ${home ? home.name : 'the hills'} was carried to ${h.name} sick unto death with ${DISEASES[p.sick.k].name}, and rose up well. The tale of it spreads.`, 'faith');
      }
    }
  }
  if (host && host.clan !== (home && home.clan)) addKnowledge(s, 0.3, p, 'socialize'); // news and ways from abroad
  if (home && h.st) (s.pilTrips = s.pilTrips || []).push([home.id, h.st, s.tick]); // and the sicknesses of the crowd
  // a crowd of pilgrims makes a fair of it: feasting, trading, and matches made between the villages
  if (h.n === 12 && h.kind !== 'henge' && host && host.pop) {
    const c = clanOfSt(s, host);
    if (!(c.gatherAt > s.tick)) c.gatherAt = s.tick + DAY / 2;
    if (h.fame >= 40 && h.toldCrowd !== Math.floor(s.tick / YEAR) && rnd(s) < 0.4) {
      h.toldCrowd = Math.floor(s.tick / YEAR);
      log(s, `Pilgrims crowd the roads to ${h.name} this summer, from ${h.from.length} places. ${host.name} feeds them, and grows rich on their offerings.`, 'faith');
    }
  }
  if (h.fame >= HOLY_GREAT && !h.great) {
    h.great = true;
    histMark(s, 'build', `${h.name[0].toUpperCase() + h.name.slice(1)} became a great place of pilgrimage`);
  }
}
// home again: devout, perhaps healed, and the home place a little steadier in its faith
function pilgrimHome(s, p, task) {
  const h = holyById(s, task.holy), st = stOf(s, p);
  if (!h || !st || !st.fs || st.fs[h.faith] == null || st.fs[h.faith] >= 0.98) return;
  const x = 0.004;
  for (const k in st.fs) st.fs[k] *= 1 - x;
  st.fs[h.faith] += x;
}
// Midsummer at the stones: the villages of a people come together, feast, trade and make matches.
function hengeDay(s) {
  if (seasonOf(s) !== 1) return;
  for (const b of s.buildings) {
    if (b.type !== 'henge' || !b.built) continue;
    const st = s.settlements[b.settle - 1];
    if (!st || !st.pop) continue;
    const c = clanOfSt(s, st);
    if (c.gatherAt > s.tick) continue;
    c.gatherAt = s.tick + DAY;
    const n = s.settlements.filter((t) => t.pop && t.clan === c.id && !t.nomad && Math.hypot(t.x - b.x, t.y - b.y) < 50).length;
    if (rnd(s) < 0.3) {
      if (s.peopled && !isMine(c) && s.people.length >= BUSY_WORLD) s.dayTally = { ...s.dayTally, stones: ((s.dayTally || {}).stones || 0) + 1 };
      else log(s, `At midsummer the ${c.name} gathered at the great stones near ${st.name}${n > 1 ? ` from ${n} places` : ''}. They watched the sun rise between the stones, feasted for days, and matches were made between the villages.`, 'love');
    }
  }
}
function townFireDay(s) {
  const winter = seasonOf(s) === 3; // every hearth lit all day
  for (const b of s.buildings) {
    if (!b.built || b.fire || b.smoulder || MONUMENT.has(b.type)) continue;
    const st = s.settlements[b.settle - 1];
    if (!st || !st.pop || st.nomad || st.steppe) continue;
    if (rnd(s) < IGNITE * (FIERY[b.type] || 1) * (winter ? 1.6 : 1) * (b.style === 'stone' ? 0.5 : 1) * (st.fireRules ? 0.6 : 1)) b.smoulder = s.tick + 1 + Math.floor(rnd(s) * DAY);
  }
}
// ---- households and kin ----
// A family line runs from father to son (or through the mother where there is no father). When both
// parents are dead or gone, a child is raised by kin: a grandmother or grandfather, a grown brother or
// sister, an aunt or uncle, in the same place if they can, or sent to them in a place nearby. A baby
// can be put to a nursing kinswoman's breast. A child with no kin at all is raised by the village and
// is more likely to die young.
const lineOf = (p) => p.line || p.father || p.mother || p.id;
function fosterOf(s, p, near) {
  const gp = p.gp || [];
  let best = null, bestR = 99;
  for (const q of near) {
    if (q === p || q.outlaw || q.unfree) continue;
    const a = ageYears(s, q);
    if (a < 17 || a > 70) continue;
    let r = gp.includes(q.id) ? 1 : (p.mother && q.mother === p.mother) || (p.father && q.father === p.father) ? 2 : (q.mother && gp.includes(q.mother)) || (q.father && gp.includes(q.father)) ? 3 : 0;
    if (!r) continue;
    if (q.sex === 'f' || (q.partner && byId(s, q.partner))) r -= 0.5; // a household with a woman in it
    if (q.settle !== p.settle) r += 2; // kin far off only if there are none at home
    if (r < bestR) {
      best = q;
      bestR = r;
    }
  }
  return best;
}
const KIN_WORD = (p, q) => ((p.gp || []).includes(q.id) ? (q.sex === 'f' ? 'grandmother' : 'grandfather') : (p.mother && q.mother === p.mother) || (p.father && q.father === p.father) ? (q.sex === 'f' ? 'sister' : 'brother') : q.sex === 'f' ? 'aunt' : 'uncle');
function fosterDay(s) {
  const live = new Map(s.people.map((p) => [p.id, p]));
  const byClan = new Map();
  for (const p of s.people) if (!p.outlaw) (byClan.get(p.settle) || byClan.set(p.settle, []).get(p.settle)).push(p);
  const told = new Set();
  for (const p of s.people) {
    if (p.outlaw || ageYears(s, p) >= 14) continue;
    const m = live.get(p.mother), f = live.get(p.father);
    if ((m && m.settle === p.settle && !m.outlaw) || (f && f.settle === p.settle && !f.outlaw)) {
      if (p.foster) p.foster = undefined; // a parent is home again
      continue;
    }
    const cur = p.foster && live.get(p.foster);
    if (cur && cur.settle === p.settle && !cur.outlaw) continue;
    const st = s.settlements[p.settle - 1];
    if (!st || !st.pop) continue;
    // kin at home first, then kin of the same people in the places round about
    let near = byClan.get(p.settle) || [];
    let q = fosterOf(s, p, near);
    if (!q && !st.nomad) {
      near = [];
      for (const t of s.settlements) if (t.pop && t !== st && t.clan === st.clan && !t.nomad && Math.hypot(t.x - st.x, t.y - st.y) < 40) near.push(...(byClan.get(t.id) || []));
      q = fosterOf(s, p, near);
    }
    const god = q ? null : ties.godparent(s, p, byClan.get(p.settle) || []);
    if (god) q = god[0];
    if (!q) {
      if (p.foster !== 0) p.orphanAt = s.tick;
      p.foster = 0; // no kin: the village raises them
      continue;
    }
    const word = god ? god[1] : KIN_WORD(p, q);
    p.foster = q.id;
    p.fosterWord = `${word} ${q.name}`;
    if (q.settle !== p.settle) {
      cancel(p);
      p.settle = q.settle;
      p.task = { type: 'homeward', tx: q.x, ty: q.y };
      p.path = null;
    }
    p.home = q.home || p.home;
    const dead = [p.mother, p.father].filter(Boolean)[0];
    const key = `${dead}|${q.id}`;
    if (!told.has(key) && (!s.peopled || isMine(kp(s, p))) && rnd(s) < 0.35) {
      told.add(key);
      const sibs = s.people.filter((o) => o !== p && ageYears(s, o) < 14 && ((p.mother && o.mother === p.mother) || (p.father && o.father === p.father))).length;
      const there = q.settle === st.id ? '' : ` in ${s.settlements[q.settle - 1].name}`;
      log(s, `${sibs ? `${p.name} and ${sibs === 1 ? 'a brother or sister' : `${sibs} brothers and sisters`}, left` : `${p.name}, left`} without father or mother, went to live with ${p.sex === 'f' || sibs ? 'their' : 'his'} ${word} ${q.name}${there}.`, 'love');
    }
  }
}

// Quarrels and blood feuds. Now and then a quarrel between men ends in a killing: over a field
// boundary, a stolen sheep, a debt, a woman, or drink. Without courts the dead man's kin must avenge
// him, and the killer's kin answer, until the families are worn out or make peace; a chief can make
// the killer's family pay blood money instead, and courts of law try the killer, take the price from
// his family, and outlaw him if they cannot pay. Feuding families do not marry each other.
const KILL_RATE = 0.0016; // a man killing another in a quarrel, per grown man per year, where there is no one to judge
const feudsOf = (s) => s.feuds || (s.feuds = []);
const feudBetween = (s, a, b) => feudsOf(s).some((f) => (f.a === a && f.b === b) || (f.a === b && f.b === a));
function quarrelWhy(s, c, st) {
  const w = ['over an insult at a feast'];
  if (c.techs.farming) w.push('over a field boundary', 'over water for the fields');
  if (c.techs.husbandry) w.push('over a stolen sheep');
  if (c.techs.barter) w.push('over a debt');
  if (st.aleDay >= 0.15) w.push('in a drunken brawl', 'in a drunken brawl');
  w.push('over a woman');
  return pick(s, w);
}
// how the killing is answered: blood money, the law, or the feud
function bloodPrice(s, killer, dead, c, st) {
  const price = Math.round(20 + 0.5 * Math.max(dead.wealth || 0, 10));
  const kinOf = (p) => s.people.filter((q) => q.settle && lineOf(q) === lineOf(p) && ageYears(s, q) >= 16 && !q.outlaw);
  const payers = [killer, ...kinOf(killer).filter((q) => q !== killer)];
  const can = payers.reduce((n, q) => n + Math.max(0, q.wealth || 0), 0);
  const heirs = kinOf(dead).filter((q) => q.id !== dead.id);
  const judged = c.techs.law ? 0.75 : c.techs.chiefdom ? 0.45 : 0.12;
  if (rnd(s) < judged && (can >= price * 0.6 || !c.techs.barter)) {
    // blood money: the killer's kin pay the dead man's kin (in a people without silver, in cattle and goods)
    if (c.techs.barter && heirs.length) {
      let owed = Math.min(price, can);
      for (const q of payers) {
        const t = Math.min(owed, Math.max(0, q.wealth || 0));
        q.wealth -= t;
        owed -= t;
        if (owed <= 0) break;
      }
      for (const q of heirs) q.wealth = (q.wealth || 0) + Math.min(price, can) / heirs.length;
    }
    log(s, c.techs.law ? `The judges at ${st.name} made the kin of ${killer.name} pay ${dead.name}'s family ${c.techs.barter ? `${price} in blood money` : 'blood money in cattle and goods'}. The matter is closed.` : `The ${c.rulerTitle ? c.rulerTitle.toLowerCase() : 'elders'} of the ${c.name} made the kin of ${killer.name} pay ${dead.name}'s family blood money, and there will be no feud.`, 'info');
    return;
  }
  if (c.techs.law) {
    // the court outlaws a killer whose kin cannot pay: he runs to the woods, or abroad
    const band = bandsOf(s).filter((b) => b.men < BAND_MAX && Math.hypot(b.x - st.x, b.y - st.y) < 60).sort((a, b) => Math.hypot(a.x - st.x, a.y - st.y) - Math.hypot(b.x - st.x, b.y - st.y))[0];
    if (band) {
      goOutlaw(s, killer, band);
      band.men = (band.men || 0) + 1;
      log(s, `${killer.name}'s kin could not pay the blood price for ${dead.name}, and the court at ${st.name} declared him an outlaw. He has run to the woods.`, 'hurt');
      return;
    }
  }
  const f = { a: lineOf(dead), b: lineOf(killer), at: st.id, n: 1, since: s.tick, last: s.tick, turn: 'a', aName: fullName(s, dead), bName: fullName(s, killer) };
  feudsOf(s).push(f);
  log(s, `${dead.name}'s kin at ${st.name} have sworn to avenge him. A blood feud has begun between the families of ${dead.name} and ${killer.name}.`, 'war');
}
function feudDay(s) {
  const winter = seasonOf(s) === 3;
  for (const st of s.settlements) {
    if (!st.pop || st.pop < 8) continue;
    const c = clanOfSt(s, st);
    const men = s.people.filter((p) => p.settle === st.id && p.sex === 'm' && !p.outlaw && !p.unfree && ageYears(s, p) >= 17 && ageYears(s, p) <= 50);
    if (men.length < 3) continue;
    const q = (KILL_RATE / 4) * men.length * (c.techs.law ? 0.35 : c.techs.chiefdom ? 0.6 : 1) * (st.aleDay >= 0.15 ? 1.3 : 1) * ((st.unrest || 0) >= 50 ? 1.5 : 1) * (winter ? 0.8 : 1);
    if (rnd(s) >= q) continue;
    // most killings come out of an old quarrel; a few are strangers to each other, and drunk or proud
    const old = rnd(s) < 0.85 ? ties.killing(s, men) : null;
    const killer = old ? old[0] : pick(s, men), dead = old ? old[1] : pick(s, men.filter((p) => p !== killer && lineOf(p) !== lineOf(killer) && !kin(s, p, killer)));
    if (!dead) continue;
    const why = (old && old[2]) || quarrelWhy(s, c, st), gone = ties.slim(dead);
    log(s, `${cap1(why)}, ${killer.name} killed ${dead.name} at ${st.name}.`, 'death');
    die(s, dead, `was killed by ${killer.name} in a quarrel`);
    ties.slain(s, killer, gone, why);
    bloodPrice(s, killer, dead, c, st);
    ties.feudBegan(s, killer, gone, why);
  }
  // the feuds: a killing answers a killing, until the families make peace or are worn out
  const fs = feudsOf(s);
  for (let i = fs.length - 1; i >= 0; i--) {
    const f = fs[i];
    const st = s.settlements[f.at - 1];
    const c = st && st.pop ? clanOfSt(s, st) : null;
    const tired = s.tick - f.last > YEAR * 3;
    const peace = c ? 0.03 * (c.techs.law ? 3 : c.techs.chiefdom ? 2 : 1) * (1 + 0.6 * (f.n - 1)) : 1;
    if (!c || tired || rnd(s) < peace) {
      fs.splice(i, 1);
      if (c && !tired) log(s, `After ${f.n === 1 ? 'one death' : `${f.n} deaths`}, the families of ${f.aName} and ${f.bName} at ${st.name} made peace${c.techs.chiefdom ? ` before the ${c.rulerTitle ? c.rulerTitle.toLowerCase() : 'elders'}` : ' at the elders\' fire'}, and the feud is over.`, 'info');
      continue;
    }
    if (rnd(s) >= 0.07 * (c.techs.law ? 0.4 : c.techs.chiefdom ? 0.7 : 1)) continue;
    // the side whose turn it is takes its revenge on a man of the other line
    const [avenge, on] = f.turn === 'a' ? [f.a, f.b] : [f.b, f.a];
    const grown = (line) => s.people.filter((p) => lineOf(p) === line && p.sex === 'm' && !p.unfree && ageYears(s, p) >= 16 && ageYears(s, p) <= 60 && p.settle && Math.hypot(stOf(s, p).x - st.x, stOf(s, p).y - st.y) < 40);
    const by = grown(avenge).filter((p) => !p.outlaw), targets = grown(on);
    if (!by.length || !targets.length) continue;
    const side = f.turn;
    const k = ties.avenger(s, f, side, by) || pick(s, by), v = targets.find((p) => p.name === (f.turn === 'a' ? f.bName : f.aName)) || pick(s, targets);
    f.n++;
    f.last = s.tick;
    f.turn = f.turn === 'a' ? 'b' : 'a';
    const gone = ties.slim(v), at = stOf(s, v).name;
    die(s, v, `was killed by ${k.name} in a blood feud`, true);
    const avenged = ties.avenged(s, f, side, k, gone);
    log(s, `${k.name} killed ${v.name} at ${at}${avenged}${avenged ? ',' : ''} in the feud between the families of ${f.aName} and ${f.bName}.${f.n >= 4 ? ' The feud has taken ' + f.n + ' lives.' : ''}`, 'war');
  }
}

// What passes at a wedding. Where people plough, the bride's family gives a dowry, which goes with
// her to her new household, and a poor man's daughter marries late or not at all. Where people hoe
// their fields or keep herds, the groom's family pays a bride price to hers, and a poor young man must
// wait. Foragers give neither. (Only where people own things: from Barter on.)
const customOf = (c) => (!c.techs.barter || !c.techs.farming ? null : c.techs.plough ? 'dowry' : 'bridewealth');
const familyWealth = (s, p) => (p.wealth || 0) + [p.father, p.mother].reduce((n, id) => { const q = id && byId(s, id); return n + (q ? q.wealth || 0 : 0); }, 0);
function marryOdds(s, p) {
  const c = kp(s, p), cus = customOf(c);
  if (!cus || (cus === 'dowry') !== (p.sex === 'f')) return 1;
  const st = p.settle && s.settlements[p.settle - 1];
  return st && st.midWealth > 0 && familyWealth(s, p) < st.midWealth * 0.5 ? 0.65 : 1;
}
function weddingGifts(s, bride, groom) {
  const c = kp(s, groom), cus = customOf(c);
  if (!cus) return;
  if (cus === 'dowry') {
    const payer = [bride.father, bride.mother].map((id) => id && byId(s, id)).filter((q) => q && (q.wealth || 0) > 2).sort((a, b) => b.wealth - a.wealth)[0];
    if (!payer) return;
    const d = Math.round(payer.wealth * 0.25);
    payer.wealth -= d;
    bride.wealth = (bride.wealth || 0) + d;
    bride.dowry = d;
    if (d >= 60 && rnd(s) < 0.4) log(s, `${bride.name}, daughter of ${payer.name}, brought a dowry of ${d} to her marriage with ${groom.name}.`, 'love');
  } else {
    const payer = [groom.father, groom.mother].map((id) => id && byId(s, id)).filter((q) => q && (q.wealth || 0) > 2).sort((a, b) => b.wealth - a.wealth)[0] || ((groom.wealth || 0) > 2 ? groom : null);
    if (!payer) return;
    const b = Math.round(payer.wealth * 0.15);
    const to = [bride.father, bride.mother].map((id) => id && byId(s, id)).find(Boolean) || bride;
    payer.wealth -= b;
    to.wealth = (to.wealth || 0) + b;
    groom.bridePrice = bride.bridePrice = b;
    if (b >= 40 && rnd(s) < 0.4) log(s, `${groom.name}'s family paid a bride price of ${b}${keepsBeast(stOf(s, groom), 'cow') ? ', most of it in cattle,' : keepsBeast(stOf(s, groom), 'sheep') ? ', most of it in sheep,' : ''} for ${bride.name}.`, 'love');
  }
}
function kinDay(s) {
  // what a family of middling means has, in each place: the measure of a rich or a poor match
  for (const st of s.settlements) {
    if (!st.pop || !customOf(clanOfSt(s, st))) continue;
    const w = s.people.filter((p) => p.settle === st.id && ageYears(s, p) >= 30).map((p) => p.wealth || 0).sort((a, b) => a - b);
    st.midWealth = w.length ? w[Math.floor(w.length / 2)] : 0;
  }
  fosterDay(s);
  feudDay(s);
}

// ---- readers and scribes ----
// A people that knows Writing does not all read. At first only a few can: the priests, the chief's
// household, a scribe or two, the merchants who keep accounts. Children learn their letters from a
// parent who reads, at a school (the children of families who can spare them, boys more than girls),
// or as novices of the priests; priests learn as part of their calling, and merchants and physicians
// once there is paper and books. Writing, schools and paper help a people learn only as far as it has
// readers, and what an old person knew is lost with them unless they, or enough others, could write.
const READ_FULL = { writing: 0.06, schools: 0.22, paper: 0.3 }; // the share of readers at which each gives its whole effect
const READ_FX = { writing: 1.5, schools: 1.4, paper: 1.15 }; // as in techs.js
function readK(c, share) {
  let k = 1;
  for (const t in READ_FX) if (c.techs[t]) k *= (1 + (READ_FX[t] - 1) * Math.min(1, share / READ_FULL[t])) / READ_FX[t];
  return k;
}
function readSeed(s, c) {
  // when a people first has writing (or a world from before readers): who can already read
  c.readSeeded = true;
  const mine = s.people.filter((p) => kp(s, p) === c && !p.reads);
  const rich = mine.filter((p) => ageYears(s, p) >= 16).sort((a, b) => (b.wealth || 0) - (a.wealth || 0));
  const top = new Set(rich.slice(0, Math.ceil(rich.length * 0.1)).map((p) => p.id));
  const house = new Set([c.ruler, ...(c.nobles || [])]);
  for (const p of mine) {
    const a = ageYears(s, p);
    if (a < 10) continue;
    const q = house.has(p.id) ? 1 : p.job === 'priest' ? 0.9 : p.job === 'trader' ? 0.4 : top.has(p.id) ? 0.35 : 0.015;
    if (rnd(s) < q * (p.sex === 'f' && !house.has(p.id) ? 0.4 : 1)) p.reads = true;
  }
}
function readDay(s) {
  const schools = new Set(), cloisters = new Set();
  for (const b of s.buildings) if (b.built && (b.type === 'school' || b.type === 'university')) schools.add(b.settle); else if (b.built && (b.type === 'monastery' || b.type === 'temple')) cloisters.add(b.settle);
  for (const c of s.clans) if (c.techs.writing && !c.readSeeded && s.settlements.some((t) => t.pop && t.clan === c.id)) readSeed(s, c);
  const tot = new Map(), rd = new Map();
  for (const p of s.people) {
    const c = kp(s, p);
    if (!c.techs.writing) continue;
    const a = ageYears(s, p);
    if (a >= 12) {
      tot.set(c, (tot.get(c) || 0) + 1);
      if (p.reads) rd.set(c, (rd.get(c) || 0) + 1);
    }
    if (p.reads || a < 7 || a >= 45 || p.outlaw || p.unfree) continue;
    let q = 0; // chance a year of learning to read
    if (a < 15) {
      const st = p.settle && s.settlements[p.settle - 1];
      if ([p.mother, p.father, p.foster].some((id) => { const r = id && byId(s, id); return r && r.reads && r.settle === p.settle; })) q += 0.16;
      if (st && schools.has(st.id)) q += (familyWealth(s, p) >= (st.midWealth || 0) ? 0.28 : 0.08) * (p.sex === 'f' ? 0.45 : 1);
      if (st && cloisters.has(st.id) && p.sex === 'm') q += 0.02; // a novice of the priests
      if (prenticeOf(s, p) === 'priest') q += 0.4;
    } else {
      if (p.job === 'priest') q += 0.35;
      if (p.job === 'trader' && c.techs.paper) q += 0.12;
      if (p.job === 'healer' && c.techs.physicians && c.techs.paper) q += 0.12;
    }
    if (q && rnd(s) < q / 4) p.reads = true;
  }
  for (const c of s.clans) {
    if (!c.techs.writing) {
      c.readK = 1;
      continue;
    }
    const share = (rd.get(c) || 0) / Math.max(1, tot.get(c) || 0);
    c.readShare = +share.toFixed(3);
    c.readK = readK(c, share);
    // the chronicle marks when reading spreads among a people
    const step = [0.1, 0.25, 0.5].filter((x) => share >= x).length;
    if (step > (c.readStep || 0) && (tot.get(c) || 0) >= 30) {
      c.readStep = step;
      log(s, `${['One in ten', 'One in four', 'Half'][step - 1]} of the grown ${c.name} can now read and write${step === 1 ? '' : step === 2 ? ': the merchants keep accounts, and the schools fill' : ', and books pass from hand to hand'}.`, 'idea');
    }
  }
}

// ---- wolves ----
// Wolves live where the deer are and the land is wild. They come down on the flocks, worst in a hard
// winter, unless herders watch them; now and then a herd boy out alone with the sheep does not come
// home. As the woods are cleared and the deer hunted out the wolves go too, and a people with chiefs
// puts a price on wolf heads once they have cost it dear.
const WOLF_RAID = 0.6; // chance a day of wolves at a flock where the land is as wild as it gets
const WOLF_PACK = 1.25, WOLF_STRAY = 0.45; // raids where a pack is near, and where none is
function wolvesAt(s, x, y) {
  const g = gameOf(s);
  let w = 0, n = 0;
  const bx0 = Math.floor(x / CHB), by0 = Math.floor(y / CHB);
  for (let by = by0 - 2; by <= by0 + 2; by++)
    for (let bx = bx0 - 2; bx <= bx0 + 2; bx++) {
      if (bx < 0 || by < 0 || bx >= CW || by >= CH) continue;
      w += g[by * CW + bx];
      n++;
    }
  return n ? Math.min(1, w / n / 8) : 0;
}
function wolfDay(s) {
  const sn = seasonOf(s);
  s.wolfSeen = (s.wolfSeen || []).filter((w) => w[3] > s.tick);
  for (const st of s.settlements) {
    if (!st.pop || !(st.herd > 0)) continue;
    const at = grazeAt(s, st) || st; // where the flocks are today: the summer pasture is wilder
    const harsh = wxFor(s, clanOfSt(s, st)) === 'harsh';
    const w = wolvesAt(s, at.x, at.y) * (st.bounty ? 0.4 : 1);
    st.wolves = +w.toFixed(2);
    const care = st.care || 0;
    // the raids come from a pack out in the wild country near: with none near, only a stray wolf or two
    const pack = packNear(s, at.x, at.y);
    const q = WOLF_RAID * w * w * (sn === 3 ? (harsh ? 3 : 2) : sn === 2 ? 1.2 : 0.6) * (1 - 0.7 * care) * (pack ? WOLF_PACK : WOLF_STRAY);
    if (rnd(s) >= q) continue;
    if (pack) pack.raid = { x: at.x + 0.5, y: at.y + 0.5, until: s.tick + Math.floor(DAY * 0.5) };
    // a raid on the flock: the fewer watching, the more are killed
    const f = Math.min(0.4, 0.04 + 0.2 * rnd(s) * (1.3 - care)) * (st.steppe ? 1 : 0.6);
    const n = Math.max(1, Math.round(st.herd * f));
    let animals = keepsBeast(st, 'sheep') || st.steppe ? 'sheep' : 'goats';
    if (st.beasts && !st.steppe) {
      let left = n;
      for (const k of ['sheep', 'goat', 'cow']) { // the small beasts first, and calves if there is nothing else
        const m = Math.min(left, Math.floor(st.beasts[k] || 0));
        if (m && left === n) animals = BEASTS[k].many;
        st.beasts[k] = (st.beasts[k] || 0) - m;
        left -= m;
      }
      countHerd(st);
    }
    const was = st.flockLoss && st.flockLoss.until > s.tick ? st.flockLoss.f : 0;
    st.flockLoss = { f: Math.min(0.5, was + f), until: s.tick + YEAR / 2 }; // fewer to milk and kill until the lambs grow
    st.wolfKills = (st.wolfKills || 0) + n;
    const ox = at.x + 0.5 + (rnd(s) - 0.5) * 6, oy = at.y + 0.5 + (rnd(s) - 0.5) * 6;
    s.wolfSeen.push([+ox.toFixed(1), +oy.toFixed(1), 2 + Math.floor(rnd(s) * 3), s.tick + Math.floor(DAY * 0.35)]);
    // a child minding the flock alone
    const boy = sn === 3 && rnd(s) < 0.06 * (1 - care) && s.people.find((p) => p.settle === st.id && p.task && p.task.type === 'herd' && p.task.child);
    if (boy) {
      log(s, `Wolves came down on the ${animals} of ${st.name}${harsh ? ' in the hard winter' : ''}, and ${boy.name}, who was minding them, never came home.`, 'hurt');
      die(s, boy, 'was taken by wolves while minding the flock');
    } else if (!(st.wolfLogged > s.tick - YEAR) && (n >= (st.steppe ? 3 : 5) || (harsh && n >= 3))) {
      st.wolfLogged = s.tick;
      log(s, `Wolves came down on the ${animals} of ${st.name}${harsh ? ' in the hard winter' : sn === 3 ? ' in the winter dark' : ' in the night'} and killed ${n}.`, 'hurt');
    }
    const c = clanOfSt(s, st);
    if (!st.bounty && c.techs.chiefdom && st.wolfKills >= 12) {
      st.bounty = true;
      log(s, `The ${c.name} put a price on wolf heads, and the hunters of ${st.name} go out after them. The wolves will be fewer round ${st.name} now.`, 'info');
    }
  }
}
// ---- wild herds ----
// The game on the land moves in herds, and the herds keep to the wild, away from people. Each herd has
// a summer ground on open grass and a winter ground in the shelter of the woods, and walks between them
// in spring and autumn. A herd is as big as the game left on the land round it, so a hunted-out country
// has small herds or none. A new place pushes the herds' grounds further off; a wildfire scatters them,
// and the green grass on burnt ground draws them back the next summer. When a herd passes near a
// hunting people its hunters have a good season. Wild cattle (the aurochs) keep to open country and are
// dangerous to hunt, and once the last of them is killed they never come back.
// Wolf packs follow the herds. A raid on a flock comes from a pack that is near, and a people with a
// price on wolf heads runs the packs round it down.
const HERD_MAX = 22; // herds in a world of the old size, when the land is wild everywhere
const HERD_WALK = 0.05; // tiles a tick on the move: a season's walk is about 24 tiles
const HERD_NEAR = 30; // how near a herd must pass for a people's hunters to go after it
const PACK_NEAR = 45; // how near a pack must be to the flock for a raid to come from it
// what share of each 8x8 block is woods and what share open grass, worked out once a day
const mixCache = new WeakMap();
function landMix(s) {
  const day = dayOf(s);
  let c = mixCache.get(s);
  if (c && c.day === day) return c;
  const tree = new Float32Array(CW * CH), open = new Float32Array(CW * CH);
  for (let b = 0; b < tree.length; b++) {
    const bx = (b % CW) * CHB, by = Math.floor(b / CW) * CHB;
    let n = 0, tr = 0, op = 0;
    for (let y = by; y < Math.min(H, by + CHB); y++)
      for (let x = bx; x < Math.min(W, bx + CHB); x++) {
        const t = s.tiles[y * W + x];
        n++;
        if (t === T.TREE) tr++;
        else if (t === T.GRASS || t === T.BUSH) op++;
      }
    tree[b] = n ? tr / n : 0;
    open[b] = n ? op / n : 0;
  }
  c = { day, tree, open, fear: null };
  mixCache.set(s, c);
  return c;
}
// how much people frighten the game off each block (as in gameDay)
function wildFear(s) {
  const m = landMix(s);
  if (m.fear) return m.fear;
  const fear = new Float32Array(CW * CH);
  for (const st of s.settlements) {
    if (!st.pop) continue;
    const r = 6 + Math.sqrt(st.pop) * 2 + 8; // herds keep a little further off than the deer that stray near
    for (let by = Math.max(0, Math.floor((st.y - r) / CHB)); by <= Math.min(CH - 1, Math.floor((st.y + r) / CHB)); by++)
      for (let bx = Math.max(0, Math.floor((st.x - r) / CHB)); bx <= Math.min(CW - 1, Math.floor((st.x + r) / CHB)); bx++) {
        const d = Math.hypot(bx * CHB + 4 - st.x, by * CHB + 4 - st.y);
        if (d < r) fear[by * CW + bx] = Math.min(1, fear[by * CW + bx] + (1 - d / r) * Math.min(1, 0.3 + st.pop / 25));
      }
  }
  m.fear = fear;
  return fear;
}
const blockAt = (s, bx, by) => (bx < 0 || by < 0 || bx >= CW || by >= CH ? -1 : by * CW + bx);
// the mean game on the 5x5 blocks round a point
function gameRound(s, x, y) {
  const g = gameOf(s), bx0 = Math.floor(x / CHB), by0 = Math.floor(y / CHB);
  let sum = 0, n = 0;
  for (let by = by0 - 2; by <= by0 + 2; by++)
    for (let bx = bx0 - 2; bx <= bx0 + 2; bx++) {
      const b = blockAt(s, bx, by);
      if (b < 0) continue;
      sum += g[b];
      n++;
    }
  return n ? sum / n : 0;
}
// the best ground for a herd in summer (open grass, the fresh green of burnt land) or winter (woods)
function herdGround(s, h, winter, from) {
  const g = gameOf(s), mix = landMix(s), fear = wildFear(s), reg = regionAt(s, from.x, from.y);
  const burnt = new Set();
  if (!winter) for (const [i, at, stump] of s.burnScars || []) if (!stump && s.tick - at < YEAR * 2) burnt.add(blockOf(i % W, (i / W) | 0));
  const fx = Math.floor(from.x / CHB), fy = Math.floor(from.y / CHB);
  let best = null;
  for (let by = fy - 5; by <= fy + 5; by++)
    for (let bx = fx - 5; bx <= fx + 5; bx++) {
      const b = blockAt(s, bx, by), d = Math.hypot(bx - fx, by - fy);
      if (b < 0 || d < 2 || d > 5.2) continue;
      if (fear[b] > 0.25 || g[b] < 1.5) continue;
      const x = bx * CHB + 4, y = by * CHB + 4;
      if (!inMap(x, y) || s.tiles[idx(x, y)] === T.WATER || regionAt(s, x, y) !== reg) continue;
      const kind = h.k === 'aurochs' ? mix.open[b] * 1.4 : winter ? mix.tree[b] : mix.open[b] * 0.8 + mix.tree[b] * 0.3;
      const v = g[b] * (0.3 + kind) * (1 - fear[b]) * (1 - fear[b]) * (burnt.has(b) ? 1.6 : 1) * (0.85 + 0.3 * hash(bx, by, h.id));
      if (!best || v > best.v) best = { x, y, v };
    }
  return best ? { x: best.x, y: best.y } : null;
}
// a few steps from a ground, on land
function grazeSpot(s, at, r) {
  for (let k = 0; k < 8; k++) {
    const x = Math.floor(at.x + (rnd(s) - 0.5) * 2 * r), y = Math.floor(at.y + (rnd(s) - 0.5) * 2 * r);
    if (inMap(x, y) && s.tiles[idx(x, y)] !== T.WATER && s.tiles[idx(x, y)] !== T.FIELD) return { x: x + 0.5, y: y + 0.5 };
  }
  return { x: at.x, y: at.y };
}
function newHerd(s, x, y) {
  const mix = landMix(s), b = blockOf(x, y);
  const k = !s.aurochsGone && mix.open[b] > 0.4 && rnd(s) < 0.45 ? 'aurochs' : 'deer';
  const h = { id: (s.herdId = (s.herdId || 0) + 1), k, x: x + 0.5, y: y + 0.5, tx: x + 0.5, ty: y + 0.5, n: 0, taken: 0 };
  h.sum = herdGround(s, h, false, h) || { x: x + 0.5, y: y + 0.5 };
  h.win = herdGround(s, h, true, h.sum) || { x: x + 0.5, y: y + 0.5 };
  if (Math.hypot(h.sum.x - h.win.x, h.sum.y - h.win.y) < 8) return null; // nowhere to move between: no herd
  h.n = Math.round(gameRound(s, x, y) * (k === 'aurochs' ? 2.2 : 3.5));
  return h.n >= 6 ? h : null;
}
function herdDay(s) {
  const herds = (s.herds = s.herds || []), packs = (s.packs = s.packs || []);
  const g = gameOf(s), fear = wildFear(s), sn = seasonOf(s);
  // each herd is as big as the game the land round it still holds
  for (const h of herds) h.n = Math.round(gameRound(s, h.x, h.y) * (h.k === 'aurochs' ? 2.2 : 3.5));
  s.herds = herds.filter((h) => {
    if (h.n >= 4) return true;
    if (h.k === 'aurochs' && !herds.some((o) => o !== h && o.k === 'aurochs' && o.n >= 4) && !s.aurochsGone) {
      s.aurochsGone = s.tick;
      const st = s.settlements.filter((t) => t.pop).sort((a, b) => Math.hypot(a.x - h.x, a.y - h.y) - Math.hypot(b.x - h.x, b.y - h.y))[0];
      log(s, `The last of the wild cattle${st ? ` were killed in the country near ${st.name}` : ' are gone'}. The great black bulls that the first people hunted are no more, and they will never be seen again.`, 'hurt');
      histMark(s, 'land', 'The last wild cattle were killed');
    }
    return false;
  });
  // a ground that people have come to, or that has been hunted out, is given up for another
  for (const h of s.herds)
    for (const key of ['sum', 'win']) {
      const b = blockOf(h[key].x, h[key].y);
      if (fear[b] > 0.35 || g[b] < 1) h[key] = herdGround(s, h, key === 'win', h[key === 'win' ? 'sum' : 'win']) || h[key];
    }
  // where the herds go today: to the summer grass in spring, back to the woods in autumn
  for (const h of s.herds) {
    if (h.scared > s.tick) continue;
    const to = sn === 0 || sn === 1 ? h.sum : h.win;
    const d = Math.hypot(to.x - h.x, to.y - h.y);
    h.walk = d > 6;
    if (d > 6) Object.assign(h, { tx: to.x, ty: to.y });
    else {
      const at = grazeSpot(s, to, 5);
      h.tx = at.x;
      h.ty = at.y;
    }
  }
  // new herds in wild country that has none
  const cap = Math.round(HERD_MAX * AREA);
  for (let tries = s.herdsV ? (rnd(s) < 0.3 ? 20 : 0) : 400; tries > 0 && s.herds.length < cap; tries--) {
    const x = Math.floor(rnd(s) * W), y = Math.floor(rnd(s) * H), b = blockOf(x, y);
    if (s.tiles[idx(x, y)] === T.WATER || g[b] < (landMix(s).open[b] > 0.5 ? 3.5 : 5) || fear[b] > 0.05) continue;
    if (s.herds.some((o) => Math.hypot(o.x - x, o.y - y) < 32 || Math.hypot(o.sum.x - x, o.sum.y - y) < 20 || Math.hypot(o.win.x - x, o.win.y - y) < 20)) continue;
    const h = newHerd(s, x, y);
    if (h) {
      s.herds.push(h);
      if (s.herdsV) break; // one a day once the world has its herds
    }
  }
  s.herdsV = 1;
  // hunters go out to a herd passing near: deer come close enough to hunt
  const live = s.settlements.filter((t) => t.pop && !t.nomad && canHunt(clanOfSt(s, t)));
  const fromHerd = s.deer.filter((d) => d.herd).length;
  if (fromHerd < 4 + live.length)
    for (const st of live) {
      const reg = regionAt(s, st.x, st.y);
      for (const h of s.herds) {
        const d = Math.hypot(h.x - st.x, h.y - st.y);
        if (d > HERD_NEAR || rnd(s) > 0.5 * Math.min(1, h.n / 15) || regionAt(s, h.x, h.y) !== reg) continue;
        const x = Math.floor(h.x + (rnd(s) - 0.5) * 4), y = Math.floor(h.y + (rnd(s) - 0.5) * 4);
        if (!inMap(x, y) || s.tiles[idx(x, y)] === T.WATER) continue;
        s.deer.push({ x: x + 0.5, y: y + 0.5, tx: x + 0.5, ty: y + 0.5, herd: h.id, k: h.k === 'aurochs' ? 1 : 0, until: s.tick + DAY * 1.5 });
      }
    }
  packDay(s);
}
// a herd walks (or grazes), a tick at a time; a river it fords, a lake or the sea it goes round
function wildStep(s, o, tx, ty, v) {
  const dx = tx - o.x, dy = ty - o.y, d = Math.hypot(dx, dy);
  if (d < v) {
    o.x = tx;
    o.y = ty;
    return true;
  }
  for (const turn of [0, 0.6, -0.6, 1.2, -1.2]) {
    const a = Math.atan2(dy, dx) + turn, nx = o.x + Math.cos(a) * v, ny = o.y + Math.sin(a) * v;
    if (!inMap(Math.floor(nx), Math.floor(ny))) continue;
    if (s.tiles[idx(Math.floor(nx), Math.floor(ny))] === T.WATER) {
      // wade a river: land again within three tiles on
      const lx = Math.floor(o.x + Math.cos(a) * 3.5), ly = Math.floor(o.y + Math.sin(a) * 3.5);
      if (!inMap(lx, ly) || s.tiles[idx(lx, ly)] === T.WATER) continue;
    }
    o.x = nx;
    o.y = ny;
    return false;
  }
  return true; // blocked: stop here
}
function herdTick(s) {
  if (!s.herds) return;
  for (const h of s.herds) {
    if (h.scared > s.tick) wildStep(s, h, h.tx, h.ty, HERD_WALK * 2.5);
    else if (wildStep(s, h, h.tx, h.ty, h.walk ? HERD_WALK : HERD_WALK * 0.3) && !h.walk && rnd(s) < 0.02) {
      const at = grazeSpot(s, { x: h.x, y: h.y }, 3);
      h.tx = at.x;
      h.ty = at.y;
    }
  }
  for (const p of s.packs || []) {
    if (p.raid && p.raid.until > s.tick) {
      wildStep(s, p, p.raid.x, p.raid.y, 0.16);
      continue;
    }
    const h = p.herd && s.herds.find((q) => q.id === p.herd);
    if (!h) continue;
    // the pack keeps to the herd's flank, circling it slowly
    const a = (s.tick / DAY) * 1.3 + p.id;
    wildStep(s, p, h.x + Math.cos(a) * 5, h.y + Math.sin(a) * 4, h.scared > s.tick ? 0.12 : 0.08);
  }
}
function packDay(s) {
  const packs = s.packs, fear = wildFear(s), sn = seasonOf(s);
  for (const p of packs) {
    let h = p.herd && s.herds.find((q) => q.id === p.herd);
    if (!h) {
      // its herd is gone: the pack goes looking for another
      h = s.herds.filter((q) => !packs.some((o) => o.herd === q.id) && Math.hypot(q.x - p.x, q.y - p.y) < 60).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
      p.herd = h ? h.id : 0;
      if (!h && rnd(s) < 0.35) p.n--; // starving
    } else if (h.n < 8 && rnd(s) < 0.15) p.n--;
    else if (sn === 1 && h.n >= 18 && p.n < Math.min(9, 2 + h.n / 5) && rnd(s) < 0.06) p.n++; // cubs grown
  }
  // where a people pays for wolf heads, its hunters run the packs round it down
  for (const st of s.settlements) {
    if (!st.pop || !st.bounty) continue;
    for (const p of packs) {
      if (p.n < 1 || Math.hypot(p.x - st.x, p.y - st.y) > 32 || rnd(s) > 0.12) continue;
      p.n--;
      if (p.n < 2 && !(st.packLogged > s.tick - YEAR * 3)) {
        st.packLogged = s.tick;
        log(s, `The hunters of ${st.name} ran down the last of the wolf pack that hunted the wild country round it, and took the heads home for the price on them.`, 'info');
      }
    }
  }
  s.packs = packs.filter((p) => p.n >= 2);
  // a big herd in wild country draws a pack
  for (const h of s.herds) {
    if (h.n < 14 || s.packs.length >= s.herds.length / 3 || s.packs.some((p) => p.herd === h.id || Math.hypot(p.x - h.x, p.y - h.y) < 40) || fear[blockOf(h.x, h.y)] > 0.15 || rnd(s) > 0.04) continue;
    s.packs.push({ id: (s.packId = (s.packId || 0) + 1), herd: h.id, x: h.x + 6, y: h.y + 4, n: Math.min(8, 2 + Math.floor(h.n / 8 + rnd(s) * 2)) });
  }
}
// a kill from a passing herd: a season's good hunting goes in the chronicle now and then
function herdHunted(s, st, d) {
  const h = (s.herds || []).find((q) => q.id === d.herd), sn = seasonOf(s);
  if (h) h.taken = (h.taken || 0) + 1;
  const r = st.herdHunt && st.herdHunt.season === Math.floor(s.tick / DAY) ? st.herdHunt : (st.herdHunt = { season: Math.floor(s.tick / DAY), n: 0 });
  r.n++;
  if (r.n === 4 && !(st.herdLogged > s.tick - YEAR * 3)) {
    st.herdLogged = s.tick;
    const what = d.k === 1 ? 'the wild cattle' : 'the deer';
    const when = sn === 0 ? `came up past ${st.name} to the summer grass` : sn === 2 ? `came down past ${st.name} to the winter woods` : `grazed near ${st.name}`;
    log(s, `A herd of ${what.slice(4)} ${when}, and its hunters went out after them and brought home meat and hides for days.`, 'info');
  }
}
// the pack nearest a flock, if one is near enough to raid it
function packNear(s, x, y) {
  let best = null;
  for (const p of s.packs || []) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < PACK_NEAR && (!best || d < best.d)) best = { p, d };
  }
  return best && best.p;
}
const herdDeer = (s) => s.deer.reduce((n, d) => n + (d.herd ? 1 : 0), 0);
// a wildfire scatters the herds and packs near it
function scatterWild(s, at, r) {
  for (const o of (s.herds || []).concat(s.packs || [])) {
    const d = Math.hypot(o.x - at.x, o.y - at.y);
    if (d > r) continue;
    const a = Math.atan2(o.y - at.y, o.x - at.x) + (rnd(s) - 0.5);
    const tx = Math.max(1, Math.min(W - 2, o.x + Math.cos(a) * 18)), ty = Math.max(1, Math.min(H - 2, o.y + Math.sin(a) * 18));
    o.tx = tx;
    o.ty = ty;
    o.scared = s.tick + Math.floor(DAY * 0.4);
  }
}
// ---- the beasts ----
// Every place that keeps animals keeps real ones, counted by kind (st.beasts): goats, sheep, cattle and
// pigs. They have to be come by first. The young of wild goats and sheep are caught in the hills and
// boar piglets in the woods, and reared by hand; the wild cattle are huge and savage, and few peoples
// ever tame them. After that beasts pass from people to people, as gifts, in trade and by theft, and
// families who found a new village drive a few of theirs along.
//   A herd lives by the year. The young are born in spring, the hay is made in summer, and in autumn
// the beasts the hay will not carry through the winter are killed and eaten. A herd short of fodder
// loses beasts before the spring. When the stores fail a village eats its herd, and then it has little
// milk and no oxen for years. What a people keeps goes by its land: pigs in the woods, sheep and goats
// on the hills, cattle on good grass; and where the soil is poor and the grass wide, it lives by its herds.
const BEASTS = {
  goat: { one: 'goat', many: 'goats', lu: 0.14, born: 0.7, milk: 0.24, meat: 1.6, hide: 0.5, hay: 0.4 },
  sheep: { one: 'sheep', many: 'sheep', lu: 0.14, born: 0.6, milk: 0.12, meat: 1.6, hide: 0.5, hay: 0.8 },
  cow: { one: 'cow', many: 'cattle', lu: 1, born: 0.3, milk: 0.6, meat: 10, hide: 1.5, hay: 1.8 },
  pig: { one: 'pig', many: 'pigs', lu: 0.2, born: 1, milk: 0, meat: 2.2, hide: 0.3, hay: 0 },
};
const BEAST_KINDS = Object.keys(BEASTS);
const MILK_SEASON = [1.3, 1.4, 0.8, 0.5]; // ewes and cows give most on the spring and summer grass
const GRASS_LU = 0.13; // cattle (or seven sheep each) that a tile of open grass in reach will feed
const HERD_PER = 12; // beasts to each herder
const YOKE_FIELDS = 5; // fields to each head of cattle, for the ploughing to go at its best
const headsOf = (st) => (st.beasts ? BEAST_KINDS.reduce((n, k) => n + (st.beasts[k] || 0), 0) : 0);
const keepsBeast = (st, k) => ((st.beasts && st.beasts[k]) || 0) >= 1.5;
const givesMilk = (st) => keepsBeast(st, 'goat') || keepsBeast(st, 'cow') || keepsBeast(st, 'sheep');
const countHerd = (st) => { st.herd = Math.round(headsOf(st)); };
// "14 cattle and 30 sheep"
const beastWords = (o) => andList(BEAST_KINDS.filter((k) => Math.round(o[k] || 0) >= 1).sort((a, b) => BEASTS[b].lu * o[b] - BEASTS[a].lu * o[a]).map((k) => `${Math.round(o[k])} ${Math.round(o[k]) === 1 ? BEASTS[k].one : BEASTS[k].many}`));
// the beasts a place has most of its wealth in
function mainBeast(st) {
  let best = 'goat', w = 0;
  for (const k of BEAST_KINDS) {
    const n = ((st.beasts && st.beasts[k]) || 0) * Math.sqrt(BEASTS[k].lu);
    if (n > w) { w = n; best = k; }
  }
  return best;
}
// the land round a place as its beasts see it: open grass, woods, hills, soil; looked over every few years
function pastureLand(s, st) {
  const L = st.graze;
  if (L && s.tick - L.at < YEAR * 3 && L.x === Math.floor(st.x) && L.y === Math.floor(st.y)) return L;
  const R = 13, own = landOwner(s), soil = soilOf(s);
  let n = 0, grass = 0, tree = 0, hill = 0, rich = 0;
  for (let y = Math.floor(st.y) - R; y <= st.y + R; y++)
    for (let x = Math.floor(st.x) - R; x <= st.x + R; x++) {
      if (!inMap(x, y) || Math.hypot(x - st.x, y - st.y) > R) continue;
      const i = idx(x, y), t = s.tiles[i];
      if (t === T.WATER || (own[i] && own[i] !== st.id)) continue;
      n++;
      if (t === T.TREE || t === T.BUSH) tree++;
      if (t !== T.GRASS) continue;
      grass++;
      hill += slopeOf(s, x, y);
      rich += soilLeft(s, soil, i);
    }
  return (st.graze = { at: s.tick, x: Math.floor(st.x), y: Math.floor(st.y), grass, open: +(n ? grass / n : 0).toFixed(2), tree: +(n ? tree / n : 0).toFixed(2), hill: +(grass ? hill / grass : 0).toFixed(2), soil: +(grass ? rich / grass : 0).toFixed(2) });
}
// how many of each kind a place wants to keep, out of the kinds it has
function herdWants(s, st, c) {
  const L = pastureLand(s, st), f = folkOfClan(c);
  const taste = (k) => 0.6 + 0.8 * hash(f, BEAST_KINDS.indexOf(k), 4201 + (s.seed | 0)); // every people has its own ways
  const w = {
    goat: (0.35 + L.hill) * taste('goat'),
    sheep: (0.5 + 0.8 * L.hill + 0.4 * L.open) * (c.techs.weaving ? 1.7 : 0.8) * taste('sheep'),
    cow: (0.2 + 0.5 * L.soil) * (1 - 0.5 * L.hill) * (c.techs.plough ? 1.2 : 0.8) * taste('cow'),
    pig: (0.2 + 1.2 * L.tree) * taste('pig'),
  };
  let sum = 0;
  for (const k of BEAST_KINDS) sum += (w[k] = keepsBeast(st, k) ? w[k] : 0);
  // thin soil and wide grass make herders of a people
  const per = 0.7 + 1.3 * L.open * Math.max(0, Math.min(1, 1.3 - 1.4 * L.soil)) + (st.sheepRun ? 0.3 : 0);
  let lu = 0;
  for (const k of BEAST_KINDS) {
    w[k] = sum ? Math.max(w[k] ? 3 : 0, (st.pop * per * w[k]) / sum) : 0;
    if (k === 'cow' && c.techs.plough && w[k]) w[k] = Math.max(w[k], Math.min(st.pop * 0.6, (st.fields || 0) / YOKE_FIELDS));
    if (k !== 'pig') lu += w[k] * BEASTS[k].lu; // pigs feed themselves in the woods and on scraps
  }
  if (keepsBeast(st, 'sheep')) w.sheep += st.sheepRun || 0; // fields put down to grass after a mass death
  const most = Math.max(2, L.grass * GRASS_LU);
  if (lu > most) for (const k of BEAST_KINDS) if (k !== 'pig') w[k] *= most / lu;
  // a bull and a few cows at the least, or there will be no calves
  if (w.cow) w.cow = Math.max(w.cow, Math.min(6, st.pop * 0.3));
  return w;
}
// the share of the ploughing a place has oxen for
const oxenFor = (s, st, c) => (!c.techs.plough || st.steppe || !st.beasts ? 1 : Math.min(1, (st.beasts.cow || 0) / Math.max(1, (st.fields || 0) / YOKE_FIELDS)));
// a place's first beasts are a few goats, reared from orphaned kids. (In a world from before beasts were
// counted each place gets the flock it was shown with, in the kinds its people knew.)
function firstBeasts(s, st, c) {
  if (s.beastsV) {
    st.beasts = { goat: 4, sheep: 0, cow: 0, pig: 0 };
    c.beasts = c.beasts || {};
    c.beasts.goat = c.beasts.goat || s.tick;
    s.tamed = s.tamed || {};
    s.tamed.goat = s.tamed.goat || { at: s.tick, st: st.id, clan: c.id };
    countHerd(st);
    return;
  }
  const n = Math.max(4, Math.min(st.herd || 0, st.pop * 1.2)), L = pastureLand(s, st);
  const w = { goat: 0.3 + 0.3 * L.hill, sheep: c.techs.weaving ? 0.8 : 0, cow: c.techs.plough ? 0.35 : 0, pig: c.techs.farming ? 0.1 + 0.4 * L.tree : 0 };
  const sum = BEAST_KINDS.reduce((a, k) => a + w[k], 0);
  st.beasts = {};
  for (const k of BEAST_KINDS) st.beasts[k] = +((n * w[k]) / sum).toFixed(2);
  if (c.techs.plough) st.beasts.cow = Math.max(st.beasts.cow, Math.min(st.pop * 0.4, (st.fields || 0) / YOKE_FIELDS), 2);
  st.herdLoss = null;
  c.beasts = c.beasts || {};
  s.tamed = s.tamed || {};
  for (const k of BEAST_KINDS) if (keepsBeast(st, k)) {
    c.beasts[k] = c.beasts[k] || s.tick;
    s.tamed[k] = s.tamed[k] || { at: s.tick, st: st.id, clan: c.id };
  }
  countHerd(st);
}
// beasts killed at home: the meat goes to the store and the skins to the tanner; returns the meat
function slaughter(s, st, k, n) {
  n = Math.min(n, st.beasts[k] || 0);
  if (!(n > 0)) return 0;
  const B = BEASTS[k], thin = seasonOf(s) === 3 ? 0.8 : 1, meat = n * B.meat * thin;
  st.beasts[k] -= n;
  st.food += meat;
  dietAdd(st, 'meat', meat);
  made(s, st, null, 'hides', n * B.hide);
  st.killedYear = (st.killedYear || 0) + n;
  return meat;
}
// beasts driven from one place to another; returns what went
function driveOff(from, to, share, most) {
  const got = {};
  let left = most;
  for (const k of ['cow', 'sheep', 'goat']) {
    // the cattle first: they are worth the most and walk the best (pigs will not be driven)
    const n = Math.floor(Math.min(left, ((from.beasts && from.beasts[k]) || 0) * share));
    if (n < 1) continue;
    from.beasts[k] -= n;
    if (to) {
      to.beasts = to.beasts || {};
      to.beasts[k] = (to.beasts[k] || 0) + n;
    }
    got[k] = n;
    left -= n;
  }
  countHerd(from);
  if (to && !to.steppe) countHerd(to);
  return got;
}
// one day (a season) in the life of a place's beasts; returns the milk and meat they gave
function beastsDay(s, st, c, care) {
  const sn = seasonOf(s);
  if (!st.beasts) firstBeasts(s, st, c);
  const b = st.beasts, want = herdWants(s, st, c);
  let meat = 0, milk = 0;
  // a hard winter, or too little hay, and beasts are lost before the grass comes (without a plough people
  // are still few on the land, and their beasts find leaves and dead grass enough to live)
  let fed = 1;
  if (sn === 3) {
    const need = hayWant(st);
    if (fieldAge(c) && !st.nomad && need >= 4) {
      const eaten = Math.min(st.hay || 0, need);
      fed = eaten / need;
      st.hay = ((st.hay || 0) - eaten) * 0.5; // what is left over goes musty by the next summer
    } else fed = 0.8;
    if (wxFor(s, c) === 'harsh') fed *= 0.7;
    const lost = Math.max(0, 0.6 - fed) * 0.4;
    st.starved = 0;
    if (lost > 0) for (const k of BEAST_KINDS) if (BEASTS[k].hay) {
      st.starved += b[k] * lost * (k === 'cow' ? 0.4 : 1);
      b[k] *= 1 - lost * (k === 'cow' ? 0.4 : 1); // the oxen are fed first
    }
    st.hayFed = +fed.toFixed(2);
    if (st.starved >= 6 && !(st.starveTold > s.tick - YEAR * 8)) {
      st.starveTold = s.tick;
      log(s, `The hay ran out at ${st.name} before the winter did. ${Math.round(st.starved)} of its beasts died in the byres, and the rest could hardly stand when they were led out to the spring grass.`, 'hurt');
    }
  }
  // spring: the lambs, kids, calves and piglets; a herd that wintered badly or is ill watched rears fewer
  if (sn === 0) for (const k of BEAST_KINDS) if (b[k] >= 1.5) b[k] += b[k] * BEASTS[k].born * (0.5 + 0.5 * care) * (0.5 + 0.5 * (st.hayFed ?? 0.8)) * (st.herdIll ? 0.4 : 1);
  // autumn: what there is no hay or no use for is killed, and there is meat on every table; some is kept
  // on the hoof to kill at midwinter
  if (sn >= 2) {
    const need = hayWant(st), carry = sn === 2 && fieldAge(c) && need >= 4 ? Math.max(0.65, Math.min(1, 0.25 + (st.hay || 0) / need)) : 1;
    let n = 0;
    for (const k of BEAST_KINDS) {
      const over = b[k] - want[k] * (k === 'cow' ? Math.max(0.9, carry) : BEASTS[k].hay ? carry : 1); // the sheep and goats go first, not the oxen
      if (over <= 0) continue;
      const kill = Math.min(over * (sn === 2 ? 0.65 : 0.8), b[k] * 0.6);
      n += kill;
      meat += slaughter(s, st, k, kill);
    }
    if (sn === 2 && n >= 8 && st.pop >= 12 && !c.slaughterTold) {
      c.slaughterTold = true;
      log(s, `As the grass failed in autumn, ${st.name} killed the beasts it had no hay to feed through the winter. There was fresh meat for everyone, and the rest was hung in the smoke.`, 'farm');
    }
  }
  // a hungry place eats its herd: a little at a time while it can, the breeding beasts last of all
  const short = st.food / Math.max(1, st.pop);
  if (short < 1.5 && headsOf(st) >= 1) {
    let needs = st.pop * (1.5 - short), n = 0;
    const share = short < 0.5 ? 0.4 : 0.2;
    for (const k of ['pig', 'sheep', 'goat', 'cow']) {
      const kill = Math.min(b[k] * share, needs / BEASTS[k].meat);
      if (kill <= 0) continue;
      n += kill;
      const got = slaughter(s, st, k, kill);
      meat += got;
      needs -= got;
    }
    if (n >= 5 && !(st.eatTold > s.tick - YEAR * 6)) {
      st.eatTold = s.tick;
      log(s, `With the stores of ${st.name} almost empty, its people are killing their herds to live: ${Math.round(n)} beasts already. It will be years before they have so many again.`, 'hurt');
    }
  }
  const ill = st.herdIll ? illNow(s, st) : 1, lush = summerOn(s, st) ? 1.15 : 1;
  for (const k of BEAST_KINDS) {
    b[k] = b[k] < 0.5 ? 0 : +b[k].toFixed(2);
    milk += b[k] * BEASTS[k].milk;
  }
  milk *= MILK_SEASON[sn] * (0.25 + 0.75 * care) * lush * ill * (sn === 3 ? 0.4 + 0.6 * fed : 1);
  st.food += milk;
  dietAdd(st, 'milk', milk);
  countHerd(st);
  return milk + meat;
}
// ---- taming, and how beasts spread ----
const TAME = { goat: 0.3, sheep: 0.2, pig: 0.2, cow: 0.1 }; // a year, for a place with the wild kind at its door
const WILD_FROM = { goat: 'wild goats', sheep: 'wild sheep', pig: 'wild boar', cow: 'wild cattle' };
function tamingYear(s) {
  s.tamed = s.tamed || {};
  const live = s.settlements.filter((t) => t.pop && !t.nomad && clanOfSt(s, t).techs.husbandry);
  const camps = s.settlements.filter((t) => t.pop && t.steppe); // the steppe herders sell cattle and sheep too
  const roll = (st, k, q) => hash(st.id * 7 + q, s.tick + BEAST_KINDS.indexOf(k) * 13, 4211 + (s.seed | 0));
  for (const st of live) {
    const c = clanOfSt(s, st);
    if (!st.beasts) firstBeasts(s, st, c);
    st.killedLast = st.killedYear || 0;
    st.killedYear = 0;
    const b = st.beasts, L = pastureLand(s, st), folk = (c.beasts = c.beasts || {});
    for (const k of BEAST_KINDS) {
      if (keepsBeast(st, k)) { folk[k] = folk[k] || s.tick; continue; }
      if (k === 'pig' && L.tree < 0.08 && !c.techs.farming) continue; // nothing to feed them on
      // from kin, who give freely, or from a people they are not at odds with, for a price
      const seller = live.concat(camps).filter((o) => o !== st && ((o.beasts && o.beasts[k]) || 0) >= (k === 'cow' ? 4 : 7) && Math.hypot(o.x - st.x, o.y - st.y) < (k === 'cow' && c.techs.plough ? 80 : 45) && !o.herdIll && (canBoat(c) || regionAt(s, o.x, o.y) === regionAt(s, st.x, st.y)) && (o.clan === st.clan || !(s.rel[relKey(c, clanOfSt(s, o))] && s.rel[relKey(c, clanOfSt(s, o))].t >= 0.6)))
        .sort((x, y) => (y.clan === st.clan) - (x.clan === st.clan) || Math.hypot(x.x - st.x, x.y - st.y) - Math.hypot(y.x - st.x, y.y - st.y))[0];
      if (seller && roll(st, k, 1) < (seller.clan === st.clan ? 0.6 : 0.2)) {
        const n = k === 'cow' ? 2 : 3 + Math.floor(roll(st, k, 2) * 2);
        seller.beasts[k] -= n;
        b[k] = (b[k] || 0) + n;
        if (!seller.steppe) countHerd(seller);
        if (!folk[k] && seller.clan !== st.clan) log(s, `${st.name} got its first ${BEASTS[k].many} from ${seller.name}, of the ${clanOfSt(s, seller).name}, and the ${c.name} are learning to keep them.`, 'farm');
        folk[k] = folk[k] || s.tick;
        continue;
      }
      // or from the wild: hills for goats and sheep, woods for boar, and a wild herd near for cattle
      const aurochs = k === 'cow' && (s.herds || []).some((h) => h.k === 'aurochs' && Math.hypot(h.x - st.x, h.y - st.y) < HERD_NEAR + 10);
      const near = k === 'cow' ? (aurochs ? 1 : 0) : k === 'pig' ? Math.min(1, L.tree * 3) : Math.min(1, 0.15 + L.hill * 1.6);
      if (roll(st, k, 3) >= TAME[k] * near) {
        // the great bulls do not come quietly
        if (aurochs && roll(st, k, 4) < 0.04) {
          const p = s.people.find((q) => q.settle === st.id && q.sex === 'm' && q.job === 'hunter' && ageYears(s, q) >= 16);
          if (p) {
            wound(s, p, 'gored by a wild bull', 1, 0.3);
            log(s, `${p.name} of ${st.name} went to take a calf from the wild cattle and was gored by the bull.`, 'hurt');
          }
        }
        continue;
      }
      b[k] = 4;
      const first = !s.tamed[k];
      if (first) s.tamed[k] = { at: s.tick, st: st.id, clan: c.id };
      if (!folk[k]) log(s, k === 'cow'
        ? `Hunters of ${st.name} drove a few calves of the wild cattle into a pit and brought them home alive. Reared by hand and penned, they are smaller and quieter with every calving${first ? '. Nobody had ever kept cattle before' : ''}.`
        : `The people of ${st.name} caught the young of the ${WILD_FROM[k]} and reared them by the houses. The ${c.name} keep ${BEASTS[k].many} now${first ? ', the first people to do so' : ''}.`, 'farm');
      if (first) histMark(s, 'land', `The ${c.name} tamed ${WILD_FROM[k]}`);
      folk[k] = folk[k] || s.tick;
    }
    countHerd(st);
  }
}

// ---- cattle plagues ----
// The herds have their own sicknesses. The murrain is catching: it runs from herd to herd wherever
// beasts meet (neighbours' pastures and the summer grazing, cattle driven to market, the herds of the
// steppe), and where it comes it kills most of the cattle in a season. The rot comes after a wet year,
// when the sheep graze sodden low ground, and does not spread, but it thins a flock. A herd that has
// died takes years to breed back: less milk and meat, fewer skins, and where men plough there are no
// oxen to pull it. A people that has suffered the murrain learns to turn strangers' cattle away from its
// pastures while it is abroad.
const HERD_ILLS = {
  murrain: { name: 'the murrain', kill: 0.45, more: 0.35, years: 5, catching: true },
  rot: { name: 'the rot', kill: 0.15, more: 0.2, years: 2 },
};
const ROT_YEAR = 0.15; // of wet years, the share that bring the rot to the low pastures
const MURRAIN_P = 0.0012; // a day, in a place with a big herd: rare, about once in a long lifetime somewhere in a grown world
// what is left of a herd that a sickness killed, while it breeds back (1 = whole)
function herdLeft(s, st) {
  const h = st.herdLoss;
  if (!h) return 1;
  if (s.tick >= h.back || (h.was && headsOf(st) >= h.was * 0.95)) {
    st.herdLoss = null;
    return 1;
  }
  if (h.was) return Math.min(1, headsOf(st) / h.was); // real beasts: as many as have been bred back
  return 1 - h.f * Math.min(1, (h.back - s.tick) / Math.max(1, h.back - h.at));
}
// what a sickness running through the herd now has left of it
const illNow = (s, st) => 1 - st.herdIll.f * Math.min(1, (s.tick - st.herdIll.at) / Math.max(1, st.herdIll.until - st.herdIll.at));
// and what is left today, while a sickness is still running through it
function herdNow(s, st) {
  const ill = st.herdIll, left = herdLeft(s, st);
  return ill ? left * illNow(s, st) : left;
}
const herdBeasts = (s, st) => (st.steppe || !st.beasts ? 'herds' : keepsBeast(st, 'cow') ? 'cattle' : keepsBeast(st, 'sheep') ? 'sheep' : 'goats');
// how hard each sickness falls on each kind
const st0 = (s, p) => s.settlements[p.settle - 1] || {};
const ILL_ON = { murrain: { cow: 1, sheep: 0.6, goat: 0.6, pig: 0.2 }, rot: { sheep: 1, goat: 0.6, cow: 0.1, pig: 0 } };
function herdSick(s, st, k, from, how, news) {
  const d = HERD_ILLS[k];
  st.herdIll = { k, at: s.tick, until: s.tick + Math.floor(DAY * (1 + rnd(s) * 1.2)), f: Math.min(0.9, d.kill + d.more * rnd(s)), from: from ? from.id : 0 };
  const beasts = k === 'rot' ? (keepsBeast(st, 'sheep') ? 'sheep' : 'goats') : herdBeasts(s, st);
  if (k === 'rot' && news) news.rot.push(st.name);
  else if (k === 'rot') log(s, `After the wet year the ${beasts} of ${st.name} have the rot: they grow thin and listless, and one after another they lie down and do not get up.`, 'hurt');
  else if (!from) log(s, `The murrain has broken out among the ${beasts} of ${st.name}. The beasts stop eating, run at the nose and mouth, and die where they stand.`, 'hurt');
  else if (news) news.spread.push([from.name, st.name, beasts, how]);
  else log(s, `The murrain has spread from ${from.name} to the ${beasts} of ${st.name}${how ? ` ${how}` : ''}.`, 'hurt');
  if (k === 'murrain') {
    const w = (s.murrainWave = s.murrainWave && s.tick - s.murrainWave.at < YEAR * 3 ? s.murrainWave : { at: s.tick, n: 0, marked: false });
    w.n++;
    if (w.n >= 3 && !w.marked) {
      w.marked = true;
      histMark(s, 'plague', `The murrain killed the herds of ${w.n} places`);
    }
  }
}
function herdPlagueDay(s) {
  const sn = seasonOf(s);
  const live = s.settlements.filter((st) => st.pop && st.herd > 0);
  // who sold cattle to whom at market in the last day
  const traded = new Map();
  for (const t of s.trades || []) {
    if (s.tick - t[4] > DAY) continue;
    (traded.get(t[0]) || traded.set(t[0], []).get(t[0])).push(t[1]);
    (traded.get(t[1]) || traded.set(t[1], []).get(t[1])).push(t[0]);
  }
  const news = { spread: [], passed: [], ban: [], rot: [] }; // told together at the end of the day when there are many
  for (const st of live) {
    const ill = st.herdIll;
    if (!ill) continue;
    const d = HERD_ILLS[ill.k], at = grazeAt(s, st) || st;
    if (d.catching) for (const o of live) {
      if (o === st || o.herdIll || (o.herdSafe && o.herdSafe[ill.k] > s.tick) || (o.herd || 0) < 4) continue;
      const og = grazeAt(s, o) || o, dist = Math.hypot(og.x - at.x, og.y - at.y);
      let q = 0, how = '';
      if (dist < 14) { q = 0.6; how = 'on the next pasture'; }
      else if (o.steppe || st.steppe ? dist < 40 : false) { q = 0.4; how = 'from the herds of the grasslands'; }
      else if ((traded.get(st.id) || []).includes(o.id)) { q = 0.5; how = 'with beasts bought at market'; }
      else if (o.parent === st.id || st.parent === o.id || ((st.ties || {})[o.id] || 0) >= 2) { q = dist < 40 ? 0.35 : 0.15; how = 'with beasts driven over from its kin'; }
      else if (dist < 30) { q = 0.25; how = 'between the pastures'; }
      else if (dist < 55 && clanOfSt(s, st).techs.roads) { q = 0.08; how = 'along the drove road'; }
      if (!q) continue;
      if (o.herdBan && clanOfSt(s, o).id !== clanOfSt(s, st).id) q *= 0.25; // strangers' beasts turned away
      if (o.herdBan && rnd(s) < 0.4) q *= 0.5;
      if (rnd(s) < q) herdSick(s, o, ill.k, st, how, news);
    }
    if (s.tick < ill.until) continue;
    // it has run its course: count the dead and start breeding back
    const was = herdLeft(s, st);
    const left = was * (1 - ill.f);
    st.herdLoss = { f: +(1 - left).toFixed(3), at: s.tick, back: s.tick + Math.floor(YEAR * d.years * (1 - left) / Math.max(0.3, ill.f)) };
    const beasts = herdBeasts(s, st);
    if (st.beasts && !st.steppe) {
      st.herdLoss.was = Math.round(headsOf(st));
      st.herdLoss.back = s.tick + YEAR * d.years * 2;
      for (const b of BEAST_KINDS) {
        const n = st.beasts[b] || 0;
        st.beasts[b] = Math.max(Math.min(n, 2), n * (1 - ill.f * ILL_ON[ill.k][b])); // one or two always live through it
      }
      countHerd(st);
    }
    st.herdIll = null;
    (st.herdSafe = st.herdSafe || {})[ill.k] = s.tick + YEAR * (ill.k === 'murrain' ? 6 : 1); // the beasts that lived through it do not take it again
    st.herdDead = (st.herdDead || 0) + 1;
    const tenths = Math.max(1, Math.round(ill.f * 10)), c = clanOfSt(s, st);
    const plough = c.techs.plough && ill.k === 'murrain' && !st.steppe && !st.nomad ? ' With the oxen dead, the ploughing will go slowly until new ones are reared.' : st.steppe ? ' The herders go hungry, and look with hard eyes at the farmers\' cattle.' : '';
    news.passed.push([st.name, d, beasts, tenths, plough]);
    if (ill.k === 'murrain' && !c.herdBan) {
      c.herdBan = true;
      news.ban.push(c.name);
    }
  }
  for (const st of live) st.herdBan = !!clanOfSt(s, st).herdBan && s.settlements.some((o) => o.herdIll && o.herdIll.k === 'murrain');
  // new outbreaks: the murrain out of nowhere (most often on the steppe and among big herds), the rot after a wet year
  for (const st of live) {
    if (st.herdIll || (st.herd || 0) < 12) continue;
    const c = clanOfSt(s, st);
    if (!c.techs.husbandry && !st.steppe) continue;
    // (rolled on a hash, not the world's dice, so that a world where nothing happens runs exactly as before)
    if (!(st.herdSafe && st.herdSafe.murrain > s.tick) && hash(st.id, s.tick, 4111 + (s.seed | 0)) < MURRAIN_P * (st.herd / (st.steppe ? 30 : 75)) * (st.steppe ? 3 : 1) * (sn === 1 ? 1.5 : 1)) {
      herdSick(s, st, 'murrain', null);
      // an old faith lights the need-fire and drives what cattle are left through the smoke
      const f = c.faith && faithById(s, c.faith);
      if (!f || f.old) needFire(s, st, c);
      continue;
    }
    if (sn === 2 && (keepsBeast(st, 'sheep') || keepsBeast(st, 'goat')) && s.rotYear && s.wetAt && s.tick - s.wetAt < YEAR && !(st.herdSafe && st.herdSafe.rot > s.tick) && !st.steppe && waterNear(s, Math.round((grazeAt(s, st) || st).x), Math.round((grazeAt(s, st) || st).y), 6) <= 6 && hash(st.id, s.tick, 4127 + (s.seed | 0)) < 0.5)
      herdSick(s, st, 'rot', null, null, news);
  }
  herdNews(s, news);
}
function herdNews(s, news) {
  const list = (a) => (a.length <= 3 ? a.slice(0, -1).join(', ') + (a.length > 1 ? ' and ' : '') + a[a.length - 1] : `${a.slice(0, 3).join(', ')} and ${a.length - 3} more`);
  if (news.rot.length) log(s, news.rot.length === 1 ? `After the wet year the sheep of ${news.rot[0]} have the rot: they grow thin and listless, and one after another they lie down and do not get up.` : `After the wet year the rot is in the flocks on the low pastures of ${list(news.rot)}: the sheep grow thin and listless and lie down and do not get up.`, 'hurt');
  if (news.spread.length <= 2) for (const [f, t, b, how] of news.spread) log(s, `The murrain has spread from ${f} to the ${b} of ${t}${how ? ` ${how}` : ''}.`, 'hurt');
  else log(s, `The murrain is running from herd to herd, on shared pastures, at the markets and along the drove roads: it has reached ${list(news.spread.map((x) => x[1]))}.`, 'hurt');
  if (news.passed.length <= 2) for (const [n, d, b, tenths, plough] of news.passed) log(s, `${cap1(d.name)} has passed from ${n}. It killed ${tenths === 10 ? 'all' : `${tenths} in every ten`} of its ${b}, and it will be ${d.years >= 4 ? 'years' : 'a year or two'} before the herds are what they were.${plough}`, 'hurt');
  else {
    const t = Math.round(news.passed.reduce((a, x) => a + x[3], 0) / news.passed.length);
    log(s, `${cap1(news.passed[0][1].name)} has passed from ${list(news.passed.map((x) => x[0]))}, leaving about ${t} in every ten of their beasts dead.${news.passed.some((x) => x[4].includes('oxen')) ? ' Few oxen are left to pull the ploughs.' : ''}`, 'hurt');
  }
  if (news.ban.length) log(s, `${news.ban.length === 1 ? `The ${news.ban[0]} have` : `The ${list(news.ban)} have all`} learned from the murrain: when it is abroad again, no stranger's beasts will be let onto their pastures.`, 'info');
}
function needFire(s, st, c) {
  if (c.needFireTold > s.tick - YEAR * 10) return;
  c.needFireTold = s.tick;
  st.needFire = s.tick + Math.floor(DAY * 0.6);
  log(s, `The people of ${st.name} put out every hearth, kindled a need-fire by rubbing wood on wood, and drove their ${herdBeasts(s, st)} through its smoke to drive the murrain off.`, 'info');
}
function catchFire(s, b, why) {
  b.fire = s.tick + BURN_TIME;
  const st = s.settlements[b.settle - 1];
  if (!st || !st.pop) return;
  const bz = st.blaze || (st.blaze = { at: s.tick, n: 0, dead: 0, food: 0, first: why || b.type || 'hut', night: s.tick % DAY >= DAY * NIGHT_START });
  bz.n++;
  bz.until = Math.max(bz.until || 0, b.fire);
  if (b.type === 'granary') {
    // the grain in the granary burns with it
    const lost = st.food * 0.3;
    st.food -= lost;
    st.grain = Math.min(st.grain || 0, st.food);
    bz.food += Math.round(lost);
  }
  if (b.type === 'forge') st.tools = (st.tools || 0) * 0.95;
  // those asleep inside may not wake in time
  const night = s.tick % DAY >= DAY * NIGHT_START;
  for (const p of [...s.people]) {
    if (p.home !== b.id || Math.hypot(p.x - b.x, p.y - b.y) > 2.5) continue;
    const a = ageYears(s, p);
    if (rnd(s) < (night ? 0.05 : 0.006) * (a < 5 || a > 65 ? 2 : 1)) {
      bz.dead++;
      die(s, p, `was killed in the fire at ${st.name}`);
    }
  }
}
function fireOver(s, st, bz) {
  if (!st.pop) return;
  const src = { hut: 'a hearth', forge: 'the forge', kiln: 'the kiln', raid: 'the roofs the raiders fired', riot: 'a house the rioters fired', granary: 'the granary' }[bz.first] || `the ${bz.first}`;
  const dead = bz.dead ? `, and ${bz.dead === 1 ? 'one person' : `${bz.dead} people`} died in it` : '';
  if (bz.n >= GREAT_FIRE) {
    log(s, `The great fire of ${st.name}. It began at ${src}${bz.night ? ' in the night' : ''} and ran from roof to roof before the wind, and before it was beaten out ${bz.n} buildings had burned${bz.food ? ', with the grain in the granary' : ''}${dead}.`, 'hurt');
    histMark(s, 'land', `Great fire at ${st.name}`);
    const c = clanOfSt(s, st);
    Culture.recall(s, c, 'fire', { at: st.name, n: bz.n });
    if (!st.fireRules && c.techs.law) {
      st.fireRules = true;
      log(s, `After the fire ${st.name} made rules: every hearth is covered at the curfew bell, buckets hang by every door, and no roof inside the town may be thatched again.`, 'info');
    }
  } else if (bz.first === 'raid' || bz.first === 'riot') {
    if (bz.n >= 4) log(s, `The fire spread through ${st.name}: ${bz.n} buildings burned${dead}.`, 'hurt');
  } else if (bz.n >= 2 || bz.dead || bz.food) log(s, `Fire in ${st.name}: it began at ${src}${bz.night ? ' in the night' : ''}, and ${bz.n === 1 ? 'one building' : `${bz.n} buildings`} burned before the neighbours put it out${bz.food ? ', with much of the grain' : ''}${dead}.`, 'hurt');
  st.burned = (st.burned || 0) + bz.n;
}
function fireDay(s) {
  let burning = null;
  for (const b of s.buildings) {
    if (b.smoulder && s.tick >= b.smoulder) {
      delete b.smoulder;
      if (b.built && !b.fire) catchFire(s, b, null);
    }
    if (!b.fire) continue;
    if (s.tick < b.fire) {
      (burning = burning || []).push(b);
      continue;
    }
    // burnt out: only the blackened ground is left, and it has to be built again, the new way
    delete b.fire;
    b.built = false;
    b.wood = 0;
    b.work = 0;
    b.burnt = s.tick;
    const st = s.settlements[b.settle - 1];
    if (st && st.pop) b.style = homeStyle(clanOfSt(s, st));
  }
  if (burning) {
    const wind = windOf(s), wx = Math.cos(wind), wy = Math.sin(wind);
    const wx2 = weatherNow(s), sn = seasonOf(s);
    const dry = wx2 === 'drought' ? 1.8 : wx2 === 'flood' ? 0.5 : sn === 1 ? 1.2 : sn === 3 ? 0.9 : 1;
    const night = s.tick % DAY >= DAY * NIGHT_START;
    for (const b of burning) {
      const st = s.settlements[b.settle - 1];
      // the neighbours with buckets: more hands in a bigger place, few at night, more with a well
      const hands = st && st.pop ? Math.min(0.6, (0.15 + st.pop * 0.004) * (night ? 0.5 : 1) * (hasCivic(s, st, 'well') ? 1.25 : 1)) : 0;
      for (const o of s.buildings) {
        if (o === b || !o.built || o.fire || Math.abs(o.x - b.x) > SPREAD_R || Math.abs(o.y - b.y) > SPREAD_R || MONUMENT.has(o.type)) continue;
        const d = Math.hypot(o.x - b.x, o.y - b.y);
        if (d > SPREAD_R || d < 0.01) continue;
        const down = ((o.x - b.x) * wx + (o.y - b.y) * wy) / d;
        const ot = s.settlements[o.settle - 1];
        const q = (SPREAD[o.style || 'hide'] || 0.045) * (d < 2.1 ? 1.4 : d < 2.9 ? 1 : 0.5) * (1 + 0.8 * down) * dry * (1 - hands) * (ot && ot.fireRules ? 0.6 : 1);
        if (rnd(s) < q) catchFire(s, o, null);
      }
    }
  }
  for (const st of s.settlements) if (st.blaze && s.tick > st.blaze.until) {
    const bz = st.blaze;
    delete st.blaze;
    fireOver(s, st, bz);
  }
}
// the share of each side killed: [attackers when they win, attackers when they lose,
// defenders when they hold, defenders when they lose]
const RAID_DEAD = { raid: [0.04, 0.12, 0.04, 0.1], army: [0.07, 0.22, 0.07, 0.2] };
// Quarter. Among peoples without rulers, war was killing: a beaten man was cut down, and the tribes
// lost a far larger share of their men to fighting than any kingdom did. Once there are chiefs and
// kings, a beaten man who throws down his spear is worth more alive than dead: the victors take him
// prisoner, and his family buys him back (or the chief's warriors are told to spare the common men
// and kill only those who keep fighting). Under written law, prisoners are held, counted and ransomed
// by custom; with coin a captive has a price, and a knight is worth a fortune. The horsemen of the
// steppe gave no quarter. The share is of the beaten side's men who would have been killed and yield
// instead, by the ways of the people doing the killing; the winning side's own dead are not spared.
const QUARTER_CHIEF = +(process.env.QUARTER_CHIEF || 0.5), QUARTER_LAW = +(process.env.QUARTER_LAW || 0.65), QUARTER_COIN = +(process.env.QUARTER_COIN || 0.75);
const RANSOM_MAX = +(process.env.RANSOM_MAX || 30);
const quarterOf = (c) => (!c || c.steppe || !isState(c) ? 0 : (c.techs.coinage ? QUARTER_COIN : c.techs.law || c.techs.writing ? QUARTER_LAW : QUARTER_CHIEF) + (c.techs.knights ? 0.05 : 0));
// a beaten man yields: he is taken, perhaps hurt, and his family pays what it can to have him back
// (to the victors' ruler, who holds the prisoners)
function yieldTo(s, p, foe, at) {
  if (rnd(s) < 0.4) wound(s, p, `wounded and taken prisoner at ${at}`, 0.3 + rnd(s) * 0.7, 0.05);
  else lifeAdd(s, p, 'hurt', `Taken prisoner at ${at}, and ransomed.`);
  const price = Math.min(RANSOM_MAX, Math.max(0, p.wealth || 0) * 0.5);
  const seat = seatOf(s, foe);
  if (price > 0 && seat) {
    p.wealth -= price;
    seat.chest = (seat.chest || 0) + price;
  }
}
const sparedWord = (n) => (n ? ` ${n === 1 ? 'One man' : `${n} men`} who threw down ${n === 1 ? 'his arms was' : 'their arms were'} taken prisoner and ransomed.` : '');
function resolveRaid(s, r) {
  r.done = true;
  const from = s.settlements[r.from - 1], to = s.settlements[r.to - 1];
  if (!to.pop || to.clan === r.clan) return;
  const ca = s.clans[r.clan - 1], cb = clanOfSt(s, to);
  const rel = (s.rel[relKey(ca, cb)] = s.rel[relKey(ca, cb)] || { t: 0, truce: 0, raids: 0, taken: 0 });
  // the battle has been fought out on the ground (see startBattle): who won and who fell is known
  const b = r.battle;
  const atk = r.party.map((id) => byId(s, id)).filter(Boolean);
  const def = fighters(s, to);
  const { won, sa, sd, lostA, lostD } = b;
  const yielded = sparedWord(won ? b.yD || 0 : b.yA || 0);
  r.won = won;
  if (global.__battle && r.army) global.__battle(s, r, b);
  if (b.help && r.army) log(s, `The ${b.help.names.join(' and the ')}, allies of the ${cb.name}, sent ${b.help.n} men to help defend ${to.name}.`, 'war');
  // for every man killed about two came home wounded, some of them maimed for life
  // (A raid was mostly a rush, a scuffle and flight: few died in one; a pitched battle cost far more.)
  const [aW, aL, dW, dL] = r.army ? RAID_DEAD.army : RAID_DEAD.raid;
  const hurt = (list, share) => { for (const p of list) if (rnd(s) < share * 2) wound(s, p, 'wounded in the fighting', 0.5 + rnd(s) * 1.5, 0.15); };
  if (!b.live) {
    hurt(atk, won ? aW : aL);
    hurt(def.filter((p) => b.def.includes(p.id)), won ? dL : dW);
  }
  if (!atk.length) {
    if (r.army && !won) { ca.beatenAt = s.tick; log(s, `The army of the ${ca.name} was destroyed before ${to.name}. None of them came home.`, 'war'); }
    return;
  }
  if (won) creditFight(s, atk, r.army ? 2 : 1, 'warrior', to.name);
  else creditFight(s, def, 2, 'defender', to.name);
  rel.raids++;
  to.raided = s.tick;
  // the beaten remember it, the more so for their dead (and the shame of their men taken and sold back)
  const yA = b.yA || 0, yD = b.yD || 0;
  addGrudge(s, won ? cb : ca, won ? ca : cb, (r.army ? 0.15 : 0.05) + (won ? lostD + yD : lostA + yA) / 40);
  warScore(s, r, (won ? 1 : -1) * (r.army ? 2 : 1), lostA + yA); // a man taken is lost to the campaign too
  if (r.army) {
    if (won) warWon(s, r, from, to, ca, cb, `fell to the army of the ${ca.name} after a battle before its gates, in which ${lostD} defender${lostD === 1 ? '' : 's'} died${b.yD ? ` and ${b.yD} ${b.yD === 1 ? 'was' : 'were'} taken prisoner` : ''}`);
    else {
      ca.beatenAt = s.tick;
      rel.t = Math.max(0, rel.t - 0.3);
      rel.truce = s.tick + DAY * 6;
      log(s, `The army of the ${ca.name} was beaten before ${to.name} and fled home, leaving ${lostA} dead.${yielded}`, 'war');
      histMark(s, 'war', `The ${ca.name} were beaten at ${to.name}`);
    }
    battleDone(s, r, b, to.name, false, ca, cb);
    return;
  }
  if (won) {
    // they carry off what they can
    const food = Math.min(to.food * 0.35, atk.length * 15);
    to.food -= food;
    from.food += food;
    let goods = '';
    for (const g of ['tools', 'clothes', 'pots', 'ore', 'stone']) {
      const n = Math.min((to[g] || 0) * 0.3, atk.length * 2);
      if (n >= 1) {
        to[g] -= n;
        from[g] = (from[g] || 0) + n;
        goods = goods || g;
      }
    }
    // and above all the beasts, which walk home by themselves
    const drove = to.steppe ? {} : driveOff(to, from, 0.4, Math.ceil(atk.length * 1.5));
    const beasts = beastWords(drove);
    if (beasts) from.stolen = (from.stolen || 0) + Object.values(drove).reduce((a, n) => a + n, 0);
    const pa = s.settlements.reduce((n, t) => n + (t.clan === ca.id ? t.pop : 0), 0), pb = s.settlements.reduce((n, t) => n + (t.clan === cb.id ? t.pop : 0), 0);
    const cbSeat = seatOf(s, cb);
    if (ca.steppe && from.steppe && isState(cb) && cbSeat && Math.hypot(cbSeat.x - from.x, cbSeat.y - from.y) < 70) {
      // a weak realm (hungry, angry, beaten or fighting over its throne) falls to the horsemen
      const weak = (cb.stress || []).length >= 2 || (cbSeat.unrest || 0) >= 45 || cb.beatenAt > s.tick - YEAR * 2 || pa >= pb * 0.25;
      if (weak && rnd(s) < 0.35) {
        steppeConquer(s, ca, from, cb, cbSeat);
        return;
      }
    }
    if (to.steppe) {
      hordeBeaten(s, to, from, ca, cb, rel);
      return;
    }
    if (sa > sd * 1.8 && pa >= pb * 2 && to.pop >= 3) {
      // a much bigger people takes the place over: its families now belong to the winners
      to.clan = ca.id;
      to.outbreak = to.outbreak || null;
      rel.taken++;
      rel.t = 0.2;
      rel.truce = s.tick + DAY * 6;
      to.conquered = { by: ca.id, at: s.tick };
      log(s, `${to.name} fell to the ${ca.name}. Its people now live under them.`, 'war');
      histMark(s, 'war', `${to.name} fell to the ${ca.name}`);
      townFell(s, to, ca, cb);
    } else {
      rel.t = Math.max(0, rel.t - 0.35);
      rel.truce = s.tick + DAY * 3;
      const burnt = rnd(s) < 0.7 ? burnSome(s, to, r.battle ? r.battle.x : to.x, r.battle ? r.battle.y : to.y, 1 + Math.floor(rnd(s) * 3)) : 0;
      const took = rnd(s) < 0.6 ? takeCaptives(s, to, from, ca, Math.min(3, 1 + Math.floor((rnd(s) * atk.length) / 3))) : 0;
      log(s, `Raiders from ${from.name} beat the defenders of ${to.name}${lostD ? `, killing ${lostD}` : ''}, and ${beasts ? `drove off ${beasts}, with` : 'carried off'} food${goods ? ` and ${goods}` : ''}${took ? `, and ${took} captive${took > 1 ? 's' : ''}` : ''}.${burnt ? ` ${burnt === 1 ? 'A home was' : `${burnt} homes were`} set alight.` : ''}${lostA ? ` ${lostA} of them died.` : ''}${yielded}`, 'war');
    }
  } else {
    rel.t = Math.max(0, rel.t - 0.25);
    rel.truce = s.tick + DAY * 3;
    log(s, `${to.name} drove off the raiders from ${from.name}.${lostA ? ` ${lostA} raider${lostA > 1 ? 's' : ''} died.` : ''}${lostD ? ` ${lostD} defender${lostD > 1 ? 's' : ''} fell.` : ''}${yielded}`, 'war');
  }
}

// ---- lands over the sea ----
// Once a people can sail the open sea and steer by the stars, its ships go beyond the edge of the known
// world and find land there. A crowded realm with poor and landless families, or with people of a
// faith it will not suffer, sends shiploads of them to found a colony: a few dozen settlers, many of
// whom die in the first hard winters. A colony that lives sends home what its land is rich in (furs,
// timber, salt fish, silver), fights or trades with the people who already live there, draws more
// settlers from home, and in time, grown big and far from its masters, declares itself free. Some are
// lost: the next ships find the houses empty.
const FAR_LANDS = [
  { name: 'the Fur Coast', good: 'hides', what: 'furs', natives: 0.5 },
  { name: 'the Silver Shore', good: 'silver', what: 'silver', natives: 0.8 },
  { name: 'the Timber Isles', good: 'wood', what: 'timber', natives: 0.3 },
  { name: 'the Fish Banks', good: 'food', what: 'salt fish', natives: 0.2 },
  { name: 'the Dye Coast', good: 'dye', what: 'dyes', natives: 0.6 },
  { name: 'the Green Land', good: 'food', what: 'grain', natives: 0.4 },
];
const COLONY_P = 0.03; // a year, for a crowded seafaring realm
const canColonise = (c) => !!(c.techs.sailing && c.techs.astronomy);
// the way out to the open sea from a port: the nearest edge of the map over water (a few points to draw it)
function seaWayOf(s, st) {
  if (st.seaWay && st.seaWay.at > s.tick - YEAR * 20) return st.seaWay.pts ? st.seaWay : null;
  const L = landingFor(s, st), sea = seaMask(s);
  st.seaWay = { at: s.tick };
  if (!L) return null;
  let start = -1;
  for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (inMap(L.x + a, L.y + b) && sea[idx(L.x + a, L.y + b)]) start = idx(L.x + a, L.y + b);
  if (start < 0) return null;
  const prev = new Int32Array(W * H).fill(-2), q = new Int32Array(W * H);
  let head = 0, tail = 0, end = -1;
  q[tail++] = start;
  prev[start] = -1;
  while (head < tail) {
    const j = q[head++], x = j % W, y = (j / W) | 0;
    if (x === 0 || y === 0 || x === W - 1 || y === H - 1) {
      end = j;
      break;
    }
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = idx(x + a, y + b);
      if (prev[k] === -2 && sea[k]) {
        prev[k] = j;
        q[tail++] = k;
      }
    }
  }
  if (end < 0) return null;
  const path = [];
  for (let j = end; j >= 0; j = prev[j]) path.push(j);
  path.reverse();
  const pts = path.filter((_, i) => i % 6 === 0 || i === path.length - 1).map((j) => [(j % W) + 0.5, ((j / W) | 0) + 0.5]);
  st.seaWay.pts = pts;
  return st.seaWay;
}
// someone leaves for good: not a death, but gone from the world
function emigrate(s, p) {
  s.people.splice(s.people.indexOf(p), 1);
  peopleIndex.delete(s.people);
  for (const b of s.buildings) {
    if (b.owner !== p.id) continue;
    const heir = s.people.find((q) => q.home === b.id && (q.mother === p.id || q.father === p.id));
    b.owner = heir ? heir.id : null;
  }
  inheritLand(s, p);
  lifeDeath(s, p, null, Math.floor(ageYears(s, p)), `Sailed away over the sea to settle a far land, aged ${Math.floor(ageYears(s, p))}.`);
  unwed(s, p, false);
  s.emigrated = (s.emigrated || 0) + 1;
}
function sendSettlers(s, c, st, col, want) {
  const nobles = new Set([c.ruler, c.regent, ...(c.nobles || [])]);
  const cf = c.faith;
  // households: the poor and landless first, and those who do not keep the faith of the realm
  const F = s.fieldOwner || {};
  const owns = new Set(Object.values(F));
  const adults = s.people.filter((p) => p.settle && inClan(s, c, p) && !nobles.has(p.id) && !p.unfree && !p.outlaw && ageYears(s, p) >= 18 && ageYears(s, p) <= 40 && Math.hypot(stOf(s, p).x - st.x, stOf(s, p).y - st.y) < 60);
  const score = (p) => (owns.has(p.id) ? 0 : 2) + ((p.wealth || 0) < 15 ? 2 : 0) + (stOf(s, p).faithClash ? 3 : 0) + hash(p.id, s.tick, 4501);
  adults.sort((a, b) => score(b) - score(a));
  const go = new Set();
  for (const p of adults) {
    if (go.size >= want) break;
    if (go.has(p.id)) continue;
    go.add(p.id);
    const q = p.partner && byId(s, p.partner);
    if (q && inClan(s, c, q) && !nobles.has(q.id)) go.add(q.id);
    for (const k of s.people) if ((k.mother === p.id || k.father === p.id) && ageYears(s, k) < 14 && k.settle) go.add(k.id);
  }
  const list = s.people.filter((p) => go.has(p.id));
  if (!col.lead) {
    const head = list.filter((p) => p.sex === 'm' && ageYears(s, p) >= 18).sort((a, b) => (b.renown || 0) + (b.wealth || 0) * 0.1 - (a.renown || 0) - (a.wealth || 0) * 0.1)[0] || list[0];
    if (head) col.lead = head.name;
  }
  const faithful = list.filter((p) => stOf(s, p).faithClash).length;
  for (const p of list) emigrate(s, p);
  col.pop += list.length;
  col.sent += list.length;
  (s.voyages = s.voyages || []).push({ st: st.id, col: col.id, at: s.tick, out: true, n: list.length });
  return { n: list.length, faithful };
}
function cameHome(s, col, land, port) {
  const sex = hash(col.id, s.tick, 4563) < 0.7 ? 'm' : 'f', age = 32 + Math.floor(hash(col.id, s.tick, 4561) * 20);
  const p = addPerson(s, sex, s.tick - age * YEAR, null, null, port.id);
  p.folk = folkOfClan(clanOfSt(s, port));
  p.wealth = 12 + Math.round(hash(col.id, s.tick, 4565) * 40);
  lifeAdd(s, p, 'start', `Came home to ${port.name} from ${col.name} on ${land.name}, aged ${age}, after years over the sea.`);
  if (isMine(clanOfSt(s, port)) && !(col.homeTold > s.tick - YEAR * 12)) {
    col.homeTold = s.tick;
    log(s, `${p.name} came home to ${port.name} after years at ${col.name}, with money put by and stories of ${land.name} that half the town does not believe.`, 'join');
  }
}
function colonyYear(s) {
  s.colonies = s.colonies || [];
  s.voyages = (s.voyages || []).filter((v) => s.tick - v.at < DAY * 3 && !(v.kind === 'explore' && v.told));
  // new colonies
  for (const c of livingClans(s)) {
    if (!canColonise(c) || !isState(c) || c.steppe) continue;
    const mine = s.settlements.filter((t) => t.clan === c.id && t.pop && !t.nomad);
    const pop = mine.reduce((n, t) => n + t.pop, 0);
    if (pop < 100) continue;
    const ports = mine.filter((t) => t.pop >= 20 && seaWayOf(s, t)).sort((a, b) => b.pop - a.pop);
    if (!ports.length) continue;
    const crowd = mine.reduce((n, t) => n + crowdOf(s, t) * t.pop, 0) / pop, clash = mine.some((t) => t.faithClash);
    const have = s.colonies.filter((k) => k.clan === c.id && k.state !== 'lost' && k.state !== 'free').length;
    const q = COLONY_P * (c.techs.compass ? 2 : 1) * (crowd > 0.9 ? 2 : 1) * (clash ? 1.5 : 1) / (1 + have * 2);
    if (have >= 3 || hash(c.id, s.tick, 4511) >= q) continue;
    const port = ports[0];
    const lands = (s.farLands = s.farLands || []);
    // only to a land its own ships have found, or traders have told it of
    const known = lands.filter((L) => (c.farKnown || []).includes(L.id));
    if (!known.length) continue;
    const land = known[Math.floor(hash(c.id, s.tick, 4521) * known.length)];
    const col = { id: s.colonies.length + 1, clan: c.id, cname: c.name, land: land.id, lname: land.name, name: [`New ${port.name}`, `${port.name} Haven`, `Far ${port.name}`, `Port ${port.name}`].find((n) => !s.colonies.some((k) => k.name === n)) || `New ${port.name}`, port: port.id, at: s.tick, pop: 0, sent: 0, dead: 0, state: 'young', shipped: 0, wars: 0, towns: 1 };
    s.colonies.push(col);
    const sent = sendSettlers(s, c, port, col, Math.round(Math.min(30, Math.max(8, pop * (0.06 + 0.04 * hash(c.id, s.tick, 4531))))));
    if (sent.n < 6) {
      s.colonies.pop();
      continue;
    }
    log(s, `${sent.n} settlers sailed from ${port.name} to found ${col.name} on ${land.name}${sent.faithful >= sent.n / 3 ? `, many of them people of another faith who would rather leave than bow` : ', most of them poor families with no land of their own'}.`, 'found');
    histMark(s, 'found', `The ${c.name} founded ${col.name} over the sea`);
  }
  // the colonies' years
  for (const col of s.colonies) {
    if (col.state === 'lost') continue;
    const c = s.clans[col.clan - 1], land = (s.farLands || []).find((L) => L.id === col.land) || FAR_LANDS[0];
    const home = livingClans(s).includes(c) ? c : null, port = s.settlements[col.port - 1];
    const age = (s.tick - col.at) / YEAR, h = (k) => hash(col.id, s.tick, 4540 + k);
    // the first winters: hunger and strange fevers
    if (age < 4) {
      const lost = Math.round(col.pop * (0.05 + 0.3 * h(1)));
      col.pop -= lost;
      col.dead += lost;
      if (lost >= col.pop * 0.25 && !col.hardTold) {
        col.hardTold = true;
        log(s, `A hard first winter at ${col.name}: ${lost} of the settlers died of hunger and fever before spring.`, 'hurt');
      }
    } else col.pop = Math.round(col.pop * (1.025 + 0.02 * h(2)) + (col.state === 'free' ? 0 : 0));
    // the people of the land: trade, or war
    if (col.pop > 0 && h(3) < 0.08 * land.natives) {
      col.wars++;
      const lost = Math.round(col.pop * (0.05 + 0.25 * h(4) * land.natives));
      col.pop -= lost;
      col.dead += lost;
      log(s, `The people who lived on ${land.name} before the settlers came fell on ${col.name}${lost ? ` and killed ${lost}` : ''}. ${col.pop < 30 ? 'The settlers barely hold on.' : 'The settlers drove them off and pushed further inland.'}`, 'war');
    }
    if (col.pop < Math.max(4, col.sent * 0.3)) {
      col.state = 'lost';
      log(s, `When the next ships from ${port ? port.name : 'home'} reached ${col.name}, they found the houses empty and the fields grown over. Nobody knows what became of the settlers.`, 'hurt');
      histMark(s, 'found', `${col.name} on ${land.name} was lost`);
      continue;
    }
    // it spreads inland: a new town for every hundred and twenty people or so
    if (col.pop >= (col.towns || 1) * 120 + 60) {
      col.towns = (col.towns || 1) + 1;
      if (col.towns === 2 || col.towns % 4 === 0) log(s, col.towns === 2 ? `${col.name} on ${land.name} has outgrown its first shore. Families have gone up the river and founded a second town there.` : `There are ${col.towns} towns of settlers on ${land.name} now, and ${col.pop} people. Most of them were born there and have never seen the old country.`, 'found');
    }
    // now and then somebody comes home, older and better off, with stories of the far land
    if (port && port.pop && col.pop >= 25 && h(9) < 0.05) cameHome(s, col, land, port);
    if (col.state === 'free' || !home) {
      if (col.state !== 'free') col.state = 'free';
      // a free colony still sells to the old country, for a price
      if (port && port.pop && home && home.techs.barter && h(7) < 0.5) {
        const n = Math.round(Math.min(col.pop, 400) * 0.05);
        if (n && (port.chest || 0) >= n * 0.2) {
          port.chest -= n * 0.2;
          if (land.good === 'silver') port.chest += n * 0.3;
          else port[land.good] = (port[land.good] || 0) + n * (land.good === 'food' ? 4 : land.good === 'dye' ? 0.3 : 1);
          (s.voyages = s.voyages || []).push({ st: port.id, col: col.id, at: s.tick, out: false, n });
        }
      }
      continue;
    }
    // more settlers follow, from a crowded home
    if (port && port.pop >= 30 && h(5) < 0.25) sendSettlers(s, c, port, col, 4 + Math.floor(h(6) * 8));
    // what the colony sends home
    if (col.pop >= 30 && port && port.pop) {
      const n = Math.round(col.pop * (0.08 + 0.08 * h(7)));
      if (land.good === 'silver') port.chest = (port.chest || 0) + n * 0.4;
      else port[land.good] = (port[land.good] || 0) + n * (land.good === 'food' ? 4 : land.good === 'dye' ? 0.3 : 1);
      col.shipped += n;
      (s.voyages = s.voyages || []).push({ st: port.id, col: col.id, at: s.tick, out: false, n });
      if (!col.cargoTold || s.tick - col.cargoTold > YEAR * 15) {
        col.cargoTold = s.tick;
        log(s, `Ships came home to ${port.name} from ${col.name} laden with ${land.what}. ${col.name} has ${col.pop} people now.`, 'trade');
      }
    }
    // grown big and far away, a colony goes its own way
    const weak = c.regent || coinOf(c) < 0.8 || (c.stress || []).length >= 2 || c.beatenAt > s.tick - YEAR * 3;
    if (col.pop >= 300 && age >= 40 && h(8) < (weak ? 0.12 : 0.03)) {
      col.state = 'free';
      log(s, `${col.name} on ${land.name}, ${Math.round(age)} years old and ${col.pop} strong, has thrown off the rule of the ${c.name}${weak ? ' while the realm at home was weak' : ''}. It answers to nobody over the sea now.`, 'rule');
      histMark(s, 'rule', `${col.name} broke free of the ${c.name}`);
    }
  }
}

// The islands off the coast: once a people can sail, a crowded port sends a few families over to found
// a village on the nearest empty island. They go with seed corn and tools and paddle the last of the
// way in; from then on the island town is a place like any other, of the people who sent it.
// the way by sea from a port's landing to an island (a few points to draw it)
function seaPath(s, st, I) {
  const L = landingFor(s, st), sea = seaMask(s);
  if (!L) return null;
  const prev = new Int32Array(W * H).fill(-2), q = new Int32Array(W * H);
  let head = 0, tail = 0, end = -1;
  for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const k = idx(L.x + a, L.y + b);
    if (inMap(L.x + a, L.y + b) && sea[k] && prev[k] === -2) {
      prev[k] = -1;
      q[tail++] = k;
    }
  }
  while (head < tail) {
    const j = q[head++], x = j % W, y = (j / W) | 0;
    if (Math.hypot(x - I.x, y - I.y) <= I.r + 2) {
      end = j;
      break;
    }
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (!inMap(x + a, y + b)) continue;
      const k = idx(x + a, y + b);
      if (prev[k] === -2 && sea[k]) {
        prev[k] = j;
        q[tail++] = k;
      }
    }
  }
  if (end < 0) return null;
  const path = [];
  for (let j = end; j >= 0; j = prev[j]) path.push(j);
  path.reverse();
  return path.filter((_, i) => i % 6 === 0 || i === path.length - 1).map((j) => [(j % W) + 0.5, ((j / W) | 0) + 0.5]);
}
// Ships of discovery. A people that can sail sends a ship out now and then to see what lies over the
// water: a crew of real men, away for most of a season. They come home with news of an island (which
// only then can be settled, and gets its name), or of nothing but sea, or they do not come home. Once
// its people can steer by the stars, a ship may sail out past the edge of the map and find the far
// lands there; colonies are only founded on lands that somebody has found, or been told of in trade.
const SHIP_P = 0.06; // a day, for a sailing people with an island still unknown
const SHIP_FAR_P = 0.02; // a day, for one that can steer by the stars
const SHIP_LOSS = 0.1;
const wayAt = (way, f) => {
  const d = Math.max(0, Math.min(1, f)) * (way.length - 1), i = Math.min(way.length - 2, Math.floor(d));
  return way.length < 2 ? way[0] : [way[i][0] + (way[i + 1][0] - way[i][0]) * (d - i), way[i][1] + (way[i + 1][1] - way[i][1]) * (d - i)];
};
// where along its way a ship is (0 home, 1 the far end): explorers go out, look about, and come back
const shipAt = (s, v) => {
  const t = (s.tick - v.at) / v.dur;
  return v.kind !== 'explore' ? Math.min(1, t) : t < 0.42 ? t / 0.42 : t < 0.58 ? 1 : Math.max(0, 1 - (t - 0.58) / 0.42);
};
function voyageStep(s, p, task) {
  const v = (s.voyages || []).find((q) => q.id === task.v), t = v ? (s.tick - v.at) / v.dur : 1;
  if (v && t < 1) {
    const [x, y] = wayAt(v.way, shipAt(s, v));
    p.x = Math.min(W - 0.01, Math.max(0, x));
    p.y = Math.min(H - 0.01, Math.max(0, y));
    if (p.hunger < 40) p.hunger = 70; // they live on the ship's stores
    return false;
  }
  // ashore: the settlers at their new home, a crew at the landing below their own
  const st = stOf(s, p), L = v && v.kind === 'explore' && landingFor(s, st);
  p.x = (L ? L.x + 0.5 : st.x) + (hash(p.id, 1, 4627) - 0.5) * (L ? 0.6 : 3);
  p.y = (L ? L.y + 0.5 : st.y) + (hash(p.id, 2, 4627) - 0.5) * (L ? 0.6 : 3);
  return true;
}
const putToSea = (s, v, group) => {
  v.id = s.nextShip = (s.nextShip || 0) + 1;
  (s.voyages = s.voyages || []).push(v);
  for (const p of group) {
    cancel(p);
    p.carry = null;
    p.path = null;
    p.task = { type: 'voyage', v: v.id };
  }
  return v;
};
function shipsDay(s) {
  const live = livingClans(s);
  if (s.farOld) {
    // an older world: its peoples already know the islands on the shared map and the lands their colonies stand on
    delete s.farOld;
    for (const c of live) {
      const L = [...new Set((s.colonies || []).filter((k) => k.clan === c.id).map((k) => k.land))];
      if (L.length) c.farKnown = L;
    }
  }
  for (const v of s.voyages || []) {
    if (v.kind !== 'explore' || v.told) continue;
    const c = s.clans[v.clan - 1], port = s.settlements[v.st - 1], t = (s.tick - v.at) / v.dur;
    const crew = v.crew.map((id) => byId(s, id)).filter(Boolean);
    if (v.lost) {
      if (t >= 0.5) for (const p of crew) if (p.task && p.task.type === 'voyage' && p.task.v === v.id) die(s, p, 'drowned in a storm at sea', true);
      if (t < 1.4) continue;
      v.told = true;
      if (isMine(c)) log(s, `The ship that ${v.lead} took out from ${port.name} has not come back. The ${crewWord(v.crew.length)} aboard are given up for lost.`, 'hurt');
      continue;
    }
    if (t < 1) continue;
    v.told = true;
    shipHome(s, v, c, port, crew);
  }
  if (seasonOf(s) !== 0 && seasonOf(s) !== 1) return; // the sea is closed in autumn and winter
  for (const c of live) {
    if (!c.techs.sailing || c.steppe || (s.voyages || []).some((v) => v.kind === 'explore' && !v.told && v.clan === c.id)) continue;
    const ports = s.settlements.filter((t) => t.clan === c.id && t.pop >= 20 && !t.nomad && !t.siege && landingFor(s, t)).sort((a, b) => b.pop - a.pop);
    if (!ports.length) continue;
    const isles = (s.isles || []).filter((I) => !knows(s, c, I.x, I.y));
    const lure = c.techs.compass ? 1.5 : 1, q = hash(c.id, s.tick, 4741);
    const farLeft = FAR_LANDS.length - (c.farKnown || []).length;
    const far = c.techs.astronomy && isState(c) && farLeft > 0 && q < SHIP_FAR_P * lure;
    if (!far && !(isles.length && q < SHIP_P * lure)) continue;
    const port = ports[Math.floor(hash(c.id, s.tick, 4743) ** 2 * ports.length)];
    // toward an unknown island the lookouts will only find by coming on it, the nearest likeliest; or out to the open sea
    const I = far ? null : isles.sort((a, b) => Math.hypot(a.x - port.x, a.y - port.y) * (0.6 + hash(a.id, s.tick, 4745)) - Math.hypot(b.x - port.x, b.y - port.y) * (0.6 + hash(b.id, s.tick, 4745)))[0];
    if (I && I.noWay && I.noWay[port.id] > s.tick - YEAR * 20) continue;
    const way = far ? (seaWayOf(s, port) || {}).pts : seaPath(s, port, I);
    if (!way || way.length < 2) {
      if (I) (I.noWay = I.noWay || {})[port.id] = s.tick;
      continue;
    }
    const men = s.people.filter((p) => p.settle === port.id && p.sex === 'm' && !p.unfree && !p.outlaw && !p.sick && !p.hurt && !p.carry && p.id !== c.ruler && p.id !== c.regent && !(p.task && (p.task.type === 'raid' || p.task.type === 'defend' || p.task.type === 'pilgrim' || onTrip(p))) && ageYears(s, p) >= 17 && ageYears(s, p) <= 48)
      .map((p) => ({ p, v: hash(p.id, s.tick, 4747) + (p.job === 'fisher' ? 0.8 : p.job === 'trader' ? 0.4 : 0) })).sort((a, b) => b.v - a.v).slice(0, far ? 6 : 4).map((o) => o.p);
    if (men.length < 3) continue;
    const v = putToSea(s, { kind: 'explore', st: port.id, clan: c.id, isle: I ? I.id : null, far: !!far, at: s.tick, dur: Math.round(DAY * (far ? 1.5 : 0.7 + Math.min(0.6, way.length / 60))), out: true, n: men.length, crew: men.map((p) => p.id), lead: men[0].name, way, lost: hash(c.id, s.tick, 4749) < SHIP_LOSS / lure }, men);
    if (isMine(c)) log(s, `${v.lead} took a ship with ${crewWord(men.length - 1)} out of ${port.name} to see what lies ${far ? 'beyond the edge of the known sea' : 'over the water'}.`, 'found');
  }
}
const NUM_WORD = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
const crewWord = (n) => `${NUM_WORD[n] || n} ${n === 1 ? 'man' : 'men'}`;
function shipHome(s, v, c, port, crew) {
  const cells = new Set();
  for (const [x, y] of v.way) cellsIn(x, y, 12, (i) => cells.add(i));
  const mine = isMine(c), lead = crew.length ? crew[0].name : v.lead;
  const life = (t) => crew.forEach((p) => lifeAdd(s, p, 'deed', t));
  const I = v.isle && s.isles.find((q) => q.id === v.isle);
  if (I) cellsIn(I.x, I.y, I.r + 4, (i) => cells.add(i));
  learnCells(s, c, [...cells]);
  if (I) {
    const folk = s.settlements.find((t) => t.pop && isleAt(s, t.x, t.y) === I), first = !I.found;
    if (first) I.found = { clan: c.id, by: lead, at: s.tick };
    life(`Sailed from ${port.name} and ${first ? 'was the first to set eyes on' : 'came to'} ${I.name}.`);
    if (mine) log(s, `${lead} sailed home to ${port.name} with news of land across the water. They call it ${I.name}: ${folk ? `the ${clanOfSt(s, folk).name} live there` : 'green, with fresh water, and not one hearth on it'}.`, 'found');
    if (first) histMark(s, 'found', `${lead} of the ${c.name} found ${I.name}`);
    return;
  }
  if (!v.far) return;
  c.farKnown = c.farKnown || [];
  const lands = (s.farLands = s.farLands || []);
  if (hash(v.id, v.at, 4751) >= 0.55) {
    life(`Sailed out from ${port.name} past the edge of the known sea, and found nothing but water.`);
    if (mine) log(s, `${lead} came home to ${port.name} after weeks on the open sea. They found nothing out there but water and weather.`, 'found');
    return;
  }
  const pool = FAR_LANDS.filter((L) => !lands.some((q) => q.name === L.name && c.farKnown.includes(q.id)));
  const L = pool[Math.floor(hash(v.id, v.at, 4753) * pool.length)];
  let land = lands.find((q) => q.name === L.name);
  const first = !land;
  if (first) lands.push((land = { ...L, id: lands.length + 1, by: c.id, who: lead }));
  c.farKnown.push(land.id);
  life(`Sailed out from ${port.name} past the edge of the known sea and found ${land.name}.`);
  log(s, first ? `Ships of the ${c.name}, sailing out of ${port.name} under ${lead} beyond the edge of the known sea, found land: ${land.name}. They brought home ${land.what} to show for it.` : `${lead} of the ${c.name} found the way over the sea to ${land.name}.`, 'found');
  if (first) histMark(s, 'found', `${lead} of the ${c.name} found ${land.name} over the sea`);
}

const ISLE_P = 0.2; // a year, for each empty island known to a sailing people with a port in reach
const ISLE_NEAR = 120; // beyond this, a long voyage round the coast: less likely
function isleYear(s) {
  if (!s.isles || !s.isles.length) return;
  for (const I of s.isles) {
    if (s.settlements.some((t) => t.pop && !t.nomad && isleAt(s, t.x, t.y) === I)) continue;
    let port = null, pd = Infinity;
    for (const t of s.settlements) {
      if (t.pop < 25 || t.nomad || t.steppe || isleAt(s, t.x, t.y)) continue;
      const c = clanOfSt(s, t);
      if (!c.techs.sailing || !knows(s, c, I.x, I.y)) continue; // somebody has to have found it first
      const d = Math.hypot(t.x - I.x, t.y - I.y);
      if (d < pd && landingFor(s, t)) {
        port = t;
        pd = d;
      }
    }
    if (!port || (I.noWay && I.noWay[port.id] > s.tick - YEAR * 20)) continue;
    const c = clanOfSt(s, port), q = ISLE_P * (crowdOf(s, port) > 0.9 ? 2 : 1) * (pd < 60 ? 1.5 : pd < ISLE_NEAR ? 1 : 0.4);
    if (hash(I.id, s.tick, 4621) >= q) continue;
    // the best spot on the island to farm and fish from
    let best = null;
    for (let y = Math.floor(I.y - I.r); y <= I.y + I.r; y++)
      for (let x = Math.floor(I.x - I.r); x <= I.x + I.r; x += 2) {
        if (!inMap(x, y) || s.tiles[idx(x, y)] === T.WATER || isleAt(s, x, y) !== I) continue;
        const v = landValue(s, x, y, c.techs);
        if (v > 0 && (!best || v > best.v)) best = { x, y, v };
      }
    if (!best) continue;
    // a few young families
    const couples = s.people.filter((p) => p.settle === port.id && p.sex === 'f' && p.partner && !p.unfree && ageYears(s, p) >= 18 && ageYears(s, p) <= 36)
      .sort((a, b) => hash(a.id, s.tick, 4623) - hash(b.id, s.tick, 4623));
    const group = new Set(), want = 8 + Math.floor(hash(I.id, s.tick, 4625) * 9);
    for (const w of couples) {
      if (group.size >= want) break;
      const m = byId(s, w.partner);
      if (!m || m.unfree || m.id === c.ruler || w.id === c.ruler) continue;
      for (const k of [w, m, ...s.people.filter((k) => k.mother === w.id && ageYears(s, k) < 14 && k.settle === port.id)]) group.add(k);
    }
    if (group.size < 6) continue;
    const way = seaPath(s, port, I);
    if (!way) {
      (I.noWay = I.noWay || {})[port.id] = s.tick; // a port on a lake: no way out to the island
      continue;
    }
    if (s.tiles[idx(best.x, best.y)] !== T.GRASS) setTile(s, idx(best.x, best.y), T.GRASS, 0);
    const nu = foundSettlement(s, best.x, best.y, c.id, port.id);
    nu.isle = I.id;
    const food = Math.min(port.food * 0.3, group.size * 15), wood = Math.min(port.wood * 0.3, 10);
    port.food -= food;
    port.wood -= wood;
    nu.food = food;
    nu.wood = wood;
    // the ship carries them round the coast and puts them ashore below the new village
    for (const p of group) {
      p.settle = nu.id;
      p.home = null;
    }
    putToSea(s, { kind: 'settle', st: port.id, isle: I.id, to: nu.id, at: s.tick, dur: DAY / 2, out: true, n: group.size, way }, group);
    countSettlements(s);
    const first = !I.by;
    I.by = I.by || c.id;
    log(s, `${group.size} people of the ${c.name} sailed from ${port.name} to ${I.name}${first ? ', where nobody had ever lived,' : ''} and founded ${nu.name} on the island.`, 'found');
    histMark(s, 'found', `The ${c.name} settled ${I.name}`);
  }
}

// ---- clipped and debased coin ----
// A silver coin is only as good as the silver in it. In the markets people shave slivers off the edges
// and pass the coin on at full value; worn and clipped coin grows lighter year by year, faster where no
// law punishes the clippers. A ruler short of silver (a greedy one, or one with a war to pay for) can
// do worse: call in the coin and strike it again with copper mixed in, and keep the difference. Either
// way the coin buys less: prices rise, savings are worth less, merchants from abroad weigh every
// coin or will not take it, and the towns grumble about bad money. In the end a wise or just ruler
// calls in all the old coin and strikes good coin again, at a cost to the treasury, and hangs a few
// clippers to make the point.
const CLIP_YEAR = 0.003, CLIP_LAWLESS = 0.008; // the silver a year's clipping and wear takes, with and without laws against it
const coinOf = (c) => (c && c.techs.coinage ? (c.coinFine == null ? 1 : c.coinFine) : 1);
function coinYear(s) {
  const worn = [];
  for (const c of livingClans(s)) {
    if (!c.techs.coinage) continue;
    const seat = seatOf(s, c);
    if (!seat) continue;
    const was = coinOf(c);
    let f = was * (1 - (c.techs.law ? CLIP_YEAR : CLIP_LAWLESS) * (0.5 + hash(c.id, s.tick, 4401)));
    // a ruler short of silver debases the coin
    const ru = rulerOf(s, c), trait = c.rulerTrait, war = c.warAt > s.tick - YEAR * 2 || (s.raids || []).some((r) => r.army && !r.done && r.clan === c.id);
    const poor = (seat.chest || 0) < 40;
    const q = (trait === 'greedy' ? 0.04 : 0.008) * (war ? 3 : 1) * (poor ? 1.5 : 1) * (c.regent ? 1.5 : 1);
    if (ru && f > 0.45 && !(c.debasedAt > s.tick - YEAR * 8) && hash(c.id, s.tick, 4411) < q) {
      const cut = 0.15 + 0.15 * hash(c.id, s.tick, 4421);
      f *= 1 - cut;
      c.debasedAt = s.tick;
      c.debased = (c.debased || 0) + 1;
      // the treasury keeps the silver it did not put back: a share of what everyone holds
      let take = 0;
      for (const p of s.people) {
        if (!(p.wealth > 0) || !inClan(s, c, p)) continue;
        const t = p.wealth * cut * 0.5;
        p.wealth -= t;
        take += t;
      }
      seat.chest = (seat.chest || 0) + take * 0.6;
      const who = c.regent ? `The regent ${(regentOf(s, c) || {}).name || ''} of the ${c.name}` : `${c.rulerTitle || 'Chief'} ${ru.name} of the ${c.name}`;
      log(s, `${who} had the mint melt down the coin and strike it again with copper in the silver${war ? ', to pay for the war' : ''}. The new coins look the same and are worth ${cut >= 0.24 ? 'a quarter' : 'a fifth'} less, and prices are rising in every market.`, 'trade');
      histMark(s, 'unrest', `The ${c.name} debased their coin`);
    }
    if (was >= 0.85 && f < 0.85 && !(c.debasedAt === s.tick)) worn.push(c.name);
    // a great recoinage: a wise or just ruler, or a long time of bad money and angry towns
    if (f < 0.75 && ru && !c.regent && trait !== 'greedy' && !(c.debasedAt > s.tick - YEAR * 10) && (trait === 'wise' || trait === 'just' || (c.techs.law && hash(c.id, s.tick, 4431) < 0.15) || (f < 0.6 && hash(c.id, s.tick, 4433) < 0.2)) && (seat.chest || 0) >= (f < 0.6 ? 40 : 60)) {
      const cost = Math.min(seat.chest * 0.4, 30 + 120 * (1 - f));
      seat.chest -= cost;
      f = 1;
      c.recoined = (c.recoined || 0) + 1;
      const hanged = c.techs.law ? 2 + Math.floor(hash(c.id, s.tick, 4441) * 4) : 0;
      log(s, `${c.rulerTitle || 'Chief'} ${ru.name} called in all the old coin of the ${c.name} and struck good silver coin again, at a cost of ${Math.round(cost)} from the treasury.${hanged ? ` ${hanged} clippers were hanged at ${seat.name} as a warning.` : ''} Prices are falling back.`, 'trade');
      histMark(s, 'rule', `The ${c.name} struck good coin again`);
    }
    c.coinFine = +f.toFixed(3);
  }
  if (worn.length) log(s, `The coins of the ${andList(worn)} are so worn and clipped that merchants weigh every one, and strangers will hardly take them.`, 'trade');
}

// ---- family names ----
// At first a person has one name, and if two share it people say whose son or daughter they mean.
// Once a people writes things down and taxes or judges its households, the scribes need a name that
// stays put: each family line takes a byname and keeps it, even when the trade or the place it came
// from is long forgotten. Most are named for a trade (Smith, Potter, Fisher), some for a forefather
// (Arianson), some for the place they came from, some for a forefather's looks or ways (Red, Short).
// The ruling house takes the name of its seat.
const TRADE_BY = {
  farmer: ['Field', 'Acre', 'Tiller', 'Furrow'], herder: ['Shepherd', 'Herd', 'Cowman'], fisher: ['Fisher', 'Netter'], hunter: ['Hunter', 'Bowman'],
  forester: ['Wood', 'Forester', 'Hewer'], builder: ['Mason', 'Wright', 'Carpenter', 'Thatcher'], toolmaker: ['Smith', 'Hammer'], healer: ['Leech', 'Herb'],
  tailor: ['Taylor', 'Weaver', 'Tanner', 'Webb'], potter: ['Potter', 'Crock'], miner: ['Miner', 'Collier'], trader: ['Chapman', 'Mercer', 'Monger'],
  priest: ['Clerk', 'Priest', 'Bell'],
};
const NICK_BY = ['Short', 'Long', 'Red', 'Black', 'White', 'Young', 'Strong', 'Little', 'Fox', 'Crow', 'Swift', 'Grey'];
const BYNAME_POP = 80;
// a byname for someone who has none yet: the ruling house takes its seat's name, others a trade, a
// father's name, a home or a nickname
function nameNew(s, c, p) {
  const st = stOf(s, p), h = hash(p.id, 11, 4301);
  if ((c.nobles || []).includes(p.id) || c.ruler === p.id) {
    const seat = seatOf(s, c) || st;
    return `of ${seat.name}`;
  }
  if (h < 0.45 && p.job && TRADE_BY[p.job]) {
    const l = TRADE_BY[p.job];
    return p.job === 'toolmaker' && !(c.techs.copper || c.techs.bronze || c.techs.iron) ? 'Flint' : l[Math.floor(hash(p.id, 12, 4301) * l.length)];
  }
  const f = byId(s, p.father), nick = () => NICK_BY[Math.floor(hash(p.id, 13, 4301) * NICK_BY.length)];
  if (h < 0.75) return f ? `${f.name}son` : p.job && TRADE_BY[p.job] ? TRADE_BY[p.job][Math.floor(hash(p.id, 12, 4301) * TRADE_BY[p.job].length)] : nick();
  if (h < 0.85) return st.name;
  return nick();
}
const surnameOf = (s, p) => p.surname || null;
const fullName = (s, p) => {
  const n = p && surnameOf(s, p);
  return !p ? '' : n ? (n.startsWith('of ') ? `${p.name} ${n}` : `${p.name} ${n}`) : p.name;
};
// before fixed names: who someone's father (or mother) is
function patronOf(s, p) {
  const c = kp(s, p);
  if (!c || c.bynames === 'fixed') return null;
  const f = byId(s, p.father) || byId(s, p.mother);
  const fname = f ? f.name : null;
  return fname ? `${p.sex === 'f' ? 'daughter' : 'son'} of ${fname}` : null;
}
function bynamesYear(s) {
  // newcomers to a people with family names are given one
  for (const p of s.people) if (!p.surname && !p.unfree && ageYears(s, p) >= 16) {
    const c = kp(s, p);
    if (c && c.bynames === 'fixed') p.surname = nameNew(s, c, p);
  }
  for (const c of livingClans(s)) {
    if (c.bynames === 'fixed' || !c.techs.writing || !(c.techs.law || c.techs.chiefdom)) continue;
    const pop = s.settlements.reduce((n, t) => n + (t.clan === c.id ? t.pop : 0), 0);
    if (pop < BYNAME_POP) continue;
    c.bynames = 'fixed';
    // the grown first, eldest first, each taking a name (or a living father's); then the children theirs
    const folk = s.people.filter((p) => inClan(s, c, p)).sort((a, b) => a.born - b.born);
    const seen = new Map();
    for (const p of folk) {
      if (p.surname) continue;
      const f = byId(s, p.father), m = byId(s, p.mother);
      p.surname = (f && f.surname) || (m && m.surname) || nameNew(s, c, p);
      if (!p.surname.startsWith('of ') && ageYears(s, p) >= 16 && !(f && f.surname)) seen.set(p.surname, (seen.get(p.surname) || 0) + 1);
    }
    const top = [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n]) => `the ${n.endsWith('s') ? n : `${n}s`}`);
    const r = rulerOf(s, c), rn = r && surnameOf(s, r);
    log(s, `The scribes of the ${c.name} now write every household down under a family name that will pass from father to child${top.length ? `: ${andList(top)} and many more` : ''}.${r && rn ? ` The ruling house calls itself ${rn.startsWith('of ') ? `the house ${rn}` : `the house of ${rn}`}.` : ''}`, 'rule');
    histMark(s, 'rule', `The ${c.name} took family names`);
  }
}

// ---- legends and heroes ----
// Some of the dead are not forgotten. A warrior first into every fight, a defender who held the gate,
// a chief who took town after town, a ruler who reigned for half a lifetime, someone who lived to see
// every one of their age-mates buried: once a people has its storytellers, such a death is told of
// for generations, and the tale grows in the telling. A hero gets a name of their own (the Bold,
// Shield-breaker), a carved stone where they are buried, children named after them, and in the end a
// house that claims to be descended from them. Young men who grow up on the songs fight harder.
const LEGEND_FAME = 18, LEGEND_GAP = 25; // and a people makes a hero of at most one of its dead in a generation
const EPITHET = {
  warrior: ['the Bold', 'Strong-arm', 'Red-axe', 'Shield-breaker', 'the Fearless', 'Iron-hand', 'Wolf-heart'],
  defender: ['the Steadfast', 'the Wall', 'Gate-keeper', 'the Unbowed', 'Stand-fast'],
  conqueror: ['the Great', 'the Conqueror', 'the Hammer', 'Town-taker'],
  general: ['the Victorious', 'Battle-winner', 'the Unbroken', 'War-leader'],
  ruler: { bold: 'the Bold', cautious: 'the Wary', wise: 'the Wise', greedy: 'the Grasping', pious: 'the Pious', just: 'the Just' },
  old: ['the Old', 'Grey-head', 'the Long-lived', 'Many-winters'],
};
const TALL_TALE = {
  warrior: (L) => `slew a hundred men at ${L.at} and walked home with not a scratch on ${L.him}`,
  defender: (L) => `held the gate of ${L.at} alone for three days and three nights`,
  conqueror: (L) => `took ${L.at} in a single night, and that the walls fell at the sound of ${L.his} horn`,
  general: (L) => `won ${L.at} with a handful of men against an army ten times greater`,
  ruler: (L) => `reigned for a hundred years and was never once beaten`,
  old: (L) => `lived to see a hundred and twenty winters and spoke with the first fathers`,
};
// a deed done: the biggest one is what they are remembered for
function credit(s, p, n, kind, at) {
  if (!p || p.unfree) return;
  p.deeds = (p.deeds || 0) + n;
  lifeDeed(s, p, n, kind, at);
  if (!p.deedKind || n >= 3 || kind === 'conqueror') {
    p.deedKind = kind;
    p.deedAt = at;
  }
}
// after a fight: the survivors on the winning side earn something, and one stood out
function creditFight(s, list, n, kind, at) {
  const alive = list.filter((p) => byId(s, p.id) === p);
  for (const p of alive) credit(s, p, n, kind, at);
  if (alive.length) credit(s, alive[Math.floor(hash(alive.length, s.tick, 4201) * alive.length)], 3, kind, at);
}
const heroBoost = (s, c) => {
  const n = (s.legends || []).filter((L) => L.clan === c.id && s.tick - L.tick < YEAR * 150 && L.kind !== 'old').length;
  return 1 + 0.02 * Math.min(5, n);
};
// at a death: is this one remembered?
function maybeLegend(s, p, c, a, home) {
  if (p.unfree || !(c.techs.storytelling || c.techs.writing)) return;
  let fame = p.deeds || 0, kind = p.deedKind || null;
  const reign = c.ruler === p.id && c.techs.chiefdom && !c.regent ? (s.tick - (c.rulerSince || s.tick)) / YEAR : 0;
  if (reign >= 30) {
    fame += reign / 2;
    if (!kind || kind === 'warrior' || kind === 'defender' || kind === 'general') kind = 'ruler';
  }
  if (a >= 92) {
    fame += 18;
    kind = kind || 'old';
  }
  if (fame < LEGEND_FAME || !kind) return;
  const L = (s.legends = s.legends || []);
  if (L.some((q) => q.clan === c.id && s.tick - q.tick < YEAR * LEGEND_GAP)) return;
  const ep = kind === 'ruler' ? EPITHET.ruler[c.rulerTrait] || 'the Great' : EPITHET[kind][Math.floor(hash(p.id, 5, 4211) * EPITHET[kind].length)];
  const him = p.sex === 'f' ? 'her' : 'him', his = p.sex === 'f' ? 'her' : 'his', he = p.sex === 'f' ? 'She' : 'He';
  const at = p.deedAt || (home && home.name) || 'home';
  const st = home && home.pop ? home : null;
  // the stone stands on open ground at the edge of the place, where the dead are buried
  let x = p.x, y = p.y;
  if (st) for (let k = 0; k < 24; k++) {
    const ang = hash(p.id, k, 4221) * Math.PI * 2, r = 3 + hash(p.id, k, 4222) * 3 + k * 0.2;
    const tx = Math.floor(st.x + Math.cos(ang) * r), ty = Math.floor(st.y + Math.sin(ang) * r);
    if (!inMap(tx, ty) || (s.tiles[idx(tx, ty)] !== T.GRASS && s.tiles[idx(tx, ty)] !== T.SAND)) continue;
    if (s.buildings.some((b) => Math.abs(b.x - tx) < 2 && Math.abs(b.y - ty) < 2) || (s.legends || []).some((q) => Math.hypot(q.x - tx, q.y - ty) < 1.5)) continue; // not on a house or another stone
    x = tx + 0.5;
    y = ty + 0.7;
    break;
  }
  const rec = { id: p.id, name: p.name, full: fullName(s, p), ep, kind, sex: p.sex, clan: c.id, cname: c.name, at, home: st ? st.name : null, deeds: Math.round(fame), tick: s.tick, x: +x.toFixed(1), y: +y.toFixed(1), told: 0, him, his };
  L.push(rec);
  if (L.length > 60) L.splice(0, L.length - 60);
  const what = {
    warrior: `${he} went out with the war bands more times than anyone could count, and was first into the fight at ${at}.`,
    defender: `When the raiders came to ${at}, ${he.toLowerCase()} stood in the gap and would not give way.`,
    conqueror: `${he} led the ${c.name} to take ${at}${(p.deeds || 0) >= 12 ? ' and more besides' : ''}.`,
    general: `${he} led the ${c.name} to victory in ${at}${p.warRec && p.warRec.w >= 3 ? `, one of ${p.warRec.w} battles ${he.toLowerCase()} won` : ''}.`,
    ruler: `${he} ruled the ${c.name} for ${Math.round(reign)} years.`,
    old: `${he} lived to ${a}, older than anyone the ${c.name} had known, and remembered things nobody else alive had seen.`,
  }[kind];
  log(s, `${fullName(s, p)}, called ${ep}, is dead. ${what} ${c.techs.writing ? `The scribes have written ${his} deeds down, and the ${c.name}` : `The ${c.name}`} will tell of ${him} for generations. A stone is raised over ${his} grave.`, 'legend');
  histMark(s, 'legend', `${p.name} ${ep} died, a hero of the ${c.name}`);
  Culture.recall(s, c, 'hero', { who: p.name, ep, at: rec.home, what: p.sex });
}
// a town changes hands: the winners will boast of it, the losers mourn it
function townFell(s, to, ca, cb) {
  Culture.recall(s, ca, 'took', { at: to.name, foe: cb });
  Culture.recall(s, cb, 'fell', { at: to.name, foe: ca });
}
// each year: the old tales grow, and a great house finds a hero among its forefathers
function legendsYear(s) {
  if (!s.legends || !s.legends.length) return;
  for (const L of s.legends) {
    const c = s.clans[L.clan - 1];
    if (!c || !s.settlements.some((t) => t.pop && t.clan === c.id)) continue;
    const age = (s.tick - L.tick) / YEAR;
    if (L.told === 0 && age >= 30 && hash(L.id, s.tick, 4231) < 0.25) {
      L.told = 1;
      log(s, `The ${c.name} still sing of ${L.name} ${L.ep}. By now the songs say ${L.sex === 'f' ? 'she' : 'he'} ${TALL_TALE[L.kind](L)}.`, 'legend');
      return; // one old tale a year is plenty
    }
    if (L.told === 1 && age >= 90 && c.techs.chiefdom && c.house && c.house !== L.name && hash(L.id, s.tick, 4241) < 0.2) {
      L.told = 2;
      log(s, `The house of ${c.house}, who rule the ${c.name}, now claim ${L.name} ${L.ep} as their forefather, and their bards trace the line back to ${L.his === 'her' ? 'her' : 'him'} in every hall.`, 'legend');
      return;
    }
  }
}

// ---- raiders from over the sea ----
// In the age of iron, once ships with sails cross open water, raiders may come from lands beyond the
// sea: for a generation or two, every summer, a few long ships run up on a beach near a rich place
// on the coast. The men leap out with axes and shields, and before help can come they have beaten
// whoever stood against them, stripped the altars of the temples and monasteries, set roofs alight
// and carried off grain, silver and young people to sell as slaves over the sea. A walled town or a
// castle is seldom worth their while, and a place raided twice sets a watch with beacons along the
// shore. A rich realm may pay them to go away, which only brings them back. Now and then a crew does
// not sail home: it hauls its ships up on the beach, sends for its families, and stays.
const SEA_FOLK = ['Sea Wolves', 'Grey Sails', 'Ship Folk', 'Raven Men', 'Wave Riders', 'Longship Men'];
const SEA_AGE_P = 0.04; // a year, once ships with sails are known and there are rich shores to plunder
const seaW = new WeakMap();
// the open sea: water joined to the edge of the map
function seaMask(s) {
  let m = seaW.get(s.tiles);
  if (m) return m;
  m = new Uint8Array(W * H);
  const q = [];
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = (i / W) | 0;
    if (s.tiles[i] === T.WATER && (x === 0 || y === 0 || x === W - 1 || y === H - 1)) {
      m[i] = 1;
      q.push(i);
    }
  }
  while (q.length) {
    const i = q.pop(), x = i % W, y = (i / W) | 0;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (!inMap(x + a, y + b)) continue;
      const j = idx(x + a, y + b);
      if (!m[j] && s.tiles[j] === T.WATER) {
        m[j] = 1;
        q.push(j);
      }
    }
  }
  seaW.set(s.tiles, m);
  return m;
}
// a beach on the open sea near a place, on its own side of any water
function landingFor(s, st) {
  if (st.landing && st.landing.at > s.tick - YEAR * 10) return st.landing.x >= 0 ? st.landing : null;
  const sea = seaMask(s), home = regionAt(s, st.x, st.y);
  const shore = (i, x, y) => s.tiles[i] !== T.WATER && regions(s)[i] === home && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => inMap(x + a, y + b) && sea[idx(x + a, y + b)]);
  // a beach a little way off, out of sight of the houses, if there is one; else the waterfront itself
  const t = nearestTile(s, st.x, st.y, (i, x, y) => Math.hypot(x + 0.5 - st.x, y + 0.5 - st.y) >= 5 && shore(i, x, y), 12) || nearestTile(s, st.x, st.y, shore, 12);
  st.landing = t ? { x: t.x, y: t.y, at: s.tick } : { x: -1, y: -1, at: s.tick };
  return t ? st.landing : null;
}
const seaRich = (s, st) => (st.chest || 0) + st.food * 0.05 + (st.tools || 0) * 0.5 + st.pop * 0.5 + (s.buildings.some((b) => b.built && b.settle === st.id && (b.type === 'monastery' || b.type === 'cathedral' || b.type === 'temple' || b.type === 'tomb')) ? 40 : 0);
function seaTargets(s) {
  const A = s.seaAge;
  return s.settlements.filter((t) => t.pop >= 15 && !t.nomad && !t.steppe && !(A && clanOfSt(s, t).seaFolk === A.id) && landingFor(s, t));
}
function seaRaidDay(s) {
  const yr = Math.floor(s.tick / YEAR);
  s.fleets = s.fleets || [];
  let A = s.seaAge;
  if (A && s.tick >= A.until) {
    log(s, `No long ships have come for two summers now. The raids of the ${A.name} seem to be over: ${A.raids} raids in ${Math.round((s.tick - A.at) / YEAR)} years.`, 'war');
    histMark(s, 'war', `The raids of the ${A.name} ended`);
    s.seaAge = A = null;
    s.seaCalm = s.tick + YEAR * 30;
  }
  if (!A && seasonOf(s) === 0 && s.seaCheck !== yr) {
    s.seaCheck = yr;
    const sailors = livingClans(s).filter((c) => c.techs.sailing);
    if (s.tick > (s.seaCalm || 0) && worldEra(s) >= 4 && sailors.length && rnd(s) < SEA_AGE_P && seaTargets(s).length >= 2) {
      // their arms and their arts are those of the best seafaring people they meet
      const model = sailors.sort((a, b) => arms(b) - arms(a))[0];
      A = s.seaAge = { id: (s.nextSeaAge = (s.nextSeaAge || 0) + 1), name: SEA_FOLK[(s.nextSeaAge - 1 + Math.floor(rnd(s) * SEA_FOLK.length)) % SEA_FOLK.length], at: s.tick, until: s.tick + Math.round(25 + rnd(s) * 35) * YEAR, techs: { ...model.techs }, raids: 0, settled: 0, year: -1 };
      log(s, `Ships with striped sails have been seen off the coast: the ${A.name}, raiders from lands over the sea. They come in summer, strike where the shore is rich and the walls are low, and are gone before help can come.`, 'war');
      histMark(s, 'war', `The raids of the ${A.name} began`);
    }
  }
  if (!A || seasonOf(s) !== 1 || A.year === yr) return;
  A.year = yr;
  const T = seaTargets(s);
  const n = Math.min(T.length, 1 + (rnd(s) < 0.5 ? 1 : 0) + (A.paid > s.tick - YEAR * 3 ? 1 : 0));
  for (let k = 0; k < n; k++) {
    const to = pickBy(s, T.filter((t) => !s.fleets.some((f) => f.to === t.id)), (t) => seaRich(s, t) * (walled(t) ? 0.3 : 1) * (t.castle ? 0.5 : 1) * (t.seaWatch ? 0.5 : 1) * (t.seaAt > s.tick - YEAR * 1.5 ? 0.5 : 1));
    if (to) launchFleet(s, A, to);
  }
}
const seaArms = (A) => arms({ techs: A.techs }) * 1.1; // seasoned fighters, every man armed
function launchFleet(s, A, to) {
  const land = landingFor(s, to);
  if (!land) return;
  const ships = 2 + Math.floor(rnd(s) * 4), men = ships * (8 + Math.floor(rnd(s) * 5));
  // the ships ride at anchor off the beach, bows to the shore
  const sea = seaMask(s), spots = [];
  for (let r = 1; r <= 4 && spots.length < ships; r++)
    for (let dy = -r; dy <= r && spots.length < ships; dy++)
      for (let dx = -r; dx <= r && spots.length < ships; dx++) {
        const x = land.x + dx, y = land.y + dy;
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || !inMap(x, y) || !sea[idx(x, y)] || spots.some(([a, b]) => Math.hypot(a - x - 0.5, b - y - 0.5) < 1.6)) continue;
        spots.push([x + 0.5, y + 0.5, +Math.atan2(land.y - y, land.x - x).toFixed(2)]);
      }
  const f = { id: (s.nextFleet = (s.nextFleet || 0) + 1), age: A.id, to: to.id, x: land.x + 0.5, y: land.y + 0.5, ships: spots, men, at: s.tick, stage: 'landed', t: s.tick + 60 };
  const cb = clanOfSt(s, to), seat = seatOf(s, cb);
  // a rich realm that cannot hope to beat them pays them to go away
  if (isState(cb) && seat && rnd(s) < 0.5 && men * seaArms(A) > 1.5 * Math.max(1, fighters(s, to).length) * arms(cb) * (1 + wallNowOf(to) * 0.9)) {
    const silver = Math.round((seat.chest || 0) * 0.4), grain = Math.round(Math.min(to.food * 0.2, men * 10));
    if (silver + grain >= men * 3) {
      seat.chest -= silver;
      to.food -= grain;
      A.paid = s.tick;
      f.stage = 'leaving';
      f.t = s.tick + 80;
      f.paid = true;
      s.fleets.push(f);
      const ru = rulerOf(s, cb);
      log(s, `${ships} long ships of the ${A.name} were seen off ${to.name}. ${ru ? `${titleOf(s, cb, ru)} ${ru.name} of the ${cb.name}` : `The ${cb.name}`} paid them ${silver ? `${silver} in silver and ` : ''}${grain} in grain to sail away. They will be back.`, 'war');
      return;
    }
  }
  s.fleets.push(f);
  A.raids++;
  log(s, `Long ships! ${ships} ships of the ${A.name} ran up on the beach near ${to.name}, and ${men} men leapt out with axes and shields.`, 'war');
}
function seaTick(s) {
  if (!s.fleets || !s.fleets.length) return;
  for (const f of s.fleets) {
    if (s.tick < f.t) continue;
    const to = s.settlements[f.to - 1];
    if (f.stage === 'landed') {
      if (!to || !to.pop) {
        f.stage = 'leaving';
        f.t = s.tick + 40;
        continue;
      }
      // they march on the place, and its men run out to meet them
      const k = 0.55;
      f.battle = { x: +(f.x + (to.x - f.x) * k).toFixed(1), y: +(f.y + (to.y - f.y) * k).toFixed(1), until: s.tick + 36 };
      f.stage = 'fight';
      f.t = f.battle.until;
      for (const p of fighters(s, to)) {
        if (Math.hypot(p.x - to.x, p.y - to.y) > (to.seaWatch ? 35 : 25) || (p.task && p.task.type === 'defend')) continue;
        cancel(p);
        p.carry = null;
        p.task = { type: 'defend', sea: f.id, tx: f.battle.x + (rnd(s) - 0.5) * 2.5, ty: f.battle.y + (rnd(s) - 0.5) * 2.5 };
        p.path = null;
      }
    } else if (f.stage === 'fight') {
      seaResolve(s, f, to);
      f.stage = 'leaving';
      f.t = s.tick + 80;
    } else if (f.stage === 'leaving') {
      const A = s.seaAge && s.seaAge.id === f.age ? s.seaAge : null;
      if (A && f.won && !f.paid && A.settled < 2 && s.tick - A.at > YEAR * 8 && rnd(s) < 0.15 && seaSettle(s, A, f, to)) f.stage = 'gone';
      else f.stage = 'gone';
    }
  }
  s.fleets = s.fleets.filter((f) => f.stage !== 'gone');
}
const SEA_WATCH_DEAD = +(process.env.SEA_WATCH_DEAD || 0.6), SEA_STATE_DEAD = +(process.env.SEA_STATE_DEAD || 0.8), SEA_LAW_DEAD = +(process.env.SEA_LAW_DEAD || 0.65);
function seaResolve(s, f, to) {
  const A = s.seaAge && s.seaAge.id === f.age ? s.seaAge : { name: 'raiders from the sea', techs: { iron: true } };
  if (!to || !to.pop) return;
  const cb = clanOfSt(s, to), def = fighters(s, to);
  const sa = f.men * seaArms(A) * (to.seaWatch ? 0.75 : 1);
  const sd = Math.max(0.5, def.length) * arms(cb) * armedMul(s, cb, def) * 1.2 * (1 + wallNowOf(to) * 0.9) * holdOf(s, to, cb);
  const won = rnd(s) < sa / (sa + sd);
  f.won = won;
  // Where a watch is kept, the beacons give warning: the women, the children and the old run inland
  // with what they can carry, and when the line on the beach breaks its men scatter after them rather
  // than die where they stand. In a realm with a ruler the country is called out too, and more surely
  // under written law; the raiders who win take what they came for (silver, grain, slaves) and do not
  // stay to hunt down the men.
  const killed = (won ? 0.15 : 0.05) * (to.seaWatch ? SEA_WATCH_DEAD : 1) * (!isState(cb) ? 1 : cb.techs.law ? SEA_LAW_DEAD : SEA_STATE_DEAD);
  const dead = def.filter(() => rnd(s) < killed);
  armsLost(s, dead, cb, null);
  for (const p of dead) die(s, p, `defending ${to.name} from the raiders from the sea`);
  const lostA = Math.round(f.men * (won ? 0.04 : 0.15) * (0.5 + rnd(s)));
  f.men = Math.max(1, f.men - lostA);
  to.raided = s.tick;
  to.seaAt = s.tick;
  to.seaRaids = (to.seaRaids || 0) + 1;
  if (!won) {
    creditFight(s, def, 3, 'defender', to.name);
    log(s, `The men of ${to.name} drove the ${A.name} back to their ships.${lostA ? ` ${lostA} of the raiders died on the beach.` : ''}${dead.length ? ` ${dead.length} of the defenders fell.` : ''}`, 'war');
  } else {
    const food = Math.min(to.food * 0.35, f.men * 15), silver = Math.round((to.chest || 0) * 0.5);
    to.food -= food;
    to.chest = (to.chest || 0) - silver;
    for (const g of ['tools', 'clothes', 'pots']) to[g] = (to[g] || 0) * 0.7;
    // the temples and monasteries: gold on the altars, and nobody to guard them
    const holy = s.buildings.find((b) => b.built && b.settle === to.id && (b.type === 'monastery' || b.type === 'cathedral' || b.type === 'tomb' || b.type === 'temple'));
    if (holy) for (const h of s.holy || []) if (h.st === to.id) h.fame *= 0.75;
    // young women and children, to be sold over the sea
    const pool = s.people.filter((p) => p.settle === to.id && !p.unfree && (() => {
      const a = ageYears(s, p);
      return p.sex === 'f' ? a >= 8 && a < 30 : a >= 8 && a < 15;
    })()).sort(() => rnd(s) - 0.5);
    const took = pool.slice(0, Math.min(pool.length, 1 + Math.floor(rnd(s) * Math.min(5, f.men / 8))));
    for (const p of took) die(s, p, 'was carried off over the sea as a slave', true);
    const burnt = rnd(s) < 0.75 ? burnSome(s, to, f.battle.x, f.battle.y, 1 + Math.floor(rnd(s) * 3)) : 0;
    const what = { temple: 'the temple', monastery: 'the monastery', cathedral: 'the cathedral', tomb: 'the holy tomb' };
    log(s, `The ${A.name} beat the men of ${to.name}${dead.length ? `, killing ${dead.length}` : ''}. They carried off grain${silver >= 1 ? ' and silver' : ''}${holy ? `, stripped ${what[holy.type]} of its gold` : ''}${took.length ? `, and took ${took.length} of its young people to sell as slaves over the sea` : ''}.${burnt ? ` ${burnt === 1 ? 'A home was' : `${burnt} homes were`} set alight.` : ''}`, 'war');
    if (isMine(cb) && took.length) histCount(s, 'war');
  }
  if (to.seaRaids >= 2 && !to.seaWatch && to.pop) {
    to.seaWatch = true;
    log(s, `${to.name} has set a watch on the headlands. When sails are seen, beacons will be lit and every man will run to the shore.`, 'war');
  }
}
// a crew that wintered over: they haul up the ships, send for their families and stay
function seaSettle(s, A, f, to) {
  const c = newClan(s, null);
  c.stranger = true;
  c.seaFolk = A.id;
  c.name = A.name;
  c.folk = c.id;
  Object.assign(c.techs, A.techs);
  const st = foundSettlement(s, f.x, f.y, c.id, null);
  const n = Math.min(14, Math.max(4, Math.round(f.men / 2)));
  for (let k = 0; k < n; k++) {
    const man = addPerson(s, 'm', s.tick - (18 + Math.floor(rnd(s) * 22)) * YEAR, null, null, st.id), wife = addPerson(s, 'f', s.tick - (16 + Math.floor(rnd(s) * 20)) * YEAR, null, null, st.id);
    man.partner = wife.id;
    wife.partner = man.id;
    man.folk = wife.folk = c.id;
    man.gen = wife.gen = 1;
    for (let j = Math.floor(rnd(s) * 3); j > 0; j--) {
      const ch = addPerson(s, rnd(s) < 0.5 ? 'f' : 'm', s.tick - (1 + Math.floor(rnd(s) * 12)) * YEAR, wife, man, st.id);
      ch.folk = c.id;
      ch.gen = 1;
      wife.children++;
      man.children++;
    }
  }
  st.pop = s.people.filter((p) => p.settle === st.id).length;
  st.food = st.pop * 10;
  st.wood = 30;
  const cb = to && to.pop ? clanOfSt(s, to) : null;
  if (cb) s.rel[relKey(c, cb)] = { t: 0.7, truce: 0, raids: 0, taken: 0 };
  A.settled++;
  log(s, `The ${A.name} did not sail home this autumn. They hauled their ships up on the beach near ${to ? to.name : 'the shore'}, threw up a stockade, and sent over the sea for their wives and children. They mean to stay.`, 'found');
  histMark(s, 'found', `The ${A.name} settled at ${st.name}`);
  return true;
}
// ---- climate ----
// Besides the luck of each year's weather, the climate itself shifts for decades at a time: dry spells
// when the rains fail year after year, cold spells of short summers and long winters, wet years when
// the rivers run high, and now and then a mountain far away throws ash into the sky and the sun is
// dim for a few years. A spell changes every harvest for as long as it lasts.
const CLIMATE = {
  dry: { yield: 0.78, drought: 2.2, years: [15, 40], start: 'The rains have failed again. The old people say the land is drying, as it did in their grandparents\' day.', end: 'The rains have come back. The long dry years are over.' },
  cold: { yield: 0.82, harsh: 2, years: [20, 50], start: 'The summers are short and the winters long. The world has grown colder.', end: 'The cold years are passing, and the summers are long again.' },
  ash: { yield: 0.6, harsh: 2.5, years: [2, 4], start: 'The sun is dim and red, and there was frost at midsummer. Ash from some far mountain fills the sky.', end: 'The sky is clear again after the years of the dim sun.' },
  wet: { yield: 1.04, flood: 2.2, blight: 1.6, years: [8, 20], start: 'Year after year of heavy rain. The rivers run high and the grain rots in wet fields.', end: 'The wet years are over.' },
};
const climateFx = (s, k) => (s.climate && CLIMATE[s.climate.kind] && CLIMATE[s.climate.kind][k]) || 1;
function climateYear(s) {
  if (s.climate && s.tick >= s.climate.until) {
    log(s, CLIMATE[s.climate.kind].end, 'weather');
    histMark(s, 'land', CLIMATE[s.climate.kind].end.split('.')[0]);
    s.climate = null;
    s.climateCalm = s.tick + YEAR * 8;
  }
  if (s.climate || s.tick < (s.climateCalm || 0) || !s.clans.some((c) => c.techs.farming) || rnd(s) > 0.025) return;
  const r = rnd(s), kind = r < 0.42 ? 'dry' : r < 0.75 ? 'cold' : r < 0.85 ? 'ash' : 'wet', [lo, hi] = CLIMATE[kind].years;
  s.climate = { kind, at: s.tick, until: s.tick + Math.round(lo + rnd(s) * (hi - lo)) * YEAR };
  log(s, CLIMATE[kind].start, 'weather');
  histMark(s, 'land', { dry: 'A long dry spell began', cold: 'The climate turned cold', ash: 'Years of the dim sun', wet: 'The wet years began' }[kind]);
}
// ---- local disasters ----
// Some blows fall on one stretch of country only. In a summer drought a swarm of locusts can come
// down and strip the fields of a whole district; dry woods catch fire and burn for days, taking the
// homes at their edge; along the shores of the sea and the great lakes an autumn storm drives the
// water over the land; and where the ground is uneasy, the earth shakes and brings down heavy houses
// of mud brick and stone (huts of hide and timber mostly stand), and the town walls with them.
const QUAKE_R = 18, STORM_R = 14;
// where the ground is uneasy: a few broad belts of the map, fixed for each world
const quakeW = new WeakMap();
function shaky(s, x, y) {
  let q = quakeW.get(s);
  if (!q) quakeW.set(s, (q = new Map()));
  const k = (Math.floor(y) >> 3) * 64 + (Math.floor(x) >> 3);
  if (!q.has(k)) q.set(k, Math.max(0, (fbm(x * 0.025, y * 0.025, s.seed + 131) - 0.58) * 6));
  return q.get(k);
}
// a place on the shore of open water: the sea at the map's edge, or a great lake
const coastW = new WeakMap();
function coastOf(s, st) {
  let c = coastW.get(s);
  if (!c) coastW.set(s, (c = new Map()));
  const k = st.id + ':' + Math.round(st.x) + ',' + Math.round(st.y);
  if (c.has(k)) return c.get(k);
  let water = 0, all = 0;
  for (let dy = -7; dy <= 7; dy++)
    for (let dx = -7; dx <= 7; dx++) {
      const x = Math.round(st.x) + dx, y = Math.round(st.y) + dy;
      if (!inMap(x, y) || dx * dx + dy * dy > 49) continue;
      all++;
      if (s.tiles[idx(x, y)] === T.WATER) water++;
    }
  const edge = Math.min(st.x, st.y, W - 1 - st.x, H - 1 - st.y);
  const v = water >= all * 0.35 ? (edge < 22 ? 'sea' : 'lake') : '';
  c.set(k, v);
  return v;
}
const settledLive = (s) => s.settlements.filter((t) => t.pop && !t.nomad);
function pickBy(s, list, w) {
  const ws = list.map(w), tot = ws.reduce((a, b) => a + b, 0);
  if (!(tot > 0)) return null;
  let r = rnd(s) * tot;
  for (let k = 0; k < list.length; k++) if ((r -= ws[k]) <= 0) return list[k];
  return list[list.length - 1];
}
function disasterDay(s) {
  const se = seasonOf(s), yr = Math.floor(s.tick / YEAR);
  const live = settledLive(s);
  if (!live.length) return;
  const dry = (s.climate && s.climate.kind === 'dry' ? 2.5 : 1) * (weatherNow(s) === 'drought' ? 2 : 1);
  // locusts: high summer, mostly in dry years
  if (se === 1 && s.locustYear !== yr && s.clans.some((c) => c.techs.farming) && rnd(s) < 0.06 * dry) {
    const at = pickBy(s, live.filter((t) => (t.fields || 0) >= 4), (t) => t.fields);
    if (at) {
      s.locustYear = yr;
      locusts(s, at);
    }
  }
  // wildfire: in a drought the woods burn
  if (se === 1 && rnd(s) < (weatherNow(s) === 'drought' ? 0.35 : 0.05) * (s.climate && s.climate.kind === 'dry' ? 2 : 1)) {
    const at = live[Math.floor(rnd(s) * live.length)];
    wildfire(s, at);
  }
  // storms off the water in autumn and winter
  if ((se === 2 || se === 3) && rnd(s) < 0.05 * climateFx(s, 'flood')) {
    const at = pickBy(s, live.filter((t) => coastOf(s, t)), (t) => 1 + t.pop / 20);
    if (at) storm(s, at);
  }
  // the earth shakes
  if (s.quakeYear !== yr && rnd(s) < 0.01 * Math.min(1, Math.max(0, ...live.map((t) => shaky(s, t.x, t.y))))) {
    const at = pickBy(s, live, (t) => shaky(s, t.x, t.y));
    if (at) {
      s.quakeYear = yr;
      quake(s, at);
    }
  }
}
function locusts(s, at) {
  const R = 22 + rnd(s) * 10, own = landOwner(s);
  const hit = new Map();
  for (let y = Math.max(0, Math.floor(at.y - R)); y <= Math.min(H - 1, Math.ceil(at.y + R)); y++)
    for (let x = Math.max(0, Math.floor(at.x - R)); x <= Math.min(W - 1, Math.ceil(at.x + R)); x++) {
      if (Math.hypot(x - at.x, y - at.y) > R) continue;
      const i = idx(x, y), t = s.tiles[i];
      if (t === T.FIELD && s.res[i] > 1) {
        s.res[i] = 1; // eaten to the ground: sown again, if there is summer enough left
        s.dirty.push(i);
        if (own[i]) hit.set(own[i], (hit.get(own[i]) || 0) + 1);
      } else if (t === T.BUSH && s.res[i] > 0) {
        s.res[i] = 0;
        s.dirty.push(i);
      }
    }
  const places = [...hit.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).map(([id]) => s.settlements[id - 1]).filter((t) => t && t.pop);
  if (!places.length) return;
  for (const t of places) t.locusts = s.tick;
  const names = places.length <= 3 ? andList(places.map((t) => t.name)) : `${places.slice(0, 2).map((t) => t.name).join(', ')} and ${places.length - 2} other places`;
  log(s, `Locusts. A dark cloud of them came down on the fields of ${names} and ate every green thing. What can still be sown is sown again, but the harvest there is mostly lost.`, 'hurt');
  histMark(s, 'land', `Locusts at ${places[0].name}`);
}
function treesAround(s, x, y, r) {
  let n = 0;
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (inMap(x + dx, y + dy) && s.tiles[idx(x + dx, y + dy)] === T.TREE) n++;
  return n;
}
function wildfire(s, at) {
  const tree = nearestTile(s, at.x, at.y, (i, x, y) => s.tiles[i] === T.TREE && Math.hypot(x - at.x, y - at.y) > 4 && treesAround(s, x, y, 2) >= 20, 30); // deep in the woods, not a lone tree
  if (!tree) return;
  const drought = wxFor(s, clanOfSt(s, at)) === 'drought';
  const catchP = drought ? 0.6 : 0.5, MAX = drought ? 160 : 70;
  const q = [tree.i], seen = new Set(q), burned = [];
  while (q.length && burned.length < MAX) {
    const i = q.shift();
    burned.push(i);
    const x = i % W, y = (i / W) | 0;
    for (const [a, b] of NB4) {
      const j = idx(x + a, y + b);
      if (!inMap(x + a, y + b) || seen.has(j)) continue;
      const t = s.tiles[j];
      // each burning neighbour is another chance for the fire to jump
      if ((t === T.TREE || t === T.BUSH) && rnd(s) < catchP) {
        seen.add(j);
        q.push(j);
      }
    }
  }
  if (burned.length < 12) return; // it burned itself out
  scatterWild(s, tree, 30);
  const edge = new Set();
  const scars = (s.burnScars = s.burnScars || []);
  for (const i of burned) {
    setTile(s, i, T.GRASS, 0);
    edge.add(i);
    scars.push([i, s.tick]);
  }
  // homes at the edge of the burning woods (stone ones do not catch)
  const homes = s.buildings.filter((b) => b.built && !b.fire && b.style !== 'stone' && NB4.concat([[0, 0], [1, 1], [-1, -1], [1, -1], [-1, 1]]).some(([a, c]) => edge.has(idx(b.x + a, b.y + c))));
  for (const b of homes.slice(0, 6)) b.fire = s.tick + Math.floor(DAY * 0.2);
  const lost = Math.min(6, homes.length);
  const big = burned.length >= 100 ? 'a great stretch of the woods' : burned.length >= 40 ? 'the woods' : 'a stand of trees';
  at.wildfire = s.tick;
  log(s, `Wildfire. ${drought ? `In the drought ${big}` : cap1(big)} near ${at.name} caught fire and burned for days${lost ? `, and ${lost === 1 ? 'a home' : `${lost} homes`} at the edge of the trees burned with them` : ''}.`, 'hurt');
  if (burned.length >= 60) histMark(s, 'land', `Wildfire near ${at.name}`);
}
// ---- the woods come back ----
// Woods are a crop that grows back, slowly. A tree cut part way regrows its wood over a few years. A
// felled tree's stump sprouts again unless the ground is ploughed, built on, trodden or grazed. Out
// beyond the land any living place works, the woods creep back where they once stood: the grass at
// their edge turns to scrub and the scrub to young trees, and seeds blown further start thickets in
// the open, so the fields of a dead town are woods again within a lifetime or two. Land that was
// open grass before anyone came (the plains and the steppe) stays grass. Burned woods come back too.
const WOOD_REGROW = 1 / 16; // a day's chance that a cut-back tree grows one more load (about one every four years)
const STUMP_SPROUT = YEAR * 3; // a stump left alone this long is a young tree
const FIELD_WILD = YEAR * 2; // fields nobody holds go to grass after this long
function wildDay(s) {
  const own = landOwner(s), wild = wildWoods(s), wear = wearOf(s);
  const built = new Set();
  for (const b of s.buildings) built.add(b.y * W + b.x);
  const live = s.settlements.filter((t) => t.pop && !t.nomad);
  const graze = [];
  for (const t of live) if (t.herd && t.pasture) graze.push(t.pasture, ...(t.summer ? [t.summer] : []));
  // ground people use: built on, trodden, a road or street, the village green, grazed
  const used = (i, x, y) => built.has(i) || wear[i] > WEAR_SEEN || onRoad(s, x, y) || inTown(s, x, y)
    || graze.some((g) => Math.abs(g.x - x) <= 4 && Math.abs(g.y - y) <= 4)
    || (own[i] && Math.hypot(x + 0.5 - s.settlements[own[i] - 1].x, y + 0.5 - s.settlements[own[i] - 1].y) < 5);
  // stumps and burned ground
  const scars = s.burnScars;
  if (scars && scars.length) s.burnScars = scars.filter(([i, at, stump]) => {
    const age = s.tick - at, x = i % W, y = (i / W) | 0;
    if (s.tiles[i] !== T.GRASS && s.tiles[i] !== T.BUSH) return false; // ploughed, built on, or grown already
    if (stump) {
      if (age < STUMP_SPROUT || rnd(s) > 0.1) return age < YEAR * 12;
      if (!used(i, x, y)) setTile(s, i, T.TREE, 1);
      return false;
    }
    if (age > YEAR * 2 && s.tiles[i] === T.GRASS && rnd(s) < 0.15) setTile(s, i, T.BUSH, 1);
    if (age > YEAR * 4 && rnd(s) < 0.12) {
      if (!used(i, x, y)) setTile(s, i, T.TREE, 1);
      return false;
    }
    return age < YEAR * 15;
  });
  const idle = (s.fieldIdle = s.fieldIdle || {});
  const near = (x, y, kind) => {
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && inMap(x + dx, y + dy) && s.tiles[(y + dy) * W + x + dx] === kind) return true;
    return false;
  };
  for (let i = 0; i < W * H; i++) {
    const t = s.tiles[i];
    if (t === T.TREE) {
      if (s.res[i] < 3 && rnd(s) < WOOD_REGROW) {
        s.res[i]++;
        s.dirty.push(i);
      }
      continue;
    }
    if (t === T.FIELD) {
      // a field nobody has sown for a couple of years goes back to grass (and, out beyond the land
      // anyone works, on to scrub and woods)
      if (s.res[i] >= 1) {
        if (idle[i]) delete idle[i];
      } else if (!idle[i]) idle[i] = s.tick;
      else if (s.tick - idle[i] >= FIELD_WILD) {
        delete idle[i];
        setTile(s, i, T.GRASS, 0);
        const F = s.fieldOwner;
        if (F && F[i] != null) delete F[i];
        const x = i % W, y = (i / W) | 0;
        let st = own[i] ? s.settlements[own[i] - 1] : null, bd = 25;
        if (!st) for (const q of live) {
          const d = Math.hypot(q.x - x, q.y - y);
          if (d < bd) (bd = d), (st = q);
        }
        if (st) st.fields = Math.max(0, (st.fields || 0) - 1);
      }
      continue;
    }
    if (own[i] || (t !== T.GRASS && t !== T.BUSH)) continue; // within a living place's land, only stumps grow back
    const x = i % W, y = (i / W) | 0;
    if (wild[i]) {
      // where woods once stood: scrub at the edge and in the open, then trees
      const edge = near(x, y, T.TREE);
      const ch = t === T.GRASS ? (edge ? 0.04 : near(x, y, T.BUSH) ? 0.01 : 0.002) : edge ? 0.03 : 0.004;
      if (rnd(s) >= ch || used(i, x, y)) continue;
      if (t === T.GRASS) setTile(s, i, T.BUSH, 1);
      else setTile(s, i, T.TREE, 1);
    } else if (t === T.GRASS && rnd(s) < 0.0007) {
      // open country: now and then a thicket or a lone tree beside the ones already there
      if (used(i, x, y)) continue;
      if (near(x, y, T.TREE)) setTile(s, i, T.TREE, 1);
      else if (near(x, y, T.BUSH)) setTile(s, i, T.BUSH, 1);
    }
  }
}
function storm(s, at) {
  const kind = coastOf(s, at);
  const near = s.settlements.filter((t) => t.pop && !t.nomad && Math.hypot(t.x - at.x, t.y - at.y) <= STORM_R && coastOf(s, t));
  let homes = 0, drowned = 0, fields = 0;
  for (const b of s.buildings) {
    if (!b.built || !near.some((t) => t.id === b.settle) || !nearWater(s, b.x, b.y, 1) || rnd(s) > 0.5) continue;
    b.built = false;
    b.wood = 0;
    b.work = 0;
    b.fell = s.tick;
    homes++;
  }
  const own = landOwner(s), ids = new Set(near.map((t) => t.id));
  for (let i = 0; i < W * H; i++) {
    if (s.tiles[i] !== T.FIELD || !ids.has(own[i])) continue;
    const x = i % W, y = (i / W) | 0;
    if (!nearWater(s, x, y, 2)) continue;
    if (s.res[i] > 1) s.res[i] = 1;
    s.dirty.push(i);
    if (kind === 'sea') (saltOf(s)[i] = Math.min(100, (saltOf(s)[i] || 0) + 15));
    fields++;
  }
  for (const p of [...s.people]) {
    if (!ids.has(p.settle) || !p.task || p.task.type !== 'fish' || rnd(s) > (clanOfSt(s, s.settlements[p.settle - 1]).techs.compass ? 0.2 : 0.4)) continue;
    die(s, p, kind === 'sea' ? 'drowned in a storm at sea' : 'drowned in a storm on the lake');
    drowned++;
  }
  if (!homes && !fields && !drowned) return;
  at.storm = s.tick;
  const bits = [];
  if (homes) bits.push(`${homes === 1 ? 'a home' : `${homes} homes`} by the water ${homes === 1 ? 'was' : 'were'} wrecked`);
  if (fields) bits.push(`${fields === 1 ? 'a field' : `${fields} fields`} along the shore ${fields === 1 ? 'was' : 'were'} ${kind === 'sea' ? 'spoiled by salt water' : 'flooded'}`);
  if (drowned) bits.push(`${drowned} ${drowned === 1 ? 'fisher was' : 'fishers were'} lost`);
  log(s, `A great storm came in ${kind === 'sea' ? 'off the sea' : 'over the lake'} at ${at.name}. The waves broke over the shore: ${andList(bits)}.`, 'hurt');
  if (homes >= 3 || drowned >= 2) histMark(s, 'land', `Storm at ${at.name}`);
}
function quake(s, at) {
  const ex = at.x + (rnd(s) - 0.5) * 10, ey = at.y + (rnd(s) - 0.5) * 10, night = isNight(s);
  let fell = 0, dead = 0, big = [];
  const places = new Map();
  for (const b of s.buildings) {
    if (!b.built) continue;
    const d = Math.hypot(b.x - ex, b.y - ey);
    if (d > QUAKE_R) continue;
    const f = 1 - d / QUAKE_R, style = b.style || 'hide';
    const p = (style === 'stone' ? 0.42 : style === 'mud' ? 0.5 : 0.04) * f;
    if (rnd(s) > p) continue;
    b.built = false;
    b.wood = 0;
    b.work = 0;
    b.fell = s.tick;
    fell++;
    places.set(b.settle, (places.get(b.settle) || 0) + 1);
    if (b.type && b.type !== 'hut' && !big.includes(b.type)) big.push(b.type);
    // those inside are caught under it: most of all at night
    for (const q of [...s.people]) if (q.home === b.id && rnd(s) < (night ? 0.3 : 0.1) * (style === 'hide' ? 0.3 : 1)) {
      die(s, q, `was crushed when the earth shook at ${s.settlements[b.settle - 1].name}`);
      dead++;
    }
  }
  // the walls crack and come down in stretches
  let walls = 0;
  for (const t of s.settlements) {
    if (!t.pop || Math.hypot(t.x - ex, t.y - ey) > QUAKE_R) continue;
    const f = 1 - Math.hypot(t.x - ex, t.y - ey) / QUAKE_R;
    if (t.wallDone) {
      t.wallDone = Math.floor(t.wallDone * (1 - 0.6 * f));
      walls++;
    }
    if (t.oldWall) t.oldWall = +(t.oldWall * (1 - 0.6 * f)).toFixed(2);
    t.quake = s.tick;
  }
  if (!fell && !walls) {
    log(s, `The earth shook at ${at.name}. Pots fell and people ran out of their houses, but little was harmed.`, 'info');
    return;
  }
  const NAMES = { temple: 'the temple', hall: "the chief's hall", granary: 'the granary', shrine: 'the shrine', market: 'the market hall', school: 'the school', forge: 'the forge', kiln: 'the kiln', mill: 'the mill', well: 'the well', windmill: 'the windmill', monastery: 'the monastery', castle: 'the castle', guildhall: 'the guildhall', university: 'the university', cathedral: 'the cathedral' };
  const most = [...places.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => s.settlements[id - 1].name);
  const civics = big.map((k) => NAMES[k]).filter(Boolean).slice(0, 2);
  log(s, `The earth shook at ${at.name}${most.length > 1 ? ` and around it` : ''}. ${fell} building${fell > 1 ? 's' : ''} fell${civics.length ? `, ${andList(civics)} among them` : ''}${walls ? `, and the walls ${walls > 1 ? 'of ' + walls + ' places ' : ''}came down in places` : ''}${dead ? `. ${dead} ${dead === 1 ? 'person was' : 'people were'} killed under the ruins` : ''}.`, 'hurt');
  histMark(s, 'land', `Earthquake at ${at.name}`);
  if (at.pop) Culture.recall(s, clanOfSt(s, at), 'quake', { at: at.name, n: fell });
}

// ---- the fall of realms ----
// A great realm can fall apart when too much goes wrong at once: the harvests fail for years, people
// go hungry, the towns are angry, the army is beaten or the succession is fought over, and the realm
// is too big to hold. Its far towns go their own way under their own lords, the cities empty as people
// go back to the land, subject peoples stop paying, and small successors may lose the art of writing.
function collapseDay(s) {
  for (const c of livingClans(s)) {
    if (!c.techs.chiefdom || !c.ruler || s.tick < (c.collapsedAt || 0) + YEAR * 10) {
      c.stress = null;
      continue;
    }
    const mine = s.settlements.filter((t) => t.clan === c.id && t.pop && !t.nomad);
    const pop = mine.reduce((n, t) => n + t.pop, 0), seat = seatOf(s, c);
    if (mine.length < 5 || pop < 150 || !seat) {
      c.stress = null;
      continue;
    }
    const why = [];
    if (s.climate && s.climate.kind !== 'wet') why.push('climate');
    if (mine.filter((t) => t.hungry || t.food < t.pop * 3).length >= mine.length * 0.3) why.push('hunger');
    if (mine.reduce((n, t) => n + (t.unrest || 0) * t.pop, 0) / pop >= 40) why.push('unrest');
    if (c.beatenAt > s.tick - YEAR * 2 || c.refusedAt > s.tick - YEAR * 2) why.push('war');
    if (c.quarrelAt > s.tick - YEAR) why.push('succession');
    if (mine.length >= 6 && Math.max(...mine.map((t) => Math.hypot(t.x - seat.x, t.y - seat.y))) > 70) why.push('size');
    c.stress = why;
    if (why.length >= 3 && rnd(s) < 0.015 * (why.length - 2)) collapse(s, c, mine, seat, why);
  }
}
const andList = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const STRESS = { climate: 'failing harvests', hunger: 'hunger', unrest: 'angry towns', war: 'defeat in war', succession: 'a fight over the throne', size: 'its great size' };
function collapse(s, c, mine, seat, why) {
  const cores = [];
  for (const t of mine.filter((u) => u !== seat && u.pop >= 20).sort((a, b) => b.pop - a.pop)) {
    if (cores.length >= 4) break;
    if ([seat, ...cores].every((u) => Math.hypot(u.x - t.x, u.y - t.y) > 25)) cores.push(t);
  }
  if (!cores.length) return false;
  const heads = [seat, ...cores], clans = [c];
  for (const t of cores) {
    const n = newClan(s, c.id);
    n.god = c.god;
    clans.push(n);
  }
  for (const t of mine) {
    let k = 0;
    for (let i = 1; i < heads.length; i++) if (Math.hypot(heads[i].x - t.x, heads[i].y - t.y) < Math.hypot(heads[k].x - t.x, heads[k].y - t.y)) k = i;
    t.clan = clans[k].id;
    t.unrest = Math.max(0, (t.unrest || 0) - 30);
  }
  for (let i = 0; i < clans.length; i++) for (let j = i + 1; j < clans.length; j++) s.rel[relKey(clans[i], clans[j])] = { t: 0.5, truce: s.tick + DAY * 4, raids: 0, taken: 0 };
  // subject peoples stop paying
  for (const o of livingClans(s)) if (o.lord === c.id) {
    delete o.lord;
    o.refusedAt = s.tick;
  }
  // the cities empty: a fifth of their people go back to the villages
  let fled = 0;
  for (const t of mine) {
    if (t.pop < 50) continue;
    const to = s.settlements.filter((u) => u.clan === t.clan && u !== t && u.pop && u.pop < 40 && !u.nomad && Math.hypot(u.x - t.x, u.y - t.y) < 45);
    if (!to.length) continue;
    const go = s.people.filter((p) => p.settle === t.id && !p.unfree && rnd(s) < 0.2);
    for (const p of go) {
      const u = to[Math.floor(rnd(s) * to.length)];
      cancel(p);
      p.settle = u.id;
      p.home = null;
      p.job = null;
      p.task = { type: 'homeward', tx: u.x + (rnd(s) - 0.5) * 2, ty: u.y + (rnd(s) - 0.5) * 2 };
      p.path = null;
      fled++;
    }
  }
  // small successors may lose the art of writing, and all that rests on it
  const lost = [];
  for (const n of clans) {
    const pop = s.settlements.reduce((m, t) => m + (t.clan === n.id ? t.pop : 0), 0);
    if (pop >= 40 || !n.techs.writing || rnd(s) > 0.5) continue;
    const drop = new Set(['writing']);
    let grew = true;
    while (grew) {
      grew = false;
      for (const t of TECHS) if (!drop.has(t.id) && (t.req || []).some((r) => drop.has(r))) {
        drop.add(t.id);
        grew = true;
      }
    }
    for (const k of drop) delete n.techs[k];
    if (n.research && drop.has(n.research.id)) n.research = null;
    lost.push(n.name);
  }
  c.collapsedAt = s.tick;
  const names = clans.slice(1).map((n) => n.name);
  log(s, `The realm of the ${c.name}, worn down by ${andList(why.map((k) => STRESS[k]))}, fell apart. Its far towns went their own way: ${andList(cores.map((t, i) => `${t.name} as the ${names[i]}`))}.${fled ? ` ${fled} people left the cities for the villages.` : ''}${lost.length ? ` The ${lost.join(' and the ')} have forgotten how to write.` : ''}`, 'rule');
  histMark(s, 'rule', `The realm of the ${c.name} fell apart`);
  for (const x of clans) Culture.recall(s, x, 'broken');
  return true;
}

// ---- the steppe ----
// Where wide grasslands lie beyond the farmers' fields, herders live in tents and follow their herds
// with the seasons: milk, meat and hides, and horses to ride. They trade with the farmers and raid
// them, more when a dry year thins the grass, and they fight from horseback, so a small horde can beat
// a bigger army on foot. Now and then a horde falls on a farming realm that is weak and makes itself
// its master: the herders settle as its lords, few among many, and in time take up their subjects'
// tongue and gods, unless the subjects throw them out first.
const HORDE_ARMS = 1.45;
const settledNear = (s, x, y) => {
  let d = Infinity;
  for (const t of s.settlements) if (t.pop && !t.steppe) d = Math.min(d, Math.hypot(t.x - x, t.y - y));
  return d;
};
function grassAround(s, x, y, r) {
  let g = 0, n = 0;
  for (let dy = -r; dy <= r; dy += 2)
    for (let dx = -r; dx <= r; dx += 2) {
      const tx = Math.floor(x) + dx, ty = Math.floor(y) + dy;
      if (!inMap(tx, ty)) continue;
      n++;
      if (s.tiles[idx(tx, ty)] === T.GRASS) g++;
    }
  return n ? g / n : 0;
}
function steppeSite(s) {
  const homes = new Set(s.settlements.filter((t) => t.pop && !t.nomad && isState(clanOfSt(s, t))).map((t) => regionAt(s, t.x, t.y)));
  let best = null;
  for (let k = 0; k < 400; k++) {
    const x = Math.floor(rnd(s) * W), y = Math.floor(rnd(s) * H);
    if (s.tiles[idx(x, y)] !== T.GRASS || !homes.has(regionAt(s, x, y))) continue;
    const d = settledNear(s, x, y);
    if (d < 28 || d > 70) continue;
    const g = grassAround(s, x, y, 8);
    if (g < 0.55) continue;
    const sc = g - Math.abs(d - 40) / 100;
    if (!best || sc > best.sc) best = { x, y, sc };
  }
  return best;
}
const HORDE_TECHS = ['husbandry', 'wheel', 'chiefdom', 'barter', 'weaving', 'tally', 'calendar', 'medicine', 'midwifery'];
function spawnHorde(s) {
  const at = steppeSite(s);
  if (!at) return null;
  const c = newClan(s, null);
  c.steppe = true;
  c.stranger = true;
  c.folk = c.id;
  // everything hunters know, and the herder's arts
  for (const t of TECHS) if (t.era <= 1 && t.id !== 'canoes') c.techs[t.id] = true;
  for (const k of HORDE_TECHS) c.techs[k] = true;
  // and blades and arrowheads got in trade from the farmers
  const rich = livingClans(s).filter((o) => o !== c && isState(o)).sort((a, b) => arms(b) - arms(a))[0];
  if (rich) for (const k of ['copper', 'bronze', 'iron']) if (rich.techs[k]) c.techs[k] = true;
  const st = foundSettlement(s, at.x, at.y, c.id, null);
  st.nomad = true;
  st.steppe = true;
  st.lastMove = s.tick;
  const n = 11 + Math.floor(rnd(s) * 7);
  for (let k = 0; k < n; k++) {
    const man = addPerson(s, 'm', s.tick - (18 + Math.floor(rnd(s) * 26)) * YEAR, null, null, st.id), wife = addPerson(s, 'f', s.tick - (16 + Math.floor(rnd(s) * 24)) * YEAR, null, null, st.id);
    man.partner = wife.id;
    wife.partner = man.id;
    man.folk = wife.folk = c.id;
    const kids = Math.floor(rnd(s) * 3);
    for (let j = 0; j < kids; j++) {
      const ch = addPerson(s, rnd(s) < 0.5 ? 'f' : 'm', s.tick - (1 + Math.floor(rnd(s) * 12)) * YEAR, wife, man, st.id);
      ch.folk = c.id;
      ch.gen = 1;
      wife.children++;
      man.children++;
    }
    man.gen = wife.gen = 1;
  }
  st.pop = s.people.filter((p) => p.settle === st.id).length;
  st.food = st.pop * 8;
  s.steppeAt = s.tick;
  if (!s.peopled) s.joined = (s.joined || 0) + st.pop;
  const near = s.settlements.filter((t) => t.pop && !t.nomad).sort((a, b) => Math.hypot(a.x - st.x, a.y - st.y) - Math.hypot(b.x - st.x, b.y - st.y))[0];
  log(s, `Out of the grasslands came the ${c.name}: ${st.pop} herders who live in felt tents, follow their flocks and ride horses. They pitched their camp ${near ? `a few days' ride from ${near.name}` : 'on the open plain'}.`, 'found');
  histMark(s, 'found', `The ${c.name} came out of the steppe`);
  return c;
}
function moveHorde(s, st) {
  if ((s.tick - (st.lastMove || 0)) / DAY < 3) return;
  const here = regionAt(s, st.x, st.y);
  let best = null;
  for (let k = 0; k < 30; k++) {
    const a = rnd(s) * Math.PI * 2, r = 8 + rnd(s) * 14;
    const x = Math.floor(st.x + Math.cos(a) * r), y = Math.floor(st.y + Math.sin(a) * r);
    if (!inMap(x, y) || s.tiles[idx(x, y)] !== T.GRASS || regions(s)[idx(x, y)] !== here) continue;
    const d = settledNear(s, x, y);
    // good grass, out of the farmers' fields but within a raid of them
    const sc = grassAround(s, x, y, 6) * (d < 16 ? 0.2 : d > 60 ? 0.6 : 1) * ((st.trail || []).slice(-2).some((t) => Math.hypot(t.x - x, t.y - y) < 6) ? 0.5 : 1);
    if (!best || sc > best.sc) best = { x, y, sc };
  }
  if (!best) return;
  st.trail = st.trail || [];
  st.trail.push({ x: st.x, y: st.y });
  if (st.trail.length > 12) st.trail.shift();
  st.x = best.x + 0.5;
  st.y = best.y + 0.5;
  st.lastMove = s.tick;
}
function steppeDay(s) {
  const live = livingClans(s);
  if (live.filter((c) => c.steppe).length < 2 && live.some((c) => isState(c)) && s.tick > (s.steppeAt || 0) + YEAR * 12 && rnd(s) < 0.006) spawnHorde(s);
  for (const st of s.settlements) {
    if (!st.steppe || !st.pop) continue;
    // the herds feed the camp: well in spring and summer, thinly in winter, and the grass decides how many
    const cap = grassAround(s, st.x, st.y, 12) * 160;
    const per = [4, 4, 3.4, 2.4][seasonOf(s)] * climateFx(s, 'yield');
    st.food += st.pop * per * Math.min(1, cap / st.pop) * (st.herdLoss || st.herdIll ? herdNow(s, st) : 1); // a camp whose herds died goes hungry
    st.grass = Math.round(cap);
  }
  // a ruling horde few among many takes up its subjects' tongue and gods, in time
  for (const c of live) {
    if (!c.ruledSince || s.tick - c.ruledSince < YEAR * 15) continue;
    const mix = {};
    let n = 0;
    for (const t of s.settlements) if (t.clan === c.id && t.folkMix) for (const f in t.folkMix) {
      mix[f] = (mix[f] || 0) + t.folkMix[f];
      n += t.folkMix[f];
    }
    const main = +Object.keys(mix).sort((a, b) => mix[b] - mix[a])[0];
    if (!n || !main || main === folkOfClan(c) || (mix[folkOfClan(c)] || 0) / n >= 0.2) continue;
    const was = folkOfClan(c);
    c.folk = main;
    delete c.ruledSince;
    log(s, `The ${c.name}, who came as conquerors, have taken up the tongue and gods of the ${folkName(s, main)} they rule. Few now remember that their forefathers rode out of the grasslands.`, 'rule');
    histMark(s, 'rule', `The ${c.name} took up the ways of the ${folkName(s, main)}`);
    void was;
  }
}
// farmers who beat a horde take its herds and drive it deeper into the grasslands
function hordeBeaten(s, to, from, ca, cb, rel) {
  const food = Math.min(to.food * 0.5, 300);
  to.food -= food;
  from.food += food;
  if (!from.steppe && !from.nomad) driveOff({ beasts: { ...(to.beasts || {}) } }, from, 0.6, 25);
  from.horses = (from.horses || 0) + 4;
  rel.t = 0.3;
  rel.truce = s.tick + DAY * 6;
  const d = settledNear(s, to.x, to.y);
  for (let k = 0; k < 30; k++) {
    const a = rnd(s) * Math.PI * 2, r = 12 + rnd(s) * 14, x = Math.floor(to.x + Math.cos(a) * r), y = Math.floor(to.y + Math.sin(a) * r);
    if (!inMap(x, y) || s.tiles[idx(x, y)] !== T.GRASS || regionAt(s, x, y) !== regionAt(s, to.x, to.y) || settledNear(s, x, y) <= d) continue;
    to.x = x + 0.5;
    to.y = y + 0.5;
    to.lastMove = s.tick;
    break;
  }
  log(s, `The ${ca.name} fell on the camp of the ${cb.name} and drove off their herds. The herders struck their tents and fled deeper into the grasslands.`, 'war');
  histMark(s, 'war', `The ${ca.name} drove off the ${cb.name}`);
}
// a horde makes itself master of a farming realm
function steppeConquer(s, h, band, cb, to) {
  const khan = rulerOf(s, h);
  refugeesFlee(s, to, 'horde', 0.2, h, cb); // many do not wait for the horsemen
  for (const t of s.settlements) if (t.clan === cb.id) t.clan = h.id;
  for (const p of s.people) if (p.settle === band.id) {
    cancel(p);
    p.settle = to.id;
    p.home = null;
    p.task = { type: 'homeward', tx: to.x + (rnd(s) - 0.5) * 3, ty: to.y + (rnd(s) - 0.5) * 3 };
    p.path = null;
  }
  band.steppe = false;
  h.steppe = false;
  h.ruledSince = s.tick;
  for (const k in cb.techs) h.techs[k] = true;
  for (const o of livingClans(s)) if (o.lord === cb.id) o.lord = h.id;
  if (cb.lord) h.lord = cb.lord;
  cb.ruler = null;
  to.conquered = { by: h.id, at: s.tick };
  log(s, `The horsemen of the ${h.name} swept into ${to.name}. ${khan ? `Their chief ${khan.name}` : 'Their chief'} made ${khan && khan.sex === 'f' ? 'herself' : 'himself'} master of the realm of the ${cb.name}, and the herders now rule the farmers.`, 'war');
  histMark(s, 'war', `The ${h.name} conquered the ${cb.name}`);
}

// ---- alliances and royal marriages ----
// Ruling houses marry their sons and daughters into each other's, and a marriage binds the two peoples
// as allies while the couple lives. Peoples with a common enemy swear to stand together, and when one
// people grows strong enough to swallow its neighbours, the rest band together against it. Allies do
// not raid each other, and they send men to help defend each other's towns. When a ruler dies with no
// heir at home, a son or grandson through a daughter married abroad may inherit: if he already rules
// a people of his own, the two are joined under one crown.
const isAlly = (s, a, b) => !!(a && b && a !== b && s.rel && s.rel[relKey(a, b)] && s.rel[relKey(a, b)].ally);
const alliesOf = (s, c) => livingClans(s).filter((o) => isAlly(s, c, o));
function makeAlly(s, a, b, why) {
  const k = relKey(a, b), rel = (s.rel[k] = s.rel[k] || { t: 0, truce: 0, raids: 0, taken: 0 });
  if (rel.ally) return false;
  rel.ally = s.tick;
  rel.why = why;
  rel.t = Math.min(rel.t, 0.2);
  histMark(s, 'rule', `The ${a.name} and the ${b.name} became allies`);
  return true;
}
// the ruler's blood: children and grandchildren, brothers and sisters and their children
const houseOf = (s, c) => {
  const r = rulerOf(s, c);
  if (!r) return [];
  const near = new Set([r.id]);
  for (const p of s.people) if (p.father === r.id || p.mother === r.id || (r.mother && p.mother === r.mother && p !== r)) near.add(p.id);
  return s.people.filter((p) => near.has(p.id) || near.has(p.mother) || near.has(p.father));
};
// ---- who hears what ----
// A people knows of another only through real ties: lands within a few days' walk, trade, a marriage
// or an alliance, a quarrel, a common faith or tongue, an overlord. Traders and allies pass on what
// they know of peoples further off. Unheard of for HEARD_YEARS, a people is forgotten. Pacts, leagues,
// royal matches and shut gates only reckon with peoples they have heard of.
const HEARD_YEARS = 12, HEARD_WALK = 60, HEARD_HOP = 4;
const heard = (s, a, b) => a === b || (!!a.heard && a.heard[b.id] > s.tick - YEAR * HEARD_YEARS);
function heardDay(s, live) {
  const near = (a, b, d) => {
    const pair = closestPair(s, a, b);
    return pair && pair.d < d;
  };
  const talk = new Map(live.map((c) => [c.id, []])); // who passes news to whom
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j], rel = s.rel[relKey(a, b)] || {};
      const trade = (a.partnersToday || []).includes(b.name) || (a.econ && a.econ.partners.includes(b.name)) || (b.econ && b.econ.partners.includes(a.name));
      const tie = trade || rel.ally || rel.wed || rel.t >= 0.3 || a.lord === b.id || b.lord === a.id || (a.folk && a.folk === b.folk) || (a.faith && a.faith === b.faith && near(a, b, HEARD_WALK * 2)) || near(a, b, HEARD_WALK);
      if (!tie) continue;
      a.heard = a.heard || {};
      b.heard = b.heard || {};
      a.heard[b.id] = b.heard[a.id] = s.tick;
      if (trade || rel.ally || a.lord === b.id || b.lord === a.id) {
        talk.get(a.id).push(b);
        talk.get(b.id).push(a);
      }
    }
  // news of far peoples comes with the traders and the envoys (one telling a day)
  let told = 0;
  for (const c of live)
    for (const o of talk.get(c.id))
      for (const id in o.heard || {}) {
        const far = s.clans[id - 1];
        const news = o.heard[id] - YEAR * HEARD_HOP; // word grows stale with each telling, and dies out after a few
        if (!far || far === c || far.rebelOf || c.rebelOf || !live.includes(far) || !(news > s.tick - YEAR * HEARD_YEARS) || (c.heard[id] || 0) >= news) continue;
        const fresh = !heard(s, c, far);
        c.heard[id] = news;
        if (fresh && !told && c.techs.chiefdom && far.techs.chiefdom && !(c.heardOnce = c.heardOnce || {})[id]) {
          c.heardOnce[id] = 1;
          told++;
          log(s, `${trade2(o)} the ${o.name} told the ${c.name} of the ${far.name}, a people far off whom they had never heard of.`, 'rule');
        }
      }
}
const trade2 = (o) => (o.techs.writing ? 'Envoys and letters from' : 'Traders from');
function diplomacyDay(s) {
  s.rel = s.rel || {};
  const live = livingClans(s);
  heardDay(s, live);
  // a people long parted from its kin grows its own tongue and ways
  for (const c of live) {
    if (!c.folk || c.folk === c.id || s.tick - (c.founded || 0) < YEAR * 40) continue;
    const old = c.folk;
    c.folk = c.id;
    for (const p of s.people) if (p.folk === old && inClan(s, c, p)) p.folk = c.id;
    log(s, `After forty years apart, the ${c.name} speak their own tongue now, grown apart from that of the ${folkName(s, old)}.`, 'rule');
  }
  // old wrongs fade, slowly: a grudge halves in about fourteen years
  for (const k in s.rel) {
    const g = s.rel[k].gr;
    if (!g) continue;
    for (const id in g) if ((g[id] *= 0.988) < 0.02) delete g[id];
  }
  const states = live.filter((c) => c.techs.chiefdom && rulerOf(s, c) && !c.rebelOf); // nobody marries into half a realm
  // alliances lapse: a marriage bond when both of the couple are dead, a sworn pact over the years
  for (const k in s.rel) {
    const rel = s.rel[k];
    if (!rel.ally) continue;
    const [ia, ib] = k.split('-').map(Number), a = s.clans[ia - 1], b = s.clans[ib - 1];
    if (!live.includes(a) || !live.includes(b)) {
      delete rel.ally;
      delete rel.wed;
      continue;
    }
    const wedAlive = rel.wed && rel.wed.some((id) => byId(s, id));
    if (rel.wed && !wedAlive) {
      delete rel.wed;
      rel.why = 'old';
    }
    // a pact holds while the common enemy is a threat, a league while the great power is great
    const still = rel.wed || (rel.why === 'pact' && live.some((c) => c !== a && c !== b && (s.rel[relKey(a, c)] || {}).t >= 0.5 && (s.rel[relKey(b, c)] || {}).t >= 0.5)) || (rel.why === 'league' && s.bigPower && live.some((c) => c.id === s.bigPower));
    if (!still && s.tick - rel.ally > YEAR * 4 && rnd(s) < 0.01) {
      delete rel.ally;
      log(s, `The alliance between the ${a.name} and the ${b.name} has lapsed.`, 'rule');
    }
  }
  if (states.length < 2) return;
  const popOf = new Map(live.map((c) => [c.id, 0]));
  for (const t of s.settlements) if (t.pop && popOf.has(t.clan)) popOf.set(t.clan, popOf.get(t.clan) + t.pop);
  const near = (a, b, d) => {
    const pair = closestPair(s, a, b);
    return pair && pair.d < d;
  };
  for (let i = 0; i < states.length; i++)
    for (let j = i + 1; j < states.length; j++) {
      const a = states[i], b = states[j], k = relKey(a, b);
      const rel = (s.rel[k] = s.rel[k] || { t: 0, truce: 0, raids: 0, taken: 0 });
      if (rel.wed || rel.t >= 0.5 || s.tick < (rel.wedAt || 0) + YEAR * 3 || a.lord === b.id || b.lord === a.id) continue;
      // a common enemy makes a match more likely
      const foe = live.some((c) => c !== a && c !== b && (s.rel[relKey(a, c)] || {}).t >= 0.6 && (s.rel[relKey(b, c)] || {}).t >= 0.6);
      if (rnd(s) > (foe ? 0.01 : 0.004) || !near(a, b, 120) || !heard(s, a, b)) continue;
      // a son or daughter (or brother or sister) of each ruler, of an age to marry
      const can = (p) => !p.partner && !(p.mourning > s.tick) && ageYears(s, p) >= 16 && ageYears(s, p) < 40 && !p.unfree;
      const ha = houseOf(s, a).filter(can), hb = houseOf(s, b).filter(can);
      let bride = null, groom = null;
      for (const x of ha) {
        const y = hb.find((q) => q.sex !== x.sex && !kin(s, x, q));
        if (y) {
          [bride, groom] = x.sex === 'f' ? [x, y] : [y, x];
          break;
        }
      }
      if (!bride) continue;
      const bc = clanOfSt(s, stOf(s, bride)), gc = clanOfSt(s, stOf(s, groom)), br = rulerOf(s, bc), gr = rulerOf(s, gc);
      const from = stOf(s, bride);
      cancel(bride);
      bride.settle = groom.settle;
      bride.home = groom.home;
      bride.task = { type: 'homeward', tx: groom.x, ty: groom.y };
      bride.path = null;
      bride.partner = groom.id;
      groom.partner = bride.id;
      rel.wed = [bride.id, groom.id];
      rel.wedAt = s.tick;
      rel.t = Math.max(0, rel.t - 0.3);
      const fresh = makeAlly(s, a, b, 'marriage');
      const of = (p, r, c, mid) => (p === r ? `${c.rulerTitle || 'Chief'} ${p.name} of the ${c.name}` : r && (p.father === r.id || p.mother === r.id) ? `${p.name}, ${p.sex === 'f' ? 'daughter' : 'son'} of ${c.rulerTitle || 'Chief'} ${r.name} of the ${c.name}${mid ? ',' : ''}` : `${p.name} of the ruling house of the ${c.name}`);
      log(s, `${of(bride, br, bc, true)} left ${from.name} to marry ${of(groom, gr, gc)}.${fresh ? ` The two peoples are now allies.` : ''}`, 'love');
    }
  // peoples with a common enemy swear to stand together
  for (let i = 0; i < states.length; i++)
    for (let j = i + 1; j < states.length; j++) {
      const a = states[i], b = states[j], rel = s.rel[relKey(a, b)];
      if (!rel || rel.ally || rel.t >= 0.35 || a.lord === b.id || b.lord === a.id) continue;
      const foe = live.find((c) => c !== a && c !== b && (s.rel[relKey(a, c)] || {}).t >= 0.6 && (s.rel[relKey(b, c)] || {}).t >= 0.6);
      if (!foe || rnd(s) > 0.03 || !near(a, b, 100) || !heard(s, a, b) || !heard(s, a, foe) || !heard(s, b, foe)) continue;
      const lg = s.league && s.league.members;
      if (lg && ((a.id === s.league.against && lg.includes(b.id)) || (b.id === s.league.against && lg.includes(a.id)))) continue;
      if (makeAlly(s, a, b, 'pact')) log(s, `The ${a.name} and the ${b.name}, both at odds with the ${foe.name}, swore to stand together.`, 'rule');
    }
  // one people grown too strong: the others band together against it
  const total = [...popOf.values()].reduce((x, y) => x + y, 0);
  const big = states.find((c) => popOf.get(c.id) > total * 0.4 || tributaries(s, c).length >= 2);
  s.bigPower = big ? big.id : 0;
  // the league breaks up once the great power is no longer feared
  if (s.league && (!big || s.league.against !== big.id)) {
    const was = s.clans[s.league.against - 1];
    for (const k in s.rel) if (s.rel[k].ally && s.rel[k].why === 'league') delete s.rel[k].ally;
    log(s, `With the ${was ? was.name : 'great power'} no longer feared, the league against them broke up.`, 'rule');
    s.league = null;
  }
  if (!big) return;
  // those who have heard of it fear it, the more so as word of it spreads along the trade roads
  const rest = states.filter((c) => c !== big && c.lord !== big.id && heard(s, c, big) && near(c, big, 130));
  for (const c of rest) {
    const rel = (s.rel[relKey(c, big)] = s.rel[relKey(c, big)] || { t: 0, truce: 0, raids: 0, taken: 0 });
    if (!rel.ally) rel.t = Math.min(1, rel.t + 0.01); // fear of the great power
  }
  const bind = (c, members) => {
    for (const id of members) {
      const o = s.clans[id - 1], rel = (s.rel[relKey(c, o)] = s.rel[relKey(c, o)] || { t: 0, truce: 0, raids: 0, taken: 0 });
      if (!rel.ally) {
        rel.ally = s.tick;
        rel.why = 'league';
        rel.t = Math.min(rel.t, 0.2);
      }
    }
  };
  const calm = (a, b) => ((s.rel[relKey(a, b)] || {}).t || 0) < 0.5;
  if (!s.league) {
    // the neighbours of a great power band together against it, all at once
    const members = [];
    for (const c of rest) if (members.every((id) => calm(c, s.clans[id - 1]))) members.push(c.id);
    if (members.length < 2 || rnd(s) > 0.03) return;
    s.league = { against: big.id, members, at: s.tick };
    for (const id of members) bind(s.clans[id - 1], members.filter((x) => x !== id));
    log(s, `Fearing the might of the ${big.name}, ${andList(members.map((id) => `the ${s.clans[id - 1].name}`))} made a league to stand together against them.`, 'rule');
    histMark(s, 'rule', `A league against the ${big.name}`);
    return;
  }
  // others join later
  s.league.members = s.league.members.filter((id) => rest.some((c) => c.id === id));
  for (const c of rest) {
    if (s.league.members.includes(c.id) || isAlly(s, c, big) || rnd(s) > 0.02 || !s.league.members.every((id) => calm(c, s.clans[id - 1]))) continue;
    bind(c, s.league.members);
    s.league.members.push(c.id);
    log(s, `The ${c.name} joined the league against the ${big.name}.`, 'rule');
  }
}
// allies near an attacked town send men to help defend it
function allyHelp(s, cb, to, ca) {
  let str = 0, n = 0;
  const names = [];
  for (const o of alliesOf(s, cb)) {
    if (o === ca || isAlly(s, o, ca) || o.lord === ca.id) continue;
    let m = 0;
    for (const t of s.settlements) if (t.clan === o.id && t.pop && !t.nomad && Math.hypot(t.x - to.x, t.y - to.y) <= 60) m += fighters(s, t).length * 0.15;
    m = Math.min(30, Math.round(m));
    if (m < 1) continue;
    n += m;
    str += m * arms(o);
    names.push(o.name);
  }
  return { n, str, names };
}

// ---- wars and what they are fought for ----
// A ruler does not march for no reason. Each war has an aim: the tin a bronze people lacks, land for a
// crowded people, a town taken from them that they want back, tribute from a weaker neighbour, or a
// throne they have a claim to through a royal marriage when the other house is weak (a child on the
// throne). A war is fought in campaigns, one a season at most, and it ends with terms: when the aim is
// won the loser hands over the town, bows and pays, or the crown passes; when the attackers are beaten
// twice, or the war drags on for years and eats their men, they make peace, and if beaten pay silver.
// Peace is sworn for years. And peoples remember: a town taken, men killed, raids suffered leave a
// grudge that fades only over generations, and a people keeps its claim to a lost town for a lifetime.
const WAR_YEARS = 6, CLAIM_YEARS = 60;
const AIM_WORD = { tin: 'the tin of', land: 'the land of', back: 'to win back', tribute: 'tribute from', throne: 'the throne of', border: 'the borderland of' };
const grudgeOf = (rel, c) => (rel && rel.gr && rel.gr[c.id]) || 0;
function addGrudge(s, holder, other, n) {
  if (!holder || !other || holder === other) return;
  const rel = (s.rel[relKey(holder, other)] = s.rel[relKey(holder, other)] || { t: 0, truce: 0, raids: 0, taken: 0 });
  rel.gr = rel.gr || {};
  rel.gr[holder.id] = Math.min(3, (rel.gr[holder.id] || 0) + n);
}
// a town taken from a people stays theirs in their own eyes for a lifetime
function claimLost(s, c, t) {
  if (!c) return;
  c.claims = c.claims || {};
  c.claims[t.id] = s.tick;
}
const claimsOn = (s, a, b) => Object.keys(a.claims || {}).map(Number).filter((id) => a.claims[id] > s.tick - YEAR * CLAIM_YEARS && s.settlements[id - 1] && s.settlements[id - 1].pop && s.settlements[id - 1].clan === b.id).map((id) => s.settlements[id - 1]);
const warBetween = (s, a, b) => (s.wars || []).find((w) => (w.a === a.id && w.b === b.id) || (w.a === b.id && w.b === a.id));
// what this war would be for
function warAim(s, a, b, A, B) {
  const rel = s.rel[relKey(a, b)] || {};
  const seat = seatOf(s, b);
  const pop = (c) => s.settlements.reduce((n, t) => n + (t.clan === c.id ? t.pop : 0), 0);
  // a marriage into their ruling house, and a child (or nobody) on their throne
  if (rel.wed && (b.regent || !rulerOf(s, b)) && seat && seat.pop) return { goal: 'throne', target: seat.id };
  const back = claimsOn(s, a, b)[0];
  if (back) return { goal: 'back', target: back.id };
  if (a.techs.bronze && !a.techs.iron && !a.tinOk) {
    const tin = s.settlements.find((t) => t.clan === b.id && t.pop && t.lodes && t.lodes.tin);
    if (tin) return { goal: 'tin', target: tin.id };
  }
  const hungry = A.food / Math.max(1, A.pop) < 4 || crowdOf(s, A) > 1;
  if (hungry && !B.nomad) return { goal: 'land', target: B.id };
  if (pop(a) > 1.5 * pop(b) && seat && seat.pop && !b.lord) return { goal: 'tribute', target: seat.id };
  return { goal: 'border', target: B.id };
}
function declareWar(s, a, b, A, B, rel) {
  const aim = warAim(s, a, b, A, B), t = s.settlements[aim.target - 1];
  s.wars = s.wars || [];
  const w = { id: (s.nextWar = (s.nextWar || 0) + 1), a: a.id, b: b.id, goal: aim.goal, target: aim.target, at: s.tick, score: 0, camp: 0, lastCamp: 0, men0: menOf(s, a), lost: 0 };
  s.wars.push(w);
  const r = c => (c.regent ? regentOf(s, c) : rulerOf(s, c));
  const ra = r(a);
  const why = {
    tin: `for the tin of ${t.name}, which their smiths cannot do without`,
    land: `for the land around ${t.name}: their own fields no longer feed them`,
    back: `to win back ${t.name}, which the ${b.name} took from them`,
    tribute: `to make the ${b.name} bow and pay them tribute`,
    throne: `to put a claimant of their own blood, by marriage, on the throne of the ${b.name} at ${t.name}`,
    border: `over the borderlands around ${t.name}`,
  }[aim.goal];
  log(s, `${ra ? `${a.regent ? 'The regent' : a.rulerTitle || 'Chief'} ${ra.name} of the ${a.name}` : `The ${a.name}`} declared war on the ${b.name}, ${why}.`, 'war');
  histMark(s, 'war', `War: the ${a.name} against the ${b.name}`);
  return w;
}
const kp0 = (s, id) => { const p = byId(s, id); return p ? kp(s, p) : null; };
const menOf = (s, c) => s.settlements.reduce((n, t) => n + (t.clan === c.id && t.pop ? fighters(s, t).length : 0), 0);
// once a day: each war goes on, or ends
function warsDay(s) {
  if (!s.wars || !s.wars.length) return;
  const live = new Set(livingClans(s).map((c) => c.id));
  for (const w of [...s.wars]) {
    const a = s.clans[w.a - 1], b = s.clans[w.b - 1];
    const end = () => s.wars.splice(s.wars.indexOf(w), 1);
    if (w.civil) {
      if (civilDay(s, w, a, b)) { end(); continue; }
      w.target = (seatOf(s, b) || s.settlements[w.target - 1]).id; // the war is for wherever the ruler sits
    }
    if (!live.has(w.a) || !live.has(w.b)) { end(); continue; }
    const t = s.settlements[w.target - 1], rel = (s.rel[relKey(a, b)] = s.rel[relKey(a, b)] || { t: 0, truce: 0, raids: 0, taken: 0 });
    const years = (s.tick - w.at) / YEAR;
    // the aim is won
    const won = w.goal === 'tribute' ? b.lord === a.id : w.goal === 'throne' ? !!w.crowned : t && t.clan === a.id;
    if (w.claimant && !w.civil && !w.crowned && kp0(s, w.claimant) !== a) { makePeace(s, w, a, b, 'gone'); end(); continue; } // the exile they fought for is dead or gone
    if (won) { makePeace(s, w, a, b, 'won'); end(); continue; }
    if (a.lord === b.id) { makePeace(s, w, a, b, 'beaten'); end(); continue; } // the tables turned: the attackers now pay the defenders
    if (!w.civil && (!t || !t.pop || t.clan === a.id)) { makePeace(s, w, a, b, 'gone'); end(); continue; }
    const out = (s.raids || []).some((r) => !r.done && r.war === w.id);
    // beaten twice over, worn out by the years, or the men gone: they make peace
    const bled = w.men0 && w.lost > w.men0 * 0.35;
    if (!out && !w.civil && (w.score <= -4 || years >= WAR_YEARS || bled)) { makePeace(s, w, a, b, w.score <= -4 ? 'beaten' : 'tired'); end(); continue; }
    // winning in the field without the aim yet: the other side asks for terms and gives it up
    if (!out && !w.civil && w.score >= 4 && rnd(s) < 0.25) { makePeace(s, w, a, b, 'terms'); end(); continue; }
    // the defenders, having beaten the invaders in the field, carry the war into their land
    // (in a civil war the ruler does not wait to be attacked)
    if (!out && (w.score <= -2 || w.civil) && isState(b) && campaignSeason(s, b) && s.tick - Math.max(w.lastCamp, w.lastCounter || 0) >= YEAR * 0.5 && rnd(s) < 0.35) {
      const theirs = s.settlements.filter((o) => o.clan === a.id && o.pop && !o.nomad), mine = s.settlements.filter((o) => o.clan === b.id && o.pop && !o.nomad);
      let best = null, bd = 1e9;
      for (const o of theirs) for (const m of mine) {
        const d = Math.hypot(o.x - m.x, o.y - m.y) + (o === seatOf(s, a) ? (w.civil ? -25 : 15) : 0);
        if (d < bd && (b.techs.canoes || regionAt(s, o.x, o.y) === regionAt(s, m.x, m.y))) [best, bd] = [[m, o], d];
      }
      if (best && bd < 90) {
        w.lastCounter = s.tick;
        const n0 = s.raids.length;
        launchWar(s, b, best[0], best[1], rel, w);
        const nr = s.raids.slice(n0).find((q) => q.clan === b.id && q.army);
        if (nr && !w.civil) log(s, `Having beaten the ${a.name} in the field, the ${b.name} carried the war into their land.`, 'war');
        continue;
      }
    }
    // the next campaign: in the season for it, half a year after the last one came home
    if (out || !campaignSeason(s, a) || s.tick - Math.max(w.lastCamp, w.lastCounter || 0) < YEAR * 0.5 || rnd(s) > 0.5) continue;
    const mine = s.settlements.filter((o) => o.clan === a.id && o.pop && !o.nomad);
    if (!mine.length) continue;
    const from = mine.reduce((x, y) => (Math.hypot(x.x - t.x, x.y - t.y) <= Math.hypot(y.x - t.x, y.y - t.y) ? x : y));
    w.lastCamp = s.tick;
    w.camp++;
    launchWar(s, a, from, t, rel, w);
  }
}
// the terms of peace
function makePeace(s, w, a, b, how) {
  const rel = (s.rel[relKey(a, b)] = s.rel[relKey(a, b)] || { t: 0, truce: 0, raids: 0, taken: 0 });
  const t = s.settlements[w.target - 1], years = Math.max(1, Math.round((s.tick - w.at) / YEAR));
  const swear = 8 + Math.floor(rnd(s) * 8);
  rel.truce = s.tick + YEAR * swear;
  rel.treaty = { until: rel.truce, at: s.tick, by: how === 'won' || how === 'terms' ? a.id : how === 'beaten' ? b.id : 0 };
  rel.t = Math.min(rel.t, 0.25);
  let what = '';
  if (how === 'won') what = { tin: `${t.name} and its tin are theirs now`, land: `${t.name} and its land are theirs now`, back: `${t.name} is theirs again`, border: `${t.name} is theirs now`, tribute: `the ${b.name} pay them tribute`, throne: `their claimant wears the crown of the ${b.name}` }[w.goal];
  else if (how === 'terms') {
    // beaten in the field, the other side gives up what was asked
    if (w.claimant && kp0(s, w.claimant) === a) what = `the ${b.name}, beaten in the field, opened their gates. ${crownExile(s, w, a, b)}`;
    else if (w.goal === 'tribute' || w.goal === 'throne') {
      b.lord = a.id;
      b.lordSince = s.tick;
      what = `the ${b.name}, beaten in the field, agreed to pay them tribute`;
    } else if (t && t.pop && seatOf(s, b) !== t) {
      claimLost(s, b, t);
      t.clan = a.id;
      t.conquered = { by: a.id, at: s.tick };
      rel.taken++;
      addGrudge(s, b, a, 0.6);
      what = `the ${b.name}, beaten in the field, handed over ${t.name}`;
    } else {
      const seat = seatOf(s, b), mine = seatOf(s, a), silver = seat ? (seat.chest || 0) * 0.4 : 0;
      if (seat && mine && silver > 0) { seat.chest -= silver; mine.chest = (mine.chest || 0) + silver; }
      what = `the ${b.name}, beaten in the field, paid them ${Math.round(silver)} silver`;
    }
  } else if (how === 'beaten') {
    const seat = seatOf(s, a), theirs = seatOf(s, b), silver = seat ? (seat.chest || 0) * 0.3 : 0;
    if (seat && theirs && silver > 0) { seat.chest -= silver; theirs.chest = (theirs.chest || 0) + silver; }
    addGrudge(s, a, b, 0.3);
    what = `beaten, the ${a.name} gave up their aim${silver >= 1 ? ` and paid the ${b.name} ${Math.round(silver)} silver` : ''}`;
  } else if (how === 'tired') what = `worn out by ${years} year${years > 1 ? 's' : ''} of war${w.lost ? ` and ${w.lost} ${w.lost === 1 ? 'man' : 'men'} lost` : ''}, the ${a.name} gave up their aim and nothing changed hands`;
  else what = w.claimant && kp0(s, w.claimant) !== a ? `the exile they fought for is gone, and the war with him` : `the war had nothing left to be fought over`;
  log(s, `Peace between the ${a.name} and the ${b.name}: ${what}. They swore to keep it ${swear} years.`, 'war');
  histMark(s, 'war', `Peace between the ${a.name} and the ${b.name}`);
}
// a battle or siege of a war counts toward its end
function warScore(s, r, n, dead) {
  const w = r.war && (s.wars || []).find((q) => q.id === r.war);
  if (!w) return;
  // the score is the attackers' (a counter-campaign of the defenders counts the other way)
  if (r.clan === w.b) w.score -= n;
  else {
    w.score += n;
    w.lost += dead || 0;
  }
}

// ---- armies, sieges and tribute ----
// States (peoples with chiefs and bronze) make war with armies, not raiding parties. The ruler calls up
// a levy from every place near the enemy, a quarter of the men of fighting age, who leave their fields
// and march. An open town meets them in a pitched battle. A walled town is besieged: the army camps
// round the walls and burns the crops, the country people crowd inside and eat into the stores, and the
// camp sickens (armies lost more men to the flux than to the enemy). The town holds out until hunger
// makes it yield, the army storms the walls (siege engines with Mathematics), or the siege is given up.
// A people whose seat falls pays tribute every year after the harvest: food and silver carried to the
// victor's seat. A people that others pay tribute to is an empire; when its ruler dies or its army is
// beaten, the subject peoples may stop paying and go their own way.
// a people under a chief can raise a war band and fight for land and tribute; bronze only arms it better
const isState = (c) => !!(c.techs.chiefdom && c.ruler);
const LEVY = 0.25, WAR_LEVY = +(process.env.WAR_LEVY || 0.4), SIEGE_DAYS = 6;
const SIEGE_TERMS = +(process.env.SIEGE_TERMS || 0.6), SIEGE_HOPELESS = +(process.env.SIEGE_HOPELESS || 0.25); // a hopeless town asking for terms instead of waiting for the storm (state armies)
// The campaigning season. Farmers called up to fight have to be home for the harvest, so a levy
// marches after the spring sowing and goes home in autumn, siege or no siege; winter in a siege
// camp kills with cold as well as the flux. A people that pays its soldiers in coin from the
// treasury can keep them in the field through the autumn and winter, for as long as the silver lasts.
const SOLDIER_PAY = 2;
const payOfSoldier = (st) => Math.max(SOLDIER_PAY, (st && st.wage) || 0);
function campaignSeason(s, c) {
  const sn = seasonOf(s);
  if (sn <= 1) return true;
  if (sn === 2 && c.techs.coinage) { const seat = seatOf(s, c); return !!(seat && (seat.chest || 0) > 30 * payOfSoldier(seat)); }
  return false;
}
const seatOf = (s, c) => (c.ruler && byId(s, c.ruler) ? stOf(s, byId(s, c.ruler)) : null);
// how much wall stands: the old ring stands until the new, wider one is finished
const wallNowOf = (st) => Math.max(st.wallR ? Math.min(1, (st.wallDone || 0) / wallLen(st.wallR)) : 0, st.oldWall ? 1 : 0);
const walled = (st) => wallNowOf(st) >= 0.6;
const ringOf = (st) => (st.wallR && (st.wallDone || 0) / wallLen(st.wallR) >= 0.6 ? st.wallR : st.oldWall || st.wallR || 4);
const lordOf = (s, c) => (c.lord && s.clans[c.lord - 1] && livingClans(s).includes(s.clans[c.lord - 1]) ? s.clans[c.lord - 1] : null);
const tributaries = (s, c) => livingClans(s).filter((o) => o.lord === c.id);
// ---- armies live off the land ----
// An army carried little food. It ate what it found on the march: its foragers stripped the villages
// along the road, its own people's as well as the enemy's (theirs more gently), and burned what
// they could not carry when it was the enemy's. Villages on an army's road often went hungry the
// next winter; and a siege camp left its flux behind among the people round about.
function marchForage(s, c, from, to, men) {
  const dx = to.x - from.x, dy = to.y - from.y, L2 = dx * dx + dy * dy || 1;
  const hit = [];
  const own = landOwner(s);
  for (const t of s.settlements) {
    if (!t.pop || t === from || t === to || t.nomad) continue;
    const k = Math.max(0, Math.min(1, ((t.x - from.x) * dx + (t.y - from.y) * dy) / L2));
    if (Math.hypot(from.x + dx * k - t.x, from.y + dy * k - t.y) > 10) continue;
    const mine = t.clan === c.id;
    const take = Math.min(t.food * (mine ? 0.1 : 0.3), men * (mine ? 2 : 4));
    t.food -= take;
    let burned = 0;
    if (!mine) {
      for (let i = 0; i < W * H && burned < 3; i++) if (s.tiles[i] === T.FIELD && own[i] === t.id && s.res[i] > 1) {
        s.res[i] = 1;
        s.dirty.push(i);
        burned++;
      }
      const oc = clanOfSt(s, t);
      if (oc && oc !== clanOfSt(s, to)) {
        const rel = (s.rel[relKey(c, oc)] = s.rel[relKey(c, oc)] || { t: 0, truce: 0, raids: 0, taken: 0 });
        rel.t = Math.min(1, rel.t + 0.1); // a neutral people does not forgive an army that ate its harvest
      }
    }
    t.foraged = s.tick;
    hit.push({ t, take, burned, mine });
  }
  const enemy = hit.filter((h) => !h.mine);
  if (!hit.length) return;
  const worst = hit.reduce((a, b) => (b.take > a.take ? b : a));
  const hungry = hit.filter((h) => h.t.food < h.t.pop * 4).map((h) => h.t.name);
  log(s, `On the march to ${to.name} the army of the ${c.name} lived off the land: its foragers stripped ${andList(hit.map((h) => h.t.name))}${enemy.some((h) => h.burned) ? ' and burned the fields they could not carry off' : ''}${worst.take >= 1 ? `, taking ${Math.round(worst.take)} food from ${worst.t.name}${hit.length > 1 ? ' alone' : ''}` : ''}.${hungry.length ? ` ${andList(hungry)} face${hungry.length === 1 ? 's' : ''} a hungry winter.` : ''}`, 'war');
}
// a siege camp's flux spreads to the town it sat before and the villages around
function campFlux(s, r, to) {
  const sick = (r.siege && r.siege.sick) || 0;
  if (!sick || !to.pop) return;
  const near = [to, ...s.settlements.filter((t) => t !== to && t.pop && !t.nomad && Math.hypot(t.x - to.x, t.y - to.y) < 14)];
  let n = 0;
  for (const t of near) if (!t.outbreak && rnd(s) < Math.min(0.8, sick * 0.12) * (t === to ? 1 : 0.5)) {
    startOutbreak(s, t, 'flux', null);
    n++;
  }
  if (n) log(s, `The army left its flux behind it: the sickness of the siege camp broke out in ${andList(near.filter((t) => t.outbreak && t.outbreak.k === 'flux').map((t) => t.name).slice(0, 4))}.`, 'hurt');
}
function launchWar(s, c, from, to, rel, war) {
  // aim at the enemy's seat if it is within a long march, else at the nearest place (a war with an aim marches on its target)
  const cb = clanOfSt(s, to), seat = seatOf(s, cb);
  const reachable = (t) => t && t.pop && Math.hypot(t.x - from.x, t.y - from.y) < 90 && (c.techs.canoes || regionAt(s, t.x, t.y) === regionAt(s, from.x, from.y));
  // a people short of tin marches on the enemy's tin; otherwise on its seat
  if (cb === c) return; // the place is theirs already
  const tin = c.techs.bronze && !c.techs.iron && !c.tinOk ? s.settlements.find((t) => t.clan === cb.id && t.lodes && t.lodes.tin && reachable(t)) : null;
  if (war && reachable(to)) {} // the war's own aim
  else if (tin) to = tin;
  else if (reachable(seat)) to = seat;
  const party = [];
  let places = 0;
  for (const t of s.settlements) {
    if (t.clan !== c.id || !t.pop || t.nomad || t.defiant || Math.hypot(t.x - to.x, t.y - to.y) > 100) continue; // a defiant lord sends nobody
    const men = fighters(s, t).sort((p, q) => (q.health || 0) - (p.health || 0));
    // a lord brings his men; for a declared war the ruler calls up more than for a quick foray (a war band was
    // smaller than a raiding party before, which made a king's war a skirmish)
    const n = war ? Math.min(men.length - 1, Math.round(men.length * (t.holder && !t.freeLord ? WAR_LEVY + 0.05 : WAR_LEVY))) : Math.min(men.length - 1, Math.floor(men.length * (t.holder && !t.freeLord ? 0.3 : LEVY)));
    if (n < 1) continue;
    places++;
    party.push(...men.slice(0, n));
  }
  // subject peoples owe their overlord men for its wars, as well as tribute
  for (const sub of tributaries(s, c)) {
    if (sub.id === cb.id) continue;
    for (const t of s.settlements) {
      if (t.clan !== sub.id || !t.pop || t.nomad || Math.hypot(t.x - to.x, t.y - to.y) > 100) continue;
      const men = fighters(s, t);
      const n = Math.min(men.length - 1, Math.floor(men.length * LEVY * 0.6));
      if (n < 1) continue;
      places++;
      party.push(...men.slice(0, n));
    }
  }
  party.splice(80);
  if (party.length < (war ? 3 : 8)) return launchRaid(s, c, from, to, rel, war); // too few for an army: a war band (a people at war calls up what men it has)
  const cmd = pickCommander(s, c, party, to);
  const id = (s.nextRaid = (s.nextRaid || 0) + 1);
  for (const p of party) {
    cancel(p);
    p.carry = null;
    p.task = { type: 'raid', raid: id, tx: to.x + (rnd(s) - 0.5) * 4, ty: to.y + (rnd(s) - 0.5) * 4 };
    p.path = null;
  }
  // with coinage and silver in the treasury, the soldiers are paid and can stay in the field
  const seat0 = seatOf(s, c), paid = !!(c.techs.coinage && seat0 && (seat0.chest || 0) > party.length * payOfSoldier(seat0) * 2);
  s.raids.push({ id, from: from.id, to: to.id, clan: c.id, party: party.map((p) => p.id), at: s.tick, done: false, army: true, size: party.length, paid, kinds: makeup(s, c, party, true), war: war ? war.id : 0, cmd: cmd ? cmd.id : 0 });
  rel.truce = s.tick + DAY * 3;
  c.warAt = s.tick;
  const r = c.regent ? regentOf(s, c) : rulerOf(s, c);
  log(s, `${r ? `${c.regent ? 'The regent' : c.rulerTitle || 'Chief'} ${r.name} of the ${c.name}` : `The ${c.name}`} called up ${party.length} men from ${places} place${places > 1 ? 's' : ''}, who left their fields and marched on ${to.name}${tin ? ' for its tin' : ''}${cmd ? (cmd === r ? `, himself at their head` : `, led by ${genName(s, cmd)}${cmd.warRec && cmd.warRec.w ? `, who has won ${cmd.warRec.w === 1 ? 'a battle' : `${cmd.warRec.w} battles`} before` : ''}`) : ''}.`, 'war');
  marchForage(s, c, from, to, party.length);
  histMark(s, 'war', `The ${c.name} marched on ${to.name}`);
  histCount(s, 'raids');
  if (war) raiseHost(s, s.raids[s.raids.length - 1], false); // the threatened people calls up its own host
}
// ---- the defenders' army: two armies meet ----
// A kingdom that hears an army is coming does not wait behind its fences. Its ruler calls up a host from
// every place near the threatened town and marches out to bar the road: at a ford, on a hillside, at a
// wood's edge, the best ground a few hours' walk out. The invaders must fight their way past it or turn
// back. A host too weak for the field stays home: a walled town shuts its gates (and is besieged), an open
// one fights at its doors as before. When a town is besieged, its people's other places raise a host to
// relieve it and fall on the siege camp. And a people that has beaten the invaders in the field carries
// the war into their land (see warsDay).
const HOST_MIN = 6, HOST_CAP = 80, HOST_REACH = 60, HOST_SALLY = +(process.env.HOST_SALLY || 0.55), HOST_SALLY_WALLED = 1, HOST_RELIEF = 0.7, TURN_BACK = +(process.env.TURN_BACK || 1.7);
const nearPlace = (s, x, y) => {
  let best = null, bd = 1e9;
  for (const t of s.settlements) {
    if (!t.pop) continue;
    const d = Math.hypot(t.x - x, t.y - y);
    if (d < bd) [best, bd] = [t, d];
  }
  return best;
};
const fieldWord = (g, near) => `${g.river ? 'at the ford' : g.rough > 0.55 ? 'on the hill' : g.wood > 0.35 ? 'at the wood' : 'in the fields'} near ${near.name}`;
const liveHost = (s, r) => (r.hostId ? (s.raids || []).find((q) => q.id === r.hostId && !q.done) || null : null);
// the middle of a body of men still on their errand
function bodyAt(s, r) {
  let x = 0, y = 0, n = 0;
  for (const id of r.party) {
    const p = byId(s, id);
    if (!p || !p.task || p.task.raid !== r.id) continue;
    x += p.x;
    y += p.y;
    n++;
  }
  return n ? { x: x / n, y: y / n, n } : null;
}
// where the host waits: the best ground on the enemy's road out from the town
function holdGround(s, to, from, theirHorse) {
  const L = Math.hypot(from.x - to.x, from.y - to.y) || 1, ux = (from.x - to.x) / L, uy = (from.y - to.y) / L;
  let best = null;
  for (let d = 5; d <= Math.min(20, L * 0.6); d += 1.5)
    for (const off of [-2, 0, 2]) {
      const x = to.x + ux * d - uy * off, y = to.y + uy * d + ux * off;
      if (!inMap(Math.floor(x), Math.floor(y)) || s.tiles[idx(Math.floor(x), Math.floor(y))] === T.WATER || regionAt(s, x, y) !== regionAt(s, to.x, to.y)) continue;
      const g = groundAt(s, x, y, x + ux * 2.6, y + uy * 2.6);
      const sc = g.rough * 1.2 + (g.river ? 1.5 : 0) + (theirHorse ? g.wood * 0.8 : 0) - d * 0.03 - Math.abs(off) * 0.05;
      if (!best || sc > best.sc) best = { x, y, sc };
    }
  return best;
}
function raiseHost(s, r, relief) {
  const to = s.settlements[r.to - 1], from = s.settlements[r.from - 1], ca = s.clans[r.clan - 1], cb = clanOfSt(s, to);
  if (!to.pop || cb === ca || !isState(cb) || cb.steppe || to.nomad || to.steppe || liveHost(s, r)) return null;
  const party = [], places = new Set();
  for (const t of s.settlements) {
    if (t.clan !== cb.id || !t.pop || t.nomad || t.defiant || Math.hypot(t.x - to.x, t.y - to.y) > HOST_REACH) continue;
    if (relief && t === to) continue; // the town itself is shut in
    const men = fighters(s, t).filter((p) => !p.task || p.task.type !== 'defend').sort((p, q) => (q.health || 0) - (p.health || 0) || p.id - q.id);
    const n = Math.min(men.length - 1, Math.round(men.length * (t === to ? 0.6 : t.holder && !t.freeLord ? 0.45 : 0.4)));
    if (n < 1) continue;
    places.add(t.id);
    party.push(...men.slice(0, n));
  }
  party.splice(HOST_CAP);
  if (party.length < HOST_MIN && relief) return null;
  const atk = r.party.map((id) => byId(s, id)).filter((p) => p && p.task && p.task.raid === r.id);
  const sa = atk.length * arms(ca) * armedMul(s, ca, atk) * heroBoost(s, ca), sd = party.length * arms(cb) * armedMul(s, cb, party) * heroBoost(s, cb);
  const ratio = sd / Math.max(0.1, sa);
  if (party.length < HOST_MIN || ratio < (relief ? HOST_RELIEF : walled(to) ? HOST_SALLY_WALLED : HOST_SALLY)) {
    if (!relief && !r.hostNo) {
      r.hostNo = true;
      log(s, `The ${cb.name} were too few to meet the army of the ${ca.name} in the field${walled(to) ? `, and shut themselves in behind the walls of ${to.name}` : `; the men of ${to.name} will fight at their own doors`}.`, 'war');
    }
    return null;
  }
  let hold;
  if (relief) {
    const c = party.reduce((a, p) => [a[0] + p.x / party.length, a[1] + p.y / party.length], [0, 0]);
    const L = Math.hypot(c[0] - to.x, c[1] - to.y) || 1, d = ringOf(to) + 4;
    hold = { x: to.x + ((c[0] - to.x) / L) * d, y: to.y + ((c[1] - to.y) / L) * d };
  } else {
    const am = mixOf(r.kinds || {}, atk.map((p) => p.id));
    const at = bodyAt(s, r) || from;
    hold = holdGround(s, to, at, am.horse + am.knight + am.hbow > 0.15) || { x: to.x, y: to.y };
  }
  const cmd = pickCommander(s, cb, party, to);
  const id = (s.nextRaid = (s.nextRaid || 0) + 1);
  for (const p of party) {
    cancel(p);
    p.carry = null;
    p.task = { type: 'raid', raid: id, tx: hold.x + (rnd(s) - 0.5) * 3, ty: hold.y + (rnd(s) - 0.5) * 3 };
    p.path = null;
  }
  const h = { id, host: true, vs: r.id, from: to.id, to: to.id, clan: cb.id, party: party.map((p) => p.id), at: s.tick, done: false, army: true, size: party.length, kinds: makeup(s, cb, party, true), war: 0, hold: [+hold.x.toFixed(1), +hold.y.toFixed(1)], relief: !!relief, cmd: cmd ? cmd.id : 0 };
  s.raids.push(h);
  r.hostId = id;
  const ru = cb.regent ? regentOf(s, cb) : rulerOf(s, cb), near = nearPlace(s, hold.x, hold.y) || to;
  const who = `${ru ? `${cb.regent ? 'The regent' : cb.rulerTitle || 'Chief'} ${ru.name} of the ${cb.name}` : `The ${cb.name}`} called up ${party.length} men from ${places.size} place${places.size > 1 ? 's' : ''}${cmd && cmd !== ru ? `, led by ${genName(s, cmd)},` : ''}`;
  if (relief) log(s, `${who} and marched to relieve ${to.name}.`, 'war');
  else log(s, `${who} and marched out to bar the road of the army of the ${ca.name}, taking their stand ${fieldWord(groundAt(s, hold.x, hold.y, from.x, from.y), near)}.`, 'war');
  histMark(s, 'war', relief ? `The ${cb.name} marched to relieve ${to.name}` : `The ${cb.name} marched out to meet the ${ca.name}`);
  return h;
}
// the two armies come together: a battle where the host stands, or where it is caught
function meetHost(s, r, h) {
  if (r.battle || r.done || h.done) return;
  const men = h.party.map((id) => byId(s, id)).filter((p) => p && p.task && p.task.raid === h.id);
  const H = bodyAt(s, h), A = bodyAt(s, r);
  if (!men.length || !H || !A) {
    disbandHost(s, h);
    return;
  }
  if (!r.sawHost && turnBack(s, r, h, A)) return;
  const formed = !h.relief && Math.hypot(H.x - h.hold[0], H.y - h.hold[1]) < 4;
  const x = formed ? h.hold[0] : H.x, y = formed ? h.hold[1] : H.y;
  if (r.siege && r.siege.assault) r.siege.assault.until = s.tick; // the camp turns from the walls to face them
  startBattle(s, r, A.x, A.y, { men, x, y, ang: Math.atan2(A.y - y, A.x - x), hold: h.relief ? 'a' : formed ? 'd' : null, host: h.id, relief: h.relief });
}
function disbandHost(s, h) {
  h.done = true;
  for (const id of h.party) {
    const p = byId(s, id);
    if (!p || !p.task || (p.task.raid !== h.id && p.task.raid !== h.vs) || (p.task.type !== 'raid' && p.task.type !== 'defend')) continue;
    const home = stOf(s, p);
    p.task = { type: 'homeward', tx: home.x + (rnd(s) - 0.5) * 2, ty: home.y + (rnd(s) - 0.5) * 2 };
    p.path = null;
  }
}
// every few ticks: hosts whose enemy has gone home go home too; invaders who see a far bigger host
// drawn up across their road may turn back; a relief host that reaches the camp attacks it
function hostsTick(s) {
  if (s.tick % 4 || !s.raids || !s.raids.length) return;
  for (const h of s.raids) {
    if (!h.host || h.done) continue;
    const r = s.raids.find((q) => q.id === h.vs);
    if (!r || r.done || r.hostId !== h.id) {
      disbandHost(s, h);
      continue;
    }
    if (r.battle) continue;
    const H = bodyAt(s, h), A = bodyAt(s, r);
    if (!H || !A) {
      disbandHost(s, h);
      continue;
    }
    const to = s.settlements[r.to - 1];
    if (h.relief) {
      if (Math.hypot(H.x - to.x, H.y - to.y) < ringOf(to) + 7) meetHost(s, r, h);
      continue;
    }
    const d = Math.hypot(A.x - h.hold[0], A.y - h.hold[1]);
    if (!r.sawHost && d < 14 && turnBack(s, r, h, A)) continue;
    // they meet at the host's ground, or the invaders have slipped past it toward the town and it falls on them
    if (d < 5 || Math.hypot(A.x - to.x, A.y - to.y) < Math.hypot(h.hold[0] - to.x, h.hold[1] - to.y) - 1 || Math.hypot(A.x - H.x, A.y - H.y) < 4) meetHost(s, r, h);
  }
}
// the invaders' scouts see the host drawn up across the road: against far greater numbers, all but a
// bold captain turn for home
function turnBack(s, r, h, A) {
  r.sawHost = true;
  const to = s.settlements[r.to - 1];
  const ca = s.clans[r.clan - 1], cb = s.clans[h.clan - 1];
  const am = r.party.map((id) => byId(s, id)).filter((p) => p && p.task && p.task.raid === r.id), hm = h.party.map((id) => byId(s, id)).filter((p) => p && p.task && p.task.raid === h.id);
  const sa = am.length * arms(ca) * armedMul(s, ca, am), sd = hm.length * arms(cb) * armedMul(s, cb, hm) * 1.2;
  const t = tempOf(s, r.cmd ? byId(s, r.cmd) : null) || trait(s, ca), nerve = t === 'bold' ? 0.25 : t === 'cautious' ? 0.9 : t === 'wise' ? 0.75 : 0.6;
  if (sd > sa * TURN_BACK && rnd(s) < nerve) {
    r.done = true;
    r.won = false;
    r.turned = true;
    const home = s.settlements[r.from - 1];
    for (const p of am) {
      p.task = { type: 'homeward', tx: home.x + (rnd(s) - 0.5) * 2, ty: home.y + (rnd(s) - 0.5) * 2 };
      p.path = null;
    }
    disbandHost(s, h);
    warScore(s, r, -1, 0);
    const near = nearPlace(s, h.hold[0], h.hold[1]) || to;
    if (h.relief) {
      if (r.siege) campFlux(s, r, to);
      log(s, `The ${ca.name} saw the host of the ${cb.name}, ${hm.length} strong, coming to relieve ${to.name}, and lifted the siege without a fight.`, 'war');
    } else log(s, `The army of the ${ca.name} came on the host of the ${cb.name}, ${hm.length} strong, drawn up ${fieldWord(groundAt(s, h.hold[0], h.hold[1], A.x, A.y), near)}, and turned back without a fight.`, 'war');
    histMark(s, 'war', `The ${ca.name} turned back before the ${cb.name}`);
    return true;
  }
  return false;
}
// the battle in the field is over
function resolveField(s, r) {
  const b = r.battle, bf = b.field;
  if (global.__battle) global.__battle(s, r, b);
  const to = s.settlements[r.to - 1], ca = s.clans[r.clan - 1], cb = clanOfSt(s, to);
  const h = (s.raids || []).find((q) => q.id === bf.host);
  const rel = (s.rel[relKey(ca, cb)] = s.rel[relKey(ca, cb)] || { t: 0, truce: 0, raids: 0, taken: 0 });
  const { won, lostA, lostD } = b, yA = b.yA || 0, yD = b.yD || 0;
  const atk = r.party.map((id) => byId(s, id)).filter((p) => p && p.task && p.task.raid === r.id);
  const def = b.def.map((id) => byId(s, id)).filter(Boolean);
  const [aW, aL, dW, dL] = RAID_DEAD.army;
  const hurt = (list, share) => { for (const p of list) if (rnd(s) < share * 2) wound(s, p, 'wounded in the fighting', 0.5 + rnd(s) * 1.5, 0.15); };
  if (!b.live) {
    hurt(atk, won ? aW : aL);
    hurt(def, won ? dL : dW);
  }
  if (won) creditFight(s, atk, 2, 'warrior', bf.near);
  else creditFight(s, def, 2, 'defender', bf.near);
  addGrudge(s, won ? cb : ca, won ? ca : cb, 0.15 + (won ? lostD + yD : lostA + yA) / 40);
  warScore(s, r, won ? 2 : -2, lostA + yA);
  if (h) disbandHost(s, h);
  for (const p of def) if (p.task && p.task.type === 'defend' && p.task.raid === r.id) {
    const home = stOf(s, p);
    p.task = { type: 'homeward', tx: home.x + (rnd(s) - 0.5) * 2, ty: home.y + (rnd(s) - 0.5) * 2 };
    p.path = null;
  }
  const spared = sparedWord(won ? yD : yA);
  if (!won) {
    r.done = true;
    r.won = false;
    ca.beatenAt = s.tick;
    rel.t = Math.max(0, rel.t - 0.3);
    rel.truce = s.tick + DAY * 6;
    if (r.siege) campFlux(s, r, to);
    log(s, bf.relief
      ? `The host of the ${cb.name} broke the siege camp of the ${ca.name} before ${to.name}. ${lostA} of the besiegers died, ${lostD} of the ${cb.name}; the rest fled home.${spared}`
      : `The army of the ${ca.name} was beaten ${bf.where} by the host of the ${cb.name} and fled home, leaving ${lostA} dead; ${lostD} of the ${cb.name} fell.${spared}`, 'war');
    if (bf.relief) histMark(s, 'war', `The siege of ${to.name} was relieved`);
    battleDone(s, r, b, bf.near, true, ca, cb);
    return;
  }
  // the host is broken: the invaders march on to the town, or the siege goes on
  cb.beatenAt = s.tick;
  delete r.battle;
  r.fought = (r.fought || 0) + 1;
  for (const p of atk) {
    p.task.tx = to.x + (rnd(s) - 0.5) * 4;
    p.task.ty = to.y + (rnd(s) - 0.5) * 4;
    p.task.camp = false;
    p.task.storm = false;
    p.path = null;
  }
  log(s, bf.relief
    ? `The army of the ${ca.name} beat off the host that came to relieve ${to.name}: ${lostD} of the ${cb.name} fell, ${lostA} of the besiegers. The siege goes on.${spared}`
    : `The host of the ${cb.name} was broken ${bf.where}: ${lostD} of them fell, ${lostA} of the ${ca.name}. The army of the ${ca.name} marches on to ${to.name}.${spared}`, 'war');
  battleDone(s, r, b, bf.near, true, ca, cb);
}
function startSiege(s, r) {
  const to = s.settlements[r.to - 1];
  r.siege = { at: s.tick, day: 0, n0: r.party.length };
  log(s, `The army of the ${s.clans[r.clan - 1].name} laid siege to ${to.name}. The gates are shut and the people of ${to.name} live on what they have stored.`, 'war');
  histMark(s, 'war', `Siege of ${to.name}`);
}
// the army has won: plunder, and the place is taken, or its people made to pay tribute
function warWon(s, r, from, to, ca, cb, how) {
  const rel = (s.rel[relKey(ca, cb)] = s.rel[relKey(ca, cb)] || { t: 0, truce: 0, raids: 0, taken: 0 });
  if (to.steppe) return hordeBeaten(s, to, from, ca, cb, rel);
  if (!ca.regent) credit(s, rulerOf(s, ca), 5, 'conqueror', to.name);
  ca.trust = Math.min(100, trustOf(ca) + 10); // the god of the victors has shown its strength
  cb.trust = Math.max(0, trustOf(cb) - 12);
  const food = Math.min(to.food * 0.4, r.party.length * 15);
  to.food -= food;
  from.food += food;
  if (to.chest > 0) {
    const silver = to.chest * 0.5;
    to.chest -= silver;
    from.chest = (from.chest || 0) + silver;
  }
  if ((to.arms || 0) > 0) {
    const took = to.arms * 0.4; // the armoury is carried off
    to.arms -= took;
    from.arms = (from.arms || 0) + took;
  }
  // a town that yielded on terms is not burned or led away; one taken by storm or in battle is
  const burnt = r.terms ? 0 : burnSome(s, to, to.x, to.y, 1 + Math.floor(rnd(s) * 3));
  // the victors lead away captives, to the households of the ruler's seat
  const civil = !!(r.war && (s.wars || []).some((q) => q.id === r.war && q.civil)); // nobody makes captives of his own people
  const took = r.terms || civil ? 0 : takeCaptives(s, to, seatOf(s, ca) || from, ca, Math.min(Math.round(r.party.length / 3), Math.round(to.pop * 0.06)));
  const led = took ? ` ${took} of its people were led away as captives.` : '';
  rel.t = 0.2;
  rel.truce = s.tick + DAY * 8;
  const seat = seatOf(s, cb);
  const others = s.settlements.filter((t) => t.clan === cb.id && t.pop && t !== to).length;
  if (ca.claims && ca.claims[to.id]) delete ca.claims[to.id]; // won back
  const war = r.war && (s.wars || []).find((q) => q.id === r.war);
  // a civil war is over when either side takes the other's seat (see civilDay)
  if (war && war.civil && to === seat) {
    war.crowned = r.clan === war.a ? 'claimant' : 'crown';
    log(s, `${to.name}, where ${(rulerOf(s, cb) || {}).name || 'the ruler'} sat, ${how}${burnt ? `, and part of it burned` : ''}.${led}`, 'war');
    histMark(s, 'war', `${to.name} fell in the civil war`);
    return;
  }
  // an exile comes home behind his host's army
  if (war && war.claimant && r.clan === war.a && to === seat && kp0(s, war.claimant) === ca) {
    war.crowned = true;
    log(s, `${to.name}, seat of the ${cb.name}, ${how}. ${crownExile(s, war, ca, cb)}.${led}`, 'war');
    return;
  }
  if (war && war.goal === 'throne' && !war.claimant && r.clan === war.a && to === seat) {
    // the claimant by marriage is crowned: the two peoples are one realm
    war.crowned = true;
    const king = rulerOf(s, ca);
    for (const t of s.settlements) if (t.clan === cb.id) t.clan = ca.id;
    for (const x of livingClans(s)) if (x.lord === cb.id) x.lord = ca.id;
    if (ca.lord === cb.id) delete ca.lord;
    cb.ruler = null;
    to.conquered = { by: ca.id, at: s.tick };
    log(s, `${to.name}, seat of the ${cb.name}, ${how}${burnt ? `, and part of it burned` : ''}. ${king ? `${king.name}, whose house is joined to theirs by marriage,` : 'The ruler of the ' + ca.name} took the crown of the ${cb.name}, and the two peoples are now one realm.${led}`, 'war');
    histMark(s, 'war', `The ${ca.name} took the throne of the ${cb.name}`);
    return;
  }
  if (to === seat && others) addGrudge(s, cb, ca, 0.8);
  else { claimLost(s, cb, to); addGrudge(s, cb, ca, 0.6); }
  if (to === seat && others) {
    // the seat falls: the whole people bows and pays tribute
    cb.lord = ca.id;
    cb.lordSince = s.tick;
    to.conquered = { by: ca.id, at: s.tick };
    log(s, `${to.name}, seat of the ${cb.name}, ${how}${burnt ? `, and part of it burned` : ''}. The ${cb.name} must now pay tribute to the ${ca.name} every year.${led}`, 'war');
    histMark(s, 'war', `The ${cb.name} bowed to the ${ca.name}`);
    townFell(s, to, ca, cb);
    refugeesFlee(s, to, 'war', 0.08, ca, cb);
    const subj = tributaries(s, ca);
    if (subj.length >= 2 && !ca.empireTold) {
      ca.empireTold = true;
      log(s, `With the ${subj.map((o) => o.name).join(' and ')} paying them tribute, the ${ca.name} now rule an empire.`, 'rule');
      histMark(s, 'rule', `The ${ca.name} empire`);
    }
  } else {
    to.clan = ca.id;
    rel.taken++;
    to.conquered = { by: ca.id, at: s.tick };
    log(s, `${to.name} ${how}${burnt ? `, and part of it burned` : ''}. Its people now live under the ${ca.name}.${led}`, 'war');
    histMark(s, 'war', `${to.name} fell to the ${ca.name}`);
    townFell(s, to, ca, cb);
    refugeesFlee(s, to, 'war', 0.18, ca, cb);
  }
}
function siegeDay(s) {
  for (const r of s.raids || []) {
    if (!r.siege || r.done) continue;
    const from = s.settlements[r.from - 1], to = s.settlements[r.to - 1], ca = s.clans[r.clan - 1], cb = clanOfSt(s, to);
    if (!to.pop || to.clan === r.clan) {
      r.done = true;
      continue;
    }
    r.siege.day++;
    if (r.war && r.siege.day === 2 && !r.reliefTried) {
      r.reliefTried = true;
      raiseHost(s, r, true);
    }
    const atk = r.party.map((id) => byId(s, id)).filter((p) => p && p.task && p.task.raid === r.id);
    const sn = seasonOf(s);
    // a paid army draws its pay from the treasury at home; when the silver runs out, so do the soldiers
    if (r.paid) {
      const seat = seatOf(s, ca), wage = payOfSoldier(seat), bill = wage * atk.length;
      if (seat && (seat.chest || 0) >= bill) {
        seat.chest -= bill;
        for (const p of atk) earn(p, wage);
        r.siege.pay = (r.siege.pay || 0) + bill;
      } else {
        r.paid = false;
        log(s, `The treasury of the ${ca.name} could no longer pay the army before ${to.name}.`, 'war');
      }
    }
    // the camp sickens, and in winter it freezes too
    let sick = 0;
    for (const p of atk) if (rnd(s) < (sn === 3 ? 0.12 : 0.05)) {
      die(s, p, sn === 3 ? 'cold and the flux in the winter siege camp' : 'the flux in the siege camp');
      sick++;
    }
    r.siege.sick = (r.siege.sick || 0) + sick;
    const men = atk.filter((p) => s.people.includes(p));
    // the crops outside the walls are burned, and the country people eat into the town's stores
    const owner = landOwner(s);
    let burned = 0;
    for (let i = 0; i < W * H && burned < 8; i++) if (s.tiles[i] === T.FIELD && owner[i] === to.id && s.res[i] > 1) {
      s.res[i] = 1;
      s.dirty.push(i);
      burned++;
    }
    to.food *= 0.8;
    to.besieged = s.tick;
    const def = fighters(s, to);
    if (to.food < to.pop * (to.castle ? 0.6 : 1.5)) { // a castle's cellars hold out longer
      r.done = true;
      campFlux(s, r, to);
      r.won = true;
      warScore(s, r, 3, r.siege.sick || 0);
      warWon(s, r, from, to, ca, cb, `yielded to the ${ca.name} after a siege of ${r.siege.day} days, its stores eaten`);
      continue;
    }
    // allies of the besieged may march to relieve the town
    const help = allyHelp(s, cb, to, ca);
    if (help.n && rnd(s) < 0.2) {
      const won = rnd(s) < help.str / (help.str + men.length * arms(ca) * 0.8);
      if (won) {
        let lost = 0;
        for (const p of men) if (rnd(s) < 0.2) {
          die(s, p, `fighting the relief army at ${to.name}`);
          lost++;
        }
        r.done = true;
        campFlux(s, r, to);
        r.won = false;
        ca.beatenAt = s.tick;
        const rel = (s.rel[relKey(ca, cb)] = s.rel[relKey(ca, cb)] || { t: 0, truce: 0, raids: 0, taken: 0 });
        rel.t = Math.max(0, rel.t - 0.3);
        rel.truce = s.tick + DAY * 6;
        warScore(s, r, -2, lost + (r.siege.sick || 0));
        log(s, `An army of the ${help.names.join(' and the ')}, allies of the ${cb.name}, came to relieve ${to.name} and drove off the besiegers. ${lost} of the ${ca.name} fell.`, 'war');
        histMark(s, 'war', `The siege of ${to.name} was relieved`);
        continue;
      }
    }
    // try to storm the walls
    if (rnd(s) < 0.3) {
      const wall = wallNowOf(to);
      const sa = men.length * arms(ca) * armedMul(s, ca, men) * (ca.techs.mathematics ? 1.6 : 1); // siege engines
      const sd = (Math.max(0.5, def.length) * arms(cb) * armedMul(s, cb, def) + help.str) * 1.2 * (1 + wall * 2.5) * holdOf(s, to, cb);
      // The custom of kings' wars: a town that gives up before the assault is spared, one taken by storm is
      // sacked. When the walls cannot hold, its lord asks for terms, and a king's army takes the town
      // without throwing its men at the ladders. (A tribe's war band, or the steppe, offers no terms.)
      const odds = sa / (sa + sd);
      if (quarterOf(ca) && odds > 0.5 && rnd(s) < SIEGE_TERMS) {
        r.done = true;
        campFlux(s, r, to);
        r.won = true;
        r.terms = true;
        warScore(s, r, 3, r.siege.sick || 0);
        warWon(s, r, from, to, ca, cb, `opened its gates to the ${ca.name} on terms after a siege of ${r.siege.day} day${r.siege.day > 1 ? 's' : ''}, rather than be stormed`);
        continue;
      }
      // and a king's captains do not throw their men at walls they cannot take: they sit and wait for
      // hunger to do it (a war band's hotheads try the ladders anyway)
      const storm = !quarterOf(ca) || odds >= SIEGE_HOPELESS;
      if (storm) {
      const won = rnd(s) < sa / (sa + sd);
      const deadA = men.filter(() => rnd(s) < (won ? 0.1 : 0.25)), fellD = def.filter(() => rnd(s) < (won ? 0.3 : 0.08));
      // when the walls are taken, a king's army spares some of the garrison that yields (a tribe's, none)
      const q = won ? quarterOf(ca) : 0, deadD = fellD.filter(() => !(q && rnd(s) < q));
      for (const p of fellD) if (!deadD.includes(p)) yieldTo(s, p, ca, to.name);
      armsLost(s, deadA, ca, won ? null : to);
      armsLost(s, deadD, cb, won ? from : null);
      // the assault: the camp rushes one stretch of the wall with ladders (and a ram at the gate, with
      // engines), and the dead are left lying at its foot
      const aa = hash(r.id, r.siege.day, s.seed) * Math.PI * 2, R = ringOf(to);
      r.siege.assault = { at: s.tick, until: s.tick + 160, a: +aa.toFixed(2), won, rams: !!ca.techs.mathematics };
      const lay = (list, side, d) => list.forEach((p) => {
        const q = aa + (hash(p.id, 3, s.seed) - 0.5) * 0.7, dd = d + (hash(p.id, 4, s.seed) - 0.5) * 0.6;
        fallen(s, { x: to.x + Math.cos(q) * dd, y: to.y + Math.sin(q) * dd, id: p.id }, side, (r.kinds || {})[p.id] || 0);
      });
      lay(deadA, 0, R + 0.7);
      lay(deadD, 1, R - 0.5);
      for (const p of deadA) die(s, p, `storming the walls of ${to.name}`);
      for (const p of deadD) die(s, p, `defending ${to.name}`);
      const lostA = deadA.length, lostD = deadD.length;
      if (won) {
        r.done = true;
        campFlux(s, r, to);
        r.won = true;
        warScore(s, r, 3, lostA + (r.siege.sick || 0));
        warWon(s, r, from, to, ca, cb, `was stormed by the ${ca.name} after a siege of ${r.siege.day} day${r.siege.day > 1 ? 's' : ''}, with ${lostA + lostD} killed`);
        continue;
      }
      warScore(s, r, -1, lostA);
      log(s, `The army of the ${ca.name} tried to storm the walls of ${to.name} and was thrown back. ${lostA} of them died${lostD ? `, and ${lostD} defender${lostD > 1 ? 's' : ''}` : ''}.`, 'war');
      }
    }
    const left = r.party.map((id) => byId(s, id)).filter((p) => p && p.task && p.task.raid === r.id).length;
    // after a last try at the walls, the levy goes home for the harvest
    if (sn === 2 && !r.paid) {
      r.done = true;
      campFlux(s, r, to);
      r.won = false;
      r.home = true;
      const rel = (s.rel[relKey(ca, cb)] = s.rel[relKey(ca, cb)] || { t: 0, truce: 0, raids: 0, taken: 0 });
      rel.truce = s.tick + DAY * 2;
      warScore(s, r, -1, r.siege.sick || 0);
      log(s, `The levy of the ${ca.name} went home to bring in the harvest, and the siege of ${to.name} was lifted. They burned what crops they could on the way.`, 'war');
      continue;
    }
    if (r.siege.day >= SIEGE_DAYS || left < r.siege.n0 * 0.4) {
      r.done = true;
      campFlux(s, r, to);
      r.won = false;
      ca.beatenAt = s.tick;
      const rel = (s.rel[relKey(ca, cb)] = s.rel[relKey(ca, cb)] || { t: 0, truce: 0, raids: 0, taken: 0 });
      rel.t = Math.max(0, rel.t - 0.3);
      rel.truce = s.tick + DAY * 6;
      warScore(s, r, -2, r.siege.n0 - left);
      log(s, `The ${ca.name} gave up the siege of ${to.name} after ${r.siege.day} days and went home. ${r.siege.n0 - left} of their ${r.siege.n0} men never came back${r.siege.sick ? `, ${r.siege.sick} of them dead of sickness in the camp` : ''}.`, 'war');
      histMark(s, 'war', `The siege of ${to.name} failed`);
      Culture.recall(s, cb, 'held', { at: to.name, foe: ca });
    }
  }
}
// once a year, after the harvest, subject peoples pay; and some stop paying
// A people that has paid tribute for two generations, whose chiefs marry into the overlord's house
// and whose young men march in its wars, comes in time to be part of it: its places are ruled from
// the overlord's seat and its people take the overlord's name. Close kin by faith and marriage go
// soonest; far ones may never.
const ABSORB_YEARS = 40;
function absorbSubject(s, c, lord, seat) {
  const years = (s.tick - (c.lordSince || s.tick)) / YEAR;
  if (years < ABSORB_YEARS) return false;
  const mine = s.settlements.filter((t) => t.clan === c.id && t.pop);
  if (!mine.length || mine.some((t) => Math.hypot(t.x - seat.x, t.y - seat.y) > ruleReach(lord))) return false;
  const rel = s.rel[relKey(c, lord)];
  const chance = 0.06 * (c.faith && c.faith === lord.faith ? 1.6 : 0.7) * (rel && rel.wed ? 1.5 : 1) * Math.min(2, years / ABSORB_YEARS);
  if (rnd(s) > chance) return false;
  for (const t of mine) t.clan = lord.id;
  for (const o of livingClans(s)) if (o.lord === c.id) o.lord = lord.id;
  delete c.lord;
  log(s, `After ${Math.round(years)} years of paying tribute to the ${lord.name}, the ${c.name} have become one people with them. ${andList(mine.map((t) => t.name))} ${mine.length === 1 ? 'is' : 'are'} ruled from ${seat.name} now, and the old name is heard less every year.`, 'rule');
  histMark(s, 'rule', `The ${c.name} became part of the ${lord.name}`);
  return true;
}
function tributeDay(s) {
  const autumn = seasonOf(s) === 2 && s.tributeYear !== Math.floor(s.tick / YEAR);
  if (autumn) s.tributeYear = Math.floor(s.tick / YEAR);
  for (const c of livingClans(s)) {
    if (!c.lord) continue;
    const lord = lordOf(s, c);
    if (!lord) {
      delete c.lord; // the overlords are gone
      continue;
    }
    const seat = (seatOf(s, lord) && seatOf(s, lord).pop ? seatOf(s, lord) : null) || s.settlements.filter((t) => t.clan === lord.id && t.pop).sort((a, b) => b.pop - a.pop)[0];
    // a chance to throw off the yoke: when the overlord's ruler has just died, or its army was beaten
    const r = rulerOf(s, c), mySeat = seatOf(s, c);
    let q = 0.004;
    if (lord.rulerSince > s.tick - DAY) q *= 12;
    if (lord.beatenAt > s.tick - DAY * 2) q *= 10;
    if (lord.regent) q *= 3; // a child on the overlord's throne
    if (c.rulerTrait === 'bold') q *= 2;
    if (mySeat && Math.hypot(mySeat.x - seat.x, mySeat.y - seat.y) > 60) q *= 1.5;
    if (s.tick - (c.lordSince || 0) > YEAR && rnd(s) < q) {
      delete c.lord;
      lord.refusedAt = s.tick;
      const rel = (s.rel[relKey(c, lord)] = s.rel[relKey(c, lord)] || { t: 0, truce: 0, raids: 0, taken: 0 });
      rel.t = 0.7;
      rel.truce = s.tick + DAY;
      const why = lord.rulerSince > s.tick - DAY ? ` when their ${lord.rulerTitle || 'chief'} died` : lord.beatenAt > s.tick - DAY * 2 ? ' after their army was beaten' : '';
      log(s, `The ${c.name}${r ? ` under ${r.name}` : ''} refused to pay tribute to the ${lord.name} any longer${why}.`, 'rule');
      histMark(s, 'rule', `The ${c.name} threw off the ${lord.name}`);
      Culture.recall(s, c, 'free', { foe: lord, who: r ? r.name : null });
      continue;
    }
    if (!autumn) continue;
    let food = 0, silver = 0;
    for (const t of s.settlements) {
      if (t.clan !== c.id || !t.pop) continue;
      const f = t.food * 0.1, m = Math.max(0, t.chest || 0) * 0.2;
      t.food -= f;
      t.chest = (t.chest || 0) - m;
      food += f;
      silver += m;
    }
    seat.food += food;
    seat.chest = (seat.chest || 0) + silver;
    c.paid = { food: Math.round(food), silver: Math.round(silver), at: s.tick };
    if (absorbSubject(s, c, lord, seat)) continue;
    if (!c.paidTold) {
      c.paidTold = true;
      log(s, `The ${c.name} sent their first tribute to ${seat.name}: ${Math.round(food)} food${silver >= 1 ? ` and ${Math.round(silver)} in ${econStage(c) === 3 ? 'coin' : econStage(c) === 2 ? 'silver' : 'goods'}` : ''}.`, 'rule');
    }
  }
}

// ---------- sickness ----------
// Diseases need crowds. Bands rarely catch anything; towns do, and dirty water makes the flux worse.
// An outbreak runs through a settlement, can travel along roads and with traders to its neighbours,
// and leaves its survivors immune. Wells, aqueducts, medicine and healers all help.
// Crowd diseases: some sicknesses have no home but people. They first jump from the herds to the
// crowded places that keep them (the red rash from cattle, the grippe from pigs and fowl), or arrive
// with traders from beyond the known world (the spotted plague), and once loose they live only by
// passing from person to person. A small place soon runs out of people who have not had it and the
// sickness dies out there; a city is big enough that there is always someone new (its children,
// newcomers), so it never leaves: it becomes a sickness of childhood there, caught young and less
// often deadly. A people that has never met a sickness suffers worst: everyone falls ill at once, with
// nobody left to nurse them. Traders and travellers from the cities carry these sicknesses out to the
// villages and to other peoples. The black swelling comes with rats in the grain on ships and caravans
// to big trading cities, and kills like nothing else.
// ---- shutting the gates ----
// A town that has buried many in a plague does not wait for the next one: when a deadly sickness is
// loose in the places round about, it shuts its gates, turns the carts and the traders away and
// lets nobody in without a reason, and food grows dear inside. Gates leak, but they slow it.
// When a deadly sickness breaks out in a town, those who can afford it flee to the country, and
// some carry it with them.
const GATES_DEAR = 1.6, GATES_LEAK = 0.35, GATES_NEAR = 45, DREAD_YEARS = 60;
const gatesShut = (s, st) => !!st && st.gatesUntil > s.tick;
function gatesDay(s) {
  const loose = s.settlements.filter((t) => t.pop && t.outbreak && DISEASES[t.outbreak.k].lethal >= 0.05);
  for (const st of s.settlements) {
    if (!st.pop || st.nomad || st.pop < 25 || st.outbreak) continue;
    const c = clanOfSt(s, st);
    // they shut the gates if they remember a deadly plague, or once laws and physicians teach them to
    const wise = (st.dreadAt && s.tick - st.dreadAt < YEAR * DREAD_YEARS) || (c.techs.law && c.techs.physicians);
    if (!wise || !(walled(st) || st.pop >= 40)) continue;
    const near = loose.find((t) => t !== st && Math.hypot(t.x - st.x, t.y - st.y) < GATES_NEAR && (t.clan === st.clan || heard(s, c, clanOfSt(s, t)))); // word of it has reached them
    if (!near) continue;
    const was = gatesShut(s, st);
    st.gatesUntil = s.tick + DAY + 2; // still shut at the next daily check, so one line per closing
    if (!was && (isMine(c) || illTold(s, st, near.outbreak.k))) log(s, `${st.name} shut its gates against ${DISEASES[near.outbreak.k].name} in ${near.name}. Carts and traders are turned away, nobody comes in without a reason, and bread is dear inside the walls.`, 'hurt');
  }
}
// the rich of a stricken town flee to the country, and some of them carry the sickness
function richFlee(s, o, k) {
  const c = clanOfSt(s, o);
  const rich = s.people.filter((p) => p.settle === o.id && !p.unfree && !p.outlaw && ageYears(s, p) >= 16 && (p.wealth || 0) > 0).sort((a, b) => (b.wealth || 0) - (a.wealth || 0));
  const flee = rich.slice(0, Math.max(1, Math.round(rich.length * 0.08))).filter((p) => (p.wealth || 0) >= 5);
  if (!flee.length) return;
  const to = s.settlements.filter((t) => t !== o && t.pop && !t.nomad && t.clan === o.clan && t.pop < o.pop && Math.hypot(t.x - o.x, t.y - o.y) < 40 && !t.outbreak).sort((a, b) => Math.hypot(a.x - o.x, a.y - o.y) - Math.hypot(b.x - o.x, b.y - o.y))[0];
  if (!to) return;
  let n = 0;
  for (const p of flee) for (const q of familyOf(s, p)) if (q.settle === o.id) {
    q.fledFrom = o.id; // they will come home once it has passed
    q.settle = to.id;
    q.home = null;
    q.task = null;
    q.path = null;
    n++;
  }
  const carried = rnd(s) < 0.35 && !(to.immuneTo && to.immuneTo[k] > s.tick) && !(to.endemic && to.endemic[k]);
  if (illTold(s, o, k)) log(s, `As ${DISEASES[k].name} broke out in ${o.name}, ${flee[0].name} and the other rich households, ${n} people, fled to ${to.name} in the country${carried ? ', and brought the sickness with them' : ''}.`, 'hurt');
  if (carried && !to.outbreak) startOutbreak(s, to, k, o);
}
const DISEASES = {
  // lethal: the share of grown, well-fed adults it kills without help (the very young and old fare worse)
  flux: { name: 'the bloody flux', spread: 0.06, lethal: 0.08, days: 0.6, water: true, season: 1 },
  fever: { name: 'a marsh fever', spread: 0.05, lethal: 0.05, days: 0.5, season: 1 },
  cough: { name: 'the coughing sickness', spread: 0.08, lethal: 0.02, days: 0.8, season: 3 },
  pox: { name: 'the spotted plague', spread: 0.1, lethal: 0.18, days: 1, trade: true, crowd: true },
  rash: { name: 'the red rash', spread: 0.16, lethal: 0.06, days: 0.6, crowd: true, herd: 'cattle' },
  grippe: { name: 'the grippe', spread: 0.15, lethal: 0.03, days: 0.4, season: 3, crowd: true, herd: 'pigs and fowl' },
  swelling: { name: 'the black swelling', spread: 0.07, lethal: 0.5, days: 0.7, rats: true },
};
const SICK_NAMES = new Set(Object.values(DISEASES).map((d) => d.name));
const ENDEMIC_POP = 50, PLAGUE_P = 0.002; // a city (and no smaller place) always has someone who has not had a crowd disease yet
const ENDEMIC_MILD = 0.25; // caught young, where it lives, it kills fewer
const cap1 = (t) => t[0].toUpperCase() + t.slice(1);
function sanitation(s, st, c) {
  // how much dirty water and crowding there is: lower is better
  let w = 1;
  if (s.buildings.some((b) => b.built && b.type === 'well' && b.settle === st.id)) w *= 0.5;
  if (c.techs.aqueducts) w *= 0.35;
  return w;
}
// the sicknesses a people has known (a people from before this was kept has known the spotted plague if it trades)
const metOf = (s, c) => (c.met = c.met || (c.techs.barter ? { pox: s.tick } : {}));
// is a sickness loose anywhere in the world (an outbreak, or living in a city)?
const looseAnywhere = (s, k) => s.settlements.some((t) => t.pop && ((t.outbreak && t.outbreak.k === k) || (t.endemic && t.endemic[k])));
// in a busy world every cough in every village would bury the rest of the chronicle: one's own people's
// serious sicknesses are told from the start, other peoples' only when they are a terror, or have killed many
const illTold = (s, st, k) => s.people.length < BUSY_WORLD || DISEASES[k].lethal >= (isMine(clanOfSt(s, st)) ? 0.05 : 0.15);
function startOutbreak(s, o, k, from) {
  const c = clanOfSt(s, o), d = DISEASES[k];
  if (d.lethal >= 0.05 && o.pop >= 30 && !o.nomad) richFlee(s, o, k);
  const fresh = d.crowd && !metOf(s, c)[k]; // (nobody anywhere is spared the black swelling)
  o.outbreak = { k, cases: 0, dead: 0, from: from ? from.name : null, day: dayOf(s), fresh };
  if (!fresh) metOf(s, c)[k] = s.tick;
  if (from) {
    const other = from.clan !== o.clan;
    if (fresh || illTold(s, o, k)) log(s, fresh && other ? `Travellers from ${from.name} brought ${d.name} to ${o.name}. Nobody among the ${c.name} has ever had it.` : `${cap1(d.name)} spread from ${from.name} to ${o.name}.`, 'hurt');
    if (fresh && other) histMark(s, 'plague', `${cap1(d.name)} reached the ${c.name}`);
  }
}
// one person falls ill. How dangerous it is for them depends on age, food and whether their people have
// ever met it; whether they live is settled later, when the sickness turns (turnSick), and until then
// it matters who sits by the bed and whether a healer comes
function catchIt(s, st, c, p, k, res, mild) {
  const d = DISEASES[k], ob = st.outbreak && st.outbreak.k === k ? st.outbreak : null;
  const a = ageYears(s, p);
  let risk = d.lethal * (a < 5 || a > 55 ? 2.5 : 1) * (p.hunger < 30 ? 1.5 : 1) * (p.lean > s.tick - DAY ? FAMINE_CFR : 1) * (mild || 1);
  if (ob && ob.fresh) risk *= 2; // never met before
  risk = Math.min(0.9, risk);
  const len = Math.round(d.days * DAY * (0.7 + rnd(s) * 0.6));
  // most cases are light and walked off; the bad ones take to their beds, and only they are in danger
  const badly = Math.min(0.95, 0.2 + risk * 2);
  const abed = rnd(s) < badly;
  p.sick = { k, at: s.tick, turn: s.tick + Math.round(len * TURN_AT), until: s.tick + len, len, risk: abed ? Math.min(0.95, risk / badly) : 0, abed, nursed: 0, eff: 0, fatal: false };
  if (ob && !ob.first) ob.first = fullName(s, p);
}
const FAMINE_CFR = 1.8, FAMINE_CATCH = 4, FAMINE_DEATH = 1.8; // a starving body fights off nothing
function sicknessDay(s) {
  const season = seasonOf(s), harsh = weatherNow(s) === 'harsh';
  const traded = new Map(); // place -> places of other peoples it traded with in the last day
  for (const t of s.trades || []) {
    if (s.tick - t[4] > DAY) continue;
    (traded.get(t[0]) || traded.set(t[0], []).get(t[0])).push(t[1]);
    (traded.get(t[1]) || traded.set(t[1], []).get(t[1])).push(t[0]);
  }
  for (const t of s.pilTrips || []) {
    if (s.tick - t[2] > DAY) continue;
    (traded.get(t[0]) || traded.set(t[0], []).get(t[0])).push(t[1]);
    (traded.get(t[1]) || traded.set(t[1], []).get(t[1])).push(t[0]);
  }
  const linkedTo = (st, o, c) => o.parent === st.id || st.parent === o.id || Math.hypot(o.x - st.x, o.y - st.y) < (c.techs.barter ? 45 : 25) || (traded.get(st.id) || []).includes(o.id) || ((st.ties || {})[o.id] || 0) >= 2;
  const canCatch = (o, k) => o.pop && !o.outbreak && !(o.endemic && o.endemic[k]) && !(o.immuneTo && o.immuneTo[k] > s.tick);
  for (const st of s.settlements) {
    if (!st.pop) continue;
    const c = clanOfSt(s, st);
    const res = s.people.filter((p) => p.settle === st.id);
    const crowd = Math.min(3, 0.4 + st.pop / 35) * (st.nomad ? 0.3 : 1);
    // in a hungry time the flux and the fevers find the weak: the famine sicknesses
    const lean = res.length ? res.filter((p) => p.lean > s.tick - DAY).length / res.length : 0;
    const healers = res.filter((p) => p.job === 'healer').length;
    const care = 1 - (1 - (c.techs.medicine ? 0.8 : 1) * (c.techs.physicians ? 0.7 : 1)) * Math.min(1, (healers * 30) / Math.max(1, st.pop));
    // crowd diseases at home in a city: each child (and each newcomer who never had it) catches it sooner or later
    if (st.endemic) for (const k of Object.keys(st.endemic)) {
      const d = DISEASES[k];
      if (st.pop < ENDEMIC_POP * 0.6) {
        delete st.endemic[k];
        log(s, `${cap1(d.name)} has died out in ${st.name}: too few are left there who have not had it.`, 'hurt');
        continue;
      }
      metOf(s, c)[k] = s.tick;
      let ill = 0;
      for (const p of res) {
        if (p.sick) {
          if (p.sick.k === k) ill++;
          continue;
        }
        if (p.immune && p.immune[k]) continue;
        if (rnd(s) < 0.08 * Math.min(1.5, crowd / 2)) {
          catchIt(s, st, c, p, k, res, ENDEMIC_MILD);
          ill++;
        }
      }
      // and the city sends it out along its roads and with its traders
      if (ill >= 2) for (const o of s.settlements) {
        if (o === st || !canCatch(o, k) || o.pop < 8 || !linkedTo(st, o, c)) continue;
        if (rnd(s) < 0.012 * Math.min(1, ill / 4)) startOutbreak(s, o, k, st);
      }
    }
    const ob = st.outbreak;
    if (ob) {
      const d = DISEASES[ob.k];
      const water = d.water ? sanitation(s, st, c) : 1;
      const slow = healers ? slowsIt(c, ob.k) : 1;
      const homes = new Set(ob.homes || []), fell = new Set(); // it runs through a household, and those at the bedside are in most danger
      let newly = 0;
      for (const p of res) {
        if (p.sick || (p.immune && p.immune[ob.k])) continue;
        if (rnd(s) < d.spread * crowd * water * care * slow * (p.tendedAt > s.tick - DAY ? 1.8 : p.home && homes.has(p.home) ? 1.5 : 0.9) * 3 * (ob.fresh ? 1.5 : 1) * (p.lean > s.tick - DAY && !d.crowd ? 1.6 : 1)) {
          catchIt(s, st, c, p, ob.k, res);
          if (p.home) fell.add(p.home);
          newly++;
        }
      }
      ob.homes = [...fell];
      ob.cases += newly;
      const ill = res.filter((p) => p.sick).length;
      ob.peak = Math.max(ob.peak || 0, ill);
      if (ob.fresh && !ob.many && ill >= res.length * 0.4 && res.length >= 6) {
        ob.many = true;
        c.manyTold = c.manyTold || {};
        if (!c.manyTold[ob.k]) {
          c.manyTold[ob.k] = s.tick;
          log(s, `Half of ${st.name} lies sick with ${d.name} at once, and there is hardly anyone well enough to fetch water or nurse them.`, 'hurt');
        }
      }
      // it travels with people along the roads and with traders
      if (ill > 2) {
        for (const o of s.settlements) {
          if (o === st || !canCatch(o, ob.k) || !linkedTo(st, o, c)) continue;
          if (rnd(s) < 0.12 * Math.min(1, ill / 10) * (gatesShut(s, o) || gatesShut(s, st) ? GATES_LEAK : 1)) startOutbreak(s, o, ob.k, st);
        }
      }
      if (!ill && !newly) {
        const end = `${cap1(d.name)} has passed from ${st.name}. ${ob.dead ? `It took ${ob.dead} ${ob.dead === 1 ? 'life' : 'lives'}${ob.cases > ob.dead ? ` of the ${ob.cases} who fell ill` : ''}.` : 'Nobody died of it.'}`;
        (st.ills = st.ills || []).push({ k: ob.k, day: ob.day, end: dayOf(s), cases: ob.cases, dead: ob.dead, first: ob.first || null, abed: ob.abed || 0, nursed: ob.nursed || 0, seen: ob.seen || 0 });
        if (st.ills.length > 6) st.ills.shift();
        metOf(s, c)[ob.k] = s.tick;
        if (ob.dead >= Math.max(3, (st.popYear || st.pop) * 0.06)) st.dreadAt = s.tick; // they will not forget it
        st.outbreak = null;
        // the rich who fled to the country come home
        for (const q of s.people) if (q.fledFrom === st.id) {
          delete q.fledFrom;
          if (stOf(s, q).clan !== st.clan) continue;
          q.settle = st.id;
          q.home = null;
          q.task = null;
          q.path = null;
        }
        if (d.crowd && st.pop >= ENDEMIC_POP && tierOf(s, st) === 'city') {
          // a city always has someone new to catch it: it stays, a sickness of childhood
          (st.endemic = st.endemic || {})[ob.k] = s.tick;
          log(s, `${end} But it has not gone: ${st.name} is big enough that there is always someone who has not had it yet, so it lingers and comes back for each new crop of children.`, 'hurt');
        } else {
          if (illTold(s, st, ob.k) || ob.dead >= (isMine(c) ? 1 : 4)) log(s, end, 'hurt');
          st.immuneTo = st.immuneTo || {};
          st.immuneTo[ob.k] = s.tick + YEAR * 2; // the survivors will not catch it again soon
        }
      }
      continue;
    }
    if (st.pop < 12) continue;
    // a new outbreak: more likely the bigger and dirtier the place
    for (const [k, d] of Object.entries(DISEASES)) {
      if (st.immuneTo && st.immuneTo[k] > s.tick) continue;
      if (st.endemic && st.endemic[k]) continue;
      let q;
      if (d.herd) {
        // a new sickness jumps from the herds, once, to a crowded place that keeps them
        if (st.pop < 60 || !c.techs.husbandry || (st.herd || 0) < 20 || (s.emerged && s.emerged[k]) || looseAnywhere(s, k)) continue;
        q = 0.0015 * (st.pop / 60) * (d.season === season ? 2 : 1);
      } else if (d.rats) {
        // rats in the grain of a great trading city, off the ships and caravans
        if (tierOf(s, st) !== 'city' || !st.granary || !c.techs.barter || !(c.techs.sailing || c.techs.roads) || looseAnywhere(s, k)) continue;
        q = PLAGUE_P * (c.techs.sailing ? 1.5 : 1); // in a great trading city, about once in a long lifetime
      } else {
        if (d.trade && !(c.techs.barter && st.pop >= 40)) continue;
        if (d.crowd && looseAnywhere(s, k)) continue; // it comes from where it already lives
        q = 0.003 * Math.pow(st.pop / 15, 1.3) * (d.season === season ? 2 : 1) * (d.water ? sanitation(s, st, c) * 1.6 : 1);
        if (!d.crowd && !d.trade) q *= 1 + FAMINE_CATCH * lean; // the famine fevers
        if (harsh && d.season === 3 && wxFor(s, c) === 'harsh') q *= 3; // a hard winter crowds everyone round the fire, coughing
      }
      if (rnd(s) < q) {
        startOutbreak(s, st, k, null);
        if (d.herd) {
          (s.emerged = s.emerged || {})[k] = s.tick;
          log(s, `A new sickness, ${d.name}, has come out of the ${d.herd} kept at ${st.name}. Nobody has seen it before.`, 'hurt');
          histMark(s, 'plague', `${cap1(d.name)} came out of the herds at ${st.name}`);
        } else {
          if (illTold(s, st, k)) log(s, `${cap1(d.name)} broke out in ${st.name}.${d.rats ? ' It came with the rats in the grain off the boats and caravans.' : ''}`, 'hurt');
          if (d.trade || d.rats) histMark(s, 'plague', `${cap1(d.name)} broke out in ${st.name}`);
        }
        break;
      }
    }
  }
}
// what being ill does to a person, each tick
function sickTick(s, p, kx) {
  const q = p.sick, d = DISEASES[q.k];
  if (s.tick >= q.until) {
    p.immune = p.immune || {};
    p.immune[q.k] = true;
    p.sick = null;
    if (q.abed) sickTold(s, p, q);
    return false;
  }
  if (q.turn && s.tick >= q.turn) turnSick(s, p);
  const st = stOf(s, p);
  // the sickness wears everyone down; those it will kill fade to the end
  if (q.fatal) p.health -= (q.fade || 105 / (q.len || DAY)) * STRIDE;
  else p.health = Math.max(12, p.health - (35 * STRIDE) / (q.len || DAY));
  if (p.health <= 0) {
    if (st.outbreak && st.outbreak.k === q.k) st.outbreak.dead++;
    else if (st.endemic && st.endemic[q.k]) (st.endemicDead = st.endemicDead || {})[q.k] = (st.endemicDead[q.k] || 0) + 1;
    if (p.job === 'healer' && (p.xp || 0) > 20 && isMine(kx)) log(s, `${fullName(s, p)}, who tended the sick of ${st.name}, took ${d.name} from them and died of it.`, 'hurt');
    die(s, p, d.name);
    return true;
  }
  return false;
}

// ---- care of the sick ----
// Before there was any cure, what saved most people was plain nursing: somebody to bring water and
// broth, keep the fire in and turn the bedding. The family does it, and goes without that work and into
// that danger to do it; someone with no kin has to hope for a neighbour, and when half a place is down
// at once there is nobody left on their feet to nurse the rest. A healer goes round the beds, the worst
// first, and can only be at one at a time. Healers learn remedies from the cases they see, and teach
// them to those who come after; until they are written down, they can die with the last healer. Some
// of what they are sure of does nothing, and some does harm.
const TURN_AT = 0.55; // how far into a sickness it turns, for better or worse
const ALONE = 1.2, NURSED = 0.52; // the danger with nobody at the bedside, and with someone there all along
const NURSE_NEED = 0.3, HEAL_MAX = 0.5;
const REMEDIES = {
  // for: what it is given for; eff: how much of the danger it takes away; spread: how far it slows the catching
  willow: { name: 'willow bark tea', for: ['fever', 'grippe', 'cough'], eff: 0.12, found: 'that a tea of willow bark brings a fever down' },
  broth: { name: 'barley water with honey and salt', for: ['flux'], eff: 0.25, need: 'farming', found: 'that barley water with honey and a little salt, given sip by sip, keeps those with the flux alive' },
  spring: { name: 'drinking only from the spring', for: ['flux'], eff: 0, spread: 0.75, found: 'that those who drink from the spring, and not below the middens, seldom take the flux' },
  apart: { name: 'keeping the sick apart', for: ['pox', 'rash', 'grippe', 'swelling'], eff: 0, spread: 0.8, need: 'medicine', found: 'that fewer fall ill when the sick are kept apart from the well' },
  honey: { name: 'honey and clean linen on wounds', for: ['wound'], eff: 0.25, found: 'that a wound washed and dressed with honey does not go bad' },
  wormwood: { name: 'sweet wormwood', for: ['fever'], eff: 0.25, need: 'medicine', found: 'that sweet wormwood, steeped cold, breaks the marsh fever' },
  poppy: { name: 'poppy juice', for: ['cough', 'flux', 'wound'], eff: 0.1, need: 'medicine', found: 'that poppy juice quiets a cough and lets those in pain sleep' },
  smoke: { name: 'sweet smoke against bad air', for: ['pox', 'swelling', 'fever'], eff: 0, false: true, found: 'to burn sweet herbs by the sickbed against the bad air' },
  blood: { name: 'letting blood', for: ['fever', 'grippe', 'pox', 'swelling'], eff: -0.08, false: true, need: 'physicians', found: 'to open a vein and let the sickness out with the blood' },
};
const FIND_CURE = 0.006;
const knowsCure = (c, id) => !!(c.cures && c.cures[id]);
const curesFor = (c, k) => Object.keys(c.cures || {}).filter((id) => REMEDIES[id] && REMEDIES[id].for.includes(k));
const slowsIt = (c, k) => curesFor(c, k).reduce((m, id) => m * (REMEDIES[id].spread || 1), 1);
const isAbed = (p) => !!p.sick && (p.sick.abed || p.health < 45);
// how much of the danger one visit from this healer takes away
function healing(c, h, k) {
  let e = 0.1 + (c.techs.medicine ? 0.08 : 0) + (c.techs.physicians ? 0.08 : 0) + Math.min(0.06, (h.xp || 0) * 0.001);
  for (const id of curesFor(c, k)) e += REMEDIES[id].eff;
  return Math.max(0, Math.min(HEAL_MAX, e)) * (k === 'swelling' ? 0.3 : 1); // nothing they have does much against the black swelling
}
// the turn of a sickness: from here they mend or fade
function turnSick(s, p) {
  const q = p.sick;
  if (!q.turn) return; // turned already (or caught before any of this was kept)
  const nursed = Math.min(1, q.nursed / Math.max(1, NURSE_NEED * (q.turn - q.at)));
  q.turn = 0;
  if (!q.abed) return;
  const st = stOf(s, p), ob = st.outbreak && st.outbreak.k === q.k ? st.outbreak : null;
  if (ob) {
    ob.abed = (ob.abed || 0) + 1;
    if (nursed >= 0.5) ob.nursed = (ob.nursed || 0) + 1;
    if (q.healer) ob.seen = (ob.seen || 0) + 1;
  }
  const c = kp(s, p), danger = q.risk * (ALONE - (ALONE - NURSED) * nursed) * (st.monk ? 0.85 : 1) * (1 - q.eff); // the monks nurse the sick
  const mercy = Math.pow(0.85, mlvl(s, c, 'mercy')) * (gifted(s, c, 'fertile', 'herbs') ? 0.9 : 1);
  const roll = rnd(s);
  q.fatal = roll < Math.min(0.95, danger * mercy);
  if (!q.fatal && roll < Math.min(0.95, danger)) spared(s, p, 'mercy', `of ${DISEASES[q.k].name}`);
  if (q.fatal) q.fade = (p.health + 5) / Math.max(STRIDE, q.until - s.tick);
}
// someone got up again from a bad sickness: it goes into their story, and the healer's name grows
function sickTold(s, p, q) {
  const n = q.by && byId(s, q.by), h = q.healer && byId(s, q.healer), what = DISEASES[q.k].name;
  lifeAdd(s, p, 'sick', `Lived through ${what}${n && q.nursed > 0 ? `, nursed by ${q.word === 'neighbour' ? 'a neighbour' : `${hisHer(p)} ${q.word}`} ${n.name}` : h ? `, tended by the healer ${h.name}` : ''}.`);
  if (n && q.nursed > 0) lifeAdd(s, n, 'sick', `Nursed ${q.word === 'neighbour' ? 'a neighbour' : `${hisHer(n)} ${q.back}`} ${p.name} through ${what}.`);
  if (!h || q.risk < 0.08) return;
  h.pulled = (h.pulled || 0) + 1;
  if (h.pulled !== 10 && h.pulled !== 40) return;
  const st = stOf(s, h);
  lifeAdd(s, h, 'deed', `${h.pulled} people had now risen from a bad sickness under ${hisHer(h)} care.`);
  if (isMine(kp(s, h))) log(s, h.pulled === 10 ? `${fullName(s, h)}, the healer of ${st.name}, has seen ten people through a bad sickness. Families send for ${h.sex === 'f' ? 'her' : 'him'} first now.` : `Forty people owe their lives, or say they do, to ${fullName(s, h)}, the healer of ${st.name}.`, 'mile');
}
// who sits with them: the nearest kin who is on their feet, or a neighbour if one is willing
function findNurse(s, p, res, free) {
  const ok = (q, min) => !!q && q !== p && q.settle === p.settle && free.has(q.id) && ageYears(s, q) >= min;
  const kin = (q, min, word, back) => (ok(q, min) ? { q, word, back } : null);
  const son = p.sex === 'f' ? 'daughter' : 'son', wed = p.sex === 'f';
  const mo = byId(s, p.mother), fa = byId(s, p.father), grown = ageYears(s, p) >= 16;
  const w = kin(byId(s, p.partner), 14, wed ? 'husband' : 'wife', wed ? 'wife' : 'husband');
  const got = (grown && w) || kin(mo, 14, 'mother', son) || (!grown && kin(byId(s, p.foster), 14, 'foster mother', 'foster child')) || null;
  if (got) return got;
  const child = res.filter((q) => (q.mother === p.id || q.father === p.id) && ok(q, 12)).sort((a, b) => (a.sex === 'f' ? 0 : 1) - (b.sex === 'f' ? 0 : 1) || a.born - b.born)[0];
  if (child) return { q: child, word: child.sex === 'f' ? 'daughter' : 'son', back: p.sex === 'f' ? 'mother' : 'father' };
  const f = kin(fa, 14, 'father', son);
  if (f) return f;
  const gran = [mo, fa].map((x) => x && byId(s, x.mother)).find((x) => ok(x, 14));
  if (gran) return { q: gran, word: 'grandmother', back: p.sex === 'f' ? 'granddaughter' : 'grandson' };
  const sib = res.find((q) => ((q.mother && q.mother === p.mother) || (q.father && q.father === p.father)) && ok(q, 12));
  if (sib) return { q: sib, word: sib.sex === 'f' ? 'sister' : 'brother', back: p.sex === 'f' ? 'sister' : 'brother' };
  // nobody of their own: in a village someone looks in; in a city, or when the sickness is a terror, fewer do
  if (rnd(s) >= (res.length < 40 ? 0.7 : 0.4) * (DISEASES[p.sick.k].lethal >= 0.15 ? 0.5 : 1)) return null;
  const near = res.filter((q) => q.sex === 'f' && q.job !== 'healer' && !q.tends && ok(q, 16) && !(q.nursingUntil > s.tick)).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y) || a.id - b.id)[0];
  return near ? { q: near, word: 'neighbour', back: 'neighbour' } : null;
}
function careDay(s) {
  const down = new Map();
  for (const p of s.people) {
    if (p.tends) {
      const q = byId(s, p.tends);
      if (!q || !isAbed(q) || q.settle !== p.settle) delete p.tends;
    }
    if (isAbed(p) && !p.outlaw) (down.get(p.settle) || down.set(p.settle, []).get(p.settle)).push(p);
  }
  for (const st of s.settlements) {
    const beds = down.get(st.id);
    if (!beds) {
      if (st.beds) delete st.beds;
      continue;
    }
    st.beds = beds.map((p) => p.id); // the beds the healers go round
    const res = s.people.filter((p) => p.settle === st.id);
    const free = new Set(res.filter((p) => !isAbed(p) && !p.outlaw && !(p.task && (p.task.type === 'raid' || p.task.type === 'pilgrim')) && Math.hypot(p.x - st.x, p.y - st.y) < 40).map((p) => p.id));
    const load = new Map();
    for (const p of res) if (p.tends) load.set(p.id, 1);
    let alone = 0;
    for (const p of beds.sort((a, b) => (b.sick.risk || 0) - (a.sick.risk || 0) || a.id - b.id)) {
      const now = p.sick.by && byId(s, p.sick.by);
      if (now && free.has(now.id) && now.settle === p.settle) continue;
      const n = findNurse(s, p, res, free);
      if (!n) {
        alone++;
        continue;
      }
      p.sick.by = n.q.id;
      p.sick.word = n.word;
      p.sick.back = n.back;
      if (!n.q.tends) n.q.tends = p.id;
      const m = (load.get(n.q.id) || 0) + 1;
      load.set(n.q.id, m);
      if (m >= 3) free.delete(n.q.id); // one pair of hands can mind three beds and no more
    }
    const ob = st.outbreak;
    if (ob && !ob.short && beds.length >= 6 && alone >= beds.length * 0.4) {
      ob.short = true;
      if (isMine(clanOfSt(s, st))) log(s, `${beds.length} people lie sick in ${st.name}, and ${alone} of them have nobody to sit with them.`, 'hurt');
    }
  }
  curesDay(s);
}
const dryAt = (s, x, y) => inMap(Math.floor(x), Math.floor(y)) && s.tiles[idx(Math.floor(x), Math.floor(y))] !== T.WATER;
// where the sick lie: on a pallet by the door, in the light and air, one beside another; by the hearth in winter
function bedSpot(s, p, st) {
  const h = p.home && s.buildings.find((b) => b.id === p.home && b.built);
  if (!h) {
    const at = homeSpot(s, p);
    return { tx: at.x, ty: at.y };
  }
  const x = h.x + 0.5, y = h.y + 0.5;
  if (seasonOf(s) === 3) return { tx: x, ty: y };
  const row = Math.max(0, (st.beds || []).filter((id) => { const q = byId(s, id); return q && q.home === p.home; }).indexOf(p.id));
  const by = y + 0.8 + 0.6 * Math.min(row, 3);
  return dryAt(s, x, by) ? { tx: x, ty: by } : { tx: x, ty: y };
}
// and where someone stands to tend them: at one side, a healer at the other
function bedside(s, q, side) {
  const x = q.x + side * 0.85;
  return isAbed(q) && dryAt(s, x, q.y) ? [x, q.y] : [q.x, q.y];
}
// the next bed a carer should be at: of those they mind, the one longest left
function bedOf(s, p, st) {
  const mine = (st.beds || []).map((id) => byId(s, id)).filter((q) => q && q.sick && q.sick.by === p.id && isAbed(q) && q.settle === p.settle);
  if (!mine.length) {
    delete p.tends;
    return null;
  }
  mine.sort((a, b) => (a.sick.nursed || 0) - (b.sick.nursed || 0) || a.id - b.id);
  p.tends = mine[0].id;
  return mine[0];
}
// where a healer is wanted: the worst case not yet seen, before it turns
function wantsHealer(s, h, st) {
  let best = null;
  for (const id of st.beds || []) {
    const q = byId(s, id);
    if (!q || q === h || !q.sick || !q.sick.turn || q.sick.healer || (q.sick.sent > s.tick && q.sick.sentTo !== h.id) || q.settle !== st.id || Math.hypot(q.x - st.x, q.y - st.y) > 25) continue;
    if (!best || q.sick.risk > best.sick.risk) best = q;
  }
  if (best) {
    best.sick.sent = s.tick + 80; // the others go elsewhere meanwhile
    best.sick.sentTo = h.id;
  }
  return best;
}
// what a healer's visit does, and what the healer may learn from it
function healVisit(s, c, h, q) {
  const k = q.sick ? q.sick.k : q.hurt && q.hurt.until > s.tick ? 'wound' : null;
  if (q.sick && q.sick.turn && !q.sick.healer) {
    q.sick.healer = h.id;
    q.sick.eff = healing(c, h, q.sick.k);
    h.tendedAt = s.tick;
  } else if (k === 'wound' && !q.hurt.dressed) {
    q.hurt.dressed = true;
    q.hurt.until = s.tick + Math.round((q.hurt.until - s.tick) * (1 - healing(c, h, 'wound') * 0.6));
  } else return;
  if (rnd(s) >= FIND_CURE * (c.techs.medicine ? 1.5 : 1) * (c.techs.physicians ? 1.5 : 1)) return;
  const open = Object.keys(REMEDIES).filter((id) => REMEDIES[id].for.includes(k) && !knowsCure(c, id) && (!REMEDIES[id].need || c.techs[REMEDIES[id].need]));
  if (!open.length) return;
  const id = pick(s, open);
  (c.cures = c.cures || {})[id] = { at: s.tick, who: h.name, st: stOf(s, h).name };
  lifeAdd(s, h, 'deed', `Found ${REMEDIES[id].found}.`);
  if (isMine(c)) log(s, `${fullName(s, h)}, the healer of ${stOf(s, h).name}, has ${REMEDIES[id].false ? 'taken' : 'found'} ${REMEDIES[id].found}.${REMEDIES[id].false ? ' It is widely believed.' : ''}`, 'discover');
}
// remedies pass between peoples who trade, and are forgotten when nobody is left who learned them
function curesDay(s) {
  for (const t of s.trades || []) {
    if (s.tick - t[4] >= DAY || rnd(s) >= 0.02) continue;
    const A = s.settlements[t[0] - 1], B = s.settlements[t[1] - 1];
    if (!A || !B || !A.pop || !B.pop || A.clan === B.clan) continue;
    const a = clanOfSt(s, A), b = clanOfSt(s, B);
    for (const [from, to, at] of [[a, b, B], [b, a, A]]) {
      const id = Object.keys(from.cures || {}).find((x) => REMEDIES[x] && !knowsCure(to, x) && to.techs.herbalism && (!REMEDIES[x].need || to.techs[REMEDIES[x].need]));
      if (!id) continue;
      (to.cures = to.cures || {})[id] = { at: s.tick, from: from.name, st: at.name };
      if (isMine(to)) log(s, `Traders from the ${from.name} taught the healers of ${at.name} a remedy: ${REMEDIES[id].name}.`, 'discover');
      break;
    }
  }
  const keep = new Set();
  for (const p of s.people) if (p.job === 'healer') keep.add(kp(s, p).id);
  for (const c of s.clans) {
    if (!c.cures || c.techs.writing || keep.has(c.id)) {
      if (c.healerless) delete c.healerless;
      continue;
    }
    c.healerless = c.healerless || s.tick;
    if (s.tick - c.healerless < YEAR) continue;
    const lost = Object.keys(c.cures).filter((id) => REMEDIES[id]).map((id) => REMEDIES[id].name);
    delete c.cures;
    delete c.healerless;
    if (lost.length && isMine(c)) log(s, `The last healer of the ${c.name} left no one who had learned from them, and what they knew is forgotten: ${andList(lost)}.`, 'hurt');
  }
}
// an outbreak as it stands: who is down, who has someone with them, whom a healer has seen
function outbreakNow(s, t) {
  const o = t.outbreak, beds = s.people.filter((p) => p.settle === t.id && isAbed(p));
  return { first: o.first || null, from: o.from, cases: o.cases, abed: beds.length, alone: beds.filter((p) => { const n = p.sick.by && byId(s, p.sick.by); return !n || isAbed(n); }).length, seen: beds.filter((p) => p.sick.healer).length };
}
// the Sickness part of the People screen: what is loose, what the healers know, and what has passed
function sickView(s, c, sts) {
  const ids = new Set(sts.map((t) => t.id));
  const healers = s.people.filter((p) => p.job === 'healer' && ids.has(p.settle)).sort((a, b) => (b.pulled || 0) - (a.pulled || 0) || (b.xp || 0) - (a.xp || 0));
  const now = sts.filter((t) => t.outbreak).map((t) => ({ place: t.name, name: DISEASES[t.outbreak.k].name, ill: s.people.filter((p) => p.settle === t.id && p.sick).length, dead: t.outbreak.dead, ...outbreakNow(s, t) }));
  const past = sts.flatMap((t) => (t.ills || []).map((o) => ({ ...o, place: t.name, name: DISEASES[o.k].name, ago: Math.floor(((dayOf(s) - o.end) * DAY) / YEAR) }))).sort((a, b) => b.end - a.end || b.cases - a.cases).slice(0, 8);
  return {
    now, past, healers: healers.length, best: healers.slice(0, 3).map((p) => ({ name: fullName(s, p), place: stOf(s, p).name, pulled: p.pulled || 0 })),
    cures: Object.keys(c.cures || {}).filter((id) => REMEDIES[id]).map((id) => ({ name: REMEDIES[id].name, for: REMEDIES[id].for.map((k) => (k === 'wound' ? 'wounds' : DISEASES[k].name.replace(/^(a|the) /, ''))), works: REMEDIES[id].eff > 0 || !!REMEDIES[id].spread, harm: REMEDIES[id].eff < 0, who: c.cures[id].who || null, st: c.cures[id].st || null, from: c.cures[id].from || null })),
    written: !!c.techs.writing,
  };
}
// how someone's sickness stands, for their card
function sickNote(s, p) {
  const q = p.sick;
  if (!q || !isAbed(p)) return null;
  const n = q.by && byId(s, q.by), h = q.healer && byId(s, q.healer);
  return [q.turn === 0 && !q.fatal ? 'over the worst' : q.fatal ? 'sinking' : 'lying abed', n ? `nursed by ${q.word === 'neighbour' ? 'a neighbour' : `${hisHer(p)} ${q.word}`} ${n.name}` : 'nobody to nurse them', h ? `seen by the healer ${h.name}` : null].filter(Boolean).join(', ');
}

// ---------- storage and soil ----------
// How much food a settlement can keep: baskets and skins at first, then smoked and dried stores,
// pots, and above all granaries. Anything past this rots within days.
function storeCap(s, st) {
  if (!st.pop) return 0;
  const c = clanOfSt(s, st);
  let cap = st.pop * (st.nomad ? 5 : 8);
  if (c.techs.smoking) cap += st.pop * 4;
  cap += (st.pots || 0) * 2;
  if (st.granary === undefined || s.tick % 120 === 0) st.granary = s.buildings.some((b) => b.built && b.type === 'granary' && b.settle === st.id);
  if (st.granary) cap += st.pop * 20;
  if (gifted(s, c, 'caves', 'deep')) cap *= 1.5;
  return Math.max(20, cap);
}
// Soil wears out with every harvest and comes back slowly when left alone (faster with manure from
// flocks). Worn-out fields are left fallow and farmers clear new ground.
function fertOf(s) {
  if (!s.fert || s.fert.length !== W * H) s.fert = new Array(W * H).fill(100);
  return s.fert;
}
function soilDay(s) {
  const f = fertOf(s), own = landOwner(s);
  // fields rest under three fields (or beans and fallow) and come back faster
  const rot = s.settlements.map((st) => (st.pop ? (clanOfSt(s, st).techs.rotation ? 1.5 : clanOfSt(s, st).techs.legumes ? 1 : 0.5) : 0.5));
  if (s.gifts && s.gifts.soil === 'living') s.settlements.forEach((st, k) => { if (st.pop && isMine(clanOfSt(s, st))) rot[k] *= 2; });
  for (let i = 0; i < f.length; i++) {
    if (f[i] >= 100) continue;
    const t = s.tiles[i];
    f[i] = Math.min(100, f[i] + (t === T.FIELD ? (own[i] ? rot[own[i] - 1] : 0.5) : t === T.GRASS ? 4 : 2));
  }
  // muck carted onto the infields
  for (const st of s.settlements) {
    if (!st.pop || st.nomad) continue;
    const r = infieldR(s, clanOfSt(s, st), st);
    if (!r) continue;
    for (let y = Math.max(0, Math.floor(st.y - r)); y <= Math.min(H - 1, Math.ceil(st.y + r)); y++)
      for (let x = Math.max(0, Math.floor(st.x - r)); x <= Math.min(W - 1, Math.ceil(st.x + r)); x++) {
        const i = y * W + x;
        if (s.tiles[i] === T.FIELD && f[i] < 100 && own[i] === st.id && Math.hypot(x + 0.5 - st.x, y + 0.5 - st.y) <= r) f[i] = Math.min(100, f[i] + 3);
      }
  }
  // flocks graze the fallow and manure it
  for (const st of s.settlements) {
    if (!st.pop || !st.herd || !st.pasture) continue;
    const g = grazeAt(s, st);
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const x = g.x + dx, y = g.y + dy;
        if (inMap(x, y)) f[idx(x, y)] = Math.min(100, f[idx(x, y)] + 3);
      }
  }
}

// ---------- economy ----------
// Base worth of a unit of each good, in "baskets of food". Each settlement's prices drift from these
// with its own stock and use: what is scarce there is dear there.
const BASE_PRICE = { food: 1, wood: 1, tools: 6, hides: 2, clothes: 5, pots: 3, ore: 3, stone: 2, tin: 8, salt: 3, amber: 14, dye: 10, horses: 16 };
const priceOf = (st, g) => (st.price && st.price[g]) || BASE_PRICE[g];
function tally(st, key, g, n) {
  if (!n) return;
  st[key] = st[key] || {};
  st[key][g] = (st[key][g] || 0) + n;
}
// ---- markets: from Barter on, goods are bought and sold ----
// In a settled place of a people that knows Barter, what a worker brings to the stores stays theirs
// until someone buys it. Buyers pay the going price; once a day each good's takings are shared among
// those whose goods were in the store, and what is lost (rot, breakage, goods given away) is lost by
// its owners. Goods nobody brought (snares, dues, old stock) belong to the town chest, which pays for
// public works and helps those who cannot pay. Money is never made out of nothing in a market.
// Before Barter, and in wandering bands, everything is shared and a worker's standing grows with
// the worth of what they make.
const marketOf = (s, st) => !!(st && st.pop && !st.nomad && clanOfSt(s, st).techs.barter);
// How goods change hands follows what a people knows, as it did in history:
//  0 sharing: bands share everything, and meet other bands with gifts
//  1 swaps: farming villages swap goods in kind, reckoned in grain; kin help each other and are owed a
//    favour for it; the well-off give feasts with what they cannot keep; crafts are part-time work, and
//    family land is not sold
//  2 storehouse and silver (writing, and a chief or temples to keep the stores)
//  3 coins
const STAGES = ['Sharing', 'Swaps in kind', 'Storehouse and silver', 'Coins'];
const econStage = (c) => (!c.techs.barter ? 0 : c.techs.coinage ? 3 : c.techs.writing && (c.techs.chiefdom || c.techs.temples) ? 2 : 1);
const stageOf = (s, st) => econStage(clanOfSt(s, st));
const kinW = new WeakMap(); // world -> (parent id -> their children), rebuilt each day
// The storehouse age: the chief's or the temple's storehouse takes a tenth of what everyone brings
// in, feeds those who work for it (builders, priests, healers) on rations, and pays them in silver
// from what it has over. Savings are silver, which keeps, so the rich lend to those who cannot pay at
// a fifth a year; a household that owes more than it can ever pay falls into debt bondage, working
// for its creditor, until a just ruler or one with laws proclaims the debts forgiven.
const DUES = 0.1, RATIONED = new Set(['builder', 'priest', 'healer']), INTEREST = Math.pow(1.2, 1 / 4) - 1; // a fifth a year, four days to a year
const lendW = new WeakMap(); // world -> (settlement id -> people who lend, richest first), rebuilt each day
// The age of coins: trade is easier, so peoples who both use coins trade half as much again. The
// treasury pays its builders, priests and healers a daily wage in coin instead of rations. Tenants keep
// their whole harvest and pay a fixed rent in coin (so a bad year falls on them, and rent they cannot
// pay becomes a debt to the landlord). Money is lent at an eighth a year, and where there are written
// laws nobody may be bound for debt.
const COIN_RENT = 2.4, COMMON_COIN_RENT = 1.4, COIN_INTEREST = Math.pow(1.125, 1 / 4) - 1;
const owedOf = (p) => (p.loans ? Object.values(p.loans).reduce((a, b) => a + b, 0) : 0);
// ---- unrest ----
// Each settled place of a dozen or more has a level of unrest (0-100) that drifts towards what its
// people have to complain of: hunger, living on charity, debts and debt bondage, the wealth of a few,
// heavy dues and a greedy ruler, raids and sickness, hard lives. Festivals, feasts, a just ruler, laws
// and faith calm it. An angry place riots (the storehouse is looted, the rich are robbed, houses burn,
// someone may die); with many in debt bondage the debtors rise and wipe out every debt; a just or wise
// ruler may ease the dues first. When the ruler's own seat boils over the ruler is overthrown: the
// ruling house loses its land to the landless and its place to a leader of the common people. A far
// place that is angry enough breaks away.
const GRIEF = { hunger: 'empty stores', poverty: 'living on charity', debt: 'their debts', inequality: 'the wealth of the few', burden: 'the dues they pay', fear: 'raids, outlaws and sickness', misery: 'hard lives', foreign: 'rule by strangers', faith: 'quarrels over faith', coin: 'bad money and rising prices' };
// ---- peoples and their ways ----
// Everyone belongs by birth to a people: its tongue, its gods, its customs. A place that is conquered
// keeps its own ways and resents rule by strangers, and when it can it throws them off and is a people
// again. Ways fade only with the generations: a child takes the father's ways where his people rule
// the place, else the mother's, and where the rulers' people are the most, a third of the other
// children grow up speaking the rulers' tongue. Three or four generations make a people forget.
const folkOfClan = (c) => (c && c.folk) || (c && c.id) || 1;
const folkName = (s, f) => (s.clans[f - 1] ? s.clans[f - 1].name : 'strangers');
function folkOf(s, p) {
  if (p.folk == null) {
    const st = s.settlements[(p.settle || 1) - 1];
    p.folk = folkOfClan(st && clanOfSt(s, st));
  }
  return p.folk;
}
function childFolk(s, c, mother, father) {
  const st = s.settlements[c.settle - 1], rule = folkOfClan(st && clanOfSt(s, st));
  if (father && folkOf(s, father) === rule) return rule;
  const f = folkOf(s, mother);
  if (f !== rule && st && st.folkMain === rule && rnd(s) < 0.33) return rule;
  return f;
}
const unrestWord = (u) => (u >= 70 ? 'on the brink' : u >= 50 ? 'angry' : u >= 30 ? 'uneasy' : 'calm');
function unrestDay(s) {
  const byPlace = new Map();
  for (const p of s.people) if (p.settle && ageYears(s, p) >= 16) (byPlace.get(p.settle) || byPlace.set(p.settle, []).get(p.settle)).push(p);
  for (const st of s.settlements) {
    const ad = byPlace.get(st.id) || [];
    if (!st.pop || st.nomad || st.pop < 12 || ad.length < 6) {
      st.unrest = 0;
      st.why = null;
      continue;
    }
    const c = clanOfSt(s, st);
    const g = {};
    // which peoples live here, and how many of them live under strangers
    const cf = folkOfClan(c), mix = {};
    let foreign = 0, unfree = 0;
    for (const p of ad) {
      const f = folkOf(s, p);
      mix[f] = (mix[f] || 0) + 1;
      if (f !== cf) foreign++;
      if (p.unfree) unfree++;
    }
    st.folkMix = mix;
    st.folkMain = +Object.keys(mix).sort((a, b) => mix[b] - mix[a])[0];
    st.foreign = +(foreign / ad.length).toFixed(2);
    st.unfree = unfree;
    if (st.foreign >= 0.3) {
      // captives have no say; it is the free who resent their foreign masters
      const free = (foreign - unfree) / ad.length;
      if (free >= 0.25) g.foreign = Math.min(30, 40 * free) * (c.rulerTrait === 'just' ? 0.7 : 1);
      if (st.folkMain !== cf && !st.folkTold) {
        st.folkTold = true;
        log(s, `The people of ${st.name} are ${folkName(s, st.folkMain)} by speech and custom, and resent the rule of the ${c.name}.`, 'rule');
      }
    }
    if (st.folkTold && st.folkMain === cf && st.foreign < 0.3) {
      st.folkTold = false;
      log(s, `In ${st.name} the children now speak the tongue of the ${c.name}, and the old ways are fading.`, 'rule');
    }
    if (st.hungry) g.hunger = 45;
    else if (st.food < st.pop * 3) g.hunger = 25;
    if (st.starvedAt > s.tick - DAY * 2) g.hunger = (g.hunger || 0) + 15; // people have starved to death here
    const charity = ad.filter((p) => p.alms > s.tick - DAY).length / ad.length;
    if (charity > 0.03) g.poverty = Math.min(60, charity * 150);
    const bound = ad.filter((p) => p.bond).length;
    const owing = ad.filter((p) => p.loans).length;
    if (bound || owing) g.debt = (bound / ad.length) * 300 + Math.min(10, (owing / ad.length) * 40);
    if (econStage(c) >= 1) {
      const w = ad.map((p) => Math.max(0, p.wealth || 0)).sort((a, b) => b - a), all = w.reduce((a, b) => a + b, 0);
      const top = w.slice(0, Math.max(1, Math.ceil(w.length / 10))).reduce((a, b) => a + b, 0);
      const share = all > 0 ? (100 * top) / all : 0;
      if (share > 30) g.inequality = share - 30;
    }
    let burden = 0;
    if (c.techs.chiefdom && c.ruler && c.rulerTrait === 'greedy') burden += 12;
    if (econStage(c) >= 2) burden += c.easeUntil > s.tick ? 2 : 4;
    if (c.techs.chiefdom && rankOf(s, c, st) === 0) burden += c.easeUntil > s.tick ? 2 : 4; // a village owes a tithe of its harvest
    if (burden) g.burden = burden;
    if ((st.raided && s.tick - st.raided < DAY * 2) || st.outbreak) g.fear = (st.raided && s.tick - st.raided < DAY * 2 ? 10 : 0) + (st.outbreak ? 8 : 0);
    if ((s.bands || []).some((b) => b.lastRob > s.tick - DAY * 2 && Math.hypot(b.x - st.x, b.y - st.y) < 22)) g.fear = (g.fear || 0) + 4; // outlaws on the roads
    if (st.faithClash) g.faith = 8; // two faiths, each strong, in one town
    if (coinOf(c) < 0.85 && st.pop >= 12 && marketOf(s, st)) g.coin = Math.min(20, (0.85 - coinOf(c)) * 60 + (c.debasedAt > s.tick - YEAR * 3 ? 6 : 0)); // bad money: prices rise, wages do not
    const poorer = ad.slice().sort((a, b) => (a.wealth || 0) - (b.wealth || 0)).slice(0, Math.ceil(ad.length / 2));
    const mood = poorer.reduce((n, p) => n + (p.content ?? 50), 0) / poorer.length;
    if (mood < 55) g.misery = (55 - mood) * 0.8;
    // people get used to a hard lot: what has always been so angers them far less than what has got worse
    // (hunger, fear and bondage never stop stinging; two faiths side by side learn to live together)
    const first = !st.wont;
    st.wont = st.wont || {};
    for (const k of ['poverty', 'inequality', 'burden', 'misery', 'faith']) {
      const v = g[k] || 0, was = first ? v : st.wont[k] || 0;
      if (v) g[k] = 0.35 * v + 0.65 * Math.max(0, v - was);
      st.wont[k] = +(was + (v - was) * 0.1).toFixed(1);
      if (!g[k]) delete g[k];
    }
    let calm = 0;
    if (st.cowed > s.tick) calm += 12; // after a riot: the ringleaders punished, and grain handed out
    calm += 10 * feastGlow(s, st);
    if (c.ruler && c.rulerTrait === 'just') calm += 8;
    if (c.techs.law) calm += 3;
    if (st.cathedral) calm += 6;
    if (st.aleDay >= 0.15) calm += 3; // a mug of ale at the end of the day
    if (st.barrow) calm += 2; // the ancestors lie close by, and watch
    calm += Culture.calm(st, c); // old songs sung together, and stones that say who they are
    if (st.feast > 0) calm += 5;
    if (c.easeUntil > s.tick) calm += 8;
    const pi = ad.filter((p) => p.piety != null);
    if (pi.length && pi.reduce((n, p) => n + p.piety, 0) / pi.length > 60) calm += 3;
    const target = Math.max(0, Object.values(g).reduce((a, b) => a + b, 0) - calm);
    st.grief = { ...Object.fromEntries(Object.entries(g).map(([k, v]) => [k, Math.round(v)])), calm };
    st.unrest = +((st.unrest || 0) + (Math.min(100, target) - (st.unrest || 0)) * 0.3).toFixed(1);
    st.why = Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 2).filter(([, v]) => v >= 5).map(([k]) => k);
    const why = st.why.map((k) => GRIEF[k]).join(' and ') || 'their lot';
    const u = st.unrest;
    if (u >= 35 && !(st.grumbleAt > s.tick - YEAR * 2)) {
      st.grumbleAt = s.tick;
      log(s, `The people of ${st.name} grumble about ${why}.`, 'rule');
    }
    if (u < 45 || s.tick < (st.riotAt || 0) + DAY * 3) continue;
    // a just or wise ruler, or one with laws, may ease the dues before it comes to blows
    const r = rulerOf(s, c);
    if (r && c.techs.chiefdom && !(c.easeUntil > s.tick) && (c.rulerTrait === 'just' || c.rulerTrait === 'wise' || c.techs.law) && rnd(s) < 0.25) {
      c.easeUntil = s.tick + YEAR * 2;
      log(s, `${c.rulerTitle || 'Chief'} ${r.name} eased the dues to calm the people of ${st.name}.`, 'rule');
      continue;
    }
    if (u >= 60 && bound && rnd(s) < 0.35) debtRevolt(s, st, ad);
    else if (u >= 50 && rnd(s) < 0.3) riot(s, st, ad, why);
  }
  for (const c of livingClans(s)) rebellion(s, c);
}
function riot(s, st, ad, why) {
  st.riotAt = s.tick;
  st.riots = (st.riots || 0) + 1;
  const rich = ad.slice().sort((a, b) => (b.wealth || 0) - (a.wealth || 0)), poor = rich.slice(Math.floor(rich.length / 2));
  let loot = Math.max(0, st.chest || 0) * 0.5;
  st.chest = (st.chest || 0) - loot;
  for (const p of rich.slice(0, Math.max(1, Math.ceil(rich.length / 10)))) {
    const t = Math.max(0, p.wealth || 0) * 0.25;
    p.wealth -= t;
    loot += t;
  }
  for (const p of poor) p.wealth = (p.wealth || 0) + loot / poor.length;
  st.food *= 0.9; // trampled and spoilt
  const home = s.buildings.find((b) => b.built && b.owner === rich[0].id);
  const burnt = burnSome(s, st, home ? home.x : st.x, home ? home.y : st.y, st.pop > 60 ? 2 : 1, 'riot');
  let dead = null;
  if (rnd(s) < 0.3) {
    dead = rich[Math.floor(rnd(s) * Math.min(rich.length, 4))];
    if (dead) die(s, dead, 'wounds taken in a riot');
  }
  st.unrest = Math.max(0, st.unrest - 25);
  st.cowed = s.tick + YEAR * 2;
  log(s, `A riot broke out in ${st.name} over ${why}. The storehouse was looted${burnt ? ` and ${burnt === 1 ? 'a house' : 'houses'} burned` : ''}${dead ? `, and ${dead.name} was killed` : ''}.`, 'war');
  histMark(s, 'unrest', `Riot in ${st.name}`);
}
function debtRevolt(s, st, ad) {
  let n = 0, all = 0;
  for (const p of ad) {
    if (!p.loans) continue;
    if (p.bond) n++;
    all += owedOf(p);
    delete p.loans;
    delete p.bond;
  }
  st.riotAt = s.tick;
  st.riots = (st.riots || 0) + 1;
  st.unrest = Math.max(0, st.unrest - 40);
  st.cowed = s.tick + YEAR * 2;
  burnSome(s, st, st.x, st.y, 1);
  log(s, `The debtors of ${st.name} rose up and burned the tallies of what they owed. ${Math.round(all)} in debts was wiped out and ${n} bondsmen went free.`, 'war');
  histMark(s, 'unrest', `Debt revolt in ${st.name}`);
}
// when the ruler's own seat boils over, or most of the people are angry, the ruler falls
function rebellion(s, c) {
  const r = rulerOf(s, c);
  if (!r || !c.techs.chiefdom || s.tick < (c.rebelAt || 0)) return;
  const mine = s.settlements.filter((t) => t.clan === c.id && t.pop && !t.nomad);
  if (!mine.length) return; // a band in tents has no towns to rise
  const seat = stOf(s, r), pop = mine.reduce((n, t) => n + t.pop, 0);
  const angry = mine.filter((t) => (t.unrest || 0) >= 50).reduce((n, t) => n + t.pop, 0);
  // (a horde's chief in his tents is not overthrown by the farmers he rules: they can only rise and break away)
  if (seat.steppe || !((seat.unrest || 0) >= 70 || angry >= pop * 0.4) || rnd(s) > 0.25) {
    // a conquered place, still of another people, rises against the strangers when it is angry enough
    for (const t of mine) {
      if (t === seat || (t.unrest || 0) < 50 || !t.folkMain || t.folkMain === folkOfClan(c) || (t.foreign || 0) < 0.5 || rnd(s) > 0.06) continue;
      if (freePeople(s, c, t)) return;
    }
    // a far, angry place may go its own way instead
    for (const t of mine) {
      if (t === seat || (t.unrest || 0) < 70 || mine.length < 3 || Math.hypot(t.x - seat.x, t.y - seat.y) < 30 || rnd(s) > 0.08) continue;
      const n = newClan(s, c.id);
      n.god = c.god;
      t.clan = n.id;
      t.unrest = 30;
      s.rel = s.rel || {};
      s.rel[relKey(c, n)] = { t: 0.6, truce: 0, raids: 0, taken: 0 };
      c.rebelAt = s.tick + YEAR;
      log(s, `${t.name}, angry at ${GRIEF[(t.why || [])[0]] || 'its lot'}, threw off the rule of ${r.name}. Its people now call themselves the ${n.name}.`, 'rule');
      histMark(s, 'unrest', `${t.name} broke away from the ${c.name}`);
      return;
    }
    return;
  }
  // the house falls: its land goes to the landless, its place to a leader of the common people
  const old = r.name, title = c.rulerTitle || 'Chief', house = new Set([r.id, ...(c.nobles || [])]);
  const people = s.people.filter((p) => inClan(s, c, p) && ageYears(s, p) >= 16);
  const commons = people.filter((p) => !house.has(p.id) && p.settle === seat.id);
  if (!commons.length) return;
  const leader = commons.slice().sort((a, b) => respect(s, b) - respect(s, a) - ((b.wealth || 0) - (a.wealth || 0)) * 0.02)[0];
  const F = s.fieldOwner || {}, landless = people.filter((p) => !house.has(p.id)).filter((p) => !Object.values(F).includes(p.id));
  let k = 0, fields = 0;
  if (landless.length) for (const key in F) if (house.has(F[key])) {
    F[key] = landless[k++ % landless.length].id;
    fields++;
  }
  let seized = 0;
  for (const id of house) {
    const q = byId(s, id);
    if (!q || !(q.wealth > 0)) continue;
    seized += q.wealth * 0.5;
    q.wealth *= 0.5;
  }
  const poor = people.filter((p) => !house.has(p.id)).sort((a, b) => (a.wealth || 0) - (b.wealth || 0)).slice(0, Math.ceil(people.length / 2));
  for (const p of poor) p.wealth = (p.wealth || 0) + seized / Math.max(1, poor.length);
  for (const p of people) {
    delete p.loans;
    delete p.bond;
  }
  const killed = rnd(s) < 0.4;
  if (killed) die(s, r, 'wounds taken in the uprising');
  c.fell = killed ? 'killed in an uprising' : 'overthrown by the people';
  c.came = 'raised up by the people';
  c.regent = c.minorSince = null;
  c.hold = 45;
  c.ruler = leader.id;
  c.rulerSince = s.tick;
  c.rulerTrait = traitOf(s, leader);
  c.rulerTitle = titleOf(s, c, leader);
  c.house = leader.name;
  c.reign = 1;
  c.nobles = [];
  c.rebelAt = s.tick + YEAR * 3;
  c.easeUntil = s.tick + YEAR; // the new ruler starts by easing the dues
  for (const t of mine) t.unrest = Math.max(0, (t.unrest || 0) - 50);
  log(s, `The people of ${seat.name} rose against ${title} ${old}${killed ? ', who was killed' : ', who fled'}. ${leader.name} now leads the ${c.name}${fields ? `; the old house's ${fields} field${fields === 1 ? '' : 's'} went to the landless` : ''}, and every debt was wiped out.`, 'rule');
  histMark(s, 'unrest', `${leader.name} overthrew ${title} ${old}`);
  Culture.overthrown(s, c, old);
}
// a place of another people throws off its rulers: it rejoins its own people if they live near, or
// becomes that people again under its old name
function freePeople(s, c, t) {
  const f = t.folkMain, kin = livingClans(s).find((o) => o !== c && folkOfClan(o) === f && s.settlements.some((u) => u.clan === o.id && u.pop && Math.hypot(u.x - t.x, u.y - t.y) < 70));
  const old = s.clans[f - 1];
  let n = kin;
  if (!n) {
    if (old && !livingClans(s).includes(old)) {
      // the old people rises again, having learned what its masters knew
      n = old;
      for (const k in c.techs) n.techs[k] = true;
      n.ruler = null;
      n.nobles = [];
      delete n.lord;
      n.rebelAt = 0;
    } else {
      n = newClan(s, c.id);
      n.folk = f;
      n.god = old ? old.god : c.god;
    }
  }
  t.clan = n.id;
  t.unrest = 25;
  t.conquered = null;
  t.folkTold = false;
  s.rel = s.rel || {};
  s.rel[relKey(c, n)] = { t: 0.6, truce: 0, raids: 0, taken: 0 };
  c.rebelAt = s.tick + YEAR;
  log(s, kin ? `${t.name} rose against the ${c.name} and went back to its own people, the ${n.name}.` : `${t.name} rose against the ${c.name}. Its people, who never forgot their own tongue and gods, are the ${n.name} once more.`, 'rule');
  histMark(s, 'unrest', `${t.name} threw off the ${c.name}`);
  Culture.recall(s, n, 'free', { foe: c });
  return true;
}
// ---- captives ----
// Raiders and armies carry off captives, mostly young women and children, to work for the households
// of the victors (the ruler takes the first of them). A captive earns nothing for themself: what they
// make belongs to their master, who feeds them. They pass to the master's heir, and are freed in time:
// by law in the seventh year, else when a master chooses to. Their children are born free. Where many
// are held, they may rise against their masters and flee home.
const CAPTIVE_YEARS = 7;
const masterOf = (s, p) => (p.unfree ? byId(s, p.unfree.m) : null);
function takeCaptives(s, to, home, ca, n) {
  if (!ca.techs.farming || n < 1 || !home || !home.pop) return 0;
  const cb = clanOfSt(s, to), house = new Set([cb.ruler, ...(cb.nobles || [])]);
  const pool = s.people.filter((p) => p.settle === to.id && !house.has(p.id) && !p.unfree && (() => {
    const a = ageYears(s, p);
    return p.sex === 'f' ? a >= 6 && a < 36 : a >= 6 && a < 14;
  })());
  if (!pool.length) return 0;
  const masters = s.people.filter((p) => p.settle === home.id && !p.unfree && ageYears(s, p) >= 20).sort((a, b) => (b.wealth || 0) - (a.wealth || 0)).slice(0, 4);
  const ruler = rulerOf(s, ca);
  if (ruler && ruler.settle === home.id && !masters.includes(ruler)) masters.unshift(ruler);
  if (!masters.length) return 0;
  const F = s.fieldOwner || {};
  let k = 0;
  for (const p of pool.sort(() => rnd(s) - 0.5).slice(0, n)) {
    unwed(s, p, false);
    p.partner = null;
    for (const key in F) if (F[key] === p.id) F[key] = 0;
    delete p.loans;
    delete p.bond;
    cancel(p);
    p.carry = null;
    p.settle = home.id;
    p.home = null;
    p.job = null;
    p.unfree = { m: masters[k % masters.length].id, at: s.tick, from: to.name };
    p.task = { type: 'homeward', tx: home.x + (rnd(s) - 0.5) * 2, ty: home.y + (rnd(s) - 0.5) * 2 };
    p.path = null;
    // small children go with their mothers
    for (const q of s.people) if (q.mother === p.id && q.settle === to.id && ageYears(s, q) < 6) {
      q.settle = home.id;
      q.home = null;
      q.task = { type: 'homeward', tx: p.task.tx, ty: p.task.ty };
      q.path = null;
    }
    k++;
  }
  s.captives = (s.captives || 0) + k;
  ca.captives = (ca.captives || 0) + k;
  return k;
}
function captivesDay(s) {
  const law = new Map(), byPlace = new Map();
  for (const p of s.people) {
    if (!p.unfree) continue;
    const st = s.settlements[p.settle - 1], c = st && clanOfSt(s, st);
    let m = masterOf(s, p);
    // the master is gone: the captive passes to the heir, or goes free
    if (!m || m.settle !== p.settle) {
      const heir = m ? null : s.people.find((q) => q.settle === p.settle && !q.unfree && ageYears(s, q) >= 16 && (q.partner === p.unfree.m || q.father === p.unfree.m || q.mother === p.unfree.m));
      if (heir && rnd(s) < 0.7) {
        p.unfree.m = heir.id;
        m = heir;
      } else {
        freeCaptive(s, p, c, 'master');
        continue;
      }
    }
    if (!law.has(c.id)) law.set(c.id, !!c.techs.law);
    const years = (s.tick - p.unfree.at) / YEAR;
    if ((law.get(c.id) && years >= CAPTIVE_YEARS) || rnd(s) < 0.008) {
      freeCaptive(s, p, c, law.get(c.id) && years >= CAPTIVE_YEARS ? 'law' : 'gift');
      continue;
    }
    (byPlace.get(st.id) || byPlace.set(st.id, []).get(st.id)).push(p);
  }
  // where many are held, they may rise
  for (const [id, caps] of byPlace) {
    const st = s.settlements[id - 1], c = clanOfSt(s, st);
    const grown = caps.filter((p) => ageYears(s, p) >= 14);
    const adults = s.people.filter((p) => p.settle === id && ageYears(s, p) >= 16).length;
    if (grown.length < 5 || grown.length < adults * 0.12) continue;
    const q = 0.004 * (grown.length / Math.max(1, adults) / 0.12) * (c.rulerTrait === 'greedy' ? 1.5 : 1);
    if (rnd(s) < q) captiveRevolt(s, st, c, grown);
  }
}
function freeCaptive(s, p, c, how) {
  delete p.unfree;
  p.content = Math.max(p.content ?? 50, 55);
  c.freedTold = c.freedTold || {};
  if (!c.freedTold[how]) {
    c.freedTold[how] = true;
    log(s, how === 'law' ? `${p.name}, a captive among the ${c.name}, was set free in the seventh year, as the law says.` : how === 'master' ? `${p.name}, a captive among the ${c.name}, went free when no heir claimed them.` : `${p.name}, a captive among the ${c.name}, was set free by their master.`, 'rule');
  }
}
function captiveRevolt(s, st, c, caps) {
  let deadC = 0, deadM = 0;
  const masters = new Set(caps.map((p) => p.unfree.m));
  for (const id of masters) {
    const m = byId(s, id);
    if (m && rnd(s) < 0.3) {
      die(s, m, `the captives' rising in ${st.name}`);
      deadM++;
    }
  }
  let fled = 0, to = null;
  for (const p of caps) {
    if (!s.people.includes(p)) continue;
    if (rnd(s) < 0.25) {
      die(s, p, `the captives' rising in ${st.name}`);
      deadC++;
      continue;
    }
    // home to their own people if they live near enough, else to any other people
    const f = folkOf(s, p);
    const dest = s.settlements.filter((t) => t.pop && !t.nomad && t.clan !== st.clan && Math.hypot(t.x - st.x, t.y - st.y) < 80).sort((a, b) => (folkOfClan(clanOfSt(s, b)) === f) - (folkOfClan(clanOfSt(s, a)) === f) || Math.hypot(a.x - st.x, a.y - st.y) - Math.hypot(b.x - st.x, b.y - st.y))[0];
    delete p.unfree;
    if (!dest) continue;
    cancel(p);
    p.settle = dest.id;
    p.home = null;
    p.job = null;
    p.task = { type: 'homeward', tx: dest.x + (rnd(s) - 0.5) * 2, ty: dest.y + (rnd(s) - 0.5) * 2 };
    p.path = null;
    fled++;
    to = to || dest;
  }
  st.unrest = Math.max(st.unrest || 0, 40);
  log(s, `The captives in ${st.name} rose against their masters${deadM ? `, killing ${deadM} of them` : ''}.${fled ? ` ${fled} fled${to ? ` to ${to.name}` : ''}` : ''}${deadC ? `${fled ? ', and' : ''} ${deadC} died in the fighting` : ''}.`, 'rule');
  histMark(s, 'unrest', `Captives rose in ${st.name}`);
}
// ---- land and rent ----
// The harvest needs every hand. Ripe grain left standing sheds its seed, falls over in the rain and
// feeds the birds, faster in autumn and all of it once the snow comes. When the grain stands ripe
// longer than the farmers can manage, everyone goes out to the fields, children and old folk too, and
// other work waits. A place short of hands, its men away with the levy or half of it sick, loses grain.
const OVERRIPE = [1.3, 1.3, 1.8, 2.6]; // how fast ripe grain spoils, per tenth of a growth step, each season
const RIPE_KEEP = 110; // ripe this long (res above 100) loses nothing yet
const RIPE_CALL = 106; // standing ripe this long, the fields need more hands
const ripeLeft = (r) => (r <= RIPE_KEEP ? 1 : Math.max(0, 1 - (r - RIPE_KEEP) / (200 - RIPE_KEEP)));
// Weeds: a growing crop is hoed twice while it stands green, once when it is young and again as it
// grows tall, or the weeds take a share of it. The farmers hoe first; anyone with an hour free may
// lend a hand.
const HOE_FROM = 25, HOE_AGAIN = 60, HOE_TO = 95; // how far grown a crop is when it needs the hoe, the second time, and when it is too late
const WEEDS = [0.7, 0.88, 1]; // what a field yields, hoed not at all, once and twice
const HOE_WORK = +(process.env.HOE_WORK || 30); // ticks of work to hoe a field
const IDLE_W = +(process.env.IDLE_W || 0.35); // how readily someone of working age sits idle with the stores full (was 0.8)
const HOE_W = +(process.env.HOE_W || 1.2); // how readily someone takes up the hoe (farmers three times as readily)
// A crop is a great deal more than an afternoon's work. Before the seed goes in the stubble is dug
// over or ploughed and harrowed, and the seed is covered against the birds; at harvest the grain is
// cut with the sickle, bound into sheaves and stooked to dry before it is carted home; and all
// winter the sheaves are beaten out with the flail on the threshing floor, for grain still in the ear
// cannot go to the quern or the mill. What a field yields is the same as ever: it simply takes the
// hands it always took, so in a farming village most of a working day goes on the land.
const SOW_WORK = +(process.env.SOW_WORK || 70); // ticks to dig or plough a field over, sow and harrow it (was 12)
const REAP_WORK = +(process.env.REAP_WORK || 55); // ticks to cut a field, bind and stook the sheaves (was 12)
const FIELD_W = +(process.env.FIELD_W || 1.5); // how readily someone goes out to sow or reap their fields, whatever is in the store
const THRESH_WORK = +(process.env.THRESH_WORK || 30); // ticks of a spell at the flail
const THRESH_UNIT = +(process.env.THRESH_UNIT || 2.5); // grain beaten out of the sheaves in one spell
// The beasts are every household's work, not only the herders'. Somebody milks the cows and ewes
// morning and evening, and in winter, with the beasts in the byre, carries them their fodder and
// mucks them out. And the fodder has to be got in: in summer, while the flocks are up on the hill
// pastures, everyone turns out to mow the home meadows and make hay. A herd with too little hay
// gives little milk through the winter.
const TEND_W = +(process.env.TEND_W || 0.6); // how readily someone goes to milk and fodder the beasts
const HAY_W = +(process.env.HAY_W || 1.4); // how readily someone goes haymaking in summer while the ricks are short
const HAY_PER = +(process.env.HAY_PER || 4); // hay each beast needs to see it through the winter
const HAY_WORK = 30, HAY_UNIT = 4; // ticks of mowing, and the hay it makes
const hayWant = (st) => (st.beasts && !st.steppe ? BEAST_KINDS.reduce((n, k) => n + (st.beasts[k] || 0) * BEASTS[k].hay, 0) : st.herd || 0) * HAY_PER;
const BERRY_W = +(process.env.BERRY_W || 2.5); // how much farther a fed farming household walks to its crop than to the berries
const BERRY_R = +(process.env.BERRY_R || 12); // how far a fed farming household goes for berries (the hungry go 30)
// the grain still in the sheaf, and the threshed grain ready for the quern
const sheavesOf = (st) => Math.min(st.sheaves || 0, st.grain || 0);
const threshedOf = (st) => Math.max(0, (st.grain || 0) - sheavesOf(st));
const sowW = new WeakMap(); // how many fields of each place lie bare waiting for the seed, counted every growth step
const sowCount = (s, st) => {
  const c = sowW.get(s);
  return (c && c.get(st.id)) || 0;
};
// the fields hoed this crop (a world from before hoeing counts its growing crops as hoed)
function hoedOf(s) {
  if (!s.hoed) {
    s.hoed = {};
    for (let i = 0; i < W * H; i++) if (s.tiles[i] === T.FIELD && s.res[i] > 0 && s.res[i] < 100) s.hoed[i] = 2;
  }
  return s.hoed;
}
// a crop wants the hoe now
const wantsHoe = (r, h) => r >= HOE_FROM && r < HOE_TO && (h || 0) < (r >= HOE_AGAIN ? 2 : 1);
const weedW = new WeakMap(); // the fields of each place that want hoeing, rebuilt with every growth step
function weedyFields(s, st) {
  const c = weedW.get(s);
  return (c && c.by.get(st.id)) || [];
}
function weedNear(s, st, p, r) {
  const hoed = hoedOf(s);
  let best = null, bd = r;
  for (const i of weedyFields(s, st)) {
    if (claimed.has(i) || s.tiles[i] !== T.FIELD || !wantsHoe(s.res[i], hoed[i])) continue;
    const x = i % W, y = (i / W) | 0, d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
    if (d < bd && (reach === null || regionAt(s, x + 0.5, y + 0.5) === reach)) {
      bd = d;
      best = { type: 'hoe', tx: x + 0.5, ty: y + 0.5, i };
    }
  }
  return best;
}
const reapW = new WeakMap(); // the ripe fields of each place, rebuilt with every growth step
function ripeFields(s, st) {
  let c = reapW.get(s);
  const blk = Math.floor(s.tick / GROW_EVERY);
  if (!c || c.blk !== blk) {
    // not built this step (a world just loaded): look over the ground
    c = { blk, by: new Map() };
    const land = landOwner(s);
    for (let i = 0; i < W * H; i++) if (s.tiles[i] === T.FIELD && s.res[i] >= 100 && land[i]) {
      let a = c.by.get(land[i]);
      if (!a) c.by.set(land[i], (a = []));
      a.push(i);
    }
    reapW.set(s, c);
  }
  return c.by.get(st.id) || [];
}
// the nearest ripe field of this place that nobody is on its way to
function ripeNear(s, st, p, r) {
  let best = null, bd = r;
  for (const i of ripeFields(s, st)) {
    if (claimed.has(i) || s.tiles[i] !== T.FIELD || s.res[i] < 100) continue;
    const x = i % W, y = (i / W) | 0, d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
    if (d < bd && (reach === null || regionAt(s, x + 0.5, y + 0.5) === reach)) {
      bd = d;
      best = { type: 'farm', tx: x + 0.5, ty: y + 0.5, i, reapOnly: true };
    }
  }
  return best;
}
// grain lost in the fields this year, and why
function grainLost(s, st, n, why) {
  if (!st || !(n > 0)) return;
  st.shed = (st.shed || 0) + n;
  if (why) st.shedWhy = why;
  const all = st.shed + (st.reaped || 0);
  if (st.shedTold === Math.floor(s.tick / YEAR) || st.shed < 15 || st.shed < all * 0.15 || !st.pop) return;
  st.shedTold = Math.floor(s.tick / YEAR);
  const part = st.shed >= all * 0.45 ? 'Half' : st.shed >= all * 0.3 ? 'A third' : st.shed >= all * 0.22 ? 'A quarter' : 'A fifth';
  const w = st.shedWhy;
  const because = w === 'war' ? 'the men were away with the levy and there were not hands enough to bring it in'
    : w === 'sick' ? 'so many lay sick at harvest time that there was no one to cut it'
    : w === 'winter' ? 'the snow came before it was all cut'
    : 'there were not hands enough to bring it in before it spoiled';
  log(s, `${part} of the harvest of ${st.name} was lost in the fields: ${because}.`, 'hurt');
}
// why the ripe grain is waiting: the levy, sickness, or simply too few people
function shortWhy(s, st) {
  let away = 0, sick = 0, n = 0;
  for (const p of s.people) {
    if (p.settle !== st.id) continue;
    n++;
    if (p.task && p.task.type === 'raid') away++;
    if (p.sick) sick++;
  }
  return away >= 3 && away >= n * 0.08 ? 'war' : sick >= n * 0.15 ? 'sick' : seasonOf(s) === 3 ? 'winter' : 'few';
}
// after each growth step: which places have grain waiting too long, and call everyone out
function harvestCalls(s, by) {
  for (const [id, a] of by) {
    const st = s.settlements[id - 1];
    if (!st || !st.pop || st.nomad) continue;
    let waiting = 0;
    for (const i of a) if (s.res[i] >= RIPE_CALL) waiting++;
    if (waiting >= 2 && waiting >= a.length * 0.2) {
      if (!(st.reapCall > s.tick)) {
        st.reapWhy = shortWhy(s, st);
        if (!s.reapTold && st.pop >= 12) {
          s.reapTold = true;
          log(s, `The grain stands ripe in the fields of ${st.name} and the farmers cannot cut it all in time. Everyone goes out to bring in the harvest, children and old folk too, and all other work waits.`, 'farm');
        }
      }
      st.reapCall = s.tick + 40;
    }
  }
}

// Once a people trades in a market, fields are owned. The fields a place already had are shared out
// among its households (the ruling house keeps a quarter of the fields at its seat), and new ground
// belongs to whoever breaks it. Whoever farms another household's field gives the owner a third of the
// harvest as rent; common land pays a fifth to the town chest. Land passes to a widow or widower, else
// is shared among the children (a noble house's goes whole to the eldest), and land with no heir goes
// to the ruler or back to the town. A household that cannot pay its way sells a field to whoever can
// afford it, and the rich buy common land from the town, so over the years land gathers in fewer hands.
const RENT = 1 / 3, COMMON_RENT = 0.2, LAND_PRICE = 30;
const fieldsOf = (s) => s.fieldOwner || (s.fieldOwner = {});
// does the owner belong to the same household as this person
function ownHouse(s, p, o) {
  if (o === p.id || o === p.partner) return true;
  const w = payerOf(s, p);
  return !!w && (o === w.id || o === w.partner);
}
// a harvest is brought in: the farmer keeps it, less the rent if the field is another's
function reap(s, st, p, n, i) {
  const F = fieldsOf(s);
  let o = F[i];
  if (o > 0 && !byId(s, o)) o = F[i] = 0; // an owner long gone: common land
  st.harvToday = (st.harvToday || 0) + n;
  if (o == null || ownHouse(s, p, o)) return made(s, st, p, 'food', n);
  if (stageOf(s, st) === 3) {
    // a fixed rent in coin, whatever the harvest: what the tenant cannot pay is owed to the landlord
    made(s, st, p, 'food', n);
    const q = o > 0 && byId(s, o), lord = q && q.estate === st.id; // a lord's estate pays him the old common rent
    const w = payerOf(s, p) || p, due = (o && !lord ? COIN_RENT : COMMON_COIN_RENT) / (st.fewHands ? handsPay(s, st) : 1), paid = Math.min(due, Math.max(0, w.wealth || 0));
    w.wealth = (w.wealth || 0) - paid;
    if (q) {
      earn(q, paid);
      if (due > paid && !lord) (w.loans = w.loans || {})[q.id] = (w.loans[q.id] || 0) + due - paid;
    } else st.chest = (st.chest || 0) + paid;
    st.tenToday = (st.tenToday || 0) + n;
    st.rentToday = (st.rentToday || 0) + due;
    return;
  }
  const rent = (n * (o && !(o > 0 && st.holder === o) ? RENT : COMMON_RENT)) / (st.fewHands ? handsPay(s, st) : 1); // a landlord, or the temple, takes a third; a lord on his estate what the town took (less when tenants are scarce)
  made(s, st, p, 'food', n - rent);
  st.food += rent; // the common land's share is the chest's, as nobody holds a claim on it
  tally(st, 'mk', 'food', rent);
  if (o > 0) addClaim(st, 'food', o, rent);
  st.tenToday = (st.tenToday || 0) + n;
  st.rentToday = (st.rentToday || 0) + rent;
}
// who owns which fields, by owner, for the day
function landIndex(s) {
  const F = fieldsOf(s), by = new Map(), common = new Map(), temple = new Map(), own = landOwner(s);
  for (const k in F) {
    const i = +k;
    if (s.tiles[i] !== T.FIELD && s.tiles[i] !== T.GRASS) {
      delete F[k]; // built over or grown back into wood
      continue;
    }
    if (s.tiles[i] !== T.FIELD) continue; // resting fallow: still theirs, but not counted
    const o = F[k];
    if (o > 0) (by.get(o) || by.set(o, []).get(o)).push(i);
    else if (o < 0) (temple.get(-o) || temple.set(-o, []).get(-o)).push(i); // the temple's land
    else if (own[i]) (common.get(own[i]) || common.set(own[i], []).get(own[i])).push(i);
  }
  return { by, common, temple };
}
// the first day a place has a market, its fields are shared out
function shareLand(s, st, res) {
  st.landShared = true;
  const F = fieldsOf(s), own = landOwner(s), r = Math.ceil(terrRadius(st)) + 2, tiles = [];
  for (let y = Math.max(0, Math.floor(st.y - r)); y <= Math.min(H - 1, Math.ceil(st.y + r)); y++)
    for (let x = Math.max(0, Math.floor(st.x - r)); x <= Math.min(W - 1, Math.ceil(st.x + r)); x++) {
      const i = y * W + x;
      if (own[i] === st.id && s.tiles[i] === T.FIELD && F[i] == null) tiles.push(i);
    }
  const heads = res.filter((p) => ageYears(s, p) >= 16 && (p.sex === 'm' || !p.partner || !res.some((q) => q.id === p.partner)));
  if (!tiles.length || !heads.length) return;
  tiles.sort((a, b) => Math.hypot((a % W) - st.x, ((a / W) | 0) - st.y) - Math.hypot((b % W) - st.x, ((b / W) | 0) - st.y));
  const c = clanOfSt(s, st), ruler = c.techs.chiefdom ? rulerOf(s, c) : null;
  let k = 0;
  for (let j = 0; j < tiles.length; j++) {
    if (ruler && ruler.settle === st.id && j % 4 === 3) F[tiles[j]] = ruler.id; // crown land
    else F[tiles[j]] = heads[k++ % heads.length].id;
  }
  if (tiles.length >= 4) log(s, `The fields of ${st.name} were shared out among its ${heads.length} households${ruler && ruler.settle === st.id ? `, and a quarter kept for the house of ${c.house}` : ''}.`, 'farm');
}
// each day: fields change hands when a household cannot pay its way, and the rich buy common land
function landDay(s, st, adults, L) {
  st.rent = Math.round(st.rentToday || 0);
  st.tenancy = st.harvToday > 0 ? Math.round((100 * (st.tenToday || 0)) / st.harvToday) : null;
  st.harv = st.harvToday || 0;
  st.ten = st.tenToday || 0;
  st.rentToday = st.harvToday = st.tenToday = 0;
  templeLand(s, st, L);
  if (adults.length < 2 || stageOf(s, st) < 2) return; // family land is not sold until there is silver to buy it
  const F = fieldsOf(s), price = LAND_PRICE * priceOf(st, 'food');
  const rich = adults.slice().sort((a, b) => (b.wealth || 0) - (a.wealth || 0));
  const sell = (i, from, to) => {
    F[i] = to.id;
    to.wealth -= price;
    if (from) earn(from, price);
    else st.chest = (st.chest || 0) + price;
    const a = L.by.get(to.id) || L.by.set(to.id, []).get(to.id);
    a.push(i);
    st.landSold = (st.landSold || 0) + 1;
  };
  // a household that lived on charity yesterday sells a field, to whoever has the money
  const poor = adults.filter((p) => p.alms > s.tick - DAY && (L.by.get(p.id) || []).length);
  for (const p of poor.slice(0, 2)) {
    const buyer = rich.find((q) => !ownHouse(s, q, p.id) && (q.wealth || 0) >= price * 1.5);
    if (!buyer) break;
    const mine = L.by.get(p.id), i = mine.pop();
    sell(i, p, buyer);
    if (!st.landSaleTold) {
      st.landSaleTold = true;
      log(s, `${p.name} of ${st.name}, unable to pay for bread, sold a field to ${buyer.name}.`, 'farm');
    }
  }
  // the town sells common land to those who can afford it
  const common = L.common.get(st.id) || [];
  if (common.length && (rich[0].wealth || 0) >= price * 3) sell(common.pop(), null, rich[0]);
  // when one household holds a third of a place's land, the chronicle says so
  const mine = (L.by.get(rich[0].id) || []).length, all = st.fields || 0;
  if (!st.landLordTold && all >= 12 && mine >= all / 3) {
    st.landLordTold = true;
    log(s, `A third of the fields around ${st.name} now belong to ${rich[0].name}, and others farm them for rent.`, 'farm');
  }
}
// In a village that swaps in kind, wealth is grain and goods that will not keep for ever: a household
// with more than it needs gives a feast, and its neighbours eat well and remember who fed them.
function feastDay(s, st, adults) {
  st.feast = 0;
  const poor = adults.filter((p) => (p.wealth || 0) < 20).sort((a, b) => (a.wealth || 0) - (b.wealth || 0));
  if (!poor.length) return;
  const to = poor.slice(0, Math.max(1, Math.ceil(poor.length / 2)));
  for (const p of adults) {
    if (!((p.wealth || 0) > 60)) continue;
    const give = (p.wealth - 40) * 0.05;
    p.wealth -= give;
    p.renown = (p.renown || 0) + give;
    p.content = Math.min(100, (p.content ?? 50) + 3);
    for (const q of to) q.wealth = (q.wealth || 0) + give / to.length;
    st.feast += give;
    if (!st.feastTold && give >= 3) {
      st.feastTold = true;
      log(s, `${p.name} of ${st.name} gave a feast with what the household could not keep, and the poorer families ate well.`, 'work');
    }
  }
  st.feast = Math.round(st.feast);
}
// Where there is silver, the rich keep households full of servants and retainers, and hire craftsmen,
// carters and builders for their houses and tombs: much of what they gather flows back out as wages to
// the poorer families of the place.
function patronDay(s, st, adults) {
  st.servants = 0;
  if (adults.length < 6) return;
  const by = adults.slice().sort((a, b) => (a.wealth || 0) - (b.wealth || 0));
  const median = Math.max(10, by[by.length >> 1].wealth || 0), line = Math.max(100, median * 3);
  const poor = by.slice(0, Math.max(1, Math.ceil(by.length / 3)));
  let paid = 0;
  for (const p of adults) {
    if (!((p.wealth || 0) > line)) continue;
    const v = (p.wealth - line) * 0.04;
    p.wealth -= v;
    paid += v;
  }
  if (!paid) return;
  for (const q of poor) earn(q, paid / poor.length);
  st.servants = Math.round(paid);
  if (!st.servantsTold && paid >= 5) {
    st.servantsTold = true;
    const rich = by[by.length - 1];
    log(s, `The great households of ${st.name}, ${rich.name}'s first among them, keep servants and hire the poorer families to build and carry for them.`, 'work');
  }
}
// Loans grow by a fifth a year. Whoever owes more than a dozen days' earnings (and at least 40) is in
// debt bondage: everything they earn goes to their creditor. When many are bound, a just ruler or one
// with written laws may proclaim every debt forgiven, as the old kings did.
function loansDay(s) {
  const bound = new Map(), adults = new Map();
  for (const p of s.people) {
    if (ageYears(s, p) >= 16) {
      const c = p.settle && clanOfSt(s, s.settlements[p.settle - 1]);
      if (c) adults.set(c.id, (adults.get(c.id) || 0) + 1);
    }
    if (!p.loans) continue;
    let all = 0, top = null;
    const pc = p.settle && s.settlements[p.settle - 1] ? clanOfSt(s, s.settlements[p.settle - 1]) : null;
    const coins = pc && econStage(pc) === 3;
    for (const k in p.loans) {
      if (!byId(s, +k)) {
        delete p.loans[k]; // the lender is dead and the debt dies with them
        continue;
      }
      p.loans[k] *= 1 + (coins ? COIN_INTEREST * (pc.techs.banking ? 0.6 : 1) : INTEREST);
      all += p.loans[k];
      if (!top || p.loans[k] > p.loans[top]) top = k;
    }
    if (!top) {
      delete p.loans;
      delete p.bond;
      continue;
    }
    if (coins && pc.techs.law) {
      // written laws in an age of coins: nobody may be bound for debt
      if (!pc.noBondTold) {
        pc.noBondTold = true;
        log(s, `The laws of the ${pc.name} now forbid anyone to be bound for debt. Debts must still be paid, but no one works only for a creditor.`, 'rule');
      }
      delete p.bond;
      continue;
    }
    if (all > Math.max(40, 12 * (p.income || 0))) {
      if (!p.bond) {
        const q = byId(s, +top), st = s.settlements[p.settle - 1];
        if (st && !st.bondTold && q) {
          st.bondTold = true;
          log(s, `${p.name} of ${st.name} owes ${q.name} more than can ever be repaid, and now works only to pay the debt.`, 'work');
        }
      }
      p.bond = +top;
      const c = p.settle && clanOfSt(s, s.settlements[p.settle - 1]);
      if (c) bound.set(c.id, (bound.get(c.id) || 0) + 1);
    } else delete p.bond;
  }
  for (const c of livingClans(s)) {
    const n = bound.get(c.id) || 0;
    c.bound = n;
    const r = rulerOf(s, c);
    if (!r || n < 3 || n < (adults.get(c.id) || 0) * 0.08 || s.tick < (c.cleanSlate || 0) || econStage(c) < 2) continue;
    if (!(c.rulerTrait === 'just' || c.techs.law) || rnd(s) > 0.15) continue;
    let freed = 0;
    for (const p of s.people) {
      if (!p.loans || !inClan(s, c, p)) continue;
      if (p.bond) freed++;
      delete p.loans;
      delete p.bond;
    }
    c.cleanSlate = s.tick + YEAR * 3;
    log(s, `${c.rulerTitle || 'Elder'} ${r.name} proclaimed every debt among the ${c.name} forgiven, and ${freed} bondsmen went home free.`, 'rule');
    histMark(s, 'rule', `${r.name} forgave the debts of the ${c.name}`);
  }
}
// what a dead person owned: to the partner, else the children, else the ruler or the town
function inheritLand(s, p) {
  const F = s.fieldOwner;
  if (!F) return;
  const mine = [];
  for (const k in F) if (F[k] === p.id) mine.push(k);
  if (!mine.length) return;
  const partner = p.partner && byId(s, p.partner);
  let heirs = partner ? [partner] : s.people.filter((q) => q.id !== p.id && (q.mother === p.id || q.father === p.id)).sort((a, b) => a.born - b.born);
  const c = kp(s, p);
  if (!partner && heirs.length > 1 && (c.ruler === p.id || (c.nobles || []).includes(p.id))) heirs = [heirs.find((q) => q.sex === 'm') || heirs[0]]; // a noble house keeps its land whole
  if (!heirs.length) {
    const r = c.techs.chiefdom && rulerOf(s, c);
    heirs = r && r !== p ? [r] : [];
  }
  mine.forEach((k, j) => (F[k] = heirs.length ? heirs[j % heirs.length].id : 0));
}
// a worker made something: it goes into the stores, and is theirs to sell (or, before markets, they earn what it adds)
const GUILD_GOODS = new Set(['tools', 'clothes', 'pots']);
function made(s, st, p, g, n, inputs = 0) {
  if (st.guild && p && GUILD_GOODS.has(g)) n *= 1.15; // a guild's mark: good work, and nothing shoddy sold
  st[g] = (st[g] || 0) + n;
  tally(st, 'mk', g, n);
  if (!p) return;
  const hp = st.fewHands ? handsPay(s, st) : 1; // where hands are short, work is worth more
  if (marketOf(s, st)) addClaim(st, g, (payerOf(s, p) || p).id, n * hp * (stageOf(s, st) >= 2 ? 1 - DUES * (clanOfSt(s, st).easeUntil > s.tick ? 0.5 : 1) : 1)); // a child's work is its family's; the storehouse's tenth is nobody's
  else earn(p, n * hp * priceOf(st, g) - inputs);
}
function addClaim(st, g, id, n) {
  if (!(n > 0)) return;
  const c = ((st.claim = st.claim || {})[g] = (st.claim[g] || {}));
  c[id] = (c[id] || 0) + n;
}
// income: anything owed on credit is paid back first
function earn(p, v) {
  if (!(v > 0)) return;
  if (p.unfree && earnS) {
    const m = byId(earnS, p.unfree.m);
    if (m && m !== p && !m.unfree) return earn(m, v);
  }
  // favours owed to kin are paid back first
  if (p.owes && earnS) {
    for (const k in p.owes) {
      const q = byId(earnS, +k), r = Math.min(v, p.owes[k]);
      if (q) q.wealth = (q.wealth || 0) + r;
      p.owes[k] -= r;
      v -= r;
      if (!(p.owes[k] > 0.01) || !q) delete p.owes[k];
      if (v <= 0) break;
    }
    if (!Object.keys(p.owes).length) delete p.owes;
    if (v <= 0) return;
  }
  // then loans, to the lender
  if (p.loans && earnS) {
    for (const k in p.loans) {
      const q = byId(earnS, +k), r = Math.min(v, p.loans[k]);
      if (q) q.wealth = (q.wealth || 0) + r;
      p.loans[k] -= r;
      v -= r;
      if (!(p.loans[k] > 0.01) || !q) delete p.loans[k];
      if (v <= 0) break;
    }
    if (!Object.keys(p.loans).length) {
      delete p.loans;
      delete p.bond;
    }
    if (v <= 0) return;
  }
  if (p.debt > 0 && earnS) {
    const r = Math.min(v, p.debt), to = earnS.settlements[(p.debtTo || 0) - 1];
    p.debt -= r;
    if (to) to.chest = (to.chest || 0) + r;
    v -= r;
  }
  p.wealth = (p.wealth || 0) + v;
  p.incToday = (p.incToday || 0) + v;
}
let earnS = null; // the world, for repaying debts to a town chest
// who pays for someone: a grown person pays for themselves, a child's parent pays for them
function payerOf(s, p) {
  if (!p) return null;
  const keep = (q) => {
    if (!q.unfree) return q;
    const m = masterOf(s, q);
    return m && m.settle === q.settle && !m.unfree ? m : q;
  };
  if (ageYears(s, p) >= 16) return keep(p);
  for (const id of [p.mother, p.father]) {
    const q = byId(s, id);
    if (q && q.settle === p.settle) return keep(q);
  }
  return null;
}
// someone takes n of a good from a market's stores and pays the going price: what they cannot pay
// the town chest pays as charity while it can (or, for a trader, lends), and the rest is simply lost
// to the goods' owners. Returns the share the buyer paid themselves.
function buy(s, st, p, g, n, how) {
  if (!(n > 0) || !marketOf(s, st)) return 1;
  const cost = n * priceOf(st, g), who = how === 'chest' ? null : payerOf(s, p);
  const stage = stageOf(s, st);
  // those who work for the storehouse, and their children, eat on its rations
  if (stage === 2 && g === 'food' && !how && who && RATIONED.has(who.job) && (st.chest || 0) >= cost) {
    st.chest -= cost;
    st.rationToday = (st.rationToday || 0) + cost;
    const e = ((st.sale = st.sale || {})[g] = (st.sale[g] || [0, 0]));
    e[0] += n;
    e[1] += cost;
    return 1;
  }
  let own = who ? Math.min(cost, Math.max(0, who.wealth || 0)) : 0;
  if (who) who.wealth -= own;
  // a household shares one purse for its bread and keep: husband or wife makes up what the other lacks
  const mate = who && how !== 'own' && own < cost && who.partner ? byId(s, who.partner) : null;
  if (mate && mate.settle === who.settle && mate.wealth > 0) {
    const m = Math.min(cost - own, mate.wealth);
    mate.wealth -= m;
    own += m;
  }
  // in a village that swaps in kind, parents and grown children make up the rest, and are owed a favour
  if (who && own < cost && how !== 'own' && how !== 'credit' && stageOf(s, st) === 1) {
    const kids = kinW.get(s), kin = [who.mother, who.father, ...((kids && kids.get(who.id)) || [])];
    for (const id of kin) {
      if (own >= cost) break;
      const q = id && byId(s, id);
      if (!q || q.settle !== who.settle || ageYears(s, q) < 16 || !((q.wealth || 0) > 10)) continue;
      const m = Math.min(cost - own, q.wealth - 10);
      q.wealth -= m;
      own += m;
      (who.owes = who.owes || {})[q.id] = (who.owes[q.id] || 0) + m;
      st.favourToday = (st.favourToday || 0) + m;
    }
  }
  // where there is silver, the rich lend what is lacking, at interest
  if (who && own < cost && stage >= 2 && how !== 'own' && how !== 'credit') {
    const lenders = (lendW.get(s) || new Map()).get(st.id) || [];
    for (const q of lenders) {
      if (own >= cost) break;
      if (q === who || q.id === who.partner || !((q.wealth || 0) > 80)) continue;
      const m = Math.min(cost - own, q.wealth - 60);
      q.wealth -= m;
      own += m;
      (who.loans = who.loans || {})[q.id] = (who.loans[q.id] || 0) + m;
      st.lentToday = (st.lentToday || 0) + m;
    }
  }
  const help = how === 'own' ? 0 : Math.min(cost - own, Math.max(0, st.chest || 0)); // nobody gets comforts on charity
  st.chest = (st.chest || 0) - help;
  if (help > 0 && how === 'credit' && who) {
    who.debt = (who.debt || 0) + help;
    who.debtTo = st.id;
  } else if (help > 0 && how !== 'chest') st.almsToday = (st.almsToday || 0) + help;
  if (cost - own - help > 0.001 && how !== 'chest' && how !== 'own') st.unpaidToday = (st.unpaidToday || 0) + cost - own - help;
  const e = ((st.sale = st.sale || {})[g] = (st.sale[g] || [0, 0]));
  e[0] += n;
  e[1] += own + help;
  if (who && own < cost - 0.001 && how !== 'credit' && how !== 'own') who.alms = s.tick;
  return cost > 0 ? own / cost : 1;
}
// the town chest pays a wage, as far as it can (before markets the worker earns it outright)
function chestPay(s, st, p, v) {
  if (!marketOf(s, st)) return earn(p, v);
  const paid = Math.min(v, Math.max(0, st.chest || 0));
  st.chest = (st.chest || 0) - paid;
  earn(p, paid);
}
// money from one person to another, as far as the payer has it (the chest helps the rest)
function payTo(s, st, from, to, v) {
  if (!marketOf(s, st)) return earn(to, v);
  const who = payerOf(s, from);
  const own = who ? Math.min(v, Math.max(0, who.wealth || 0)) : 0;
  if (who) who.wealth -= own;
  const help = Math.min(v - own, Math.max(0, st.chest || 0));
  st.chest = (st.chest || 0) - help;
  earn(to, own + help);
}
// once a day: each good's takings go to its owners, in proportion to what they had in the store
function settleMarket(s, st) {
  const sale = st.sale || {};
  st.claim = st.claim || {};
  st.sold = {};
  st.takings = {};
  for (const g of GOODS) {
    const c = st.claim[g] || (st.claim[g] = {});
    const [S, R] = sale[g] || [0, 0];
    const Q = Math.max(0, st[g] || 0), all = Q + S;
    let C = 0;
    for (const k in c) C += c[k];
    if (all <= 0.001) {
      st.claim[g] = {};
      if (R > 0) st.chest = (st.chest || 0) + R;
      continue;
    }
    // more owed than there is: some was lost, and every owner loses the same share
    if (C > all) {
      for (const k in c) c[k] *= all / C;
      C = all;
    }
    if (R > 0) {
      for (const k in c) {
        const q = byId(s, +k), v = (R * c[k]) / all;
        if (q) earn(q, v);
        else st.chest = (st.chest || 0) + v;
      }
      st.chest = (st.chest || 0) + (R * (all - C)) / all; // the chest's own share
    }
    const keep = Q / all;
    for (const k in c) {
      c[k] *= keep;
      if (c[k] < 0.05) delete c[k];
    }
    if (S > 0) {
      st.sold[g] = +S.toFixed(1);
      st.takings[g] = +R.toFixed(1);
    }
  }
  st.sale = {};
  st.alms = +(st.almsToday || 0).toFixed(1);
  st.unpaid = +(st.unpaidToday || 0).toFixed(1);
  st.almsToday = 0;
  st.unpaidToday = 0;
}
// goods swapped with another people: the owners of what went out own what came in, worth for worth
function swapClaims(st, gOut, nOut, gIn, nIn) {
  const stock = st[gOut] || 0;
  if (!(stock > 0) || !(nOut > 0)) return;
  const f = Math.min(1, nOut / stock), out = (st.claim && st.claim[gOut]) || {};
  for (const k of Object.keys(out)) {
    const lost = out[k] * f;
    out[k] -= lost;
    addClaim(st, gIn, k, (nIn * lost) / nOut);
  }
}
// how much a settlement wants to keep of each good before it has any to spare
// the stock a place's makers work toward; prices are fair around it
function stockAim(st, g) {
  const n = st.pop;
  return { food: n * 6, wood: Math.max(20, n * 2) + (st.smelt || 0) * 2, tools: n * 1.2, hides: n * 0.3, clothes: n, pots: n * 0.5, ore: n * 0.3, stone: st.stoneWant || n * 0.2, tin: st.tinWant || 0, salt: st.saltWant || 0, amber: (st.eliteN || 0) * 0.4, dye: (st.eliteN || 0) * 0.4, horses: st.horseWant || 0 }[g];
}
const glutted = (st, g) => (st[g] || 0) > Math.max(stockAim(st, g), 2) * 3;
function keepOf(st, g) {
  const n = st.pop;
  return { food: n * 6, wood: Math.max(20, n * 2) + (st.smelt || 0) * 2, tools: n * 0.6, hides: n * 0.3, clothes: n, pots: n * 0.5, ore: n * 0.3, stone: st.stoneWant || n * 0.2, tin: st.tinWant || 0, salt: st.saltWant || 0, amber: (st.eliteN || 0) * 0.4, dye: (st.eliteN || 0) * 0.4, horses: st.horseWant || 0 }[g];
}

// Once a day: prices, what each household could afford, how content people are, and the
// trade routes for tomorrow. Better-off homes use more, so wealth turns into real demand.
const landByW = new WeakMap(); // world -> (owner -> their fields), as of the start of the day
function economyDay(s) {
  const L = landIndex(s);
  landByW.set(s, L.by);
  const kids = new Map();
  for (const q of s.people) for (const id of [q.mother, q.father]) if (id) (kids.get(id) || kids.set(id, []).get(id)).push(q.id);
  kinW.set(s, kids);
  const lend = new Map();
  lendW.set(s, lend);
  loansDay(s);
  const people = new Map();
  for (const p of s.people) {
    if (!p.settle) continue;
    if (!people.has(p.settle)) people.set(p.settle, []);
    people.get(p.settle).push(p);
  }
  for (const st of s.settlements) {
    if (!st.pop) continue;
    const c = clanOfSt(s, st);
    st.rotDay = st.rot || 0;
    st.rot = 0;
    st.favour = Math.round(st.favourToday || 0); // what kin made up for each other yesterday
    st.favourToday = 0;
    st.ration = Math.round(st.rationToday || 0); // what the storehouse fed its workers
    st.rationToday = 0;
    st.lent = Math.round(st.lentToday || 0);
    st.lentToday = 0;
    // an empty store in a sizeable place is a hungry time, and the chronicle says so
    if (st.pop >= 8 && st.food < st.pop * 0.5 && !st.hungry) {
      st.hungry = true;
      log(s, `The stores of ${st.name} are empty and people go hungry.`, 'hurt');
    } else if (st.hungry && st.food > st.pop * 3) st.hungry = false;
    st.made = st.mk || {};
    st.use = st.us || {};
    st.imp = st.im || {};
    st.exp = st.ex || {};
    st.mk = {};
    st.us = {};
    st.im = {};
    st.ex = {};
    // prices: fair around the stock the town aims to keep (or four days' use), dear below it, cheap above.
    // And they follow the silver in people's purses: where buyers cannot pay, sellers come down, and
    // where there is plenty, prices creep back (so silver drained from a place makes its goods cheap,
    // and cheap goods draw silver back in trade)
    const sales = Object.values(st.takings || {}).reduce((a, b) => a + b, 0) + (st.unpaid || 0);
    if (marketOf(s, st) && sales > 5) {
      const short = ((st.alms || 0) + (st.unpaid || 0)) / sales;
      st.pp = +Math.max(0.3, Math.min(1, (st.pp || 1) * (short > 0.06 ? 0.95 : short < 0.02 ? 1.03 : 1))).toFixed(3);
    }
    st.price = st.price || {};
    for (const g of GOODS) {
      const aim = Math.max(stockAim(st, g), (st.use[g] || 0) * 4, 1);
      const want = BASE_PRICE[g] * (st.pp || 1) * Math.max(0.4, Math.min(3, Math.pow((aim + 1) / ((st[g] || 0) + 1), 0.8))) * (g === 'food' && gatesShut(s, st) ? GATES_DEAR : 1); // nothing comes in, and everyone hoards
      st.price[g] = +((st.price[g] || want) * 0.7 + want * 0.3).toFixed(2);
    }
    const res = people.get(st.id) || [];
    const adults = res.filter((p) => ageYears(s, p) >= 16);
    const mk = marketOf(s, st);
    if (mk && stageOf(s, st) >= 2) lend.set(st.id, adults.filter((p) => (p.wealth || 0) > 80).sort((a, b) => b.wealth - a.wealth).slice(0, 6));
    // in a market each grown person pays their share of what the place used up today: firewood,
    // clothes, pots and the wear on tools
    if (mk && adults.length) for (const [g, n] of Object.entries(st.used || {})) if (n > 0) for (const p of adults) buy(s, st, p, g, n / adults.length);
    // households spend part of what they have on comforts out of the stores
    let lux = 0;
    const want = new Map();
    // in a market a household first keeps back a few days' bread for everyone it feeds
    const feeds = new Map(), bread = mk ? ((st.use.food || 0) / Math.max(1, st.pop)) * priceOf(st, 'food') * 3 : 0;
    if (mk) for (const q of res) {
      const w = payerOf(s, q);
      if (w) feeds.set(w, (feeds.get(w) || 0) + 1);
    }
    for (const p of adults) {
      const m = p.partner && byId(s, p.partner), wed = m && m.settle === p.settle;
      const keep = wed ? ((feeds.get(p) || 1) + (feeds.get(m) || 1)) / 2 : feeds.get(p) || 1;
      const spend = Math.max(0, (p.wealth || 0) - bread * keep) * 0.2;
      if (!mk) p.wealth = (p.wealth || 0) - spend; // before markets, spending is simply gone
      p.lux = Math.min(1, spend / 5);
      want.set(p, spend);
      lux += p.lux;
    }
    const wants = { food: lux * 0.5, clothes: lux * 0.05, pots: lux * 0.05, wood: lux * 0.15 };
    let met = 0, of = 0;
    for (const [g, n] of Object.entries(wants)) {
      if (g === 'clothes' && !c.techs.hides) continue;
      if (g === 'pots' && !c.techs.pottery) continue;
      if (g === 'wood' && !c.techs.fire) continue;
      // nobody buys comforts with the last of the stores
      const spare = Math.max(0, (st[g] || 0) - keepOf(st, g) * 0.5);
      const got = Math.min(spare, n);
      st[g] = (st[g] || 0) - got;
      tally(st, 'us', g, got);
      met += got * BASE_PRICE[g];
      of += n * BASE_PRICE[g];
      // in a market each buyer pays for their share of what there was, at the going price
      if (mk && got > 0) for (const p of adults) if (p.lux > 0) buy(s, st, p, g, (got * p.lux) / lux, 'own');
    }
    st.luxMet = of > 0 ? met / of : 1;
    // the rich and the chiefs crave what only far lands have: amber, and cloth in the costly dyes
    const ws = adults.map((p) => p.wealth || 0).sort((a, b) => a - b), line = Math.max(40, (ws[ws.length >> 1] || 0) * 4);
    const rich = adults.filter((p) => (p.wealth || 0) > line);
    st.eliteN = rich.length;
    for (const g of ['amber', 'dye']) {
      const n = Math.min((st[g] || 0) * 0.3, rich.length * 0.05);
      if (!(n > 0.01)) continue;
      st[g] -= n;
      tally(st, 'us', g, n);
      for (const p of rich) {
        if (mk) buy(s, st, p, g, n / rich.length, 'own');
        p.content = Math.min(100, (p.content || 50) + 1);
      }
      st.finery = s.tick;
    }
    // the devout give offerings to the priests (to the chest, for the shrine, where there are none)
    if (mk) {
      const priests = adults.filter((p) => p.job === 'priest');
      let gift = 0;
      for (const p of adults) {
        if (!(p.wealth > 0) || p.job === 'priest') continue;
        const g = p.wealth * 0.006 * ((p.piety ?? 50) / 50);
        p.wealth -= g;
        gift += g;
      }
      // the priests live from the offerings, but what they cannot use belongs to the temple, which
      // keeps it in the common store (temples fed the poor and paid for feasts; their wealth was not the priests' own)
      const incs = adults.map((p) => p.income || 0).sort((a, b) => a - b), living = Math.max(3, (incs[incs.length >> 1] || 0) * 2);
      // monks give a part of the offerings away as bread at the gate
      st.gateAlms = 0;
      if (st.monk && gift > 0 && adults.length) {
        const gate = gift * 0.3, poor = adults.slice().sort((a, b) => (a.wealth || 0) - (b.wealth || 0)).slice(0, Math.ceil(adults.length / 3));
        for (const p of poor) earn(p, gate / poor.length);
        gift -= gate;
        st.gateAlms = +gate.toFixed(1);
      }
      const keep = Math.min(gift, living * priests.length);
      if (priests.length) for (const p of priests) earn(p, keep / priests.length);
      st.chest = (st.chest || 0) + gift - (priests.length ? keep : 0);
      settleMarket(s, st);
      // a chest that holds more than the town needs in hand is spent: the town pays those who
      // serve it (builders, priests, healers), or failing them gives a little to its poorest
      const spare = (st.chest || 0) - (10 + st.pop * 2);
      st.pubPay = 0;
      st.poorRelief = 0;
      const serve = adults.filter((p) => RATIONED.has(p.job));
      if (stageOf(s, st) === 3 && serve.length) {
        // the treasury pays those who serve the town a wage in coin, a little above the going rate
        const inc = adults.map((p) => p.income || 0).sort((a, b) => a - b), wage = Math.max(2, inc[inc.length >> 1] * 1.1 * handsPay(s, st));
        const pay = Math.min(wage * serve.length, Math.max(0, st.chest || 0));
        st.chest -= pay;
        st.pubPay = +pay.toFixed(1);
        st.wage = +wage.toFixed(1);
        for (const p of serve) earn(p, pay / serve.length);
      } else if (spare > 1 && adults.length) {
        // those who serve the town get a fair day's pay from it, and what is left goes to its poorest
        const pay = spare * 0.25;
        const to = adults.filter((p) => p.job === 'builder' || p.job === 'priest' || p.job === 'healer');
        const toServe = Math.min(pay, living * to.length);
        const poor = adults.slice().sort((a, b) => (a.wealth || 0) - (b.wealth || 0)).slice(0, Math.ceil(adults.length / 3));
        st.chest -= pay;
        st.pubPay = +toServe.toFixed(1);
        st.poorRelief = +(pay - toServe).toFixed(1);
        for (const p of to) earn(p, toServe / to.length);
        if (pay > toServe) for (const p of poor) earn(p, (pay - toServe) / poor.length);
      }
      if (stageOf(s, st) === 1) feastDay(s, st, adults);
      else if (stageOf(s, st) >= 2) patronDay(s, st, adults);
      if (!st.landShared) shareLand(s, st, res);
      landDay(s, st, adults, L);
    }
    // contentment
    const foodDays = st.food / Math.max(1, st.pop * 5);
    const civic = s.buildings.filter((b) => b.built && b.settle === st.id && b.type && b.type !== 'hut').length;
    const winter = seasonOf(s) === 3;
    // people expect more as their world grows: what pleased a band of hunters does not please a city
    const era = clanEra(c);
    let base = 46 - era * 3 + (foodDays >= 3 ? 6 : foodDays < 1 ? -15 : 0) + Math.min(8, civic * 1.5) - (st.short || []).length * 4;
    if (winter && (st.short || []).some((k) => k === 'firewood' || k === 'clothes')) base -= 10;
    if (wxFor(s, c)) base -= 4;
    if (st.outbreak) base -= 12; // fear of the sickness
    if (st.raided && s.tick - st.raided < DAY * 2) base -= 12; // and of raiders
    if (st.pop > 30 && !planOf(s, st)) base -= 4; // crowded without streets
    base += 5 * feastGlow(s, st); // still talking about the festival
    if (c.techs.chiefdom && trait(s, c) === 'greedy') base -= 3;
    if (trait(s, c) === 'just') base += 3;
    const nobles = new Set(c.nobles || []);
    let sum = 0;
    for (const p of adults) {
      let t = base + (p.lux || 0) * st.luxMet * 24 + (p.health < 50 ? -10 : 0);
      if (c.techs.shelter && !st.nomad) t += p.home ? 6 : -12;
      if (p.hunger < 25) t -= 10;
      t += ((p.piety ?? 50) - 50) * 0.08; // the devout find comfort
      if (nobles.has(p.id)) t += 6;
      if (p.alms > s.tick - DAY) t -= 6; // living partly on charity
      if (p.bond) t -= 10; // working off a debt that can never be paid
      t += ties.mood(s, p); // friends, a good or a cold marriage, enemies, grief
      t = Math.max(0, Math.min(100, t));
      p.content = p.content == null ? t : p.content + (t - p.content) * 0.3;
      sum += p.content;
    }
    // children feel what their parents feel
    for (const p of res) if (ageYears(s, p) < 16) {
      const m = byId(s, p.mother) || byId(s, p.father);
      p.content = m && m.content != null ? m.content : adults.length ? sum / adults.length : 50;
    }
    st.prosperity = adults.length ? Math.round(sum / adults.length) : 50;
    st.wealth = Math.round(adults.reduce((n, p) => n + (p.wealth || 0), 0));
  }
  planTrade(s);
  migrate(s, people);
  housing(s);
  upkeepDay(s);
  foodDay(s);
  countryDay(s);
}

// Routes for tomorrow: which places of a tribe group have a good to spare, and which go short.
function planTrade(s) {
  for (const st of s.settlements) st.orders = [];
  for (const c of s.clans) {
    if (!c.techs.barter) continue;
    const live = s.settlements.filter((t) => t.clan === c.id && t.pop && !t.nomad);
    if (live.length < 2) continue;
    for (const a of live) {
      for (const b of live) {
        if (a === b || Math.hypot(a.x - b.x, a.y - b.y) > 90) continue;
        if (!c.techs.canoes && regionAt(s, a.x, a.y) !== regionAt(s, b.x, b.y)) continue;
        for (const g of GOODS) {
          const spare = (a[g] || 0) - keepOf(a, g) * 1.3;
          if (spare <= 1) continue;
          // goods go where they are short, or simply where they are worth clearly more
          const lack = keepOf(b, g) - (b[g] || 0);
          const gain = priceOf(b, g) / priceOf(a, g);
          const n = lack > 1 ? Math.min(spare, lack) : gain > 1.3 ? Math.min(spare, keepOf(b, g) * 0.3) : 0;
          if (n > 1) a.orders.push({ to: b.id, g, n, v: n * BASE_PRICE[g] * (lack > 1 ? 2 : gain) * (g === 'food' && lack > 1 ? 3 : 1) }); // a hungry town's food comes first
        }
      }
    }
    for (const a of live) a.orders.sort((p, q) => q.v - p.v);
  }
}

// how much a trader can carry, in baskets' worth
const tradeCap = (c) => 10 * (c.techs.wheel ? 2 : 1) * (c.techs.roads ? 1.5 : 1) * (c.techs.sailing ? 1.2 : 1);

// Homes: families without one move into an empty home in their own settlement before anyone
// builds a new one, and a home left empty for eight days falls down, giving the land back.
function housing(s) {
  const occupied = new Set();
  for (const p of s.people) if (p.home) occupied.add(p.home);
  const day = dayOf(s);
  const gone = new Set();
  for (const b of s.buildings) {
    if (!b.built || (b.type && b.type !== 'hut')) continue;
    if (occupied.has(b.id)) {
      delete b.emptySince;
      continue;
    }
    const st = s.settlements[b.settle - 1];
    const head = st && st.pop && s.people.find((q) => !q.home && q.settle === b.settle && ageYears(s, q) >= 16);
    if (head) {
      const kx = clanOfSt(s, st);
      for (const q of familyOf(s, head).slice(0, fxOf(kx).hutCap)) if (!q.home) q.home = b.id;
      b.owner = head.id;
      delete b.emptySince;
      occupied.add(b.id);
      continue;
    }
    if (b.emptySince === undefined) b.emptySince = day;
    else if (day - b.emptySince >= 8) gone.add(b.id);
  }
  if (gone.size) {
    for (const b of s.buildings) if (gone.has(b.id)) dropLane(s, b);
    s.buildings = s.buildings.filter((b) => !gone.has(b.id));
  }
}

// ---- upkeep: buildings wear out ----
// Hide and thatch rot, mud walls crumble in the rain, and even stone needs its roof seen to. A house
// lasts a generation or so unless someone mends it: builders go round mending what is worst, and a
// household mends its own home when it can. What is let go falls in and has to be built again. In a
// place nobody lives in any more nothing is mended: its houses fall to ruins and, after some years,
// the ruins are grassed over and the woods come back.
const WEAR_RATE = { hide: 1.1, mud: 0.7, stone: 0.22 }; // wear a day: hide lasts about 20 years, mud 35, stone 100
const MEND_AT = 45; // builders mend what is this worn
const RUIN_GONE = YEAR * 10; // ruins are grassed over after this long
function upkeepDay(s) {
  civicFlags(s);
  greatWorks(s);
  const winter = seasonOf(s) === 3, fell = new Map(), gone = new Set(), old = !s.upkept;
  s.upkept = true;
  const worn = new Map();
  for (const b of s.buildings) {
    const st = s.settlements[b.settle - 1], dead = !st || !st.pop;
    if (b.ruin) {
      if (s.tick - b.ruin > RUIN_GONE) gone.add(b.id);
      continue;
    }
    if (!b.built) {
      if (dead) b.ruin = s.tick; // a half-built or fallen house in an empty place is left to the weeds
      continue;
    }
    if (MONUMENT.has(b.type)) continue; // earth and great stones: they stand for thousands of years
    if (b.wear == null) b.wear = old ? (b.id * 37) % 55 : 0; // a world from before this: houses of all ages
    const style = b.style || 'hide';
    b.wear += (WEAR_RATE[style] || 0.7) * (winter && style !== 'stone' ? 1.4 : 1) * (dead ? 1.6 : 1);
    if (b.wear < 100) {
      if (b.wear >= MEND_AT && !dead) worn.set(st, (worn.get(st) || 0) + 1);
      continue;
    }
    // it falls in
    b.built = false;
    b.wood = 0;
    b.work = 0;
    b.fell = s.tick;
    b.wear = 0;
    if (dead) b.ruin = s.tick;
    else fell.set(st, (fell.get(st) || 0) + 1);
  }
  for (const st of s.settlements) st.worn = worn.get(st) || 0;
  if (gone.size) {
    for (const b of s.buildings) if (gone.has(b.id)) dropLane(s, b);
    s.buildings = s.buildings.filter((b) => !gone.has(b.id));
  }
  for (const [st, n] of fell) {
    st.fellOld = (st.fellOld || 0) + n;
    if (st.pop >= 10 && !(st.fellTold > s.tick - YEAR * 3) && rnd(s) < 0.5) {
      st.fellTold = s.tick;
      log(s, n > 1 ? `${n} old houses in ${st.name} fell in, their roofs rotten and their walls gone soft. They will have to be built again.` : `An old house in ${st.name} fell in, its roof rotten and its walls gone soft. It will have to be built again.`, 'build');
    }
  }
}
// Great works: a castle takes some years to raise and a cathedral a lifetime. They are not built like a
// house, in a burst: the treasury keeps masons at work on them, day after day, paying their wages and
// buying the timber and stone, and the work goes on only while it can pay. A great work stands among
// the town's buildings as a site the whole time.
function greatWorks(s) {
  for (const b of s.buildings) {
    if (!b.slow || b.built || b.ruin) continue;
    const st = s.settlements[b.settle - 1];
    if (!st || !st.pop) continue;
    const c = clanOfSt(s, st), pay = 1.5 + st.pop * 0.03, wood = 2, stone = c.techs.masonry ? 1 : 0;
    const masons = s.people.filter((p) => p.settle === st.id && p.job === 'builder');
    // who pays: the treasury first; for a castle then the lord or the ruler who wants it, for a
    // cathedral the great families of the place, who give for their souls and their name
    const mk = marketOf(s, st);
    let donors = [];
    if (mk && (st.chest || 0) < pay + 10) {
      if (b.type === 'castle') donors = [byId(s, st.holder), byId(s, c.ruler)].filter((p) => p && p.wealth > 20);
      else {
        const ad = s.people.filter((p) => p.settle === st.id && p.wealth > 20 && ageYears(s, p) >= 16).sort((a, b) => b.wealth - a.wealth);
        donors = ad.slice(0, Math.max(1, Math.ceil(ad.length / 10)));
      }
    }
    const cost = pay + (mk ? priceOf(st, 'wood') * wood + priceOf(st, 'stone') * stone : 0); // wages, timber and stone
    const can = mk ? Math.max(0, st.chest || 0) + donors.reduce((n, p) => n + p.wealth * (b.type === 'castle' ? 0.05 : 0.02), 0) : cost;
    if ((st.wood || 0) < wood + 4 || (st.stone || 0) < stone || can < cost || !masons.length) {
      b.idle = (b.idle || 0) + 1;
      if (b.idle === 6 && st.pop >= 20) log(s, `Work on ${CIVIC.find((c) => c.kind === b.type).name.replace(/^an? /, 'the ')} at ${st.name} has stopped for want of ${!masons.length ? 'masons' : can < cost ? 'money to pay the masons' : 'timber and stone'}.`, 'build');
      continue;
    }
    b.idle = 0;
    if (mk && (st.chest || 0) < cost) {
      // the treasury gives what it has, and the rest comes from the givers in proportion to what they can spare
      const need = cost - Math.max(0, st.chest || 0);
      st.chest = Math.max(0, st.chest || 0) + need; // enough for the day's wages, timber and stone, paid out below
      const spare = donors.reduce((n, p) => n + p.wealth * (b.type === 'castle' ? 0.05 : 0.02), 0);
      for (const p of donors) {
        const g = (need * p.wealth * (b.type === 'castle' ? 0.05 : 0.02)) / spare;
        p.wealth -= g;
      }
      b.given = (b.given || 0) + need;
    }
    st.wood -= wood;
    tally(st, 'us', 'wood', wood);
    if (stone) {
      st.stone -= stone;
      tally(st, 'us', 'stone', stone);
    }
    if (marketOf(s, st)) {
      buy(s, st, masons[0], 'wood', wood, 'chest');
      if (stone) buy(s, st, masons[0], 'stone', stone, 'chest');
      st.chest -= pay;
      for (const p of masons) earn(p, pay / masons.length);
    }
    b.work += 1;
    if (b.work >= b.slow) {
      b.built = true;
      b.wear = 0;
      if (b.type === 'memorial') {
        Culture.raised(s, st, b);
        continue;
      }
      const what = CIVIC.find((c) => c.kind === b.type).name;
      log(s, b.type === 'cathedral' ? `The cathedral of ${st.name} is finished, after ${Math.round(b.slow / 4)} years of work. The whole place turned out to see it hallowed.` : `The people of ${st.name} finished ${what}.`, 'build');
      if (b.type === 'cathedral') histMark(s, 'build', `The cathedral of ${st.name} was finished`);
      if (b.type === 'henge') histMark(s, 'build', `The ${clanOfSt(s, st).name} raised the great stones at ${st.name}`);
    }
  }
}

// what each place has standing, for the rest of the day: a guildhall, a university, a monastery,
// a cathedral, a castle (only while their people know what they are for)
function civicFlags(s) {
  for (const st of s.settlements) st.guild = st.uni = st.monk = st.cathedral = st.castle = st.barrow = st.henge = false;
  for (const b of s.buildings) {
    if (!b.built || !b.type) continue;
    const st = s.settlements[b.settle - 1];
    if (!st || !st.pop) continue;
    if (b.type === 'guildhall') st.guild = true;
    else if (b.type === 'university') st.uni = true;
    else if (b.type === 'monastery') st.monk = true;
    else if (b.type === 'cathedral') st.cathedral = true;
    else if (b.type === 'castle') st.castle = true;
    else if (b.type === 'barrow' || b.type === 'mound') st.barrow = true;
    else if (b.type === 'henge') st.henge = true;
  }
  // the barrows of the old dead belong to the places round them, long after those who raised them are gone
  for (const b of s.buildings) {
    if (!b.built || (b.type !== 'barrow' && b.type !== 'mound')) continue;
    for (const st of s.settlements) if (st.pop && !st.barrow && !st.nomad && Math.hypot(st.x - b.x, st.y - b.y) < 12) st.barrow = true;
  }
  for (const st of s.settlements) if (st.guild && stageOf(s, st) !== 3) st.guild = false;
}

// the most worn building in a place that nobody is mending yet
function mendSite(s, st, p) {
  let best = null;
  for (const b of s.buildings) {
    if (b.settle !== st.id || !b.built || (b.wear || 0) < MEND_AT || b.mending > s.tick) continue;
    if (!best || b.wear > best.wear) best = b;
  }
  if (!best) return null;
  best.mending = s.tick + 60;
  return { type: 'mend', b: best.id, tx: best.x + 0.5, ty: best.y + 1.2 };
}

// how much more a big place's fouled water and dirt kill than the country: none under 40 people,
// up to 3.4 times at 120 and more, cut by wells and aqueducts
// town air killed: half again as many died in a crowded town as in the country, twice as many with no wells
const URBAN_DEATH = +(process.env.URBAN_DEATH || 1.2);
function urbanOf(s, t) {
  if (!t.pop || t.pop < 40 || t.nomad || t.steppe) return 1;
  return 1 + URBAN_DEATH * Math.min(1, (t.pop - 30) / 90) * sanitation(s, t, clanOfSt(s, t));
}

// Unhappy families move to a better-off place of their own tribe group.
// a town of TOWN_DRAW_MIN or more draws about TOWN_DRAW of its own size from the country a day (four days a year)
// a small village gives only those its land has no room for: one with land to spare keeps its young
const TOWN_DRAW_MIN = 30, TOWN_DRAW = +(process.env.TOWN_DRAW || 0.012), TOWN_DRAW_CROWD = +(process.env.TOWN_DRAW_CROWD || 0.6);
function migrate(s, people) {
  for (const st of s.settlements) {
    if (!st.pop || st.pop < 6 || st.nomad || st.prosperity >= 45) continue;
    // where the land around can feed everyone, only real misery drives families away
    if (st.cap && st.pop <= st.cap && st.prosperity >= 30) continue;
    // a town lives on bought bread, not its own fields: only real misery drives families out of it
    if ((st.tierName === 'town' || st.tierName === 'city') && marketOf(s, st) && st.prosperity >= 30) continue;
    const c = clanOfSt(s, st);
    const to = s.settlements
      .filter((t) => t !== st && t.pop && !t.nomad && t.clan === st.clan && t.prosperity >= st.prosperity + 12 && Math.hypot(t.x - st.x, t.y - st.y) < 70 && (c.techs.canoes || regionAt(s, t.x, t.y) === regionAt(s, st.x, st.y)))
      .sort((a, b) => b.prosperity - a.prosperity)[0];
    if (!to || rnd(s) > 0.5) continue;
    const res = (people.get(st.id) || []).filter((p) => ageYears(s, p) >= 16).sort((a, b) => (a.content || 50) - (b.content || 50));
    const head = res[0];
    if (!head) continue;
    const fam = familyOf(s, head).filter((q) => q.settle === st.id);
    for (const q of fam) {
      q.settle = to.id;
      q.home = null;
      q.task = null;
      q.path = null;
    }
    st.left = (st.left || 0) + fam.length;
    log(s, `${head.name}'s family left ${st.name} for ${to.name}, hoping for a better life.`, 'move');
  }
  // famine: families flee a starving place for anywhere nearby with food, even another people's
  for (const st of s.settlements) {
    if (!st.pop || st.pop < 6 || st.nomad || st.food > st.pop * 1.5 || rnd(s) > 0.6) continue;
    // where people are already dying of hunger, they leave in a crowd
    if (st.pop >= 20 && st.food < st.pop * 0.5 && st.starvedAt > s.tick - DAY && !(st.waveAt > s.tick - YEAR * 3)) {
      st.waveAt = s.tick;
      if (refugeesFlee(s, st, 'hunger', 0.15)) continue;
    }
    const c = clanOfSt(s, st);
    const to = s.settlements
      .filter((t) => t !== st && t.pop && !t.nomad && t.food > keepOf(t, 'food') && Math.hypot(t.x - st.x, t.y - st.y) < 45 && (c.techs.canoes || regionAt(s, t.x, t.y) === regionAt(s, st.x, st.y)))
      .sort((a, b) => Math.hypot(a.x - st.x, a.y - st.y) - Math.min(20, ((st.ties || {})[a.id] || 0) * 5) - (Math.hypot(b.x - st.x, b.y - st.y) - Math.min(20, ((st.ties || {})[b.id] || 0) * 5)))[0];
    if (!to) continue;
    const res = (people.get(st.id) || []).filter((p) => p.settle === st.id && ageYears(s, p) >= 16);
    for (let k = 0; k < Math.min(3, Math.ceil(st.pop / 25)); k++) {
      const head = res.length && pick(s, res);
      if (!head || head.settle !== st.id) continue;
      const fam = familyOf(s, head).filter((q) => q.settle === st.id);
      for (const q of fam) {
        q.settle = to.id;
        q.home = null;
        q.task = null;
        q.path = null;
      }
      st.left = (st.left || 0) + fam.length;
      if (k === 0 && rnd(s) < 0.5) log(s, `Hunger drove ${head.name}'s family from ${st.name} to ${to.name}${to.clan !== st.clan ? `, among the ${clanOfSt(s, to).name}` : ''}.`, 'move');
    }
  }
  // The towns draw the young from the country: work, wages, and something always going on. A town
  // buries more than it bears (crowding, dirty water, sickness) and lives on them; the bigger and
  // richer it is, the further its pull reaches and the more come. Young single men and women come
  // most, and whole young families from crowded villages with no land to give their children. Its
  // own people's villages first; now and then someone of a neighbouring people at peace with it.
  // Nobody comes to a town that cannot feed them, or one sick or under siege.
  for (const B of s.settlements) {
    if (!B.pop || B.pop < TOWN_DRAW_MIN || B.nomad || B.steppe || B.food < keepOf(B, 'food') || B.outbreak || B.besieged > s.tick - DAY) continue;
    if (B.tierName !== 'town' && B.tierName !== 'city') continue;
    const cB = clanOfSt(s, B), market = marketOf(s, B);
    const reach = 40 + Math.min(40, B.pop / 6);
    // how many try to come today: a share of the country around, the more for a bigger, richer place
    // the bigger the town the stronger its pull (more trades, more work, more talk of it), and the
    // ruler's seat most of all: the court, the lords' households and all who serve them
    const seat = seatOf(s, cB) === B;
    const want = TOWN_DRAW * B.pop * Math.sqrt(B.pop / 60) * (seat ? 2 : 1) * (market ? 1 : 0.5) * (B.pop < B.peak ? 1.5 : 1) * (1 - Math.min(0.8, (B.unrest || 0) / 100));
    let n = Math.floor(want) + (rnd(s) < want % 1 ? 1 : 0);
    if (!n) continue;
    const from = s.settlements.filter((t) => t !== B && t.pop >= 12 && t.pop < B.pop * 0.7 && (t.pop >= 30 || crowdOf(s, t) >= TOWN_DRAW_CROWD) && !t.nomad && !t.steppe && (t.clan === B.clan || (rnd(s) < 0.3 && ((s.rel[relKey(cB, clanOfSt(s, t))] || {}).t || 0) < 0.5)) && Math.hypot(t.x - B.x, t.y - B.y) < reach && (cB.techs.canoes || regionAt(s, t.x, t.y) === regionAt(s, B.x, B.y)));
    while (n-- > 0 && from.length) {
      // the nearer and the more crowded the village, the likelier someone leaves it
      const t = pickBy(s, from, (o) => (1 + Math.max(0, crowdOf(s, o) - 0.7) * 3) / (1 + Math.hypot(o.x - B.x, o.y - B.y) / 15));
      if (!t || t.pop < 12 || (t.pop < 30 && crowdOf(s, t) < TOWN_DRAW_CROWD)) continue;
      const crowded = crowdOf(s, t) > 0.9;
      const young = (people.get(t.id) || []).filter((p) => p.settle === t.id && !p.unfree && !p.outlaw && !p.estate && ageYears(s, p) >= 15 && ageYears(s, p) <= (crowded ? 32 : 26) && (!p.partner || crowded));
      const who = young.length && pick(s, young);
      if (!who) continue;
      const fam = who.partner ? familyOf(s, who).filter((q) => q.settle === t.id && (q === who || q.id === who.partner || ((q.mother === who.id || q.father === who.id) && ageYears(s, q) < 15))) : [who];
      for (const q of fam) {
        q.settle = B.id;
        q.home = null;
        q.task = null;
        q.path = null;
        if (q.carry) q.carry = null;
      }
      t.left = (t.left || 0) + fam.length;
      B.drawn = (B.drawn || 0) + fam.length;
      if (rnd(s) < 0.05) log(s, fam.length > 1 ? `${who.name} left ${t.name} for ${B.name} with ${who.sex === 'f' ? 'her' : 'his'} family. There is no land at home for the children; in ${B.name} there is work.` : `${who.name} left ${t.name} for ${B.name}, to find work in the ${B.tierName}.`, 'move');
    }
  }
  // young people with no land to farm at home go where there is some, or to a town to find work
  for (const st of s.settlements) {
    if (!st.pop || st.pop < 8 || st.nomad || !st.cap || st.pop / st.cap < 1.1 || st.tierName === 'town' || st.tierName === 'city' || rnd(s) > 0.4) continue;
    const c = clanOfSt(s, st);
    const near = (t) => Math.hypot(t.x - st.x, t.y - st.y) < 70 && (c.techs.canoes || regionAt(s, t.x, t.y) === regionAt(s, st.x, st.y));
    const to = s.settlements
      .filter((t) => t !== st && t.pop && !t.nomad && t.clan === st.clan && near(t) && (t.pop / Math.max(1, t.cap) < 0.8 || ((t.tierName === 'town' || t.tierName === 'city') && c.techs.barter && t.food > keepOf(t, 'food'))))
      .sort((a, b) => a.pop / Math.max(1, a.cap) - b.pop / Math.max(1, b.cap))[0];
    if (!to) continue;
    const young = (people.get(st.id) || []).filter((p) => ageYears(s, p) >= 16 && ageYears(s, p) <= 30 && p.settle === st.id);
    const head = young.length && pick(s, young);
    if (!head) continue;
    const fam = head.partner ? familyOf(s, head).filter((q) => q.settle === st.id && (q === head || q.id === head.partner || q.mother === head.id || q.father === head.id)) : [head];
    for (const q of fam) {
      q.settle = to.id;
      q.home = null;
      q.task = null;
      q.path = null;
    }
    st.left = (st.left || 0) + fam.length;
    const city = to.tierName === 'town' || to.tierName === 'city';
    if (rnd(s) < 0.3) log(s, fam.length > 1 ? `With no land to farm in ${st.name}, ${head.name}'s family moved to ${to.name}${city ? ' to find work' : ''}.` : `With no land to farm in ${st.name}, ${head.name} went to ${to.name}${city ? ' to find work' : ''}.`, 'move');
  }
}

// ---- refugees ----
// When a place is stormed or annexed, overrun by herders or starving, many of its people do not wait:
// whole households flee with what they can carry, to kin of their own people if any are near, else to
// whoever will take them in. They come with little, crowd their hosts, keep their own speech and ways
// (a town that takes in many may soon be half strangers), and some go home years later once it is safe.
const REFUGE_R = 80;
function refugeesFlee(s, from, why, share, foe, kin) {
  if (!from.pop || from.pop < 8 || from.nomad) return 0;
  if (from.barrow) share *= 0.7; // fewer leave the land where their dead lie
  kin = kin || clanOfSt(s, from);
  const region = regionAt(s, from.x, from.y);
  const atWar = (c) => { const r = s.rel[relKey(c, kin)]; return c.id !== kin.id && r && r.t >= 0.6; };
  const hosts = s.settlements
    .filter((t) => t !== from && t.pop >= 6 && !t.nomad && (!foe || t.clan !== foe.id) && Math.hypot(t.x - from.x, t.y - from.y) < REFUGE_R && (kin.techs.canoes || regionAt(s, t.x, t.y) === region) && !atWar(clanOfSt(s, t)) && !(t.besieged > s.tick - DAY))
    .map((t) => ({ t, sc: Math.hypot(t.x - from.x, t.y - from.y) + (t.clan === kin.id ? 0 : 30) + (folkOfClan(clanOfSt(s, t)) === folkOfClan(kin) ? 0 : 15) + (t.food < keepOf(t, 'food') * 0.5 ? 25 : 0) - Math.min(30, ((from.ties || {})[t.id] || 0) * 6) }))
    .sort((a, b) => a.sc - b.sc)
    .slice(0, 2)
    .map((h) => h.t);
  if (!hosts.length) return 0;
  const want = Math.round(from.pop * share);
  const rulers = new Set(livingClans(s).map((c) => c.ruler).filter(Boolean));
  const adults = s.people.filter((p) => p.settle === from.id && ageYears(s, p) >= 16 && !p.unfree && !rulers.has(p.id) && !rulers.has(p.partner));
  const fled = [], got = new Map();
  while (fled.length < want && adults.length) {
    const head = adults.splice(Math.floor(rnd(s) * adults.length), 1)[0];
    if (head.settle !== from.id) continue;
    const to = hosts[fled.length % hosts.length === 0 || hosts.length === 1 ? 0 : 1];
    for (const q of familyOf(s, head)) {
      if (q.settle !== from.id || q.unfree) continue;
      q.settle = to.id;
      q.home = null;
      q.task = null;
      q.path = null;
      q.carry = null;
      q.wealth = (q.wealth || 0) * 0.4; // most of what they had is left behind
      q.refugee = { from: from.id, at: s.tick };
      fled.push(q);
      got.set(to, (got.get(to) || 0) + 1);
    }
  }
  if (!fled.length) return 0;
  // the fields they owned are left to whoever stays
  const gone = new Set(fled.map((q) => q.id)), F = s.fieldOwner || {};
  for (const k in F) if (gone.has(F[k])) F[k] = 0;
  from.left = (from.left || 0) + fled.length;
  from.fledAt = s.tick;
  for (const [t, n] of got) {
    t.refugees = (t.refugeesAt > s.tick - YEAR ? t.refugees || 0 : 0) + n;
    t.refugeesAt = s.tick;
    t.refugeesFrom = from.name;
  }
  const where = [...got.keys()].map((t) => (t.clan !== kin.id ? `${t.name}, among the ${clanOfSt(s, t).name}` : t.name));
  const cause = why === 'war' ? `before the army of the ${foe ? foe.name : 'enemy'}` : why === 'horde' ? `before the horsemen of the ${foe ? foe.name : 'steppe'}` : why === 'hunger' ? 'the hunger' : why === 'faith' ? 'to keep their faith in peace' : 'the ruin of their home';
  log(s, `${fled.length === 1 ? 'One person' : `${fled.length} people`} fled ${from.name} ${why === 'hunger' ? 'and ' + cause : cause} with what they could carry, and found shelter in ${andList(where)}.`, 'move');
  if (fled.length >= 15) histMark(s, 'move', `${fled.length} fled ${from.name}`);
  return fled.length;
}
// once it is safe, some of those who fled go home; after a dozen years the rest belong where they are
function refugeeDay(s) {
  if (s.tick % (DAY * 2)) return; // every other day is enough
  const back = new Map();
  for (const p of s.people) {
    const r = p.refugee;
    if (!r) continue;
    if (s.tick - r.at > YEAR * 12) {
      p.refugee = null;
      continue;
    }
    if (s.tick - r.at < YEAR * 2 || ageYears(s, p) < 16 || rnd(s) > 0.02) continue;
    const home = s.settlements[r.from - 1], here = stOf(s, p);
    if (!home || !home.pop || home.nomad || home === here || (home.prosperity ?? 50) < 40 || home.besieged > s.tick - DAY || (home.fledAt && s.tick - home.fledAt < YEAR * 2)) continue;
    if (clanOfSt(s, home) !== clanOfSt(s, here) && clanOfSt(s, home).folk !== undefined && folkOfClan(clanOfSt(s, home)) !== folkOf(s, p)) continue; // strangers rule it now
    for (const q of familyOf(s, p)) {
      if (q.settle !== here.id || q.unfree) continue;
      q.settle = home.id;
      q.home = null;
      q.task = null;
      q.path = null;
      q.refugee = null;
      back.set(home, (back.get(home) || 0) + 1);
    }
  }
  for (const [home, n] of back) if (n >= 3 && rnd(s) < 0.5) log(s, `${n} of those who fled ${home.name} have come home.`, 'move');
}

// ---- outlaws and the law ----
// Men with nothing left to lose (no land, no work that feeds them, deep in debt, living on alms) may
// take to the woods. A band of outlaws makes its camp in thick woods near a road and robs the traders
// and the bearers who pass, and lives off what it steals from the country around. A ruler sends men to
// hunt them down; with Codes of law, those taken are tried before judges, and some are pardoned. The
// courts and fairer dealing also mean fewer men are driven to it in the first place.
const BAND_MAX = 12, BAND_NEAR = 35;
const bandsOf = (s) => s.bands || (s.bands = []);
const bandOf = (s, p) => p.outlaw && bandsOf(s).find((b) => b.id === p.outlaw);
// who might take to the woods: young men with nothing
function desperate(s, st, rulers) {
  // a poor man with no wife is only hopeless where there is no woman left for him to marry
  const brides = s.people.some((q) => q.settle === st.id && q.sex === 'f' && !q.partner && !q.outlaw && ageYears(s, q) >= 16 && ageYears(s, q) <= 35);
  return s.people.filter((p) => p.settle === st.id && !p.outlaw && !p.unfree && p.sex === 'm' && !rulers.has(p.id) && ageYears(s, p) >= 16 && ageYears(s, p) <= 40 && (p.wealth || 0) < 4 && (p.alms > s.tick - DAY * 2 || p.bond || (!p.partner && !brides && (p.income || 0) < 2) || (st.unrest || 0) >= 40));
}
function goOutlaw(s, p, b) {
  p.outlaw = b.id;
  p.job = null;
  cancel(p);
  p.task = null;
  p.path = null;
  p.carry = null;
  p.home = null;
}
function leaveBand(s, p) {
  p.outlaw = null;
  cancel(p);
  p.task = null;
  p.path = null;
}
// a camp in thick woods, and the place on the road nearest to it where travellers can be waylaid
function bandSite(s, st) {
  const camp = nearestTile(s, st.x + (rnd(s) - 0.5) * 20, st.y + (rnd(s) - 0.5) * 20, (i, x, y) => s.tiles[i] === T.TREE && Math.hypot(x - st.x, y - st.y) > 10 && treesAround(s, x, y, 2) >= 10 && !inTown(s, x, y), 35);
  if (!camp) return null;
  let best = null;
  for (const t of s.settlements) {
    if (!t.pop || t === st || t.nomad || Math.hypot(t.x - st.x, t.y - st.y) > 90) continue;
    // the nearest point on the way between the two places
    const vx = t.x - st.x, vy = t.y - st.y, l2 = vx * vx + vy * vy;
    const k = Math.max(0.15, Math.min(0.85, ((camp.x - st.x) * vx + (camp.y - st.y) * vy) / l2));
    const ax = st.x + vx * k, ay = st.y + vy * k, d = Math.hypot(ax - camp.x, ay - camp.y);
    if (d < 18 && (!best || d < best.d)) best = { ax, ay, d };
  }
  return { x: camp.x + 0.5, y: camp.y + 0.5, ax: best ? best.ax : camp.x + 0.5, ay: best ? best.ay : camp.y + 0.5 };
}
function banditDay(s) {
  const bands = bandsOf(s);
  const rulers = new Set(livingClans(s).map((c) => c.ruler).filter(Boolean));
  // the dead are gone from the bands; a band of one breaks up
  const men = new Map();
  for (const p of s.people) if (p.outlaw) {
    if (!men.has(p.outlaw)) men.set(p.outlaw, []);
    men.get(p.outlaw).push(p);
  }
  for (const b of bands) {
    b.men = (men.get(b.id) || []).length;
    if (b.men < 2) {
      for (const p of men.get(b.id) || []) leaveBand(s, p);
      b.gone = true;
    }
  }
  s.bands = bands.filter((b) => !b.gone);
  // new bands where misery is deep and no band is near
  for (const st of s.settlements) {
    if (!st.pop || st.pop < 25 || st.nomad || st.steppe || !marketOf(s, st)) continue;
    if (s.bands.some((b) => Math.hypot(b.x - st.x, b.y - st.y) < BAND_NEAR)) continue;
    const c = clanOfSt(s, st);
    const d = desperate(s, st, rulers);
    if (d.length < 3) continue;
    const chance = 0.03 * Math.min(3, d.length / 4) * (0.5 + (st.unrest || 0) / 50) * (c.techs.law ? 0.4 : 1) * (c.rulerTrait === 'just' && c.ruler ? 0.7 : 1);
    if (rnd(s) > chance) continue;
    const site = bandSite(s, st);
    if (!site) continue;
    const b = { id: (s.nextBand = (s.nextBand || 0) + 1), home: st.id, ...site, since: s.tick, loot: 0, robbed: 0, killed: 0 };
    const take = d.sort(() => rnd(s) - 0.5).slice(0, Math.min(6, Math.max(3, Math.round(d.length / 2))));
    for (const p of take) goOutlaw(s, p, b);
    b.chief = take[0].id;
    b.men = take.length;
    s.bands.push(b);
    log(s, `${take[0].name} and ${take.length - 1} other men of ${st.name} with nothing left to lose took to the woods as outlaws. They camp in the forest near the road and rob whoever passes.`, 'war');
  }
  for (const b of s.bands) {
    const home = s.settlements[b.home - 1];
    const c = home && clanOfSt(s, home);
    // more join, from the places around
    if (b.men < BAND_MAX && rnd(s) < 0.05) {
      const st = s.settlements.filter((t) => t.pop && !t.nomad && Math.hypot(t.x - b.x, t.y - b.y) < BAND_NEAR).sort(() => rnd(s) - 0.5)[0];
      const d = st && desperate(s, st, rulers);
      if (d && d.length) goOutlaw(s, pick(s, d), b);
    }
    // some give it up and go home, and many more once times are better at home
    const better = home && home.pop && (home.unrest || 0) < 30 && home.food / Math.max(1, home.pop) > 8;
    let back = 0;
    for (const p of men.get(b.id) || []) if (p.outlaw && rnd(s) < (better ? 0.03 : 0.008) * (c && c.techs.law ? 1.5 : 1)) {
      leaveBand(s, p);
      back++;
    }
    if (back && better && rnd(s) < 0.3) log(s, `With bread enough again in ${home.name}, ${back === 1 ? 'one of the outlaws' : `${back} of the outlaws`} came in from the woods and went back to work in the fields.`, 'war');
    // the ruler sends men to clear the woods
    if (c && c.ruler && home.pop) lawHunt(s, b, home, c, men.get(b.id) || []);
  }
}
const OUTLAW_FIGHT_DEAD = 0.12, OUTLAW_POSSE_DEAD = 0.05;
// Under a ruler's peace, and more so under written law, an outlaw knows that blood on his hands means
// the rope if he is taken: most robbers take the load and let the man go (in the old tribes a robbery
// was a fight, and the man robbed often died of it). The men sent into the woods come to take the
// outlaws before the chief or the judges, not to kill them, so most give themselves up; and where a
// chief sits in judgement, the kin of most of those taken pay for what was stolen and spilled, and
// only the leaders and the worst die for it.
const ROB_KILL = +(process.env.ROB_KILL || 0.12);
const robKillMul = (c) => (!c || !isState(c) ? 1 : c.techs.law ? +(process.env.ROB_KILL_LAW || 0.25) : +(process.env.ROB_KILL_CHIEF || 0.35));
const OUTLAW_FIGHT_CHIEF = +(process.env.OUTLAW_FIGHT_CHIEF || 0.6), OUTLAW_FIGHT_LAW = +(process.env.OUTLAW_FIGHT_LAW || 0.45);
const HANG_TRIBE = 0.6, HANG_CHIEF = +(process.env.HANG_CHIEF || 0.4), HANG_LAW = +(process.env.HANG_LAW || 0.6);
// A new ruler often began with a pardon: the outlaws of the woods could come home and start again.
function pardonOutlaws(s, c, ru) {
  if (!s.bands || !s.bands.length) return;
  const mine = s.bands.filter((b) => { const t = s.settlements[b.home - 1]; return t && t.clan === c.id; });
  if (!mine.length) return;
  const t = c.rulerTrait;
  if (rnd(s) > (t === 'just' || t === 'pious' ? 0.85 : t === 'greedy' || t === 'bold' ? 0.3 : 0.6)) return;
  let n = 0;
  for (const p of s.people) if (p.outlaw && mine.some((b) => b.id === p.outlaw) && !(mine.find((b) => b.id === p.outlaw).chief === p.id && rnd(s) < 0.5)) {
    leaveBand(s, p);
    n++;
  }
  if (n) log(s, `${ru.name}, new to the rule of the ${c.name}, pardoned the outlaws of the woods. ${n === 1 ? 'One man came' : `${n} men came`} home to their families.`, 'rule');
}
function lawHunt(s, b, home, c, men) {
  if (b.huntAt > s.tick - DAY * 2 || s.tick - b.since < DAY) return;
  const chance = 0.04 + (b.lastRob > s.tick - DAY * 2 ? 0.08 : 0) + (c.techs.law ? 0.06 : 0) + (c.rulerTrait === 'bold' ? 0.04 : 0) + (b.killed ? 0.05 : 0);
  if (rnd(s) > chance) return;
  b.huntAt = s.tick;
  const out = men.filter((p) => p.outlaw === b.id);
  if (!out.length) return;
  const posse = fighters(s, home).slice(0, Math.max(4, out.length * 2));
  if (posse.length < 3) return;
  const sa = posse.length * arms(c) * (c.techs.crossbows ? 1.2 : 1), sb = out.length * 1.6; // the outlaws know the woods
  const ru = rulerOf(s, c);
  if (rnd(s) < sa / (sa + sb)) {
    // Most outlaws were taken alive or gave themselves up. Before there were laws their kin paid the
    // price of what they took and they were sent home in shame; under the law the judges hanged a
    // few, the leaders and those with blood on their hands, and fined, flogged or pardoned the rest.
    let dead = 0, hanged = 0, home2 = 0;
    for (const p of out) {
      const chief = p.id === b.chief;
      if (rnd(s) < OUTLAW_FIGHT_DEAD * (c.techs.law ? OUTLAW_FIGHT_LAW : c.techs.chiefdom ? OUTLAW_FIGHT_CHIEF : 1)) {
        die(s, p, 'was killed when the soldiers came for the outlaws');
        dead++;
      } else if (rnd(s) < (b.killed ? (chief ? 0.8 : 0.25) : chief ? 0.35 : 0.05) * (c.techs.law ? HANG_LAW : c.techs.chiefdom ? HANG_CHIEF : HANG_TRIBE)) {
        die(s, p, c.techs.law ? 'was hanged as an outlaw' : 'was put to death for the blood the outlaws shed');
        hanged++;
      } else {
        leaveBand(s, p);
        p.wealth = 0; // fined, or their kin paid for what they took
        p.content = Math.max(0, (p.content || 50) - 10);
        home2++;
      }
    }
    b.gone = true;
    s.bands = s.bands.filter((q) => q !== b);
    const nn = (n) => (n === 1 ? 'was' : 'were');
    const tried = c.techs.law
      ? ` Those taken alive were tried before the judges: ${hanged ? `${hanged} ${nn(hanged)} hanged, ` : ''}${home2 ? `${home2} ${nn(home2)} fined or flogged and sent home` : 'none was spared'}.`
      : `${hanged ? ` ${hanged} ${nn(hanged)} put to death for the blood they had shed.` : ''}${home2 ? ` ${home2} ${nn(home2)} sent home in shame, and their kin paid for what they had taken.` : ''}`;
    log(s, `${ru ? `${titleOf(s, c, ru)} ${ru.name}` : `The ${c.name}`} sent ${posse.length} men into the woods near ${home.name} after the outlaws.${dead ? ` ${dead} died fighting.` : ''}${tried} The road is safe again.`, 'war');
  } else {
    let lost = 0;
    for (const p of posse) if (rnd(s) < OUTLAW_POSSE_DEAD) {
      die(s, p, 'was killed by outlaws in the woods');
      lost++;
    }
    b.beat = (b.beat || 0) + 1;
    log(s, `Men sent after the outlaws near ${home.name} came back empty-handed${lost ? `, and ${lost} of them did not come back at all` : ''}. The outlaws know the woods better.`, 'war');
  }
}
// every little while: travellers passing the place where a band lies in wait may be robbed
function robTick(s) {
  if (s.tick % 20 || !s.bands || !s.bands.length) return;
  for (const b of s.bands) {
    for (const p of s.people) {
      const t = p.task;
      if (t && t.type === 'pilgrim' && t.stage === 0 && !t.passed && (p.wealth || 0) >= 1 && Math.abs(p.x - b.ax) <= 6 && Math.abs(p.y - b.ay) <= 6 && Math.hypot(p.x - b.ax, p.y - b.ay) <= 6) {
        // pilgrims on the road carry their offerings, and the outlaws know it
        t.passed = true;
        if (rnd(s) > 0.4) continue;
        const take = Math.min(p.wealth, 3);
        p.wealth -= take;
        b.loot += take;
        b.robbed++;
        b.lastRob = s.tick;
        const h = holyById(s, t.holy), home = s.settlements[b.home - 1];
        if (rnd(s) < (ROB_KILL * 2) / 3 * robKillMul(home && home.pop ? clanOfSt(s, home) : null)) {
          b.killed = (b.killed || 0) + 1;
          die(s, p, `was killed by outlaws on the road to ${h ? h.name : 'a holy place'}`);
        } else if (rnd(s) < 0.2) log(s, `Outlaws near ${home ? home.name : 'the road'} robbed pilgrims on their way to ${h ? h.name : 'a holy place'}.`, 'war');
        continue;
      }
      if (!t || t.passed || !p.carry || p.outlaw) continue;
      const road = (t.type === 'trade' && t.stage === 1) || t.type === 'dues';
      // on the road by the ambush, or coming back through the woods near the camp with a load
      const nearRoad = road && Math.abs(p.x - b.ax) <= 6 && Math.abs(p.y - b.ay) <= 6 && Math.hypot(p.x - b.ax, p.y - b.ay) <= 6;
      const nearCamp = !road && t.stage === 'return' && Math.abs(p.x - b.x) <= 7 && Math.abs(p.y - b.y) <= 7 && Math.hypot(p.x - b.x, p.y - b.y) <= 7;
      if (!nearRoad && !nearCamp) continue;
      t.passed = true;
      if (rnd(s) > (road ? 0.5 : 0.3)) continue; // slipped past
      const { kind, n } = p.carry;
      b.loot += n * BASE_PRICE[kind];
      b.robbed++;
      b.lastRob = s.tick;
      const st = s.settlements[p.settle - 1];
      if (st) st.robbed = (st.robbed || 0) + 1;
      p.carry = null;
      if (!road) {
        // nothing more to do on this trip
      } else if (t.type === 'dues') {
        // the dues were counted in town when they were sent: the loss falls on the town's store
        const town = t.to && s.settlements[t.to - 1];
        if (town && kind === 'food') town.food = Math.max(0, town.food - n);
      } else {
        cancel(p); // home again with nothing
        p.path = null;
      }
      const home = s.settlements[b.home - 1];
      if (rnd(s) < ROB_KILL * robKillMul(home && home.pop ? clanOfSt(s, home) : null)) {
        b.killed = (b.killed || 0) + 1;
        die(s, p, `was killed by outlaws on the road near ${home ? home.name : 'the woods'}`);
      } else if (b.robbed === 1 || rnd(s) < 0.15) log(s, `Outlaws near ${home ? home.name : 'the road'} robbed ${p.name} of a load of ${kind}.`, 'war');
    }
  }
}

// ---- nobles and their estates ----
// In a realm with chiefs, the ruler grants the places beyond the seat to great men as estates: the
// lord holds a good share of the land and its rents, and in return brings the place's men when the
// realm goes to war (more of them than a levy would). His eldest son inherits the estate. A strong
// lord under a weak ruler (a child, a newcomer, a beaten or hated one) may refuse men and dues; the
// ruler may march on him, or let him be, and a lord who beats the ruler's men takes his place out of
// the realm and rules it himself.
const holderOf = (s, t) => t.holder && byId(s, t.holder);
function estateDay(s) {
  for (const c of livingClans(s)) {
    const ru = c.techs.chiefdom && rulerOf(s, c);
    const mine = s.settlements.filter((t) => t.clan === c.id && t.pop && !t.nomad && !t.steppe);
    const seat = ru && seatOf(s, c);
    for (const t of mine) if (t.holder && (!ru || t === seat)) endEstate(s, t);
    if (!ru || !seat || c.steppe) continue;
    const title = titleOf(s, c, ru);
    for (const t of mine) {
      if (t === seat) continue;
      let lord = holderOf(s, t);
      // a lord who dies leaves the estate to his eldest son in the place, or it goes back to the ruler
      if (t.holder && (!lord || lord.settle !== t.id)) {
        const son = s.people.filter((p) => p.settle === t.id && p.father === t.holder && p.sex === 'm' && ageYears(s, p) >= 14).sort((a, b) => ageYears(s, b) - ageYears(s, a))[0];
        if (son) {
          t.holder = son.id;
          son.estate = t.id;
          lord = son;
        } else {
          endEstate(s, t);
          lord = null;
        }
      }
      // only a realm of three places or more is parcelled out; a smaller one keeps the lords it has
      if (!t.holder && mine.length >= 3 && t.pop >= 20 && rnd(s) < 0.05) grantEstate(s, c, ru, t, title);
    }
    // how strong the ruler is, and whether any lord dares defy him
    const weak = ageYears(s, ru) < 18 || s.tick - (c.rulerSince || 0) < YEAR * 2 || (seat.unrest || 0) >= 50 || (c.beatenAt && s.tick - c.beatenAt < YEAR * 3) || c.lord || gripOf(c) < 32;
    const kingPow = seat.pop * (weak ? 0.5 : 1) * (c.rulerTrait === 'bold' ? 1.3 : 1);
    for (const t of mine) {
      const lord = holderOf(s, t);
      if (!lord || t === seat) continue;
      const lordPow = t.pop * (1 + (t.estateFields || 0) / 20) * ((t.unrest || 0) < 30 ? 1.2 : 0.8);
      if (!t.defiant) {
        if (lordPow > kingPow * (weak ? 0.35 : 0.7) && s.tick - (t.lordSince || 0) > YEAR && !(t.pardonAt > s.tick - YEAR * 4) && rnd(s) < (weak ? 0.012 : 0.003)) {
          t.defiant = true;
          t.defiantAt = s.tick;
          log(s, `Lord ${lord.name} of ${t.name} refuses ${title.toLowerCase()} ${ru.name} his men and his dues${weak ? `. ${ru.name} is ${ageYears(s, ru) < 18 ? 'only a child' : s.tick - (c.rulerSince || 0) < YEAR * 2 ? 'new to the throne' : 'weak'}, and the great lords know it` : ''}.`, 'rule');
          histMark(s, 'rule', `Lord ${lord.name} of ${t.name} defied the ${c.name}`);
        }
        continue;
      }
      if (s.tick - t.defiantAt < DAY) continue;
      // the ruler marches on him, or lets him be
      if (rnd(s) < 0.08 + (c.rulerTrait === 'bold' ? 0.05 : 0) + (weak ? 0 : 0.04)) {
        const posse = fighters(s, seat).slice(0, Math.max(6, Math.round(fighters(s, t).length * 1.3)));
        const his = fighters(s, t);
        const sa = posse.length * arms(c), sb = Math.max(1, his.length) * arms(c) * 1.2 * (1 + wallNowOf(t) * 0.9) * (t.castle ? 1.8 : 1); // a lord in his castle
        if (rnd(s) < sa / (sa + sb)) {
          const killed = rnd(s) < 0.4;
          log(s, `${title} ${ru.name} marched on ${t.name} and broke Lord ${lord.name}${killed ? ', who died in the fighting' : ', who was stripped of his estate'}. ${t.name} keeps faith with the ${c.name} again.`, 'war');
          if (killed) die(s, lord, `fighting the ${title.toLowerCase()}'s men at ${t.name}`);
          endEstate(s, t);
          t.defiant = false;
          t.pardonAt = s.tick;
        } else {
          for (const p of posse) if (rnd(s) < 0.12) die(s, p, `fighting Lord ${lord.name}'s men at ${t.name}`);
          lordBreaksAway(s, c, ru, t, lord, title);
        }
      } else if (weak && rnd(s) < 0.02) {
        t.defiant = false;
        t.freeLord = true;
        t.pardonAt = s.tick;
        log(s, `${title} ${ru.name} let Lord ${lord.name} of ${t.name} keep his dues. The great lords grow stronger and the crown weaker.`, 'rule');
      }
    }
  }
}
function grantEstate(s, c, ru, t, title) {
  // a kinsman of the ruler living there first, else the head of the richest household
  const men = s.people.filter((p) => p.settle === t.id && p.sex === 'm' && ageYears(s, p) >= 20 && !p.unfree && !p.outlaw && !p.estate);
  if (!men.length) return;
  const kin = new Set(c.nobles || []);
  const lord = men.find((p) => kin.has(p.id)) || men.sort((a, b) => (b.wealth || 0) - (a.wealth || 0))[0];
  t.holder = lord.id;
  t.lordSince = s.tick;
  lord.estate = t.id;
  // the estate: a share of the place's common fields
  const F = fieldsOf(s), own = landOwner(s), r = Math.ceil(terrRadius(t)) + 2;
  let n = 0;
  for (let y = Math.max(0, Math.floor(t.y - r)); y <= Math.min(H - 1, Math.ceil(t.y + r)) && n < Math.max(2, (t.fields || 0) * 0.25); y++)
    for (let x = Math.max(0, Math.floor(t.x - r)); x <= Math.min(W - 1, Math.ceil(t.x + r)) && n < Math.max(2, (t.fields || 0) * 0.25); x++) {
      const i = y * W + x;
      if (own[i] === t.id && s.tiles[i] === T.FIELD && (F[i] == null || F[i] === 0)) {
        F[i] = lord.id;
        n++;
      }
    }
  t.estateFields = n;
  if (!c.estateTold || rnd(s) < 0.3) log(s, `${title} ${ru.name} granted ${t.name} as an estate to ${lord.name}${kin.has(lord.id) ? ', a kinsman' : ''}. He holds its land${n ? ` (${n} fields)` : ''} and will bring its men when the ${c.name} go to war.`, 'rule');
  c.estateTold = true;
}
function endEstate(s, t) {
  const lord = holderOf(s, t);
  if (lord && lord.estate === t.id) delete lord.estate;
  t.holder = null;
  t.defiant = false;
  t.freeLord = false;
  t.estateFields = 0;
}
function lordBreaksAway(s, c, ru, t, lord, title) {
  const n = newClan(s, c.id);
  n.god = c.god;
  n.faith = c.faith;
  t.clan = n.id;
  t.defiant = false;
  t.holder = null;
  delete lord.estate;
  n.ruler = lord.id;
  n.rulerSince = s.tick;
  n.rulerTrait = traitOf(s, lord);
  n.rulerTitle = titleOf(s, n, lord);
  n.house = lord.name;
  n.reign = 1;
  s.rel = s.rel || {};
  s.rel[relKey(c, n)] = { t: 0.7, truce: 0, raids: 0, taken: 0 };
  log(s, `The men of ${title.toLowerCase()} ${ru.name} were beaten at ${t.name}. Lord ${lord.name} now rules ${t.name} as his own, and its people call themselves the ${n.name}.`, 'war');
  histMark(s, 'rule', `Lord ${lord.name} broke away from the ${c.name}`);
}

// Each tribe group as a whole: what it made, used, bought and sold, and trade with neighbours.
function countryDay(s) {
  const sum = (sts, key) => {
    const o = {};
    for (const st of sts) for (const [g, n] of Object.entries(st[key] || {})) o[g] = (o[g] || 0) + n;
    return o;
  };
  for (const c of s.clans) {
    const sts = s.settlements.filter((t) => t.clan === c.id && t.pop);
    if (!sts.length) continue;
    const pop = sts.reduce((n, t) => n + t.pop, 0);
    c.econ = {
      made: sum(sts, 'made'),
      use: sum(sts, 'use'),
      imp: c.impToday || {},
      exp: c.expToday || {},
      partners: c.partnersToday || [],
      wealth: sts.reduce((n, t) => n + (t.wealth || 0), 0),
      prosperity: Math.round(sts.reduce((n, t) => n + (t.prosperity || 50) * t.pop, 0) / Math.max(1, pop)),
    };
    c.impToday = {};
    c.expToday = {};
    c.partnersToday = [];
    // tolls taken from caravans, over about the last year
    c.tolls = +((c.tolls || 0) * 0.78 + (c.tollToday || 0)).toFixed(1);
    if (c.tolls >= 15 && !c.tollTold) {
      c.tollTold = true;
      log(s, `The ${c.name} take a toll from every caravan that comes to their markets or crosses their land, paid in a share of the goods.`, 'trade');
    }
    c.tollToday = 0;
  }
  // bands that do not trade meet with gifts: a share of what each has most of, given freely, keeps
  // the peace between them (and is remembered)
  const all = livingClans(s);
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      if (a.techs.barter && b.techs.barter) continue;
      const pair = closestPair(s, a, b);
      if (!pair || pair.d > 55 || rnd(s) > 0.5) continue;
      const [A, B] = pair.st;
      const gift = (from, to, cf, ct) => {
        let g = null, most = 0;
        for (const k of ['food', 'hides', 'wood', 'tools', 'clothes', 'pots']) {
          const spare = ((from[k] || 0) - keepOf(from, k) * 1.2) * BASE_PRICE[k];
          if (spare > most) [g, most] = [k, spare];
        }
        if (!g || most < 3) return false;
        const n = Math.min(most * 0.1, 12) / BASE_PRICE[g];
        from[g] -= n;
        to[g] = (to[g] || 0) + n;
        tally(from, 'ex', g, n);
        tally(to, 'im', g, n);
        (cf.expToday = cf.expToday || {})[g] = (cf.expToday[g] || 0) + n;
        (ct.impToday = ct.impToday || {})[g] = (ct.impToday[g] || 0) + n;
        return true;
      };
      const ga = gift(A, B, a, b), gb = gift(B, A, b, a);
      if (!ga && !gb) continue;
      (a.partnersToday = a.partnersToday || []).push(b.name);
      (b.partnersToday = b.partnersToday || []).push(a.name);
      const k = relKey(a, b);
      s.giftTold = s.giftTold || {};
      if (!s.giftTold[k]) {
        s.giftTold[k] = 1;
        log(s, `People of ${A.name} and ${B.name} met and exchanged gifts. The ${a.name} and the ${b.name} part as friends.`, 'trade');
      }
    }
  // trade between tribe groups that both know barter and live near enough to meet
  const live = livingClans(s).filter((c) => c.techs.barter);
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      const pair = closestPair(s, a, b);
      const reach = 70 + (a.techs.roads && b.techs.roads ? 30 : 0) + (a.techs.sailing || b.techs.sailing ? 20 : 0);
      // only what is worth carrying far goes the long way: salt, tin, amber, dyes, horses
      if (!pair || pair.d > reach + 70) continue;
      const far = pair.d > reach;
      // each sells what it has most to spare of, for what it lacks most, at fair value
      const [A, B] = pair.st;
      if (gatesShut(s, A) || gatesShut(s, B)) continue; // the gates are shut against the sickness
      const best = (from, to, only) => {
        let g = null, v = 0, score = 1.25;
        for (const k of GOODS) {
          if (only && !FAR_GOODS.has(k)) continue;
          const spare = ((from[k] || 0) - keepOf(from, k) * 1.3) * BASE_PRICE[k];
          if (spare < 2) continue;
          // what is cheap here and dear there: shortages first, then the best price gap
          const lack = (keepOf(to, k) - (to[k] || 0)) * BASE_PRICE[k];
          const gain = priceOf(to, k) / priceOf(from, k) + (lack > 2 ? 1 : 0);
          if (gain > score) {
            score = gain;
            g = k;
            v = Math.min(spare, lack > 2 ? lack : keepOf(to, k) * 0.3 * BASE_PRICE[k]);
          }
        }
        return g ? { g, v } : null;
      };
      let ab = best(A, B, far), ba = best(B, A);
      if (far && !ab) {
        ab = best(A, B);
        ba = best(B, A, true);
      }
      if (!ab || !ba) continue;
      const v = Math.min(ab.v, ba.v, tradeCap(a) * 3, tradeCap(b) * 3) * (econStage(a) === 3 && econStage(b) === 3 ? 1 + 0.5 * Math.pow(Math.min(coinOf(a), coinOf(b)), 3) : 1) * (a.techs.banking && b.techs.banking ? 1.2 : 1); // coins make trade easier, and bills of exchange easier still
      if (v < 2) continue;
      const takers = tollTakers(s, a, b, A, B);
      const move = (from, to, g, cf, ct) => {
        const n = v / BASE_PRICE[g];
        from[g] -= n;
        // every ruler whose land or market the caravan passes takes a share at the toll gate
        let kept = 0;
        for (const tk of takers) {
          const x = n * tk.rate;
          tk.seat[g] = (tk.seat[g] || 0) + x;
          tally(tk.seat, 'im', g, x);
          tk.c.tollToday = (tk.c.tollToday || 0) + x * BASE_PRICE[g];
          kept += x;
          if (tk.via) tk.via.caravans = (tk.via.caravans || 0) + v * 0.5;
        }
        to[g] = (to[g] || 0) + n - kept;
        tally(from, 'ex', g, n);
        tally(to, 'im', g, n - kept);
        from.caravans = (from.caravans || 0) + v;
        cf.expToday[g] = (cf.expToday[g] || 0) + n;
        ct.impToday[g] = (ct.impToday[g] || 0) + n;
      };
      a.expToday = a.expToday || {};
      a.impToday = a.impToday || {};
      b.expToday = b.expToday || {};
      b.impToday = b.impToday || {};
      swapClaims(A, ab.g, v / BASE_PRICE[ab.g], ba.g, v / BASE_PRICE[ba.g]);
      swapClaims(B, ba.g, v / BASE_PRICE[ba.g], ab.g, v / BASE_PRICE[ab.g]);
      move(A, B, ab.g, a, b);
      move(B, A, ba.g, b, a);
      // for the map: who traded with whom, and what went each way
      s.trades = (s.trades || []).filter((t) => s.tick - t[4] < DAY * 2 && !(t[0] === A.id && t[1] === B.id));
      s.trades.push([A.id, B.id, ab.g, ba.g, s.tick]);
      (a.partnersToday = a.partnersToday || []).push(b.name);
      (b.partnersToday = b.partnersToday || []).push(a.name);
      a.tradeWith = a.tradeWith || {};
      if (!a.tradeWith[b.id]) {
        a.tradeWith[b.id] = true;
        log(s, `The ${a.name} and the ${b.name} began to trade: ${ab.g} from ${A.name} for ${ba.g} from ${B.name}.`, 'trade');
      } else if (rnd(s) < 0.04) log(s, `Traders from ${B.name} brought ${ba.g} to ${A.name} and left with ${ab.g}.`, 'trade');
    }
  }
}
const FAR_GOODS = new Set(['tin', 'salt', 'amber', 'dye', 'horses']);
// who takes a toll from a caravan between A and B: the rulers of both ends at their markets, and any
// ruler whose land lies on the way between
function tollTakers(s, a, b, A, B) {
  const out = [];
  for (const c of [a, b]) {
    const seat = c.ruler && c.techs.chiefdom && seatOf(s, c);
    if (seat) out.push({ c, seat, rate: c.techs.roads ? 0.05 : 0.03 });
  }
  const own = landOwner(s), seen = new Set([a.id, b.id]);
  for (const f of [0.33, 0.5, 0.67]) {
    const x = Math.round(A.x + (B.x - A.x) * f), y = Math.round(A.y + (B.y - A.y) * f);
    const o = inMap(x, y) && own[idx(x, y)];
    const t = o && s.settlements[o - 1], c = t && clanOfSt(s, t);
    if (!c || seen.has(c.id)) continue;
    seen.add(c.id);
    const seat = c.ruler && c.techs.chiefdom && seatOf(s, c);
    if (seat) out.push({ c, seat, rate: 0.06, via: t });
  }
  return out;
}
function closestPair(s, a, b) {
  let best = null;
  for (const x of s.settlements) {
    if (x.clan !== a.id || !x.pop || (x.nomad && !x.steppe)) continue;
    for (const y of s.settlements) {
      if (y.clan !== b.id || !y.pop || (y.nomad && !y.steppe)) continue;
      const d = Math.hypot(x.x - y.x, x.y - y.y);
      if (!best || d < best.d) best = { d, st: [x, y] };
    }
  }
  return best;
}

// What people use up each day. Running short hurts: see the cold, spoilage and work rules.
function useGoods(s, st, c) {
  const winter = seasonOf(s) === 3;
  const used = {};
  if (c.techs.fire) {
    const fuel = st.pop * (winter ? 0.35 : 0.12) * (st.nomad ? 0.5 : 1);
    used.wood = Math.min(st.wood, fuel);
    st.wood -= used.wood;
    tally(st, 'us', 'wood', used.wood);
  }
  // salt on every table, where it can be had: it keeps meat and fish through the winter
  if (st.saltWant) {
    used.salt = Math.min(st.salt || 0, st.pop * 0.015);
    st.salt = (st.salt || 0) - used.salt;
    tally(st, 'us', 'salt', used.salt);
    st.salted = used.salt >= st.pop * 0.012;
  }
  // horses grow old and die, or are worked to death
  if (st.horses > 0.5) {
    tally(st, 'us', 'horses', st.horses * 0.01);
    st.horses *= 0.99;
  }
  if (c.techs.hides) {
    used.clothes = Math.min(st.clothes || 0, st.pop * 0.025);
    st.clothes = (st.clothes || 0) - used.clothes;
    tally(st, 'us', 'clothes', used.clothes);
  }
  if (c.techs.pottery) {
    used.pots = (st.pots || 0) * 0.03; // breakage
    st.pots = (st.pots || 0) - used.pots;
    tally(st, 'us', 'pots', used.pots);
  }
  used.tools = (st.tools || 0) * 0.03 / 0.97;
  tally(st, 'us', 'tools', used.tools);
  st.used = used;
  // far more than a place can use: raw hides rot, and spare goods are lost, broken or given away
  for (const [g, rate] of [['hides', 0.08], ['clothes', 0.03], ['pots', 0.03], ['tools', 0.03]]) {
    const over = (st[g] || 0) - Math.max(stockAim(st, g), 2) * 3;
    if (over > 0) st[g] -= over * rate;
  }
  const short = [];
  if (c.techs.fire && st.wood < 1) short.push('firewood');
  if (c.techs.hides && (st.clothes || 0) < st.pop * 0.5) short.push('clothes');
  if (c.techs.pottery && (st.pots || 0) < st.pop * 0.3) short.push('pots');
  if (c.techs.knapping && (st.tools || 0) < st.pop * 0.15) short.push('tools');
  // the chronicle notes when a big place starts going without
  if (st.pop >= 10 && st.short) for (const k of short) if (!st.short.includes(k)) log(s, `${st.name} is running out of ${k}.`, 'hurt');
  st.short = short;
}

// In summer the herders of a place with hills near it drive the flocks up to the high pastures and
// live there in a shieling (a hut of turf and stone) until autumn: the grass up there is sweet in
// summer, and the grazing at home gets a rest
function summerOf(s, st) {
  if (st.summer === false && s.tick - (st.summerAt || 0) < YEAR * 3) return null;
  const own = landOwner(s);
  if (st.summer && s.tiles[idx(st.summer.x, st.summer.y)] === T.GRASS && (!own[idx(st.summer.x, st.summer.y)] || own[idx(st.summer.x, st.summer.y)] === st.id)) return st.summer;
  const region = regionAt(s, st.x, st.y);
  // up beyond the worked land if there is hill grass out there, else the far edge of its own land
  const ok = (free) => (i, x, y) => {
    const d = Math.hypot(x - st.x, y - st.y);
    return d >= 12 && s.tiles[i] === T.GRASS && (free ? !own[i] : own[i] === st.id) && slopeOf(s, x, y) >= 0.5 && !onRoad(s, x, y) && regionAt(s, x + 0.5, y + 0.5) === region;
  };
  const spot = nearestTile(s, st.x, st.y, ok(true), 32) || nearestTile(s, st.x, st.y, ok(false), 32);
  st.summerAt = s.tick;
  st.summer = spot ? { x: spot.x, y: spot.y } : false;
  return st.summer || null;
}
const summerOn = (s, st) => seasonOf(s) === 1 && (st.herd || 0) >= 8 && !st.nomad && !st.steppe && !!st.summer;
// where the flocks are today
const grazeAt = (s, st) => (summerOn(s, st) ? st.summer : st.pasture);
// is this open grazing: mostly grass round about, and no houses on it?
function openGrass(s, x, y, share) {
  let g = 0, n = 0;
  for (let dy = -3; dy <= 3; dy++)
    for (let dx = -3; dx <= 3; dx++) {
      if (!inMap(x + dx, y + dy)) continue;
      n++;
      if (s.tiles[idx(x + dx, y + dy)] === T.GRASS) g++;
    }
  return g >= n * share && !(share && s.buildings.some((b) => Math.abs(b.x - x) <= 3 && Math.abs(b.y - y) <= 3));
}
// where a settlement's flocks graze: open grass on its own land, a little way out
function pasture(s, st) {
  if (seasonOf(s) === 1 && (st.herd || 0) >= 8 && !st.nomad && !st.steppe && summerOf(s, st)) {
    if (!st.upTold) {
      st.upTold = true;
      if (st.pop >= 10) log(s, `The herders of ${st.name} drove the flocks up to the summer pastures in the hills. They will live up there in a shieling and bring them down in the autumn.`, 'farm');
    }
    return { tx: st.summer.x + 0.5 + (rnd(s) - 0.5) * 3, ty: st.summer.y + 0.5 + (rnd(s) - 0.5) * 3 };
  }
  // the common grazing lies on open grass beyond the houses, and moves out as the place grows
  if (!st.pasture || s.tiles[idx(st.pasture.x, st.pasture.y)] !== T.GRASS || (s.tick - (st.pastureAt || 0) > YEAR * 2 && !openGrass(s, st.pasture.x, st.pasture.y, 0.55))) {
    const plan = planOf(s, st), out = Math.max(5, plan ? plan.R + 4 : 6);
    const ok = (far, share) => (i, x, y) => s.tiles[i] === T.GRASS && Math.hypot(x - st.x, y - st.y) > far && !onRoad(s, x, y) && openGrass(s, x, y, share);
    landOf = st.id;
    const spot = nearestTile(s, st.x + (rnd(s) - 0.5) * 6, st.y + (rnd(s) - 0.5) * 6, ok(out, 0.75), out + 12) || nearestTile(s, st.x, st.y, ok(5, 0.55), out + 12)
      || (st.pasture && s.tiles[idx(st.pasture.x, st.pasture.y)] === T.GRASS ? st.pasture : nearestTile(s, st.x, st.y, ok(5, 0), 14));
    landOf = 0;
    st.pasture = spot ? { x: spot.x, y: spot.y } : { x: Math.floor(st.x) + 4, y: Math.floor(st.y) };
    st.pastureAt = s.tick;
  }
  return { tx: st.pasture.x + 0.5 + (rnd(s) - 0.5) * 3, ty: st.pasture.y + 0.5 + (rnd(s) - 0.5) * 3 };
}

function decide(s, p) {
  const kx = kp(s, p);
  const age = ageYears(s, p);
  const st = stOf(s, p);
  if (p.outlaw) {
    // an outlaw sleeps and eats at the camp in the woods, and lies in wait by the road
    const b = bandOf(s, p);
    if (!b) p.outlaw = null;
    else {
      const j = (r) => (rnd(s) - 0.5) * r;
      if (isNight(s)) return { type: 'sleep', tx: b.x + j(2), ty: b.y + j(2) };
      if (p.hunger < 45 && st.food >= 1) return { type: 'eat', tx: b.x + j(2), ty: b.y + j(2), steal: true };
      return rnd(s) < 0.6 ? { type: 'socialize', tx: b.ax + j(4), ty: b.ay + j(4), t: 80 } : { type: 'socialize', tx: b.x + j(3), ty: b.y + j(3), t: 60 };
    }
  }
  if (p.job === 'herder' && summerOn(s, st)) {
    const j = (r) => (rnd(s) - 0.5) * r;
    if (isNight(s)) return { type: 'sleep', tx: st.summer.x + 0.5 + j(1.5), ty: st.summer.y + 0.5 + j(1.5) };
    if (p.hunger < 45 && st.food >= 1) return { type: 'eat', tx: st.summer.x + 0.5 + j(1.5), ty: st.summer.y + 0.5 + j(1.5) };
  }
  if (isNight(s)) {
    const h = homeSpot(s, p);
    return { type: 'sleep', tx: h.x, ty: h.y };
  }
  if (p.hunger < 45) {
    // far out from the camp, the hungry eat what they gather where they find it rather than walk back
    const far = s.rivers && Math.hypot(st.x - p.x, st.y - p.y) > FAR_EAT;
    if (st.food >= 1 && !far) {
      const m = mealSpot(s, p, st);
      return { type: 'eat', tx: m.x, ty: m.y };
    }
    const f = foodTarget(s, p);
    if (f && f.type === 'forage') return { ...f, selfFeed: true };
    if (st.food >= 1) {
      const m = mealSpot(s, p, st);
      return { type: 'eat', tx: m.x, ty: m.y };
    }
  }
  // the very sick lie abed and work at nothing
  if (isAbed(p) && (age >= 6 || p.sick.abed)) {
    return { type: 'socialize', ...bedSpot(s, p, st), t: 60, abed: true };
  }
  // the healer goes round the beds first, even before their own
  if (p.job === 'healer' && st.beds) {
    const q = wantsHealer(s, p, st);
    if (q) return { type: 'heal', who: q.id };
  }
  // someone of theirs lies sick: they sit with them, with an hour snatched here and there for work
  if (p.tends && rnd(s) < 0.8) {
    const q = bedOf(s, p, st);
    if (q) return { type: 'nurse', who: q.id };
  }
  // everyone gathers in the square on a festival day
  if (feasting(s, st) && st.feastSeason === 2 && age >= 6 && rnd(s) < 0.6) {
    const f = feastSpot(s, st);
    return { type: 'socialize', tx: f.x, ty: f.y, t: 60 };
  }
  if (age < 6) {
    const m = byId(s, p.mother);
    if (m) return { type: 'follow', who: m.id, t: 40 };
    return { type: 'wander', tx: st.x + (rnd(s) - 0.5) * 6, ty: st.y + (rnd(s) - 0.5) * 6, t: 20 };
  }
  // at harvest time children of eight and up go out to the fields with everyone else
  const reaping = st.reapCall > s.tick && !st.nomad;
  // dusk: the day's work is done. Those near home come in for supper and sit by the fire (in a
  // town, by their own door) until it is time to sleep; reapers work on while the light lasts,
  // and those far afield camp where they are
  if (timeOfDay(s) >= DUSK && !reaping && !(p.job === 'herder' && summerOn(s, st)) && Math.hypot(st.x - p.x, st.y - p.y) < DUSK_REACH) {
    const ev = feasting(s, st) ? feastSpot(s, st) : eveningSpot(s, p, st); // on a feast night supper is eaten round the great fire
    if (p.hunger < SUPPER && st.food >= 1) return { type: 'eat', tx: ev.x, ty: ev.y, supper: true };
    const tryst = p.sweetOn && ties.walkOut(s, p, st, st.pop >= TOWN_HEARTH ? ringOf(st) : 1.1 + Math.sqrt(st.pop) * 0.22);
    if (tryst) return { type: 'socialize', tx: tryst.x, ty: tryst.y, t: Math.max(8, Math.round(DAY * (NIGHT_START - timeOfDay(s)))), court: true };
    return { type: 'socialize', tx: ev.x, ty: ev.y, t: Math.max(8, Math.round(DAY * (NIGHT_START - timeOfDay(s)))), hearth: true };
  }
  if (age < 13 && age >= 8 && reaping && rnd(s) < 0.7) {
    const f = ripeNear(s, st, p, 16);
    if (f) return { ...f, child: true };
  }
  if (age < 13) {
    // children work more each year: a little at six, most of the day by twelve. Boys of eight and up
    // mind the flocks, every child fetches kindling, and the rest of their work is picking berries
    if (rnd(s) < Math.min(0.75, 0.15 + (age - 6) * 0.1)) {
      const r = rnd(s);
      if (p.sex === 'm' && age >= 8 && st.herd > 0 && !st.steppe && r < 0.4) return { type: 'herd', ...pasture(s, st), t: 40, child: true };
      if (p.sex === 'f' && age >= 9 && r < 0.4 && threshedOf(st) >= 2 && !st.milled && readyOf(st) < st.pop * 4) return { type: 'grind', ...homeAt(s, p), child: true };
      if (p.sex === 'f' && age >= 8 && r >= 0.4 && r < 0.6 && kx.techs.weaving && (st.fibre || 0) >= 1 && (st.yarn || 0) < st.pop * 0.3) return { type: 'spin', ...homeAt(s, p), child: true };
      if (r > 0.75 && kx.techs.fire) {
        const tree = nearestTile(s, p.x, p.y, (i) => s.tiles[i] === T.TREE || s.tiles[i] === T.BUSH, 10);
        if (tree) return { type: 'kindle', tx: tree.x + 0.5, ty: tree.y + 0.5 };
      }
      const bush = nearestTile(s, p.x, p.y, (i) => s.tiles[i] === T.BUSH && s.res[i] > 0 && !claimed.has(i), 12);
      if (bush) return { type: 'forage', tx: bush.x + 0.5, ty: bush.y + 0.5, i: bush.i };
    }
    const pl = st.pop >= TOWN_HEARTH ? ringSpot(s, st.x, st.y, 2 + rnd(s) * Math.max(2, ringOf(st))) : { x: st.x + (rnd(s) - 0.5) * 8, y: st.y + (rnd(s) - 0.5) * 8 }; // town children play in the streets
    return { type: 'play', tx: pl.x, ty: pl.y, t: 30 };
  }
  const pop = Math.max(1, st.pop);
  const foodDays = st.food / Math.max(1, pop * 5);
  const site = s.buildings.find((b) => !b.built && !b.slow && b.settle === st.id);
  const options = [];
  // spinning: wool and flax into yarn, whenever a woman's hands are free; the old women and the
  // mothers with babies above all
  if (kx.techs.weaving && (st.fibre || 0) >= 1 && (st.yarn || 0) < st.pop * 0.3 && !st.steppe) {
    const w = ((st.clothes || 0) < st.pop * 0.6 ? 1.4 : 0.6) * (p.sex === 'f' ? (age > 55 ? 2.2 : tiedHome(s, p) ? 1.6 : 1) : 0.1);
    options.push({ w, type: 'spin', make: () => ({ type: 'spin', ...homeAt(s, p) }) });
  }
  // laying streets and roads: builders mostly, anyone may lend a hand
  const work = age >= 16 && nextWork(s, st);
  if (work) options.push({ w: p.job === 'builder' ? 3 : 0.08, task: work });
  // building
  if (site) {
    if (site.wood < site.need && st.wood >= 1) options.push({ w: 3, task: { type: 'haul', site: site.id, tx: st.x, ty: st.y, stage: 0 } });
    if (site.wood >= site.need) options.push({ w: 4, task: { type: 'build', site: site.id, tx: site.x + 0.5, ty: site.y + 1.2 } });
  }
  // mending: builders go round the worst of it, and a household sees to its own roof
  if (age >= 16 && !st.nomad && kx.techs.shelter && st.wood >= 1) {
    if (st.worn) options.push({ w: p.job === 'builder' ? 1.2 : 0.25, type: 'mend', make: () => mendSite(s, st, p) });
    const home = p.home && s.buildings.find((b) => b.id === p.home);
    if (home && home.built && (home.wear || 0) >= 60 && !(home.mending > s.tick)) options.push({ w: 1.6, type: 'mend', make: () => ((home.mending = s.tick + 60), { type: 'mend', b: home.id, tx: home.x + 0.5, ty: home.y + 1.2 }) });
  }
  // grinding: hours at the quern every day wherever there is grain and no mill; women's work above all
  if (threshedOf(st) >= 2 && !st.milled && !st.nomad) {
    const ready = readyOf(st), w = ready < pop ? 5 : ready < pop * 3 ? 2.5 : ready < pop * 6 ? 0.8 : 0;
    if (w) options.push({ w: w * (p.sex === 'f' ? 1 : 0.2), type: 'grind', make: () => ({ type: 'grind', ...homeAt(s, p) }) });
  }
  // food
  const foodNeed = foodDays < 1 ? 6 : foodDays < 3 ? 3 : foodDays < 6 ? 1.2 : 0.3;
  // searches are done only for the choice actually made (most of the time people don't need them)
  options.push({ w: foodNeed, type: ['forage', 'farm', 'hunt', 'fish'], make: () => foodTarget(s, p) });
  // wood
  const woodNeed = (kx.techs.shelter && st.homeless > 0 && !st.nomad ? 1.5 : 0.3) + (st.wood < 5 ? 0.6 : 0) + (st.wood < (st.smelt || 0) * 3 ? 0.5 : 0) - (st.wood > 40 + (st.smelt || 0) * 3 ? 0.3 : 0);
  if (woodNeed > 0) {
    options.push({ w: woodNeed, type: 'chop', make: () => {
      const tree = nearestTile(s, p.x, p.y, (i) => s.tiles[i] === T.TREE && !claimed.has(i), p.job === 'forester' ? 55 : 35); // woodcutters go far for it
      return tree && { type: 'chop', tx: tree.x + 0.5, ty: tree.y + 0.5, i: tree.i };
    } });
  }
  // fields
  if (kx.techs.farming && !st.nomad) {
    if (st.fields < Math.ceil((pop / 2) * fxOf(kx).fieldsPer) + 2) {
      options.push({ w: 0.8, type: 'till', make: () => {
        const spot = nearestTile(s, st.x, st.y, (i, x, y) => s.tiles[i] === T.GRASS && Math.hypot(x - st.x, y - st.y) > 4 && fertOf(s)[i] >= 60 && saltAt(s, i) < SALT_TILL && !inTown(s, x, y) && !byWall(s, x, y) && !onRoad(s, x, y) && !s.buildings.some((b) => Math.abs(b.x - x) < 2 && Math.abs(b.y - y) < 2) && !claimed.has(i), 20 + (planOf(s, st) ? planOf(s, st).R + 3 : 0));
        return spot && { type: 'till', tx: spot.x + 0.5, ty: spot.y + 0.5, i: spot.i };
      } });
    }
    // hoeing the green crop: farmers above all, anyone else with time on their hands
    if (age >= 13 && weedyFields(s, st).length) options.push({ w: HOE_W, type: 'hoe', make: () => weedNear(s, st, p, 22) });
    // bare fields to sow and ripe ones to cut: the land is worked in its season, full barns or not
    if (age >= 13 && fieldAge(kx) && (sowCount(s, st) || ripeFields(s, st).length)) options.push({ w: FIELD_W, type: 'farm', make: () => foodTarget(s, p, 'farm') });
    // the beasts: milking every day, and the hay got in for them in summer
    if (age >= 13 && fieldAge(kx) && kx.techs.husbandry && (st.herd || 0) >= 8 && !st.steppe) {
      const winter = seasonOf(s) === 3;
      options.push({ w: TEND_W * (winter ? 1.6 : 1) * (p.sex === 'f' ? 1 : 0.6), task: { type: 'herd', tend: true, ...(winter ? homeAt(s, p) : pasture(s, st)), t: 40 } });
      if (seasonOf(s) === 1 && (st.hay || 0) < hayWant(st)) options.push({ w: HAY_W, type: 'hay', make: () => {
        const m = st.pasture && s.tiles[idx(st.pasture.x, st.pasture.y)] === T.GRASS ? { x: st.pasture.x + 0.5 + (rnd(s) - 0.5) * 6, y: st.pasture.y + 0.5 + (rnd(s) - 0.5) * 6 } : ringSpot(s, st.x, st.y, 7 + rnd(s) * 4);
        return { type: 'hay', tx: m.x, ty: m.y };
      } });
    }
    // threshing: the sheaves beaten out on the floor, steadily through the winter and at once when
    // the threshed grain runs short; heavy work, mostly the men's
    const sh = sheavesOf(st);
    if (age >= 13 && sh >= THRESH_UNIT) {
      const ready = threshedOf(st) + readyOf(st), w = ready < pop * 2 ? 3 : seasonOf(s) === 3 ? 2.5 : sh > pop * 3 ? 0.8 : 0.3;
      options.push({ w: w * (p.sex === 'm' ? 1 : 0.5), type: 'thresh', make: () => ({ type: 'thresh', ...homeAt(s, p) }) });
    }
  }
  // trade work that only the trade does; from thirteen a child works at a parent's trade beside them
  const job = p.job || (age < 16 ? prenticeOf(s, p) : null);
  if (job === 'herder') options.push({ w: 2.5, task: { type: 'herd', ...pasture(s, st), t: 40 } });
  if (job === 'toolmaker' && ((st.tools || 0) < st.pop * 1.2 || (st.arms || 0) < (st.armsWant || 0)) && st.wood >= 1) options.push({ w: 2.5, task: { type: 'craft', tx: st.x + 1.2, ty: st.y + 0.6 } });
  // the bloomery, out by the charcoal: ore smelted into metal for the smiths
  if ((job === 'toolmaker' || job === 'miner') && kx.techs.copper && (st.ore || 0) >= 1 && (st.metal || 0) < Math.max(3, st.pop * 0.12)) options.push({ w: job === 'miner' ? 2.2 : 1.6, task: { type: 'smelt', tx: (st.clamp ? st.clamp[0] + 1.5 : st.x - 2.5), ty: (st.clamp ? st.clamp[1] + 0.5 : st.y + 1.8) } });
  if (job === 'tailor' && ((st.hides || 0) >= 2 || (kx.techs.weaving && (st.yarn || 0) >= 2)) && (st.clothes || 0) < st.pop * 1.5) options.push({ w: 2.5, task: { type: 'sew', tx: st.x - 1.2, ty: st.y + 0.8 } });
  if (job === 'trader' && st.orders && st.orders.length) options.push({ w: 3, task: { type: 'trade', stage: 0, tx: st.x, ty: st.y } });
  if (job === 'potter' && st.wood >= 1 && (st.pots || 0) < st.pop) options.push({ w: 2.5, task: { type: 'pot', tx: st.x + 0.8, ty: st.y - 1.3 } });
  // miners dig ore where the land holds it: tin first while there is little, then copper or iron
  const lode = st.lodes || {};
  const ironOk = lode.iron && kx.techs.iron, copperOk = lode.copper && kx.techs.copper, tinOk = lode.tin && kx.techs.bronze;
  if (job === 'miner' && tinOk && (st.tin || 0) < Math.max(6, st.pop * 0.5)) options.push({ w: 2.6, task: { type: 'mine', lode: 'tin', tx: lode.tin.x + 0.5 + (rnd(s) - 0.5), ty: lode.tin.y + 0.5 + (rnd(s) - 0.5) } });
  if (job === 'miner' && (ironOk || copperOk) && (st.ore || 0) < st.pop) {
    const at = ironOk ? lode.iron : lode.copper;
    options.push({ w: 2.5, task: { type: 'mine', lode: ironOk ? 'iron' : 'copper', tx: at.x + 0.5 + (rnd(s) - 0.5), ty: at.y + 0.5 + (rnd(s) - 0.5) } });
  }
  // and cut stone wherever there is rock
  if (job === 'miner' && kx.techs.masonry && (st.stone || 0) < (st.stoneWant || 0) + 10) {
    landOf = st.id;
    const rock = nearestTile(s, st.x + (rnd(s) - 0.5) * 16, st.y + (rnd(s) - 0.5) * 16, (i, x, y) => (s.tiles[i] === T.GRASS || s.tiles[i] === T.SAND) && Math.hypot(x - st.x, y - st.y) > 6 && hash(x >> 2, y >> 2, s.seed + 91) < 0.25 && !onRoad(s, x, y), 12);
    landOf = 0;
    if (rock) options.push({ w: 2.5, task: { type: 'mine', tx: rock.x + 0.5, ty: rock.y + 0.5 } });
  }
  if (job === 'priest') {
    const holy = s.buildings.find((b) => b.built && b.settle === st.id && b.type === 'temple') || s.buildings.find((b) => b.built && b.settle === st.id && b.type === 'shrine');
    if (holy) options.push({ w: 3, task: { type: 'pray', tx: holy.x + 0.5, ty: holy.y + 1.3, t: 60 } });
  }
  if (job === 'healer') {
    const hurt = s.people.find((q) => q.settle === st.id && q !== p && (q.health < 80 || (q.hurt && !q.hurt.dressed && q.hurt.until > s.tick)));
    if (hurt) options.push({ w: 4, task: { type: 'heal', who: hurt.id } });
  }
  if (job === 'forester' && !st.nomad) {
    let trees = 0;
    for (let dy = -14; dy <= 14; dy += 2) for (let dx = -14; dx <= 14; dx += 2) if (inMap(Math.floor(st.x) + dx, Math.floor(st.y) + dy) && s.tiles[idx(Math.floor(st.x) + dx, Math.floor(st.y) + dy)] === T.TREE) trees++;
    if (trees < ((st.smelt || 0) > 2 ? 45 : 25)) { // a forge needs coppiced woods for its charcoal
      const spot = nearestTile(s, st.x + (rnd(s) - 0.5) * 20, st.y + (rnd(s) - 0.5) * 20, (i, x, y) => s.tiles[i] === T.GRASS && Math.hypot(x - st.x, y - st.y) > 8 && !onRoad(s, x, y) && !s.buildings.some((b) => Math.abs(b.x - x) < 2 && Math.abs(b.y - y) < 2) && !claimed.has(i), 8);
      if (spot) options.push({ w: 1.2, task: { type: 'plant', tx: spot.x + 0.5, ty: spot.y + 0.5, i: spot.i } });
    }
  }
  // people mostly do their own trade, and lend a hand elsewhere when needed
  if (job) for (const o of options) o.w *= [].concat(o.type || o.task.type).some((t) => JOBS[job].tasks.includes(t)) ? 3 : 0.5;
  // a mother with a small baby, or near her time, does not go off to the mines or the far markets
  if (tiedHome(s, p)) for (const o of options) if (o.task && (o.task.type === 'trade' || o.task.type === 'mine')) o.w *= 0.2;

  // when the grain stands ripe too long, everyone who can goes to cut it
  if (reaping && age <= 65) options.push({ w: job === 'farmer' ? 4 : job === 'healer' || job === 'priest' ? 1.5 : 5, type: 'farm', make: () => ripeNear(s, st, p, 25) });
  // elders and the well-fed rest by the fire
  // the old work on as long as they can: most of a day at sixty, little past seventy
  const talk = gatherSpot(s, p, st);
  // in their working years people idle little, even with the barns full: there is always a fence to mend,
  // a crop to hoe or wood to cut, and full barns are what carries a village through the bad years
  options.push({ w: age > 72 ? 4 : age > 64 ? 1.5 : age > 55 ? (foodDays > 6 ? 1 : 0.5) : foodDays > 6 ? IDLE_W : 0.15 * Math.min(1, IDLE_W / 0.8), task: { type: 'socialize', tx: talk.x, ty: talk.y, t: 40 } });
  // weighted choice; a search that finds nothing drops out and the choice is made again
  while (options.length) {
    const total = options.reduce((n, o) => n + o.w, 0);
    let r = rnd(s) * total, k = options.length - 1;
    for (let j = 0; j < options.length; j++) {
      r -= options[j].w;
      if (r <= 0) {
        k = j;
        break;
      }
    }
    const o = options[k];
    if (!o.make) return o.task;
    const t = o.make();
    if (t) return t;
    options.splice(k, 1);
  }
  return null;
}

// Everything people do teaches the tribe a little (the shared pool goes to the current research).
// Work also gives ideas toward technologies related to it: hunters toward Archery, fishers toward Canoes.
function addKnowledge(s, n, p, kind) {
  const c = kp(s, p);
  const at = p.settle && s.settlements[p.settle - 1];
  const wise = Math.pow(1.2, mlvl(s, c, 'wisdom')) * (s.gifts && gifted(s, c, 'wisdom', 'elders') && ageYears(s, p) >= 40 ? 1.33 : 1);
  const k = n * (at && at.uni ? 1.5 : 1) * (at && at.monk && p.job === 'priest' ? 2 : 1) * fxOf(c).know * (c.readK || 1) * wise * KNOW_BOOST * (c.rulerTrait === 'wise' && c.ruler ? 1.1 : 1);
  if (wise > 1) {
    didBless(s, 'wisdom', k - k / wise);
    didBless(s, 'learned', k);
  }
  s.knowledge += k;
  c.knowledge += k;
  if (c.research) c.research.progress += k;
  p.lore = (p.lore || 0) + k;
  if (kind) inspire(s, c, p, kind, k);
}

const SPARK = 0.006, WILD_IDEAS = 3;
// Knowledge is split across tribe groups now, so each person's learning counts a little more.
const KNOW_BOOST = 2; // chance per related job of a named moment of insight (once per technology)
function inspire(s, c, p, kind, k) {
  const related = openOf(c).filter((t) => t.learnBy.includes(kind));
  // gathering among wide stands of wild wheat and barley, people come to understand the seed and the sowing
  const at = kind === 'forage' && s.grainLands && p.settle && s.settlements[p.settle - 1];
  const wild = at && s.grainLands.some((g) => Math.hypot(g.x - at.x, g.y - at.y) <= g.r + 14);
  for (const t of related) {
    let gain = (k * 0.8) / related.length; // one person's ideas are spread over everything their work touches
    if (wild && (t.id === 'seeds' || t.id === 'farming')) gain *= WILD_IDEAS;
    if (!c.sparked[t.id] && rnd(s) < SPARK) {
      c.sparked[t.id] = true;
      gain += t.cost * 0.08;
      log(s, `${p.name} ${t.spark}`, 'idea');
    }
    if (c.research && c.research.id === t.id) c.research.progress += gain;
    else c.insight[t.id] = (c.insight[t.id] || 0) + gain;
  }
}

function deliver(s, p) {
  if (!p.carry) return;
  const st = stOf(s, p);
  const t = p.task && p.task.type;
  if (t === 'trade') st[p.carry.kind] = (st[p.carry.kind] || 0) + p.carry.n; // a trader turned back: the goods go home
  else {
    if (p.carry.field != null && marketOf(s, st)) reap(s, st, p, p.carry.n, p.carry.field);
    else made(s, st, p, p.carry.kind, p.carry.n);
    // what the table holds: the harvest comes in as grain, which must be ground before it is eaten
    if (p.carry.kind === 'food') {
      const k = p.carry.field != null ? 'grain' : t === 'hunt' ? 'meat' : t === 'fish' ? 'fish' : t === 'forage' ? 'wild' : null;
      if (k === 'grain') {
        st.grain = (st.grain || 0) + p.carry.n;
        if (fieldAge(kp(s, p))) st.sheaves = sheavesOf(st) + p.carry.n; // it comes home in the sheaf, to be threshed (a garden plot's few ears are rubbed out by hand)
      }
      if (k) dietAdd(st, k, p.carry.n);
      // a strip of flax by the fields, nettles and bast from the wild
      if (kp(s, p).techs.weaving && (k === 'grain' || k === 'wild')) st.fibre = (st.fibre || 0) + p.carry.n * (k === 'grain' ? 0.04 : 0.03);
    }
  }
  p.carry = null;
  addKnowledge(s, 0.5, p, p.task && p.task.type);
}

// ---- the food chain ----
// Grain keeps for years in a dry store, but it has to be ground before it can be eaten: rubbed on a
// quern or pounded in a mortar, hours of work every day in every household, mostly by women and
// girls. A place with a water- or windmill (its own or a neighbour's of the same people) has its
// grain ground there. Grain eaten unground, boiled whole or parched, is slow to cook and feeds less.
// Meat, fish, berries and milk are eaten as they come and rot within days. A people with ovens and
// ale brews some grain every day. And a place that lives almost on grain alone, with little meat,
// fish or milk, raises smaller and sicklier children: the price the first farmers paid.
const GRIND_UNIT = 4; // grain ground in one spell at the mortar (a quern doubles it)
const WHOLE_GRAIN = 0.75; // what unground grain is worth as food
const readyOf = (st) => st.food - Math.min(st.food, st.grain || 0);
function dietAdd(st, k, n) {
  if (!(n > 0)) return;
  const d = (st.dietToday = st.dietToday || {});
  d[k] = (d[k] || 0) + n;
}
function millOf(s, st) {
  if (st.nomad || st.steppe) return null;
  for (const b of s.buildings) {
    if (!b.built || (b.type !== 'mill' && b.type !== 'windmill')) continue;
    const t = s.settlements[b.settle - 1];
    if (t && t.pop && t.clan === st.clan && (t === st || Math.hypot(t.x - st.x, t.y - st.y) <= 16)) return t;
  }
  return null;
}
function foodDay(s) {
  for (const st of s.settlements) {
    if (!st.pop) {
      st.grain = 0;
      continue;
    }
    const c = clanOfSt(s, st);
    st.grain = Math.min(st.food, st.grain || 0);
    st.groundDay = Math.round(st.groundToday || 0);
    st.groundToday = 0;
    // at the mill: what the next day and a half will need (the miller's sixteenth feeds the miller)
    const mill = millOf(s, st);
    st.milled = mill ? mill.id : 0;
    st.milledDay = 0;
    st.sheaves = sheavesOf(st);
    if (mill && threshedOf(st) > 0) {
      const g = Math.min(threshedOf(st), Math.max(0, st.pop * 6 - readyOf(st)));
      st.grain -= g;
      st.milledDay = Math.round(g);
    }
    // ale: a little grain brewed every day, drunk fresh (it sours within days); about half of what
    // the grain would have fed is lost in the brewing, the rest is in the ale
    st.aleDay = 0;
    if (c.techs.baking && !st.nomad) {
      const b = Math.min(st.pop * 0.12, (st.grain || 0) * 0.05);
      if (b > 0) {
        st.grain -= b;
        st.food -= b * 0.5;
        st.ale = (st.ale || 0) + b * 2;
      }
      const drunk = Math.min(st.ale || 0, st.pop * 0.25);
      st.ale = Math.max(0, ((st.ale || 0) - drunk) * 0.6);
      st.aleDay = drunk / st.pop;
    }
    // the table over the last fortnight or so
    const t = st.dietToday || {}, sum = Object.values(t).reduce((a, b) => a + b, 0);
    if (sum > st.pop * 0.5) {
      const d = (st.diet = st.diet || {});
      for (const k of ['grain', 'meat', 'fish', 'milk', 'wild']) d[k] = +((d[k] == null ? (t[k] || 0) / sum : 0.88 * d[k] + 0.12 * ((t[k] || 0) / sum))).toFixed(3);
    }
    st.dietToday = {};
    const g = st.diet ? st.diet.grain : 0;
    st.poorDiet = g > 0.8 && st.pop >= 12;
    if (st.poorDiet && !st.dietTold) {
      st.dietTold = true;
      log(s, `The people of ${st.name} live almost on grain alone: porridge or bread every day, and little meat, fish or milk. Their children grow up smaller and sicklier than their grandparents did.`, 'hurt');
    }
  }
}

// Execute one tick of a person's task. Returns true when the task is finished.
function act(s, p, task) {
  const kx = kp(s, p);
  const st = stOf(s, p);
  switch (task.type) {
    case 'sleep':
      if (walk(s, p, task.tx, task.ty)) {
        task.asleep = true;
        if (!isNight(s)) return true;
      }
      return false;
    case 'eat':
      if (!walk(s, p, task.tx, task.ty)) return false;
      if (task.cook > 0) return (task.cook -= STRIDE) <= 0; // boiling a pot of whole grain
      {
        // when the stores run low everyone goes on short rations: thin gruel stretches the grain,
        // and people grow thin and weak instead of starving outright
        // in a dear year (a dearth upon the land) nobody waits for the stores to run out: everyone
        // eats short from the first, and the hungry bodies take the fevers
        const lean = st.food < st.pop * (dearAt(s, st) ? DEAR_RATION : 3) && !st.nomad;
        if (lean) p.lean = s.tick;
        // in a market food is bought: in a hungry time those who cannot pay get only a bowl of
        // charity gruel, and the dear grain goes to those who can
        const mk = marketOf(s, st), who = mk && payerOf(s, p);
        let full = lean ? 70 : 90;
        if (mk && lean && (!who || (who.wealth || 0) < priceOf(st, 'food'))) full = 50;
        let whole = 0;
        while (p.hunger < full && st.food >= 1) {
          if (task.steal) st.stolen = (st.stolen || 0) + 1; // outlaws take what they eat
          else if (mk) buy(s, st, p, 'food', 1);
          const raw = readyOf(st) < 1 && st.grain >= 1; // nothing ground: the grain goes in the pot whole
          st.food -= 1;
          if (raw) {
            st.grain -= 1;
            whole++;
          } else st.grain = Math.min(st.grain || 0, st.food);
          tally(st, 'us', 'food', 1);
          p.hunger += 12 * fxOf(kx).meal * (kx.techs.fire ? 1 : 0.8) * (lean ? 1.5 : 1) * (raw ? WHOLE_GRAIN : 1);
        }
        if (whole) {
          st.wholeToday = (st.wholeToday || 0) + whole;
          task.cook = 12;
          return false;
        }
      }
      return true;
    case 'follow': {
      const m = byId(s, task.who);
      if (!m) return true;
      const ox = m.x + 0.6, oy = m.y + 0.4, dryAt = (x, y) => inMap(Math.floor(x), Math.floor(y)) && s.tiles[idx(Math.floor(x), Math.floor(y))] !== T.WATER;
      // children wait on the bank while their mother wades in to fish
      if (dryAt(ox, oy)) walk(s, p, ox, oy);
      else if (dryAt(m.x, m.y)) walk(s, p, m.x, m.y);
      return (task.t -= STRIDE) <= 0;
    }
    case 'pray':
      if (!walk(s, p, task.tx, task.ty)) return false;
      if ((task.t -= STRIDE) > 0) return false;
      addKnowledge(s, 0.3, p, 'socialize');
      return true;
    case 'wander':
    case 'play':
    case 'socialize':
      if (walk(s, p, task.tx, task.ty)) {
        if (task.type === 'socialize' && ageYears(s, p) > 50) addKnowledge(s, 0.02 * STRIDE, p);
        if ((task.t -= STRIDE) > 0) return false;
        if (task.type === 'socialize' && ageYears(s, p) >= 13) addKnowledge(s, 0.3, p, 'socialize');
        return true;
      }
      return false;
    case 'forage': {
      if (!task.work) {
        if (!walk(s, p, task.tx, task.ty)) return false;
        task.work = 1;
      }
      if (s.tiles[task.i] !== T.BUSH || s.res[task.i] <= 0) {
        if (task.selfFeed) return true;
        task.stage = 'return';
      }
      if (task.stage !== 'return') {
        if ((task.work = (task.work || 0) + STRIDE) < 8 * workMul(s, kx, p) * fxOf(kx).forage) return false;
        task.work = 1;
        s.res[task.i] -= 1;
        s.dirty.push(task.i);
        if (task.selfFeed) {
          p.hunger += 15;
          return p.hunger > 75 || s.res[task.i] <= 0;
        }
        p.carry = { kind: 'food', n: (p.carry ? p.carry.n : 0) + 1 };
        if (p.carry.n < fxOf(kx).carry && s.res[task.i] > 0) return false;
        task.stage = 'return';
        p.carry.n += fxOf(kx).gatherYield;
      }
      if (!walk(s, p, st.x, st.y)) return false;
      deliver(s, p);
      return true;
    }
    case 'grind': {
      if (!walk(s, p, task.tx, task.ty)) return false;
      if ((task.work = (task.work || 0) + STRIDE) < 30 * workMul(s, kx, p) * (task.child ? 1.4 : 1)) return false;
      const g = Math.min(threshedOf(st), GRIND_UNIT * fxOf(kx).grind);
      if (g > 0) {
        st.grain -= g;
        st.groundToday = (st.groundToday || 0) + g;
      }
      addKnowledge(s, 0.15, p, 'farm');
      return true;
    }
    case 'hay': {
      if (!walk(s, p, task.tx, task.ty)) return false;
      if ((task.work = (task.work || 0) + STRIDE) < HAY_WORK * workMul(s, kx, p)) return false;
      st.hay = (st.hay || 0) + HAY_UNIT;
      addKnowledge(s, 0.1, p, 'farm');
      return true;
    }
    case 'thresh': {
      if (!walk(s, p, task.tx, task.ty)) return false;
      if ((task.work = (task.work || 0) + STRIDE) < THRESH_WORK * workMul(s, kx, p)) return false;
      st.sheaves = Math.max(0, sheavesOf(st) - THRESH_UNIT);
      addKnowledge(s, 0.1, p, 'farm');
      return true;
    }
    case 'kindle': {
      // dead wood and sticks for the hearth: no tree is felled for it
      if (!task.stage) {
        if (!walk(s, p, task.tx, task.ty)) return false;
        task.stage = 'work';
        task.work = 0;
      }
      if (task.stage === 'work') {
        if ((task.work += STRIDE) < 10) return false;
        p.carry = { kind: 'wood', n: 1 };
        task.stage = 'return';
      }
      if (!walk(s, p, st.x, st.y)) return false;
      deliver(s, p);
      return true;
    }
    case 'chop': {
      if (!task.stage) {
        if (!walk(s, p, task.tx, task.ty)) return false;
        task.stage = 'work';
        task.work = 0;
      }
      if (task.stage === 'work') {
        if (s.tiles[task.i] !== T.TREE) return true;
        if ((task.work = (task.work || 0) + STRIDE) < 18 * workMul(s, kx, p) * fxOf(kx).chop) return false;
        s.res[task.i] -= 1;
        if (s.res[task.i] <= 0) {
          setTile(s, task.i, T.GRASS, 0);
          (s.burnScars = s.burnScars || []).push([task.i, s.tick, 1]); // the stump, to sprout again
        } else s.dirty.push(task.i);
        p.carry = { kind: 'wood', n: 3 };
        st.chopD = +(0.9 * (st.chopD || 0) + 0.1 * Math.hypot(task.tx - st.x, task.ty - st.y)).toFixed(2); // how far the woods are now
        task.stage = 'return';
      }
      if (!walk(s, p, st.x, st.y)) return false;
      deliver(s, p);
      return true;
    }
    case 'hunt': {
      const d = task.deer;
      if (!task.stage) {
        if (!s.deer.includes(d)) return true;
        d.hunted = true;
        if (!walk(s, p, d.x, d.y)) return false;
        task.stage = 'work';
        task.work = 0;
      }
      if (task.stage === 'work') {
        const bow = !!kx.techs.archery;
        if ((task.work = (task.work || 0) + STRIDE) < (bow ? 12 : 22) * workMul(s, kx, p)) return false;
        d.hunted = false;
        // a spear means getting close to an animal that fights back; a bow mostly does not
        const e = fxOf(kx);
        const bull = d.k === 1; // a wild bull fights back as no deer does
        const eye = gifted(s, kx, 'game', 'eye');
        const risk = (bow ? 0.12 : 1) * e.huntRisk * (bull ? 2.5 : 1) * (eye ? 0.5 : 1);
        if (rnd(s) < 0.025 * risk) {
          die(s, p, bull ? 'wounds from a wild bull' : 'wounds from a cornered stag');
          return true;
        }
        if (rnd(s) < 0.15 * risk) {
          p.health = Math.max(5, p.health - 30 - rnd(s) * 30);
          const life = wound(s, p, bull ? 'gored by a wild bull' : 'gored by a stag', 0.3 + rnd(s) * 0.5, 0.15);
          cancel(p);
          log(s, life ? `${p.name} was gored by ${bull ? 'a wild bull' : 'a stag'} while hunting. The wound was deep, and the leg will never be whole again: ${p.sex === 'f' ? 'she' : 'he'} will limp for the rest of ${p.sex === 'f' ? 'her' : 'his'} life.` : `${p.name} was gored by ${bull ? 'a wild bull' : 'a stag'} while hunting and limped home. It will be a long time before ${p.sex === 'f' ? 'she' : 'he'} can hunt again.`, 'hurt');
          return true;
        }
        const plain = (bow ? 0.75 : 0.5) + e.hunt, roll = rnd(s);
        if (roll < Math.min(0.97, plain + 0.05 * mlvl(s, kx, 'game') + (eye ? 0.1 : 0))) {
          if (roll >= Math.min(0.97, plain)) didBless(s, 'game');
          s.deer.splice(s.deer.indexOf(d), 1);
          const g = gameOf(s), b = blockOf(d.x, d.y);
          g[b] = Math.max(0, +(g[b] - (bull ? 1.5 : 1)).toFixed(2));
          p.carry = { kind: 'food', n: bull ? 16 : 10 };
          st.hides = (st.hides || 0) + (bull ? 2 : 1);
          if (marketOf(s, st)) addClaim(st, 'hides', p.id, bull ? 2 : 1);
          if (d.herd) herdHunted(s, st, d);
          task.stage = 'return';
        } else {
          d.tx = Math.max(1, Math.min(W - 2, d.x + (rnd(s) - 0.5) * 16)); // it got away (but not off the map)
          d.ty = Math.max(1, Math.min(H - 2, d.y + (rnd(s) - 0.5) * 16));
          return true;
        }
      }
      if (!walk(s, p, st.x, st.y)) return false;
      deliver(s, p);
      return true;
    }
    case 'fish': {
      if (!task.stage) {
        if (!walk(s, p, task.tx, task.ty)) return false;
        task.stage = 'work';
        task.work = 0;
      }
      if (task.stage === 'work') {
        if ((task.work = (task.work || 0) + STRIDE) < 26 * workMul(s, kx, p)) return false;
        const n = catchFish(s, kx, Math.floor(task.tx), Math.floor(task.ty), Math.round((rnd(s) < 0.75 ? 4 : 1) * fxOf(kx).fish));
        if (!n) {
          fishedOut(s, st);
          return true;
        }
        p.carry = { kind: 'food', n };
        st.noFish = 0;
        task.stage = 'return';
      }
      if (!walk(s, p, st.x, st.y)) return false;
      deliver(s, p);
      return true;
    }
    case 'till': {
      if (!walk(s, p, task.tx, task.ty)) return false;
      if (s.tiles[task.i] !== T.GRASS) return true;
      task.work = (task.work || 0) + STRIDE;
      if (task.work < 20 * workMul(s, kx, p) * fxOf(kx).till * (1 + 0.8 * (1 - oxenFor(s, st, kx)))) return false; // too few oxen to pull the plough
      setTile(s, task.i, T.FIELD, 1);
      delete hoedOf(s)[task.i];
      st.fields++;
      // where there is a market, ground nobody owned belongs to the household that broke it
      if (marketOf(s, st) && fieldsOf(s)[task.i] == null) fieldsOf(s)[task.i] = (payerOf(s, p) || p).id;
      addKnowledge(s, 0.5, p, 'till');
      return true;
    }
    case 'hoe': {
      if (!walk(s, p, task.tx, task.ty)) return false;
      if (s.tiles[task.i] !== T.FIELD || !wantsHoe(s.res[task.i], hoedOf(s)[task.i])) return true;
      if ((task.work = (task.work || 0) + STRIDE) < HOE_WORK * workMul(s, kx, p)) return false;
      hoedOf(s)[task.i] = (hoedOf(s)[task.i] || 0) + 1;
      addKnowledge(s, 0.1, p, 'farm');
      return true;
    }
    case 'farm': {
      if (!task.stage) {
        if (!walk(s, p, task.tx, task.ty)) return false;
        task.stage = 'work';
        task.work = 0;
      }
      if (task.stage === 'work') {
        if (s.tiles[task.i] !== T.FIELD) return true;
        if ((task.work = (task.work || 0) + STRIDE) < (!fieldAge(kx) ? 12 : s.res[task.i] >= 100 ? REAP_WORK : SOW_WORK * (1 + 0.5 * (1 - oxenFor(s, st, kx)))) * workMul(s, kx, p) * (task.child ? 1.6 : 1)) return false;
        if (s.res[task.i] >= 100) {
          const f = fertOf(s);
          const heavy = gifted(s, kx, 'soil', 'heavy');
          const full = (1 - 0.12 * (1 - oxenFor(s, st, kx))) * fxOf(kx).harvest * (heavy ? 1.15 : 1) * (0.5 + 0.5 * f[task.i] / 100) * yieldAt(s, task.tx, task.ty, kx) * saltYield(s, st, task.i) * heavyOf(s, kx, task.i) * farmMul(kx) * infieldMul(s, kx, st, task.i % W, Math.floor(task.i / W)), left = ripeLeft(s.res[task.i]);
          const hoed = hoedOf(s), weeds = WEEDS[Math.min(2, hoed[task.i] || 0)]; // a crop nobody hoed shares the field with weeds
          delete hoed[task.i];
          p.carry = { kind: 'food', n: full * left * weeds, field: task.i };
          st.reaped = (st.reaped || 0) + full * left * weeds;
          const hb = harvestBless(s, kx);
          if (hb > 1) didBless(s, 'harvests', full * left * weeds * (1 - 1 / hb));
          if (weeds < 1) st.weedLost = (st.weedLost || 0) + full * left * (1 - weeds);
          if (left < 1) grainLost(s, st, full * (1 - left), seasonOf(s) === 3 ? 'winter' : st.reapWhy);
          // each harvest takes something out of the soil; ditches bring silt back, flocks bring manure
          f[task.i] = Math.max(0, f[task.i] - (kx.techs.irrigation ? 7 : 10) * (kx.techs.rotation ? 0.5 : kx.techs.legumes ? 0.7 : 1) * (heavy ? 1.33 : 1));
          erodeField(s, kx, task.i);
          saltField(s, kx, task.i);
          if (saltAt(s, task.i) >= SALT_QUIT) {
            // the ground has turned white: given up until the salt washes out
            setTile(s, task.i, T.GRASS, 0);
            st.fields = Math.max(0, (st.fields || 0) - 1);
            st.saltLost = (st.saltLost || 0) + 1;
            if (!st.saltTold) {
              st.saltTold = true;
              log(s, `The fields of ${st.name} are turning white with salt. Water led onto them year after year has left its salts behind, and the worst are given up.`, 'hurt');
              histMark(s, 'land', `Salt in the fields of ${st.name}`);
            }
          } else if (f[task.i] < 35) {
            // worn out: left fallow to recover
            setTile(s, task.i, T.GRASS, 0);
            st.fields = Math.max(0, (st.fields || 0) - 1);
            if (!st.fallowTold) {
              st.fallowTold = true;
              log(s, `The oldest fields of ${st.name} are worn out. They are left fallow and new ground is cleared.`, 'farm');
            }
          } else setTile(s, task.i, T.FIELD, 0);
          task.stage = 'return';
        } else {
          setTile(s, task.i, T.FIELD, 1); // sown
          delete hoedOf(s)[task.i];
          addKnowledge(s, 0.2, p, 'farm');
          return true;
        }
      }
      if (!walk(s, p, st.x, st.y)) return false;
      deliver(s, p);
      return true;
    }
    case 'herd': {
      if (!walk(s, p, task.tx, task.ty)) return false;
      if ((task.t -= STRIDE) > 0) return false;
      if (task.child || task.tend) {
        st.herdCare = (st.herdCare || 0) + 0.5; // a herd boy keeps the flock from straying; the milking and the fodder
        return true;
      }
      st.herdCare = (st.herdCare || 0) + 1;
      (st.herdBy = st.herdBy || {})[p.id] = (st.herdBy[p.id] || 0) + 1;
      if (st.herdIll) made(s, st, p, 'hides', 0.4); // skinning the dead beasts
      if (kx.techs.weaving) {
        // the fleeces: shorn in early summer, and what is plucked and combed out the rest of the year
        const sheep = st.steppe || !st.beasts ? 1 : Math.min(1.5, (st.beasts.sheep || 0) / Math.max(4, st.pop * 0.3));
        st.fibre = (st.fibre || 0) + 0.3 * [1, 2, 0.5, 0.5][seasonOf(s)] * sheep * (st.herdIll ? illNow(s, st) : 1);
      }
      if (st.steppe) made(s, st, p, 'hides', 0.1);
      if (!marketOf(s, st)) earn(p, 1.5); // and the milk and meat the flocks give (in a market, sold: see the daily flocks)
      addKnowledge(s, 0.25, p, 'farm');
      return true;
    }
    case 'craft': {
      if (!walk(s, p, task.tx, task.ty)) return false;
      task.work = (task.work || 0) + STRIDE;
      if (task.work < 30 * workMul(s, kx, p)) return false;
      if (st.wood < 1) return true;
      // with ore, metal tools that last far longer; without, stone and bone. Smelting takes charcoal,
      // a great deal of it for iron: where the woods are gone the forge stands cold
      // metal from the bloomery makes tools that last far longer; without it, stone and bone
      const metal = kx.techs.copper && (st.metal || 0) >= 1;
      st.wood -= 1; // hafts and handles
      tally(st, 'us', 'wood', 1);
      buy(s, st, p, 'wood', 1);
      if (metal) st.metal -= 1;
      // the chest orders arms while its men lack them (if it can pay); tools come first when they run low
      const price = priceOf(st, 'tools') * 2;
      if ((st.arms || 0) < (st.armsWant || 0) && ((st.tools || 0) >= st.pop * 0.6 || rnd(s) < 0.35) && (!marketOf(s, st) || (st.chest || 0) >= price)) {
        st.arms = (st.arms || 0) + 1;
        st.armsMade = (st.armsMade || 0) + 1;
        chestPay(s, st, p, price);
      } else {
        // bronze is copper with a tenth of tin: without tin the smith makes softer copper tools
        const bronze = metal && kx.techs.bronzetools && !kx.techs.irontools && st.bronzeAt > s.tick - DAY * 2;
        made(s, st, p, 'tools', metal ? (kx.techs.irontools ? 3 : bronze ? 2.5 : 2) : 1, priceOf(st, 'wood') + (metal ? priceOf(st, 'ore') * 1.5 : 0));
      }
      addKnowledge(s, 0.4, p, 'build');
      return true;
    }
    case 'smelt': {
      if (!walk(s, p, task.tx, task.ty)) return false;
      task.work = (task.work || 0) + STRIDE;
      if (task.work < 40 * workMul(s, kx, p)) return false;
      if (!((st.ore || 0) >= 1)) return true;
      // the charcoal, a great deal of it for iron: where the woods are gone the bloomery stands cold
      const fuel = smeltFuel(kx);
      if (st.wood < fuel) {
        st.coldForge = (st.coldForge || 0) + 1;
        if (st.coldForge >= 6 && !st.coldTold && st.pop >= 20) {
          st.coldTold = true;
          log(s, `The forge at ${st.name} stands cold for want of charcoal. ${(st.chopD || 0) >= 18 ? 'The woods nearby are cut, and wood is carried in from far off.' : 'The woodcutters cannot keep up with what the smiths burn.'}`, 'hurt');
        }
        return true;
      }
      st.wood -= fuel;
      tally(st, 'us', 'wood', fuel);
      buy(s, st, p, 'wood', fuel);
      st.ore -= 1;
      tally(st, 'us', 'ore', 1);
      buy(s, st, p, 'ore', 1);
      st.smeltToday = (st.smeltToday || 0) + fuel;
      // bronze is copper with a tenth of tin, alloyed in the melt
      if (kx.techs.bronzetools && !kx.techs.irontools && (st.tin || 0) >= 0.25) {
        st.tin -= 0.25;
        tally(st, 'us', 'tin', 0.25);
        buy(s, st, p, 'tin', 0.25);
        st.bronzeAt = s.tick;
      }
      st.metal = (st.metal || 0) + 1;
      st.smelted = (st.smelted || 0) + 1;
      addKnowledge(s, 0.4, p, 'build');
      return true;
    }
    case 'spin': {
      if (!walk(s, p, task.tx, task.ty)) return false;
      task.work = (task.work || 0) + STRIDE;
      if (task.work < 30 * workMul(s, kx, p) * (task.child ? 1.3 : 1)) return false;
      const y = Math.min(st.fibre || 0, 0.2 * fxOf(kx).spin);
      if (y > 0) {
        st.fibre -= y;
        st.yarn = (st.yarn || 0) + y;
        st.spun = (st.spun || 0) + y;
      }
      addKnowledge(s, 0.15, p, 'spin');
      return true;
    }
    case 'sew': {
      if (!walk(s, p, task.tx, task.ty)) return false;
      task.work = (task.work || 0) + STRIDE;
      if (task.work < 28 * workMul(s, kx, p)) return false;
      // cloth from yarn on the loom; leather and furs from hides
      if (kx.techs.weaving && (st.yarn || 0) >= 2) {
        st.yarn -= 2;
        st.woven = (st.woven || 0) + 2;
        made(s, st, p, 'clothes', 2, priceOf(st, 'hides'));
        addKnowledge(s, 0.3, p, 'sew');
        return true;
      }
      if ((st.hides || 0) < 2) return true;
      st.hides -= 2;
      tally(st, 'us', 'hides', 2);
      buy(s, st, p, 'hides', 2);
      made(s, st, p, 'clothes', kx.techs.sewing ? 1.5 : 1, priceOf(st, 'hides') * 2);
      addKnowledge(s, 0.3, p, 'hunt');
      return true;
    }
    case 'pot': {
      if (!walk(s, p, task.tx, task.ty)) return false;
      task.work = (task.work || 0) + STRIDE;
      if (task.work < 26 * workMul(s, kx, p)) return false;
      if (st.wood < 1) return true;
      st.wood -= 1; // firing the kiln
      tally(st, 'us', 'wood', 1);
      buy(s, st, p, 'wood', 1);
      made(s, st, p, 'pots', kx.techs.kiln ? 3 : 2, priceOf(st, 'wood'));
      addKnowledge(s, 0.3, p, 'build');
      return true;
    }
    case 'mine': {
      if (!walk(s, p, task.tx, task.ty)) return false;
      task.work = (task.work || 0) + STRIDE;
      if (task.work < 34 * workMul(s, kx, p)) return false;
      if (task.lode === 'tin') {
        made(s, st, p, 'tin', 0.6); // tin ore is poor stuff: a little metal from a lot of digging
        st.bronzeAt = s.tick;
      } else if (task.lode) made(s, st, p, 'ore', kx.techs.irontools ? 2 : kx.techs.bronzetools ? 1.5 : 1);
      if (kx.techs.masonry) made(s, st, p, 'stone', task.lode ? 1 : 2); // cut stone for paving and walls
      addKnowledge(s, 0.3, p, 'chop');
      return true;
    }
    case 'plant': {
      if (!walk(s, p, task.tx, task.ty)) return false;
      task.work = (task.work || 0) + STRIDE;
      if (task.work < 14 * workMul(s, kx, p)) return false;
      if (s.tiles[task.i] === T.GRASS) setTile(s, task.i, T.TREE, 1);
      addKnowledge(s, 0.2, p, 'chop');
      return true;
    }
    case 'nurse': {
      const q = byId(s, task.who);
      if (!q || !isAbed(q) || q.settle !== p.settle) return true;
      if (!walk(s, p, ...bedside(s, q, 1))) return false;
      task.work = (task.work || 0) + STRIDE;
      q.sick.nursed = (q.sick.nursed || 0) + STRIDE;
      p.tendedAt = s.tick;
      if (task.work < 24) return false;
      // broth and water, a spoonful at a time
      if (q.hunger < 75 && st.food >= 1) {
        st.food -= 1;
        if ((st.grain || 0) > st.food) st.grain = st.food;
        tally(st, 'us', 'food', 1);
        q.hunger = Math.min(100, q.hunger + 12 * fxOf(kx).meal);
      }
      return true;
    }
    case 'heal': {
      const q = byId(s, task.who);
      if (!q || (q.health >= 95 && !(q.sick && q.sick.turn) && !(q.hurt && !q.hurt.dressed && q.hurt.until > s.tick))) return true;
      if (!walk(s, p, ...bedside(s, q, -1))) return false;
      task.work = (task.work || 0) + STRIDE;
      if (task.work < 10 * workMul(s, kx, p)) return false;
      if (!(q.sick && q.sick.fatal)) q.health = Math.min(100, q.health + 12 * fxOf(kx).heal); // some cannot be saved
      healVisit(s, kx, p, q);
      payTo(s, st, q, p, 1); // the patient pays the healer's fee (the chest, if they cannot)
      addKnowledge(s, 0.3, p, 'forage');
      return true;
    }
    case 'trade': {
      if (task.stage === 0) {
        if (!walk(s, p, st.x, st.y)) return false;
        const o = (st.orders || []).find((q) => q.n > 0.5 && (st[q.g] || 0) - keepOf(st, q.g) > 0.5);
        const to = o && stById(s, o.to);
        if (!o || !to || !to.pop) return true;
        const n = Math.min(o.n, tradeCap(kx) / BASE_PRICE[o.g], (st[o.g] || 0) - keepOf(st, o.g));
        o.n -= n;
        st[o.g] -= n;
        tally(st, 'ex', o.g, n);
        buy(s, st, p, o.g, n, 'credit'); // a trader buys the goods, on credit from the chest if need be
        p.carry = { kind: o.g, n };
        task.to = to.id;
        task.buy = priceOf(st, o.g);
        task.tx = to.x + (rnd(s) - 0.5) * 2;
        task.ty = to.y + (rnd(s) - 0.5) * 2;
        task.stage = 1;
      }
      const to = stById(s, task.to);
      if (!to || !to.pop) {
        task.stage = 2; // the place is gone: bring the goods home
        if (!walk(s, p, st.x, st.y)) return false;
        deliver(s, p);
        return true;
      }
      if (!walk(s, p, task.tx, task.ty)) return false;
      if (!p.carry) return true; // a trader far from home and starving ate the food he carried
      const { kind, n } = p.carry;
      to[kind] = (to[kind] || 0) + n;
      tally(to, 'im', kind, n);
      // in a market the goods are the trader's to sell there; otherwise they keep a share of the
      // difference in worth, and a carrier's fee
      if (marketOf(s, to) && marketOf(s, st)) addClaim(to, kind, p.id, n);
      else earn(p, n * BASE_PRICE[kind] * 0.12 + Math.max(0, priceOf(to, kind) - task.buy) * n * 0.3);
      p.carry = null;
      addKnowledge(s, 0.4, p, 'haul');
      st.trips = (st.trips || 0) + 1;
      if (!st.firstTrip) {
        st.firstTrip = true;
        log(s, `${p.name} carried ${kind} from ${st.name} to ${to.name}: the first trade run between them.`, 'trade');
      }
      return true;
    }
    case 'pilgrim': {
      // the road to the holy place and home again; at night pilgrims sleep where they are
      const h = holyById(s, task.holy);
      if (isNight(s)) {
        task.asleep = true;
        return false;
      }
      task.asleep = false;
      if (task.stage === 0) {
        if (!h) task.stage = 2;
        else {
          if (!walk(s, p, task.tx, task.ty)) return false;
          task.stage = 1;
          task.t = 140;
        }
      }
      if (task.stage === 1) {
        // the place feeds the pilgrims who come to it
        const host = h && s.settlements[h.st - 1];
        if (p.hunger < 45 && host && host.pop && host.food >= 1) {
          host.food -= 1;
          p.hunger = Math.min(100, p.hunger + 12 * fxOf(kx).meal * 3);
        }
        if ((task.t -= STRIDE) > 0) return false;
        if (h) pilgrimVisit(s, p, h, task);
        task.stage = 2;
        task.tx = st.x + (rnd(s) - 0.5) * 2;
        task.ty = st.y + (rnd(s) - 0.5) * 2;
      }
      if (!walk(s, p, task.tx, task.ty)) return false;
      pilgrimHome(s, p, task);
      return true;
    }
    case 'scout':
      return scoutStep(s, p, task);
    case 'voyage':
      return voyageStep(s, p, task);
    case 'dues': {
      // a bearer carrying the village's dues to town (the food itself is counted when it is sent)
      if (task.stage === 1) {
        if (!walk(s, p, task.tx, task.ty)) return false;
        p.carry = null;
        task.stage = 2;
      }
      return walk(s, p, st.x, st.y);
    }
    case 'raid': {
      const r = (s.raids || []).find((q) => q.id === task.raid);
      if (!r || r.done) {
        // over: home again, with a share of the spoils if they won
        if (r && r.won) {
          p.carry = { kind: 'loot', n: 0 };
          p.task = { type: 'homeward', tx: st.x + (rnd(s) - 0.5) * 2, ty: st.y + (rnd(s) - 0.5) * 2 };
          return false;
        }
        return true;
      }
      if (r.battle && r.battle.meleeAt == null) delete r.battle; // a fight from an older save starts again
      // the fight is on: go to your place in the line and hold it (or chase the beaten)
      if (r.battle) {
        walk(s, p, task.tx, task.ty);
        return false;
      }
      // a man of a host: to the ground where it makes its stand, and wait there for the enemy
      if (r.host) {
        walk(s, p, task.tx, task.ty);
        if (p.hunger < 45) p.hunger = 75; // the host is fed from the stores of the places it was called from
        return false;
      }
      const to = s.settlements[r.to - 1];
      // a host bars the road: the invaders cannot fall on the town until they have fought it (see hostsTick)
      const hh = r.hostId && !r.siege ? liveHost(s, r) : null;
      if (hh) {
        if (Math.hypot(p.x - to.x, p.y - to.y) < 8 || Math.hypot(p.x - hh.hold[0], p.y - hh.hold[1]) < 4) meetHost(s, r, hh);
        if (!r.battle) walk(s, p, task.tx, task.ty);
        return false;
      }
      // a little short of the place the party waits for its stragglers, then they go in together
      if (!task.camp && !(r.army && (r.siege || walled(to))) && Math.hypot(p.x - to.x, p.y - to.y) < 7) {
        r.gather = r.gather || s.tick;
        let here = 0, alive = 0;
        for (const id of r.party) {
          const q = byId(s, id);
          if (!q || !q.task || q.task.raid !== r.id) continue;
          alive++;
          if (Math.hypot(q.x - to.x, q.y - to.y) < 9) here++;
        }
        if (here < alive * 0.6 && s.tick - r.gather < 160) return false;
        startBattle(s, r, p.x, p.y);
        return false;
      }
      if (!walk(s, p, task.tx, task.ty)) return false;
      // an army at a walled town lays siege, and each man pitches his tent in the ring round the walls
      if (r.army && !r.battle && (r.siege || walled(to))) {
        if (!r.siege) startSiege(s, r);
        const as = r.siege && r.siege.assault;
        if (as && s.tick < as.until && !task.storm) {
          // the assault: up to the wall, to the ladders
          const q = as.a + (hash(p.id, 59, s.seed) - 0.5) * 0.7, d = ringOf(to) + 0.6 + hash(p.id, 60, s.seed) * 0.8;
          task.storm = true;
          task.camp = false;
          task.tx = to.x + Math.cos(q) * d;
          task.ty = to.y + Math.sin(q) * d;
        } else if (task.storm && (!as || s.tick >= as.until)) {
          task.storm = false;
          task.camp = false;
        }
        if (!task.camp && !task.storm) {
          const a = hash(p.id, 57, s.seed) * Math.PI * 2, d = ringOf(to) + 2.5 + hash(p.id, 58, s.seed) * 1.5;
          task.camp = true;
          task.tx = to.x + Math.cos(a) * d;
          task.ty = to.y + Math.sin(a) * d;
        }
        if (p.hunger < 45) p.hunger = 75; // the camp lives on what it brought and what it takes from the land
        return false;
      }
      // the first to arrive starts the fight: the defenders run out to meet them, and it lasts a while
      startBattle(s, r, p.x, p.y);
      return false;
    }
    case 'defend': {
      if (task.sea) {
        const f = (s.fleets || []).find((q) => q.id === task.sea);
        if (!f || f.stage !== 'fight') return true;
        walk(s, p, task.tx, task.ty);
        return false;
      }
      const r = (s.raids || []).find((q) => q.id === task.raid);
      if (!r || r.done) return true;
      walk(s, p, task.tx, task.ty);
      return false;
    }
    case 'homeward':
      if (!walk(s, p, task.tx, task.ty)) return false;
      p.carry = null;
      return true;
    case 'bridge': {
      // fetch the timber or stone from the stores, then work from the shore
      const k = task.stone ? 'stone' : 'wood', need = task.ferry ? FERRY_WOOD : task.tiles.length * (task.stone ? BRIDGE_STONE : BRIDGE_WOOD);
      if (!task.got) {
        if (!walk(s, p, st.x, st.y)) return false;
        if ((st[k] || 0) < need) return true;
        st[k] -= need;
        tally(st, 'us', k, need);
        buy(s, st, null, k, need, 'chest');
        p.carry = { kind: k, n: need };
        task.got = true;
      }
      if (!walk(s, p, task.tx, task.ty)) return false;
      task.work = (task.work || 0) + STRIDE;
      if (task.work < (task.ferry ? 240 : (task.stone ? 200 : 120) * task.tiles.length) * workMul(s, kx, p)) return false;
      p.carry = null;
      chestPay(s, st, p, task.ferry ? 3 : (task.stone ? 3 : 1.5) * task.tiles.length);
      addKnowledge(s, 0.3 * task.tiles.length, p, 'build');
      buildBridge(s, st, task, kx);
      return true;
    }
    case 'street':
    case 'road':
    case 'wall': {
      // paving needs a stone fetched from the stores first
      if (task.stone && !task.got) {
        if (!walk(s, p, st.x, st.y)) return false;
        const n = task.n || 1;
        if ((st.stone || 0) < n) return true;
        st.stone -= n;
        tally(st, 'us', 'stone', n);
        buy(s, st, null, 'stone', n, 'chest');
        p.carry = { kind: 'stone', n };
        task.got = true;
      }
      if (!walk(s, p, task.tx, task.ty)) return false;
      task.work = (task.work || 0) + STRIDE;
      if (task.work < (task.type === 'wall' ? 120 : task.stone ? 80 : 60) * workMul(s, kx, p)) return false;
      p.carry = null;
      chestPay(s, st, p, task.stone ? 3 : 1.5);
      addKnowledge(s, 0.3, p, 'haul');
      if (task.type === 'wall') {
        st.wallDone = (st.wallDone || 0) + 1;
        if (st.wallR && st.wallDone >= wallLen(st.wallR) && !st.wallTold) {
          st.wallTold = true;
          if (st.oldWall) {
            // the old ring comes down and its stone goes back to the stores
            const back = wallLen(st.oldWall);
            st.stone = (st.stone || 0) + back;
            st.oldWall = null;
            log(s, `${st.name} finished its new wall and pulled down the old one for its stone.`, 'build');
          } else log(s, `${st.name} finished its city wall.`, 'build');
        }
      } else if (task.type === 'street') {
        const lv = (st.streets || {})[task.i] || 0;
        st.streets = st.streets || {};
        st.streets[task.i] = Math.max(lv, task.stone ? 2 : 1);
        streetsDirty(st);
      } else {
        const r = roadOf(s, st);
        if (!r) return true;
        if (task.stone) r.paved = Math.min(r.len, r.paved + 1);
        else r.done = Math.min(r.len, r.done + 1);
        if (r.done >= r.len && !r.told) {
          r.told = true;
          log(s, `The road from ${st.name} to ${s.settlements[r.to - 1].name} is finished.`, 'build');
        }
        if (task.stone && r.paved >= r.len && !r.toldPaved) {
          r.toldPaved = true;
          log(s, `The road from ${st.name} to ${s.settlements[r.to - 1].name} is paved all the way.`, 'build');
        }
      }
      return true;
    }
    case 'haul': {
      const site = s.buildings.find((b) => b.id === task.site);
      if (!site || site.built) return true;
      if (task.stage === 0) {
        if (!walk(s, p, st.x, st.y)) return false;
        const n = Math.min(fxOf(kx).carry, st.wood, site.need - site.wood);
        if (n <= 0) return true;
        st.wood -= n;
        tally(st, 'us', 'wood', n);
        buy(s, st, null, 'wood', n, 'chest');
        p.carry = { kind: 'wood', n };
        task.stage = 1;
      }
      if (!walk(s, p, site.x + 0.5, site.y + 1.2)) return false;
      site.wood += p.carry.n;
      p.carry = null;
      addKnowledge(s, 0.3, p, 'haul');
      return true;
    }
    case 'mend': {
      const b = s.buildings.find((q) => q.id === task.b);
      if (!b || !b.built) return true;
      if (!walk(s, p, task.tx, task.ty)) return false;
      task.work = (task.work || 0) + STRIDE;
      if (task.work < 24 * workMul(s, kx, p)) return false;
      // thatch and timber, or stone for a stone house when there is some
      const g = b.style === 'stone' && (st.stone || 0) >= 1 ? 'stone' : 'wood';
      if ((st[g] || 0) < 1) return true;
      st[g] -= 1;
      tally(st, 'us', g, 1);
      const civic = b.type && b.type !== 'hut', owner = !civic && b.owner && byId(s, b.owner);
      buy(s, st, owner || p, g, 1, civic ? 'chest' : undefined);
      if (p.job === 'builder') {
        if (civic) chestPay(s, st, p, 0.8);
        else if (owner && payerOf(s, owner) !== payerOf(s, p)) payTo(s, st, owner, p, 0.8);
      }
      b.wear = Math.max(0, (b.wear || 0) - 40);
      delete b.mending;
      st.mended = (st.mended || 0) + 1;
      addKnowledge(s, 0.3, p, 'build');
      return true;
    }
    case 'build': {
      const site = s.buildings.find((b) => b.id === task.site);
      if (!site || site.built) return true;
      if (!walk(s, p, task.tx, task.ty)) return false;
      site.work += STRIDE / workMul(s, kx, p);
      if (site.work < civicWork(site.type)) return false;
      site.built = true;
      chestPay(s, st, p, site.need * 0.6);
      addKnowledge(s, 2, p, 'build');
      if (site.type === 'hut') moveIntoHut(s, site);
      else if (site.type === 'memorial') Culture.raised(s, st, site);
      else log(s, `The people of ${st.name} finished ${CIVIC.find((c) => c.kind === site.type).name}.`, 'build');
      return true;
    }
  }
  return true;
}

// ---------- households ----------
function familyOf(s, p) {
  // a couple and their young children
  const fam = [p];
  const partner = p.partner && byId(s, p.partner);
  if (partner) fam.push(partner);
  for (const q of s.people) {
    if (fam.includes(q)) continue;
    if ((q.mother === p.id || q.father === p.id || (partner && (q.mother === partner.id || q.father === partner.id))) && ageYears(s, q) < 16) fam.push(q);
  }
  return fam;
}

function moveIntoHut(s, hut) {
  const kx = clanOfSt(s, stById(s, hut.settle));
  // the homeless family with the most children moves in
  const homeless = s.people.filter((q) => !q.home && q.settle === hut.settle && ageYears(s, q) >= 16);
  homeless.sort((a, b) => familyOf(s, b).length - familyOf(s, a).length);
  const head = homeless[0];
  if (!head) return;
  const fam = familyOf(s, head).slice(0, fxOf(kx).hutCap);
  for (const q of fam) q.home = hut.id;
  hut.owner = head.id;
  log(s, `${head.name}'s family moved into a new hut.`, 'build');
}

// How a group builds homes: hide and branches, then mudbrick, then cut stone.
const homeStyle = (c) => (c.techs.masonry ? 'stone' : c.techs.mudbrick ? 'mud' : 'hide');

// Buildings a settlement puts up once it knows how and is big enough. First listed, first built.
const CIVIC = [
  { kind: 'shrine', tech: 'burial', pop: 8, name: 'a shrine' },
  { kind: 'granary', tech: 'granary', pop: 10, name: 'a granary' },
  { kind: 'well', tech: 'digging', pop: 16, name: 'a well' },
  // the first farmers raised long barrows for their dead on a rise outside the village, and stone rings
  // where a whole people gathered at midsummer; with temples and priests these were given up
  { kind: 'barrow', tech: 'burial', pop: 14, name: 'a long barrow', far: true, work: 2, wood: 0.3, only: (s, st, c) => c.techs.farming && !c.techs.temples && !st.nomad && !st.steppe && !s.buildings.some((b) => b.type === 'barrow' && Math.hypot(b.x - st.x, b.y - st.y) < 14) },
  { kind: 'kiln', tech: 'kiln', pop: 14, name: 'a kiln' },
  { kind: 'forge', tech: 'copper', pop: 18, name: 'a forge' },
  { kind: 'henge', tech: 'calendar', pop: 28, name: 'a great ring of standing stones', far: true, days: 6, only: (s, st, c) => !c.techs.temples && !st.nomad && !st.steppe && !s.buildings.some((b) => b.type === 'henge' && s.settlements[b.settle - 1] && s.settlements[b.settle - 1].clan === st.clan) && st === s.settlements.filter((t) => t.pop && t.clan === st.clan && !t.nomad).reduce((a, b) => (b.pop > a.pop ? b : a), st) },
  { kind: 'mound', tech: 'chiefdom', pop: 999, name: "a chief's mound", far: true, only: () => false }, // raised at a chief's death, never planned
  { kind: 'spring', tech: 'burial', pop: 999, name: 'a holy spring', only: () => false }, // hallowed, never built
  { kind: 'tomb', tech: 'burial', pop: 999, name: "a prophet's tomb", only: () => false }, // raised over a prophet's grave, never planned
  { kind: 'memorial', tech: 'digging', pop: 999, name: 'a monument', work: 0.5, only: () => false }, // for something that happened (culture.js), never planned
  { kind: 'hall', tech: 'chiefdom', pop: 22, name: "a chief's hall" },
  { kind: 'mill', tech: 'watermill', pop: 22, name: 'a watermill', water: true },
  { kind: 'temple', tech: 'temples', pop: 28, name: 'a temple' },
  { kind: 'market', tech: 'coinage', pop: 30, name: 'a market' },
  { kind: 'school', tech: 'schools', pop: 34, name: 'a school' },
  // the age of castles and guilds
  { kind: 'windmill', tech: 'windmill', pop: 20, name: 'a windmill', only: (s, st) => !hasCivic(s, st, 'mill') && !nearWater(s, Math.floor(st.x), Math.floor(st.y), 10) },
  { kind: 'monastery', tech: 'monasteries', pop: 16, name: 'a monastery', far: true, only: (s, st) => !s.buildings.some((b) => b.type === 'monastery' && b.settle !== st.id && Math.hypot(b.x - st.x, b.y - st.y) < 30) },
  { kind: 'castle', tech: 'castles', pop: 24, name: 'a castle', days: 8, only: (s, st, c) => seatOf(s, c) === st || !!st.holder },
  { kind: 'guildhall', tech: 'guilds', pop: 36, name: 'a guildhall', only: (s, st) => stageOf(s, st) === 3 },
  { kind: 'university', tech: 'universities', pop: 60, name: 'a university' },
  { kind: 'cathedral', tech: 'cathedrals', pop: 50, name: 'a cathedral', days: 48, only: (s, st) => !s.settlements.some((o) => o !== st && o.pop > st.pop && o.clan === st.clan) },
];
const CIVIC_WOOD = 14, CIVIC_WORK = 80;
// a castle or a cathedral takes far longer to raise than a granary
const civicWork = (k) => (k === 'hut' || !k ? 40 : CIVIC_WORK * ((CIVIC.find((c) => c.kind === k) || {}).work || 1));
const civicWood = (k) => CIVIC_WOOD * ((CIVIC.find((c) => c.kind === k) || {}).wood || 1);
const nearWater = (s, x, y, r) => {
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (inMap(x + dx, y + dy) && s.tiles[idx(x + dx, y + dy)] === T.WATER) return true;
  return false;
};

function planHut(s, st) {
  if (st.nomad) return; // a wandering band builds nothing
  if (st.hutWait > s.tick) return; // found nowhere to build lately: look again in a while
  const kx = clanOfSt(s, st);
  if (s.buildings.some((b) => !b.built && !b.slow && b.type !== 'memorial' && b.settle === st.id)) return; // (a cairn half piled up keeps nobody from a roof)
  const free = (minD, maxD, extra) => (i, x, y) => {
    if (s.tiles[i] !== T.GRASS) return false;
    const d = Math.hypot(x - st.x, y - st.y);
    if (d < minD || d > maxD) return false;
    if (extra && !extra(x, y)) return false;
    if (onRoad(s, x, y)) return false;
    const gap = planOf(s, st) ? 2 : 3; // in a town buildings stand closer, a lane's width apart
    return !s.buildings.some((b) => Math.abs(b.x - x) < gap && Math.abs(b.y - y) < gap);
  };
  if (kx.techs.shelter && st.homeless) {
    if (!placeWithAccess(s, st, () => homeSite(s, st, free), (spot) => ({ id: s.nextId++, type: 'hut', style: homeStyle(kx), settle: st.id, x: spot.x, y: spot.y, wood: 0, need: Math.max(3, fxOf(kx).hutWood), work: 0, built: false, owner: null }))) st.hutWait = s.tick + 200;
    return;
  }
  // everyone housed: put up the next public building, close to the fire
  if (st.wood < 6) return;
  const have = new Set(s.buildings.filter((b) => b.settle === st.id).map((b) => b.type));
  const next = CIVIC.find((c) => !have.has(c.kind) && kx.techs[c.tech] && st.pop >= c.pop && (!c.water || nearWater(s, Math.floor(st.x), Math.floor(st.y), 10)) && (!c.only || c.only(s, st, kx)));
  if (!next) return;
  const b = placeWithAccess(s, st, () => civicSite(s, st, next.kind), (spot) => ({ id: s.nextId++, type: next.kind, style: homeStyle(kx), settle: st.id, x: spot.x, y: spot.y, wood: 0, need: civicWood(next.kind), work: 0, built: false, owner: null, ...(next.days ? { slow: next.days } : {}) }));
  if (b) clearPlot(s, b);
  else st.hutWait = s.tick + 200;
}

// ---- farms stay outside the walls ----
// The wall line of a town (where its wall stands or will stand) and a tile beyond it is town ground:
// no fields there. Fields left inside when a town grows over them are given up.
function inTown(s, x, y) {
  for (const { st, pl } of layoutNow(s).plans) {
    const r = Math.max(pl.R + 2.6, (st.wallR || 0) + 1, (st.oldWall || 0) + 1);
    if (Math.hypot(x + 0.5 - st.x, y + 0.5 - st.y) < r) return st;
  }
  return null;
}
function clearTownFields(s) {
  const told = new Set();
  for (const { st, pl } of layoutNow(s).plans) {
    const r = Math.ceil(Math.max(pl.R + 2.6, (st.wallR || 0) + 1, (st.oldWall || 0) + 1));
    let n = 0;
    for (let y = Math.floor(st.y) - r; y <= st.y + r; y++)
      for (let x = Math.floor(st.x) - r; x <= st.x + r; x++) {
        if (!inMap(x, y) || s.tiles[idx(x, y)] !== T.FIELD || inTown(s, x, y) !== st) continue;
        setTile(s, idx(x, y), T.GRASS, 0);
        n++;
      }
    if (n) {
      st.fields = Math.max(0, (st.fields || 0) - n);
      if (!st.fieldsMoved && !told.has(st.id)) {
        st.fieldsMoved = true;
        told.add(st.id);
        log(s, `${st.name} gave up the fields inside its walls; the farms move out beyond them.`, 'build');
      }
    }
  }
}

// ---- streets and roads are built, not drawn ----
// A town's plan is surveyed first; workers then lay each street tile by tile, outward from the square,
// and pave them with cut stone once the town knows how. Roads between settlements are built the same way.
const todoCache = new Map(); // settlement id -> { key, order }
function streetsDirty(st) {
  const t = todoCache.get(st.id);
  if (t) t.n = -1;
}
// planned street tiles in building order: out from the square along the streets
function streetOrder(s, st, pl) {
  const hit = todoCache.get(st.id);
  if (hit && hit.key === pl.key) return hit.order;
  const set = new Set([...streetSet(st, pl)].filter((i) => s.tiles[i] !== T.WATER));
  const order = [], seen = new Set();
  const start = idx(Math.floor(st.x), Math.floor(st.y));
  const q = [start];
  seen.add(start);
  while (q.length) {
    const i = q.shift();
    if (set.has(i)) order.push(i);
    const x = i % W, y = (i / W) | 0;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const j = idx(x + a, y + b);
      if (!inMap(x + a, y + b) || seen.has(j) || !set.has(j)) continue;
      seen.add(j);
      q.push(j);
    }
  }
  // pieces cut off from the square (across water) are built last
  for (const i of set) if (!seen.has(i)) order.push(i);
  todoCache.set(st.id, { key: pl.key, order });
  return order;
}
const wallLen = (r) => Math.round(Math.PI * 2 * r);
// The wall a city is building now. When the city outgrows it by two tiles a wider wall is started
// outside; the old one stands until the new one is finished, then comes down and its stone is reused.
function wallNow(s, st, pl) {
  if (!pl || !pl.walls) return null;
  const want = pl.R + 1.6;
  if (st.wallR == null) st.wallR = want; // a wall from before walls were rebuilt keeps its place
  if (want > st.wallR + 2 && (st.wallDone || 0) >= wallLen(st.wallR)) {
    st.oldWall = st.wallR;
    st.wallR = want;
    st.wallDone = 0;
    st.wallTold = false;
    log(s, `${st.name} has outgrown its walls and is starting a wider ring.`, 'build');
  } else if (want < st.wallR - 0.01 && !(st.wallDone > 0)) st.wallR = want; // not begun yet: follow the plan
  return { r: st.wallR, len: wallLen(st.wallR) };
}
const streetLevel = (st, i) => (st.streets && st.streets[i]) || 0;
const builtStreet = (st, x, y) => inMap(x, y) && streetLevel(st, idx(x, y)) > 0;
// The route of the road from a settlement to the one it came from: over land only, around lakes and
// rivers. Places with only water between them get no road. Worked out once (the water never moves).
const routeCache = new Map();
function roadPath(s, st) {
  const p = linkOf(s, st);
  if (!p) return null;
  const r = st.road;
  // once building has begun the route is fixed (and saved)
  if (r && !r.route && r.done > 0) r.route = routeOf(s, st, p, false); // laid before roads kept to the tracks
  if (r && r.route) {
    const hit = routeCache.get(st.id);
    if (hit && hit.key === r.route) return hit.path;
    const path = r.route.length ? withLen(r.route.map((q) => q.slice())) : null;
    routeCache.set(st.id, { key: r.route, path });
    return path;
  }
  // until then the planned route follows whatever tracks people have worn between the two places
  const key = `${s.seed}|${st.x},${st.y}|${p.x},${p.y}|${Math.floor((s.tick + st.id * 97) / (DAY * 2))}`; // looked at again every half year
  const hit = routeCache.get(st.id);
  if (hit && hit.key === key) return hit.path;
  const pts = routeOf(s, st, p, true);
  const path = pts.length ? withLen(pts) : null;
  routeCache.set(st.id, { key, path });
  return path;
}
function withLen(path) {
  let len = 0;
  for (let i = 0; i + 1 < path.length; i++) len += Math.hypot(path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1]);
  path.len = len;
  return path;
}
// the route between two places over land, as points (empty when only water joins them)
function routeOf(s, st, p, worn) {
  const c = clanOfSt(s, st), cross = { b: bridgeSpan(c), f: canBoat(c) ? FERRY_MAX : 0 };
  if (!cross.b && !cross.f && regionAt(s, st.x, st.y) !== regionAt(s, p.x, p.y)) return [];
  const mid = findPath(s, st.x, st.y, p.x, p.y, false, worn ? wearOf(s) : null, cross);
  if (!mid) return [];
  let pts = mid.map((q) => [q.x, q.y]);
  if (worn) {
    // smooth the tile steps into a gently curving line, keeping every point dry
    const sm = pts.map(([x, y], k) => {
      let ax = 0, ay = 0, n = 0;
      for (let j = Math.max(0, k - 2); j <= Math.min(pts.length - 1, k + 2); j++) {
        ax += pts[j][0];
        ay += pts[j][1];
        n++;
      }
      const q = [+(ax / n).toFixed(1), +(ay / n).toFixed(1)];
      return s.tiles[idx(Math.floor(q[0]), Math.floor(q[1]))] === T.WATER ? [x, y] : q;
    });
    const sub = sm.filter((q, k) => k % 3 === 2 || k === sm.length - 1);
    const all = [[st.x, st.y], ...sub, [p.x, p.y]];
    let dry = true;
    for (let k = 0; k + 1 < all.length && dry; k++) if (lineWet(s, all[k][0], all[k][1], all[k + 1][0], all[k + 1][1])) dry = false;
    pts = dry ? sub : pts;
  }
  return [[st.x, st.y], ...pts, [p.x, p.y]];
}
function buildBridge(s, st, task, c) {
  const tiles = task.tiles.filter((j) => [T.WATER, T.BRIDGE, T.FORD, T.FERRY].includes(s.tiles[j]));
  if (!tiles.length) return;
  const was = tiles.some((j) => s.tiles[j] === T.BRIDGE), ferried = tiles.some((j) => s.tiles[j] === T.FERRY);
  s.bridges = s.bridges || {};
  for (const j of tiles) {
    const ford = s.tiles[j] === T.FORD || !!(s.bridges[j] && s.bridges[j].ford);
    s.tiles[j] = task.ferry ? T.FERRY : T.BRIDGE;
    s.dirty.push(j);
    s.bridges[j] = { stone: !!task.stone, st: st.id, d: +(task.d || 0).toFixed(1), n: tiles.length, ford, ...(task.ferry ? { ferry: true, boat: j === tiles[tiles.length >> 1] } : {}) };
  }
  waterMoved(s);
  const r = st.road;
  if (r && r.mend) r.mend = r.mend.filter((m) => !m.tiles.some((j) => tiles.includes(j)));
  const to = s.settlements[(task.to || (r && r.to) || st.id) - 1] || st;
  if (task.ferry) {
    st.ferries = (st.ferries || 0) + 1;
    log(s, `The people of ${st.name} set up a ferry on the road to ${to.name}: a boat on a rope across the water, ${tiles.length * 15} paces, and a ferryman to row it.`, 'build');
    return;
  }
  st.bridges = (st.bridges || 0) + (was ? 0 : 1);
  if (ferried) log(s, `The people of ${st.name} bridged the water on the road to ${to.name} where the ferry used to cross.`, 'build');
  else if (task.stone && was) log(s, `The people of ${st.name} rebuilt their bridge on the road to ${to.name} in stone, on arches. No flood will carry this one away.`, 'build');
  else if (task.mend) log(s, `The people of ${st.name} put up their bridge on the road to ${to.name} again.`, 'build');
  else if (st.bridges === 1 || task.stone) log(s, `The people of ${st.name} ${task.stone ? 'built a stone bridge on arches' : c.techs.bronzetools || c.techs.iron ? 'built a timber bridge on piles driven into the bed' : 'laid tree trunks across the water'} on the road to ${to.name}${tiles.length > 1 ? `, ${tiles.length * 15} paces long` : ''}. Now anyone can walk over dry-shod.`, 'build');
}
// A spring flood carries off timber bridges near a place it reaches; the road's people will put them up again.
function floodBridges(s, st, severe) {
  if (!s.bridges) return 0;
  let n = 0;
  const gone = new Set();
  for (const k in s.bridges) {
    const j = +k, b = s.bridges[k];
    if (b.stone || b.ferry || gone.has(j)) continue;
    const x = j % W, y = (j / W) | 0;
    if (Math.abs(x - st.x) > 14 || Math.abs(y - st.y) > 14 || rnd(s) > (severe ? 0.5 : 0.12)) continue;
    // the whole bridge goes: every bridge tile joined to this one
    const q = [j], all = [];
    gone.add(j);
    while (q.length) {
      const i = q.pop();
      all.push(i);
      for (const [a, c] of N4) {
        const nx = (i % W) + a, ny = ((i / W) | 0) + c;
        if (!inMap(nx, ny)) continue;
        const m = idx(nx, ny);
        if (s.tiles[m] === T.BRIDGE && !gone.has(m) && s.bridges[m] && !s.bridges[m].stone) {
          gone.add(m);
          q.push(m);
        }
      }
    }
    for (const i of all) {
      s.tiles[i] = s.bridges[i].ford ? T.FORD : T.WATER;
      s.dirty.push(i);
      delete s.bridges[i];
    }
    const own = s.settlements[b.st - 1];
    if (own && own.road) (own.road.mend = own.road.mend || []).push({ tiles: all, d: b.d });
    n++;
  }
  if (n) waterMoved(s);
  return n;
}
// the stretch of water a route crosses around d tiles along it: its tiles in order, how far along the
// route it begins and ends, and the dry point on the near shore where the builders stand
function crossingAt(s, path, d) {
  const wet = (q) => {
    const x = Math.floor(q[0]), y = Math.floor(q[1]);
    return inMap(x, y) && [T.WATER, T.BRIDGE, T.FORD, T.FERRY].includes(s.tiles[idx(x, y)]);
  };
  let a = d;
  while (a > 0 && wet(alongPath(path, a - 0.2))) a -= 0.2;
  const tiles = [];
  let b = a;
  for (; b <= path.len && wet(alongPath(path, b)); b += 0.2) {
    const q = alongPath(path, b), j = idx(Math.floor(q[0]), Math.floor(q[1]));
    if (!tiles.includes(j)) tiles.push(j);
  }
  return { tiles, from: a, to: b, shore: alongPath(path, Math.max(0, a - 0.4)) };
}
// the point d tiles along a route
function alongPath(path, d) {
  for (let i = 0; i + 1 < path.length; i++) {
    const [x1, y1] = path[i], [x2, y2] = path[i + 1], l = Math.hypot(x2 - x1, y2 - y1);
    if (d <= l || i + 2 === path.length) {
      const t = l ? Math.min(1, d / l) : 0;
      return [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t];
    }
    d -= l;
  }
  return path[path.length - 1];
}
// Where a settlement's road goes: at first the place its people came from. If that place dies,
// the road is left to grow over and a new one is wanted to the nearest living neighbour.
function linkOf(s, st) {
  if (!st.pop) return null;
  if (st.link === undefined) st.link = st.parent || 0;
  const o = st.link ? s.settlements[st.link - 1] : null;
  return o && o.pop ? o : null;
}
function relink(s, st) {
  let best = null, bd = Infinity;
  const home = regionAt(s, st.x, st.y);
  for (const o of s.settlements) {
    if (o === st || !o.pop || o.nomad || (o.link ?? o.parent) === st.id) continue;
    const d = Math.hypot(o.x - st.x, o.y - st.y) * (o.clan === st.clan ? 1 : 1.5);
    if (d > 45 || d >= bd || regionAt(s, o.x, o.y) !== home) continue;
    bd = d;
    best = o;
  }
  st.link = best ? best.id : 0;
  st.linkSince = s.tick;
  routeCache.delete(st.id);
}
// Once a day: a road whose place, or the place it leads to, has died is no longer kept up.
// Grass and scrub take it back over a couple of years; paving stones last longer.
const ROAD_FADE = { dirt: 8, paved: 24 }; // days until nothing is left
function roadsDay(s, loading) {
  for (const st of s.settlements) {
    if (st.road && st.road.to === undefined) st.road.to = st.link === undefined ? st.parent || 0 : st.link;
    if (st.oldRoad && !loading) {
      const o = st.oldRoad;
      o.idle = (o.idle || 0) + 1;
      if (o.idle >= (o.paved > o.len * 0.5 ? ROAD_FADE.paved : ROAD_FADE.dirt)) delete st.oldRoad;
    }
    if (st.pop && !st.nomad && st.link !== 0 && !linkOf(s, st)) relink(s, st);
    const r = st.road;
    if (!r) continue;
    const to = s.settlements[r.to - 1];
    if (st.pop && to && to.pop && r.to === st.link) continue;
    // abandoned: keep what was built as a fading old road, forget the rest
    if (r.done > 0 && !r.route && to) r.route = routeOf(s, st, to, false); // laid before routes were kept
    if (r.done > 0 && r.route && r.route.length) st.oldRoad = { route: r.route, len: r.len, done: r.done, paved: r.paved, idle: 0 };
    delete st.road;
    routeCache.delete(st.id);
  }
}
function oldRoadView(st) {
  const o = st.oldRoad;
  if (!o) return null;
  const fade = o.paved > o.len * 0.5 ? ROAD_FADE.paved : ROAD_FADE.dirt;
  return { pts: o.route, len: o.len, f: Math.min(1, o.done / o.len), p: Math.min(1, o.paved / o.len), a: +Math.max(0, 1 - o.idle / fade).toFixed(2) };
}
// the road from a settlement to its neighbour (at first the place it came from)
function roadOf(s, st) {
  const p = linkOf(s, st);
  if (!p || !st.pop) return null;
  // nobody builds a road to a new place straight away: first a track wears in between them,
  // and the road is laid along it
  if (!st.road && s.tick - Math.max(st.founded || 0, st.linkSince || 0) < DAY * 3) return null;
  const path = roadPath(s, st);
  if (!path) return null;
  const len = Math.max(1, Math.round(path.len));
  if (!st.road) st.road = { len, done: 0, paved: 0, to: p.id };
  if (st.road.len !== len) {
    // a road laid before roads went round the water: keep the same share of it built
    const k = len / st.road.len;
    st.road.done = Math.min(len, Math.round(st.road.done * k));
    st.road.paved = Math.min(len, Math.round(st.road.paved * k));
    st.road.len = len;
  }
  return st.road;
}
function worksLeft(s, st) {
  const c = clanOfSt(s, st);
  const pl = planOf(s, st);
  let n = 0;
  if (pl) {
    const want = pl.paved ? 2 : 1;
    for (const i of streetOrder(s, st, pl)) if (streetLevel(st, i) < want) n++;
  }
  const r = roadOf(s, st);
  if (r && !st.nomad) n += r.len - r.done + (c.techs.roads ? r.len - r.paved : 0);
  const wn = wallNow(s, st, pl);
  const wl = wn ? wn.len - Math.min(wn.len, st.wallDone || 0) : 0;
  n += wl;
  // stone the plan still needs, so miners know to cut it
  if (c.techs.masonry) {
    let stone = 0;
    if (pl && pl.paved) for (const i of streetOrder(s, st, pl)) if (streetLevel(st, i) < 2) stone++;
    if (r && c.techs.roads) stone += r.len - r.paved;
    stone += wl * 2;
    if (s.buildings.some((b) => b.slow && !b.built && b.settle === st.id)) stone += 20; // a great work eats stone
    st.stoneWant = Math.min(60, stone);
  }
  return n;
}
// the next stretch to work on: the street nearest the square that is not laid yet, else the road
function nextWork(s, st) {
  if (st.nomad || !st.pop) return null;
  const c = clanOfSt(s, st);
  const pl = planOf(s, st);
  if (pl) {
    const want = pl.paved ? 2 : 1;
    let seen = 0;
    for (const i of streetOrder(s, st, pl)) {
      const lv = streetLevel(st, i);
      if (lv >= want || claimed.has(i)) continue;
      if (++seen > 40) break;
      // lay the dirt everywhere before paving, and only pave with stone in store
      if (lv === 1 && (st.stone || 0) < 1) continue;
      return { type: 'street', i, tx: (i % W) + 0.5, ty: ((i / W) | 0) + 0.5, stone: lv === 1 };
    }
  }
  // a city wall goes up a stretch at a time once the streets are down
  const wn = wallNow(s, st, pl);
  if (wn && (st.wallDone || 0) < wn.len && (st.stone || 0) >= 2 && !streetOrder(s, st, pl).some((i) => streetLevel(st, i) === 0)) {
    const a = ((st.wallDone || 0) / wn.len) * Math.PI * 2, wr = wn.r;
    const tx = st.x + Math.cos(a) * wr, ty = st.y + Math.sin(a) * wr;
    const i = inMap(Math.floor(tx), Math.floor(ty)) ? idx(Math.floor(tx), Math.floor(ty)) : -1;
    if (i < 0 || s.tiles[i] === T.WATER) st.wallDone = (st.wallDone || 0) + 1; // no wall over water
    else if (!claimed.has(i) && rnd(s) < 0.6) return { type: 'wall', i, tx, ty, stone: true, n: 2 };
  }
  const r = roadOf(s, st);
  if (r && r.mend && r.mend.length && rnd(s) < 0.5) {
    // a bridge the flood took: put it up again
    const m = r.mend[0], path = roadPath(s, st);
    const open = m.tiles.filter((j) => s.tiles[j] === T.WATER || s.tiles[j] === T.FORD);
    if (!open.length || !path || !bridgeSpan(c)) r.mend.shift();
    else if ((st.wood || 0) >= m.tiles.length * BRIDGE_WOOD && !claimed.has(m.tiles[0])) {
      const [tx, ty] = alongPath(path, Math.max(0, m.d - 0.4));
      return { type: 'bridge', i: m.tiles[0], tiles: m.tiles, tx, ty, stone: false, d: m.d, to: r.to, mend: true };
    }
  }
  if (r && rnd(s) < 0.5) {
    const paving = r.done >= r.len && c.techs.roads && r.paved < r.len && (st.stone || 0) >= 1;
    if (r.done < r.len || paving) {
      if (!r.route) {
        const path = roadPath(s, st);
        r.route = path ? path.map((q) => [+q[0].toFixed(1), +q[1].toFixed(1)]) : [];
        routeCache.delete(st.id);
      }
      // the road is built from this end toward the parent
      const path = roadPath(s, st), at = paving ? r.paved : r.done;
      const [tx, ty] = alongPath(path, at);
      const i = idx(Math.floor(tx), Math.floor(ty));
      if (s.tiles[i] === T.WATER || s.tiles[i] === T.BRIDGE || s.tiles[i] === T.FORD || s.tiles[i] === T.FERRY) {
        const x = crossingAt(s, path, at), span = bridgeSpan(c), sp = spans(s);
        const open = x.tiles.filter((j) => s.tiles[j] === T.WATER || s.tiles[j] === T.FORD || s.tiles[j] === T.FERRY); // a bridge is often built where the ford or the ferry was
        const can = span && open.every((j) => sp[j] && sp[j] <= span);
        const wide = x.tiles.filter((j) => s.tiles[j] === T.WATER);
        if (!can && !paving && wide.length && canBoat(c) && wide.every((j) => sp[j] && sp[j] <= FERRY_MAX)) {
          // too wide to bridge: a ferry, a boat on a rope, rowed over and back
          if ((st.wood || 0) < FERRY_WOOD || claimed.has(x.tiles[0])) return null;
          return { type: 'bridge', ferry: true, i: x.tiles[0], tiles: x.tiles, tx: x.shore[0], ty: x.shore[1], d: x.from, to: r.to };
        }
        const toStone = paving && x.tiles.some((j) => s.bridges && s.bridges[j] && !s.bridges[j].stone);
        if (can && (open.length || toStone)) {
          // a bridge to build (or a timber one to rebuild in stone); wait for the timber or stone
          const k = toStone || (open.length && c.techs.roads && paving) ? 'stone' : 'wood';
          if ((st[k] || 0) < x.tiles.length * (k === 'stone' ? BRIDGE_STONE : BRIDGE_WOOD) || claimed.has(x.tiles[0])) return null;
          return { type: 'bridge', i: x.tiles[0], tiles: x.tiles, tx: x.shore[0], ty: x.shore[1], stone: k === 'stone', d: x.from, to: r.to };
        }
        // a ford, or a bridge already standing: the stretch over the water is passed
        if (paving) r.paved = Math.min(r.len, Math.max(r.paved + 1, Math.ceil(x.to)));
        else r.done = Math.min(r.len, Math.max(r.done + 1, Math.ceil(x.to)));
        return null;
      }
      if (!claimed.has(i)) return { type: 'road', i, tx, ty, stone: paving };
    }
  }
  return null;
}
// Worlds from before streets were built by hand keep the streets and roads they already had.
function grandfatherWorks(s) {
  if (s.buildV) return;
  s.buildV = 1;
  for (const st of s.settlements) {
    if (!st.pop) continue;
    const c = clanOfSt(s, st);
    const pl = planOf(s, st);
    if (pl) {
      st.streets = {};
      for (const i of streetSet(st, pl)) st.streets[i] = pl.paved ? 2 : 1;
      if (pl.walls) {
        st.wallR = pl.R + 1.6;
        st.wallDone = wallLen(st.wallR);
      }
    }
    const r = roadOf(s, st);
    if (r) {
      r.done = r.len;
      r.paved = c.techs.roads ? r.len : 0;
      r.told = r.toldPaved = true;
    }
  }
}

// ---- road access: every building fronts a street, a road or a lane ----
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
// does this tile have a street, road or lane right beside it? (a public building: beside its plot)
const streetSide = (s, x, y, big) => (big ? N4.concat(RIM) : N4).some(([a, b]) => onRoad(s, x + a, y + b));
const hasAccess = (s, b) => lanesNow(s).owners.has(b.id) || streetSide(s, b.x, b.y, isCivic(b));
// A public building stands on a plot of 3 by 3 tiles (a house on one): the plot is cleared of trees,
// kept off every street, road and lane, a tile clear of homes and clear of other public buildings' plots.
const isCivic = (b) => !!(b.type && b.type !== 'hut');
const FOOT = [], RIM = [];
for (let c = -1; c <= 1; c++) for (let a = -1; a <= 1; a++) FOOT.push([a, c]);
for (let k = -1; k <= 1; k++) RIM.push([k, -2], [k, 2], [-2, k], [2, k]);
const civicOnRoad = (s, b) => FOOT.some(([a, c]) => onRoad(s, b.x + a, b.y + c));
function civicFree(s, x, y, homeGap) {
  for (const [a, c] of FOOT) {
    if (!inMap(x + a, y + c)) return false;
    const t = s.tiles[idx(x + a, y + c)];
    if (t !== T.GRASS && t !== T.BUSH && t !== T.TREE) return false;
  }
  if (FOOT.some(([a, c]) => onRoad(s, x + a, y + c))) return false;
  return !s.buildings.some((o) => Math.abs(o.x - x) < (isCivic(o) ? 3 : homeGap) && Math.abs(o.y - y) < (isCivic(o) ? 3 : homeGap));
}
// where a public building goes: in a town as near the square as it will go with a street along its plot;
// a watermill by the water; in a village near the fire
function civicSite(s, st, kind) {
  const pl = planOf(s, st), water = (CIVIC.find((c) => c.kind === kind) || {}).water, far = (CIVIC.find((c) => c.kind === kind) || {}).far;
  const rim = (x, y) => RIM.some(([a, c]) => builtStreet(st, x + a, y + c));
  const ok = (maxD, front) => (i, x, y) => {
    const d = Math.hypot(x - st.x, y - st.y);
    if (d < 2.5 || d > maxD) return false;
    if (water && !nearWater(s, x, y, 2)) return false;
    if (front && !rim(x, y)) return false;
    return civicFree(s, x, y, pl ? 2 : 3);
  };
  if (water) return nearestTile(s, st.x, st.y, ok(14, !!pl), 14) || (pl ? nearestTile(s, st.x, st.y, ok(14, false), 14) : null);
  if (far) {
    const a = rnd(s) * Math.PI * 2, r = (pl ? pl.R + 5 : 7) + rnd(s) * 3;
    const away = (i, x, y) => Math.hypot(x - st.x, y - st.y) >= (pl ? pl.R + 4 : 6) && !inTown(s, x, y) && ok(30, false)(i, x, y);
    return nearestTile(s, st.x + Math.cos(a) * r, st.y + Math.sin(a) * r, away, 8) || nearestTile(s, st.x, st.y, ok(14, false), 14);
  }
  if (pl) return nearestTile(s, st.x, st.y, ok(pl.R + 3, true), Math.ceil(pl.R) + 4) || nearestTile(s, st.x, st.y, ok(14, false), 14);
  return nearestTile(s, st.x + (rnd(s) - 0.5) * 3, st.y + (rnd(s) - 0.5) * 3, ok(9, false), 10) || nearestTile(s, st.x, st.y, ok(14, false), 14);
}
// the trees and scrub on a new public building's plot are cleared
function clearPlot(s, b) {
  for (const [a, c] of FOOT) {
    const i = idx(b.x + a, b.y + c);
    if (inMap(b.x + a, b.y + c) && (s.tiles[i] === T.TREE || s.tiles[i] === T.BUSH)) setTile(s, i, T.GRASS, 0);
  }
}

// Try a few sites; keep the first that already fronts a street or can be joined to one by a lane.
function placeWithAccess(s, st, find, make) {
  avoid = new Set();
  try {
    for (let k = 0; k < 5; k++) {
      const spot = find();
      if (!spot) return null;
      const b = make(spot);
      if (hasAccess(s, b) || addLane(s, st, b)) {
        s.buildings.push(b);
        return b;
      }
      s.nextId--; // that id was never used
      avoid.add(idx(spot.x, spot.y));
    }
  } finally {
    avoid = null;
  }
  return null;
}

// A footpath from a building's door to the nearest bit of the network: another lane, a street,
// a road, or the fire. It must not cross water or another building.
function addLane(s, st, b) {
  const L = layoutNow(s);
  const cx = b.x + 0.5, cy = b.y + 0.5;
  const opts = [[st.x, st.y + 1]];
  const near = ([x1, y1, x2, y2]) => {
    const vx = x2 - x1, vy = y2 - y1, l = vx * vx + vy * vy;
    const t = l ? Math.max(0, Math.min(1, ((cx - x1) * vx + (cy - y1) * vy) / l)) : 0;
    return [x1 + vx * t, y1 + vy * t];
  };
  for (const ln of st.lanes || []) if (ln.b !== b.id) opts.push(near([ln.x1, ln.y1, ln.x2, ln.y2]));
  for (const r of L.roads) opts.push(near(r));
  const pl = L.plans.find((q) => q.st === st);
  if (pl) for (const g of planSegs(pl.pl)) opts.push(near(g));
  opts.sort((p, q) => Math.hypot(p[0] - cx, p[1] - cy) - Math.hypot(q[0] - cx, q[1] - cy));
  const others = s.buildings.filter((o) => o !== b && Math.abs(o.x - b.x) < 32 && Math.abs(o.y - b.y) < 32);
  for (const [tx, ty] of opts.slice(0, 6)) {
    const len = Math.hypot(tx - cx, ty - cy);
    if (len > 30) break;
    // the path leaves from the side of the house that faces where it goes (from the edge of a public building's plot)
    const ux = (tx - cx) / Math.max(len, 0.01), uy = (ty - cy) / Math.max(len, 0.01);
    const r0 = isCivic(b) ? 2.05 / Math.max(Math.abs(ux), Math.abs(uy)) : 0.75;
    if (len < r0 + 0.15) return false; // already right at the network
    const seg = [cx + ux * r0, cy + uy * r0, tx, ty];
    let clear = others.every((o) => segDist(o.x + 0.5, o.y + 0.5, seg) >= (isCivic(o) ? 2 : 0.7));
    for (let t = r0; t <= len && clear; t += 0.3) {
      const x = Math.floor(cx + ux * t), y = Math.floor(cy + uy * t);
      if (!inMap(x, y) || s.tiles[idx(x, y)] === T.WATER) clear = false;
    }
    if (!clear) continue;
    st.lanes = st.lanes || [];
    st.lanes.push({ b: b.id, x1: +seg[0].toFixed(2), y1: +seg[1].toFixed(2), x2: +tx.toFixed(2), y2: +ty.toFixed(2) });
    laneCache.delete(s);
    return true;
  }
  return false;
}
function dropLane(s, b) {
  const st = s.settlements[b.settle - 1];
  if (st && st.lanes) st.lanes = st.lanes.filter((l) => l.b !== b.id);
  laneCache.delete(s);
}

// Once a day: drop lanes to buildings that are gone or moved, join up anything cut off,
// and rebuild a building that still cannot be reached somewhere that can.
function ensureAccess(s) {
  const ids = new Map(s.buildings.map((b) => [b.id, b]));
  for (const st of s.settlements) {
    if (!st.lanes) continue;
    st.lanes = st.lanes.filter((l) => {
      const b = ids.get(l.b);
      return b && b.settle === st.id && Math.hypot(b.x + 0.5 - l.x1, b.y + 0.5 - l.y1) < (isCivic(b) ? 3 : 0.8);
    });
  }
  laneCache.delete(s);
  let moved = 0;
  for (const b of s.buildings) {
    if (moved >= 3) break;
    const st = s.settlements[b.settle - 1];
    if (!st || !st.pop || st.nomad || hasAccess(s, b) || addLane(s, st, b)) continue;
    // nowhere to run a path: rebuild it somewhere that has one
    const saved = { x: b.x, y: b.y };
    b.x = -99;
    landOf = st.id;
    avoid = new Set();
    let spot = null;
    for (let k = 0; k < 4 && !spot; k++) {
      const c = isCivic(b) ? civicSite(s, st, b.type) : homeSite(s, st, (minD, maxD) => (i, x, y) => s.tiles[i] === T.GRASS && !onRoad(s, x, y) && Math.hypot(x - st.x, y - st.y) >= minD && Math.hypot(x - st.x, y - st.y) <= maxD && !s.buildings.some((o) => Math.abs(o.x - x) < 3 && Math.abs(o.y - y) < 3));
      if (!c) break;
      b.x = c.x;
      b.y = c.y;
      if (hasAccess(s, b) || addLane(s, st, b)) {
        spot = c;
        if (isCivic(b)) clearPlot(s, b);
      }
      else avoid.add(idx(c.x, c.y));
    }
    avoid = null;
    landOf = 0;
    if (!spot) {
      b.x = saved.x;
      b.y = saved.y;
      continue;
    }
    moved++;
  }
}

// Where the next home goes. A town lines its streets, packed close and filling from the centre out;
// a village grows in loose clusters next to existing homes.
function homeSite(s, st, free) {
  const pl = planOf(s, st);
  if (pl) {
    // homes fill the blocks between the streets side by side, from the centre outwards
    const ok = (i, x, y) => {
      if (s.tiles[i] !== T.GRASS || onRoad(s, x, y)) return false;
      const d = Math.hypot(x + 0.5 - st.x, y + 0.5 - st.y);
      if (d > pl.R + 0.5 || d < pl.sq + 1.4) return false; // the first ring round the square is kept for the town's public buildings
      if (!N4.some(([a, b]) => builtStreet(st, x + a, y + b))) return false; // every town home fronts a street that has been laid
      return !s.buildings.some((b) => b.x === x && b.y === y) && !s.buildings.some((b) => b.type && b.type !== 'hut' && Math.abs(b.x - x) < 2 && Math.abs(b.y - y) < 2);
    };
    const spot = nearestTile(s, st.x, st.y, ok, Math.ceil(pl.R + 2));
    if (spot) return spot;
  }
  const mine = s.buildings.filter((b) => b.settle === st.id && b.built);
  if (mine.length) {
    for (let k = 0; k < 4; k++) {
      const b = pick(s, mine);
      const spot = nearestTile(s, b.x + (rnd(s) - 0.5) * 4, b.y + (rnd(s) - 0.5) * 4, (i, x, y) => {
        if (s.tiles[i] !== T.GRASS) return false;
        const d = Math.hypot(x - st.x, y - st.y);
        return d > 2.5 && d < 30 && !onRoad(s, x, y) && !s.buildings.some((o) => Math.abs(o.x - x) < (isCivic(o) ? 3 : 2) && Math.abs(o.y - y) < (isCivic(o) ? 3 : 2));
      }, 4);
      if (spot) return spot;
    }
  }
  return nearestTile(s, st.x + (rnd(s) - 0.5) * 6, st.y + (rnd(s) - 0.5) * 6, free(3, 99), 25);
}

// Towns slowly rebuild homes that stand off their street plan, one a day.
function replanTowns(s) {
  for (const st of s.settlements) {
    if (!st.pop) continue;
    const pl = planOf(s, st);
    const mine = s.buildings.filter((b) => b.settle === st.id && b.built);
    // anything standing on a street or road is pulled down and rebuilt first; a public building whose
    // plot a street or road now crosses is rebuilt on a clear plot, one a day
    const blocking = mine.filter((b) => !isCivic(b) && onRoad(s, b.x, b.y));
    for (const civ of mine.filter((b) => isCivic(b) && !(b.moveWait > s.tick) && civicOnRoad(s, b)).slice(0, 2)) {
      const saved = { x: civ.x, y: civ.y };
      civ.x = -99;
      landOf = st.id;
      const spot = civicSite(s, st, civ.type);
      landOf = 0;
      civ.x = spot ? spot.x : saved.x;
      civ.y = spot ? spot.y : saved.y;
      if (!spot) {
        civ.moveWait = s.tick + DAY * 4; // nowhere clear yet: look again in a while
        continue;
      }
      dropLane(s, civ);
      if (!hasAccess(s, civ)) addLane(s, st, civ);
      clearPlot(s, civ);
      st.wood = Math.max(0, st.wood - 6);
      break;
    }
    // homes inside the plan that do not front a street are rebuilt along one
    const backlot = pl ? mine.filter((b) => (!b.type || b.type === 'hut') && !blocking.includes(b) && Math.hypot(b.x + 0.5 - st.x, b.y + 0.5 - st.y) <= pl.R + 1 && !N4.some(([a, c]) => onStreet(st, pl, b.x + a, b.y + c))) : [];
    // then, in a town, homes out beyond the streets move into the blocks
    const outskirts = pl
      ? mine
          .filter((b) => (!b.type || b.type === 'hut') && !blocking.includes(b) && Math.hypot(b.x + 0.5 - st.x, b.y + 0.5 - st.y) > pl.R + 1)
          .sort((p, q) => Math.hypot(p.x - st.x, p.y - st.y) - Math.hypot(q.x - st.x, q.y - st.y))
      : [];
    let moved = 0;
    for (const b of [...blocking.slice(0, 3), ...(st.wood >= 12 ? [...backlot.slice(0, 2), ...outskirts.slice(0, 2)] : [])]) {
      const saved = { x: b.x, y: b.y };
      b.x = -99; // not in the way of its own new site
      landOf = st.id;
      const spot = homeSite(s, st, (minD, maxD) => (i, x, y) => {
        if (s.tiles[i] !== T.GRASS || onRoad(s, x, y)) return false;
        const d = Math.hypot(x - st.x, y - st.y);
        return d >= minD && d <= maxD && !s.buildings.some((o) => Math.abs(o.x - x) < 3 && Math.abs(o.y - y) < 3);
      });
      landOf = 0;
      const inward = outskirts.includes(b) && spot && Math.hypot(spot.x + 0.5 - st.x, spot.y + 0.5 - st.y) > pl.R + 0.5;
      if (!spot || inward) {
        b.x = saved.x;
        b.y = saved.y;
        continue;
      }
      b.x = spot.x;
      b.y = spot.y;
      dropLane(s, b);
      if (!hasAccess(s, b)) addLane(s, st, b);
      st.wood = Math.max(0, st.wood - 6);
      moved++;
    }
    if (moved && pl && !st.replanned) {
      st.replanned = true;
      log(s, `${st.name} is rebuilding in blocks along its streets.`, 'build');
    }
  }
}

// Once a day, a settlement whose people have learned to build better rebuilds one old home.
function rebuildHomes(s) {
  for (const st of s.settlements) {
    if (!st.pop || st.wood < 4) continue;
    const want = homeStyle(clanOfSt(s, st));
    if (want === 'hide') continue;
    const old = s.buildings.find((b) => b.built && b.settle === st.id && (b.style || 'hide') !== want && (b.style || 'hide') !== 'stone');
    if (!old) continue;
    old.style = want;
    st.wood -= 4;
    buy(s, st, null, 'wood', 4, 'chest');
    st.styled = st.styled || {};
    if (!st.styled[want]) {
      st.styled[want] = true;
      log(s, `${st.name} is rebuilding its homes in ${want === 'stone' ? 'cut stone' : 'mudbrick'}.`, 'build');
    }
  }
}

function kin(s, a, b) {
  if (a.mother && (a.mother === b.mother || a.mother === b.id)) return true;
  if (a.father && (a.father === b.father || a.father === b.id)) return true;
  if (b.mother === a.id || b.father === a.id) return true;
  return false;
}

// A new season begins each day. Sometimes it brings bad weather.
function seasonWeather(s) {
  const se = seasonOf(s);
  const main = s.settlements.filter((t) => t.pop).sort((a, b) => b.pop - a.pop)[0];
  if (!main) return;
  if (se === 3 && !s.sawWinter) {
    s.sawWinter = true;
    log(s, 'Winter came. Nothing grows until spring, and the people live on what they stored.', 'season');
  }
  // every year's harvest is different: a kind spring or a poor one, and now and then a blight
  if (se === 0 && s.yieldYear !== Math.floor(s.tick / YEAR)) {
    s.yieldYear = Math.floor(s.tick / YEAR);
    climateYear(s);
    lossYear(s);
    // a new farming year: what was brought in and what was lost in the fields last year
    for (const t of s.settlements) if (t.pop && (t.reaped || t.shed || t.reapedLast)) {
      t.reapedLast = Math.round(t.reaped || 0);
      t.shedLast = Math.round(t.shed || 0);
      t.reaped = t.shed = 0;
    }
    // good and bad years come in runs: this year's weather owes something to last year's
    const draw = Math.min(1.2, 0.8 + rnd(s) * 0.35);
    s.yieldBase = +(s.yieldBase == null ? draw : 0.55 * draw + 0.45 * s.yieldBase).toFixed(3);
    s.yearYield = +(s.yieldBase * climateFx(s, 'yield')).toFixed(2);
    dearthYear(s);
    if (s.clans.some((c) => c.techs.farming) && s.yearYield >= 1.15) log(s, 'A kind spring. The crops stand thick and it will be a good harvest.', 'farm');
  }
  if (se === 1 && s.clans.some((c) => c.techs.farming) && rnd(s) < 0.06 * climateFx(s, 'blight') && !(s.blightYear === Math.floor(s.tick / YEAR))) {
    s.blightYear = Math.floor(s.tick / YEAR);
    s.yearYield = +((s.yearYield ?? 1) * 0.55).toFixed(2);
    // Bountiful years may keep the rust off the spirit's own fields
    const hv = lvl(s, 'harvests');
    s.blightSpare = hv && rnd(s) < 0.15 * hv ? s.blightYear : null;
    log(s, `Blight. A rust spread through the fields and much of this year's grain is lost.${s.blightSpare != null ? ' Only the fields of your own people stand clean.' : ''}`, 'farm');
  }
  const rl = lvl(s, 'rains');
  if (se === 1 && rnd(s) < 0.14 * climateFx(s, 'drought')) {
    s.weather = { kind: 'drought', until: s.tick + Math.floor(DAY * 1.5), spare: !!rl && rnd(s) < 0.15 * rl };
    if (s.weather.spare) didBless(s, 'rains');
    log(s, s.weather.spare ? 'Drought. No rain has fallen in the lands around for weeks, but gentle rains still come to your own people.' : `Drought. No rain has fallen on ${main.name} for weeks and the berries are shrivelling.`, 'weather');
  } else if (se === 3 && rnd(s) < 0.18 * climateFx(s, 'harsh')) {
    s.weather = { kind: 'harsh', until: s.tick + DAY, spare: !!rl && rnd(s) < 0.1 * rl };
    if (s.weather.spare) didBless(s, 'rains');
    log(s, s.weather.spare ? 'A harsh winter in the lands around, but your own people are spared the worst of it.' : 'A harsh winter. Snow lies deep and the cold is bitter.', 'weather');
  }
  if (se === 0 && s.floodYear !== Math.floor(s.tick / YEAR)) {
    s.floodYear = Math.floor(s.tick / YEAR);
    springFloods(s);
  }
}

// what Bountiful years adds to every harvest of the spirit's own people: a little always, and the whole
// loss of a blight that passed them by
function harvestBless(s, c) {
  const hv = mlvl(s, c, 'harvests');
  if (!hv) return 1;
  return (1 + 0.03 * hv) / (s.blightSpare != null && s.blightSpare === s.blightYear && s.blightYear === Math.floor(s.tick / YEAR) ? 0.55 : 1);
}
// The harvest of a place: the year's weather everywhere, what the rain did in its own country this
// year (one valley floods while the next is fine), and any dearth upon its land.
function yieldAt(s, x, y, c) {
  let f = (s.yearYield ?? 1) * harvestBless(s, c);
  if (!s.dearths) return f;
  const yr = Math.floor(s.tick / YEAR);
  f *= 0.82 + 0.36 * smooth(x / 55 + yr * 7.3, y / 55 + yr * 3.1, 91); // this year's local luck, +-18%
  for (const d of s.dearths) if (d.until > s.tick && Math.hypot(d.x - x, d.y - y) < d.r) f *= d.f;
  return f;
}
// Now and then the harvest fails over a whole stretch of country, and fails again the next year,
// and the next: the stores run down, and then out. (The great famines of the past were runs of
// two or three bad years, not one.)
function dearthYear(s) {
  s.dearths = (s.dearths || []).filter((d) => d.until > s.tick);
  for (const d of s.dearths) {
    const at = s.settlements[d.at - 1];
    if (at && at.pop) log(s, `Again the harvest has failed around ${at.name}. ${d.years > 2 ? 'This is the third bad year, and the stores are nearly gone.' : 'The stores will not last another year like this.'}`, 'farm');
    d.years++;
  }
  // each farming country has its own chance, so a world of many farms sees more of them; a country
  // already in dearth is not struck again on top of it
  const farms = s.settlements.filter((t) => t.pop >= 15 && !t.nomad && !t.steppe && clanOfSt(s, t).techs.farming && !dearAt(s, t));
  if (!farms.length) return;
  const pOf = (t) => DEARTH_P * climateFx(s, 'drought') * (1 - 0.15 * mlvl(s, clanOfSt(s, t), 'rains'));
  if (rnd(s) > 1 - farms.reduce((q, t) => q * (1 - pOf(t)), 1)) return;
  const at = lvl(s, 'rains') ? pickBy(s, farms, pOf) : pick(s, farms);
  const years = 1 + Math.floor(rnd(s) * 3);
  const d = { x: at.x, y: at.y, r: 35 + rnd(s) * 35, f: +(0.4 + rnd(s) * 0.25).toFixed(2), until: s.tick + years * YEAR - DAY, at: at.id, years: 1 };
  s.dearths.push(d);
  log(s, `The harvest failed around ${at.name}: ${pick(s, ['the spring rains never came', 'rain fell all summer and the grain rotted standing', 'a late frost blackened the young grain', 'hail flattened the fields'])}. There will be hunger before the next harvest.`, 'farm');
  histMark(s, 'famine', `The harvest failed around ${at.name}`);
}
const DEARTH_P = 0.012; // a dearth centred on a given farming place, per year (its country is struck about once in 15 years)
const DEAR_RATION = 20; // in a dearth everyone eats short unless the store holds this much a head (a year and a half of food)
const dearAt = (s, st) => !!(s.dearths && s.dearths.length && s.dearths.some((d) => d.until > s.tick && Math.hypot(d.x - st.x, d.y - st.y) < d.r));

// ---------- the wandering band ----------
const SETTLE_POP = 12; // a band this big stops wandering and builds a home
function wildFood(s, x, y, r) {
  let n = 0;
  const bk = s.rivers ? banks(s) : null, my = bk ? bankAt(s, x, y) : -1;
  for (let dy = -r; dy <= r; dy++)
    for (let dx = -r; dx <= r; dx++) {
      const tx = Math.floor(x) + dx, ty = Math.floor(y) + dy;
      if (inMap(tx, ty) && s.tiles[idx(tx, ty)] === T.BUSH) n += s.res[idx(tx, ty)] * (bk && bk[idx(tx, ty)] !== my ? farShare(s, x, y, idx(tx, ty), Math.hypot(dx, dy)) : 1);
    }
  return n;
}
function moveBands(s) {
  for (const st of s.settlements) {
    if (!st.nomad || !st.pop) continue;
    if (st.steppe) {
      moveHorde(s, st);
      continue;
    }
    const kx = clanOfSt(s, st);
    const want = kx.stranger ? 26 : SETTLE_POP;
    // nobody settles for good in sight of another people's village: they move on first, unless they are many
    if (st.pop >= want && (!s.peopled || st.pop >= want * 1.5 || (!othersNear(s, st, st.x, st.y, KEEP_APART * 0.8)))) {
      st.nomad = false;
      st.founded = s.tick;
      st.settledPop = st.pop;
      Culture.recall(s, kx, 'home', { at: st.name, n: st.pop });
      if (kx.stranger) log(s, `The ${kx.name} have grown to ${st.pop}. They stop wandering and settle at ${st.name}.`, 'found');
      else {
        log(s, `The band has grown to ${st.pop}. They stop wandering and settle for good at ${st.name}.`, 'found');
        histMark(s, 'found', `The band settled at ${st.name}`);
        grainHome(s, st, kx);
      }
      continue;
    }
    const days = (s.tick - (st.lastMove || 0)) / DAY;
    // move on when the berries nearby run low, or after a few days in one place
    if (days < 2 || (days < 5 && wildFood(s, st.x, st.y, 8) > st.pop * 4)) continue;
    const here = regionAt(s, st.x, st.y), bk = s.rivers ? banks(s) : null, myBank = bk ? bankAt(s, st.x, st.y) : -1;
    let best = null;
    for (let k = 0; k < 40; k++) {
      const a = rnd(s) * Math.PI * 2, r = 10 + rnd(s) * 18;
      const x = Math.floor(st.x + Math.cos(a) * r), y = Math.floor(st.y + Math.sin(a) * r);
      if (!inMap(x, y) || regions(s)[idx(x, y)] !== here) continue;
      if (bk && bk[idx(x, y)] !== myBank && crossWay(s, st.x, st.y, idx(x, y)) > r * 1.5 + 6) continue; // never to a far bank that is a long way round
      const v = landValue(s, x, y, kx.techs);
      if (v <= 0) continue;
      // fresh ground with ripe berries, and not straight back to where they just were
      const back = (st.trail || []).slice(-3).some((t) => Math.hypot(t.x - x, t.y - y) < 8) ? 0.5 : 1;
      // wide stands of wild grain feed a band for weeks: they come back to them, and in time they stay
      // and a band keeps clear of the camps and villages of other peoples
      const sc = (v + wildFood(s, x, y, 8) * 1.5) * back * grainPull(s, x, y) * (s.peopled && othersNear(s, st, x, y, KEEP_APART) ? 0.15 : 1) * (kx.habitat ? 0.3 + habitatAt(s, x, y, kx.habitat) * 2 : 1);
      if (!best || sc > best.sc) best = { x, y, sc };
    }
    if (!best) continue;
    st.trail = st.trail || [];
    st.trail.push({ x: st.x, y: st.y });
    if (st.trail.length > 40) st.trail.shift();
    st.x = best.x + 0.5;
    st.y = best.y + 0.5;
    st.lastMove = s.tick;
    if (st.trail.length <= 2 || rnd(s) < 0.3) log(s, `The band moved on to fresh ground${kx.techs.fire ? ' and lit a new fire' : ''}.`, 'info');
  }
}

// Husbands were often much older than their wives (a man married once he had land or a trade, and
// a widower took a young wife), but seldom much younger.
// In a small band there was little choice, and an older wife was no bar.
function ageFits(s, a, b) {
  const gap = a.sex === 'm' ? ageYears(s, a) - ageYears(s, b) : ageYears(s, b) - ageYears(s, a);
  const st = a.settle && s.settlements[a.settle - 1];
  return gap < 18 && gap > (st && (st.nomad || st.pop < 30) ? -12 : -6);
}
// Where war and the woods have taken many men and unwed women far outnumber unwed men, a man of
// means may take a second wife, as in most of the old world. A prophet's faith forbids it.
function secondWives(s) {
  for (const st of s.settlements) {
    if (!st.pop || st.pop < 15 || st.nomad) continue;
    const here = s.people.filter((p) => p.settle === st.id && !p.outlaw);
    const women = here.filter((p) => p.sex === 'f' && !p.partner && !(p.mourning > s.tick) && ageYears(s, p) >= 18 && ageYears(s, p) <= 35);
    const men = here.filter((p) => p.sex === 'm' && !p.partner && ageYears(s, p) >= 18 && ageYears(s, p) <= 45).length;
    if (women.length < 3 || women.length < men * 1.5 + 2 || rnd(s) > 0.06) continue;
    const c = clanOfSt(s, st);
    if (faithOfClan(s, c).prophet) continue;
    const great = new Set([c.ruler, ...(c.nobles || [])]);
    const rich = here.filter((p) => p.sex === 'm' && p.partner && !p.cowife && !p.unfree && ageYears(s, p) >= 25 && ageYears(s, p) <= 55 && (great.has(p.id) || (p.wealth || 0) >= Math.max(4, (st.midWealth || 0) * 1.5)));
    const man = rich.sort((a, b) => (great.has(b.id) ? 1e6 : 0) + (b.wealth || 0) - (great.has(a.id) ? 1e6 : 0) - (a.wealth || 0))[0];
    const w = man && women.find((q) => !kin(s, man, q) && ageFits(s, man, q));
    if (!w) continue;
    w.partner = man.id;
    man.cowife = w.id;
    w.home = man.home;
    if (!c.cowivesTold) {
      c.cowivesTold = s.tick;
      log(s, `So many men of the ${c.name} have fallen that the unwed women of ${st.name} far outnumber the men. ${w.name} became the second wife of ${man.name}, and other men of means have begun to do the same.`, 'love');
    } else if (rnd(s) < 0.1) log(s, `${w.name} became the second wife of ${man.name} in ${st.name}.`, 'love');
  }
}
// Felling trees, raising roofs and digging ore broke bones: about one worker in a hundred a year.
// Wounds that have healed are forgotten.
const ACCIDENT = { forester: 'a falling tree', builder: 'a fall from a roof', miner: 'a fall of rock in the mine', hunter: 'a fall on the rocks' };
function accidentsDay(s) {
  let told = 0;
  for (const p of s.people) {
    if (p.hurt && p.hurt.until >= 0 && p.hurt.until <= s.tick) p.hurt = null;
    const why = p.job && ACCIDENT[p.job];
    if (!why || p.hurt || rnd(s) > 0.0025) continue;
    const life = wound(s, p, `hurt by ${why}`, 0.4 + rnd(s) * 0.8, 0.12);
    if (life || (told < 1 && rnd(s) < 0.3)) {
      told++;
      log(s, `${p.name} was badly hurt by ${why}${life ? ` and will be lame for life` : ', and will not work for many months'}.`, 'hurt');
    }
  }
}
function dailyEvents(s) {
  const pop = s.people.length;
  if (s.peopled) {
    s.minePop = minePeople(s).length;
    // the spirit's own people are gone: it watches over the largest people left instead
    if (!s.minePop && s.people.length) {
      const live = livingClans(s), size = (c) => s.settlements.reduce((n, t) => n + (t.clan === c.id ? t.pop : 0), 0);
      const c = live.reduce((a, b) => (size(b) > size(a) ? b : a));
      for (const k of s.clans) if (k === c || k.parent === c.id) k.stranger = false;
      s.minePop = minePeople(s).length;
      log(s, `The last of the spirit's own people are gone. It turns to the ${c.name}, and watches over them now.`, 'start');
    }
  }
  hengeDay(s);
  accidentsDay(s);
  const fertile = s.fertilityUntil > s.tick ? 3 : 1;
  // pairing
  // women marry from 16, men a little later once they can keep a family; widows and widowers marry
  // again, and a widower may marry again late in life
  const single = s.people.filter((p) => !p.partner && ageYears(s, p) >= (p.sex === 'f' ? 16 : 18) && ageYears(s, p) < (p.sex === 'f' ? 50 : 60) && !(p.mourning > s.tick));
  // the sons and daughters of a ruling house wait a few years for a match with another house
  const royal = new Set();
  for (const c of livingClans(s)) if (c.techs.chiefdom && c.ruler) for (const p of houseOf(s, c)) if (p.id !== c.ruler) royal.add(p.id);
  for (const p of single) {
    const gather = kp(s, p).gatherAt > s.tick; // midsummer at the stones
    if (p.partner || rnd(s) > 0.08 * (reboundAt(s, p) ? 1.8 : 1) * marryOdds(s, p) * (gather ? 1.6 : 1)) continue;
    if (royal.has(p.id) && ageYears(s, p) < 24 && rnd(s) < 0.85) continue;
    const ok = (q) => q !== p && !q.partner && q.sex !== p.sex && !kin(s, p, q) && ageFits(s, p, q) && !(s.feuds && s.feuds.length && feudBetween(s, lineOf(p), lineOf(q))) && !ties.promised(s, q, p);
    // farming folk mostly married out of their own village: a match is sought in the places nearby
    // first (among a neighbouring people too, if they are at peace), and the bride goes to her
    // husband's village. Kin ties grow between the places, and between the peoples
    const here = p.settle && stOf(s, p);
    const settled = here && !here.nomad && !here.steppe;
    // those in love marry each other, if they can; the rest take the match that is found for them
    const love = ties.choice(s, p);
    if (love && love.wait) continue;
    const out = !love && settled && kp(s, p).techs.farming && rnd(s) < (gather ? 0.75 : 0.55);
    let match = love ? love.q : out ? null : single.find((q) => ok(q) && q.settle === p.settle);
    if (!match && settled && (out || rnd(s) < 0.5)) {
      const near = (q, other) => {
        if (!ok(q) || !q.settle || q.settle === p.settle) return false;
        const t = s.settlements[q.settle - 1];
        if (!t || t.nomad || t.steppe || Math.hypot(t.x - here.x, t.y - here.y) >= 30 || !(canBoat(clanOfSt(s, here)) || regionAt(s, t.x, t.y) === regionAt(s, here.x, here.y))) return false;
        if (!other) return t.clan === here.clan;
        const r = s.rel[relKey(clanOfSt(s, t), clanOfSt(s, here))];
        return t.clan !== here.clan && !(r && r.t >= 0.3) && !q.unfree && !p.unfree;
      };
      match = single.find((q) => near(q, false)) || (rnd(s) < 0.3 ? single.find((q) => near(q, true)) : null);
      if (match) {
        // the bride goes to live in her husband's village, with any young children she has
        const [bride, groom] = p.sex === 'f' ? [p, match] : [match, p];
        const from = stOf(s, bride), to = stOf(s, groom);
        for (const q of [bride, ...s.people.filter((c) => c.mother === bride.id && ageYears(s, c) < 12 && c.settle === bride.settle)]) {
          q.settle = groom.settle;
          q.home = null;
          q.task = null;
          q.path = null;
        }
        // the two places are kin now, and if they are two peoples, a little closer
        (from.ties = from.ties || {})[to.id] = (from.ties[to.id] || 0) + 1;
        (to.ties = to.ties || {})[from.id] = (to.ties[from.id] || 0) + 1;
        if (from.clan !== to.clan) {
          const ca = s.clans[from.clan - 1], cb = s.clans[to.clan - 1], rel = (s.rel[relKey(ca, cb)] = s.rel[relKey(ca, cb)] || { t: 0, truce: 0, raids: 0, taken: 0 });
          rel.t = Math.max(0, (rel.t || 0) - 0.03);
          rel.wedTold = rel.wedTold || 0;
          if (!rel.wedTold) {
            rel.wedTold = s.tick;
            log(s, `${bride.name} of ${from.name}, among the ${ca.name}, married ${groom.name} of ${to.name}, among the ${cb.name}. The two peoples have begun to marry each other's sons and daughters.`, 'love');
          } else if (rnd(s) < 0.15) log(s, `${bride.name} of ${from.name} married ${groom.name} and went to live among the ${cb.name} in ${to.name}.`, 'love');
        } else if (rnd(s) < 0.25) log(s, `${bride.name} of ${from.name} married ${groom.name} and went to live in ${to.name}.`, 'love');
      }
    }
    if (!match && out) match = single.find((q) => ok(q) && q.settle === p.settle); // nobody suitable nearby: someone at home
    if (match) {
      p.partner = match.id;
      match.partner = p.id;
      ties.wed(s, p, match, love);
      if (love && love.how === 'eloped') ; // no gifts pass at a wedding nobody blessed
      else if (p.sex === 'f') weddingGifts(s, p, match);
      else weddingGifts(s, match, p);
      // a new couple needs its own hut unless one of them already owns one
      const owned = s.buildings.find((b) => b.built && (b.owner === p.id || b.owner === match.id));
      p.home = match.home = owned ? owned.id : null;
      log(s, `${p.name} and ${match.name} became partners.`, 'love');
    }
  }
  secondWives(s);
  for (const t of s.settlements) if (t.ties) {
    for (const k in t.ties) if ((t.ties[k] *= 0.99) < 0.3 || !s.settlements[k - 1] || !s.settlements[k - 1].pop) delete t.ties[k];
  }
  // a small people left with fewer than two women or men of an age to have children cannot go on:
  // a family from another band that has broken up joins them, as small bands really did
  const ours = s.peopled ? minePeople(s) : s.people;
  if (ours.length && ours.length < 30 && !(s.lastRescue > s.tick - DAY * 2)) {
    const adults = (sex, lo, hi) => ours.filter((p) => p.sex === sex && ageYears(s, p) >= lo && ageYears(s, p) <= hi).length;
    if (adults('f', 16, 38) < 2 || adults('m', 16, 50) < 2) {
      const st = s.settlements.filter((t) => t.pop && (!s.peopled || isMine(s.clans[t.clan - 1]))).reduce((a, b) => (b.pop > a.pop ? b : a));
      const ma = 20 + Math.floor(rnd(s) * 10), fa = 18 + Math.floor(rnd(s) * 10);
      const man = addPerson(s, 'm', s.tick - ma * YEAR, null, null, st.id), wife = addPerson(s, 'f', s.tick - fa * YEAR, null, null, st.id);
      man.partner = wife.id;
      wife.partner = man.id;
      const kids = rnd(s) < 0.6 ? 1 + Math.floor(rnd(s) * 2) : 0;
      for (let k = 0; k < kids; k++) {
        const c = addPerson(s, rnd(s) < 0.5 ? 'f' : 'm', s.tick - (1 + Math.floor(rnd(s) * 7)) * YEAR, wife, man, st.id);
        wife.children++;
        man.children++;
        c.gen = 1;
      }
      man.gen = wife.gen = 1;
      s.joined = (s.joined || 0) + 2 + kids;
      s.lastRescue = s.tick;
      log(s, `${man.name} and ${wife.name}, whose own band had broken up, joined ${st.name}${kids ? ` with ${kids === 1 ? 'a child' : 'two children'}` : ''}.`, 'join');
    }
  }
  // wanderers: lonely adults with no possible partner attract newcomers; well-fed tribes attract more
  for (const st of s.settlements) {
    if (!st.pop) continue;
    let lonely = s.people.filter((p) => p.settle === st.id && !p.partner && ageYears(s, p) >= 16 && ageYears(s, p) < 45);
    // in a peopled land only those with nobody to marry at home look abroad (brothers and sisters cannot wed)
    if (s.peopled) lonely = lonely.filter((p) => !lonely.some((o) => o.sex !== p.sex && !kin(s, p, o)));
    // in a peopled land nobody comes from nowhere: someone moves only to marry, or to a place known to eat well
    const real = s.peopled;
    let joinChance = real ? (lonely.length ? 0.035 : 0) + (st.food / st.pop > 8 ? 0.002 : 0) : 0.003 + (lonely.length ? 0.035 : 0) + (st.food / st.pop > 8 ? 0.004 : 0);
    const smoke = Math.pow(1.4, mlvl(s, clanOfSt(s, st), 'wanderers'));
    joinChance *= smoke;
    if (st.nomad && !st.steppe) joinChance *= 2.5; // a band on the move meets other wanderers more often
    // nobody comes to settle where the land is already taken (a lonely adult may still find someone)
    const k = st.nomad ? 0 : crowdOf(s, st);
    joinChance *= (lonely.length ? (k < 1.2 ? 1 : 0.2) : Math.max(0, 1 - k * 1.25)) * roomLeft(s, pop);
    // a tiny people is part of a wider web of bands that trade members; the fewer they are, the more often someone comes
    const cpop = s.peopled ? s.settlements.reduce((n, t) => n + (t.clan === st.clan ? t.pop : 0), 0) : pop;
    const web = cpop < 12 ? 0.05 * (12 - cpop) / 12 : 0;
    const roll = rnd(s);
    if (roll >= joinChance + web) continue;
    const called = roll >= joinChance / smoke + web; // it was the smoke that brought this one
    const want = lonely.length ? (lonely[0].sex === 'f' ? 'm' : 'f') : rnd(s) < 0.5 ? 'f' : 'm';
    if (real) {
      // a young man or woman of a neighbouring people, come to marry or to live among them
      const q = joinFrom(s, st, want);
      if (q) {
        const from = s.settlements[q.settle - 1];
        cancel(q);
        q.carry = null;
        q.settle = st.id;
        q.home = null;
        q.job = null;
        q.came = { from: from.clan, at: s.tick };
        wedNewcomer(s, q, lonely);
        teachBy(s, q, s.clans[from.clan - 1], s.clans[st.clan - 1]);
        if (isMine(clanOfSt(s, st))) s.joined = (s.joined || 0) + 1;
        if (called) didBless(s, 'wanderers');
        withKin(s, st, q, from);
        log(s, `${q.name} of the ${s.clans[from.clan - 1].name} left ${from.name} for ${st.name}${lonely.length ? ', to marry' : ''}.`, 'join');
        continue;
      }
      // nobody on this land to wed: then one comes from a band beyond the hills, off the map
      if (!lonely.length) continue;
    }
    const age = 17 + Math.floor(rnd(s) * 12);
    const n = addPerson(s, want, s.tick - age * YEAR - Math.floor(rnd(s) * YEAR), null, null, st.id);
    // they walk in from somewhere on the same land
    const home = regionAt(s, st.x, st.y);
    n.x = st.x;
    n.y = st.y;
    for (let k = 0; k < 16; k++) {
      const edge = rnd(s) * Math.PI * 2, f = 1 - k / 20;
      const x = Math.max(1, Math.min(W - 2, st.x + Math.cos(edge) * 30 * f)), y = Math.max(1, Math.min(H - 2, st.y + Math.sin(edge) * 25 * f));
      if (regions(s)[idx(Math.floor(x), Math.floor(y))] === home) {
        n.x = x;
        n.y = y;
        break;
      }
    }
    n.gen = 1;
    if (!s.peopled || isMine(clanOfSt(s, st))) s.joined = (s.joined || 0) + 1;
    if (s.peopled) {
      n.came = { from: 0, at: s.tick };
      wedNewcomer(s, n, lonely);
      if (called) didBless(s, 'wanderers');
      withKin(s, st, n, null);
      log(s, `${n.name} came from a band beyond the hills to marry into ${st.name}.`, 'join');
    } else log(s, `${n.name}, a wanderer, saw the smoke of ${st.name} and joined.`, 'join');
  }
  // conception
  for (const p of s.people) {
    if (p.sex !== 'f' || !p.partner || p.pregnantUntil > 0 || p.nursingUntil > s.tick) continue; // nursing mothers rarely conceive
    const st = stOf(s, p);
    const foodPer = st.food / Math.max(1, st.pop);
    const a = ageYears(s, p);
    if (a < 16 || a > 45) continue;
    const kx = clanOfSt(s, st);
    let chance = CONCEIVE * fertile * fxOf(kx).birth;
    if (a > 40) chance *= 0.3;
    else if (a > 35) chance *= 0.65;
    if (foodPer < 3) chance *= 0.25; // hungry women conceive less
    else if (foodPer > 10) chance *= 1.2;
    if (kx.techs.shelter && !p.home && !st.nomad) chance *= 0.4;
    if (p.content != null) chance *= 0.7 + p.content / 160; // hope for the future
    if (!st.nomad) chance *= crowdBirth(crowdOf(s, st));
    if (st.rebound > s.tick) chance *= REBOUND_BIRTH;
    chance *= roomLeft(s, pop);
    const roll = rnd(s), hearth = Math.pow(1.15, mlvl(s, kx, 'hearths')) * (gifted(s, kx, 'hearths', 'cradles') ? 1.17 : 1);
    if (roll < chance * hearth) {
      p.pregnantUntil = s.tick + Math.floor(YEAR * 0.75); // nine months
      if (roll >= chance) didBless(s, 'hearths');
    }
  }
  // natural death
  const healers = new Set(s.people.filter((p) => p.job === 'healer').map((p) => p.settle));
  const urbanF = new Map();
  for (const t of s.settlements) if (t.pop >= 40 && !t.nomad && !t.steppe) urbanF.set(t.id, urbanOf(s, t));
  for (const p of [...s.people]) {
    const a = ageYears(s, p);
    const kx = kp(s, p);
    let h = hazard(a);
    if (a < 5) {
      h *= (0.5 + 0.5 * fxOf(kx).infant) * (kx.techs.fire ? 1 : 1.8); // knowledge helps, but most of what killed babies stayed out of reach
      const st = stOf(s, p);
      if (st.food / Math.max(1, st.pop) < 3 || p.lean > s.tick - DAY) h *= 1.6; // hungry mothers, thin milk
      // a baby whose mother has died needs another woman's milk, or a goat's
      if (a < 2 && !byId(s, p.mother)) {
        const nurse = p.foster && byId(s, p.foster);
        h *= nurse && nurse.sex === 'f' && nurse.nursingUntil > s.tick ? 1.3 : givesMilk(st0(s, p)) ? 2 : 3.5; // a kinswoman with milk of her own
      }
      if (healers.has(p.settle)) h *= 0.9;
      // a grandmother close by feeds and minds the small ones while their mother works
      h *= granny(s, p) ? 0.9 : 1.05;
      if (stOf(s, p).poorDiet) h *= 1.12;
    }
    else h *= fxOf(kx).death; // the young are covered above: medicine did little for small children
    if (a < 14 && p.foster === 0) h *= 1.4; // nobody's child
    if (a >= 50 && p.grief && p.grief.wed) h *= 1.3; // the old often follow a husband or wife within the year
    // what the blessings hold back: all deaths alike, and with their gifts the infants' or the old people's above all
    const kept = Math.pow(0.85, mlvl(s, kx, 'health')) * (a < 5 && gifted(s, kx, 'hearths', 'infants') ? 0.75 : 1) * (a >= 55 && gifted(s, kx, 'health', 'elders') ? 0.67 : 1);
    // a big place's fouled water and dirt kill more of everyone, the young above all, until it has
    // wells and aqueducts (its crowd diseases are counted on their own)
    const uf = urbanF.get(p.settle) || 1;
    if (uf > 1) h *= a < 5 ? 1 + (uf - 1) * 1.25 : uf;
    // on short rations a body has nothing to fight with: in a famine most died of what they would
    // have shrugged off in a good year, the small children and the old above all
    const ff = p.lean > s.tick - DAY ? (a < 5 || a >= 55 ? FAMINE_DEATH * 1.4 : FAMINE_DEATH) : 1;
    h *= ff;
    const roll = rnd(s), odds = (x) => 1 - Math.pow(1 - Math.min(0.95, x), 1 / 4);
    if (kept < 1 && roll >= odds(h * kept) && roll < odds(h)) spared(s, p, 'health', a >= 55 ? 'in old age' : a < 5 ? 'as a small child' : 'of a sickness');
    if (roll < odds(h * kept)) die(s, p, ff > 1 && rnd(s) < (ff - 1) / ff ? 'the famine fever' : uf > 1 && rnd(s) < (uf - 1) / uf ? (a < 5 ? 'the summer flux' : 'the bloody flux') : a >= 55 ? 'old age' : a < 5 ? (a < 1 ? 'a fever in infancy' : 'a childhood fever') : pick(s, ['illness', 'a festering wound', 'a fall', 'a fever']));
  }
  // food that comes in without anyone walking for it: snares, and flocks if there are herders to mind them
  assignJobs(s);
  for (const c of s.clans) {
    // change over the last full day, for the stores panel
    const g = goodsOf(s, c);
    c.goodsDelta = c.goodsPrev ? Object.fromEntries(GOODS.map((k) => [k, g[k] - c.goodsPrev[k]])) : null;
    c.goodsPrev = g;
  }
  for (const st of s.settlements) {
    if (!st.pop) continue;
    const c = clanOfSt(s, st);
    const here = s.people.filter((p) => p.settle === st.id);
    const herdPart = c.techs.husbandry ? 0.6 : 0, snare = st.pop * 0.7 * (fxOf(c).passive - herdPart);
    let flock = 0; // the milk and meat of the day
    if (st.steppe) {
      // a horde's flocks and horses graze all round its tents, and feed it (see the steppe)
      const left = st.herdLoss || st.herdIll ? herdNow(s, st) : 1;
      st.herd = Math.round(Math.min(70, st.pop * 1.4) * left);
      st.beasts = { goat: st.herd * 0.2, sheep: st.herd * 0.45, cow: st.herd * 0.12, pig: 0 };
      st.pasture = { x: Math.floor(st.x) + 3, y: Math.floor(st.y) + 2 };
      st.care = Math.min(1, (st.herdCare || 0) / Math.max(1, st.pop / 10) / 3);
    } else if (herdPart && !st.nomad) {
      // enough pairs of eyes for the beasts there are?
      st.care = Math.min(1, (st.herdCare || 0) / Math.max(1, st.herd / 10) / 3);
      flock = beastsDay(s, st, c, st.care);
    } else {
      st.herd = 0;
      st.care = 0;
    }
    st.food += snare;
    dietAdd(st, 'meat', snare);
    // in a market the milk and meat belong to those who minded the flocks, and each household's
    // snares and kitchen plot feed it: the catch is theirs, shared among the grown people
    if (marketOf(s, st)) {
      if (st.herdBy) {
        const by = Object.entries(st.herdBy), n = by.reduce((a, [, k]) => a + k, 0);
        for (const [id, k] of by) addClaim(st, 'food', id, (flock * k) / Math.max(1, n));
      }
      const grown = here.filter((p) => ageYears(s, p) >= 16);
      if (snare > 0 && grown.length) for (const p of grown) addClaim(st, 'food', p.id, snare / grown.length);
    }
    st.herdBy = {};
    st.herdCare = 0;
    st.tools = (st.tools || 0) * (gifted(s, c, 'backs', 'hands') ? 0.985 : 0.97); // tools wear out
    useGoods(s, st, c);
  }
  s.beastsV = 1; // every place's beasts are counted now
  economyDay(s);
  unrestDay(s);
  captivesDay(s);
  supplyDay(s);
  for (const c of s.clans) {
    c.deathAvg = c.deathAvg * 0.7 + c.deathsToday;
    c.deathsToday = 0;
  }
  spreadKnowledge(s);
  watchFish(s);
  gameDay(s);
  herdDay(s);
  erodeDay(s);
  saltDay(s);
  wearDay(s);
  exploreDay(s);
  contactDay(s);
  soilDay(s);
  capacityDay(s);
  demoDay(s);
  gatesDay(s);
  sicknessDay(s);
  careDay(s);
  townFireDay(s);
  wolfDay(s);
  herdPlagueDay(s);
  if (s.tick % YEAR < DAY) {
    legendsYear(s);
    Culture.year(s);
    bynamesYear(s);
    tamingYear(s);
    coinYear(s);
    colonyYear(s);
    isleYear(s);
  }
  shipsDay(s);
  scoutsDay(s);
  kinDay(s);
  readDay(s);
  lodeDay(s);
  steppeDay(s);
  diplomacyDay(s);
  collapseDay(s);
  conflictDay(s);
  seaRaidDay(s);
  siegeDay(s);
  warsDay(s);
  tributeDay(s);
  rejoinDay(s);
  fuseBands(s);
  settleAmongFarmers(s);
  driftDay(s);
  rulersDay(s);
  beliefDay(s);
  faithDay(s);
  holyDay(s);
  // catching up, towns rebuild and re-lay their lanes every few days instead of daily
  const relay = THINNED === 1 || dayOf(s) % THINNED === 0;
  if (relay) rebuildHomes(s);
  if (relay) replanTowns(s);
  clearTownFields(s);
  if (relay) ensureAccess(s);
  roadsDay(s);
  // wildlife and plants
  // deer come near each place as often as the game around it allows
  const hunting = s.settlements.filter((t) => t.pop && canHunt(clanOfSt(s, t)));
  if (!hunting.length) {
    if (s.deer.length - herdDeer(s) < 6 && rnd(s) < (seasonOf(s) === 3 ? 0.1 : 0.5)) spawnDeer(s);
  } else
    for (const st of hunting) {
      const g = mlvl(s, clanOfSt(s, st), 'game'); // more deer only round the spirit's own people
      if (s.deer.length - herdDeer(s) < 6 + 3 * g + hunting.length * 2 && rnd(s) < (seasonOf(s) === 3 ? 0.15 : 0.7) * (st.gameShare ?? 1) * (1 + 0.15 * g)) spawnDeer(s, st);
    }
  seasonWeather(s);
  disasterDay(s);
  refugeeDay(s);
  banditDay(s);
  estateDay(s);
  moveBands(s);
  splitSettlements(s);
  wildDay(s);
}

// Before the Bronze age people live in camps and villages. From Bronze on, big villages become
// planned towns and then cities.
// worked out at most once per tick per group (it is asked for constantly)
let eraTick = 0;
const eraMemo = new WeakMap();
function clanEra(c) {
  const m = eraMemo.get(c);
  if (m && m.t === eraTick) return m.e;
  const e = Object.keys(c.techs).reduce((n, id) => Math.max(n, BY_ID[id] ? BY_ID[id].era : 0), 0);
  eraMemo.set(c, { t: eraTick, e });
  return e;
}
const urban = (c) => clanEra(c) >= 3;
function tierOf(s, st) {
  const pop = st.pop;
  if (pop < 6 || st.steppe) return 'camp'; // a herders' camp of tents is never a town
  if (!urban(clanOfSt(s, st)) || pop < 22) return 'village';
  return pop >= (clanEra(clanOfSt(s, st)) >= 4 ? 50 : 60) ? 'city' : 'town';
}
// A town's street plan. Each town takes its own layout from its site (a high street along the water,
// a grid on open land, winding lanes toward its neighbours, or rings round an old capital). The streets
// are drawn out once to full size and revealed as the town grows, so nothing is replanned as it grows.
const PLAN_GEN_R = 34;
const planStore = new WeakMap(); // per world: settlement id -> { key, pl }
function planStyle(s, st) {
  if (st.planStyle) return st.planStyle;
  const h = hash(st.id, 211, s.seed);
  const water = nearWater(s, Math.floor(st.x), Math.floor(st.y), 9);
  const capital = !st.parent || s.settlements[st.parent - 1].clan !== st.clan;
  st.planStyle = water && h < 0.6 ? 'linear' : capital && h < 0.5 ? 'rings' : h < 0.4 ? 'grid' : h < 0.78 ? 'organic' : 'rings';
  return st.planStyle;
}
// public buildings per place, counted again only when a building is added or taken away
const civicCounts = new WeakMap();
function civicCount(s, id) {
  const B = s.buildings, last = B.length ? B[B.length - 1].id : 0;
  let c = civicCounts.get(B);
  if (!c || c.len !== B.length || c.last !== last) {
    c = { len: B.length, last, n: new Map() };
    for (const b of B) if (b.type && b.type !== 'hut') c.n.set(b.settle, (c.n.get(b.settle) || 0) + 1);
    civicCounts.set(B, c);
  }
  return c.n.get(id) || 0;
}
function planOf(s, st) {
  const tier = tierOf(s, st);
  if (tier !== 'town' && tier !== 'city') return null;
  const c = clanOfSt(s, st);
  const style = planStyle(s, st);
  // the streets reach only as far as the homes need: a town is laid out for the houses it has, and
  // a street is opened only when the frontage on the streets nearer the square has been taken up
  const homes = st.homes == null ? st.pop / 2.5 : st.homes;
  const civics = civicCount(s, st.id);
  const maxR = Math.min(planRadius(s, st), 4 + Math.sqrt(homes + 4) * 1.2);
  let store = planStore.get(s);
  if (!store) planStore.set(s, (store = new Map()));
  const hit = store.get(st.id);
  let gen = hit && hit.gen && hit.gx === st.x && hit.gy === st.y ? hit.gen : null;
  if (!gen) gen = genStreets(s, st, style);
  const sq = style === 'linear' ? 1.6 : 1.8;
  const front = frontage(s, st, gen, sq, hit && hit.front);
  const paved = !!(c.techs.roads || c.techs.masonry), walls = tier === 'city' && !!c.techs.masonry;
  const ck = `${homes}|${civics}|${maxR.toFixed(2)}|${paved ? 1 : 0}${walls ? 1 : 0}|${st.x},${st.y}`;
  if (hit && hit.ck === ck && hit.pl && hit.gen === gen) return hit.pl;
  // streets open one at a time (the main streets, then the lanes nearest the square) until there
  // are plots enough for every home: a small town is one or two streets, not a star of them
  const need = Math.ceil(homes * 1.2 + civics + 4);
  const plots = new Map();
  let R = maxR, open = 0;
  const most = 1 + Math.floor(homes / 5); // about a street for every five houses, however cramped the site
  for (const L of front.lines) {
    if (open >= most) break;
    open++;
    for (const [i, d] of L.plots) plots.set(i, d);
    const ds = [...plots.values()].sort((a, b) => a - b);
    if (ds.length >= need && ds[need - 1] + 0.5 <= maxR) {
      R = ds[need - 1] + 0.5;
      break;
    }
  }
  R = Math.round(Math.max(Math.min(maxR, 4.5), R) * 2) / 2;
  const key = `${style}|${R}|${open}|${paved ? 1 : 0}${walls ? 1 : 0}|${st.x},${st.y}`;
  if (hit && hit.key === key) {
    hit.ck = ck;
    return hit.pl;
  }
  // the main streets come first and are drawn wider
  const used = front.lines.slice(0, open);
  const main = clipStreets(s, used.filter((L) => L.main).map((L) => L.pts), st.x, st.y, R, sq), rest = clipStreets(s, used.filter((L) => !L.main).map((L) => L.pts), st.x, st.y, R, sq);
  const lines = [...main, ...rest].map((l) => l.map(([x, y]) => [+x.toFixed(1), +y.toFixed(1)]));
  const pl = { style, R, sq, lines, wide: main.length, paved, walls, key };
  store.set(st.id, { key, ck, pl, gen, gx: st.x, gy: st.y, front });
  return pl;
}
// The full street plan in the order streets open (main streets, then lanes nearest the square
// first), each with the plots that front it and how far they lie from the square. Worked out once.
function frontage(s, st, gen, sq, old) {
  if (old && old.gen === gen) return old;
  const R = PLAN_GEN_R - 4, R2 = R + 2;
  const pieces = [
    ...clipStreets(s, gen.slice(0, gen.main || 0), st.x, st.y, R, sq).map((pts) => ({ main: true, pts })),
    ...clipStreets(s, gen.slice(gen.main || 0), st.x, st.y, R, sq).map((pts) => ({ main: false, pts })),
  ];
  const all = new Set();
  for (let y = Math.floor(st.y - R2); y <= st.y + R2; y++)
    for (let x = Math.floor(st.x - R2); x <= st.x + R2; x++) if (inMap(x, y) && Math.hypot(x + 0.5 - st.x, y + 0.5 - st.y) < sq + STREET_CLEAR) all.add(idx(x, y));
  for (const L of pieces) {
    L.tiles = new Set();
    const segs = [];
    for (let i = 0; i + 1 < L.pts.length; i++) segs.push([L.pts[i][0], L.pts[i][1], L.pts[i + 1][0], L.pts[i + 1][1], L.main ? MAIN_CLEAR : STREET_CLEAR]);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of L.pts) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    for (let y = Math.floor(y0 - 2); y <= y1 + 2; y++)
      for (let x = Math.floor(x0 - 2); x <= x1 + 2; x++) {
        if (!inMap(x, y)) continue;
        if (segs.some((g) => segDist(x + 0.5, y + 0.5, g) < g[4])) {
          L.tiles.add(idx(x, y));
          all.add(idx(x, y));
        }
      }
    L.near = Math.min(...L.pts.map(([x, y]) => Math.hypot(x - st.x, y - st.y)));
  }
  for (const L of pieces) {
    L.plots = new Map();
    for (const i of L.tiles)
      for (const [a, b] of N4) {
        const x = (i % W) + a, y = Math.floor(i / W) + b;
        if (!inMap(x, y)) continue;
        const j = idx(x, y);
        if (all.has(j) || s.tiles[j] === T.WATER) continue;
        const d = Math.hypot(x + 0.5 - st.x, y + 0.5 - st.y);
        if (d >= 2.5) L.plots.set(j, d);
      }
    delete L.tiles;
  }
  const lines = [...pieces.filter((L) => L.main), ...pieces.filter((L) => !L.main).sort((a, b) => a.near - b.near)];
  return { gen, lines };
}
function genStreets(s, st, style) {
  let k = 0;
  const r = () => hash(st.id, 300 + k++, s.seed);
  const cx = st.x, cy = st.y, G = PLAN_GEN_R, lines = [];
  const a0 = r() * Math.PI * 2;
  const P = (x, y) => [x, y];
  const walkLine = (x, y, h, len, wig, pull) => {
    // a street that wanders a little as it goes, drawn one tile at a time
    const pts = [P(x, y)];
    const h0 = h;
    for (let i = 0; i < len; i++) {
      h += (r() - 0.5) * wig + (h0 - h) * pull;
      x += Math.cos(h);
      y += Math.sin(h);
      pts.push(P(x, y));
    }
    return pts;
  };
  if (style === 'rings') {
    const n = 3 + Math.floor(r() * 4), gap = 5 + Math.floor(r() * 2);
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * Math.PI * 2 + (r() - 0.5) * 0.5;
      lines.push([P(cx + Math.cos(a) * 1.5, cy + Math.sin(a) * 1.5), P(cx + Math.cos(a) * G, cy + Math.sin(a) * G)]);
    }
    lines.main = n;
    for (let rr = gap; rr <= G; rr += gap) {
      const m = Math.max(16, Math.round(rr * 3)), pts = [];
      for (let i = 0; i <= m; i++) pts.push(P(cx + Math.cos((i / m) * Math.PI * 2) * rr, cy + Math.sin((i / m) * Math.PI * 2) * rr));
      lines.push(pts);
    }
  } else if (style === 'grid') {
    const bx = 5 + Math.floor(r() * 2), by = 5 + Math.floor(r() * 3);
    const ux = Math.cos(a0), uy = Math.sin(a0), vx = -uy, vy = ux;
    lines.push([P(cx - ux * G, cy - uy * G), P(cx + ux * G, cy + uy * G)], [P(cx - vx * G, cy - vy * G), P(cx + vx * G, cy + vy * G)]);
    lines.main = 2;
    for (let i = -Math.ceil(G / by); i <= Math.ceil(G / by); i++) {
      if (!i) continue;
      const ox = cx + vx * i * by, oy = cy + vy * i * by;
      lines.push([P(ox - ux * G, oy - uy * G), P(ox + ux * G, oy + uy * G)]);
    }
    for (let j = -Math.ceil(G / bx); j <= Math.ceil(G / bx); j++) {
      if (!j) continue;
      const ox = cx + ux * j * bx, oy = cy + uy * j * bx;
      lines.push([P(ox - vx * G, oy - vy * G), P(ox + vx * G, oy + vy * G)]);
    }
  } else if (style === 'linear') {
    // along the shore if there is water close by, else toward the place it came from
    let dir = a0;
    const w = nearestTile(s, cx, cy, (i) => s.tiles[i] === T.WATER, 14);
    if (w) dir = Math.atan2(w.y + 0.5 - cy, w.x + 0.5 - cx) + Math.PI / 2;
    else if (st.parent) {
      const p = s.settlements[st.parent - 1];
      dir = Math.atan2(p.y - cy, p.x - cx);
    }
    const ux = Math.cos(dir), uy = Math.sin(dir), vx = -uy, vy = ux, ph = r() * 6, bend = 1 + r() * 1.5;
    const at = (t, off) => P(cx + ux * t + vx * (Math.sin(t * 0.1 + ph) * bend - Math.sin(ph) * bend + off), cy + uy * t + vy * (Math.sin(t * 0.1 + ph) * bend - Math.sin(ph) * bend + off));
    const main = [];
    for (let t = -G; t <= G; t++) main.push(at(t, 0));
    lines.push(main);
    lines.main = 1;
    // lanes off the high street, and a back street on each side here and there
    for (let t = -G + 2; t < G; t += 4 + Math.floor(r() * 3)) {
      for (const side of [-1, 1]) {
        if (r() < 0.25) continue;
        const [x, y] = at(t, 0);
        lines.push(walkLine(x, y, Math.atan2(vy * side, vx * side), 3 + Math.floor(r() * 9), 0.25, 0.3));
      }
    }
    for (const side of [-1, 1]) {
      if (r() < 0.4) continue;
      const off = side * (5 + Math.floor(r() * 2)), back = [];
      for (let t = -G * 0.7; t <= G * 0.7; t++) back.push(at(t, off));
      lines.push(back);
    }
  } else {
    // organic: main streets head for the neighbours and wander, lanes branch off them
    const heads = [];
    for (const o of s.settlements) {
      if (o === st || !o.pop || !(o.id === st.parent || o.parent === st.id || Math.hypot(o.x - cx, o.y - cy) < 50)) continue;
      heads.push(Math.atan2(o.y - cy, o.x - cx));
    }
    for (let i = heads.length; i < 3 + Math.floor(r() * 2); i++) heads.push(a0 + i * 2.1 + r());
    const uniq = [];
    for (const h of heads) if (!uniq.some((u) => Math.abs(Math.atan2(Math.sin(u - h), Math.cos(u - h))) < 0.7)) uniq.push(h);
    const mains = uniq.slice(0, 6).map((h) => walkLine(cx + Math.cos(h) * 1.5, cy + Math.sin(h) * 1.5, h, G, 0.5, 0.12));
    lines.push(...mains);
    lines.main = mains.length;
    for (const main of mains) {
      for (let i = 3; i < main.length - 2; i += 3 + Math.floor(r() * 4)) {
        if (r() < 0.35) continue;
        const [x, y] = main[i], [x2, y2] = main[i + 1], mh = Math.atan2(y2 - y, x2 - x);
        const side = r() < 0.5 ? -1 : 1;
        lines.push(walkLine(x, y, mh + side * (Math.PI / 2 + (r() - 0.5) * 0.8), 3 + Math.floor(r() * 7), 0.6, 0.05));
      }
    }
    if (uniq.length >= 2 && r() < 0.6) {
      // a curving lane joining two of the main streets
      const rr = 6 + r() * 3, a = uniq[0], b = uniq[1];
      let d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
      const pts = [];
      for (let i = 0; i <= 16; i++) pts.push(P(cx + Math.cos(a + (d * i) / 16) * rr, cy + Math.sin(a + (d * i) / 16) * rr));
      lines.push(pts);
    }
  }
  return lines;
}
// Keep the parts of each street that lie within R of the centre, outside the square and on dry land.
function clipStreets(s, lines, cx, cy, R, sq) {
  const ok = (x, y) => {
    const d = Math.hypot(x - cx, y - cy);
    return d <= R && d >= sq - 0.6 && inMap(Math.floor(x), Math.floor(y)) && s.tiles[idx(Math.floor(x), Math.floor(y))] !== T.WATER;
  };
  const out = [];
  for (const l of lines) {
    let cur = null;
    const take = (x, y) => {
      if (ok(x, y)) {
        if (!cur) out.push((cur = []));
        cur.push([x, y]);
      } else cur = null;
    };
    for (let i = 0; i + 1 < l.length; i++) {
      const [x1, y1] = l[i], [x2, y2] = l[i + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 0.5));
      for (let j = 0; j < n; j++) take(x1 + ((x2 - x1) * j) / n, y1 + ((y2 - y1) * j) / n);
    }
    take(...l[l.length - 1]);
  }
  // drop the in-between points of straight runs
  return out
    .filter((p) => p.length >= 4) // at least a tile and a half long
    .map((p) => simplify(p, 0.1));
}
// Douglas-Peucker: keep only the points needed to stay within tol of the original line
function simplify(p, tol) {
  if (p.length <= 2) return p;
  const [ax, ay] = p[0], [bx, by] = p[p.length - 1];
  let worst = 0, at = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const d = segDist(p[i][0], p[i][1], [ax, ay, bx, by]);
    if (d > worst) {
      worst = d;
      at = i;
    }
  }
  if (worst <= tol) return [p[0], p[p.length - 1]];
  return [...simplify(p.slice(0, at + 1), tol).slice(0, -1), ...simplify(p.slice(at), tol)];
}

// Each settlement's land reaches terrRadius, and where two meet the border falls where both
// are equally far inside their reach (the map draws the same borders). A town's plan stays inside.
const terrRadius = (st) => 4 + Math.sqrt(Math.max(st.pop, 1)) * 1.6;
function planRadius(s, st) {
  const rA = terrRadius(st);
  let R = Math.min(5 + Math.sqrt(Math.max(st.pop, 1)) * 1.5, rA - 1);
  for (const o of s.settlements) {
    if (o === st || !o.pop) continue;
    const d = Math.hypot(o.x - st.x, o.y - st.y);
    if (d > rA + terrRadius(o)) continue;
    R = Math.min(R, (d + rA - terrRadius(o)) / 2 - 1.8);
  }
  return Math.max(3, R);
}
// The tiles a town plan's streets and square cover, worked out once per plan.
const STREET_CLEAR = 0.95; // a street is about one tile wide; a home needs its whole tile clear of it
const MAIN_CLEAR = 1.02; // a main street is a little wider: a lane, not a boulevard
const streetTiles = new WeakMap();
function planSegs(pl) {
  const out = [];
  pl.lines.forEach((l, k) => {
    for (let i = 0; i + 1 < l.length; i++) out.push([l[i][0], l[i][1], l[i + 1][0], l[i + 1][1], k < (pl.wide || 0) ? MAIN_CLEAR : STREET_CLEAR]);
  });
  return out;
}
function streetSet(st, pl) {
  let t = streetTiles.get(pl);
  if (t) return t;
  t = new Set();
  const R = pl.R + 2;
  const segs = planSegs(pl);
  for (let y = Math.floor(st.y - R); y <= st.y + R; y++)
    for (let x = Math.floor(st.x - R); x <= st.x + R; x++) {
      if (!inMap(x, y)) continue;
      const cx = x + 0.5, cy = y + 0.5;
      let hit = Math.hypot(cx - st.x, cy - st.y) < pl.sq + STREET_CLEAR;
      for (let i = 0; !hit && i < segs.length; i++) {
        const g = segs[i];
        if (Math.min(g[0], g[2]) - 1 > cx || Math.max(g[0], g[2]) + 1 < cx || Math.min(g[1], g[3]) - 1 > cy || Math.max(g[1], g[3]) + 1 < cy) continue;
        if (segDist(cx, cy, g) < g[4]) hit = true; // main streets are wider
      }
      if (hit) t.add(idx(x, y));
    }
  streetTiles.set(pl, t);
  return t;
}
const onStreet = (st, pl, x, y) => inMap(x, y) && streetSet(st, pl).has(idx(x, y));
// Behind a town home that fronts a street lies its yard: a vegetable garden, or the household's
// workshop, barn or pen by the trade they follow (the plot a real town house stood on).
const YARD_OF = { toolmaker: 'forge', potter: 'kiln', tailor: 'loom', farmer: 'barn', herder: 'pen', forester: 'woodpile', builder: 'woodpile', miner: 'stones', trader: 'carts', fisher: 'nets', hunter: 'hides' };
const yardCache = new WeakMap();
const YARD_RURAL = new Set(['garden', 'barn', 'pen']);
// inside the ring of a town's wall (the old ring while a wider one is going up)
const withinWalls = (st, x, y) => {
  const R = Math.max(st.wallR && (st.wallDone || 0) > 0 ? st.wallR : 0, st.oldWall || 0);
  return R > 0 && Math.hypot(x - st.x, y - st.y) < R;
};
// the open ground kept clear outside a wall, so nobody can creep up through the crops
const WALL_CLEAR = 2.5;
const byWall = (s, x, y) => s.settlements.some((st) => st.pop && st.wallR && Math.hypot(x + 0.5 - st.x, y + 0.5 - st.y) < Math.max(st.wallR, st.oldWall || 0) + WALL_CLEAR);
function yardsOf(s) {
  const key = Math.floor(s.tick / 60) + ':' + s.buildings.length;
  const hit = yardCache.get(s);
  if (hit && hit.key === key) return hit.map;
  const map = new Map(), taken = new Set();
  for (const b of s.buildings) {
    if (!isCivic(b)) taken.add(idx(b.x, b.y));
    else for (const [a, c] of FOOT) if (inMap(b.x + a, b.y + c)) taken.add(idx(b.x + a, b.y + c));
  }
  for (const b of s.buildings) {
    if (!b.built || (b.type && b.type !== 'hut')) continue;
    const st = s.settlements[b.settle - 1];
    if (!st || !st.pop) continue;
    const pl = planOf(s, st);
    if (!pl || Math.hypot(b.x + 0.5 - st.x, b.y + 0.5 - st.y) > pl.R + 2) continue;
    const f = N4.find(([a, c]) => onStreet(st, pl, b.x + a, b.y + c));
    if (!f) continue;
    const x = b.x - f[0], y = b.y - f[1];
    if (!inMap(x, y)) continue;
    const i = idx(x, y);
    if (taken.has(i) || (s.tiles[i] !== T.GRASS && s.tiles[i] !== T.BUSH) || onStreet(st, pl, x, y) || onRoad(s, x, y)) continue;
    taken.add(i);
    const owner = b.owner && byId(s, b.owner);
    let kind = (owner && YARD_OF[owner.job]) || 'garden';
    // inside a town wall there is no room for farming: a paved yard with a well or a bench instead
    if (YARD_RURAL.has(kind) && withinWalls(st, b.x + 0.5, b.y + 0.5)) kind = 'court';
    map.set(b.id, [x, y, kind]);
  }
  yardCache.set(s, { key, map });
  return map;
}

// tiles a road between settlements runs over, redone only when a route changes
let roadGridC = { paths: [], grid: null };
function roadGrid(s, L) {
  if (L.roadGrid) return L.roadGrid;
  const paths = L.roadPaths;
  if (roadGridC.grid && roadGridC.s === s && paths.length === roadGridC.paths.length && paths.every((q, k) => q === roadGridC.paths[k])) return (L.roadGrid = roadGridC.grid);
  const grid = new Uint8Array(W * H);
  for (const g of L.roads)
    for (let y = Math.floor(Math.min(g[1], g[3]) - 1); y <= Math.max(g[1], g[3]) + 1; y++)
      for (let x = Math.floor(Math.min(g[0], g[2]) - 1); x <= Math.max(g[0], g[2]) + 1; x++)
        if (inMap(x, y) && segDist(x + 0.5, y + 0.5, g) < 0.9) grid[idx(x, y)] = 1;
  roadGridC = { s, paths, grid };
  L.roadGrid = grid;
  return grid;
}
// the plans of every town, and the roads between settlements, worked out once per tick
const planCache = new WeakMap();
function layoutNow(s) {
  let c = planCache.get(s);
  if (c && c.tick === s.tick) return c;
  const plans = [];
  const roads = [];
  for (const st of s.settlements) {
    if (!st.pop) continue;
    const pl = planOf(s, st);
    if (pl) plans.push({ st, pl });
  }
  const roadPaths = [];
  for (const st of s.settlements) {
    const path = roadPath(s, st);
    roadPaths.push(path);
    if (path) for (let i = 0; i + 1 < path.length; i++) roads.push([path[i][0], path[i][1], path[i + 1][0], path[i + 1][1]]);
  }
  c = { tick: s.tick, plans, roads, roadPaths };
  planCache.set(s, c);
  return c;
}
function segDist(px, py, [x1, y1, x2, y2]) {
  const vx = x2 - x1, vy = y2 - y1, l = vx * vx + vy * vy;
  const t = l ? Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / l)) : 0;
  return Math.hypot(px - x1 - vx * t, py - y1 - vy * t);
}
// is this tile on a town street, a square, or a road between settlements?
const laneCache = new WeakMap();
function lanesNow(s) {
  let c = laneCache.get(s);
  if (c) return c;
  c = [];
  c.owners = new Set();
  c.grid = new Uint8Array(W * H); // tiles a lane runs over
  for (const st of s.settlements) for (const l of st.lanes || []) {
    const seg = [l.x1, l.y1, l.x2, l.y2];
    c.push(seg);
    c.owners.add(l.b);
    for (let y = Math.floor(Math.min(l.y1, l.y2)) - 1; y <= Math.max(l.y1, l.y2) + 1; y++)
      for (let x = Math.floor(Math.min(l.x1, l.x2)) - 1; x <= Math.max(l.x1, l.x2) + 1; x++)
        if (inMap(x, y) && segDist(x + 0.5, y + 0.5, seg) < 0.55) c.grid[idx(x, y)] = 1;
  }
  laneCache.set(s, c);
  return c;
}
function onRoad(s, x, y) {
  const L = layoutNow(s), cx = x + 0.5, cy = y + 0.5;
  if (inMap(x, y) && roadGrid(s, L)[idx(x, y)]) return true;
  if (inMap(x, y) && lanesNow(s).grid[idx(x, y)]) return true;
  for (const { st, pl } of L.plans) {
    if (Math.abs(cx - st.x) > pl.R + 3 || Math.abs(cy - st.y) > pl.R + 3) continue;
    if (onStreet(st, pl, x, y)) return true;
  }
  return false;
}

function countSettlements(s) {
  for (const st of s.settlements) {
    st.pop = 0;
    st.homeless = 0;
    st.homes = 0;
  }
  for (const b of s.buildings) if (b.built && (!b.type || b.type === 'hut') && s.settlements[b.settle - 1]) s.settlements[b.settle - 1].homes++;
  for (const p of s.people) {
    const st = stOf(s, p);
    st.pop++;
    if (!p.home && ageYears(s, p) >= 16) st.homeless++;
  }
  const RANK = { camp: 0, village: 1, town: 2, city: 3 };
  for (const st of s.settlements) {
    st.peak = Math.max(st.peak, st.pop);
    if (!st.pop) continue;
    const after = tierOf(s, st);
    if (st.tierName && RANK[after] > RANK[st.tierName]) {
      const how = after === 'town' ? ' Streets are laid out from a central square.' : after === 'city' ? ' Its streets spread wide' : '';
      log(s, `${st.name} has grown into a ${after}.${how}${after === 'city' ? (clanOfSt(s, st).techs.masonry ? ' and stone walls rise around it.' : '.') : ''}`, 'build');
    }
    if (!st.tierName || RANK[after] > RANK[st.tierName]) st.tierName = after;
  }
}

// How big a settlement gets before some families leave to found a new one. Grows with knowledge.
function splitAt(s, st) {
  const kx = clanOfSt(s, st);
  const base = 14 + fxOf(kx).split;
  // the first settlement, and the founding settlement of each tribe group, hold more people before splitting
  const capital = s.settlements.length < 3 ? 1 : st.id === 1 ? 2.2 : s.settlements.find((o) => o.clan === st.clan) === st ? 1.5 : 1;
  // towns and cities hold far more people before families leave
  const era = clanEra(kx);
  const city = era >= 5 ? 4.5 : era >= 4 ? 4 : era >= 3 ? 2.6 : 1;
  return Math.round(base * capital * city);
}

// The most living places in a world. At forty, the land stopped filling after about eighty years with half of
// it still empty and a third of the villages overcrowded.
const MAX_PLACES = +(process.env.MAX_PLACES || 50);
const TOWN_SETTLE_BELOW = +(process.env.TOWN_SETTLE_BELOW || 36);
function splitSettlements(s) {
  // only so many living places (ruins do not count: deserted or sacked land can be settled again)
  let liveN = s.settlements.reduce((n, t) => n + (t.pop ? 1 : 0), 0);
  for (const st of [...s.settlements]) {
    if (st.nomad) continue;
    // a place splits when it outgrows itself, or when its land can't feed everyone
    // villages split when their land can't feed everyone; towns and cities live on grain from the villages
    const landless = st.pop >= 10 && st.cap && crowdOf(s, st) > 1 && st.tierName !== 'town' && st.tierName !== 'city';
    // a town or city does not split by size: it grows, and its children go out to work, not to clear new land
    // but when villages have died and their land lies empty, a town sends families out to clear it again
    const town = st.tierName === 'town' || st.tierName === 'city';
    const resettle = town && liveN < TOWN_SETTLE_BELOW && st.pop >= 40;
    if (((st.pop < splitAt(s, st) || town) && !landless && !resettle) || liveN >= MAX_PLACES) continue;
    if (rnd(s) > 0.25) continue;
    // leaders: a young couple; they take their children and maybe a second couple
    const couples = s.people.filter((p) => p.settle === st.id && p.sex === 'f' && p.partner && ageYears(s, p) >= 18 && ageYears(s, p) <= 34);
    if (!couples.length) continue;
    const lead = pick(s, couples);
    const group = new Set();
    const addFam = (w) => {
      const m = byId(s, w.partner);
      for (const q of [w, m, ...s.people.filter((c) => (c.mother === w.id) && ageYears(s, c) < 16)]) if (q) group.add(q);
    };
    addFam(lead);
    if (couples.length > 3 && rnd(s) < 0.6) addFam(pick(s, couples.filter((c) => c !== lead)));
    // scouts look over the land in reach and the group goes to the most valuable place they found,
    // a little less keen on places far from home
    const kx = clanOfSt(s, st);
    let best = null;
    for (let k = 0; k < 70; k++) {
      const a = rnd(s) * Math.PI * 2, r = 16 + rnd(s) * (32 + fxOf(kx).reach);
      const x = Math.floor(st.x + Math.cos(a) * r), y = Math.floor(st.y + Math.sin(a) * r);
      if (s.settlements.some((o) => Math.hypot(o.x - x, o.y - y) < 16)) continue;
      if (!canBoat(kx) && (!inMap(x, y) || regions(s)[idx(x, y)] !== regionAt(s, st.x, st.y))) continue;
      if (!kx.techs.sailing && isleAt(s, x, y) && !isleAt(s, st.x, st.y)) continue; // the islands lie over open sea
      if (inMap(x, y) && landOwner(s)[idx(x, y)]) continue; // new places go on unclaimed land // no boats: only land they can walk to
      if (!knows(s, kx, x, y)) continue; // nobody sets out for land they have never seen or heard of
      const v = landValue(s, x, y, kx.techs);
      if (v <= 0) continue;
      // land near other settlements is shared, so worth less
      const crowd = s.settlements.filter((o) => o.pop && Math.hypot(o.x - x, o.y - y) < 26).length;
      const sc = v * (1 - 0.12 * crowd) - r * 0.08;
      if (!best || sc > best.sc) best = { x, y, sc };
    }
    // the places their scouts came home and told of, even a long way off
    kx.sites = (kx.sites || []).filter((q) => s.tick - q.at < YEAR * SITE_KEEP && !landOwner(s)[idx(q.x, q.y)] && !s.settlements.some((o) => o.pop && Math.hypot(o.x - q.x, o.y - q.y) < 16));
    for (const q of kx.sites) {
      const r = Math.hypot(q.x - st.x, q.y - st.y), v = landValue(s, q.x, q.y, kx.techs);
      if (r > SITE_FAR || v <= 0 || (!canBoat(kx) && regions(s)[idx(q.x, q.y)] !== regionAt(s, st.x, st.y))) continue;
      const sc = v * 1.1 - r * 0.08 - Math.max(0, r - 40) * 0.15; // somebody has stood there and can lead the way
      if (!best || sc > best.sc) best = { x: q.x, y: q.y, sc, site: q, r };
    }
    if (!best) continue;
    // far from home a couple alone would not last: more families go together
    if (best.r > 48) for (const w of couples) {
      if (group.size >= 12) break;
      if (!group.has(w) && !w.unfree && hash(w.id, s.tick, 4731) < 0.5) addFam(w);
    }
    if (best.site) kx.sites = kx.sites.filter((q) => q !== best.site);
    // settlers stay one people with those they left unless they go well beyond the group's other
    // places or across water; now and then a group leaves in anger and goes its own way
    const own = s.settlements.filter((o) => o.clan === st.clan && o.pop && !o.nomad);
    const nearest = Math.min(...own.map((o) => Math.hypot(o.x - best.x, o.y - best.y)));
    const overWater = !own.some((o) => regionAt(s, o.x, o.y) === regionAt(s, best.x, best.y));
    const clan = nearest > Math.max(45, ruleReach(s.clans[st.clan - 1]) - 20) + (best.site ? 25 : 0) || overWater || rnd(s) < 0.03 ? newClan(s, st.clan) : s.clans[st.clan - 1];
    if (s.tiles[idx(best.x, best.y)] !== T.GRASS) setTile(s, idx(best.x, best.y), T.GRASS, 0);
    const nu = foundSettlement(s, best.x, best.y, clan.id, st.id);
    liveN++;
    const take = Math.min(st.food * 0.3, group.size * 12);
    st.food -= take;
    nu.food = take;
    const wood = Math.min(st.wood * 0.3, 8);
    st.wood -= wood;
    nu.wood = wood;
    if (st.beasts) {
      // and a few of the beasts, driven along behind them
      nu.beasts = {};
      for (const k of BEAST_KINDS) {
        const n = Math.min((st.beasts[k] || 0) * 0.4, Math.max(2, ((st.beasts[k] || 0) * group.size) / Math.max(1, st.pop)));
        nu.beasts[k] = n >= 1 ? +n.toFixed(2) : 0;
        st.beasts[k] = (st.beasts[k] || 0) - nu.beasts[k];
      }
      countHerd(st);
      countHerd(nu);
    }
    for (const q of group) {
      q.settle = nu.id;
      q.home = null;
      if (q.task && q.task.type === 'hunt' && q.task.deer) q.task.deer.hunted = false;
      q.task = null;
    }
    countSettlements(s);
    const names = [...group].filter((q) => ageYears(s, q) >= 16).slice(0, 4).map((q) => q.name).join(' and ');
    const told = best.site ? ` They went to the land ${landWord(s, best.x, best.y)} that ${best.site.by} had found.` : '';
    if (best.site) nu.scouted = best.site.by;
    log(s, (clan.id !== st.clan
      ? `${names} left ${st.name} with ${group.size} people and founded ${nu.name}, beginning the ${clan.name}.`
      : `${names} led ${group.size} people from ${st.name} to found ${nu.name}.`) + told, 'found');
  }
}

// a place that lost many in a year (famine, plague, war) fills up again: more weddings, more babies
// ---- hands after a mass death ----
// When plague, famine or war carried off a large share of a place, the land and the work were still
// there and the hands were not. Those left alive could ask for more, and got it: wages rose and rents
// fell for a generation. Bondsmen and slaves ran off to wherever work was paid, or were freed by
// masters who could not keep them otherwise. Lords put the fields nobody would plough down to
// grass and sheep, which need few hands; and the smallest hamlets were simply left, their last
// people moving in with kin nearby.
const FEW_HANDS = 0.15, HANDS_YEARS = 20;
function fewHands(s, t, share) {
  const was = t.fewHands && t.fewHands.until > s.tick ? handsShare(s, t) : 0;
  t.fewHands = { at: s.tick, until: s.tick + YEAR * HANDS_YEARS, k: Math.min(0.6, Math.max(share, was)) };
  const c = clanOfSt(s, t);
  // a hamlet with too few left to carry on is deserted
  const kin = s.settlements.filter((o) => o !== t && o.pop >= 15 && o.clan === t.clan && !o.nomad && Math.hypot(o.x - t.x, o.y - t.y) < 50).sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y))[0];
  if (t.pop <= 8 && kin && seatOf(s, c) !== t && !t.nomad) {
    let n = 0;
    for (const p of s.people) if (p.settle === t.id) {
      p.settle = kin.id;
      p.home = null;
      p.task = null;
      p.path = null;
      n++;
    }
    t.deserted = s.tick;
    log(s, `${t.name} is deserted. Its last ${n} ${n === 1 ? 'soul' : 'people'} went to live with kin in ${kin.name}; the houses will fall in and the fields go back to grass.`, 'move');
    histMark(s, 'found', `${t.name} was deserted`);
    return;
  }
  if (share >= 0.2 && !t.handsTold) {
    t.handsTold = s.tick;
    log(s, `So many have died in ${t.name} that there are not hands enough to work the fields. Those left alive ask more for their work, and get it.`, 'work');
  }
}
// how short of hands a place still is: the shortage eases as the children grow up
function handsShare(s, t) {
  const f = t.fewHands;
  if (!f || f.until <= s.tick) return 0;
  return f.k * (1 - (s.tick - f.at) / (f.until - f.at));
}
// what work pays in a place short of hands, against ordinary times
const handsPay = (s, t) => (t && t.fewHands ? 1 + Math.min(1, handsShare(s, t) * 2.5) : 1);
function handsYear(s, t) {
  const k = handsShare(s, t);
  if (k <= 0.03) return;
  const c = clanOfSt(s, t);
  // the bound and the unfree slip away to the towns, or are let go
  const towns = s.settlements.filter((o) => o !== t && o.pop >= 25 && !o.nomad && (o.tierName === 'town' || o.tierName === 'city' || handsShare(s, o) > 0.05) && Math.hypot(o.x - t.x, o.y - t.y) < 70);
  let ran = 0, freed = 0;
  for (const p of s.people) {
    if (p.settle !== t.id || !(p.bond || p.unfree) || ageYears(s, p) < 14) continue;
    if (towns.length && rnd(s) < k * 0.8) {
      const to = pick(s, towns);
      delete p.bond;
      delete p.unfree;
      p.settle = to.id;
      p.home = null;
      p.task = null;
      p.path = null;
      ran++;
    } else if (rnd(s) < k * 0.6) {
      delete p.bond;
      delete p.unfree;
      freed++;
    }
  }
  if (ran || freed) log(s, `With hands so short in ${t.name}, ${ran ? `${ran} of the bound and unfree ran off to the towns, where nobody asked where a worker came from` : ''}${ran && freed ? ', and ' : ''}${freed ? `${freed} ${freed === 1 ? 'was' : 'were'} freed by masters who could not keep them otherwise` : ''}.`, 'work');
  // fields nobody will plough are put down to grass for sheep, which need one shepherd for many acres
  if (c.techs.husbandry && !t.steppe) {
    const own = landOwner(s);
    let n = 0;
    const want = Math.round((t.fields || 0) * k * 0.5);
    for (let i = 0; i < W * H && n < want; i++) if (s.tiles[i] === T.FIELD && own[i] === t.id && !(s.res[i] >= 1)) {
      setTile(s, i, T.GRASS, 0);
      n++;
    }
    if (n) {
      t.sheepRun = Math.min(40, (t.sheepRun || 0) + n * 2);
      const lord = holderOf(s, t);
      if (!t.sheepTold) {
        t.sheepTold = s.tick;
        log(s, `${lord ? `Lord ${lord.name}` : `The people of ${t.name}`} put ${n} field${n === 1 ? '' : 's'} that nobody was left to plough down to grass, and ran sheep on ${n === 1 ? 'it' : 'them'} instead.`, 'farm');
      }
    }
  } else if (t.sheepRun) t.sheepRun = Math.max(0, t.sheepRun - 2);
}
const reboundAt = (s, p) => { const t = p.settle && s.settlements[p.settle - 1]; return !!(t && t.rebound > s.tick); };
const REBOUND_BIRTH = 1.35, REBOUND_LOSS = 0.06;
function lossYear(s) {
  for (const t of s.settlements) {
    if (t.pop && t.popYear && (t.deadYear || 0) >= Math.max(3, t.popYear * REBOUND_LOSS)) {
      t.rebound = s.tick + YEAR * 2;
      if ((t.deadYear || 0) >= t.popYear * 0.12) log(s, `${t.name} lost ${t.deadYear} of its ${t.popYear} people this year. The survivors marry young, and the empty houses fill with children.`, 'birth');
      if (t.popYear >= 12 && t.deadYear >= t.popYear * FEW_HANDS) fewHands(s, t, t.deadYear / t.popYear);
    }
    if (t.pop && t.fewHands && t.fewHands.until > s.tick) handsYear(s, t);
    t.deadYear = 0;
    t.popYear = t.pop;
  }
}
// Someone leaves a marriage for good (death, leaving the land, slavery). Their spouse is free to
// marry again; a man's second wife is free too, and if his first wife is the one gone, the second
// becomes his only wife.
function unwed(s, p, mourn) {
  if (p.cowife) {
    const w = byId(s, p.cowife);
    p.cowife = null;
    if (w && w.partner === p.id) {
      w.partner = null;
      if (mourn) w.mourning = s.tick + YEAR;
    }
  }
  const q = p.partner && byId(s, p.partner);
  if (!q) return;
  if (q.partner === p.id) {
    q.partner = null;
    const w = q.cowife && byId(s, q.cowife);
    q.cowife = null;
    if (w && w.partner === q.id) q.partner = w.id;
    else if (mourn) q.mourning = s.tick + YEAR;
  } else if (q.cowife === p.id) q.cowife = null;
}
function die(s, p, cause, quiet) {
  const a = Math.floor(ageYears(s, p));
  const home = p.settle && s.settlements[p.settle - 1];
  if (home && !/old age/.test(cause)) home.deadYear = (home.deadYear || 0) + 1;
  s.people.splice(s.people.indexOf(p), 1);
  peopleIndex.delete(s.people);
  // the spirit's history counts its own people; strangers' deaths are theirs
  const own = !s.peopled || isMine(kp(s, p));
  if (own) {
    s.died++;
    histCount(s, 'died');
  }
  if (/raid|defending|siege|storming|battle/.test(cause)) own && histCount(s, 'war');
  else if (cause === 'hunger' || /cold|famine/.test(cause)) {
    if (own) histCount(s, 'hunger');
    const home = s.settlements[p.settle - 1];
    if (home && !/cold/.test(cause)) home.starvedAt = s.tick;
  }
  else if (SICK_NAMES.has(cause) && own) histCount(s, 'sick');
  // before writing, what the old knew dies with them
  const c = kp(s, p);
  const r = c.research && BY_ID[c.research.id];
  // with writing, only what was never written down: by them, or by the readers around them
  const unwritten = !c.techs.writing ? 1 : p.reads ? 0 : 0.5 * (1 - Math.min(1, (c.readShare || 0) / 0.15));
  if (r && unwritten > 0 && p.lore > 0 && a >= 40 && !gifted(s, c, 'wisdom', 'elders')) {
    const lost = Math.min(c.research.progress * (c.techs.storytelling ? 0.05 : 0.1), p.lore * 0.3) * unwritten;
    c.research.progress -= lost;
    if (lost > r.cost * 0.02) log(s, `Part of what the ${c.name} were learning about ${r.name} was lost with ${p.name}.`, 'death');
  }
  c.deathsToday = (c.deathsToday || 0) + 1;
  const woe = woeOfDeath(cause);
  if (woe) (c.woes = c.woes || {})[woe] = (c.woes[woe] || 0) + 1;
  tallyDeath(s, c, p, ageYears(s, p));
  Culture.grief(s, c, p, cause, SICK_NAMES.has(cause));
  const reigned = c.ruler === p.id && c.techs.chiefdom && !c.regent ? (s.tick - (c.rulerSince || s.tick)) / YEAR : 0;
  if (reigned >= 15 && (c.rulerTrait === 'just' || c.rulerTrait === 'wise')) Culture.recall(s, c, 'ruler', { who: p.name, n: Math.round(reigned) });
  if (p.nursingUntil > s.tick) p.nursingUntil = 0;
  const mum = a < 3 && byId(s, p.mother);
  if (mum && mum.nursingUntil > s.tick) mum.nursingUntil = 0; // a mother who loses her baby soon conceives again
  // a chief who kept the old gods is laid under a great mound, and part of what he owned goes into the earth
  // with him (until a preached faith comes, with its churchyards)
  if (c.ruler === p.id && c.techs.chiefdom && faithOfClan(s, c).old && home && home.pop && !home.nomad && !home.steppe) chiefMound(s, p, c, home);
  if (p.prophet) {
    // a prophet's grave becomes a holy place of the faith
    const f = faithById(s, p.prophet);
    if (f && !f.tomb && home && home.pop && !home.nomad) {
      f.tomb = true;
      prophetTomb(s, f, home, p.name);
    }
  }
  maybeLegend(s, p, c, a, home);
  if (c.ruler === p.id) c.fell = deathText(cause).replace(/^[A-Z]/, (m) => m.toLowerCase());
  lifeDeath(s, p, cause, a);
  // the house passes to the partner, or else the eldest child living in it
  for (const b of s.buildings) {
    if (b.owner !== p.id) continue;
    const heir = s.people.filter((q) => q.home === b.id && q !== p && (q.id === p.partner || q.mother === p.id || q.father === p.id)).sort((x, y) => (x.id === p.partner ? -1 : y.id === p.partner ? 1 : x.born - y.born))[0];
    b.owner = heir ? heir.id : null;
  }
  inheritLand(s, p);
  // what they owned passes to their partner or children
  if (p.wealth > 0) {
    const heirs = s.people.filter((q) => q.id !== p.id && (q.id === p.partner || q.mother === p.id || q.father === p.id));
    for (const q of heirs) q.wealth = (q.wealth || 0) + p.wealth / heirs.length;
    const home = s.settlements[p.settle - 1];
    if (!heirs.length && home) home.chest = (home.chest || 0) + p.wealth; // no heirs: it goes to the town chest
  }
  unwed(s, p, true); // a year of mourning before the widow or widower marries again
  if (!quiet) log(s, /^was /.test(cause) ? `${p.name} ${cause}, aged ${a}.` : `${p.name} ${/^drowned/.test(cause) ? cause : /^(storming|defending|fighting)/.test(cause) ? `died ${cause}` : `died of ${cause}`} at ${a}.`, 'death');
  if (!s.people.length) log(s, 'The tribe is gone. The land is quiet again.', 'death');
  else {
    const st = stOf(s, p);
    if (!s.people.some((q) => q.settle === st.id)) log(s, `${st.name} has been abandoned.`, 'death');
  }
}

function birth(s, mother) {
  mother.pregnantUntil = -1;
  const father = byId(s, mother.partner);
  const kx = kp(s, mother);
  mother.nursingUntil = s.tick + Math.floor(YEAR * nursingYears(kx));
  const twins = rnd(s) < 0.015 ? 2 : 1;
  for (let k = 0; k < twins; k++) {
    const sex = rnd(s) < 0.5 ? 'f' : 'm';
    const c = addPerson(s, sex, s.tick, mother, father);
    c.hunger = 70;
    c.folk = childFolk(s, c, mother, father);
    mother.children++;
    if (father) father.children++;
    if (!s.peopled || isMine(kx)) {
      s.born++;
      histCount(s, 'born');
    }
    s.generation = Math.max(s.generation, c.gen);
    log(s, `${c.name} was born to ${mother.name}${father ? ` and ${father.name}` : ''}.`, 'birth');
    lifeBirth(s, c, mother, father, twins > 1);
    tallyBirth(s, kx);
  }
  if (rnd(s) < birthRisk(kx, s.people.some((p) => p.job === 'healer' && p.settle === mother.settle)) * (gifted(s, kx, 'health', 'mothers') ? 0.3 : 1)) die(s, mother, 'childbirth');
}
// someone of another people, unmarried and young, from a place of at least eight within a long walk
function joinFrom(s, st, sex) {
  let best = null, bd = 100;
  const toFarm = !!clanOfSt(s, st).techs.farming;
  for (const p of s.people) {
    if (p.sex !== sex || p.partner || p.outlaw || p.unfree || p.settle === st.id) continue;
    if (p.came && s.tick - p.came.at < CAME_STAY) continue; // newly come: they stay and wed where they came to
    const a = ageYears(s, p);
    if (a < 16 || a > 35) continue;
    const t = s.settlements[p.settle - 1];
    if (!t || t.clan === st.clan || t.pop < 8) continue;
    const c = s.clans[t.clan - 1];
    if (c.techs.farming && !toFarm) continue; // a farmer's son or daughter does not go off to live as a hunter
    if (c.ruler === p.id || (c.nobles || []).includes(p.id)) continue;
    const d = Math.hypot(t.x - st.x, t.y - st.y);
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
}
// a living grandmother of working age in the same place
function granny(s, p) {
  for (const id of [p.mother, p.father]) {
    const par = id && byId(s, id), g = par && byId(s, par.mother);
    if (g && g.settle === p.settle && ageYears(s, g) < 70) return true;
  }
  return false;
}
// a clan's record of births and deaths over roughly the last twenty years, for the People screen
function demoOf(c) {
  return (c.demo = c.demo || { born: 0, infant: 0, child: 0, died: 0, ageSum: 0, mothers: 0, kids: 0 });
}
function tallyBirth(s, c) {
  demoOf(c).born++;
}
function tallyDeath(s, c, p, a) {
  const d = demoOf(c);
  d.died++;
  d.ageSum += a;
  if (a < 1) d.infant++;
  if (a < 15) d.child++;
  if (p.sex === 'f' && a >= 45) {
    d.mothers++;
    d.kids += p.children || 0;
  }
}
function demoDay(s) {
  // older records fade, so the numbers follow how things are now (about twenty years)
  for (const c of s.clans) {
    const d = demoOf(c);
    for (const k of Object.keys(d)) d[k] *= 0.9875;
  }
}

// What a tribe group feels it lacks right now. Shapes what it tries to learn next.
function needs(s, c) {
  const sts = s.settlements.filter((t) => t.clan === c.id && t.pop);
  const pop = Math.max(1, sts.reduce((n, t) => n + t.pop, 0));
  const food = sts.reduce((n, t) => n + t.food, 0) / (pop * 5);
  const homeless = sts.reduce((n, t) => n + t.homeless, 0) / pop;
  const adults = s.people.filter((p) => p.settle && clanOfSt(s, stOf(s, p)) === c && ageYears(s, p) >= 16).length;
  return {
    food: food < 2 ? 3 : food < 5 ? 1.6 : 0.8,
    home: c.techs.shelter ? 0.6 + 3 * homeless : 1 + 0.4 * adults,
    health: (c.techs.fire ? 1 : 4) + Math.min(2, (c.deathAvg * 10) / pop),
    mind: 1,
    craft: 1,
    spirit: 0.7,
  };
}

// ---- ways of life ----
// What a people's own land is like, within a day's walk of its places: how good the soil of its open
// ground is, and how much of it is forest, grassland and water. Worked out about once a year.
const landCache = new WeakMap();
function landOfClan(s, c) {
  const got = landCache.get(c);
  if (got && got.at > s.tick - YEAR) return got;
  const soil = soilOf(s);
  let open = 0, soilSum = 0, tree = 0, grass = 0, water = 0, n = 0;
  const seen = new Set();
  for (const st of s.settlements) {
    if (st.clan !== c.id || !st.pop) continue;
    for (let dy = -12; dy <= 12; dy += 2) for (let dx = -12; dx <= 12; dx += 2) {
      const x = Math.floor(st.x) + dx, y = Math.floor(st.y) + dy;
      if (!inMap(x, y) || dx * dx + dy * dy > 144) continue;
      const i = idx(x, y);
      if (seen.has(i)) continue;
      seen.add(i);
      n++;
      const t = s.tiles[i];
      if (t === T.WATER || t === T.FERRY || t === T.FORD || t === T.BRIDGE) water++;
      else if (t === T.TREE) tree++;
      else {
        open++;
        soilSum += soil[i];
        if (t === T.GRASS) grass++;
      }
    }
  }
  const land = { at: s.tick, n, soil: open ? soilSum / open : 0, tree: n ? tree / n : 0, grass: n ? grass / n : 0, water: n ? water / n : 0 };
  landCache.set(c, land);
  return land;
}
// How well a way of life suits a people's land, 0.15 to 1. Where the soil is thin or the forest
// thick, sowing grain is back-breaking work for a poor return, and hunters, fishers and gatherers
// kept to their old ways for thousands of years beside farming neighbours. Herds need open grass;
// boats need water. Everything else suits any land.
const FIT_MIN = 0.15;
function wayFit(s, c, t) {
  if (!WAY_TECHS.has(t.id)) return 1;
  const L = landOfClan(s, c);
  if (!L.n) return 1;
  let f = 1;
  if (t.id === 'seeds' || t.id === 'farming') {
    f = Math.min(1, Math.max(0, (L.soil - 0.25) / 0.3)) * (L.tree > 0.5 ? 1 - (L.tree - 0.5) * 1.4 : 1);
    // nobody breaks their back in the fields while the woods and waters still feed everyone: people
    // took to farming as their numbers pressed on the land (or where wild grain grew thick about them)
    if (t.id === 'farming') f *= nearGrain(s, c) ? Math.max(0.8, pressOf(s, c)) : pressOf(s, c);
    // a shore rich in fish and shellfish fed fishing peoples so well that they farmed late
    if (L.water > 0.2 && c.techs.fishing) f *= 0.7;
  } else if (t.id === 'plough') f = (c.beasts && c.beasts.cow) || (c.research && c.research.id === 'plough') ? 1 : 0; // no one yokes an ox who has no cattle
  else if (t.id === 'husbandry') f = Math.min(1, (L.grass + L.soil * 0.2) / 0.35);
  else if (t.id === 'canoes' || t.id === 'sailing') f = Math.min(1, L.water / 0.06);
  return Math.max(FIT_MIN, Math.min(1, f));
}
// how hard a people's numbers press on what its land gives: little need to change while there is plenty
function pressOf(s, c) {
  let k = 0;
  for (const st of s.settlements) if (st.clan === c.id && st.pop && !st.nomad) k = Math.max(k, crowdOf(s, st));
  return k < 0.4 ? 0.6 : k < 0.8 ? 0.6 + (k - 0.4) : 1;
}
// smiths kept the secrets of the furnace in their families; neighbours learned them from smiths who
// came to live among them, or were taken captive, not from seeing the finished blades
const CRAFT_SECRETS = new Set(['kiln', 'copper', 'bronze', 'bronzetools', 'iron', 'irontools']);
const WAY_TECHS = new Set(['seeds', 'farming', 'husbandry', 'plough', 'canoes', 'sailing']);
function chooseResearch(s, c) {
  let open = available(c.techs);
  if (!open.length) return null;
  const w = needs(s, c);
  const min = Math.min(...open.map((t) => costOf(s, c, t)));
  open = open.filter((t) => costOf(s, c, t) <= min * 4); // a small tribe does not chase ideas far beyond its reach
  // ideas people already had make a technology more tempting
  // something another group already knows will likely reach them anyway: better to work on something new
  const others = livingClans(s).filter((o) => o !== c);
  const scored = open.map((t) => ({
    t,
    w: Math.pow(w[t.need], 2) * Math.pow(min / costOf(s, c, t), 2) * Math.pow(wayFit(s, c, t), 2) * (1 + (4 * (c.insight[t.id] || 0)) / costOf(s, c, t)) * (others.some((o) => o.techs[t.id]) ? 0.3 : 1),
  }));
  const total = scored.reduce((n, o) => n + o.w, 0);
  let r = rnd(s) * total;
  for (const o of scored) {
    r -= o.w;
    if (r <= 0) return o.t;
  }
  return scored[scored.length - 1].t;
}

function startResearch(c, t, extra = 0) {
  c.research = { id: t.id, progress: (c.insight[t.id] || 0) + extra };
  delete c.insight[t.id];
}

function learn(s, c, t, how) {
  c.techs = { ...c.techs, [t.id]: true };
  fxCache.delete(c);
  openCache.delete(c);
  delete c.insight[t.id];
  const solo = s.clans.filter((x) => s.settlements.some((st) => st.clan === x.id && st.pop)).length < 2;
  const who = solo ? 'The tribe' : `The ${c.name}`;
  if (how) log(s, how, 'tech');
  else log(s, `${who} discovered ${t.name}. ${t.desc}`, 'tech');
  if (!how && !TECHS.some((x) => x.era === t.era && !c.techs[x.id])) log(s, `${who} ${solo ? 'knows' : 'know'} every secret of the ${ERAS[t.era]} age.`, 'tech');
}

function clanResearch(s, c) {
  // enough ideas about something nobody was studying: it is discovered by accident
  for (const t of openOf(c)) {
    if ((c.insight[t.id] || 0) >= costOf(s, c, t)) {
      learn(s, c, t, `Without meaning to, the ${c.name} stumbled on ${t.name}. ${t.desc}`);
      break;
    }
  }
  if (c.research && c.techs[c.research.id]) {
    // what they were studying arrived another way: keep the effort for the next thing
    const extra = c.research.progress;
    c.research = null;
    const next = chooseResearch(s, c);
    if (next) startResearch(c, next, extra);
  }
  if (!c.research) {
    const t = chooseResearch(s, c);
    if (!t) return;
    startResearch(c, t);
  }
  const t = BY_ID[c.research.id];
  const cost = costOf(s, c, t);
  if (c.research.progress < cost) return;
  const extra = c.research.progress - cost;
  c.research = null;
  learn(s, c, t);
  const next = chooseResearch(s, c);
  if (next) startResearch(c, next, extra);
}

const livingClans = (s) => s.clans.filter((c) => s.settlements.some((st) => st.clan === c.id && st.pop));
function checkTech(s) {
  for (const c of livingClans(s)) clanResearch(s, c);
}

// Tribe groups that live near each other, or trade, pick up each other's discoveries.
// ways of living a neighbour can copy by watching (sown fields, tame herds), and how fast
const SEEN_WAYS = ['seeds', 'farming', 'husbandry'], SEEN_RATE = 0.05;
const HATE_T = 0.6, SECRET_SPREAD = 0.2;
function t0(id) {
  return id === 'husbandry' ? 'tame herds' : id === 'farming' ? 'sown fields' : 'gathered seed';
}
// the lonely one who sent for a newcomer weds them soon after they come
function wedNewcomer(s, q, lonely) {
  const mate = lonely.find((o) => o.sex !== q.sex && !o.partner && !kin(s, o, q) && Math.abs(ageYears(s, o) - ageYears(s, q)) < 12 && ageYears(s, o) >= (o.sex === 'f' ? 16 : 18) && ageYears(s, q) >= (q.sex === 'f' ? 16 : 18));
  if (!mate) return;
  mate.partner = q.id;
  q.partner = mate.id;
  const owned = s.buildings.find((b) => b.built && b.owner === mate.id);
  q.home = mate.home = owned ? owned.id : null;
}
// Open doors: one newcomer in three brings a brother or sister (a real one, unwed and living where they
// came from; one from beyond the hills brings theirs along). Skilled strangers: they know a trade well.
function withKin(s, st, q, from) {
  const c = clanOfSt(s, st);
  if (gifted(s, c, 'wanderers', 'craft')) q.came.skill = 60;
  if (!gifted(s, c, 'wanderers', 'kin') || rnd(s) >= 1 / 3) return;
  let k;
  if (from) {
    k = s.people.find((o) => o !== q && o.settle === from.id && !o.partner && !o.unfree && !o.outlaw && s.clans[from.clan - 1].ruler !== o.id && ageYears(s, o) < 35 && ((q.mother && o.mother === q.mother) || (q.father && o.father === q.father)) && (ageYears(s, o) >= 12 || !byId(s, o.mother)));
    if (!k) return;
    cancel(k);
    k.carry = null;
    k.settle = st.id;
    k.home = null;
    k.job = null;
  } else {
    k = addPerson(s, rnd(s) < 0.5 ? 'f' : 'm', s.tick - Math.round((12 + rnd(s) * 14) * YEAR), null, null, st.id);
    k.x = q.x;
    k.y = q.y;
    k.gen = 1;
  }
  k.came = { from: from ? from.clan : 0, at: s.tick };
  s.joined = (s.joined || 0) + 1;
  didBless(s, 'wanderers');
  log(s, `${q.name} did not come alone: ${k.name}, ${hisHer(q)} ${k.sex === 'f' ? 'sister' : 'brother'}, came to ${st.name} too.`, 'join');
}
// what a newcomer from another people teaches the people they marry into: most often a way they can see used
function teachBy(s, q, from, to) {
  const can = openOf(to).filter((t) => from.techs[t.id]);
  if (!can.length || rnd(s) > MARRY_TEACH * (gifted(s, to, 'wanderers', 'craft') ? 2 : 1)) return;
  const t = can.find((x) => SEEN_WAYS.includes(x.id)) || pick(s, can);
  learn(s, to, t, `${q.name}, who came from the ${from.name}, taught the ${to.name} ${t.name}.`);
}
const MARRY_TEACH = 0.3, CAME_STAY = YEAR * 3;
// A band too small to live on its own (a few hunters and their families) breaks up, and its families
// go to live among the nearest people who will take them, bringing what they know.
function fuseBands(s) {
  if (!s.peopled) return;
  for (const c of livingClans(s)) {
    if (isMine(c) || s.tick - (c.founded || 0) < DAY * 3) continue;
    if (c.parent && livingClans(s).includes(s.clans[c.parent - 1])) continue; // a daughter people goes home instead
    const mine = s.settlements.filter((t) => t.clan === c.id && t.pop);
    const pop = mine.reduce((n, t) => n + t.pop, 0);
    if (pop >= FUSE_POP || rnd(s) > 0.25) continue;
    const from = mine[0], region = regionAt(s, from.x, from.y);
    let to = null, bd = FUSE_R;
    for (const t of s.settlements) {
      if (!t.pop || t.clan === c.id || t.pop < 6) continue;
      const r = s.rel && s.rel[relKey(c, clanOfSt(s, t))];
      if (r && r.t >= 0.6) continue;
      if (!c.techs.canoes && regionAt(s, t.x, t.y) !== region) continue;
      const d = Math.hypot(t.x - from.x, t.y - from.y);
      if (d < bd) {
        bd = d;
        to = t;
      }
    }
    if (!to) continue;
    const host = clanOfSt(s, to);
    const ids = new Set(mine.map((t) => t.id));
    let n = 0;
    for (const q of s.people) {
      if (!ids.has(q.settle)) continue;
      cancel(q);
      q.settle = to.id;
      q.home = null;
      q.job = null;
      q.path = null;
      q.carry = null;
      q.came = { from: c.id, at: s.tick };
      n++;
    }
    c.ruler = null;
    for (let k = 0; k < 2; k++) {
      const can = openOf(host).filter((t) => c.techs[t.id]);
      if (!can.length) break;
      const t = can.find((x) => SEEN_WAYS.includes(x.id)) || pick(s, can);
      learn(s, host, t, `The newcomers from the ${c.name} taught the ${host.name} ${t.name}.`);
    }
    if (isMine(host)) s.joined = (s.joined || 0) + n;
    log(s, `The last ${n} of the ${c.name}, too few to live on their own, went to live among the ${host.name} at ${to.name}.`, 'join');
    histMark(s, 'move', `The last of the ${c.name} joined the ${host.name}`);
  }
}
const FUSE_POP = 7, FUSE_R = 90;
// Farming villages grew by drawing in the hunters around them: a family of a band that does not farm,
// living within reach of a village that eats well, now and then goes to settle and farm there,
// more often when their own band is hungry. (Old bones from the first farming lands carry both peoples.)
function settleAmongFarmers(s) {
  if (!s.peopled) return;
  const farms = s.settlements.filter((t) => t.pop >= 10 && !t.nomad && !t.steppe && clanOfSt(s, t).techs.farming && t.food / t.pop >= 5 && crowdOf(s, t) < 1);
  if (!farms.length) return;
  for (const from of s.settlements) {
    if (!from.pop || from.pop < 4 || from.steppe) continue;
    const kin = clanOfSt(s, from);
    if (kin.techs.farming) continue;
    const region = regionAt(s, from.x, from.y);
    let to = null, bd = ABSORB_R;
    for (const t of farms) {
      if (t.clan === from.clan) continue;
      const r = s.rel && s.rel[relKey(kin, clanOfSt(s, t))];
      if (r && r.t >= 0.6) continue;
      if (!kin.techs.canoes && regionAt(s, t.x, t.y) !== region) continue;
      const d = Math.hypot(t.x - from.x, t.y - from.y);
      if (d < bd) {
        bd = d;
        to = t;
      }
    }
    if (!to) continue;
    const hungry = from.food / from.pop < 4;
    if (rnd(s) > ABSORB_RATE * (1 - bd / ABSORB_R) * (hungry ? 2 : 1)) continue;
    const heads = s.people.filter((p) => p.settle === from.id && ageYears(s, p) >= 16 && ageYears(s, p) <= 40 && !p.unfree && !p.outlaw && kin.ruler !== p.id && !(p.came && s.tick - p.came.at < CAME_STAY));
    if (!heads.length) continue;
    const fam = familyOf(s, pick(s, heads)).filter((q) => q.settle === from.id && !q.unfree);
    for (const q of fam) {
      cancel(q);
      q.settle = to.id;
      q.home = null;
      q.job = null;
      q.path = null;
      q.carry = null;
      q.came = { from: from.clan, at: s.tick };
    }
    if (isMine(clanOfSt(s, to))) s.joined = (s.joined || 0) + fam.length;
    const host = clanOfSt(s, to);
    // word comes back along the kin ties: the band left behind learns to sow as well
    const farm = BY_ID.farming;
    if (rnd(s) < WORD_BACK && openOf(kin).includes(farm)) learn(s, kin, farm, `Word came back from the ${host.name} fields at ${to.name}, and the ${kin.name} began to sow grain of their own.`);
    log(s, fam.length > 1 ? `A family of the ${kin.name} (${fam.length}) left ${from.name}${hungry ? ' in a lean time' : ''} to settle and farm among the ${host.name} at ${to.name}.` : `${fam[0].name} of the ${kin.name} left ${from.name}${hungry ? ' in a lean time' : ''} to settle and farm among the ${host.name} at ${to.name}.`, 'join');
  }
}
const ABSORB_R = 45, ABSORB_RATE = 0.25, WORD_BACK = 0.25;
function spreadKnowledge(s) {
  const live = livingClans(s);
  if (s.grainLands) for (const c of live) {
    if (c.grainSeen || c.techs.farming || !nearGrain(s, c)) continue;
    c.grainSeen = true;
    const g = s.grainLands.find((q) => s.settlements.some((t) => t.clan === c.id && t.pop && Math.hypot(q.x - t.x, q.y - t.y) <= q.r + 14));
    const t = g && s.settlements.filter((t) => t.clan === c.id && t.pop).sort((p, q) => Math.hypot(p.x - g.x, p.y - g.y) - Math.hypot(q.x - g.x, q.y - g.y))[0];
    log(s, `The ${c.name} came upon wide stands of wild wheat and barley${t ? ` near ${t.name}` : ''}. They gather its grain, and in time they may learn to sow it.`, 'tech');
  }
  for (const a of live) {
    for (const b of live) {
      if (a === b) continue;
      let d = Infinity;
      for (const x of s.settlements) if (x.clan === a.id && x.pop) for (const y of s.settlements) if (y.clan === b.id && y.pop) d = Math.min(d, Math.hypot(x.x - y.x, x.y - y.y));
      const reach = 45 + (a.techs.barter && b.techs.barter ? 30 : 0) + (b.techs.roads ? 15 : 0) + (b.techs.sailing ? 15 : 0);
      if (d > reach) continue;
      const contact = (1 - d / reach) * (a.techs.barter && b.techs.barter ? 2 : 1) * (b.techs.writing ? 1.5 : 1);
      // b can learn something a knows, if b already knows what it builds on
      const can = openOf(b).filter((t) => a.techs[t.id]);
      if (!can.length) continue;
      // nobody takes up the ways of a people they hate
      const r = s.rel[relKey(a, b)];
      if (r && r.t >= HATE_T) continue;
      // fields and flocks are there for any neighbour to see: within a few generations of meeting, they
      // copy them, if their own land suits them
      const seen = s.peopled && can.find((t) => SEEN_WAYS.includes(t.id));
      if (seen) {
        const fit = wayFit(s, b, seen);
        if (rnd(s) < SEEN_RATE * contact * fit * fit) {
          learn(s, b, seen, `The ${b.name} saw the ${t0(seen.id)} of the ${a.name} and took up ${seen.name}.`);
          continue;
        }
        if (fit < 0.5 && seen.id === 'farming' && !b.wayTold) {
          b.wayTold = s.tick;
          const L = landOfClan(s, b);
          const why = L.soil < 0.4 ? 'the soil of their land is thin and stony' : L.tree > 0.5 ? 'their land is deep forest' : 'the woods and waters still feed them well';
          log(s, `The ${b.name} have seen the sown fields of the ${a.name}, but ${why}. They keep to the hunt, the fish and the gathering, as their mothers and fathers did.`, 'tech');
        }
      }
      if (rnd(s) > 0.004 * contact * (gifted(s, b, 'wisdom', 'ears') ? 2.5 : 1)) continue;
      const t = pick(s, can);
      if (CRAFT_SECRETS.has(t.id) && rnd(s) > SECRET_SPREAD) continue;
      if (WAY_TECHS.has(t.id) && rnd(s) > wayFit(s, b, t) ** 2) continue;
      learn(s, b, t, `The ${b.name} learned ${t.name} from the ${a.name}.`);
    }
  }
}

function cancel(p) {
  if (p.task && p.task.type === 'hunt' && p.task.deer) p.task.deer.hunted = false;
  p.task = null;
}

// Which tribe group's land each tile is (nearest living settlement), on a coarse grid, rebuilt as settlements change.
const ownerCache = new WeakMap();
// Whose land each tile is: the settlement it lies deepest inside (reach minus distance), the
// same borders the map draws. 0 is wild land.
const terrCache = new WeakMap();
function landOwner(s) {
  const tb = Math.floor(s.tick / 20), n = s.settlements.length;
  let c = terrCache.get(s);
  if (c && c.tb === tb && c.n === n) return c.own;
  const own = new Int16Array(W * H), depth = new Float32Array(W * H);
  for (const st of s.settlements) {
    if (!st.pop) continue;
    const r = terrRadius(st);
    for (let y = Math.max(0, Math.floor(st.y - r)); y <= Math.min(H - 1, Math.ceil(st.y + r)); y++)
      for (let x = Math.max(0, Math.floor(st.x - r)); x <= Math.min(W - 1, Math.ceil(st.x + r)); x++) {
        const ex = x + 0.5 - st.x, ey = y + 0.5 - st.y;
        if (ex * ex + ey * ey > r * r * 1.0001 + 1e-9) continue; // surely outside: skip the exact distance
        const dp = r - Math.hypot(ex, ey);
        const i = y * W + x;
        if (dp > 0 && (!own[i] || dp > depth[i])) {
          own[i] = st.id;
          depth[i] = dp;
        }
      }
  }
  terrCache.set(s, { tb, n, own });
  return own;
}
// what the current search is allowed to use: only one settlement's own land, or anything not held by another group
let landOf = 0, landClan = 0;

function ownerGrid(s) {
  const key = s.settlements.map((t) => (t.pop ? t.clan : 0)).join() + ':' + Math.floor(s.tick / DAY);
  let o = ownerCache.get(s);
  if (o && o.key === key) return o;
  const CELL = 10, gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL);
  const live = s.settlements.filter((t) => t.pop);
  const cell = new Array(gw * gh);
  for (let gy = 0; gy < gh; gy++)
    for (let gx = 0; gx < gw; gx++) {
      let best = null, bd = Infinity;
      for (const t of live) {
        const d = Math.hypot(t.x - (gx + 0.5) * CELL, t.y - (gy + 0.5) * CELL);
        if (d < bd) {
          bd = d;
          best = t;
        }
      }
      cell[gy * gw + gx] = best ? fxOf(clanOfSt(s, best)) : effects({});
    }
  o = { key, fx: (i) => cell[Math.floor(Math.floor(i / W) / CELL) * gw + Math.floor((i % W) / CELL)] };
  ownerCache.set(s, o);
  return o;
}

// ---------- history: one line a day for the history graph ----------
const HIST_MAX = 3000; // older days are merged in pairs past this, so a very long game still fits
const histOf = (s) => s.hist || (s.hist = { days: [], marks: [], since: dayOf(s) });
function histCount(s, k, n = 1) {
  const h = s.histNow || (s.histNow = {});
  h[k] = (h[k] || 0) + n;
}
function histMark(s, kind, text) {
  const h = histOf(s);
  h.marks.push([dayOf(s), kind, text, s.tick]);
  if (h.marks.length > 600) h.marks.splice(0, h.marks.length - 600);
}
// a day's line: [day, people, places, groups, age, born, died, war deaths, sickness deaths, hunger and cold deaths, raids, faith]
function histDay(s) {
  const h = histOf(s), n = s.histNow || {};
  const era = worldEra(s);
  if (h.era == null) h.era = era;
  else if (era > h.era) {
    h.era = era;
    histMark(s, 'age', `The ${ERAS[era]} age began`);
  }
  const pop = s.peopled ? minePeople(s).length : s.people.length; // the spirit's own people
  if ((n.sick || 0) >= Math.max(6, pop * 0.02)) histMark(s, 'plague', `${n.sick} died of sickness in a day`);
  if ((n.hunger || 0) >= Math.max(5, pop * 0.015)) histMark(s, 'famine', `${n.hunger} died of hunger and cold in a day`);
  h.days.push([dayOf(s) - 1, pop, s.settlements.filter((st) => st.pop).length, livingClans(s).length, era, n.born || 0, n.died || 0, n.war || 0, n.sick || 0, n.hunger || 0, n.raids || 0, Math.floor(s.faith || 0)]);
  if (h.days.length > HIST_MAX) {
    const half = Math.floor(h.days.length / 2) & ~1, merged = [];
    for (let i = 0; i < half; i += 2) {
      const a = h.days[i], b = h.days[i + 1];
      merged.push(b.map((v, k) => (k >= 5 && k <= 10 ? v + a[k] : v)));
    }
    h.days = merged.concat(h.days.slice(half));
  }
  s.histNow = {};
}
function historyView(s) {
  const h = histOf(s);
  return { days: h.days, marks: h.marks, since: h.since, eras: ERAS, today: dayOf(s), miles: milesView(s), legends: (s.legends || []).slice().reverse().map((L) => ({ name: `${L.name} ${L.ep}`, people: L.cname, kind: L.kind, at: L.at, day: Math.floor(L.tick / DAY) + 1, told: L.told })) };
}

// ---------- milestones and the summary of a time away ----------
// Goals the spirit's own people reach on their own: more people, more places, towns and cities,
// each new age, rulers, great works, a legend, long years. Each chain shows its next goal with how
// close it is, so there is always something on the way. The later goals of most chains are days of
// play away. Nothing here touches the world: milestones only watch it.
function mineNow(s) {
  const own = livingClans(s).filter(isMine);
  const ids = new Set(own.map((c) => c.id));
  const places = s.settlements.filter((t) => t.pop && ids.has(t.clan));
  const tiers = places.map((t) => tierOf(s, t));
  const homes = places.filter((t) => !t.nomad);
  const count = new Map();
  for (const t of s.settlements) if (t.pop) count.set(t.clan, (count.get(t.clan) || 0) + t.pop);
  const pop = (s.peopled ? minePeople(s) : s.people).length;
  const big = own.reduce((n, c) => Math.max(n, count.get(c.id) || 0), 0);
  const rival = s.clans.reduce((n, c) => (isMine(c) ? n : Math.max(n, count.get(c.id) || 0)), 0);
  const w = s.mileWatch || {};
  return {
    pop,
    places: homes.length,
    settled: homes.length ? 1 : 0,
    towns: tiers.filter((t) => t === 'town' || t === 'city').length,
    cities: tiers.filter((t) => t === 'city').length,
    era: own.reduce((n, c) => Math.max(n, clanEra(c)), 0),
    chief: own.some((c) => c.techs.chiefdom && c.ruler) ? 1 : 0,
    king: own.some((c) => c.techs.chiefdom && c.ruler && /King|Queen/.test(c.rulerTitle || '')) ? 1 : 0,
    reign: own.reduce((n, c) => Math.max(n, c.techs.chiefdom && c.house && c.ruler ? c.reign || 0 : 0), 0),
    temple: places.some((t) => hasCivic(s, t, 'temple')) ? 1 : 0,
    cathedral: places.some((t) => t.cathedral) ? 1 : 0,
    castle: places.some((t) => t.castle) ? 1 : 0,
    uni: places.some((t) => t.uni) ? 1 : 0,
    holy: (s.holy || []).reduce((n, h) => (ids.has((s.settlements[h.st - 1] || {}).clan) ? Math.max(n, Math.floor(h.fame)) : n), 0),
    legend: (s.legends || []).filter((L) => ids.has(L.clan) || isMine(s.clans[L.clan - 1])).length,
    overSea: (s.colonies || []).some((k) => isMine(s.clans[k.clan - 1]) && k.state !== 'lost') ? 1 : 0,
    years: Math.floor(s.tick / YEAR),
    born: s.born || 0,
    techs: own.reduce((n, c) => Math.max(n, Object.keys(c.techs).filter((id) => BY_ID[id]).length), 0),
    oldest: homes.reduce((n, t) => Math.max(n, Math.floor((s.tick - (t.founded || 0)) / YEAR)), 0),
    // years with nobody lost to war, counted only once war has been known
    peace: w.war ? Math.floor((s.tick - w.war) / YEAR) : 0,
    comeback: w.back || 0,
    // the largest of the spirit's peoples against the largest of the others, and whether it outnumbers them all
    big, rival, first: s.peopled && rival >= 50 && big > rival ? 1 : 0,
    own, homes,
  };
}
const HOLY_GREAT = 60; // a holy place this famous draws pilgrims from far off
const MILES = [
  ['pop', 'pop', 25, 'A band of twenty-five'], ['pop', 'pop', 50, 'Fifty souls'], ['pop', 'pop', 100, 'A hundred people'],
  ['pop', 'pop', 250, 'Two hundred and fifty'], ['pop', 'pop', 500, 'Five hundred people'], ['pop', 'pop', 1000, 'A thousand people'], ['pop', 'pop', 2000, 'Two thousand people'],
  ['home', 'settled', 1, 'Settled for good'], ['home', 'places', 3, 'Three villages'], ['home', 'places', 8, 'Eight places'], ['home', 'places', 15, 'Fifteen places'], ['home', 'places', 30, 'Thirty places'],
  ['town', 'towns', 1, 'The first town'], ['town', 'cities', 1, 'The first city'], ['town', 'towns', 5, 'Five towns'], ['town', 'cities', 3, 'Three cities'],
  ['age', 'era', 1, 'The age of Hunters'], ['age', 'era', 2, 'The First farmers'], ['age', 'era', 3, 'The Bronze age'], ['age', 'era', 4, 'Iron and letters'], ['age', 'era', 5, 'Castles and guilds'],
  ['rule', 'chief', 1, 'The first chief'], ['rule', 'king', 1, 'A crown'],
  ['work', 'temple', 1, 'A temple raised'], ['work', 'cathedral', 1, 'A cathedral finished'],
  ['legend', 'legend', 1, 'A legend of their own'], ['sea', 'overSea', 1, 'A home over the sea'],
  ['years', 'years', 25, 'Twenty-five years'], ['years', 'years', 100, 'A hundred years'], ['years', 'years', 250, 'Two hundred and fifty years'], ['years', 'years', 500, 'Five hundred years'],
  // added later: a world from before them counts those it already has quietly (MILES_FIRST)
  ['town', 'cities', 8, 'Eight cities'],
  ['years', 'years', 1000, 'A thousand years'], ['years', 'years', 2000, 'Two thousand years'],
  ['born', 'born', 250, 'Two hundred and fifty lives'], ['born', 'born', 1000, 'A thousand lives'], ['born', 'born', 5000, 'Five thousand lives'], ['born', 'born', 20000, 'Twenty thousand lives'], ['born', 'born', 50000, 'Fifty thousand lives'],
  ['oldest', 'oldest', 50, 'Fifty years in one place'], ['oldest', 'oldest', 200, 'An old hearth'], ['oldest', 'oldest', 500, 'A place older than memory'], ['oldest', 'oldest', 1000, 'The eternal town'],
  ['techs', 'techs', 15, 'Fifteen ideas'], ['techs', 'techs', 30, 'Thirty ideas'], ['techs', 'techs', 45, 'Forty-five ideas'], ['techs', 'techs', 60, 'Sixty ideas'], ['techs', 'techs', TECHS.length, 'Everything there is to know'],
  ['house', 'reign', 3, 'Three of one house'], ['house', 'reign', 7, 'Seven of one house'], ['house', 'reign', 15, 'An unbroken line'],
  ['legend', 'legend', 3, 'Three legends'], ['legend', 'legend', 10, 'A book of heroes'],
  ['holy', 'holy', HOLY_GREAT, 'A place of pilgrimage'],
  ['castle', 'castle', 1, 'A castle built'], ['uni', 'uni', 1, 'A university'],
  ['peace', 'peace', 25, 'A generation of peace'], ['peace', 'peace', 100, 'A long peace'],
  ['back', 'comeback', 1, 'Back from the brink'], ['back', 'comeback', 3, 'Not so easily ended'],
  ['first', 'first', 1, 'The greatest people in the land'],
].map(([chain, k, goal, name], i) => ({ id: `${k}${goal}`, chain, k, goal, name, i }));
const MILES_FIRST = 31;
const MILE_GROUP = { pop: 'People', born: 'People', back: 'People', first: 'People', home: 'Places', town: 'Places', oldest: 'Places', sea: 'Places', age: 'Learning', techs: 'Learning', uni: 'Learning', rule: 'Rule and peace', house: 'Rule and peace', peace: 'Rule and peace', castle: 'Rule and peace', work: 'Faith and memory', holy: 'Faith and memory', legend: 'Faith and memory', years: 'Faith and memory' };
const MILE_SAY = {
  pop: (g) => `${g.toLocaleString('en')} of your people alive at once`, places: (g) => `${g} places of your people`, settled: () => 'your band settles for good', towns: (g) => (g > 1 ? `${g} towns or cities` : 'a village grows into a town'), cities: (g) => (g > 1 ? `${g} cities` : 'a town grows into a city'), era: (g) => `your people reach the ${ERAS[g]} age`, chief: () => 'your people raise a chief', king: () => 'a chief of a great people is crowned', temple: () => 'one of your places builds a temple', cathedral: () => 'a cathedral is finished', legend: (g) => (g > 1 ? `${g} of your people remembered in song` : 'one of your people is remembered in song'), overSea: () => 'your people settle over the sea', years: (g) => `${g.toLocaleString('en')} years since the first fire`,
  born: (g) => `${g.toLocaleString('en')} children born to your people since the first fire`, oldest: (g) => `one of your places lived in for ${g.toLocaleString('en')} years without a break`, techs: (g) => (g === TECHS.length ? `one of your peoples knows all ${g} technologies` : `one of your peoples knows ${g} technologies`),
  reign: (g) => `${g} rulers of the same house, one after another`, holy: () => 'pilgrims from far off come to a holy place of yours', castle: () => 'a castle stands in one of your towns', uni: () => 'one of your towns founds a university',
  peace: (g) => `${g} years without one of your people killed in war`, comeback: (g) => (g > 1 ? `your people have grown back from ${g} great losses` : 'your people lose a quarter of their number, and grow back to what they were'), first: () => 'one of your peoples outnumbers every other people in the land',
};

// How far along a goal is that has no count of its own, and what it waits for.
// For something to be learned, f is the share of the ideas on the path to it (everything it needs, all the way back)
// already known, and q the share of the work of learning them: later ideas are far dearer, so q tells the pace.
const pathMemo = new Map();
function techPath(id) {
  let path = pathMemo.get(id);
  if (path) return path;
  const all = new Set([id]);
  for (const k of all) for (const r of BY_ID[k].req) all.add(r);
  pathMemo.set(id, (path = [...all]));
  return path;
}
function techPart(c, id) {
  const path = techPath(id);
  let sum = 0, got = 0, left = 0, part = 0;
  for (const k of path) {
    const cost = BY_ID[k].cost;
    sum += cost;
    if (c.techs[k]) got += cost;
    else {
      left++;
      if (c.research && c.research.id === k) {
        part = Math.min(1, c.research.progress / cost);
        got += part * cost;
      }
    }
  }
  return { f: (path.length - left + part) / path.length, q: got / sum, left };
}
// the best placed of the spirit's peoples for learning any one of these
function bestPart(now, ids) {
  let best = { f: 0, q: 0, left: techPath(ids[0]).length, id: ids[0] };
  for (const c of now.own) for (const id of ids) {
    const p = techPart(c, id);
    if (p.f > best.f) best = { ...p, id };
  }
  return best;
}
const toLearn = (p) => `${p.left} ${p.left === 1 ? 'idea' : 'ideas'} still to learn, up to ${BY_ID[p.id].name}`;
// a great building: half the way is learning how, the rest is raising it
function workPart(s, now, kind, tech) {
  const p = bestPart(now, [tech]);
  if (p.left) return { f: p.f * 0.5, q: p.q * 0.5, how: toLearn(p) };
  const ids = new Set(now.homes.map((t) => t.id));
  const b = s.buildings.filter((q) => q.type === kind && !q.built && ids.has(q.settle)).sort((x, y) => y.work / (y.slow || y.need || 1) - x.work / (x.slow || x.need || 1))[0];
  if (!b) return { f: 0.5, how: 'They know how; no town has begun one yet' };
  const done = Math.min(1, (b.work || 0) / (b.slow || b.need || 1));
  return { f: 0.5 + done * 0.5, how: `Being built at ${s.settlements[b.settle - 1].name}, ${Math.floor(done * 100)}% done` };
}
const MILE_PART = {
  legend: () => ({ f: 0, how: 'Made by a great deed or a long reign, and told after death' }),
  settled: (s, now) => ({ f: Math.min(1, now.pop / SETTLE_POP), how: `${now.pop} of the ${SETTLE_POP} people it takes` }),
  towns: (s, now) => {
    const top = now.homes.reduce((a, t) => (!a || t.pop > a.pop ? t : a), null), size = top ? Math.min(1, top.pop / 22) : 0;
    const has = top ? (top.pop >= 22 ? `${top.name} is already big enough` : `${top.name} has ${top.pop} of the 22 people it takes`) : '';
    if (now.era >= 3) return { f: size, how: has };
    const p = bestPart(now, eraTechs(3));
    return { f: (size + p.f) / 2, q: (size + p.q) / 2, how: `Towns come with the Bronze age${has && `; ${has}`}` };
  },
  cities: (s, now) => {
    const top = now.homes.reduce((a, t) => (!a || t.pop > a.pop ? t : a), null), need = now.era >= 4 ? 50 : 60;
    return { f: top ? Math.min(1, top.pop / need) * (now.era >= 3 ? 1 : 0.5) : 0, how: top ? `${top.name} has ${top.pop} of the ${need} people it takes${now.era >= 3 ? '' : ', and cities come with the Bronze age'}` : '' };
  },
  era: (s, now, g) => {
    const p = bestPart(now, eraTechs(g));
    return { f: p.f, q: p.q, how: toLearn(p) };
  },
  chief: (s, now) => {
    const p = bestPart(now, ['chiefdom']);
    return { f: p.f, q: p.q, how: p.left ? toLearn(p) : 'Waiting for someone to follow' };
  },
  king: (s, now) => {
    const p = bestPart(now, ['law']), size = Math.min(1, now.big / 150);
    return { f: (p.f + size) / 2, q: (p.q + size) / 2, how: [p.left ? toLearn(p) : '', size < 1 ? `${now.big} of the 150 people it takes` : ''].filter(Boolean).join('; ') || 'Waiting for a ruler to be crowned' };
  },
  temple: (s, now) => workPart(s, now, 'temple', 'temples'),
  cathedral: (s, now) => workPart(s, now, 'cathedral', 'cathedrals'),
  castle: (s, now) => workPart(s, now, 'castle', CIVIC.find((c) => c.kind === 'castle').tech),
  uni: (s, now) => workPart(s, now, 'university', CIVIC.find((c) => c.kind === 'university').tech),
  overSea: (s, now) => {
    const a = bestPart(now, ['sailing']), b = bestPart(now, ['astronomy']), size = Math.min(1, now.big / 100);
    const p = a.left ? a : b;
    return { f: (a.f + b.f + size) / 3, q: (a.q + b.q + size) / 3, how: p.left ? toLearn(p) : 'They have the ships and the stars; a crowded port will send settlers one day' };
  },
  comeback: (s, now, g) => {
    const w = s.mileWatch || {};
    return w.fell ? { f: g > 1 ? 0 : Math.max(0, Math.min(1, (now.pop - w.low) / Math.max(1, w.top - w.low))), how: `They were ${w.top.toLocaleString('en')}, fell to ${w.low.toLocaleString('en')}, and are ${now.pop.toLocaleString('en')} now` } : { f: 0, how: '' };
  },
  first: (s, now) => ({ f: now.rival ? Math.min(1, now.big / Math.max(50, now.rival + 1)) : 0, how: `${now.big.toLocaleString('en')} people, against ${now.rival.toLocaleString('en')} in the largest of the others` }),
};
const eraTechMemo = {};
const eraTechs = (g) => eraTechMemo[g] || (eraTechMemo[g] = TECHS.filter((t) => t.era === g).map((t) => t.id));
// goals that only make sense once something has happened: no house before a chief, no peace before a war, no way back without a fall
const MILE_SHOW = { reign: (s, now) => now.chief > 0, peace: (s) => !!(s.mileWatch && s.mileWatch.war), comeback: (s) => !!(s.mileWatch && s.mileWatch.fell), first: (s, now) => !!s.peopled && now.rival > 0 };
// where a goal stands: how far along (0-1), and in words what it waits for
function milePart(s, m, now) {
  if (m.goal === 1 || m.k === 'era' || (m.k === 'comeback' && s.mileWatch && s.mileWatch.fell)) {
    const p = MILE_PART[m.k] && MILE_PART[m.k](s, now, m.goal);
    return p ? { f: Math.min(0.99, p.f), q: p.q ?? p.f, how: p.how } : { f: 0, q: 0, how: '' };
  }
  const have = Math.min(now[m.k], m.goal);
  return { f: have / m.goal, q: have / m.goal, how: '' };
}
const nextMiles = (s, now) => {
  const got = s.miles || {}, out = [];
  for (const chain of new Set(MILES.map((m) => m.chain))) {
    const m = MILES.find((q) => q.chain === chain && !got[q.id]);
    if (m && (!MILE_SHOW[m.k] || MILE_SHOW[m.k](s, now))) out.push({ m, ...milePart(s, m, now) });
  }
  return out;
};

// What milestones keep an eye on from day to day: the last death in war, and the fall and return of
// their numbers. A great loss is a quarter of the people at their most; it ends when they are as many again.
const FALL = 0.75, FALL_MIN = 20;
function mileWatchDay(s, now) {
  let w = s.mileWatch;
  if (!w) {
    // a world already under way: its history tells of the last war death and the height it once stood at
    w = s.mileWatch = { top: 0, low: 0, back: 0 };
    for (const d of s.hist ? s.hist.days : []) {
      w.top = Math.max(w.top, d[1]);
      if (d[7] > 0) w.war = d[0] * DAY;
    }
  }
  const today = s.hist && s.hist.days[s.hist.days.length - 1];
  if (today && today[7] > 0) w.war = s.tick;
  if (w.fell) {
    w.low = Math.min(w.low, now.pop);
    if (now.pop >= w.top) {
      w.back++;
      w.fell = 0;
      w.top = now.pop;
    }
  } else if (now.pop > w.top) w.top = now.pop;
  else if (w.top >= FALL_MIN && now.pop <= w.top * FALL) {
    w.fell = s.tick;
    w.low = now.pop;
  }
  now.comeback = w.back;
  now.peace = w.war ? Math.floor((s.tick - w.war) / YEAR) : 0;
}
// what the world was like the day a milestone was reached, to look back on
function mileRecord(s, now) {
  const top = now.homes.reduce((a, t) => (!a || t.pop > a.pop ? t : a), null);
  const c = top && clanOfSt(s, top), r = c && c.techs.chiefdom && c.ruler && byId(s, c.ruler);
  return { pop: now.pop, places: now.places, age: now.era, top: top ? [top.name, top.pop] : null, ruler: r ? `${c.rulerTitle || 'Chief'} ${r.name}` : null };
}
const PACE_EVERY = 8, PACE_KEEP = 6; // how far along each goal was, every 8 days: enough to tell its pace
function milesDay(s) {
  const now = mineNow(s);
  mileWatchDay(s, now);
  const fresh = !s.miles; // a world from before milestones counts what it already has, quietly
  const got = (s.miles = s.miles || {});
  const old = !fresh && s.milesN !== MILES.length; // so does one from before some of the goals were added
  for (const m of MILES) {
    if (got[m.id] || now[m.k] < m.goal) continue;
    const quiet = fresh || (old && m.i >= (s.milesN || MILES_FIRST));
    got[m.id] = quiet ? -1 : s.tick; // -1: reached before this milestone was kept
    if (quiet) continue;
    (s.mileRec = s.mileRec || {})[m.id] = mileRecord(s, now);
    histMark(s, 'mile', m.name);
    log(s, `Milestone reached: ${m.name} (${MILE_SAY[m.k](m.goal)}).`, 'mile');
  }
  s.milesN = MILES.length;
  if (dayOf(s) % PACE_EVERY === 0) {
    const was = s.milePace || {}, pace = {};
    for (const g of nextMiles(s, now)) pace[g.m.id] = (was[g.m.id] || []).concat([[s.tick, +g.q.toFixed(4)]]).slice(-PACE_KEEP);
    s.milePace = pace;
  }
}
// Ticks until a goal is reached if it goes on as it has lately; null when it stands still, slips back or is too new to tell.
function mileEta(s, m, q) {
  if (m.k === 'years') return Math.max(0, m.goal * YEAR - s.tick);
  if (m.k === 'peace' || m.k === 'oldest') return (1 - q) * m.goal * YEAR; // a year a year, for as long as it lasts
  const p = ((s.milePace || {})[m.id] || [])[0];
  if (!p || s.tick - p[0] < DAY * PACE_EVERY || q - p[1] < 0.003) return null;
  return (Math.max(0, 1 - q) * (s.tick - p[0])) / (q - p[1]);
}
function milesView(s, now = mineNow(s)) {
  const got = s.miles || {}, rec = s.mileRec || {};
  const done = MILES.filter((m) => got[m.id]).map((m) => ({ id: m.id, name: m.name, say: MILE_SAY[m.k](m.goal), group: MILE_GROUP[m.chain], day: got[m.id] > 0 ? Math.floor(got[m.id] / DAY) + 1 : null, year: got[m.id] > 0 ? Math.floor(got[m.id] / YEAR) + 1 : null, tick: got[m.id], then: rec[m.id] ? { ...rec[m.id], age: ERAS[rec[m.id].age] } : null }));
  // the next goal in each chain, the soonest first; those whose pace cannot be told come after, nearest first
  const next = nextMiles(s, now).map(({ m, f, q, how }) => {
    const eta = mileEta(s, m, q);
    return { id: m.id, name: m.name, say: MILE_SAY[m.k](m.goal), group: MILE_GROUP[m.chain], have: Math.min(now[m.k], m.goal), goal: m.goal, count: m.goal > 1 && m.k !== 'era' && m.k !== 'comeback', f, how, etaMs: eta == null ? null : Math.round(eta * TICK_MS), i: m.i };
  });
  const SOON = 48 * 3600e3;
  const rank = (g) => (g.etaMs != null && g.etaMs < SOON ? g.etaMs / SOON : 2 - g.f);
  next.sort((a, b) => rank(a) - rank(b) || a.i - b.i);
  return { done, next, total: MILES.length };
}
// The few goals the main window and the corner widget show all the time, worked out afresh every half minute of play.
const aheadCache = new WeakMap();
function milesAhead(s) {
  const got = Object.keys(s.miles || {}).length;
  const had = aheadCache.get(s);
  if (had && had.got === got && s.tick >= had.t && s.tick - had.t < 120) return had.v;
  const m = milesView(s);
  const v = { done: m.done.length, total: m.total, next: m.next.filter((g) => g.f > 0).slice(0, 3) };
  aheadCache.set(s, { t: s.tick, got, v });
  return v;
}
// What the summary of a time away compares against: taken just before catching up.
function awayStart(s) {
  const now = mineNow(s);
  return { tick: s.tick, day: dayOf(s), pop: now.pop, places: now.places, towns: now.towns, cities: now.cities, era: now.era, peoples: livingClans(s).length, marks: s.hist ? s.hist.marks.length : 0, goals: Object.fromEntries(nextMiles(s, now).map((g) => [g.m.id, g.f])), techs: Object.fromEntries(now.own.map((c) => [c.id, Object.keys(c.techs)])), clans: now.own.map((c) => c.name), blessed: { ...s.blessed } };
}
// How much a turning point matters, by kind; what touches the spirit's own people counts for more.
const MARK_WEIGHT = { age: 100, mile: 95, plague: 80, famine: 80, war: 70, legend: 65, rule: 60, found: 55, build: 50, unrest: 45, land: 40, move: 30 };
function awaySummary(s, b) {
  const now = mineNow(s);
  const h = histOf(s);
  const days = h.days.filter((d) => d[0] >= b.day);
  const sum = (k) => days.reduce((n, d) => n + (d[k] || 0), 0);
  // names that mark a turning point as the spirit's own: its peoples, then and now, and their places
  const ownNames = [...new Set(b.clans.concat(now.own.map((c) => c.name)))];
  const ownPlaces = s.settlements.filter((t) => t.clan && isMine(s.clans[t.clan - 1])).map((t) => t.name);
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ownRe = ownNames.length || ownPlaces.length ? new RegExp(`\\b(${ownNames.concat(ownPlaces).map(esc).join('|')})\\b`) : null;
  const marks = h.marks.filter((m) => (m[3] || 0) > b.tick).map((m, n) => ({ day: m[0], kind: m[1], text: m[2], own: m[1] === 'age' || m[1] === 'mile' ? false : !!(ownRe && ownRe.test(m[2])), n }));
  // new ages are world ages; the spirit's own reaching one is a milestone
  const score = (m) => (MARK_WEIGHT[m.kind] || 20) + (m.own ? 60 : 0);
  // much of the same kind (a dozen chiefs crowned far away) is told once with a count
  const pick = (list, n) => {
    const top = list.slice().sort((x, y) => score(y) - score(x) || y.n - x.n);
    const out = [], perKind = {};
    for (const m of top) {
      perKind[m.kind] = (perKind[m.kind] || 0) + 1;
      if (perKind[m.kind] > (m.own ? 4 : 2) || out.length >= n) continue;
      out.push(m);
    }
    return out.sort((x, y) => x.n - y.n);
  };
  const mine = marks.filter((m) => m.own || m.kind === 'mile');
  const world = marks.filter((m) => !m.own && m.kind !== 'mile');
  const mineTop = pick(mine.filter((m) => m.kind !== 'mile'), 8), worldTop = pick(world, 6);
  const count = (list) => list.reduce((o, m) => ((o[m.kind] = (o[m.kind] || 0) + 1), o), {});
  // what the spirit's own people learned
  // (a people that split off while away brings nothing new: what any of them knew before counts)
  const had = new Set(Object.values(b.techs).flat()), learned = [];
  for (const c of now.own) for (const id of Object.keys(c.techs)) if (!had.has(id) && BY_ID[id] && !learned.includes(BY_ID[id].name)) learned.push(BY_ID[id].name);
  const big = s.settlements.filter((t) => t.pop && t.clan && isMine(s.clans[t.clan - 1])).sort((x, y) => y.pop - x.pop)[0];
  const mv = milesView(s, now);
  return {
    days: dayOf(s) - b.day, years: Math.round(((s.tick - b.tick) / YEAR) * 10) / 10,
    before: { pop: b.pop, places: b.places, towns: b.towns, cities: b.cities, age: ERAS[b.era], peoples: b.peoples },
    after: { pop: now.pop, places: now.places, towns: now.towns, cities: now.cities, age: ERAS[now.era], peoples: livingClans(s).length, biggest: big ? { name: big.name, pop: big.pop, tier: tierOf(s, big) } : null },
    deaths: { born: sum(5), died: sum(6), war: sum(7), sick: sum(8), hunger: sum(9), raids: sum(10) },
    mine: mineTop.map((m) => ({ day: m.day, kind: m.kind, text: m.text })), mineMore: Math.max(0, mine.filter((m) => m.kind !== 'mile').length - mineTop.length), mineKinds: count(mine),
    world: worldTop.map((m) => ({ day: m.day, kind: m.kind, text: m.text })), worldMore: Math.max(0, world.length - worldTop.length), worldKinds: count(world),
    learned, blessings: tallySince(b.blessed, s.blessed),
    reached: mv.done.filter((m) => m.tick > b.tick).map((m) => m.name),
    next: mv.next.filter((g) => g.f > 0).slice(0, 4).map((g) => ({ ...g, was: b.goals && b.goals[g.id] != null ? b.goals[g.id] : null })),
    miles: { done: mv.done.length, total: mv.total },
  };
}

// ---------- tick ----------
// Catching up a long absence can let people act only every STRIDE ticks, each time covering that
// many ticks of walking and work. Everything else (hunger, health, crops, days) still runs every tick.
let STRIDE = 1;
// While catching up, the slow jobs of the world (plants growing, finding building sites, towns
// re-laying their streets) also run THIN times less often, each time covering that much more.
const THIN = 4;
let THINNED = 1, GROW_EVERY = 10;
const setStride = (n) => {
  STRIDE = Math.max(1, Math.floor(n) || 1);
  THINNED = STRIDE > 1 ? THIN : 1;
  GROW_EVERY = 10 * THINNED;
};
let cacheWorld = null;
function step(s) {
  // caches keyed by place or search, not by world: a different world (a new one, or one loaded) starts them afresh
  if (cacheWorld !== s) {
    cacheWorld = s;
    foodMiss.clear();
    todoCache.clear();
    routeCache.clear();
    graves.clear();
  }
  s.tick++;
  earnS = s;
  eraTick++;
  const tod = s.tick % DAY;
  if (tod === 0) {
    tallyLine(s);
    dailyEvents(s);
    histDay(s);
    milesDay(s);
    ties.day(s);
    lifeDay(s);
  }
  if (tod === Math.floor(DAY * NIGHT_START)) for (const p of s.people) if (ageYears(s, p) > 45) addKnowledge(s, 0.5, p);
  if (s.tick % 20 === 0) {
    fireDay(s);
    countSettlements(s);
    if (s.tick % (20 * THINNED) === 0) for (const st of s.settlements) if (st.pop) {
      reach = regionAt(s, st.x, st.y);
      landOf = st.id; // build only inside its own borders
      planHut(s, st);
      reach = null;
      landOf = 0;
    }
  }
  if (s.tick % 40 === 0) checkTech(s);
  if (s.tick % 60 === 0) {
    s.wearV = (s.wearV || 0) + 1; // the map redraws its tracks now and then
    explorePeople(s);
  }

  robTick(s);
  seaTick(s);
  battlesTick(s);
  hostsTick(s);
  claimed.clear();
  for (const p of s.people) if (p.task && p.task.i !== undefined) claimed.add(p.task.i);

  const wx = weatherNow(s);
  const rain = (s.rainUntil > s.tick ? 3 : 1) * GROW[seasonOf(s)] * (wx === 'drought' ? 0.25 : 1);
  // plants grow, helped by what the nearest tribe group knows
  if (s.tick % GROW_EVERY === 0) {
    const K = THINNED; // each growth step covers this many ordinary ones
    const own = ownerGrid(s);
    const soil = soilOf(s);
    const land = landOwner(s), by = new Map(), over = OVERRIPE[seasonOf(s)];
    const hoed = hoedOf(s), weedBy = new Map(), sowBy = new Map();
    // blessings on the land reach only the spirit's own people's land
    const mine = mineLand(s, land), fl = lvl(s, 'fertile'), sl = lvl(s, 'soil'), wl = lvl(s, 'waters');
    const winterFruit = s.gifts && s.gifts.fertile === 'winter' && seasonOf(s) === 3 ? 0.3 : 0;
    const spareDry = wx === 'drought' && s.weather.spare;
    for (let i = 0; i < s.tiles.length; i++) {
      const t = s.tiles[i];
      if (t === T.BUSH && s.res[i] < 5) {
        const h = hash(i, s.tick, 3), plain = 0.012 * K * (spareDry && mine(i) ? rain * 4 : rain) * own.fx(i).regrow * (0.5 + soil[i]);
        const bless = fl && mine(i) ? 1 + 0.3 * fl : 1;
        if (h >= (winterFruit && bless > 1 ? 0.012 * K * winterFruit * own.fx(i).regrow * (0.5 + soil[i]) : plain) * bless) continue;
        if (h >= plain) didBless(s, 'fertile');
        s.res[i]++;
        s.dirty.push(i);
      } else if (t === T.WATER) {
        growFish(s, i, K, wl && mine(i) ? wl : 0);
      } else if (t === T.FIELD && s.res[i] > 0 && s.res[i] < 100) {
        const before = s.res[i];
        const richer = sl && mine(i) ? 1 + 0.25 * sl : 1;
        s.res[i] = Math.min(100, s.res[i] + 0.8 * K * (spareDry && mine(i) ? rain * 4 : rain) * richer * own.fx(i).crop * (0.4 + 1.2 * soilLeft(s, soil, i)) * (0.35 + 0.65 * fertOf(s)[i] / 100));
        if (Math.floor(before / 25) !== Math.floor(s.res[i] / 25)) s.dirty.push(i);
        if (richer > 1) didBless(s, 'soil', ((s.res[i] - before) * (1 - 1 / richer)) / 100);
        const o = land[i];
        if (o && wantsHoe(s.res[i], hoed[i])) {
          let a = weedBy.get(o);
          if (!a) weedBy.set(o, (a = []));
          a.push(i);
        }
      } else if (t === T.FIELD && s.res[i] === 0) {
        const o = land[i];
        if (o) sowBy.set(o, (sowBy.get(o) || 0) + 1);
      } else if (t === T.FIELD && s.res[i] >= 100) {
        // ripe grain left standing spoils, and the place it belongs to needs hands to cut it
        const r = (s.res[i] = s.res[i] + over * K), o = land[i];
        if (r >= 200) {
          s.res[i] = 0; // all of it lost: the stubble waits to be sown again
          delete hoed[i];
          s.dirty.push(i);
          if (o) grainLost(s, s.settlements[o - 1], own.fx(i).harvest * yieldAt(s, i % W, (i / W) | 0, clanOfSt(s, s.settlements[o - 1])), seasonOf(s) === 3 ? 'winter' : s.settlements[o - 1].reapWhy);
          continue;
        }
        if (r >= 140 && r - over * K < 140) s.dirty.push(i);
        if (o) {
          let a = by.get(o);
          if (!a) by.set(o, (a = []));
          a.push(i);
        }
      }
    }
    reapW.set(s, { blk: Math.floor(s.tick / GROW_EVERY), by });
    weedW.set(s, { by: weedBy });
    sowW.set(s, sowBy);
    harvestCalls(s, by);
  }
  // spoilage, and food with nowhere dry and safe to keep it rots fast
  for (const st of s.settlements) {
    const c = clanOfSt(s, st);
    const potless = (c.techs.pottery && (st.pots || 0) < st.pop * 0.3 ? 1.5 : 1) * (st.salted ? 0.85 : 1); // nothing to keep it in; salt keeps it
    const before = st.food;
    const caves = Math.pow(0.8, mlvl(s, c, 'caves')) * (gifted(s, c, 'caves', 'dry') ? 0.67 : 1);
    const grain = Math.min(st.food, st.grain || 0);
    // dry grain keeps for years in a granary, less well in pots, worst in a heap (rats and damp)
    st.grain = grain * (1 - (0.02 * (st.granary ? 0.2 : (st.pots || 0) >= st.pop * 0.3 ? 0.5 : 1) * caves) / DAY);
    const loose = st.food - grain;
    st.food = loose * (1 - (0.12 * fxOf(c).spoil * potless * caves) / DAY) + st.grain;
    if (caves < 1 && st.pop) didBless(s, 'caves', ((grain - st.grain + loose - (st.food - st.grain)) * (1 - caves)) / caves);
    const cap = storeCap(s, st);
    if (st.food > cap) {
      st.food -= ((st.food - cap) * 0.35) / DAY;
      if (st.grain > st.food) st.grain = st.food;
    }
    st.rot = (st.rot || 0) + before - st.food;
  }

  // people
  const winter = seasonOf(s) === 3, harsh = wx === 'harsh';
  for (const p of [...s.people]) {
    // catching up in long strides: each person is looked at every few ticks, covering that many ticks at once
    if (STRIDE > 1 && (p.id + s.tick) % STRIDE) continue;
    const K = STRIDE;
    const asleep = p.task && p.task.asleep;
    const kx = kp(s, p);
    const harshP = harsh && wxFor(s, kx) === 'harsh'; // Gentle rains may spare the spirit's own people
    const home = stOf(s, p);
    const lit = kx.techs.fire && home.wood >= 1; // no firewood, no fire
    // without enough clothes the warmth hide working and sewing give is lost
    const cold = kx.techs.hides && (home.clothes || 0) < home.pop * 0.5 ? Math.min(1, fxOf(kx).cold * 2.5) : fxOf(kx).cold;
    // small children eat less: about half at two, a grown share from ten
    const small = s.tick - p.born < YEAR * 10 ? 0.45 + 0.055 * ageYears(s, p) : 1;
    p.hunger -= (asleep ? 0.06 : 0.12) * (winter ? (harshP ? 1.3 : 1.12) : 1) * K * small;
    // winter nights: a roof and a fire keep the cold out
    if (asleep && winter && lit) {
      const a = ageYears(s, p);
      p.health -= 0.012 * K * cold * (harshP ? 2.5 : 1) * (p.home || (kx.techs.shelter && stOf(s, p).nomad) ? 0.2 : 1) * (a < 5 || a > 55 ? 2 : 1);
      if (p.health <= 0) {
        die(s, p, 'the winter cold');
        continue;
      }
    }
    // without fire, nights are cold; clothing helps
    if (asleep && !lit) {
      p.health -= 0.03 * K * cold * (ageYears(s, p) < 5 || ageYears(s, p) > 55 ? 2 : 1) * (winter ? (harshP ? 2.5 : 1.6) : 1);
      if (p.health <= 0) {
        die(s, p, 'the cold');
        continue;
      }
    }
    if (p.sick && sickTick(s, p, kx)) continue;
    // someone far out and starving eats what they carry home before they starve beside it
    if (p.hunger <= 5 && p.carry && p.carry.kind === 'food' && p.carry.n >= 1) {
      p.carry.n -= 1;
      p.hunger += 12 * fxOf(kx).meal;
      if (p.carry.n < 1) p.carry = null;
    }
    // on the road (a soldier on the march, a trader, a pilgrim, anyone walking home from far off): they
    // eat from the bag of food they brought from home, and when it is empty ask at a village of their
    // own people on the way, instead of starving in sight of full barns
    if (p.hunger <= MARCH_EAT && !p.outlaw && home.pop && Math.hypot(home.x - p.x, home.y - p.y) > FAR_EAT) {
      const from = roadHost(s, p, kx) || (home.food >= 1 ? home : null);
      if (from) {
        from.food -= 1;
        if ((from.grain || 0) > from.food) from.grain = from.food;
        tally(from, 'us', 'food', 1);
        p.hunger += 12 * fxOf(kx).meal;
      }
    }
    if (p.hunger <= 0) {
      p.hunger = 0;
      p.health -= 0.35 * K;
    } else if (p.hunger > 30 && p.health < 100 && !(p.sick && p.sick.fatal) && !(p.lean > s.tick - DAY)) p.health = Math.min(100, p.health + 0.05 * K * fxOf(kx).heal);
    if (p.health <= 0) {
      die(s, p, 'hunger');
      continue;
    }
    if (p.pregnantUntil > 0 && s.tick >= p.pregnantUntil) birth(s, p);
    if (p.task && p.task.type === 'sleep' && !isNight(s)) p.task = null;
    if (p.task && p.task.type !== 'sleep' && p.task.type !== 'raid' && p.task.type !== 'defend' && p.task.type !== 'pilgrim' && !onTrip(p) && isNight(s) && !p.carry) cancel(p);
    if (!p.task) {
      reach = canBoat(kx) ? null : regionAt(s, p.x, p.y);
      landClan = kx.id; // never work or gather on another group's land
      p.task = decide(s, p);
      reach = null;
      landClan = 0;
    }
    if (act(s, p, p.task)) p.task = null;
  }

  herdTick(s);
  // deer wander; a deer from a passing herd keeps near it, and goes on with it
  if (s.tick % 20 === 0 && s.deer.some((d) => d.until && d.until < s.tick && !d.hunted)) s.deer = s.deer.filter((d) => d.hunted || !(d.until < s.tick));
  for (const d of s.deer) {
    if (d.hunted) continue;
    if (d.herd && rnd(s) < 0.01) {
      const h = s.herds && s.herds.find((q) => q.id === d.herd);
      if (h) {
        d.tx = Math.max(1, Math.min(W - 2, h.x + (rnd(s) - 0.5) * 5));
        d.ty = Math.max(1, Math.min(H - 2, h.y + (rnd(s) - 0.5) * 5));
      }
    }
    const dx = d.tx - d.x, dy = d.ty - d.y, dist = Math.hypot(dx, dy);
    if (dist < 0.2) {
      if (rnd(s) < 0.02) {
        d.tx = Math.max(1, Math.min(W - 2, d.x + (rnd(s) - 0.5) * 10));
        d.ty = Math.max(1, Math.min(H - 2, d.y + (rnd(s) - 0.5) * 10));
        if (s.tiles[idx(Math.floor(d.tx), Math.floor(d.ty))] === T.WATER || lineWet(s, d.x, d.y, d.tx, d.ty)) {
          d.tx = d.x;
          d.ty = d.y;
        }
      }
    } else {
      d.x += (dx / dist) * 0.15;
      d.y += (dy / dist) * 0.15;
    }
  }

  // faith from believers
  const devout = (1 + 0.2 * lvl(s, 'devotion')) * prayerOf(s);
  const f = 0.008 * Math.sqrt(s.peopled ? s.minePop ?? s.people.length : s.people.length) * (0.7 + 0.006 * (s.piety ?? 50)) * devout; // faith comes from the devout
  if (devout > 1) didBless(s, 'devotion', f - f / devout);
  s.faithRate = f;
  s.faith += f;
  s.faithEarned += f;
}

// Run the simulation up to `now`. maxTicks limits work done in one call.
function advance(s, now = Date.now(), maxTicks = Infinity) {
  let owed = Math.floor((now - s.lastUpdate) / TICK_MS);
  if (owed <= 0) {
    if (now < s.lastUpdate) s.lastUpdate = now;
    return 0;
  }
  const n = Math.min(owed, maxTicks);
  for (let k = 0; k < n; k++) step(s);
  s.lastUpdate += n * TICK_MS;
  return n;
}

const upgradeCost = (s, u) => Math.round(u.base * Math.pow(u.growth || UPGRADE_GROWTH, lvl(s, u.id)));
// a great blessing waits until the spirit's own people has reached its age (one already given stays open)
const worldEra = (s) => livingClans(s).reduce((n, c) => Math.max(n, clanEra(c)), 0);
const mineEra = (s) => livingClans(s).reduce((n, c) => Math.max(n, isMine(c) ? clanEra(c) : 0), 0);
const upgradeOpen = (s, u) => !u.era || lvl(s, u.id) > 0 || mineEra(s) >= u.era;

// Prayers in hardship and Songs of thanks: faith by how many of the spirit's people live in places that
// are hungry, sick or lately raided (looked at once a day)
function prayerOf(s) {
  const g = s.gifts && s.gifts.devotion;
  if (!g) return 1;
  if (s.troubled == null || s.tick % DAY === 0) {
    let bad = 0, all = 0;
    for (const st of s.settlements) {
      if (!st.pop || !isMine(clanOfSt(s, st))) continue;
      all += st.pop;
      if (st.outbreak || st.food / st.pop < 3 || (st.raided && s.tick - st.raided < DAY * 3)) bad += st.pop;
    }
    s.troubled = all ? bad / all : 0;
  }
  return g === 'trial' ? 1 + s.troubled : 1 + 0.33 * (1 - s.troubled);
}
// the one lasting choice of a small blessing: which way it grows. It costs no faith and cannot be undone.
const giftsOpen = (s, u) => !!u.gifts && lvl(s, u.id) >= GIFT_AT && !(s.gifts && s.gifts[u.id]);
function chooseGift(s, id, gift) {
  const u = UPGRADES.find((x) => x.id === id), g = u && u.gifts && u.gifts.find((x) => x.id === gift);
  if (!g || !giftsOpen(s, u)) return false;
  s.gifts = { ...s.gifts, [id]: gift };
  log(s, `${u.name} takes a lasting shape among the spirit's people: ${g.name}.`, 'power');
  return true;
}

function buyUpgrade(s, id) {
  const u = UPGRADES.find((x) => x.id === id);
  if (!u || lvl(s, id) >= u.max || !upgradeOpen(s, u)) return false;
  const cost = upgradeCost(s, u);
  if (s.faith < cost) return false;
  s.faith -= cost;
  s.upgrades = { ...s.upgrades, [id]: lvl(s, id) + 1 };
  log(s, `The spirit's favour grows: ${u.name} ${lvl(s, id)}.`, 'power');
  return true;
}

// Start over with a new pair when the tribe has died out. Free.
function newPair(s) {
  if (s.people.length) return false;
  const st = s.settlements[0];
  const a = addPerson(s, 'f', s.tick - 19 * YEAR, null, null, st.id);
  const b = addPerson(s, 'm', s.tick - 20 * YEAR, null, null, st.id);
  a.partner = b.id;
  b.partner = a.id;
  a.home = b.home = null;
  st.food = Math.max(st.food, 20);
  countSettlements(s);
  log(s, `${a.name} and ${b.name} wander in and find the ruins of ${st.name}.`, 'start');
  return true;
}

// two people are married by their families, outside the usual matchmaking
function pairUp(s, a, b) {
  a.partner = b.id;
  b.partner = a.id;
  const owned = s.buildings.find((h) => h.built && (h.owner === a.id || h.owner === b.id));
  a.home = b.home = owned ? owned.id : null;
}

// ---- a life told ----
// Anyone can be followed from birth to grave. Each person keeps a short story of their own life: born
// where and to whom, married, the children who came and the ones who died, wounds, sicknesses lived
// through, fights, trades taken up, rank won and lost, the family name, captivity, outlawry, and how
// it ended. Most of it is noticed once a day by comparing someone with how they were the day before
// (lifeDay), so no system has to remember to tell it; births, deaths, wounds and deeds are written
// where they happen. Nothing here touches the dice, so a world runs the same with or without it.
// p.life is a list of [tick, kind, text]; the dead are kept a while (graves) so a followed life
// can be read to its end and handed on to a child.
const LIFE_MAX = 48, LIFE_DULL = new Set(['job', 'sick', 'move']);
const lifeSeen = new WeakMap(); // person -> how they were yesterday (not saved: a loaded world starts afresh)
const graves = new Map(); // id -> the dead (or departed) person, for a while
const GRAVES_MAX = 400;
let lifeOn = true;
function lifeAdd(s, p, kind, text) {
  if (!lifeOn || !p) return;
  const L = p.life || (p.life = []);
  L.push([s.tick, kind, text]);
  if (L.length > LIFE_MAX) {
    // keep the start of the story; the everyday parts are forgotten first
    const i = L.findIndex((e, k) => k >= 3 && LIFE_DULL.has(e[1]));
    L.splice(i > 0 ? i : 3, 1);
  }
}
const heShe = (p) => (p.sex === 'f' ? 'she' : 'he');
const hisHer = (p) => (p.sex === 'f' ? 'her' : 'his');
// friendship, love, marriages and bad blood between people: see ties.js
const ties = new Ties({
  DAY, YEAR, hash, byId, stOf, kp, ageYears, seasonOf, kin, ageFits, lineOf, fullName, jobName, customOf, familyWealth, unwed, pairUp, log, cap1,
  graves, lifeAdd, hisHer, heShe,
  mine: (s, p) => !s.peopled || isMine(kp(s, p)),
  feudOf: (s, p, q) => { const a = lineOf(p), b = lineOf(q); return (s.feuds || []).find((f) => (f.a === a && f.b === b) || (f.a === b && f.b === a)) || null; },
  atFeud: (s, p, q) => !!(s.feuds && s.feuds.length) && feudBetween(s, lineOf(p), lineOf(q)),
  hurt: (s, p, k) => wound(s, p, k, 0.5, 0.05),
  sameLand: (s, a, b) => regionAt(s, a.x, a.y) === regionAt(s, b.x, b.y),
  openGround: (s, st, x, y) => { const i = Math.floor(x), j = Math.floor(y); return inMap(i, j) && s.tiles[idx(i, j)] === T.GRASS && regionAt(s, i, j) === regionAt(s, st.x, st.y); },
});
const kidWord = (p) => (p.sex === 'f' ? 'daughter' : 'son');
function rankOf(s, p, c) {
  if (c.ruler === p.id && c.techs.chiefdom) return `${c.rulerTitle || 'Chief'} of the ${c.name}`;
  if (c.ruler === p.id) return `Elder of the ${c.name}`;
  if (c.regent === p.id) return `Regent of the ${c.name}`;
  if (p.estate && s.settlements[p.estate - 1] && s.settlements[p.estate - 1].holder === p.id) return `Lord of ${s.settlements[p.estate - 1].name}`;
  if ((c.nobles || []).includes(p.id)) return `one of the house of ${c.house || c.name}`;
  return null;
}
function lifeBorn(s, p, mother, father, st) {
  if (mother) lifeAdd(s, p, 'born', `Born in ${st.name} to ${fullName(s, mother)}${father ? ` and ${fullName(s, father)}` : ''}.`);
}
function lifeBirth(s, child, mother, father, twins) {
  const t = `${twins ? 'Twins: a' : 'A'} ${kidWord(child)}, ${child.name}, was born.`;
  lifeAdd(s, mother, 'child', t);
  if (father) lifeAdd(s, father, 'child', t);
}
// how a death reads in the story of the one who died, and of those left
const deathText = (cause) => (/^was /.test(cause) ? cause.replace(/^was /, 'Was ') : /^drowned/.test(cause) ? cap1(cause) : /^(storming|defending|fighting)/.test(cause) ? `Died ${cause}` : `Died of ${cause}`);
function lifeDeath(s, p, cause, a, gone) {
  if (!lifeOn) return;
  const L = s.legends && s.legends.length && s.legends[s.legends.length - 1];
  if (L && L.id === p.id && L.tick === s.tick) lifeAdd(s, p, 'legend', `Remembered as ${L.name} ${L.ep}, and a stone was raised over the grave.`);
  lifeAdd(s, p, gone ? 'left' : 'died', gone ? gone : `${deathText(cause)}, aged ${a}${p.grief && p.grief.wed && a >= 50 && !/^was /.test(cause) ? `, less than a year after ${p.grief.who}` : ''}.`);
  // those left behind
  const short = /^was /.test(cause) ? cause.replace(/^was /, '') : cause;
  const q = byId(s, p.partner);
  if (q && !gone) lifeAdd(s, q, 'loss', `${cap1(hisHer(q))} ${p.sex === 'f' ? 'wife' : 'husband'} ${p.name} died (${short}).`);
  else if (q && gone) lifeAdd(s, q, 'loss', `${cap1(hisHer(q))} ${p.sex === 'f' ? 'wife' : 'husband'} ${p.name} ${gone.replace(/^[A-Z]/, (m) => m.toLowerCase()).replace(/\.$/, '')}.`);
  for (const id of [p.mother, p.father]) {
    const par = byId(s, id);
    if (par) lifeAdd(s, par, 'loss', gone ? `${cap1(hisHer(par))} ${kidWord(p)} ${p.name} went away over the sea.` : `Lost ${hisHer(par)} ${kidWord(p)} ${p.name}${a < 1 ? ' as a baby' : a < 16 ? `, aged ${a}` : ''} (${short}).`);
  }
  if (!gone && a >= 16) for (const k of s.people) if (k.mother === p.id || k.father === p.id) lifeAdd(s, k, 'loss', `${cap1(hisHer(k))} ${p.sex === 'f' ? 'mother' : 'father'} ${p.name} died (${short}).`);
  graves.set(p.id, { p, at: s.tick, age: a, cause: gone ? null : cause, gone: !!gone });
  if (graves.size > GRAVES_MAX) graves.delete(graves.keys().next().value);
}
function lifeDeed(s, p, n, kind, at) {
  if (!lifeOn) return;
  const L = p.life && p.life[p.life.length - 1];
  if (L && L[1] === 'deed' && L[0] === s.tick) {
    // the one who stood out in the same fight
    if (!/bravely/.test(L[2])) L[2] += ` Men spoke of how bravely ${heShe(p)} fought.`;
    return;
  }
  const t = kind === 'general' ? `Led the ${kp(s, p).name} to victory in ${at}.` : kind === 'conqueror' ? `Led the ${kp(s, p).name} to take ${at}.` : kind === 'defender' ? `Stood with those who held ${at} against raiders.` : n >= 2 ? `Fought in the war and came home from ${at}.` : `Came home from a raid on ${at}.`;
  lifeAdd(s, p, 'deed', t);
}
// once a day: what changed in each life since yesterday
function lifeDay(s) {
  if (!lifeOn) return;
  const feudLines = new Map();
  for (const f of s.feuds || []) {
    feudLines.set(f.a, f);
    feudLines.set(f.b, f);
  }
  for (const p of s.people) {
    const c = kp(s, p);
    const age = ageYears(s, p);
    const now = {
      partner: p.partner, settle: p.settle, clan: c.id, job: p.job, master: (p.xp || 0) > 60, rank: rankOf(s, p, c), surname: p.surname || null,
      unfree: !!p.unfree, outlaw: !!p.outlaw, reads: !!p.reads, feud: feudLines.has(lineOf(p)) ? feudLines.get(lineOf(p)).since : null,
      jobAt: s.tick, told: null,
    };
    const was = lifeSeen.get(p);
    lifeSeen.set(p, now);
    if (!was) {
      now.told = p.job;
      if (!p.life || (p.life[0][1] !== 'born' && p.life[0][1] !== 'start')) {
        lifeAdd(s, p, 'start', `Already living in ${stOf(s, p).name} among the ${c.name}, aged ${Math.floor(age)}, when this story begins.`);
        p.life.unshift(p.life.pop());
      }
      continue;
    }
    // a trade counts once it is kept for a year (people move between trades as work comes and goes)
    now.told = was.told;
    now.jobAt = p.job === was.job ? was.jobAt : s.tick;
    if (p.job && p.job !== was.told && s.tick - now.jobAt >= YEAR && age >= 14) {
      now.told = p.job;
      lifeAdd(s, p, 'job', `Became a ${jobName(p.job, c).toLowerCase()}.`);
    }
    if (now.master && !was.master && p.job) lifeAdd(s, p, 'job', `Known now as a master ${jobName(p.job, c).toLowerCase()}.`);
    if (p.partner && p.partner !== was.partner) {
      const q = byId(s, p.partner);
      if (q) lifeAdd(s, p, 'wed', ties.wedText(s, p, q));
    }
    if (p.settle !== was.settle) {
      const st = stOf(s, p);
      lifeAdd(s, p, 'move', now.clan !== was.clan ? `Went to live in ${st.name}, among the ${c.name}.` : st.founded > s.tick - DAY * 2 ? `Went with the settlers who founded ${st.name}.` : `Moved to ${st.name}.`);
    } else if (now.clan !== was.clan) lifeAdd(s, p, 'move', `${stOf(s, p).name} passed to the ${c.name}.`);
    if (now.rank !== was.rank) {
      if (now.rank) lifeAdd(s, p, 'rank', `Became ${now.rank}.`);
      else lifeAdd(s, p, 'rank', `No longer ${was.rank}.`);
    }
    if (now.surname && now.surname !== was.surname && age >= 1) lifeAdd(s, p, 'name', `Took the family name ${now.surname}, and was known as ${fullName(s, p)}.`);
    if (now.unfree && !was.unfree) lifeAdd(s, p, 'captive', `Taken captive and made to work for strangers in ${stOf(s, p).name}.`);
    else if (!now.unfree && was.unfree) lifeAdd(s, p, 'free', 'Freed from bondage.');
    if (now.outlaw && !was.outlaw) lifeAdd(s, p, 'outlaw', 'Fled to the woods and lived as an outlaw.');
    else if (!now.outlaw && was.outlaw) lifeAdd(s, p, 'outlaw', 'Came back from the outlaws.');
    if (now.reads && !was.reads) lifeAdd(s, p, 'read', 'Learned to read and write.');
    if (now.feud && now.feud !== was.feud) {
      const f = feudLines.get(lineOf(p));
      const told = ties.feudText(s, p, f);
      if (told) lifeAdd(s, p, 'feud', told);
      else if (!f.dead) lifeAdd(s, p, 'feud', `${cap1(hisHer(p))} family was drawn into a blood feud after ${f.a === lineOf(p) ? f.aName : f.bName} was killed.`);
    }
  }
}

// ---------- views ----------
const TASK_LABEL = {
  dues: 'Carrying grain to town',
  pray: 'Tending the shrine',
  pilgrim: 'On pilgrimage',
  scout: 'Scouting far from home', voyage: 'Away at sea',
  sleep: 'Sleeping', eat: 'Eating', follow: 'Following mother', wander: 'Wandering', play: 'Playing', socialize: 'By the fire',
  forage: 'Gathering berries', kindle: 'Fetching kindling', grind: 'Grinding grain', chop: 'Chopping wood', hunt: 'Hunting', fish: 'Fishing', till: 'Clearing a field', farm: 'Farming', hoe: 'Hoeing the crop', thresh: 'Threshing', hay: 'Making hay',
  haul: 'Carrying wood', build: 'Building', herd: 'Minding the flock', craft: 'At the forge', smelt: 'Smelting at the bloomery', spin: 'Spinning', plant: 'Planting trees', heal: 'Tending the sick and hurt', nurse: 'Nursing the sick', sew: 'Making clothes', pot: 'Firing pots', mine: 'Digging ore',
  raid: 'Off raiding', trade: 'Carrying goods to trade', street: 'Laying a street', road: 'Building a road', bridge: 'Building a bridge', wall: 'Building the city wall',
};
// a home's size on the map: 0 a poor cottage, 1 an ordinary house, 2 a wealthy family's
const houseTier = (w) => (w >= 70 ? 2 : w >= 15 ? 1 : 0);
const moodOf = (v) => (v == null ? null : v >= 75 ? 'thriving' : v >= 58 ? 'content' : v >= 42 ? 'getting by' : v >= 28 ? 'unhappy' : 'miserable');
const classOf = (w) => (w >= 60 ? 'wealthy' : w >= 20 ? 'comfortable' : w >= 5 ? 'modest' : 'poor');

// The economy screen: people, places and tribe groups. Built on request, not every tick.
// a road for the map: its route, and how much of it is built and paved (from this end)
function roadView(s, t) {
  const path = roadPath(s, t);
  if (!path) return null;
  const r = t.road;
  return { pts: path.map(([x, y]) => [+x.toFixed(1), +y.toFixed(1)]), len: +path.len.toFixed(1), f: r ? Math.min(1, r.done / r.len) : 0, p: r ? Math.min(1, r.paved / r.len) : 0 };
}
function economyView(s, clanId) {
  const live = livingClans(s);
  const popOf = (k) => s.settlements.reduce((n, t) => n + (t.clan === k.id ? t.pop : 0), 0);
  const c = s.clans[(clanId || 0) - 1] && live.includes(s.clans[clanId - 1]) ? s.clans[clanId - 1] : (live.some(isMine) ? live.filter(isMine) : live).slice().sort((a, b) => popOf(b) - popOf(a))[0] || s.clans[0];
  const sts = s.settlements.filter((t) => t.clan === c.id && t.pop);
  const ids = new Set(sts.map((t) => t.id));
  const adults = s.people.filter((p) => ids.has(p.settle) && ageYears(s, p) >= 16);
  const r1 = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, n]) => n >= 0.05).map(([g, n]) => [g, +n.toFixed(1)]));
  // people: classes by wealth, moods, the richest households, and what each trade earns
  const classes = { poor: 0, modest: 0, comfortable: 0, wealthy: 0 };
  const moods = { thriving: 0, content: 0, 'getting by': 0, unhappy: 0, miserable: 0 };
  const byJob = {};
  let charity = 0;
  for (const p of adults) {
    classes[classOf(p.wealth || 0)]++;
    if (p.alms > s.tick - DAY) charity++;
    if (p.content != null) moods[moodOf(p.content)]++;
    const j = p.job ? jobName(p.job, c) : 'None';
    byJob[j] = byJob[j] || { n: 0, women: 0, wealth: 0, content: 0, income: 0 };
    byJob[j].n++;
    if (p.sex === 'f') byJob[j].women++;
    byJob[j].wealth += p.wealth || 0;
    byJob[j].income += p.income || 0;
    byJob[j].content += p.content == null ? 50 : p.content;
  }
  const sorted = adults.slice().sort((a, b) => (b.wealth || 0) - (a.wealth || 0));
  const total = sorted.reduce((n, p) => n + (p.wealth || 0), 0);
  const top = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 10))).reduce((n, p) => n + (p.wealth || 0), 0);
  // land: who owns the fields of this people's places
  const land = (() => {
    if (!s.fieldOwner || !sts.some((t) => t.landShared)) return null;
    const own = landOwner(s), held = new Map();
    let fields = 0, common = 0;
    for (const k in s.fieldOwner) {
      const i = +k;
      if (s.tiles[i] !== T.FIELD || !ids.has(own[i])) continue;
      fields++;
      const o = s.fieldOwner[k];
      if (o > 0) held.set(o, (held.get(o) || 0) + 1);
      else common++;
    }
    if (!fields) return null;
    const house = new Set([c.ruler, ...(c.nobles || [])].filter(Boolean));
    let crown = 0;
    for (const [o, n] of held) if (house.has(o)) crown += n;
    const counts = adults.map((p) => held.get(p.id) || 0).sort((a, b) => b - a);
    const topL = counts.slice(0, Math.max(1, Math.ceil(counts.length / 10))).reduce((a, b) => a + b, 0);
    const harv = sts.reduce((n, t) => n + (t.harv || 0), 0), ten = sts.reduce((n, t) => n + (t.ten || 0), 0);
    return {
      fields, common, crown: c.techs.chiefdom ? crown : null,
      owners: counts.filter((n) => n > 0).length, landless: counts.filter((n) => n === 0).length,
      topShare: Math.round((100 * topL) / fields), tenancy: harv > 0 ? Math.round((100 * ten) / harv) : null,
      rent: sts.reduce((n, t) => n + (t.rent || 0), 0), sold: sts.reduce((n, t) => n + (t.landSold || 0), 0),
      biggest: [...held].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([o, n]) => {
        const q = byId(s, o);
        return q ? { name: q.name, fields: n, place: stOf(s, q).name, noble: house.has(o) } : null;
      }).filter(Boolean),
    };
  })();
  return {
    clan: c.id, name: c.name, color: c.color,
    clans: live.map((k) => ({ id: k.id, name: k.name, color: k.color })),
    people: {
      n: adults.length, classes, moods, charity, market: sts.some((t) => marketOf(s, t)), land,
      stage: econStage(c), stageName: STAGES[econStage(c)],
      owed: Math.round(adults.reduce((n, p) => n + Object.values(p.owes || {}).reduce((a, b) => a + b, 0), 0)),
      owing: adults.filter((p) => p.owes).length,
      kinHelp: sts.reduce((n, t) => n + (t.favour || 0), 0), feast: sts.reduce((n, t) => n + (t.feast || 0), 0),
      loans: Math.round(adults.reduce((n, p) => n + owedOf(p), 0)), borrowers: adults.filter((p) => p.loans).length, bound: adults.filter((p) => p.bond).length,
      lent: sts.reduce((n, t) => n + (t.lent || 0), 0), ration: sts.reduce((n, t) => n + (t.ration || 0), 0), store: sts.reduce((n, t) => n + Math.round(t.chest || 0), 0),
      topShare: total > 0 ? Math.round((top / total) * 100) : 0,
      richest: sorted.slice(0, 6).map((p) => ({ id: p.id, name: p.name, job: p.job ? jobName(p.job, c) : 'None', wealth: Math.round(p.wealth || 0), mood: moodOf(p.content), place: stOf(s, p).name })),
      jobs: Object.entries(byJob).map(([j, v]) => ({ job: j, n: v.n, women: Math.round((v.women / v.n) * 100), wealth: Math.round(v.wealth / v.n), income: +(v.income / v.n).toFixed(1), content: Math.round(v.content / v.n) })).sort((a, b) => b.income - a.income || b.wealth - a.wealth),
      rule: (() => {
        const r = rulerOf(s, c);
        const pi = s.people.filter((p) => ids.has(p.settle) && p.piety != null);
        const piety = pi.length ? pi.reduce((n, p) => n + p.piety, 0) / pi.length : null;
        return {
          title: r ? c.rulerTitle || 'Elder' : null, name: r ? r.name : null, trait: r ? c.rulerTrait : null,
          years: r ? Math.floor((s.tick - (c.rulerSince || 0)) / YEAR) : 0, age: r ? Math.floor(ageYears(s, r)) : 0,
          house: c.house || null, reign: c.reign || 0, tribute: c.techs.chiefdom ? c.tribute || 0 : null, nobles: (c.nobles || []).length,
          crown: crownView(s, c),
          god: godOf(s, c), piety: piety == null ? null : Math.round(piety),
          priests: s.people.filter((p) => ids.has(p.settle) && p.job === 'priest').length,
          lord: lordOf(s, c) ? lordOf(s, c).name : null, paid: c.lord && c.paid ? c.paid : null,
          subjects: tributaries(s, c).map((o) => o.name),
          allies: alliesOf(s, c).map((o) => {
            const rel = s.rel[relKey(c, o)];
            return { name: o.name, why: rel.why === 'marriage' ? 'by marriage' : rel.why === 'league' ? 'in a league' : rel.why === 'old' ? 'an old marriage' : 'sworn pact' };
          }),
          league: s.league ? (s.league.against === c.id ? { against: true, members: s.league.members.map((id) => s.clans[id - 1].name) } : s.league.members.includes(c.id) ? { foe: s.clans[s.league.against - 1].name } : null) : null,
          folk: folkName(s, folkOfClan(c)),
          captives: s.people.filter((p) => p.unfree && ids.has(p.settle)).length,
          steppe: !!c.steppe,
          climate: s.climate ? { kind: s.climate.kind, years: Math.max(1, Math.round((s.climate.until - s.tick) / YEAR)), since: Math.floor((s.tick - s.climate.at) / YEAR) } : null,
          strains: (c.stress || []).map((k) => STRESS[k]),
          tolls: Math.round(c.tolls || 0),
          estates: (() => { const e = sts.filter((x) => x.holder); return e.length ? { n: e.length, defiant: e.filter((x) => x.defiant).map((x) => x.name), free: e.filter((x) => x.freeLord).length } : null; })(),
          faith: (() => { const f = c.faith && faithById(s, c.faith); return f ? { name: f.name, god: f.god, prophet: f.old ? null : f.prophet, home: f.home || null, years: f.old ? null : Math.floor((s.tick - f.at) / YEAR) } : null; })(),
          horses: !!c.horses,
          outlaws: (s.bands || []).filter((b) => ids.has(b.home)).reduce((n, b) => n + (b.men || 0), 0),
          unrest: (() => {
            const big = sts.filter((x) => x.pop >= 12);
            if (!big.length) return null;
            const pop = big.reduce((n, x) => n + x.pop, 0), u = big.reduce((n, x) => n + (x.unrest || 0) * x.pop, 0) / pop;
            const worst = big.reduce((a, b) => ((b.unrest || 0) > (a.unrest || 0) ? b : a));
            return { avg: Math.round(u), word: unrestWord(u), worst: worst.name, worstU: Math.round(worst.unrest || 0), why: (worst.why || []).map((k) => GRIEF[k]), eased: c.easeUntil > s.tick };
          })(),
          shrines: s.buildings.filter((b) => b.built && ids.has(b.settle) && (b.type === 'shrine' || b.type === 'temple')).length,
        };
      })(),
      life: (() => {
        const d = demoOf(c), all = s.people.filter((p) => ids.has(p.settle)), ages = all.map((p) => ageYears(s, p));
        return {
          born: Math.round(d.born), died: Math.round(d.died),
          infant: d.born >= 3 ? Math.round((100 * d.infant) / d.born) : null,
          reach15: d.born >= 3 ? Math.max(0, Math.round(100 - (100 * d.child) / d.born)) : null,
          sickness: sickView(s, c, sts),
          life: d.died >= 3 ? Math.round(d.ageSum / d.died) : null,
          kids: d.mothers >= 1 ? +(d.kids / d.mothers).toFixed(1) : null,
          children: ages.filter((a) => a < 15).length, adults: ages.filter((a) => a >= 15 && a < 60).length, old: ages.filter((a) => a >= 60).length,
          spacing: nursingYears(c), wed: all.filter((p) => p.partner && ageYears(s, p) >= 16).length,
          // crowd diseases: which live in this people's cities, which it has met, which are loose in the world and it has not
          endemic: Object.keys(DISEASES).filter((k) => DISEASES[k].crowd).map((k) => ({ name: DISEASES[k].name, places: sts.filter((t) => t.endemic && t.endemic[k]).map((t) => t.name) })).filter((e) => e.places.length),
          never: Object.keys(DISEASES).filter((k) => (DISEASES[k].crowd || DISEASES[k].rats) && !metOf(s, c)[k] && looseAnywhere(s, k)).map((k) => DISEASES[k].name),
        };
      })(),
    },
    towns: sts
      .slice()
      .sort((a, b) => b.pop - a.pop)
      .map((t) => ({
        id: t.id, name: t.name, pop: t.pop, tier: tierOf(s, t), prosperity: t.prosperity == null ? null : t.prosperity, mood: moodOf(t.prosperity),
        wealth: t.wealth || 0, chest: Math.round(t.chest || 0), wage: t.wage || 0, unrest: t.pop >= 12 ? Math.round(t.unrest || 0) : null, unrestWord: unrestWord(t.unrest || 0), why: (t.why || []).map((k) => GRIEF[k]), riots: t.riots || 0, stage: stageOf(s, t), feast: t.feast || 0, servants: t.servants || 0, relief: Math.round(t.poorRelief || 0), folks: t.folkMix && (t.foreign || 0) >= 0.1 ? Object.entries(t.folkMix).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f, n]) => ({ name: folkName(s, +f), share: Math.round((100 * n) / Object.values(t.folkMix).reduce((x, y) => x + y, 0)) })) : null, unfree: t.unfree || 0, steppe: !!t.steppe, lord: t.holder ? { name: (byId(s, t.holder) || {}).name, defiant: !!t.defiant, free: !!t.freeLord, fields: t.estateFields || 0 } : null, faiths: t.fs && Object.keys(t.fs).length > 1 ? Object.entries(t.fs).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, x]) => ({ name: (faithById(s, +k) || {}).name, share: Math.round(x * 100) })) : null, clash: !!t.faithClash, keeper: (() => { const k = t.keeper && byId(s, t.keeper); return k ? k.name : null; })(), fest: feasting(s, t) ? t.feastName : null, salt: t.saltSrc || null, rare: Object.keys(t.lodes || {}).filter((k) => (k === 'amber' || k === 'dye') && RARE_OK[k](clanOfSt(s, t))), tradeTown: !!t.tradeTown, finery: t.finery > s.tick - DAY * 2, outlaws: (() => { const b = (s.bands || []).find((q) => Math.hypot(q.x - t.x, q.y - t.y) < 30); return b ? { men: b.men || 0, robbed: b.robbed || 0 } : null; })(), refugees: t.refugeesAt > s.tick - YEAR && t.refugees ? { n: t.refugees, from: t.refugeesFrom } : null, charcoal: Math.round(t.smelt || 0), woodFar: (t.chopD || 0) >= 18 ? Math.round(t.chopD) : 0, coldForge: (t.coldForge || 0) >= 4, struck: ['quake', 'locusts', 'storm', 'wildfire'].filter((k) => t[k] && s.tick - t[k] < YEAR).map((k) => ({ quake: 'an earthquake', locusts: 'locusts', storm: 'a great storm', wildfire: 'a wildfire' })[k]), reaping: t.reapCall > s.tick, dear: t.pop ? dearAt(s, t) : false, rebound: t.rebound > s.tick, keeps: t.pop && t.beasts && t.herd > 0 && !t.steppe ? { n: BEAST_KINDS.map((k) => [BEASTS[k].many, Math.round(t.beasts[k] || 0)]).filter(([, n]) => n > 0), oxen: clanOfSt(s, t).techs.plough ? Math.round(oxenFor(s, t, clanOfSt(s, t)) * 100) : null, hay: fieldAge(clanOfSt(s, t)) && t.hayFed != null ? Math.round(t.hayFed * 100) : null, starved: Math.round(t.starved || 0), killed: Math.round(t.killedLast || 0), care: Math.round((t.care || 0) * 100), stolen: t.stolen || 0 } : null, herds: t.pop && (t.herdIll || t.herdLoss || t.herdDead) ? { ill: t.herdIll ? HERD_ILLS[t.herdIll.k].name : null, down: t.herdLoss || t.herdIll ? Math.round((1 - herdNow(s, t)) * 100) : 0, years: t.herdLoss ? Math.max(1, Math.ceil((t.herdLoss.back - s.tick) / YEAR)) : 0, times: t.herdDead || 0, ban: !!t.herdBan } : null, wolves: t.herd > 0 ? { n: t.wolves || 0, killed: t.wolfKills || 0, bounty: !!t.bounty, thin: t.flockLoss && t.flockLoss.until > s.tick ? Math.round(t.flockLoss.f * 100) : 0 } : null, fireRules: !!t.fireRules, crossings: t.bridges || t.ferries ? { bridges: t.bridges || 0, ferries: t.ferries || 0, stone: !!(s.bridges && Object.values(s.bridges).some((b) => b.st === t.id && b.stone)) } : null, holy: t.pop ? (() => { const h = (s.holy || []).filter((q) => q.st === t.id).sort((a, b) => b.fame - a.fame)[0]; if (!h) return null; const now = h.n > 0, f = faithById(s, h.faith); return { name: h.name, kind: h.kind, fame: Math.round(h.fame), god: f ? f.god : null, n: now ? h.n : h.last ? h.last.n : 0, cured: now ? h.cured : h.last ? h.last.cured : 0, gifts: Math.round(now ? h.gifts : h.last ? h.last.gifts : 0), from: now ? h.from.length : h.last ? h.last.from || 0 : 0, now }; })() : null, sea: t.pop && (t.seaRaids || t.landing && t.landing.x >= 0 && s.seaAge) ? { raids: t.seaRaids || 0, ago: t.seaAt ? Math.floor((s.tick - t.seaAt) / YEAR) : null, watch: !!t.seaWatch, age: s.seaAge ? s.seaAge.name : null } : null, pilgrims: t.pop && (t.pilOut || t.pilLast) ? { n: (t.pilOut || t.pilLast).n, to: (t.pilOut || t.pilLast).to, now: !!t.pilOut } : null, monuments: t.pop && (t.barrow || t.henge) ? s.buildings.filter((b) => b.built && (b.type === 'barrow' || b.type === 'mound' || b.type === 'henge') && (b.settle === t.id || (b.type !== 'henge' && Math.hypot(b.x - t.x, b.y - t.y) < 12))).map((b) => ({ kind: b.type, who: b.who || null, gather: b.type === 'henge' && clanOfSt(s, t).gatherAt > s.tick })).slice(0, 4) : null, burned: t.burned || 0, burning: !!t.blaze, feuds: (s.feuds || []).filter((f) => f.at === t.id).map((f) => ({ a: f.aName, b: f.bName, n: f.n })), custom: t.pop ? customOf(clanOfSt(s, t)) : null, readers: t.pop && clanOfSt(s, t).techs.writing ? (() => { const g = s.people.filter((p) => p.settle === t.id && ageYears(s, p) >= 12); return g.length ? Math.round((100 * g.filter((p) => p.reads).length) / g.length) : 0; })() : null, shed: (() => { const now = (t.reaped || 0) + (t.shed || 0), last = (t.reapedLast || 0) + (t.shedLast || 0); return now >= 40 ? Math.round((100 * (t.shed || 0)) / now) : last >= 40 ? Math.round((100 * (t.shedLast || 0)) / last) : 0; })(), cheap: t.pp && t.pp < 0.9 ? Math.round((1 - t.pp) * 100) : 0, kinHelp: t.favour || 0, ration: t.ration || 0, lent: t.lent || 0, alms: Math.round(t.alms || 0), pubPay: Math.round(t.pubPay || 0), rent: t.landShared ? t.rent || 0 : null, tenancy: t.landShared ? t.tenancy ?? null : null, market: marketOf(s, t), takings: r1(t.takings), land: t.cap || 0, game: t.gameShare ?? null, wild: t.pop ? (() => { const hs = (s.herds || []).filter((h) => Math.hypot(h.x - t.x, h.y - t.y) < HERD_NEAR), pk = packNear(s, t.x, t.y); return hs.length || pk ? { deer: hs.filter((h) => h.k === 'deer').length, cattle: hs.filter((h) => h.k === 'aurochs').length, pack: pk ? pk.n : 0, gone: !!s.aurochsGone } : null; })() : null, mines: Object.keys(t.lodes || {}).filter((k) => (k === 'copper' && clanOfSt(s, t).techs.copper) || (k === 'tin' && clanOfSt(s, t).techs.bronze) || (k === 'iron' && clanOfSt(s, t).techs.iron)), bronze: t.tinWant ? !!t.bronzeOk : null, endemic: Object.keys(t.endemic || {}).map((k) => ({ name: DISEASES[k].name, dead: (t.endemicDead || {})[k] || 0 })), soilLost: t.soilLost || 0, infields: t.pop ? infieldCount(s, t) : 0, farming: t.pop ? farmWord(clanOfSt(s, t)) : null, salty: t.salty || 0, saltLost: t.saltLost || 0, barley: !!t.barley, woods: t.woods ?? null, floods: t.floods || 0, mended: t.mended || 0, fellOld: t.fellOld || 0, guild: !!t.guild, uni: !!t.uni, monk: !!t.monk, gateAlms: Math.round(t.gateAlms || 0), castle: !!t.castle, cathedral: t.cathedral ? 100 : (() => { const b = s.buildings.find((q) => q.settle === t.id && q.type === 'cathedral' && !q.built); return b ? Math.round(100 * Math.min(1, b.work / (b.slow || 48))) : null; })(), drawn: t.drawn || 0, foul: t.pop ? Math.round((urbanOf(s, t) - 1) * 100) : 0, summer: t.pop && t.summer ? { far: Math.round(Math.hypot(t.summer.x - t.x, t.summer.y - t.y)), up: !!summerOn(s, t) } : null, kin: Object.entries(t.ties || {}).filter(([, v]) => v >= 1).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => (s.settlements[k - 1] || {}).name).filter(Boolean), fishLow: !!t.fishLow, crowd: t.cap ? Math.round(crowdOf(s, t) * 100) : 0, cap: Math.round(storeCap(s, t)), rot: Math.round(t.rotDay || 0), granary: !!t.granary, grain: Math.round(Math.min(t.food, t.grain || 0)), arms: t.armsWant ? { have: Math.round(t.arms || 0), want: t.armsWant, made: t.armsMadeDay || 0 } : null, metal: t.smeltedDay || t.metal >= 1 ? { n: Math.round(t.metal || 0), made: t.smeltedDay || 0 } : null, cloth: clanOfSt(s, t).techs.weaving ? { fibre: Math.round(t.fibre || 0), yarn: Math.round(t.yarn || 0), spun: t.spunDay || 0, woven: t.wovenDay || 0 } : null, ground: t.groundDay || 0, milled: t.milled ? { n: t.milledDay || 0, at: t.milled === t.id ? null : (s.settlements[t.milled - 1] || {}).name } : null, ale: t.aleDay >= 0.05, diet: t.diet ? Object.entries(t.diet).filter(([, v]) => v >= 0.03).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ k, n: Math.round(v * 100) })) : null, poorDiet: !!t.poorDiet, made: r1(t.made), use: r1(t.use), imp: r1(t.imp), exp: r1(t.exp), short: t.short || [],
        stock: Object.fromEntries(GOODS.map((g) => [g, Math.floor(t[g] || 0)])),
        price: Object.fromEntries(GOODS.map((g) => [g, +(priceOf(t, g) / BASE_PRICE[g]).toFixed(2)])),
        traders: s.people.filter((p) => p.settle === t.id && p.job === 'trader').length, trips: t.trips || 0,
        left: t.left || 0,
        outbreak: t.outbreak ? { name: DISEASES[t.outbreak.k].name, ill: s.people.filter((p) => p.settle === t.id && p.sick).length, dead: t.outbreak.dead, ...outbreakNow(s, t) } : null,
      })),
    country: c.econ
      ? { relations: live.filter((k) => k !== c).map((k) => {
          const r = (s.rel || {})[relKey(c, k)] || { t: 0, raids: 0, taken: 0 };
          const trade = c.econ.partners.includes(k.name);
          return { name: k.name, color: k.color, tension: Math.round(r.t * 100), raids: r.raids, taken: r.taken, state: r.t >= 0.6 ? 'hostile' : r.t >= 0.35 ? 'wary' : trade ? 'trading' : s.ownMaps && !(c.met && c.met[k.id]) && !r.raids ? 'never met' : 'at peace' };
        }),
        made: r1(c.econ.made), use: r1(c.econ.use), imp: r1(c.econ.imp), exp: r1(c.econ.exp), partners: [...new Set(c.econ.partners)], wealth: Math.round(c.econ.wealth), prosperity: c.econ.prosperity, barter: !!c.techs.barter, coin: !!c.techs.coinage, coinFine: c.techs.coinage ? Math.round(coinOf(c) * 100) : null, colonies: (s.colonies || []).filter((k) => k.clan === c.id && k.state !== 'lost').map((k) => ({ name: k.name, land: k.lname, pop: k.pop, towns: k.towns || 1, lead: k.lead || null, free: k.state === 'free', years: Math.round((s.tick - k.at) / YEAR) })), lands: landsView(s, c), debased: c.debased || 0, recoined: c.recoined || 0, cap: Math.round(tradeCap(c)), land: Math.round(c.cap || 0), pop: c.capPop || 0 }
      : null,
    goods: GOODS,
    faiths: faithsView(s, c),
  };
}
// the Faiths page: what the shown people believe and the feasts of its year, and every faith in the world
function faithsView(s, c) {
  const live = livingClans(s), god = godOf(s, c), own = faithOfClan(s, c), sts = s.settlements.filter((t) => t.clan === c.id && t.pop && !t.nomad);
  const years = (t) => Math.floor((s.tick - t) / YEAR), yr = Math.floor(s.tick / YEAR);
  const count = new Map(), places = new Map();
  for (const t of s.settlements) {
    if (!t.pop) continue;
    const fs = t.fs && Object.keys(t.fs).length ? t.fs : { [(clanOfSt(s, t).faith) || 0]: 1 };
    for (const [k, x] of Object.entries(fs)) {
      count.set(+k, (count.get(+k) || 0) + x * t.pop);
      if (x >= 0.5) places.set(+k, (places.get(+k) || 0) + 1);
    }
  }
  const all = s.people.length || 1;
  const info = godInfo(god), names = { hunger: 'hunger', sickness: 'sickness', war: 'war', cold: 'cold winters', drought: 'drought' };
  return {
    god, name: own.old ? null : own.name, others: c.gods || [], trust: Math.round(trustOf(c)), trustWord: trustWord(trustOf(c)),
    helps: info ? info.helps.map((k) => names[k]) : null,
    woe: c.woe && years(c.woe.at) < 15 ? { what: names[c.woe.k], years: years(c.woe.at) } : null, turned: c.turned || 0,
    feasts: feastsOf(god).map((f) => {
      const at = sts.filter((t) => t.feastSeason === f.season && t.feastUntil > s.tick - YEAR);
      return { season: SEASONS[f.season], name: f.name, great: f.great, now: at.some((t) => feasting(s, t)), next: (f.season - seasonOf(s) + 4) % 4 };
    }),
    keepers: sts.filter((t) => t.keeper && byId(s, t.keeper)).map((t) => ({ id: t.keeper, name: byId(s, t.keeper).name, place: t.name })),
    shrineless: sts.filter((t) => !t.keeper).length,
    stance: Object.entries(c.stance || {}).map(([k, q]) => ({ name: (faithById(s, +k) || {}).name, ban: q.ban, years: years(q.since), dead: q.dead })).filter((q) => q.name),
    world: faithsOf(s).map((f) => ({
      name: f.old ? cap1(f.god) : cap1(f.name), god: f.god, old: !!f.old, badge: f.id, share: Math.round((100 * (count.get(f.id) || 0)) / all), people: Math.round(count.get(f.id) || 0), places: places.get(f.id) || 0,
      peoples: live.filter((o) => o.faith === f.id).map((o) => o.name), prophet: f.old ? null : f.prophet, home: f.home || null, years: f.old ? null : years(f.at), martyrs: f.martyrs || 0,
      holy: (s.holy || []).filter((h) => h.faith === f.id).sort((a, b) => b.fame - a.fame).slice(0, 2).map((h) => h.name),
    })).filter((f) => f.people >= 1).sort((a, b) => b.people - a.people),
    year: yr + 1,
  };
}

// a life as the person card tells it: their own story, with the great events of their home woven in
// (lines of the chronicle that name the place they lived in, while they lived there)
const LIFE_MARKS = new Set(['war', 'plague', 'famine', 'rule', 'legend', 'found', 'land', 'unrest', 'build', 'move']);
function lifeView(s, p, endTick) {
  const out = [];
  const yr = (t) => Math.floor(t / YEAR) + 1, ageAt = (t) => Math.max(0, Math.floor((t - p.born) / YEAR));
  const L = p.life || [];
  for (const [t, kind, text] of L) out.push({ t, year: yr(t), age: ageAt(t), kind, text });
  if (p.born >= 0 && (!L.length || L[0][1] !== 'born')) out.unshift({ t: p.born, year: yr(p.born), age: 0, kind: 'born', text: `Born in year ${yr(p.born)}.` });
  // the places they lived, from the story (moves), and since when
  const homes = [];
  let at = L.length && L[0][1] === 'born' ? /^Born in (.+?) to /.exec(L[0][2]) : null;
  homes.push({ name: at ? at[1] : null, from: p.born });
  for (const [t, kind, text] of L) if (kind === 'move') {
    const m = /(?:to live in|founded|Moved to) ([^,.]+)/.exec(text);
    if (m) homes.push({ name: m[1], from: t });
  }
  if (!homes[0].name) homes[0].name = homes.length > 1 ? null : (s.settlements[(p.settle || 1) - 1] || {}).name;
  const marks = histOf(s).marks;
  const end = endTick ?? s.tick;
  let n = 0;
  for (let i = marks.length - 1; i >= 0 && n < 12; i--) {
    const [, kind, text, t] = marks[i];
    if (t == null || t < p.born || t > end || !LIFE_MARKS.has(kind) || typeof text !== 'string') continue;
    let home = null;
    for (const h of homes) if (h.from <= t) home = h.name;
    if (!home || !text.includes(home)) continue;
    out.push({ t, year: yr(t), age: ageAt(t), kind: 'world', text: `${text}.`.replace(/\.\.$/, '.') });
    n++;
  }
  out.sort((a, b) => a.t - b.t);
  return out.map(({ t, ...e }) => e);
}
// who to follow next when a life ends: the children first (eldest first), then the partner, then
// brothers and sisters, then grandchildren
function heirsOf(s, p) {
  const out = [], seen = new Set();
  const add = (q, rel) => {
    if (q && !seen.has(q.id) && q.id !== p.id) {
      seen.add(q.id);
      out.push({ id: q.id, name: fullName(s, q), rel, age: Math.floor(ageYears(s, q)) });
    }
  };
  const kids = s.people.filter((q) => q.mother === p.id || q.father === p.id).sort((a, b) => a.born - b.born);
  for (const q of kids) add(q, q.sex === 'f' ? 'daughter' : 'son');
  add(byId(s, p.partner), p.sex === 'f' ? 'husband' : 'wife');
  if (p.mother || p.father) for (const q of s.people) if ((p.mother && q.mother === p.mother) || (p.father && q.father === p.father)) add(q, q.sex === 'f' ? 'sister' : 'brother');
  const kidIds = new Set(kids.map((q) => q.id));
  for (const q of s.people) if (kidIds.has(q.mother) || kidIds.has(q.father)) add(q, q.sex === 'f' ? 'granddaughter' : 'grandson');
  // a whole line can die out while grandchildren of a dead child live on: look one step further back
  if (!out.length) {
    const deadKids = [...graves.values()].filter((g) => g.p.mother === p.id || g.p.father === p.id).map((g) => g.p.id);
    const dk = new Set(deadKids);
    for (const q of s.people) if (dk.has(q.mother) || dk.has(q.father)) add(q, q.sex === 'f' ? 'granddaughter' : 'grandson');
  }
  return out.slice(0, 6);
}
// the card for someone who has died, or gone over the sea
function graveView(s, id) {
  const g = graves.get(id);
  if (!g) return null;
  const p = g.p;
  return {
    id: p.id, dead: true, gone: g.gone, name: fullName(s, p), sex: p.sex, age: g.age, cause: g.cause, how: g.cause ? `${deathText(g.cause)}.` : null, children: p.children,
    year: Math.floor(g.at / YEAR) + 1, born: Math.floor(Math.max(0, p.born) / YEAR) + 1,
    life: lifeView(s, p, g.at), heirs: heirsOf(s, p),
  };
}
// someone worth following: a ruler, a regent, a lord, a fighter, or whoever has lived the fullest life
function pickLife(s, after) {
  const mine = s.peopled ? s.people.filter((p) => isMine(kp(s, p))) : s.people;
  const pool = mine.length ? mine : s.people;
  const score = (p) => {
    const c = kp(s, p), a = ageYears(s, p);
    if (a < 14) return -1;
    return (c.ruler === p.id ? 40 : 0) + (c.regent === p.id ? 25 : 0) + ((c.nobles || []).includes(p.id) ? 8 : 0) + (p.deeds || 0) * 2 + (p.life ? p.life.length : 0) + (p.partner ? 2 : 0) + Math.min(10, p.children || 0) + (p.prophet ? 20 : 0) + (p.outlaw ? 6 : 0) + ties.drama(s, p);
  };
  const ranked = pool.map((p) => [p, score(p)]).filter(([, v]) => v >= 0).sort((a, b) => b[1] - a[1] || a[0].id - b[0].id).slice(0, 12).map(([p]) => p.id);
  if (!ranked.length) return null;
  const i = ranked.indexOf(after);
  return ranked[(i + 1) % ranked.length];
}

function personView(s, p) {
  const m = p.mother && byId(s, p.mother), f = p.father && byId(s, p.father), partner = p.partner && byId(s, p.partner);
  return {
    id: p.id, name: fullName(s, p), byname: patronOf(s, p), sex: p.sex, age: ageYears(s, p), hunger: p.hunger, health: p.health,
    task: p.task ? (p.task.asleep ? 'Sleeping' : p.task.court ? 'Walking out at dusk with a sweetheart' : p.task.supper ? 'Eating supper' : p.task.abed ? 'Lying sick in bed' : p.task.hearth ? (stOf(s, p).pop >= TOWN_HEARTH && p.home ? 'Sitting by the door at dusk' : 'By the fire at dusk') : p.task.tend ? 'Milking and feeding the beasts' : p.task.type === 'farm' && p.task.i != null && s.tiles[p.task.i] === T.FIELD ? (s.res[p.task.i] >= 100 ? 'Reaping and binding sheaves' : s.res[p.task.i] === 0 ? (kp(s, p).techs.plough ? 'Ploughing and sowing' : 'Digging and sowing') : 'Farming') : p.task.type === 'hunt' ? (kp(s, p).techs.archery ? 'Hunting with a bow' : 'Hunting with a spear') : TASK_LABEL[p.task.type]) : 'Idle',
    mother: m ? fullName(s, m) : null, father: f ? fullName(s, f) : null, partner: partner ? fullName(s, partner) : null,
    children: p.children, gen: p.gen, pregnant: p.pregnantUntil > 0, home: !!p.home,
    settlement: stOf(s, p).name, clan: s.clans[stOf(s, p).clan - 1].name,
    sick: p.sick ? DISEASES[p.sick.k].name : null, sickNote: sickNote(s, p), pulled: p.pulled || 0, tends: (() => { const q = p.tends && byId(s, p.tends); return q && isAbed(q) ? q.name : null; })(),
    hurt: hurtNow(s, p) ? `${p.hurt.until < 0 ? 'lame for life' : 'mending'}: ${p.hurt.k}` : null,
    had: Object.keys(p.immune || {}).filter((k) => DISEASES[k]).map((k) => DISEASES[k].name),
    wealth: Math.round(p.wealth || 0), standing: classOf(p.wealth || 0), mood: moodOf(p.content),
    owes: Math.round(owedOf(p)),
    reads: kp(s, p).techs.writing && ageYears(s, p) >= 7 ? !!p.reads : null,
    raised: p.foster ? `Raised by ${p.sex === 'f' ? 'her' : 'his'} ${p.fosterWord || 'kin'}` : p.foster === 0 && ageYears(s, p) < 14 ? 'An orphan with no kin, raised by the village' : null,
    dowry: p.dowry ? `Brought a dowry of ${p.dowry}` : p.bridePrice ? (p.sex === 'm' ? `Paid a bride price of ${p.bridePrice}` : `Her family received a bride price of ${p.bridePrice}`) : null,
    feud: (() => { const f = s.feuds && s.feuds.find((f) => f.a === lineOf(p) || f.b === lineOf(p)); return f ? `${p.sex === 'f' ? 'Her' : 'His'} family is in a blood feud (the killing of ${f.a === lineOf(p) ? f.aName : f.bName}): ${f.n} dead so far` : null; })(), bound: (() => { const q = p.bond && byId(s, p.bond); return q ? q.name : null; })(),
    land: (() => {
      let n = 0;
      if (s.fieldOwner) for (const k in s.fieldOwner) if (s.fieldOwner[k] === p.id && s.tiles[+k] === T.FIELD) n++;
      return n;
    })(),
    job: p.outlaw ? 'Outlaw' : p.job ? jobName(p.job, kp(s, p)) : ageYears(s, p) < 16 ? (ageYears(s, p) >= 13 && prenticeOf(s, p) ? `Apprentice ${jobName(prenticeOf(s, p), kp(s, p)).toLowerCase()}` : ageYears(s, p) >= 6 ? 'Helps the family' : 'Too young to work') : 'None yet', skill: p.job ? ((p.xp || 0) > 60 ? 'master' : (p.xp || 0) > 20 ? 'skilled' : 'learning') : null,
    rank: (() => {
      const c = kp(s, p);
      if (p.claim && c.ruler !== p.id && s.clans[p.claim.c - 1]) return `In exile, claiming the rule of the ${s.clans[p.claim.c - 1].name}`;
      if (c.ruler === p.id) return c.regent ? `Young ${(c.rulerTitle || 'Chief').toLowerCase()} of the ${c.name}, ruled for by a regent` : `${c.rulerTitle || 'Elder'} of the ${c.name} (${c.rulerTrait})`;
      if (c.regent === p.id) return `Regent of the ${c.name} (${c.rulerTrait})`;
      if (p.estate && s.settlements[p.estate - 1] && s.settlements[p.estate - 1].holder === p.id) return `Lord of ${s.settlements[p.estate - 1].name}`;
      if ((c.nobles || []).includes(p.id)) return `Of the house of ${c.house}`;
      if (stOf(s, p).keeper === p.id) return `Keeper of the shrine at ${stOf(s, p).name}`;
      return null;
    })(),
    piety: p.piety == null ? null : p.piety >= 70 ? 'devout' : p.piety >= 45 ? 'faithful' : p.piety >= 25 ? 'lukewarm' : 'doubting',
    life: lifeView(s, p), ties: ties.view(s, p),
  };
}

// where each crowned ruler lives: settlement id -> title
function seatsOf(s) {
  const seats = {};
  for (const c of s.clans) {
    if (!c.ruler || !c.techs.chiefdom) continue;
    const r = byId(s, c.ruler);
    if (r && r.settle && c.rebelOf) seats[r.settle] = `rival ${c.rulerTitle || 'Chief'} ${r.name}`;
    else if (r && r.settle) seats[r.settle] = c.regent ? `young ${c.rulerTitle || 'Chief'} · regent ${(regentOf(s, c) || {}).name || ''}` : c.rulerTitle || 'Chief';
  }
  return seats;
}
// what a place is suffering, for the map (read only): hunger, a dearth on its land, unrest and riot,
// refugees lately taken in (and from where), families without a roof
function woeView(s, t) {
  const dear = (s.dearths || []).some((d) => d.until > s.tick && Math.hypot(d.x - t.x, d.y - t.y) < d.r);
  const took = t.refugeesAt > s.tick - DAY * 2 && t.refugees ? [t.refugees, t.refugeesFrom || ''] : null;
  const w = { hungry: !!t.hungry, dear, unrest: Math.round(t.unrest || 0), riot: !!(t.riotAt && s.tick - t.riotAt < DAY), took, fled: !!(t.fledAt && s.tick - t.fledAt < DAY * 2), homeless: t.homeless || 0 };
  const fest = feasting(s, t), locust = !!(t.locusts && s.tick - t.locusts < DAY * 3);
  const head = t.pop ? (t.wealth || 0) / t.pop : 0, rich = t.pop >= 5 && !t.nomad ? (head >= 12 ? 2 : head < 3.5 ? -1 : 0) : 0;
  if (fest) w.fest = t.feastSeason === 3 ? 2 : 1; // 2: midwinter, round a great fire
  if (locust) w.locust = true;
  if (rich) w.rich = rich;
  return w.hungry || dear || w.unrest >= 20 || w.riot || took || w.fled || w.homeless || fest || locust || rich ? w : null;
}
// how a people is ruled, for the map (read only): the ruler's title, a child on the seat with a regent,
// the faith of the realm, and the state of its coin
function ruleView(s, c) {
  const ru = byId(s, c.ruler), f = c.faith && faithById(s, c.faith);
  return {
    title: c.rulerTitle || 'Chief',
    child: !!(ru && ageYears(s, ru) < 16) || !!c.regent,
    faith: f ? [f.id, f.god, f.name, f.old ? 1 : 0] : null,
    coin: c.techs.coinage ? (c.debasedAt > s.tick - YEAR * 2 ? 'clipped' : (c.coinFine ?? 1) < 0.85 ? 'worn' : 'good') : null,
  };
}

// asleep under their own roof: at home, inside the walls (the house hides them from view)
function indoors(p, homes) {
  const b = p.home && homes.get(p.home);
  return !!b && Math.abs(p.x - (b.x + 0.5)) < 0.8 && Math.abs(p.y - (b.y + 0.5)) < 0.8;
}

function snapshot(s) {
  let homesBuilt = null;
  const seats = seatsOf(s);
  const yards = yardsOf(s);
  const holyFameOf = new Map((s.holy || []).map((h) => [h.b, Math.round(h.fame)]));
  const rulers = new Set(s.clans.filter((c) => c.techs.chiefdom).map((c) => c.ruler).filter(Boolean)); // elders wear no crown
  const nobleSet = new Set(s.clans.flatMap((c) => c.nobles || []).concat(s.settlements.filter((t) => t.pop && t.holder).map((t) => t.holder)));
  const warOf = new Map((s.raids || []).map((r) => [r.id, r]));
  const illAt = new Set(s.people.filter((p) => p.home && isAbed(p)).map((p) => p.home)); // the houses with someone sick in bed
  // the side panel follows the largest tribe group; the tech screen can show any of them
  const clanPop = (c) => s.settlements.filter((t) => t.clan === c.id).reduce((n, t) => n + t.pop, 0);
  const live = livingClans(s);
  const pool = live.some(isMine) ? live.filter(isMine) : live;
  const main = pool.length ? pool.reduce((a, b) => (clanPop(b) > clanPop(a) ? b : a)) : s.clans[0];
  const view = (c) => {
    const r = c.research && BY_ID[c.research.id];
    const known = TECHS.filter((t) => c.techs[t.id]);
    return {
      clan: c.id, name: c.name, color: c.color, alive: live.includes(c), pop: clanPop(c),
      research: r ? { id: r.id, name: r.name, desc: r.desc, cost: Math.round(costOf(s, c, r)), progress: Math.min(costOf(s, c, r), c.research.progress), era: r.era, far: costOf(s, c, r) > r.cost } : null,
      known: known.map((t) => t.id),
      insight: Object.fromEntries(openOf(c).filter((t) => c.insight[t.id]).map((t) => [t.id, Math.min(1, c.insight[t.id] / t.cost)])),
      era: ERAS[known.reduce((n, t) => Math.max(n, t.era), 0)],
      knowledge: c.knowledge,
    };
  };
  const mv = view(main);
  const mineL = s.peopled ? minePeople(s) : s.people, mineN = mineL.length;
  const ownPlaces = s.peopled ? s.settlements.filter((t) => isMine(clanOfSt(s, t))) : s.settlements;
  const adults = mineL.filter((p) => ageYears(s, p) >= 16).length;
  // what the largest group's people do for a living, and what it has in store
  const jobs = {}, jobIO = {};
  for (const p of s.people) {
    if (!p.job || s.settlements[p.settle - 1].clan !== main.id) continue;
    const n = jobName(p.job, main);
    jobs[n] = (jobs[n] || 0) + 1;
    jobIO[n] = JOB_IO[p.job];
  }
  const g = goodsOf(s, main), delta = main.goodsDelta || {};
  const cp = clanPop(main);
  const shortSet = new Set();
  if (main.techs.fire && g.wood < cp * 0.2) shortSet.add('firewood');
  if (main.techs.hides && g.clothes < cp * 0.5) shortSet.add('clothes');
  if (main.techs.pottery && g.pots < cp * 0.3) shortSet.add('pots');
  if (main.techs.knapping && g.tools < cp * 0.15) shortSet.add('tools');
  const known = { food: true, wood: true, tools: !!main.techs.knapping, hides: !!main.techs.hides || g.hides > 0, clothes: !!main.techs.hides, pots: !!main.techs.pottery, ore: !!main.techs.mining, stone: !!main.techs.masonry, tin: !!main.techs.bronze || g.tin > 0, salt: g.salt >= 1, amber: g.amber >= 0.5, dye: g.dye >= 0.5, horses: g.horses >= 1 };
  const stores = GOODS.filter((k) => known[k]).map((k) => ({ k, n: Math.floor(g[k]), d: Math.round(delta[k] || 0), short: shortSet.has(k === 'wood' ? 'firewood' : k) }));
  // what each household has saved, for sizing homes on the map
  const homeWealth = new Map();
  for (const p of s.people) if (p.home) homeWealth.set(p.home, (homeWealth.get(p.home) || 0) + (p.wealth || 0));
  return {
    grain: s.grainLands || null, // wild grain stands: one can appear where the band settles
    seed: s.seed, tick: s.tick, ahead: milesAhead(s), day: dayOf(s), year: Math.floor(s.tick / YEAR) + 1, tod: timeOfDay(s), night: isNight(s),
    W, H, fire: s.settlements[0],
    pop: mineN, world: s.people.length, joined: s.joined || 0, adults, children: mineN - adults, born: s.born, died: s.died, peak: s.peak, generation: s.generation,
    food: ownPlaces.reduce((n, t) => n + t.food, 0), wood: ownPlaces.reduce((n, t) => n + t.wood, 0), knowledge: s.knowledge, faith: s.faith, faithRate: s.faithRate || 0,
    places: ownPlaces.filter((t) => t.pop).length,
    others: s.peopled ? { peoples: live.filter((c) => !isMine(c)).length, people: s.people.length - mineN } : null,
    settlements: s.settlements.map((t) => ({ id: t.id, name: t.name, x: t.x, y: t.y, pop: t.pop, peak: t.peak, tier: t.pop ? tierOf(s, t) : 'ruins', plan: t.pop ? planOf(s, t) : null, clan: t.clan, parent: t.parent, food: Math.floor(t.food), fire: !!clanOfSt(s, t).techs.fire, roads: !!clanOfSt(s, t).techs.roads, style: homeStyle(clanOfSt(s, t)), nomad: !!t.nomad, song: Culture.tonight(s, t), steppe: !!t.steppe, clamp: t.pop && t.clamp ? t.clamp : null, trail: t.nomad ? t.trail || [] : null, herd: Math.min(60, t.herd || 0), beasts: t.beasts ? BEAST_KINDS.map((k) => Math.round(t.beasts[k] || 0)) : null, herdIll: t.pop && t.herdIll ? { k: t.herdIll.k, p: +Math.min(1, (s.tick - t.herdIll.at) / Math.max(1, t.herdIll.until - t.herdIll.at)).toFixed(2), f: t.herdIll.f } : null, needFire: t.pop && t.needFire > s.tick, pasture: (t.pop && grazeAt(s, t)) || t.pasture || null, shieling: t.pop && summerOn(s, t) ? [t.summer.x, t.summer.y] : null, prosperity: t.prosperity == null ? null : t.prosperity, sick: t.pop && t.outbreak ? DISEASES[t.outbreak.k].name : null, raided: !!(t.pop && t.raided && s.tick - t.raided < DAY), built: t.pop && t.streets ? Object.entries(t.streets).map(([i, v]) => +i * 4 + v) : [], wall: t.pop && t.wallR && (t.wallDone || t.oldWall) ? { r: t.wallR, f: Math.min(1, (t.wallDone || 0) / wallLen(t.wallR)), old: t.oldWall || 0 } : null, road: roadView(s, t), oldRoad: oldRoadView(t), seat: t.pop ? seats[t.id] || null : null, stalls: t.pop && !t.nomad && stageOf(s, t) === 3 && t.pop >= 15 ? Math.min(8, 2 + Math.floor(t.pop / 15)) : 0, conquered: t.conquered && s.tick - t.conquered.at < DAY * 2 ? t.conquered.by : null, woe: t.pop ? woeView(s, t) : null })),
    // raids under way: from, to, fighting, kind (0 war band, 1 army, 2 siege), where the men are now (their middle), how many, whose
    raids: (() => {
      const live = (s.raids || []).filter((r) => !r.done);
      if (!live.length) return [];
      const at = new Map();
      for (const p of s.people) if (p.task && p.task.type === 'raid') at.set(p.id, p);
      return live.map((r) => {
        let x = 0, y = 0, n = 0;
        for (const id of r.party || []) {
          const p = at.get(id);
          if (!p) continue;
          x += p.x;
          y += p.y;
          n++;
        }
        return [r.from, r.to, r.battle || r.siege ? 1 : 0, r.siege ? 2 : r.army ? 1 : 0, n ? +(x / n).toFixed(1) : null, n ? +(y / n).toFixed(1) : null, n, r.clan, r.host ? r.hold : null];
      });
    })(),
    bands: (s.bands || []).map((b) => [+b.x.toFixed(1), +b.y.toFixed(1), b.men || 0]),
    sieges: (s.raids || []).filter((r) => r.siege && !r.done).map((r) => { const t = s.settlements[r.to - 1], as = r.siege.assault; return [t.x, t.y, ringOf(t) + 2.5, r.siege.day, as && s.tick < as.until ? as.a : null, as && s.tick < as.until && as.rams ? 1 : 0, +Math.min(1, t.food / Math.max(1, t.pop * 12)).toFixed(2), t.name, r.clan, ringOf(t)]; }),
    // wars going on: attackers, defenders, aim, target place id, its name, x, y, years, how it stands, the attackers' seat x, y
    wars: (s.wars || []).map((w) => { const tg = s.settlements[w.target - 1], st = seatOf(s, s.clans[w.a - 1]) || tg; return [w.a, w.b, w.goal, w.target, tg.name, tg.x, tg.y, +((s.tick - w.at) / YEAR).toFixed(1), w.score, st.x, st.y]; }),
    // fields of famous battles, pointed out for generations: x, y, name, years ago, the winners
    fields: (s.famous || []).filter((f) => s.tick - f.tick < YEAR * 80).map((f) => [f.x, f.y, f.name, +((s.tick - f.tick) / YEAR).toFixed(1), f.w]),
    fallen: (s.fallen || []).map((f) => [f[0], f[1], f[2], f[3], +((s.tick - f[4]) / DAY).toFixed(2), f[5]]),
    alert: s.hist && s.hist.marks.length ? s.hist.marks[s.hist.marks.length - 1] : null, // the corner widget flashes for these
    // battles: x, y, state (1 fighting, 2 the attackers won, 3 they lost), id, stage (0 forming, 1 volleys, 2 the lines meet, 3 rout),
    // the attackers' line x, y, attackers' people, defenders' people, attackers and defenders still standing, the place, the ground
    battles: (s.raids || []).filter((r) => r.battle && r.battle.meleeAt != null && (!r.done || s.tick - r.battle.until < 60)).map((r) => {
      const b = r.battle, t = s.settlements[r.to - 1];
      const stage = s.tick >= b.breakAt ? 3 : s.tick >= b.meleeAt ? 2 : s.tick >= b.at + BATTLE_FORM ? 1 : 0;
      return [b.x, b.y, r.done ? (r.won ? 2 : 3) : 1, r.id, stage, b.ax, b.ay, r.clan, t.clan, b.n0[0] - b.lostA - (b.yA || 0), b.n0[1] - b.lostD - (b.yD || 0), b.field ? b.field.near : t.name, groundWord(b.g), b.won ? 1 : 0, b.live ? [+Math.max(0, b.live.m[0]).toFixed(2), +Math.max(0, b.live.m[1]).toFixed(2)] : null, b.live ? b.live.news : ''];
    }).concat((s.fleets || []).filter((f) => f.battle).map((f) => [f.battle.x, f.battle.y, f.stage === 'fight' ? 1 : f.won ? 2 : 3])),
    // long ships off a beach: where they lie, how many men, and how far along the landing, the fight and the leaving are
    fleets: (s.fleets || []).map((f) => {
      const dur = f.stage === 'landed' ? 60 : f.stage === 'fight' ? 36 : 80, to = s.settlements[f.to - 1];
      const b = f.battle ? [f.battle.x, f.battle.y] : to ? [+(f.x + (to.x - f.x) * 0.55).toFixed(1), +(f.y + (to.y - f.y) * 0.55).toFixed(1)] : [f.x, f.y];
      return { x: f.x, y: f.y, ships: f.ships, men: f.men, stage: f.stage === 'landed' ? 0 : f.stage === 'fight' ? 1 : 2, p: +Math.max(0, Math.min(1, 1 - (f.t - s.tick) / dur)).toFixed(3), dur, b, paid: !!f.paid, won: !!f.won };
    }),
    trades: (s.trades || []).filter((t) => s.tick - t[4] < DAY * 2).map((t) => [t[0], t[1], t[2], t[3], +((s.tick - t[4]) / DAY).toFixed(2)]),
    clans: s.clans.map((c) => ({ id: c.id, name: c.name, color: c.color, art: c.art ? Culture.artView(s, c) : null, pop: s.settlements.filter((t) => t.clan === c.id).reduce((n, t) => n + t.pop, 0), settlements: s.settlements.filter((t) => t.clan === c.id && t.pop).length, rule: c.ruler ? ruleView(s, c) : null })),
    huts: s.buildings.filter((b) => b.built).length,
    jobs, jobIO, stores,
    research: mv.research, known: mv.known, insight: mv.insight, era: mv.era, mainClan: main.id, mainName: main.name, techCount: TECHS.length,
    hasFire: s.clans.some((c) => c.techs.fire),
    tech: s.clans.map(view), // one entry per tribe group
    upgrades: UPGRADES.map((u) => {
      const l = lvl(s, u.id), maxed = l >= u.max, open = upgradeOpen(s, u);
      return { id: u.id, name: u.name, great: !!u.great, open, lock: open ? null : `Opens when your people reach the ${ERAS[u.era]} age`, level: l, max: u.max, now: l ? u.desc(l) : 'Not yet blessed', next: maxed ? null : u.desc(l + 1), cost: maxed ? null : upgradeCost(s, u), ok: open && !maxed && s.faith >= upgradeCost(s, u),
        gift: (u.gifts && s.gifts && u.gifts.find((g) => g.id === s.gifts[u.id])) || null, gifts: giftsOpen(s, u) ? u.gifts : null, ...(u.gifts && l < GIFT_AT ? { giftAt: GIFT_AT, ways: u.gifts.map((g) => g.name) } : null),
        done: l ? tallyWord(u.id, s.blessed) : null };
    }),
    rain: s.rainUntil > s.tick, fertile: s.fertilityUntil > s.tick,
    season: seasonOf(s), seasonName: SEASONS[seasonOf(s)], seasonP: (s.tick % DAY) / DAY, weather: weatherNow(s),
    // compact per-person data for drawing: id, x, y, sex, age, carrying, task, asleep, name
    // compact per-person data: id, x, y, sex, age, carrying, task, asleep (1 in the open, 2 indoors), name, boat (0 none, 1 canoe, 2 sail, 3 ox plough),
    // job, sick, rank, starving, lately fled here as a refugee
    people: s.people.map((p) => {
      // a man at war: what he fights as, and the battle he is in
      const wr = p.task && (p.task.type === 'raid' || p.task.type === 'defend') && !p.task.sea ? warOf.get(p.task.raid) : null;
      const war = wr ? { k: (wr.kinds && wr.kinds[p.id] != null ? wr.kinds[p.id] : 0) + 1, b: wr.battle && wr.battle.meleeAt != null && !wr.done ? wr.id : 0 } : null;
      if (!homesBuilt) {
        homesBuilt = new Map();
        for (const b of s.buildings) if (b.built) homesBuilt.set(b.id, b);
      }
      let boat = 0;
      const onWater = s.tiles[idx(Math.floor(p.x), Math.floor(p.y))] === T.WATER;
      if ((p.task && p.task.type === 'fish' && p.task.stage === 'work') || onWater) {
        const c = kp(s, p);
        boat = c.techs.sailing ? 2 : c.techs.canoes ? 1 : 0;
      } else if (p.task && p.task.type === 'till' && kp(s, p).techs.plough) boat = 3; // walking behind an ox

      return [p.id, +p.x.toFixed(2), +p.y.toFixed(2), p.sex, +ageYears(s, p).toFixed(1), p.carry ? p.carry.kind : '', p.task ? (p.task.court ? 'court' : p.task.hearth || p.task.supper ? 'hearth' : p.task.type) : '', p.task && p.task.asleep ? (indoors(p, homesBuilt) ? 2 : 1) : p.task && p.task.abed && Math.hypot(p.task.tx - p.x, p.task.ty - p.y) < 0.4 ? (seasonOf(s) === 3 && indoors(p, homesBuilt) ? 2 : 3) : 0, p.name, boat, p.outlaw ? 15 : JOB_CODE[p.job] || 0, p.sick ? 1 : 0, rulers.has(p.id) ? 2 : nobleSet.has(p.id) ? 1 : 0, p.hunger < 20 ? 1 : 0, p.refugee && s.tick - p.refugee.at < DAY ? 1 : 0, war ? war.k : 0, war ? war.b : 0];
    }),
    deer: s.deer.map((d) => [+d.x.toFixed(2), +d.y.toFixed(2), d.k || 0]),
    // wild herds: id, x, y, head, kind (0 deer, 1 wild cattle), on the move; wolf packs: id, x, y, wolves, raiding
    herds: (s.herds || []).map((h) => [h.id, +h.x.toFixed(2), +h.y.toFixed(2), h.n, h.k === 'aurochs' ? 1 : 0, h.walk || h.scared > s.tick ? 1 : 0]),
    packs: (s.packs || []).map((q) => [q.id, +q.x.toFixed(2), +q.y.toFixed(2), q.n, q.raid && q.raid.until > s.tick ? 1 : 0]),
    // only islands the spirit's own people know of have a name on the map
    isles: (s.isles || []).filter((I) => seenOf(s)[cellAt(I.x, I.y)]).map((I) => ({ name: I.name, x: I.x, y: I.y, r: I.r })),
    // the spirit's own scouts out past the known land: where they are, their way so far, who leads them; and the good places they told of
    scouts: (s.trips || []).filter((q) => !q.done && isMine(s.clans[q.clan - 1])).map((q) => {
      const p = q.party.map((id) => byId(s, id)).find((o) => o && o.task && o.task.type === 'scout');
      return p ? { id: q.id, x: +p.x.toFixed(2), y: +p.y.toFixed(2), n: q.party.filter((id) => byId(s, id)).length, lead: q.lead, back: !!q.back, track: q.track } : null;
    }).filter(Boolean),
    sites: livingClans(s).filter(isMine).flatMap((c) => (c.sites || []).map((q) => [q.x + 0.5, q.y + 0.5, q.by, Math.floor((s.tick - q.at) / YEAR)])),
    colonies: (s.colonies || []).filter((k) => k.state !== 'lost').map((k) => { const t = s.settlements[k.port - 1], w = t && t.seaWay && t.seaWay.pts; return w ? { name: k.name, land: k.lname, pop: k.pop, free: k.state === 'free', clan: k.clan, towns: k.towns || 1, way: w } : null; }).filter(Boolean),
    voyages: (s.voyages || []).map((v) => { const t = s.settlements[v.st - 1], to = v.isle && v.way, w = to ? v.way : t && t.seaWay && t.seaWay.pts; if (v.kind === 'explore') return v.told || (v.lost && (s.tick - v.at) / v.dur > 0.5) ? null : { way: v.way, p: +shipAt(s, v).toFixed(4), out: (s.tick - v.at) / v.dur < 0.58, explore: true, lead: v.lead, mine: isMine(s.clans[v.clan - 1]) }; return to ? { way: w, p: +Math.min(1, (s.tick - v.at) / (DAY / 2)).toFixed(3), out: true } : w ? { way: w, p: +Math.min(1, (s.tick - v.at) / (DAY * 3)).toFixed(3), out: v.out } : null; }).filter(Boolean),
    paint: Culture.paintView(s),
    heroStones: (s.legends || []).map((L) => [L.x, L.y, `${L.name} ${L.ep}`]),
    dearths: (s.dearths || []).filter((d) => d.until > s.tick).map((d) => [d.x, d.y, d.r]),
    wolves: (s.wolfSeen || []).filter((w) => w[3] > s.tick).map((w) => [w[0], w[1], w[2]]),
    // bridges and ferries: x, y, kind (0 timber, 1 stone, 2 ferry rope, 3 ferry rope with the boat), which way it runs (0 east-west, 1 north-south)
    bridges: s.bridges ? Object.keys(s.bridges).map((k) => {
      const i = +k, b = s.bridges[k], x = i % W, y = (i / W) | 0, dry = (a, c) => (inMap(x + a, y + c) && s.tiles[idx(x + a, y + c)] !== T.WATER ? 1 : 0);
      return [x, y, b.ferry ? (b.boat ? 3 : 2) : b.stone ? 1 : 0, dry(1, 0) + dry(-1, 0) >= dry(0, 1) + dry(0, -1) ? 0 : 1];
    }) : [],
    buildings: s.buildings.map((b) => ({ mem: b.type === 'memorial' && b.mem ? Culture.memView(s, b) : null, holy: holyFameOf.get(b.id) || 0, yard: yards.get(b.id) || null, ill: illAt.has(b.id) ? 1 : 0, id: b.id, w: b.type && b.type !== 'hut' ? 1 : houseTier(homeWealth.get(b.id) || 0), settle: b.settle, x: b.x, y: b.y, built: b.built, kind: b.type || 'hut', style: b.style || 'hide', progress: b.built ? 1 : b.slow ? Math.min(1, b.work / b.slow) : (b.wood / (b.need || 8)) * 0.5 + Math.min(1, b.work / civicWork(b.type)) * 0.5, fire: b.fire ? 1 : 0, burnt: !b.built && b.burnt && s.tick - b.burnt < DAY * 2 ? 1 : 0, fell: !b.built && ((b.fell && s.tick - b.fell < DAY * 3 && b.wood === 0) || b.ruin) ? 1 : 0 })),
    log: s.log.slice(-60),
    extinct: s.people.length === 0,
    startedAt: s.startedAt,
  };
}

// The static tree for the tech screen.
function techTree() {
  return { eras: ERAS, techs: TECHS.map((t) => ({ id: t.id, era: t.era, name: t.name, cost: t.cost, req: t.req, need: t.need, desc: t.desc })) };
}

function worldView(s) {
  const soil = soilOf(s);
  return { W, H, tiles: s.bridges || s.rivers ? s.tiles.map((v) => (v === T.BRIDGE || v === T.FORD || v === T.FERRY ? T.WATER : v)) : s.tiles, fords: s.rivers ? s.tiles.reduce((a, v, i) => (v === T.FORD || (v === T.BRIDGE && s.bridges && s.bridges[i] && s.bridges[i].ford) ? (a.push(i), a) : a), []) : [], res: s.res.map((r) => Math.round(r)), soil: Array.from(soil, (v) => Math.round(v * 9)), start: { x: s.settlements[0].x, y: s.settlements[0].y }, wear: wearView(s), wearV: s.wearV || 0, erode: erodeView(s), seen: seenView(s), lodes: lodeView(s), grain: s.grainLands || [], hills: Array.from({ length: W * H }, (_, i) => Math.round(slopeOf(s, i % W, (i / W) | 0) * 100)) };
}

function takeDirty(s) {
  if (!s.dirty.length) return null;
  const seen = new Set(s.dirty);
  s.dirty = [];
  return [...seen].map((i) => [i, s.tiles[i] === T.BRIDGE || s.tiles[i] === T.FORD || s.tiles[i] === T.FERRY ? T.WATER : s.tiles[i], Math.round(s.res[i])]); // the map shows the water under a bridge; the bridge is drawn over it
}

function serialize(s) {
  const out = { ...s, dirty: [] };
  // a raid or a pilgrimage under way is kept; every other task is picked afresh after loading
  out.people = s.people.map((p) => ({ ...p, task: p.task && (p.task.type === 'raid' || p.task.type === 'pilgrim' || onTrip(p)) ? { ...p.task } : null, path: null, pathKey: null }));
  out.deer = s.deer.map((d) => ({ x: d.x, y: d.y, tx: d.tx, ty: d.ty, herd: d.herd, k: d.k, until: d.until }));
  if (s.wear) out.wear = s.wear.map((v) => (v ? Math.round(v * 10) / 10 : 0));
  return out;
}

function restore(raw, now = Date.now()) {
  useWorld(raw);
  if (!raw || raw.version !== 3 || !Array.isArray(raw.tiles) || raw.tiles.length !== W * H) return null;
  const s = { ...raw, dirty: [] };
  s.people = (raw.people || []).map((p) => shaped({ ...p, task: p.task && (p.task.type === 'raid' || p.task.type === 'pilgrim' || onTrip(p)) ? p.task : null }));
  for (const p of s.people) {
    // goods a trader was carrying go back to their home stores
    if (p.carry && p.carry.kind !== 'food' && p.carry.kind !== 'wood') {
      const st = (raw.settlements || [])[p.settle - 1];
      if (st) st[p.carry.kind] = (st[p.carry.kind] || 0) + p.carry.n;
      p.carry = null;
    }
  }
  s.deer = raw.deer || [];
  s.buildings = raw.buildings || [];
  s.log = raw.log || [];
  s.upgrades = raw.upgrades || {};
  s.settlements = raw.settlements || [];
  s.clans = raw.clans || [];
  for (const b of s.buildings) if (!b.need) b.need = 8;
  if (!s.fishV) {
    // save from before fish could run out: fill the waters
    for (let i = 0; i < s.tiles.length; i++) if (s.tiles[i] === T.WATER) s.res[i] = 4 + Math.floor(hash(i % W, (i / W) | 0, s.seed + 71) * 7);
    s.fishV = 1;
  }
  if (s.clans.length && !s.clans[0].techs) {
    // save from before each tribe group had its own knowledge: everyone knew the same things
    const techs = raw.research === undefined ? migrateKnown(raw.techs) : raw.techs || {};
    s.clans = s.clans.map((c, i) => ({
      ...c, ...freshKnowledge(), techs: { ...techs }, sparked: { ...(raw.sparked || {}) },
      insight: i === 0 ? { ...(raw.insight || {}) } : {}, research: i === 0 && raw.research ? { ...raw.research } : null,
    }));
    for (const k of ['techs', 'research', 'insight', 'sparked', 'deathAvg', 'deathsToday']) delete s[k];
  }
  if (!s.settlements.length) return null;
  countSettlements(s);
  grandfatherWorks(s);
  roadsDay(s, true); // roads to places that died before roads could fall out of use
  if (!Number.isFinite(s.lastUpdate) || s.lastUpdate > now) s.lastUpdate = now;
  return s;
}

// every call works on the world it is given: set the world's size first
const withWorld = (f) => function (s, ...rest) {
  if (s && typeof s === 'object' && Array.isArray(s.tiles)) useWorld(s);
  return f.call(this, s, ...rest);
};
// songs, art and monuments live in a file of their own
const Culture = require('./culture')({
  DAY, YEAR, hash, log, histMark, livingClans, isMine, byId, clanOfSt, seatOf, ageYears, folkOf, folkOfClan, fullName, lifeAdd, civicSite, clearPlot, nearestTile, slopeOf, canHunt,
  dryLand: (s, i) => s.tiles[i] === T.GRASS || s.tiles[i] === T.SAND,
});
const api = {
  TICK_MS, DAY, YEAR, T, TECHS, ERAS, UPGRADES, techTree, landMap, landValue,
  ownPop: (s) => (s.peopled ? minePeople(s).length : s.people.length),
  newTribe, step, advance, setStride, economyView, historyView, awayStart, awaySummary, milesView, milesAhead, buyUpgrade, chooseGift, newPair, snapshot, worldView, wearView, erodeView, seenView, takeDirty, serialize, restore, personView, graveView, pickLife, ageYears,
  _blessed: (s, c, id) => mlvl(s, c, id),
  _gifted: (s, c, id, g) => gifted(s, c, id, g),
  _prayer: (s) => prayerOf(s),
  _upgradeOpen: (s, id) => upgradeOpen(s, UPGRADES.find((u) => u.id === id)),
  _hasAccess: (s, b) => hasAccess(s, b),
  _streetTiles: (s, st) => (planOf(s, st) ? streetSet(st, planOf(s, st)).size : 0),
  _onRoad: (s, x, y) => onRoad(s, x, y),
  _ties: ties,
  _feudDay: (s) => feudDay(s),
  _unrestDay: (s) => unrestDay(s),
  _outbreak: (s, st, k) => startOutbreak(s, st, k, null),
  _turnSick: (s, p) => turnSick(s, p),
  _careDay: (s) => careDay(s),
  _declare: (s, a, b, A, B) => declareWar(s, a, b, A, B, (s.rel[relKey(a, b)] = s.rel[relKey(a, b)] || { t: 0.8, truce: 0, raids: 0, taken: 0 })),
  _warsDay: (s) => warsDay(s),
  _raiseBanner: (s, c, p, heir) => raiseBanner(s, c, p, heir, 'a claimant'),
  _goExile: (s, c, p) => goExile(s, c, p, `${p.name} lost his claim.`),
  _exilesDay: (s) => exilesDay(s),
  _warOf: (s, w, c, from, to) => launchWar(s, c, from, to, (s.rel[relKey(c, clanOfSt(s, to))] = s.rel[relKey(c, clanOfSt(s, to))] || { t: 0.8, truce: 0, raids: 0, taken: 0 }), w),
  _war: (s, c, from, to) => launchWar(s, c, from, to, (s.rel[relKey(c, clanOfSt(s, to))] = s.rel[relKey(c, clanOfSt(s, to))] || { t: 0.8, truce: 0, raids: 0, taken: 0 })),
  _collapse: (s, c) => { const mine = s.settlements.filter((t) => t.clan === c.id && t.pop && !t.nomad); return collapse(s, c, mine, seatOf(s, c), ["climate", "hunger", "unrest"]); },
  _captives: (s, to, home, c, n) => takeCaptives(s, to, home, c, n),
  _horde: (s) => spawnHorde(s),
  _disaster: (s, kind, st) => ({ locusts, wildfire, storm, quake }[kind](s, st)),
  _coast: coastOf,
  _refugees: refugeesFlee,
  _bandDay: banditDay,
  _estateDay: estateDay,
  _prophet: prophet,
  _beliefDay: (s) => beliefDay(s),
  _faithDay: (s) => faithDay(s),
  _ban: (s, c, f) => { (c.stance = c.stance || {})[f.id] = { ban: true, by: c.ruler, since: s.tick, dead: 0 }; },
  _desperate: (s, st) => desperate(s, st, new Set(livingClans(s).map((c) => c.ruler).filter(Boolean))),
  _bandSite: bandSite,
  _shaky: shaky,
  _landOwner: landOwner,
  _findPath: findPath,
  _regionAt: regionAt,
  _spans: spans,
  _routeOf: routeOf,
  _bridgeSpan: bridgeSpan,
  _wildDay: (s) => wildDay(s),
  _seaRaidDay: (s) => seaRaidDay(s),
  _herdSick: (s, st, k) => herdSick(s, st, k, null),
  _seaWay: (s, st) => seaWayOf(s, st),
  _colonyYear: (s) => colonyYear(s),
  _isleYear: (s) => isleYear(s),
  _isleAt: isleAt,
  _tamingYear: (s) => tamingYear(s),
  _beastsDay: (s, st, care) => beastsDay(s, st, clanOfSt(s, st), care),
  _oxenFor: (s, st) => oxenFor(s, st, clanOfSt(s, st)),
  _driveOff: driveOff,
  _landing: landingFor,
  _knows: (s, c, x, y) => knows(s, c, x, y),
  _scoutsDay: (s) => scoutsDay(s),
  _shipsDay: (s) => shipsDay(s),
  _herdPlagueDay: (s) => herdPlagueDay(s),
  _fewHands: (s, t, k) => fewHands(s, t, k),
  _handsYear: (s, t) => handsYear(s, t),
  _landOfClan: landOfClan,
  cultureView: (s, id) => Culture.view(s, id),
  _culture: Culture,
  _wayFit: (s, c, id) => wayFit(s, c, BY_ID[id]),
};
for (const k of Object.keys(api)) if (typeof api[k] === 'function') api[k] = withWorld(api[k]);
// the size of the world last worked on
Object.defineProperty(api, 'W', { get: () => W, enumerable: true });
Object.defineProperty(api, 'H', { get: () => H, enumerable: true });
module.exports = api;
