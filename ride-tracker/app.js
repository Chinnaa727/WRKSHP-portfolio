import * as L from './lib.js';
import * as DB from './db.js';

const APP = 'VEKTOR';
const $ = (s, r = document) => r.querySelector(s);
const root = $('#app');

const S = {
  rides: [], vehicles: [], units: 'km',
  gps: 'idle',                 // idle | searching | locked | denied | unsupported
  cardMonth: (() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; })(),
};
let rec = null;                // active recording, survives tab changes
let tick = null;

// ---------------------------------------------------------------- data
async function load() {
  const [rides, vehicles, units] = await Promise.all([DB.all('rides'), DB.all('vehicles'), DB.getMeta('units', 'km')]);
  S.rides = rides.sort((a, b) => b.startedAt - a.startedAt);
  S.vehicles = vehicles.sort((a, b) => a.createdAt - b.createdAt);
  S.units = units;
}
const defaultVehicle = () => S.vehicles.find(v => v.isDefault) || null;
const vehicleById = id => S.vehicles.find(v => v.id === id) || null;
const vehicleName = v => (v ? [v.make, v.model].filter(Boolean).join(' ') || (v.type === 'car' ? 'Car' : 'Bike') : 'No vehicle');
async function saveRide(r) {
  await DB.put('rides', r);
  const i = S.rides.findIndex(x => x.id === r.id);
  if (i >= 0) S.rides[i] = r; else S.rides.push(r);
  S.rides.sort((a, b) => b.startedAt - a.startedAt);
}

// ---------------------------------------------------------------- ui helpers
function toast(msg, ms = 2400) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg; t.setAttribute('role', 'status');
  document.body.append(t); setTimeout(() => t.remove(), ms);
}
function modal(inner, onMount) {
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.innerHTML = inner;
    document.body.append(d);
    d.addEventListener('close', () => { d.remove(); resolve(d.returnValue); });
    d.addEventListener('click', e => { if (e.target === d) d.close('cancel'); });
    d.showModal();
    onMount?.(d);
  });
}
async function askText(title, value = '') {
  let out = null;
  await modal(`<form method="dialog"><h2>${L.esc(title)}</h2><input type="text" name="v" value="${L.esc(value)}" maxlength="60" autocomplete="off"><div class="row"><button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="ok">Save</button></div></form>`,
    d => { const i = $('input', d); i.focus(); i.select(); $('form', d).addEventListener('submit', e => { if (e.submitter?.value === 'ok') out = i.value.trim(); }); });
  return out;
}
async function confirmBox(msg, ok = 'Confirm', danger = false) {
  const r = await modal(`<form method="dialog"><h2>${L.esc(msg)}</h2><div class="row"><button class="btn ghost" value="cancel">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" value="ok">${L.esc(ok)}</button></div></form>`);
  return r === 'ok';
}
async function choose(title, items) {
  let picked = null;
  await modal(`<h2>${L.esc(title)}</h2><ul class="pick">${items.map((it, i) => `<li><button data-i="${i}">${L.esc(it.label)}</button></li>`).join('')}</ul><div class="row"><button class="btn ghost" data-close>Cancel</button></div>`,
    d => d.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.i !== undefined) picked = items[+b.dataset.i];
      if (b.dataset.i !== undefined || b.hasAttribute('data-close')) d.close();
    }));
  return picked;
}

