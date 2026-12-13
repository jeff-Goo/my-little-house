#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ "${1-}" = "--implement" ]; then
  shift
  exec python3 -I tools/implement.py "$@"
fi
exec python3 -I tools/relay.py "$@"
