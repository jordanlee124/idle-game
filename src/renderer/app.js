const $ = (id) => document.getElementById(id);
let last = null;
let selectedId = null;
let powersKey = '';
let lastLogTick = -1;

const KIND_ICON = { birth: '👶', death: '✝', love: '❤', tech: '💡', build: '⌂', join: '➜', power: '✦', start: '🔥', info: '·' };

function dayTime(tick) {
  const day = Math.floor(tick / 480) + 1;
  return `Day ${day}`;
}

function render(snap) {
  if (!snap) return;
  last = snap;
  TribeMap.update(snap);
  $('day').textContent = snap.day;
  $('year').textContent = snap.year;
  $('clock').textContent = snap.night ? '☾' : '☀';
  $('pop').textContent = snap.pop;
  $('adults').textContent = snap.adults;
  $('children').textContent = snap.children;
  $('gen').textContent = snap.generation;
  $('faith').textContent = Math.floor(snap.faith);
  $('food').textContent = Math.floor(snap.food);
  $('wood').textContent = Math.floor(snap.wood);
  $('huts').textContent = snap.huts;
  $('born').textContent = snap.born;
  $('died').textContent = snap.died;
  $('joined').textContent = snap.joined;
  if (snap.tech) {
    const pct = Math.min(1, (snap.knowledge - snap.tech.from) / (snap.tech.cost - snap.tech.from));
    $('techName').textContent = snap.tech.name;
    $('techPct').textContent = Math.floor(pct * 100) + '%';
    $('techBar').style.width = pct * 100 + '%';
    $('techDesc').textContent = snap.tech.desc;
  } else {
    $('techName').textContent = 'everything they can';
    $('techPct').textContent = '';
    $('techBar').style.width = '100%';
    $('techDesc').textContent = '';
  }
  $('techs').textContent = 'Known: ' + snap.techs.join(', ');
  $('extinct').classList.toggle('hidden', !snap.extinct);

  // powers: build once, then just toggle enabled
  const key = snap.powers.map((p) => p.id).join();
  if (key !== powersKey) {
    powersKey = key;
    $('powers').innerHTML = '';
    for (const p of snap.powers) {
      const b = document.createElement('button');
      b.className = 'power';
      b.dataset.id = p.id;
      b.innerHTML = '<div class="pw-name"></div><div class="pw-desc"></div><div class="pw-cost"></div>';
      b.querySelector('.pw-name').textContent = p.name;
      b.querySelector('.pw-desc').textContent = p.desc;
      b.querySelector('.pw-cost').textContent = p.cost + ' faith';
      b.addEventListener('click', () => window.tribe.power(p.id));
      $('powers').appendChild(b);
    }
  }
  for (const p of snap.powers) $('powers').querySelector(`[data-id="${p.id}"]`).disabled = !p.ok;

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
      txt.textContent = `${KIND_ICON[e.kind] || '·'} ${e.text}`;
      row.append(when, txt);
      box.appendChild(row);
    }
  }
}

// ---------- person card ----------
async function refreshPerson() {
  if (selectedId === null) return;
  const p = await window.tribe.person(selectedId);
  if (!p) return select(null);
  $('person').classList.remove('hidden');
  $('pName').textContent = p.name;
  const sex = p.sex === 'f' ? 'Woman' : 'Man';
  const kind = p.age < 13 ? (p.sex === 'f' ? 'Girl' : 'Boy') : sex;
  $('pLine').textContent = `${kind}, ${Math.floor(p.age)} · ${p.task}${p.pregnant ? ' · expecting a child' : ''}`;
  $('pHunger').style.width = Math.max(0, Math.min(100, p.hunger)) + '%';
  $('pHealth').style.width = Math.max(0, Math.min(100, p.health)) + '%';
  $('pHealth').classList.toggle('low', p.health < 40);
  const fam = [];
  if (p.partner) fam.push(`Partner: ${p.partner}`);
  if (p.mother || p.father) fam.push(`Parents: ${[p.mother, p.father].filter(Boolean).join(' & ')}`);
  else fam.push(p.gen === 1 ? 'Came from beyond the hills' : '');
  if (p.children) fam.push(`Children: ${p.children}`);
  fam.push(`Generation ${p.gen}${p.home ? ' · has a home' : ''}`);
  $('pFamily').innerHTML = fam.filter(Boolean).map((l) => `<div>${l.replace(/</g, '&lt;')}</div>`).join('');
}
function select(id) {
  selectedId = id;
  if (id === null) $('person').classList.add('hidden');
  else refreshPerson();
}
setInterval(refreshPerson, 500);

$('pClose').addEventListener('click', () => select(null));
$('pFollow').addEventListener('click', () => selectedId !== null && TribeMap.follow(selectedId));
$('centre').addEventListener('click', () => TribeMap.centre());
$('toWidget').addEventListener('click', () => window.tribe.minimize());
$('newPair').addEventListener('click', () => window.tribe.newPair());
$('reset').addEventListener('click', async () => {
  const r = await window.tribe.reset();
  if (r) {
    TribeMap.setWorld(r.world);
    powersKey = '';
    render(r.snap);
  }
});
$('awayOk').addEventListener('click', () => {
  $('away').classList.add('hidden');
  window.tribe.awaySeen();
});

function showAway(a) {
  if (!a) return;
  const bits = [`You were gone ${fmtDuration(a.ms)}.`];
  if (a.skippedMs > 0) bits.push(`Only the last ${fmtDuration(a.ms - a.skippedMs)} was lived out; the rest passed in a long quiet season.`);
  bits.push(`The tribe went from ${a.popBefore} to ${a.popAfter} people: ${a.born} born, ${a.died} died${a.joined ? `, ${a.joined} joined` : ''}.`);
  $('awayHead').textContent = bits.join(' ');
  $('awayEvents').innerHTML = '';
  for (const e of a.events) {
    const d = document.createElement('div');
    d.textContent = `${KIND_ICON[e.kind] || '·'} ${e.text}`;
    $('awayEvents').appendChild(d);
  }
  $('away').classList.remove('hidden');
}

let worldLoaded = false;
async function load() {
  const { snap, world, away, catchup } = await window.tribe.get();
  if (!worldLoaded) {
    TribeMap.setWorld(world);
    worldLoaded = true;
  }
  if (catchup) {
    $('catchup').classList.remove('hidden');
    return;
  }
  render(snap);
  showAway(away);
}

TribeMap.init($('map'), select);
window.tribe.onState(render);
window.tribe.onCatchup(async (c) => {
  if (c) {
    $('catchup').classList.remove('hidden');
    $('catchBar').style.width = (c.done / c.total) * 100 + '%';
  } else {
    $('catchup').classList.add('hidden');
    worldLoaded = false;
    load();
  }
});
load();