// ---------------------------------------------------------------- drawing
function traceSvg(points, { w = 400, h = 300, pad = 24, thumb = false } = {}) {
  const xy = L.project(points, w, h, pad);
  let grid = '';
  if (!thumb) {
    for (let x = 0; x <= w; x += 40) grid += `<path d="M${x} 0V${h}" />`;
    for (let y = 0; y <= h; y += 40) grid += `<path d="M0 ${y}H${w}" />`;
  }
  const d = L.pathD(xy);
  const a = xy[0], b = xy[xy.length - 1];
  const sw = thumb ? 2 : 3.5;
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Route trace" class="${thumb ? '' : 'trace'}">
    <g stroke="#101826" stroke-width="1" fill="none">${grid}</g>
    ${xy.length > 1 ? `<path d="${d}" fill="none" stroke="#2f7bff" stroke-opacity=".28" stroke-width="${sw * 3}" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="${d}" fill="none" stroke="#5b9bff" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round"/>` : ''}
    ${a ? `<circle cx="${a[0]}" cy="${a[1]}" r="${thumb ? 3 : 6}" fill="#fff"/>` : ''}
    ${b && xy.length > 1 ? `<rect x="${b[0] - (thumb ? 3 : 6)}" y="${b[1] - (thumb ? 3 : 6)}" width="${thumb ? 6 : 12}" height="${thumb ? 6 : 12}" fill="#2f7bff"/>` : ''}
  </svg>`;
}

const FONT_MONO = '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const FONT_SANS = '"Space Grotesk", system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
async function fontsReady() {
  try {
    await Promise.all([`700 40px "JetBrains Mono"`, `500 40px "JetBrains Mono"`, `600 40px "Space Grotesk"`].map(f => document.fonts.load(f)));
  } catch { /* fall back to system fonts */ }
}
function cardBase(ctx, W, H, img) {
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  if (img) {
    const s = Math.max(W / img.width, H / img.height), w = img.width * s, h = img.height * s;
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    ctx.fillStyle = 'rgba(0,0,0,.62)'; ctx.fillRect(0, 0, W, H);
  } else {
    ctx.strokeStyle = '#0d1524'; ctx.lineWidth = 2;
    for (let x = 0; x <= W; x += 60) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y <= H; y += 60) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  }
  ctx.fillStyle = '#2f7bff'; ctx.fillRect(0, 0, W, 10);
}
function txt(ctx, s, x, y, { size = 40, weight = 500, color = '#fff', align = 'left', font = FONT_MONO, spacing = 0 } = {}) {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
  ctx.fillText(s, x, y);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
}
function drawRoute(ctx, points, box) {
  const xy = L.project(points, box.w, box.h, 40, 800);
  if (xy.length < 2) return;
  ctx.save(); ctx.translate(box.x, box.y);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const path = () => { ctx.beginPath(); xy.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); };
  ctx.shadowColor = '#2f7bff'; ctx.shadowBlur = 40; ctx.strokeStyle = 'rgba(47,123,255,.55)'; ctx.lineWidth = 22; path(); ctx.stroke();
  ctx.shadowBlur = 0; ctx.strokeStyle = '#5b9bff'; ctx.lineWidth = 9; path(); ctx.stroke();
  const a = xy[0], b = xy[xy.length - 1];
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(a[0], a[1], 15, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#2f7bff'; ctx.fillRect(b[0] - 15, b[1] - 15, 30, 30);
  ctx.restore();
}
function statBlock(ctx, items, y) {
  const W = 1080, colW = (W - 160) / items.length;
  items.forEach((it, i) => {
    const x = 80 + i * colW;
    txt(ctx, it.label, x, y, { size: 26, color: '#8a94a8', spacing: 4 });
    txt(ctx, it.value, x, y + 62, { size: 52, weight: 700 });
    if (it.unit) { ctx.font = `700 52px ${FONT_MONO}`; const w = ctx.measureText(it.value).width; txt(ctx, it.unit, x + w + 10, y + 62, { size: 26, color: '#8a94a8' }); }
  });
}
async function renderRideCard(canvas, ride, vehicle, img) {
  await fontsReady();
  const W = 1080, H = 1350, u = S.units, ctx = canvas.getContext('2d');
  canvas.width = W; canvas.height = H;
  cardBase(ctx, W, H, img);
  txt(ctx, APP, 80, 110, { size: 34, weight: 700, spacing: 10 });
  txt(ctx, L.fmtDate(ride.startedAt), W - 80, 110, { size: 28, color: '#8a94a8', align: 'right', spacing: 3 });
  drawRoute(ctx, ride.points, { x: 60, y: 170, w: 960, h: 600 });
  txt(ctx, L.fmtDist(ride.distanceM, u), 80, 960, { size: 200, weight: 700, color: '#5b9bff' });
  ctx.font = `700 200px ${FONT_MONO}`; const dw = ctx.measureText(L.fmtDist(ride.distanceM, u)).width;
  txt(ctx, L.unitDist(u).toUpperCase(), 100 + dw, 960, { size: 56, color: '#fff', weight: 600 });
  statBlock(ctx, [
    { label: 'MOVING', value: L.fmtDur(ride.movingTimeS) },
    { label: 'AVG', value: L.fmtSpeed(ride.avgSpeedMs, u), unit: L.unitSpeed(u) },
    { label: 'TOP', value: L.fmtSpeed(ride.topSpeedMs, u), unit: L.unitSpeed(u) },
  ], 1060);
  txt(ctx, vehicle ? vehicleName(vehicle).toUpperCase() : ride.name.toUpperCase(), 80, 1262, { size: 30, color: '#8a94a8', spacing: 4 });
}
async function renderPostcard(canvas, rides, y, m) {
  await fontsReady();
  const W = 1080, H = 1350, u = S.units, ctx = canvas.getContext('2d');
  canvas.width = W; canvas.height = H;
  cardBase(ctx, W, H, null);
  const dist = rides.reduce((s, r) => s + r.distanceM, 0), time = rides.reduce((s, r) => s + r.movingTimeS, 0);
  const longest = rides.reduce((a, r) => (!a || r.distanceM > a.distanceM ? r : a), null);
  txt(ctx, APP + ' // POSTCARD', 80, 110, { size: 30, weight: 700, spacing: 8 });
  txt(ctx, `${L.monthName(m)} ${y}`, 80, 250, { size: 130, weight: 700 });
  drawRoute(ctx, longest.points, { x: 60, y: 300, w: 960, h: 560 });
  txt(ctx, 'LONGEST RIDE', 80, 890, { size: 24, color: '#8a94a8', spacing: 4 });
  txt(ctx, `${L.fmtDist(longest.distanceM, u)} ${L.unitDist(u).toUpperCase()}`, 80, 940, { size: 44, weight: 700, color: '#5b9bff' });
  statBlock(ctx, [
    { label: 'RIDES', value: String(rides.length) },
    { label: 'DISTANCE', value: L.fmtDist(dist, u), unit: L.unitDist(u) },
    { label: 'MOVING', value: L.fmtDur(time) },
  ], 1060);
  txt(ctx, `TOP SPEED ${L.fmtSpeed(Math.max(...rides.map(r => r.topSpeedMs)), u)} ${L.unitSpeed(u).toUpperCase()}`, 80, 1262, { size: 30, color: '#8a94a8', spacing: 4 });
}
async function shareCanvas(canvas, name) {
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  if (!blob) return toast('Could not create image');
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: APP }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  download(blob, name);
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const loadImage = file => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
async function resizePhoto(file, max = 480) {
  const img = await loadImage(file), s = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}

// ---------------------------------------------------------------- recording
async function startRecording() {
  if (!('geolocation' in navigator)) { S.gps = 'unsupported'; toast('This browser has no GPS support'); return render(); }
  const veh = defaultVehicle();
  rec = { points: [], startedAt: Date.now(), paused: false, pausedAt: 0, pausedTotal: 0, vehicleId: veh?.id ?? null, watchId: null, cur: 0, wake: null };
  S.gps = 'searching';
  watch(); await lockScreen(); startTick(); render();
}
function watch() {
  rec.watchId = navigator.geolocation.watchPosition(onPos, onGeoError, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
function onGeoError(err) {
  if (err.code === 1) { S.gps = 'denied'; stopWatch(); rec = null; stopTick(); toast('Location permission denied. Enable it in browser settings.', 4500); render(); }
  else if (!rec?.points.length) S.gps = 'searching';
}
function onPos(pos) {
  if (!rec) return;
  const c = pos.coords;
  S.gps = 'locked';
  if (rec.paused || c.accuracy > L.MIN_ACCURACY_M) { updateLive(); return; }
  const p = { t: pos.timestamp, lat: c.latitude, lon: c.longitude, alt: c.altitude, acc: c.accuracy, spd: c.speed };
  const last = rec.points[rec.points.length - 1];
  if (last && p.t <= last.t) return;
  rec.cur = Number.isFinite(c.speed) && c.speed >= 0 ? c.speed : last ? L.haversine(last, p) / Math.max(0.5, (p.t - last.t) / 1000) : 0;
  if (rec.cur < L.MOVING_MS) rec.cur = 0;
  rec.points.push(p);
  if (rec.points.length % 10 === 0) saveDraft();
  updateLive();
}
const stopWatch = () => { if (rec?.watchId != null) navigator.geolocation.clearWatch(rec.watchId); if (rec) rec.watchId = null; releaseScreen(); };
async function lockScreen() { try { rec.wake = await navigator.wakeLock?.request('screen'); } catch { /* not available */ } }
function releaseScreen() { try { rec?.wake?.release(); } catch { /* ignore */ } if (rec) rec.wake = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && rec && !rec.paused && !rec.wake) lockScreen(); });
const startTick = () => { stopTick(); tick = setInterval(updateLive, 1000); };
const stopTick = () => { clearInterval(tick); tick = null; };
const elapsedS = () => !rec ? 0 : ((rec.paused ? rec.pausedAt : Date.now()) - rec.startedAt - rec.pausedTotal) / 1000;
function saveDraft() {
  if (!rec) return;
  const { points, startedAt, pausedTotal, vehicleId } = rec;
  DB.setMeta('draft', { points, startedAt, pausedTotal, vehicleId }).catch(() => {});
}
function pauseRec() {
  if (!rec) return;
  if (rec.paused) { rec.pausedTotal += Date.now() - rec.pausedAt; rec.paused = false; if (rec.watchId == null) watch(); lockScreen(); }
  else { rec.paused = true; rec.pausedAt = Date.now(); releaseScreen(); saveDraft(); }
  render();
}
async function stopRec() {
  if (!rec) return;
  const r = rec;
  stopWatch(); stopTick(); rec = null; S.gps = 'idle';
  await DB.del('meta', 'draft').catch(() => {});
  await finishRide(r);
}
async function finishRide(r) {
  const stats = L.computeStats(r.points);
  if (r.points.length < 2 || stats.distanceM < 50) {
    toast('Ride too short to save'); return render();
  }
  const endedAt = r.points[r.points.length - 1].t;
  const ride = { id: L.uid(), name: `${L.rideTitle(r.startedAt)} · ${L.fmtTime(r.startedAt)}`, startedAt: r.startedAt, endedAt, vehicleId: r.vehicleId, points: r.points, ...stats };
  await saveRide(ride);
  location.hash = `#/ride/${ride.id}`;
}
function updateLive() {
  const el = $('#live'); if (!el || !rec) { updateStatus(); return; }
  const s = L.computeStats(rec.points), u = S.units;
  const set = (id, v) => { const n = $('#' + id); if (n && n.textContent !== v) n.textContent = v; };
  set('l-clock', L.fmtClock(elapsedS()));
  set('l-dist', L.fmtDist(s.distanceM, u));
  set('l-cur', L.fmtSpeed(rec.paused ? 0 : rec.cur, u));
  set('l-avg', L.fmtSpeed(s.avgSpeedMs, u));
  set('l-top', L.fmtSpeed(s.topSpeedMs, u));
  set('l-elev', String(Math.round(s.elevationGainM)));
  set('l-move', L.fmtDur(s.movingTimeS));
  set('l-stop', L.fmtDur(s.stoppedTimeS));
  set('l-fix', rec.points.length ? `${rec.points.length} fixes` : 'waiting for GPS…');
  updateStatus();
}

