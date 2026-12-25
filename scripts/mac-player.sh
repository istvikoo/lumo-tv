#!/bin/bash
# The macOS player with libmpv from IINA. The libraries are under the GPL: a public build must come with
# their sources (scripts/player-sources.sh) and licenses (licenses/player).
set -euo pipefail
cd "$(dirname "$0")/.."
libs=/Applications/IINA.app/Contents/Frameworks
out=vendor/lumo-player
headers=vendor/lumo-headers/mpv
mkdir -p "$headers" "$out"
for h in client render render_gl; do
  if [[ ! -s "$headers/$h.h" ]]; then
    curl -fsSL "https://raw.githubusercontent.com/mpv-player/mpv/v0.40.0/include/mpv/$h.h" -o "$headers/$h.h"
  fi
done
(cd "$headers" && shasum -a 256 -c <<'HASH'
3c073236a09cb456c6e80587d5523c8771c32fb22ca014e0f99cc3d43905b75c  client.h
192691941602052f00df0587f126246c48785a1cf21de68d22a92ea1908d1c55  render.h
48662c0ed9872a14dd9e1684105c97f69f94a0414709c254c5d372adc41d2e69  render_gl.h
HASH
)
node_headers=$(node -p "require('path').resolve(process.execPath,'../../include/node')")
clang -bundle -undefined dynamic_lookup -I"$node_headers" -arch arm64 -arch x86_64 -mmacosx-version-min=12.0 -fobjc-arc -O2 -DGL_SILENCE_DEPRECATION \
  -Ivendor/lumo-headers -framework Cocoa -framework QuartzCore -framework MediaPlayer -framework OpenGL native/mac/Player.m \
  "$libs/libmpv.2.dylib" -Wl,-rpath,@loader_path -o "$out/LumoPlayer.node"
rm -f "$out"/*.dylib
cp "$libs"/*.dylib "$out/"
codesign --force --sign - "$out/LumoPlayer.node"
if [[ ${1:-} == --app ]]; then
  npm run build
  node_modules/.bin/electron-builder --mac dir --universal --config.directories.output=release/hdr
  app=release/hdr/mac-universal/Lumo.app
  codesign --force --deep --sign - "$app"
  codesign --verify --deep --strict "$app"
fi
