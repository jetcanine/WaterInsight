import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalise, project } from '../public/roadwork-feed.js';
import { data } from '../public/sites.js';
import { baseline } from '../public/works-snapshot.js';
import {
  planDay,
  scheduled,
  inspect,
  compareVisit,
  dist2,
  isRecent,
  usable,
} from '../public/proximity.js';

test('Berlin calendar, inclusive dates, stale and future schedules', () => {
  assert.equal(planDay(Date.parse('2026-12-06T23:01Z')), '2026-12-07');
  assert.equal(planDay(Date.parse('2026-07-06T22:01Z')), '2026-07-07');
  const s = { start: '2026-12-07', end: '2026-12-08' };
  assert.deepEqual(
    ['06', '07', '08', '09'].map((day) => scheduled(s, '2026-12-' + day)),
    [false, true, true, false],
  );
  assert.equal(isRecent(100, 5601), false);
  assert.equal(isRecent(4000, 1000), false);
  assert.equal(isRecent(100, 200), true);
});

test('nearest segment, point, repeated vertex and adjacent cells', () => {
  assert.equal(
    dist2(0, 4, [
      [-100, 0],
      [100, 0],
    ]),
    16,
  );
  assert.equal(
    dist2(3, 4, [
      [0, 0],
      [0, 0],
    ]),
    25,
  );
  assert.equal(dist2(3, 4, [[0, 0]]), 25);
  const c = {
    id: 'test',
    x: 0,
    y: 0,
    pts: [
      [990, 5],
      [600, 100],
    ],
  };
  const f = { id: 'vis-vmz-hb-1', paths: [[[1015.5, 5.5]]], box: [1015.5, 5.5, 1015.5, 5.5] };
  const result = inspect([c], [f, { ...f, id: 'vis-vmz-hb-2' }], 25);
  assert.equal(result.trees, 1);
  assert.equal(result.notices, 2);
  assert.equal(result.areas, 1);
  assert.equal(inspect([c], [f], 24).trees, 0);
});

test('published line takes precedence over its label pin', () => {
  const input = {
    type: 'FeatureCollection',
    buildTimestamp: '2026-12-07T01:00:00+0100',
    features: [
      {
        id: 'vis-vmz-hb-17',
        properties: { name: 'Test <b>road</b>' },
        when: { start: '2026-01-01T00:00:00+01:00', end: '2026-12-31T23:59:59+01:00' },
        geometry: {
          type: 'GeometryCollection',
          geometries: [
            { type: 'Point', coordinates: [8.8, 53.1] },
            {
              type: 'LineString',
              coordinates: [
                [8.8, 53.11],
                [8.8, 53.12],
              ],
            },
          ],
        },
      },
    ],
  };
  const result = normalise(input);
  assert.equal(result.rows[0].paths.length, 1);
  assert.equal(result.rows[0].paths[0].length, 2);
  assert.equal(result.rows[0].name, 'Test road');
  assert.equal(project([8.5, 53.55]), null);
  assert.throws(() => normalise({}));
  assert.equal(usable({ stamp: 100, rows: [{ id: 'bad' }] }), false);
});

test('roadworks affect only ties within a weather tier with a current feed', () => {
  const a = { s0: { level: 2, gap: 15 }, works: { count: 0 }, n: 30 };
  const b = { s0: { level: 3, gap: -2 }, works: { count: 12 }, n: 14 };
  assert.ok(compareVisit(a, b, true) < 0);
  b.s0.level = 2;
  assert.ok(compareVisit(a, b, true) > 0);
  assert.ok(compareVisit(a, b, false) < 0);
});

test('7 Dec 2026 snapshot matches the independent GDAL distance calculations', () => {
  assert.equal(usable(baseline), true);
  const day = planDay(baseline.stamp * 1000);
  assert.equal(day, '2026-12-07');
  const work = baseline.rows.filter((w) => scheduled(w, day));
  for (const [r, n, c, s] of [
    [25, 143, 36, 35],
    [50, 201, 45, 49],
    [100, 340, 67, 91],
  ]) {
    const m = inspect(data, work, r);
    assert.deepEqual([m.trees, m.areas, m.notices], [n, c, s]);
    if (r === 25) {
      assert.equal(m.byId.get('N-24').count, 3);
      assert.equal(Math.round(m.byId.get('N-24').nearest), 16);
    }
  }
});
