const { app, powerMonitor, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const sim = require('./sim');
const { autoUpdater } = require('electron-updater');

const SAVE_EVERY_MS = 10_000;
const PUSH_EVERY_MS = 250;
const CATCHUP_CAP_MS = 4 * 3600 * 1000; // at most 4 hours of missed time is simulated
const CATCHUP_SLICE_MS = 150; // work this long, then show the world and let the app breathe
const CATCHUP_STRIDE = 16; // people act every 16th tick while catching up, and the slow world jobs run less often (see THIN in sim.js)
const CATCHUP_EXACT_MS = 15 * 60e3;

let state;
let mainWin = null;
let widgetWin = null;
let tray = null;
let quitting = false;
let awaySummary = null; // shown once after catching up
let catchup = null; // { done, total } while replaying missed time
let hadSave = false; // whether this launch found an existing world
let skipStart = false; // relaunched by an update: go straight back to the world
const pendingTiles = new Map(); // tile changes not yet sent to the main window

const savePath = () => path.join(app.getPath('userData'), 'save.json');
const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');

// A world seed from what the player typed: a number is used as is, words are hashed.
function seedOf(v) {
  if (v === undefined || v === null || v === '') return Math.floor(Math.random() * 1e6);
  const t = String(v).trim();
  if (/^\d{1,9}$/.test(t)) return Number(t);
  let h = 2166136261;
  for (const ch of t.toLowerCase()) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) % 1e6;
}

// ---------- persistence ----------
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

function loadGame() {
  const now = Date.now();
  let raw = readJson(savePath());
  state = sim.restore(raw, now) || sim.restore(readJson(savePath() + '.bak'), now);
  hadSave = !!state;
  if (!state) state = sim.newTribe(now);
  catchUp(now);
}

// Live out time that passed without the game running: the app was closed, or the computer slept.
function catchUp(now) {
  const missed = now - state.lastUpdate;
  let skipped = 0;
  if (missed > CATCHUP_CAP_MS) {
    skipped = missed - CATCHUP_CAP_MS;
    state.lastUpdate = now - CATCHUP_CAP_MS;
  }
  const total = Math.floor((now - state.lastUpdate) / sim.TICK_MS);
  if (total < 40) return;
  const before = { born: state.born, died: state.died, joined: state.joined || 0, logLen: state.log.length, tick: state.tick, pop: sim.ownPop(state) };
  const start = sim.awayStart(state); // what the summary of the time away compares against
  catchup = { done: 0, total, awayMs: missed, pop: sim.ownPop(state), born: 0, died: 0 };
  const target = now;
  // the missed time plays out as a time-lapse on the map: a slice of ticks, then a picture
  const slice = () => {
    const t0 = Date.now();
    let n = 0, k;
    do {
      // most of the missed time in long strides; the last quarter hour step by step
      sim.setStride(target - state.lastUpdate > CATCHUP_EXACT_MS ? CATCHUP_STRIDE : 1);
      k = sim.advance(state, target, 40);
      n += k;
    } while (k > 0 && Date.now() - t0 < CATCHUP_SLICE_MS);
    sim.setStride(1);
    catchup.done += n;
    const d = sim.takeDirty(state);
    if (d) for (const [i, t, r] of d) pendingTiles.set(i, [i, t, r]);
    catchup.pop = sim.ownPop(state);
    catchup.born = state.born - before.born;
    catchup.died = state.died - before.died;
    if (mainWin) mainWin.webContents.send('catchup', { ...catchup, leftMs: (catchup.total - catchup.done) * sim.TICK_MS });
    if (n > 0 && catchup.done < total) {
      // a picture every half second or so: enough for a time-lapse, without swamping the window
      if (Date.now() - (catchup.shown || 0) > 450) {
        catchup.shown = Date.now();
        push(true);
      }
      return setTimeout(slice, 15);
    }
    if (missed >= 120000) awaySummary = {
      ms: missed,
      skippedMs: skipped,
      joined: (state.joined || 0) - before.joined,
      ...sim.awaySummary(state, start),
    };
    catchup = null;
    if (mainWin) mainWin.webContents.send('catchup', null);
  };
  setImmediate(slice);
}

function saveGame() {
  if (!state || catchup) return;
  try {
    if (fs.existsSync(savePath())) fs.copyFileSync(savePath(), savePath() + '.bak');
    writeJsonAtomic(savePath(), sim.serialize(state));
  } catch (e) {
    console.error('save failed', e);
  }
}

