# Sound Shenaniganz

A local React and TypeScript timeline for playing WAV stems together. Run in PowerShell from the repository root with Node.js 22.21 and npm.

```powershell
npm ci
npm run dev
```

Open the local URL printed by Vite in desktop Chrome or Edge. Choose **Add stems** or drop existing WAV files onto the page. Imported WAVs stay in browser memory and the timeline clears on reload.

## Separate a song on Windows

Install the [GPU dependencies](docs/separation-models.md) in `media/bench-env` and put FFmpeg and ffprobe on PATH. The first run downloads the model if needed and verifies its SHA-256. Keep the local server running.

1. Click **Choose song** and select one MP3, WAV or FLAC.
2. Click **Choose output folder** and grant write access. The browser displays the folder name. Select **Change folder** to choose another destination.
3. Click **Separate song**. Keep the tab open until the WAVs are saved. Each run creates a song subfolder, adding a number if the name is taken. The player adds the stems and pauses at zero.

The Vite server sends the song to the local Python process using temporary storage on this PC. The browser writes the WAVs into the selected folder. They remain after reload. Serving only the static build omits the processing service.

Play or pause the whole timeline. Click or drag anywhere on the waveforms to seek. Shorter stems fall silent when they end. Adding WAVs keeps the existing stems and pauses at zero. The player sums stems at unity gain, so start with low speaker volume. The mix can clip.

## Verification

- `npm run build` checks TypeScript and builds the app in `app/dist`.
- `npm test` runs the browser and sample timing tests using installed Google Chrome and a temporary local server on port 5174. The tests generate their own audio.
- In PowerShell, set `$env:TEST_GPU='1'` before `npm test` to include the real GPU through the browser. The test substitutes a temporary browser directory for the native folder dialog.
- [GPU validation](docs/separation-models.md) covers the separate Windows command for generating stems and its integration test.
