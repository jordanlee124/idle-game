// Tech tree screen: one band per age, technologies laid out left to right by what they need.
// Navigation: age tabs, "now learning", whole-tree zoom, search, wheel and drag to pan, and click a
// technology to see only its path (everything it needs, all the way back, and what it leads to).
const TechTree = (() => {
  const NODE_W = 156, NODE_H = 42, COL_W = 190, ROW_H = 52, PAD = 20, HEAD = 30;
  const NEED_ICON = { food: 'food', home: 'build', health: 'health', mind: 'mind', craft: 'tools', spirit: 'bless' };
  let tree = null, snap = null, built = false;
  let pos = {}, nodes = {}, links = [], eraCols = [], byId = {}, unlocksOf = {};
  let width = 0, height = 0, scale = 1, fit = false;
  let selected = null, hoverId = null, matches = [], matchAt = 0;
  let full = null, viewClan = null; // the whole snapshot, and which tribe group the screen shows
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');

  function setTree(t) {
    tree = t;
    built = false;
    byId = Object.fromEntries(t.techs.map((x) => [x.id, x]));
    unlocksOf = {};
    for (const x of t.techs) for (const r of x.req) (unlocksOf[r] = unlocksOf[r] || []).push(x.id);
  }

  function layout() {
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
    eraCols = [];
    let col = 0, maxRows = 0;
    for (let e = 0; e < tree.eras.length; e++) {
      const list = tree.techs.filter((t) => t.era === e);
      const cols = Math.max(...list.map((t) => local[t.id])) + 1;
      eraCols.push({ e, from: col, cols, ids: list.map((t) => t.id) });
      for (let c = 0; c < cols; c++) {
        const inCol = list.filter((t) => local[t.id] === c);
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
    for (const ec of eraCols) ec.x = PAD - 10 + ec.from * COL_W;
    width = PAD * 2 + col * COL_W - (COL_W - NODE_W);
    height = HEAD + PAD * 2 + maxRows * ROW_H - (ROW_H - NODE_H);
  }

  function build() {
    if (!tree) return;
    layout();
    const inner = $('treeInner');
    inner.innerHTML = '';
    inner.style.width = width + 'px';
    inner.style.height = height + 'px';
    for (const ec of eraCols) {
      const band = document.createElement('div');
      band.className = 'era-band era-' + ec.e;
      band.style.left = ec.x + 'px';
      band.style.width = ec.cols * COL_W - (COL_W - NODE_W) + 20 + 'px';
      band.innerHTML = `<span>${esc(tree.eras[ec.e])}</span>`;
      inner.appendChild(band);
    }
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    svg.classList.add('tree-links');
    inner.appendChild(svg);
    links = [];
    for (const t of tree.techs) {
      for (const r of t.req) {
        const a = pos[r], b = pos[t.id];
        const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2;
        const mx = x2 - x1 > COL_W ? x2 - 30 : (x1 + x2) / 2; // long links bend near the end, so they read as "into this one"
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`);
        svg.appendChild(path);
        links.push({ from: r, to: t.id, el: path });
      }
    }
    nodes = {};
    for (const t of tree.techs) {
      const n = document.createElement('div');
      n.className = 'tnode';
      n.style.left = pos[t.id].x + 'px';
      n.style.top = pos[t.id].y + 'px';
      n.innerHTML = `<div class="tn-top"><span class="tn-name">${esc(t.name)}</span><span class="tn-others"></span><span class="tn-need"></span></div><div class="tn-cost"></div><i class="tn-bar"></i>`;
      if (NEED_ICON[t.need]) n.querySelector('.tn-need').appendChild(Ico.el(NEED_ICON[t.need]));
      n.addEventListener('mouseenter', () => {
        hoverId = t.id;
        paint();
        info(t.id);
      });
      n.addEventListener('mouseleave', () => {
        hoverId = null;
        paint();
        info(selected);
      });
      n.addEventListener('click', (e) => {
        e.stopPropagation();
        if (fit) {
          // in the whole-tree view a click zooms in on that technology
          fit = false;
          applyScale();
          select(t.id);
          reveal(t.id, false);
          return;
        }
        select(selected === t.id ? null : t.id);
      });
      inner.appendChild(n);
      nodes[t.id] = n;
    }
    // age tabs
    const tabs = $('eraTabs');
    tabs.innerHTML = '';
    for (const ec of eraCols) {
      const b = document.createElement('button');
      b.className = 'small era-tab';
      b.dataset.e = ec.e;
      b.innerHTML = `${esc(tree.eras[ec.e])} <span class="muted"></span>`;
      b.addEventListener('click', () => scrollToX(ec.x - 10, true));
      tabs.appendChild(b);
    }
    built = true;
    applyScale();
  }

  function status(t) {
    if (!snap) return 'locked';
    if (snap.known.includes(t.id)) return 'known';
    if (snap.research && snap.research.id === t.id) return 'now';
    return t.req.every((r) => snap.known.includes(r)) ? 'open' : 'locked';
  }

  // everything a technology needs, all the way back
  function ancestors(id, out = new Set()) {
    for (const r of byId[id].req)
      if (!out.has(r)) {
        out.add(r);
        ancestors(r, out);
      }
    return out;
  }

  function paint() {
    if (!built || !snap) return;
    const focus = hoverId || selected;
    const path = focus ? ancestors(focus) : null;
    const next = focus ? new Set(unlocksOf[focus] || []) : null;
    const found = matches.length ? new Set(matches) : null;
    for (const t of tree.techs) {
      const st = status(t);
      const n = nodes[t.id];
      let cls = 'tnode ' + st;
      if (focus) cls += t.id === focus ? ' focus' : path.has(t.id) ? ' onpath' : next.has(t.id) ? ' leadsto' : ' faded';
      else if (found) cls += found.has(t.id) ? ' found' : ' faded';
      if (t.id === selected) cls += ' pinned';
      n.className = cls;
      const cost = n.querySelector('.tn-cost');
      const bar = n.querySelector('.tn-bar');
      if (st === 'now') {
        const pct = Math.min(1, snap.research.progress / snap.research.cost);
        cost.textContent = `${fmt(snap.research.progress)} / ${fmt(t.cost)} · ${Math.floor(pct * 100)}%`;
        bar.style.width = pct * 100 + '%';
      } else {
        const ins = st === 'open' && snap.insight ? snap.insight[t.id] || 0 : 0;
        cost.textContent = st === 'known' ? 'Known' : ins >= 0.01 ? `${fmt(t.cost)} · ideas ${Math.floor(ins * 100)}%` : `${fmt(t.cost)} knowledge`;
        bar.style.width = ins * 100 + '%';
      }
      bar.classList.toggle('ideas', st === 'open');
      // other tribe groups that already know this
      const others = st === 'known' ? [] : full.tech.filter((c) => c.alive && c.clan !== snap.clan && c.known.includes(t.id));
      const o = n.querySelector('.tn-others');
      const key = others.map((c) => c.clan).join();
      if (o.dataset.key !== key) {
        o.dataset.key = key;
        o.innerHTML = '';
        for (const c of others) o.appendChild(dot(c.color));
        n.title = others.length ? 'Already known by the ' + others.map((c) => c.name).join(', the ') : '';
      }
    }
    // links: with something in focus, only its path; otherwise only those into what is known or within reach
    for (const l of links) {
      let cls;
      if (focus) {
        if ((l.to === focus || path.has(l.to)) && path.has(l.from)) cls = 'hl';
        else if (l.from === focus) cls = 'hl next';
        else cls = 'hidden';
      } else {
        const to = status(byId[l.to]);
        cls = to === 'locked' ? 'hidden' : to;
      }
      l.el.setAttribute('class', cls);
    }
    const many = full.tech.filter((c) => c.alive).length > 1;
    $('treeSummary').textContent = `${many ? `The ${snap.name}: ` : ''}${snap.known.length} of ${snap.techCount} known · ${snap.era} age · ${fmt(snap.knowledge)} knowledge gathered`;
    for (const b of $('eraTabs').children) {
      const ec = eraCols[+b.dataset.e];
      const k = ec.ids.filter((id) => snap.known.includes(id)).length;
      b.querySelector('span').textContent = `${k}/${ec.ids.length}`;
      b.classList.toggle('done', k === ec.ids.length);
    }
    markTab();
    $('treeNow').disabled = !snap.research;
    paintClans();
  }

  // ---------- tribe groups ----------
  // coloured dot; colours are set through the DOM because the page forbids inline style attributes
  function dot(color) {
    const i = document.createElement('i');
    i.style.background = color;
    return i;
  }
  function paintClans() {
    const live = full.tech.filter((c) => c.alive).sort((a, b) => b.pop - a.pop);
    const box = $('clanTabs');
    box.classList.toggle('hidden', live.length < 2);
    if (live.length < 2) return;
    const key = live.map((c) => c.clan).join();
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.innerHTML = '<span class="muted">Tribe group</span>';
      for (const c of live) {
        const b = document.createElement('button');
        b.className = 'small clan-tab';
        b.dataset.c = c.clan;
        b.innerHTML = `${esc(c.name)} <span class="muted"></span>`;
        b.prepend(dot(c.color));
        b.addEventListener('click', () => {
          viewClan = c.clan;
          update(full, true);
        });
        box.appendChild(b);
      }
    }
    for (const b of box.querySelectorAll('.clan-tab')) {
      const c = live.find((x) => x.clan === +b.dataset.c);
      b.classList.toggle('on', c.clan === snap.clan);
      b.querySelector('span').textContent = String(c.known.length);
      b.title = `The ${c.name}: ${c.pop} people, ${c.known.length} of ${full.techCount} technologies known${c.research ? `, learning ${c.research.name}` : ''}`;
    }
  }

  const HELP = 'Click a technology to show its whole path: everything it needs, all the way back, and what it leads to. Scroll or drag to move around; in the whole-tree view, click a technology to zoom in on it.';
  function info(id) {
    if (!id || !byId[id]) {
      $('treeInfo').innerHTML = `<span class="muted">${HELP}</span>`;
      return;
    }
    const t = byId[id];
    const link = (ids) => ids.map((r) => `<a href="#" data-go="${r}">${esc(byId[r].name)}</a>`).join(', ');
    const unlocks = unlocksOf[id] || [];
    const st = { known: 'Known', now: 'Being learned now', open: 'Within reach', locked: 'Needs more first' }[status(t)];
    const missing = [...ancestors(id)].filter((r) => snap && !snap.known.includes(r));
    $('treeInfo').innerHTML =
      `<b>${esc(t.name)}</b> <span class="muted">· ${esc(tree.eras[t.era])} · ${st} · ${fmt(t.cost)} knowledge${missing.length ? ` · ${missing.length} more discoveries needed first` : ''}</span><br>${esc(t.desc)}` +
      `<br><span class="muted">${t.req.length ? 'Needs ' + link(t.req) : 'Needs nothing'}${unlocks.length ? ' · Leads to ' + link(unlocks) : ''}</span>`;
  }

  function select(id) {
    selected = id;
    paint();
    info(id);
    if (id) reveal(id);
  }

  // ---------- moving around ----------
  function applyScale() {
    if (!built) return;
    const sc = $('treeScroll');
    scale = fit ? Math.min(1, (sc.clientWidth - 4) / width, (sc.clientHeight - 4) / height) : 1;
    $('treeInner').style.transform = `scale(${scale})`;
    $('treeSizer').style.width = width * scale + 'px';
    $('treeSizer').style.height = height * scale + 'px';
    $('treeFit').classList.toggle('on', fit);
    $('treeFit').querySelector('span').textContent = fit ? 'Close up' : 'Whole tree';
  }
  function scrollToX(x, smooth) {
    $('treeScroll').scrollTo({ left: Math.max(0, x * scale), behavior: smooth ? 'smooth' : 'auto' });
  }
  function reveal(id, smooth = true) {
    const p = pos[id], sc = $('treeScroll');
    if (!p) return;
    const x = p.x * scale, y = p.y * scale, w = NODE_W * scale, h = NODE_H * scale;
    if (x < sc.scrollLeft + 20 || x + w > sc.scrollLeft + sc.clientWidth - 20 || y < sc.scrollTop || y + h > sc.scrollTop + sc.clientHeight)
      sc.scrollTo({ left: Math.max(0, x - sc.clientWidth / 2 + w / 2), top: Math.max(0, y - sc.clientHeight / 2), behavior: smooth ? 'smooth' : 'auto' });
  }
  function markTab() {
    const sc = $('treeScroll');
    const mid = (sc.scrollLeft + sc.clientWidth / 3) / scale;
    let cur = 0;
    for (const ec of eraCols) if (ec.x <= mid) cur = ec.e;
    for (const b of $('eraTabs').children) b.classList.toggle('on', +b.dataset.e === cur);
  }

  function wire() {
    const sc = $('treeScroll');
    sc.addEventListener('scroll', markTab);
    // the wheel scrolls sideways, which is the way the tree runs
    sc.addEventListener('wheel', (e) => {
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      sc.scrollLeft += e.deltaY;
      e.preventDefault();
    }, { passive: false });
    // drag the background to pan
    let drag = null;
    sc.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('.tnode')) return;
      drag = { x: e.clientX, y: e.clientY, l: sc.scrollLeft, t: sc.scrollTop, moved: false };
      sc.classList.add('dragging');
    });
    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 4) drag.moved = true;
      sc.scrollLeft = drag.l - (e.clientX - drag.x);
      sc.scrollTop = drag.t - (e.clientY - drag.y);
    });
    window.addEventListener('mouseup', () => {
      if (drag && !drag.moved && selected) select(null); // a plain click on empty space clears the path
      drag = null;
      sc.classList.remove('dragging');
    });
    $('treeNow').addEventListener('click', () => snap && snap.research && select(snap.research.id));
    $('treeFit').addEventListener('click', () => {
      fit = !fit;
      applyScale();
      if (selected) reveal(selected, false);
      markTab();
    });
    $('treeInfo').addEventListener('click', (e) => {
      const a = e.target.closest('[data-go]');
      if (!a) return;
      e.preventDefault();
      select(a.dataset.go);
    });
    const search = $('treeSearch');
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      matches = q ? tree.techs.filter((t) => t.name.toLowerCase().includes(q)).map((t) => t.id) : [];
      matchAt = 0;
      selected = null;
      paint();
      if (matches.length) {
        reveal(matches[0]);
        info(matches[0]);
      } else info(null);
    });
    search.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && matches.length) {
        const id = matches[matchAt % matches.length];
        matchAt++;
        search.value = '';
        matches = [];
        select(id);
        search.blur();
      } else if (e.key === 'Escape') {
        search.value = '';
        matches = [];
        paint();
        info(selected);
        search.blur();
      }
    });
    window.addEventListener('resize', () => isOpen() && applyScale());
  }
  let wired = false;

  function open() {
    if (!wired) {
      wire();
      wired = true;
    }
    if (!built) build();
    $('tree').classList.remove('hidden');
    applyScale();
    paint();
    info(selected);
    if (snap && snap.research && !selected) reveal(snap.research.id, false);
  }
  const close = () => $('tree').classList.add('hidden');
  const isOpen = () => !$('tree').classList.contains('hidden');
  // Esc: first clear the path, then close
  function escape() {
    if (!isOpen()) return;
    if (selected) select(null);
    else close();
  }

  function update(s, force) {
    full = s;
    let v = s.tech.find((c) => c.clan === viewClan && c.alive);
    if (!v) v = s.tech.find((c) => c.clan === s.mainClan) || s.tech[0];
    const next = { ...s, ...v };
    const changed = force || !snap || snap.clan !== next.clan || snap.known.length !== next.known.length || (snap.research && snap.research.id) !== (next.research && next.research.id);
    snap = next;
    if (isOpen() && (changed || s.tick % 4 === 0)) paint();
  }

  return { setTree, update, open, close, escape };
})();
