import * as L from './lib.js';
import * as DB from './db.js';
import * as M from './map.js';

const APP = 'VEKTOR';
const $ = (s, r = document) => r.querySelector(s);
const root = $('#sheet-body');

const S = {
  rides: [], vehicles: [], units: 'km',
  name: '', mapStyle: 'dark', selecting: false, select: new Set(),
  gps: 'idle',                 // idle | searching | locked | denied | unsupported
  cardMonth: (() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; })(),
};
let rec = null;                // active recording, survives tab changes
let tick = null;

// ---------------------------------------------------------------- data
async function load() {
  const [rides, vehicles, units, name, mapStyle] = await Promise.all([DB.all('rides'), DB.all('vehicles'), DB.getMeta('units', 'km'), DB.getMeta('name', ''), DB.getMeta('mapStyle', 'dark')]);
  S.name = name; S.mapStyle = M.STYLES[mapStyle] ? mapStyle : 'dark';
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
  document.body.append(t); setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 320); }, ms);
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
    ctx.strokeStyle = '#151515'; ctx.lineWidth = 2;
    for (let x = 0; x <= W; x += 60) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y <= H; y += 60) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  }
  ctx.fillStyle = '#007ba7'; ctx.fillRect(0, 0, W, 10);
}
function txt(ctx, s, x, y, { size = 40, weight = 500, color = '#dcdcdc', align = 'left', font = FONT_MONO, spacing = 0 } = {}) {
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
  ctx.shadowColor = '#007ba7'; ctx.shadowBlur = 40; ctx.strokeStyle = 'rgba(0,123,167,.6)'; ctx.lineWidth = 22; path(); ctx.stroke();
  ctx.shadowBlur = 0; ctx.strokeStyle = '#3fb0dc'; ctx.lineWidth = 9; path(); ctx.stroke();
  const a = xy[0], b = xy[xy.length - 1];
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(a[0], a[1], 15, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#007ba7'; ctx.fillRect(b[0] - 15, b[1] - 15, 30, 30);
  ctx.restore();
}
function statBlock(ctx, items, y) {
  const W = 1080, colW = (W - 160) / items.length;
  items.forEach((it, i) => {
    const x = 80 + i * colW;
    txt(ctx, it.label, x, y, { size: 26, color: '#8c9aa3', spacing: 4 });
    txt(ctx, it.value, x, y + 62, { size: 52, weight: 700 });
    if (it.unit) { ctx.font = `700 52px ${FONT_MONO}`; const w = ctx.measureText(it.value).width; txt(ctx, it.unit, x + w + 10, y + 62, { size: 26, color: '#8c9aa3' }); }
  });
}
async function renderRideCard(canvas, ride, vehicle, img) {
  await fontsReady();
  const W = 1080, H = 1350, u = S.units, ctx = canvas.getContext('2d');
  canvas.width = W; canvas.height = H;
  cardBase(ctx, W, H, img);
  txt(ctx, APP, 80, 110, { size: 34, weight: 700, spacing: 10 });
  txt(ctx, L.fmtDate(ride.startedAt), W - 80, 110, { size: 28, color: '#8c9aa3', align: 'right', spacing: 3 });
  drawRoute(ctx, ride.points, { x: 60, y: 170, w: 960, h: 600 });
  txt(ctx, L.fmtDist(ride.distanceM, u), 80, 960, { size: 200, weight: 600, color: '#e4e4e4' });
  ctx.font = `700 200px ${FONT_MONO}`; const dw = ctx.measureText(L.fmtDist(ride.distanceM, u)).width;
  txt(ctx, L.unitDist(u).toUpperCase(), 100 + dw, 960, { size: 56, color: '#fff', weight: 600 });
  statBlock(ctx, [
    { label: 'MOVING', value: L.fmtDur(ride.movingTimeS) },
    { label: 'AVG', value: L.fmtSpeed(ride.avgSpeedMs, u), unit: L.unitSpeed(u) },
    { label: 'TOP', value: L.fmtSpeed(ride.topSpeedMs, u), unit: L.unitSpeed(u) },
  ], 1060);
  txt(ctx, vehicle ? vehicleName(vehicle).toUpperCase() : ride.name.toUpperCase(), 80, 1262, { size: 30, color: '#8c9aa3', spacing: 4 });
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
  txt(ctx, 'LONGEST RIDE', 80, 890, { size: 24, color: '#8c9aa3', spacing: 4 });
  txt(ctx, `${L.fmtDist(longest.distanceM, u)} ${L.unitDist(u).toUpperCase()}`, 80, 940, { size: 44, weight: 600, color: '#e4e4e4' });
  statBlock(ctx, [
    { label: 'RIDES', value: String(rides.length) },
    { label: 'DISTANCE', value: L.fmtDist(dist, u), unit: L.unitDist(u) },
    { label: 'MOVING', value: L.fmtDur(time) },
  ], 1060);
  txt(ctx, `TOP SPEED ${L.fmtSpeed(Math.max(...rides.map(r => r.topSpeedMs)), u)} ${L.unitSpeed(u).toUpperCase()}`, 80, 1262, { size: 30, color: '#8c9aa3', spacing: 4 });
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
  M.startLive();
  watch(); await lockScreen(); startTick(); setSnap('mid'); render();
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
  M.pushLive(p);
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
  stopWatch(); stopTick(); rec = null; S.gps = 'idle'; M.endLive();
  await DB.del('meta', 'draft').catch(() => {});
  await finishRide(r);
}
async function finishRide(r) {
  const stats = L.computeStats(r.points);
  if (r.points.length < 2 || stats.distanceM < 50) {
    toast('Ride too short to save'); return render();
  }
  const endedAt = r.points[r.points.length - 1].t;
  const ride = { id: L.uid(), name: L.rideName(r.startedAt), startedAt: r.startedAt, endedAt, vehicleId: r.vehicleId, points: r.points, ...stats };
  await saveRide(ride);
  location.hash = `#/ride/${ride.id}`;
}

// ---------------------------------------------------------------- views


// ---- charts (single series: one hue, thin rounded bars, one direct label, readout on tap)
function weekChart() {
  const u = S.units, days = L.lastDays(S.rides, 7);
  const total = days.reduce((a, d) => a + d.distanceM, 0), max = Math.max(...days.map(d => d.distanceM), 1);
  const W = 320, H = 116, bw = 30, gap = (W - 7 * bw) / 6, base = 88, top = 24;
  let bars = '', labels = '';
  days.forEach((d, i) => {
    const x = i * (bw + gap), h = d.distanceM > 0 ? Math.max(6, (d.distanceM / max) * (base - top)) : 0, y = base - h;
    if (h > 0) bars += `<path class="bar" style="--i:${i}" d="M${x} ${base}V${y + 5}Q${x} ${y} ${x + 5} ${y}H${x + bw - 5}Q${x + bw} ${y} ${x + bw} ${y + 5}V${base}Z" fill="${d.isToday ? '#3fb0dc' : '#ffffff'}" fill-opacity="${d.isToday ? 1 : 0.2}"/>`;
    else bars += `<rect x="${x}" y="${base - 2}" width="${bw}" height="2" rx="1" fill="rgba(255,255,255,.14)"/>`;
    if (d.distanceM === max && d.distanceM > 0) bars += `<text x="${x + bw / 2}" y="${y - 7}" text-anchor="middle" class="chart-val">${L.fmtDist(d.distanceM, u)}</text>`;
    bars += `<rect class="hit" data-i="${i}" x="${x - gap / 2}" y="0" width="${bw + gap}" height="${H}" fill="transparent"/>`;
    labels += `<text x="${x + bw / 2}" y="108" text-anchor="middle" class="chart-day${d.isToday ? ' today' : ''}">${d.label}</text>`;
  });
  const summary = days.map(d => `${d.full}: ${L.fmtDist(d.distanceM, u)} ${L.unitDist(u)}`).join(', ');
  return `<div class="card wk"><div class="wk-h"><span class="eyebrow">Last 7 days</span><span class="num wk-read" id="wk-read" aria-live="polite">${L.fmtDist(total, u)}<small>${L.unitDist(u)}</small></span></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Distance per day, last 7 days. ${summary}"><path d="M0 ${base}H${W}" stroke="rgba(255,255,255,.1)" stroke-width="1"/>${bars}${labels}</svg></div>`;
}
function profileSvg(r) {
  const u = S.units, p = L.speedProfile(r.points, 60);
  if (p.length < 4) return '';
  const k = u === 'mi' ? 3.6 / 1.609344 : 3.6, vals = p.map(v => v * k), max = Math.max(...vals, 1);
  const W = 320, H = 96, pt = 8, pb = 4;
  const x = i => (i / (vals.length - 1)) * W, y = v => H - pb - (v / max) * (H - pt - pb);
  const line = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  return `<div class="card prof"><div class="wk-h"><span class="eyebrow">Speed</span><span class="num wk-read">${max.toFixed(0)}<small>${L.unitSpeed(u)} peak</small></span></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Speed across the ride, peak ${max.toFixed(0)} ${L.unitSpeed(u)}"><path class="area" d="${line}L${W} ${H - pb}L0 ${H - pb}Z" fill="#ffffff" fill-opacity=".06"/><path class="line" pathLength="1" d="${line}" fill="none" stroke="#3fb0dc" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><path d="M0 ${H - pb}H${W}" stroke="rgba(255,255,255,.14)" stroke-width="1"/></svg>
    <div class="prof-x"><span>Start</span><span>Finish</span></div></div>`;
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

async function vehicleDialog(v) {
  const cur = v ? { ...v } : { id: L.uid(), type: 'bike', make: '', model: '', year: '', photo: '', isDefault: !S.vehicles.length, createdAt: Date.now() };
  await modal(`<h2>${v ? 'Edit vehicle' : 'Add vehicle'}</h2>
    <div class="eyebrow">Type</div><div class="seg full" id="type"><button data-t="bike">Bike</button><button data-t="car">Car</button></div>
    <label class="f"><span>Make</span><input type="text" id="make" value="${L.esc(cur.make)}" maxlength="30"></label>
    <label class="f"><span>Model</span><input type="text" id="model" value="${L.esc(cur.model)}" maxlength="30"></label>
    <label class="f"><span>Year</span><input type="number" id="year" value="${L.esc(cur.year)}" min="1900" max="2100" inputmode="numeric"></label>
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

// ---------------------------------------------------------------- shell: sheet, map, dock
const sheet = $('#sheet');
const body = root;
const initials = () => L.initials(S.name);
function heights() { const h = innerHeight; return { peek: 176, mid: Math.round(Math.min(h * 0.58, 620)), full: h - 100 }; }
let snap = 'mid', cur = {}, lastKey = null;
function setSnap(name, animate = true) {
  snap = name;
  const h = heights()[name];
  sheet.style.transition = animate ? 'height .6s cubic-bezier(.22,1,.36,1)' : 'none';
  sheet.style.height = h + 'px';
  M.setSheetPad(h);
  clearTimeout(setSnap.t);
  setSnap.t = setTimeout(() => cur.map?.(), 340);
}
(function dragSheet() {
  let on = false, startY = 0, startH = 0, lastY = 0, lastT = 0, v = 0;
  sheet.addEventListener('pointerdown', e => {
    if (!e.target.closest('.grab, .sheet-head') || e.target.closest('button, a, input, select, label')) return;
    on = true; startY = lastY = e.clientY; startH = sheet.getBoundingClientRect().height; lastT = performance.now(); v = 0;
    sheet.style.transition = 'none'; sheet.setPointerCapture?.(e.pointerId);
  });
  sheet.addEventListener('pointermove', e => {
    if (!on) return;
    const H = heights(), h = Math.max(H.peek - 24, Math.min(H.full, startH - (e.clientY - startY)));
    sheet.style.height = h + 'px';
    const now = performance.now(); v = (lastY - e.clientY) / Math.max(1, now - lastT); lastY = e.clientY; lastT = now;
  });
  const end = () => {
    if (!on) return; on = false;
    const H = heights(), proj = sheet.getBoundingClientRect().height + v * 200;
    let best = 'mid'; for (const n of Object.keys(H)) if (Math.abs(H[n] - proj) < Math.abs(H[best] - proj)) best = n;
    setSnap(best);
  };
  sheet.addEventListener('pointerup', end); sheet.addEventListener('pointercancel', end);
})();

function updateDot() {
  const d = $('#brand-dot'); if (!d) return;
  d.className = 'dot ' + (rec && !rec.paused ? 'rec' : S.gps === 'locked' ? 'on' : '');
}
const stat = (label, v) => `<div class="stat"><div class="eyebrow">${label}</div><div class="v num">${v}</div></div>`;
function locate(silent) {
  if (!('geolocation' in navigator)) return silent || toast('This browser has no GPS support');
  const last = rec?.points[rec.points.length - 1];
  if (last) { M.refollow(); M.locateTo(last.lat, last.lon); return; }
  navigator.geolocation.getCurrentPosition(p => {
    const c = p.coords; S.gps = 'locked'; updateDot();
    M.setUser(c.latitude, c.longitude); M.locateTo(c.latitude, c.longitude);
  }, e => { if (!silent) toast(e.code === 1 ? 'Location permission denied' : 'Could not find your location'); }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 });
}

// ---------------------------------------------------------------- views
function sketchSvg(points) {
  const xy = L.project(points, 88, 58, 7, 140), d = L.pathD(xy);
  if (xy.length < 2) return '<svg viewBox="0 0 88 58" aria-hidden="true"></svg>';
  return `<svg viewBox="0 0 88 58" aria-hidden="true"><path d="${d}" fill="none" stroke="#3fb0dc" stroke-opacity=".3" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/><path class="core" pathLength="1" d="${d}" fill="none" stroke="#c4c4c4" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
const headRight = extra => `<div class="head-r">${extra || ''}<button class="avatar" id="avatar" aria-label="Settings">${L.esc(initials())}</button></div>`;

function ridesView() {
  const u = S.units, now = Date.now();
  const rows = S.rides.map((r, idx) => {
    const v = vehicleById(r.vehicleId), sel = S.select.has(r.id);
    return `<li style="--i:${Math.min(idx, 9)}"><a class="ride" style="--i:${Math.min(idx, 9)}" href="#/ride/${r.id}" data-id="${r.id}">${S.selecting ? `<span class="check ${sel ? 'on' : ''}"></span>` : ''}
      <div class="sketch">${sketchSvg(r.points)}</div>
      <div style="min-width:0"><div class="rd-title">${L.esc(L.rideDay(r.startedAt, now))}</div>
        <div class="rd-time">${L.fmtClock12(r.startedAt)} – ${L.fmtClock12(r.endedAt)}</div>
        <div class="rd-meta">${L.fmtDist(r.distanceM, u)} ${L.unitDist(u)} · ${L.fmtDur(r.movingTimeS)}${v ? ' · ' + L.esc(vehicleName(v)) : ''}</div></div>
      <div class="rd-speed"><b>${Math.round(+L.fmtSpeed(r.topSpeedMs, u))}</b><span>${L.unitSpeed(u).toUpperCase()}</span></div></a></li>`;
  }).join('');
  const n = S.select.size;
  return `<div class="sheet-head"><h1>Rides</h1>${headRight(S.rides.length ? `<button class="chip ${S.selecting ? 'on' : ''}" id="selbtn">${S.selecting ? 'Done' : 'Select'}</button>` : '')}</div>
  ${S.rides.length ? `<ul class="rides ${S.selecting ? 'selecting' : ''}">${rows}</ul>`
    : `<div class="empty"><svg class="glyph" viewBox="0 0 64 64" aria-hidden="true"><path d="M12 44c-6-10 2-26 16-26 8 0 8 10 16 10s10-8 10-8" fill="none" stroke="#3fb0dc" stroke-width="3" stroke-linecap="round"/><circle cx="12" cy="44" r="4" fill="#000" stroke="#fff" stroke-width="2.5"/><circle cx="54" cy="20" r="4" fill="#3fb0dc"/></svg>
       <div style="font-weight:600;color:var(--text);font-size:17px">No rides yet</div><div style="margin-top:4px">Record your first ride, or add a sample to explore.</div>
       <div class="row"><a class="btn primary" href="#/rec">Start recording</a><button class="btn ghost" id="sample">Add sample ride</button></div></div>`}
  ${S.selecting && n ? `<div class="actionbar"><button class="btn danger" id="del">Delete ${n}</button>${n === 2 ? '<button class="btn" id="mrg">Merge</button>' : ''}</div>` : ''}`;
}
function bindRides() {
  $('#avatar')?.addEventListener('click', () => { location.hash = '#/settings'; });
  $('#sample')?.addEventListener('click', addSample);
  $('#selbtn')?.addEventListener('click', () => { S.selecting = !S.selecting; S.select.clear(); render(true); });
  root.querySelectorAll('.ride').forEach(a => a.addEventListener('click', e => {
    if (!S.selecting) return;
    e.preventDefault();
    const id = a.dataset.id; S.select.has(id) ? S.select.delete(id) : S.select.add(id); render(true);
  }));
  $('#del')?.addEventListener('click', async () => {
    const ids = [...S.select];
    if (!(await confirmBox(`Delete ${ids.length} ${ids.length === 1 ? 'ride' : 'rides'}?`, 'Delete', true))) return;
    for (const id of ids) await DB.del('rides', id);
    S.rides = S.rides.filter(r => !ids.includes(r.id)); S.selecting = false; S.select.clear(); toast('Deleted'); render();
  });
  $('#mrg')?.addEventListener('click', async () => {
    const [a, b] = [...S.select].map(id => S.rides.find(r => r.id === id));
    const m = L.mergeRides(a, b), gone = m.id === a.id ? b : a;
    await saveRide(m); await DB.del('rides', gone.id); S.rides = S.rides.filter(r => r.id !== gone.id);
    S.selecting = false; S.select.clear(); toast('Rides merged'); render();
  });
}

function rideView(r) {
  if (!r) return `<div class="sheet-head"><a class="back" href="#/">Rides</a></div><div class="empty">Ride not found.</div>`;
  const u = S.units;
  return `<div class="sheet-head"><a class="back" href="#/">Rides</a><div class="head-r"><button class="chip" id="card">Share</button></div></div>
  <h1 style="font-size:30px;margin:0;font-weight:700;letter-spacing:-.02em">${L.esc(r.name)}</h1>
  <div class="sub">${L.esc(L.rideDay(r.startedAt))} · ${L.fmtClock12(r.startedAt)} – ${L.fmtClock12(r.endedAt)}</div>
  <section class="hero" style="padding-top:14px"><div class="eyebrow">Distance</div><div class="big"><span data-count>${L.fmtDist(r.distanceM, u)}</span><span class="unit">${L.unitDist(u)}</span></div></section>
  <div class="stats">${stat('Moving', L.fmtDur(r.movingTimeS))}${stat('Average', `${L.fmtSpeed(r.avgSpeedMs, u)}<small>${L.unitSpeed(u)}</small>`)}${stat('Top', `${L.fmtSpeed(r.topSpeedMs, u)}<small>${L.unitSpeed(u)}</small>`)}</div>
  <div class="stats two">${stat('Stopped', L.fmtDur(r.stoppedTimeS))}${stat('Climb', `${Math.round(r.elevationGainM)}<small>m</small>`)}</div>
  ${profileSvg(r)}
  <div class="select"><span class="eyebrow">Vehicle</span>
    <select id="veh"><option value="">No vehicle</option>${S.vehicles.map(x => `<option value="${x.id}" ${x.id === r.vehicleId ? 'selected' : ''}>${L.esc(vehicleName(x))}</option>`).join('')}</select></div>
  <div class="row"><button class="btn small" id="gpx">GPX</button><button class="btn small" id="rename">Rename</button><button class="btn small" id="merge">Merge</button><button class="btn small danger" id="delete">Delete</button></div>`;
}
function bindRide(r) {
  if (!r) return;
  $('#veh').addEventListener('change', async e => { r.vehicleId = e.target.value || null; await saveRide(r); toast('Vehicle updated'); });
  $('#rename').addEventListener('click', async () => { const n = await askText('Rename ride', r.name); if (n) { r.name = n; await saveRide(r); render(true); } });
  $('#gpx').addEventListener('click', () => download(new Blob([L.toGpx(r)], { type: 'application/gpx+xml' }), `${r.name.replace(/[^\w]+/g, '-')}.gpx`));
  $('#delete').addEventListener('click', async () => {
    if (!(await confirmBox('Delete this ride?', 'Delete', true))) return;
    await DB.del('rides', r.id); S.rides = S.rides.filter(x => x.id !== r.id); location.hash = '#/';
  });
  $('#merge').addEventListener('click', async () => {
    const others = S.rides.filter(x => x.id !== r.id);
    if (!others.length) return toast('No other ride to merge with');
    const pick = await choose('Merge with which ride?', others.map(o => ({ label: `${L.rideDay(o.startedAt)} · ${L.fmtDist(o.distanceM, S.units)} ${L.unitDist(S.units)}`, ride: o })));
    if (!pick) return;
    const m = L.mergeRides(r, pick.ride), gone = m.id === r.id ? pick.ride : r;
    await saveRide(m); await DB.del('rides', gone.id); S.rides = S.rides.filter(x => x.id !== gone.id);
    toast('Rides merged'); location.hash = `#/ride/${m.id}`; render();
  });
  $('#card').addEventListener('click', () => openRideCard(r));
}

function recView() {
  const u = S.units, veh = defaultVehicle();
  if (!rec) {
    return `<div class="sheet-head"><h1>Record</h1>${headRight()}</div>
    <div class="rec-idle">
      <a class="chipbtn" href="#/garage"><span class="dot ${veh ? 'on' : ''}"></span>${veh ? L.esc(vehicleName(veh)) : 'Add a vehicle'}</a>
      <button class="start" id="start" aria-label="Start ride">START</button>
      <p class="hint"><b>Keep this screen on</b> and the app open while riding. A phone browser stops tracking when the screen locks.${S.gps === 'denied' ? '<br><br><b>Location is blocked.</b> Allow it in your browser or site settings, then try again.' : ''}</p>
    </div>`;
  }
  return `<div id="live">
    <div class="live-top"><span class="dot ${rec.paused ? '' : 'rec'}"></span><span class="eyebrow">${rec.paused ? 'Paused' : 'Recording'}</span><span class="clock num" id="l-clock">00:00:00</span></div>
    <div class="live-main"><div class="live-dist"><span class="big" id="l-dist">0.00</span><span class="unit">${L.unitDist(u)}</span></div>
      <div class="live-speed"><span class="num" id="l-cur">0.0</span><span class="unit">${L.unitSpeed(u)}</span></div></div>
    <div class="controls"><button class="btn" id="pause">${rec.paused ? 'Resume' : 'Pause'}</button><button class="btn danger" id="stop">Stop</button></div>
    <div class="stats">${stat('Average', `<span id="l-avg">0.0</span><small>${L.unitSpeed(u)}</small>`)}${stat('Top', `<span id="l-top">0.0</span><small>${L.unitSpeed(u)}</small>`)}${stat('Climb', '<span id="l-elev">0</span><small>m</small>')}</div>
    <div class="stats two">${stat('Moving', '<span id="l-move">0:00</span>')}${stat('Stopped', '<span id="l-stop">0:00</span>')}</div>
    <p class="hint" id="l-fix" style="margin-top:14px;text-align:center"></p>
  </div>`;
}
async function bindRec() {
  $('#avatar')?.addEventListener('click', () => { location.hash = '#/settings'; });
  $('#start')?.addEventListener('click', startRecording);
  $('#pause')?.addEventListener('click', pauseRec);
  $('#stop')?.addEventListener('click', async () => { if (await confirmBox('Stop and save this ride?', 'Stop', false)) stopRec(); });
  updateLive();
  if (!rec) {
    const draft = await DB.getMeta('draft', null);
    if (draft?.points?.length > 1 && !$('#draft')) {
      const box = document.createElement('div');
      box.id = 'draft'; box.className = 'card'; box.style.cssText = 'padding:16px;width:100%;margin-bottom:18px;text-align:left';
      box.innerHTML = `<div class="eyebrow">Unfinished ride found</div><div class="row"><button class="btn primary" data-a="save">Save it</button><button class="btn danger" data-a="drop">Discard</button></div>`;
      $('.rec-idle')?.prepend(box);
      box.addEventListener('click', async e => {
        const a = e.target.dataset.a; if (!a) return;
        await DB.del('meta', 'draft');
        if (a === 'save') await finishRide({ ...draft }); else box.remove();
      });
    }
  }
}
function updateLive() {
  updateDot();
  if (!rec || !$('#live')) return;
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
}
async function addSample() {
  const r = L.sampleRide(Date.now() - 3600e3, defaultVehicle()?.id ?? null);
  await saveRide(r); toast('Sample ride added'); render();
}

function statsView() {
  const t = L.lifetime(S.rides), u = S.units;
  const o = L.odometer(u === 'mi' ? t.distanceM / L.MI : t.distanceM / L.KM);
  const first = S.rides.length ? new Date(Math.min(...S.rides.map(r => r.startedAt))) : null;
  const since = first ? `since ${L.monthName(first.getMonth())} ${first.getFullYear()}` : 'start riding to fill this in';
  const reel = (d, i) => `<span class="reel" style="--d:${d};--i:${i}">${'0123456789'.split('').map(n => `<b>${n}</b>`).join('')}</span>`;
  const tiles = o.int.map((d, i) => `<span class="t ${i < o.lead ? 'lead' : ''}">${reel(d, i)}</span>`).join('') + '<span class="pt">.</span>' + `<span class="t dec">${reel(o.dec, 6)}</span>`;
  const { y, m } = S.cardMonth, n = L.ridesInMonth(S.rides, y, m).length;
  return `<div class="sheet-head"><h1>Stats</h1>${headRight()}</div>
  <div class="atlas">Personal atlas · ${since}</div>
  <h2 class="atlas-title">Logbook</h2>
  <div class="odo" role="img" aria-label="Total distance ${L.fmtDist(t.distanceM, u)} ${L.unitDist(u)}">${tiles}</div>
  <div class="odo-foot"><span>${L.unitDist(u)}</span><span>${t.aroundWorld.toFixed(1)}× around the world</span></div>
  <div class="kv"><div><b>${t.count}</b><span>Rides</span></div><div><b>${L.fmtClock(t.movingTimeS)}</b><span>Moving time</span></div></div>
  ${weekChart()}
  <div class="duo">
    <div class="card"><div class="eyebrow">Longest</div><div class="v">${t.longest ? L.fmtDist(t.longest.distanceM, u) : '–'}<small>${L.unitDist(u)}</small></div></div>
    <div class="card"><div class="eyebrow">Fastest</div><div class="v">${t.fastest ? L.fmtSpeed(t.fastest.topSpeedMs, u) : '–'}<small>${L.unitSpeed(u)}</small></div></div>
  </div>
  <div class="group"><a class="item" href="#/cards"><span>Monthly postcard<br><span class="muted" style="font-size:13px">${L.monthName(m)} ${y} · ${n} of ${L.POSTCARD_MIN} rides</span></span><span class="chev">›</span></a></div>`;
}
function bindStats() {
  $('#avatar')?.addEventListener('click', () => { location.hash = '#/settings'; });
  const read = $('#wk-read'); if (!read) return;
  const days = L.lastDays(S.rides, 7), u = S.units, total = days.reduce((a, d) => a + d.distanceM, 0);
  const home = `${L.fmtDist(total, u)}<small>${L.unitDist(u)}</small>`;
  let on = -1;
  root.querySelectorAll('.wk .hit').forEach(h => h.addEventListener('click', () => {
    const i = +h.dataset.i; on = on === i ? -1 : i;
    read.innerHTML = on < 0 ? home : `${days[i].full} · ${L.fmtDist(days[i].distanceM, u)}<small>${L.unitDist(u)}</small>`;
  }));
}

function garageView() {
  const u = S.units;
  const cards = S.vehicles.map(v => {
    const rs = S.rides.filter(r => r.vehicleId === v.id), dist = rs.reduce((s, r) => s + r.distanceM, 0);
    return `<div class="vehicle" data-id="${v.id}" role="button" tabindex="0">
      <div class="ph" style="${v.photo ? `background-image:url(${v.photo})` : ''}">${v.photo ? '' : v.type === 'car' ? 'CAR' : 'BIKE'}</div>
      <div style="min-width:0"><div class="name">${L.esc(vehicleName(v))}</div>
        <div class="meta">${v.year ? L.esc(v.year) + ' · ' : ''}${rs.length} ${rs.length === 1 ? 'ride' : 'rides'} · ${L.fmtDist(dist, u)} ${L.unitDist(u)}</div></div>
      ${v.isDefault ? '<span class="badge">Default</span>' : ''}</div>`;
  }).join('');
  return `<div class="sheet-head"><h1>Garage</h1>${headRight('<button class="chip" id="addveh">+ Add</button>')}</div>
    ${S.vehicles.length ? `<div class="vehicles">${cards}</div>` : '<div class="empty">Add your bikes and cars. The default vehicle is attached to every new ride.</div>'}`;
}
function bindGarage() {
  $('#avatar')?.addEventListener('click', () => { location.hash = '#/settings'; });
  $('#addveh').addEventListener('click', () => vehicleDialog());
  root.querySelectorAll('.vehicle').forEach(el => {
    const open = () => vehicleDialog(vehicleById(el.dataset.id));
    el.addEventListener('click', open);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  });
}

function cardsView() {
  const { y, m } = S.cardMonth, rs = L.ridesInMonth(S.rides, y, m), ok = rs.length >= L.POSTCARD_MIN;
  return `<div class="sheet-head"><a class="back" href="#/stats">Stats</a></div>
  <h1 style="font-size:30px;margin:0;font-weight:700;letter-spacing:-.02em">Postcards</h1><div class="sub">A shareable summary of the month, unlocked at ${L.POSTCARD_MIN} rides.</div>
  <div class="monthbar" style="margin-top:16px"><button id="prev" aria-label="Previous month">‹</button><div class="m">${L.monthName(m)} ${y}</div><button id="next" aria-label="Next month">›</button></div>
  ${ok ? `<canvas id="pc" class="cv"></canvas><div class="row"><button class="btn primary block" id="share">Share / save</button></div>`
       : `<div class="empty" style="margin-top:16px"><div class="num" style="font-size:44px;color:var(--blue-hi)">${rs.length} / ${L.POSTCARD_MIN}</div><div style="margin-top:8px">Make ${L.POSTCARD_MIN} rides in a month to unlock its postcard.</div></div>`}`;
}
async function bindCards() {
  const { y, m } = S.cardMonth;
  const move = d => { const t = new Date(y, m + d, 1); S.cardMonth = { y: t.getFullYear(), m: t.getMonth() }; render(true); };
  $('#prev').addEventListener('click', () => move(-1)); $('#next').addEventListener('click', () => move(1));
  const rs = L.ridesInMonth(S.rides, y, m);
  if (rs.length >= L.POSTCARD_MIN) {
    const cv = $('#pc'); await renderPostcard(cv, rs, y, m);
    $('#share').addEventListener('click', () => shareCanvas(cv, `${APP.toLowerCase()}-${y}-${String(m + 1).padStart(2, '0')}.png`));
  }
}

function settingsView() {
  return `<div class="sheet-head"><a class="back" href="#/">Rides</a></div>
  <h1 style="font-size:30px;margin:0;font-weight:700;letter-spacing:-.02em">Settings</h1>
  <div class="group">
    <label class="item"><span>Your name</span><input type="text" id="name" value="${L.esc(S.name)}" placeholder="Optional" maxlength="30" autocomplete="off"></label>
    <div class="item"><span>Units</span><div class="seg" id="units"><button data-u="km" class="${S.units === 'km' ? 'on' : ''}">km</button><button data-u="mi" class="${S.units === 'mi' ? 'on' : ''}">mi</button></div></div>
    <div class="item"><span>Map</span><div class="seg" id="mapstyle">${Object.entries(M.STYLES).map(([k, v]) => `<button data-s="${k}" class="${S.mapStyle === k ? 'on' : ''}">${v.label}</button>`).join('')}</div></div>
  </div>
  <h2 class="section">Backup</h2>
  <div class="group">
    <button class="item" id="export"><span>Export backup</span><span class="chev">›</span></button>
    <label class="item" style="cursor:pointer"><span>Import backup or GPX</span><span class="chev">›</span><input type="file" id="import" accept=".json,.gpx,application/json,application/gpx+xml" hidden></label>
    <div class="note">Rides live only on this phone. Export a backup now and then, especially on iPhone, where Safari can clear data for apps not opened for a long time.</div>
  </div>
  <h2 class="section">Data</h2>
  <div class="group">
    <button class="item" id="sample"><span>Add sample ride</span><span class="chev">›</span></button>
    <button class="item danger" id="wipe"><span>Delete all data</span></button>
    <div class="note" id="store"></div>
  </div>
  <p class="hint" style="margin-top:26px;text-align:center">VEKTOR · rides never leave this device · no accounts, no tracking.<br>Map © OpenStreetMap contributors. Viewing the map loads tiles from OpenStreetMap; satellite is Esri imagery.</p>`;
}
function bindSettings() {
  $('#name').addEventListener('change', async e => { S.name = e.target.value.trim(); await DB.setMeta('name', S.name); toast('Saved'); });
  $('#units').addEventListener('click', async e => { const u = e.target.dataset.u; if (!u) return; S.units = u; await DB.setMeta('units', u); render(true); });
  $('#mapstyle').addEventListener('click', async e => { const s = e.target.dataset.s; if (!s) return; S.mapStyle = s; M.setStyle(s); await DB.setMeta('mapStyle', s); render(true); });
  $('#sample').addEventListener('click', addSample);
  $('#export').addEventListener('click', () => {
    const data = { app: APP, version: 1, exportedAt: Date.now(), rides: S.rides, vehicles: S.vehicles };
    download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `${APP.toLowerCase()}-backup-${new Date().toISOString().slice(0, 10)}.json`);
  });
  $('#import').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try { toast(await importFile(f)); await load(); render(true); } catch (err) { toast('Import failed: ' + err.message, 4000); }
  });
  $('#wipe').addEventListener('click', async () => {
    if (!(await confirmBox('Delete ALL rides and vehicles on this phone?', 'Delete all', true))) return;
    await Promise.all([DB.clear('rides'), DB.clear('vehicles'), DB.del('meta', 'draft')]); S.rides = []; S.vehicles = []; toast('All data deleted'); render(true);
  });
  navigator.storage?.persisted?.().then(p => { const n = $('#store'); if (n) n.textContent = p ? 'Storage: protected from automatic clearing.' : 'Storage: not protected. Export backups regularly.'; });
}

// ---------------------------------------------------------------- router
const atlasMap = () => { M.clearRoute(); M.showAtlas(S.rides); };
function route() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [, a, b] = h.split('/');
  if (a === 'ride') { const r = S.rides.find(x => x.id === b); return { key: 'ride', tab: 'rides', html: rideView(r), bind: () => bindRide(r), map: () => { M.clearAtlas(); if (r) M.showRide(r.points); }, snap: 'mid' }; }
  if (a === 'rec') return { key: 'rec', tab: '', rec: true, html: recView(), bind: bindRec, map: () => { M.clearAtlas(); if (!rec) M.clearRoute(); }, snap: rec ? 'mid' : 'full' };
  if (a === 'garage') return { key: 'garage', tab: 'garage', html: garageView(), bind: bindGarage, map: atlasMap, snap: 'mid' };
  if (a === 'stats') return { key: 'stats', tab: 'stats', html: statsView(), bind: bindStats, map: atlasMap, snap: 'mid' };
  if (a === 'cards') return { key: 'cards', tab: 'stats', html: cardsView(), bind: bindCards, map: atlasMap, snap: 'mid' };
  if (a === 'settings') return { key: 'settings', tab: '', html: settingsView(), bind: bindSettings, map: atlasMap, snap: 'mid' };
  return { key: 'rides', tab: 'rides', html: ridesView(), bind: bindRides, map: atlasMap, snap: 'mid' };
}
function render(keep = false) {
  const y = root.scrollTop;
  cur = route();
  root.classList.toggle('keep', keep);
  root.innerHTML = cur.html;
  root.scrollTop = keep ? y : 0;
  document.querySelectorAll('#dock .tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === cur.tab));
  const fab = $('#recbtn'); fab.classList.toggle('live', !!rec); fab.classList.toggle('on', !!cur.rec);
  updateDot();
  placeIndicator();
  cur.bind?.();
  countUp();
  if (cur.key !== lastKey) { lastKey = cur.key; setSnap(cur.snap || 'mid', true); } else M.setSheetPad(heights()[snap]);
  cur.map?.();
}

(async function init() {
  try { await load(); } catch { root.innerHTML = '<div class="empty">Storage is unavailable in this browser mode (private browsing?).</div>'; return; }
  DB.persist();
  const last = S.rides[0];
  M.init($('#map'), S.mapStyle, last ? [last.points[0].lat, last.points[0].lon] : undefined, last ? 12 : undefined);
  setSnap('mid', false);
  $('#btn-layers').addEventListener('click', async () => {
    const keys = Object.keys(M.STYLES); S.mapStyle = keys[(keys.indexOf(S.mapStyle) + 1) % keys.length];
    M.setStyle(S.mapStyle); await DB.setMeta('mapStyle', S.mapStyle); toast(`Map: ${M.STYLES[S.mapStyle].label}`, 1400);
  });
  $('#btn-locate').addEventListener('click', () => locate(false));
  window.addEventListener('hashchange', () => { S.selecting = false; S.select.clear(); render(); });
  window.addEventListener('resize', () => { setSnap(snap, false); M.resize(); });
  if (!location.hash) location.hash = '#/';
  render();
  navigator.permissions?.query({ name: 'geolocation' }).then(s => { if (s.state === 'granted') locate(true); }).catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
})();

// ---------------------------------------------------------------- motion helpers
(function motion() {
  const SEL = '.btn, .chip, .round, .item, .seg button, #dock .tabs a, .recbtn, .avatar, .start, .monthbar button, .vehicle, .ride, .back, .chipbtn';
  document.addEventListener('pointerdown', e => {
    const el = e.target.closest(SEL);
    if (!el || el.matches('[disabled]')) return;
    navigator.vibrate?.(6);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const r = el.getBoundingClientRect(), size = Math.max(r.width, r.height) * 2.2;
    const i = document.createElement('i');
    i.className = 'rip';
    i.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
    el.append(i);
    i.addEventListener('animationend', () => i.remove());
  }, { passive: true });
})();
function placeIndicator() {
  const ind = $('#dock .ind'), act = $('#dock .tabs a.on');
  if (!ind) return;
  ind.style.opacity = act ? '1' : '0';
  if (act) { ind.style.setProperty('--x', act.offsetLeft + 'px'); ind.style.setProperty('--w', act.offsetWidth + 'px'); }
}
function countUp() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  root.querySelectorAll('[data-count]').forEach(el => {
    const final = el.textContent, dec = (final.split('.')[1] || '').length, to = parseFloat(final);
    if (!Number.isFinite(to)) return;
    const t0 = performance.now(), dur = 1100;
    const ease = x => 1 - Math.pow(1 - x, 4);
    const step = now => {
      const k = Math.min(1, (now - t0) / dur);
      el.textContent = (to * ease(k)).toFixed(dec);
      if (k < 1) requestAnimationFrame(step); else el.textContent = final;
    };
    el.textContent = (0).toFixed(dec);
    requestAnimationFrame(step);
  });
}
