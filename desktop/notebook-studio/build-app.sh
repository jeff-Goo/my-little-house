#!/bin/sh
# Build the native macOS app: desktop/notebook-studio/.build/Notebook J.app
# Zero external dependencies: only Apple swiftc, sips, iconutil, plutil and codesign.
#
#   sh desktop/notebook-studio/build-app.sh             build into .build/
#   sh desktop/notebook-studio/build-app.sh --install   build, then copy to /Applications
#
# The repo path and the node path are detected here and stamped into the (git-ignored)
# .build/Notebook J.app/Contents/Info.plist, so launching from Finder / Launchpad works.
# Override with:  NBJ_NODE=/path/to/node sh desktop/notebook-studio/build-app.sh
set -eu

usage() {
  sed -n '2,10p' "$0"
}

install=0
for arg in "$@"; do
  case "$arg" in
    --install) install=1 ;;
    -h|--help) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$arg" >&2; usage >&2; exit 2 ;;
  esac
done

if [ "$(uname -s)" != Darwin ]; then
  printf '%s\n' 'build-app.sh requires macOS and Apple Command Line Tools.' >&2
  exit 1
fi

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo=$(CDPATH= cd -- "$here/../.." && pwd)
build="$here/.build"
app_name="Notebook J.app"
exe_name="NotebookJ"
app="$build/$app_name"

if [ ! -f "$repo/tools/studio-server.mjs" ]; then
  printf 'Cannot find tools/studio-server.mjs under %s\n' "$repo" >&2
  exit 1
fi
if [ ! -f "$here/ui/index.html" ]; then
  printf 'Cannot find the studio UI at %s/ui/index.html\n' "$here" >&2
  exit 1
fi

staging=$(mktemp -d "${TMPDIR:-/tmp}/notebook-j-build.XXXXXXXX")
trap 'rm -rf -- "$staging"' EXIT
mkdir -p "$build"

# 1. Find node (stamped so Finder launches don't depend on the shell PATH)
node_path=""
if [ -n "${NBJ_NODE:-}" ]; then
  node_path=$NBJ_NODE
elif command -v node >/dev/null 2>&1; then
  node_path=$(command -v node)
else
  for candidate in /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.volta/bin/node"; do
    if [ -x "$candidate" ]; then node_path=$candidate; break; fi
  done
  if [ -z "$node_path" ] && [ -d "$HOME/.nvm/versions/node" ]; then
    newest=$(ls -d "$HOME"/.nvm/versions/node/*/bin/node 2>/dev/null | tail -n 1 || true)
    if [ -n "$newest" ] && [ -x "$newest" ]; then node_path=$newest; fi
  fi
fi

if [ -n "$node_path" ] && [ -x "$node_path" ]; then
  node_version=$("$node_path" --version 2>/dev/null || printf 'unknown')
  printf 'node: %s (%s)\n' "$node_path" "$node_version"
  node_major=$(printf '%s' "$node_version" | sed -n 's/^v\([0-9][0-9]*\).*/\1/p')
  if [ -n "$node_major" ] && [ "$node_major" -lt 22 ]; then
    printf 'Warning: Notebook J needs Node.js 22+; found %s.\n' "$node_version" >&2
  fi
else
  node_path=""
  printf '%s\n' 'Warning: node not found now; the app will search common install paths at launch.' >&2
fi

# 2. Compile the app (warnings are errors)
/usr/bin/swiftc -parse-as-library -warnings-as-errors -O \
  -module-cache-path "$build/ModuleCache" \
  "$here/NotebookStudio.swift" -o "$staging/$exe_name"

# 3. Icon: CoreGraphics PNG -> iconset -> icns
/usr/bin/swiftc -O -module-cache-path "$build/ModuleCache" \
  "$here/make-icon.swift" -o "$staging/make-icon"
"$staging/make-icon" "$staging/icon-1024.png"

iconset="$staging/AppIcon.iconset"
mkdir -p "$iconset"
for px in 16 32 128 256 512; do
  /usr/bin/sips -z "$px" "$px" "$staging/icon-1024.png" --out "$iconset/icon_${px}x${px}.png" >/dev/null
  px2=$((px * 2))
  /usr/bin/sips -z "$px2" "$px2" "$staging/icon-1024.png" --out "$iconset/icon_${px}x${px}@2x.png" >/dev/null
done
/usr/bin/iconutil -c icns "$iconset" -o "$staging/AppIcon.icns"

# 4. Assemble the bundle in staging, then swap it in atomically
stage_app="$staging/$app_name"
mkdir -p "$stage_app/Contents/MacOS" "$stage_app/Contents/Resources"
cp -f "$staging/$exe_name" "$stage_app/Contents/MacOS/$exe_name"
chmod +x "$stage_app/Contents/MacOS/$exe_name"
cp -f "$staging/AppIcon.icns" "$stage_app/Contents/Resources/AppIcon.icns"

plist="$stage_app/Contents/Info.plist"
cat > "$plist" << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>Notebook J</string>
  <key>CFBundleExecutable</key>
  <string>NotebookJ</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.notebookj.studio</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Notebook J</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>100</string>
  <key>LSApplicationCategoryType</key>
  <string>public.app-category.productivity</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSHumanReadableCopyright</key>
  <string>Notebook J · 写笔记 · 放照片和 PDF · 一键发布</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF
# plutil escapes the values safely (paths may contain spaces or non-ASCII)
/usr/bin/plutil -insert NBJRepoPath -string "$repo" "$plist"
/usr/bin/plutil -insert NBJNodePath -string "$node_path" "$plist"
/usr/bin/plutil -lint "$plist" >/dev/null

# Ad-hoc sign so macOS sees a stable bundle identity; a broken signature fails the build.
/usr/bin/codesign --force --deep --sign - "$stage_app" >/dev/null
/usr/bin/codesign --verify --deep --strict "$stage_app"
printf '%s\n' 'codesign --verify --deep --strict: OK'

rm -rf "$app"
mv "$stage_app" "$app"
printf 'Built: %s\n' "$app"

if [ "$install" = 1 ]; then
  rm -rf "/Applications/$app_name"
  cp -R "$app" "/Applications/$app_name"
  printf 'Installed: /Applications/%s\n' "$app_name"
  printf '%s\n' 'Open it with:  open -a "Notebook J"'
else
  printf 'Open it with:  open "%s"\n' "$app"
fi
