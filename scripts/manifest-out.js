// Writes dist-pack/manifest.json during pack:build while keeping catalogRevision,
// previously published chapters, upcoming "comingSoon" chapters, and all project covers from games.json.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LAUNCHER_DIR = path.join(__dirname, '..');
const GAMES_FILE = path.join(LAUNCHER_DIR, 'games.json');
const MIN_CATALOG_REVISION = 2;

const UPCOMING_SOURCES = {
  mop2: '../pack/cover.png',
  'dead-island-remastered': 'games/dead-island/remastered.png',
  'dead-island-2': 'games/dead-island/ch2.png',
  'dark-voids': 'games/dark-voids/cover.png',
};

const DEFAULT_UPCOMING = [
  {
    id: 'mop2',
    comingSoon: true,
    status: 'soon',
    title: 'Mystery Of Pizzaplex',
    subtitle: 'Chapter 2 - The Dark Corners',
    chapter: 'Chapter 2',
    chapterName: 'The Dark Corners',
    description: 'После взрыва в финале первой главы пол проваливается, и вы оказываетесь на старых подземных ярусах под комплексом. Сырая пещера, брошенные цеха лаборатории Dreams Co. и спокойный голос из хрипящих динамиков, который предлагает сыграть по его правилам.\n\nВторая глава готовится к релизу.',
    players: '1-5 игроков',
    tags: ['Хоррор', 'Головоломки', 'Кооп'],
    minecraft: '1.21.1',
    neoforge: '21.1.252',
    cover: 'mop2-cover.png',
    pack: null,
    world: null,
  },
  {
    id: 'dead-island-remastered',
    comingSoon: true,
    status: 'soon',
    title: 'The Dead Island',
    subtitle: 'REMASTERED',
    chapter: 'REMASTERED',
    chapterName: 'The Dead Island REMASTERED',
    description: 'Катер глохнет у гнилого причала, берег тонет в холодном тумане, а с высокой скалы до сих пор мигает радиовышка. Полностью пересобранная первая глава: обновленные декорации побережья, новый свет, переработанные маршруты и записи тех, кто пытался уплыть с острова раньше вас.',
    players: '1-5 игроков',
    tags: ['Хоррор', 'Выживание', 'Кооп'],
    cover: 'dead-island-remastered-cover.png',
    pack: null,
    world: null,
  },
  {
    id: 'dead-island-2',
    comingSoon: true,
    status: 'soon',
    title: 'The Dead Island',
    subtitle: 'Chapter 2',
    chapter: 'Chapter 2',
    chapterName: 'The Dead Island Chapter 2',
    description: 'Тропа от берега уводит в чащу, где среди поваленных сосен прячутся бетонные оголовки старого военного сектора. Аварийный свет у гермодверей все еще горит красным, генераторы внизу гудят, а следы на мокром бетоне совсем свежие.',
    players: '1-5 игроков',
    tags: ['Хоррор', 'Исследование', 'Кооп'],
    cover: 'dead-island-2-cover.png',
    pack: null,
    world: null,
  },
  {
    id: 'dark-voids',
    comingSoon: true,
    status: 'soon',
    title: 'DARK VOIDS',
    subtitle: 'Новый проект студии',
    chapter: 'СКОРО',
    chapterName: 'DARK VOIDS',
    description: 'Вокруг только черная бездна, зависшие в пустоте каменные монолиты и холодное алое свечение геометрического разлома. Новый камерный проект MINI Games Studio про тишину, искаженное пространство и шаг в неизвестность.',
    players: '1-5 игроков',
    tags: ['Космо-хоррор', 'Атмосфера', 'Головоломки'],
    cover: 'dark-voids-cover.png',
    pack: null,
    world: null,
  },
];

function sha1(buffer) {
  return crypto.createHash('sha1').update(buffer).digest('hex');
}

// Copies each project cover next to manifest.json as "<game id>-cover.png" so the launcher caches it by sha1
function withProjectCover(game, outDir, prevGames) {
  if (!game.cover) return game;
  const src = path.join(LAUNCHER_DIR, game.cover);
  if (!fs.existsSync(src)) {
    const prev = prevGames.find(g => g.id === game.id);
    return prev?.cover ? { ...game, cover: prev.cover, coverSha1: prev.coverSha1 } : game;
  }
  const name = `${game.id}-cover${path.extname(src)}`;
  const data = fs.readFileSync(src);
  fs.writeFileSync(path.join(outDir, name), data);
  return { ...game, cover: name, coverSha1: sha1(data) };
}

function syncMapCover(map, outDir) {
  if (!map.cover || /^https?:\/\//.test(map.cover)) return map;
  const target = path.join(outDir, map.cover);
  if (!fs.existsSync(target) && UPCOMING_SOURCES[map.id]) {
    const fallbackSrc = path.join(LAUNCHER_DIR, UPCOMING_SOURCES[map.id]);
    if (fs.existsSync(fallbackSrc)) fs.copyFileSync(fallbackSrc, target);
  }
  if (!fs.existsSync(target)) return map;
  return { ...map, coverSha1: sha1(fs.readFileSync(target)) };
}

function orderMaps(byId, games) {
  const ordered = [];
  const seen = new Set();
  for (const game of games) {
    for (const chapterId of game.chapters || []) {
      if (byId.has(chapterId) && !seen.has(chapterId)) {
        ordered.push(byId.get(chapterId));
        seen.add(chapterId);
      }
    }
  }
  for (const [id, map] of byId.entries()) {
    if (!seen.has(id)) ordered.push(map);
  }
  return ordered;
}

function writeManifest(outDir, entry) {
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, 'manifest.json');
  let prev = null;
  if (fs.existsSync(file)) {
    try {
      prev = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      prev = null;
    }
  }

  const catalog = JSON.parse(fs.readFileSync(GAMES_FILE, 'utf8'));
  const catalogRevision = Math.max(prev?.catalogRevision || 0, catalog.catalogRevision || MIN_CATALOG_REVISION);
  const games = (catalog.games || []).map(game => withProjectCover(game, outDir, prev?.games || []));

  const byId = new Map();
  for (const placeholder of DEFAULT_UPCOMING) {
    byId.set(placeholder.id, syncMapCover(placeholder, outDir));
  }
  for (const existing of prev?.maps || []) {
    byId.set(existing.id, syncMapCover(existing, outDir));
  }
  if (entry) {
    const built = { ...entry, comingSoon: Boolean(entry.comingSoon) };
    if (!built.comingSoon) delete built.status;
    byId.set(built.id, syncMapCover(built, outDir));
  }

  const maps = orderMaps(byId, games);
  const manifest = {
    formatVersion: 1,
    catalogRevision,
    games,
    maps,
  };
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

module.exports = { writeManifest };
