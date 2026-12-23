// Growing up: who minds the little ones, how children play, what they learn and from whom, and how
// they come of age.
//
// The smallest stay with their mother. From three to five they are left at home with a grandmother, or
// with a sister or brother hardly older than themselves. From six they go out with the parent whose
// work will be theirs, to watch and to help, and every hour of it teaches them (p.grow.taught = {trade:
// skill}): at sixteen they take up that trade already knowing part of it. A child with no one to teach
// them starts with nothing. The rest of the day they play together, and the games are those of their
// world: little bows among hunters, markets among traders, snowballs in winter.
//
// At dusk the old people who know the most tell the children the tales. What they have told
// (p.grow.told) is not lost when they die; what nobody sat and listened to is. Where there is a school the
// children of families who can spare them have lessons in the mornings, in autumn and winter.
//
// A child who goes hungry for long grows up small (p.grow.thin), and tires sooner all their life. In the
// spring those who have turned fifteen come of age together, after the custom of their people.
//
// Everything a childhood leaves behind is kept in one place, p.grow.
//
// Chances here come from this file's own dice (a hash of the person and the day), not the world's.
const TEACH = process.env.YOUTH_TEACH !== '0'; // 0: nothing learnt in childhood counts (growth checks)
const LESSON = 1; // skill from an hour or so beside a grown-up at their work
const CHORE = 0.35; // and from doing a chore or a piece of work oneself
const TAUGHT_MAX = 30; // nobody comes of age a master
const PASSED_ON = 90; // evenings of listeners after which an old person has told about two thirds of what they know
const KEPT = 0.75; // the most that telling can save of what would be lost with them
const LOST_K = 1.2; // so that as much is lost as before, taking all the old together
const THIN_MAX = 8;
const AGE_OF_CHORE = { herd: 'herder', farm: 'farmer', hoe: 'farmer', thresh: 'farmer', hay: 'farmer', till: 'farmer', grind: 'farmer', forage: 'gatherer', spin: 'tailor', kindle: 'forester', chop: 'forester', fish: 'fisher', hunt: 'hunter' };
// grown-ups' work a child can go along to, and from what age
const ALONG = { forage: 6, farm: 6, hoe: 6, thresh: 6, hay: 6, till: 7, grind: 6, spin: 6, sew: 6, pot: 6, craft: 8, herd: 6, fish: 8, chop: 8, plant: 6, haul: 8, build: 8, mend: 8, smelt: 10, heal: 8, hunt: 11 };
const FIRST = {
  gatherer: 'to the berry grounds, to learn what is good to eat', hunter: 'to look for tracks and learn to sit still', fisher: 'to the water, to mend the nets and carry the catch',
  farmer: 'to the fields, to scare the birds and pull the weeds', herder: 'to the pasture, to learn the beasts by name', forester: 'to the woods, to bundle the sticks', builder: 'to carry pegs and reeds where a house was going up',
  toolmaker: 'to the forge, to work the bellows', tailor: 'to sit by the loom and card the wool', potter: 'to tread the clay', miner: 'to sort the stones at the diggings', healer: 'to look for herbs', trader: 'to learn to count and weigh',
};
const FIRST_OLD = { toolmaker: 'to watch the stones being chipped, and gather the flakes', tailor: 'to sit by and hold the skins while they were sewn' };

class Youth {
  constructor(K) {
    this.K = K;
    this.water = new WeakMap();
  }
  dice(s, a, k) {
    return this.K.hash(a, k + Math.floor(s.tick / this.K.DAY) * 137, s.seed + 9700);
  }
  fixed(s, a, k) {
    return this.K.hash(a, k, s.seed + 9701);
  }
  tell(s, p, text) {
    this.K.lifeAdd(s, p, 'grow', text);
  }
  // what a parent, foster parent or kinsman is to a child
  word(p, q) {
    const f = q.sex === 'f';
    if (p.craft && p.craft.learn && p.craft.learn.m === q.id && q.id !== p.mother && q.id !== p.father) return 'master';
    if (q.id === p.mother) return 'mother';
    if (q.id === p.father) return 'father';
    if ((p.gp || []).includes(q.id)) return f ? 'grandmother' : 'grandfather';
    if ((p.mother && q.mother === p.mother) || (p.father && q.father === p.father)) return f ? 'sister' : 'brother';
    return f ? 'foster mother' : 'foster father';
  }

