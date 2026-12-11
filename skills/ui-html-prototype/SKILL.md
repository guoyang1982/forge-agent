---
name: ui-html-prototype
description: 无 Figma 能力时，按 PRD 出可点 HTML 交互原型（标准档）。不建 Figma，不要求另出高保真 PNG。
---

# UI HTML 交互原型（标准档）

在公司流程「UI设计稿」步使用。员工不含 `ui-restore-figma` 时按本技能交付。

## 何时使用

- 员工技能包含 `ui-html-prototype`，且不含 `ui-restore-figma`。
- 目标是可评审、可点的 HTML；**不要求** Figma，**不要求**高保真 PNG。

## 流程

1. 确认已选风格（A–E）与 PRD 页面/状态清单。
2. 在 `design-prototype/theme-<x>/` 用真实 HTML/CSS 做可点原型（`index.html` + 主路径）。
3. 若有 `styles/theme-<x>/` 参考图，仅作风格参考；缺图也须按 PRD 把交互做全。
4. **禁止**整页 PNG 热区冒充可点。

## 交付

最终 Markdown 须含约定章节（如「页面清单」「界面截图」），并用表：

`PRD 页面 → 原型 HTML → 交互是否可点（跳转/弹窗）`

## 不合格

- 只换 tokens / 色板。
- 用截图或热区冒充交互原型。
- 主路径、关键态、字段、按钮因缺图省略。
- 声称已做 Figma 定稿（本技能不做 Figma；有 Figma 能力应走 `ui-restore-figma`）。
