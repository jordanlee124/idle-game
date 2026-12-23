const $ = (id) => document.getElementById(id);
let last = null;
let selectedId = null;
let lastLogTick = -1;

// fill an element with an icon and words, but only when they change
function label(e, icon, text) {
  const key = `${icon}|${text}`;
  if (e.dataset.key === key) return;
  e.dataset.key = key;
  e.textContent = '';
  if (icon) e.append(Ico.el(icon));
  if (text) e.append(text);
}

function dayTime(tick) {
  const day = Math.floor(tick / 480) + 1;
  return `Day ${day}`;
}

function render(snap) {
  if (!snap) return;
  last = snap;
  TribeMap.update(snap);
  $('day').textContent = snap.day.toLocaleString();
  $('year').textContent = snap.year;
  renderJobs(snap.jobs, snap.jobIO);
  renderStores(snap.stores);
  renderEconLine(snap);
  if (snap.seasonName) {
    const WX = { drought: ['sun', 'Drought'], harsh: ['snow', 'Harsh winter'], flood: ['waves', 'Floods'] };
    const ICON = { spring: 'spring', summer: 'sun', autumn: 'autumn', winter: 'snow' };
    label($('season'), ICON[snap.seasonName], snap.seasonName[0].toUpperCase() + snap.seasonName.slice(1));
    label($('weather'), ...(WX[snap.weather] || ['', '']));
    $('seasonBadge').className = `season-badge ${snap.seasonName} ${snap.weather || ''}`;
  }
  renderAhead(snap.ahead);
  label($('clock'), snap.night ? 'moon' : 'sun', '');
  renderWarBar(snap);
  $('pop').textContent = snap.pop.toLocaleString();
  for (const b of $('speed').querySelectorAll('button')) b.classList.toggle('on', Number(b.dataset.s) === snap.speed);
  document.body.classList.toggle('paused', snap.speed === 0);
  $('adults').textContent = snap.adults;
  $('children').textContent = snap.children;
  $('gen').textContent = snap.generation;
  $('faith').textContent = Math.floor(snap.faith).toLocaleString();
  $('food').textContent = Math.floor(snap.food).toLocaleString();
  $('wood').textContent = Math.floor(snap.wood).toLocaleString();
  $('settlements').textContent = snap.places ?? snap.settlements.filter((t) => t.pop).length;
  // other peoples on the land (a world begun before v0.74 has none)
  $('othersRow').classList.toggle('hidden', !snap.others);
  if (snap.others) $('others').textContent = `${snap.others.peoples} · ${snap.others.people.toLocaleString()} people`;
  $('born').textContent = snap.born.toLocaleString();
  $('died').textContent = snap.died.toLocaleString();
  $('joined').textContent = snap.joined;
  const r = snap.research;
  $('techWho').textContent = snap.tech.filter((c) => c.alive).length > 1 ? `The ${snap.mainName}:` : '';
  if (r) {
    const pct = Math.min(1, r.progress / r.cost);
    $('techName').textContent = r.name;
    $('techPct').textContent = Math.floor(pct * 100) + '%';
    $('techBar').style.width = pct * 100 + '%';
    $('techDesc').textContent = $('techDesc').title = r.desc;
  } else {
    const all = snap.known.length >= snap.techCount;
    $('techName').textContent = all ? 'everything there is' : '…';
    $('techPct').textContent = '';
    $('techBar').style.width = all ? '100%' : '0%';
    $('techDesc').textContent = all ? '' : 'Deciding what to wonder about next.';
  }
  $('techs').textContent = `${snap.known.length} of ${snap.techCount} known · ${snap.era} age`;
  TechTree.update(snap);
  $('extinct').classList.toggle('hidden', !snap.extinct);

  Blessings.update(snap);
  sideBadge(snap);

  // chronicle: newest first, only re-render when something new happened
  const newest = snap.log.length ? snap.log[snap.log.length - 1].tick * 1000 + snap.log.length : -1;
  if (newest !== lastLogTick) {
    lastLogTick = newest;
    const box = $('log');
    box.innerHTML = '';
    for (const e of [...snap.log].reverse()) {
      const row = document.createElement('div');
      row.className = 'log-row k-' + e.kind;
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = dayTime(e.tick);
      const txt = document.createElement('span');
      txt.textContent = e.text;
      row.append(when, Ico.el(Ico.KIND[e.kind]), txt);
      box.appendChild(row);
    }
  }
}

