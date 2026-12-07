import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { makeServer } from '../server.mjs';
import weather from '../lib/feeds.json' with { type: 'json' };

async function setup(
  t,
  upstream = () => {
    throw Error('unexpected network request');
  },
) {
  const server = makeServer(upstream).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  return (path, options) => fetch(base + path, options);
}

test('static files are portable and both server views opt in to the cache', async (t) => {
  const get = await setup(t);
  for (const name of ['index.html', 'simulation.html']) {
    const html = readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');
    assert.match(html, /data-api="direct"/);
    assert.doesNotMatch(html, /(?:href|src)="\//);
    assert.match(html, /href="\.\/simulation\.html"/);
    const response = await get('/' + name);
    assert.equal(response.status, 200);
    assert.equal(
      await response.text(),
      html.replace('data-api="direct"', 'data-api="proxy"'),
    );
  }
  assert.match(await (await get('/')).text(), /data-view="live"/);
  assert.match(await (await get('/replay')).text(), /id="simulationHeading"/);
  assert.equal((await get('/bremen.webp')).headers.get('content-type'), 'image/webp');
  for (const js of [
    'start',
    'simulation-help',
    'conditions',
    'dashboard',
    'replay-data',
    'construction',
    'proximity',
    'roadwork-feed',
    'snapshot',
    'works-snapshot',
    'sites',
  ]) {
    assert.match((await get('/' + js + '.js')).headers.get('content-type'), /javascript/);
  }
  assert.equal(await (await get('/globals.css', { method: 'HEAD' })).text(), '');
  assert.deepEqual(await (await get('/healthz')).json(), { ok: true });
});

test('unlisted files, methods and unknown feed names cannot reach a provider', async (t) => {
  let count = 0;
  const get = await setup(t, () => {
    count++;
    throw new Error();
  });
  for (const name of [
    'server.mjs',
    'lib/feeds.json',
    'README.md',
    '.env',
    '%2e%2e%2fserver.mjs',
    'package.json',
  ]) {
    assert.equal((await get('/' + name)).status, 404);
  }
  for (const name of ['', 'constructor', '__proto__', 'roadworks', 'https://example.org/']) {
    assert.equal((await get('/api/weather?feed=' + name)).status, 400);
  }
  assert.equal((await get('/api/weather?feed=area0', { method: 'POST' })).status, 405);
  assert.equal(count, 0);
});

test('concurrent requests share a validated response from a fixed provider', async (t) => {
  let count = 0;
  const station = {
    weather: {
      time: null,
      timestamp: '2026-12-07T01:00:00+00:00',
      source_id: 7,
      temperature: 9,
    },
    sources: [{ id: 7, dwd_station_id: '00691' }],
  };
  const get = await setup(t, async (url) => {
    count++;
    assert.equal(url, weather.station);
    await new Promise((resolve) => setTimeout(resolve, 40));
    return Response.json(station);
  });
  const path = '/api/weather?feed=station&url=https://example.net/';
  const responses = await Promise.all([get(path), get(path), get(path)]);
  for (const r of responses) assert.deepEqual(await r.json(), station);
  assert.equal((await get(path)).status, 200);
  assert.equal(count, 1);
});

test('upstream errors and malformed data are never cached', async (t) => {
  let count = 0;
  const get = await setup(t, async (url) => {
    count++;
    assert.equal(url, 'https://vmz.bremen.de/geojson/construction-work.geojson');
    if (count === 1) return new Response('', { status: 502 });
    if (count === 2) return Response.json({ features: [] });
    return Response.json({
      type: 'FeatureCollection',
      buildTimestamp: '2026-12-07T00:00:00Z',
      features: [],
    });
  });
  for (const code of [503, 503, 200, 200])
    assert.equal((await get('/api/roadworks')).status, code);
  assert.equal(count, 3);
});
