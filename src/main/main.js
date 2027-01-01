// Electron main process: the window and everything that touches disk and network.
// The interface (src/renderer) talks to it only through window.mop (see preload.js).

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, clipboard, ipcMain, Menu, screen, shell } = require('electron');
const settings = require('./settings');
const manifest = require('./manifest');
const paths = require('./paths');
const stateFile = require('./state');
const game = require('./game');
const pack = require('./pack');
const world = require('./world');
const graphics = require('./graphics');
const covers = require('./covers');
const { inside } = require('./files');

// Before anything reads userData: it also moves the folder of the old MOP Launcher
app.setPath('userData', paths.defaultUserData());

const DEFAULT_WIDTH = 1120;
const DEFAULT_HEIGHT = 700;
const MIN_WIDTH = 960;
const MIN_HEIGHT = 600;
const BG_CANDIDATES = ['bg.webp', 'bg.png', 'bg.jpg', 'bg.jpeg'];

let win = null;
let maps = [];
let games = [];
let shownList = '';
const busy = new Set();      // maps being installed, reset, or uninstalled right now
const running = new Map();   // map id -> game process

const isComingSoon = map => manifest.isComingSoon(map);

function dirs() {
  return paths.layout(paths.gameRoot(app.getPath('userData')));
}

function send(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
}

function isInstalled(map) {
  if (!map || isComingSoon(map)) return false;
  const installed = stateFile.load(dirs().state).maps[map.id];
  return !!installed && installed.version === map.version
    && (installed.neoforge || null) === (map.neoforge || null) && (installed.forge || null) === (map.forge || null)
    && installed.pack === (map.pack?.sha1 || null)
    && installed.world === (map.world?.sha1 || null);
}

function hasWorldFolder(d, map) {
  if (!map || isComingSoon(map) || !map.world?.folder) return false;
  try {
    const target = inside(path.resolve(d.instances, map.id, 'saves'), map.world.folder);
    return fs.existsSync(path.join(target, 'level.dat'));
  } catch {
    return false;
  }
}

async function dirSize(dir) {
  let total = 0;
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += await dirSize(full);
    } else if (entry.isFile()) {
      try {
        const stat = await fs.promises.lstat(full);
        total += stat.size;
      } catch {
        // Ignore files removed concurrently
      }
    }
  }
  return total;
}

async function status(id) {
  const map = maps.find(m => m.id === id);
  if (!map) {
    return { installed: false, running: false, comingSoon: false, hasWorld: false, diskSize: 0 };
  }
  if (isComingSoon(map)) {
    return { installed: false, running: false, comingSoon: true, hasWorld: false, diskSize: 0 };
  }
  const d = dirs();
  const diskSize = await dirSize(inside(d.instances, map.id));
  return {
    installed: isInstalled(map),
    running: running.has(id),
    comingSoon: false,
    hasWorld: hasWorldFolder(d, map),
    diskSize,
  };
}

async function install(map) {
  const d = dirs();
  const report = p => send('progress', { id: map.id, ...p });
  await game.prepare(d, map, report);
  const previous = stateFile.load(d.state).maps[map.id]?.files;
  // World first: the datapack of the pack goes inside it
  await world.installWorld(d, map, report);
  const { files } = await pack.installPack(d, map, previous, report);
  const state = stateFile.load(d.state);
  state.maps[map.id] = {
    version: map.version,
    minecraft: map.minecraft,
    neoforge: map.neoforge || null,
    forge: map.forge || null,
    pack: map.pack?.sha1 || null,
    world: map.world?.sha1 || null,
    files,
  };
  stateFile.save(d.state, state);
  return { ok: true, message: 'Готово. Нажми "Играть".' };
}

