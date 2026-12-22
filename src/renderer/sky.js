// The weather over the map: when it rains, snows, storms, blows or lies misty. It is for the eye only. The
// simulation knows nothing but droughts, harsh winters and floods; those are kept to here (no rain falls in a
// drought, a harsh winter brings blizzards, a flood brings downpours) and the days between are filled in.
// The same world has the same weather on the same day, so a reload or a pause doesn't change it.
const Sky = (() => {
  const DAY = 480; // ticks a day, and a season is a day long
  const NONE = Object.freeze({ rain: 0, snow: 0, fog: 0, wind: 0.35, storm: 0 });

  function rnd(seed, day, k) {
    let x = Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(day + 1, 0xc2b2ae35) ^ Math.imul(k + 1, 0x27d4eb2f);
    x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
    x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
    return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
  }

  // The spells of one day: { kind, from, to (parts of the day), a (strength) }, and the day's own wind
  let memoKey = '', memo = null;
  function dayOf(seed, day, season, weather) {
    const key = `${seed}|${day}|${season}|${weather}`;
    if (key === memoKey) return memo;
    const r = (k) => rnd(seed, day, k), spells = [];
    const add = (kind, from, len, a) => spells.push({ kind, from, to: from + len, a });
    const dry = weather === 'drought';
    if (weather === 'flood') add('rain', -0.2, 1.4, 1);
    if (season === 3) {
      if (weather === 'harsh') {
        add('snow', 0.06, 0.5, 1);
        add('snow', 0.68, 0.26, 0.9);
      } else {
        if (r(1) < 0.75) add('snow', 0.08 + r(2) * 0.2, 0.2 + r(3) * 0.2, 0.35 + r(4) * 0.4);
        if (r(5) < 0.55) add('snow', 0.55 + r(6) * 0.2, 0.14 + r(7) * 0.16, 0.3 + r(8) * 0.5);
        if (r(9) < 0.2) add('fog', -0.1, 0.24 + r(10) * 0.08, 0.5);
      }
    } else if (!dry) {
      const shower = [0.6, 0.35, 0.7][season], storm = [0.12, 0.3, 0.16][season], mist = [0.35, 0.12, 0.55][season];
      if (r(1) < storm) add('storm', 0.4 + r(2) * 0.25, 0.2 + r(3) * 0.08, 0.85 + r(4) * 0.15); // the heat of the afternoon
      else if (r(1) < storm + shower) add('rain', 0.22 + r(2) * 0.4, 0.14 + r(3) * 0.2, 0.4 + r(4) * 0.5);
      if (r(5) < shower * 0.4) add('rain', 0.76 + r(6) * 0.08, 0.1 + r(7) * 0.1, 0.35 + r(8) * 0.4); // a wet night
      if (r(9) < mist) add('fog', -0.1, 0.22 + r(10) * 0.1, 0.55 + r(11) * 0.45); // mist off the water till the sun is up
    }
    const w = r(12);
    const wind = [0.3, 0.2, 0.4, 0.35][season] + w * w * [0.35, 0.25, 0.6, 0.4][season];
    memoKey = key;
    memo = { spells, wind };
    return memo;
  }

  // how far into a spell: it draws in and clears over a twentieth of a day at each end
  const EDGE = 0.05;
  const within = (sp, p) => Math.max(0, Math.min(1, (p - sp.from) / EDGE, (sp.to - p) / EDGE));

  // What the sky is doing: rain, falling snow, fog and storm 0 to 1, wind 0 (still) to 1.3 (a gale).
  // snowLies: how deep snow lies (0..1), for the thaw, when what falls is still snow
  // gale: a great storm off the sea is breaking here
  function at(snap, snowLies, gale) {
    if (!snap || snap.season === undefined) return { ...NONE };
    const p = snap.seasonP || 0, d = dayOf(snap.seed || 0, Math.floor((snap.tick || 0) / DAY), snap.season, snap.weather || '');
    const o = { rain: 0, snow: 0, fog: 0, wind: d.wind, storm: 0 };
    for (const sp of d.spells) {
      const k = within(sp, p) * sp.a;
      if (k <= 0) continue;
      if (sp.kind === 'fog') o.fog = Math.max(o.fog, k);
      else if (sp.kind === 'snow') o.snow = Math.max(o.snow, k);
      else {
        o.rain = Math.max(o.rain, k);
        if (sp.kind === 'storm') o.storm = Math.max(o.storm, k);
      }
    }
    if (gale) {
      o.storm = 1;
      o.rain = 1;
    }
    if (snap.rain) o.rain = Math.max(o.rain, 0.7);
    // it falls as snow while snow lies thick
    if (o.rain > 0 && (snap.season === 3 || (snap.season === 0 && snowLies > 0.5))) {
      o.snow = Math.max(o.snow, o.rain);
      o.rain = 0;
    }
    if (snap.weather === 'harsh') o.wind = Math.max(o.wind, 0.45 + 0.75 * o.snow);
    o.wind = Math.min(1.3, Math.max(o.wind + o.rain * 0.15, o.storm * 1.2) * (1 - o.fog * 0.7));
    return o;
  }

  return { at, dayOf };
})();
if (typeof module !== 'undefined') module.exports = Sky;
