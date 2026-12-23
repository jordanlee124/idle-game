// Compares two versions of the simulation in grown worlds, where most of what villages and towns do for
// each other happens. The base version grows a world, then both versions live on from that same save.
// node tools/grown.js <seed | save.json> <years to grow> <years to compare> <base sim> [head sim]
// STRIDE = steps while growing (16), RUN = steps while comparing (4), ROLL = other luck from the same save
// Prints one line of JSON per world.
const path = require('path'), fs = require('fs');
const [src, grow, years, basePath, headPath] = process.argv.slice(2);
const sims = { base: require(path.resolve(basePath)) };
// HEAD = settings for the head version only, joined by + (HEAD=AGE_CAP=9,9,9,9,9,9+MAX_PLACES=60)
for (const kv of (process.env.HEAD || '').split('+').filter(Boolean)) process.env[kv.slice(0, kv.indexOf('='))] = kv.slice(kv.indexOf('=') + 1);
sims.head = require(path.resolve(headPath || path.join(__dirname, '../src/sim')));
const G = sims.base, YEAR = G.YEAR, DAY = 480;
let save;
if (/\.json$|\.save$/.test(src)) save = fs.readFileSync(src, 'utf8');
else {
  const s = G.newTribe(0, +src);
  G.setStride(+process.env.STRIDE || 16);
  while (s.tick < +grow * YEAR) G.step(s);
  save = JSON.stringify(G.serialize(s));
}
const roll = +process.env.ROLL || 0;
const RANK = { camp: 0, village: 0, town: 1, city: 2 };
function live(S) {
  const s = S.restore(JSON.parse(save));
  if (roll) s.rng = (s.rng + roll * 7919) | 0;
  S.setStride(+process.env.RUN || 4);
  const t0 = Date.now(), k0 = s.tick, end = k0 + years * YEAR;
  const own = (p) => { const t = s.settlements[p.settle - 1]; return !!t && !s.clans[t.clan - 1].stranger; };
  const sum = { days: 0, people: 0, dues: 0, sent: 0, payers: 0, biggest: 0 };
  // by kind of place (0 village, 1 town, 2 city): people-days, of them hungry, food in store, unrest, starving days
  const kind = [0, 1, 2].map(() => ({ pd: 0, hungry: 0, food: 0, unrest: 0, starved: 0 }));
  let ids = new Set(s.people.map((p) => p.id)), died = 0, born = 0, day = Math.floor(k0 / DAY);
  const start = s.people.length, byYear = [], why = {};
  // what a place is counted as stays what it was at the start, so growing into a town moves nobody between the rows
  const was = new Map(s.settlements.map((t) => [t.id, RANK[t.tierName] || 0]));
  while (s.tick < end) {
    S.step(s);
    // what people died of today, before the day's count is told and wiped
    if (s.tick % DAY === DAY - 1 && s.dayTally) for (const k in s.dayTally.why || {}) why[k] = (why[k] || 0) + s.dayTally.why[k];
    const d = Math.floor(s.tick / DAY);
    if (d === day) continue;
    day = d;
    sum.days++;
    sum.people += s.people.length;
    const now = new Set(s.people.map((p) => p.id));
    for (const i of ids) if (!now.has(i)) died++;
    for (const i of now) if (!ids.has(i)) born++;
    ids = now;
    let big = 0;
    for (const t of s.settlements) {
      if (!t.pop || t.nomad) continue;
      const k = kind[was.get(t.id) || 0];
      k.pd += t.pop;
      k.food += t.food;
      if (t.hungry) k.hungry += t.pop;
      k.unrest += (t.unrest || 0) * t.pop;
      if (t.starvedAt > s.tick - DAY) k.starved++;
      sum.dues += t.duesIn || 0;
      sum.sent += t.duesOut || 0;
      if (t.duesOut) sum.payers++;
      big = Math.max(big, t.pop);
    }
    sum.biggest += big;
    if (day % 4 === 0) byYear.push(s.people.length);
  }
  const places = s.settlements.filter((t) => t.pop && !t.nomad);
  const pops = places.map((t) => t.pop).sort((a, b) => b - a);
  const rate = (re) => +((1000 * Object.keys(why).reduce((n, k) => n + (re.test(k) ? why[k] : 0), 0)) / (sum.people / 4)).toFixed(3); // a thousand people a year
  return {
    why, hungerRate: rate(/^hunger$|starv/), famineRate: rate(/famine/), deathRate: rate(/./),
    start, end: s.people.length, mean: +(sum.people / sum.days).toFixed(1), own: s.people.filter(own).length, died, born,
    places: places.length, peoples: new Set(places.map((t) => t.clan)).size, top: pops.slice(0, 3), over100: pops.filter((n) => n >= 100).length, over50: pops.filter((n) => n >= 50).length, biggest: +(sum.biggest / sum.days).toFixed(1),
    duesDay: +(sum.dues / sum.days).toFixed(1), lost: +((sum.sent - sum.dues) / sum.days).toFixed(1), payers: +(sum.payers / sum.days).toFixed(1),
    kind: kind.map((k) => ({ people: +(k.pd / sum.days).toFixed(1), hungry: k.pd ? +((100 * k.hungry) / k.pd).toFixed(2) : 0, food: k.pd ? +(k.food / k.pd).toFixed(2) : 0, unrest: k.pd ? +(k.unrest / k.pd).toFixed(1) : 0, starved: k.starved })),
    riots: s.settlements.reduce((n, t) => n + (t.riots || 0), 0), byYear, ms: +((Date.now() - t0) / (s.tick - k0)).toFixed(2),
  };
}
const out = { grown: src + (roll ? '+' + roll : ''), years: +years, from: +(JSON.parse(save).tick / YEAR).toFixed(1) };
for (const k of ['base', 'head']) out[k] = live(sims[k]);
console.log(JSON.stringify(out));
