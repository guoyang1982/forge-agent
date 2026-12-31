<p align="center">
  <img src="apps/desktop/src/renderer/assets/forge-icon.png" width="96" alt="Forge Agent logo" />
</p>

# Forge Agent

[![CI](https://github.com/guoyang1982/forge-agent/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/guoyang1982/forge-agent/actions/workflows/ci.yml) · [官网](https://guoyang1982.github.io/forge-agent/) · [Beta](https://github.com/guoyang1982/forge-agent/releases) · [Contributing](CONTRIBUTING.md)

[English](README.md) · **简体中文** · [Apache 2.0](LICENSE)

**在自己的电脑上，组建一家 AI 公司。**

用 **Forge Company** 招募数字员工、分配任务，在看板上跟进进度、验收成果。你也可以直接打开 **Forge 工作台**，用 Forge Agent、Codex、Claude Code 或 Cursor Agent 修改代码、运行测试、检查变更。

[桌面端下载](#桌面端下载) · [快速开始](#快速开始) · [数字公司](#数字公司) · [编程工作台](#编程工作台) · [手机与微信](#移动端与消息渠道) · [功能一览](#功能一览)

<p align="center">
  <a href="https://guoyang1982.github.io/forge-agent/#demo"><img src="docs/assets/meeting-replay.gif" alt="从 CSV 导出需求评审到生成暂停的工作项" width="920" /></a>
</p>

32 秒测试会议回放，使用真实模型回复和示例身份 · [MP4](docs/assets/meeting-replay.mp4) · [Company tour](docs/assets/company-tour.mp4)

## 快速开始

**不用 API Key 也能体验公司。** 从「窗口 → 公司」（Mac 按 ⌘2）进入首次设置，点击「免配置体验」，展开示例会议的决议与分工。示例仅供本地查看，不会写入公司数据。返回后选择团队模板，即可创建自己的公司。

1. [下载桌面端](#桌面端下载)，打开一个本地测试项目。
2. 在「设置 → 模型配置」填入服务商的 API Key，选择模型。
3. 在工作台输入「找出这个项目的入口和测试命令，列出依据，先别改文件」。
4. 想让团队接手？打开「窗口 → 公司」，创建工作项，指定负责人和验收条件。

[完整安装与配置指南](docs/getting-started.md) · [从源码运行](#从源码快速开始)

## 数字公司

**第一次使用**可选软件开发、自媒体、市场营销、研究咨询或个人助理。每种模板会创建对应团队、示例项目和一场 6 轮会议。也可选择完整团队或空公司。

从「总览 → 开始体验」进入会议，点击「下一位发言」或「自动接话」开始调用模型，可能产生费用。在「办公室」按部门查看员工，点击工位打开会议、任务或员工资料。

**例如，给现有应用加一个「导出 CSV」功能。** 你可以在公司里建一个工作项，按研发交付流程安排团队协作。

| 阶段 | 团队分工 | 你可以检查什么 |
|---|---|---|
| 明确需求 | 产品经理列出要导出的字段和筛选规则 | 导出当前页，还是全部筛选结果？ |
| 开发与验证 | 研发实现导出，测试人员检查空数据、中文和特殊字符 | 代码变更、测试结果和示例文件 |
| 验收 | 负责人汇总交付物 | 通过审批，或写明问题打回修改 |

### 人才中心：把 Agent 变成可组建的 AI 团队

内置 **248 个中文职业人才模板，覆盖 17 个专业领域**。从人才市场租用产品、研发、设计、营销、安全等专家，绑定 Skills / 工具 / 权限，再 `@` 派活。

```text
人才市场 → 租用专家 → 绑定 Skills / 工具 → @人才派活 → 团队负责人汇总交付
```

- **单人接管**：`@Nova! 重构登录模块`
- **多人协作**：`@方夏 定义需求 @Lumi 出方案 @老周 审查风险`，按波次调度
- **安全并行**：后台人才默认只读，负责人统一写盘，避免多人同时改代码冲突

[了解人才中心与多人派活 →](docs/talent-center.md)

### AI 会议

选择需求评审、头脑风暴、工作例会、技术评审、决策会议或自由讨论模板，自动带入议程。也可以自定义主题。

会议纪要分别列出已确认决策、共识、未决问题和行动项。选择所属项目，指定一名参会员工作为负责人，点击「转为工作项」即可创建草稿，打开已暂停的草稿，核对后点「继续」开始执行。

邀请至少两名数字员工参加**正式会议**（默认 30 轮）或**自由讨论**（默认 20 轮）。例如，评审 CSV 导出需求时，可以请产品经理说明范围、研发评估实现方案、测试人员补充边界情况。

员工可以主动接话、插话或略过。达到设定轮数后，会议自动暂停。你可以选择「延长会议」（最多 200 轮），或「结束会议并生成纪要」。

<details>
<summary>展开查看组织管理和定时汇报</summary>

### 经营与交付

- **组织**：部门、岗位、招聘 / 绑定人才包、权限与自治等级
- **员工人设**：性别（可不指定）、性格、说话风格、做事习惯、背景与口头禅；会议、讨论区和定时汇报里按各自的个性说话
- **项目与工作项**：想法 / 需求登记 → 规格与计划确认 → 派活执行 → 审批通过或打回
- **流程**：研发交付、内容生产等模板；步骤可交给员工或部门，支持并行拆分子任务
- **看板 / 总览**：待办、进行中、员工交付表现（成功率、返工率、成本）
- **讨论区**：`@员工` 提问（只答不改代码）；`/note` 留言进入后续执行上下文
- **发布账号**：公司级连接器（如小红书 / 今日头条），与工作台登录态共用

### 员工定时汇报（循环任务）

在「组织」里点开某位员工 →「定期来做」，让数字员工像真实同事一样定时干活、定时交结果：

- **周期**：每小时 / 每天 09:00 / 每周一 09:00（Asia/Shanghai），到点自动执行，**无需再确认**
- **每一轮都留档**：结果写回同一个工作项，产出物按版本保存（第 1 版、第 2 版…），可逐版对照
- **随时看进度**：工作详情顶部显示「循环中」，左侧是上一轮产出，右侧「记录与讨论」按时间列出每轮结论；可 `@员工` 追问，或 `/note` 留言影响下一轮
- **失败可追溯**：某一轮没跑完（如 Daemon 重启）会在记录里写明原因，并给出「重试 / 退回重写 / 改口径」选项，不会悄悄丢失
- **权限不放宽**：循环任务只能在该员工有权限的项目目录里执行，沿用公司的权限与自治等级

典型用法：每天早上汇总热门 AI 应用动态、每小时巡检接口是否正常、每周一出上周数据小结。

</details>

## 编程工作台

只有一个任务时，可以直接在工作台打开本地项目，选择 Agent 开始对话，无需先组建公司。

<p align="center">
  <img src="docs/assets/workbench-tour.gif" alt="Forge 工作台演示：Agent 实时执行与功能导览" width="860" />
</p>

<p align="center">
  <sub>Agent 执行过程已加速 · 高清视频：<a href="docs/assets/workbench-tour.mp4">workbench-tour.mp4</a></sub>
</p>

- **切换 Agent**：在同一项目里使用 Forge、Codex、Claude Code 或 Cursor Agent，统一查看会话、变更和权限。
- **检查执行过程**：查看任务计划、工具调用、终端输出和文件 Diff，发现偏差可以取消任务。
- **按轮次回滚**：通过 Git 检查点只恢复文件，或连同对话一起撤回。
- **管理权限**：工作区与会话数据库保存在本机，模型请求发往配置的服务。文件、命令、网络和软件操作可分别设为允许、确认或拒绝。
- **扩展和自动化**：管理 Skills、插件、MCP 和 Hooks，用自然语言或 Cron 安排定时任务。

[桌面端使用指南 →](docs/desktop-guide.md)

### Forge Agent：从理解项目到验证交付

```text
项目规则 / Git / 相关代码 → 可见计划 → 工具执行 → 测试验证 → 反思纠错 → 交付与回滚
```

- **真正理解当前项目**：组合 `AGENTS.md`、Git 状态与 Diff、`@文件`、代码搜索、Skills、Hooks 与长期记忆。
- **真正执行开发任务**：文件读写、精准 Patch、命令、网络、软件、MCP；编码任务首轮只说不做时会要求用工具。
- **复杂任务有编排**：用户可见计划；只读与子代理可并行，写操作由主代理统一落盘。
- **交付前自检**：独立 `plan` / `run` / `review`；可选审校模型按证据返工。
- **全过程在控制内**：流式展示思考与工具轨迹；可确认、可取消、可回滚。

```bash
forge plan "为项目增加登录功能" --cwd /path/to/project
forge run "按计划实现并运行测试" --cwd /path/to/project
forge review --cwd /path/to/project
```

[查看 Forge Agent 的执行能力与安全边界 →](docs/agent-capabilities.md)

## 移动端与消息渠道

<p align="center">
  <img src="docs/assets/mobile-tour.gif" alt="Forge 手机端演示：扫码配对、工作台、派活、验收结果与文件浏览" width="860" />
</p>

<p align="center">
  <sub>扫码配对（端到端加密）→ 手机工作台 → 派活给 Agent → 验收结果 → 浏览工作空间文件 · 高清视频：<a href="docs/assets/mobile-tour.mp4">mobile-tour.mp4</a></sub>
</p>

```text
外部消息渠道 → Channel Gateway → 本机 Forge Agent → 项目执行 → 原渠道接收结果
```

- 代码与会话仍在本机；电脑需保持 Daemon / Gateway 在线
- 当前已接入微信 iLink；Gateway 可扩展飞书、钉钉等
- Android 可通过 EAS / 本地 APK / Relay 安装；详见下方下载与 [移动端指南](docs/mobile-access.md)

## 功能一览

| 能力 | 说明 |
|------|------|
| **Forge Agent（自研）** | 读项目、计划、改代码、跑测试、审校；支持 `plan` / `run` / `review` 与子代理并行。 |
| **多 Runtime** | 同一会话界面切换 Forge、Codex、Claude Code、Cursor Agent。 |
| **检查点与回滚** | 每轮任务前保存 Git 检查点，可只恢复文件或连同对话一并撤回。 |
| **人才中心 / 团队** | 248 个中文职业模板；`@mention` 单人或多人派活，负责人汇总交付。 |
| **Forge Company** | 数字公司：组织、项目、工作项、流程交接、看板、审批、讨论区、发布账号。 |
| **员工定时汇报** | 让数字员工按小时 / 每天 / 每周自动执行并交结果，每轮产出按版本留档。 |
| **会议** | 支持正式会议和自由讨论，可自动接话、插话、延长会议和生成纪要。 |
| **媒体生成** | `media.generate` 对接视频模型（如 HappyWan / Seedance），产物可回到工作项预览。 |
| **Skills / 插件 / MCP** | 可复用方法、能力包与外部工具（数据库、浏览器、发布连接器等）。 |
| **Hooks** | 在会话、Prompt、工具调用等生命周期注入规则或拦截危险操作。 |
| **自动化** | 自然语言或 Cron 定时跑 Agent，独立会话、运行记录与通知。 |
| **渠道与移动端** | Channel Gateway（微信 iLink 等）+ Android 手机端，经本机 Daemon 执行。 |
| **CLI** | `forge` / `forge-daemon`：初始化、模型配置、单次任务与守护进程。 |

## 媒体与视频能力

- Daemon 方法 `media.generate`：按模型 Profile 调用视频 / 媒体提供方（HappyWan、Seedance 等）
- 公司工作项可预览视频 / 图片产物；桌面端模型档可区分对话模型与视频模型
- 配套 Skill：`skills/video-production`；人才模板含营销视频制作等角色

## 桌面端下载

> 项目仍处于早期开发阶段。请选择最新测试版。macOS 使用临时签名，未经 Apple 公证。Windows 未签名，建议先在测试项目中使用。

优先查看 [GitHub Releases](https://github.com/guoyang1982/forge-agent/releases)。自动发布的版本附带 SHA256SUMS 校验文件。Android APK 使用调试签名，仅供内部测试，只随预发布版提供。

**没有合适的版本时**，登录 GitHub，打开下方链接，选择最近一次成功的主分支构建，在页面底部的 **Artifacts** 下载并解压对应文件。

| 平台 | 安装包 | 下载 |
|------|--------|------|
| macOS（Apple Silicon） | `.dmg` | [forge-desktop-macos-latest](https://github.com/guoyang1982/forge-agent/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush+status%3Asuccess) |
| Windows（x64） | `.exe` | [forge-desktop-windows-latest](https://github.com/guoyang1982/forge-agent/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush+status%3Asuccess) |

安装与系统提示见 [桌面端指南](docs/desktop-guide.md)。

## 手机端下载（Android）

### 方式 A：Expo EAS 云构建 + 扫码安装（推荐）

```bash
cd apps/mobile
pnpm install
pnpm exec eas login
pnpm exec eas init
pnpm publish:mobile:expo
```

构建完成后在 expo.dev 页面扫码安装。

### 其他方式

| 方式 | 命令 / 说明 |
|------|-------------|
| 微信传文件 | `pnpm share:mobile:android` |
| Relay HTTPS | `RELAY_HOST=root@ECS公网IP pnpm publish:mobile:apk-relay` |
| Mac 热点扫码 | `pnpm serve:mobile:android` |
| 仅本地打包 | `pnpm pack:mobile:android` |
| CI Artifact | [Actions](https://github.com/guoyang1982/forge-agent/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush+status%3Asuccess) → `forge-mobile-android` |

手机经公网 Relay 与 Desktop 配对，见 [Relay 部署说明](services/forge-relay/deploy/DEPLOY-aliyun.md)。暂不提供 iOS 侧载包。

## 从源码快速开始

需要 Node.js 22+、pnpm 9+ 和 Git。

```bash
git clone https://github.com/guoyang1982/forge-agent.git
cd forge-agent
pnpm install
pnpm build
pnpm link:global

forge init
forge model use openai gpt-4o-mini
# 运行前请在当前终端配置 OPENAI_API_KEY
forge daemon start
forge
```

```bash
forge run "解释这个项目并找出最值得先修的问题" --cwd /path/to/project
```

完整说明见 [快速开始](docs/getting-started.md)。开发常用：

```bash
pnpm build && pnpm test && pnpm smoke
pnpm dev:desktop          # 工作台（会拉起 Daemon / Company）
# 公司窗口：Forge 菜单「窗口」→「公司」，或 ⌘2
```

## 文档

| 文档 | 内容 |
|------|------|
| [快速开始](docs/getting-started.md) | 安装、模型、首次任务 |
| [桌面端指南](docs/desktop-guide.md) | 下载、Runtime、变更与回滚 |
| [Company 指南](docs/company-guide.md) | 流程、讨论、员工与看板 |
| [人才中心](docs/talent-center.md) | 租用专家与多人派活 |
| [移动端与渠道](docs/mobile-access.md) | Gateway、微信、配对 |
| [操作手册](docs/user-guide.md) | CLI、Skills、插件、MCP |
| [配置参考](docs/configuration.md) | 模型 Profile、权限、环境变量 |
| [自动化](docs/automations-guide.md) | 定时任务与排障 |
| [Hooks](docs/hooks-guide.md) | 生命周期与拦截 |
| [Agent 能力](docs/agent-capabilities.md) | 子代理、并行、安全边界 |
| [路线图](docs/roadmap.md) | 产品与工程方向 |
| [构建打包](docs/构建打包运行手册.md) | 开发、测试、打包 |
| [Core v2 运维](docs/core-v2-operations.md) | 备份、恢复与门禁 |

## 参与开发

查看[路线图](docs/roadmap.md)，或在 [Issues](https://github.com/guoyang1982/forge-agent/issues) 分享你尝试的任务、预期结果和实际表现。提交日志前请移除密钥和私有项目内容。报告安全问题请参考[安全政策](SECURITY.md)。

```bash
pnpm build
pnpm test
pnpm smoke
pnpm dev:desktop
```

pnpm workspace：`apps/desktop`、`apps/company-desktop`、`apps/cli`、`apps/daemon`、`apps/channel-gateway`、`apps/mobile`；共享能力在 `packages/`。
