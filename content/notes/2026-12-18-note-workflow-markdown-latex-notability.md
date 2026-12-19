---
title: 我的三层记笔记工作流：Markdown、LaTeX/Typst 与 Notability 手写 PDF
slug: note-workflow-markdown-latex-notability
date: 2026-12-18
updated: 2026-12-18
category: study
tags: [学习方法, Markdown, LaTeX, Typst, Notability, 最优化]
summary: 教程和排坑用 Markdown，严肃推导和复习讲义用 LaTeX / Typst，上课批注和草稿推导用 Notability 手写。按场景选工具，写笔记就不会变成负担。附一段凸二次规划与 KKT 条件的公式排版示例。
pinned: true
draft: false
---

以前我总想找「一个工具记所有笔记」，结果要么为了排一个公式在 Markdown 里折腾半天，要么为了写一篇两段话的排坑记录去开 LaTeX 工程。后来干脆承认：**不同轻重的内容，就该用不同轻重的工具。**

现在我的笔记分三层，每一层都有明确的「什么时候用」和「产出什么」。

## 三层工具各管什么

| 层 | 工具 | 适合写什么 | 最终产出 |
| --- | --- | --- | --- |
| 轻 | VS Code + Markdown | 工具配置教程、排坑记录、读书 / 视频摘记 | 本站网页 |
| 重 | VS Code + LaTeX / Typst | 课程推导、期末复习讲义、需要打印的公式页 | 排版 PDF |
| 手 | iPad + Notability | 上课批注课件、草稿纸自由推导、画图 | 手写 PDF |

判断标准其实只有一句话：**这份内容以后是「被搜索」还是「被翻阅」？** 需要被搜索、被复制命令的，用 Markdown；需要整页翻阅、打印复习的，导出 PDF。

## 第一层：Markdown 负责「能被搜到、能被复制」

教程和排坑记录最怕两件事：命令复制下来跑不通，以及半年后自己搜不到。Markdown 正好解决这两点：

- 代码块原样保留，一键复制
- 纯文本，全文搜索友好
- 也能写公式：行内公式用一个美元符号包裹，独立公式用两个，本站会在构建时直接渲染成排版好的数学公式，打开页面不需要再加载任何脚本

> [!TIP]
> 写 Markdown 时，我会给每篇排坑记录固定成「现象 → 根因 → 解法」三段。固定结构的好处是：写的时候不用想格式，读的时候一眼能跳到解法。

## 第二层：LaTeX / Typst 负责「严肃推导」

当一段推导超过五六行、需要编号、需要对齐，或者要打印出来复习时，就该交给真正的排版工具了。

下面用最优化课里很经典的一段内容，演示公式在网页上的效果。考虑**凸二次规划**：

$$
\min_{x \in \mathbb{R}^n} \ \frac{1}{2} x^\top Q x + c^\top x \quad \text{s.t.} \quad Ax \le b
$$

其中 $Q \in \mathbb{S}^n_{+}$ 半正定，$A \in \mathbb{R}^{m \times n}$。引入乘子 $\lambda \in \mathbb{R}^m$，拉格朗日函数为

$$
\mathcal{L}(x, \lambda) = \frac{1}{2} x^\top Q x + c^\top x + \lambda^\top (Ax - b), \qquad \lambda \ge 0 .
$$

当 $Q \succ 0$ 时，对 $x$ 求极小可以得到 $x = -Q^{-1}(c + A^\top \lambda)$，代回去就是对偶函数

$$
g(\lambda) = -\frac{1}{2} (c + A^\top \lambda)^\top Q^{-1} (c + A^\top \lambda) - b^\top \lambda .
$$

如果问题满足 Slater 条件（存在严格可行点），强对偶成立 $p^\star = d^\star$，最优解 $(x^\star, \lambda^\star)$ 由 **KKT 条件**完全刻画：

$$
\begin{aligned}
\nabla_x \mathcal{L}(x^\star, \lambda^\star) = Qx^\star + c + A^\top \lambda^\star &= 0 && \text{（驻点条件）} \\
Ax^\star - b &\le 0 && \text{（原始可行）} \\
\lambda^\star &\ge 0 && \text{（对偶可行）} \\
\lambda_i^\star \, (a_i^\top x^\star - b_i) &= 0, \quad i = 1, \dots, m && \text{（互补松弛）}
\end{aligned}
$$

互补松弛那一行最值得停下来想一想：对每个约束，要么它是「紧」的（$a_i^\top x^\star = b_i$），要么它对应的乘子为零——**不起作用的约束，不会对最优解施加任何「力」。**

光看公式还不够直观，我习惯顺手写几行代码验证。下面是去掉不等式、只保留等式约束 $Ax = b$ 的简化版本，此时 KKT 条件退化成一个线性方程组：

```python
import numpy as np

# min 1/2 x^T Q x + c^T x   s.t.  x1 + x2 = 1
Q = np.array([[2.0, 0.5], [0.5, 1.0]])
c = np.array([-1.0, -1.0])
A = np.array([[1.0, 1.0]])
b = np.array([1.0])

n, m = Q.shape[0], A.shape[0]
# KKT 矩阵：[Q  A^T; A  0] [x; lambda] = [-c; b]
K = np.block([[Q, A.T], [A, np.zeros((m, m))]])
rhs = np.concatenate([-c, b])
sol = np.linalg.solve(K, rhs)
x, lam = sol[:n], sol[n:]

print("x* =", x.round(4), "  lambda* =", lam.round(4))
print("驻点残差:", np.linalg.norm(Q @ x + c + A.T @ lam))
```

同样的 KKT 条件，写成 LaTeX 讲义是这样的（中文文档用 `ctexart` 文档类）：

```latex
\documentclass{ctexart}
\usepackage{amsmath, amssymb}

\begin{document}
\section*{KKT 条件速查}
\begin{align*}
  \nabla_x \mathcal{L}(x^\star, \lambda^\star) &= 0, \\
  \lambda_i^\star \, g_i(x^\star) &= 0, \quad \lambda_i^\star \ge 0 .
\end{align*}
\end{document}
```

> [!NOTE]
> 日常短讲义我越来越多地用 Typst：语法比 LaTeX 简洁，预览几乎是实时的，导出 PDF 也很干净。需要投稿模板或者复杂宏包时，再回到 LaTeX。

## 第三层：Notability 负责「手的自由」

有些东西用键盘就是写不快：上课时在课件上圈画重点、草稿纸上反复试错的推导、随手画的几何示意图。这一层我完全交给 iPad 上的 Notability：

1. 课前把课件 PDF 导入，直接在上面批注
2. 推导先在手写里打草稿，确认思路正确后，再决定要不要誊进 LaTeX
3. 一个章节结束后导出 PDF，放进本站的 PDF 文件夹，网页里就能直接翻阅

> [!IMPORTANT]
> 手写 PDF 的缺点是**搜不到**。所以每份手写 PDF 上线时，我都会配一段简短的 Markdown 导读：这份讲义讲了什么、关键结论是哪几条。导读负责被搜索，PDF 负责被翻阅。

## 三层之间怎么流动

- 手写草稿 → 想清楚了 → 誊成 LaTeX / Typst 讲义
- 讲义里反复用到的结论 → 摘成一篇 Markdown 速查
- Markdown 笔记里需要严谨推导的部分 → 链接到对应的 PDF

工具本身没有高下之分，关键是让每一份内容待在**最省力、又最方便以后找回来**的地方。
