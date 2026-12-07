// Optional online check. One request per feed. No user coordinates are sent.
import { once } from 'node:events';
import { makeServer } from '../server.mjs';
import { normalise } from '../public/roadwork-feed.js';
import { observation } from '../public/conditions.js';
const server = makeServer().listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const base = 'http://127.0.0.1:' + server.address().port;
  await Promise.all(
    ['station', 'area0', 'area1', 'area2', 'roadworks'].map(async (key) => {
      const path = key === 'roadworks' ? '/api/roadworks' : '/api/weather?feed=' + key;
      const r = await fetch(base + path);
      if (!r.ok) {
        console.error(key, 'unavailable', r.status);
        process.exitCode = 1;
        return;
      }
      const value = await r.json();
      const info =
        key === 'station'
          ? [observation(value).time, 'Bremen station']
          : key === 'roadworks'
            ? [normalise(value).stamp, normalise(value).rows.length + ' mapped notices']
            : [value[0].current.time, value.length + ' forecast locations'];
      console.log(key, new Date(info[0] * 1000).toISOString(), info[1]);
    }),
  );
} finally {
  server.close();
}
