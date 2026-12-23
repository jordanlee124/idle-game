// Diplomacy between peoples: envoys, promises, and what it costs to break them.
//
// Rulers do not know each other's minds. When one wants something of another he sends an envoy, a real
// person of his court with a companion, who walks to the other ruler's seat, speaks, and walks home
// with the answer. What they carry (s.envoys):
//   demand   before a war: bow, give up the land, the tin or the town, or we march
//   settle   between neighbours falling out: gifts, and an oath of peace for some years
//   renew    a sworn peace that is running out is sworn again
//   pact     two peoples with one enemy stand together
//   aid      a people attacked calls on its allies, and on the overlord it pays tribute to
//   mediate  a third people offers to make peace between two that are at war
//
// A people is known for how it keeps its word (c.word, 0 to 100, 60 where nothing is known). A sworn
// peace (rel.treaty) can be broken, and an ally may leave a call unanswered; others hear of it, and
// oath-breakers find few to swear with. A new ruler is not blamed for all that the last one did.
//
// A beaten people often gives a child of its ruler as a pledge for the peace (s.pledges). The child
// grows up at the other court and comes home when the oath has run out. If the oath is broken first,
// the child pays for it.
//
// All chances here come from this file's own dice, not the world's, so a world where nobody has a
// chief yet runs as it did before.
const OFF = process.env.ENVOYS === '0'; // 0: no envoys and no broken oaths (for growth checks)
const WORD = 60, REACH = 200;
const WAIT = 1.5; // years an answer is waited for

class Envoys {
  // K: the parts of the simulation this needs (see the end of sim.js)
  constructor(K) {
    this.K = K;
    this.memo = null;
  }

  // ---- dice, names and strength ----
  dice(s, a, b, salt) {
    return this.K.hash(a.id * 1009 + (b ? b.id : 0), salt + Math.floor(s.tick / this.K.DAY) * 131, s.seed + 6200);
  }
  rel(s, a, b) {
    const k = this.K.relKey(a, b);
    s.rel = s.rel || {};
    return (s.rel[k] = s.rel[k] || { t: 0, truce: 0, raids: 0, taken: 0 });
  }
  chief(s, c) {
    const K = this.K, r = K.rulerOf(s, c);
    const who = c.regent ? K.byId(s, c.regent) : r;
    return who ? `${c.regent ? 'the regent' : c.rulerTitle || 'Chief'} ${who.name}` : `the ${c.name}`;
  }
  // men who can fight, and their arms; counted once a day
  power(s, c) {
    const K = this.K, d = Math.floor(s.tick / K.DAY);
    if (!this.memo || this.memo.s !== s || this.memo.d !== d) {
      const n = new Map();
      for (const p of s.people) {
        if (p.sex !== 'm' || p.unfree || p.outlaw) continue;
        const a = K.ageYears(s, p);
        if (a < 16 || a > 50) continue;
        const o = K.kp(s, p);
        if (o) n.set(o.id, (n.get(o.id) || 0) + 1);
      }
      this.memo = { s, d, n };
    }
    return (this.memo.n.get(c.id) || 0) * K.arms(c);
  }
  // those who have promised to stand by a people: its allies and its overlord
  protectors(s, c, foe) {
    const K = this.K, lord = K.lordOf(s, c), out = K.alliesOf(s, c);
    if (lord && !out.includes(lord)) out.push(lord);
    return out.filter((o) => o !== foe && !K.isAlly(s, o, foe) && o.lord !== foe.id && K.isState(o));
  }
  // how the attacker's strength looks beside that of a people and its friends
  odds(s, a, b) {
    const help = this.protectors(s, b, a).reduce((n, o) => n + this.power(s, o), 0);
    return this.power(s, a) / Math.max(1, this.power(s, b) + 0.6 * help);
  }
  sworn(s, rel) {
    return !!(rel && rel.treaty && s.tick < rel.treaty.until);
  }

  // ---- a people's word ----
  wordOf(c) {
    return c.word == null ? WORD : c.word;
  }
  wordSay(v) {
    return v >= 82 ? 'their word is trusted everywhere' : v >= 66 ? 'known to keep their word' : v >= 48 ? 'taken at their word' : v >= 28 ? 'their word is doubted' : 'known as oath-breakers';
  }
  word(s, c, d, text) {
    c.word = Math.max(0, Math.min(100, this.wordOf(c) + d));
    c.deeds = c.deeds || [];
    c.deeds.push([s.tick, d > 0 ? 1 : -1, text]);
    if (c.deeds.length > 8) c.deeds.shift();
  }
  // two peoples only swear with someone whose oath is worth something
  trusted(a, b) {
    return this.wordOf(a) >= 30 && this.wordOf(b) >= 30;
  }

  // ---- pledges and old envoys, kept beside the people and not on them (a person's record is kept small) ----
  heldFrom(s, p) {
    return (s.pledges || []).find((g) => g.p === p.id) || null;
  }
  letGo(s, g) {
    s.pledges = s.pledges.filter((x) => x !== g);
  }

