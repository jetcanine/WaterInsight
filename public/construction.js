import { normalise } from './roadwork-feed.js';
import { inspect, isRecent, planDay, scheduled, usable } from './proximity.js';
import { baseline } from './works-snapshot.js';

const key = 'bremen-vmz-roadworks-v1';
const distances = [25, 50, 100];
const esc = (value) =>
  String(value).replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c],
  );
const when = (day) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Berlin',
  }).format(new Date(day + 'T12:00:00Z'));
const distance = (n) => (n === null ? '—' : n < 1 ? 'under 1 m' : '≈' + Math.round(n) + ' m');

export function sourceLink(w) {
  const url = new URL('https://vmz.bremen.de/baustellen/aktuell');
  url.searchParams.set('feature', w.id);
  if (w.hash) url.searchParams.set('cHash', w.hash);
  return url.href;
}

function announcement(hit) {
  const w = hit.work;
  return (
    '<article class="announcement"><a target="_blank" rel="noopener noreferrer" href="' +
    esc(sourceLink(w)) +
    '">' +
    esc(w.name) +
    '</a>' +
    '<div>' +
    when(w.start) +
    ' – ' +
    when(w.end) +
    '</div><div class="nearStats">' +
    hit.trees +
    (hit.trees === 1 ? ' tree' : ' trees') +
    ' · nearest ' +
    distance(hit.distance) +
    ' · ' +
    (w.paths[0].length === 1 ? 'map pin' : 'road section') +
    '</div></article>'
  );
}

