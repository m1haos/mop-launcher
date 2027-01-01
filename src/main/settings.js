// Player settings in %APPDATA%\MG Launcher\settings.json

const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');
const paths = require('./paths');

const app = electron && typeof electron === 'object' ? electron.app : null;

// Minecraft accepts 3-16 characters: latin letters, digits, underscore
const NICK_RE = /^[A-Za-z0-9_]{3,16}$/;
const MIN_MEMORY_MB = 2048;

function totalRamMb() {
  return Math.round(os.totalmem() / (1024 * 1024));
}

function maxMemoryMb(totalMb = totalRamMb()) {
  return Math.max(MIN_MEMORY_MB, totalMb - 2048);
}

// Account for minor hardware-reserved memory on Windows when matching 8/16 GB tiers
function recommendedMemoryMb(totalMb = totalRamMb()) {
  if (totalMb >= 15872) return 6144;
  if (totalMb >= 7680) return 4096;
  return 3072;
}

function clampMemoryMb(mb, totalMb = totalRamMb()) {
  return Math.round(Math.min(maxMemoryMb(totalMb), Math.max(MIN_MEMORY_MB, mb)));
}

function defaults() {
  return {
    nick: '',
    music: true,
    musicVolume: 75,
    graphics: '',
    memoryMb: recommendedMemoryMb(),
    lastServer: '',
    windowBounds: null,
  };
}

function file() {
  const userData = process.env.MOP_USER_DATA || (app?.getPath ? app.getPath('userData') : paths.defaultUserData());
  return path.join(userData, 'settings.json');
}

function normalizeBounds(bounds) {
  if (!bounds || typeof bounds !== 'object') return null;
  const width = Number(bounds.width);
  const height = Number(bounds.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 400 || height < 300) return null;
  const out = {
    width: Math.round(width),
    height: Math.round(height),
    maximized: Boolean(bounds.maximized),
  };
  if (Number.isFinite(bounds.x) && Number.isFinite(bounds.y)) {
    out.x = Math.round(bounds.x);
    out.y = Math.round(bounds.y);
  }
  return out;
}

function load() {
  const base = defaults();
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8'));
    const merged = { ...base, ...raw };
    merged.memoryMb = Number.isFinite(merged.memoryMb) ? clampMemoryMb(merged.memoryMb) : base.memoryMb;
    merged.lastServer = typeof merged.lastServer === 'string' ? merged.lastServer.slice(0, 128) : '';
    merged.windowBounds = normalizeBounds(merged.windowBounds);
    return merged;
  } catch {
    return base;
  }
}

function save(settings) {
  const target = file();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // Write to a temp file first so a crash never leaves half a settings.json
  const tmp = target + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8');
  fs.renameSync(tmp, target);
}

function checkNick(nick) {
  if (typeof nick !== 'string' || nick.length === 0) return 'Введи ник';
  if (nick.length < 3) return 'Минимум 3 символа';
  if (nick.length > 16) return 'Максимум 16 символов';
  if (!NICK_RE.test(nick)) return 'Только латиница, цифры и _';
  return null;
}

function setNick(nick) {
  const error = checkNick(nick);
  if (error) return { ok: false, error };
  const settings = load();
  settings.nick = nick;
  save(settings);
  return { ok: true, settings };
}

function setMusic(on) {
  const settings = load();
  settings.music = !!on;
  save(settings);
  return { ok: true, settings };
}

function setMusicVolume(volume) {
  if (!Number.isFinite(volume)) return { ok: false, error: 'Громкость должна быть числом' };
  const settings = load();
  settings.musicVolume = Math.round(Math.min(100, Math.max(0, volume)));
  save(settings);
  return { ok: true, settings };
}

function setGraphics(level) {
  if (typeof level !== 'string' || !/^[a-z0-9_-]{0,32}$/.test(level)) return { ok: false, error: 'Неизвестный уровень графики' };
  const settings = load();
  settings.graphics = level;
  save(settings);
  return { ok: true, settings };
}

function setMemory(mb) {
  if (typeof mb !== 'number' || !Number.isFinite(mb)) return { ok: false, error: 'Объём памяти должен быть числом' };
  const settings = load();
  settings.memoryMb = clampMemoryMb(mb);
  save(settings);
  return { ok: true, settings };
}

function setLastServer(addr) {
  if (typeof addr !== 'string') return { ok: false, error: 'Адрес должен быть строкой' };
  const clean = addr.trim();
  if (clean.length > 128) return { ok: false, error: 'Адрес сервера слишком длинный (до 128 символов)' };
  const settings = load();
  settings.lastServer = clean;
  save(settings);
  return { ok: true, settings };
}

function setWindowBounds(bounds) {
  const settings = load();
  settings.windowBounds = normalizeBounds(bounds);
  save(settings);
  return { ok: true, settings };
}

module.exports = {
  load,
  setNick,
  checkNick,
  setMusic,
  setMusicVolume,
  setGraphics,
  setMemory,
  setLastServer,
  setWindowBounds,
  totalRamMb,
  recommendedMemoryMb,
  maxMemoryMb,
};