  // ---- sending someone ----
  fit(s, p, c) {
    const K = this.K;
    return !p.unfree && !p.outlaw && !p.sick && !p.hurt && !p.carry && !this.heldFrom(s, p) && p.id !== c.ruler && p.id !== c.regent && !(p.pregnantUntil > 0) && !K.busy(p) && !K.tiedHome(s, p);
  }
  // may an envoy get from one ruler's seat to the other's?
  road(s, a, b) {
    const K = this.K, A = K.seatOf(s, a), B = K.seatOf(s, b);
    if (!A || !B || !A.pop || !B.pop || A.nomad || B.nomad || A.steppe || B.steppe || A.siege) return null;
    const d = Math.hypot(A.x - B.x, A.y - B.y);
    if (d > REACH || (!K.canBoat(a) && K.regionAt(s, A.x, A.y) !== K.regionAt(s, B.x, B.y))) return null;
    return { A, B, d };
  }
  send(s, a, b, goal, data = {}) {
    const K = this.K;
    if (OFF || !K.isState(a) || !K.isState(b) || a.rebelOf || b.rebelOf) return null;
    s.envoys = s.envoys || [];
    // one errand at a time, except when calling for help
    if (s.envoys.some((e) => e.a === a.id && (e.goal === goal ? e.b === b.id : goal !== 'aid') && !e.home)) return null;
    const way = this.road(s, a, b);
    if (!way) return null;
    const nobles = new Set(a.nobles || []);
    const at = s.people.filter((p) => p.settle === way.A.id && K.ageYears(s, p) >= 18 && K.ageYears(s, p) <= 60 && this.fit(s, p, a));
    const worth = (p) => (nobles.has(p.id) ? 6 : 0) + ((s.missions || {})[p.id] || 0) * 4 + Math.min(8, K.respect(s, p) * 0.1) + (K.ageYears(s, p) >= 28 ? 3 : 0) + (p.sex === 'm' ? 2 : 0);
    const lead = at.sort((p, q) => worth(q) - worth(p) || p.id - q.id)[0];
    if (!lead) return null;
    const mate = at.find((p) => p !== lead && p.sex === 'm' && p.id !== lead.partner);
    const e = { id: (s.nextEnvoy = (s.nextEnvoy || 0) + 1), a: a.id, b: b.id, goal, at: s.tick, lead: lead.id, who: mate ? [lead.id, mate.id] : [lead.id], ...data };
    s.envoys.push(e);
    for (const [i, id] of e.who.entries()) {
      const p = K.byId(s, id);
      K.cancel(p);
      p.task = { type: 'envoy', env: e.id, stage: 0, tx: way.B.x + (i ? 1.2 : 0), ty: way.B.y + 1 };
      p.path = null;
    }
    (s.missions = s.missions || {})[lead.id] = (s.missions[lead.id] || 0) + 1;
    K.lifeAdd(s, lead, 'envoy', `Went as envoy to the ${b.name}, ${this.errand(e, s)}.`);
    return e;
  }
  errand(e, s) {
    if (e.goal === 'demand') return 'to demand what their ruler wanted or threaten war';
    if (e.goal === 'settle') return 'to settle a quarrel before it came to blows';
    if (e.goal === 'renew') return 'to swear the peace again';
    if (e.goal === 'pact') return `to swear friendship against the ${s.clans[e.foe - 1].name}`;
    if (e.goal === 'aid') return `to call for help against the ${s.clans[e.foe - 1].name}`;
    return `to make peace between them and the ${s.clans[e.foe - 1].name}`;
  }
  // one step of someone on an embassy
  step(s, p, task) {
    const K = this.K, e = (s.envoys || []).find((x) => x.id === task.env), home = K.stOf(s, p);
    const back = () => {
      task.stage = 2;
      task.tx = home.x;
      task.ty = home.y + 1;
      p.path = null;
    };
    if (K.isNight(s)) {
      task.asleep = true;
      return false;
    }
    task.asleep = false;
    if (task.stage < 2 && !e) back();
    if (task.stage === 0) {
      if (e.home) back(); // their errand was over before they came
      else {
        if (!K.walk(s, p, task.tx, task.ty)) return false;
        task.stage = 1;
        task.t = 100;
        if (e.lead === p.id) this.speak(s, e, p);
        if (!s.people.includes(p)) return false; // he was not let live
      }
    }
    if (task.stage === 1) {
      // guests are fed, whatever is thought of their message
      const host = K.seatOf(s, s.clans[e.b - 1]);
      if (p.hunger < 60 && host && host.food >= 1) {
        host.food -= 1;
        p.hunger = Math.min(100, p.hunger + 30);
      }
      if (e.home) task.t -= K.stride();
      if (task.t > 0) return false;
      back();
    }
    if (!K.walk(s, p, task.tx, task.ty)) return false;
    if (e && e.lead === p.id) this.homecoming(s, e);
    return true;
  }
  // the answer reaches the ruler who sent them
  homecoming(s, e) {
    if (e.done) return;
    e.done = true;
    if (e.goal !== 'demand' || e.answer !== 'no') return;
    const a = s.clans[e.a - 1], b = s.clans[e.b - 1], rel = this.rel(s, a, b);
    rel.demand = { by: a.id, at: s.tick, state: 'refused' };
    rel.t = Math.max(rel.t, 0.85);
  }

