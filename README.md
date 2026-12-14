# Sound Shenaniganz

A local React and TypeScript timeline for playing WAV stems together. Run in PowerShell from the repository root with Node.js 22.21 and npm.

```powershell
npm ci
npm run dev
```

Open the local URL printed by Vite in Chrome. Choose **Add stems** or drop WAV files onto the page. For example, select the six WAVs under `media/Gimme Shelter/stems` if you have the local validation outputs. Files stay in browser memory and the timeline clears on reload.

Play or pause the whole timeline. Click or drag anywhere on the waveforms to seek. Shorter stems fall silent when they end. Adding WAVs keeps the existing stems and pauses at zero. The player sums stems at unity gain, so start with low speaker volume. The mix can clip.

## Verification

- `npm run build` checks TypeScript and builds the app in `app/dist`.
- `npm test` runs the browser and sample timing tests using installed Google Chrome and a temporary local server on port 5174. The tests generate their own audio.
- [GPU validation](docs/separation-models.md) covers the separate Windows command for generating stems and its integration test.
