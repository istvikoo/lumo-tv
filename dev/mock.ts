// Dev-only fake TMDB / Jackett / TorrServer so the UI can be tested in a browser.
// Use in settings: TMDB API = http://localhost:5173/mock/tmdb, key = demo,
// parser = http://localhost:5173/mock/jackett, TorrServer = http://localhost:5173/mock/ts
import type { Plugin } from 'vite';

const WORDS = ['Тінь', 'Місто', 'Останній', 'Світло', 'Північ', 'Дорога', 'Шторм', 'Код', 'Сад', 'Вогонь', 'Обрій', 'Ріка'];
const name = (id: number) => `${WORDS[id % WORDS.length]} ${WORDS[(id * 7 + 3) % WORDS.length].toLowerCase()}`;

function item(id: number, type: 'movie' | 'tv') {
  const year = 1995 + (id % 30);
  const base = { id, poster_path: null, backdrop_path: null, vote_average: 5 + (id % 50) / 10, media_type: type };
  return type === 'movie'
    ? { ...base, title: name(id), original_title: 'Movie ' + id, release_date: `${year}-05-01` }
    : { ...base, name: name(id), original_name: 'Show ' + id, first_air_date: `${year}-09-01` };
}

function list(seed: number, page: number, type?: 'movie' | 'tv') {
  return {
    page,
    results: Array.from({ length: 20 }, (_, i) => {
      const id = seed * 1000 + page * 20 + i;
      return item(id, type || (i % 3 === 0 ? 'tv' : 'movie'));
    }),
  };
}

function tmdb(path: string, q: URLSearchParams) {
  const page = +(q.get('page') || 1);
  const m = path.match(/^\/(movie|tv)\/(\d+)$/);
  if (m) {
    const type = m[1] as 'movie' | 'tv';
    const id = +m[2];
    return {
      ...item(id, type),
      overview: 'Тестовий опис фільму. Герої вирушають у подорож, яка змінить усе. '.repeat(3),
      genres: [{ name: 'Драма' }, { name: 'Пригоди' }],
      runtime: 128,
      status: 'Ended',
      seasons: [7, 13, 13].map((n, i) => ({ season_number: i + 1, episode_count: n, air_date: `200${i}-01-01` })),
      last_episode_to_air: { season_number: 3, episode_number: 13, air_date: '2003-01-01' },
      number_of_seasons: 3,
      number_of_episodes: 24,
      production_countries: [{ iso_3166_1: 'UA' }],
      ...(type === 'tv' && airing(id) ? AIRING() : {}),
      credits: { cast: [{ name: 'Актор Перший' }, { name: 'Акторка Друга' }], crew: [{ job: 'Director', name: 'Режисер Тестовий' }] },
      recommendations: list(id % 97, 1, type),
    };
  }
  // films only for "film", series only for "show", nothing for "none"; otherwise both
  const found = /^\/search\/(movie|tv)$/.exec(path);
  if (found) {
    const query = q.get('query') || '';
    const none = query === 'none' || query === (found[1] === 'movie' ? 'show' : 'film');
    return none ? { page: 1, results: [] } : list(query.length, page, found[1] as 'movie' | 'tv');
  }
  if (path === '/configuration') return { images: {} };
  const seed = path.split('').reduce((a, c) => a + c.charCodeAt(0), 0) % 90;
  const type = path.includes('/movie') ? 'movie' : path.includes('/tv') ? 'tv' : undefined;
  return list(seed, page, type);
}

// Shows whose id ends with 1 are still airing: S03E05 is out, S03E06 comes in 3 days.
// What the trackers have for S03E05: /mock/scenario?set=ready|720|alt|maybe|none|fail|next
const airing = (id: number) => id % 10 === 1;
let scenario = 'ready';
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const AIRING = () => ({
  status: 'Returning Series',
  last_episode_to_air: { season_number: 3, episode_number: scenario === 'next' ? 6 : 5, air_date: day(-2) },
  next_episode_to_air: { season_number: 3, episode_number: scenario === 'next' ? 7 : 6, air_date: day(3) },
});