// ---------- battles and sieges going on: one button each, to go and watch ----------
let warKey = '';
const STAGE_WORD = ['drawing up', 'the archers loose', 'the lines meet', 'one side breaks'];
function renderWarBar(snap) {
  const list = [];
  for (const b of snap.battles || []) if (b[2] === 1 && b[3] != null) list.push({ x: (b[0] + b[5]) / 2, y: (b[1] + b[6]) / 2, text: `Battle at ${b[11]}: ${b[9]} against ${b[10]}${b[15] && b[4] >= 2 ? `. ${b[15].replace(/\.$/, '')}` : `, ${STAGE_WORD[b[4]]}`}. Watch` });
  for (const g of snap.sieges || []) if (g[7]) list.push({ x: g[0], y: g[1], text: `Siege of ${g[7]}, day ${g[3]}${g[4] != null ? ': they storm the walls' : `, stores ${Math.round(g[6] * 100)}%`}. Watch` });
  const AIM = { tin: (n) => `for the tin of ${n}`, land: (n) => `for the land of ${n}`, back: (n) => `to win back ${n}`, tribute: () => 'for tribute', throne: (n) => `for the throne at ${n}`, border: (n) => `over ${n}`, aid: () => 'beside a friend' };
  const clanName = (id) => ((snap.clans || [])[id - 1] || {}).name || '?';
  for (const w of snap.wars || []) if (list.length < 3) list.push({ x: w[5], y: w[6], war: true, text: `War: the ${clanName(w[0])} against the ${clanName(w[1])}, ${AIM[w[2]](w[4])}, year ${Math.floor(w[7]) + 1}${w[8] > 0 ? ', going their way' : w[8] < 0 ? ', going badly for them' : ''}. Show` });
  const key = list.map((w) => w.text).join('|');
  if (key === warKey) return;
  warKey = key;
  const bar = $('warBar');
  bar.innerHTML = '';
  bar.classList.toggle('hidden', !list.length);
  for (const w of list.slice(0, 3)) {
    const b = document.createElement('button');
    b.append(Ico.el(w.war ? 'flag' : 'war'), w.text);
    if (w.war) b.className = 'war';
    b.addEventListener('click', () => TribeMap.zoomTo(w.war ? 'settlements' : 'people', w.x, w.y));
    bar.appendChild(b);
  }
}

// ---------- chronicle and blessings share the lower part of the side panel ----------
// On a tall window both show, one over the other, and the tabs are hidden (see .side-tabs in style.css).
function sideTab(p) {
  document.body.classList.toggle('side-powers', p === 'powers');
  for (const b of $('sideTabs').children) b.classList.toggle('on', b.dataset.p === p);
  try {
    localStorage.setItem('sideTab', p);
  } catch {}
}
for (const b of $('sideTabs').children) b.addEventListener('click', () => {
  sideTab(b.dataset.p);
  $(b.dataset.p).scrollIntoView({ block: 'nearest' }); // on a low window it lies below the edge
});
{
  let kept = null;
  try {
    kept = localStorage.getItem('sideTab');
  } catch {}
  sideTab(kept === 'powers' ? 'powers' : 'log');
}
function sideBadge(snap) {
  const wait = snap.upgrades.some((u) => u.gifts), n = snap.upgrades.filter((u) => u.ok).length;
  const b = $('sideBless');
  b.classList.toggle('hidden', !n && !wait);
  b.classList.toggle('wait', wait);
  b.textContent = n || '!';
  b.title = [n && `${n} you can give now`, wait && 'a lasting choice is waiting for you'].filter(Boolean).join(', and ');
}