export function createWorks({
  data,
  load,
  write,
  clock,
  icon,
  treeText,
  change,
  jump,
  openList,
}) {
  const $ = (id) => document.getElementById(id);
  const cached = load(key, null);
  let feed =
    usable(cached) &&
    cached.stamp >= baseline.stamp &&
    cached.stamp <= Date.now() / 1000 + 300
      ? cached
      : baseline;
  let radius = load('bremen-inspection-distance', 25);
  if (!distances.includes(radius)) radius = 25;
  let ok = false,
    busy = false,
    last = 0,
    day = '',
    records = [],
    totals,
    statusNow = '',
    available = false;
  const current = () => ok && isRecent(feed.stamp, Date.now() / 1000);
  const label = () =>
    current() ? 'Live' : busy ? 'Checking' : available ? 'Saved' : 'Unavailable';
  const stamp = () => clock(feed.stamp, true);
  function calculate() {
    day = planDay();
    available = planDay(feed.stamp * 1000) === day || current();
    records = available ? feed.rows.filter((w) => scheduled(w, day)) : [];
    totals = inspect(data, records, radius);
    for (const c of data) c.works = totals.byId.get(c.id);
    statusNow = label();
    const matched = new Set(data.flatMap((c) => c.works.hits.map((hit) => hit.work.id)));
    // Draw supplied paths and isolated pins at their actual map coordinates.
    // At city scale only notices matched to trees are displayed.
    $('worksOverlay').innerHTML = records
      .map((w) => {
        const cls = matched.has(w.id) ? 'linked' : 'other';
        return w.paths
          .map((p) =>
            p.length === 1
              ? '<circle class="' +
                cls +
                '" cx="' +
                p[0][0] / 1000 +
                '" cy="' +
                p[0][1] / 1000 +
                '" r=".013"/>'
              : '<polyline class="' +
                cls +
                '" points="' +
                p.map(([x, y]) => x / 1000 + ',' + y / 1000).join(' ') +
                '"/>',
          )
          .join('');
      })
      .join('');
  }

  function publish() {
    calculate();
    change();
    if ($('about').open && !$('roadDialog').hidden) open(currentCell, true);
  }

  async function update() {
    if (busy || document.hidden) return;
    busy = true;
    // VMZ permits cross-origin access. Both requests use the same public
    // citywide file. Never send a tree, a selected area or a user location.
    let received = false;
    const source = 'https://vmz.bremen.de/geojson/construction-work.geojson';
    const sources =
      document.documentElement.dataset.api === 'proxy'
        ? ['./api/roadworks', source]
        : [source];
    for (const url of sources) {
      const ctrl = new AbortController(),
        timer = setTimeout(() => ctrl.abort(), 16000);
      try {
        const res = await fetch(url, {
          cache: 'no-store',
          signal: ctrl.signal,
          referrerPolicy: 'no-referrer',
        });
        if (!res.ok) continue;
        const entry = normalise(await res.json());
        if (
          !usable(entry) ||
          entry.stamp < feed.stamp ||
          entry.stamp > Date.now() / 1000 + 300
        )
          continue;
        feed = entry;
        write(key, entry);
        if (isRecent(entry.stamp, Date.now() / 1000)) {
          received = true;
          break;
        }
      } catch {
        /* The last dated schedule remains available when both requests fail. */
      } finally {
        clearTimeout(timer);
      }
    }
    ok = received;
    last = Date.now();
    busy = false;
    publish();
  }

  function tick() {
    if (document.hidden) return;
    if (day !== planDay() || statusNow !== label()) publish();
    if (Date.now() - last >= 600000) update();
  }

  function start() {
    window.addEventListener('online', update);
    document.addEventListener('visibilitychange', tick);
    setInterval(tick, 30000);
    update();
  }

  function mapButtons(selected) {
    const map = $('worksMap'),
      filter = $('filter');
    $('map').classList.toggle('worksMode', selected);
    map.innerHTML = selected
      ? icon('settings', 16) + '<span>' + radius + ' m</span>'
      : icon('works', 18) +
        '<span>Construction</span><b>' +
        (available ? totals.areas : '–') +
        '</b>';
    map.title = selected
      ? 'Change the inspection radius'
      : 'See cells with trees near scheduled roadworks';
    map.setAttribute(
      'aria-label',
      selected
        ? 'Inspection radius ' + radius + ' m'
        : available
          ? 'Construction near trees in ' + totals.areas + ' cells'
          : 'Construction data unavailable',
    );
    if (selected) {
      filter.disabled = false;
      filter.title = 'Open cells with nearby roadworks';
      filter.innerHTML =
        icon('list', 16) +
        '<span>' +
        (available ? totals.areas + ' cells' : 'View list') +
        '</span>';
      filter.removeAttribute('aria-pressed');
      $('legend').innerHTML = available
        ? '<span><i style="background:#d0dcd8"></i>None</span><span>' +
          '<i style="background:#ae95e4"></i>1–4 trees</span><span>' +
          '<i style="background:#6945b7"></i>5+ trees</span><span><i class="roadLine">' +
          '</i>Roadworks</span>'
        : '<span>Roadworks data unavailable</span>';
    }
    $('map').classList.toggle('noUrgent', filter.disabled);
  }

  function paint(visible, scale) {
    const overlay = $('worksOverlay');
    overlay.style.display = visible ? '' : 'none';
    if (!visible) return;
    overlay.classList.toggle('street', scale > 65);
    overlay.style.setProperty('--pin', Math.min(0.19, Math.max(0.008, 3.8 / scale)));
  }

  function summary() {
    if (!available)
      return 'Today’s schedule is unavailable. The ranking uses weather and tree counts.';
    return (
      '<b>' +
      treeText(totals.trees) +
      '</b> in <b>' +
      totals.areas +
      ' cells</b> within ' +
      radius +
      ' m of ' +
      totals.notices +
      ' scheduled roadwork notices.'
    );
  }

  function reasons(c) {
    return !available
      ? 'No schedule available'
      : c.works.count
        ? treeText(c.works.count) + ' within ' + radius + ' m'
        : 'No trees within ' + radius + ' m';
  }

  function panel(c, selected, tier) {
    const w = c.works,
      match = w.hits[0],
      count = w.count;
    $('worksRow').classList.toggle('matched', !!count);
    $('worksRow').innerHTML =
      icon('works', 18) +
      '<span>Roadworks · ' +
      radius +
      ' m</span><b>' +
      (available ? (count ? treeText(count) + ' nearby' : 'None nearby') : 'Unavailable') +
      '</b>';
    $('worksRow').title = 'View construction details and change the search radius';
    $('worksRow').onclick = () => open(c);
    $('worksState').textContent = label() + ' · VMZ ' + clock(feed.stamp);
    $('worksState').hidden = current() && !selected;
    $('forecast').hidden = selected;
    $('workCard').hidden = !selected;
    $('reasonTitle').textContent = selected ? 'Water priority' : 'Why this priority?';
    if (!selected) return;
    const notice = $('notice');
    notice.style.background = '#f3effd';
    notice.style.color = '#4f328b';
    notice.innerHTML =
      '<div class="disc" style="background:#e3daf8">' +
      icon('works', 21) +
      '</div><div><h2>' +
      reasons(c) +
      '</h2><p style="color:#513c78">' +
      (match ? 'Nearest mapped work is ' + distance(w.nearest) + ' away. ' : '') +
      'The weather assessment is “' +
      esc(tier.toLowerCase()) +
      '”.</p></div>';
    $('workCard').innerHTML =
      '<div class="minirow"><h3>Scheduled roadworks</h3><button id="workDetails">' +
      (w.hits.length > 1 ? 'All ' + w.hits.length + ' notices' : 'Details') +
      '</button></div>' +
      (match
        ? announcement(match)
        : '<p class="workEmpty">' +
          (available
            ? 'No mapped roadwork falls within the selected distance of a registered tree here.'
            : 'VMZ data is unavailable for today.') +
          '</p>') +
      '<button id="nearList">' +
      (available ? 'View ' + totals.areas + ' matching cells' : 'View data status') +
      '</button>';
    $('workDetails').onclick = () => open(c);
    $('nearList').onclick = () => (available ? openList() : open(c));
  }
  let currentCell;
  function open(c, updating = false) {
    currentCell = c;
    const dlg = $('about'),
      wrapper = $('roadDialog'),
      scroll = dlg.scrollTop;
    $('modalTitle').textContent = 'Construction · ' + c.id;
    $('calculation').hidden = true;
    $('method').hidden = true;
    wrapper.hidden = false;
    wrapper.innerHTML =
      '<p class="workTimes">' +
      label() +
      ' · VMZ Bremen · ' +
      stamp() +
      '</p>' +
      '<h3>Distance from each tree</h3><div class="radii" role="group" aria-label="Distance from each tree">' +
      distances
        .map(
          (m) =>
            '<button data-radius="' +
            m +
            '" aria-pressed="' +
            (m === radius) +
            '">' +
            m +
            ' m</button>',
        )
        .join('') +
      '</div>' +
      '<p class="worksSummary">' +
      summary() +
      ('</p><div class="workButtons"><button id="workZoom">Show this cell</button>' +
        '<button id="workList">View matching cells</button></div>') +
      '<h3>' +
      esc(c.name) +
      ' · ' +
      reasons(c) +
      '</h3>' +
      (c.works.hits.length
        ? c.works.hits.map(announcement).join('')
        : '<p>No matching notices in this view.</p>') +
      ('<h3>How this affects inspections</h3>' +
        '<p>Within the same weather tier, cells with more trees near scheduled roadworks ' +
        'come first. Each tree counts once. The weather tier itself stays the same.</p>') +
      (!current()
        ? '<p class="noteBox unavail">The live schedule is unconfirmed. Saved matches do not affect the visit order.</p>'
        : '') +
      ('<p>These distances are approximate screening choices. Check for disturbed soil, ' +
        'root damage and watering access on site. A nearby notice alone cannot establish ' +
        'that a tree needs water.</p>') +
      ('<p class="fine"><a href="https://vmz.bremen.de/baustellen/aktuell" ' +
        'target="_blank" rel="noopener noreferrer">VMZ Bremen</a> lists scheduled ' +
        'roadworks. The map uses the distance to the published road section or pin and ' +
        'includes notices whose date range covers today in Bremen. Actual hours can vary. ' +
        'Buildings and private construction may be missing.</p>');
    wrapper.querySelectorAll('[data-radius]').forEach(
      (b) =>
        (b.onclick = () => {
          radius = Number(b.dataset.radius);
          write('bremen-inspection-distance', radius);
          publish();
          wrapper.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
        }),
    );
    $('workZoom').onclick = () => {
      dlg.close();
      jump(c);
    };
    $('workList').onclick = () => {
      dlg.close();
      openList();
    };
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = updating ? scroll : 0;
  }

  function csv(c) {
    const w = c.works;
    return [
      label(),
      new Date(feed.stamp * 1000).toISOString(),
      radius,
      available ? w.count : '',
      available ? w.hits.length : '',
      w.nearest === null ? '' : Math.round(w.nearest),
      w.hits.map((h) => h.work.id).join(' | '),
      w.hits.map((h) => h.work.name.replace(/^[\s=+@-]+/, '')).join(' | '),
      w.hits.map((h) => h.work.end).join(' | '),
      w.hits.map((h) => sourceLink(h.work)).join(' | '),
    ];
  }
  calculate();
  return {
    start,
    update,
    current,
    open,
    panel,
    mapButtons,
    paint,
    reasons,
    csv,
    label,
    stamp,
    summary,
    get radius() {
      return radius;
    },
    get available() {
      return available;
    },
    get totals() {
      return totals;
    },
  };
}
