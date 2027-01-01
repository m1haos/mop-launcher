// Launcher interface. Communicates with the main process strictly through window.mop (src/preload.js).

const view = document.getElementById('view');
const bgBase = document.getElementById('bg-base');
const bgBackdropA = document.getElementById('bg-backdrop-a');
const bgBackdropB = document.getElementById('bg-backdrop-b');

const brandHome = document.getElementById('brand-home');
const appVersion = document.getElementById('app-version');
const appIndicator = document.getElementById('app-indicator');
const appIndicatorLamp = appIndicator.querySelector('.lamp');
const appIndicatorText = appIndicator.querySelector('.brand-indicator-text');

const musicBox = document.getElementById('music');
const musicToggle = document.getElementById('music-toggle');
const musicVolume = document.getElementById('music-volume');
const nickChip = document.getElementById('nick-chip');
const nickValue = document.getElementById('nick-value');
const settingsBtn = document.getElementById('settings-btn');
const winMinBtn = document.getElementById('win-min');
const winMaxBtn = document.getElementById('win-max');
const winCloseBtn = document.getElementById('win-close');

const toastBox = document.getElementById('toasts');

// Nick modal
const nickDialog = document.getElementById('nick-dialog');
const nickForm = document.getElementById('nick-form');
const nickInput = document.getElementById('nick-input');
const nickError = document.getElementById('nick-error');
const nickCancel = document.getElementById('nick-cancel');

// Join modal
const joinDialog = document.getElementById('join-dialog');
const joinForm = document.getElementById('join-form');
const joinInput = document.getElementById('join-input');
const joinPaste = document.getElementById('join-paste');
const joinError = document.getElementById('join-error');
const joinCancel = document.getElementById('join-cancel');

// Settings modal
const settingsDialog = document.getElementById('settings-dialog');
const settingsForm = document.getElementById('settings-form');
const setNickInput = document.getElementById('set-nick');
const setNickError = document.getElementById('set-nick-error');
const setRamInput = document.getElementById('set-ram');
const setRamValue = document.getElementById('set-ram-value');
const setRamTotal = document.getElementById('set-ram-total');
const setRamRec = document.getElementById('set-ram-rec');
const setMusicCheck = document.getElementById('set-music');
const setMusicVol = document.getElementById('set-music-vol');
const setMusicVolVal = document.getElementById('set-music-vol-val');
const setGameRoot = document.getElementById('set-game-root');
const setOpenRoot = document.getElementById('set-open-root');
const setRefreshBtn = document.getElementById('set-refresh');
const setVersion = document.getElementById('set-version');
const setCancel = document.getElementById('set-cancel');

// Confirm modal
const confirmDialog = document.getElementById('confirm-dialog');
const confirmForm = document.getElementById('confirm-form');
const confirmTitle = document.getElementById('confirm-title');
const confirmText = document.getElementById('confirm-text');
const confirmCancel = document.getElementById('confirm-cancel');
const confirmOk = document.getElementById('confirm-ok');

const state = {
  settings: { nick: '', music: true, musicVolume: 75, memoryMb: 4096, lastServer: '' },
  systemInfo: null,
  maps: [],
  games: [],
  chapter: {},        // game id -> selected map id
  filter: 'all',      // 'all' | 'playable' | 'soon'
  offline: false,
  refreshing: false,
  statuses: {},       // map id -> { installed, running, comingSoon, hasWorld, diskSize }
  working: new Set(), // map ids currently installing, launching, resetting or removing
  hosts: {},          // map id -> e4mc host address ('' until received)
  progress: {},       // map id -> { share: number | 'unknown' }
  lastStatus: {},     // map id -> { text, kind, action?: { label, folder } }
};

// Active game page element references; null on the library screen
let gameView = null;
// Map id targeted by the open join dialog
let joinTargetMapId = null;
// Pending confirmation resolver
let confirmResolve = null;

// Dual-buffer backdrop crossfade state
let activeBackdrop = 'a';
let currentBackdropUrl = '';

function fromTemplate(id) {
  return document.getElementById(id).content.firstElementChild.cloneNode(true);
}

function show(node) {
  view.replaceChildren(node);
  view.scrollTop = 0;
}