// ---------- professions ----------
const JOB_COLOR = { Tailor: '#d88a6a', Weaver: '#d88a6a', Potter: '#a8643a', Miner: '#6a6a72', Gatherer: '#7c9a4a', Hunter: '#8a5a3a', Fisher: '#4a7ab0', Farmer: '#c9a640', Herder: '#e8e2d2', Woodcutter: '#3e6a34', Forester: '#3e6a34', Builder: '#9a8a78', 'Flint knapper': '#c8702a', Toolmaker: '#c8702a', Coppersmith: '#c8702a', Smith: '#c8702a', Healer: '#b48ad8', Physician: '#b48ad8', Trader: '#e0c070', Carter: '#e0c070', Merchant: '#e0c070', Shaman: '#6a4a9a', Priest: '#6a4a9a', Outlaw: '#2b2723' };
let jobsKey = '';
const STORE_NAME = { food: 'Food', wood: 'Wood', tools: 'Tools', hides: 'Hides', clothes: 'Clothes', pots: 'Pots', ore: 'Ore', stone: 'Stone', tin: 'Tin', salt: 'Salt', amber: 'Amber', dye: 'Dyes', horses: 'Horses' };
let storesKey = '';
function renderStores(stores) {
  if (!stores) return;
  const key = JSON.stringify(stores);
  if (key === storesKey) return;
  storesKey = key;
  const el = $('stores');
  el.innerHTML = '';
  for (const g of stores) {
    const d = document.createElement('div');
    d.className = 'store' + (g.short ? ' short' : '');
    const name = document.createElement('span');
    name.append(Ico.el(g.k), STORE_NAME[g.k]);
    const n = document.createElement('b');
    n.textContent = g.n.toLocaleString();
    const ch = document.createElement('small');
    ch.textContent = g.d > 0 ? `+${g.d.toLocaleString()}` : g.d < 0 ? `−${(-g.d).toLocaleString()}` : '';
    ch.className = g.d < 0 ? 'down' : g.d > 0 ? 'up' : '';
    d.title = g.short ? `Running short of ${STORE_NAME[g.k].toLowerCase()}` : '';
    d.append(name, n, ch);
    el.appendChild(d);
  }
}
function renderEconLine(snap) {
  const mine = snap.settlements.filter((t) => t.clan === snap.mainClan && t.pop && t.prosperity != null);
  const pop = mine.reduce((n, t) => n + t.pop, 0);
  if (!pop) return ($('econLine').textContent = '');
  const m = Math.round(mine.reduce((n, t) => n + t.prosperity * t.pop, 0) / pop);
  const word = m >= 75 ? 'thriving' : m >= 58 ? 'content' : m >= 42 ? 'getting by' : m >= 28 ? 'unhappy' : 'miserable';
  $('econLine').textContent = `People are ${word} (${m})`;
}
function renderJobs(jobs, io) {
  if (!jobs) return;
  const list = Object.entries(jobs).sort((a, b) => b[1] - a[1]);
  const key = list.map((e) => e.join(':')).join(',');
  if (key === jobsKey) return;
  jobsKey = key;
  const el = $('jobs');
  el.innerHTML = '';
  // everyone at once as one bar, then each trade by name
  const bar = document.createElement('div');
  bar.className = 'job-bar';
  for (const [name, n] of list) {
    const part = document.createElement('i');
    part.style.flexGrow = n;
    part.style.background = JOB_COLOR[name] || '#999';
    part.title = `${name} ${n}`;
    bar.appendChild(part);
  }
  if (list.length) el.appendChild(bar);
  for (const [name, n] of list) {
    const chip = document.createElement('span');
    chip.className = 'job';
    const dot = document.createElement('i');
    dot.style.background = JOB_COLOR[name] || '#999';
    chip.appendChild(dot);
    chip.appendChild(document.createTextNode(`${name} ${n}`));
    if (io && io[name]) chip.title = `${name}: ${io[name]}`;
    el.appendChild(chip);
  }
}