  // ---- at the other ruler's seat ----
  speak(s, e, p) {
    e.home = true; // spoken: the road from here leads home
    const K = this.K, a = s.clans[e.a - 1], b = s.clans[e.b - 1], live = K.livingClans(s);
    if (!live.includes(a) || !live.includes(b) || !K.isState(b)) return;
    this[e.goal](s, e, a, b, p, this.rel(s, a, b));
  }
  demand(s, e, a, b, p, rel) {
    const K = this.K, seat = K.seatOf(s, b), t = s.settlements[e.target - 1];
    if (K.warBetween(s, a, b) || !t || !t.pop || t.clan !== b.id || K.lordOf(s, b) === a) { delete rel.demand; return; }
    const tr = K.trait(s, b), R = this.odds(s, a, b), g = K.grudgeOf(rel, b);
    const ask = { tribute: 'bow and pay tribute every year', land: `give up the land around ${t.name}`, tin: `give up ${t.name} and its tin`, back: `give back ${t.name}`, border: `give up the borderland around ${t.name}` }[e.want];
    let yes = (R - 1.6) * 0.3 * (tr === 'cautious' ? 1.6 : tr === 'wise' ? 1.2 : tr === 'bold' ? 0.3 : 1) - g * 0.15 + (b.regent ? 0.1 : 0);
    yes = Math.max(0, Math.min(0.75, yes));
    const roll = this.dice(s, b, a, 11);
    if (roll < yes) {
      delete rel.demand;
      const years = 8 + Math.floor(this.dice(s, a, b, 12) * 8);
      let what;
      if (e.want === 'tribute' && !K.lordOf(s, b)) {
        b.lord = a.id;
        b.lordSince = s.tick;
        what = 'bowed without a fight, and will pay tribute every year';
        K.histMark(s, 'rule', `The ${b.name} bowed to the ${a.name}`);
      } else if (e.want === 'back' && t !== seat && R > 2) {
        K.handOver(s, t, a, b);
        what = `gave ${t.name} back without a fight`;
        K.histMark(s, 'rule', `${t.name} was given back to the ${a.name}`);
      } else {
        const got = this.gifts(s, seat, K.seatOf(s, a), 0.15, 0.3);
        what = `bought them off${got ? ` with ${got}` : ''}`;
      }
      this.swear(s, a, b, rel, years);
      K.log(s, `${p.name}, envoy of the ${a.name}, stood before ${this.chief(s, b)} of the ${b.name} and told them to ${ask}, or face war. The ${b.name} ${what}. Both swore to keep the peace for ${years} years.`, 'rule');
      K.addGrudge(s, b, a, 0.3);
      if (b.lord === a.id) this.givePledge(s, b, a, rel);
      return;
    }
    e.answer = 'no';
    const word = this.wordOf(a) < 30 ? ' Nobody trusts what they swear.' : '';
    // an envoy's life is sacred, and the few who forget it are remembered for it
    if (this.dice(s, b, a, 13) < 0.03 * (tr === 'bold' ? 2 : tr === 'just' || tr === 'wise' ? 0.2 : 1) * (1 + g)) {
      K.log(s, `${p.name}, envoy of the ${a.name}, told the ${b.name} to ${ask}, or face war. ${this.chief(s, b).replace(/^t/, 'T')} had the envoy killed. No people forgives such a thing.`, 'war');
      K.histMark(s, 'war', `The ${b.name} killed an envoy of the ${a.name}`);
      this.word(s, b, -22, `killed an envoy of the ${a.name}`);
      K.addGrudge(s, a, b, 1);
      this.homecoming(s, e);
      K.die(s, p, `was killed as an envoy among the ${b.name}`, true);
      return;
    }
    const why = R < 1 ? ` The ${b.name} think themselves the stronger${this.protectors(s, b, a).length ? ', with their friends beside them' : ''}.` : tr === 'bold' ? ' They would rather fight.' : word;
    K.log(s, `${p.name}, envoy of the ${a.name}, stood before ${this.chief(s, b)} of the ${b.name} and told them to ${ask}, or face war. The envoy was sent home with a refusal.${why}`, 'rule');
  }
  settle(s, e, a, b, p, rel) {
    const K = this.K;
    if (K.warBetween(s, a, b) || this.sworn(s, rel) || K.isAlly(s, a, b)) return;
    const tr = K.trait(s, b);
    const yes = 0.45 + (this.wordOf(a) - WORD) / 100 + (tr === 'wise' || tr === 'cautious' || tr === 'just' ? 0.15 : tr === 'bold' ? -0.2 : 0) - K.grudgeOf(rel, b) * 0.12;
    if (this.dice(s, a, b, 21) >= yes) {
      if (K.isMine(a) || K.isMine(b)) K.log(s, `${p.name} came from the ${a.name} to settle their quarrel with the ${b.name}, and went home without an answer.${this.wordOf(a) < 40 ? ` The ${b.name} would not take the word of a people known for breaking it.` : ''}`, 'rule');
      return;
    }
    const got = this.gifts(s, K.seatOf(s, a), K.seatOf(s, b), 0.05, 0.08), years = 5 + Math.floor(this.dice(s, a, b, 22) * 8);
    this.swear(s, a, b, rel, years);
    K.log(s, `${p.name}, envoy of the ${a.name}, settled their quarrel with the ${b.name}${got ? ` with a gift of ${got}` : ''}. The two peoples agreed where their lands end, and swore to keep the peace for ${years} years.`, 'rule');
    K.histMark(s, 'rule', `The ${a.name} and the ${b.name} swore peace`);
  }
  renew(s, e, a, b, p, rel) {
    const K = this.K;
    if (K.warBetween(s, a, b) || K.isAlly(s, a, b) || !rel.treaty) return;
    const yes = 0.6 + (this.wordOf(a) - WORD) / 90 - rel.t * 0.5 - K.grudgeOf(rel, b) * 0.12;
    if (this.dice(s, a, b, 31) >= yes) {
      if (K.isMine(a) || K.isMine(b)) K.log(s, `${p.name} came from the ${a.name} to swear the old peace again, but the ${b.name} would not bind themselves any longer.`, 'rule');
      return;
    }
    const n = (rel.treaty.n || 1) + 1, years = 10 + Math.floor(this.dice(s, a, b, 32) * 10);
    this.swear(s, a, b, rel, years, n);
    this.word(s, a, 3, `kept their peace with the ${b.name} and swore it again`);
    this.word(s, b, 3, `kept their peace with the ${a.name} and swore it again`);
    K.log(s, `${p.name}, envoy of the ${a.name}, and ${this.chief(s, b)} of the ${b.name} swore the peace between their peoples ${n === 2 ? 'a second time' : n === 3 ? 'a third time' : `for the ${n}th time`}, for ${years} years more.`, 'rule');
  }
  pact(s, e, a, b, p, rel) {
    const K = this.K, foe = s.clans[e.foe - 1];
    if (rel.t >= 0.5 || K.warBetween(s, a, b) || !this.trusted(a, b)) return;
    if (K.makeAlly(s, a, b, 'pact')) K.log(s, `${p.name} went as envoy to ${this.chief(s, b)}, and the ${a.name} and the ${b.name}, both at odds with the ${foe.name}, swore to stand together.`, 'rule');
  }
  // a call for help: b is the ally or overlord, foe the people that attacks the caller
  aid(s, e, a, b, p, rel) {
    const K = this.K, foe = s.clans[e.foe - 1], w = (s.wars || []).find((x) => x.id === e.war), lord = e.lord && (a.lord === b.id || a.lord === foe.id);
    if (!K.livingClans(s).includes(foe) || foe === b || (!lord && !K.isAlly(s, a, b))) return;
    const fr = this.rel(s, b, foe);
    if (!w) {
      // too late to help, but not to be angry
      if (a.lord === foe.id) {
        K.addGrudge(s, b, foe, lord ? 0.6 : 0.3);
        fr.t = Math.min(1, fr.t + 0.25);
        K.log(s, `${p.name} brought the call of the ${a.name} to the ${b.name} too late: they had bowed to the ${foe.name} already. The ${b.name} will not forget it.`, 'rule');
      }
      return;
    }
    if (K.warBetween(s, b, foe)) return; // they are fighting them as it is
    const tr = K.trait(s, b), pair = K.closestPair(s, b, foe), joint = (this.power(s, a) + this.power(s, b)) / Math.max(1, this.power(s, foe));
    const bound = this.sworn(s, fr), busy = (s.wars || []).some((x) => x.a === b.id || x.b === b.id);
    let yes = 0.3 + this.wordOf(b) * 0.004 + (rel.wed ? 0.15 : 0) + (lord ? 0.1 : 0) + ({ just: 0.2, bold: 0.12, pious: 0.05, cautious: -0.18, greedy: -0.12 }[tr] || 0) + fr.t * 0.15 + K.grudgeOf(fr, b) * 0.08;
    if (joint < 0.7) yes -= 0.3;
    if (busy) yes -= 0.3;
    if (bound) yes -= 0.25;
    if (b.regent) yes -= 0.15;
    const near = pair && pair.d < 85 && (K.canBoat(b) || K.regionAt(s, pair.st[0].x, pair.st[0].y) === K.regionAt(s, pair.st[1].x, pair.st[1].y));
    if (this.dice(s, b, a, 41) < yes) {
      const as = lord ? `overlords of the ${a.name}` : `allies of the ${a.name}`;
      if (!near) {
        const got = this.gifts(s, K.seatOf(s, b), K.seatOf(s, a), 0.12, 0.2);
        this.word(s, b, 3, `sent help to the ${a.name} against the ${foe.name}`);
        K.log(s, `The ${b.name}, ${as}, live too far off to march against the ${foe.name}${got ? `, but they sent ${got}` : ' and sent only good wishes'}.`, 'rule');
        return;
      }
      if (bound) {
        delete fr.treaty;
        this.word(s, b, -6, `broke their peace with the ${foe.name} to stand by the ${a.name}`);
      }
      this.word(s, b, 7, `went to war for the ${a.name} when called`);
      K.addGrudge(s, foe, b, 0.4);
      fr.t = 0.8;
      const [from, to] = pair.st;
      const n = { id: (s.nextWar = (s.nextWar || 0) + 1), a: b.id, b: foe.id, goal: 'aid', target: to.id, at: s.tick, score: 0, camp: 0, lastCamp: 0, men0: K.menOf(s, b), lost: 0, help: w.id, called: true };
      s.wars.push(n);
      K.log(s, `${this.chief(s, b).replace(/^t/, 'T')} of the ${b.name}, ${as}, kept ${lord ? 'the promise that tribute buys' : 'the oath'} and declared war on the ${foe.name}.${bound ? ` The ${b.name} had sworn peace to the ${foe.name} too, and could not keep both oaths.` : ''}`, 'war');
      K.histMark(s, 'war', `The ${b.name} went to war for the ${a.name}`);
      if (K.campaignSeason(s, b) && !busy) {
        n.lastCamp = s.tick;
        n.camp++;
        K.launchWar(s, b, from, to, fr, n);
      }
      return;
    }
    const why = busy ? 'they had a war of their own to fight' : bound ? `they had sworn peace to the ${foe.name}` : joint < 0.7 ? `the ${foe.name} were too strong` : b.regent ? 'a child was on their throne' : tr === 'greedy' ? 'they asked what they would be paid for it' : 'they said it was no quarrel of theirs';
    this.word(s, b, busy || bound ? -7 : -15, `left the ${a.name} to fight the ${foe.name} alone`);
    K.addGrudge(s, a, b, 0.5);
    if (lord && a.lord === b.id) {
      delete a.lord;
      K.log(s, `The ${a.name}, who pay tribute to the ${b.name}, called on them for help against the ${foe.name}. None came: ${why}. The ${a.name} will pay them no more.`, 'rule');
      K.histMark(s, 'rule', `The ${b.name} did not protect the ${a.name}`);
    } else {
      delete rel.ally;
      K.log(s, `The ${a.name} called on their allies the ${b.name} for help against the ${foe.name}. None came: ${why}. The alliance is over.`, 'rule');
      K.histMark(s, 'rule', `The ${b.name} did not stand by the ${a.name}`);
    }
  }
  // a third people speaks for peace
  mediate(s, e, a, b, p) {
    const K = this.K, foe = s.clans[e.foe - 1], w = (s.wars || []).find((x) => x.id === e.war);
    if (!w || w.civil || (s.raids || []).some((r) => !r.done && r.war === w.id)) return;
    const years = (s.tick - w.at) / K.YEAR, tr = K.trait(s, b);
    const yes = 0.2 + years * 0.08 + (w.score <= 0 ? 0.15 : -0.15) + (this.wordOf(a) - WORD) / 100 + (tr === 'bold' ? -0.15 : tr === 'just' || tr === 'wise' ? 0.15 : 0);
    if (this.dice(s, a, b, 51) >= yes) return;
    this.word(s, a, 6, `made peace between the ${b.name} and the ${foe.name}`);
    K.lifeAdd(s, p, 'envoy', `Made peace between the ${b.name} and the ${foe.name}.`);
    K.log(s, `${p.name} of the ${a.name} went between the ${b.name} and the ${foe.name} and talked both rulers into making peace.`, 'rule');
    K.histMark(s, 'rule', `The ${a.name} made peace between the ${b.name} and the ${foe.name}`);
    K.makePeace(s, w, s.clans[w.a - 1], s.clans[w.b - 1], 'talks');
    const i = s.wars.indexOf(w);
    if (i >= 0) s.wars.splice(i, 1);
  }
  gifts(s, from, to, food, silver) {
    if (!from || !to) return '';
    const f = Math.max(0, from.food - from.pop * 4) * food, m = Math.max(0, from.chest || 0) * silver, out = [];
    if (f >= 5) {
      from.food -= f;
      to.food += f;
      out.push(`${Math.round(f)} food`);
    }
    if (m >= 2) {
      from.chest -= m;
      to.chest = (to.chest || 0) + m;
      out.push(`${Math.round(m)} silver`);
    }
    return out.join(' and ');
  }
  swear(s, a, b, rel, years, n) {
    rel.truce = s.tick + this.K.YEAR * years;
    rel.treaty = { until: rel.truce, at: s.tick, by: 0, n: n || 1, ra: a.ruler, rb: b.ruler, ia: a.id };
    rel.t = Math.min(rel.t, 0.25);
  }