// ---------------------------------------------------------------- views
function statusHtml() {
  const label = rec ? (rec.paused ? 'PAUSED' : 'REC') : ({ idle: 'READY', searching: 'GPS…', locked: 'GPS LOCK', denied: 'NO GPS', unsupported: 'NO GPS' }[S.gps]);
  const cls = rec && !rec.paused ? 'rec' : S.gps === 'locked' ? 'on' : '';
  return `<span class="dot ${cls}"></span><span>${label}</span>`;
}
function updateStatus() { const n = $('#status'); if (n) n.innerHTML = statusHtml(); }

function logbookView() {
  const t = L.lifetime(S.rides), u = S.units;
  const list = S.rides.map(r => `<li><a href="#/ride/${r.id}">${traceSvg(r.points, { w: 56, h: 56, pad: 6, thumb: true })}
    <div><div class="name">${L.esc(r.name)}</div><div class="meta">${L.fmtDur(r.movingTimeS)} · ${L.fmtSpeed(r.avgSpeedMs, u)} ${L.unitSpeed(u)}</div></div>
    <div class="dist">${L.fmtDist(r.distanceM, u)}<small class="muted" style="font-size:11px"> ${L.unitDist(u)}</small></div></a></li>`).join('');
  return `<h1>Logbook</h1>
  <div class="grid" style="margin-top:12px">
    <div class="cell hero" style="grid-column:1/-1"><div class="label">Total distance</div><div class="v">${L.fmtDist(t.distanceM, u)}<small>${L.unitDist(u)}</small></div></div>
    <div class="cell"><div class="label">Rides</div><div class="v">${t.count}</div></div>
    <div class="cell"><div class="label">Moving time</div><div class="v">${L.fmtDur(t.movingTimeS)}</div></div>
    <div class="cell"><div class="label">Around the world</div><div class="v">${t.aroundWorld.toFixed(3)}<small>×</small></div></div>
    <div class="cell"><div class="label">Longest</div><div class="v">${t.longest ? L.fmtDist(t.longest.distanceM, u) : '–'}<small>${L.unitDist(u)}</small></div></div>
    <div class="cell" style="grid-column:1/-1"><div class="label">Fastest</div><div class="v">${t.fastest ? L.fmtSpeed(t.fastest.topSpeedMs, u) : '–'}<small>${L.unitSpeed(u)}</small></div></div>
  </div>
  ${S.rides.length ? `<ul class="rides">${list}</ul>` : `<div class="empty">No rides yet.<div class="row" style="justify-content:center"><a class="btn primary" href="#/rec">Start recording</a><button class="btn ghost" id="sample">Add sample ride</button></div></div>`}`;
}
function bindLogbook() { $('#sample')?.addEventListener('click', addSample); }
async function addSample() {
  const r = L.sampleRide(Date.now() - 3600e3, defaultVehicle()?.id ?? null);
  await saveRide(r); toast('Sample ride added'); render();
}