// ---------- person card ----------
// The card shows who someone is now, and their life story from birth: the chronicle's great events
// at their home are woven in. When they die (or sail away) the card stays open to tell how it ended,
// and offers their children, partner or kin to follow next.
let lifeKey = '', lifeOpen = true;
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
function renderLife(p) {
  const key = `${p.id}:${p.dead ? 'd' : ''}:${p.life.length}:${p.life.length ? p.life[p.life.length - 1].text : ''}`;
  if (key === lifeKey) return;
  const box = $('pLife');
  const fresh = !lifeKey.startsWith(`${p.id}:`);
  const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 8;
  lifeKey = key;
  box.innerHTML = p.life.map((e) => `<div class="lk-${e.kind}"><span>Yr ${e.year.toLocaleString()} · ${e.age}</span><b>${esc(e.text)}</b></div>`).join('');
  if (fresh || atEnd) box.scrollTop = box.scrollHeight; // keep the newest in view
}
// the people in their life: click one to follow them instead. The map marks them too
const TIE_ICON = { mate: 'heart', sweet: 'heart', lost: 'heart', friend: 'person', foe: 'war' };
let tiesKey = '';
function renderTies(p) {
  const list = p && p.ties ? p.ties.people : [];
  const key = JSON.stringify([p && p.id, list]);
  if (key === tiesKey) return;
  tiesKey = key;
  TribeMap.setTies(list);
  const box = $('pTies');
  box.innerHTML = '';
  for (const q of list) {
    const b = document.createElement('button');
    b.className = `t-${q.kind}`;
    b.title = `Follow ${q.name}`;
    b.innerHTML = `<span><b>${esc(q.name)}</b> · ${esc(q.note)}${q.far ? ` · in ${esc(q.far)}` : ''}</span>`;
    b.prepend(Ico.el(TIE_ICON[q.kind]));
    b.addEventListener('click', () => followLife(q.id));
    box.appendChild(b);
  }
}
function renderGrave(p) {
  renderTies(null);
  $('person').classList.add('dead');
  $('pName').textContent = p.name;
  const what = p.gone ? 'Went over the sea' : 'Died';
  $('pLine').textContent = `${what} in year ${p.year.toLocaleString()}, aged ${p.age} · born year ${p.born.toLocaleString()}`;
  $('pJob').textContent = p.gone ? 'Gone to a far land, and not heard of again here.' : p.how;
  $('pWealth').textContent = p.children ? `${p.children} child${p.children > 1 ? 'ren' : ''} born to ${p.sex === 'f' ? 'her' : 'him'}` : '';
  $('pFamily').innerHTML = '';
  renderLife(p);
  const h = $('pHeirs');
  h.classList.remove('hidden');
  const key = p.heirs.map((q) => q.id).join(',');
  if (h.dataset.key === `${p.id}|${key}`) return;
  h.dataset.key = `${p.id}|${key}`;
  h.innerHTML = '';
  const intro = document.createElement('p');
  intro.textContent = p.heirs.length ? 'Follow the story on with:' : 'No close kin are left alive to follow.';
  h.appendChild(intro);
  for (const q of p.heirs) {
    const b = document.createElement('button');
    b.className = 'small';
    b.textContent = `${p.sex === 'f' ? 'Her' : 'His'} ${q.rel}, ${q.name} (${q.age})`;
    b.addEventListener('click', () => followLife(q.id));
    h.appendChild(b);
  }
}
async function refreshPerson() {
  if (selectedId === null) return;
  const id = selectedId;
  const p = await window.tribe.person(id);
  if (id !== selectedId) return;
  if (!p) return select(null);
  $('person').classList.remove('hidden');
  if (p.dead) return renderGrave(p);
  $('person').classList.remove('dead');
  $('pHeirs').classList.add('hidden');
  $('pName').textContent = p.byname ? `${p.name}, ${p.byname}` : p.name;
  const sex = p.sex === 'f' ? 'Woman' : 'Man';
  const kind = p.age < 13 ? (p.sex === 'f' ? 'Girl' : 'Boy') : sex;
  $('pLine').textContent = `${kind}, ${Math.floor(p.age)} · ${p.task}${p.pregnant ? ' · expecting a child' : ''}`;
  $('pJob').textContent = (p.rank ? `${p.rank} · ` : '') + (p.skill ? `${p.job} · ${p.skill}` : p.job) + (p.sick ? ` · ill with ${p.sick}${p.sickNote ? ` (${p.sickNote})` : ''}` : p.had && p.had.length ? ` · has had ${p.had.join(', ')}` : '') + (p.hurt ? ` · ${p.hurt}` : '');
  $('pWealth').textContent = p.age >= 16 ? `${p.standing[0].toUpperCase() + p.standing.slice(1)} (savings ${p.wealth}${p.land ? ` · ${p.land} field${p.land > 1 ? 's' : ''}` : ''}${p.owes ? ` · owes ${p.owes}` : ''})${p.bound ? ` · in debt bondage to ${p.bound}` : ''}${p.mood ? ' · ' + p.mood : ''}${p.piety ? ' · ' + p.piety : ''}` : p.mood ? `Feels ${p.mood}` : '';
  $('pHunger').style.width = Math.max(0, Math.min(100, p.hunger)) + '%';
  $('pHealth').style.width = Math.max(0, Math.min(100, p.health)) + '%';
  $('pHealth').classList.toggle('low', p.health < 40);
  const fam = [];
  if (p.ties && p.ties.temper) fam.push(p.ties.temper[0].toUpperCase() + p.ties.temper.slice(1));
  if (p.ties && p.ties.grief) fam.push(p.ties.grief);
  if (p.partner && !(p.ties && p.ties.people.some((q) => q.kind === 'mate'))) fam.push(`Partner: ${p.partner}`);
  if (p.mother || p.father) fam.push(`Parents: ${[p.mother, p.father].filter(Boolean).join(' & ')}`);
  else fam.push(p.gen === 1 ? 'Came from beyond the hills' : '');
  if (p.reads != null) fam.push(p.reads ? 'Can read and write' : 'Cannot read');
  if (p.craft) fam.push(p.craft);
  if (p.raised) fam.push(p.raised);
  if (p.young) fam.push(...p.young);
  if (p.tends) fam.push(`Nursing ${p.tends}`);
  if (p.pulled) fam.push(`Has seen ${p.pulled} ${p.pulled === 1 ? 'person' : 'people'} through a bad sickness`);
  if (p.dowry) fam.push(p.dowry);
  if (p.feud) fam.push(p.feud);
  if (p.record) fam.push(p.record);
  if (p.exile) fam.push(p.exile);
  if (p.children) fam.push(`Children: ${p.children}`);
  fam.push(`Generation ${p.gen}${p.home ? ' · has a home' : ''}`);
  fam.push(`Lives in ${p.settlement} · ${p.clan}`);
  $('pFamily').innerHTML = fam.filter(Boolean).map((l) => `<div>${esc(l)}</div>`).join('');
  renderTies(p);
  renderLife(p);
}
function select(id, why) {
  // the one being watched died or left: keep the card, now telling how it ended
  if (id === null && why === 'gone') return refreshPerson();
  selectedId = id;
  if (id === null) {
    $('person').classList.add('hidden');
    renderTies(null);
  }
  else refreshPerson();
}
function followLife(id) {
  if (id == null) return;
  select(id);
  TribeMap.follow(id, true);
}
setInterval(refreshPerson, 500);