  // ---- before a war: called when a ruler is ready to march ----
  // true: not today (an envoy goes first, or it is not worth it)
  beforeWar(s, a, b, from, to, rel) {
    const K = this.K;
    if (OFF || !K.isState(b) || a.steppe || b.steppe || a.rebelOf || b.rebelOf) return false;
    // two peoples who pay the same overlord may not fight each other while he is watching
    const la = K.lordOf(s, a), lb = K.lordOf(s, b);
    if (la && la === lb && !la.regent && this.power(s, la) > this.power(s, a)) {
      rel.t *= 0.6;
      return true;
    }
    const D = rel.demand;
    if (D && D.by === a.id && D.state === 'refused' && s.tick - D.at < K.YEAR * 3) return false; // they were asked
    if (D && D.state === 'sent' && s.tick - D.at < K.YEAR * WAIT) return true; // no answer yet
    // the friends of the weaker side make a ruler think again
    const friends = this.protectors(s, b, a);
    if (friends.length && this.odds(s, a, b) < 0.75 * (K.trait(s, a) === 'bold' ? 0.7 : 1)) {
      rel.t = Math.max(0, rel.t - 0.2);
      if (!(rel.balked > s.tick - K.YEAR * 10)) K.log(s, `The ${a.name} were ready to march on the ${b.name}, but the ${friends[0].name} stand behind them, and ${this.chief(s, a)} thought better of it.`, 'rule');
      rel.balked = s.tick;
      return true;
    }
    const aim = K.warAim(s, a, b, from, to);
    if (aim.goal === 'throne') return false; // nobody gives up a throne for the asking
    if (!this.send(s, a, b, 'demand', { want: aim.goal, target: aim.target })) return false;
    rel.demand = { by: a.id, at: s.tick, state: 'sent' };
    return true;
  }
  // war is declared: the attacked call on those who promised to help
  onWar(s, w) {
    const K = this.K, a = s.clans[w.a - 1], b = s.clans[w.b - 1];
    w.called = true;
    if (OFF || w.civil || w.help || !K.isState(b)) return;
    const lord = K.lordOf(s, b);
    for (const o of this.protectors(s, b, a)) this.send(s, b, o, 'aid', { foe: a.id, war: w.id, lord: o === lord });
  }
  // a call for help that has not reached them yet
  waiting(s, a, b, foe) {
    return (s.envoys || []).some((e) => e.goal === 'aid' && e.a === a.id && e.b === b.id && e.foe === foe.id && !e.home);
  }
  // peace is made: the beaten side may have to give a child of its ruler
  peace(s, w, a, b, how, rel) {
    if (OFF || w.civil) return;
    rel.treaty.ra = a.ruler;
    rel.treaty.rb = b.ruler;
    rel.treaty.ia = a.id;
    delete rel.demand;
    if (how === 'won' || how === 'terms') this.givePledge(s, b, a, rel);
    else if (how === 'beaten') this.givePledge(s, a, b, rel);
  }

