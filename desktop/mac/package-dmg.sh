#!/bin/sh
# Package 我的小屋.app into a shareable disk image: output/我的小屋-macOS.dmg
# Zero external dependencies: build-app.sh, ditto, xattr, hdiutil and shasum (all ship with macOS).
set -eu

if [ "$(uname -s)" != Darwin ]; then
  printf '%s\n' 'package-dmg.sh requires macOS (hdiutil).' >&2
  exit 1
fi

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo=$(CDPATH= cd -- "$here/../.." && pwd)
app_name="我的小屋.app"
volume_name="我的小屋"
out_dir="$repo/output"
dmg="$out_dir/我的小屋-macOS.dmg"

# 1. Fresh, verified (codesign --verify --deep --strict) build; universal when the SDK allows it.
if [ "${SKIP_BUILD:-0}" != 1 ]; then
  UNIVERSAL=1 /bin/sh "$here/build-app.sh"
fi
app="$here/.build/$app_name"
[ -d "$app" ] || { printf 'Missing app bundle: %s\n' "$app" >&2; exit 1; }

stage=$(mktemp -d "${TMPDIR:-/tmp}/house-dmg.XXXXXXXX")
tmp_dmg="${TMPDIR:-/tmp}/house-dmg-out.$$.dmg"
trap 'rm -rf -- "$stage" "$tmp_dmg"' EXIT

# 2. Stage the disk image contents.
/usr/bin/ditto "$app" "$stage/$app_name"
# Best effort: the attribute is normally absent on a local build, and xattr exits non-zero then.
/usr/bin/xattr -dr com.apple.quarantine "$stage/$app_name" 2>/dev/null || :
/usr/bin/codesign --verify --deep --strict "$stage/$app_name"
ln -s /Applications "$stage/Applications"

cat > "$stage/首次打开必读.txt" << 'EOF'
我的小屋 · 首次打开必读
========================

1. 把「我的小屋」拖进旁边的「Applications（应用程序）」文件夹。

2. 首次打开如果提示「无法验证开发者 / 已损坏」：打开「系统设置 → 隐私与安全性」拉到底部点「仍要打开」，或在终端运行一行：
   xattr -dr com.apple.quarantine "/Applications/我的小屋.app"

3. 怎么进朋友的家：打开 App → 点右上角「🌐 联机」→ 在下方「去朋友家做客」框里粘贴房主发你的邀请链接 → 点「粘贴链接去敲门」即可！

4. 看片小贴士：App 内嵌原画同步支持 B站/YouTube/抖音；如果因网络原因打不开 YouTube，点屏幕底部「📡 改看房主直播」就能直接看房主画面。

5. 麦克风默认关闭，按住 T 或点开麦才说话。
EOF

# 2.5 Mandatory privacy scan on staged text resources and guide before creating the DMG.
scanner="$repo/.agents/skills/tri-agent-cowork/scripts/privacy-scan.mjs"
if [ -f "$scanner" ] && command -v node >/dev/null 2>&1; then
  find "$stage/$app_name/Contents/Resources/arcade" -type f \
    ! -name '*.m4a' ! -name '*.mp3' ! -name '*.wav' ! -name '*.ogg' \
    ! -name '*.png' ! -name '*.jpg' ! -name '*.jpeg' ! -name '*.webp' ! -name '*.woff2' \
    -print0 | xargs -0 node "$scanner" "$stage/首次打开必读.txt"
fi

# 3. Build and verify compressed disk image atomically (never overwrite previous DMG on failure).
mkdir -p "$out_dir"
rm -f "$tmp_dmg"
/usr/bin/hdiutil create -quiet -volname "$volume_name" -srcfolder "$stage" \
  -fs HFS+ -format UDZO -imagekey zlib-level=9 -ov "$tmp_dmg"
/usr/bin/hdiutil verify -quiet "$tmp_dmg"
mv -f "$tmp_dmg" "$dmg"
printf 'hdiutil verify: OK\n'

size=$(/usr/bin/du -h "$dmg" | cut -f1)
sha_line=$(/usr/bin/shasum -a 256 "$dmg")
sha=${sha_line%% *}
[ -n "$sha" ] || { printf 'Failed to compute SHA-256\n' >&2; exit 1; }
printf 'DMG:     %s\n' "$dmg"
printf 'Size:    %s\n' "$size"
printf 'SHA-256: %s\n' "$sha"
