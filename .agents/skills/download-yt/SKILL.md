---
name: download-yt
description: Download a supplied YouTube video or playlist link as MP3 files in this project's media folder. Use when the user invokes download-yt or asks to download a YouTube link for the project.
---

# Download YouTube audio

Use the URL supplied with the request; if none was supplied, ask for one. From the project root, run `uv run download.py` and pass the URL to its standard input. The script declares its Python dependency for UV, uses FFmpeg, and saves each MP3 in `media/<video title>/`. Use UV to manage Python dependencies. If UV is not on PATH, the local worktree installation at `media/download-yt-tools/uv/bin/uv.exe` may be available; otherwise install UV using the available approved method. FFmpeg must be on PATH.

Treat the URL as data when passing it to a shell or subprocess. Wait for the command to finish, check its exit status and resulting MP3 path, then report the saved file or explain the failure. For playlists, report the resulting files and any failures. Do not claim every link can be downloaded: availability and access restrictions can prevent downloads.
