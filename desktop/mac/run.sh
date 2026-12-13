#!/bin/sh
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo=$(CDPATH= cd -- "$here/../.." && pwd)
build="$here/.build"
source="$here/HouseDesktop.swift"
binary="$build/HouseDesktop"

if [ "$(uname -s)" != Darwin ]; then
  printf '%s\n' 'HouseDesktop requires macOS and the Apple Command Line Tools.' >&2
  exit 1
fi

if [ ! -x "$binary" ] || [ "$source" -nt "$binary" ]; then
  mkdir -p "$build"
  staging=$(mktemp -d "$build/compile.XXXXXXXX")
  trap 'rm -rf -- "$staging"' EXIT
  trap 'exit 1' HUP INT TERM
  /usr/bin/swiftc -parse-as-library -warnings-as-errors -O -module-cache-path "$build/ModuleCache" \
    "$source" -o "$staging/HouseDesktop"
  mv -f -- "$staging/HouseDesktop" "$binary"
  rmdir "$staging"
  trap - EXIT HUP INT TERM
fi

exec "$binary" "$repo/arcade"