  // ---- pledges ----
  givePledge(s, c, host, rel) {
    const K = this.K, r = K.rulerOf(s, c), seat = K.seatOf(s, host);
    if (!r || !seat || !seat.pop || seat.nomad || c.steppe || host.steppe || this.dice(s, c, host, 61) > 0.6) return;
    const kids = s.people.filter((p) => (p.father === r.id || p.mother === r.id) && K.inClan(s, c, p) && !p.partner && !p.unfree && !p.outlaw && !this.heldFrom(s, p) && !K.busy(p) && K.ageYears(s, p) >= 6 && K.ageYears(s, p) < 19);
    // a ruler gives up a younger child sooner than the heir
    const p = kids.sort((x, y) => y.born - x.born)[0];
    if (!p) return;
    (s.pledges = s.pledges || []).push({ p: p.id, c: c.id, host: host.id, at: s.tick, until: rel.treaty.until });
    K.moveCourt(s, p, seat);
    const kid = p.sex === 'f' ? 'daughter' : 'son';
    K.log(s, `As a pledge that the ${c.name} will keep the peace, ${this.chief(s, c)} gave ${p.name}, a ${kid} of ${Math.floor(K.ageYears(s, p))}, into the keeping of the ${host.name}.`, 'rule');
    K.lifeAdd(s, p, 'envoy', `Was given to the ${host.name} as a pledge for the peace, and went to live at ${seat.name}.`);
  }
  pledgeHome(s, g, p, why) {
    const K = this.K, c = s.clans[g.c - 1], host = s.clans[g.host - 1];
    const seat = K.seatOf(s, c) || s.settlements.filter((t) => t.clan === c.id && t.pop).sort((x, y) => y.pop - x.pop)[0];
    const y = Math.max(1, Math.round((s.tick - g.at) / K.YEAR)), yrs = y === 1 ? 'a year' : `${y} years`;
    this.letGo(s, g);
    if (!seat) return;
    if (y >= 4) (s.fostered = s.fostered || {})[p.id] = host.id; // someone who grew up there
    K.moveCourt(s, p, seat);
    K.log(s, why === 'heir' ? `The ${host.name} let ${p.name} go home to the ${c.name} after ${yrs} as a pledge, now that ${p.sex === 'f' ? 'her' : 'his'} parent was dead and the rule stood open.` : `${p.name} came home to the ${c.name} after ${yrs} among the ${host.name}: the peace was kept, and the pledge given back.`, 'rule');
    K.lifeAdd(s, p, 'envoy', `Came home after ${yrs} as a pledge among the ${host.name}.`);
  }
  // c broke its oath to host while host held c's child
  pledgePays(s, c, host) {
    const K = this.K, tr = K.trait(s, host), out = [];
    for (const g of (s.pledges || []).filter((x) => x.c === c.id && x.host === host.id)) {
      const p = K.byId(s, g.p);
      this.letGo(s, g);
      if (!p) continue;
      const y = Math.max(1, Math.round((s.tick - g.at) / K.YEAR));
      if (K.ageYears(s, p) >= 16 && this.dice(s, host, p, 71) < (tr === 'bold' || tr === 'greedy' ? 0.5 : tr === 'just' || tr === 'pious' ? 0.05 : 0.25) * (y >= 8 ? 0.5 : 1)) {
        out.push(` ${p.name}, whom they held as a pledge, was put to death for it.`);
        K.die(s, p, `was put to death among the ${host.name} when the ${c.name} broke their oath`, true);
      } else {
        out.push(` ${p.name}, whom they held as a pledge, will never be sent home.`);
        K.lifeAdd(s, p, 'envoy', `The ${c.name} broke the oath ${p.sex === 'f' ? 'she' : 'he'} was given for. The ${host.name} let ${p.sex === 'f' ? 'her' : 'him'} live, but never go home.`);
      }
    }
    return out.join('');
  }

