// Pure logic: no DOM, no storage. Shared by the app and the tests.

export const EARTH_M = 40075000;
export const MIN_ACCURACY_M = 50;
export const MOVING_MS = 1.5 / 3.6; // 1.5 km/h in m/s
export const GAP_S = 120;           // longer gaps (pauses) are not counted as time

export function haversine(a, b) {
  const R = 6371008.8, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function computeStats(points) {
  let distanceM = 0, movingTimeS = 0, stoppedTimeS = 0, topSpeedMs = 0, elevationGainM = 0;
  let ref = null, anchor = points[0] || null;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (Number.isFinite(p.alt)) {
      if (ref === null) ref = p.alt;
      else if (p.alt - ref > 3) { elevationGainM += p.alt - ref; ref = p.alt; }
      else if (ref - p.alt > 3) ref = p.alt;
    }
    if (i === 0) continue;
    const prev = points[i - 1];
    const dt = (p.t - prev.t) / 1000;
    if (dt <= 0) continue;
    if (dt > GAP_S) { anchor = p; continue; } // pause or signal loss
    // A point only counts as movement once it is clear of the GPS noise radius
    // around the last committed point; otherwise parked jitter adds distance.
    const d = haversine(anchor, p);
    const noise = Math.max(4, (p.acc || 0) * 0.5);
    const dtA = (p.t - anchor.t) / 1000;
    const v = dtA > 0 ? d / dtA : 0;
    if (d >= noise && v >= MOVING_MS) {
      distanceM += d;
      movingTimeS += dt;
      const sp = Number.isFinite(p.spd) && p.spd >= 0 ? p.spd : v;
      if (dt >= 0.5 && sp < 100 && sp > topSpeedMs) topSpeedMs = sp;
      anchor = p;
    } else {
      stoppedTimeS += dt;
      if (d >= noise) anchor = p; // drifted far but too slowly: re-anchor, still stopped
    }
  }
  const avgSpeedMs = movingTimeS > 0 ? distanceM / movingTimeS : 0;
  return { distanceM, movingTimeS, stoppedTimeS, topSpeedMs, avgSpeedMs, elevationGainM };
}

export function mergeRides(a, b) {
  const [first, second] = a.startedAt <= b.startedAt ? [a, b] : [b, a];
  const points = [...first.points, ...second.points].sort((x, y) => x.t - y.t);
  return {
    ...first,
    id: first.id,
    endedAt: Math.max(first.endedAt, second.endedAt),
    points,
    ...computeStats(points),
  };
}

export function lifetime(rides) {
  const t = { count: rides.length, distanceM: 0, movingTimeS: 0, longest: null, fastest: null };
  for (const r of rides) {
    t.distanceM += r.distanceM; t.movingTimeS += r.movingTimeS;
    if (!t.longest || r.distanceM > t.longest.distanceM) t.longest = r;
    if (!t.fastest || r.topSpeedMs > t.fastest.topSpeedMs) t.fastest = r;
  }
  t.aroundWorld = t.distanceM / EARTH_M;
  return t;
}

export function ridesInMonth(rides, year, month) {
  return rides.filter(r => { const d = new Date(r.startedAt); return d.getFullYear() === year && d.getMonth() === month; });
}

// Postcards unlock at 3 rides in a month.
export const POSTCARD_MIN = 3;

// Project lat/lon to x/y fitted in a box (equirectangular, aspect preserved).
export function project(points, w, h, pad = 24, maxPoints = 600) {
  if (!points.length) return [];
  const step = Math.max(1, Math.ceil(points.length / maxPoints));
  const pts = points.filter((_, i) => i % step === 0 || i === points.length - 1);
  const lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
  const k = Math.cos(lat0 * Math.PI / 180);
  const xs = pts.map(p => p.lon * k), ys = pts.map(p => -p.lat);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const spanX = maxX - minX || 1e-9, spanY = maxY - minY || 1e-9;
  const scale = Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanY);
  const offX = (w - spanX * scale) / 2, offY = (h - spanY * scale) / 2;
  return pts.map((_, i) => [offX + (xs[i] - minX) * scale, offY + (ys[i] - minY) * scale]);
}

export const pathD = xy => xy.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');

