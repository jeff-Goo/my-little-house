---
title: 实践排坑：macOS 向 Ubuntu 服务器 tar 同步文件时的扩展属性刷屏与目录权限坑
slug: macos-ssh-tar-sync-pitfalls
date: 2026-12-17
category: fixes
tags: [macOS, Linux, tar, SSH, 部署, 文件权限]
summary: 用 tar + ssh 把静态站点从 Mac 推到 Ubuntu 时，解包刷出一屏 LIBARCHIVE.xattr 警告、多出一堆 ._ 文件，网页还有部分 403。根因是 bsdtar 默认打包扩展属性与 AppleDouble，加上文件权限不对。最终用 COPYFILE_DISABLE=1 + --no-xattrs + chmod -R a+rX 一次解决。
pinned: true
draft: false
---

给个人服务器部署静态网页时，我不想引入重型的 CI 或同步工具，就用最朴素的一行 `tar | ssh` 管道。结果第一次就踩了三个坑，这里按「现象 → 根因 → 解法」完整记下来。

> [!NOTE]
> 环境：本机 macOS（系统自带 `tar`），服务器 Ubuntu 22.04 / 24.04（GNU `tar`），Web 服务器以普通用户身份读取站点目录。文中服务器统一用 SSH 别名 `myvps` 表示。

## 问题现象

最初的同步命令是这样的：

```bash
tar -czf - site | ssh myvps 'tar -xzf - -C /srv/notebook'
```

执行后出现了三类问题：

1. **解包时刷屏警告**，每个文件都来一两行：

```text
tar: Ignoring unknown extended header keyword 'LIBARCHIVE.xattr.com.apple.provenance'
tar: Ignoring unknown extended header keyword 'LIBARCHIVE.xattr.com.apple.quarantine'
```

2. **服务器上多出一堆 `._` 开头的文件**，比如 `site/._index.html`、`site/notes/._index.html`。
3. 后来改成先传到临时目录再 `cp -a` 过去，又遇到 `cp` 报错，并且网页上**部分文件返回 403**。

## 排查与根因

### 1. 刷屏警告：bsdtar 默认把扩展属性写进了归档

macOS 自带的 `tar` 是 **bsdtar（libarchive）**，它默认会把文件的扩展属性（xattr）以 `LIBARCHIVE.xattr.*` 的 pax 扩展头写进归档。Ubuntu 上的 **GNU tar** 不认识这些扩展头，于是每遇到一个就打印一行警告。

用 `xattr` 看一眼就明白了：

```bash
xattr -l site/index.html
# com.apple.provenance: ...
```

`com.apple.provenance` 是较新版本的 macOS 给文件打上的「来源」标记，很多由应用生成或从网上下载的文件都会带上，而且不太好彻底清除。所以与其清理属性，不如**打包时就不带它们**。

### 2. `._` 文件：AppleDouble 元数据

当文件带有扩展属性或资源分支时，macOS 的复制机制（copyfile）会额外生成一个 `._文件名` 的 AppleDouble 文件来保存这些元数据。bsdtar 打包时同样会这么做，解包到 Linux 上，它们就变成了一个个真实存在的垃圾文件。

可以在打包后直接确认：

```bash
tar -tzf site.tgz | grep '/\._'
```

这个行为由环境变量 `COPYFILE_DISABLE` 控制，设置为 `1` 就不会再生成。

### 3. `cp -a` 报错与 403：目标目录与权限

- **目标子目录不存在**：`cp -a /tmp/upload/site/notes /srv/notebook/site/` 这种写法，要求 `/srv/notebook/site/` 已经存在；如果上一级还没创建，就会报 `No such file or directory`。
- **权限被原样带了过去**：本机某些文件是 `600`、某些目录缺少 `x` 位（例如由设置了严格 umask 的工具生成），解包后 Web 服务器的用户读不到文件、进不去目录，表现就是 403。

用下面的命令能很快找到「别人读不到」的文件和目录：

```bash
find /srv/notebook/site ! -perm -o+r -print | head
find /srv/notebook/site -type d ! -perm -o+x -print | head
```

## 最终稳妥解法

一行命令把三个问题同时解决：

```bash
COPYFILE_DISABLE=1 tar --no-xattrs -czf - site \
  | ssh myvps 'set -e
      mkdir -p /srv/notebook
      tar -xzf - -C /srv/notebook --no-same-owner
      chmod -R a+rX /srv/notebook/site'
```

逐项解释：

| 参数 | 作用 |
| --- | --- |
| `COPYFILE_DISABLE=1` | 不生成 `._` AppleDouble 文件 |
| `--no-xattrs` | 不把扩展属性写进归档，服务器端不再刷屏警告 |
| `mkdir -p` | 目标目录不存在时先创建，避免路径报错 |
| `--no-same-owner` | 解包后的文件归属当前登录用户，而不是本机的用户 ID |
| `chmod -R a+rX` | 所有人可读；大写 `X` 只给**目录**（和本来就可执行的文件）加执行位 |

> [!TIP]
> 大写 `X` 是这条命令的精髓：如果写成小写 `a+rx`，会给所有普通文件也加上可执行权限，这不是我们想要的。

## 顺手封装脚本

每次手敲太容易漏参数，我把它封装成了一个小脚本，顺便做了「先解包到临时目录、再整体替换」，避免同步到一半时网站处于半新半旧的状态：

```bash
#!/usr/bin/env bash
# sync-site.sh —— 用法：REMOTE=myvps ./sync-site.sh
set -euo pipefail

REMOTE="${REMOTE:?请先设置 REMOTE，例如 REMOTE=myvps}"
DEST="${DEST:-/srv/notebook}"
SRC_DIR="${SRC_DIR:-site}"

if [ ! -d "$SRC_DIR" ]; then
  echo "找不到目录：$SRC_DIR" >&2
  exit 1
fi

COPYFILE_DISABLE=1 tar --no-xattrs -czf - "$SRC_DIR" \
  | ssh "$REMOTE" "set -e
      mkdir -p '$DEST/.incoming'
      rm -rf '$DEST/.incoming/$SRC_DIR'
      tar -xzf - -C '$DEST/.incoming' --no-same-owner
      chmod -R a+rX '$DEST/.incoming/$SRC_DIR'
      rm -rf '$DEST/$SRC_DIR.old'
      if [ -d '$DEST/$SRC_DIR' ]; then mv '$DEST/$SRC_DIR' '$DEST/$SRC_DIR.old'; fi
      mv '$DEST/.incoming/$SRC_DIR' '$DEST/$SRC_DIR'"

echo "已同步到 $REMOTE:$DEST/$SRC_DIR"
```

> [!WARNING]
> 脚本里有 `rm -rf`，第一次使用前请确认 `DEST` 指向的确实是网站目录，不要设成 `/` 或家目录。

用了这个脚本之后，同步一次网站只需要一条命令，也再没见过那一屏警告。
