#!/bin/sh
# Build standalone macOS app bundle: desktop/mac/.build/我的小屋.app
# Zero external dependencies: uses only Apple swiftc, lipo, sips, iconutil, and codesign.
#   UNIVERSAL=1 bash desktop/mac/build-app.sh   -> arm64 + x86_64 when this SDK can target Intel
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
compile_house() {   # $1 = output path, $2 = optional -target triple
  if [ -n "${2:-}" ]; then
    /usr/bin/swiftc -parse-as-library -warnings-as-errors -O -target "$2" \
      -module-cache-path "$build/ModuleCache" \
      "$here/HouseDesktop.swift" -o "$1"
  else
    /usr/bin/swiftc -parse-as-library -warnings-as-errors -O \
      -module-cache-path "$build/ModuleCache" \
      "$here/HouseDesktop.swift" -o "$1"
  fi
}

if [ "${UNIVERSAL:-0}" = 1 ]; then
  # Probe once with a tiny program: some SDK / toolchain installs ship without the Intel slice.
  probe_src="$staging/probe.swift"
  printf '%s\n' '@main struct Probe { static func main() {} }' > "$probe_src"
  if /usr/bin/swiftc -parse-as-library -target x86_64-apple-macosx12.0 \
       -module-cache-path "$build/ModuleCache" "$probe_src" -o "$staging/probe-x86_64" >/dev/null 2>&1; then
    compile_house "$staging/HouseDesktop-arm64" arm64-apple-macosx12.0
    compile_house "$staging/HouseDesktop-x86_64" x86_64-apple-macosx12.0
    /usr/bin/lipo -create "$staging/HouseDesktop-arm64" "$staging/HouseDesktop-x86_64" -output "$staging/HouseDesktop"
    printf 'Universal binary: %s\n' "$(/usr/bin/lipo -archs "$staging/HouseDesktop")"
  else
    compile_house "$staging/HouseDesktop"
    printf 'Note: this SDK cannot target x86_64 (Intel); built native %s only. Apple-silicon Macs run it; Intel Macs need a universal build.\n' "$(uname -m)"
  fi
else
  compile_house "$staging/HouseDesktop"
fi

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

# Copy arcade/ runtime assets without macOS metadata junk or internal dev PDFs
/usr/bin/rsync -a --exclude='.DS_Store' --exclude='docs/' "$repo/arcade/" "$stage_app/Contents/Resources/arcade/"

# Join the house's scripts and stylesheets in the staged copy only (arcade/ stays as it is).
# Without node the app ships the separate files and works the same; any other problem fails the build.
if command -v node >/dev/null 2>&1; then
  node --input-type=commonjs - "$stage_app/Contents/Resources/arcade" << 'BUNDLE'
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = process.argv[2], page = path.join(root, 'index.html');
const LIMIT = 2 * 1024 * 1024;                      // HouseDesktop.swift keeps files up to this size in memory
const fail = why => { throw new Error('bundle: ' + why); };
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
let html = read('index.html');

// Scripts: exactly the template's list, in its order.
const template = html.match(/<template id="houseScripts">\n([\s\S]*?)<\/template>/);
if (!template) fail('no houseScripts template');
const names = [...template[1].matchAll(/<script src="([^"?#:]+)"><\/script>/g)].map(m => m[1]);
if (!names.length || new Set(names).size !== names.length) fail('unexpected script list');
// The cut must stay between saves.js and touch.js. saves.js opens the menu while it loads and asks
// `typeof touchPad`: false across two scripts, but a ReferenceError inside one, where the later
// const already exists. The same goes for functions of home.js, which would be hoisted.
const cut = names.indexOf('touch.js'), saves = names.indexOf('saves.js');
if (saves < 0 || cut <= saves || names.indexOf('home.js') < cut) fail('script order changed: choose a new cut');

function bundle(file, list) {
  const owner = new Map();
  const parts = list.map(name => {
    const source = read(name);
    for (const [, fn] of source.matchAll(/^(?:async )?function\*? (\w+)/gm)) {
      if (owner.has(fn)) fail(`${fn}() is in both ${owner.get(fn)} and ${name}`);
      owner.set(fn, name);
    }
    return source;
  });
  const source = "'use strict';\n" + parts.join('\n;\n') + '\n';
  new vm.Script(source, { filename: file });          // also catches a name declared twice
  const size = Buffer.byteLength(source);
  if (size > LIMIT) fail(`${file} is ${size} bytes`);
  fs.writeFileSync(path.join(root, file), source);
  console.log(`Bundled ${list.length} scripts into ${file} (${Math.round(size / 1024)} KB)`);
}
bundle('house-part1.js', names.slice(0, cut));
bundle('house-part2.js', names.slice(cut));
html = html.replace(template[0], () => '<template id="houseScripts">\n' +
  '<script src="house-part1.js"></script>\n<script src="house-part2.js"></script>\n</template>');

// Stylesheets: one file where the first link stood.
const LINK = /<link rel="stylesheet" href="([^"?#:]+)">\n?/g;
const sheets = [...html.matchAll(LINK)].map(m => m[1]);
if (!sheets.length) fail('no stylesheets');
const css = sheets.map(name => {
  const source = read(name);
  if (name.includes('/') || /@import|@charset/.test(source)) fail(`${name} cannot be joined`);
  return source;
}).join('\n') + '\n';
fs.writeFileSync(path.join(root, 'house-bundle.css'), css);
console.log(`Bundled ${sheets.length} stylesheets into house-bundle.css (${Math.round(Buffer.byteLength(css) / 1024)} KB)`);
let first = true;
html = html.replace(LINK, () => {
  const link = first ? '<link rel="stylesheet" href="house-bundle.css">\n' : '';
  first = false;
  return link;
});
fs.writeFileSync(page, html);
BUNDLE
else
  printf '%s\n' 'Note: node not found; the app ships its scripts unbundled.'
fi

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
  <string>1.0.2</string>
  <key>CFBundleVersion</key>
  <string>1021</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>用于联机小屋的语音连麦功能（默认关闭，仅在你点击开麦时启用）。</string>
  <key>NSScreenCaptureUsageDescription</key>
  <string>用于联机共享电视与音乐时捕获「我的小屋」自身播放的声音（不录制屏幕或其他应用）。</string>
  <key>NSAudioCaptureUsageDescription</key>
  <string>用于让墙上网页、Apple Music 与网易云音乐的声音实时经过小屋的录音棚/全景声场，以及联机共享电视与音乐；只实时处理，不录制、不保存。</string>
  <key>NSAppleEventsUsageDescription</key>
  <string>用于大厅 Hi-Fi 音响与本机 Apple Music 同步曲目、封面和播放控制。</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

# Ad-hoc sign so macOS recognizes bundle identity cleanly; a broken signature fails the build.
/usr/bin/codesign --force --deep --sign - "$stage_app" >/dev/null
/usr/bin/codesign --verify --deep --strict "$stage_app"
printf '%s\n' 'codesign --verify --deep --strict: OK'

rm -rf "$app"
mv "$stage_app" "$app"
printf 'Built standalone app: %s\n' "$app"

if [ "${1:-}" = "--install" ]; then
  rm -rf "/Applications/$app_name"
  cp -R "$app" "/Applications/$app_name"
  printf 'Installed to: /Applications/%s\n' "$app_name"
fi
