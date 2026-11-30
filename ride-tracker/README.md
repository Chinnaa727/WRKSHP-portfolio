# VEKTOR · private ride tracker (PWA)

A free, installable web app for recording rides with GPS. Built as a study project
inspired by the feature set of Ryval (automatic-free, privacy-first ride logging),
with its own name, look and code. All data stays on each person's phone: no
accounts, no server, no tracking.

**Structure:** a ride-first Home (week pulse line, big Start button, vehicle picker, last-ride route card), Rides grouped by month, Stats and Garage as plain black pages. The map only appears on a ride's page and during live recording.

**Look:** Apple-style and minimal. A full-screen dark map with a frosted bottom sheet, an iOS-style
round record button. Black, cerulean blue (#007BA7), white and grey, with monospace/techno
type (JetBrains Mono + Space Grotesk, system fallbacks). No cursive fonts.

## Features
- Record a ride with GPS: live distance, speed, average, top speed, climb, moving/stopped time
- Screen wake lock, pause/resume, crash recovery of unfinished rides
- Ride page with route trace, stats, vehicle, rename, merge two rides, delete
- Logbook: lifetime totals, longest ride, fastest speed, times around the world
- Garage: bikes and cars with photo, make, model, year, default vehicle
- Share cards (plain or over your own photo) and monthly postcards (unlock at 3 rides)
- GPX export, GPX import, full JSON backup and restore, km/mi
- Works offline after the first load, installs to the home screen

## Run locally
```
cd ride-tracker
npm test        # logic tests
npm start       # serves on http://localhost:4173
```
GPS needs HTTPS (or localhost).

## Share it by link (free)
Deploy this folder as its own Vercel project (Root Directory = `ride-tracker`) or to
any static host with HTTPS, then send the link. `vercel.json` here allows geolocation
(the portfolio's root `vercel.json` blocks it, so do not serve this app from there).

- iPhone: open the link in Safari, Share, Add to Home Screen
- Android: open in Chrome, menu, Install app

## Known limits
- A web app cannot track in the background. Keep the screen on and the app open.
- iPhone Safari may clear data for apps unused for a long time: use Settings > Export backup.
- The map loads OpenStreetMap tiles (darkened in the app) or Esri satellite imagery, so it needs
  a signal. Tiles you have already viewed are cached. Your rides are never uploaded; only the
  map tiles for the area you look at are requested from the tile servers.
- OpenStreetMap's free tile servers are for light use. If many people use the app, switch to a
  tile provider with an API key (set the URL in `map.js`).
