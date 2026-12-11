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
const t0 = Date.now();
for (let i = 0; i < H * HOUR; i++) {
  S.step(s);
  if (settled === null && s.settlements[0] && s.settlements[0].nomad === false) settled = +(i / HOUR).toFixed(1);
  if (s.tick % HOUR === 0) pop[s.tick / HOUR] = mine();
}
const civ = s.buildings.filter((b) => b.type && b.type !== 'hut');
console.log(JSON.stringify({
  seed, hours: H, pop, end: mine(), world: s.people.length, settled,
  places: s.settlements.filter((t) => t.pop).length, groups: s.clans.filter((c) => s.settlements.some((t) => t.pop && t.clan === c.id)).length,
  huts: s.buildings.filter((b) => b.built && (!b.type || b.type === 'hut')).length, civics: civ.filter((b) => b.built).length,
  techs: Math.max(0, ...s.clans.map((c) => Object.keys(c.techs || {}).length)),
  msPerTick: +((Date.now() - t0) / (H * HOUR)).toFixed(3),
}));
