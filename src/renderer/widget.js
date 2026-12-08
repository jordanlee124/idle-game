const $ = (id) => document.getElementById(id);

function render(snap) {
  if (!snap) return;
  $('pop').textContent = snap.pop;
  $('faith').textContent = Math.floor(snap.faith);
  $('dot').classList.toggle('on', snap.upgrades.some((u) => u.ok));
  const e = snap.log[snap.log.length - 1];
  $('event').textContent = e ? e.text : '';
  $('event').title = e ? e.text : '';
  $('fire').classList.toggle('night', snap.night);
  $('wspeed').textContent = snap.speed === 0 ? 'paused' : snap.speed > 1 ? `${snap.speed}×` : '';
}

$('open').addEventListener('click', () => window.tribe.openMain());
window.tribe.onState(render);
window.tribe.get().then(({ snap }) => render(snap));