  // ---- a broken oath ----
  // how likely a people is, on a given day, to break the peace it swore to another
  breaking(s, a, b, rel) {
    const K = this.K, tr = K.trait(s, a), pair = K.closestPair(s, a, b);
    if (!pair || pair.d > 60 || pair.st.some((t) => t.steppe || t.nomad)) return 0;
    if (!K.canBoat(a) && K.regionAt(s, pair.st[0].x, pair.st[0].y) !== K.regionAt(s, pair.st[1].x, pair.st[1].y)) return 0;
    const R = this.odds(s, a, b);
    if (R < 1.15 || s.tick - rel.treaty.at < K.YEAR * 2) return 0;
    const [A] = pair.st;
    const want = (K.claimsOn(s, a, b).length ? 1.5 : 0) + (A.food / Math.max(1, A.pop) < 4 ? 1 : 0) + rel.t * 2 + K.grudgeOf(rel, a) * 0.8 + (b.regent ? 0.8 : 0) + Math.min(1.5, (R - 1.15) * 0.5);
    let q = 0.009 * want * ({ greedy: 1.8, bold: 1.6, wise: 0.6, pious: 0.6, cautious: 0.4, just: 0.12 }[tr] || 1);
    q *= 1 + Math.max(0, WORD - this.wordOf(a)) / 40; // the second time comes easier
    const mine = rel.treaty.ia === a.id ? rel.treaty.ra : rel.treaty.rb;
    if (mine && mine !== a.ruler) q *= 1.8; // his father swore it, not he
    if ((rel.treaty.n || 1) > 1) q *= 0.5;
    if (rel.wed) q *= 0.4;
    if ((s.pledges || []).some((g) => g.c === a.id && g.host === b.id)) q *= 0.25;
    if (a.ruler && (s.fostered || {})[a.ruler] === b.id) q *= 0.3;
    return q;
  }
  breakOath(s, a, b, rel) {
    const K = this.K, pair = K.closestPair(s, a, b), left = Math.max(1, Math.round((rel.treaty.until - s.tick) / K.YEAR));
    const mine = rel.treaty.ia === a.id ? rel.treaty.ra : rel.treaty.rb;
    delete rel.treaty;
    delete rel.demand;
    rel.truce = 0;
    rel.t = 0.95;
    this.word(s, a, -30, `broke their sworn peace with the ${b.name}`);
    K.addGrudge(s, b, a, 1);
    const paid = this.pledgePays(s, a, b);
    K.log(s, `${this.chief(s, a).replace(/^t/, 'T')} of the ${a.name} broke the peace sworn to the ${b.name}, with ${left} year${left > 1 ? 's' : ''} of it left to run${mine && mine !== a.ruler ? ', saying it was another who swore it' : ''}.${paid}`, 'war');
    K.histMark(s, 'war', `The ${a.name} broke their oath to the ${b.name}`);
    // word of it goes round: neighbours grow wary, and some allies want no part of it
    const gone = [];
    for (const o of K.livingClans(s)) {
      if (o === a || o === b || !K.heard(s, o, a)) continue;
      const r = this.rel(s, a, o);
      r.t = Math.min(1, r.t + 0.1);
      if (r.ally && !r.wed && K.isState(o) && this.dice(s, o, a, 81) < 0.4) {
        delete r.ally;
        gone.push(o.name);
      }
    }
    if (gone.length) K.log(s, `The ${gone.join(' and the ')} would not stand by oath-breakers, and ended their alliance with the ${a.name}.`, 'rule');
    this.march(s, a, b, pair.st[0], pair.st[1], rel);
  }
  march(s, a, b, from, to, rel) {
    const K = this.K, w = K.declareWar(s, a, b, from, to, rel);
    delete rel.demand;
    w.lastCamp = s.tick;
    w.camp++;
    K.launchWar(s, a, from, s.settlements[w.target - 1], rel, w);
  }

