# Contributing to Forge Agent · 参与开发

Use Node.js 22+, pnpm 9+ and Git. Start with a small change and describe how to reproduce the problem in an [issue](https://github.com/guoyang1982/forge-agent/issues). For security reports use [SECURITY.md](SECURITY.md).

使用 Node.js 22+、pnpm 9+ 和 Git。请在 Issue 里提供复现步骤。安全问题请走[安全报告流程](SECURITY.md)。

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @forge/company-domain test
pnpm --filter @forge/company-desktop test
pnpm --filter @forge/daemon test company-module company-lifecycle
```

Open a pull request against main. Include the reason, tests and screenshots for UI changes. Keep sample projects fictional and redact keys, personal paths and customer data.

向 main 提交 PR，说明改动目的、测试方法，界面改动请附截图。使用虚构示例，移除密钥、个人路径和客户数据。修改上手流程时请同步两版 README。
