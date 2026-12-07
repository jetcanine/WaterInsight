import { compareVisit } from './proximity.js';
import { bounds, balance, observation, processGroup, validate } from './conditions.js';

// --- Select the view and restore browser preferences ---

const live = document.getElementById('app').dataset.view === 'live';
const { data, weather, report, feeds, locations } = live
  ? await import('./sites.js')
  : await import('./replay-data.js');
const key = 'bremen-v2-' + (live ? 'today' : 'summer25');
const load = (name, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(name)) ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (name, value) => {
  try {
    localStorage.setItem(name, JSON.stringify(value));
  } catch {}
};
const selected = load(key, []);
const visiting = Array.isArray(selected)
  ? selected.filter((id) => data.some((c) => c.id === id))
  : [];
// Keep an explicitly dated snapshot on first load, before checking the providers.
const initial = live ? (await import('./snapshot.js')).snapshot : {};
const grid = initial.grid,
  stationKey = 'bremen-dwd-v2',
  modelKey = 'bremen-icon-v2';
let station = initial.station;
const nowSec = () => Math.floor(Date.now() / 1000);
if (live) {
  const old = load(modelKey, []);
  if (Array.isArray(old))
    grid.forEach((row, i) => {
      if (validate(old[i]) && old[i].time > row.time && old[i].time <= nowSec() + 900)
        grid[i] = old[i];
    });
  const saved = load(stationKey, null);
  if (
    saved &&
    Number.isFinite(saved.time) &&
    saved.time > station.time &&
    saved.time <= nowSec() + 900 &&
    Number.isFinite(saved.temp) &&
    [saved.rh, saved.wind, saved.rain].every((x) => x === null || Number.isFinite(x))
  )
    station = saved;
}

const clock = (time, year = false) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin',
    day: 'numeric',
    month: 'short',
    ...(year ? { year: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(time * 1000)
    .replace(',', ' ·');
const localDay = (t) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin',
    month: 'short',
    day: 'numeric',
  }).format(t * 1000);
const iso = (t) => new Date(t * 1000).toISOString();
const okGroups = [false, false, false];
let stationOK = false,
  busy = false,
  checkingModel = false,
  checkedWeather = 0,
  checkedStation = 0;
const timely = (t, minutes) => {
  const elapsed = nowSec() - t;
  return elapsed >= -900 && elapsed < minutes * 60;
};
const fresh = (z) => okGroups[Math.floor(z / 8)] && timely(grid[z].time, 180);
const stationFresh = () => stationOK && timely(station.time, 90);
const reading = (n, u) => (n === null ? 'Unavailable' : f(n) + u);
document.querySelectorAll('.period a').forEach((a) =>
  a.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (!a.hasAttribute('aria-current')) window.location.assign(a.href);
  }),
);
const $ = (s) => document.getElementById(s),
  G = $('geography'),
  map = $('map'),
  NS = 'http://www.w3.org/2000/svg';

// --- Map and toolbar icons ---

const icons = {
  works: 'M3 20h18M5 20l5.5-16a1.6 1.6 0 0 1 3 0L19 20M9 9h6m-8 6h10',
  settings:
    'M4 7h7m4 0h5M4 17h3m4 0h9M15 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M11 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  map: 'M3 5l6-2 6 3 6-2v15l-6 2-6-3-6 2z M9 3v15M15 6v15',
  list: 'M9 6h12M9 12h12M9 18h12M3 5l1 1 2-2M3 11l1 1 2-2M3 17l1 1 2-2',
  flask: 'M9 3h6M10 3v6L4 19q-.5 2 2 2h12q2.5 0 2-2l-6-10V3M8 14h8',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9.2 9a2.9 2.9 0 1 1 4.3 2.7q-1.5.7-1.5 2.3M12 17h.01',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-8h.01',
  layers: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  drop: 'M12 2C9.5 6 4.5 10.3 4.5 15a7.5 7.5 0 0 0 15 0C19.5 10 14.5 5.6 12 2Z',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  tree: 'M12 22v-5M8 18a4 4 0 0 1-2.3-7.25A4.6 4.6 0 0 1 8 5.6a4.2 4.2 0 0 1 8 0 4.6 4.6 0 0 1 2.3 5.15A4 4 0 0 1 16 18Z',
  tree2:
    'M12 22v-8m0 3-4-3m4 1 3-3m-3 9C6 20 2 16 3 5c12-2 15 7 9 16Zm1-11q2-7 9-7 0 11-7 12',
  right: 'M9 5l7 7-7 7',
  left: 'M15 5l-7 7 7 7',
  down: 'M6 9l6 6 6-6',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  close: 'M6 6l12 12M6 18 18 6',
  tick: 'M4 12l5 5L20 6',
  fit: 'M3 9V4a1 1 0 0 1 1-1h5M15 3h5a1 1 0 0 1 1 1v5M21 15v5a1 1 0 0 1-1 1h-5M9 21H4a1 1 0 0 1-1-1v-5',
  rain: 'M5 15a4.5 4.5 0 0 1 .8-8.8A6.3 6.3 0 0 1 18 8a4 4 0 0 1 1.5 7.5M8 14l-1 3m5-3-2 6m6-6-1 3',
  sun: 'M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
  alert: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 7v6m0 4h.01',
  add: 'M4 5h12M4 11h9M4 17h7M18 13v8m-4-4h8',
  locate: 'M3 10l18-7-7 18-3-8z',
  zoom: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5M7 10.5h7m-3.5-3.5v7',
};

function icon(k, n = 18) {
  return (
    '<svg aria-hidden="true" xmlns="' +
    NS +
    '" width="' +
    n +
    '" height="' +
    n +
    ('" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" ' +
      'stroke-linejoin="round" stroke-width="1.85"><path d="') +
    icons[k] +
    '"/></svg>'
  );
}

document
  .querySelectorAll('[data-icon]')
  .forEach((e) =>
    e.insertAdjacentHTML(
      'afterbegin',
      icon(e.dataset.icon, { demo: 15, info: 19, prevCell: 16, nextCell: 16 }[e.id] || 18),
    ),
  );
const groups = [
  ['Check today', '#ed604e', '#ffefea', '#a12b20', '#ffdbd0', 'alert'],
  ['Within 24h', '#f6a044', '#fff2e2', '#924806', '#ffdfb8', 'clock'],
  ['Monitor', '#efcf56', '#fff8d9', '#795900', '#ffebaa', 'sun'],
  ['Low priority', '#59b994', '#e7f6ef', '#065b45', '#c5e9d7', 'tick'],
];
const layers = ['Visit priority', 'Young trees', 'Soil coverage', 'Rain in 14 days'],
  keys = ['layers', 'tree', 'drop', 'rain'];
const palettes = [
  groups,
  [
    ['1–5 trees', '#a8dac5'],
    ['6–15', '#60b89f'],
    ['16–30', '#198375'],
    ['31+', '#0b514d'],
  ],
  [
    ['DWD soil model', '#288a82'],
    ['Weather only', '#db984b'],
  ],
  [
    ['< 5 mm', '#dfcdb1'],
    ['5–15', '#91d2de'],
    ['15–30', '#459ebf'],
    ['30+ mm', '#255e92'],
  ],
];
if (live) {
  layers.push('Construction');
  keys.push('works');
  palettes.push([
    ['None', '#d0dcd8'],
    ['1–4 trees', '#ae95e4'],
    ['5+ trees', '#6945b7'],
  ]);
  layers[2] = 'Rain outlook · 48h';
  layers[3] = 'Rain · past 14 days';
  palettes[2] = [
    ['< 2 mm', '#dbddde'],
    ['2–10', '#82c6dd'],
    ['10–12', '#3686b6'],
    ['12+ mm', '#19487a'],
  ];
  palettes[3] = [
    ['< 3 mm', '#dacea9'],
    ['3–10', '#8bcbdc'],
    ['10–30', '#408fb7'],
    ['30+ mm', '#235888'],
  ];
}

