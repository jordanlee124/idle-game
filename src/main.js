const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const game = require('./game');

const SAVE_EVERY_MS = 10_000;
const PUSH_EVERY_MS = 200;

let state;
let mainWin = null;
let widgetWin = null;
let tray = null;
let quitting = false;
let awaySummary = null; // { ms, earned } shown once after loading

const savePath = () => path.join(app.getPath('userData'), 'save.json');
const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');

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
  if (!raw) raw = readJson(savePath() + '.bak');
  state = game.restore(raw, now);
  const away = now - state.lastUpdate;
  const earned = game.advance(state, now);
  if (raw && away > 60_000 && earned > 0) awaySummary = { ms: away, earned };
}

function saveGame() {
  if (!state) return;
  game.advance(state);
  try {
    if (fs.existsSync(savePath())) fs.copyFileSync(savePath(), savePath() + '.bak');
    writeJsonAtomic(savePath(), state);
  } catch (e) {
    console.error('save failed', e);
  }
}

let settings = { widgetPos: null, widgetAlways: false };
function loadSettings() {
  settings = { ...settings, ...(readJson(settingsPath()) || {}) };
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
    width: Math.min(1060, area.width - 40),
    height: Math.min(900, area.height - 40),
    minWidth: 760,
    minHeight: 680,
    title: 'Idle Factory',
    icon: iconPath(),
    backgroundColor: '#14161a',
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
  const w = 260;
  const h = 84;
  const pos = posOnScreen(settings.widgetPos, w, h) ? settings.widgetPos : defaultWidgetPos(w, h);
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
    { label: 'Open Idle Factory', click: showMain },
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
  tray.setToolTip('Idle Factory');
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', showMain);
}

// ---------- game loop & IPC ----------
function push() {
  game.advance(state);
  const snap = game.snapshot(state);
  if (mainWin && mainWin.isVisible() && !mainWin.isMinimized()) mainWin.webContents.send('state', snap);
  if (widgetWin && widgetWin.isVisible()) widgetWin.webContents.send('state', snap);
  return snap;
}

function wireIpc() {
  ipcMain.handle('game:get', () => ({ snap: push(), away: awaySummary }));
  ipcMain.on('game:awaySeen', () => {
    awaySummary = null;
  });
  ipcMain.on('game:click', () => {
    game.click(state);
    push();
  });
  ipcMain.on('game:buy', (_e, id, qty) => {
    if (game.buyGenerator(state, id, qty)) push();
  });
  ipcMain.on('game:upgrade', (_e, id) => {
    if (game.buyUpgrade(state, id)) push();
  });
  ipcMain.on('game:buyAllUpgrades', () => {
    let bought = true;
    while (bought) {
      bought = false;
      for (const u of game.snapshot(state).upgrades) {
        if (game.buyUpgrade(state, u.id)) bought = true;
      }
    }
    push();
  });
  ipcMain.on('widget:open', showMain);
  ipcMain.on('main:minimize', () => mainWin && mainWin.minimize());
  ipcMain.handle('game:reset', async () => {
    const r = await dialog.showMessageBox(mainWin, {
      type: 'warning',
      buttons: ['Cancel', 'Wipe save'],
      defaultId: 0,
      cancelId: 0,
      message: 'Start over from zero?',
      detail: 'This deletes all progress. It cannot be undone.',
    });
    if (r.response !== 1) return false;
    state = game.newState();
    saveGame();
    push();
    return true;
  });
}

// ---------- app lifecycle ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showMain);
  app.setAppUserModelId('com.jordan.idlefactory');

  app.whenReady().then(() => {
    loadSettings();
    loadGame();
    wireIpc();
    createMainWindow();
    createWidget();
    createTray();
    if (settings.widgetAlways) showWidget();

    setInterval(push, PUSH_EVERY_MS);
    setInterval(saveGame, SAVE_EVERY_MS);
    setInterval(() => {
      if (!tray) return;
      const s = game.snapshot(state);
      tray.setToolTip(`Idle Factory: ${fmt(s.credits)} credits (+${fmt(s.rate)}/s)`);
    }, 2000);
  });

  app.on('before-quit', () => {
    quitting = true;
    saveGame();
  });
  app.on('window-all-closed', () => app.quit());
}

function fmt(n) {
  const units = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx', 'Sp', 'Oc', 'No', 'Dc'];
  if (n < 1000) return n < 10 ? n.toFixed(1) : Math.floor(n).toString();
  const i = Math.min(Math.floor(Math.log10(n) / 3), units.length - 1);
  return (n / Math.pow(1000, i)).toFixed(2) + units[i];
}
