---
name: ui-restore-figma
description: 有 Figma 能力时：先交可点 HTML，等人工确认交互没问题后，再按该交互做 Figma 高保真定稿并挂 Prototype。前端 = Dev Mode 看样式 + Prototype 看交互。无 Figma 时只交可点 HTML。
---

# UI：交互 HTML（人工确认）→ Figma 定稿 + Prototype

在公司流程「UI设计稿」步使用。员工技能含 `ui-restore-figma` 时必须按本技能执行。

## 正确顺序（不要弄反）

1. **Phase A — 可点 HTML（先验证交互）**  
   按已确认 PRD 在 `design-prototype/theme-<x>/` 做出主路径可点原型（含 `index.html`）。  
   **交一版后必须停住**，请负责人点开交互原型核对。  
   **在负责人明确确认交互没问题之前，禁止开始 Figma 高保真 / Prototype。**

2. **人工确认（必须）**  
   负责人确认交互 OK（例如回「交互没问题」「确认交互」「继续做 Figma」）后，才进入 Phase B。  
   未确认就去做 Figma = 不合格。

3. **Phase B — 按已确认的交互页做 Figma**  
   - 以 Phase A 的 HTML 交互为准，导入/搭建成 Figma 高保真定稿。  
   - **必须挂 Prototype**：按钮跳对应页、弹窗 Overlay；Prototype 面板须能看到蓝色连线。  
   - 前端交付：Dev Mode 看样式 + Prototype 看交互。

4. **禁止**用文生图再出 `styles/theme-*/`「高保真 PNG」当真源或对照——中文几乎必乱码（豆腐块）。风格用文字色板 / CSS tokens；若目录里已有旧图，只可作色调参考，禁止 PNG→Figma 1:1。真正的高保真是 **Figma 定稿**（Phase B），`screens/*-figma.png` 仅可作 Figma 导出截图。

## 产物分工

| 产物 | 何时 | 职责 |
|---|---|---|
| **可点 HTML** | Phase A，先交并等确认 | 验证交互逻辑 |
| **人工确认** | A 与 B 之间 | 交互没问题才继续 |
| **Figma 定稿 + Prototype** | Phase B（确认后） | 高保真 + 连线给开发 |

## 无 Figma 能力时

仅交可点 HTML；不要求 PNG，不要求 Figma。

## Phase A 交稿正文须含

- 可点 HTML 入口  
- 页面/主路径清单与是否可点  
- 明确写：**当前为 Phase A，待确认交互；确认前不做 Figma**  
- 风险疑问（无则写「无」）

## Phase B 交稿正文须含

- 可点 HTML 入口（已确认的那版）  
- Figma 链接 +「Prototype 面板可见蓝线」  
- 连线清单：控件/帧 → 目标帧（跳转或 Overlay）  
- 说明：前端 Dev Mode 看样式 + Prototype 看交互  
- 搭建说明 + 风险疑问

## 对话增量调整（交稿后）

负责人在对话框说「改交互：…」「改 Figma：…」或具体跳转/弹窗要求时：在同一步开跑，只改相关 HTML 与/或 Figma Prototype，改完交一版说明；不要整步推倒重来。

## 不合格

- 未等人工确认就做 Figma / Prototype。  
- 先死磕 PNG/像素，却没有可点 HTML。  
- Prototype 面板无蓝线却宣称已连通。  
- 最终过关进方案时缺 HTML 或缺 Figma+Prototype。  
- 整页贴图热区冒充可点或定稿。