function recView() {
  const u = S.units;
  if (!rec) {
    return `<h1>Record</h1>
    <div class="panel" style="margin-top:12px">
      <div class="label">Vehicle</div>
      <div style="margin-top:6px">${L.esc(vehicleName(defaultVehicle()))}${defaultVehicle() ? '' : ' <a class="link" href="#/garage">Add one</a>'}</div>
    </div>
    <button class="btn primary block rec-big" id="start" style="margin-top:12px">● Start ride</button>
    <p class="hint"><b>Keep this screen on</b> and the app open while riding. A phone browser stops tracking when the screen locks.<br>
    Mount the phone and use a power bank for long rides.<br>
    ${S.gps === 'denied' ? '<b>Location is blocked.</b> Allow it in your browser or site settings, then try again.' : 'Location is asked for the first time you start.'}</p>`;
  }
  return `<div id="live">
    <div class="rec-time num" id="l-clock">00:00:00</div>
    <div class="grid">
      <div class="cell hero" style="grid-column:1/-1"><div class="label">Distance</div><div class="v"><span id="l-dist">0.00</span><small>${L.unitDist(u)}</small></div></div>
      <div class="cell"><div class="label">Speed</div><div class="v"><span id="l-cur">0.0</span><small>${L.unitSpeed(u)}</small></div></div>
      <div class="cell"><div class="label">Average</div><div class="v"><span id="l-avg">0.0</span><small>${L.unitSpeed(u)}</small></div></div>
      <div class="cell"><div class="label">Top</div><div class="v"><span id="l-top">0.0</span><small>${L.unitSpeed(u)}</small></div></div>
      <div class="cell"><div class="label">Climb</div><div class="v"><span id="l-elev">0</span><small>m</small></div></div>
      <div class="cell"><div class="label">Moving</div><div class="v" id="l-move">0:00</div></div>
      <div class="cell"><div class="label">Stopped</div><div class="v" id="l-stop">0:00</div></div>
    </div>
    <div class="row"><button class="btn" id="pause">${rec.paused ? '▶ Resume' : '❚❚ Pause'}</button><button class="btn danger" id="stop">■ Stop</button></div>
    <p class="hint" id="l-fix"></p>
  </div>`;
}
async function bindRec() {
  $('#start')?.addEventListener('click', startRecording);
  $('#pause')?.addEventListener('click', pauseRec);
  $('#stop')?.addEventListener('click', async () => { if (await confirmBox('Stop and save this ride?', 'Stop', false)) stopRec(); });
  updateLive();
  if (!rec) {
    const draft = await DB.getMeta('draft', null);
    if (draft?.points?.length > 1 && !$('#draft')) {
      const box = document.createElement('div');
      box.id = 'draft'; box.className = 'panel'; box.style.marginTop = '12px';
      box.innerHTML = `<div class="label">Unfinished ride found</div><div class="row"><button class="btn primary" data-a="save">Save it</button><button class="btn danger" data-a="drop">Discard</button></div>`;
      $('#start')?.before(box);
      box.addEventListener('click', async e => {
        const a = e.target.dataset.a; if (!a) return;
        await DB.del('meta', 'draft');
        if (a === 'save') await finishRide({ ...draft }); else { box.remove(); }
      });
    }
  }
}

