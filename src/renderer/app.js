const $ = (id) => document.getElementById(id);
let qty = 1;
let last = null;
const rows = {};
let upgradeKey = '';

function buildGenerators(snap) {
  const box = $('generators');
  box.innerHTML = '';
  snap.generators.forEach((g, i) => {
    const row = document.createElement('button');
    row.className = 'gen';
    row.innerHTML = `
      <div class="gen-main">
        <div class="gen-name"><span class="swatch"></span><span class="gen-label"></span></div>
        <div class="gen-sub"></div>
      </div>
      <div class="gen-owned"></div>
      <div class="gen-cost"></div>`;
    row.querySelector('.swatch').style.background = FactoryMap.colors[i];
    row.addEventListener('click', () => window.factory.buy(g.id, qty));
    box.appendChild(row);
    rows[g.id] = {
      row,
      name: row.querySelector('.gen-label'),
      sub: row.querySelector('.gen-sub'),
      owned: row.querySelector('.gen-owned'),
      cost: row.querySelector('.gen-cost'),
    };
  });
}

function renderGenerators(snap) {
  if (!Object.keys(rows).length) buildGenerators(snap);
  for (const g of snap.generators) {
    const r = rows[g.id];
    r.row.classList.toggle('hidden', !g.visible);
    let n = qty === 'max' ? Math.max(g.maxQty, 1) : qty;
    let cost = qty === 10 ? g.cost10 : qty === 'max' ? null : g.cost;
    const label = qty === 'max' ? (g.maxQty ? `x${g.maxQty}` : 'x1') : `x${n}`;
    const affordable = qty === 'max' ? g.maxQty > 0 : cost <= snap.credits;
    r.row.disabled = !affordable;
    r.name.textContent = g.name;
    r.sub.textContent = `+${fmt(g.rateEach)}/s each · ${fmt(g.rate)}/s total`;
    r.owned.textContent = g.owned;
    r.cost.textContent = qty === 'max' ? (g.maxQty ? `${label}` : fmt(g.cost)) : `${label} · ${fmt(cost)}`;
  }
}

function renderUpgrades(snap) {
  const box = $('upgrades');
  const key = snap.upgrades.map((u) => u.id).join(',');
  if (key !== upgradeKey) {
    upgradeKey = key;
    box.innerHTML = '';
    if (!snap.upgrades.length) {
      box.innerHTML = '<p class="muted">Buy more machines to unlock upgrades.</p>';
    }
    for (const u of snap.upgrades) {
      const b = document.createElement('button');
      b.className = 'up';
      b.dataset.id = u.id;
      b.dataset.cost = u.cost;
      b.innerHTML = `<div class="up-name"></div><div class="up-desc"></div><div class="up-cost"></div>`;
      b.querySelector('.up-name').textContent = u.name;
      b.querySelector('.up-desc').textContent = u.desc;
      b.querySelector('.up-cost').textContent = fmt(u.cost);
      b.addEventListener('click', () => window.factory.upgrade(u.id));
      box.appendChild(b);
    }
  }
  let any = false;
  for (const b of box.querySelectorAll('.up')) {
    const ok = Number(b.dataset.cost) <= snap.credits;
    b.disabled = !ok;
    any = any || ok;
  }
  $('buyAll').disabled = !any;
}

function render(snap) {
  last = snap;
  FactoryMap.update(snap);
  $('credits').textContent = fmt(snap.credits);
  $('rate').textContent = fmt(snap.rate);
  $('clickValue').textContent = fmt(snap.clickValue);
  $('totalEarned').textContent = fmt(snap.totalEarned);
  $('age').textContent = fmtDuration(Date.now() - snap.startedAt);
  renderGenerators(snap);
  renderUpgrades(snap);
}

$('clicker').addEventListener('click', () => window.factory.click());
$('toWidget').addEventListener('click', () => window.factory.minimize());
$('buyAll').addEventListener('click', () => window.factory.buyAllUpgrades());
$('reset').addEventListener('click', async () => {
  if (await window.factory.reset()) {
    for (const k of Object.keys(rows)) delete rows[k];
    upgradeKey = '';
  }
});
for (const b of $('qty').querySelectorAll('button')) {
  b.addEventListener('click', () => {
    qty = b.dataset.q === 'max' ? 'max' : Number(b.dataset.q);
    for (const o of $('qty').querySelectorAll('button')) o.classList.toggle('on', o === b);
    if (last) render(last);
  });
}
$('awayOk').addEventListener('click', () => {
  $('away').classList.add('hidden');
  window.factory.awaySeen();
});

FactoryMap.init($('map'), () => window.factory.click());
window.factory.onState(render);
window.factory.get().then(({ snap, away }) => {
  render(snap);
  if (away) {
    $('awayTime').textContent = fmtDuration(away.ms);
    $('awayEarned').textContent = fmt(away.earned) + ' credits';
    $('away').classList.remove('hidden');
  }
});