$('pLifeToggle').addEventListener('click', () => {
  lifeOpen = !lifeOpen;
  $('pLife').classList.toggle('hidden', !lifeOpen);
  $('pLifeToggle').textContent = lifeOpen ? 'Hide' : 'Show';
});
$('followLife').addEventListener('click', async () => followLife(await window.tribe.pickLife(selectedId)));
$('pClose').addEventListener('click', () => select(null));
$('pFollow').addEventListener('click', () => selectedId !== null && TribeMap.follow(selectedId, true));
$('centre').addEventListener('click', () => TribeMap.centre());
$('toWidget').addEventListener('click', () => window.tribe.minimize());
$('newPair').addEventListener('click', () => window.tribe.newPair());
$('reset').addEventListener('click', () => Start.show({ mode: 'new', hadSave: true, fromGame: true }));
// called by the start screen after a new world begins
function newWorldLoaded(r) {
  TribeMap.setWorld(r.world);
  worldLoaded = true;
  powersKey = '';
  lastLogTick = -1;
  render(r.snap);
  TribeMap.centre();
}
$('openTree').addEventListener('click', (e) => {
  e.stopPropagation();
  TechTree.open();
});
$('techBox').addEventListener('click', () => TechTree.open());
$('openEcon').addEventListener('click', () => Economy.open());
$('histBtn').addEventListener('click', () => History.open());
$('songBtn').addEventListener('click', () => Songs.open());
$('aheadPanel').addEventListener('click', () => History.open('miles'));
$('stores').addEventListener('click', () => Economy.open());
$('treeClose').addEventListener('click', () => TechTree.close());
$('tree').addEventListener('click', (e) => e.target === $('tree') && TechTree.close());
document.addEventListener('keydown', (e) => e.key === 'Escape' && TechTree.escape());
$('awayOk').addEventListener('click', () => {
  $('away').classList.add('hidden');
  window.tribe.awaySeen();
});

