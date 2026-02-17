# Offline Song Structure Analyzer

Lokaler Offline-Service zur Songstruktur-Erkennung mit Neural Embeddings + Self-Similarity (SSM).

## Presets

- `pop_edm`: feinere zeitliche Aufloesung, staerkere Energy-Gewichtung, Drop-Erkennung aktiv.
- `rock_metal`: robustere, weniger dichte Boundaries, staerkere SSM-Gewichtung.
- `acoustic`: ruhiger, weniger harte Schnitte, sehr SSM-lastig.

Default ist `pop_edm`.

## Wann welches Preset?

- Pop/EDM: wenn Refrains/Drops klar und energiegetrieben sind.
- Rock/Metal: wenn Riffs und Songteile laenger stabil bleiben.
- Acoustic: wenn Dynamik subtil ist und Wiederholungen weniger eindeutig sind.

## Parameter-Tuning (kurz)

- Mehr Boundaries: `peak_prominence` senken, `peak_min_distance_sec` senken.
- Weniger nervoes: `min_segment_sec` erhoehen, `kernel_size_frames` erhoehen.
- Repetition strenger: `repetition_threshold` erhoehen.
- Mehr/ weniger Highlights: `energy_peak_top_n` anpassen.

## API

```bash
uvicorn analyzer.service:app --reload --port 8000
```

- `POST /analyze` mit `{ "file_path": "...", "preset_id": "pop_edm", "params": {...} }`
- `GET /status/{job_id}`
- `GET /result/{job_id}`

## CLI

```bash
python -m analyzer.cli analyze path/to/song.wav --out result.json --preset pop_edm
python -m analyzer.cli analyze path/to/song.wav --out result.json --preset rock_metal --override '{"peak_prominence":0.2}'
```

## Offline Modellstrategie

- Primaer: AST via HuggingFace lokal (`local_files_only=True`).
- Fallback: Log-Mel + PCA Embeddings, komplett offline.
- Embedding-Cache: `.analyzer_cache/` keyed by file-hash + model/window/hop/preset/overrides.
