# /// script
# requires-python = ">=3.10"
# dependencies = ["yt-dlp"]
# ///

import subprocess
import sys
from pathlib import Path


def download():
    url = input("Paste the video or playlist URL: ").strip()
    if not url:
        print("No URL entered.")
        return 1

    media_folder = Path(__file__).resolve().parent / "media"
    output_template = str(media_folder / "%(title)s" / "%(title)s.%(ext)s")
    cmd = [
        sys.executable,
        "-m",
        "yt_dlp",
        "--windows-filenames",
        "-x",
        "--audio-format",
        "mp3",
        "-o",
        output_template,
        "--",
        url,
    ]

    print("\nStarting download...\n", flush=True)
    try:
        subprocess.run(cmd, check=True)
    except subprocess.CalledProcessError as exc:
        print(f"\nDownload failed (exit code {exc.returncode}).")
        return exc.returncode
    print(f"\nDone! Saved in '{media_folder}'.")
    return 0


if __name__ == "__main__":
    sys.exit(download())
