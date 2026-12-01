# ia.lensa Camera Availability

Page awam kalendar kamera. Data tempahan ditarik dari Tally oleh GitHub Action (`.github/workflows/sync.yml`, skrip `scripts/sync.mjs`) dan disimpan dalam `data.json` (model + tarikh sahaja, tiada maklumat peribadi).

- Secret diperlukan: `TALLY_API_KEY` (Settings > Secrets and variables > Actions).
- `selfb` / `blocked` dalam `data.json` dikekalkan oleh skrip (diedit manual bila perlu).

## Backend automatik (Google Apps Script)
`apps-script/Code.gs` ditampal dalam Sheet "ia.lensa Self Book sync" (Extensions > Apps Script), disimpan Script Property `TALLY_API_KEY`, dan di-deploy sebagai Web app (Execute as: Me, Who has access: Anyone). URL `/exec` dimasukkan dalam `const API` di `index.html`. Page tanya skrip tiap 15 saat; kalau skrip gagal, page jatuh balik ke `data.json` (GitHub Action).
