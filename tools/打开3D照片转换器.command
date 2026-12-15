#!/bin/zsh
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT=8799
if ! lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
  nohup python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$DIR" >/dev/null 2>&1 &
  sleep 0.6
fi
open "http://127.0.0.1:${PORT}/photo-3d-converter.html"
echo "✅ 已在浏览器打开 3D 照片转换器：http://127.0.0.1:${PORT}/photo-3d-converter.html"