let active = data.find((t) => t.id === 'N-24'),
  day = 51,
  layer = 0,
  only = false,
  timer = null,
  mode = 'map',
  tab = 'all',
  saved = new Set(visiting),
  ranked = [],
  W,
  H,
  unit,
  k = 1,
  cx = 23,
  cy = 16.5,
  ox,
  oy,
  pan = null,
  chartMode = live ? 'rain' : 'soil';
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)),
  fmt = (d) => {
    if (live) return localDay(active.s0.w.cut + (d - day + 1) * 86400);
    let z = new Date(Date.UTC(2025, 5, d));
    return z.getUTCDate() + ' ' + ['May', 'Jun', 'Jul', 'Aug', 'Sep'][z.getUTCMonth() - 4];
  },
  treeText = (n) => n + (n === 1 ? ' tree' : ' trees');
const f = (x) => (Math.round((Number(x) + 1e-8) * 10) / 10).toFixed(1),
  mm = (x) => f(x) + ' mm',
  pct = (x) => f(x) + '%';
const works = live
  ? (await import('./construction.js')).createWorks({
      data,
      clock,
      load,
      write,
      icon,
      treeText,
      change: refresh,
      openList: workList,
      jump(c) {
        active = c;
        only = false;
        layer = 4;
        if (mode === 'list') view(false);
        centerActive();
        k = clamp(230 / (unit / k), 6, 28);
        drawCells();
        drawInfo();
        if (innerWidth < 800) window.scrollTo(0, 0);
      },
    })
  : null;

// --- Layers and visit list filters ---

function workList() {
  tab = 'works';
  view(true);
}

function rowsForTab() {
  return tab === 'all'
    ? ranked
    : tab === 'works'
      ? ranked.filter((c) => c.works.count > 0)
      : ranked.filter((c) => saved.has(c.id));
}

function changeLayer(n) {
  layer = n;
  only = false;
  menu(false);
  if (layer === 4 && !active.works.count && works.totals.areas) {
    active = ranked.find((c) => c.works.count);
    if (k > 1) centerActive();
  }
  drawCells();
  drawInfo();
}

if (live) {
  $('worksMap').onclick = () => {
    menu(false);
    if (layer === 4) works.open(active);
    else changeLayer(4);
  };
  $('onWorks').onclick = () => {
    tab = 'works';
    drawList();
  };
}

// --- Translate live and simulated data into the same map state ---

function state(cell, dayIndex) {
  if (live) return balance(grid[cell.zone]);

  // The simulation slider starts at 1. The seven values follow DailyEstimate in ml/model.py.
  const [rain14, gap, soil, soil48, level, wl, sl] = cell.v[dayIndex - 1];
  return { rain14, gap, soil, soil48, level, wl, sl };
}

data.forEach((c, i) => {
  c.i = i;
  c.el = document.createElementNS(NS, 'rect');
  Object.entries({
    x: c.x + 0.016,
    y: c.y + 0.016,
    width: 0.968,
    height: 0.968,
    rx: 0.065,
    stroke: '#ffffff',
    'fill-opacity': '.78',
    'stroke-width': '.8',
    'vector-effect': 'non-scaling-stroke',
    class: 'gcell',
    'data-i': i,
    role: 'button',
  }).forEach(([a, b]) => c.el.setAttribute(a, b));
  $('cells').appendChild(c.el);
});
const labels = [
  ['Blumenthal', 11.9, 10.0],
  ['Vegesack', 15.6, 11.4],
  ['Burglesum', 20, 12.12],
  ['Gröpelingen', 24.1, 16.6],
  ['Blockland', 27.5, 14.2],
  ['Borgfeld', 34.4, 16.45],
  ['Walle', 25.5, 19.1],
  ['Bremen', 27.75, 21.93],
  ['Hemelingen', 33.55, 24.45],
  ['Huchting', 23.25, 24.8],
  ['Obervieland', 29.35, 26.05],
  ['Osterholz', 37.6, 24.05],
  ['Oberneuland', 36.8, 20.0],
  ['Weser', 17.3, 14.2],
  ['Strom', 20.5, 21.3],
  ['Horn-Lehe', 32.7, 18.75],
  ['Vahr', 32.4, 21.5],
  ['Findorff', 27.75, 19.7],
  ['Schwachhausen', 29.75, 20.8],
  ['Neustadt', 26.85, 23.0],
  ['Woltmershausen', 24.95, 21.45],
];

// --- Map geometry, labels, panning and zoom ---

function renderMap() {
  W = map.clientWidth;
  H = map.clientHeight;
  if (!W || !H) return;
  let narrow = W < 620;
  unit = Math.min((W - (narrow ? 25 : 78)) / 32, (H - (narrow ? 113 : 149)) / 23) * k;
  if (unit < 1) unit = 1;
  ox = W / 2 - cx * unit;
  oy = H / 2 - cy * unit + (narrow ? -1 : 0);
  $('world').setAttribute(
    'transform',
    'translate(' + ox + ' ' + oy + ') scale(' + unit + ')',
  );
  let sx = ox + (active.x + 0.5) * unit,
    sy = oy + (active.y + 0.5) * unit,
    cs = unit;
  let dense = unit > 54,
    tiny = unit < 16;
  let names = '',
    nt = [];
  for (let [label, x, y] of labels) {
    let u = ox + x * unit,
      v = oy + y * unit,
      city = label === 'Bremen',
      river = label === 'Weser';
    let size = city ? (tiny ? 13 : 20) : tiny ? 9 : unit < 22 ? 10.5 : 12.5;
    if (u < -50 || u > W + 50 || v < 0 || v > H) continue;
    if (!dense && (label === 'Horn-Lehe' || labels.findIndex((a) => a[0] === label) > 15))
      continue;
    if (
      unit < 21 &&
      ![
        'Bremen',
        'Vegesack',
        'Blockland',
        'Osterholz',
        'Walle',
        'Huchting',
        'Burglesum',
        'Weser',
      ].includes(label)
    )
      continue;
    if (
      Math.abs(u - sx) < (tiny ? 58 : 95) &&
      v > sy - cs * 0.5 - 54 &&
      v < sy + cs * 0.55 + 8
    )
      continue;
    if (label === active.name && k < 3) continue;
    if (
      nt.some(
        ([nx, ny, nw]) =>
          Math.abs(v - ny) < size * 1.2 &&
          Math.abs(nx - u) < (nw + label.length * size * 0.56) / 2 + 4,
      )
    )
      continue;
    nt.push([u, v, label.length * size * 0.56]);
    names +=
      '<text x="' +
      u +
      '" y="' +
      v +
      '" text-anchor="middle" font-weight="' +
      (city ? 700 : river ? 400 : 700) +
      '" font-size="' +
      size +
      '" fill="' +
      (city ? '#243c3a' : river ? '#4188a1' : '#445851') +
      '" stroke="#ffffff" stroke-opacity=".93" paint-order="stroke" stroke-width="' +
      (city ? 4 : 3) +
      '" stroke-linejoin="round" ' +
      (river
        ? 'font-style="italic" letter-spacing="2" transform="rotate(26 ' + u + ' ' + v + ')"'
        : '') +
      '>' +
      label +
      '</text>';
  }
  $('names').innerHTML = names;
  let pin =
    '<rect x="' +
    (sx - 0.5 * cs - 2) +
    '" y="' +
    (sy - 0.5 * cs - 2) +
    '" width="' +
    (cs + 4) +
    '" height="' +
    (cs + 4) +
    '" rx="4" fill="none" stroke="#fff" stroke-width="5"/><rect x="' +
    (sx - 0.5 * cs - 2) +
    '" y="' +
    (sy - 0.5 * cs - 2) +
    '" width="' +
    (cs + 4) +
    '" height="' +
    (cs + 4) +
    '" rx="4" fill="none" stroke="#123d35" stroke-width="2.8"/>';
  if (cs < 102 && sx > -1 && sx < W && sy > 0 && sy < H) {
    let txt = active.name,
      bw = Math.max(84, txt.length * (tiny ? 6 : 7.3) + 32),
      bh = tiny ? 26 : 34,
      bx = clamp(sx - bw / 2, 8, W - bw - 8),
      below = sy < 110,
      by = below ? sy + cs / 2 + 11 : sy - cs / 2 - bh - 12,
      tip = below ? by : by + bh;
    pin +=
      '<path fill="#123d35" d="M' +
      (sx - 7) +
      ' ' +
      tip +
      ' l7 ' +
      (below ? -8 : 8) +
      ' 7 ' +
      (below ? 8 : -8) +
      'z"/><rect x="' +
      bx +
      '" y="' +
      by +
      '" width="' +
      bw +
      '" height="' +
      bh +
      '" rx="8" fill="#123d35"/><text x="' +
      (bx + bw / 2) +
      '" y="' +
      (by + bh / 2 + (tiny ? 3.6 : 4.5)) +
      '" text-anchor="middle" font-size="' +
      (tiny ? 10.5 : 13) +
      '" font-weight="700" fill="white">' +
      txt +
      '</text>';
  }
  $('pin').innerHTML = pin;
  if (live) works.paint(layer === 4, cs);
  $('trees').innerHTML =
    cs > 62
      ? data
          .filter(
            (c) =>
              (!only || c.s0.level === 0) &&
              (c.x + 1) * unit + ox > 0 &&
              c.x * unit + ox < W &&
              (c.y + 1) * unit + oy > 0 &&
              c.y * unit + oy < H,
          )
          .map((c) =>
            c.pts
              .map(
                ([x, y], idx) =>
                  '<circle cx="' +
                  (c.x + x / 1000) +
                  '" cy="' +
                  (c.y + y / 1000) +
                  '" r="' +
                  (unit > 120 ? 3.8 : 2.5) / unit +
                  '" stroke="white" stroke-width="' +
                  1.2 / unit +
                  '" fill="' +
                  (layer === 4 && c.works.marked.has(idx) ? '#6426ae' : '#083f34') +
                  '"/>',
              )
              .join(''),
          )
          .join('')
      : '';
  let km = unit < 20 ? 5 : unit < 55 ? 2 : unit < 105 ? 1 : unit < 250 ? 0.5 : 0.2;
  $('scale').style.width = km * unit + 'px';
  $('scale').innerHTML = '<span>' + (km >= 1 ? km + ' km' : km * 1000 + ' m') + '</span>';
  $('plus').disabled = k >= 28;
  $('minus').disabled = k <= 1;
}