let pendingAway = null;
const AWAY_KIND = { war: ['conquest', 'conquests'], plague: ['plague', 'plagues'], famine: ['famine', 'famines'], rule: ['change of rulers', 'changes of rulers'], found: ['new settling', 'new settlings'], unrest: ['uprising', 'uprisings'], land: ['disaster', 'disasters'], move: ['flight', 'flights'], build: ['great work', 'great works'], legend: ['legend', 'legends'], age: ['new age', 'new ages'] };
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function showAway(a) {
  if (!a) return;
  if (Start.visible()) {
    pendingAway = a; // shown once the start screen closes
    return;
  }
  const yrs = a.years >= 1 ? `${Math.round(a.years)} year${Math.round(a.years) === 1 ? '' : 's'}` : `${a.days} day${a.days === 1 ? '' : 's'}`;
  const bits = [`You were gone ${fmtDuration(a.ms)}, and ${yrs} passed in the world.`];
  if (a.skippedMs > 0) bits.push(`Only the last ${fmtDuration(a.ms - a.skippedMs)} was lived out; the rest passed in a long quiet season.`);
  const big = a.after.biggest;
  if (big) bits.push(`Your largest place is ${big.name}, a ${big.tier} of ${big.pop}.`);
  $('awayHead').textContent = bits.join(' ');
  // before and after
  const stats = $('awayStats');
  stats.innerHTML = '';
  const tile = (label, now, was, word) => {
    const d = el('div');
    d.append(el('small', null, label), el('b', null, word || now.toLocaleString()));
    if (!word && now !== was) d.append(el('em', now > was ? 'up' : 'down', `${now > was ? '+' : '−'}${Math.abs(now - was).toLocaleString()}`));
    if (word && now !== was) d.append(el('em', 'up', 'new'));
    stats.appendChild(d);
  };
  tile('Your people', a.after.pop, a.before.pop);
  tile('Places', a.after.places, a.before.places);
  tile('Towns and cities', a.after.towns, a.before.towns);
  tile('Age', a.after.age, a.before.age, a.after.age);
  const D = a.deaths, why = [];
  if (D.war) why.push(`${D.war} in war`);
  if (D.sick) why.push(`${D.sick} of sickness`);
  if (D.hunger) why.push(`${D.hunger} of hunger and cold`);
  $('awayDeaths').textContent = `${D.born.toLocaleString()} born, ${D.died.toLocaleString()} died${why.length ? ` (${why.join(', ')})` : ''}${a.joined ? `, ${a.joined} joined from outside` : ''}. ${a.after.peoples} peoples share the land${a.after.peoples !== a.before.peoples ? ` (${a.before.peoples} before)` : ''}.`;
  const body = $('awayBody');
  body.innerHTML = '';
  const evList = (list, more, kinds, shown) => {
    for (const e of list) {
      const r = el('div', 'ev');
      r.append(el('span', null, `Day ${e.day.toLocaleString()}`), Ico.el(Ico.MARK[e.kind]), el('b', null, e.text));
      body.appendChild(r);
    }
    if (more > 0) {
      const left = { ...kinds };
      for (const e of shown) left[e.kind] = (left[e.kind] || 0) - 1;
      const parts = Object.entries(left).filter(([k, n]) => n > 0 && AWAY_KIND[k]).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k, n]) => `${n} ${AWAY_KIND[k][n === 1 ? 0 : 1]}`);
      body.appendChild(el('div', 'more', `And ${more} more${parts.length ? `: ${parts.join(', ')}` : ''}. All of it is in History.`));
    }
  };
  if (a.reached.length) {
    body.appendChild(el('h3', null, 'Milestones reached'));
    const m = el('div', 'away-miles');
    for (const n of a.reached) {
      const s = el('span', null, n);
      s.prepend(Ico.el('star'));
      m.appendChild(s);
    }
    body.appendChild(m);
  }
  body.appendChild(el('h3', null, 'Your people'));
  if (a.mine.length) evList(a.mine, a.mineMore, a.mineKinds, a.mine);
  else body.appendChild(el('div', 'more', 'Quiet years: no wars, plagues, famines or new rulers among your own people.'));
  if (a.learned.length) body.appendChild(el('div', 'learned', `Learned ${a.learned.length > 8 ? `${a.learned.slice(0, 7).join(', ')} and ${a.learned.length - 7} more` : a.learned.join(', ')}.`));
  if (a.blessings && a.blessings.length) body.appendChild(el('div', 'learned', `By your blessings: ${a.blessings.join('; ')}.`));
  if (a.world.length) {
    body.appendChild(el('h3', null, 'The wider world'));
    evList(a.world, a.worldMore, a.worldKinds, a.world);
  }
  if (a.next.length) {
    body.appendChild(el('h3', null, `Next milestones · ${a.miles.done} of ${a.miles.total} reached`));
    for (const g of a.next) body.appendChild(goalRow(g));
  }
  $('away').classList.remove('hidden');
}
function goalRow(g) {
  const r = el('div', 'goal');
  const how = g.how ? `. ${g.how}` : '';
  const eta = goalEta(g);
  r.append(el('b', null, g.name), el('span', 'n', goalCount(g)), el('small', null, `${g.say[0].toUpperCase() + g.say.slice(1)}${how}${eta ? ` · ${eta}` : ''}`));
  const bar = el('div', 'progress'), i = el('i');
  i.style.width = `${Math.round(g.f * 100)}%`;
  bar.appendChild(i);
  if (g.was != null && g.f - g.was >= 0.01) {
    // the part won while away, in a lighter shade at the end of the bar
    i.style.width = `${Math.round(g.was * 100)}%`;
    const more = el('i', 'gain');
    more.style.width = `${Math.round((g.f - g.was) * 100)}%`;
    bar.appendChild(more);
  }
  r.append(bar);
  return r;
}
// the goals nearest to being reached, always in sight beside the map
let aheadKey = '';
function renderAhead(a) {
  if (!a) return;
  const key = JSON.stringify(a);
  if (key === aheadKey) return;
  aheadKey = key;
  $('aheadPanel').classList.toggle('hidden', !a.next.length);
  $('aheadCount').textContent = `· ${a.done} of ${a.total}`;
  const box = $('ahead');
  box.innerHTML = '';
  for (const g of a.next) {
    const r = el('div', 'ah'), bar = el('div', 'progress'), i = el('i');
    i.style.width = `${Math.round(g.f * 100)}%`;
    bar.appendChild(i);
    r.append(el('b', null, g.name), el('span', null, goalEta(g) || goalCount(g)), bar);
    r.title = `${g.say[0].toUpperCase() + g.say.slice(1)}. ${g.how || goalCount(g)}`;
    box.appendChild(r);
  }
}
$('awayHist').addEventListener('click', () => {
  $('away').classList.add('hidden');
  window.tribe.awaySeen();
  History.open();
});

