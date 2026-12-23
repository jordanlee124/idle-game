// Reads tools/grown.js result lines from a folder and prints the paired difference between the two versions.
// node tools/grown-summary.js <dir>
const fs = require('fs'), path = require('path');
const rows = [];
for (const f of fs.readdirSync(process.argv[2], { recursive: true })) {
  const p = path.join(process.argv[2], f);
  if (!fs.statSync(p).isFile()) continue;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) try { const r = JSON.parse(line); if (r && r.base && r.head) rows.push(r); } catch {}
}
const F = { 'people at the end': (r) => r.end, 'people on average': (r) => r.mean, 'own people at the end': (r) => r.own, born: (r) => r.born, died: (r) => r.died, places: (r) => r.places, peoples: (r) => r.peoples, 'places of 50 or more': (r) => r.over50, 'places of 100 or more': (r) => r.over100, 'biggest place': (r) => r.biggest, 'grain dues a day': (r) => r.duesDay, 'lost on the way': (r) => r.lost, riots: (r) => r.riots, 'deaths from hunger, per 1,000 a year': (r) => r.hungerRate, 'deaths from famine fever, per 1,000 a year': (r) => r.famineRate, 'all deaths, per 1,000 a year': (r) => r.deathRate, 'ms a tick': (r) => r.ms };
['villages', 'towns', 'cities'].forEach((n, i) => {
  for (const [k, t] of [['people', 'people'], ['hungry', '% hungry'], ['food', 'food a head'], ['unrest', 'unrest'], ['starved', 'days with a death from hunger']]) F[`${n}: ${t}`] = (r) => r.kind[i][k];
});
const out = [`${rows.length} grown worlds, from year ${Math.min(...rows.map((r) => r.from))}, ${rows[0] && rows[0].years} years on`];
for (const [k, f] of Object.entries(F)) {
  const n = rows.length, b = rows.map((r) => f(r.base)), h = rows.map((r) => f(r.head)), d = h.map((x, i) => x - b[i]);
  const m = (v) => v.reduce((a, x) => a + x, 0) / n, md = m(d), se = Math.sqrt(d.reduce((a, x) => a + (x - md) ** 2, 0) / Math.max(1, n - 1) / n);
  out.push(`${k}: base ${m(b).toFixed(2)}, head ${m(h).toFixed(2)}, change ${md >= 0 ? '+' : ''}${md.toFixed(2)} (SE ${se.toFixed(2)})`);
}
const Y = rows.length ? rows[0].base.byYear.length : 0, at = (k, y) => (rows.reduce((a, r) => a + (r[k].byYear[y] || 0), 0) / rows.length).toFixed(0);
for (const k of ['base', 'head']) out.push(`${k} people every 5 years: ${Array.from({ length: Math.floor(Y / 5) }, (_, i) => at(k, i * 5 + 4)).join(' ')}`);
out.push(`people at the end by world (head/base): ${rows.map((r) => `${r.head.end}/${r.base.end}`).join(' ')}`);
console.log(out.join('\n'));
if (process.env.GITHUB_ACTIONS) console.log(`::notice title=grown::${out.join('%0A')}`);
