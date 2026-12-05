# TesReel

A desktop app for macOS, Windows and Linux for watching Tesla dashcam and Sentry Mode footage: all six cameras in sync, with the car's
telemetry (speed, steering, pedals, Autopilot, GPS) alongside the video.

Plug in your TeslaCam USB drive and TesReel opens it, shows what's new, and can copy your Sentry and
Saved events into a library on your computer.

> TesReel is an independent project. It isn't affiliated with or endorsed by Tesla.

## Features

- **Six cameras in sync**: front, rear, both pillars and both repeaters in one grid, playing as one
  continuous timeline across every minute of an event. Click a camera to enlarge it.
- **Telemetry**: speed, steering wheel angle, accelerator and brake pedals, gear, blinkers,
  Autopilot / FSD state, G-force and GPS, read from the data Tesla embeds in each video frame.
- **Timeline**: a speed graph with braking and accelerator shading, the moment that triggered the
  event, and thumbnail previews while you hover.
- **Map**: the route driven and the event location on an OpenFreeMap map, with the car following
  playback. Click the route to jump there.
- **Automatic highlights**: hard braking, sharp swerves and high G-forces are marked on the timeline
  and flagged in the event list.
- **Trip stats**: distance, top and average speed, and time on Autopilot / FSD for each event.
- **Movement in Sentry footage**: TesReel scans Sentry recordings for movement on each camera and
  marks those moments on the timeline. Jumping to one enlarges the camera that saw the most.
