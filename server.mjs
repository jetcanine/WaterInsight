// WaterInsight. Run with "node server.mjs". Only public assets and fixed feeds are served.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import weather from './lib/feeds.json' with { type: 'json' };
import { observation, processGroup } from './public/conditions.js';
import { locations } from './public/sites.js';
import { normalise } from './public/roadwork-feed.js';

const sources = {
  ...weather,
  roadworks: 'https://vmz.bremen.de/geojson/construction-work.geojson',
};
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp',
};
const files = [
  'index.html',
  'simulation.html',
  'globals.css',
  'start.js',
  'dashboard.js',
  'conditions.js',
  'construction.js',
  'proximity.js',
  'roadwork-feed.js',
  'simulation-help.js',
  'sites.js',
  'replay-data.js',
  'snapshot.js',
  'works-snapshot.js',
  'bremen.webp',
  'OpenSans-Regular.ttf',
  'OpenSans-Bold.ttf',
  'OpenSans-notice.txt',
  'Apache-2.0.txt',
];
const assets = new Map(
  files.map((name) => {
    const ext = extname(name);
    let body = readFileSync(new URL('./public/' + name, import.meta.url));
    if (ext === '.html') {
      body = Buffer.from(body.toString().replace('data-api="direct"', 'data-api="proxy"'));
    }
    return ['/' + name, { body, type: types[ext] }];
  }),
);
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "frame-ancestors 'none'",
  "connect-src 'self' https://api.brightsky.dev https://api.open-meteo.com https://vmz.bremen.de",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function feedsForServer(fetcher) {
  const cache = new Map();
  const pending = new Map();

  async function load(key) {
    const timeout = key === 'station' ? 8500 : key === 'roadworks' ? 12500 : 27000;
    const response = await fetcher(sources[key], {
      signal: AbortSignal.timeout(timeout),
      redirect: 'error',
      headers: { Accept: 'application/geo+json, application/json, */*' },
    });
    if (!response.ok) throw new Error('Upstream error');
    const text = await response.text();
    const value = JSON.parse(text);
    if (key === 'roadworks') normalise(value);
    else if (key === 'station') observation(value);
    else {
      const start = Number(key.at(-1)) * 8;
      processGroup(value, locations.slice(start, start + 8));
    }
    const ttl = key === 'station' ? 120 : key === 'roadworks' ? 300 : 600;
    const body = Buffer.from(text);
    cache.set(key, { body, expires: Date.now() + ttl * 1000 });
    return body;
  }
  // Concurrent requests share one upstream fetch. Failed responses never enter the cache.
  return (key) => {
    const cached = cache.get(key);
    if (cached && Date.now() < cached.expires) return cached.body;
    if (!pending.has(key))
      pending.set(
        key,
        load(key).finally(() => pending.delete(key)),
      );
    return pending.get(key);
  };
}

export function makeServer(fetcher = globalThis.fetch) {
  const readFeed = feedsForServer(fetcher);
  return createServer(async (req, res) => {
    const send = (status, type, body, extra = {}) => {
      res.writeHead(status, {
        'Content-Type': type,
        'Content-Length': Buffer.byteLength(body),
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': csp,
        'Cache-Control': 'no-store',
        ...extra,
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const json = (status, obj, extra) =>
      send(status, 'application/json; charset=utf-8', JSON.stringify(obj), extra);
    if (!['GET', 'HEAD'].includes(req.method))
      return json(405, { error: 'Use GET or HEAD' }, { Allow: 'GET, HEAD' });
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return json(400, { error: 'Invalid URL' });
    }
    const path = url.pathname;
    if (path === '/healthz') return json(200, { ok: true });
    if (path === '/api/weather' || path === '/api/roadworks') {
      const works = path === '/api/roadworks';
      const key = works ? 'roadworks' : url.searchParams.get('feed');
      if (!works && (!key || !Object.hasOwn(weather, key)))
        return json(400, { error: 'Unknown feed' });
      try {
        const body = await readFeed(key);
        return send(200, works ? 'application/geo+json' : 'application/json', body);
      } catch {
        return json(503, { error: 'Live data temporarily unavailable' });
      }
    }
    if (path === '/replay' || path === '/replay/') {
      return send(302, 'text/plain', '', { Location: '/simulation.html' });
    }
    const asset = assets.get(path === '/' ? '/index.html' : path);
    if (!asset) return json(404, { error: 'Not found' });
    return send(200, asset.type, asset.body, { 'Cache-Control': 'no-cache' });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  makeServer().listen(port, host, () =>
    console.log('WaterInsight listening on http://' + host + ':' + port),
  );
}