// ---- formatting
export const KM = 1000, MI = 1609.344;
export function fmtDist(m, units = 'km') {
  const v = m / (units === 'mi' ? MI : KM);
  return (v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : Math.round(v).toString());
}
export const unitDist = u => (u === 'mi' ? 'mi' : 'km');
export const unitSpeed = u => (u === 'mi' ? 'mph' : 'km/h');
export function fmtSpeed(ms, units = 'km') {
  const v = ms * 3.6 / (units === 'mi' ? 1.609344 : 1);
  return v.toFixed(1);
}
export function fmtDur(s) {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}:${String(x).padStart(2, '0')}`;
}
export function fmtClock(s) {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
}
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
export const monthName = m => MONTHS[m];
const MONTHS_FRIENDLY = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthShort = m => MONTHS_FRIENDLY[m];
export function rideTitle(ts) {
  const d = new Date(ts);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
export function fmtDate(ts) {
  const d = new Date(ts);
  return `${d.getDate()} ${MONTHS_FRIENDLY[d.getMonth()]} ${d.getFullYear()}`;
}
export function fmtTime(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- GPX
export function toGpx(ride) {
  const trk = ride.points.map(p =>
    `<trkpt lat="${p.lat}" lon="${p.lon}">${Number.isFinite(p.alt) ? `<ele>${p.alt.toFixed(1)}</ele>` : ''}<time>${new Date(p.t).toISOString()}</time></trkpt>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Vektor" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${esc(ride.name)}</name><trkseg>${trk}</trkseg></trk></gpx>`;
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// Synthetic ride for demo/testing: a loop with a few stops.
export function sampleRide(startedAt = Date.now() - 3600e3, vehicleId = null) {
  const pts = [], n = 400, lat0 = 18.5204, lon0 = 73.8567;
  let t = startedAt;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = 0.018 + 0.006 * Math.sin(3 * a);
    const stop = (i > 120 && i < 128) || (i > 280 && i < 290);
    pts.push({ t, lat: lat0 + r * Math.sin(a), lon: lon0 + r * 1.3 * Math.cos(a), alt: 560 + 25 * Math.sin(a * 2), acc: 8, spd: null });
    t += stop ? 3000 : 6000;
  }
  const stats = computeStats(pts);
  return { id: uid(), name: rideName(startedAt), startedAt, endedAt: t, vehicleId, points: pts, ...stats };
}

// ---- design-pass helpers
const DAYS_S = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_S = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtShort(ts) {
  const d = new Date(ts);
  return `${DAYS_S[d.getDay()]} ${d.getDate()} ${MONTHS_S[d.getMonth()]}`;
}
export function rideName(ts) {
  const h = new Date(ts).getHours();
  const part = h < 5 ? 'Night' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 21 ? 'Evening' : 'Night';
  return `${part} ride`;
}
// Distance per local day for the last n days, oldest first, ending today.
export function lastDays(rides, n = 7, now = Date.now()) {
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today); d.setDate(d.getDate() - i);
    const next = new Date(d); next.setDate(next.getDate() + 1);
    const rs = rides.filter(r => r.startedAt >= d.getTime() && r.startedAt < next.getTime());
    out.push({
      date: d.getTime(), label: DAYS_S[d.getDay()], full: `${DAYS_S[d.getDay()]} ${d.getDate()}`,
      distanceM: rs.reduce((s, r) => s + r.distanceM, 0), count: rs.length, isToday: i === 0,
    });
  }
  return out;
}
// Speed (m/s) across the ride, averaged into at most ~n bins.
export function speedProfile(points, n = 60) {
  if (points.length < 3) return [];
  const raw = [];
  for (let i = 1; i < points.length; i++) {
    const dt = (points[i].t - points[i - 1].t) / 1000;
    raw.push(dt > 0 && dt <= GAP_S ? Math.min(100, haversine(points[i - 1], points[i]) / dt) : 0);
  }
  const k = Math.max(1, Math.floor(raw.length / n)), out = [];
  for (let i = 0; i < raw.length; i += k) { const s = raw.slice(i, i + k); out.push(s.reduce((a, b) => a + b, 0) / s.length); }
  return out;
}

const DAYS_L = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function fmtClock12(ts) {
  const d = new Date(ts); let h = d.getHours(); const m = String(d.getMinutes()).padStart(2, '0');
  const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  return `${h}:${m} ${ap}`;
}
// "Today", "Yesterday", weekday within the last week, otherwise "22 Nov".
export function rideDay(ts, now = Date.now()) {
  const a = new Date(ts); a.setHours(0, 0, 0, 0);
  const b = new Date(now); b.setHours(0, 0, 0, 0);
  const diff = Math.round((b - a) / 86400e3);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return DAYS_L[a.getDay()];
  return `${a.getDate()} ${MONTHS_S[a.getMonth()]}`;
}
// Digits for the odometer: 6 integer digits + 1 decimal, e.g. 51.5 -> [0,0,0,0,5,1] + [5].
export function odometer(value) {
  const tenths = Math.min(9999999, Math.max(0, Math.round(value * 10)));
  const s = String(tenths).padStart(7, '0');
  const int = s.slice(0, 6).split('').map(Number), dec = Number(s[6]);
  let lead = 0; while (lead < 5 && int[lead] === 0) lead++;
  return { int, dec, lead };
}
export function initials(name) {
  const w = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return 'V';
  return (w[0][0] + (w[1] ? w[1][0] : '')).toUpperCase();
}

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthLong = m => MONTHS_LONG[m];
