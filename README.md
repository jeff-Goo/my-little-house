# 我的小屋 · 七扇门（My Little House · Seven Doors）

一个**零外部 JS/npm 依赖**、纯原生 WebGL 1 + HTML/CSS + 零第三方依赖 macOS Swift 原生壳打造的 3D 离线绘本小屋。支持在 Mac 桌面端沉浸观影（本地 4K + 在线影视站 60fps 硬件墙幕）、浏览器直接打开与多端触控漫步。

---

## 一、快速启动与游玩指南（最重要！）

### 1. Mac 原生桌面版（推荐 · 完整支持 3D 墙屏 60fps YouTube / Bilibili / Netflix / 爱奇艺 / 抖音 / GitHub）
项目内置了零第三方依赖的 Swift `WKWebView` 原生桌面壳（仅使用 macOS 自带 `/usr/bin/swiftc`，**严格仅监听本机 `127.0.0.1`**）：

```zsh
# 方式 A：直接从源码启动（首次自动编译至 desktop/mac/.build/HouseDesktop，后续秒开）
./desktop/mac/run.sh

# 方式 B：打包为独立 macOS 应用程序（含自定义绘本图标与内置全部资源，可拖入「应用程序」双击即开）
./desktop/mac/build-app.sh
# 生成产物：desktop/mac/.build/我的小屋.app
```

> **重启提醒**：若改过 `arcade/` 或 `desktop/mac/HouseDesktop.swift`，请先在旧的小屋窗口按 **`Command + Q`** 彻底退出，再重新运行 `run.sh`。

### 2. 纯浏览器模式（零依赖 · 支持离线本地 4K 影院与全部七扇门房间）
- **最简方式**：直接双击打开 `arcade/index.html`（`file://` 完全可用）；
- **推荐本机静态服**（需要本地 `127.0.0.1` 协议时，如部分音频/视频特性）：
  ```zsh
  python3 -m http.server 8080 --bind 127.0.0.1 --directory ./arcade
  # 浏览器访问 http://127.0.0.1:8080/
  ```
### 3. 联机小屋模式（Phase 1 + 2 · 零外部依赖 · 语音连麦 + 3D 影院投屏 + 四手联弹）
内置纯 Node 22+ 零 npm 依赖 HTTP/WebSocket 中继服务（**默认仅监听本机 `127.0.0.1:8790`**）：

```zsh
# 1. 启动本机联机中继（同时提供 /arcade/ 静态资源与 /ws 联机通道）
node server/relay.mjs

# 2. 在两个浏览器窗口中分别打开 http://127.0.0.1:8790/arcade/
#    窗口 A 点右上角「🌐 联机」创建房间（可勾选开放音乐室/花园/网络房）并复制邀请链接
#    窗口 B 打开邀请链接敲门 -> 房主允许入屋 -> 支持开麦/按住 T 说话、📡 投屏到 3D 影院、🎹 四手联弹、📸 拍张本地合影
```

> **公网部署套件（香港 VPS / 欧↔中跨境联机）**：见 [`deploy/hk-vps/`](deploy/hk-vps/README.md)（含 `Caddyfile`、`turnserver.conf`、`house-relay.service`、`setup-ubuntu.sh` 一键部署脚本与 CN2/CMIN2 选型指南）。`relay.mjs` 始终仅绑定 `127.0.0.1:8790`，支持 `coturn` HMAC-SHA1 临时凭据与仅中继防暴露 IP；访客默认仅开放大厅与影院，绝不传输 `.house` 存档、日记、相册或本地路径。

- **三方实时协作双语监视台**（本地只读查看协作记录与历史归档）：
  ```zsh
  # 若未在后台运行，可手动启动（仅监听 127.0.0.1:8788）
  node ./.cowork-runs/monitor/server.mjs
  # 实时窗口：http://127.0.0.1:8788/
  # 早期统筹历史归档：http://127.0.0.1:8788/?channel=archive
  ```

---

## 二、空间一览与操作速查

