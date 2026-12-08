# DSH 插件路线图

用户从 DeepSeek Harness（DSH）正常入口自动接入当前账号获授权的一个个体，重启后仍能继续使用它。**单个体是 `dsh-ai-soul` 的默认用法，不是 Self Runtime 的能力限制。** 本仓库交付已有 DSH 插件与 Self Runtime SDK 的集成；[self-model](https://github.com/zuohaisu/self-model) 可支持多个个体，并维护个体容器、SDK 接口、授权、规范状态、记忆治理与行为研究。

## 四个交付里程碑

| 里程碑 | 本仓库交付什么 | 达到什么条件才算完成 |
| --- | --- | --- |
| 1. 接通 SDK | 在显式启用的合成 profile 中绑定个体、固定会话版本、注入上下文，并把有来源的消息、工具结果和反馈交回 SDK。 | 在真实隔离 DSH 安装候选包，核对宿主记录与持久化回执。最后一条事件只需一次通知即可落盘，重启重放无重复，错误绑定、撤销和回流失败可查。[插件接入 #426](https://github.com/zuohaisu/dsh-ai-soul/issues/426) |
| 2. 做通正常 DSH 入口 | 使用 Runtime 授权自动接入一个明确绑定的个体。插件不展示个体列表，不提供创建、预览确认、切换或移除操作，不为切换改 dsh-TUI。 | 从正常 DSH 入口打开已授权的隔离 profile，自动接入预置的唯一合成个体，无需手改 profile 或选择。无明确授权时不注入、不追加，不回退旧 Store。正式账号登录另见 [self-model #54](https://github.com/zuohaisu/self-model/issues/54)。 |
| 3. 验收插件 MVP | 在实际安装的 DSH 正常入口验收单个体闭环。 | 两个窗口各输入一条合成代号，重启后找回两条原文及各自来源；核对反馈、持久回执、重放去重，以及原会话固定原版本、新会话读取最新有效版本。[当前验收](docs/decisions/2026-11-26-dsh-environment-individual-selection.md#当前验收) |
| 4. 交付可安装版本，退役旧路径 | 标明候选版本与匹配的 SDK／Runtime 和 DSH，移除旧 Soul PoC 的运行路径与 CLI／API。 | 从实际候选包复验安装和主要流程，核对旧配置在访问存储前拒绝。所有者同意直接退役，自动绑定、双会话隔离及重启召回的所有者亲验仍待完成。[#431](https://github.com/zuohaisu/dsh-ai-soul/issues/431) · [退役决定](docs/adr/0006-retire-legacy-soul.md) |

## 当前进展 · 2026-12-02

- **已发布**：npm 上的 `0.2.1-rc.1` 提供旧 Soul 路径。该版本与 DSH Web `0.2.1-rc.2` 的命令注册存在兼容问题，主分支修复包已通过隔离 Web 复验。[发布路径与复验 #427](https://github.com/zuohaisu/dsh-ai-soul/issues/427)
- **里程碑 1 已合入**：[PR #435](https://github.com/zuohaisu/dsh-ai-soul/pull/435) 交付显式绑定与末条通知修复。真实隔离 DSH 核对了 13 条持久回执；重启重放返回原回执，脚本 provider 收到预期上下文。证据不涵盖正常用户入口或实际模型使用。
- **里程碑 2–3 开发验证**：已在隔离的原版 DSH/TUI 跑通预配置合成个体的双窗口与重启闭环，核对持久回执、召回来源与脚本 provider 送达。真实账号、真实模型、独立 PR QA 和所有者验收不在本次证据内；首个可安装 SDK 发行版本待定。[复验步骤](docs/self-runtime-dsh.md#stock-dshtui-verification-pre-provisioned-synthetic-profile) · [本仓验收 #426](https://github.com/zuohaisu/dsh-ai-soul/issues/426)

## 旧路线图与研究记录

2026 年 12 月以前的 M0–M8 记录了 Genesis、Exodus、Soul Core、治理和连续性实验。旧路径的证据仍可用于维护已发布版本；个体容器与人格演化研究按上游路线推进。[M0–M8 原文快照](https://github.com/zuohaisu/dsh-ai-soul/blob/9af1106a6b61efa4fd6e0627466bb180abb41c49/ROADMAP.md) · [旧路径选择性成长 #27](https://github.com/zuohaisu/dsh-ai-soul/issues/27)
