const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/sim');

const E = S._envoys;
const seatOf = (s, c) => s.settlements[s.people.find((p) => p.id === c.ruler).settle - 1];
// a grown world of three peoples with chiefs, settled and at peace
function world(seed = 5) {
  const s = S.newTribe(1_000_000_000_000, seed);
  for (let i = 0; i < S.DAY; i++) S.step(s);
  const cs = s.clans.filter((c) => !c.steppe && s.settlements.some((t) => t.clan === c.id && t.pop)).slice(0, 3);
  for (const c of cs) {
    c.techs.chiefdom = c.techs.canoes = c.techs.spears = true;
    c.rulerTitle = 'Chief';
    c.rulerTrait = 'wise';
    c.heard = {};
    const st = s.settlements.find((t) => t.clan === c.id && t.pop);
    st.nomad = false;
    st.food = 5000;
    const grown = s.people.filter((p) => p.settle === st.id && S.ageYears(s, p) >= 18);
    c.ruler = grown[0].id;
  }
  s.rel = {};
  return { s, cs };
}
const rel = (s, a, b) => E.rel(s, a, b);
const said = (s, re) => s.log.some((l) => re.test(l.text));
// what an envoy says is tried directly; dice are set to come up a given way
function withDice(v, f) {
  const old = E.dice;
  E.dice = () => v;
  try {
    return f();
  } finally {
    E.dice = old;
  }
}

test('an envoy is a real person who walks to the other seat, speaks, and comes home', () => {
  const { s, cs: [a, b] } = world();
  rel(s, a, b).t = 0.5;
  const A = seatOf(s, a), B = seatOf(s, b);
  B.x = A.x + 6; // near enough to see the whole errand
  B.y = A.y;
  const e = E.send(s, a, b, 'settle');
  assert.ok(e, 'someone is sent');
  const p = s.people.find((q) => q.id === e.lead);
  assert.strictEqual(p.task.type, 'envoy');
  assert.strictEqual(E.send(s, a, b, 'settle'), null, 'one errand at a time');
  const back = S.restore(JSON.parse(JSON.stringify(S.serialize(s))));
  assert.strictEqual(back.people.find((q) => q.id === e.lead).task.env, e.id, 'the errand survives a save');
  let spoke = false;
  withDice(0, () => {
    for (let i = 0; i < 4000 && p.task && p.task.type === 'envoy'; i++) {
      s.tick++;
      p.hunger = 80;
      s.tick = Math.floor(s.tick / S.DAY) * S.DAY + 100; // always day
      if (p.task.stage === 1) spoke = true;
      if (E.step(s, p, p.task)) p.task = null;
    }
  });
  assert.ok(spoke && e.home);
  assert.ok(!p.task, 'and is home again');
  assert.ok(rel(s, a, b).treaty.until > s.tick, 'peace was sworn');
});

test('a demand comes before a war: a weak people bows, a strong one refuses and the war is on', () => {
  const { s, cs: [a, b] } = world();
  const r = rel(s, a, b), A = seatOf(s, a), B = seatOf(s, b);
  assert.strictEqual(E.beforeWar(s, a, b, A, B, r), true, 'not today: an envoy goes first');
  assert.strictEqual(r.demand.state, 'sent');
  const e = s.envoys[0], p = s.people.find((q) => q.id === e.lead);
  const odds = E.odds;
  E.odds = () => 5;
  withDice(0.01, () => E.demand(s, { ...e, want: 'tribute' }, a, b, p, r));
  E.odds = odds;
  assert.strictEqual(b.lord, a.id);
  assert.ok(E.sworn(s, r));
  b.lord = undefined;
  r.treaty = undefined;
  const e2 = { ...e, want: 'tribute' };
  withDice(0.99, () => E.demand(s, e2, a, b, p, r));
  assert.strictEqual(e2.answer, 'no');
  E.homecoming(s, e2);
  assert.strictEqual(r.demand.state, 'refused');
  assert.strictEqual(E.beforeWar(s, a, b, A, B, r), false, 'now they may march');
});

