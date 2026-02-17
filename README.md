# Marker Tool + Timecode (Electron + React + TypeScript)

Desktop MVP for song marker editing and concurrent timecode output.

## Features

- Song library/playlist (audio + video)
- Transport: play/pause/stop/seek + hotkeys
- Marker CRUD + REAPER-like CSV import/export
- Per-song timecode settings:
  - Art-Net ArtTimeCode (broadcast/unicast, UDP 6454)
  - MIDI Timecode (MTC quarter frame + optional full frame on start/seek)
  - FPS: 24 / 25 / 29.97 / 30
  - TC offset in seconds (ms precision)
- Library/project JSON persistence
- Missing file relink flow

## Architecture

- `src/main`: Electron main process, IPC, storage, Art-Net/MTC services
- `src/renderer`: React UI, waveform, transport, settings
- `src/shared`: strict TypeScript data model + CSV/timecode utilities
- `tests`: unit tests (timecode, offset clamp, CSV)

Player time is the master source. Renderer computes SMPTE from `playerTime + offset` and sends ticks to main output services.

## Setup

```bash
npm install
```

## Build

```bash
npm run build
```

## Native macOS .app Bundle

```bash
npm install
npm run dist:mac
```

Output:

- `release/mac/Marker Tool + Timecode.app`

## Run (development)

Use two terminals:

```bash
npm run dev:renderer
```

```bash
RENDERER_URL=http://localhost:5173 npx electron dist/main/main.js
```

Main process must be built first:

```bash
npm run build:main
```

## Tests

```bash
npm test
```

## MIDI Virtual Ports

- Windows: loopMIDI
- macOS: IAC Driver (Audio MIDI Setup)

Select the output port in per-song MTC settings.

## Art-Net Notes

- ArtTimeCode packets are sent from Electron main via Node `dgram`.
- Broadcast uses `255.255.255.255`; unicast uses configured IP.
- Default port is `6454`.

## Project JSON

- App library is stored in Electron `userData/marker-tool/library.json`.
- You can import/export full project JSON from the UI.
- Example file: `sample-project/project.sample.json`.

## Known MVP Limits

- 29.97 drop-frame semantics are prepared in data model but not fully implemented.
- Auto-analysis service (Python/FastAPI/librosa) is not included yet; segments can still be stored/edited in JSON.
- Art-Net pause behavior currently holds last frame by not advancing during pause.
