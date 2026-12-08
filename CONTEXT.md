# 开发时需要的领域概念

## 当前交付边界

本仓把 self-model 的 Self Runtime SDK 接入 DSH。上游维护个体、版本、授权和规范记忆。插件默认接入当前账号获授权的唯一预配置个体，并保留各 DSH 会话独立的 transcript 和来源。插件装载需要显式 `selfRuntime` 配置，详见[接入与验证](docs/self-runtime-dsh.md)。

## 会话、经历与授权

插件在当前根会话准入时核验授权和绑定，交付 SDK 生成的上下文，并按原 transcript 来源回传经历、核对回执。切换会话时 Web 标签随当前授权绑定更新。发生写入前的确定性捕获拒绝时，该轮关闭并持久标记为未捕获。授权、回执或宿主持久化未确认时保持 fail-closed。[账号与会话归属](docs/decisions/2026-11-26-dsh-environment-individual-selection.md) · [捕获恢复](docs/adr/0005-capture-failure-recovery.md)

## 旧 Soul

旧 Soul profile 及混合配置在访问存储前拒绝。历史版本仍可由操作员与原 profile 和 Store 一起保留。Self Runtime 使用独立配置、个体授权和存储。[退役决策](docs/adr/0006-retire-legacy-soul.md)
