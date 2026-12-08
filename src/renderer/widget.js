const $ = (id) => document.getElementById(id);

function render(snap) {
  $('credits').textContent = fmt(snap.credits);
  $('rate').textContent = fmt(snap.rate);
  $('dot').classList.toggle('on', snap.affordable);
  $('gear').classList.toggle('spin', snap.rate > 0);
}

$('open').addEventListener('click', () => window.factory.openMain());
window.factory.onState(render);
window.factory.get().then(({ snap }) => render(snap));
