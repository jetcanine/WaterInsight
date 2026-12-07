// Use Berlin calendar days because the map plans daily visits. It does not
// report whether machinery is operating at the instant the page is opened.
const berlinDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export const planDay = (epoch = Date.now()) => berlinDate.format(new Date(epoch));
export const scheduled = (site, date) => site.start <= date && site.end >= date;
export const isRecent = (stamp, now) => stamp <= now + 300 && now - stamp <= 5400;

function validPath(path) {
  return (
    Array.isArray(path) &&
    path.length > 0 &&
    path.every(
      (point) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite),
    )
  );
}

function validNotice(notice) {
  const validDate = (value) => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value);

  return (
    notice &&
    typeof notice.name === 'string' &&
    typeof notice.id === 'string' &&
    /^vis-vmz-hb-\d+$/.test(notice.id) &&
    typeof notice.hash === 'string' &&
    /^(?:[a-f0-9]{32})?$/i.test(notice.hash) &&
    [notice.start, notice.end].every(validDate) &&
    Array.isArray(notice.box) &&
    notice.box.length === 4 &&
    notice.box.every(Number.isFinite) &&
    Array.isArray(notice.paths) &&
    notice.paths.length > 0 &&
    notice.paths.every(validPath)
  );
}

export function usable(payload) {
  return (
    Number.isFinite(payload?.stamp) &&
    Array.isArray(payload?.rows) &&
    payload.rows.length <= 5000 &&
    payload.rows.every(validNotice)
  );
}

// Squared distance from a tree to the nearest point on a road or a single map pin.

export function dist2(x, y, path) {
  let [startX, startY] = path[0];
  let nearest = (startX - x) ** 2 + (startY - y) ** 2;

  for (let index = 1; index < path.length; index++) {
    const [endX, endY] = path[index];
    const dx = endX - startX;
    const dy = endY - startY;

    // Project onto this segment and clamp to its endpoints. Repeated vertices
    // have zero length, so they use the start point.
    const lengthSquared = dx * dx + dy * dy;
    const projection = ((x - startX) * dx + (y - startY) * dy) / (lengthSquared || 1);
    const fraction = Math.min(1, Math.max(0, projection));
    const offsetX = startX + fraction * dx - x;
    const offsetY = startY + fraction * dy - y;
    nearest = Math.min(nearest, offsetX ** 2 + offsetY ** 2);
    startX = endX;
    startY = endY;
  }
  return nearest;
}

function matchRoadworks(cell, work, radius, marked) {
  const originX = cell.x * 1000;
  const originY = cell.y * 1000;
  const [minX, minY, maxX, maxY] = work.box;

  // Ignore segments whose bounding box cannot overlap the one-kilometre cell.
  if (
    originX + 1000 + radius < minX ||
    originX - radius > maxX ||
    originY + 1000 + radius < minY ||
    originY - radius > maxY
  ) {
    return null;
  }

  let nearestSquared = Infinity;
  let count = 0;
  for (const [index, [east, south]] of cell.pts.entries()) {
    // Each stored coordinate represents a one-metre square. Use its centre.
    const x = originX + east + 0.5;
    const y = originY + south + 0.5;
    if (x < minX - radius || x > maxX + radius || y < minY - radius || y > maxY + radius) {
      continue;
    }

    let distanceSquared = Infinity;
    for (const path of work.paths) {
      distanceSquared = Math.min(distanceSquared, dist2(x, y, path));
    }

    if (distanceSquared <= radius * radius) {
      nearestSquared = Math.min(nearestSquared, distanceSquared);
      marked.add(index);
      count++;
    }
  }
  if (count === 0) return null;
  return { work, distance: Math.sqrt(nearestSquared), trees: count };
}

export function inspect(cells, records, radius = 25) {
  const byId = new Map();
  const notices = new Set();
  let trees = 0;
  let areas = 0;

  for (const cell of cells) {
    // A tree may be close to several works. Count it once in the cell total.
    const marked = new Set();
    const hits = [];
    for (const work of records) {
      const match = matchRoadworks(cell, work, radius, marked);
      if (match) {
        notices.add(work.id);
        hits.push(match);
      }
    }

    hits.sort((a, b) => a.distance - b.distance || a.work.id.localeCompare(b.work.id));
    byId.set(cell.id, {
      marked,
      hits,
      count: marked.size,
      nearest: hits[0]?.distance ?? null,
    });
    if (marked.size) {
      areas++;
      trees += marked.size;
    }
  }
  return { byId, trees, areas, notices: notices.size };
}

// A current roadworks schedule breaks ties within a weather tier only.

export function compareVisit(a, b, includeWorks) {
  return (
    a.s0.level - b.s0.level ||
    (includeWorks ? b.works.count - a.works.count : 0) ||
    b.n - a.n ||
    b.s0.gap - a.s0.gap ||
    a.id.localeCompare(b.id)
  );
}