let worldLoaded = false;
async function load() {
  const { snap, world, away, catchup, tree } = await window.tribe.get();
  if (tree) TechTree.setTree(tree);
  if (!worldLoaded) {
    TribeMap.setWorld(world);
    worldLoaded = true;
  }
  render(snap);
  if (catchup) {
    showCatchup(catchup);
    return;
  }
  showAway(away);
}

TribeMap.init($('map'), select);
// land value overlay, refreshed while shown (value changes as the land is used and as groups learn)
let landOn = false, landTimer = null;
async function refreshLand() {
  if (!landOn) return;
  const m = await window.tribe.landMap(last && last.mainClan);
  if (landOn) TribeMap.setLand(m);
  $('landBtn').title = `Land value as the ${m.clan} see it: green is rich (water, berries, timber, good soil), red is poor`;
}
$('landBtn').addEventListener('click', () => {
  landOn = !landOn;
  $('landBtn').classList.toggle('on', landOn);
  clearInterval(landTimer);
  if (landOn) {
    refreshLand();
    landTimer = setInterval(refreshLand, 15000);
  } else TribeMap.setLand(null);
});
for (const b of $('speed').querySelectorAll('button')) b.addEventListener('click', () => window.tribe.speed(Number(b.dataset.s)));
for (const b of $('zoom').querySelectorAll('button')) b.addEventListener('click', () => TribeMap.zoomTo(b.dataset.z));
TribeMap.onPhase((ph) => {
  for (const b of $('zoom').querySelectorAll('button')) b.classList.toggle('on', b.dataset.z === ph);
});
window.tribe.onState(render);
// Loading into the map: while the time away is lived out, the world map plays it as a time-lapse
// behind a loading card. When it is done the view drops down to the biggest settlement.
let catchNow = null, loadingView = false;
function enterLoading() {
  if (loadingView || !catchNow || Start.visible()) return;
  loadingView = true;
  document.body.classList.add('loading');
  select(null);
  TribeMap.zoomTo('world');
  setTimeout(() => loadingView && TribeMap.zoomTo('world'), 400); // the map may not have its camera yet
}
function leaveLoading() {
  if (!loadingView) return;
  loadingView = false;
  document.body.classList.remove('loading');
  const home = last && last.settlements && last.settlements.filter((t) => t.pop).sort((a, b) => b.pop - a.pop)[0];
  if (home) TribeMap.zoomTo('people', home.x, home.y);
}
function showCatchup(c) {
  catchNow = c;
  $('catchup').classList.remove('hidden');
  $('catchBar').style.width = (c.done / c.total) * 100 + '%';
  if (c.awayMs) $('catchAway').textContent = `Living out the ${fmtDuration(Math.min(c.awayMs, 4 * 3600e3))} you were away`;
  if (c.leftMs != null) {
    const m = Math.round(c.leftMs / 60000);
    $('catchLeft').textContent = m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m to go` : `${Math.max(1, m)}m to go`;
  }
  $('catchNews').textContent = c.pop != null ? `${c.pop} people · ${c.born || 0} born · ${c.died || 0} died` : '';
  enterLoading();
}
// the start screen calls this when it closes
function afterStart() {
  enterLoading();
}
window.tribe.onCatchup(async (c) => {
  if (c) showCatchup(c);
  else {
    catchNow = null;
    $('catchup').classList.add('hidden');
    worldLoaded = false;
    await load();
    leaveLoading();
  }
});
window.tribe.start.info().then((info) => {
  if (!info.skip) Start.show({ mode: 'main', hadSave: info.hadSave, version: info.version });
});
load();

// ---------- updates ----------
function showUpdate(u) {
  if (!u) return;
  const v = `v${u.current}`;
  const label = {
    checking: `${v} · checking for updates…`,
    current: `${v} · up to date`,
    downloading: `${v} · downloading v${u.version}${u.pct ? ` (${u.pct}%)` : ''}…`,
    ready: `${v} · v${u.version} ready`,
    error: `${v} · update check failed`,
  }[u.status] || (u.packaged === false ? `${v} · dev build` : v);
  $('version').textContent = label;
  $('version').title = u.status === 'error' ? u.message || '' : 'Click to check for updates';
  $('updateBar').classList.toggle('hidden', u.status !== 'ready');
  if (u.status === 'ready') $('updateText').textContent = `Emberkin ${u.version} is ready. Your world is saved first.`;
}
$('version').addEventListener('click', () => window.tribe.update.check());
$('updateNow').addEventListener('click', () => window.tribe.update.install());
window.tribe.update.on(showUpdate);
window.tribe.update.get().then(showUpdate);
