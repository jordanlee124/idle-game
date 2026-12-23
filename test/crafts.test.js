const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/sim');

const crafts = S._crafts;
function world(seed = 5) {
  const s = S.newTribe(1_000_000_000_000, seed);
  for (let i = 0; i < S.DAY; i++) S.step(s);
  const st = s.settlements[s.people[0].settle - 1];
  st.nomad = false;
  st.pop = 40;
  return { s, st, at: () => new Map([[st.id, s.people.filter((p) => p.settle === st.id)]]) };
}
function person(s, sex, age, extra = {}) {
  const p = { ...s.people[0], id: s.nextId++, name: `${sex === 'm' ? 'Tam' : 'Ina'}${s.nextId}`, sex, born: s.tick - age * S.YEAR, partner: null, mother: null, father: null, foster: undefined, job: null, home: null, children: 0, task: null, path: null, life: [], unfree: null, outlaw: null, sick: null, hurt: null, wealth: 0, xp: 0, craft: undefined, ...extra };
  s.people = [...s.people, p];
  return p;
}
const smith = (s, years, stage, age = 40, extra = {}) => person(s, 'm', age, { job: 'toolmaker', craft: { y: { toolmaker: years }, j: 'toolmaker', stage, at: s.tick - 5 * S.YEAR, by: null }, ...extra });
const told = (p, re) => (p.life || []).some((l) => re.test(l[2]));

test('crafts: a master takes his own son before a neighbour\'s, and seven years make a journeyman', () => {
  const { s, st, at } = world();
  const m = smith(s, 15, 'master');
  s.people = s.people.filter((p) => p === m || S.ageYears(s, p) >= 16);
  const other = person(s, 'm', 13), son = person(s, 'm', 13, { father: m.id });
  st.craftWant = { toolmaker: 1 };
  for (let d = 0; d < 80 && !(son.craft && son.craft.learn); d++) {
    s.tick += S.DAY / 8;
    crafts.bind(s, st, at());
  }
  assert.strictEqual(crafts.learning(s, son), 'toolmaker');
  assert.ok(!(other.craft && other.craft.learn));
  assert.match(crafts.view(s, son).job, /^Apprentice /);
  const from = son.craft.learn.at;
  while (son.craft.learn && s.tick - from < 9 * S.YEAR) {
    s.tick += S.DAY;
    crafts.serve(s, son, at());
  }
  assert.strictEqual(Math.floor((s.tick - from) / S.YEAR), 7);
  assert.strictEqual(crafts.stage(son, 'toolmaker'), 'journey');
  assert.strictEqual(m.craft.taught, 1);
  assert.ok(told(son, /Served out his time/));
});

test('crafts: when the master dies another takes the apprentice on, and his widow keeps the shop', () => {
  const { s, at } = world();
  const m = smith(s, 15, 'master'), q = smith(s, 12, 'master'), w = person(s, 'f', 38, { partner: m.id });
  m.partner = w.id;
  const a = person(s, 'm', 14, { craft: { y: {}, learn: { m: m.id, j: 'toolmaker', at: s.tick, from: m.settle, st: m.settle } } });
  crafts.died(s, m);
  s.people = s.people.filter((p) => p !== m);
  crafts.serve(s, a, at());
  assert.strictEqual(a.craft.learn.m, q.id);
  assert.ok(told(a, /turned over to/) && told(w, /Kept the .* shop/));
  assert.ok(crafts.years(w, 'toolmaker') >= 7);
});

test('crafts: skill is kept through a change of work, and the old hand works faster and better than a beginner', () => {
  const { s } = world();
  const m = smith(s, 12, 'master'), raw = person(s, 'm', 20, { job: 'toolmaker' });
  assert.ok(crafts.speed(m) < crafts.speed(raw) - 0.15 && crafts.quality(m, 'toolmaker') > crafts.quality(raw, 'toolmaker'));
  m.job = 'farmer';
  m.xp = 0;
  assert.strictEqual(crafts.calling(s, { craftWant: { toolmaker: 1 } }, m, {}, true, () => 1), 'toolmaker');
  assert.strictEqual(crafts.calling(s, { craftWant: { toolmaker: 1 } }, m, {}, false, () => 1), null); // not in a hungry year
  assert.strictEqual(crafts.years(m, 'toolmaker'), 12);
});

test('crafts: two masters found a guild, which chooses a warden, keeps the seats and looks after the widows', () => {
  const { s, st } = world();
  const c = s.clans[st.clan - 1];
  Object.assign(c.techs, { guilds: true, coinage: true, law: true });
  const real = crafts.K.stageOf;
  crafts.K.stageOf = () => 3;
  try {
    const a = smith(s, 20, 'master', 50, { wealth: 100, income: 10 }), b = smith(s, 12, 'master', 40, { wealth: 100, income: 10 });
    const j = smith(s, 14, 'journey', 30, { wealth: 50 }), w = person(s, 'f', 50, { craft: { y: {}, shop: 'toolmaker' } });
    st.craftWant = { toolmaker: 3 };
    const here = [a, b, j, w];
    for (let d = 0; d < 30; d++) {
      s.tick += S.DAY;
      crafts.guildDay(s, st, here);
      crafts.rise(s, j, new Map([[st.id, here]]));
    }
    assert.strictEqual(st.guilds.toolmaker.warden, a.id);
    assert.ok(w.wealth > 0, 'the box helps a widow');
    assert.strictEqual(crafts.stage(j), 'journey', 'no seat, no master');
    b.craft.stage = 'journey';
    b.job = 'farmer';
    for (let d = 0; d < 80 && crafts.stage(j) !== 'master'; d++) {
      s.tick += S.DAY;
      crafts.rise(s, j, new Map([[st.id, here]]));
    }
    assert.strictEqual(crafts.stage(j), 'master');
    assert.ok(j.craft.piece && told(j, /masterpiece/));
    assert.strictEqual(crafts.guildView(s, st)[0].who, 'smiths');
  } finally {
    crafts.K.stageOf = real;
  }
});