  // ---- once a day ----
  day(s) {
    const { YEAR, DAY, ageYears, isAbed, graves } = this.K;
    const at = new Map(), old = new Map();
    // yesterday evening: who sat and listened, if the old one came home to tell
    for (const p of s.people) if (p.grow.taleWith) {
      const q = this.K.byId(s, p.grow.taleWith);
      p.grow.taleWith = undefined;
      if (q && q.grow.taleDay > s.tick - DAY) this.heard(s, p, q);
    }
    for (const p of s.people) {
      const a = ageYears(s, p);
      if (a >= 3 && a < 16 && !p.outlaw) (at.get(p.settle) || at.set(p.settle, []).get(p.settle)).push(p);
      else if (a >= 48 && !p.outlaw && !p.unfree && !isAbed(p)) (old.get(p.settle) || old.set(p.settle, []).get(p.settle)).push(p);
      if (a >= 1 && a < 14) {
        // short rations while they are growing; good years make up for some of it
        if (p.lean > s.tick - DAY) p.grow.thin = Math.min(THIN_MAX * 2, (p.grow.thin || 0) + 1);
        else if (p.grow.thin) p.grow.thin = Math.max(0, p.grow.thin - 0.25) || undefined;
      }
    }
    const schools = new Map();
    for (const b of s.buildings) if (b.built && (b.type === 'school' || b.type === 'university') && !schools.has(b.settle)) schools.set(b.settle, [b.x + 0.5, b.y + 1.6]);
    for (const st of s.settlements) {
      const kids = (st.pop && at.get(st.id)) || [];
      st.kids = kids.length || undefined;
      const sch = kids.length ? schools.get(st.id) : null;
      st.lessons = sch || undefined;
      // the old people the children go to: the ones who know most, and those with a kind word
      const n = Math.min(5, Math.ceil(kids.length / 10));
      const best = n && old.get(st.id) ? old.get(st.id).map((p) => [p, ((p.lore || 0) + 5) * (0.5 + this.fixed(s, p.id, 1))]).sort((a, b) => b[1] - a[1] || a[0].id - b[0].id).slice(0, n).map((e) => this.seatOf(s, st, e[0])).filter(Boolean) : null;
      st.tellers = best && best.length ? best : undefined;
      for (const p of kids) this.childDay(s, st, p, ageYears(s, p), kids);
    }
    // an old teller has died: the children who listened still know the tales
    for (const g of graves.values()) if (g.at > s.tick - DAY && !g.gone && g.p.grow.told >= 15) this.tellerGone(s, g);
    if (s.tick % YEAR === DAY || !s.youthOn) this.comeOfAge(s, !s.youthOn);
    s.youthOn = 1;
  }
  childDay(s, st, p, a, kids) {
    const { byId, isAbed, kp, familyWealth } = this.K;
    const here = (id) => {
      const q = id && byId(s, id);
      return q && q.settle === p.settle && !q.outlaw ? q : null;
    };
    const sib = (q) => q !== p && ((p.mother && q.mother === p.mother) || (p.father && q.father === p.father));
    const mother = here(p.mother), father = here(p.father), foster = here(p.foster);
    p.grow.minder = undefined;
    p.grow.minds = undefined;
    if (a < 6) {
      // a grandmother (or grandfather) at home, else the nearest sister or brother old enough
      let best = null, r = 99;
      for (const id of p.gp || []) {
        const g = here(id);
        if (g && !isAbed(g) && g.job !== 'trader' && (g.sex === 'f' ? 0 : 1) < r) {
          best = g;
          r = g.sex === 'f' ? 0 : 1;
        }
      }
      if (!best) for (const q of kids) {
        if (!sib(q) || isAbed(q)) continue;
        const b = (s.tick - q.born) / this.K.YEAR;
        if (b < 7 || b >= 13) continue;
        const v = (q.sex === 'f' ? 2 : 3) + Math.abs(b - 10) * 0.1;
        if (v < r) {
          best = q;
          r = v;
        }
      }
      best = best || (mother ? null : foster || father);
      if (best) p.grow.minder = best.id;
      return;
    }
    // whoever will teach them their work: a parent of their own sex, whoever raises them, other kin
    const boss = this.K.bossOf(s, p); // bound to a master: crafts.js
    let t = boss || (p.sex === 'f' ? mother : father);
    if (!t || !t.job) t = foster && foster.job ? foster : null;
    if (!t) for (const id of p.gp || []) {
      const g = here(id);
      if (g && g.job && g.sex === p.sex) t = t || g;
    }
    if (!t) t = kids.length ? this.bigSib(s, p) : null;
    if (!t) t = [mother, father].find((q) => q && q.job) || null;
    p.grow.mentor = t ? t.id : undefined;
    // school: the sons of families who can spare them, some daughters, and a few of the rest
    const c = kp(s, p);
    p.grow.school = st.lessons && c.techs.writing && a >= 7 && a < 15 && !p.unfree && !boss && this.fixed(s, p.id, 2) < (familyWealth(s, p) >= (st.midWealth || 0) ? 0.75 : 0.2) * (p.sex === 'f' ? 0.45 : 1) ? 1 : undefined;
    if (p.grow.school) this.once(s, p, 'school', `Sent to the school in ${st.name}, to learn letters and numbers.`);
  }
  bigSib(s, p) {
    const sibs = this.K.childrenOf(s, p.sex === 'f' ? p.mother : p.father) || [];
    for (const id of sibs) {
      const q = this.K.byId(s, id);
      if (q && q !== p && q.sex === p.sex && q.job && q.settle === p.settle && !q.outlaw) return q;
    }
    return null;
  }
  // a line of a childhood is told once
  once(s, p, k, text) {
    if ((p.grow.firsts || '').includes(`${k} `)) return false;
    p.grow.firsts = `${p.grow.firsts || ''}${k} `;
    this.tell(s, p, text);
    return true;
  }

