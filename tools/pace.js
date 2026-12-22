// Growth check: runs fresh worlds for some hours of game time and prints the population each hour.
// node tools/pace.js <hours> <seed> [sim path]   (one line of JSON per seed)
const path = require('path');
const S = require(path.resolve(process.argv[4] || path.join(__dirname, '../src/sim')));
const H = +process.argv[2] || 8, seed = +process.argv[3] || 1;
const HOUR = 14400;
const s = S.newTribe(0, seed);
if (process.env.STRIDE && S.setStride) S.setStride(+process.env.STRIDE); // long runs: a coarser, faster step
const pop = {};
// the player's own people: once other bands share the land from the start, they are not counted
const mine = () => s.people.filter((p) => { const t = s.settlements[p.settle - 1]; const c = t && s.clans[t.clan - 1]; return !(c && c.stranger); }).length;
let settled = null;
// killings and the answers to them, read from the chronicle
const LAW = { quarrel: /^(?!The day).* killed .* at .*\.$/, feud: /blood feud has begun/, revenge: /in the feud between/, bloodMoney: /blood money/, outlaws: /took to the woods as outlaws/, hunts: /into the woods near/, riots: /^A riot broke out/, executed: /put to death for killing/ };
const law = Object.fromEntries(Object.keys(LAW).map((k) => [k, 0]));
let lastLine = null, unrest = 0, unrestN = 0, years = 0;
function readLog() {
  let i = s.log.length - 1;
  while (i >= 0 && s.log[i] !== lastLine) i--;
  for (const l of s.log.slice(i + 1)) for (const k in LAW) if (LAW[k].test(l.text)) law[k]++;
  lastLine = s.log[s.log.length - 1] || null;
  if (s.tick % S.YEAR === 0) {
    years += s.people.length;
    for (const t of s.settlements) if (t.pop >= 12 && !t.nomad) { unrest += (t.unrest || 0) * t.pop; unrestN += t.pop; }
  }
}
const t0 = Date.now();
for (let i = 0; i < H * HOUR; i++) {
  S.step(s);
  if (s.tick % 8 === 0) readLog();
  if (settled === null && s.settlements[0] && s.settlements[0].nomad === false) settled = +(i / HOUR).toFixed(1);
  if (s.tick % HOUR === 0) pop[s.tick / HOUR] = mine();
}
const civ = s.buildings.filter((b) => b.type && b.type !== 'hut');
console.log(JSON.stringify({
  seed, hours: H, pop, end: mine(), world: s.people.length, settled,
  places: s.settlements.filter((t) => t.pop).length, groups: s.clans.filter((c) => s.settlements.some((t) => t.pop && t.clan === c.id)).length,
  huts: s.buildings.filter((b) => b.built && (!b.type || b.type === 'hut')).length, civics: civ.filter((b) => b.built).length,
  law, crime: s.crimeStat, personYears: years, unrest: unrestN ? +(unrest / unrestN).toFixed(1) : 0,
  techs: Math.max(0, ...s.clans.map((c) => Object.keys(c.techs || {}).length)),
  msPerTick: +((Date.now() - t0) / (H * HOUR)).toFixed(3),
}));