let settings = { widgetPos: null, widgetAlways: false, speed: 1 };
const SPEEDS = [0, 1, 2, 5, 10, 20];
function loadSettings() {
  settings = { ...settings, ...(readJson(settingsPath()) || {}) };
  if (settings.resumeAfterUpdate) {
    skipStart = true;
    settings.resumeAfterUpdate = false;
    saveSettings();
  }
}
function saveSettings() {
  try {
    writeJsonAtomic(settingsPath(), settings);
  } catch {}
}

// ---------- windows ----------
function iconPath() {
  return path.join(__dirname, '..', 'build', 'icon.png');
}

function createMainWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  mainWin = new BrowserWindow({
    width: Math.min(1280, area.width - 40),
    height: Math.min(900, area.height - 40),
    minWidth: 900,
    minHeight: 600,
    title: 'Emberkin',
    icon: iconPath(),
    backgroundColor: '#15130f',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false,
    },
  });
  mainWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWin.once('ready-to-show', () => mainWin.show());

  // Minimising swaps the big window for the corner widget.
  mainWin.on('minimize', () => {
    showWidget();
  });
  mainWin.on('restore', () => {
    if (!settings.widgetAlways) hideWidget();
  });
  mainWin.on('show', () => {
    if (!settings.widgetAlways && !mainWin.isMinimized()) hideWidget();
  });
  mainWin.on('close', () => {
    quitting = true;
  });
  mainWin.on('closed', () => {
    mainWin = null;
    app.quit();
  });
}

function defaultWidgetPos(w, h) {
  const area = screen.getPrimaryDisplay().workArea;
  return { x: area.x + area.width - w - 16, y: area.y + area.height - h - 16 };
}

function posOnScreen(pos, w, h) {
  if (!pos) return false;
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return pos.x >= a.x - w / 2 && pos.y >= a.y && pos.x + w / 2 <= a.x + a.width && pos.y + h <= a.y + a.height + h / 2;
  });
}

function createWidget() {
  const w = 330;
  const h = 92;
  const pos = { ...(posOnScreen(settings.widgetPos, w, h) ? settings.widgetPos : defaultWidgetPos(w, h)) };
  // a place kept from when the widget was lower must not leave its foot below the screen
  const area = screen.getDisplayNearestPoint(pos).workArea;
  pos.y = Math.max(area.y, Math.min(pos.y, area.y + area.height - h));
  widgetWin = new BrowserWindow({
    width: w,
    height: h,
    x: pos.x,
    y: pos.y,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    backgroundColor: '#1c1f25',
    icon: iconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false,
    },
  });
  widgetWin.setAlwaysOnTop(true, 'screen-saver');
  widgetWin.setVisibleOnAllWorkspaces(true);
  widgetWin.loadFile(path.join(__dirname, 'renderer', 'widget.html'));
  widgetWin.on('moved', () => {
    const [x, y] = widgetWin.getPosition();
    settings.widgetPos = { x, y };
    saveSettings();
  });
  widgetWin.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      widgetWin.hide();
    }
  });
}

function showWidget() {
  if (!widgetWin) return;
  widgetWin.showInactive(); // don't steal focus from whatever you're working on
  widgetWin.setAlwaysOnTop(true, 'screen-saver');
}

function hideWidget() {
  if (widgetWin && widgetWin.isVisible()) widgetWin.hide();
}

function showMain() {
  if (!mainWin) return;
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
  if (!settings.widgetAlways) hideWidget();
}

// ---------- tray ----------
function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: 'Open Emberkin', click: showMain },
    {
      label: 'Always show corner widget',
      type: 'checkbox',
      checked: settings.widgetAlways,
      click: (item) => {
        settings.widgetAlways = item.checked;
        saveSettings();
        if (item.checked) showWidget();
        else if (mainWin && !mainWin.isMinimized()) hideWidget();
      },
    },
    {
      label: 'Reset widget position',
      click: () => {
        const [w, h] = widgetWin.getSize();
        const p = defaultWidgetPos(w, h);
        widgetWin.setPosition(p.x, p.y);
        settings.widgetPos = p;
        saveSettings();
      },
    },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]);
}

function createTray() {
  const img = nativeImage.createFromPath(iconPath()).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('Emberkin');
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', showMain);
}