function rideView(id) {
  const r = S.rides.find(x => x.id === id);
  if (!r) return `<div class="empty">Ride not found. <a class="link" href="#/">Back to logbook</a></div>`;
  const u = S.units, v = vehicleById(r.vehicleId);
  return `<div class="pm"><a class="link" href="#/">← Logbook</a><span class="label">${L.fmtDate(r.startedAt)} · ${L.fmtTime(r.startedAt)}</span></div>
  <h1 style="margin:8px 0 12px">${L.esc(r.name)}</h1>
  ${traceSvg(r.points)}
  <div class="grid" style="margin-top:12px">
    <div class="cell hero" style="grid-column:1/-1"><div class="label">Distance</div><div class="v">${L.fmtDist(r.distanceM, u)}<small>${L.unitDist(u)}</small></div></div>
    <div class="cell"><div class="label">Moving</div><div class="v">${L.fmtDur(r.movingTimeS)}</div></div>
    <div class="cell"><div class="label">Stopped</div><div class="v">${L.fmtDur(r.stoppedTimeS)}</div></div>
    <div class="cell"><div class="label">Average</div><div class="v">${L.fmtSpeed(r.avgSpeedMs, u)}<small>${L.unitSpeed(u)}</small></div></div>
    <div class="cell"><div class="label">Top</div><div class="v">${L.fmtSpeed(r.topSpeedMs, u)}<small>${L.unitSpeed(u)}</small></div></div>
    <div class="cell" style="grid-column:1/-1"><div class="label">Climb</div><div class="v">${Math.round(r.elevationGainM)}<small>m</small></div></div>
  </div>
  <label class="f"><span class="label">Vehicle</span>
    <select id="veh"><option value="">No vehicle</option>${S.vehicles.map(x => `<option value="${x.id}" ${x.id === r.vehicleId ? 'selected' : ''}>${L.esc(vehicleName(x))}</option>`).join('')}</select></label>
  <div class="row"><button class="btn primary" id="card">Share card</button><button class="btn" id="gpx">GPX</button></div>
  <div class="row"><button class="btn" id="rename">Rename</button><button class="btn" id="merge">Merge</button><button class="btn danger" id="delete">Delete</button></div>`;
}
function bindRide(id) {
  const r = S.rides.find(x => x.id === id); if (!r) return;
  $('#veh').addEventListener('change', async e => { r.vehicleId = e.target.value || null; await saveRide(r); toast('Vehicle updated'); });
  $('#rename').addEventListener('click', async () => { const n = await askText('Rename ride', r.name); if (n) { r.name = n; await saveRide(r); render(); } });
  $('#gpx').addEventListener('click', () => download(new Blob([L.toGpx(r)], { type: 'application/gpx+xml' }), `${r.name.replace(/[^\w]+/g, '-')}.gpx`));
  $('#delete').addEventListener('click', async () => {
    if (!(await confirmBox('Delete this ride?', 'Delete', true))) return;
    await DB.del('rides', r.id); S.rides = S.rides.filter(x => x.id !== r.id); location.hash = '#/';
  });
  $('#merge').addEventListener('click', async () => {
    const others = S.rides.filter(x => x.id !== r.id);
    if (!others.length) return toast('No other ride to merge with');
    const pick = await choose('Merge with which ride?', others.map(o => ({ label: `${o.name} · ${L.fmtDist(o.distanceM, S.units)} ${L.unitDist(S.units)}`, ride: o })));
    if (!pick) return;
    const m = L.mergeRides(r, pick.ride), gone = m.id === r.id ? pick.ride : r;
    await saveRide(m); await DB.del('rides', gone.id); S.rides = S.rides.filter(x => x.id !== gone.id);
    toast('Rides merged'); location.hash = `#/ride/${m.id}`; render();
  });
  $('#card').addEventListener('click', () => openRideCard(r));
}
async function openRideCard(r) {
  let img = null, canvas;
  await modal(`<h2>Share card</h2><canvas id="cv"></canvas>
    <div class="row"><label class="btn" style="cursor:pointer">Use photo<input type="file" id="ph" accept="image/*" hidden></label><button class="btn" id="nophoto">Plain</button></div>
    <div class="row"><button class="btn ghost" data-close>Close</button><button class="btn primary" id="go">Share / save</button></div>`,
    async d => {
      canvas = $('#cv', d);
      const draw = () => renderRideCard(canvas, r, vehicleById(r.vehicleId), img);
      await draw();
      $('#ph', d).addEventListener('change', async e => { if (e.target.files[0]) { img = await loadImage(e.target.files[0]); draw(); } });
      $('#nophoto', d).addEventListener('click', () => { img = null; draw(); });
      $('#go', d).addEventListener('click', () => shareCanvas(canvas, `${APP.toLowerCase()}-${r.id}.png`));
      $('[data-close]', d).addEventListener('click', () => d.close());
    });
}

