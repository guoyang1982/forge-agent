<p align="center">
  <img src="apps/desktop/src/renderer/assets/forge-icon.png" width="96" alt="Forge Agent logo" />
</p>

# Forge Agent

本地优先的 AI 工作台：用自研 **Forge Agent** 写代码、验证与回滚；用 **Forge Company** 组建数字员工团队推进需求；同一套 Daemon 还能接微信等消息渠道、手机端与定时自动化。

[桌面端下载](#桌面端下载) · [功能一览](#功能一览) · [数字公司](#forge-company数字公司) · [移动端与消息渠道](docs/mobile-access.md) · [5 分钟快速开始](docs/getting-started.md)

> 项目仍处于早期开发阶段。桌面安装包暂未签名，建议先在测试项目中使用。

### 演示

**Forge 工作台**：一句话派活给 Forge Agent，实时查看计划、工具调用和文件写入，然后依次浏览人才中心、连接器、Skills、多 Runtime、Hooks、自动化和渠道。

<p align="center">
  <img src="docs/assets/workbench-tour.gif" alt="Forge 工作台演示：Agent 实时执行与功能导览" width="860" />
</p>

<p align="center">
  <sub>Agent 执行过程已加速 · 高清视频：<a href="docs/assets/workbench-tour.mp4">workbench-tour.mp4</a> · 另见 <a href="#forge-company数字公司">公司演示</a> 和 <a href="#移动端与消息渠道">手机端演示</a></sub>
</p>

## 为什么用 Forge

- **一个界面，多种 Agent**：Forge / Codex / Claude Code / Cursor Agent 可在同一项目里切换，会话、变更与权限统一管理。
- **过程可见，也可撤回**：实时看工具调用、文件 Diff 与终端输出；按轮次建 Git 检查点，需要时回滚代码或对话。
- **本地优先的安全边界**：工作区与会话数据库在本机；模型请求只发往你配置的服务；文件 / 命令 / 网络 / 软件操作可设为允许、确认或拒绝。
- **从单人 Agent 到数字公司**：人才中心租用专家，Company 里按部门、流程、看板推进；会议室 / 茶水间聚会可轮流对答并出纪要。
- **可持续扩展**：Skills、插件、MCP、Hooks、自动化与消息渠道统一管理，并可分发到不同 Runtime。

## 功能一览

| 能力 | 说明 |
|------|------|
| **Forge Agent（自研）** | 读项目、计划、改代码、跑测试、审校；支持 `plan` / `run` / `review` 与子代理并行。 |
| **多 Runtime** | 同一会话界面切换 Forge、Codex、Claude Code、Cursor Agent。 |
| **检查点与回滚** | 每轮任务前保存 Git 检查点，可只恢复文件或连同对话一并撤回。 |
| **人才中心 / 团队** | 248 个中文职业模板；`@mention` 单人或多人派活，负责人汇总交付。 |
| **Forge Company** | 数字公司：组织、项目、工作项、流程交接、看板、审批、讨论区、发布账号。 |
| **员工定时汇报** | 让数字员工按小时 / 每天 / 每周自动执行并交结果，每轮产出按版本留档。 |
| **聚会** | 会议室 / 茶水间共用会场记录；自动接话、插话、叫停并出纪要。 |
| **媒体生成** | `media.generate` 对接视频模型（如 HappyWan / Seedance），产物可回到工作项预览。 |
| **Skills / 插件 / MCP** | 可复用方法、能力包与外部工具（数据库、浏览器、发布连接器等）。 |
| **Hooks** | 在会话、Prompt、工具调用等生命周期注入规则或拦截危险操作。 |
| **自动化** | 自然语言或 Cron 定时跑 Agent，独立会话、运行记录与通知。 |
| **渠道与移动端** | Channel Gateway（微信 iLink 等）+ Android 手机端，经本机 Daemon 执行。 |
| **CLI** | `forge` / `forge-daemon`：初始化、模型配置、单次任务与守护进程。 |

## Forge Agent：从理解项目到验证交付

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

## 人才中心：把 Agent 变成可组建的 AI 团队

内置 **248 个中文职业人才模板，覆盖 17 个专业领域**。从人才市场租用产品、研发、设计、营销、安全等专家，绑定 Skills / 工具 / 权限，再 `@` 派活。

```text
人才市场 → 租用专家 → 绑定 Skills / 工具 → @人才派活 → 团队负责人汇总交付
```

- **单人接管**：`@Nova! 重构登录模块`
- **多人协作**：`@方夏 定义需求 @Lumi 出方案 @老周 审查风险`，按波次调度
- **安全并行**：后台人才默认只读，负责人统一写盘，避免多人同时改代码冲突

[了解人才中心与多人派活 →](docs/talent-center.md)

## Forge Company：数字公司

从 Forge 桌面端菜单「窗口」→「公司」（⌘2）打开。单独 `pnpm start:company` 未连 Daemon 时读不到数据。

<p align="center">
  <img src="docs/assets/company-tour.gif" alt="Forge Company 演示：总览、工作、看板、项目、聚会、组织与流程设置" width="860" />
</p>

<p align="center">
  <sub>依次演示总览、工作详情、看板、项目、聚会与纪要、组织、流程设置 · 高清视频：<a href="docs/assets/company-tour.mp4">company-tour.mp4</a></sub>
</p>

### 经营与交付

- **组织**：部门、岗位、招聘 / 绑定人才包、权限与自治等级
- **员工人设**：性别（可不指定）、性格、说话风格、做事习惯、背景与口头禅；聚会、讨论区和定时汇报里按各自的个性说话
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

### 聚会（会议室 / 茶水间）

把任意多名（至少 2 名）数字员工拉进同一会场，共用一份记录轮流发言：

| 场所 | 适合 |
|------|------|
| **会议室** | 对事、要结论；指定主题时语气更正式（如需求评审） |
| **茶水间** | 轻松闲聊；开放主题时更口语 |

- 自动接话、插话、暂停 / 继续
- 按 `@`、相关性与公平性挑选下一位，避免两人乒乓
- 像真人开会：说到某位同事专业范围的重点时，TA 可能**插一句**（一句话、不占轮数）；轮到谁但没什么好补充，可以只点点头，也不占轮数
- 轮数开场时自己定（会议室默认 30、茶水间默认 20，最多 200；每人说一句算一轮）
- 轮次上限到后暂停，**不会突然出纪要**；可「再加 10 轮」接着聊，或「叫停并出纪要」
- 纪要以弹层展示，不挡主界面

[Company 使用指南 →](docs/company-guide.md)

## 媒体与视频能力

- Daemon 方法 `media.generate`：按模型 Profile 调用视频 / 媒体提供方（HappyWan、Seedance 等）
- 公司工作项可预览视频 / 图片产物；桌面端模型档可区分对话模型与视频模型
- 配套 Skill：`skills/video-production`；人才模板含营销视频制作等角色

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

## 桌面端下载

CI 会为每次通过测试的提交生成安装包：

| 平台 | 安装包 | 下载 |
|------|--------|------|
| macOS（Apple Silicon） | `.dmg` | [下载最新构建](https://github.com/guoyang1982/forge-agent/actions/workflows/ci.yml) |
| Windows（x64） | `.exe` | [下载最新构建](https://github.com/guoyang1982/forge-agent/actions/workflows/ci.yml) |

打开最新成功的 **CI** 运行，在 **Artifacts** 下载 `forge-desktop-macos-latest` 或 `forge-desktop-windows-latest`。安装与系统提示见 [桌面端指南](docs/desktop-guide.md)。正式版见 [GitHub Releases](https://github.com/guoyang1982/forge-agent/releases)。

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
| CI Artifact | [Actions](https://github.com/guoyang1982/forge-agent/actions/workflows/ci.yml) → `forge-mobile-android` |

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
forge config set model.apiKey <YOUR_API_KEY>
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

## 开发

```bash
pnpm build
pnpm test
pnpm smoke
pnpm dev:desktop
```

pnpm workspace：`apps/desktop`、`apps/company-desktop`、`apps/cli`、`apps/daemon`、`apps/channel-gateway`、`apps/mobile`；共享能力在 `packages/`。
