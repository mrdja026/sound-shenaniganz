# Desktop builds

The desktop app serves the built interface on a private loopback port and runs a bundled audio processor. The installer includes the model checkpoint, FFmpeg, and a frozen Python runtime; users do not need a Python or Node installation. Model and analysis caches are stored in the user's application data folder. The app chooses CUDA, Apple GPU, or CPU automatically; the Apple Silicon build has not yet been validated.

## Build on Windows

Use Node.js 22+, Python 3.12, and FFmpeg and ffprobe on PATH. Build from a clean environment without system site packages:

```powershell
npm ci
python -m venv media/desktop-env
$python = 'media/desktop-env/Scripts/python.exe'
& $python -m pip install torch==2.6.0 torchaudio==2.6.0 --index-url https://download.pytorch.org/whl/cu118
& $python -m pip install demucs==4.0.1 soundfile==0.13.1 librosa==0.10.2.post1 pedalboard==0.9.26 numba==0.68.1 numpy==2.3.5 pyinstaller==6.22.3
& $python -c "from validate_gpu import ensure_checkpoint, CHECKPOINT; ensure_checkpoint(CHECKPOINT)"
npm run desktop:processor
& $python -m pip install ziglang==0.17.1
npm run native:build
npm run desktop:installer
```

The processor build copies FFmpeg and ffprobe from PATH. Use redistributable FFmpeg builds and review the licenses of bundled dependencies before distribution. The CUDA-enabled PyTorch runtime is large; the package takes multiple gigabytes. The installer output is placed under `media/desktop-release/` and is unsigned.

For development, `npm run desktop:start` runs the built processor in an Electron window; `npm run desktop:test` checks that the window opens and the file picker APIs exist. `npm run desktop:test-processor` additionally exercises real CPU separation, analysis, and transformation. After packaging on Windows, `npm run desktop:test-packaged` exercises the unpacked app with Python removed from PATH; `npm run desktop:test-packaged-gpu` checks CUDA on an NVIDIA machine.

## Apple Silicon

Build on an Apple Silicon Mac with Node.js 22+, uv, and Homebrew FFmpeg on PATH:

```sh
npm install
uv venv --python 3.12 media/desktop-env
uv pip install --python media/desktop-env/bin/python torch==2.6.0 torchaudio==2.6.0 demucs==4.0.1 soundfile==0.13.1 librosa==0.10.2.post1 pedalboard==0.9.26 numba==0.68.1 numpy==2.3.5 pyinstaller==6.22.3
media/desktop-env/bin/python -c 'from validate_gpu import ensure_checkpoint, CHECKPOINT; ensure_checkpoint(CHECKPOINT)'
npm run desktop:processor
npm run native:build
CSC_IDENTITY_AUTO_DISCOVERY=false npm run desktop:installer -- --arm64
npm run desktop:test-packaged
```

The processor build copies Homebrew's FFmpeg libraries into the package and adjusts their paths. Review bundled dependency licenses before distribution. The DMG in `media/desktop-release/` is unsigned and not notarized; macOS Gatekeeper will warn recipients and may require them to explicitly allow it in Privacy & Security. Apple GPU compatibility still needs validation on the target Mac; automatic mode can fall back to CPU.
