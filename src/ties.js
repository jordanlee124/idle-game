// Ties between ordinary people: friendship, love, marriages warm and cold, and bad blood.
//
// Everyone keeps a small circle (p.circle): the people they like or cannot stand, as
// [id, warmth -100..100, since, state, why]; both sides hold the same tie. It grows out of who lives
// and works beside whom: age-mates, workmates and neighbours meet, and how two people take to each
// other depends on both their temperaments and on the pair. A tie can become a close friendship, or
// go sour until a quarrel makes two people enemies.
//
// Unmarried people fall in love (p.sweet), court for a while, and marry each other rather than
// whoever is found for them. Their families may forbid it: a poor match, a ruler's child, a quarrel
// between the fathers, a blood feud. Then some run away together, some wear their parents down, and
// some give each other up and remember it all their lives (p.lost). A marriage has a warmth of its
// own (p.mate = [id, warmth, told]).
//
// What it leads to: enemies come to blows, and the killings that start blood feuds come out of old
// quarrels; the sons and brothers of the dead take revenge; a wedding can end a feud; friends share
// with a friend in need and take in their orphans; grief weighs on those left behind.
//
// All chances here come from the ties' own dice (a hash of the people and the day), not the world's.
const CIRCLE = 8; // how many people one person keeps in mind
const FRIENDS = 3; // close friends at one time
const FRIEND_AT = 42, SOUR_AT = -42;
const WED = process.env.TIES_WED !== '0'; // 0: nobody marries for love or waits for it (growth checks)
const FOLD_LOG = 150; // in a world with more people than this the small news is left to the life stories

class Ties {
  // K: the parts of the simulation this needs (see the end of sim.js)
  constructor(K) {
    this.K = K;
    this.quiet = false;
    this.shift = 0;
  }

  // ---- dice and temperament ----
  dice(s, a, k) {
    return this.K.hash(a, k + (Math.floor(s.tick / this.K.DAY) + this.shift) * 131, s.seed + 9100);
  }
  pair(s, a, b, k = 0) {
    return this.K.hash(Math.min(a.id, b.id), Math.max(a.id, b.id) + k * 100003, s.seed + 77);
  }
  temper(s, p) {
    const h = (k) => this.K.hash(p.id, k, s.seed + 501);
    return { warm: h(11), hot: h(12), bold: h(13) };
  }
  temperWord(s, p) {
    const t = this.temper(s, p), out = [];
    if (t.warm > 0.72) out.push('warm-hearted');
    else if (t.warm < 0.2) out.push('hard to get to know');
    if (t.hot > 0.75) out.push('quick to anger');
    else if (t.hot < 0.2) out.push('slow to anger');
    if (t.bold > 0.8) out.push('daring');
    else if (t.bold < 0.15) out.push('careful');
    return out.slice(0, 2).join(', ') || 'even-tempered';
  }
  // how two people take to each other, about -1 to 1
  affinity(s, p, q) {
    const a = this.temper(s, p), b = this.temper(s, q);
    let v = 0.14 + (this.pair(s, p, q) * 2 - 1) * 0.8 + (a.warm + b.warm - 1) * 0.3 - Math.max(0, a.hot + b.hot - 1.2) * 0.35;
    v -= Math.min(0.5, Math.abs(p.born - q.born) / this.K.YEAR / 40);
    if (p.sex === q.sex) v += 0.1;
    if (p.job && p.job === q.job) v += 0.08;
    if ((p.folk || 0) !== (q.folk || 0)) v -= 0.1;
    if (this.K.atFeud(s, p, q)) v -= 0.7;
    return Math.max(-1, Math.min(1, v));
  }

  // ---- the circle ----
  tie(p, id) {
    return p.circle ? p.circle.find((e) => e[0] === id) : undefined;
  }
  state(p, id) {
    const e = this.tie(p, id);
    return e ? e[3] : null;
  }
  drop(s, p, id) {
    const cut = (a, b) => {
      if (a && a.circle) a.circle = a.circle.filter((e) => e[0] !== b);
    };
    cut(p, id);
    cut(this.K.byId(s, id), p.id);
  }
  // make room for one more: the faintest tie is forgotten
  room(s, p, strong) {
    if (!p.circle) p.circle = [];
    if (p.circle.length < CIRCLE) return true;
    const weak = p.circle.filter((e) => !e[3]).sort((a, b) => Math.abs(a[1]) - Math.abs(b[1]))[0];
    if (!weak || (!strong && Math.abs(weak[1]) > 12)) return false;
    this.drop(s, p, weak[0]);
    return true;
  }
  // set the tie between two people, on both sides
  set(s, p, q, v, state = null, why = null) {
    for (const [a, b] of [[p, q], [q, p]]) {
      const e = this.tie(a, b.id);
      if (e) {
        e[1] = v;
        if (e[3] !== state) e[2] = s.tick;
        e[3] = state;
        e[4] = why;
      } else {
        if (!this.room(s, a, !!state)) return this.drop(s, p, q.id);
        a.circle.push([b.id, v, s.tick, state, why]);
      }
    }
  }
  of(s, p, state) {
    return (p.circle || []).filter((e) => e[3] === state).map((e) => this.K.byId(s, e[0])).filter(Boolean);
  }
  // someone both count as a friend
  between(s, p, q) {
    const mine = new Set(this.of(s, p, 'friend').map((f) => f.id));
    return this.of(s, q, 'friend').find((f) => mine.has(f.id)) || null;
  }

  tell(s, p, kind, text) {
    if (!this.quiet) this.K.lifeAdd(s, p, kind, text);
  }
  news(s, p, text, kind, always) {
    if (!this.quiet && this.K.mine(s, p) && (always || s.people.length < FOLD_LOG)) this.K.log(s, text, kind);
  }

