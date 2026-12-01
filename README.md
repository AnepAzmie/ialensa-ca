# ia.lensa Camera Availability

Page awam kalendar kamera. Data tempahan ditarik dari Tally oleh GitHub Action (`.github/workflows/sync.yml`, skrip `scripts/sync.mjs`) dan disimpan dalam `data.json` (model + tarikh sahaja, tiada maklumat peribadi).

- Secret diperlukan: `TALLY_API_KEY` (Settings > Secrets and variables > Actions).
- `selfb` / `blocked` dalam `data.json` dikekalkan oleh skrip (diedit manual bila perlu).
