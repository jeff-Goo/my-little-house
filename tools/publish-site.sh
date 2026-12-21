#!/usr/bin/env bash
# Notebook J · 构建 + 隐私检查 + （可选）同步到服务器
#
#   ./tools/publish-site.sh                                  只在本机构建并检查
#   HOUSE_VPS_HOST=<ssh 别名或 user@host> ./tools/publish-site.sh   构建、检查后同步 site/
#   HOUSE_VPS_HOST=... ./tools/publish-site.sh --with-server        同时同步 server/
#
# 可选环境变量：
#   HOUSE_VPS_DIR   服务器上的项目目录（默认 ~/claude_test）
#
# 本脚本不写死任何 IP 或域名，服务器地址只从环境变量读取。
set -euo pipefail

cd "$(dirname "$0")/.."

WITH_SERVER=0
for arg in "$@"; do
  case "$arg" in
    --with-server) WITH_SERVER=1 ;;
    -h|--help)
      sed -n '2,11p' "$0"
      exit 0
      ;;
    *)
      echo "不认识的参数：$arg" >&2
      exit 2
      ;;
  esac
done

echo "① 构建静态站点…"
node tools/build-site.mjs

echo "② 隐私与密钥扫描…"
node --input-type=module -e '
  import fs from "node:fs";
  import path from "node:path";
  import { scanText } from "./.agents/skills/tri-agent-cowork/scripts/privacy-scan.mjs";
  const BIN = new Set([".png",".jpg",".jpeg",".gif",".webp",".avif",".ico",".woff",".woff2",".ttf",".mp3",".ogg",".wav",".mp4",".webm",".dmg",".zip"]);
  const findings = [];
  function walk(entry) {
    if (!fs.existsSync(entry)) return;
    const st = fs.statSync(entry);
    if (st.isDirectory()) {
      if (path.basename(entry) === "private") return;
      for (const name of fs.readdirSync(entry)) walk(path.join(entry, name));
      return;
    }
    const ext = path.extname(entry).toLowerCase();
    if (BIN.has(ext)) return;
    const buf = fs.readFileSync(entry);
    const text = ext === ".pdf" || buf.includes(0)
      ? buf.toString("latin1").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, " ")
      : buf.toString("utf8");
    findings.push(...scanText(text, entry));
  }
  for (const target of ["content", "site", "tools/build-site.mjs", "tools/new-note.mjs", "tools/publish-site.sh", "tools/personal-site-test.mjs"]) walk(target);
  if (findings.length) {
    for (const f of findings) console.error(`${f.file}:${f.line}: ${f.rule}`);
    process.exit(2);
  }
'

if [ -z "${HOUSE_VPS_HOST:-}" ]; then
  echo
  echo "✅ 本地构建和隐私检查都通过了。"
  echo "   可以先运行 node server/relay.mjs，然后在浏览器打开本机 8790 端口预览。"
  echo "   准备好上线时，可按运维手册同步 site/（首次升级连同 server/ 一起同步）。"
  exit 0
fi

STAGE_DIR="${HOUSE_VPS_STAGE_DIR:-~/house-src}"
DEPLOY_DIR="${HOUSE_VPS_DIR:-/opt/house}"
PAYLOAD=(site)
RESTART_CMD=""
if [ "$WITH_SERVER" = "1" ]; then
  PAYLOAD+=(server arcade)
  RESTART_CMD="sudo systemctl restart house-relay && systemctl is-active house-relay"
fi

echo "③ 同步 ${PAYLOAD[*]} 到 $HOUSE_VPS_HOST ($DEPLOY_DIR) …"
COPYFILE_DISABLE=1 tar --no-xattrs -czf - "${PAYLOAD[@]}" \
  | ssh "$HOUSE_VPS_HOST" "set -e
      mkdir -p $STAGE_DIR
      tar -xzf - -C $STAGE_DIR
      for dir in ${PAYLOAD[*]}; do
        sudo mkdir -p $DEPLOY_DIR/\$dir
        sudo cp -R $STAGE_DIR/\$dir/. $DEPLOY_DIR/\$dir/
        sudo chmod -R a+rX $DEPLOY_DIR/\$dir
      done
      $RESTART_CMD"

echo
echo "✅ 已同步到 $HOUSE_VPS_HOST。"
if [ "$WITH_SERVER" = "1" ]; then
  echo "   已同步 server/ 与 arcade/ 并重启 house-relay 服务。"
fi
