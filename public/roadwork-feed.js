// Local WGS 84 -> EPSG:31467 map offsets in metres, y increasing south.
// This quartic is fitted only for the Bremen bounding box. See scripts/fit-bremen.py.
// Spatial precision is limited by the source mapping and metre-binned tree points.
const terms = [
  [27259.904594, 19173.958805],
  [66981.71199, 186.003358],
  [309.005521, -111287.693885],
  [0.546738, -467.459502],
  [-1553.17883, -1.776343],
  [2.344045, -9.261608],
  [-0.942658, 0.020838],
  [0.114703, 4.733233],
  [-10.236292, -0.230179],
  [0.107938, 0.096461],
  [0.021778, 0.02327],
  [-0.215904, -0.045654],
  [-0.207369, 0.111317],
  [-0.4616, -0.371401],
  [-1.778906, -0.662324],
];

export function project([lon, lat]) {
  if (
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    lon < 8.3 ||
    lon > 9.3 ||
    lat < 52.8 ||
    lat > 53.4
  )
    return null;
  const x = lon - 8.8,
    y = lat - 53.1;
  const v = [
    1,
    x,
    y,
    x * x,
    x * y,
    y * y,
    x ** 3,
    x * x * y,
    x * y * y,
    y ** 3,
    x ** 4,
    x ** 3 * y,
    x * x * y * y,
    x * y ** 3,
    y ** 4,
  ];
  let a = 0,
    b = 0;
  for (let i = 0; i < terms.length; i++) {
    a += terms[i][0] * v[i];
    b += terms[i][1] * v[i];
  }
  return [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000];
}

function elements(g, out) {
  if (!g) return;
  switch (g.type) {
    case 'GeometryCollection':
      for (const v of g.geometries) elements(v, out);
      break;
    case 'MultiPoint':
      for (const p of g.coordinates) out.push([p]);
      break;
    case 'Point':
      out.push([g.coordinates]);
      break;
    case 'LineString':
      out.push(g.coordinates);
      break;
    case 'MultiLineString':
      out.push(...g.coordinates);
      break;
    // If a polygon is published, use its mapped boundary only.
    case 'Polygon':
      out.push(g.coordinates[0]);
      break;
    case 'MultiPolygon':
      for (const geom of g.coordinates) out.push(geom[0]);
      break;
  }
}

function dateOnly(iso) {
  return typeof iso === 'string' &&
    /^\d{4}-\d\d-\d\dT/.test(iso) &&
    Number.isFinite(Date.parse(iso))
    ? iso.slice(0, 10)
    : null;
}

export function normalise(feed) {
  const stamp =
    Date.parse(String(feed?.buildTimestamp).replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) / 1000;
  if (
    !Number.isFinite(stamp) ||
    feed.type !== 'FeatureCollection' ||
    !Array.isArray(feed.features) ||
    feed.features.length > 5000
  )
    throw Error('Invalid VMZ data');
  const rows = [],
    seen = new Set();
  for (const feature of feed.features) {
    const props = feature?.properties,
      id = feature?.id || props?.id;
    const start = dateOnly(feature?.when?.start),
      end = dateOnly(feature?.when?.end);
    if (
      !start ||
      !end ||
      start > end ||
      typeof props?.name !== 'string' ||
      !/^vis-vmz-hb-\d+$/.test(id) ||
      seen.has(id)
    )
      continue;
    const parts = [];
    elements(feature.geometry, parts);
    // Use actual road sections in preference to label pins. Never connect isolated pins.
    const drawn = parts.some((p) => p.length > 1) ? parts.filter((p) => p.length > 1) : parts;
    const paths = drawn
      .map((p) => p.map(project))
      .filter((p) => p.length > 0 && p.every(Boolean));
    if (!paths.length) continue;
    const coords = paths.flat(),
      x = coords.map((v) => v[0]),
      y = coords.map((v) => v[1]);
    const box = [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
    if (box[2] < -100 || box[3] < -100 || box[0] > 46100 || box[1] > 34100) continue;
    const hash = /[?&]cHash=([a-f0-9]{32})\b/i.exec(props.permanentLink || '')?.[1] || '';
    const name = props.name
      .replace(/<[^>]*>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 280);
    if (!name) continue;
    rows.push({ id, hash, name, start, end, paths, box });
    seen.add(id);
  }
  if (feed.features.length > 0 && !rows.length) throw Error('No usable Bremen data');
  return { stamp, rows };
}
