#!/bin/sh
# Downloads the official TorrServer (MatriX) build that is bundled into Lumo.
# Usage: scripts/fetch-torrserver.sh [darwin-arm64|android-arm7|...]  (default darwin-arm64)
# Source: https://github.com/YouROK/TorrServer (GPL-3.0)
set -e
TARGET="${1:-darwin-arm64}"
VERSION="${TORRSERVER_VERSION:-MatriX.151}"
OUT_DIR="$(dirname "$0")/../vendor/torrserver/$TARGET"
mkdir -p "$OUT_DIR"
OUT="$OUT_DIR/TorrServer"
if [ -x "$OUT" ] && [ "$(cat "$OUT_DIR/VERSION" 2>/dev/null)" = "$VERSION" ]; then
  echo "TorrServer $VERSION ($TARGET) already present"
  [ -f "$(dirname "$0")/../vendor/torrserver/LICENSE" ] || curl -fsSL -o "$(dirname "$0")/../vendor/torrserver/LICENSE" "https://raw.githubusercontent.com/YouROK/TorrServer/master/LICENSE"
  exit 0
fi
URL="https://github.com/YouROK/TorrServer/releases/download/$VERSION/TorrServer-$TARGET"
echo "Downloading $URL"
curl -fL --retry 3 -o "$OUT.tmp" "$URL"
chmod +x "$OUT.tmp"
mv "$OUT.tmp" "$OUT"
echo "$VERSION" > "$OUT_DIR/VERSION"
echo "Saved to $OUT"
curl -fsSL -o "$(dirname "$0")/../vendor/torrserver/LICENSE" "https://raw.githubusercontent.com/YouROK/TorrServer/master/LICENSE"
