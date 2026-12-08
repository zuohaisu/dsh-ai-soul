# QA

在原 Issue 找到验收条件，核对远端 base、待审 head 以及工作区完整差异（已提交、暂存、未暂存及未跟踪）。逐项写清输入、可观察结果和检查方式；复核者要读实际差异。授权与路径分类见 [AGENTS](AGENTS.md)，已知失误见 [LESSONS](LESSONS.md)。

## 必做检查

对受控变更，在分配的交付 worktree 根目录运行。工具链基于根目录 [package.json](package.json)，本地需 Node.js ≥20，[CI](.github/workflows/ci.yml) 使用 Node 24。

```sh
npm run check
git diff --check
git status --short
```

check 对声明的入口做语法检查并运行 Node 测试。暂存后用 `git diff --cached --check` 和 `git diff --cached --stat` 核对即将提交的内容。复核已提交的整条 PR 时，用 `git diff --check <base>...<head>` 检查实际差异，两端替换为受检提交。

纯知识文档按 AGENTS §2.1 核实分类，再查本地链接、锚点、命令、出处、范围与敏感内容。README 与 quickstart 有[内容断言](test/ordinary-user-quickstart.test.js)，修改它们须走完整门禁。CI 是否触发以实际 workflow 和 PR 为准。

## 按影响选择检查

| 变更 | 可直接运行的聚焦回归 | 观察什么 |
|---|---|---|
| 事件捕获和会话准入 | `node --test test/dsh-self-runtime{,-single}.test.js` | 检查逐轮准入、来源、持久回执、失败关闭及重放。 |
| 包安装或 profile | `node --test test/package-artifact.test.js test/release-package.test.js test/dsh-retired-soul-config.test.js` | 检查实际包导出、两个 SDK 模式的入口和旧配置的拒绝时机。 |
| Web 身份 | `node --test test/web-individual-label.test.js test/dsh-self-runtime-single.test.js` | 检查当前根会话授权、会话切换及失败清空。 |

行为变化覆盖正例、非法／缺失输入、授权分支和状态转换；修复先复现并加回归。涉及持久化按风险查重复、并发、中断和恢复，记录故障前后已发生的副作用。涉及外部系统时保留超时、失败与未知结果。

## 运行证据与结论

单元测试说明代码在给定输入下的行为。真机验收分别记录插件激活、应用界面、授权绑定、宿主注入、持久回执、provider 送达及模型实际使用。脚本 provider 只能证明送达。结果按本次观察到的层级记录。[真实宿主验证](docs/self-runtime-dsh.md)

在原 PR 正文维护受检 base/head、环境、验收映射、命令与真实结果；发现写复现条件、预期、实际、影响及修复后回归。每项区分通过、失败、跳过和证据不足，说明原因与残余风险。推送后跟踪当前 head 对应的 PR CI 至终态，记录检查链接；head 更新后重新核对。Issue 留验收结论和交付链接。

## 预发布候选包

1. 合并前确认最新 PR 提交的 CI 已通过。若 base 已有影响相同功能的变更，先同步并复验。预发布使用已合并且通过检查的代码，owner 授权打与包版本一致的预发布标签。
2. 打开该标签的 Publish npm prerelease 运行，下载并解压 candidate 制品。记录运行 ID、提交、目标 DSH Web 版本与本地 tgz 的 SHA-512（macOS 可用 `shasum -a 512 <包路径>`），与运行摘要比对。
3. 在隔离的 Web profile 安装这个 tgz 和匹配的已验证 SDK，配置预授权合成个体。从 Web 核对首次授权绑定、当前会话标签、切换清空、持久回执及 Runtime 重启后带来源的召回。任一步失败或缺证时暂停发布。[Self Runtime 隔离流程](docs/self-runtime-dsh.md)
4. owner 授权发布后，使用同一标签执行 `gh workflow run publish-npm.yml --ref <标签> -f candidate_run=<运行ID> -f tested_sha512=<实测摘要>`。工作流核对来源与摘要，发布下载的 tgz 到 npm next。制品过期或修复代码后需重新生成并验收候选包。

修改预发布工作流时，运行 `ruby .github/tests/prerelease_test.rb` 验证候选包来源和摘要的通过与拒绝路径。