  // ---- once a day ----
  day(s) {
    if (OFF) return;
    const K = this.K, live = K.livingClans(s), alive = new Set(live);
    this.errands(s);
    this.pledges(s, alive);
    this.wars(s, live, alive);
    for (const c of live) {
      if (c.word == null) continue;
      // what was done long ago weighs less, and least of all under a new ruler
      if (c.wordBy !== c.ruler) {
        if (c.wordBy && c.word < WORD) c.word += (WORD - c.word) * 0.4;
        c.wordBy = c.ruler;
      }
      c.word += (WORD - c.word) * 0.004;
    }
    const states = live.filter((c) => K.isState(c) && !c.rebelOf && !c.steppe);
    for (let i = 0; i < states.length; i++)
      for (let j = i + 1; j < states.length; j++) this.pair(s, states[i], states[j]);
  }
  pair(s, a, b) {
    const K = this.K, rel = s.rel && s.rel[K.relKey(a, b)];
    if (!rel || a.lord === b.id || b.lord === a.id) return;
    const war = K.warBetween(s, a, b);
    if (war) return;
    const D = rel.demand;
    if (D && s.tick - D.at > K.YEAR * 3) delete rel.demand;
    // refused: the threat is made good in the next season for it
    if (rel.demand && D.state === 'refused' && !this.sworn(s, rel) && !K.isAlly(s, a, b)) {
      const x = D.by === a.id ? a : b, y = x === a ? b : a, pair = K.closestPair(s, x, y);
      if (pair && pair.d < 85 && K.campaignSeason(s, x) && !K.civilOf(s, x) && !(s.wars || []).some((w) => w.a === x.id) && this.dice(s, x, y, 91) < 0.5) this.march(s, x, y, pair.st[0], pair.st[1], rel);
      return;
    }
    if (rel.treaty) {
      if (s.tick >= rel.treaty.until) {
        // run out, and kept to the end
        this.word(s, a, 3, `kept their sworn peace with the ${b.name}`);
        this.word(s, b, 3, `kept their sworn peace with the ${a.name}`);
        delete rel.treaty;
        return;
      }
      for (const [x, y] of [[a, b], [b, a]]) {
        if (!K.campaignSeason(s, x) || K.isAlly(s, x, y) || K.civilOf(s, x) || (s.wars || []).some((w) => w.a === x.id || w.b === x.id)) continue;
        if (this.dice(s, x, y, 95) < this.breaking(s, x, y, rel)) return this.breakOath(s, x, y, rel);
      }
      if (rel.treaty.until - s.tick < K.YEAR * 1.5 && !(rel.renewAt > s.tick) && rel.t < 0.5 && this.dice(s, a, b, 96) < 0.2) {
        const x = this.power(s, a) <= this.power(s, b) ? a : b; // the weaker has more to lose
        if (this.send(s, x, x === a ? b : a, 'renew')) rel.renewAt = s.tick + K.YEAR * 3;
      }
      return;
    }
    // neighbours falling out: the weaker, or the wiser, sends someone before it comes to blows
    if (rel.t >= 0.4 && rel.t < 0.9 && !rel.ally && !(rel.settleAt > s.tick)) {
      const x = this.power(s, a) <= this.power(s, b) ? a : b, tr = K.trait(s, x);
      const q = 0.025 * ({ wise: 1.8, cautious: 1.6, just: 1.4, bold: 0.3 }[tr] || 1);
      if (this.dice(s, a, b, 97) < q && this.send(s, x, x === a ? b : a, 'settle')) rel.settleAt = s.tick + K.YEAR * 5;
    }
  }
  // envoys who died on the road, or whose errand has lasted too long
  errands(s) {
    const K = this.K;
    for (const e of s.envoys || []) {
      const on = e.who.map((id) => K.byId(s, id)).filter((p) => p && p.task && p.task.type === 'envoy' && p.task.env === e.id);
      if (on.length && s.tick - e.at < K.YEAR * 2) {
        if (!on.some((p) => p.id === e.lead)) e.lead = on[0].id; // the other goes on alone
        continue;
      }
      if (!e.home) {
        const a = s.clans[e.a - 1], b = s.clans[e.b - 1];
        if (K.isMine(a) && !on.length) K.log(s, `The envoy the ${a.name} sent to the ${b.name} never came back.`, 'rule');
        if (e.goal === 'demand') delete this.rel(s, a, b).demand;
        e.home = true;
      }
      if (e.answer) this.homecoming(s, e); // the word gets home without them
      for (const p of on) K.cancel(p);
      e.over = true;
    }
    if (s.envoys) s.envoys = s.envoys.filter((e) => !e.over);
  }
  pledges(s, alive) {
    const K = this.K;
    for (const book of [s.missions, s.fostered]) for (const id in book || {}) if (!K.byId(s, +id)) delete book[id];
    for (const g of [...(s.pledges || [])]) {
      const p = K.byId(s, g.p), c = s.clans[g.c - 1], host = s.clans[g.host - 1];
      if (!p || !alive.has(c) || K.kp(s, p) === c || p.unfree) this.letGo(s, g);
      else if (!alive.has(host) || K.kp(s, p) !== host || s.tick >= g.until) this.pledgeHome(s, g, p, 'kept');
      else if (c.ruler && !K.byId(s, c.ruler) && (p.father === c.ruler || p.mother === c.ruler)) this.pledgeHome(s, g, p, 'heir');
    }
  }
  wars(s, live, alive) {
    const K = this.K;
    for (const w of [...(s.wars || [])]) {
      if (!w.called) this.onWar(s, w);
      if (!w.help || !s.wars.includes(w)) continue;
      const main = s.wars.find((x) => x.id === w.help), a = s.clans[w.a - 1], b = s.clans[w.b - 1];
      if (main && w.score >= 3 && main.score > -4) main.score = -4; // beaten by the friends of those they attacked
      if (main || !alive.has(a) || !alive.has(b) || (s.raids || []).some((r) => !r.done && r.war === w.id)) continue;
      K.makePeace(s, w, a, b, 'over');
      s.wars.splice(s.wars.indexOf(w), 1);
    }
    // a war that drags on brings a third people with a good name to speak for peace
    for (const w of s.wars || []) {
      if (w.civil || w.help || s.tick - w.at < K.YEAR * 1.5 || w.talks > s.tick) continue;
      const a = s.clans[w.a - 1], b = s.clans[w.b - 1];
      const c = live.filter((o) => o !== a && o !== b && K.isState(o) && !o.rebelOf && this.wordOf(o) >= WORD - 2 && K.heard(s, o, a) && K.heard(s, o, b) && !(s.wars || []).some((x) => x.a === o.id || x.b === o.id) && K.isAlly(s, o, a) === K.isAlly(s, o, b)).sort((x, y) => this.wordOf(y) - this.wordOf(x) || x.id - y.id)[0];
      if (c && this.dice(s, c, a, 98) < 0.06 && this.send(s, c, a, 'mediate', { foe: b.id, war: w.id })) w.talks = s.tick + K.YEAR * 2;
    }
  }