function cssUrl(url) {
  return String(url).replace(/["\\()\n\r]/g, ch => `\\${ch}`);
}

function plural(n, one, few, many) {
  const tens = Math.abs(n) % 100;
  const units = Math.abs(n) % 10;
  if (tens >= 11 && tens <= 14) return many;
  if (units === 1) return one;
  if (units >= 2 && units <= 4) return few;
  return many;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б';
  const units = ['Б', 'КБ', 'МБ', 'ГБ'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  const digits = idx >= 3 ? 2 : idx === 2 ? 0 : 0;
  return `${val.toFixed(digits)} ${units[idx]}`;
}

function formatRam(mb) {
  const gb = (mb / 1024).toFixed(1);
  return `${mb} МБ (${gb} ГБ)`;
}

function isComingSoon(map) {
  if (!map) return true;
  return Boolean(map.comingSoon || map.status === 'soon' || state.statuses[map.id]?.comingSoon);
}

const mapById = id => state.maps.find(m => m.id === id);
const chaptersOf = game => (game?.chapters || []).map(mapById).filter(Boolean);
const gameOf = mapId => state.games.find(g => (g.chapters || []).includes(mapId));

function isModalOpen() {
  return Boolean(document.querySelector('dialog[open]'));
}

// ---------- toasts ----------

function showToast(text, kind = 'info', duration = 3200) {
  if (!text) return;
  const el = document.createElement('div');
  el.className = `toast is-${kind}`;
  el.textContent = text;

  const remove = () => {
    if (el.classList.contains('is-leaving')) return;
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 160);
  };

  el.addEventListener('click', remove);
  toastBox.append(el);
  while (toastBox.children.length > 4) {
    toastBox.firstElementChild.remove();
  }
  setTimeout(remove, duration);
}

// ---------- dynamic backgrounds ----------

async function loadBackground() {
  if (typeof window.mop.getBackground !== 'function') return;
  try {
    const url = await window.mop.getBackground();
    if (url) {
      bgBase.style.backgroundImage = `url("${cssUrl(url)}")`;
    }
  } catch (err) {
    console.error('background:', err);
  }
}

function setBackdrop(url) {
  const next = url || '';
  if (!next) {
    currentBackdropUrl = '';
    bgBackdropA.classList.remove('is-active');
    bgBackdropB.classList.remove('is-active');
    return;
  }
  if (next === currentBackdropUrl) return;
  currentBackdropUrl = next;

  const incoming = activeBackdrop === 'a' ? bgBackdropB : bgBackdropA;
  const outgoing = activeBackdrop === 'a' ? bgBackdropA : bgBackdropB;
  activeBackdrop = activeBackdrop === 'a' ? 'b' : 'a';

  incoming.style.backgroundImage = `url("${cssUrl(next)}")`;
  requestAnimationFrame(() => {
    incoming.classList.add('is-active');
    outgoing.classList.remove('is-active');
  });
}

// ---------- window controls & header status ----------

function setMaximizedUI(maximized) {
  winMaxBtn.classList.toggle('is-maximized', !!maximized);
  const label = maximized ? 'Восстановить' : 'Развернуть';
  winMaxBtn.title = label;
  winMaxBtn.setAttribute('aria-label', label);
}

winMinBtn.addEventListener('click', () => window.mop.minimize?.());
winMaxBtn.addEventListener('click', async () => {
  if (typeof window.mop.maximize !== 'function') return;
  const maximized = await window.mop.maximize();
  if (typeof maximized === 'boolean') setMaximizedUI(maximized);
});
winCloseBtn.addEventListener('click', () => window.mop.close?.());
window.mop.onMaximized?.(maximized => setMaximizedUI(maximized));

brandHome.addEventListener('click', () => {
  if (gameView) renderLibrary();
});

function updateHeaderIndicator() {
  const running = Object.values(state.statuses).some(st => st?.running);
  const busy = state.working.size > 0;
  appIndicatorLamp.className = 'lamp';

  if (running) {
    appIndicatorLamp.classList.add('running');
    appIndicatorText.textContent = 'Игра запущена';
    appIndicator.title = 'Игра запущена';
  } else if (busy) {
    appIndicatorLamp.classList.add('available');
    appIndicatorText.textContent = 'Работаю...';
    appIndicator.title = 'Идет установка или запуск';
  } else if (state.offline) {
    appIndicatorLamp.classList.add('offline');
    appIndicatorText.textContent = 'Офлайн';
    appIndicator.title = 'Нет связи с сервером';
  } else {
    appIndicatorLamp.classList.add('on');
    appIndicatorText.textContent = '';
    appIndicator.title = 'Готов к запуску';
  }
}

// ---------- nick ----------

function checkNick(nick) {
  if (nick.length === 0) return 'Введи ник';
  if (nick.length < 3) return 'Минимум 3 символа';
  if (nick.length > 16) return 'Максимум 16 символов';
  if (!/^[A-Za-z0-9_]+$/.test(nick)) return 'Только латиница, цифры и _';
  return null;
}

function showNick() {
  nickValue.textContent = state.settings.nick || '';
  nickChip.hidden = !state.settings.nick;
}

function openNickDialog() {
  const first = !state.settings.nick;
  nickCancel.hidden = first;
  nickInput.value = state.settings.nick || '';
  nickError.textContent = '';
  nickInput.removeAttribute('aria-invalid');
  nickDialog.showModal();
  nickInput.focus();
}

// Without a nick the dialog cannot be dismissed with Esc or backdrop click
nickDialog.addEventListener('cancel', e => {
  if (!state.settings.nick) e.preventDefault();
});

nickDialog.addEventListener('click', e => {
  if (e.target === nickDialog && state.settings.nick) nickDialog.close();
});

nickCancel.addEventListener('click', () => nickDialog.close());
nickChip.addEventListener('click', openNickDialog);

nickInput.addEventListener('input', () => {
  nickError.textContent = '';
  nickInput.removeAttribute('aria-invalid');
});

nickForm.addEventListener('submit', async e => {
  e.preventDefault();
  const nick = nickInput.value.trim();
  const error = checkNick(nick);
  if (error) {
    nickError.textContent = error;
    nickInput.setAttribute('aria-invalid', 'true');
    return;
  }
  const res = await window.mop.setNick(nick);
  if (!res?.ok) {
    nickError.textContent = res?.error || 'Не удалось сохранить ник';
    nickInput.setAttribute('aria-invalid', 'true');
    return;
  }
  state.settings = res.settings;
  showNick();
  nickDialog.close();
  showToast(`Ник сохранен: ${nick}`, 'ok');
});

// ---------- music (Web Audio seamless loop + autoplay unlock) ----------

const MUSIC_MAX_GAIN = 0.4;
const music = { context: null, gain: null, unlockBound: false };

function resumeAudioContext() {
  if (!music.context || music.context.state !== 'suspended') return;
  music.context.resume().then(() => updateMusic(0.8)).catch(() => {});
}

function bindAudioUnlock() {
  if (music.unlockBound) return;
  music.unlockBound = true;
  const unlock = () => {
    resumeAudioContext();
    if (!music.context || music.context.state === 'running') {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      music.unlockBound = false;
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

async function startMusic() {
  const data = await window.mop.getMusic();
  if (!data) return;
  const context = new AudioContext();
  const copy = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  const buffer = await context.decodeAudioData(copy);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const gain = context.createGain();
  gain.gain.value = 0;
  source.connect(gain).connect(context.destination);
  source.start();
  Object.assign(music, { context, gain });
  musicBox.hidden = false;

  if (context.state === 'suspended') {
    context.resume().catch(() => {});
    bindAudioUnlock();
  }
  updateMusic();
}

function updateMusic(fade = 1.2) {
  const volume = state.settings.musicVolume ?? 75;
  const enabled = state.settings.music !== false;
  musicToggle.setAttribute('aria-pressed', String(enabled));
  musicToggle.title = enabled ? 'Выключить музыку' : 'Включить музыку';
  if (document.activeElement !== musicVolume) musicVolume.value = String(volume);
  musicVolume.disabled = !enabled;
  musicVolume.style.setProperty('--fill', `${volume}%`);

  if (!music.context || !music.gain) return;
  const playing = Object.values(state.statuses).some(st => st?.running);
  const target = enabled && !playing ? MUSIC_MAX_GAIN * (volume / 100) ** 2 : 0;
  const now = music.context.currentTime;
  music.gain.gain.cancelScheduledValues(now);
  music.gain.gain.setValueAtTime(music.gain.gain.value, now);
  music.gain.gain.linearRampToValueAtTime(target, now + fade);
}

musicToggle.addEventListener('click', async () => {
  resumeAudioContext();
  const res = await window.mop.setMusic(!(state.settings.music !== false));
  if (res?.settings) state.settings = res.settings;
  updateMusic(0.6);
});

musicVolume.addEventListener('input', () => {
  resumeAudioContext();
  state.settings.musicVolume = Number(musicVolume.value);
  updateMusic(0.1);
});

musicVolume.addEventListener('change', async () => {
  const res = await window.mop.setMusicVolume(Number(musicVolume.value));
  if (res?.ok && res.settings) state.settings = res.settings;
  updateMusic(0.1);
});

// ---------- settings modal ----------

function syncRangeFill(input) {
  const min = Number(input.min) || 0;
  const max = Number(input.max) || 100;
  const val = Number(input.value) || 0;
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  input.style.setProperty('--fill', `${Math.max(0, Math.min(100, pct))}%`);
}

function updateRamReadout() {
  const val = Number(setRamInput.value) || 4096;
  setRamValue.textContent = formatRam(val);
  syncRangeFill(setRamInput);
}

function updateSettingsVolReadout() {
  const val = Number(setMusicVol.value) || 0;
  setMusicVolVal.textContent = `${val}%`;
  setMusicVol.disabled = !setMusicCheck.checked;
  syncRangeFill(setMusicVol);
}

async function openSettingsDialog() {
  if (!state.systemInfo && typeof window.mop.getSystemInfo === 'function') {
    try {
      state.systemInfo = await window.mop.getSystemInfo();
    } catch (err) {
      console.error('systemInfo:', err);
    }
  }

  const info = state.systemInfo || {
    totalRamMb: 8192,
    recommendedRamMb: 4096,
    version: '',
    gameRoot: '',
  };

  setNickInput.value = state.settings.nick || '';
  setNickError.textContent = '';
  setNickInput.removeAttribute('aria-invalid');

  const totalMb = info.totalRamMb || 8192;
  const maxMb = Math.max(2048, Math.floor((totalMb - 2048) / 256) * 256);
  const recMb = Math.min(maxMb, Math.max(2048, info.recommendedRamMb || 4096));
  const currentMb = Math.min(maxMb, Math.max(2048, state.settings.memoryMb || recMb));

  setRamInput.min = '2048';
  setRamInput.max = String(maxMb);
  setRamInput.step = '256';
  setRamInput.value = String(currentMb);
  setRamTotal.textContent = `Всего на ПК: ${(totalMb / 1024).toFixed(1)} ГБ`;
  setRamRec.textContent = `Рекомендуется: ${recMb} МБ`;
  setRamRec.dataset.rec = String(recMb);
  updateRamReadout();

  setMusicCheck.checked = state.settings.music !== false;
  setMusicVol.value = String(state.settings.musicVolume ?? 75);
  updateSettingsVolReadout();

  setGameRoot.textContent = info.gameRoot || 'Папка не задана';
  setOpenRoot.disabled = !info.gameRoot;
  setVersion.textContent = info.version ? `MG Launcher v${info.version}` : 'MG Launcher';

  settingsDialog.showModal();
}

settingsBtn.addEventListener('click', openSettingsDialog);

setNickInput.addEventListener('input', () => {
  setNickError.textContent = '';
  setNickInput.removeAttribute('aria-invalid');
});

setRamInput.addEventListener('input', updateRamReadout);
setRamRec.addEventListener('click', () => {
  const rec = Number(setRamRec.dataset.rec) || 4096;
  setRamInput.value = String(rec);
  updateRamReadout();
});

setMusicCheck.addEventListener('change', updateSettingsVolReadout);
setMusicVol.addEventListener('input', updateSettingsVolReadout);

setOpenRoot.addEventListener('click', () => {
  if (state.systemInfo?.gameRoot) window.mop.openFolder(state.systemInfo.gameRoot);
});

setRefreshBtn.addEventListener('click', async () => {
  setRefreshBtn.disabled = true;
  await refreshCatalog(true);
  setRefreshBtn.disabled = false;
});

setCancel.addEventListener('click', () => settingsDialog.close());
settingsDialog.addEventListener('click', e => {
  if (e.target === settingsDialog) settingsDialog.close();
});

settingsForm.addEventListener('submit', async e => {
  e.preventDefault();
  const nick = setNickInput.value.trim();
  const nickErr = checkNick(nick);
  if (nickErr) {
    setNickError.textContent = nickErr;
    setNickInput.setAttribute('aria-invalid', 'true');
    setNickInput.focus();
    return;
  }

  try {
    if (nick !== state.settings.nick) {
      const res = await window.mop.setNick(nick);
      if (!res?.ok) {
        setNickError.textContent = res?.error || 'Не удалось сохранить ник';
        setNickInput.setAttribute('aria-invalid', 'true');
        return;
      }
      state.settings = res.settings;
    }

    const mem = Number(setRamInput.value);
    if (typeof window.mop.setMemory === 'function' && mem !== state.settings.memoryMb) {
      const res = await window.mop.setMemory(mem);
      if (res?.ok && res.settings) state.settings = res.settings;
    }

    const musicOn = setMusicCheck.checked;
    if (musicOn !== (state.settings.music !== false)) {
      const res = await window.mop.setMusic(musicOn);
      if (res?.settings) state.settings = res.settings;
    }

    const vol = Number(setMusicVol.value);
    if (vol !== state.settings.musicVolume) {
      const res = await window.mop.setMusicVolume(vol);
      if (res?.ok && res.settings) state.settings = res.settings;
    }

    showNick();
    updateMusic(0.4);
    settingsDialog.close();
    showToast('Настройки сохранены', 'ok');
  } catch (err) {
    showToast(err.message || 'Ошибка сохранения настроек', 'error');
  }
});

// ---------- join friend modal ----------

function openJoinDialog(mapId) {
  if (!state.settings.nick) {
    openNickDialog();
    return;
  }
  joinTargetMapId = mapId;
  joinInput.value = state.settings.lastServer || '';
  joinError.textContent = '';
  joinInput.removeAttribute('aria-invalid');
  joinDialog.showModal();
  joinInput.focus();
  joinInput.select();
}

joinCancel.addEventListener('click', () => joinDialog.close());
joinDialog.addEventListener('click', e => {
  if (e.target === joinDialog) joinDialog.close();
});

joinInput.addEventListener('input', () => {
  joinError.textContent = '';
  joinInput.removeAttribute('aria-invalid');
});

joinPaste.addEventListener('click', async () => {
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (!text) {
      showToast('Буфер обмена пуст', 'info');
      return;
    }
    joinInput.value = text.slice(0, 128);
    joinError.textContent = '';
    joinInput.removeAttribute('aria-invalid');
    joinInput.focus();
  } catch {
    showToast('Не удалось прочитать буфер обмена', 'error');
  }
});

joinForm.addEventListener('submit', async e => {
  e.preventDefault();
  const addr = joinInput.value.trim();
  if (!addr) {
    joinError.textContent = 'Введи адрес сервера';
    joinInput.setAttribute('aria-invalid', 'true');
    return;
  }
  if (/\s/.test(addr)) {
    joinError.textContent = 'Адрес не должен содержать пробелы';
    joinInput.setAttribute('aria-invalid', 'true');
    return;
  }
  const mapId = joinTargetMapId;
  joinDialog.close();
  if (!mapId) return;

  if (typeof window.mop.setLastServer === 'function') {
    const saved = await window.mop.setLastServer(addr).catch(() => null);
    if (saved?.ok && saved.settings) state.settings = saved.settings;
  } else {
    state.settings.lastServer = addr;
  }

  run(mapId, `Подключаюсь к ${addr}...`, () => window.mop.join(mapId, addr));
});

// ---------- confirm modal ----------

function askConfirm({ title, text, confirmLabel = 'Подтвердить' }) {
  return new Promise(resolve => {
    confirmResolve = resolve;
    confirmTitle.textContent = title;
    confirmText.textContent = text;
    confirmOk.textContent = confirmLabel;
    confirmDialog.showModal();
  });
}

function finishConfirm(result) {
  if (confirmDialog.open) confirmDialog.close();
  const resolve = confirmResolve;
  confirmResolve = null;
  if (resolve) resolve(result);
}

confirmCancel.addEventListener('click', () => finishConfirm(false));
confirmDialog.addEventListener('cancel', e => {
  e.preventDefault();
  finishConfirm(false);
});
confirmDialog.addEventListener('click', e => {
  if (e.target === confirmDialog) finishConfirm(false);
});
confirmForm.addEventListener('submit', e => {
  e.preventDefault();
  finishConfirm(true);
});

// ---------- library screen ----------

function projectCategory(game) {
  const chapters = chaptersOf(game);
  return chapters.some(m => !isComingSoon(m)) ? 'playable' : 'soon';
}

function chapterShortLabel(chapter) {
  const label = chapter.chapter || '';
  if (!label || label.toUpperCase() === 'СКОРО') {
    return chapter.chapterName || chapter.title || 'Скоро';
  }
  return label;
}

function chapterChipState(chapter) {
  const st = state.statuses[chapter.id] || {};
  if (isComingSoon(chapter)) return { text: 'Скоро', cls: 'is-soon', lamp: '' };
  if (st.running) return { text: 'Запущена', cls: 'is-ready', lamp: 'running' };
  if (state.working.has(chapter.id)) {
    const p = state.progress[chapter.id];
    const pct = p && typeof p.share === 'number' ? `${Math.round(p.share * 100)}%` : 'Работаю...';
    return { text: pct, cls: 'is-working', lamp: 'available' };
  }
  if (st.installed) return { text: 'Играть', cls: 'is-ready', lamp: 'on' };
  return { text: 'Установить', cls: 'is-available', lamp: 'available' };
}

function renderLibrary() {
  gameView = null;
  setBackdrop('');
  const section = fromTemplate('tpl-library');
  const grid = section.querySelector('.library-grid');
  const emptyNote = section.querySelector('.library-empty');
  const offlineBanner = section.querySelector('.offline-banner');
  const refreshBtn = section.querySelector('.btn-refresh');

  offlineBanner.hidden = !state.offline;

  // Catalog counters across all maps
  const playableMaps = state.maps.filter(m => !isComingSoon(m)).length;
  const soonMaps = state.maps.filter(m => isComingSoon(m)).length;
  section.querySelector('.stat-ready-text').textContent =
    `${playableMaps} ${plural(playableMaps, 'карта доступна', 'карты доступны', 'карт доступно')}`;
  section.querySelector('.stat-soon-text').textContent =
    `${soonMaps} скоро`;

  // Filter counts across studio projects
  const validGames = state.games.filter(g => chaptersOf(g).length > 0);
  const counts = {
    all: validGames.length,
    playable: validGames.filter(g => projectCategory(g) === 'playable').length,
    soon: validGames.filter(g => projectCategory(g) === 'soon').length,
  };

  for (const tab of section.querySelectorAll('.filter-tab')) {
    const f = tab.dataset.filter;
    tab.setAttribute('aria-selected', String(state.filter === f));
    const badge = tab.querySelector('.filter-count');
    if (badge) badge.textContent = String(counts[f] ?? 0);
    tab.addEventListener('click', () => {
      if (state.filter === f) return;
      state.filter = f;
      renderLibrary();
    });
  }

  refreshBtn.classList.toggle('is-spinning', state.refreshing);
  refreshBtn.disabled = state.refreshing;
  refreshBtn.addEventListener('click', () => refreshCatalog(true));

  const visibleGames = validGames.filter(g => state.filter === 'all' || projectCategory(g) === state.filter);
  emptyNote.hidden = visibleGames.length > 0;

  for (const game of visibleGames) {
    const chapters = chaptersOf(game);
    const hasPlayable = chapters.some(m => !isComingSoon(m));
    const anyInstalled = chapters.some(m => !isComingSoon(m) && state.statuses[m.id]?.installed);
    const anyRunning = chapters.some(m => state.statuses[m.id]?.running);

    const slot = fromTemplate('tpl-card');
    const card = slot.querySelector('.card');
    card.classList.toggle('is-soon-project', !hasPlayable);

    const cover = slot.querySelector('.card-cover');
    cover.src = game.cover || chapters[0]?.cover || '';
    cover.alt = game.title;

    const badge = slot.querySelector('.card-badge');
    if (anyRunning) {
      badge.textContent = 'ЗАПУЩЕНА';
      badge.classList.add('is-running');
    } else if (anyInstalled) {
      badge.textContent = 'ДОСТУПНО';
      badge.classList.add('is-ready');
    } else if (hasPlayable) {
      badge.textContent = 'ДОСТУПНО';
      badge.classList.add('is-available');
    } else {
      badge.textContent = 'СКОРО';
      badge.classList.add('is-soon');
    }

    const lamp = slot.querySelector('.card-live .lamp');
    if (anyRunning) lamp.classList.add('running');
    else if (anyInstalled) lamp.classList.add('on');
    else if (hasPlayable) lamp.classList.add('available');

    slot.querySelector('.card-title').textContent = game.title;
    slot.querySelector('.card-tagline').textContent = game.tagline || chapters[0]?.subtitle || '';

    const chipsBox = slot.querySelector('.card-chapters');
    for (const chapter of chapters) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chapter-chip';
      const soon = isComingSoon(chapter);
      if (soon) chip.classList.add('is-soon');

      const chipInfo = chapterChipState(chapter);
      const main = document.createElement('span');
      main.className = 'chapter-chip-main';
      const dot = document.createElement('i');
      dot.className = 'lamp' + (chipInfo.lamp ? ` ${chipInfo.lamp}` : '');
      const label = document.createElement('span');
      label.className = 'chapter-chip-name';
      label.textContent = chapterShortLabel(chapter);
      main.append(dot, label);

      const stSpan = document.createElement('span');
      stSpan.className = `chapter-chip-state ${chipInfo.cls}`;
      stSpan.textContent = chipInfo.text;

      chip.append(main, stSpan);
      chip.addEventListener('click', e => {
        e.stopPropagation();
        state.chapter[game.id] = chapter.id;
        renderGame(game);
      });
      chipsBox.append(chip);
    }

    const openProject = () => {
      if (!state.chapter[game.id]) {
        const firstPlayable = chapters.find(m => !isComingSoon(m)) || chapters[0];
        if (firstPlayable) state.chapter[game.id] = firstPlayable.id;
      }
      renderGame(game);
    };

    card.addEventListener('click', openProject);
    card.addEventListener('keydown', e => {
      if (e.target !== card) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openProject();
      }
    });

    grid.append(slot);
  }

  updateHeaderIndicator();
  show(section);
}

// ---------- game / chapter page ----------

function renderGame(game) {
  const chapters = chaptersOf(game);
  if (!chapters.length) {
    renderLibrary();
    return;
  }
  const map = chapters.find(m => m.id === state.chapter[game.id]) || chapters[0];
  state.chapter[game.id] = map.id;
  const soon = isComingSoon(map);

  setBackdrop(map.cover || game.cover || '');

  const section = fromTemplate('tpl-game');
  section.querySelector('.back').addEventListener('click', renderLibrary);
  section.querySelector('.game-name').textContent = game.title;
  section.querySelector('.game-tagline').textContent = game.tagline || '';

  // Chapter tabs
  const tabs = section.querySelector('.chapters');
  for (const chapter of chapters) {
    const chSoon = isComingSoon(chapter);
    const chSt = state.statuses[chapter.id] || {};
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'chapter-tab' + (chSoon ? ' is-soon' : '');
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(chapter.id === map.id));
    tab.dataset.mapId = chapter.id;

    const lamp = document.createElement('i');
    lamp.className = 'lamp';
    applyChapterLamp(lamp, chapter, chSt);

    const number = document.createElement('span');
    number.className = 'chapter-tab-number';
    number.textContent = chapterShortLabel(chapter);

    const name = document.createElement('span');
    name.className = 'chapter-tab-name';
    const sub = chapter.chapterName && chapter.chapterName !== number.textContent
      ? chapter.chapterName
      : (chapter.subtitle && chapter.subtitle !== number.textContent ? chapter.subtitle : '');
    name.textContent = sub;

    tab.append(lamp, number);
    if (sub) tab.append(name);

    if (chSoon) {
      const badge = document.createElement('span');
      badge.className = 'chapter-tab-badge';
      badge.textContent = 'СКОРО';
      tab.append(badge);
    }

    tab.addEventListener('click', () => {
      if (chapter.id === map.id) return;
      state.chapter[game.id] = chapter.id;
      renderGame(game);
    });
    tabs.append(tab);
  }

  // Cover & overlay badge
  const coverImg = section.querySelector('.game-cover img');
  coverImg.src = map.cover || game.cover || '';
  coverImg.alt = map.chapterName || map.title;

  const coverBadge = section.querySelector('.game-cover-badge');
  if (soon) {
    coverBadge.hidden = false;
    coverBadge.textContent = 'СКОРО';
    coverBadge.className = 'game-cover-badge is-soon';
  } else if (state.statuses[map.id]?.running) {
    coverBadge.hidden = false;
    coverBadge.textContent = 'ЗАПУЩЕНА';
    coverBadge.className = 'game-cover-badge is-ready';
  } else if (state.statuses[map.id]?.installed) {
    coverBadge.hidden = false;
    coverBadge.textContent = 'УСТАНОВЛЕНА';
    coverBadge.className = 'game-cover-badge is-ready';
  }

  // Title & subtitle
  section.querySelector('.game-title').textContent = map.chapterName || map.title;
  const subtitleText = map.chapter && map.chapter.toUpperCase() !== 'СКОРО'
    ? map.chapter
    : (map.subtitle && map.subtitle !== (map.chapterName || map.title) ? map.subtitle : '');
  section.querySelector('.game-subtitle').textContent = subtitleText;

  // Facts pills
  const facts = section.querySelector('.game-facts');
  const factItems = [
    map.players,
    !soon && map.version ? `Версия ${map.version}` : null,
    !soon && map.minecraft ? `Minecraft ${map.minecraft}` : null,
    ...(map.tags || []),
  ];
  const seenFacts = new Set();
  for (const text of factItems) {
    if (!text || seenFacts.has(text)) continue;
    seenFacts.add(text);
    const li = document.createElement('li');
    li.textContent = text;
    facts.append(li);
  }

  // Description paragraphs
  const desc = section.querySelector('.game-desc');
  for (const paragraph of (map.description || '').split(/\n{2,}/)) {
    const trimmed = paragraph.trim();
    if (!trimmed) continue;
    const p = document.createElement('p');
    p.textContent = trimmed;
    desc.append(p);
  }

  // Switch between playable actions and coming soon card
  const playableBox = section.querySelector('.playable-actions');
  const soonCard = section.querySelector('.soon-card');
  playableBox.hidden = soon;
  soonCard.hidden = !soon;

  gameView = {
    id: map.id,
    game: game.id,
    soon,
    tabs,
    coverBadge,
    button: section.querySelector('.btn-play'),
    label: section.querySelector('.btn-play span'),
    joinBtn: section.querySelector('.btn-join'),
    status: section.querySelector('.game-status'),
    progressWrap: section.querySelector('.progress-wrap'),
    progress: section.querySelector('.progress'),
    fill: section.querySelector('.progress-fill'),
    progressPct: section.querySelector('.progress-pct'),
    hostPanel: section.querySelector('.host-panel'),
    hostAddress: section.querySelector('.host-address'),
    hostValue: section.querySelector('.host-address-value'),
    hostCopy: section.querySelector('.host-copy'),
    graphics: section.querySelector('.graphics'),
    manageBox: section.querySelector('.map-manage'),
    diskSize: section.querySelector('.map-disk-size'),
    openFolderBtn: section.querySelector('.btn-open-folder'),
    resetWorldBtn: section.querySelector('.btn-reset-world'),
    uninstallBtn: section.querySelector('.btn-uninstall'),
  };

  if (!soon) {
    updateButton();
    updateHost();
    updateManagePanel();
    restoreProgressAndStatus(map.id);
    showGraphics(map.id);
    loadDiskSize(map.id);

    gameView.button.addEventListener('click', () => {
      if (!state.settings.nick) {
        openNickDialog();
        return;
      }
      const installed = state.statuses[map.id]?.installed;
      run(map.id, installed ? 'Запускаю игру...' : 'Готовлю установку...', () => window.mop.play(map.id));
    });

    gameView.joinBtn.addEventListener('click', () => openJoinDialog(map.id));

    gameView.hostCopy.addEventListener('click', async () => {
      const addr = state.hosts[map.id];
      if (!addr) return;
      await window.mop.copy(addr);
      gameView.hostCopy.textContent = 'Скопировано';
      showToast('Адрес скопирован в буфер обмена', 'ok');
      setTimeout(() => {
        if (gameView && gameView.id === map.id) gameView.hostCopy.textContent = 'Копировать';
      }, 1500);
    });

    gameView.openFolderBtn.addEventListener('click', async () => {
      if (typeof window.mop.openMapFolder === 'function') {
        const res = await window.mop.openMapFolder(map.id);
        if (res && !res.ok && res.message) showToast(res.message, 'error');
      }
    });

    gameView.resetWorldBtn.addEventListener('click', async () => {
      const ok = await askConfirm({
        title: 'Сбросить мир?',
        text: `Сохранение мира для "${map.chapterName || map.title}" будет удалено и заменено на чистое. Моды и настройки останутся на месте.`,
        confirmLabel: 'Сбросить мир',
      });
      if (!ok) return;
      await runManageAction(map.id, 'Сбрасываю мир...', () => window.mop.resetWorld(map.id), 'Мир сброшен');
    });

    gameView.uninstallBtn.addEventListener('click', async () => {
      const ok = await askConfirm({
        title: 'Удалить карту?',
        text: `Все файлы "${map.chapterName || map.title}", включая сохранение мира, будут удалены с диска.`,
        confirmLabel: 'Удалить',
      });
      if (!ok) return;
      await runManageAction(map.id, 'Удаляю карту...', () => window.mop.uninstallMap(map.id), 'Карта удалена');
    });
  }

  updateHeaderIndicator();
  show(section);
}

function applyChapterLamp(lamp, chapter, st) {
  lamp.className = 'lamp';
  if (isComingSoon(chapter)) return;
  if (st?.running) lamp.classList.add('running');
  else if (st?.installed) lamp.classList.add('on');
  else lamp.classList.add('available');
}

function updateCoverBadge() {
  if (!gameView || gameView.soon) return;
  const st = state.statuses[gameView.id] || {};
  if (st.running) {
    gameView.coverBadge.hidden = false;
    gameView.coverBadge.textContent = 'ЗАПУЩЕНА';
    gameView.coverBadge.className = 'game-cover-badge is-ready';
  } else if (st.installed) {
    gameView.coverBadge.hidden = false;
    gameView.coverBadge.textContent = 'УСТАНОВЛЕНА';
    gameView.coverBadge.className = 'game-cover-badge is-ready';
  } else {
    gameView.coverBadge.hidden = true;
  }
}

function updateManagePanel() {
  if (!gameView || gameView.soon) return;
  const st = state.statuses[gameView.id] || {};
  const busy = state.working.has(gameView.id) || !!st.running;
  gameView.manageBox.hidden = !st.installed;
  if (!st.installed) return;

  if (typeof st.diskSize === 'number' && st.diskSize > 0) {
    gameView.diskSize.textContent = `На диске: ${formatBytes(st.diskSize)}`;
  }
  gameView.resetWorldBtn.disabled = busy || typeof window.mop.resetWorld !== 'function';
  gameView.uninstallBtn.disabled = busy || typeof window.mop.uninstallMap !== 'function';
  gameView.openFolderBtn.disabled = typeof window.mop.openMapFolder !== 'function';
}

async function loadDiskSize(id) {
  if (!state.statuses[id]?.installed) return;
  if (typeof window.mop.getMapDiskSize !== 'function') return;
  try {
    const bytes = await window.mop.getMapDiskSize(id);
    if (typeof bytes === 'number') {
      state.statuses[id] = { ...state.statuses[id], diskSize: bytes };
      if (gameView && gameView.id === id) {
        gameView.diskSize.textContent = `На диске: ${formatBytes(bytes)}`;
      }
    }
  } catch (err) {
    console.error('diskSize:', err);
  }
}

async function runManageAction(id, startText, action, successToast) {
  if (typeof action !== 'function') return;
  state.working.add(id);
  updateButton();
  updateManagePanel();
  updateHeaderIndicator();
  setStatus(id, startText);
  try {
    const res = await action();
    state.statuses[id] = await window.mop.getMapStatus(id);
    if (res?.ok) {
      setStatus(id, res.message || successToast, 'ok');
      showToast(res.message || successToast, 'ok');
    } else {
      const msg = res?.message || res?.error || 'Не удалось выполнить операцию';
      setStatus(id, msg, 'error');
      showToast(msg, 'error');
    }
    if (gameView && gameView.id === id) {
      showGraphics(id);
      updateTabs();
      updateCoverBadge();
      loadDiskSize(id);
    }
  } catch (err) {
    setStatus(id, err.message, 'error');
    showToast(err.message, 'error');
  } finally {
    state.working.delete(id);
    updateButton();
    updateManagePanel();
    updateHeaderIndicator();
  }
}

// Runs one install or launch of a map and preserves state across navigation
async function run(id, startText, action) {
  state.working.add(id);
  updateButton();
  updateManagePanel();
  updateHeaderIndicator();
  setStatus(id, startText);
  try {
    const res = await action();
    state.statuses[id] = await window.mop.getMapStatus(id);
    const kind = res?.ok ? 'ok' : res?.error ? 'error' : '';
    setStatus(id, res?.message || '', kind);
    if (res?.error && res?.message) showToast(res.message, 'error');
    if (gameView && gameView.id === id) {
      showGraphics(id);
      updateTabs();
      updateCoverBadge();
      loadDiskSize(id);
    }
  } catch (err) {
    setStatus(id, err.message, 'error');
    showToast(err.message, 'error');
  } finally {
    state.working.delete(id);
    showProgress(id, null);
    updateButton();
    updateManagePanel();
    updateHeaderIndicator();
  }
}

// ---------- graphics level ----------

async function showGraphics(id) {
  const info = await window.mop.getGraphics(id);
  if (!gameView || gameView.id !== id) return;
  const box = gameView.graphics;
  box.hidden = !info;
  if (!info) return;

  const options = box.querySelector('.graphics-options');
  const hint = box.querySelector('.graphics-hint');
  const select = level => {
    for (const button of options.children) {
      button.setAttribute('aria-checked', String(button.dataset.level === level.id));
    }
    hint.textContent = state.statuses[id]?.running
      ? `${level.hint}. Сработает при следующем запуске.`
      : level.hint;
  };

  options.replaceChildren();
  for (const level of info.levels) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'graphics-option';
    button.setAttribute('role', 'radio');
    button.dataset.level = level.id;
    button.textContent = level.title;
    button.addEventListener('click', async () => {
      const res = await window.mop.setGraphics(level.id);
      if (res?.ok && res.settings) state.settings = res.settings;
      select(level);
    });
    options.append(button);
  }
  select(info.levels.find(l => l.id === info.chosen) || info.levels[0]);
}