  // ---- once a day ----
  day(s) {
    if (!s.tiesOn) {
      this.begin(s);
      s.tiesOn = 1;
    }
    this.gone(s);
    const places = this.places(s);
    this.known(s);
    this.meet(s, places);
    this.inheritance(s);
    this.courting(s, places);
    this.marriages(s);
    this.peaceWeddings(s);
  }
  places(s) {
    const m = new Map();
    for (const p of s.people) {
      if (p.outlaw || this.K.ageYears(s, p) < 5) continue;
      if (!m.has(p.settle)) m.set(p.settle, []);
      m.get(p.settle).push(p);
    }
    for (const l of m.values()) l.sort((a, b) => a.born - b.born || a.id - b.id);
    return m;
  }
  // a new world, or one from before ties: people already have friends, and marriages their warmth
  begin(s) {
    this.quiet = true;
    const places = this.places(s);
    for (let k = 1; k <= 30; k++) {
      this.shift = -k;
      this.known(s);
      this.meet(s, places);
    }
    this.shift = 0;
    for (const p of s.people) {
      const q = p.partner && this.K.byId(s, p.partner);
      if (q) p.mate = [q.id, this.settled(s, p, q), 1];
    }
    this.quiet = false;
  }

  // those who have died or gone since yesterday
  gone(s) {
    const { byId, graves, YEAR, hisHer, cap1 } = this.K;
    for (const p of s.people) {
      if (p.circle) for (const e of [...p.circle]) {
        if (byId(s, e[0])) continue;
        p.circle.splice(p.circle.indexOf(e), 1);
        const g = graves.get(e[0]);
        if (!g || !e[3]) continue;
        const how = g.gone ? 'sailed away over the sea' : `died (${g.cause.replace(/^was /, '')})`;
        if (e[3] === 'friend') {
          this.tell(s, p, 'friend', `${cap1(hisHer(p))} friend ${g.p.name} ${how}.`);
          if (!g.gone && e[1] > 65) this.grieve(s, p, g.p.name, 0.5);
        } else if (s.tick - e[2] > this.K.YEAR * 4 && !new RegExp(`killed by ${p.name}\\b`).test(g.cause || '')) this.tell(s, p, 'rival', `${cap1(hisHer(p))} old enemy ${g.p.name} ${how}.`);
      }
      if (p.mate && p.mate[0] !== p.partner) {
        const g = graves.get(p.mate[0]);
        if (g && !g.gone && p.mate[1] > 55) this.grieve(s, p, g.p.name, 1, true);
        p.mate = null;
      }
      if (p.grief && p.grief.until <= s.tick) p.grief = null;
      if (p.sweet && !byId(s, p.sweet)) {
        const g = graves.get(p.sweet);
        if (p.sweetOn && g) {
          this.tell(s, p, 'love', `${g.p.name}, whom ${this.K.heShe(p)} loved and hoped to marry, ${g.gone ? 'sailed away over the sea' : 'died'}.`);
          if (!g.gone) this.grieve(s, p, g.p.name, 1);
        }
        this.unlove(p);
      }
      if (p.lost && !byId(s, p.lost)) p.lost = null;
    }
  }
  grieve(s, p, who, years, wed) {
    const until = s.tick + years * this.K.YEAR;
    if (!p.grief || p.grief.until < until) p.grief = { who, until, wed: !!wed };
  }