// Opens the main menu of the map; its "Play -> Host a lobby" opens the world for friends
// and "Play -> Join" goes to a friend (or launches directly into server when passed).
async function play(map, server = '') {
  const d = dirs();
  const currentSettings = settings.load();
  const { versionId, java } = await game.prepare(d, map);
  world.allowOfflineFriends(d, map);
  graphics.apply(path.join(d.instances, map.id), currentSettings.graphics);
  const cleanServer = typeof server === 'string' ? server.trim() : '';
  const startedAt = Date.now();
  const proc = await game.start(d, {
    mapId: map.id,
    versionId,
    javaw: java.javaw,
    nick: currentSettings.nick,
    memoryMb: currentSettings.memoryMb,
    minecraft: map.minecraft,
    server: cleanServer || undefined,
  });
  running.set(map.id, proc);

  game.onHostAddress(proc, address => send('game', { id: map.id, running: true, address }));
  proc.on('exit', code => {
    running.delete(map.id);
    const crash = code !== 0 ? game.lastCrashReport(d, map.id, startedAt) : null;
    const logs = path.join(d.instances, map.id, 'logs');
    send('game', { id: map.id, running: false, code, crash, logs, outOfMemory: !!proc.outOfMemory });
  });
  send('game', { id: map.id, running: true, host: !cleanServer, ...(cleanServer ? { server: cleanServer } : {}) });
  return {
    ok: true,
    message: cleanServer
      ? 'Подключаюсь к серверу. Первый запуск с модами может идти пару минут.'
      : 'Игра запускается. Первый запуск с модами может идти пару минут.',
  };
}

function isBoundsVisible(bounds) {
  if (!Number.isFinite(bounds?.x) || !Number.isFinite(bounds?.y)) return false;
  return screen.getAllDisplays().some(({ workArea }) => {
    const ix = Math.max(0, Math.min(bounds.x + bounds.width, workArea.x + workArea.width) - Math.max(bounds.x, workArea.x));
    const iy = Math.max(0, Math.min(bounds.y + bounds.height, workArea.y + workArea.height) - Math.max(bounds.y, workArea.y));
    return ix >= 120 && iy >= 60;
  });
}

