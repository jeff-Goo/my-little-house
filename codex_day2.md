# Codex Day 2 · 2026-12-12

Read `claude_day1.md` and `claude_day2.md` first. The same offline arcade/index.html remains the entry.
The user chose E, the phased house roadmap. This is the first playable pass.

- H opens the map. New worlds start in the hall. Continue retains saved locations. The menu and in-world lobby buttons take the current or most recent world to the hall. home.js starts the animation loop after all classic scripts have loaded. It adds pointer controls, a 3D hall, desk interactions, timeline, dated diary and coding notes, piano, garden, and color choices. Entries and decorations belong to each world. Gallery media remain shared.
- backup.js adds .house export/import. Eight ASCII digits, UTF-8 JSON header, then binary media. Restore appends worlds and albums, updates references for renamed copies, and restores settings. Existing JSON saves remain available. Photos are resized gallery copies. Keep originals.
- gallery.js reads existing numeric IndexedDB keys and uses names for new albums. Only changed albums are written. No 60-photo cutoff. Same-name folder replacement asks first. 20 doors, 12 per page, 300 MB/video and 30 MB/music remain.
- Tested with isolated headless Chrome and synthetic photos and WAV. Checked desk panels, diary, click walking, captions, truncated backup rejection, download and disk restore, duplicate doors, 61 images, sixth page, reload. No real user profile touched. Syntax checks passed.
- Still to verify Safari, iPad, large phone videos, low storage and concurrent tabs. Click walking is direct. Map is a destination list. Room lighting and decoration are basic. Further work could include a floor plan, object placement, better shadows, favorites and album management. No commit made.

## Day 2 续记 · 一楼空间与推门

开发日按日期记录，同一天新开对话继续写入同一份文件。
用户选 E + C，现代温馨住宅，先建一楼，南端留空供将来扩建。重大设计决定先讨论。保护旧存档和原始照片。

- 入口仍是 arcade/index.html。新世界和大厅快捷入口从南侧出发。面向花园，左列依次是回忆馆、游戏室、音乐室，右列是照片厅、编程室、日记室。
- arcade/house.js 定义一楼布局和门。每个房间有固定偏移。走过门槛时切换房间局部坐标，人物在整栋房子中的位置连续，旧存档沿用原格式。旧位置若落在新墙或障碍物上会回到房间内的默认位置。
- 点击门或靠近按 E / Enter 开关，WASD 穿行，V 切换视角，H 保留快速移动。门角度不保存，读档在门槛时自动开门。第三人称在门口隐藏部分挡镜头的墙。照片厅内部的相册和翻页仍沿用旧切换方式。
- 独立临时 Chrome 配置，使用模拟人物和测试世界检查七门关闭阻挡、开门往返、慢速通过、门槛坐标恢复、防夹、游戏室 E 键和第一人称截图。未测试真实存档读写、Safari、触屏和低性能设备。未接触用户照片。未提交 Git。
- 待用户确认大厅布局、视角、穿门手感。以后增加游戏机行数时需检查 BACK 与音乐室的边界。楼梯、上下楼、自由装修尚未实现。
