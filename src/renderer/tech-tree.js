// Tech tree screen: one band per age, technologies laid out left to right by what they need,
// with curved links from each prerequisite.
const TechTree = (() => {
  const NODE_W = 156, NODE_H = 46, COL_W = 196, ROW_H = 60, PAD = 20, HEAD = 34;
  const NEED_ICON = { food: '🍖', home: '⌂', health: '✚', mind: '✎', craft: '⚒', spirit: '✦' };
  let tree = null, snap = null, built = false, pos = {}, nodes = {}, svg = null, hoverId = null, width = 0;
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');

  function setTree(t) {
    tree = t;
    built = false;
  }

  function layout() {
    const byId = Object.fromEntries(tree.techs.map((t) => [t.id, t]));
    // depth counted only through prerequisites of the same age, so each age reads left to right
    const local = {};
    const depth = (t) => {
      if (local[t.id] !== undefined) return local[t.id];
      let d = 0;
      for (const r of t.req) if (byId[r].era === t.era) d = Math.max(d, depth(byId[r]) + 1);
      return (local[t.id] = d);
    };
    tree.techs.forEach(depth);
    pos = {};
    const eraCols = [];
    let col = 0, maxRows = 0;
    for (let e = 0; e < tree.eras.length; e++) {
      const list = tree.techs.filter((t) => t.era === e);
      const cols = Math.max(...list.map((t) => local[t.id])) + 1;
      eraCols.push({ e, from: col, cols });
      for (let c = 0; c < cols; c++) {
        const inCol = list.filter((t) => local[t.id] === c);
        // order by where their prerequisites sit, to keep links short
        const key = (t) => {
          const ys = t.req.map((r) => pos[r] && pos[r].row).filter((v) => v !== undefined);
          return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0;
        };
        inCol.sort((a, b) => key(a) - key(b) || a.cost - b.cost);
        inCol.forEach((t, i) => (pos[t.id] = { col: col + c, row: i }));
        maxRows = Math.max(maxRows, inCol.length);
      }
      col += cols;
    }
    for (const p of Object.values(pos)) {
      p.x = PAD + p.col * COL_W;
      p.y = HEAD + PAD + p.row * ROW_H;
    }
    width = PAD * 2 + col * COL_W - (COL_W - NODE_W);
    return { eraCols, height: HEAD + PAD * 2 + maxRows * ROW_H - (ROW_H - NODE_H) };
  }

  function build() {
    if (!tree) return;
    const inner = $('treeInner');
    inner.innerHTML = '';
    const { eraCols, height } = layout();
    inner.style.width = width + 'px';
    inner.style.height = height + 'px';
    for (const ec of eraCols) {
      const band = document.createElement('div');
      band.className = 'era-band era-' + ec.e;
      band.style.left = PAD - 10 + ec.from * COL_W + 'px';
      band.style.width = ec.cols * COL_W - (COL_W - NODE_W) + 20 + 'px';
      band.innerHTML = `<span>${esc(tree.eras[ec.e])}</span>`;
      inner.appendChild(band);
    }
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    svg.classList.add('tree-links');
    inner.appendChild(svg);
    for (const t of tree.techs) {
      for (const r of t.req) {
        const a = pos[r], b = pos[t.id];
        const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2;
        const mx = (x1 + x2) / 2;
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`);
        path.dataset.from = r;
        path.dataset.to = t.id;
        svg.appendChild(path);
      }
    }
    nodes = {};
    for (const t of tree.techs) {
      const n = document.createElement('div');
      n.className = 'tnode';
      n.style.left = pos[t.id].x + 'px';
      n.style.top = pos[t.id].y + 'px';
      n.innerHTML = `<div class="tn-top"><span class="tn-name">${esc(t.name)}</span><span class="tn-need">${NEED_ICON[t.need] || ''}</span></div><div class="tn-cost"></div><i class="tn-bar"></i>`;
      n.addEventListener('mouseenter', () => hover(t.id));
      n.addEventListener('mouseleave', () => hover(null));
      inner.appendChild(n);
      nodes[t.id] = n;
    }
    built = true;
  }

  function status(t) {
    if (!snap) return 'locked';
    if (snap.known.includes(t.id)) return 'known';
    if (snap.research && snap.research.id === t.id) return 'now';
    return t.req.every((r) => snap.known.includes(r)) ? 'open' : 'locked';
  }

  function paint() {
    if (!built || !snap) return;
    for (const t of tree.techs) {
      const st = status(t);
      const n = nodes[t.id];
      n.className = 'tnode ' + st + (hoverId === t.id ? ' hover' : '');
      const cost = n.querySelector('.tn-cost');
      const bar = n.querySelector('.tn-bar');
      if (st === 'now') {
        const pct = Math.min(1, snap.research.progress / snap.research.cost);
        cost.textContent = `${fmt(snap.research.progress)} / ${fmt(t.cost)} · ${Math.floor(pct * 100)}%`;
        bar.style.width = pct * 100 + '%';
      } else {
        cost.textContent = st === 'known' ? 'Known' : `${fmt(t.cost)} knowledge`;
        bar.style.width = '0';
      }
    }
    for (const p of svg.children) {
      const from = snap.known.includes(p.dataset.from);
      const to = status(tree.techs.find((x) => x.id === p.dataset.to));
      p.setAttribute('class', (to === 'known' ? 'known' : from ? 'open' : '') + (hoverId && (p.dataset.to === hoverId || p.dataset.from === hoverId) ? ' hl' : ''));
    }
    const k = snap.known.length;
    $('treeSummary').textContent = `${k} of ${snap.techCount} known · ${snap.era} age · ${fmt(snap.knowledge)} knowledge gathered`;
  }

  function hover(id) {
    hoverId = id;
    paint();
    if (!id) return;
    const t = tree.techs.find((x) => x.id === id);
    const names = (ids) => ids.map((r) => tree.techs.find((x) => x.id === r).name).join(', ');
    const unlocks = tree.techs.filter((x) => x.req.includes(id)).map((x) => x.id);
    const st = { known: 'Known', now: 'Being learned now', open: 'Within reach', locked: 'Needs more first' }[status(t)];
    $('treeInfo').innerHTML = `<b>${esc(t.name)}</b> <span class="muted">· ${esc(tree.eras[t.era])} · ${st} · ${fmt(t.cost)} knowledge</span><br>${esc(t.desc)}` +
      `<br><span class="muted">${t.req.length ? 'Needs ' + esc(names(t.req)) : 'Needs nothing'}${unlocks.length ? ' · Leads to ' + esc(names(unlocks)) : ''}</span>`;
  }

  function open() {
    if (!built) build();
    $('tree').classList.remove('hidden');
    paint();
    // bring what is being learned into view
    const r = snap && snap.research && pos[snap.research.id];
    if (r) $('treeScroll').scrollLeft = Math.max(0, r.x - $('treeScroll').clientWidth / 2);
  }
  const close = () => $('tree').classList.add('hidden');
  const isOpen = () => !$('tree').classList.contains('hidden');

  function update(s) {
    const changed = !snap || snap.known.length !== s.known.length || (snap.research && snap.research.id) !== (s.research && s.research.id);
    snap = s;
    if (isOpen()) {
      if (changed) paint();
      else if (s.research && nodes[s.research.id]) {
        const n = nodes[s.research.id];
        const pct = Math.min(1, s.research.progress / s.research.cost);
        n.querySelector('.tn-cost').textContent = `${fmt(s.research.progress)} / ${fmt(s.research.cost)} · ${Math.floor(pct * 100)}%`;
        n.querySelector('.tn-bar').style.width = pct * 100 + '%';
      }
    }
  }

  return { setTree, update, open, close };
})();
