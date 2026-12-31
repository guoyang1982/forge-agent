<p align="center">
  <img src="apps/desktop/src/renderer/assets/forge-icon.png" width="96" alt="Forge Agent logo" />
</p>

# Forge Agent

[![CI](https://github.com/guoyang1982/forge-agent/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/guoyang1982/forge-agent/actions/workflows/ci.yml) · [Website](https://guoyang1982.github.io/forge-agent/) · [Beta](https://github.com/guoyang1982/forge-agent/releases) · [Contributing](CONTRIBUTING.md)

**English** · [简体中文](README.zh-CN.md) · [Apache 2.0](LICENSE)

**Run your own AI company on your computer.**

Build a team in **Forge Company**, assign work to specialists, and review what they deliver. For a single coding task, open **Forge Workbench** and work directly with Forge Agent, Codex, Claude Code, or Cursor Agent.

[Download](#download) · [Quick start](#quick-start) · [Forge Company](#forge-company) · [Coding workbench](#coding-workbench) · [Android and WeChat](#android-and-wechat) · [Features](#features)

<p align="center">
  <a href="https://guoyang1982.github.io/forge-agent/#demo"><img src="docs/assets/meeting-replay.gif" alt="From a CSV export review to a paused work item" width="920" /></a>
</p>

32-second replay of a test meeting with model-generated responses and sample identities · [MP4](docs/assets/meeting-replay.mp4) · [Company tour](docs/assets/company-tour.mp4)

## Quick start

**Try Company without an API key.** Open Window → Company (⌘2 on Mac). On the setup screen, choose **免配置体验** and expand the sample decision to see who owns each follow-up. This read-only example runs locally and creates no records. To try a real meeting, return to setup and choose a starter team.

1. [Download the desktop app](#download) and open a local test project.
2. Go to **Settings → Model configuration** (设置 → 模型配置). Enter your provider’s API key and select a model.
3. In the workbench, try “Find the entry point and test command. Show me which files support your answer. Leave the files unchanged.”
4. To delegate a larger task, open **Window → Company** (窗口 → 公司, ⌘2 on macOS). Create a work item, assign an owner, and describe what you’ll accept.

Your workspace and session database stay on your computer. Model requests go to your configured provider. The role templates and linked guides are in Chinese.

## Forge Company

**Try your first meeting.** Choose Software (软件开发), Media, Marketing, Research, or Personal Assistant when creating a company. Each starter creates a team, a project and a six-turn meeting. Choose the full team or an empty company to skip the example.

From Overview (总览), open the meeting and click 下一位发言 for one turn or 自动接话 for a discussion. Model calls may incur charges. The Office (办公室) shows employees by department. Click a desk to inspect a meeting, task, or employee profile.

Suppose you want to **add CSV export to an existing app**. Create one work item and use the software delivery workflow to split the job across roles.

| Stage | Who does what | What you review |
|---|---|---|
| Scope | A product manager defines the fields and filter rules. | Should the export include the current page or all matching rows? |
| Implementation | A developer builds the export. A tester checks empty rows, Chinese text, and embedded commas. | Inspect the diff, test results, and sample file. |
| Acceptance | The team lead collects the deliverables. | Approve the work or send it back with specific feedback. |

### Build a team

Choose from **248 Chinese-language role templates across 17 fields**. Give each specialist a name, skills, tools, and permissions. Mention one specialist or assign several parts of a task in the same message.

```text
@Nova! Refactor the login module.
@Alex Define the requirements. @Sam Propose a design. @Lee Review the risks.
```

Use the names you configured. Background specialists work read-only by default. The lead applies changes to avoid conflicting edits.

[Team setup guide](docs/talent-center.md)

### AI meetings

Choose a requirements review, brainstorming session, team check-in, technical review, decision meeting, or free discussion. Each template adds an agenda to your topic. You can also start with a custom agenda.

Minutes separate decisions from open questions and proposed actions. Select a project, choose a participant, and click **转为工作项** to create a draft for an action. Open the paused draft and review it before clicking 继续 to start work. The minutes link back to the draft.

Invite at least two employees to a **formal meeting** (30 turns by default) or a **free discussion** (20 turns). For the CSV export example, have the product manager define the scope, a developer weigh implementation options, and a tester flag edge cases.

Participants can interject or pass without using a turn. At the turn limit, the meeting pauses. Extend it up to 200 turns or end it to generate meeting minutes.

<details>
<summary>Departments and recurring assignments</summary>

### Organize work

- **Departments and roles** — Set responsibilities, autonomy, permissions, and communication styles for each employee.
- **Workflows** — Start from software delivery or content production templates. Assign steps to people or departments and split independent tasks for parallel work.
- **Board** — Track pending and active work, completion rates, rework, and cost.
- **Discussion** — Mention an employee to ask a question without changing code. Use `/note` to leave instructions for the next run.
- **Publishing** — Company connectors can share desktop sign-in sessions for services such as Xiaohongshu and Toutiao.

### Schedule recurring reports

Open an employee under Organization (组织) and choose 定期来做. Schedule hourly, daily, or weekly work in the Asia/Shanghai time zone. Scheduled runs start automatically under the employee’s existing project permissions.

For example, assign a weekly project summary. Each run saves a version on the same work item. Compare reports, ask follow-up questions, retry failed runs, or revise the instructions.

[Company guide](docs/company-guide.md)

</details>

## Coding workbench

Open a local repository, choose an agent, and start working without setting up a company.

<p align="center">
  <img src="docs/assets/workbench-tour.gif" alt="Workbench showing an agent plan, tool calls, file edits, and runtime settings" width="860" />
</p>

<p align="center">
  <sub>Agent execution sped up · <a href="docs/assets/workbench-tour.mp4">Watch in HD</a></sub>
</p>

- **Switch agents** — Use Forge Agent, Codex, Claude Code, or Cursor Agent in the same project.
- **Follow the work** — Inspect the plan, tool calls, terminal output, and file diffs. Cancel a task if it goes off course.
- **Undo a turn** — Restore files from a Git checkpoint, optionally rolling back the conversation too.
- **Control access** — Allow, ask, or deny access to files, commands, network requests, and applications.
- **Automate tasks** — Manage skills, plugins, MCP servers, and hooks. Schedule runs with natural language or cron.

[Desktop guide](docs/desktop-guide.md)

### Built-in coding agent

Forge Agent uses project instructions from `AGENTS.md`, Git changes, file mentions, and code search to plan edits. It can delegate read-only investigations, apply patches, run tests, and review the result. After [setting up the CLI](#build-from-source), try these commands from a test repository.

```bash
forge plan "Add CSV export for filtered rows" --cwd .
forge run "Implement CSV export for filtered rows and run the tests" --cwd .
forge review --cwd .
```

[Agent capabilities and permission boundaries](docs/agent-capabilities.md)

## Android and WeChat

<p align="center">
  <img src="docs/assets/mobile-tour.gif" alt="Pairing an Android phone, assigning a task, and reviewing files" width="860" />
</p>

<p align="center">
  <sub>Pair by QR code, send work, and inspect results · <a href="docs/assets/mobile-tour.mp4">Watch in HD</a></sub>
</p>

- **Android** — Pair your phone with the desktop, send tasks, and browse files and results.
- **WeChat** — Send a message through the iLink integration. The Channel Gateway routes it to the local agent and returns the result to the same channel.

Keep your computer and Forge daemon online. WeChat also needs the Channel Gateway. See the [mobile setup guide](docs/mobile-access.md) and [relay deployment guide](services/forge-relay/deploy/DEPLOY-aliyun.md).

## Features

| Capability | What it does |
|---|---|
| Team workflows | Assign roles, hand off tasks, review deliverables, and track approvals. |
| Recurring work | Keep a versioned history of each employee’s reports. |
| Coding tools | Plan, edit, test, review, and restore Git checkpoints. |
| Video generation | Use `media.generate` with a configured provider such as HappyWan or Seedance and preview output on a work item. |
| Extensions | Connect databases, browsers, and publishing tools through skills, plugins, and MCP. |
| Hooks | Apply rules at session, prompt, and tool boundaries. |
| Automation | Run scheduled tasks in separate sessions with logs and notifications. |
| CLI and daemon | Configure models, run individual tasks, and manage the local service. |

## Download

> Early development. Choose the newest beta for your platform. macOS is ad hoc signed, without Apple notarization. Windows is unsigned. Start with a test project.

Check [GitHub Releases](https://github.com/guoyang1982/forge-agent/releases) first. Each automated release includes SHA256SUMS. Android APKs use debug signing for internal testing and are included only in prereleases.

**CI fallback** — Sign in to GitHub, open the [successful CI runs on main](https://github.com/guoyang1982/forge-agent/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush+status%3Asuccess), and select the latest run. Scroll to **Artifacts**, download the matching archive, and unzip it.

| Platform | Artifact | Installer |
|---|---|---|
| macOS (Apple Silicon) | `forge-desktop-macos-latest` | `.dmg` |
| Windows (x64) | `forge-desktop-windows-latest` | `.exe` |
| Android | `forge-mobile-android` | `.apk` |

For Android build and distribution options, see the [mobile guide](docs/mobile-access.md). An iOS sideload package is currently unavailable.

## Build from source

Install Node.js 22+, pnpm 9+, and Git.

```bash
git clone https://github.com/guoyang1982/forge-agent.git
cd forge-agent
pnpm install
pnpm build
pnpm dev:desktop
```

For the CLI, set `OPENAI_API_KEY` in your terminal environment before running this OpenAI example from the repository root.

```bash
pnpm link:global
forge init
forge model use openai gpt-4o-mini
forge daemon start
forge run "Explain the structure of this project" --cwd .
```

## Documentation

These guides are in Chinese.

- [Getting started](docs/getting-started.md) · [User manual](docs/user-guide.md) · [Configuration](docs/configuration.md)
- [Desktop](docs/desktop-guide.md) · [Company](docs/company-guide.md) · [Teams](docs/talent-center.md) · [Mobile](docs/mobile-access.md)
- [Automation](docs/automations-guide.md) · [Hooks](docs/hooks-guide.md) · [Agent capabilities](docs/agent-capabilities.md)
- [Packaging](docs/构建打包运行手册.md) · [Core operations](docs/core-v2-operations.md)

## Contributing

See the [roadmap](docs/roadmap.md) or [open an issue](https://github.com/guoyang1982/forge-agent/issues) with the task you tried, what you expected, and what happened. Remove secrets and private project data from logs. For security reports, follow the [security policy](SECURITY.md).

```bash
pnpm build
pnpm test
pnpm smoke
```