  // ---- friends and enemies ----
  known(s) {
    const { byId, ageYears } = this.K;
    for (const p of s.people) {
      if (!p.circle || !p.circle.length) continue;
      for (const e of [...p.circle]) {
        if (e[0] < p.id) continue; // each pair once
        const q = byId(s, e[0]);
        if (!q) continue;
        const here = p.settle === q.settle && !p.outlaw && !q.outlaw, st = e[3];
        if (st === 'foe') {
          if (here) this.enemies(s, p, q, e);
          else if (this.dice(s, p.id + q.id, 5) < 0.004) this.set(s, p, q, 0); // out of sight, out of mind
          continue;
        }
        let v = e[1];
        if (here) v += (this.affinity(s, p, q) * 100 - v) * 0.1 * this.dice(s, p.id * 3 + q.id, 6);
        else v *= st === 'friend' ? 0.9985 : 0.985; // an old friend far away is not soon forgotten
        if (!here && Math.abs(v) < 5) {
          this.drop(s, p, q.id);
          continue;
        }
        e[1] = v;
        const r = this.tie(q, p.id);
        if (r) r[1] = v;
        const young = Math.min(ageYears(s, p), ageYears(s, q));
        if (st === 'friend') {
          if (v < 20) this.set(s, p, q, v);
          else if (here) this.lendHand(s, p, q);
        } else if (here && v >= FRIEND_AT && young >= 9) this.befriend(s, p, q, v);
        else if (here && v <= SOUR_AT && young >= 15 && this.dice(s, p.id * 5 + q.id, 7) < 0.006) this.quarrel(s, p, q);
      }
    }
  }
  befriend(s, p, q, v) {
    const { ageYears, jobName, kp, kin } = this.K;
    const full = (a) => a.circle.filter((e) => e[3] === 'friend').length >= FRIENDS;
    if (full(p) || full(q) || kin(s, p, q)) return;
    this.set(s, p, q, v, 'friend');
    const kids = ageYears(s, p) < 14 && ageYears(s, q) < 14;
    for (const [a, b] of [[p, q], [q, p]]) {
      const how = kids ? `Ran about all day with ${b.name}, ${this.K.hisHer(a)} closest friend.`
        : a.job && a.job === b.job ? `Became close friends with ${b.name}, a fellow ${jobName(a.job, kp(s, a)).toLowerCase()}.` : `Became close friends with ${b.name}.`;
      this.tell(s, a, 'friend', how);
    }
  }
  // a friend with plenty shares with one who has nothing
  lendHand(s, p, q) {
    const [rich, poor] = (p.wealth || 0) > (q.wealth || 0) ? [p, q] : [q, p];
    if (this.quiet || (poor.wealth || 0) >= 4 || (rich.wealth || 0) < 50 || rich.unfree || poor.unfree || this.K.ageYears(s, poor) < 16) return;
    if (this.dice(s, poor.id, 8) >= 0.06) return;
    const n = Math.min(20, rich.wealth * 0.1);
    rich.wealth -= n;
    poor.wealth = (poor.wealth || 0) + n;
    const e = this.tie(poor, rich.id), r = this.tie(rich, poor.id);
    if (e[4] === 'helped') return;
    e[4] = r[4] = 'helped';
    this.tell(s, poor, 'friend', `Had almost nothing left, and ${this.K.hisHer(poor)} friend ${rich.name} shared with ${poor.sex === 'f' ? 'her' : 'him'}.`);
    this.tell(s, rich, 'friend', `Shared what ${this.K.heShe(rich)} had with ${this.K.hisHer(rich)} friend ${poor.name}, who was in need.`);
  }
  // what two people fall out over: something that is really between them
  cause(s, p, q) {
    const { kp, ageYears } = this.K, c = kp(s, p), why = [];
    const men = p.sex === 'm' && q.sex === 'm';
    if (p.job && p.job === q.job && (p.xp || 0) > 20 && (q.xp || 0) > 20) why.push(p.job === 'hunter' ? 'over who had the right to a kill' : `over which was the better ${this.K.jobName(p.job, c).toLowerCase()}`);
    if (c.techs.farming && this.landed(s).has(p.id) && this.landed(s).has(q.id)) why.push('over a field boundary', 'over water for the fields');
    if (c.techs.husbandry && (p.job === 'herder' || q.job === 'herder')) why.push('over a stolen sheep');
    if (c.techs.barter && Math.abs((p.wealth || 0) - (q.wealth || 0)) > 30) why.push('over a debt');
    if (!c.techs.farming) why.push('over the sharing out of meat');
    const kids = (a) => a.children > 0 && ageYears(s, a) < 45;
    if (kids(p) && kids(q)) why.push('over their children');
    // small things, when there is nothing weightier between them
    if (why.length < 2) why.push(...(men ? ['over an insult', 'over a broken promise', 'over a boast', 'over a borrowed axe'] : ['over gossip', 'over a borrowed pot never given back', 'over a sharp word at the water', 'over firewood']));
    return why[Math.floor(this.pair(s, p, q, 3) * why.length)];
  }
  landed(s) {
    if (!this.land || this.landAt !== s.tick || this.landS !== s) {
      this.land = new Set(Object.values(s.fieldOwner || {}));
      this.landAt = s.tick;
      this.landS = s;
    }
    return this.land;
  }
  quarrel(s, p, q, why = this.cause(s, p, q)) {
    if (this.of(s, p, 'foe').length >= 2 || this.of(s, q, 'foe').length >= 2) return false;
    this.set(s, p, q, -60, 'foe', why);
    for (const [a, b] of [[p, q], [q, p]]) this.tell(s, a, 'rival', `Fell out with ${this.K.kin(s, a, b) ? `${this.K.hisHer(a)} ${b.sex === 'f' ? 'sister' : 'brother'} ` : ''}${b.name} ${why}.`);
    this.news(s, p, `${p.name} and ${q.name} fell out ${why}.`, 'info');
    return true;
  }
  enemies(s, p, q, e) {
    const { ageYears, hurt } = this.K;
    if (this.quiet) return;
    const a = ageYears(s, p), b = ageYears(s, q), why = e[4] || 'over an old quarrel';
    const blood = /^over the killing/.test(why);
    // peace: with the years, or because a friend of both, or kinship, brings them together
    const friend = this.between(s, p, q), kin = this.K.kin(s, p, q);
    if (!this.K.atFeud(s, p, q) && this.dice(s, p.id + q.id * 3, 9) < (0.011 + (friend ? 0.015 : 0) + (kin ? 0.01 : 0) + (Math.min(a, b) > 50 ? 0.01 : 0)) * (blood ? 0.2 : 1)) {
      const yrs = Math.floor((s.tick - e[2]) / this.K.YEAR);
      this.set(s, p, q, 5);
      const by = friend ? ` Their friend ${friend.name} brought them together.` : '';
      for (const [x, y] of [[p, q], [q, p]]) this.tell(s, x, 'friend', `Made peace with ${y.name}${yrs >= 2 ? ` after ${yrs} years` : ''}.${by}`);
      return;
    }
    if (a < 15 || b < 15 || a > 60 || b > 60 || p.sex !== q.sex) return;
    const hot = (this.temper(s, p).hot + this.temper(s, q).hot) / 2;
    if (this.dice(s, p.id * 7 + q.id, 10) >= 0.03 * hot * hot * (p.sex === 'm' ? 1 : 0.2)) return;
    const [won, beat] = this.dice(s, p.id, 11) < 0.5 ? [p, q] : [q, p];
    beat.health = Math.max(Math.min(beat.health, 30), beat.health - 20);
    this.tell(s, won, 'rival', `Came to blows with ${beat.name} ${why}, and beat ${beat.sex === 'f' ? 'her' : 'him'}.`);
    this.tell(s, beat, 'rival', `Came to blows with ${won.name} ${why}, and was beaten.`);
    this.news(s, p, `${won.name} and ${beat.name} came to blows ${why}.`, 'hurt');
    if (this.dice(s, beat.id, 12) < 0.12) hurt(s, beat, 'a broken arm in a brawl');
  }
  meet(s, places) {
    for (const all of places.values()) {
      const n = all.length;
      if (n < 3) continue;
      const crews = new Map();
      for (const p of all) if (p.job) {
        if (!crews.has(p.job)) crews.set(p.job, []);
        crews.get(p.job).push(p);
      }
      for (let i = 0; i < n; i++) {
        const p = all[i];
        // someone near in age, and a workmate (or anyone at all)
        const step = 1 + Math.floor(this.dice(s, p.id, 1) * Math.min(8, n - 1));
        const crew = (p.job && crews.get(p.job).length > 1 && crews.get(p.job)) || all;
        this.greet(s, p, all[(i + step) % n]);
        this.greet(s, p, crew[Math.floor(this.dice(s, p.id, 2) * crew.length)]);
      }
    }
  }
  greet(s, p, q) {
    if (p === q || this.tie(p, q.id) || p.partner === q.id || this.K.kin(s, p, q)) return;
    const a = this.affinity(s, p, q);
    if (Math.abs(a) < 0.35 || !this.room(s, p) || !this.room(s, q)) return;
    this.set(s, p, q, a * 25);
  }
  // brothers and sisters may fall out over what a dead father or mother left
  inheritance(s) {
    const { graves, ageYears, DAY } = this.K;
    for (const g of graves.values()) {
      if (g.at <= s.tick - DAY || g.gone || !((g.p.wealth || 0) >= 40)) continue;
      const heirs = s.people.filter((q) => (q.father === g.p.id || q.mother === g.p.id) && ageYears(s, q) >= 16 && q.settle === g.p.settle && !q.outlaw);
      if (heirs.length < 2 || this.dice(s, g.p.id, 13) >= 0.2) continue;
      const [a, b] = heirs.sort((x, y) => this.temper(s, y).hot - this.temper(s, x).hot);
      if (this.state(a, b.id) !== 'foe') this.quarrel(s, a, b, `over what their ${g.p.sex === 'f' ? 'mother' : 'father'} ${g.p.name} left`);
    }
  }