// ---------- game loop & IPC ----------
// Game speed: the simulation runs `speed` ticks for every tick of real time while the app is open.
// Time missed while the app is closed is always caught up at normal speed.
let owedTicks = 0;
let lastReal = Date.now();
function tick() {
  const now = Date.now();
  const gap = now - lastReal;
  lastReal = now;
  if (catchup) return;
  if (gap > 15000 && now - state.lastUpdate > 15000) {
    // the computer slept (timers stop while it sleeps): live out the missed time like a closed app
    catchUp(now);
    return;
  }
  const real = Math.min(5000, Math.max(0, gap));
  owedTicks += (real * settings.speed) / sim.TICK_MS;
  const n = Math.min(Math.floor(owedTicks), 40 * Math.max(1, settings.speed));
  owedTicks = Math.min(owedTicks - n, 40);
  for (let k = 0; k < n; k++) sim.step(state);
  state.lastUpdate = now;
  const d = sim.takeDirty(state);
  if (d) for (const [i, t, r] of d) pendingTiles.set(i, [i, t, r]);
}

let sentWearV = -1; // which version of the worn tracks the window has
let sentErodeV = -1; // and of the worn-out land
let sentSeenV = -1; // and of the known world
function push(during) {
  if (catchup && !during) return null;
  const snap = sim.snapshot(state);
  snap.speed = settings.speed;
  const mainVisible = mainWin && mainWin.isVisible() && !mainWin.isMinimized();
  if (mainVisible) {
    snap.tileChanges = pendingTiles.size ? [...pendingTiles.values()] : null;
    pendingTiles.clear();
    if (state.wearV !== sentWearV && (!catchup || Date.now() - (catchup.wearAt || 0) > 3000)) {
      if (catchup) catchup.wearAt = Date.now();
      sentWearV = state.wearV;
      snap.wear = sim.wearView(state);
    }
    if (state.erodeV !== sentErodeV) {
      sentErodeV = state.erodeV;
      snap.erode = sim.erodeView(state);
    }
    if (state.seenV !== sentSeenV) {
      sentSeenV = state.seenV;
      snap.seen = sim.seenView(state);
    }
    mainWin.webContents.send('state', snap);
  }
  if (widgetWin && widgetWin.isVisible()) widgetWin.webContents.send('state', { ...snap, people: null, deer: null, herds: null, packs: null, tileChanges: null, wear: null, erode: null, seen: null });
  return snap;
}

function wireIpc() {
  ipcMain.handle('game:get', () => {
    pendingTiles.clear();
    return { snap: { ...sim.snapshot(state), speed: settings.speed }, world: sim.worldView(state), tree: sim.techTree(), away: awaySummary, catchup };
  });
  ipcMain.on('game:awaySeen', () => {
    awaySummary = null;
  });
  ipcMain.handle('game:upgrade', (_e, id) => {
    const ok = sim.buyUpgrade(state, id);
    push();
    return ok;
  });
  ipcMain.handle('game:gift', (_e, id, gift) => {
    const ok = sim.chooseGift(state, id, gift);
    push();
    return ok;
  });
  ipcMain.handle('game:newPair', () => {
    const ok = sim.newPair(state);
    push();
    return ok;
  });
  ipcMain.handle('game:economy', (_e, clan) => sim.economyView(state, clan));
  ipcMain.handle('game:history', () => sim.historyView(state));
  ipcMain.handle('game:culture', (_e, clan) => sim.cultureView(state, clan));
  ipcMain.handle('game:landMap', (_e, clan) => sim.landMap(state, clan));
  ipcMain.handle('game:person', (_e, id) => {
    const p = state.people.find((q) => q.id === id);
    return p ? sim.personView(state, p) : sim.graveView(state, id);
  });
  ipcMain.handle('game:pickLife', (_e, after) => sim.pickLife(state, after));
  ipcMain.on('widget:open', showMain);
  ipcMain.handle('update:get', () => ({ ...updateState, current: app.getVersion(), packaged: app.isPackaged }));
  ipcMain.handle('update:check', () => {
    if (app.isPackaged) manualCheck();
  });
  ipcMain.on('update:install', () => {
    if (updateState.status !== 'ready') return;
    saveGame();
    settings.resumeAfterUpdate = true;
    saveSettings();
    quitting = true;
    autoUpdater.quitAndInstall(true, true); // silent install, then relaunch
  });
  ipcMain.handle('game:speed', (_e, v) => {
    if (SPEEDS.includes(v)) {
      settings.speed = v;
      saveSettings();
    }
    return settings.speed;
  });
  ipcMain.on('main:minimize', () => mainWin && mainWin.minimize());
  // start screen
  ipcMain.handle('start:info', () => {
    const skip = skipStart;
    skipStart = false;
    return { hadSave, skip, version: app.getVersion() };
  });
  ipcMain.handle('start:preview', (_e, seed) => {
    const t = sim.newTribe(Date.now(), seedOf(seed));
    return { seed: t.seed, world: sim.worldView(t) };
  });
  ipcMain.handle('start:newWorld', (_e, seed) => {
    state = sim.newTribe(Date.now(), seedOf(seed));
    hadSave = true;
    awaySummary = null;
    pendingTiles.clear();
    saveGame();
    return { snap: { ...sim.snapshot(state), speed: settings.speed }, world: sim.worldView(state) };
  });
  ipcMain.on('start:quit', () => {
    quitting = true;
    app.quit();
  });
}

