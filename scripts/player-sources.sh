#!/bin/bash
# The source code of the libraries in the macOS player, for the GPL: every release with the player carries it.
# The versions are those IINA 1.5.2 was built with (scripts/mac-player.sh copies its libraries).
# With a new IINA: change `iina` and `commit`, run this, and commit the refreshed licenses/player.
set -euo pipefail
cd "$(dirname "$0")/.."
iina=1.5.2
commit=253bbaab26b0404a954d3caf70423c24245165e5
if [[ ${1:-} == --iina ]]; then echo "$iina"; exit; fi
out=release/player-sources
tar=release/Lumo-mac-player-sources.tar
[[ -s $tar && $(cat "$out/commit" 2>/dev/null) == "$commit" ]] && exit
rm -rf "$out"
mkdir -p "$out"
get() { curl -fsSL --retry 3 "$1" -o "$2"; }
get "https://github.com/iina/deps-buildscripts/archive/$commit.tar.gz" "$out/iina-deps-buildscripts.tar.gz"
tar -xzOf "$out/iina-deps-buildscripts.tar.gz" "deps-buildscripts-$commit/versions.env" > "$out/versions.env"
# Only assignments: the file is read as shell.
if grep -qvE '^[A-Z0-9_]+="[^"$`]*(\$\{[A-Z0-9_]+\}[^"$`]*)*"( *#.*)?$|^#|^$' "$out/versions.env"; then
  echo 'versions.env has more than assignments' >&2
  exit 1
fi
source "$out/versions.env"
pids=()
for name in $(sed -nE 's/^([A-Z0-9_]+)_URL=.*/\1/p' "$out/versions.env"); do
  (
    url=${name}_URL sum=${name}_SHA256
    ext=$(grep -oE '\.tar\.[a-z0-9]+$' <<< "${!url}")
    version=${name}_VERSION
    file=$out/$(tr 'A-Z_' 'a-z-' <<< "$name")-${!version:-src}$ext
    get "${!url}" "$file"
    [[ -z ${!sum:-} ]] || shasum -a 256 -c - >/dev/null <<< "${!sum}  $file"
  ) & pids+=($!)
done
for name in LIBJXL LIBPLACEBO; do
  (
    repo=${name}_REPO version=${name}_VERSION
    dir=$(tr 'A-Z' 'a-z' <<< "$name")-${!version}
    git clone -q --depth 1 --branch "v${!version}" --recurse-submodules --shallow-submodules "${!repo}" "$out/$dir"
    tar --exclude .git -cJf "$out/$dir.tar.xz" -C "$out" "$dir"
    rm -rf "${out:?}/$dir"
  ) & pids+=($!)
done
for pid in "${pids[@]}"; do wait "$pid"; done

rm -rf licenses/player
mkdir -p licenses/player
for file in "$out"/*.tar.*; do
  name=$(basename "$file" | sed -E 's/\.tar\..*//')
  [[ $name == iina-* ]] && continue
  # The files at the top, and those of the bundled brotli and other parts of libjxl and libplacebo.
  list=$(tar -tf "$file" | grep -iE '^[^/]+/((third_party|3rdparty)/[^/]+/|docs/)?(LICEN[CS]E|COPYING|COPYRIGHT|NOTICE|GPLv2|FTL)[^/]*$' || true)
  [[ -n $list ]] || { echo "no license in $name" >&2; exit 1; }
  while IFS= read -r item; do
    printf '===== %s =====\n\n' "$item"
    tar -xOf "$file" "$item"
    printf '\n\n'
  done <<< "$list" > "licenses/player/$name.txt"
done
echo "$commit" > "$out/commit"
tar -cf "$tar" -C release player-sources