  // ---- love ----
  unlove(p) {
    p.sweet = p.sweetOn = p.barred = null;
  }
  mutual(s, p) {
    const q = p.sweet && p.sweetOn && this.K.byId(s, p.sweet);
    return q && q.sweet === p.id ? q : null;
  }
  // a few people love their own sex
  own(s, p) {
    return this.K.hash(p.id, 21, s.seed + 501) < 0.04;
  }
  drawn(s, p, q) {
    const e = this.tie(p, q.id);
    return this.K.hash(p.id, q.id, s.seed + 903) * 0.65 + 0.35 * (e ? Math.max(0, Math.min(1, 0.5 + e[1] / 100)) : 0.4);
  }
  suits(s, p, q) {
    if (p === q || p.partner || q.partner || q.unfree || this.K.kin(s, p, q)) return false;
    return p.sex === q.sex ? this.own(s, p) && this.own(s, q) && Math.abs(p.born - q.born) < 12 * this.K.YEAR : !this.own(s, p) && this.K.ageFits(s, p, q);
  }
  free(s, p) {
    const a = this.K.ageYears(s, p);
    return !p.partner && !p.unfree && a >= (p.sex === 'f' ? 15 : 16) && a < (p.sex === 'f' ? 45 : 55) && !(p.mourning > s.tick);
  }
  courting(s, places) {
    const { byId, YEAR, DAY, heShe } = this.K;
    for (const p of s.people) {
      if (!p.sweet) continue;
      const q = byId(s, p.sweet);
      if (!q || p.partner) { this.unlove(p); continue; }
      const both = this.mutual(s, p), long = s.tick - (p.sweetAt || 0) >= DAY * 2;
      if (q.partner && q.partner !== p.id) {
        // the one they loved has married somebody else
        const w = byId(s, q.partner);
        if (w && (p.sweetOn || long)) {
          this.tell(s, p, 'love', p.sweetOn ? `Lost ${q.name}, whom ${heShe(p)} loved, who married ${w.name}.` : `Loved ${q.name} and never said so, and ${this.K.heShe(q)} married ${w.name}.`);
          if (p.sweetOn) {
            p.lost = q.id;
            this.tell(s, q, 'love', `Gave up ${p.name}, whom ${heShe(q)} had loved, to marry ${w.name}.`);
            q.lost = p.id;
            if (w.sex === p.sex && w.settle === p.settle && this.temper(s, p).hot > 0.55 && !this.K.kin(s, p, w)) this.quarrel(s, p, w, `over ${q.name}`);
          }
        }
        this.unlove(p);
      } else if (p.settle !== q.settle || q.outlaw || q.unfree || p.outlaw || p.unfree) {
        if (both && p.id < q.id) for (const [a, b] of [[p, q], [q, p]]) {
          this.tell(s, a, 'love', b.outlaw || b.unfree || a.outlaw || a.unfree ? `Was parted from ${b.name}, whom ${heShe(a)} loved.` : `Was parted from ${b.name}, whom ${heShe(a)} loved, when they came to live in different places.`);
          a.lost = b.id;
          this.unlove(a);
        } else if (!both) this.unlove(p);
      } else if (!both && s.tick - (p.sweetAt || 0) > YEAR) this.unlove(p); // it passes
      else if (both && p.id < q.id && !p.barred && this.dice(s, p.id + q.id, 14) < 0.012) {
        for (const [a, b] of [[p, q], [q, p]]) {
          this.tell(s, a, 'love', `${b.name} and ${heShe(a)} went their own ways.`);
          this.unlove(a);
        }
      }
    }
    for (const all of places.values()) {
      const single = all.filter((p) => this.free(s, p));
      if (single.length < 2) continue;
      for (const p of single) for (let k = 0; k < 3 && !p.sweet; k++) {
        // one who loves them, or someone they keep meeting
        const suitor = single.find((q) => q.sweet === p.id && !q.sweetOn);
        const q = suitor || single[Math.floor(this.dice(s, p.id, 15 + k * 40) * single.length)];
        if (!this.suits(s, p, q)) continue;
        if (this.drawn(s, p, q) < (suitor ? 0.33 : 0.5) || this.dice(s, p.id, 16 + k * 40) >= 0.6) continue;
        p.sweet = q.id;
        p.sweetAt = s.tick;
        if (!suitor || q.sweet !== p.id) continue;
        p.sweetOn = q.sweetOn = 1;
        const e = this.tie(p, q.id), old = e && e[3] === 'friend';
        for (const [a, b] of [[p, q], [q, p]]) this.tell(s, a, 'love', `Fell in love with ${b.name}${old ? `, ${this.K.hisHer(a)} old friend` : ''}.`);
        this.set(s, p, q, Math.max(60, e ? e[1] : 0), old ? 'friend' : null);
      }
    }
  }
  // someone already courting is seldom given to another
  promised(s, q, p) {
    if (!WED) return false;
    return !!q.sweetOn && !q.barred && q.sweet !== p.id && this.pair(s, p, q, 4) < 0.8;
  }
  // why a family will not have a match: { side (whose family), by (who forbids it), why }
  refusal(s, p, q) {
    const { byId, kp, customOf, familyWealth, atFeud } = this.K;
    const elder = (a) => [byId(s, a.father), byId(s, a.mother)].find((e) => e && e.settle === a.settle) || null;
    if (atFeud(s, p, q)) return { side: p, by: null, why: 'feud' };
    const ep = elder(p), eq = elder(q);
    if (ep && eq && this.state(ep, eq.id) === 'foe') return { side: p, by: ep, other: eq, why: 'foes' };
    const c = kp(s, p);
    for (const [a, b, e] of [[p, q, ep], [q, p, eq]]) {
      if (!e) continue;
      if (c.techs.chiefdom && e.id === c.ruler && !(c.nobles || []).includes(b.id) && this.pair(s, p, q, 5) < 0.85) return { side: a, by: e, why: 'rank' };
      if (customOf(c) && familyWealth(s, a) > 25 + 2.5 * familyWealth(s, b) && this.pair(s, p, q, 5) < 0.75) return { side: a, by: e, why: 'poor' };
      if (this.temper(s, e).warm < 0.35 && this.pair(s, p, q, 5) < 0.45) return { side: a, by: e, why: 'dislike' };
    }
    return null;
  }
  // Called when someone's turn to marry comes: marry the one they love, wait, or (null) take a match
  // as it is found. { q, how, to } or { wait: true }
  choice(s, p) {
    if (!WED) return null;
    const { ageYears, heShe, hisHer, byId } = this.K;
    const ready = (a) => ageYears(s, a) >= (a.sex === 'f' ? 16 : 18) && !(a.mourning > s.tick);
    const q = this.mutual(s, p);
    if (!q) {
      const o = p.lost && byId(s, p.lost); // an old love, free again
      return o && o.lost === p.id && this.K.ageFits(s, p, o) && !o.partner && o.sex !== p.sex && o.settle === p.settle && !o.outlaw && !o.unfree && ready(o) && !this.K.atFeud(s, p, o) ? { q: o, how: 'atlast' } : null;
    }
    if (q.settle !== p.settle || q.partner || q.unfree || q.outlaw) return null;
    const pick = this.dice(s, p.id, 17);
    if (p.sex === q.sex) return pick < 0.85 ? { wait: true } : null; // until the family insists
    if (!ready(q)) return pick < 0.7 ? { wait: true } : null;
    const no = this.refusal(s, p, q);
    if (!no) return { q, how: p.barred ? 'inspite' : 'love' };
    if (!p.barred) {
      p.barred = q.barred = no.why;
      for (const [a, b] of [[p, q], [q, p]]) {
        const own = no.side === a, e = no.by, who = e && `${own ? hisHer(a) : `${b.name}'s`} ${e.sex === 'f' ? 'mother' : 'father'} ${e.name}`;
        this.tell(s, a, 'love', no.why === 'feud' ? `Wanted to marry ${b.name}, but there was blood between their families.`
          : no.why === 'foes' ? `Wanted to marry ${b.name}, but ${own ? `${hisHer(a)} ${e.sex === 'f' ? 'mother' : 'father'} ${e.name} and ${b.name}'s ${no.other.sex === 'f' ? 'mother' : 'father'} ${no.other.name}` : `${hisHer(a)} ${no.other.sex === 'f' ? 'mother' : 'father'} ${no.other.name} and ${b.name}'s ${e.sex === 'f' ? 'mother' : 'father'} ${e.name}`} were enemies and would not have it.`
            : `Wanted to marry ${b.name}, but ${who} forbade it${no.why === 'poor' ? `: ${own ? `${b.name}'s family was` : `${hisHer(a)} family was`} too poor` : no.why === 'rank' ? `: ${own ? b.name : heShe(a)} was not of a great house` : ''}.`);
      }
      this.news(s, p, `${p.name} and ${q.name} wanted to marry, but their families would not have it.`, 'love');
      return { wait: true };
    }
    const bold = (this.temper(s, p).bold + this.temper(s, q).bold) / 2;
    if (pick < bold * 0.45) return { q, how: 'eloped', to: this.refuge(s, p) };
    if (pick < 0.5 && no.why !== 'feud') return { q, how: 'inspite' };
    if (pick < 0.7) {
      for (const [a, b] of [[p, q], [q, p]]) {
        this.tell(s, a, 'love', `Gave up hope of marrying ${b.name}.`);
        a.lost = b.id;
        this.unlove(a);
      }
      return null;
    }
    return { wait: true };
  }
  // somewhere of their own people to run away to
  refuge(s, p) {
    const here = this.K.stOf(s, p), c = this.K.kp(s, p);
    if (here.nomad || here.steppe || c.ruler === p.id) return null;
    return s.settlements.filter((t) => t.pop >= 6 && t !== here && !t.nomad && !t.steppe && t.clan === here.clan && Math.hypot(t.x - here.x, t.y - here.y) < 45 && this.K.sameLand(s, here, t))
      .sort((a, b) => Math.hypot(a.x - here.x, a.y - here.y) - Math.hypot(b.x - here.x, b.y - here.y))[0] || null;
  }
  // two people have just been married; how it came about is told in their life stories
  wed(s, p, q, way) {
    const how = way ? way.how : 'match', from = this.K.stOf(s, p).name;
    p.wedHow = q.wedHow = { how, from };
    if (way && way.how === 'eloped') {
      if (way.to) for (const a of [p, q]) {
        a.settle = way.to.id;
        a.home = a.task = a.path = null;
      }
      this.news(s, p, `${p.name} and ${q.name}, forbidden to marry, ran away together${way.to ? ` from ${from} to ${way.to.name}` : ''}.`, 'love', true);
      const f = this.K.feudOf(s, p, q);
      if (f && this.pair(s, p, q, 6) < 0.4) this.endFeud(s, f, p, q);
    }
    this.unlove(p);
    this.unlove(q);
    if (p.lost === q.id) p.lost = q.lost = null;
  }
  wedText(s, p, q) {
    const w = p.wedHow, name = this.K.fullName(s, q), here = this.K.stOf(s, p).name;
    p.wedHow = null;
    const at = q.settle === p.settle ? ` in ${here}` : '';
    if (!w) return `Married ${name}${at}.`;
    if (w.how === 'love') return `Married ${name}, whom ${this.K.heShe(p)} loved${at ? `,${at}` : ''}.`;
    if (w.how === 'atlast') return `Married ${name} at last, whom ${this.K.heShe(p)} had loved long before.`;
    if (w.how === 'inspite') return `Married ${name}; in the end nobody stood in their way.`;
    if (w.how === 'eloped') return w.from !== here ? `Ran away with ${name} from ${w.from} to ${here}, and married there.` : `Married ${name} against the wishes of their families.`;
    if (w.how === 'peace') return `Was married to ${name} to make peace between their two families.`;
    return this.K.customOf(this.K.kp(s, p)) ? `Married ${name}${at}, a match made between the two families.` : `Married ${name}${at}.`;
  }

