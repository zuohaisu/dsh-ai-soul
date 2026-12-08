# 仍需主动防范的问题

按改动触发阅读。条目保留曾经暴露的问题、下一次要做的检查和可复核的出处；本次运行结果写回原 PR。

- **修改 profile 安装或装载时**，分别核对 npm 制品、插件激活和应用界面是否就绪。曾有插件正常激活但没有可交互界面的情况。涉及实际交互时，用隔离 profile 核对授权根会话绑定、上下文送达和持久回执。[历史观察](docs/evolution/2026-08-27-profile-readiness-has-two-layers.md) · [宿主验证](docs/self-runtime-dsh.md)
- **修改事件捕获或轮次准入时**，用含工具调用和宿主 log-only 事件（`approval/asked`、`approval/decided`、`todo/write`、`hook/*`、`llm/retry`）的多步轮次验证同一会话连续多轮，再单独验证一次确定性捕获失败后下一轮仍被准入。曾出现投影白名单窄于 DSH 持久事件词表，一次 capture 失败把粘滞失败标志变成永久准入门槛，每个会话只成功第一轮。核对被跳过的轮次确实关闭了 round、未伪造回执、重放不重试该边界；flush、回执与授权失败仍须 fail-closed，诊断不得带出会话正文、凭据或 handle。[恢复决定](docs/adr/0005-capture-failure-recovery.md) · [回归](test/dsh-self-runtime-single.test.js) · [投影](src/adapters/self-runtime-events.js)
