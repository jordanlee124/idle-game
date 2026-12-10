// Start screen: shown when the app opens (not after an update restart). Continue, New world, Quit.
const Start = (() => {
  const $ = (id) => document.getElementById(id);
  const TILE = ['#4f6b35', '#2f4a2a', '#2d5b7a', '#7a5a3a', '#a08a45', '#b9a578']; // grass tree water bush field sand
  let opts = {}, snap = null, catching = false, seed = '', previewTimer = null, raf = null;

  // ---------- drifting embers behind the title ----------
  const sparks = [];
  function sky() {
    const c = $('startSky');
    const w = (c.width = c.clientWidth), h = (c.height = c.clientHeight);
    const g = c.getContext('2d');
    const loop = () => {
      if (!visible()) return;
      g.clearRect(0, 0, w, h);
      if (sparks.length < 90 && Math.random() < 0.5) sparks.push({ x: w * (0.15 + Math.random() * 0.3), y: h + 10, vx: (Math.random() - 0.5) * 0.4, vy: -0.4 - Math.random() * 0.9, life: 0, max: 300 + Math.random() * 300, r: 0.8 + Math.random() * 1.8 });
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i];
        p.x += p.vx + Math.sin((p.life + i * 13) / 40) * 0.3;
        p.y += p.vy;
        p.life++;
        const a = Math.max(0, 1 - p.life / p.max);
        if (a <= 0 || p.y < -10) {
          sparks.splice(i, 1);
          continue;
        }
        g.fillStyle = `rgba(255,${140 + Math.floor(80 * a)},60,${a * 0.9})`;
        g.beginPath();
        g.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        g.fill();
      }
      raf = requestAnimationFrame(loop);
    };
    cancelAnimationFrame(raf);
    loop();
  }

  // ---------- world summary ----------
  function ago(ms) {
    const h = ms / 3600e3;
    if (h < 1) return `${Math.max(1, Math.round(h * 60))} minutes ago`;
    if (h < 48) return `${Math.round(h)} hours ago`;
    return `${Math.round(h / 24)} days ago`;
  }
  function summary() {
    const box = $('stSummary');
    if (!snap) {
      box.textContent = '…';
      return;
    }
    const groups = snap.clans.filter((c) => c.settlements > 0).length;
    const towns = snap.settlements.filter((t) => t.pop).length;
    const rows = [
      ['People', snap.extinct ? 'none left' : `${snap.pop} (${snap.children} children)`],
      ['Settlements', `${towns}${groups > 1 ? ` in ${groups} tribe groups` : ''}`],
      ['Age', `${snap.era} · ${snap.known.length} of ${snap.techCount} discoveries`],
      ['Learning', snap.research ? snap.research.name : '—'],
      ['Time', `Day ${snap.day}, year ${snap.year} · begun ${ago(Date.now() - snap.startedAt)}`],
      ['Faith', `${Math.floor(snap.faith)}`],
    ];
    box.innerHTML = '';
    for (const [k, v] of rows) {
      const d = document.createElement('div');
      const a = document.createElement('span');
      const b = document.createElement('b');
      a.textContent = k;
      b.textContent = v;
      d.append(a, b);
      box.appendChild(d);
    }
  }

  // ---------- new world ----------
  function drawPreview(world) {
    const c = $('stPreview');
    const g = c.getContext('2d');
    const img = g.createImageData(world.W, world.H);
    for (let i = 0; i < world.tiles.length; i++) {
      const hex = TILE[world.tiles[i]] || TILE[0];
      img.data[i * 4] = parseInt(hex.slice(1, 3), 16);
      img.data[i * 4 + 1] = parseInt(hex.slice(3, 5), 16);
      img.data[i * 4 + 2] = parseInt(hex.slice(5, 7), 16);
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    // where the first pair arrives
    g.strokeStyle = '#ffcf7a';
    g.lineWidth = 1.5;
    g.beginPath();
    const st = world.start || { x: world.W / 2, y: world.H / 2 };
    g.arc(st.x, st.y, 5, 0, Math.PI * 2);
    g.stroke();
  }
  async function preview(s) {
    const r = await window.tribe.start.preview(s);
    seed = String(r.seed);
    if (!$('stSeed').value.trim()) $('stSeed').placeholder = `${r.seed}  (or type any word)`;
    drawPreview(r.world);
  }
  function reroll() {
    $('stSeed').value = '';
    preview('');
  }

  // ---------- screens ----------
  function mode(m) {
    $('stWorld').classList.toggle('hidden', m !== 'main');
    $('stNewPanel').classList.toggle('hidden', m !== 'new');
    $('stContinue').classList.toggle('on', m === 'main');
    $('stNew').classList.toggle('on', m === 'new');
    $('stWarn').classList.toggle('hidden', !opts.hadSave);
    $('stBack').classList.toggle('hidden', !opts.hadSave);
    if (m === 'new') {
      if (!seed) reroll();
      setTimeout(() => $('stSeed').focus(), 50);
    } else setTimeout(() => $('stContinue').focus(), 50);
  }
  function show(o) {
    opts = o;
    $('start').classList.remove('hidden');
    $('stVersion').textContent = o.version ? `v${o.version}` : '';
    $('stContinue').classList.toggle('hidden', !o.hadSave);
    $('stQuit').classList.toggle('hidden', !!o.fromGame);
    $('stContinue').textContent = 'Continue';
    sky();
    summary();
    mode(o.hadSave && o.mode !== 'new' ? 'main' : 'new');
  }
  function hide() {
    $('start').classList.add('hidden');
    cancelAnimationFrame(raf);
    if (typeof afterStart === 'function') afterStart();
    if (typeof pendingAway !== 'undefined' && pendingAway) {
      const a = pendingAway;
      pendingAway = null;
      showAway(a);
    }
  }
  const visible = () => !$('start').classList.contains('hidden');

  async function begin() {
    const typed = $('stSeed').value.trim();
    $('stBegin').disabled = true;
    const r = await window.tribe.start.newWorld(typed || seed);
    $('stBegin').disabled = false;
    seed = '';
    $('stSeed').value = '';
    pendingAway = null;
    $('away').classList.add('hidden');
    newWorldLoaded(r);
    hide();
  }

  $('stContinue').addEventListener('click', () => {
    if (!$('stWorld').classList.contains('hidden')) {
      hide(); // while catching up, the map plays the time away as a time-lapse
    } else mode('main');
  });
  $('stNew').addEventListener('click', () => mode('new'));
  $('stBack').addEventListener('click', () => (opts.fromGame ? hide() : mode('main')));
  $('stQuit').addEventListener('click', () => window.tribe.start.quit());
  $('stReroll').addEventListener('click', reroll);
  $('stBegin').addEventListener('click', begin);
  $('stSeed').addEventListener('input', () => {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => preview($('stSeed').value.trim()), 250);
  });
  document.addEventListener('keydown', (e) => {
    if (!visible()) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!$('stNewPanel').classList.contains('hidden')) begin();
      else if (opts.hadSave) hide();
    } else if (e.key === 'Escape' && !$('stNewPanel').classList.contains('hidden') && opts.hadSave) {
      e.stopPropagation();
      opts.fromGame ? hide() : mode('main');
    }
  }, true);

  window.tribe.onState((s) => {
    snap = s;
    if (visible() && (s.tick % 8 === 0 || catching)) summary();
  });
  window.tribe.onCatchup((c) => {
    catching = !!c;
    $('stCatch').classList.toggle('hidden', !c);
    if (c) $('stCatchBar').style.width = (c.done / c.total) * 100 + '%';
  });
  window.tribe.get().then((r) => {
    if (r.snap) {
      snap = r.snap;
      summary();
    }
    if (r.catchup) {
      catching = true;
      $('stCatch').classList.remove('hidden');
    }
  });

  return { show, hide, visible };
})();
