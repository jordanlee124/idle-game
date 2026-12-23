// Blessings: the short list in the side panel (one click gives the next level) and the full screen, where
// each blessing tells what it does, what it has done so far, and offers its one lasting choice.
const Blessings = (() => {
  const $ = (id) => document.getElementById(id);
  const div = (cls, text) => {
    const e = document.createElement('div');
    e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  let snap = null, built = '';
  const rows = new Map(), cards = new Map(); // blessing id -> its elements
  // set text only when it changes, so nothing is laid out again for no reason
  const put = (e, text) => e.textContent !== text && (e.textContent = text);

  // roughly how long until a blessing can be afforded, at the speed the world is running
  function waitWord(u) {
    if (u.cost === null || u.ok || u.lock || !(snap.speed > 0) || !(snap.faithRate > 0)) return '';
    const m = (u.cost - snap.faith) / (snap.faithRate * 4 * snap.speed) / 60;
    return m < 1 ? 'in under a minute' : m < 60 ? `in about ${Math.round(m)} min` : m < 2880 ? `in about ${Math.round(m / 60)} h` : `in about ${Math.round(m / 1440)} days`;
  }

  function build() {
    rows.clear();
    cards.clear();
    $('powers').innerHTML = $('blessGrid').innerHTML = '';
    let headed = false;
    for (const u of snap.upgrades) {
      if (u.great && !headed) {
        headed = true;
        for (const box of ['powers', 'blessGrid']) $(box).appendChild(div('pw-head', 'Great blessings · for a grown people'));
      }
      const row = document.createElement('button');
      row.className = u.great ? 'power great' : 'power';
      row.innerHTML = '<div class="pw-top"><span class="pw-name"></span><span class="pw-lvl"></span></div><div class="pw-cost"></div>';
      row.addEventListener('click', () => window.tribe.upgrade(u.id));
      $('powers').appendChild(row);
      const card = div(u.great ? 'bl-card great' : 'bl-card');
      card.innerHTML = '<div class="pw-top"><span class="pw-name"></span><span class="pw-lvl"></span></div><div class="bl-now"></div><div class="bl-gift"></div><div class="bl-done"></div><div class="bl-pick hidden"></div><div class="bl-next"></div><button class="bl-give small"></button>';
      card.querySelector('.bl-give').addEventListener('click', () => window.tribe.upgrade(u.id));
      $('blessGrid').appendChild(card);
      for (const e of [row, card]) put(e.querySelector('.pw-name'), u.name);
      rows.set(u.id, row);
      cards.set(u.id, card);
    }
  }

  // The choice between two ways cannot be undone, so it takes two clicks.
  let armed = null, armedOff = 0;
  function disarm() {
    clearTimeout(armedOff);
    if (!armed) return;
    armed.classList.remove('armed');
    armed.querySelector('small').textContent = armed.dataset.desc;
    armed = null;
  }
  function renderPick(u, box) {
    if (box.classList.contains('hidden') === !u.gifts) return;
    if (armed && box.contains(armed)) disarm();
    box.classList.toggle('hidden', !u.gifts);
    box.innerHTML = '';
    if (!u.gifts) return;
    box.appendChild(div('bl-pick-head', 'It can grow one of two ways. Choose one, free and for good:'));
    for (const g of u.gifts) {
      const o = document.createElement('button'), n = document.createElement('b'), d = document.createElement('small');
      n.textContent = g.name;
      d.textContent = o.dataset.desc = g.desc;
      o.append(n, d);
      o.addEventListener('click', () => {
        const sure = armed === o;
        disarm();
        if (sure) return window.tribe.gift(u.id, g.id);
        armed = o;
        o.classList.add('armed');
        d.textContent = 'Click again to choose this. It cannot be undone.';
        armedOff = setTimeout(disarm, 8000);
      });
      box.appendChild(o);
    }
  }

  function renderCard(u) {
    const c = cards.get(u.id), q = (k) => c.querySelector(k), wait = waitWord(u);
    c.classList.toggle('locked', !!u.lock);
    put(q('.pw-lvl'), u.max === u.level ? 'MAX' : `${u.level}/${u.max}`);
    put(q('.bl-now'), u.level ? u.now : '');
    put(q('.bl-gift'), u.gift ? `✧ ${u.gift.name}: ${u.gift.desc}` : u.ways ? `✧ At level ${u.giftAt}: ${u.ways.join(' or ')}` : '');
    q('.bl-gift').classList.toggle('later', !u.gift);
    put(q('.bl-done'), u.done ? `So far: ${u.done}` : '');
    put(q('.bl-next'), u.next ? `Next: ${u.next}` : '');
    renderPick(u, q('.bl-pick'));
    const b = q('.bl-give');
    b.classList.toggle('hidden', u.cost === null && !u.lock);
    b.disabled = !u.ok;
    b.classList.toggle('can', !!u.ok);
    put(b, u.lock || (u.cost === null ? '' : `Give for ${u.cost.toLocaleString()} faith${wait ? ` · ${wait}` : ''}`));
  }

  const isOpen = () => !$('bless').classList.contains('hidden');
  function renderScreen() {
    put($('blessFaith'), `${Math.floor(snap.faith).toLocaleString()} faith · about ${Math.round(snap.faithRate * 240).toLocaleString()} more a minute at normal speed`);
    for (const u of snap.upgrades) renderCard(u);
  }
  function update(s) {
    snap = s;
    const key = s.upgrades.map((u) => u.id).join();
    if (key !== built) {
      built = key;
      build();
    }
    for (const u of s.upgrades) {
      const r = rows.get(u.id), wait = waitWord(u);
      r.disabled = !u.ok;
      r.classList.toggle('locked', !!u.lock);
      put(r.querySelector('.pw-lvl'), u.level >= u.max ? 'MAX' : `${u.level}/${u.max}`);
      put(r.querySelector('.pw-cost'), u.lock ? 'Not yet' : u.cost === null ? '' : `${u.cost.toLocaleString()} faith`);
      const tip = [u.lock || `Now: ${u.now}`, u.next && `Next: ${u.next}`, wait].filter(Boolean).join('\n');
      if (r.title !== tip) r.title = tip;
    }
    const n = s.upgrades.filter((u) => u.gifts).length;
    $('blessWaiting').classList.toggle('hidden', !n);
    put($('blessWaiting'), `✧ ${n === 1 ? 'A lasting choice is' : `${n} lasting choices are`} waiting for you`);
    const can = s.upgrades.filter((u) => u.ok).length;
    put($('openBless'), can ? `${can} to give now · See all` : 'See all');
    if (isOpen()) renderScreen();
  }
  function open() {
    if (!snap) return;
    $('bless').classList.remove('hidden');
    renderScreen();
    const first = snap.upgrades.find((u) => u.gifts);
    if (first) cards.get(first.id).scrollIntoView({ block: 'nearest' });
  }
  function close() {
    disarm();
    $('bless').classList.add('hidden');
  }
  $('openBless').addEventListener('click', open);
  $('blessWaiting').addEventListener('click', open);
  $('blessClose').addEventListener('click', close);
  $('bless').addEventListener('click', (e) => e.target === $('bless') && close());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && isOpen() && close());
  return { update, open, close };
})();