// ---------- persistent install / play state ----------

function updateTabs() {
  if (!gameView) return;
  const game = state.games.find(g => g.id === gameView.game);
  if (!game) return;
  chaptersOf(game).forEach((chapter, i) => {
    const lamp = gameView.tabs.children[i]?.querySelector('.lamp');
    if (lamp) applyChapterLamp(lamp, chapter, state.statuses[chapter.id]);
  });
}

function updateButton() {
  if (!gameView || gameView.soon) return;
  const st = state.statuses[gameView.id] || {};
  const working = state.working.has(gameView.id);
  gameView.label.textContent = st.running ? 'Игра запущена'
    : working ? (st.installed ? 'Запускаю...' : 'Устанавливаю...')
    : st.installed ? 'Играть' : 'Установить';
  gameView.button.disabled = working || !!st.running;

  const canJoin = Boolean(st.installed && !st.running && !working && typeof window.mop.join === 'function');
  gameView.joinBtn.hidden = !canJoin;
}

function updateHost() {
  if (!gameView || gameView.soon) return;
  const address = state.hosts[gameView.id];
  gameView.hostPanel.hidden = address === undefined;
  gameView.hostAddress.hidden = !address;
  gameView.hostValue.textContent = address || '';
  if (address !== undefined) {
    gameView.hostPanel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

function renderStatusOnView(id) {
  if (!gameView || gameView.id !== id || gameView.soon) return;
  const entry = state.lastStatus[id];
  if (!entry) {
    gameView.status.className = 'game-status';
    gameView.status.replaceChildren();
    return;
  }
  gameView.status.className = 'game-status' + (entry.kind ? ` is-${entry.kind}` : '');
  gameView.status.replaceChildren(entry.text || '');
  if (entry.action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'link-btn';
    btn.textContent = entry.action.label;
    btn.addEventListener('click', () => window.mop.openFolder(entry.action.folder));
    gameView.status.append(btn);
  }
}

function setStatus(id, text, kind = '', action = null) {
  if (!text && !action) {
    delete state.lastStatus[id];
  } else {
    state.lastStatus[id] = { text, kind, action };
  }
  renderStatusOnView(id);
}

function renderProgressOnView(id) {
  if (!gameView || gameView.id !== id || gameView.soon) return;
  const entry = state.progress[id];
  if (!entry) {
    gameView.progressWrap.hidden = true;
    gameView.progress.classList.remove('is-unknown');
    gameView.fill.style.width = '';
    gameView.progressPct.textContent = '';
    return;
  }
  gameView.progressWrap.hidden = false;
  const unknown = entry.share === 'unknown';
  gameView.progress.classList.toggle('is-unknown', unknown);
  if (unknown) {
    gameView.fill.style.width = '';
    gameView.progressPct.textContent = '';
  } else {
    const pct = Math.round(entry.share * 100);
    gameView.fill.style.width = `${pct}%`;
    gameView.progressPct.textContent = `${pct}%`;
  }
}

function showProgress(id, share) {
  if (share === null || share === undefined) {
    delete state.progress[id];
  } else {
    state.progress[id] = { share };
  }
  renderProgressOnView(id);
}

function restoreProgressAndStatus(id) {
  renderProgressOnView(id);
  renderStatusOnView(id);
}

window.mop.onProgress(({ id, text, progress, total }) => {
  if (total > 0) {
    const share = Math.min(Math.max(progress / total, 0), 1);
    showProgress(id, share);
    setStatus(id, `${text}: ${Math.round(share * 100)}%`);
  } else {
    showProgress(id, 'unknown');
    setStatus(id, `${text}...`);
  }
});

window.mop.onGame(({ id, running, host, address, code, crash, logs, outOfMemory }) => {
  state.statuses[id] = { ...state.statuses[id], running };
  if (!running) delete state.hosts[id];
  else if (address) state.hosts[id] = address;
  else if (host) state.hosts[id] = '';

  updateButton();
  updateHost();
  updateTabs();
  updateCoverBadge();
  updateManagePanel();
  updateHeaderIndicator();
  updateMusic();

  // Refresh live lamp on library screen if open
  if (!gameView && view.querySelector('.library')) renderLibrary();

  if (address) {
    showToast('Адрес для друзей готов', 'ok');
    return;
  }
  if (running || code === 0 || code === null) {
    if (!running) setStatus(id, '');
    return;
  }

  const msg = outOfMemory
    ? 'Не хватило памяти компьютера. Попробуй увеличить RAM в настройках или закрыть другие программы. '
    : `Игра закрылась с ошибкой (код ${code}). `;
  const action = (crash || logs)
    ? { label: crash ? 'Открыть отчет о сбое' : 'Открыть папку с логами', folder: crash || logs }
    : null;
  setStatus(id, msg, 'error', action);
});

// ---------- keyboard shortcuts ----------

window.addEventListener('keydown', e => {
  if (isModalOpen()) return;
  if (e.altKey && e.key === 'ArrowLeft' && gameView) {
    e.preventDefault();
    renderLibrary();
  }
});

window.addEventListener('mouseup', e => {
  if (isModalOpen()) return;
  if (e.button === 3 && gameView) {
    e.preventDefault();
    renderLibrary();
  }
});

// ---------- catalog load & refresh ----------

function renderError(message) {
  gameView = null;
  setBackdrop('');
  const section = fromTemplate('tpl-error');
  section.querySelector('.notice-text').textContent = message;
  section.querySelector('button').addEventListener('click', loadMaps);
  show(section);
}

async function applyCatalog(res) {
  state.maps = res.maps || [];
  state.games = res.games || [];
  state.offline = Boolean(res.offline);
  await Promise.all(state.maps.map(async map => {
    state.statuses[map.id] = await window.mop.getMapStatus(map.id);
  }));
}

async function loadMaps() {
  try {
    const res = await window.mop.listMaps();
    await applyCatalog(res);
    renderLibrary();
  } catch (err) {
    renderError(err.message.replace(/^.*?Error: /, ''));
  }
}

async function refreshCatalog(notify = false) {
  if (state.refreshing) return;
  state.refreshing = true;
  if (!gameView) {
    const btn = view.querySelector('.btn-refresh');
    if (btn) {
      btn.classList.add('is-spinning');
      btn.disabled = true;
    }
  }
  try {
    await loadBackground();
    const res = typeof window.mop.refreshMaps === 'function'
      ? await window.mop.refreshMaps()
      : await window.mop.listMaps();
    await applyCatalog(res);

    if (!gameView) {
      renderLibrary();
    } else {
      const open = mapById(gameView.id);
      const game = gameOf(gameView.id);
      if (open && game && !state.working.has(open.id) && !state.statuses[open.id]?.running) {
        renderGame(game);
      }
    }

    if (notify) {
      if (res?.ok === false || state.offline) {
        showToast(res?.error || 'Не удалось связаться с сервером, показан локальный список', 'info');
      } else {
        showToast('Список карт обновлен', 'ok');
      }
    }
  } catch (err) {
    if (notify) showToast(err.message.replace(/^.*?Error: /, ''), 'error');
  } finally {
    state.refreshing = false;
    if (!gameView) {
      const btn = view.querySelector('.btn-refresh');
      if (btn) {
        btn.classList.remove('is-spinning');
        btn.disabled = false;
      }
    }
  }
}

window.mop.onMaps(async res => {
  await applyCatalog(res);
  updateHeaderIndicator();
  if (!gameView) {
    if (view.querySelector('.library')) renderLibrary();
    return;
  }
  const open = mapById(gameView.id);
  const game = gameOf(gameView.id);
  if (open && game && !state.working.has(open.id) && !state.statuses[open.id]?.running) {
    renderGame(game);
  }
});

// ---------- startup ----------

async function start() {
  state.settings = await window.mop.getSettings();
  showNick();

  if (typeof window.mop.isMaximized === 'function') {
    window.mop.isMaximized().then(setMaximizedUI).catch(() => {});
  }

  if (typeof window.mop.getSystemInfo === 'function') {
    window.mop.getSystemInfo().then(info => {
      state.systemInfo = info;
      if (info?.version) {
        appVersion.textContent = `v${info.version}`;
        appVersion.hidden = false;
      }
    }).catch(() => {});
  }

  loadBackground();
  startMusic().catch(err => console.error('music:', err));
  await loadMaps();
  if (!state.settings.nick) openNickDialog();
}

start();
