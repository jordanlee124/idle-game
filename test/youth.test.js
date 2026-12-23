const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/sim');

const T0 = 1_000_000_000_000;
const youth = S._youth;
const age = (s, p) => (s.tick - p.born) / S.YEAR;
const run = (s, days) => { for (let i = 0; i < S.DAY * days; i++) S.step(s); };
const told = (p, re) => (p.life || []).some((l) => re.test(l[2]));
function person(s, sex, years, extra = {}) {
  const p = { ...s.people[0], id: s.nextId++, name: `${sex === 'm' ? 'Tam' : 'Ina'}${s.nextId}`, sex, born: s.tick - years * S.YEAR, partner: null, mother: null, father: null, line: null, gp: [], home: null, pregnantUntil: -1, children: 0, task: null, path: null, life: [], circle: [], sick: null, job: null, xp: 0, taught: null, mentor: null, tales: null, told: 0, thin: 0, school: null, firsts: '', grown: null, ...extra };
  s.people = [...s.people, p];
  return p;
}

test('children go out with a parent, play in gangs, and learn work they start with at sixteen', () => {
  const s = S.newTribe(T0, 3);
  const seen = new Set();
  for (let d = 0; d < 60; d++) for (let i = 0; i < S.DAY; i++) {
    S.step(s);
    if (i % 24) continue;
    for (const p of s.people) if (p.task && age(s, p) < 16) for (const k of ['learn', 'minder', 'game', 'tale']) if (p.task[k]) seen.add(k);
  }
  assert.deepStrictEqual([...seen].sort(), ['game', 'learn', 'minder', 'tale']);
  const kids = s.people.filter((p) => age(s, p) >= 11 && age(s, p) < 16);
  assert.ok(kids.length && kids.every((p) => Object.keys(p.taught || {}).length));
  for (const p of kids) for (const n of Object.values(p.taught)) assert.ok(n > 0 && n <= 30);
  const p = person(s, 'm', 18, { taught: { fisher: 12 } });
  assert.strictEqual(youth.start(p, 'fisher'), 12);
  assert.strictEqual(youth.start(p, 'potter'), 0);
});

test('what an old person has told the children is not lost with them', () => {
  const s = S.newTribe(T0, 5);
  run(s, 1);
  const old = person(s, 'f', 66), kid = person(s, 'f', 9, { mother: null });
  const before = youth.unheard(old);
  for (let k = 0; k < 90; k++) youth.heard(s, kid, old);
  assert.ok(youth.unheard(old) < before * 0.6);
  assert.ok(told(kid, /listening to the old tales/));
  assert.ok(old.told >= 90);
});

test('where there is a school its pupils have lessons on winter mornings', () => {
  const s = S.newTribe(T0, 5);
  run(s, 1);
  const st = s.settlements[s.people[0].settle - 1], c = s.clans[st.clan - 1];
  c.techs.writing = true;
  for (let k = 0; k < 12; k++) person(s, 'm', 8 + (k % 5), { settle: st.id, x: st.x, y: st.y, wealth: 500, hunger: 90 });
  s.buildings.push({ id: 99999, type: 'school', x: Math.floor(st.x), y: Math.floor(st.y), built: true, settle: st.id });
  youth.day(s);
  const pupils = s.people.filter((p) => p.school);
  assert.ok(pupils.length >= 5);
  s.tick = S.YEAR * 3 + S.DAY * 3 + 30; // a winter morning
  for (const p of pupils) p.born = s.tick - 9 * S.YEAR;
  const t = youth.lessons(s, pupils[0], st, 9);
  assert.ok(t && t.lesson && t.t > 0);
  s.tick += S.DAY / 2;
  assert.strictEqual(youth.lessons(s, pupils[0], st, 9), null);
});

test('long hunger in childhood leaves people small, and good years make up for a little of it', () => {
  const s = S.newTribe(T0, 5);
  run(s, 1);
  const p = person(s, 'm', 6);
  for (let k = 0; k < 6; k++) {
    s.tick += S.DAY;
    p.lean = s.tick;
    youth.day(s);
  }
  assert.strictEqual(p.thin, 6);
  assert.ok(youth.small4life(p) > 1.05);
  p.lean = 0;
  for (let k = 0; k < 4; k++) {
    s.tick += S.DAY;
    youth.day(s);
  }
  assert.strictEqual(p.thin, 5);
});

test('young people come of age once, and the card tells who taught them', () => {
  const s = S.newTribe(T0, 5);
  run(s, 1);
  const p = person(s, 'f', 15, { taught: { potter: 14 }, taughtBy: ['potter', 'mother Ana'] });
  youth.comeOfAge(s);
  youth.comeOfAge(s);
  assert.strictEqual(p.life.filter((l) => /^Came of age/.test(l[2])).length, 1);
  assert.ok(youth.view(s, p).some((l) => /potter's work from her mother Ana/.test(l)));
});
