// Start screen: shown when the app opens (not after an update restart). Continue, New world, Quit.
const Start = (() => {
  const $ = (id) => document.getElementById(id);
  const TILE = ['#4f6b35', '#2f4a2a', '#2d5b7a', '#7a5a3a', '#a08a45', '#b9a578']; // grass tree water bush field sand
  let opts = {}, snap = null, catching = false, seed = '', previewTimer = null, raf = null;

  // ---------- the land at night behind the menu: two people by a fire, and its embers ----------
  const sparks = [];
  let land = null;
  const FIRE = 0.41; // how far across the fire burns, between the menu and the panel
  function ridge(g, w, h, base, high, seed, color, trees) {
    const y = (x) => base * h - high * h * (0.5 + 0.28 * Math.sin((x / w) * 5.1 + seed) + 0.16 * Math.sin((x / w) * 11.7 + seed * 2.3) + 0.06 * Math.sin((x / w) * 31 + seed * 5));
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += 4) g.lineTo(x, y(x));
    g.lineTo(w, y(w));
    g.lineTo(w, h);
    g.fill();
    if (trees) for (let x = 0, i = 0; x < w; i++) {
      // firs of many sizes, in clumps
      const r = Math.abs(Math.sin(i * 12.9898 + seed) * 43758.5453) % 1, tall = h * trees * (0.5 + r);
      x += h * trees * (0.22 + (Math.sin(i * 0.37 + seed) > 0.1 ? 0.12 : 0.9) * r);
      if (Math.abs(x - w * FIRE) < h * 0.17 && base > 0.85) continue; // the clearing
      g.beginPath();
      for (let k = 0; k < 3; k++) {
        const top = y(x) - tall * (1 - k * 0.24), wide = tall * (0.13 + k * 0.055);
        g.moveTo(x, top);
        g.lineTo(x + wide, top + tall * 0.42);
        g.lineTo(x - wide, top + tall * 0.42);
      }
      g.rect(x - tall * 0.02, y(x) - tall * 0.12, tall * 0.04, tall * 0.2);
      g.fill();
    }
    return y;
  }
  function sitter(g, x, y, s, side) {
    // someone sitting on the ground with their knees drawn up, facing the fire
    g.save();
    g.translate(x, y);
    g.scale(s * side, s);
    g.beginPath();
    g.arc(0.02, -0.86, 0.15, 0, Math.PI * 2);
    g.moveTo(-0.24, 0);
    g.bezierCurveTo(-0.32, -0.4, -0.2, -0.7, 0.02, -0.72);
    g.bezierCurveTo(0.16, -0.68, 0.18, -0.5, 0.2, -0.4);
    g.lineTo(0.42, -0.42);
    g.lineTo(0.52, -0.04);
    g.lineTo(0.62, 0);
    g.closePath();
    g.fill();
    g.restore();
  }
  function paintLand(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d'), sky = g.createLinearGradient(0, 0, 0, h * 0.8);
    sky.addColorStop(0, '#0b0d16');
    sky.addColorStop(0.6, '#1d1a26');
    sky.addColorStop(1, '#4a2c22');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 220; i++) {
      const r = (k) => Math.abs(Math.sin(i * 78.233 + k * 37.719) * 43758.5453) % 1;
      g.fillStyle = `rgba(255,240,215,${0.15 + r(3) * 0.6 * (1 - r(2) * 0.7)})`;
      g.fillRect(r(1) * w, r(2) * h * 0.6, r(4) > 0.9 ? 2 : 1.2, r(4) > 0.9 ? 2 : 1.2);
    }
    ridge(g, w, h, 0.8, 0.2, 1.2, '#241d26');
    ridge(g, w, h, 0.86, 0.13, 3.4, '#1a161b', 0.045);
    const near = ridge(g, w, h, 0.95, 0.08, 5.2, '#100d0c', 0.13), x = w * FIRE, y = near(x) + h * 0.012, s = h * 0.075;
    const glow = g.createRadialGradient(x, y, 0, x, y, h * 0.34);
    glow.addColorStop(0, 'rgba(255,150,50,0.55)');
    glow.addColorStop(0.3, 'rgba(230,110,35,0.2)');
    glow.addColorStop(1, 'rgba(200,90,30,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#0c0908';
    sitter(g, x - s * 1.25, near(x - s * 1.25) + s * 0.16, s, 1);
    sitter(g, x + s * 1.35, near(x + s * 1.35) + s * 0.16, s * 0.94, -1);
    return { c, x, y, s };
  }
  function flame(g, x, y, s, t) {
    for (const [wide, high, col] of [[0.3, 0.75, '#c8501c'], [0.21, 0.54, '#f08a2a'], [0.11, 0.3, '#ffdf90']]) {
      const lean = Math.sin(t / 190 + wide * 9) * 0.07 * s, up = s * high * (0.92 + 0.12 * Math.sin(t / 130 + high * 7));
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(x - wide * s, y);
      g.bezierCurveTo(x - wide * s * 1.2, y - up * 0.5, x + lean - wide * s * 0.2, y - up * 0.6, x + lean, y - up);
      g.bezierCurveTo(x + lean + wide * s * 0.3, y - up * 0.55, x + wide * s * 1.2, y - up * 0.45, x + wide * s, y);
      g.fill();
    }
    g.strokeStyle = '#1c110b';
    g.lineWidth = s * 0.09;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x - s * 0.36, y + s * 0.03);
    g.lineTo(x + s * 0.3, y - s * 0.05);
    g.moveTo(x + s * 0.36, y + s * 0.03);
    g.lineTo(x - s * 0.3, y - s * 0.05);
    g.stroke();
  }
  function sky() {
    const c = $('startSky');
    const g = c.getContext('2d');
    let w = 0, h = 0;
    const loop = (t) => {
      if (!visible()) return;
      const r = window.devicePixelRatio || 1;
      if (w !== c.clientWidth || h !== c.clientHeight || !land) {
        w = c.clientWidth;
        h = c.clientHeight;
        c.width = Math.round(w * r);
        c.height = Math.round(h * r);
        land = paintLand(c.width, c.height);
      }
      const x = land.x / r, y = land.y / r, s = land.s / r;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(land.c, 0, 0);
      g.setTransform(r, 0, 0, r, 0, 0);
      flame(g, x, y, s, t || 0);
      if (sparks.length < 50 && Math.random() < 0.18) sparks.push({ x: x + (Math.random() - 0.5) * s * 0.4, y: y - s * 0.4, vx: (Math.random() - 0.5) * 0.35, vy: -0.35 - Math.random() * 0.8, life: 0, max: 240 + Math.random() * 260, r: 0.7 + Math.random() * 1.2 });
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
    sparks.length = 0;
    loop(performance.now());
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
      ['People', snap.extinct ? 'none left' : `${snap.pop.toLocaleString()} (${snap.children.toLocaleString()} children)`],
      ['Settlements', `${towns}${groups > 1 ? ` in ${groups} tribe groups` : ''}`],
      ['Age', `${snap.era} · ${snap.known.length} of ${snap.techCount} discoveries`],
      ['Learning', snap.research ? snap.research.name : '—'],
      ['Time', `Day ${snap.day}, year ${snap.year} · begun ${ago(Date.now() - snap.startedAt)}`],
      ['Faith', Math.floor(snap.faith).toLocaleString()],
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
    land = null; // a full window's picture: no need to keep it while playing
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
