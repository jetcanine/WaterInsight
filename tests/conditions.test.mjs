import { test } from 'node:test';
import assert from 'node:assert/strict';
import { observation, balance, validate, processGroup, rate } from '../public/conditions.js';
import { data, locations, feeds } from '../public/sites.js';
import { snapshot } from '../public/snapshot.js';
import { readFileSync } from 'node:fs';
import { data as replay, weather, report } from '../public/replay-data.js';

test('snapshot and coverage', () => {
  assert.equal(locations.length, 24);
  assert.equal(data.length, 211);
  assert.equal(new Set(data.map((c) => c.id)).size, 211);
  assert.equal(
    data.reduce((n, c) => n + c.n, 0),
    2536,
  );
  assert.deepEqual(
    feeds,
    JSON.parse(readFileSync(new URL('../lib/feeds.json', import.meta.url))),
  );
  for (const c of data) {
    assert.equal(c.n, c.pts.length);
    assert.ok(validate(snapshot.grid[c.zone]));
    assert.ok(Number.isFinite(balance(snapshot.grid[c.zone]).gap));
    assert.ok(c.pts.flat().every((n) => n >= 0 && n <= 1000));
  }
});

test('tier boundaries, including rain surplus', () => {
  assert.deepEqual([36.1, 36, 23, 22.9, 7.9, 7.8, 0, -1].map(rate), [0, 1, 1, 2, 2, 3, 3, 3]);
});

test('validate inputs and calculate two non-overlapping periods from hourly values', () => {
  const pts = locations.slice(0, 8);
  const raw = pts.map(([latitude, longitude], location_id) => ({
    latitude,
    longitude,
    location_id,
    current: { time: 1800000000 },
    hourly_units: { precipitation: 'mm', et0_fao_evapotranspiration: 'mm' },
    hourly: {
      time: Array.from({ length: 385 }, (_, i) => 1800000000 + (i - 336) * 3600),
      precipitation: Array.from({ length: 385 }, (_, i) =>
        i === 0 ? 100 : i === 336 ? 5 : i === 337 ? 6 : 0,
      ),
      et0_fao_evapotranspiration: Array(385).fill(0.1),
    },
  }));
  const s = balance(processGroup(raw, pts)[0]);
  assert.deepEqual(
    [s.rain14, s.et14, s.p48, s.e48, s.gap, s.soil, s.level],
    [5, 33.6, 6, 4.8, 27.4, null, 1],
  );
  raw[0].hourly.precipitation[230] = null;
  assert.throws(() => processGroup(raw, pts));
  assert.throws(() => processGroup([], pts));
  assert.throws(() => observation({ sources: [], weather: {} }));
});

test('the replay retains its historical cohorts and 92 days', () => {
  assert.equal(replay.length, 188);
  assert.equal(
    replay.reduce((n, c) => n + c.n, 0),
    2059,
  );
  assert.equal(replay.filter((c) => c.s).length, 93);
  assert.equal(weather.length, 92);
  assert.ok(replay.every((c) => c.v.length === 92));
  assert.deepEqual(report.model.weather, [36.1, 23, 7.9]);
});