function garageView() {
  const u = S.units;
  const cards = S.vehicles.map(v => {
    const rs = S.rides.filter(r => r.vehicleId === v.id), dist = rs.reduce((s, r) => s + r.distanceM, 0);
    return `<div class="vehicle" data-id="${v.id}" role="button" tabindex="0">
      <div class="ph" style="${v.photo ? `background-image:url(${v.photo})` : ''}">${v.photo ? '' : v.type === 'car' ? 'CAR' : 'BIKE'}</div>
      <div><div class="name" style="font-weight:600">${L.esc(vehicleName(v))}</div>
        <div class="meta num muted" style="font-size:12px">${L.esc(v.year || '')} ${v.year ? '·' : ''} ${rs.length} rides · ${L.fmtDist(dist, u)} ${L.unitDist(u)}</div></div>
      ${v.isDefault ? '<span class="badge">Default</span>' : ''}</div>`;
  }).join('');
  return `<div class="pm"><h1>Garage</h1><button class="btn primary" id="addveh" style="min-height:40px">+ Add</button></div>
    ${S.vehicles.length ? `<div class="vehicles">${cards}</div>` : '<div class="empty">Add your bikes and cars. The default vehicle is attached to every new ride.</div>'}`;
}
function bindGarage() {
  $('#addveh').addEventListener('click', () => vehicleDialog());
  root.querySelectorAll('.vehicle').forEach(el => {
    const open = () => vehicleDialog(vehicleById(el.dataset.id));
    el.addEventListener('click', open);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  });
}
async function vehicleDialog(v) {
  const cur = v ? { ...v } : { id: L.uid(), type: 'bike', make: '', model: '', year: '', photo: '', isDefault: !S.vehicles.length, createdAt: Date.now() };
  await modal(`<h2>${v ? 'Edit vehicle' : 'Add vehicle'}</h2>
    <div class="label">Type</div><div class="seg" id="type"><button data-t="bike">Bike</button><button data-t="car">Car</button></div>
    <label class="f"><span class="label">Make</span><input type="text" id="make" value="${L.esc(cur.make)}" maxlength="30"></label>
    <label class="f"><span class="label">Model</span><input type="text" id="model" value="${L.esc(cur.model)}" maxlength="30"></label>
    <label class="f"><span class="label">Year</span><input type="number" id="year" value="${L.esc(cur.year)}" min="1900" max="2100" inputmode="numeric"></label>
    <div class="row"><label class="btn" style="cursor:pointer">${'Photo'}<input type="file" id="photo" accept="image/*" hidden></label><label class="btn" style="cursor:pointer"><input type="checkbox" id="def" ${cur.isDefault ? 'checked' : ''} style="margin-right:8px">Default</label></div>
    <div class="row">${v ? '<button class="btn danger" id="rm">Delete</button>' : ''}<button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="save">Save</button></div>`,
    d => {
      const setType = t => { cur.type = t; d.querySelectorAll('#type button').forEach(b => b.classList.toggle('on', b.dataset.t === t)); };
      setType(cur.type);
      $('#type', d).addEventListener('click', e => { if (e.target.dataset.t) setType(e.target.dataset.t); });
      $('#photo', d).addEventListener('change', async e => { if (e.target.files[0]) { cur.photo = await resizePhoto(e.target.files[0]); toast('Photo added'); } });
      $('[data-close]', d).addEventListener('click', () => d.close());
      $('#rm', d)?.addEventListener('click', async () => {
        if (!(await confirmBox('Delete this vehicle? Rides keep their data.', 'Delete', true))) return;
        await DB.del('vehicles', cur.id); S.vehicles = S.vehicles.filter(x => x.id !== cur.id);
        for (const r of S.rides.filter(r => r.vehicleId === cur.id)) { r.vehicleId = null; await DB.put('rides', r); }
        d.close(); render();
      });
      $('#save', d).addEventListener('click', async () => {
        cur.make = $('#make', d).value.trim(); cur.model = $('#model', d).value.trim(); cur.year = $('#year', d).value.trim(); cur.isDefault = $('#def', d).checked;
        if (cur.isDefault) for (const o of S.vehicles) if (o.id !== cur.id && o.isDefault) { o.isDefault = false; await DB.put('vehicles', o); }
        await DB.put('vehicles', cur);
        const i = S.vehicles.findIndex(x => x.id === cur.id); if (i >= 0) S.vehicles[i] = cur; else S.vehicles.push(cur);
        d.close(); render();
      });
    });
}

