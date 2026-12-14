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

## Mix songs

Choose **Add folder** for a directory of WAVs. Each directory containing WAVs becomes a source song. Choose **Add stems** or drop individual WAVs, then enter the source song name to bring them in together as a new song. Click a colored song name to assign a stem to an existing song, name a new one or correct its sound group. Check the box to rename the song for all its stems.

The timeline groups matching sounds together. Each source song has a consistent color. Use **M** to mute and **S** to solo. While any solos are active, only soloed stems play, including any you previously muted. **Clear solos** returns to the mute settings. Each slider ranges from silence to 150% with 100% at unity gain. Start with low speaker volume because the mix can clip.

Click or drag anywhere on the waveforms to seek. Shorter stems fall silent when they end. Adding WAVs keeps existing levels, mutes and solos and pauses playback at zero.

## Align songs

Drag a song's alignment handle left or right to move all of its stems together. Click its name above the timeline to enter an offset in seconds or remove it from the mix. Offsets cannot be negative, and the song keeps its original speed. Removing a song leaves its files on disk.

## Export a mix

The output meter shows the peak during playback. **CLIP** indicates a detected peak at or above full scale. Click it to clear the warning after adjusting your mix. Click **Export WAV** to choose a destination in Chrome or Edge. The exported stereo 32-bit float WAV includes offsets, volume, mute and solo settings, and ends with the last audible stem. It preserves samples above full scale, which can clip during playback or conversion to integer audio. Export activity and errors appear under **Export activity** until the page is reloaded.

## Verification

- `npm run build` checks TypeScript and builds the app in `app/dist`.
- `npm test` runs the browser and sample timing tests using installed Google Chrome and a temporary local server on port 5174. The tests generate their own audio.
- In PowerShell, set `$env:TEST_GPU='1'` before `npm test` to include the real GPU through the browser. The test substitutes a temporary browser directory for the native folder dialog.
- [GPU validation](docs/separation-models.md) covers the separate Windows command for generating stems and its integration test.