  // ---- the day's choices ----
  // three to five years old: kept by whoever minds them, near home
  small(s, p, st, age) {
    if (age < 3 && this.K.byId(s, p.mother)) return null;
    const q = this.K.byId(s, p.grow.minder || p.foster);
    if (!q || q.settle !== p.settle || q.outlaw || Math.hypot(q.x - st.x, q.y - st.y) > 22) return null;
    if (age >= 3 && this.K.ageYears(s, q) < 13) {
      if (q.grow.minds !== p.id) this.once(s, q, 'minds', `Had the minding of little ${p.name} while their mother worked.`);
      q.grow.minds = p.id;
    }
    return { type: 'follow', who: q.id, t: 40, minder: true };
  }
  // six to twelve: lessons, or out with a grown-up. Null leaves them to their chores and games
  lessons(s, p, st, age) {
    const tod = (s.tick % this.K.DAY) / this.K.DAY;
    if (!p.grow.school || age < 7 || !st.lessons || tod > 0.3 || this.K.seasonOf(s) < 2 || st.reapCall > s.tick) return null;
    const a = this.dice(s, p.id, 3) * 6.283, r = 0.5 + this.dice(s, p.id, 4) * 1.4;
    const x = st.lessons[0] + Math.cos(a) * r, y = st.lessons[1] + Math.abs(Math.sin(a)) * r;
    const ok = this.K.openGround(s, st, x, y);
    return { type: 'socialize', tx: ok ? x : st.lessons[0], ty: ok ? y : st.lessons[1], t: Math.max(20, Math.round(this.K.DAY * (0.31 - tod))), lesson: true };
  }
  along(s, p, st, age) {
    const q = p.grow.mentor && !p.grow.minds && this.K.byId(s, p.grow.mentor);
    if (!q || q.settle !== p.settle || !q.task || !(ALONG[q.task.type] <= age)) return null;
    // the older they are the more of the day it takes; and nobody walks a child half a day's march
    if (this.K.hash(p.id, s.tick, s.seed + 9702) >= (age < 8 ? 0.22 : 0.42)) return null;
    if (Math.hypot(q.x - st.x, q.y - st.y) > 24 || Math.hypot(q.x - p.x, q.y - p.y) > 30 || !this.K.sameLand(s, p, q)) return null;
    return { type: 'follow', who: q.id, t: 40, learn: true };
  }
  // where an old teller sits at dusk: at their own door, or in a small place by the fire
  seatOf(s, st, q) {
    const { hash, DAY, openGround, builtHome, townHearth } = this.K;
    const h = st.pop >= townHearth && builtHome(s, q);
    const x0 = h ? h.x + 0.5 : st.x, y0 = h ? h.y + 1.8 : st.y, lo = h ? 0 : 1.4;
    for (let k = 0; k < 6; k++) {
      const a = hash(q.id, k, Math.floor(s.tick / DAY)) * 6.283, x = x0 + Math.cos(a) * (lo + k * 0.35), y = y0 + Math.sin(a) * (lo + k * 0.35);
      if (openGround(s, st, x, y)) return [q.id, Math.round(x * 100) / 100, Math.round(y * 100) / 100];
    }
    return null;
  }
  evening(s, x, y, more) {
    return { type: 'socialize', tx: x, ty: y, t: Math.max(8, Math.round(this.K.DAY * (this.K.nightStart - (s.tick % this.K.DAY) / this.K.DAY))), hearth: true, ...more };
  }
  // dusk: the old people who tell take their seats, and the children come and sit round them
  tale(s, p, st, age) {
    if (!st.tellers) return null;
    if (age >= 48) {
      const seat = st.tellers.find((e) => e[0] === p.id);
      if (!seat) return null;
      p.grow.taleDay = s.tick;
      return this.evening(s, seat[1], seat[2]);
    }
    if (age < 5 || age >= 14 || this.dice(s, p.id, 5) >= 0.62) return null;
    const { byId, hash, openGround } = this.K;
    // their own grandmother or grandfather if they tell, else the one they always go to
    const near = st.tellers.map((e) => [e, byId(s, e[0])]).filter(([, q]) => q && q.settle === p.settle && !this.K.isAbed(q));
    const got = near.find(([, q]) => (p.gp || []).includes(q.id)) || near.sort((a, b) => hash(p.id, a[1].id, 71) - hash(p.id, b[1].id, 71))[0];
    if (!got) return null;
    const [seat, q] = got;
    for (let k = 0; k < 5; k++) {
      const a = this.dice(s, p.id, 6 + k) * 6.283, r = 0.8 + this.dice(s, p.id, 12 + k) * 0.8;
      const x = seat[1] + Math.cos(a) * r, y = seat[2] + Math.sin(a) * r;
      if (!openGround(s, st, x, y)) continue;
      p.grow.taleWith = q.id;
      return this.evening(s, x, y, { tale: q.id });
    }
    return null;
  }
  heard(s, p, q) {
    q.grow.told = (q.grow.told || 0) + (this.K.kp(s, q).techs.storytelling ? 1.25 : 1); // stories with a shape to them stay in the mind
    const L = p.grow.tales || (p.grow.tales = []);
    let e = L.find((x) => x[0] === q.id);
    if (!e) {
      if (L.length >= 3) L.splice(L.indexOf(L.reduce((a, b) => (b[1] < a[1] ? b : a))), 1);
      L.push((e = [q.id, 0, q.name]));
    }
    if (++e[1] === 6) this.once(s, p, 'tales', `Sat most evenings with ${this.kinName(p, q)}, listening to the old tales.`);
  }
  kinName(p, q) {
    return q.id === p.mother || q.id === p.father || (p.gp || []).includes(q.id) ? `${this.K.hisHer(p)} ${this.word(p, q)} ${q.name}` : `old ${q.name}`;
  }
  // how much of what someone knew goes to the grave with them (1 = as if nobody had ever been told)
  unheard(p) {
    return TEACH ? LOST_K * (1 - this.handed(p) * KEPT) : 1;
  }
  handed(p) {
    return 1 - Math.exp(-(p.grow.told || 0) / PASSED_ON);
  }
  tellerGone(s, g) {
    const kids = s.people.filter((q) => (q.grow.tales || []).some((e) => e[0] === g.p.id && e[1] >= 6));
    if (!kids.length) return;
    for (const q of kids) this.tell(s, q, `${this.K.cap1(this.kinName(q, g.p))} was dead, whose tales ${this.K.heShe(q)} had grown up with. ${this.K.cap1(this.K.heShe(q))} could still tell them.`);
    if (g.p.grow.told >= 60 && kids.length >= 3 && this.K.mine(s, g.p)) {
      const st = this.K.stOf(s, g.p), n = kids.slice(0, 2).map((q) => q.name);
      this.K.log(s, `Old ${g.p.name} of ${st.name}, dead at ${g.age}, told the children all ${this.K.heShe(g.p)} knew. ${n.join(', ')} and ${kids.length - 2 === 1 ? 'one other' : `${kids.length - 2} others`} who sat and listened will tell it to their own.`, 'info');
    }
  }