function fit() {
  k = 1;
  cx = 23;
  cy = 16.5;
  renderMap();
}

function centerActive() {
  cx = active.x + 0.5;
  cy = active.y + 0.5;
}

function zoom(f, x, y) {
  const old = k;
  k = clamp(k * f, 1, 28);
  if (k === 1) {
    fit();
    return;
  }
  if (x != null) {
    cx += ((x - W * 0.5) / unit) * (1 - old / k);
    cy += ((y - H * 0.5) / unit) * (1 - old / k);
  } else if (old === 1) centerActive();
  bound();
  renderMap();
}

function bound() {
  cx = clamp(cx, 6, 39);
  cy = clamp(cy, 5, 29);
}

function drawCells() {
  data.forEach((c) => {
    const id =
      layer === 4
        ? c.works.count >= 5
          ? 2
          : c.works.count
            ? 1
            : 0
        : layer === 0
          ? c.s0.level
          : layer === 1
            ? c.n <= 5
              ? 0
              : c.n <= 15
                ? 1
                : c.n <= 30
                  ? 2
                  : 3
            : layer === 2
              ? live
                ? c.s0.p48 < 2
                  ? 0
                  : c.s0.p48 < 10
                    ? 1
                    : c.s0.p48 < 12
                      ? 2
                      : 3
                : c.s
                  ? 0
                  : 1
              : c.s0.rain14 < (live ? 3 : 5)
                ? 0
                : c.s0.rain14 < (live ? 10 : 15)
                  ? 1
                  : c.s0.rain14 < 30
                    ? 2
                    : 3;
    c.el.setAttribute('fill', palettes[layer][id][1]);
    c.el.setAttribute('fill-opacity', only && c.s0.level !== 0 ? 0.06 : 0.79);
    c.el.style.pointerEvents = only && c.s0.level !== 0 ? 'none' : 'auto';
    c.el.setAttribute('stroke-opacity', only && c.s0.level !== 0 ? 0.25 : 1);
    c.el.setAttribute(
      'aria-label',
      c.name +
        ' ' +
        c.id +
        ', ' +
        treeText(c.n) +
        ', ' +
        groups[c.s0.level][0] +
        (layer === 4 ? ', ' + works.reasons(c) : ''),
    );
    c.el.setAttribute('tabindex', c === active ? '0' : '-1');
  });
  $('legend').innerHTML = palettes[layer]
    .map((r) => '<span><i style="background:' + r[1] + '"></i>' + r[0] + '</span>')
    .join('');
  let count = data.filter((c) => c.s0.level === 0).length;
  $('filter').disabled = count === 0;
  $('filter').innerHTML =
    '<i class="marker"></i><span><b>' +
    count +
    '</b> cells to check today</span>' +
    (only ? icon('close', 14) : '');
  $('filter').classList.toggle('active', only);
  $('filter').setAttribute('aria-pressed', String(only));
  $('filter').title = only ? 'Show all priorities' : 'Highlight cells to check today';
  $('filter').hidden = layer !== 0 && layer !== 4;
  if (count === data.length) {
    $('filter').innerHTML =
      '<i class="marker"></i> All ' + data.length + ' · View order ' + icon('right', 13);
    $('filter').title = 'Every cell is in the highest tier. Show the ranked list.';
  }
  if (!count) {
    $('filter').innerHTML =
      '<i class="marker" style="background:#198164"></i><span>0 of ' +
      data.length +
      ' to check today</span>';
    $('filter').title = 'No cell reaches the highest tier for this date.';
  }
  if (live) works.mapButtons(layer === 4);
  $('layerBtn').innerHTML =
    icon(keys[layer]) + '<span>' + layers[layer] + '</span>' + icon('down', 16);
  $('menu').innerHTML = layers
    .map(
      (v, i) =>
        '<button data-l="' +
        i +
        '" class="' +
        (layer === i ? 'active' : '') +
        '">' +
        icon(keys[i], 16) +
        v +
        (layer === i ? icon('tick', 15) : '') +
        '</button>',
    )
    .join('');
  renderMap();
}

// --- Rainfall, water balance and soil history ---