function cardsView() {
  const { y, m } = S.cardMonth, rs = L.ridesInMonth(S.rides, y, m), ok = rs.length >= L.POSTCARD_MIN;
  return `<h1>Postcards</h1>
  <div class="pm panel" style="margin-top:12px"><button class="btn" id="prev" aria-label="Previous month">←</button><div class="num" style="font-size:18px;letter-spacing:.1em">${L.monthName(m)} ${y}</div><button class="btn" id="next" aria-label="Next month">→</button></div>
  ${ok ? `<canvas id="pc" style="width:100%;height:auto;border:1px solid var(--line);margin-top:12px;display:block"></canvas><div class="row"><button class="btn primary" id="share">Share / save</button></div>`
       : `<div class="empty"><div class="num" style="font-size:28px;color:var(--blue-hi)">${rs.length} / ${L.POSTCARD_MIN}</div>Make ${L.POSTCARD_MIN} rides in a month to unlock its postcard.</div>`}`;
}
async function bindCards() {
  const { y, m } = S.cardMonth;
  const move = d => { const t = new Date(y, m + d, 1); S.cardMonth = { y: t.getFullYear(), m: t.getMonth() }; render(); };
  $('#prev').addEventListener('click', () => move(-1)); $('#next').addEventListener('click', () => move(1));
  const rs = L.ridesInMonth(S.rides, y, m);
  if (rs.length >= L.POSTCARD_MIN) {
    const cv = $('#pc'); await renderPostcard(cv, rs, y, m);
    $('#share').addEventListener('click', () => shareCanvas(cv, `${APP.toLowerCase()}-${y}-${String(m + 1).padStart(2, '0')}.png`));
  }
}

