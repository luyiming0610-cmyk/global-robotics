<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Global Robotics 开发与验收规则

1. 开始前检查 Git 状态、相关代码和数据库环境，确认工作目录、目标数据库及已有修改。保留暂存、未暂存和未跟踪的工作。
2. 严禁执行 `git reset --hard`、`git clean`、`prisma migrate reset` 或其他未经授权的破坏性操作。
3. 自动化测试优先使用隔离环境和合成数据。数据库集成测试使用独立 PostgreSQL 实例，禁止向 `global_robotics_dev` 写入测试数据。
4. 可以创建、修改和运行测试。运行时记录本轮创建的临时实例、数据库、记录、目录和进程，结束时清理并核验。
5. 清理前核对资源归属与实际路径，仅操作本轮创建的资源。归属不明时先报告。保护开发库、业务数据、历史备份及 `D:\PostgreSQL\data17`。
6. 正常结束、失败、可捕获的中断和超时均须执行清理。强制终止后重新核查。清理失败时报告剩余资源、路径和状态。
7. 数据库迁移须审查 SQL、历史兼容性及锁影响，准备并验证迁移前备份，在隔离数据库验证。对现有数据库应用迁移前，报告目标、风险和实际命令，并取得用户的明确批准。
8. 禁止输出或提交数据库密码、含凭据的连接字符串、API Key 和会话密钥。
9. UI 保持专业、简洁、商业化。仅展示业务信息、操作入口及必要反馈，避免开发提示、演示文案和无意义的小字。
10. 完成后报告实际修改文件、测试结果、数据库变化、临时资源清理情况和遗留问题。依次运行测试、类型检查、Lint 和构建，避免争用 Next.js 生成文件。
