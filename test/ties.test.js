const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/sim');

const T0 = 1_000_000_000_000;
const ties = S._ties;
// a new world a day old, and grown people put into its first band
function world(seed = 5) {
  const s = S.newTribe(T0, seed);
  for (let i = 0; i < S.DAY; i++) S.step(s);
  return s;
}
function person(s, sex, age, extra = {}) {
  const like = s.people[0];
  const p = { ...like, id: s.nextId++, name: `${sex === 'm' ? 'Tam' : 'Ina'}${s.nextId}`, sex, born: s.tick - age * S.YEAR, partner: null, mother: null, father: null, line: null, gp: [], home: null, pregnantUntil: -1, children: 0, task: null, path: null, life: [], circle: [], sweet: null, sweetOn: null, barred: null, lost: null, mate: null, wedHow: null, grief: null, mourning: 0, unfree: null, outlaw: null, wealth: 0, ...extra };
  s.people = [...s.people, p]; // a new list, so people are looked up afresh
  return p;
}
const inLove = (a, b) => {
  a.sweet = b.id;
  b.sweet = a.id;
  a.sweetOn = b.sweetOn = 1;
};
const told = (p, re) => (p.life || []).some((l) => re.test(l[2]));

test('people make friends and enemies, and both sides hold the same tie', () => {
  const s = world(42);
  for (let i = 0; i < S.DAY * 60; i++) S.step(s);
  const by = new Map(s.people.map((p) => [p.id, p]));
  let friends = 0;
  for (const p of s.people) for (const e of p.circle || []) {
    const q = by.get(e[0]);
    if (!q) continue;
    const r = (q.circle || []).find((x) => x[0] === p.id);
    assert.ok(r, 'the other side knows of it too');
    assert.strictEqual(r[3], e[3]);
    if (e[3] === 'friend') friends++;
    assert.ok((p.circle || []).length <= 8);
  }
  assert.ok(friends > 4);
});

test('two in love marry each other, unless their fathers are enemies: then they wait, wed all the same, or give up', () => {
  const s = world();
  const a = person(s, 'm', 22), b = person(s, 'f', 20);
  inLove(a, b);
  assert.strictEqual(ties.choice(s, a).q, b);
  const fa = person(s, 'm', 50), fb = person(s, 'm', 52);
  a.father = fa.id;
  b.father = fb.id;
  ties.set(s, fa, fb, -60, 'foe', 'over a debt');
  assert.deepStrictEqual(ties.choice(s, a), { wait: true });
  assert.strictEqual(a.barred, 'foes');
  assert.ok(told(a, new RegExp(`${fa.name} and .*${fb.name} were enemies`)) && told(b, new RegExp(`her father ${fb.name} and .*${fa.name} were enemies`)));
  let end = null;
  for (let d = 0; d < 60 && !end; d++) {
    s.tick += S.DAY;
    const r = ties.choice(s, a);
    if (!r) end = 'gave up';
    else if (r.q) end = r.how;
  }
  assert.ok(['gave up', 'eloped', 'inspite'].includes(end), end);
});

test('a killing makes enemies of the dead man\'s kin, and the nearest of them takes the revenge', () => {
  const s = world();
  const dad = person(s, 'm', 45), son = person(s, 'm', 20, { father: dad.id, line: dad.id }), far = person(s, 'm', 25, { line: dad.id }), foe = person(s, 'm', 30);
  const d = ties.slim(dad);
  s.people = s.people.filter((p) => p !== dad);
  ties.slain(s, foe, d, 'over a stolen sheep');
  assert.strictEqual(ties.state(son, foe.id), 'foe');
  assert.ok(told(foe, /^Killed .* over a stolen sheep\.$/));
  const f = { a: dad.id, b: foe.id, at: son.settle, n: 1, since: s.tick, last: s.tick, turn: 'a', aName: dad.name, bName: foe.name };
  s.feuds = [f];
  ties.feudBegan(s, foe, d, 'over a stolen sheep');
  assert.strictEqual(ties.avenger(s, f, 'a', [far, son]), son);
  assert.match(ties.feudText(s, son, f), /^His father .* was killed by .* over a stolen sheep/);
  assert.strictEqual(ties.feudText(s, far, f), null);
  assert.deepStrictEqual(ties.killing(s, [son, foe, far]).slice(0, 2).map((p) => p.id).sort(), [son.id, foe.id].sort());
});

test('a feud runs its course: revenge is told, and a wedding between the families can end it', () => {
  const s = world();
  const a = person(s, 'm', 30), b = person(s, 'f', 24), c = person(s, 'm', 40);
  c.line = b.line = b.father = 90001;
  a.line = 90000;
  s.feuds = [{ a: 90000, b: 90001, at: a.settle, n: 2, since: s.tick - S.YEAR, last: s.tick, turn: 'a', aName: 'Old Tam', bName: 'Old Ur' }];
  for (let d = 0; d < 1500 && s.feuds.length; d++) {
    s.tick += S.DAY / 20; // the pair stay young while the days are tried
    ties.peaceWeddings(s);
  }
  assert.strictEqual(s.feuds.length, 0);
  assert.strictEqual(a.partner, b.id);
  assert.match(ties.wedText(s, a, b), /to make peace between their two families/);
  assert.ok(s.log.some((l) => /ended the blood feud/.test(l.text)));
});

test('a world saved before there were ties gets friends and warm or cold marriages, and carries on', () => {
  const s = world(9);
  const raw = JSON.parse(JSON.stringify(S.serialize(s)));
  delete raw.tiesOn;
  for (const p of raw.people) for (const k of ['circle', 'mate', 'sweet', 'sweetOn', 'lost', 'grief']) delete p[k];
  const w = S.restore(raw, T0);
  for (let i = 0; i < S.DAY * 2; i++) S.step(w);
  assert.ok(w.people.some((p) => (p.circle || []).length) && w.people.some((p) => p.mate));
  const v = S.personView(w, w.people.find((p) => p.partner));
  assert.strictEqual(v.ties.people[0].kind, 'mate');
});
