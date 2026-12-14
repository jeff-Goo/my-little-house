#!/bin/sh
# Build standalone macOS app bundle: desktop/mac/.build/我的小屋.app
# Zero external dependencies: uses only Apple swiftc, sips, iconutil, and codesign.
set -eu

if [ "$(uname -s)" != Darwin ]; then
  printf '%s\n' 'build-app.sh requires macOS and Apple Command Line Tools.' >&2
  exit 1
fi

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo=$(CDPATH= cd -- "$here/../.." && pwd)
build="$here/.build"
app_name="我的小屋.app"
app="$build/$app_name"
contents="$app/Contents"
macos_dir="$contents/MacOS"
res_dir="$contents/Resources"

staging=$(mktemp -d "${TMPDIR:-/tmp}/house-app-build.XXXXXXXX")
trap 'rm -rf -- "$staging"' EXIT

mkdir -p "$build"

# 1. Compile HouseDesktop binary with warnings as errors
/usr/bin/swiftc -parse-as-library -warnings-as-errors -O \
  -module-cache-path "$build/ModuleCache" \
  "$here/HouseDesktop.swift" -o "$staging/HouseDesktop"

# Keep .build/HouseDesktop updated for ./desktop/mac/run.sh too
cp -f "$staging/HouseDesktop" "$build/HouseDesktop"

# 2. Generate storybook AppIcon.icns via native CoreGraphics + sips + iconutil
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

# 3. Assemble standalone .app bundle atomically
stage_app="$staging/$app_name"
mkdir -p "$stage_app/Contents/MacOS" "$stage_app/Contents/Resources/arcade"
cp -f "$staging/HouseDesktop" "$stage_app/Contents/MacOS/HouseDesktop"
chmod +x "$stage_app/Contents/MacOS/HouseDesktop"
cp -f "$staging/AppIcon.icns" "$stage_app/Contents/Resources/AppIcon.icns"

# Copy arcade/ without macOS metadata junk
/usr/bin/rsync -a --exclude='.DS_Store' "$repo/arcade/" "$stage_app/Contents/Resources/arcade/"

cat > "$stage_app/Contents/Info.plist" << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>我的小屋</string>
  <key>CFBundleExecutable</key>
  <string>HouseDesktop</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>app.mylittlehouse.sevendoors</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>我的小屋</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>2.0</string>
  <key>CFBundleVersion</key>
  <string>200</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>用于联机小屋的语音连麦功能（默认关闭，仅在你点击开麦时启用）。</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

# Ad-hoc sign so macOS recognizes bundle identity cleanly
/usr/bin/codesign --force --deep --sign - "$stage_app" >/dev/null 2>&1 || true

rm -rf "$app"
mv "$stage_app" "$app"
printf 'Built standalone app: %s\n' "$app"

if [ "${1:-}" = "--install" ]; then
  rm -rf "/Applications/$app_name"
  cp -R "$app" "/Applications/$app_name"
  printf 'Installed to: /Applications/%s\n' "$app_name"
fi