function createWindow() {
  const savedBounds = settings.load().windowBounds;
  const width = savedBounds ? Math.max(MIN_WIDTH, savedBounds.width) : DEFAULT_WIDTH;
  const height = savedBounds ? Math.max(MIN_HEIGHT, savedBounds.height) : DEFAULT_HEIGHT;
  const position = savedBounds && isBoundsVisible({ ...savedBounds, width, height })
    ? { x: savedBounds.x, y: savedBounds.y }
    : {};

  win = new BrowserWindow({
    width,
    height,
    ...position,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    frame: false,
    backgroundColor: '#16161a',
    title: 'MG Launcher',
    // The installed launcher takes its icon from the .exe
    ...(app.isPackaged ? {} : { icon: path.join(__dirname, '..', '..', 'build', 'icon.png') }),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  let boundsTimer = null;
  const saveWindowBounds = () => {
    if (!win || win.isDestroyed()) return;
    const maximized = win.isMaximized();
    const normal = win.getNormalBounds();
    settings.setWindowBounds({
      x: normal.x,
      y: normal.y,
      width: normal.width,
      height: normal.height,
      maximized,
    });
  };
  const scheduleBoundsSave = () => {
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(saveWindowBounds, 250);
  };

  win.on('resize', scheduleBoundsSave);
  win.on('move', scheduleBoundsSave);
  win.on('maximize', () => {
    clearTimeout(boundsTimer);
    saveWindowBounds();
    send('window:maximized', true);
  });
  win.on('unmaximize', () => {
    clearTimeout(boundsTimer);
    saveWindowBounds();
    send('window:maximized', false);
  });
  win.on('close', () => {
    clearTimeout(boundsTimer);
    saveWindowBounds();
  });

  if (savedBounds?.maximized) win.maximize();
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

ipcMain.handle('win:minimize', () => {
  if (win && !win.isDestroyed()) win.minimize();
});
ipcMain.handle('win:maximize', () => {
  if (!win || win.isDestroyed()) return false;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
  return win.isMaximized();
});
ipcMain.handle('win:close', () => {
  if (win && !win.isDestroyed()) win.close();
});
ipcMain.handle('win:isMaximized', () => (win && !win.isDestroyed() ? win.isMaximized() : false));

ipcMain.handle('settings:get', () => settings.load());
ipcMain.handle('settings:setNick', (_e, nick) => settings.setNick(nick));
ipcMain.handle('settings:setMusic', (_e, on) => settings.setMusic(on));
ipcMain.handle('settings:setMusicVolume', (_e, volume) => settings.setMusicVolume(volume));
ipcMain.handle('settings:setGraphics', (_e, level) => settings.setGraphics(level));
ipcMain.handle('settings:setMemory', (_e, mb) => settings.setMemory(mb));
ipcMain.handle('settings:setLastServer', (_e, addr) => settings.setLastServer(addr));

ipcMain.handle('system:info', () => ({
  totalRamMb: settings.totalRamMb(),
  recommendedRamMb: settings.recommendedMemoryMb(),
  version: app.getVersion(),
  gameRoot: dirs().root,
  userData: app.getPath('userData'),
}));

// The page cannot fetch its own file:// assets, so the track goes over IPC.
// Replace src/renderer/assets/music.ogg to change it; without the file the launcher is silent.
ipcMain.handle('music:get', () => {
  try {
    return fs.readFileSync(path.join(__dirname, '..', 'renderer', 'assets', 'music.ogg'));
  } catch {
    return null;
  }
});

// Picks the newest bg.* image in renderer/assets (tie-broken by format priority) with cache-busting query
ipcMain.handle('assets:background', () => {
  const dir = path.join(__dirname, '..', 'renderer', 'assets');
  const found = [];
  for (let priority = 0; priority < BG_CANDIDATES.length; priority++) {
    const file = path.join(dir, BG_CANDIDATES[priority]);
    try {
      const stat = fs.statSync(file);
      if (stat.isFile()) found.push({ file, mtimeMs: stat.mtimeMs, priority });
    } catch {
      // Candidate absent
    }
  }
  if (found.length === 0) return null;
  found.sort((a, b) => b.mtimeMs - a.mtimeMs || a.priority - b.priority);
  const best = found[0];
  return `${pathToFileURL(best.file).href}?t=${Math.floor(best.mtimeMs)}`;
});

// What the interface gets: the list with covers from the local cache where possible
function withCovers(res) {
  const cacheDir = path.join(app.getPath('userData'), 'covers');
  const local = item => ({ ...item, cover: covers.localCover(item, cacheDir, manifest.bundledDir()) });
  return { ...res, maps: res.maps.map(local), games: res.games.map(local) };
}

function useList(res) {
  maps = res.maps;
  games = res.games;
  shownList = JSON.stringify([res.maps, res.games]);
  return withCovers(res);
}

// The local list goes to the window at once; the fresh one replaces it when it arrives and differs
async function refreshMaps() {
  try {
    const res = await manifest.loadRemote();
    if (JSON.stringify([res.maps, res.games]) !== shownList) send('maps', useList(res));
  } catch {
    send('maps', { ...withCovers({ maps, games }), offline: true });
  }
}

ipcMain.handle('maps:list', async () => {
  const local = manifest.loadLocal();
  if (local) {
    refreshMaps();
    return useList(local);
  }
  return useList(await manifest.load());
});

ipcMain.handle('maps:refresh', async () => {
  try {
    const res = await manifest.loadRemote();
    const payload = useList(res);
    send('maps', payload);
    return { ok: true, ...payload, offline: false };
  } catch (err) {
    const payload = { ...withCovers({ maps, games }), offline: true };
    send('maps', payload);
    return { ok: false, ...payload, error: err.message };
  }
});

ipcMain.handle('map:status', (_e, id) => status(id));

// Graphics levels of an installed map and the one chosen; null before the install
ipcMain.handle('map:graphics', (_e, id) => {
  const info = graphics.levels(path.join(dirs().instances, id));
  if (!info) return null;
  const chosen = settings.load().graphics;
  return { ...info, chosen: info.levels.some(l => l.id === chosen) ? chosen : info.default };
});

// One map at a time: no second install or launch while the first one runs
async function guarded(id, action) {
  const map = maps.find(m => m.id === id);
  if (!map) return { ok: false, error: true, message: 'Игра не найдена в списке' };
  if (isComingSoon(map)) return { ok: false, message: 'Карта скоро выйдет' };
  if (busy.has(id) || running.has(id)) return { ok: false, message: 'Уже идёт' };

  busy.add(id);
  try {
    return await action(map);
  } catch (err) {
    console.error(game.errorDetails(err));
    return { ok: false, error: true, message: game.describeError(err) };
  } finally {
    busy.delete(id);
  }
}

// One button: installs if needed, otherwise starts the game
ipcMain.handle('map:play', (_e, id) => guarded(id, map => (isInstalled(map) ? play(map) : install(map))));

ipcMain.handle('map:join', (_e, id, server) => guarded(id, async map => {
  if (!isInstalled(map)) return { ok: false, error: true, message: 'Сначала установи карту' };
  const addr = typeof server === 'string' ? server.trim() : '';
  if (!addr) return { ok: false, error: true, message: 'Введи адрес сервера' };
  if (addr.length > 128 || /\s/.test(addr)) return { ok: false, error: true, message: 'Некорректный адрес сервера' };
  settings.setLastServer(addr);
  return play(map, addr);
}));

ipcMain.handle('map:openFolder', async (_e, id) => {
  const d = dirs();
  const map = maps.find(m => m.id === id);
  let target = d.instances;
  if (map && !isComingSoon(map)) {
    target = inside(d.instances, map.id);
  } else if (typeof id === 'string' && /^[a-z0-9_-]+$/i.test(id)) {
    const candidate = inside(d.instances, id);
    if (fs.existsSync(candidate)) target = candidate;
  }
  fs.mkdirSync(target, { recursive: true });
  const errMsg = await shell.openPath(target);
  return errMsg ? { ok: false, message: errMsg } : { ok: true, path: target };
});

ipcMain.handle('map:resetWorld', (_e, id) => guarded(id, async map => {
  if (!map.world?.folder) return { ok: false, message: 'У этой карты нет отдельного мира' };
  const d = dirs();
  const saves = path.resolve(d.instances, map.id, 'saves');
  const target = inside(saves, map.world.folder);
  await fs.promises.rm(target, { recursive: true, force: true });
  if (isInstalled(map)) {
    const report = p => send('progress', { id: map.id, ...p });
    await world.installWorld(d, map, report);
    const state = stateFile.load(d.state);
    const previous = state.maps[map.id]?.files;
    const { files } = await pack.installPack(d, map, previous, report);
    if (state.maps[map.id]) {
      state.maps[map.id].files = files;
      stateFile.save(d.state, state);
    }
  }
  return { ok: true, message: 'Мир сброшен' };
}));

ipcMain.handle('map:uninstall', async (_e, id) => {
  if (typeof id !== 'string' || !/^[a-z0-9_-]+$/i.test(id)) {
    return { ok: false, error: true, message: 'Некорректный идентификатор карты' };
  }
  if (busy.has(id) || running.has(id)) {
    return { ok: false, message: 'Карта сейчас используется' };
  }
  busy.add(id);
  try {
    const d = dirs();
    const target = inside(d.instances, id);
    await fs.promises.rm(target, { recursive: true, force: true });
    const state = stateFile.load(d.state);
    if (state.maps && Object.hasOwn(state.maps, id)) {
      delete state.maps[id];
      stateFile.save(d.state, state);
    }
    return { ok: true, message: 'Карта удалена с диска' };
  } catch (err) {
    return { ok: false, error: true, message: game.describeError(err) };
  } finally {
    busy.delete(id);
  }
});

ipcMain.handle('map:diskSize', async (_e, id) => {
  if (typeof id !== 'string' || !/^[a-z0-9_-]+$/i.test(id)) return 0;
  try {
    return await dirSize(inside(dirs().instances, id));
  } catch {
    return 0;
  }
});

ipcMain.handle('clipboard:write', (_e, text) => clipboard.writeText(String(text)));
ipcMain.handle('folder:open', (_e, target) => shell.openPath(target));

Menu.setApplicationMenu(null);
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