test('a broken oath costs a people its good name, and the hostage pays for it', () => {
  const { s, cs: [a, b, c] } = world();
  const r = rel(s, a, b);
  E.swear(s, a, b, r, 10);
  a.heard = { [c.id]: s.tick };
  c.heard = { [a.id]: s.tick };
  const kid = s.people.find((p) => p.settle === seatOf(s, a).id && p.id !== a.ruler);
  s.pledges = [{ p: kid.id, c: a.id, host: b.id, at: s.tick, until: r.treaty.until }];
  kid.born = s.tick - 17 * S.YEAR;
  const before = rel(s, a, c).t;
  withDice(0, () => E.breakOath(s, a, b, r));
  assert.ok(E.wordOf(a) <= 30);
  assert.ok(!E.sworn(s, r));
  assert.ok(s.wars.some((w) => w.a === a.id && w.b === b.id));
  assert.ok(rel(s, a, c).t > before, 'others grow wary');
  assert.ok(!s.people.includes(kid));
  assert.strictEqual(s.pledges.length, 0);
  a.word = 20;
  assert.ok(!E.trusted(a, c));
});

test('an ally that is called either goes to war or loses its good name and its friend', () => {
  for (const comes of [true, false]) {
    const { s, cs: [a, b, c] } = world();
    const r = rel(s, b, c);
    r.ally = s.tick;
    r.why = 'pact';
    const A = seatOf(s, a), C = seatOf(s, c);
    C.x = A.x + 20;
    C.y = A.y;
    s.wars = [{ id: 1, a: a.id, b: b.id, goal: 'border', target: seatOf(s, b).id, at: s.tick, score: 0, camp: 0, lastCamp: 0, men0: 5, lost: 0, called: true }];
    s.nextWar = 1;
    const p = s.people.find((q) => q.settle === seatOf(s, b).id);
    withDice(comes ? 0 : 0.99, () => E.aid(s, { foe: a.id, war: 1 }, b, c, p, r));
    const joined = s.wars.find((w) => w.help === 1);
    assert.strictEqual(!!joined, comes);
    assert.strictEqual(!!r.ally, comes);
    assert.strictEqual(E.wordOf(c) > 60, comes);
    if (comes) {
      // when the war they joined for is over, theirs is too
      s.raids = [];
      s.wars = s.wars.filter((w) => w.help);
      E.wars(s, s.clans, new Set(s.clans));
      assert.strictEqual(s.wars.length, 0);
    } else assert.ok(said(s, /None came/));
  }
});

test('a pledge comes home when the oath has run out, or when the ruler at home is dead', () => {
  const { s, cs: [a, b] } = world();
  const r = rel(s, a, b);
  E.swear(s, a, b, r, 10);
  const ruler = s.people.find((p) => p.id === a.ruler);
  const kid = s.people.find((p) => p.settle === ruler.settle && p !== ruler && p.partner !== ruler.id);
  kid.father = ruler.id;
  kid.partner = null;
  kid.born = s.tick - 10 * S.YEAR;
  withDice(0, () => E.givePledge(s, a, b, r));
  const g = s.pledges[0];
  assert.ok(g);
  const held = s.people.find((p) => p.id === g.p), home = seatOf(s, a);
  assert.strictEqual(held.settle, seatOf(s, b).id);
  const alive = new Set(s.clans);
  E.pledges(s, alive);
  assert.strictEqual(s.pledges.length, 1, 'not before the time');
  s.tick = g.until;
  E.pledges(s, alive);
  assert.strictEqual(s.pledges.length, 0);
  assert.strictEqual(held.settle, home.id);
});

test('the screen can show how a people stands with the others', () => {
  const { s, cs: [a, b] } = world();
  a.heard = { [b.id]: s.tick };
  E.swear(s, a, b, rel(s, a, b), 9);
  const v = E.view(s, a), o = v.others.find((x) => x.name === b.name);
  assert.strictEqual(o.kind, 'sworn');
  assert.strictEqual(o.sworn, 9);
  assert.strictEqual(v.word, 60);
});
