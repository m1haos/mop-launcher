// Loads the list of maps.
// config.json -> "manifest": a link (https://...) or a file path relative to the launcher folder;
//                "bundled": the manifest that ships inside the installer (dist-pack/ at build time).
// The launcher shows a local list at once (the copy from the last download, else the bundled one)
// and fetches the link in the background (main.js). Without anything local it waits for the link.
// Links inside the manifest (cover, pack, world) may be relative to the manifest itself.

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const electron = require('electron');
const paths = require('./paths');

const app = electron && typeof electron === 'object' ? electron.app : null;

function appPath() {
  return app?.getAppPath ? app.getAppPath() : path.resolve(__dirname, '..', '..');
}

function userDataDir() {
  if (process.env.MOP_USER_DATA) return process.env.MOP_USER_DATA;
  return app?.getPath ? app.getPath('userData') : paths.defaultUserData();
}

function config() {
  return JSON.parse(fs.readFileSync(path.join(appPath(), 'config.json'), 'utf8'));
}

function cacheFile() {
  return path.join(userDataDir(), 'manifest-cache.json');
}

const isComingSoon = map => Boolean(map && (map.comingSoon || map.status === 'soon'));

function revisionOf(manifest) {
  return Number.isInteger(manifest?.catalogRevision) ? manifest.catalogRevision : 1;
}

// Games group maps as chapters ("games" in the manifest, since launcher 0.2). Launchers 0.1.x
// read only "maps"; for a manifest without "games" every map is a game of one chapter.
function groupGames(manifest, maps) {
  const ids = new Set(maps.map(m => m.id));
  const games = (manifest.games || [])
    .map(game => ({ ...game, chapters: (game.chapters || []).filter(id => ids.has(id)) }))
    .filter(game => game.chapters.length);
  const grouped = new Set(games.flatMap(g => g.chapters));
  for (const map of maps) {
    if (!grouped.has(map.id)) games.push({ id: map.id, title: map.title, chapters: [map.id] });
  }
  return games;
}

function resolveLinks(manifest, base) {
  const abs = link => (link ? new URL(link, base).href : null);
  const maps = manifest.maps.map(map => ({
    ...map,
    cover: abs(map.cover),
    pack: map.pack ? { ...map.pack, url: abs(map.pack.url) } : null,
    world: map.world ? { ...map.world, url: abs(map.world.url) } : null,
  }));
  const games = groupGames(manifest, maps).map(game => ({ ...game, cover: abs(game.cover) }));
  return { maps, games, catalogRevision: revisionOf(manifest) };
}

const isLink = source => /^https?:\/\//.test(source);