/** Scene releases of an airing show: PTHD on nCore up to E04, then by scenario. */
function episodes(show: string) {
  const name = show.replace(/ /g, '.');
  const rel = (tail: string, hash: string, tracker = 'ncore') => ({
    Title: `${name}.${tail}`,
    Tracker: tracker,
    Details: `https://tracker.test/details/${hash}`,
    Size: 3 * 1024 ** 3,
    Seeders: 40,
    Peers: 5,
    MagnetUri: `magnet:?xt=urn:btih:ep${hash}${'a'.repeat(34)}`,
    PublishDate: new Date(Date.now() - 86400000).toISOString(),
  });
  const out = [1, 2, 3, 4].map((n) => rel(`S03E0${n}.1080p.WEB-DL.HUN.ENG-PTHD`, `030${n}`));
  out.push(rel('S03E04.1080p.WEB-DL.HUN-Jocika', '0304b'));
  out.push(rel('S03E05.1080p.WEB-DL-CAKES', '0305c', 'HunTorrent')); // another tracker: never offered
  out.push(rel('Stories.S03E05.1080p.WEB-DL.HUN-PTHD', '0305d')); // another show: never offered
  if (scenario === 'ready' || scenario === 'next') out.push(rel('S03E05.1080p.WEB-DL.HUN.ENG-PTHD', '0305'));
  if (scenario === 'next') out.push(rel('S03E06.1080p.WEB-DL.HUN.ENG-PTHD', '0306'));
  if (scenario === '720') out.push(rel('S03E05.720p.WEB-DL.HUN.ENG-PTHD', '0305'));
  if (scenario === 'alt' || scenario === '720') out.push(rel('S03E05.1080p.WEB-DL.HUN-Jocika', '0305b'));
  if (scenario === 'maybe') out.push(rel('S03.1080p.WEB-DL.HUN.ENG-PTHD', '0399'));
  return out;
}

/** Season packs of a finished show, for the automatic choice: season 2 has no H.265 on nCore. */
function packs(show: string) {
  const rel = (s: number, tail: string, tracker: string, seeders: number, id: string) => ({
    Title: `${show.replace(/ /g, '.')}.S0${s}.1080p.WEB-DL.${tail}`,
    Tracker: tracker,
    Details: `https://tracker.test/details/${id}`,
    Size: 14 * 1024 ** 3,
    Seeders: seeders,
    Peers: 5,
    MagnetUri: `magnet:?xt=urn:btih:pk0${s}${id.padEnd(36, 'b')}`,
    PublishDate: new Date(Date.now() - 86400000).toISOString(),
  });
  return [
    rel(1, 'H.265.HUN.ENG-PTHD', 'ncore', 20, 'a1'),
    rel(1, 'H.264.HUN.ENG-CAKES', 'ncore', 900, 'a2'),
    rel(1, 'H.265.ENG-OTHER', 'rutor', 5000, 'a3'),
    rel(2, 'H.264.HUN.ENG-CAKES', 'ncore', 30, 'a4'),
    rel(2, 'H.265.ENG-OTHER', 'rutor', 5000, 'a5'),
  ];
}

const SEASONS = ['S01-S03', 'S02', '(3 сезон: 1-7 серии из 13)', 'S03E05', 'S01-S02', 'COMPLETE', 'S03', 'без номера'];

function jackett(q: URLSearchParams) {
  const query = q.get('Query') || '';
  const quals = ['2160p HDR10 HEVC', '1080p BDRip', '720p WEB-DL', '1080p WEB-DL UKR', 'DVDRip'];
  const show = /^(show \d*1)(?: s\d\d(?:e\d\d)?)?$/i.exec(query.trim());
  const ended = /^(show \d*[02-9])(?: s\d\d)?$/i.exec(query.trim());
  return {
    Indexers: [{ Name: 'mock' }],
    Results: (show ? episodes(show[1]) : ended ? packs(ended[1]) : []).concat(Array.from({ length: 14 }, (_, i) => ({
      Title: `${query} ${/^show/i.test(query) ? SEASONS[i % SEASONS.length] : 'Movie'} ${quals[i % quals.length]} #${i}`,
      Tracker: ['ncore', 'torrentby, bitru, kinozal, nnmclub, rutor, megapeer', 'Toloka.to', 'HunTorrent'][i % 4],
      Size: (1 + i * 1.7) * 1024 ** 3,
      Seeders: (i * 377) % 5800,
      Peers: (i * 1313) % 4400,
      MagnetUri: `magnet:?xt=urn:btih:${String(i).padStart(40, 'a')}`,
      PublishDate: new Date(Date.now() - i * 86400000 * 9).toISOString(),
    })) as any[]),
  };
}

