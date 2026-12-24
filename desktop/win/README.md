# 我的小屋 · Windows 版 / My Little House for Windows

## 给同学：怎么打开 / For players

| | 安装版 `…-win64-setup.exe` | 便携版 `…-win64-portable.zip` |
|---|---|---|
| 怎么用 | 双击安装，不需要管理员权限 | **先完整解压**，再双击 `我的小屋.exe` |
| 更新 | 直接运行新的安装包 | 换成新的文件夹 |
| 卸载 | 设置 → 应用 | 删除文件夹 |

- 程序没有购买代码签名，Windows 可能提示“已保护你的电脑”：点 **更多信息 → 仍要运行**。只使用从本项目 Release 页面下载的文件，可以用 `SHA256SUMS.txt` 核对。
- `arcade` 文件夹要和 `我的小屋.exe` 放在一起。
- 存档和登录信息在 `%LOCALAPPDATA%\MyLittleHouse`，更新或卸载都不会删除它们。
- `Esc` 放开鼠标或返回，`F11` 或 `Alt+Enter` 全屏。

*Run the installer (no administrator needed), or unzip everything and open `我的小屋.exe`. The program is not code-signed, so SmartScreen may ask: More info → Run anyway.*

### 系统要求 / Requirements

- 64 位 Windows 10 21H2 或 Windows 11 / 64-bit Windows 10 21H2 or Windows 11
- [Microsoft Edge WebView2 运行时](https://go.microsoft.com/fwlink/p/?LinkId=2124703)：Windows 11 自带；没有时小屋会提示下载 / included in Windows 11, offered for download when missing
- **墙上网页和音乐 App 的声场**需要系统内部版本 20348 以上，普通电脑上就是 **Windows 11**。Windows 10 上其他功能照常，这些声音按原声播放 / the acoustic stage for wall pages and music apps needs build 20348+, in practice Windows 11

## 自动构建 / GitHub Actions

工作流：`.github/workflows/build-windows.yml`

1. **手动**：GitHub → Actions → *Build Windows* → *Run workflow*（工作流要先在默认分支上）。完成后在页面底部下载 `MyLittleHouse-win64`。
2. **推送或 PR** 改到 `desktop/win/`、`arcade/`、`VERSION` 时自动运行。
3. **发布**：先改 `VERSION`，再推送同名标签。安装包、便携版和校验值会附到对应的 Release。标签和 `VERSION` 不一致时构建会停止。

```sh
# 例如 VERSION 是 1.0.3 时 / when VERSION says 1.0.3
git tag v1.0.3 && git push origin v1.0.3
```

*Run it by hand from the Actions tab, or push a `v*` tag that matches `VERSION` to attach the files to that release.*

## 在 Windows 电脑上构建 / Building locally

需要 / You need:

- Visual Studio 2022 或更新，勾选“使用 C++ 的桌面开发”（自带 CMake 和 Windows SDK，SDK 需 10.0.22621 以上）/ with *Desktop development with C++*
- Node.js 20+
- Inno Setup 6.3+（只有安装包需要 / only for the installer）

```powershell
powershell -ExecutionPolicy Bypass -File desktop\win\build-win.ps1
```

| 选项 / Option | |
|---|---|
| `-SkipInstaller` | 只要便携版 / portable ZIP only |
| `-Configuration Debug` | 调试版 / debug build |
| `-PackagesDir <folder>` | WebView2 与 WIL 包的缓存位置 / package cache (default `desktop\win\packages`) |

结果在 `desktop\win\dist` / Results are in `desktop\win\dist`.

| 文件 / File | |
|---|---|
| `CMakeLists.txt` | 编译选项和固定版本的依赖 / flags and pinned packages |
| `make-icon.mjs` → `house.ico` | 图标 / icon |
| `bundle-arcade.mjs` | 打包网页，与 `desktop/mac/build-app.sh` 步骤相同，修改时两边一起改 / same steps as the Mac script: change both |
| `installer.iss` | Inno Setup 安装包 / installer |
| `src/`, `tests/` | 程序和核心测试 / the shell and its core tests |

核心测试在 macOS 和 Linux 上也能运行 / The core tests also run on macOS and Linux:

```sh
cmake -S desktop/win -B /tmp/house-tests && cmake --build /tmp/house-tests && ctest --test-dir /tmp/house-tests
```

## 真机检查清单 / Checklist for a real PC

编译通过不等于能用：发布前请在真实的 Windows 11 上走一遍。*A green build does not prove these; try them on a real PC before a release.*

**启动 / Start**
- [ ] 安装版不出现管理员提示；便携版在带中文和空格的路径下能打开
- [ ] 启动时没有白屏闪烁；第二次双击只会把已打开的窗口带到前面
- [ ] 重新打开后存档还在

**画面 / Picture**
- [ ] 停在墙上的网页与墙框对齐，走动和转头时不漂移
- [ ] 100%、150% 缩放，以及在两个不同缩放的屏幕之间拖动
- [ ] `F11`、`Alt+Enter`、最小化再恢复

**操作 / Input**
- [ ] 鼠标转视角速度合适；`Esc` 只放开鼠标，不会一路退出房间
- [ ] `Alt+Tab` 后鼠标可以自由移动
- [ ] 打开的网页能点击、滚动、输入中文；`Esc` 能关闭它
- [ ] 把电影文件拖进放映厅

**声音 / Sound**（Windows 11）
- [ ] 打开声场后声音不中断；关闭声场或退出小屋后，音量合成器里没有被静音的程序
- [ ] 用任务管理器结束小屋，再打开一次，声音恢复正常
- [ ] Apple Music 和网易云音乐：歌名、封面、播放、上一首、下一首、音量
- [ ] 换耳机或扬声器后声音跟着切换

**联机 / Together**
- [ ] 共享电视：对方能看到画面、听到声音
- [ ] 语音连麦
