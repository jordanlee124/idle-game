// Growth check: runs fresh worlds for some hours of game time and prints the population each hour.
// node tools/pace.js <hours> <seed> [sim path]   (one line of JSON per seed)
const path = require('path');
const S = require(path.resolve(process.argv[4] || path.join(__dirname, '../src/sim')));
const H = +process.argv[2] || 8, seed = +process.argv[3] || 1;
const HOUR = 14400;
const s = S.newTribe(0, seed);
const pop = {};
// the player's own people: once other bands share the land from the start, they are not counted
const mine = () => s.people.filter((p) => { const t = s.settlements[p.settle - 1]; const c = t && s.clans[t.clan - 1]; return !(c && c.stranger); }).length;
let settled = null;
if (process.env.STRIDE) S.setStride(+process.env.STRIDE); // long runs: the coarser steps used when catching up
// what became of rulers, counted from the chronicle
const RULE = { succession: / succeeded as .* of the /, child: /, a child of .* succeeded as /, quarrel: / quarrelled over who should lead/, civil: /^Civil war among /, civilClaimant: /The civil war .*rules the whole realm|who had fought for the rule/, civilCrown: /The civil war .* towns came back/, civilSplit: /the realm of the .* stays divided/, exile: / to the court of | got away to /, bought: / bought him off with /, exileWar: / to bring .* home after /, exileHome: /is home from exile and rules/, recalled: / in exile there, to come back/, overthrown: / rose against .* now leads the /, brokeAway: / broke away| went their own way|become a people of their own/, war: / declared war on /, union: /now one realm/ };
const rule = {};
// killings and the answers to them
const LAW = { quarrel: /^(?!The day).* killed .* at .*\.$/, feud: /blood feud has begun/, revenge: /in the feud between/, bloodMoney: /blood money/, outlaws: /took to the woods as outlaws/, hunts: /into the woods near/, riots: /^A riot broke out/, executed: /put to death for killing/ };
const law = {};
let unrest = 0, unrestN = 0, years = 0;
let lastLine = null;
function readLog() {
  const fresh = [];
  for (let i = s.log.length - 1; i >= 0 && s.log[i] !== lastLine; i--) fresh.push(s.log[i].text);
  lastLine = s.log[s.log.length - 1];
  for (const t of fresh) for (const k in RULE) if (RULE[k].test(t)) rule[k] = (rule[k] || 0) + 1;
  for (const t of fresh) for (const k in LAW) if (LAW[k].test(t)) law[k] = (law[k] || 0) + 1;
}
// what makes the player's own people grow or shrink, added up hour by hour: births, deaths, newcomers, and
// those who went over to another people (married out, banished, fled) or came from one
const isOwn = (p) => { const t = s.settlements[p.settle - 1], c = t && s.clans[t.clan - 1]; return !!c && !c.stranger; };
const flow = { over: 0, back: 0 }, hourly = {};
let side = new Map();
function readSides() {
  const now = new Map(s.people.map((p) => [p.id, isOwn(p)]));
  for (const [id, own] of now) if (side.has(id) && side.get(id) !== own) flow[own ? 'back' : 'over']++;
  side = now;
}
const t0 = Date.now();
for (let i = 0; s.tick < H * HOUR; i++) {
  S.step(s);
  if (Math.floor(s.tick / 240) !== Math.floor((s.tick - 1) / 240) || process.env.STRIDE) readLog();
  if (settled === null && s.settlements[0] && s.settlements[0].nomad === false) settled = +(s.tick / HOUR).toFixed(1);
  if (s.tick % S.YEAR === 0) {
    years += s.people.length;
    for (const t of s.settlements) if (t.pop >= 12 && !t.nomad) { unrest += (t.unrest || 0) * t.pop; unrestN += t.pop; }
  }
  if (s.tick % 480 === 0) readSides();
  if (s.tick % HOUR === 0) {
    pop[s.tick / HOUR] = mine();
    const places = s.settlements.filter((t) => t.pop && !s.clans[t.clan - 1].stranger);
    hourly[s.tick / HOUR] = { own: pop[s.tick / HOUR], others: s.people.length - pop[s.tick / HOUR], joined: s.joined || 0, born: s.born || 0, died: s.died || 0, ...flow, places: places.length, peoples: new Set(places.map((t) => t.clan)).size };
  }
}
const civ = s.buildings.filter((b) => b.type && b.type !== 'hut');
console.log(JSON.stringify({
  seed, hours: H, pop, hourly, end: mine(), world: s.people.length, settled,
  places: s.settlements.filter((t) => t.pop).length, groups: s.clans.filter((c) => s.settlements.some((t) => t.pop && t.clan === c.id)).length,
  huts: s.buildings.filter((b) => b.built && (!b.type || b.type === 'hut')).length, civics: civ.filter((b) => b.built).length,
  techs: Math.max(0, ...s.clans.map((c) => Object.keys(c.techs || {}).length)),
  rule, law, crime: s.crimeStat, personYears: years, unrest: unrestN ? +(unrest / unrestN).toFixed(1) : 0,
  msPerTick: +((Date.now() - t0) / (H * HOUR)).toFixed(3),
}));