  // ---- play ----
  // The children of a place run in small gangs: the little ones together, from nine the boys apart
  // from the girls. A gang plays one game in one place for a while, then runs off to another.
  play(s, p, st, age) {
    const { hash, DAY, openGround } = this.K;
    const near = Math.max(1, Math.round((st.kids || 1) / 12)), band = age < 9 ? 0 : p.sex === 'm' ? 1 : 2;
    const gang = band + 3 * Math.floor(hash(p.id, 5, s.seed + 9703) * near), bout = Math.floor((s.tick + gang * 37) / (DAY / 5));
    const h = (k) => hash(st.id * 97 + gang, bout * 11 + k, s.seed + 9704);
    const game = this.game(s, st, band, h(1));
    let c = null;
    if (game === 'swim') c = this.bank(s, st);
    const far = st.pop >= this.K.townHearth ? Math.max(3, this.K.ringOf(st) + 2) : 6;
    for (let k = 0; k < 6 && !c; k++) {
      const a = h(2 + k) * 6.283, r = 2 + h(9 + k) * (far - 2);
      const x = st.x + Math.cos(a) * r, y = st.y + Math.sin(a) * r;
      if (openGround(s, st, x, y)) c = [x, y];
    }
    if (!c) return null;
    const still = game === 'dolls' || game === 'bones' || game === 'huts' || game === 'market';
    return this.leg(s, p, st, { type: 'play', game, c, still, legs: still ? 1 : 4 });
  }
  leg(s, p, st, task) {
    const h = (k) => this.K.hash(p.id, s.tick * 3 + k, s.seed + 9705), R = task.still ? 0.9 : 2.2;
    let x = task.c[0], y = task.c[1];
    const a = h(1) * 6.283, r = R * Math.sqrt(h(2));
    if (this.K.openGround(s, st, x + Math.cos(a) * r, y + Math.sin(a) * r)) {
      x += Math.cos(a) * r;
      y += Math.sin(a) * r;
    }
    return { ...task, tx: x, ty: y, t: task.still ? 30 : 5 };
  }
  game(s, st, band, r) {
    const c = this.K.clanOfSt(s, st), T = c.techs, sn = this.K.seasonOf(s), out = ['tag', 'hide'];
    if (sn === 3) out.push('snow', 'snow', 'snow');
    if (sn === 1 && this.bank(s, st)) out.push('swim', 'swim');
    if (band === 0) out.push('dolls', 'dolls', 'huts');
    if (band === 1) out.push('wrestle', ...(this.K.canHunt(c) ? ['bows', 'bows'] : []), ...(T.bronze ? ['swords', 'swords'] : []));
    if (band === 2) out.push('dolls', 'skip', ...(T.barter ? ['market'] : []));
    if ((st.herd || 0) > 4) out.push('bones');
    if (T.hides) out.push('ball');
    return out[Math.floor(r * out.length)];
  }
  // dry ground beside water near the place, or null (the land does not change, so it is looked for once)
  bank(s, st) {
    let m = this.water.get(s);
    if (!m) this.water.set(s, (m = new Map()));
    const key = `${st.id}:${Math.round(st.x)}:${Math.round(st.y)}`;
    if (!m.has(key)) {
      let best = null, d = 11;
      const X = Math.floor(st.x), Y = Math.floor(st.y);
      for (let y = Y - 10; y <= Y + 10; y++) for (let x = X - 10; x <= X + 10; x++) {
        const r = Math.hypot(x - X, y - Y);
        if (r < d && this.K.wet(s, x, y) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([i, j]) => this.K.openGround(s, st, x + i + 0.5, y + j + 0.5) && (best = [x + i + 0.5, y + j + 0.5]))) d = r;
      }
      if (m.size > 400) m.clear();
      m.set(key, best);
    }
    return m.get(key);
  }

  // ---- learning ----
  // a child has finished a task: what it taught them, and the next leg of a game
  done(s, p, task) {
    if (task.legs > 1) return this.leg(s, p, this.K.stOf(s, p), { ...task, legs: task.legs - 1 });
    if (task.learn) {
      const q = this.K.byId(s, task.who);
      if (q && q.job && Math.hypot(q.x - p.x, q.y - p.y) < 4) this.lesson(s, p, q);
    } else if (task.type !== 'play' && task.type !== 'follow' && AGE_OF_CHORE[task.type]) this.learn(s, p, AGE_OF_CHORE[task.type], CHORE);
    else if (p.grow.mentor && task.type !== 'socialize') {
      // from thirteen they work at a parent's trade beside them
      const j = this.K.prenticeOf(s, p);
      if (j && this.K.jobs[j].tasks.includes(task.type)) this.learn(s, p, j, CHORE * 1.5);
    }
    return null;
  }
  lesson(s, p, q) {
    const kind = 0.8 + 0.4 * this.fixed(s, q.id, 1), able = (q.xp || 0) > 60 ? 1.3 : (q.xp || 0) > 20 ? 1.1 : 0.9;
    this.learn(s, p, q.job, LESSON * kind * able, q);
    q.grow.told = (q.grow.told || 0) + 0.25; // working side by side, much is said
    const T = this.K.kp(s, p).techs, before = q.job === 'tailor' ? !T.weaving : q.job === 'toolmaker' && !T.copper, words = before ? FIRST_OLD[q.job] : FIRST[q.job];
    if (words) this.once(s, p, 'work', `Began to go with ${this.K.hisHer(p)} ${this.word(p, q)} ${words}.`);
  }
  learn(s, p, job, n, from) {
    const a = this.K.ageYears(s, p), T = p.grow.taught || (p.grow.taught = {}), was = T[job] || 0;
    const quick = (0.7 + 0.6 * this.fixed(s, p.id, 4)) * (a < 8 ? 0.6 : a < 11 ? 0.85 : 1);
    T[job] = Math.round(Math.min(TAUGHT_MAX, was + n * quick * (1 - was / (TAUGHT_MAX * 1.5))) * 100) / 100;
    if (from) p.grow.taughtBy = [job, `${this.word(p, from)} ${from.name}`];
  }
  // the skill someone brings to a trade from their childhood
  start(p, job) {
    return (TEACH && p.grow.taught && p.grow.taught[job]) || 0;
  }
  // people who grew up hungry are small, and tire sooner
  small4life(p) {
    return TEACH && p.grow.thin > 2 ? 1 + Math.min(THIN_MAX, p.grow.thin) * 0.01 : 1;
  }

  // ---- mishaps ----
  // about how children died of things other than sickness: the hearth and the water for the little ones,
  // trees, beasts and rivers for the bigger. It names some of the deaths there already are; none are added
  mishap(s, p, a) {
    const c = this.K.kp(s, p), st = this.K.stOf(s, p), r = this.dice(s, p.id, 30), k = this.dice(s, p.id, 31);
    const water = this.bank(s, st);
    if (a < 1 || a >= 14) return null;
    if (a < 5) {
      if (r >= 0.13) return null;
      return c.techs.fire && k < 0.55 ? 'burns from the hearth fire' : water ? 'drowned at the water\'s edge' : k < 0.8 ? 'a fall' : 'choking on a berry stone';
    }
    if (r >= 0.4) return null;
    const out = ['a fall from a tree', 'a snake bite'];
    if (water) out.push('drowned while swimming', 'drowned while swimming');
    if (st.beasts && st.beasts.cow >= 2) out.push('the kick of an ox');
    if (c.techs.wheel) out.push('a fall under a cart');
    if (this.K.seasonOf(s) === 3 && water) return 'drowned when the ice broke';
    return out[Math.floor(k * out.length)];
  }

  // ---- coming of age ----
  rite(s, c, st, sex) {
    const T = c.techs, h = this.K.hash(c.id, sex === 'f' ? 2 : 1, s.seed + 9706);
    if (sex === 'm') {
      if (T.law && T.writing) return 'gave his oath before the judges, and his name was set down among the men';
      if (T.chiefdom) return h < 0.5 ? 'was given a spear before all the men and swore to follow the chief' : 'had his hair cut before the shrine and was given a man\'s belt';
      if (T.farming && !st.nomad) return h < 0.5 ? 'carried the first seed of the year out to the fields, and sat with the men that night' : 'walked the bounds of the fields with the old men, and sat with the men that night';
      return h < 0.35 ? 'spent three nights alone in the woods, and was painted with red ochre when he came back' : h < 0.7 ? 'was led out blindfold at night by the old men, and came back with cuts on his chest that would mark him for life' : 'gave away every bit of the first big beast he had killed, as a man must';
    }
    if (T.law && T.temples) return 'laid her childhood toys on the temple steps, and put up her hair';
    if (T.chiefdom || (T.farming && !st.nomad)) return h < 0.5 ? 'was dressed in her mother\'s beads and danced all night with the women' : 'put up her hair, and was given a spindle and a cloak of her own';
    return h < 0.5 ? 'sat apart three days with the old women, who told her what a woman should know, and was painted with red ochre' : 'was washed in the river by the women and given her first beads';
  }
  comeOfAge(s, quiet) {
    const { ageYears, kp, stOf, mine, log } = this.K, by = new Map();
    for (const p of s.people) {
      const a = ageYears(s, p);
      if (p.grow.grown || a < 15 || p.outlaw || p.unfree) continue;
      p.grow.grown = 1;
      if (quiet || a >= 17) continue;
      const st = stOf(s, p);
      this.tell(s, p, `Came of age: ${this.rite(s, kp(s, p), st, p.sex)}.`);
      if (mine(s, p)) (by.get(st) || by.set(st, []).get(st)).push(p);
    }
    if (quiet || !by.size) return;
    // the chronicle tells of the first boy and the first girl, and after that only of a great year
    const [st, l] = [...by].sort((a, b) => b[1].length - a[1].length || a[0].id - b[0].id)[0], c = kp(s, l[0]);
    const R = c.rites || (c.rites = {}), lead = l.find((p) => !R[p.sex]) || l[0];
    if (R[lead.sex] && (l.length < (s.people.length >= 150 ? 6 : 3) || s.tick - R[lead.sex] < this.K.YEAR * 15)) return;
    R[lead.sex] = s.tick;
    const names = l.map((p) => p.name);
    log(s, l.length === 1 ? `${lead.name} of ${st.name} came of age: ${this.K.heShe(lead)} ${this.rite(s, c, st, lead.sex)}.`
      : `${names.length <= 4 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : `${names.length} young people`} came of age together at ${st.name}. ${lead.name} ${this.rite(s, c, st, lead.sex)}.`, 'info');
  }

  // ---- views ----
  label(s, p) {
    const t = p.task, q = t && (t.who || t.tale) && this.K.byId(s, t.who || t.tale);
    if (!t) return null;
    if (t.lesson) return 'At lessons in the school yard';
    if (t.tale) return q ? `Listening to ${this.kinName(p, q)} tell the tales` : 'Listening to the tales';
    if (t.learn && q) return `Out with ${this.K.hisHer(p)} ${this.word(p, q)}, watching and helping`;
    if (t.minder && q) return `Being minded by ${this.K.hisHer(p)} ${this.word(p, q)} ${q.name}`;
    if (t.game) return { tag: 'Playing tag', hide: 'Playing hide and seek', snow: 'Throwing snowballs', swim: 'Swimming and skipping stones', dolls: 'Playing with dolls of straw and clay', huts: 'Building a little hut of sticks', wrestle: 'Wrestling', bows: 'Playing at hunting with a little bow', swords: 'Playing at war with wooden swords', skip: 'Playing a skipping and clapping game', market: 'Playing at market with pebbles', bones: 'Playing knucklebones', ball: 'Kicking a stuffed hide ball about' }[t.game];
    if (t.hearth && !t.supper) {
      const st = this.K.stOf(s, p);
      if (st.tellers && st.tellers.some((e) => e[0] === p.id) && s.people.some((k) => k.task && k.task.tale === p.id)) return 'Telling the children the old tales';
    }
    return null;
  }
  // lines for the card of one person
  view(s, p) {
    const { ageYears, byId, jobName, kp, hisHer, heShe } = this.K, a = ageYears(s, p), out = [];
    if (a >= 3 && a < 6 && p.grow.minder) {
      const q = byId(s, p.grow.minder);
      if (q) out.push(`Minded by ${hisHer(p)} ${this.word(p, q)} ${q.name}`);
    }
    if (a >= 6 && p.grow.taught) {
      const [j, n] = Object.entries(p.grow.taught).sort((x, y) => y[1] - x[1])[0] || [];
      const who = p.grow.taughtBy && p.grow.taughtBy[0] === j ? ` from ${hisHer(p)} ${p.grow.taughtBy[1]}` : '';
      const w = j && jobName(j, kp(s, p)).toLowerCase();
      if (a < 16 && n >= 1) out.push(`${n >= 15 ? 'Knows much of' : n >= 6 ? 'Is learning' : 'Is just beginning to learn'} a ${w}'s work${who}`);
      else if (a >= 16 && n >= 8) out.push(`Learned a ${w}'s work as a child${who}`);
    }
    if (a >= 6 && a < 16 && !p.grow.mentor) out.push('Has no one to teach a trade');
    if (p.grow.school && a < 15) out.push('Goes to school in autumn and winter');
    if (p.grow.thin > 2) out.push(a < 16 ? 'Small for the years: there has been too little to eat' : `Grew up in hungry years, and ${heShe(p)} is small for it`);
    if (a >= 48 && p.grow.told >= 10) out.push(`Has told the children ${p.grow.told >= 150 ? 'nearly all' : p.grow.told >= 60 ? 'much' : 'some'} of what ${heShe(p)} knows`);
    return out;
  }
  // the growing-up part of the People screen
  people(s, all) {
    const { ageYears, byId, stOf } = this.K, kids = all.filter((p) => ageYears(s, p) < 16), grow = kids.filter((p) => ageYears(s, p) >= 6);
    const near = all.filter((p) => { const a = ageYears(s, p); return a >= 15 && a < 19; });
    const top = (p) => Math.max(0, ...Object.values(p.grow.taught || {}));
    const is = (p, id) => id && p.grow.mentor === id;
    const ids = new Set(s.settlements.filter((t) => t.tellers).flatMap((t) => t.tellers.map((e) => e[0])));
    return {
      small: kids.length - grow.length, grow: grow.length,
      parent: grow.filter((p) => is(p, p.mother) || is(p, p.father)).length, master: grow.filter((p) => p.craft && p.craft.learn && is(p, p.craft.learn.m) && !is(p, p.mother) && !is(p, p.father)).length, kin: grow.filter((p) => p.grow.mentor && !(p.craft && p.craft.learn && is(p, p.craft.learn.m)) && !is(p, p.mother) && !is(p, p.father)).length, none: grow.filter((p) => !p.grow.mentor).length,
      school: kids.filter((p) => p.grow.school).length, schools: all.some((p) => stOf(s, p).lessons),
      minded: kids.filter((p) => p.grow.minder && byId(s, p.grow.minder)).length, sibs: kids.filter((p) => { const q = p.grow.minder && byId(s, p.grow.minder); return q && ageYears(s, q) < 13; }).length,
      ready: near.length >= 3 ? Math.round((100 * near.filter((p) => top(p) >= 8).length) / near.length) : null,
      thin: kids.filter((p) => p.grow.thin > 2).length,
      tellers: all.filter((p) => ids.has(p.id)).sort((a, b) => (b.told || 0) - (a.told || 0)).slice(0, 5).map((p) => ({ name: p.name, age: Math.floor(ageYears(s, p)), place: stOf(s, p).name, kids: all.filter((k) => (k.grow.tales || []).some((e) => e[0] === p.id)).length, told: Math.round(100 * this.handed(p)) })),
    };
  }
}

module.exports = { Youth };
