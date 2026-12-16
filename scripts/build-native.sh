#!/bin/sh
# Builds the native helpers for Apple and Intel Macs: changing the tempo, finding the parts of a song, its key, and its notes.
set -e
cd "$(dirname "$0")/.."
out=media/desktop-build/stretch
mkdir -p "$out"
build() { clang++ -std=c++17 -O3 -Wall -arch arm64 -arch x86_64 -mmacosx-version-min=12.0 "$@"; }
build -Inative/lib -DSIGNALSMITH_USE_ACCELERATE -framework Accelerate native/stretch.cpp -o "$out/shenaniganz-stretch"
build -ffast-math -framework Accelerate native/parts.cpp -o "$out/shenaniganz-parts"
build -ffast-math -framework Accelerate native/key.cpp -o "$out/shenaniganz-key"
build -framework Accelerate native/notes.cpp -o "$out/shenaniganz-notes"
cp native/parts-model.bin native/key-model.bin "$out/"