// ---------- auto-update from GitHub Releases ----------
let manualCheck = () => {};
let updateState = { status: 'idle', version: null }; // idle | checking | downloading | ready | error | current
function sendUpdate() {
  if (mainWin) mainWin.webContents.send('update', { ...updateState, current: app.getVersion() });
}
function setupUpdates() {
  if (!app.isPackaged) return; // only the installed app updates itself
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => { updateState = { status: 'checking' }; sendUpdate(); });
  autoUpdater.on('update-not-available', () => { updateState = { status: 'current' }; sendUpdate(); });
  autoUpdater.on('update-available', (i) => { updateState = { status: 'downloading', version: i.version, pct: 0 }; sendUpdate(); });
  autoUpdater.on('download-progress', (p) => { updateState = { ...updateState, pct: Math.round(p.percent) }; sendUpdate(); });
  autoUpdater.on('update-downloaded', (i) => {
    updateState = { status: 'ready', version: i.version };
    sendUpdate();
    if (tray) tray.displayBalloon && tray.displayBalloon({ title: 'Emberkin update ready', content: `Version ${i.version} installs when you restart.` });
  });
  // A failed check or download (no network, the computer slept mid-download, a release still uploading)
  // is retried soon instead of waiting for the next regular check.
  let retries = 0, retryTimer = null;
  autoUpdater.on('error', (e) => {
    updateState = { status: 'error', message: String((e && e.message) || e).slice(0, 200) };
    sendUpdate();
    clearTimeout(retryTimer);
    const wait = [1, 3, 10, 30][Math.min(retries++, 3)] * 60 * 1000;
    retryTimer = setTimeout(check, wait);
  });
  autoUpdater.on('update-not-available', () => { retries = 0; });
  autoUpdater.on('update-downloaded', () => { retries = 0; });
  let busy = false;
  const check = async () => {
    if (busy || updateState.status === 'ready' || updateState.status === 'downloading') return;
    busy = true;
    try {
      await autoUpdater.checkForUpdates();
    } catch {
      // reported through the 'error' event
    } finally {
      busy = false;
    }
  };
  manualCheck = () => {
    retries = 0;
    if (updateState.status === 'error' || updateState.status === 'current' || updateState.status === 'idle') check();
  };
  setTimeout(check, 10_000);
  setInterval(check, 15 * 60 * 1000);
  powerMonitor.on('resume', () => setTimeout(check, 20_000)); // network needs a moment after waking
}

// ---------- app lifecycle ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showMain);
  app.setAppUserModelId('com.jordan.emberkin');

  app.whenReady().then(() => {
    loadSettings();
    if (!SPEEDS.includes(settings.speed)) settings.speed = 1;
    lastReal = Date.now();
    loadGame();
    wireIpc();
    createMainWindow();
    createWidget();
    createTray();
    if (settings.widgetAlways) showWidget();
    setupUpdates();

    setInterval(() => {
      tick();
      push();
    }, PUSH_EVERY_MS);
    setInterval(saveGame, SAVE_EVERY_MS);
    powerMonitor.on('suspend', saveGame);
    setInterval(() => {
      if (!tray || catchup) return;
      tray.setToolTip(`Emberkin: ${sim.ownPop(state)} people, ${Math.floor(state.faith)} faith`);
    }, 2000);
  });

  app.on('before-quit', () => {
    quitting = true;
    saveGame();
  });
  app.on('window-all-closed', () => app.quit());
}