  // ---- for the screen: how a people stands with every other it knows of ----
  view(s, c) {
    const K = this.K;
    if (!c.techs.chiefdom) return null;
    const yrs = (t) => Math.max(1, Math.round(t / K.YEAR));
    const name = (id) => s.clans[id - 1].name;
    const held = (s.pledges || []).filter((g) => g.c === c.id || g.host === c.id), named = (g) => (K.byId(s, g.p) || {}).name;
    const others = K.livingClans(s).filter((o) => o !== c && K.heard(s, c, o)).map((o) => {
      const rel = (s.rel && s.rel[K.relKey(c, o)]) || { t: 0 }, w = K.warBetween(s, c, o);
      const sworn = this.sworn(s, rel) ? yrs(rel.treaty.until - s.tick) : 0;
      const kind = w ? 'war' : o.lord === c.id ? 'subject' : c.lord === o.id ? 'lord' : rel.ally ? 'ally' : sworn ? 'sworn' : rel.t >= 0.6 ? 'hostile' : rel.t >= 0.3 ? 'wary' : 'calm';
      return {
        name: o.name, color: o.color, kind, sworn, times: sworn ? rel.treaty.n || 1 : 0, why: rel.ally ? rel.why : null, wed: !!rel.wed,
        years: w ? yrs(s.tick - w.at) : 0, mainly: w && w.help ? name((s.wars.find((x) => x.id === w.help) || w).b) : null,
        ours: +K.grudgeOf(rel, c).toFixed(2), theirs: +K.grudgeOf(rel, o).toFixed(2),
        word: o.techs.chiefdom ? this.wordSay(this.wordOf(o)) : null,
        demand: rel.demand ? { mine: rel.demand.by === c.id, state: rel.demand.state } : null,
        given: held.filter((g) => g.host === o.id).map(named).filter(Boolean),
        taken: held.filter((g) => g.c === o.id).map(named).filter(Boolean),
      };
    });
    const order = ['war', 'lord', 'subject', 'ally', 'hostile', 'sworn', 'wary', 'calm'];
    others.sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind) || (x.name < y.name ? -1 : 1));
    return {
      word: Math.round(this.wordOf(c)), say: this.wordSay(this.wordOf(c)), others,
      deeds: (c.deeds || []).slice().reverse().map(([t, d, text]) => ({ year: Math.floor(t / K.YEAR) + 1, good: d > 0, text })),
      envoys: (s.envoys || []).filter((e) => (e.a === c.id || e.b === c.id) && !e.done).map((e) => {
        const p = K.byId(s, e.lead);
        return { name: p ? p.name : 'An envoy', from: name(e.a), to: name(e.b), mine: e.a === c.id, goal: e.goal, foe: e.foe ? name(e.foe) : null, home: !!e.home };
      }),
    };
  }
}
module.exports = { Envoys };
