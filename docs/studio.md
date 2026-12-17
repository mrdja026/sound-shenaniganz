# Studio screen

The studio is a second interface on top of the same library, separation and analysis. It is served at `/studio.html` and lives in `app/studio/`, with its server part in `server/studio.ts` (`/api/studio`). The original interface is unchanged at `/`.

The desktop app opens the studio. Set `SHENANIGANZ_CLASSIC=1` to open the original interface instead.

## What it does

- **Quick mashup**: choose whose vocals and whose music to use. The app matches the tempo, the key and the song parts, and offers three versions to listen to, export, or open in the editor.
- **Editor**: songs as tracks on a bar grid. Split, copy, paste, duplicate, choose which stems play in a section, change the tempo and key of the whole mix.
- **Export** to MP3 or WAV.

Mixes are saved in `<library>/.studio/projects.json`. Changed audio and analysis results are cached next to it. Song files and existing workspaces are not modified.

## Native helpers

Four small C++ programs change the tempo and pitch of a stem, find the parts of a song, find its key, and listen to its notes. Build them once before `npm run dev`, and before `npm run desktop:package` or `npm run desktop:installer`:

```sh
npm run native:build
```

On a Mac this needs the Xcode command line tools. On Windows it needs the Zig compiler, which is a Python package and does not need Visual Studio:

```powershell
python -m pip install ziglang==0.17.1
npm run native:build
```

The script looks for Zig in `media/desktop-env`, `media/bench-env`, and then in the Python on PATH. The result goes to `media/desktop-build/stretch/`, and the packaged app takes it from there.

On a Mac the calculations are done by Apple's Accelerate framework. `native/platform.h` contains the same few functions for other systems. `tests/native.spec.ts` checks that both give the same key, beats, parts, notes and tempo change.

## Tests

```sh
npx playwright test tests/native.spec.ts tests/studio.spec.ts tests/mashup.spec.ts --workers=1
```

After packaging, `node scripts/studio-smoke.cjs --made` checks the whole app with songs it makes itself: separation, analysis, playback, saving on exit, and a mashup in a new tempo.

## Third-party code and models

| File | Source | License |
| --- | --- | --- |
| `native/lib/signalsmith-stretch.h`, `native/lib/signalsmith-linear/` | Signalsmith Audio | MIT, see `native/lib/LICENSE-signalsmith-stretch.txt` and `native/lib/signalsmith-linear/LICENSE.txt` |
| `native/parts-model.bin` | [All-In-One](https://github.com/mir-aidj/all-in-one) by Taejun Kim and Juhan Nam, weights converted to 16-bit floats | MIT, see `native/lib/LICENSE-all-in-one.txt` |
| `native/key-model.bin` | [madmom models](https://github.com/CPJKU/madmom_models) by Filip Korzeniowski and Gerhard Widmer, weights converted to 16-bit floats | **CC BY-NC-SA 4.0, not for commercial use**, see `native/lib/LICENSE-madmom-models.txt` |

A commercial version of the app would have to replace `key-model.bin` or get permission from its authors.
