// Reads pace result lines (JSON, one per seed) from files in a folder and prints a summary.
// node tools/pace-summary.js <head dir> [base dir]
const fs = require('fs'), path = require('path');
const read = (dir) => {
  const out = {};
  if (!dir || !fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir, { recursive: true })) {
    const p = path.join(dir, f);
    if (!fs.statSync(p).isFile()) continue;
    for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
      try { const r = JSON.parse(line); if (r && r.seed) out[r.seed] = r; } catch {}
    }
  }
  return out;
};
const head = read(process.argv[2]), base = read(process.argv[3]);
const stats = (rs) => {
  const v = Object.values(rs).map((r) => r.end).sort((a, b) => a - b);
  if (!v.length) return null;
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  return { n: v.length, mean: +mean.toFixed(1), median: v[v.length >> 1], min: v[0], max: v[v.length - 1], under20: v.filter((x) => x < 20).length, ms: +(Object.values(rs).reduce((a, r) => a + r.msPerTick, 0) / v.length).toFixed(3) };
};
const h = stats(head), b = stats(base);
const line = (k, x) => (x ? `${k}: ${x.n} worlds, mean ${x.mean}, median ${x.median}, min ${x.min}, max ${x.max}, under 20: ${x.under20}, ${x.ms} ms/tick` : `${k}: no results`);
const rows = Object.keys(head).sort((a, b) => a - b).map((k) => `${k}:${head[k].end}${base[k] ? '/' + base[k].end : ''}`).join(' ');
// what befell rulers, added up over all worlds (long runs)
const ruleOf = (rs) => {
  const o = {};
  for (const r of Object.values(rs)) for (const [k, n] of Object.entries(r.rule || {})) o[k] = (o[k] || 0) + n;
  return o;
};
const avg = (rs, k) => { const v = Object.values(rs); return v.length ? (v.reduce((a, r) => a + (r[k] || 0), 0) / v.length).toFixed(1) : '-'; };
const whole = (k, rs) => `${k} world: ${avg(rs, 'world')} people, ${avg(rs, 'places')} places, ${avg(rs, 'groups')} peoples; rulers: ${JSON.stringify(ruleOf(rs))}`;
// the player's own people hour by hour: size, births, deaths, newcomers, gone over to others or come from them
const byHour = (k, rs) => {
  const v = Object.values(rs).map((r) => r.hourly).filter(Boolean);
  if (!v.length) return [];
  return Object.keys(v[0][1] || {}).map((f) => `${k} by hour, ${f}: ${Object.keys(v[0]).map((h) => (v.reduce((a, x) => a + ((x[h] || {})[f] || 0), 0) / v.length).toFixed(1)).join(' ')}`);
};
const perHour = [...byHour('head', head), ...byHour('base', base)];
if (perHour.length) console.log(`::notice title=pace hourly::${perHour.join('%0A')}`);
const text = [line('head', h), b ? line('base', b) : null, whole('head', head), b ? whole('base', base) : null, `per seed (head${b ? '/base' : ''}): ${rows}`].filter(Boolean).join('\n');
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '```\n' + text + '\n```\n');
// one annotation per line, so the result can be read from the API without downloading logs
for (const l of text.split('\n')) console.log(`::notice title=pace::${l}`);
