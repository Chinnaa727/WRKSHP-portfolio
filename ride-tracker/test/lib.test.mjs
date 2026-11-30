import assert from 'node:assert/strict';
import * as L from '../lib.js';

// haversine: 1 degree latitude ~ 111.19 km
assert.ok(Math.abs(L.haversine({lat:0,lon:0},{lat:1,lon:0}) - 111195) < 100);

// 10 m/s straight east for 60 s, with a stop in the middle
const pts = [];
let t = 0, lon = 0;
for (let i = 0; i <= 60; i++) { pts.push({ t: t * 1000, lat: 0, lon, alt: 100, acc: 5, spd: 10 }); t++; lon += 10 / 111320; }
for (let i = 0; i < 30; i++) { pts.push({ t: t * 1000, lat: 0, lon, alt: 100, acc: 5, spd: 0 }); t++; }
const s = L.computeStats(pts);
assert.ok(Math.abs(s.distanceM - 610) < 5, 'distance ' + s.distanceM);
assert.ok(Math.abs(s.movingTimeS - 61) < 1, 'moving ' + s.movingTimeS);
assert.ok(s.stoppedTimeS >= 28 && s.stoppedTimeS <= 31, 'stopped ' + s.stoppedTimeS);
assert.ok(Math.abs(s.topSpeedMs - 10) < 0.01);
assert.ok(Math.abs(s.avgSpeedMs - 10) < 0.2);

// GPS jitter while parked adds no distance
const jitter = Array.from({length: 40}, (_, i) => ({ t: i * 1000, lat: 0.00001 * (i % 2), lon: 0, acc: 10 }));
assert.equal(L.computeStats(jitter).distanceM, 0);

// pause gap is not counted
const gap = [{t:0,lat:0,lon:0},{t:1000,lat:0,lon:0.0001},{t:600000,lat:0,lon:0.0002}];
assert.ok(L.computeStats(gap).movingTimeS < 2);

// elevation hysteresis: noise < 3 m ignored, a 20 m climb counted
const el = [100,101,100,102,101,120,121].map((alt,i)=>({t:i*1000,lat:0,lon:i*0.0001,alt}));
assert.ok(Math.abs(L.computeStats(el).elevationGainM - 20) < 3);

// merge
const a = { id:'a', name:'a', startedAt:0, endedAt:60000, points: pts.slice(0, 31) };
const b = { id:'b', name:'b', startedAt:31000, endedAt:90000, points: pts.slice(31) };
const m = L.mergeRides(b, a);
assert.equal(m.id, 'a'); assert.equal(m.points.length, pts.length);
assert.ok(Math.abs(m.distanceM - s.distanceM) < 5);

// lifetime + postcard
const demo = L.sampleRide(Date.UTC(2026, 10, 3, 10));
assert.ok(demo.distanceM > 5000 && demo.distanceM < 40000, 'demo ' + demo.distanceM);
const life = L.lifetime([demo, { ...demo, id: 'x', distanceM: 1 }]);
assert.equal(life.count, 2); assert.equal(life.longest.id, demo.id);
assert.equal(L.ridesInMonth([demo], 2026, 10).length, 1);
assert.equal(L.ridesInMonth([demo], 2026, 9).length, 0);

// projection stays inside box
const xy = L.project(demo.points, 400, 300, 20);
assert.ok(xy.every(([x, y]) => x >= 19.9 && x <= 380.1 && y >= 19.9 && y <= 280.1));
assert.ok(L.pathD(xy).startsWith('M'));

// formatting
assert.equal(L.fmtDist(1500), '1.50'); assert.equal(L.fmtDist(15000), '15.0'); assert.equal(L.fmtDist(150000), '150');
assert.equal(L.fmtDur(3725), '1h 02m'); assert.equal(L.fmtDur(125), '2:05'); assert.equal(L.fmtClock(3725), '01:02:05');
assert.equal(L.fmtSpeed(10), '36.0'); assert.equal(L.fmtSpeed(10, 'mi'), '22.4');
assert.ok(L.toGpx(demo).includes('<trkpt'));

// design-pass helpers
assert.equal(L.rideName(new Date(2026, 10, 3, 7).getTime()), 'Morning ride');
assert.equal(L.rideName(new Date(2026, 10, 3, 14).getTime()), 'Afternoon ride');
assert.equal(L.rideName(new Date(2026, 10, 3, 19).getTime()), 'Evening ride');
assert.equal(L.rideName(new Date(2026, 10, 3, 23).getTime()), 'Night ride');
assert.equal(L.fmtShort(new Date(2026, 10, 30, 9).getTime()), 'Mon 30 Nov');
const now = new Date(2026, 10, 30, 12).getTime();
const wk = L.lastDays([{ startedAt: now - 3600e3, distanceM: 5000 }, { startedAt: now - 2 * 86400e3, distanceM: 2000 }, { startedAt: now - 9 * 86400e3, distanceM: 999 }], 7, now);
assert.equal(wk.length, 7); assert.ok(wk[6].isToday && wk[6].distanceM === 5000 && wk[4].distanceM === 2000);
assert.equal(wk.reduce((s, d) => s + d.distanceM, 0), 7000);
const prof = L.speedProfile(pts.slice(0, 61), 20);
assert.ok(prof.length > 5 && prof.length <= 61 && prof.every(v => Math.abs(v - 10) < 0.5), 'profile ' + prof.slice(0, 3));
assert.deepEqual(L.speedProfile(pts.slice(0, 2)), []);
assert.equal(L.fmtClock12(new Date(2026, 10, 3, 13, 21).getTime()), '1:21 PM');
assert.equal(L.fmtClock12(new Date(2026, 10, 3, 0, 5).getTime()), '12:05 AM');
const nowT = new Date(2026, 10, 30, 12).getTime();
assert.equal(L.rideDay(nowT - 3600e3, nowT), 'Today');
assert.equal(L.rideDay(nowT - 86400e3, nowT), 'Yesterday');
assert.equal(L.rideDay(nowT - 3 * 86400e3, nowT), 'Friday');
assert.equal(L.rideDay(nowT - 20 * 86400e3, nowT), '10 Nov');
assert.deepEqual(L.odometer(51.5), { int: [0, 0, 0, 0, 5, 1], dec: 5, lead: 4 });
assert.deepEqual(L.odometer(0), { int: [0, 0, 0, 0, 0, 0], dec: 0, lead: 5 });
assert.equal(L.odometer(6928.04).dec, 0);
assert.equal(L.initials('Chinna V'), 'CV'); assert.equal(L.initials(''), 'V'); assert.equal(L.initials('ravi'), 'R');
assert.equal(L.monthShort(10), 'Nov'); assert.equal(L.fmtDate(new Date(2026, 10, 3).getTime()), '3 Nov 2026');
assert.equal(L.monthLong(10), 'November');
console.log('lib tests passed');