  // ---- marriages ----
  // the warmth a marriage comes to in time
  settled(s, p, q) {
    const a = this.temper(s, p), b = this.temper(s, q);
    return Math.max(3, Math.min(98, 22 + this.pair(s, p, q, 8) * 62 + (a.warm + b.warm - 1) * 22 - Math.max(0, a.hot + b.hot - 1.1) * 25));
  }
  marriages(s) {
    const { byId, YEAR, ageYears, kp, heShe, cap1, unwed } = this.K;
    for (const p of [...s.people]) {
      const q = p.partner && byId(s, p.partner);
      if (!q) continue;
      let m = p.mate;
      if (!m || m[0] !== q.id) {
        const how = p.wedHow && p.wedHow.how;
        // [who, warmth, what has been told, since, a love match]
        m = p.mate = [q.id, how && how !== 'match' && how !== 'peace' ? 85 : 50, 0, s.tick, how && how !== 'match' && how !== 'peace' ? 1 : 0];
        if (this.tie(p, q.id)) this.drop(s, p, q.id);
        continue;
      }
      m[1] += (Math.min(98, this.settled(s, p, q) + (m[4] ? 14 : 0)) - m[1]) * 0.03;
      if (q.partner !== p.id || !q.mate || p.id > q.id) continue;
      const yrs = (s.tick - (m[3] || 0)) / YEAR;
      if (m[3] && !m[2] && yrs >= 4 && (m[1] < 26 || (!m[4] && m[1] > 74))) {
        m[2] = q.mate[2] = 1;
        for (const [a, b] of [[p, q], [q, p]]) this.tell(s, a, 'love', m[1] < 26 ? `The marriage had gone cold: ${b.name} and ${heShe(a)} hardly spoke.` : `${cap1(heShe(a))} and ${b.name} had grown very dear to each other.`);
      }
      // an old love in the same place, and a cold marriage
      for (const [a, b] of [[p, q], [q, p]]) {
        const o = a.lost && byId(s, a.lost);
        if (!o || o.settle !== a.settle || m[1] >= 42 || b.sex !== o.sex || this.dice(s, a.id, 18) >= 0.01 || this.K.kin(s, b, o)) continue;
        if (this.state(b, o.id) === 'foe') continue;
        if (this.quarrel(s, b, o, `over ${a.name}`)) this.tell(s, a, 'love', `There was talk in ${this.K.stOf(s, a).name} about ${this.K.hisHer(a)} old love for ${o.name}.`);
      }
      // parting: easy among foragers, rare where land and dowries bind two families
      const c = kp(s, p);
      if (m[1] < 24 && !p.cowife && !q.cowife && c.ruler !== p.id && c.ruler !== q.id) {
        const rate = !c.techs.farming ? 0.02 : c.techs.law ? 0.0015 : 0.005;
        if (this.dice(s, p.id + q.id, 19) < rate && !s.people.some((k) => ageYears(s, k) < 4 && (k.mother === p.id || k.mother === q.id)) && !(p.pregnantUntil > 0) && !(q.pregnantUntil > 0)) {
          for (const [a, b] of [[p, q], [q, p]]) this.tell(s, a, 'love', `Parted from ${b.name}; the marriage was over.`);
          this.news(s, p, `${p.name} and ${q.name} have parted.`, 'info');
          const owner = s.buildings.find((b) => b.id === p.home && (b.owner === p.id || b.owner === q.id));
          unwed(s, p, false);
          const leaves = owner ? (owner.owner === p.id ? q : p) : p.sex === 'f' ? p : q;
          leaves.home = null;
          p.mate = q.mate = null;
        }
      }
    }
  }