### 小屋空间地图
| 空间 | 特色与核心体验 |
|---|---|
| **中央大厅 · 七色光庭** | 花之厅门廊与花藤、9.5 m 八角天窗 + 14 扇高侧彩窗 + 七瓣随时间流转光花、星之厅星空藻井、南门厅真实镂空大圆窗（远眺山脚绘本小镇、旋转红风车、团子面包房与路灯）、4 大彩蛋 |
| **七扇门经典房间** | 游戏室（星夜街机）、照片厅（1024–1280px 高清画册 + FLAC 无损音频 + 独立选歌 + 暖色毛玻璃查看器）、回忆馆（留言簿与回忆墙）、日记室（窗边阅读座椅 + 日记本）、编程室（笔记与像素画板）、音乐室（13 键钢琴 + 引导合奏）、花园（种花 + 露珠花圃） |
| **私人影院（4K + 在线影源）** | 眼平 `6.4×3.0 m` 银幕、三层发光阶梯 6 座可坐丝绒躺椅/双人沙发（全员零遮挡、A 排 7.4° / B 排 1.6° / C 排 -1.2°）、爆米花茶几、4 幅小屋手绘海报、35mm 复古放映室、64 颗暗场繁星；**双模式**：支持本地 4K（MP4/MOV/MKV/WebM + `.srt/.vtt` 字幕，CSS `matrix3d` 60fps 硬件直出）与在线站点（YouTube / Bilibili / Netflix / 爱奇艺 / 抖音，Mac 端原生 60fps `CATransform3D` 硬件墙幕） |
| **网络房（Digital Atelier）** | 眼平 `5.6×2.8 m` 2:1 墙屏、21 道胡桃木黄铜背光竖纹板、随昼夜变色的百叶天窗、左右两翼错列 4 座精雕 3D 品牌展台（YouTube / GitHub / Bilibili / 书签罗盘）、悬浮书架；Mac 端 60fps 无损浏览，按 `Esc` 自动「3D 墙幕满屏」漫步不断播 |

### 常用按键与交互
- **移动与视角**：`WASD` / 方向键行走 · 鼠标拖拽 360° 环绕 / 上下看 · 滚轮 / 双指缩放（第三人称默认 `8.6 m`，最近可贴近至 **`2.2 m`**，俯角 `8°–70°`）· `Q / Z` 抬头低头 · `X / Home` 视角回正 · **`V`** 切换第一/第三人称
- **房间与菜单**：`E` / `Enter` 或鼠标点击交互 · **`H`** 打开地图直达任意房间 · **`M`** 存档/换衣/备份 `.house` · **`Esc`** 逐级退回（墙屏停靠 → 3D 漫步 → 起身 → 返回中央大厅）
- **私享影院专属**：点击任意丝绒座椅或走近按 `E` 入座；坐着按 `E` 选片/控屏，`F` 键 4K 全屏，移动 / `Esc` / 点击地板一步起身并走向点击位置；把本地视频/字幕直接拖到 3D 银幕即播。
- **网络房专属**：点击展台/墙屏直连网页（持久化 Cookie 登录态）；点 **`📺 墙幕满屏`** 或按 **`Esc` 退回漫步** 自动隐去搜索栏与白边，保留字幕在 3D 墙屏满帧播放；视频自带全屏按钮可切系统整屏全屏。
- **移动端触控**：左侧浮动虚拟摇杆（随手指落点生成）、右侧拖拽转视角、双指捏合缩放、`◎` 一键回正。

---

## 三、工程架构与核心文件索引