function chart() {
  const c = active,
    s = c.s0,
    w = live ? s.w : weather[day - 1],
    hasSoil = live ? w.soil.every(Number.isFinite) : !!c.s,
    useSoil = hasSoil && chartMode === 'soil';
  const vals = live
    ? (useSoil ? w.soil : w.rain).slice(0, 14)
    : (useSoil ? c.soil : c.rain).slice(day - 1, day + 13);
  const future = useSoil ? [s.soil48] : live ? w.rain.slice(14) : [w.p1, w.p2];
  const ceiling = useSoil
    ? Math.ceil((Math.max(live ? 40 : 80, ...vals, ...future) + 0.001) / 20) * 20
    : Math.max(4, Math.ceil(Math.max(...vals, ...future) / 4) * 4);
  const X = (i) => 36 + 18.33 * i,
    Y = (v) => 104 - (75 * v) / ceiling;
  $('plotTitle').textContent = useSoil
    ? live
      ? 'Soil moisture'
      : 'Soil water under grass'
    : live
      ? 'Precipitation'
      : 'Rain near the trees';
  $('chartSwap').hidden = !hasSoil;
  $('chartSwap').textContent = useSoil ? 'Show rain' : 'Show soil';
  let t =
    '<svg class="plot" xmlns="' +
    NS +
    '" viewBox="0 0 333 131" role="img" aria-label="' +
    (useSoil
      ? (live ? 'ICON soil water ' : 'DWD model ') +
        pct(s.soil) +
        ', 48-hour estimate ' +
        pct(s.soil48)
      : 'Past 14 days ' + mm(s.rain14) + ', 48-hour forecast ' + mm(live ? s.p48 : w.p48)) +
    ('"><defs><linearGradient id="grad" x1="0" x2="0" y1="0" y2="1">' +
      '<stop stop-color="#78c7aa" stop-opacity=".4"/>' +
      '<stop offset="1" stop-color="#78c7aa" stop-opacity=".03"/></linearGradient>' +
      '</defs><rect x="284" y="23" width="44" height="81" rx="4" fill="#fcf3e9"/>');
  for (const z of [0, ceiling / 2, ceiling])
    t +=
      '<path d="M32 ' +
      Y(z) +
      'H327" stroke="#dbe5df" stroke-dasharray="' +
      (z ? '3 3' : 'none') +
      '"/><text x="26" y="' +
      (Y(z) + 3.5) +
      '" text-anchor="end">' +
      z +
      (useSoil ? '%' : '') +
      '</text>';
  t +=
    '<text x="32" y="12" style="fill:#49685d;font-size:10.4px">' +
    (live
      ? useSoil
        ? 'ICON · 9–27 cm · vol. %'
        : 'ICON · mm per 24 hours'
      : useSoil
        ? 'DWD model · 0–60 cm'
        : 'DWD radar · mm per day') +
    '</text><text x="327" y="12" text-anchor="end" style="fill:#a25a2f">48h forecast</text>';
  if (useSoil) {
    const line = vals.map((v, i) => (i ? 'L' : 'M') + X(i) + ' ' + Y(v)).join(' ');
    t +=
      '<path d="' +
      line +
      'V104H36Z" fill="url(#grad)"/><path d="' +
      line +
      '" stroke="#13836a" stroke-width="2.4" stroke-linejoin="round" fill="none"/><path d="M' +
      X(13) +
      ' ' +
      Y(s.soil) +
      ' L' +
      X(15) +
      ' ' +
      Y(s.soil48) +
      '" stroke="#cf6034" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="3 4" fill="none"/>';
    vals.forEach(
      (v, i) =>
        (t +=
          '<circle cx="' +
          X(i) +
          '" cy="' +
          Y(v) +
          '" r="' +
          (i === 13 ? 3.6 : 2.2) +
          '" fill="#09745c" stroke="white" stroke-width=".8"><title>' +
          fmt(day - 14 + i) +
          ' · ' +
          pct(v) +
          '</title></circle>'),
    );
    t +=
      '<circle cx="' +
      X(15) +
      '" cy="' +
      Y(s.soil48) +
      '" r="3.6" fill="#c9542c" stroke="#fff" stroke-width="1"><title>' +
      fmt(day + 1) +
      ' forecast · ' +
      pct(s.soil48) +
      '</title></circle>';
    let yy = clamp(Y(s.soil) - 24, 17, 81);
    t +=
      '<rect x="' +
      (X(13) - 43) +
      '" y="' +
      yy +
      '" width="45" height="17" rx="5" fill="#155b49"/><text x="' +
      (X(13) - 20.5) +
      '" y="' +
      (yy + 11.8) +
      '" fill="white" text-anchor="middle" style="fill:white;font-size:10px;font-weight:700">' +
      pct(s.soil) +
      '</text>';
  } else {
    vals
      .concat(future)
      .forEach(
        (v, i) =>
          (t +=
            '<rect x="' +
            (X(i) - 6.1) +
            '" y="' +
            Y(v) +
            '" width="12.2" height="' +
            Math.max(0, 104 - Y(v)) +
            '" rx="2" fill="' +
            (i > 13 ? '#d87942' : '#328b9e') +
            '"><title>' +
            fmt(day - 14 + i) +
            ' · ' +
            mm(v) +
            (i > 13 ? ' forecast' : '') +
            '</title></rect>'),
      );
  }
  for (let i of [0, 5, 10, 15])
    t +=
      '<text x="' + X(i) + '" y="122" text-anchor="middle">' + fmt(day - 14 + i) + '</text>';
  $('plot').innerHTML = t + '</svg>';
  if (live) {
    $('quality').innerHTML =
      icon('info', 14) +
      '<span>' +
      (useSoil
        ? 'Modelled water by volume at 9–27 cm. Check the soil at the roots.'
        : 'Each bar covers 24 hours. Orange shows the next 48 hours. Nearby cells share weather estimates.') +
      '</span>';
  } else
    $('quality').innerHTML =
      icon('info', 14) +
      '<span>' +
      (useSoil
        ? 'Modelled water available under grass. Check the actual soil around the roots.'
        : c.s
          ? 'Local radar history and a regional rain outlook.'
          : 'Weather only. DWD has no soil value here. Check the roots on site.') +
      '</span>';
}

$('chartSwap').onclick = () => {
  chartMode = chartMode === 'soil' ? 'rain' : 'soil';
  chart();
};

// --- Selected cell details ---

