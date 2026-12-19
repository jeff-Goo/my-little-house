---
title: 个人 AI 工具链与 API 中转配置实践（附密钥隔离习惯）
slug: ai-api-workflow-and-key-safety
date: 2026-12-19
updated: 2026-12-19
category: guides
tags: [AI 工具, API 配置, 环境变量, 密钥安全, 终端]
summary: 把终端 Coding Agent 和日常对话模型按用途分层；所有 Base URL 与密钥集中放进一个 chmod 600 的环境文件，再用提交前扫描兜底，让密钥永远进不了 Git。
pinned: true
draft: false
---

这篇记录我现在每天在用的 AI 工具链是怎么组织的：哪些事交给终端里的 Coding Agent，哪些事随手问对话模型，以及最重要的——**API 密钥放在哪里、怎么保证它不会某天被顺手提交进 Git**。

> [!NOTE]
> 文中所有密钥都用 `sk-your-key` 这样的占位符代替，中转地址统一写成 `api.example.com`。照着配置时换成你自己的值即可，但请**不要把真实密钥贴进任何笔记、截图或代码仓库**。

## 适用场景与环境

- macOS 或 Linux，默认 shell 为 zsh（bash 用户把下文的 `~/.zshrc` 换成 `~/.bashrc`）
- 同时在用 1～2 个终端 Coding Agent，加上若干网页或客户端里的对话模型
- 通过官方 API，或兼容 OpenAI / Anthropic 协议的第三方中转（Base URL）调用模型

## 一、先按用途把工具分层

一开始我什么都往同一个对话框里丢，结果是贵的模型被拿去翻译一句话，便宜的模型被拿去重构整个模块。后来按任务性质分成三层，心里就清楚多了：

| 层级 | 典型任务 | 选型思路 |
| --- | --- | --- |
| 终端 Coding Agent | 读写工程文件、跑测试、重构、定位 Bug | 上下文长、工具调用稳定；按项目开独立会话 |
| 日常对话 | 查概念、改写润色、翻译、头脑风暴 | 响应快、价格低即可，网页或客户端都行 |
| 长文与推理 | 精读论文 / 讲义、核对复杂推导 | 允许慢一点，但要能完整吃下一整份 PDF |

分层之后有两个直接的好处：

1. **花费可预期**：高价模型只出现在真正需要它的地方。
2. **出问题好定位**：某一层的线路不稳定时，只需要切换那一层，不会牵一发动全身。

## 二、密钥集中放在一个环境文件里

最常见的坏习惯，是把 `export XXX_API_KEY=...` 直接写进 `~/.zshrc`。这个文件经常被同步到 dotfiles 仓库、被截图发给朋友求助，密钥就跟着出去了。

我的做法是单独建一个只属于自己的环境文件：

```bash
mkdir -p ~/.config/ai
touch ~/.config/ai/env
chmod 600 ~/.config/ai/env   # 只有当前用户可以读写
```

文件内容示例：

```bash
# ~/.config/ai/env —— 只存在于本机，永远不进 Git
export ANTHROPIC_BASE_URL="https://api.example.com"
export ANTHROPIC_API_KEY="sk-your-key"

export OPENAI_BASE_URL="https://api.example.com/v1"
export OPENAI_API_KEY="sk-your-key"
```

然后在 `~/.zshrc` 末尾只保留一段「加载」逻辑，本身不含任何密钥：

```bash
# 加载本机 AI 环境变量（文件不存在时静默跳过）
ai_env="$HOME/.config/ai/env"
if [ -f "$ai_env" ]; then
  source "$ai_env"
fi
unset ai_env
```

> [!TIP]
> Anthropic 协议的 Base URL 一般**不带** `/v1`（SDK 会自己拼 `/v1/messages`），而 OpenAI 兼容协议通常**要带** `/v1`。中转站文档没写清楚时，两种写法各试一次，看哪种能正常返回。

顺手确认一下权限确实是 `600`：

```bash
stat -f '%Lp' ~/.config/ai/env   # macOS，应输出 600
stat -c '%a' ~/.config/ai/env    # Linux，应输出 600
```

## 三、验证连通、延迟与备用线路

配置好之后先别急着开工，用一条 `curl` 看看线路是否通、延迟大概多少：

```bash
# 请求模型列表，只看耗时和状态码，不打印返回内容
curl -o /dev/null -s \
  -w 'connect=%{time_connect}s  total=%{time_total}s  code=%{http_code}\n' \
  -H "Authorization: Bearer $OPENAI_API_KEY" \
  "$OPENAI_BASE_URL/models"
```

- `code=200`：线路和密钥都没问题
- `code=401`：密钥错误或已过期
- `code=404`：多半是 Base URL 少了或多了 `/v1`
- `total` 明显偏大：可以考虑换一条线路

我会在环境文件里给主线路和备用线路各起一个名字，再写一个小函数一键切换：

```bash
# 追加到 ~/.config/ai/env
export AI_RELAY_MAIN="https://api.example.com"
export AI_RELAY_BACKUP="https://backup.example.com"

ai_use() {
  case "$1" in
    main)   export ANTHROPIC_BASE_URL="$AI_RELAY_MAIN" ;;
    backup) export ANTHROPIC_BASE_URL="$AI_RELAY_BACKUP" ;;
    *)      echo "用法：ai_use main | backup"; return 1 ;;
  esac
  echo "当前线路：$ANTHROPIC_BASE_URL"
}
```

切换只对**之后新开**的 Agent 会话生效；不同线路的密钥通常也不一样，记得一起切换。

## 四、让密钥永远进不了 Git

环境文件隔离只是第一道防线，第二道防线放在 Git 提交前。

**1. `.gitignore` 先把常见的环境文件排除掉**

```bash
# .gitignore
.env
.env.*
!.env.example
```

**2. 加一个提交前扫描钩子**

```bash
#!/usr/bin/env bash
# .git/hooks/pre-commit —— 记得 chmod +x
set -euo pipefail
pattern='(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,})'
if git diff --cached -U0 | grep -E '^\+' | grep -Eq "$pattern"; then
  echo "检测到疑似密钥，已阻止本次提交。请改用环境变量读取。" >&2
  exit 1
fi
```

这个钩子只检查「本次新增的行」，速度很快，平时完全感觉不到它的存在，但真正手滑的那一次会拦住你。

> [!WARNING]
> 如果密钥已经被提交并推送过，**第一件事是去控制台作废并重新生成**，然后才是清理历史。只改写 Git 历史并不能保证密钥没有被别人拿到。

## 常见坑点

- **改了环境文件但不生效**：当前终端还是旧环境，执行 `source ~/.zshrc` 或新开一个终端窗口。
- **从程序坞启动的 GUI 应用读不到变量**：图形界面应用不会读取 `~/.zshrc`，需要从终端启动它，或在应用自己的设置里填写。
- **Base URL 末尾多了一个斜杠**：拼接后变成 `//v1/...`，部分中转会直接返回 404。
- **同时设置了代理变量**：`HTTPS_PROXY` 会影响所有请求，排查延迟时先 `env | grep -i proxy` 看一眼。

把这一套配好之后，换电脑时只需要复制一个环境文件、重新 `chmod 600`，整个工具链就回来了。