function settingsView() {
  return `<div class="pm"><a class="link" href="#/">← Back</a></div><h1 style="margin-top:8px">Settings</h1>
  <div class="panel" style="margin-top:12px"><div class="label">Units</div>
    <div class="seg" id="units"><button data-u="km" class="${S.units === 'km' ? 'on' : ''}">km</button><button data-u="mi" class="${S.units === 'mi' ? 'on' : ''}">mi</button></div></div>
  <div class="panel"><div class="label">Backup</div>
    <p class="muted" style="margin:8px 0 0">Rides live only on this phone. Export a backup now and then, especially on iPhone, where Safari can clear data for apps not opened for a long time.</p>
    <div class="row"><button class="btn" id="export">Export backup</button><label class="btn" style="cursor:pointer">Import<input type="file" id="import" accept=".json,.gpx,application/json,application/gpx+xml" hidden></label></div></div>
  <div class="panel"><div class="label">Data</div><div class="row"><button class="btn" id="sample">Add sample ride</button><button class="btn danger" id="wipe">Delete all data</button></div>
    <p class="hint" id="store"></p></div>
  <p class="hint">${APP} · all data stays on this device · no accounts, no tracking</p>`;
}
function bindSettings() {
  $('#units').addEventListener('click', async e => { const u = e.target.dataset.u; if (!u) return; S.units = u; await DB.setMeta('units', u); render(); });
  $('#sample').addEventListener('click', addSample);
  $('#export').addEventListener('click', () => {
    const data = { app: APP, version: 1, exportedAt: Date.now(), rides: S.rides, vehicles: S.vehicles };
    download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `${APP.toLowerCase()}-backup-${new Date().toISOString().slice(0, 10)}.json`);
  });
  $('#import').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try { toast(await importFile(f)); await load(); render(); } catch (err) { toast('Import failed: ' + err.message, 4000); }
  });
  $('#wipe').addEventListener('click', async () => {
    if (!(await confirmBox('Delete ALL rides and vehicles on this phone?', 'Delete all', true))) return;
    await Promise.all([DB.clear('rides'), DB.clear('vehicles'), DB.del('meta', 'draft')]); S.rides = []; S.vehicles = []; toast('All data deleted'); render();
  });
  navigator.storage?.persisted?.().then(p => { const n = $('#store'); if (n) n.textContent = p ? 'Storage: protected from automatic clearing.' : 'Storage: not protected. Export backups regularly.'; });
}
async function importFile(f) {
  const text = await f.text();
  if (/\.gpx$/i.test(f.name) || text.trimStart().startsWith('<?xml') || text.includes('<gpx')) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('invalid GPX');
    const pts = [...doc.querySelectorAll('trkpt')].map(n => ({ t: Date.parse(n.querySelector('time')?.textContent || '') || NaN, lat: +n.getAttribute('lat'), lon: +n.getAttribute('lon'), alt: n.querySelector('ele') ? +n.querySelector('ele').textContent : null, acc: 5, spd: null }));
    if (pts.length < 2 || pts.some(p => !Number.isFinite(p.t) || !Number.isFinite(p.lat))) throw new Error('GPX needs timestamps');
    const stats = L.computeStats(pts), name = doc.querySelector('trk > name')?.textContent || L.rideTitle(pts[0].t);
    await saveRide({ id: L.uid(), name, startedAt: pts[0].t, endedAt: pts[pts.length - 1].t, vehicleId: defaultVehicle()?.id ?? null, points: pts, ...stats });
    return 'GPX imported';
  }
  const data = JSON.parse(text);
  if (!Array.isArray(data.rides)) throw new Error('not a backup file');
  for (const r of data.rides) await DB.put('rides', r);
  for (const v of data.vehicles || []) await DB.put('vehicles', v);
  return `Imported ${data.rides.length} rides`;
}

// ---------------------------------------------------------------- router
function route() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [, a, b] = h.split('/');
  if (a === 'ride') return { tab: 'log', html: rideView(b), bind: () => bindRide(b) };
  if (a === 'rec') return { tab: 'rec', html: recView(), bind: bindRec };
  if (a === 'garage') return { tab: 'garage', html: garageView(), bind: bindGarage };
  if (a === 'cards') return { tab: 'cards', html: cardsView(), bind: bindCards };
  if (a === 'settings') return { tab: 'log', html: settingsView(), bind: bindSettings };
  return { tab: 'log', html: logbookView(), bind: bindLogbook };
}
function render() {
  const r = route();
  const tabs = [['log', '#/', 'LOG'], ['rec', '#/rec', rec ? '● REC' : 'REC'], ['garage', '#/garage', 'GARAGE'], ['cards', '#/cards', 'CARDS']];
  root.innerHTML = `<header class="top"><div class="brand">${APP.slice(0, -1)}<b>${APP.slice(-1)}</b></div>
    <div class="status" id="status">${statusHtml()}</div><a class="link" href="#/settings">Settings</a></header>
    <main>${r.html}</main>
    <nav class="tabs" aria-label="Main"><div>${tabs.map(([k, href, t]) => `<a href="${href}" class="${k === 'rec' ? 'rec ' : ''}${k === r.tab ? 'on' : ''}" ${k === r.tab ? 'aria-current="page"' : ''}>${t}</a>`).join('')}</div></nav>`;
  r.bind?.();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', render);

(async function init() {
  try { await load(); } catch (e) { root.innerHTML = '<div class="empty">Storage is unavailable in this browser mode (private browsing?).</div>'; return; }
  DB.persist();
  if (!location.hash) location.hash = '#/';
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
})();