const added = new Map<string, number>();
function torrserver(body: any) {
  if (body.action === 'add') {
    const hash = (body.link.match(/btih:(\w+)/) || [])[1] || 'f'.repeat(40);
    added.set(hash, Date.now());
    return { hash, title: body.title, stat: 1 };
  }
  if (body.action === 'get') {
    if (!added.has(body.hash)) return null; // like real TorrServer: unknown hash → 404
    const ready = Date.now() - (added.get(body.hash) || 0) > 2000;
    if (!ready) return { hash: body.hash, stat: 1 };
    const ep = /^ep(\d\d)(\d\d)/.exec(body.hash);
    if (ep) {
      const nums = ep[2] === '99' ? [1, 2, 3] : [+ep[2]]; // …99 = a season pack without the newest episodes
      return {
        hash: body.hash,
        stat: 3,
        file_stats: nums.map((n) => ({ id: n, path: `Show.S${ep[1]}E0${n}.1080p.mkv`, length: 3 * 1024 ** 3 })),
      };
    }
    const pack = /^pk0(\d)/.exec(body.hash);
    if (pack) {
      return {
        hash: body.hash,
        stat: 3,
        file_stats: Array.from({ length: [7, 13, 13][+pack[1] - 1] }, (_, i) => ({
          id: i + 1,
          path: `Show.S0${pack[1]}/Show.S0${pack[1]}E${String(i + 1).padStart(2, '0')}.1080p.mkv`,
          length: 1.4 * 1024 ** 3,
        })),
      };
    }
    if (/7$/.test(body.hash)) {
      // anime-style names without SxxExx
      return {
        hash: body.hash,
        stat: 3,
        file_stats: [3, 1, 2].map((n) => ({ id: n, path: `[SubsPlease] Show - 0${n} (1080p) [ABCD].mkv`, length: 1.1 * 1024 ** 3 })),
      };
    }
    if (/5$/.test(body.hash)) {
      // one torrent per episode (like the anime releases): a single episode file
      return { hash: body.hash, stat: 3, file_stats: [{ id: 1, path: 'Show.S02E06.1080p.mkv', length: 1.2 * 1024 ** 3 }] };
    }
    const series = /0$/.test(body.hash);
    return {
      hash: body.hash,
      stat: 3,
      file_stats: series
        ? Array.from({ length: 8 }, (_, i) => ({
            id: i + 1,
            path: `Show.S01.1080p/Show.S01E${String(8 - i).padStart(2, '0')}.1080p.mkv`,
            length: 1.4 * 1024 ** 3,
          })).concat([{ id: 99, path: 'Show.S01.1080p/readme.txt', length: 1200 }])
        : [
            { id: 1, path: 'Movie.2024.1080p.mkv', length: 9.8 * 1024 ** 3 },
            { id: 2, path: 'Sample/sample.mkv', length: 50 * 1024 ** 2 },
          ],
    };
  }
  return {};
}

export function mockPlugin(): Plugin {
  return {
    name: 'lumo-mock',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/mock', (req, res) => {
        const url = new URL(req.url || '/', 'http://x');
        const send = (data: unknown) => {
          res.setHeader('Content-Type', 'application/json');
          res.end(typeof data === 'string' ? data : JSON.stringify(data));
        };
        const delay = (fn: () => void) => setTimeout(fn, 300);
        if (url.pathname.startsWith('/tmdb/')) return delay(() => send(tmdb(url.pathname.slice(5), url.searchParams)));
        if (url.pathname === '/scenario') return send({ scenario: (scenario = url.searchParams.get('set') || scenario) });
        if (url.pathname.startsWith('/jackett/') && scenario === 'fail') {
          res.statusCode = 500;
          return res.end();
        }
        if (url.pathname.startsWith('/jackett/')) return delay(() => send(jackett(url.searchParams)));
        if (url.pathname === '/prowlarr/api/v1/indexer')
          return delay(() =>
            send([
              { name: 'nCore', enable: true, protocol: 'torrent' },
              { name: 'HunTorrent', enable: true, protocol: 'torrent' },
              { name: 'Switched off', enable: false, protocol: 'torrent' },
              { name: 'Toloka.to', enable: true, protocol: 'torrent' },
            ]),
          );
        if (url.pathname === '/prowlarr/api/v1/search') return delay(() => send([]));
        if (url.pathname === '/ts/echo') return send('MatriX.mock');
        if (url.pathname === '/slow') return; // never answers: for timeout tests
        if (url.pathname === '/ts/torrents') {
          let raw = '';
          req.on('data', (c) => (raw += c));
          req.on('end', async () => {
            const body = JSON.parse(raw || '{}');
            if (body.action === 'add') await new Promise((r) => setTimeout(r, 1500)); // like a real add
            const out = torrserver(body);
            if (out === null) {
              res.statusCode = 404;
              return res.end();
            }
            send(out);
          });
          return;
        }
        res.statusCode = 404;
        res.end();
      });
    },
  };
}
