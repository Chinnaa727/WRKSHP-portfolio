// Map layer: Leaflet with dark tiles, drawn routes and a live rider dot.
// Tiles load from OpenStreetMap (darkened in CSS) or Esri imagery. Everything else stays on the phone.
const LF = window.L;

export const STYLES = {
  dark: { label: 'Dark', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', cls: 'tiles-dark', attr: osm() },
  streets: { label: 'Streets', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', cls: 'tiles-streets', attr: osm() },
  satellite: { label: 'Satellite', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', cls: 'tiles-sat', attr: 'Imagery © Esri, Maxar, Earthstar Geographics' },
};
function osm() { return '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'; }

let map, tiles, atlas, route, liveLayer, liveLine, liveGlow, me, sheetPad = 320, follow = true;

export function init(el, style = 'dark', center = [20.5937, 78.9629], zoom = 4) {
  map = LF.map(el, { zoomControl: false, attributionControl: true, zoomSnap: 0.5, zoomDelta: 1, worldCopyJump: true }).setView(center, zoom);
  map.attributionControl.setPrefix(false);
  map.attributionControl.setPosition('topleft');
  atlas = LF.layerGroup().addTo(map);
  route = LF.layerGroup().addTo(map);
  liveLayer = LF.layerGroup().addTo(map);
  map.on('dragstart', () => { follow = false; });
  setStyle(style);
  return map;
}
export function setStyle(name) {
  if (!map) return;
  if (tiles) map.removeLayer(tiles);
  const st = STYLES[name] || STYLES.dark;
  tiles = LF.tileLayer(st.url, { maxZoom: 19, attribution: st.attr, crossOrigin: true, className: st.cls }).addTo(map);
  tiles.bringToBack();
}
export const setSheetPad = px => { sheetPad = px; };
export const resize = () => map?.invalidateSize();

const thin = (pts, max = 500) => {
  const step = Math.max(1, Math.ceil(pts.length / max));
  return pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map(p => [p.lat, p.lon]);
};
function fit(ll, maxZoom = 17) {
  if (!map || ll.length < 1) return;
  map.fitBounds(LF.latLngBounds(ll), { paddingTopLeft: [36, 120], paddingBottomRight: [36, sheetPad + 28], maxZoom, animate: true, duration: 1.1, easeLinearity: 0.2 });
}
// Routes draw themselves: the SVG path is normalised to length 1 and its dash offset animates to 0.
const animate = (pl, cls) => { const el = pl.getElement?.(); if (el) { el.setAttribute('pathLength', '1'); el.classList.add(cls); } return pl; };
function line(layer, ll, glow = true) {
  if (glow) animate(LF.polyline(ll, { color: '#007ba7', weight: 13, opacity: 0.35, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(layer), 'draw');
  return animate(LF.polyline(ll, { color: '#3fb0dc', weight: 4, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(layer), 'draw');
}
const dot = (ll, ring, fill) => LF.circleMarker(ll, { radius: 7, color: ring, weight: 3, fillColor: fill, fillOpacity: 1, interactive: false, className: 'pop' });

export function showRide(points, doFit = true) {
  if (!map) return;
  route.clearLayers();
  const ll = thin(points);
  if (ll.length < 2) return;
  line(route, ll);
  dot(ll[0], '#ffffff', '#000000').addTo(route);
  dot(ll[ll.length - 1], '#000000', '#3fb0dc').addTo(route);
  if (doFit) fit(ll);
}
export function clearRoute() { route?.clearLayers(); }
export function showAtlas(rides) {
  if (!map) return;
  atlas.clearLayers();
  rides.slice(0, 40).forEach(r => { const ll = thin(r.points, 200); if (ll.length > 1) LF.polyline(ll, { color: '#3fb0dc', weight: 3, opacity: 0.4, lineCap: 'round', interactive: false }).addTo(atlas); });
}
export function clearAtlas() { atlas?.clearLayers(); }

export function setUser(lat, lon) {
  if (!map) return;
  const ll = [lat, lon];
  if (!me) me = LF.marker(ll, { icon: LF.divIcon({ className: 'me', html: '<i></i>', iconSize: [28, 28], iconAnchor: [14, 14] }), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(map);
  else me.setLatLng(ll);
}
export function locateTo(lat, lon, zoom = 15.5) {
  if (!map) return;
  follow = true;
  map.setView([lat, lon], Math.max(map.getZoom(), zoom), { animate: true });
  map.panBy([0, sheetPad / 2 - 20], { animate: true });
}
export function startLive() { liveLayer?.clearLayers(); liveLine = null; follow = true; }
export function pushLive(p) {
  if (!map) return;
  setUser(p.lat, p.lon);
  const ll = [p.lat, p.lon];
  if (!liveLine) { liveGlow = LF.polyline([ll], { color: '#007ba7', weight: 13, opacity: 0.35, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(liveLayer); liveLine = LF.polyline([ll], { color: '#3fb0dc', weight: 4, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(liveLayer); }
  else { liveLine.addLatLng(ll); liveGlow.addLatLng(ll); }
  if (follow) { map.panTo(ll, { animate: true, duration: 0.5 }); }
}
export function endLive() { liveLayer?.clearLayers(); liveLine = null; }
export function refollow() { follow = true; }
export function centerOn(ll, zoom = 12) { if (map) map.setView(ll, zoom, { animate: false }); }