function drawInfo() {
  let c = active,
    s = c.s0,
    a = groups[s.level];
  $('cellId').textContent = 'Cell ' + c.id + '  ·  1 km²';
  $('area').textContent = c.name;
  $('subline').innerHTML =
    icon('tree', 17) +
    '<span><b>' +
    c.n +
    '</b> young street ' +
    (c.n === 1 ? 'tree' : 'trees') +
    '</span><button id="toTrees">' +
    (k >= 6 ? 'City view' : 'View trees') +
    icon(k >= 6 ? 'fit' : 'zoom', 15) +
    '</button>';
  $('toTrees').onclick = () => {
    if (k >= 6) fit();
    else {
      centerActive();
      k = clamp(202 / (unit / k), 6, 28);
      renderMap();
    }
    drawInfo();
    if (innerWidth < 800) window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  if (live) {
    const current = fresh(c.zone);
    $('basis').textContent = current ? 'Weather model' : 'Saved weather';
    $('basis').classList.toggle('gap', !current);
    const reason =
      s.gap >= 0
        ? 'Estimated water loss exceeds precipitation by ' +
          mm(s.gap) +
          ' over the past 14 days and the 48-hour outlook.'
        : 'Precipitation exceeds estimated water loss by ' +
          mm(-s.gap) +
          ' across the past 14 days and the 48-hour outlook.';
    $('notice').style.background = a[2];
    $('notice').style.color = a[3];
    $('notice').innerHTML =
      '<div class="disc" style="background:' +
      a[4] +
      '">' +
      icon(a[5], 20) +
      '</div><div><h2>' +
      a[0] +
      '</h2><p style="color:' +
      a[3] +
      '">' +
      reason +
      '</p></div>';
    $('reasons').innerHTML = [
      ['rain', 'Precipitation · 14 days', mm(s.rain14)],
      ['sun', 'Reference loss · 14 days', mm(s.et14)],
      ['clock', 'Rain outlook · 48 hours', mm(s.p48)],
      ['drop', 'Soil moisture · 9–27 cm', reading(s.soil, '% vol.')],
    ]
      .map(
        (r) =>
          '<div class="datum">' +
          icon(r[0], 18) +
          r[1] +
          '<strong>' +
          r[2] +
          '</strong></div>',
      )
      .join('');
  } else {
    const w = weather[day - 1];
    $('basis').textContent = c.s ? 'Weather + soil' : 'Weather only';
    $('basis').classList.toggle('gap', !c.s);
    const soilDecides = c.s && s.sl < s.wl;
    let reason = soilDecides
      ? 'The 48-hour soil forecast under grass is ' +
        pct(s.soil48) +
        '. Check the roots on site.'
      : s.gap > 0
        ? 'The past 14 days and the 2-day outlook show a water shortfall of ' +
          mm(s.gap) +
          '.'
        : 'Rain covers the estimated reference water loss across the past 14 days and 2-day outlook.';
    if (s.sl === 0 && s.wl === 0)
      reason =
        'A ' +
        mm(s.gap) +
        ' weather shortfall coincides with a low soil forecast of ' +
        pct(s.soil48) +
        '.';
    $('notice').style.background = a[2];
    $('notice').style.color = a[3];
    $('notice').innerHTML =
      '<div class="disc" style="background:' +
      a[4] +
      '">' +
      icon(a[5], 20) +
      '</div><div><h2>' +
      a[0] +
      '</h2><p style="color:' +
      a[3] +
      '">' +
      reason +
      '</p></div>';
    $('reasons').innerHTML = [
      ['rain', 'Local rain · past 14 days', mm(s.rain14)],
      ['sun', 'Reference loss · 14 days', mm(w.et14)],
      ['clock', 'Rain outlook · 48 hours', mm(w.p48)],
      ['drop', 'Soil forecast · 48 hours', c.s ? pct(s.soil48) : 'Unavailable'],
    ]
      .map(
        (r) =>
          '<div class="datum">' +
          icon(r[0], 18) +
          r[1] +
          '<strong>' +
          r[2] +
          '</strong></div>',
      )
      .join('');
  }
  if (live) works.panel(c, layer === 4, a[0]);
  if (layer !== 4) chart();

  const on = saved.has(c.id);
  $('save').innerHTML =
    icon(on ? 'tick' : 'add', 19) + (on ? 'Added to visit list' : 'Add to visit list');
  $('save').classList.toggle('added', on);
  $('save').title = on ? 'Remove from visit list' : 'Save this cell';
  $('save').setAttribute('aria-pressed', String(on));
  $('savedCount').textContent = saved.size;
}

function refresh() {
  data.forEach((c) => (c.s0 = state(c, day)));
  const priorityWorks = live && works.current();
  ranked = [...data].sort((a, b) => compareVisit(a, b, priorityWorks));
  if (live) {
    showFeeds();
    if (only && active.s0.level !== 0) only = false;
  } else {
    $('dateText').textContent = fmt(day) + ' 2025';
    $('day').value = day;
    $('day').setAttribute('aria-valuetext', fmt(day) + ' 2025');
    $('day').style.setProperty('--played', ((day - 1) / 91) * 100 + '%');
    $('prevDay').disabled = day === 1;
    $('nextDay').disabled = day === 92;
  }
  drawCells();
  drawInfo();
  if (mode === 'list') drawList();
}

// --- Visit list and saved selections ---

function drawList() {
  $('savedCount').textContent = saved.size;
  $('mine').textContent = 'Saved (' + saved.size + ')';
  let rows = rowsForTab();
  $('getcsv').disabled = !rows.length;
  $('ranked').classList.toggle('on', tab === 'all');
  $('mine').classList.toggle('on', tab === 'saved');
  const label = live
    ? (grid.every((_, i) => fresh(i))
        ? 'Live'
        : checkingModel
          ? 'Updating'
          : 'Includes saved data') +
      ' · ' +
      localDay(Math.min(...grid.map((w) => w.cut)))
    : fmt(day);
  $('queueSub').textContent =
    label +
    ' · ' +
    rows.length +
    (rows.length === 1 ? ' cell' : ' cells') +
    ' · ' +
    treeText(rows.reduce((n, t) => n + t.n, 0)) +
    '. Urgent cells come first, then those with more young trees.';
  if (ranked.at(-1).s0.level === 0)
    $('queueSub').textContent =
      label +
      ' · All ' +
      data.length +
      (' cells are in the highest tier. The list puts cells with more young trees first, ' +
        'then those with a larger water shortfall. Verify conditions before watering.');
  if (live) {
    $('onWorks').classList.toggle('on', tab === 'works');
    $('onWorks').textContent =
      'Near works' + (works.available ? ' (' + works.totals.areas + ')' : '');
    $('queueSub').textContent =
      label +
      ' · ' +
      rows.length +
      (rows.length === 1 ? ' cell' : ' cells') +
      ' · ' +
      (tab === 'works'
        ? treeText(works.totals.trees) + ' within ' + works.radius + ' m of works'
        : treeText(rows.reduce((n, t) => n + t.n, 0))) +
      '. ' +
      (works.current()
        ? 'Weather tier first, then the number of trees near roadworks.'
        : works.label() + ' roadworks data. Only weather and tree counts set the order.');
  }
  $('qrows').innerHTML = rows.length
    ? rows
        .map(
          (c, i) =>
            '<div class="qitem"><button class="jump" data-open="' +
            c.i +
            '"><span class="idx">' +
            (i + 1) +
            '</span><i class="marker" style="background:' +
            groups[c.s0.level][1] +
            '"></i><span class="qname">' +
            c.name +
            ' · ' +
            c.id +
            '<small>' +
            groups[c.s0.level][0] +
            ' · ' +
            treeText(c.n) +
            '</small>' +
            (live && c.works.count
              ? '<small class="nearWork">' +
                c.works.count +
                ' near roadworks · ' +
                works.radius +
                ' m</small>'
              : '') +
            '</span></button><button data-save="' +
            c.i +
            '" class="mark ' +
            (saved.has(c.id) ? 'on' : '') +
            '" aria-label="' +
            (saved.has(c.id) ? 'Remove ' : 'Add ') +
            c.id +
            '" title="' +
            (saved.has(c.id) ? 'Remove' : 'Save') +
            '">' +
            icon(saved.has(c.id) ? 'tick' : 'plus', 17) +
            '</button></div>',
        )
        .join('')
    : tab === 'works'
      ? '<div class="blank"><h3>' +
        (works.available ? 'No matching cells' : 'Schedule unavailable') +
        '</h3><p>' +
        (works.available
          ? 'No registered tree is within ' + works.radius + ' m of scheduled work.'
          : 'Refresh to check the VMZ feed again.') +
        '</p><button class="primary" id="browse">Browse priorities</button></div>'
      : '<div class="blank"><h3>No saved cells yet</h3>' +
        '<p>Choose a priority cell and add it to your list. Selections stay in this ' +
        'browser.</p><button class="primary" id="browse">Browse priorities</button></div>';
}

function view(list) {
  stop();
  mode = list ? 'list' : 'map';
  $('pane').hidden = list;
  $('queue').hidden = !list;
  document.body.classList.toggle('listmode', list);
  $('mapTab').classList.toggle('on', !list);
  $('queueTab').classList.toggle('on', list);
  if (list) {
    drawList();
    $('queue').scrollTop = 0;
  } else {
    drawInfo();
    $('pane').scrollTop = 0;
    renderMap();
  }
  if (innerWidth < 800) window.scrollTo(0, 0);
}

function choose(c, fromList = false) {
  active = c;
  if (c.s0.level !== 0) only = false;
  if (k > 1 && (fromList || !inScreen(c))) centerActive();
  if (mode !== 'map') view(false);
  if (fromList && k > 1) centerActive();
  drawCells();
  drawInfo();
  $('tip').hidden = true;
}

function inScreen(c) {
  let x = (c.x + 0.5) * unit + ox,
    y = (c.y + 0.5) * unit + oy;
  return x > 18 && x < W - 30 && y > 55 && y < H - 40;
}

function next(delta) {
  const r = only ? ranked.filter((t) => !t.s0.level) : ranked;
  if (!r.length) return;
  choose(r[(r.indexOf(active) + delta + r.length) % r.length], true);
}

function toggle(c) {
  if (saved.has(c.id)) saved.delete(c.id);
  else saved.add(c.id);
  write(key, [...saved]);
  drawInfo();
  if (mode === 'list') drawList();
}

$('queueTab').onclick = () => {
  tab = layer === 4 ? 'works' : saved.size ? 'saved' : 'all';
  view(mode !== 'list');
};
$('mapTab').onclick = $('closeList').onclick = () => view(false);
$('ranked').onclick = () => {
  tab = 'all';
  drawList();
};
$('mine').onclick = () => {
  tab = 'saved';
  drawList();
};
$('qrows').onclick = (e) => {
  let a = e.target.closest('button');
  if (!a) return;
  if (a.id === 'browse') $('ranked').click();
  else if (a.dataset.open != null) {
    if (tab === 'works') layer = 4;
    choose(data[+a.dataset.open], true);
  } else if (a.dataset.save != null) toggle(data[+a.dataset.save]);
};
$('save').onclick = () => toggle(active);
$('nextCell').onclick = () => {
  stop();
  next(1);
};
$('prevCell').onclick = () => {
  stop();
  next(-1);
};

function menu(show) {
  $('menu').hidden = !show;
  $('layerBtn').setAttribute('aria-expanded', String(show));
}

$('layerBtn').onclick = () => menu($('menu').hidden);
$('menu').onclick = (e) => {
  let b = e.target.closest('[data-l]');
  if (!b) return;
  changeLayer(+b.dataset.l);
};
document.addEventListener('click', (e) => {
  if (!e.target.closest('.mapbuttons')) menu(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('about').open) {
    if (!$('menu').hidden) menu(false);
    else if (mode === 'list') view(false);
  }
});
$('filter').onclick = () => {
  if (layer === 4) {
    workList();
    return;
  }
  if (ranked.at(-1).s0.level === 0) {
    only = false;
    drawCells();
    tab = 'all';
    view(true);
    return;
  }
  only = !only;
  if (only && active.s0.level !== 0 && ranked[0].s0.level === 0) {
    choose(ranked[0], true);
  } else drawCells();
};
$('plus').onclick = () => {
  zoom(1.6);
  drawInfo();
};
$('minus').onclick = () => {
  zoom(1 / 1.6);
  drawInfo();
};
$('fit').onclick = () => {
  fit();
  drawInfo();
};
G.onwheel = (e) => {
  e.preventDefault();
  let p = G.getBoundingClientRect();
  zoom(e.deltaY < 0 ? 1.25 : 0.8, e.clientX - p.left, e.clientY - p.top);
  drawInfo();
};

// --- Pointer and touch controls ---

G.onpointerdown = (e) => {
  if (!e.isPrimary || e.button !== 0) return;
  $('tip').hidden = true;
  pan = {
    x: e.clientX,
    y: e.clientY,
    a: cx,
    b: cy,
    cell: e.target.dataset.i,
    id: e.pointerId,
    moved: false,
  };
  G.setPointerCapture(e.pointerId);
  G.classList.add('held');
};
G.onpointermove = (e) => {
  if (pan && pan.id === e.pointerId) {
    let dx = e.clientX - pan.x,
      dy = e.clientY - pan.y;
    if (Math.hypot(dx, dy) > 4) pan.moved = true;
    if (pan.moved && k > 1) {
      cx = pan.a - dx / unit;
      cy = pan.b - dy / unit;
      bound();
      renderMap();
    }
    return;
  }
  let c = data[e.target.dataset.i],
    t = $('tip');
  if (!c || e.pointerType === 'touch') {
    t.hidden = true;
    return;
  }
  let box = G.getBoundingClientRect();
  t.innerHTML =
    '<b>' +
    c.name +
    ' · ' +
    c.id +
    '</b><span>' +
    treeText(c.n) +
    ' · ' +
    (layer === 4
      ? works.reasons(c)
      : layer === 2
        ? live
          ? mm(c.s0.p48) + ' forecast'
          : c.s
            ? 'Soil model available'
            : 'Weather only'
        : layer === 3
          ? mm(c.s0.rain14)
          : groups[c.s0.level][0]) +
    '</span>';
  t.hidden = false;
  t.style.left = clamp(e.clientX - box.left + 13, 6, W - t.offsetWidth - 6) + 'px';
  t.style.top =
    clamp(e.clientY - box.top - t.offsetHeight - 12, 6, H - t.offsetHeight - 6) + 'px';
};
G.onpointerleave = () => ($('tip').hidden = true);
G.onpointerup = (e) => {
  if (!pan || pan.id !== e.pointerId) return;
  let p = pan;
  pan = null;
  G.classList.remove('held');
  if (!p.moved && p.cell != null) {
    stop();
    choose(data[p.cell]);
  }
};
G.onpointercancel = () => {
  pan = null;
  G.classList.remove('held');
};
G.addEventListener('keydown', (e) => {
  if (['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.key)) {
    e.preventDefault();
    next(['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1);
    active.el.focus({ preventScroll: true });
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    choose(active);
  }
});

// --- Summer simulation timeline ---

function playIcon() {
  let playing = timer !== null;
  $('play').innerHTML =
    '<svg xmlns="' +
    NS +
    '" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="' +
    (playing
      ? 'M6 4h4v16H6zM14 4h4v16h-4z'
      : 'M7 3.8Q7 2.5 8.3 3.3L21 11.2Q22.2 12 21 12.8L8.3 20.7Q7 21.5 7 20.2Z') +
    '"/></svg>';
  $('play').setAttribute('aria-label', playing ? 'Pause simulation' : 'Play simulation');
}

function stop() {
  if (live) return;
  clearInterval(timer);
  timer = null;
  playIcon();
}

function setDay(n) {
  day = clamp(n, 1, 92);
  refresh();
  if (only && active.s0.level !== 0) {
    if (ranked[0].s0.level === 0) {
      active = ranked[0];
      if (k > 1) centerActive();
      drawCells();
      drawInfo();
    } else {
      only = false;
      drawCells();
    }
  }
}

if (!live) {
  $('play').onclick = () => {
    if (timer) {
      stop();
      return;
    }
    if (day >= 92) setDay(1);
    timer = setInterval(() => {
      setDay(day + 1);
      if (day === 92) stop();
    }, 1150);
    playIcon();
  };
  $('day').oninput = (e) => {
    stop();
    setDay(+e.target.value);
  };
  $('prevDay').onclick = () => {
    stop();
    setDay(day - 1);
  };
  $('nextDay').onclick = () => {
    stop();
    setDay(day + 1);
  };
}

const table = (head, rows) =>
  '<table><thead><tr>' +
  head.map((x) => '<th>' + x + '</th>').join('') +
  '</tr></thead><tbody>' +
  rows
    .map((row) => '<tr>' + row.map((x) => '<td>' + x + '</td>').join('') + '</tr>')
    .join('') +
  '</tbody></table>';
const ticks = live ? bounds : report.model.weather,
  stats = report?.results;
$('thresholds').innerHTML = table(
  ['Visit tier', 'Weather shortfall'],
  groups.map((g, i) => [
    '<i class="marker" style="background:' + g[1] + '"></i> ' + g[0],
    i === 0
      ? '≥ ' + mm(ticks[0])
      : i === 3
        ? 'Below ' + mm(ticks[2])
        : mm(ticks[i]) + ' to < ' + mm(ticks[i - 1]),
  ]),
);
if (!live)
  $('results').innerHTML = table(
    ['Mean error', 'Regression', 'Unchanged'],
    [6, 7, 8, 9].map((m, i) => {
      let v = m === 9 ? [stats.model_mae_pp, stats.persist_mae_pp] : stats.monthly_mae_pp[m];
      return [['June', 'July', 'August', 'Summer'][i], v[0].toFixed(2), v[1].toFixed(2)];
    }),
  );

// --- Method, data sources and evaluation ---

function modal(method) {
  if (live) return liveDetail(method);
  stop();
  $('method').hidden = !method;
  $('calculation').hidden = method;
  let c = active,
    s = c.s0,
    w = weather[day - 1];
  $('modalTitle').textContent = method ? 'How the simulation works' : c.name + ' · ' + c.id;
  if (!method) {
    const reading = (x, unit) => (x == null ? 'Incomplete day' : f(x) + ' ' + unit);
    const info = [
      ['Max hourly temperature', reading(w.temp, '°C')],
      ['Mean relative humidity', reading(w.rh, '%')],
      ['Mean wind speed', reading(w.wind, 'm/s')],
      [
        'Rain gauge',
        w.gauge === null ? 'Incomplete (' + w.gaugeH + '/24 hours)' : mm(w.gauge),
      ],
      ['Regional solar energy', reading(w.sun, 'MJ/m²')],
    ];
    $('calculation').innerHTML =
      '<p class="detailSub">' +
      fmt(day) +
      ' 2025 · Visit ' +
      (ranked.indexOf(active) + 1) +
      ' of ' +
      ranked.length +
      '</p><h3>Where the priority comes from</h3>' +
      table(
        ['Water balance', 'Past 14 days', 'Next 48h'],
        [
          ['Reference loss', mm(w.et14), mm(w.e48)],
          ['Rain', mm(s.rain14), mm(w.p48)],
        ],
      ) +
      '<p class="noteBox"><b>' +
      mm(Math.abs(s.gap)) +
      (s.gap >= 0 ? ' shortfall' : ' surplus') +
      ' · ' +
      groups[s.wl][0] +
      ('</b><br>We subtract rain from reference water loss over the combined 16 days. ' +
        'This estimates weather pressure. It does not measure the water a tree needs.</p>') +
      (c.s
        ? '<p class="noteBox"><b>Soil signal · ' +
          groups[s.sl][0] +
          '</b><br>Yesterday’s DWD grass estimate was ' +
          pct(s.soil) +
          '. The regression predicts ' +
          pct(s.soil48) +
          ' by the end of ' +
          fmt(day + 1) +
          '. ' +
          (s.sl < s.wl
            ? 'The soil flag moves this cell up the list.'
            : s.sl === s.wl
              ? 'Both indicators give the same tier.'
              : 'Weather determines the higher tier.') +
          '</p>'
        : '<p class="noteBox unavail"><b>Weather only</b>' +
          '<br>No DWD soil estimate is available in this cell. Missing observations never ' +
          'count as zero. Check local soil before watering.</p>') +
      '<p><b>' +
      groups[s.level][0] +
      ('</b> is an inspection suggestion. Past watering and actual root moisture are ' +
        'unknown. The outlook uses a shared Bremen location, while prior rain varies by ' +
        'tree location.</p>') +
      '<h3>Conditions on ' +
      fmt(day - 1) +
      '</h3>' +
      table(['Bremen 00691 and region', 'UTC day'], info) +
      '<h3>Street trees in this cell</h3>' +
      table(
        ['Planting year', 'Number of trees'],
        c.years.map((v, i) => [String(2021 + i), v]),
      ) +
      ('<p>Totals use unrounded inputs. Small rounding differences are possible. Station ' +
        'observations provide context and do not replace radar data.</p>' +
        '<button id="goMethod">See thresholds, model results and sources</button>');
    $('goMethod').onclick = () => modal(true);
  }
  if (!$('about').open) $('about').showModal();
  $('about').scrollTop = 0;
}

$('calc').onclick = () => modal(false);
$('info').onclick = () => modal(true);
$('getcsv').onclick = () => {
  const rows = rowsForTab();
  if (!rows.length) return;
  const w = live
    ? {
        date:
          'live_' +
          iso(Math.min(...grid.map((x) => x.cut)))
            .slice(0, 13)
            .replace('T', '_') +
          'Z',
      }
    : weather[day - 1];
  const arr = live
    ? exportCurrent(rows)
    : [
        [
          'date',
          'city_rank',
          'cell',
          'area',
          'registered_trees',
          'plantings_2023_24',
          'rain14_mm',
          'et0_14_mm',
          'rain_forecast48_mm',
          'et0_forecast48_mm',
          'projected_deficit_mm',
          'last_dwd_grass_pct',
          'predicted_grass_pct',
          'evidence',
          'visit_priority',
        ],
        ...rows.map((c) => [
          w.date,
          ranked.indexOf(c) + 1,
          c.id,
          c.name,
          c.n,
          c.new,
          c.s0.rain14,
          f(w.et14),
          f(w.p48),
          f(w.e48),
          c.s0.gap,
          c.s0.soil,
          c.s0.soil48,
          c.s ? 'Weather + soil' : 'Weather only',
          groups[c.s0.level][0],
        ]),
      ];
  const raw = arr
    .map((row) => row.map((v) => '"' + String(v ?? '').replaceAll('"', '""') + '"').join(','))
    .join('\r\n');
  let link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob(['\ufeff', raw], { type: 'text/csv;charset=utf-8;' }),
  );
  link.download = 'Bremen_' + tab + '_' + w.date + '.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1500);
};

$('closeInfo').onclick = () => $('about').close();
$('about').onclick = (e) => {
  if (e.target === $('about')) {
    let b = $('about').getBoundingClientRect();
    if (
      e.clientX < b.left ||
      e.clientX > b.right ||
      e.clientY < b.top ||
      e.clientY > b.bottom
    )
      $('about').close();
  }
};

// --- Live observations and update status ---

function showFeeds() {
  const count = grid.filter((_, i) => fresh(i)).length,
    all = count === 24;
  const obs = stationFresh(),
    cut = Math.min(...grid.map((r) => r.time));
  const status = checkingModel
    ? 'Checking weather…'
    : all
      ? 'Live weather · 24 locations'
      : count
        ? 'Mixed data · ' + count + ' of 24 live'
        : 'Saved weather · 24 locations';
  $('feedTitle').textContent = status;
  $('feedTitle').classList.toggle('old', !all && !checkingModel);
  $('feedSub').textContent =
    (all ? 'Model' : 'Saved') + ' · ' + clock(cut, !timely(cut, 60 * 24 * 180));
  $('liveDot').className = all ? 'good' : checkingModel ? '' : 'old';
  $('liveDot').title = status;
  $('stationLabel').textContent =
    (obs ? 'DWD Bremen' : 'DWD · saved') +
    ' · ' +
    clock(station.time, !timely(station.time, 60 * 24 * 180));
  $('stationLabel').classList.toggle('old', !obs);
  $('temperature').textContent = reading(station.temp, ' °C');
  $('wind').textContent = station.wind === null ? '' : f(station.wind) + ' km/h wind';
  $('humidity').textContent =
    station.rh === null ? '' : Math.round(station.rh) + '% humidity';
  $('reload').disabled = busy;
  $('reload').title = busy ? 'Checking latest weather…' : 'Check DWD and Open-Meteo now';
  $('reload').querySelector('span').textContent = busy ? 'Checking' : 'Refresh';
  $('sourceTable').innerHTML =
    table(
      ['Source', 'Latest data, Bremen time'],
      [
        ['Roadworks · VMZ', works.stamp() + ' · ' + works.label().toLowerCase()],
        ['Station 00691', clock(station.time, true) + ' · ' + (obs ? 'live' : 'saved')],
        ...okGroups.map((ok, j) => {
          const w = grid[8 * j];
          return [
            'Weather points ' + (j * 8 + 1) + '–' + (8 * j + 8),
            clock(w.time, true) + ' · ' + (fresh(8 * j) ? 'live' : 'saved'),
          ];
        }),
      ],
    ) +
    '<p class="detailSub">' +
    (checkingModel
      ? 'Refreshing forecasts…'
      : all
        ? 'All weather points are up to date.'
        : 'Some estimates are saved. Use the date above when interpreting the map.') +
    '</p>';
}

function liveDetail(method) {
  $('roadDialog').hidden = true;
  $('method').hidden = !method;
  $('calculation').hidden = method;
  const c = active,
    s = c.s0,
    w = s.w,
    pt = locations[c.zone];
  $('modalTitle').textContent = method ? 'About the live map' : c.name + ' · ' + c.id;
  if (method) showFeeds();
  else {
    $('calculation').innerHTML =
      '<p class="detailSub">Rank ' +
      (ranked.indexOf(c) + 1) +
      ' of ' +
      data.length +
      ' · ' +
      (fresh(c.zone) ? 'Live model' : 'Saved model') +
      ' · ' +
      clock(w.time, true) +
      '</p>' +
      '<h3>Water balance</h3>' +
      table(
        ['Input', 'Past 14 days', 'Next 48 h'],
        [
          ['Reference loss', mm(s.et14), mm(s.e48)],
          ['Precipitation', mm(s.rain14), mm(s.p48)],
        ],
      ) +
      '<p class="noteBox"><b>' +
      mm(Math.abs(s.gap)) +
      (s.gap >= 0 ? ' shortfall' : ' surplus') +
      ' · ' +
      groups[s.level][0] +
      '</b><br>We subtract precipitation from reference water loss over both periods. The forecast starts at ' +
      clock(w.cut, true) +
      ' Bremen time. Totals use unrounded inputs.</p>' +
      '<h3>Construction near trees</h3><p>' +
      works.reasons(c) +
      '. ' +
      (works.current()
        ? 'This count helps order inspections within the weather tier.'
        : 'The live schedule is unconfirmed. Matches do not affect today’s ranking.') +
      '</p><button class="viewWorks" id="fromDetails">View roadworks and distances</button>' +
      '<h3>Conditions around this cell</h3>' +
      table(
        ['Weather point ' + (c.zone + 1), 'Model estimate'],
        [
          ['Air temperature', reading(w.temp, ' °C')],
          ['Relative humidity', reading(w.rh, '%')],
          ['Wind speed', reading(w.wind, ' km/h')],
          ['Soil temperature at 6 cm', reading(w.soilTemp, ' °C')],
          ['Soil water at 9–27 cm', reading(s.soil, '% vol.')],
          ['Soil water in 48 hours', reading(s.soil48, '% vol.')],
        ],
      ) +
      '<p>Grid centre ' +
      c.centre.join(', ') +
      '. Weather point ' +
      pt.join(', ') +
      ('. Nearby cells can share the same forecast. Soil values describe the modelled ' +
        'percentage of water by volume and do not affect the tier.</p>') +
      '<h3>Street trees</h3>' +
      table(
        ['Planting years', 'Trees'],
        [
          ['2022–24', c.n - c.new],
          ['2025–26', c.new],
        ],
      ) +
      ('<p>These weather thresholds come from summer data. Check local soil and previous ' +
        'watering before acting.</p><button class="primary" id="goMethod">Method and data ' +
        'sources</button>');
    $('fromDetails').onclick = () => works.open(c);
    $('goMethod').onclick = () => liveDetail(true);
  }
  if (!$('about').open) $('about').showModal();
  $('about').scrollTop = 0;
}

// --- Fetch and validate weather updates ---

async function obtain(feed, parse) {
  // The same public provider can be reached directly if the local server is unavailable.
  const sources =
    document.documentElement.dataset.api === 'proxy'
      ? ['./api/weather?feed=' + encodeURIComponent(feed), feeds[feed]]
      : [feeds[feed]];
  for (const url of sources) {
    const ctrl = new AbortController(),
      timeout = setTimeout(() => ctrl.abort(), feed === 'station' ? 10000 : 30000);
    try {
      const r = await fetch(url, {
        signal: ctrl.signal,
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      });
      if (!r.ok) continue;
      return parse(await r.json());
    } catch {
      /* Retry the fixed provider URL, then retain the dated snapshot. */
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new Error('No current response');
}

async function fetchWeather(updateModel = true) {
  if (busy || document.hidden) return;
  busy = true;
  checkingModel = updateModel;
  showFeeds();
  const getStation = async () => {
    try {
      const w = await obtain('station', observation);
      if (w.time > nowSec() + 900 || w.time < station.time)
        throw new Error('Incorrect station time');
      station = w;
      stationOK = true;
      write(stationKey, station);
    } catch {
      stationOK = false;
    }
    checkedStation = Date.now();
    showFeeds();
  };
  const getGroup = async (i) => {
    const start = i * 8;
    try {
      const rows = await obtain('area' + i, (r) =>
        processGroup(r, locations.slice(start, start + 8)),
      );
      if (
        !rows.every(
          (w, k) => validate(w) && w.time <= nowSec() + 900 && w.time >= grid[start + k].time,
        )
      )
        throw new Error('Incorrect model time');
      grid.splice(start, 8, ...rows);
      okGroups[i] = true;
    } catch {
      okGroups[i] = false;
    }
  };
  await Promise.all([getStation(), ...(updateModel ? [0, 1, 2].map(getGroup) : [])]);
  if (updateModel) {
    checkedWeather = Date.now();
    write(modelKey, grid);
  }
  busy = false;
  checkingModel = false;
  refresh();
  if ($('about').open && !$('calculation').hidden) {
    const scroll = $('about').scrollTop;
    liveDetail(false);
    $('about').scrollTop = scroll;
  }
}

function attachWeather() {
  $('reload').onclick = () => {
    works.update();
    fetchWeather(true);
  };
  $('statusDetails').onclick = () => liveDetail(true);
  const tick = () => {
    if (document.hidden || busy) return;
    const elapsed = Date.now() - checkedWeather;
    if (elapsed >= 1800000 || (!okGroups.every(Boolean) && elapsed >= 300000))
      fetchWeather(true);
    else if (Date.now() - checkedStation >= 600000) fetchWeather(false);
    else showFeeds();
  };
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('online', () => fetchWeather(true));
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) tick();
  });
  setInterval(tick, 30000);
  fetchWeather(true);
}

// --- CSV download for the current visit list ---

function exportCurrent(rows) {
  return [
    [
      'as_of_utc',
      'coverage',
      'rank',
      'cell',
      'district',
      'registered_trees',
      'planted_2025_26',
      'latitude',
      'longitude',
      'weather_point',
      'outlook_start_utc',
      'precip_14d_mm',
      'et0_14d_mm',
      'precip_48h_mm',
      'et0_48h_mm',
      'projected_deficit_mm',
      'soil_9_27cm_vol_pct',
      'inspection_tier',
      'roadworks_status',
      'vmz_as_of_utc',
      'radius_m',
      'trees_near_works',
      'nearby_notices',
      'nearest_m',
      'vmz_ids',
      'roadwork_names',
      'scheduled_end_dates',
      'source_urls',
    ],
    ...rows.map((c) => {
      const s = c.s0;
      return [
        iso(s.w.time),
        fresh(c.zone) ? 'live' : 'saved',
        ranked.indexOf(c) + 1,
        c.id,
        c.name,
        c.n,
        c.new,
        ...c.centre,
        c.zone + 1,
        iso(s.w.cut),
        s.rain14,
        s.et14,
        s.p48,
        s.e48,
        s.gap,
        s.soil,
        groups[s.level][0],
        ...works.csv(c),
      ];
    }),
  ];
}

new ResizeObserver(() => renderMap()).observe(map);
if (!live) playIcon();
refresh();
if (live) {
  works.start();
  attachWeather();
}