  // ---- blood feuds ----
  // the quarrel that ends in a killing comes, where it can, out of an old one
  killing(s, men) {
    const here = new Map(men.map((p) => [p.id, p])), pairs = [];
    let sum = 0;
    for (const p of men) for (const e of p.circle || []) {
      const q = e[3] === 'foe' && here.get(e[0]);
      if (!q || this.K.kin(s, p, q) || this.K.lineOf(p) === this.K.lineOf(q)) continue;
      const w = 0.15 + this.temper(s, p).hot + (/^over the killing/.test(e[4]) ? 2 : 0);
      pairs.push([p, q, e[4], w]);
      sum += w;
    }
    if (!pairs.length) return null;
    let r = this.dice(s, men[0].id, 22) * sum;
    return pairs.find((x) => (r -= x[3]) <= 0) || pairs[pairs.length - 1];
  }
  // how someone is related to a dead (or living) person, as known from { id, father, mother }
  relation(p, d) {
    if (p.id === d.id) return null;
    if (p.father === d.id || p.mother === d.id) return d.sex === 'f' ? 'mother' : 'father';
    if (d.father === p.id || d.mother === p.id) return d.sex === 'f' ? 'daughter' : 'son';
    if ((p.father && p.father === d.father) || (p.mother && p.mother === d.mother)) return d.sex === 'f' ? 'sister' : 'brother';
    if ((p.gp || []).includes(d.id)) return d.sex === 'f' ? 'grandmother' : 'grandfather';
    if (p.partner === d.id || d.partner === p.id) return d.sex === 'f' ? 'wife' : 'husband';
    if ((d.father && (p.gp || []).includes(d.father)) || (d.mother && (p.gp || []).includes(d.mother))) return d.sex === 'f' ? 'aunt' : 'uncle';
    return null;
  }
  slim(p) {
    return { id: p.id, line: this.K.lineOf(p), name: p.name, sex: p.sex, father: p.father, mother: p.mother, partner: p.partner || null };
  }
  // after a killing: the dead man's nearest will not forget who did it. d is slim(dead), taken before
  slain(s, killer, d, why) {
    this.tell(s, killer, 'feud', `Killed ${d.name}${why ? ` ${why}` : ''}.`);
    for (const p of [...s.people]) {
      const r = p !== killer && this.relation(p, d);
      if (!r || r === 'uncle' || r === 'aunt' || r === 'grandfather' || r === 'grandmother' || this.K.kin(s, p, killer) || p.partner === killer.id) continue;
      this.set(s, p, killer, -95, 'foe', `over the killing of ${d.name}`);
    }
  }
  // what a new feud remembers of how it began
  feudBegan(s, killer, d, why) {
    const f = (s.feuds || []).find((x) => x.since === s.tick && x.a === d.line && x.b === this.K.lineOf(killer) && !x.dead);
    if (f) Object.assign(f, { dead: d, by: this.slim(killer), why, last1: { a: d, b: null } });
  }
  // who takes the revenge: the nearest kin of the last man their side lost
  avenger(s, f, side, by) {
    const d = f.last1 && f.last1[side];
    if (!d) return null;
    const rank = { father: 5, brother: 4, son: 3, uncle: 2, grandfather: 1, sister: 1 };
    let best = null, bw = 0;
    for (const p of by) {
      const w = (rank[this.relation(p, d)] || 0) * (0.5 + this.temper(s, p).bold);
      if (w > bw) { bw = w; best = p; }
    }
    return best;
  }
  avenged(s, f, side, k, v) {
    const d = f.last1 && f.last1[side], r = d && this.relation(k, d);
    if (f.last1) f.last1[side === 'a' ? 'b' : 'a'] = v;
    this.slain(s, k, v, r ? `to avenge ${this.K.hisHer(k)} ${r} ${d.name}` : 'in the feud between their families');
    return r ? `, to avenge ${this.K.hisHer(k)} ${r} ${d.name}` : '';
  }
  // how the start of a feud reads in someone's life story; null if they are too far from it to tell
  feudText(s, p, f) {
    const { hisHer, cap1 } = this.K;
    if (!f.dead) return null;
    if (p.id === f.by.id) return `${f.dead.name}'s kin swore to avenge him.`;
    const near = this.relation(p, f.dead);
    if (near) return `${cap1(hisHer(p))} ${near} ${f.dead.name} was killed by ${f.by.name} ${f.why}, and the family swore revenge.`;
    const his = this.relation(p, f.by);
    return his ? `${cap1(hisHer(p))} ${his} ${f.by.name} killed ${f.dead.name} ${f.why}, and the dead man's kin swore revenge.` : null;
  }
  endFeud(s, f, p, q) {
    s.feuds.splice(s.feuds.indexOf(f), 1);
    for (const a of s.people) for (const e of a.circle || []) if (e[3] === 'foe' && /^over the killing/.test(e[4] || '')) {
      const b = this.K.byId(s, e[0]), la = this.K.lineOf(a), lb = b && this.K.lineOf(b);
      if (b && ((la === f.a && lb === f.b) || (la === f.b && lb === f.a))) this.set(s, a, b, -20);
    }
    this.K.log(s, `The marriage of ${p.name} and ${q.name} ended the blood feud between the families of ${f.aName} and ${f.bName}, after ${f.n === 1 ? 'one death' : `${f.n} deaths`}.`, 'love');
  }
  // the old way to end a feud: a daughter of one house is given to a son of the other
  peaceWeddings(s) {
    const { YEAR, lineOf, ageYears, kp, kin, ageFits, pairUp } = this.K;
    for (const f of [...(s.feuds || [])]) {
      if (s.tick - f.since < YEAR / 2) continue;
      const st = s.settlements[f.at - 1];
      if (!st || !st.pop || this.dice(s, f.a + f.b, 23) >= 0.02) continue;
      const free = s.people.filter((p) => p.settle === st.id && !p.partner && !p.outlaw && !p.unfree && !(p.mourning > s.tick) && ageYears(s, p) >= (p.sex === 'f' ? 16 : 18) && ageYears(s, p) < 40);
      const side = (l) => free.filter((p) => lineOf(p) === l);
      const A = side(f.a), B = side(f.b);
      let hit = null;
      for (const a of A) for (const b of B) if (a.sex !== b.sex && !kin(s, a, b) && ageFits(s, a, b)) {
        const loved = a.sweet === b.id && b.sweet === a.id;
        if (!hit || loved) hit = [a, b, loved];
      }
      if (!hit) continue;
      const [a, b, loved] = hit;
      pairUp(s, a, b);
      this.wed(s, a, b, { how: loved ? 'inspite' : 'peace' });
      this.endFeud(s, f, a, b);
    }
  }