```text
arcade/
  index.html          # 主页面与经典脚本加载顺序（严禁随意打乱！）
  world-core.js       # 共享时间/昼夜/世界状态工具
  camera-rig.js       # 统一第一/第三人称相机（pitch/elevation/yaw/arm/eyeY）
  colliders.js        # 结构碰撞盒、四层动态切墙（45 cm 墙根+暖木帽）、安全弹簧臂
  sky.js              # GLSL ES 1.00 全屏三层远山/树线/云海/星空着色器
  room.js             # WebGL 渲染引擎、静态 VBO 合批（createStaticBatch/drawBatch）、主角绘制（含坐姿）
  house.js            # 建筑核心逻辑与统一最近命中拾取
  hall-court.js       # 「七色光庭」中央大厅四段空间与四大彩蛋
  town.js             # 「山脚下的绘本小镇」（38 draws 静态合批）
  media-rooms.js      # 影院 & 网络房隔离空间管理、光庭传送框、staticScenery/sceneryCache
  cinema.js / .css    # 私人影院（本地 4K + 在线 5 站浏览器 + 三层 6 座可坐沙发布局）
  webroom.js / .css   # 3D 网络房（Digital Atelier 精装 + 墙屏停靠/漫步协议）
  net-protocol.js     # 联机 v1 共享协议校验、文本净化、时钟同步与 WebRTC/钢琴/团子消息校验
  rtc.js              # 原生 WebRTC 语音连麦（含说话压低影片音量）与房主非 DRM 实时投屏
  coop.js             # 影院爆米花星河、本地合影明信片与四手联弹/团子互动桥接
  avatars.js          # 远端 3D 访客小人（含坐姿）与屏幕空间名牌/说话光环/聊天气泡
  cinema-sync.js      # 影院 SyncPlay（本地同片时钟纠偏 + 在线链接 + 实时投屏横幅）
  net.js / net.css    # 联机客户端（敲门入屋、房间权限、座位仲裁、语音/投屏/聊天/表情）
  home.js / touch.js / gallery.js / memories.js / magic.js / companion.js / ...

server/
  ws-lite.mjs         # 零依赖纯 Node 22+ RFC 6455 WebSocket 服务端
  relay.mjs           # 零依赖静态服 + 联机信令/TURN 临时凭据/座位/影院同步中继（默认 127.0.0.1:8790）
  Caddyfile.example   # VPS HTTPS/WSS 反向代理精简模板

deploy/hk-vps/        # 香港 VPS 一键部署套件（Caddy + coturn + systemd + 防火墙 + 选型指南）

desktop/mac/
  HouseDesktop.swift  # 零依赖 macOS Swift WKWebView 原生壳（CATransform3D 单应投影、墙幕满屏、127.0.0.1 静态服）
  run.sh              # 自动增量编译并启动桌面端
  build-app.sh        # 零依赖打包独立 macOS .app 应用包（我的小屋.app，含自定义绘本图标）
  make-icon.swift     # 原生 CoreGraphics 绘本风应用图标生成器

tools/                # 全套零依赖 Node/Chrome 自动化回归与视线校验套件
output/pdf/           # 第 1–13 册完整开发复盘 PDF（Books 1–12 归档只读）
cowork.md             # 简洁英文总交接单
cowork_CC_day3.md     # Day 3 详细三方协作中文日志
```

---

## 四、后续开发必读：注意事项与工程红线（Gotchas）

1. **安全与隐私红线**：
   - 桌面壳静态服（`HouseDesktop.swift`）与监视台（`127.0.0.1:8788`）**严禁**改为 `0.0.0.0` 或对外暴露局域网；
   - 不要把任何个人本地 IP、邮箱、账号、真实私人照片或真实存档写入代码、日志或提交记录；离线测试只用合成数据。
2. **核心引擎契约（切勿破坏！）**：
   - `arcade/` 保持 **100% 零外部 JS/npm 依赖** 且 `file://` 可运行，所有模块必须兼容无 DOM/无 GL 的 bare-VM 单元测试；
   - **`addLight(m, model, color, alpha)`** 的 `color` 必须是 `rgb('#...')` 返回的 `[r,g,b]` 数组，绝不能直接传十六进制字符串；
   - 墙面装饰物必须包在对应 `mediaRooms.group(id + '-' + side, ...)` 内，静态合批回退路径须传 `{ layer: 'upper' }`，避免切墙时装饰浮空；
   - 严禁改动 `arcade/house.js` 中 `const hall = ...` 与 `function interior(area,x,z)` 的签名形态，严禁改动 `arcade/room.js` 中 `cameraRig.frame({ ... })` 调用签名（测试正则锚点）。
3. **相机、切墙与座椅高度强耦合**：
   - 任何涉及 `camera-rig.js`、`colliders.js`、屏幕高度或影院/网络房家具的改动，都必须重跑 `l1-camera-verify.mjs` 与 `b6-sightline-test.mjs` 并抓 Chrome 截图目视确认。
4. **真机与流媒体边界**：
   - 无头 Chrome 通过不等于真机通过：触控摇杆与音频（尤其 FLAC）请在 iPhone Safari 实测；Mac 桌面壳的 60fps 墙屏、全屏与退回漫步续播请在真实 macOS 窗口中实测；
   - Netflix 等强 DRM 站点在自定义 `WKWebView` 中可能受 FairPlay/EME 限制，如遇受限可改在外部浏览器打开；YouTube / Bilibili / 爱奇艺 / 抖音均已做墙幕满屏适配。
