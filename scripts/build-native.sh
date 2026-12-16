#!/bin/sh
# Builds the stretching helper for Apple and Intel Macs.
set -e
cd "$(dirname "$0")/.."
out=media/desktop-build/stretch
mkdir -p "$out"
clang++ -std=c++17 -O3 -Wall -arch arm64 -arch x86_64 -mmacosx-version-min=12.0 -Inative/lib \
  -DSIGNALSMITH_USE_ACCELERATE -framework Accelerate native/stretch.cpp -o "$out/shenaniganz-stretch"