  // ---- what others ask ----
  // a friend of a dead father or mother who can take in an orphan without kin
  godparent(s, p, here) {
    for (const id of [p.mother, p.father]) {
      const g = id && this.K.graves.get(id);
      if (!g) continue;
      for (const e of g.p.circle || []) {
        const q = e[3] === 'friend' && here.find((x) => x.id === e[0]);
        if (q && !q.unfree && !q.outlaw && this.K.ageYears(s, q) >= 17 && this.K.ageYears(s, q) <= 65) return [q, `${g.p.sex === 'f' ? "mother's" : "father's"} friend`];
      }
    }
    return null;
  }
  // how much lighter or heavier someone's heart is for the people in their life (about 0 on average)
  mood(s, p) {
    let m = -1.5, friends = 0, foes = 0;
    for (const e of p.circle || []) if (e[3] === 'friend') friends++; else if (e[3] === 'foe') foes++;
    m += friends ? Math.min(2, friends) * 1.5 : -1.5;
    m -= Math.min(2, foes) * 2;
    if (p.mate) m += (p.mate[1] - 50) / 12;
    if (p.sweetOn) m += p.barred ? -4 : 4;
    if (p.grief && p.grief.until > s.tick) m -= p.grief.wed ? 10 : 6;
    return m;
  }
  // where two who are courting walk out to at dusk: a quiet spot just outside the houses
  walkOut(s, p, st, edge) {
    const q = this.mutual(s, p);
    if (!q || q.settle !== p.settle || this.K.seasonOf(s) === 3 || (p.sick || q.sick) || this.dice(s, Math.min(p.id, q.id), 24) >= 0.6) return null;
    const a0 = this.dice(s, Math.max(p.id, q.id), 25) * Math.PI * 2, far = p.barred ? 4 : 1.5;
    for (let k = 0; k < 18; k++) {
      const a = a0 + k * 1.05, r = edge + far + Math.floor(k / 6) * 2.5, x = st.x + Math.cos(a) * r, y = st.y + Math.sin(a) * r;
      if (this.K.openGround(s, st, x, y)) return { x: x + (p.id < q.id ? -0.3 : 0.3), y };
    }
    return null;
  }
  // the people in someone's life, for their card and the map
  view(s, p) {
    const { byId, fullName, YEAR, ageYears, hisHer } = this.K, out = [];
    const since = (t) => { const y = Math.floor((s.tick - t) / YEAR); return y >= 1 ? ` for ${y} year${y > 1 ? 's' : ''}` : ''; };
    const add = (q, kind, note) => q && out.push({ id: q.id, name: fullName(s, q), kind, note, far: q.settle !== p.settle ? this.K.stOf(s, q).name : null });
    const w = p.mate && p.partner === p.mate[0] ? p.mate[1] : null;
    add(p.partner && byId(s, p.partner), 'mate', `${p.sex === 'f' ? 'husband' : 'wife'}${w == null ? '' : w > 74 ? ', very dear' : w > 45 ? ', a good marriage' : w > 25 ? ', a cool marriage' : ', they hardly speak'}`);
    const q = p.sweet && byId(s, p.sweet);
    if (q && !p.partner) add(q, 'sweet', this.mutual(s, p) ? (p.barred ? 'in love, but the families forbid it' : 'in love') : 'loves in secret');
    const o = p.lost && byId(s, p.lost);
    if (o) add(o, 'lost', 'an old love');
    for (const e of [...(p.circle || [])].sort((a, b) => b[1] - a[1])) if (e[3]) {
      const f = byId(s, e[0]);
      if (f && f !== q) add(f, e[3], e[3] === 'friend' ? `friend${since(e[2])}` : `enemy${since(e[2])}, ${e[4]}`);
    }
    return { temper: ageYears(s, p) >= 5 ? this.temperWord(s, p) : null, people: out, grief: p.grief && p.grief.until > s.tick ? `Grieving for ${p.grief.who}` : null };
  }
  // how much there is to follow in someone's life just now
  drama(s, p) {
    return (p.barred ? 14 : p.sweetOn ? 5 : 0) + this.of(s, p, 'foe').length * 4 + (p.lost ? 3 : 0);
  }
}

module.exports = { Ties };