function check(manifest) {
  if (!manifest || !Array.isArray(manifest.maps)) throw new Error('В манифесте нет списка карт');
  for (const map of manifest.maps) {
    if (!map.id || !map.title) throw new Error('У карты в манифесте нет id или title');
  }
  if (manifest.games !== undefined && !Array.isArray(manifest.games)) throw new Error('В манифесте games не список');
  return manifest;
}

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Сервер ответил ${res.status}`);
  return check(await res.json());
}

function readLocal(rel, base) {
  const file = path.resolve(base, rel);
  const raw = check(JSON.parse(fs.readFileSync(file, 'utf8')));
  return resolveLinks(raw, pathToFileURL(file).href);
}

// Paths in config.json are relative to the launcher: the project folder in development,
// the resources folder of an installed launcher (dist-pack/ lies there, next to app.asar)
function appDir() {
  return app?.isPackaged ? process.resourcesPath : appPath();
}

// The installer puts dist-pack/ next to app.asar (extraResources in package.json)
function bundledDir() {
  const rel = config().bundled;
  return rel ? path.dirname(path.resolve(appDir(), rel)) : null;
}

function readBundled(rel) {
  if (!rel) return null;
  try {
    const file = path.resolve(appDir(), rel);
    const raw = check(JSON.parse(fs.readFileSync(file, 'utf8')));
    return { raw, resolved: resolveLinks(raw, pathToFileURL(file).href) };
  } catch {
    return null;
  }
}

// Keep bundled comingSoon maps and game entries when remote still serves an older catalogRevision
function mergeWithBundled(remoteRaw, bundledData, remoteBase) {
  const remoteResolved = resolveLinks(remoteRaw, remoteBase);
  if (!bundledData || revisionOf(remoteRaw) >= revisionOf(bundledData.raw)) {
    return remoteResolved;
  }
  const remoteById = new Map(remoteResolved.maps.map(m => [m.id, m]));
  const maps = bundledData.resolved.maps.map(bMap => {
    if (isComingSoon(bMap)) return bMap;
    const rMap = remoteById.get(bMap.id);
    if (!rMap || isComingSoon(rMap)) return bMap;
    return {
      ...bMap,
      version: rMap.version ?? bMap.version,
      minecraft: rMap.minecraft ?? bMap.minecraft,
      forge: rMap.forge ?? null,
      neoforge: rMap.neoforge ?? null,
      pack: rMap.pack ?? bMap.pack,
      world: rMap.world ?? bMap.world,
      cover: rMap.cover ?? bMap.cover,
      coverSha1: rMap.coverSha1 ?? bMap.coverSha1,
    };
  });
  return {
    maps,
    games: bundledData.resolved.games,
    catalogRevision: revisionOf(bundledData.raw),
  };
}

function writeCacheIfFresh(remoteRaw, bundledData) {
  if (bundledData && revisionOf(remoteRaw) < revisionOf(bundledData.raw)) return;
  fs.mkdirSync(path.dirname(cacheFile()), { recursive: true });
  fs.writeFileSync(cacheFile(), JSON.stringify(remoteRaw), 'utf8');
}

// The list that is on disk right now, without the network; null if there is none
function loadLocal() {
  const { manifest: source, bundled: bundledRel } = config();
  if (!isLink(source)) return { ...readLocal(source, appDir()), offline: false };
  const bundledData = readBundled(bundledRel);
  try {
    const cachedRaw = check(JSON.parse(fs.readFileSync(cacheFile(), 'utf8')));
    if (!bundledData || revisionOf(cachedRaw) >= revisionOf(bundledData.raw)) {
      return { ...resolveLinks(cachedRaw, source), offline: false };
    }
  } catch {
    // Missing or unreadable cache falls back to bundled
  }
  return bundledData ? { ...bundledData.resolved, offline: false } : null;
}

// The fresh list from the link; it also becomes the local copy for the next start
async function loadRemote() {
  const { manifest: source, bundled: bundledRel } = config();
  if (!isLink(source)) return loadLocal();
  const bundledData = readBundled(bundledRel);
  const remoteRaw = await download(source);
  writeCacheIfFresh(remoteRaw, bundledData);
  return { ...mergeWithBundled(remoteRaw, bundledData, source), offline: false };
}

async function load() {
  const { manifest: source, bundled: bundledRel } = config();

  if (!isLink(source)) {
    return { ...readLocal(source, appDir()), offline: false };
  }

  const bundledData = readBundled(bundledRel);
  try {
    const remoteRaw = await download(source);
    writeCacheIfFresh(remoteRaw, bundledData);
    return { ...mergeWithBundled(remoteRaw, bundledData, source), offline: false };
  } catch (err) {
    // No internet: show what we saw last time unless bundled is newer
    if (fs.existsSync(cacheFile())) {
      try {
        const cachedRaw = check(JSON.parse(fs.readFileSync(cacheFile(), 'utf8')));
        if (!bundledData || revisionOf(cachedRaw) >= revisionOf(bundledData.raw)) {
          return { ...resolveLinks(cachedRaw, source), offline: true };
        }
      } catch {
        // Ignore broken cache
      }
    }
    if (bundledData) return { ...bundledData.resolved, offline: false };
    throw new Error(`Не удалось загрузить список игр: ${err.message}`);
  }
}

module.exports = { load, loadLocal, loadRemote, bundledDir, mergeWithBundled, revisionOf, isComingSoon };