- **Map of every event**: every event on one map (pins coloured by type, plus each drive's route).
  It follows the sidebar's search and filters; click a pin to open the event.
- **Drive journal**: distance, driving time, top speed, time on Autopilot / FSD and hard braking,
  week by week or month by month.
- **USB drive support**: detects a TeslaCam drive when it's plugged in, notifies you about new events,
  and (on macOS) ejects it safely.
- **Library**: copies events to a `TesReel Library` folder in your Movies / Videos folder (or one you
  choose), laid out like a TeslaCam drive, with optional auto-import whenever the drive is plugged in.
- **Notes**: name, tag, favourite and add notes to events, then search them. Notes are saved inside the
  library too, so they travel with the footage.
- **Clip export**: save any range as an MP4, as the six-camera grid or a single camera, with an
  optional info bar showing the time and telemetry. Exports can be timelapses (4×, 8× or 16×),
  include the map with the car moving on it, and blur areas you draw over the cameras (number
  plates, faces, houses).
- **Incident report**: a PDF about one moment, for an insurer or the police: every camera's view,
  what the car was doing, a map, your notes, and the original file names.
- **Updates**: on Windows and Linux (AppImage), new versions download in the background and install
  when you restart. On a Mac, TesReel tells you when a new version is available. You can turn update
  checks off in Settings.

## Requirements

- macOS (Apple Silicon or Intel), Windows 10/11 (x64), or Linux (x64 or arm64).
- macOS is the main development platform. Windows and Linux builds are new: please report anything that
  doesn't work. Ejecting the drive from inside the app is macOS-only; elsewhere, use your system's
  "safely remove" option.
- Telemetry needs footage from Tesla firmware 2025.44.25 or later on HW3 or newer. Clips recorded
  while parked (most Sentry events) usually don't include it. Older footage still plays, just without
  the telemetry panel, map route, highlights or trip stats.

## Getting started

You'll need [Node.js](https://nodejs.org) 22.12 or later.

```bash
npm install
npm run dev
```

`npm run dev` starts Vite, the TypeScript compiler in watch mode, and the app. Changes to the React
UI reload instantly; changes to the main process (`src/main`) need the app restarted.

| Command | What it does |
| --- | --- |
| `npm run dev` | Run the app in development mode |
| `npm start` | Build everything, then run the built app |
| `npm run build` | Type-check and build into `dist/` (renderer) and `dist-electron/` (main process) |
| `npm run typecheck` | Type-check both programs |
| `npm run dist` | Package the app for the platform you're on, into `release/` |
| `npm run dist:mac` / `dist:win` / `dist:linux` | Package for one platform |
| `npm run dist:all` | Package for all three (works from a Mac) |
| `npm run release -- notes.md` | Package everything and publish a GitHub release (see below) |

Packages: a DMG for each Mac architecture, a Windows installer (`TesReel Setup x.y.z.exe`), and
AppImages for Linux. Each one includes the ffmpeg build for its own platform, downloaded into
`vendor/` by [`scripts/fetch-ffmpeg.mjs`](scripts/fetch-ffmpeg.mjs) the first time you package.
The builds aren't code-signed, so macOS and Windows will warn the first time they're opened.

### Releasing a new version

1. Bump `version` in `package.json`, then commit and push.
2. Write the release notes in a Markdown file, and run `npm run release -- notes.md`.

This builds every package and publishes them as a GitHub release, along with the `latest*.yml` files
the Windows and Linux apps use to find updates. It needs the [GitHub CLI](https://cli.github.com),
signed in.

Mac apps can only update themselves when they're code-signed, so until then the Mac build only
shows that a new version is available.

## Using it

Open a folder with **Open Folder…**, drag a folder onto the window, or plug in a TeslaCam drive. You
can open the whole `TeslaCam` folder, the drive itself, or a single event folder.

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `←` `→` | Back / forward 5 seconds (`Shift` for 1 second) |
| `,` `.` | Back / forward one frame |
| `1`–`6` | Enlarge a camera (`Esc` to go back to the grid) |
| `E` | Jump to the moment that triggered the event |
| `N` / `Shift N` | Next / previous highlight or movement |
| `[` `]` | Set the export In and Out points |
| `M` | Show / hide the map |
| `⌘1` `⌘2` `⌘3` (`Ctrl` on Windows and Linux) | Player / map of every event / drive journal |
| `↑` `↓` | Previous / next event in the list |
| `F` | Favourite the event |
| `I` | Show / hide the details panel |
| `⌘F` (`Ctrl+F` on Windows and Linux) | Search |

## How it works

TesReel is an [Electron](https://www.electronjs.org) app written in TypeScript, with a
[React](https://react.dev) UI styled with [Tailwind CSS](https://tailwindcss.com).

```
src/
  main/        Electron main process: files, drives, telemetry, import, export
  preload/     Exposes the window.tcam API to the UI
  renderer/    React UI
  shared/      Types and logic used by both sides
resources/     dashcam.proto, Tesla's telemetry message format
```

- **Events.** Tesla saves one-minute clips per camera, named like `2026-12-01_19-08-44-front.mp4`.
  [`scanner.ts`](src/main/scanner.ts) groups clips that start at the same moment into a minute, and
  minutes into events. Sentry and Saved folders are one event each; RecentClips are split into drives.
- **Playback.** The [player](src/renderer/components/Player.tsx) keeps two sets of six video elements.
  While one plays, the other loads the next minute, so playback crosses from one clip to the next
  without a gap. A loop keeps every camera in step with one master camera.
- **Telemetry.** Recent firmware embeds a protobuf message
  ([`dashcam.proto`](resources/dashcam.proto)) in the H.264 stream before each frame.
  [`sei.ts`](src/main/telemetry/sei.ts) finds and decodes these in a worker thread, and the results
  are cached so each clip is only read once.
- **Highlights.** [`analysis.ts`](src/shared/analysis.ts) works out acceleration from the speed,
  GPS heading and steering (plus the accelerometer, when the car reports it) and flags moments past
  set thresholds. The thresholds are documented at the top of the file.- **Movement.** [`activity.ts`](src/main/activity.ts) decodes only the keyframes of each Sentry clip,
  shrunk to 64 pixels wide, and scores how much changes between them;
  [`shared/activity.ts`](src/shared/activity.ts) turns those scores into moments, using each
  camera's own background level so trees and rain don't count.

- **IPC.** Every call between the UI and the main process is defined once in
  [`api.ts`](src/shared/api.ts), so both sides are type-checked against the same contract.

### Where data is kept

| What | Where |
| --- | --- |
| Settings, notes and caches (telemetry, thumbnails, event summaries, movement scans) | `~/Library/Application Support/TesReel` on macOS, `%APPDATA%\TesReel` on Windows, `~/.config/TesReel` on Linux |
| Imported footage | `TesReel Library` in your Movies / Videos folder (changeable in Library settings) |

Everything stays on your computer. The only network requests are for map tiles from OpenFreeMap,
and a check for new versions on GitHub when the app starts (which you can turn off in Settings).

## Credits

- Telemetry format and parsing approach from Tesla's
  [teslamotors/dashcam](https://github.com/teslamotors/dashcam) repository
- Maps by [OpenFreeMap](https://openfreemap.org), using [OpenMapTiles](https://openmaptiles.org) and
  data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, drawn with
  [MapLibre GL JS](https://maplibre.org) and [Leaflet](https://leafletjs.com)
- Video export and thumbnails by [FFmpeg](https://ffmpeg.org), bundled with
  [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) (see its license files for the build's
  terms)
- Protobuf decoding by [protobuf.js](https://github.com/protobufjs/protobuf.js)

## License

TesReel is released under the [MIT License](LICENSE). The libraries and tools it uses, including the
bundled FFmpeg binary, keep their own licenses.
