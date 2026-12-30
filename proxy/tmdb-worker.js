// TMDB proxy for the public build of Lumo (Cloudflare Workers, free plan).
// The app asks https://<worker>/3/<path>?<params>; the worker adds the TMDB key (a secret of the worker, never in the app)
// and answers from Cloudflare's cache when it can. Only reading the catalog is allowed.
//   npx wrangler deploy                    (from proxy/)
//   npx wrangler secret put TMDB_KEY       (the public build's own TMDB key: v3 key or v4 read token)
//
// Limits: GET only, paths below; any key / session sent by the caller is dropped; about 120 requests a minute per
// address (per Cloudflare location, best effort); answers cached 10 min (lists) / 1 hour (series:
// following asks hourly on the day of an episode, src/follows.ts) / 1 day (films, collections, configuration).

const ALLOWED = /^\/3\/(discover\/(movie|tv)|trending\/(all|movie|tv)\/(day|week)|search\/(movie|tv|multi)|movie\/(\d+(\/(recommendations|similar|videos|images|credits|external_ids|release_dates))?|now_playing|popular|top_rated|upcoming)|tv\/(\d+(\/(recommendations|similar|videos|images|credits|external_ids|season\/\d+))?|top_rated|popular|on_the_air|airing_today)|collection\/\d+|genre\/(movie|tv)\/list|configuration|find\/[\w-]+)$/;
const DROP = new Set(['api_key', 'session_id', 'guest_session_id']);
const PER_MINUTE = 120;
const hits = new Map(); // address → [times]; one isolate's view, good enough against a loop

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'content-type',
};

function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...cors, ...extra } });
}

function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60000);
  if (list.length >= PER_MINUTE) {
    hits.set(ip, list);
    return true;
  }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return false;
}

export default {
  async fetch(req, env, ctx) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'GET') return json(405, { error: 'only GET' });
    const url = new URL(req.url);
    if (url.pathname === '/' || url.pathname === '/health') return json(200, { ok: true });
    if (!ALLOWED.test(url.pathname)) return json(404, { error: 'not allowed' });
    if (!env.TMDB_KEY) return json(500, { error: 'no key set' });
    const ip = req.headers.get('cf-connecting-ip') || '';
    if (limited(ip)) return json(429, { error: 'too many requests' }, { 'retry-after': '30' });

    // the same question → the same cache entry, whatever order the parameters came in
    const params = [...url.searchParams].filter(([k]) => !DROP.has(k)).sort(([a], [b]) => a.localeCompare(b));
    const query = new URLSearchParams(params).toString();
    const cacheKey = new Request(`https://cache.lumo${url.pathname}?${query}`);
    const cache = caches.default;
    const hit = await cache.match(cacheKey);
    if (hit) return hit;

    const key = String(env.TMDB_KEY).trim();
    const up = new URL('https://api.themoviedb.org' + url.pathname);
    for (const [k, v] of params) up.searchParams.set(k, v);
    const headers = { accept: 'application/json' };
    if (key.length > 40) headers.authorization = 'Bearer ' + key; // v4 read token
    else up.searchParams.set('api_key', key);

    const r = await fetch(up, { headers });
    const age = /^\/3\/(movie\/\d+|collection|genre|configuration)/.test(url.pathname) ? 86400 : /^\/3\/tv\/\d+/.test(url.pathname) ? 3600 : 600;
    const res = new Response(r.body, {
      status: r.status,
      headers: {
        'content-type': r.headers.get('content-type') || 'application/json',
        'cache-control': r.ok ? `public, max-age=${age}` : 'no-store',
        ...cors,
      },
    });
    if (r.ok) ctx.waitUntil(cache.put(cacheKey, res.clone()));
    return res;
  },
};