5. **全套回归验证命令**（共 15 套 Node 单元/几何/编译校验 + 1 套真实浏览器验收，改完代码一键自检；浏览器回归建议串行执行以避开无头音频调度抖动）：
   ```zsh
   # 核心架构、相机、大厅、媒资、桌面壳与视线回归（11 套）
   node tools/b0a-test.mjs
   node tools/b1a-test.mjs
   node tools/b1b-test.mjs
   node tools/b2-part1-test.mjs
   node tools/b2-test.mjs
   node tools/b3-test.mjs
   node tools/b4-part1-test.mjs
   node tools/b4-test.mjs
   node tools/b5-part1-test.mjs          # 含真实 Apple swiftc -warnings-as-errors 编译
   node tools/b6-sightline-test.mjs      # 影院 6 座 & 网络房 9 站位数学视线断言
   node tools/l1-camera-verify.mjs       # 相机防穿模几何验证

   # 经典房间功能回归（4 套）
   node tools/companion-test.mjs
   node tools/gameroom-test.mjs
   node tools/magic-test.mjs
   node tools/starcatch-test.mjs

   # 联机 Phase 1 & 2 协议/中继/WebRTC 单元测试 + 双窗口无头 Chrome 端到端验收
   node tools/mp-phase1-test.mjs
   node tools/mp-phase2-test.mjs
   node tools/mp-phase2-test.mjs --e2e

   # 全量真实 Chrome 端到端验收（串行运行）
   node tools/house-check.mjs
   ```

---

## 五、三方联合开发工作流与 `/skill` 复用骨架

本项目在 Day 3 跑通了一套经过实战检验的 **Codex + Claude + Antigravity 三方协作工作流**（详见 [`output/pdf/house-review-13.pdf`](output/pdf/house-review-13.pdf) 第 2–4 页信息图）：

- **统筹轮换，但主目录始终单人独占集成**：额度动态变化时，Codex 与 Antigravity 可平滑接力统筹，但任何时刻**只有一位集成者**编辑主仓库与执行 `git commit`，杜绝并发写冲突；
- **角色优先的模型分级省额度**：常规脚手架/测试/事实核查走轻量档（`gpt-6.2-sol` / `sonnet`），只读盲审走高敏评审档（`gpt-6.3-astra`），空间美学/3D 雕琢/PDF 视觉排版走旗舰档（`opus`）；触及额度上限时立即硬停并写交接断点；
- **隔离副本实施 + 异人只读盲审**：重大里程碑由一位 Agent 在 `.cowork-runs/<run>/` 隔离副本实施，由另一位不同 Agent 做只读盲审，所有阻断项闭环后再合入；小型定向快修可由集成者直接落地并实机截图验证（日志中如实区分）；
- **英文 CLI 短派单 + 本机双语脱敏监视台**：CLI 派单保持精炼英文以省 token 并防隐私外泄，所有关键协作实时以中英双语推送至仅监听 `127.0.0.1:8788` 的监视台（含历史归档分窗）；
- **五层验证闭环 + 真机终审**：源码正则契约 → Node 零 DOM 逻辑测试 → Apple `swiftc -warnings-as-errors` 原生编译 → 真实 WebGL 无头 Chrome 截图目视验收 → 真实 Mac / iPhone 实机反馈作最终发布门禁。

---

## 六、下一阶段创新展望（三方精选灵感库）

| 优先级 | 创意方向 | 来源 | 核心体验设想 |
|---|---|---|---|
| **★ 高乐趣 · 情感连接** | **🏮 回忆灯笼（Memory Lanterns）** | Claude & Codex | 在花之厅或任意门后放一盏灯笼，存入照片、语音/FLAC 歌单或便签；来年同一天灯笼自动点亮并缓缓飘落问候。 |
| **★ 高沉浸 · 影院联动** | **🎬 热映自动换海报 + Ambilight 环境反光** | Claude & Codex | 影院播放影片时自动截取首帧绘成复古电影海报挂上北墙，并低频采样画面主色调动态映亮过道地面与丝绒帷幕。 |
| **★ 高实用 · 空间交互** | **📚 书签变真书架 + 展台呼吸微光** | Claude & Codex | 网络房侧墙悬浮书架上的每本彩色小书直接对应你收藏的真实书签（印域名、点击即在墙屏打开）；人物走近展台时底座黄铜圈泛起克制呼吸光。 |
| **★ 活起来的小镇** | **🏘 小镇来信与天台惊喜放映** | Claude & Codex | 信箱收到山脚邻居来信、团子面包房随四季换装、风车光影掠过光庭地板，最常去的房间会在山脚点亮同色小窗并在夏夜触发天台惊喜露天放映。 |
| **★ 跨端打磨** | **📱 iPhone 真机手感 + Mac 独立 `.app` 打包** | Antigravity | 根据 iPhone 真机实测继续微调浮动摇杆阻尼与 FLAC 外放体验，并为 Mac 桌面壳补图标与 `.app` 双击应用包，彻底告别终端敲命令。 |
