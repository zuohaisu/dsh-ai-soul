# DSH 插件路线图

用户在 DeepSeek Harness（DSH）里创建或接回一个可辨认的 AI 个体，重启后能继续使用它；切换或移除个体时，每段对话仍归属正确。**本仓库交付已有 DSH 插件与 Self Runtime SDK 的集成。** 个体容器、SDK 接口、规范状态、记忆治理与行为研究由 [self-model](https://github.com/zuohaisu/self-model) 维护。

## 四个交付里程碑

| 里程碑 | 本仓库交付什么 | 达到什么条件才算完成 |
| --- | --- | --- |
| 1. 接通 SDK | 在显式启用的合成 profile 中绑定个体、固定会话版本、注入上下文，并把有来源的消息、工具结果和反馈交回 SDK。 | 在真实隔离 DSH 安装候选包，核对宿主记录与持久化回执。最后一条事件只需一次通知即可落盘，重启重放无重复，错误绑定、撤销和回流失败可查。[插件接入 #426](https://github.com/zuohaisu/dsh-ai-soul/issues/426) |
| 2. 做通正常 DSH 入口 | 接入 SDK 的授权、预览和选择接口。插件负责私有展示、确认和输入前的会话路由，同一环境各窗口共享当前选择。 | 首次使用者无需手改 profile 即可创建、辨认并接回个体；单个候选也须先预览再确认。取消保留原选择，重启保留已确认的选择。切换或移除后，旧窗口的下一次输入进入干净会话。[SDK 接口 #66](https://github.com/zuohaisu/self-model/issues/66) · [首次使用验收 #32](https://github.com/zuohaisu/self-model/issues/32) |
| 3. 验收插件 MVP | 在实际安装的 DSH 正常入口，由首次使用者独立操作，并由所有者亲验“四个代号”。 | A 在两窗口收到的两个代号重启后可按来源找回；切至 B 时在途回复仍归 A，第三个代号只归 B；移除后第四个代号不写入任何个体，重新选回 A 可接续。另核对恢复旧会话和新开会话各自采用的版本。[操作与版本判据](docs/decisions/2026-11-26-dsh-environment-individual-selection.md) |
| 4. 交付可安装版本，退役旧路径 | 标明首个包含已验收 SDK 路径的插件版本、兼容 SDK／Runtime 与 DSH 版本，以及旧 profile 和公开 CLI／API 的处理方式。 | 从用户实际取得的发行包复验安装和核心流程。旧 Soul PoC 的退役由所有者亲验 #426 后启动；按确认方案诊断旧配置，以合成旧 Store 核对原数据完整性。[退役与兼容 #431](https://github.com/zuohaisu/dsh-ai-soul/issues/431) |

## 当前进展 · 2026-12-01

- **已发布**：npm 上的 `0.2.1-rc.1` 提供旧 Soul 路径。该版本与 DSH Web `0.2.1-rc.2` 的命令注册存在兼容问题，主分支修复包已通过隔离 Web 复验。[发布路径与复验 #427](https://github.com/zuohaisu/dsh-ai-soul/issues/427)
- **正在做里程碑 1**：#426 候选包在真实隔离 DSH 中取得 13 条可与宿主记录核对的持久回执，脚本模型服务收到预期请求。提交前复验在离线探针中发现末条通知可能漏触发写入，修复及重新打包复验仍待完成。候选实现尚未合入。[候选包交接](https://github.com/zuohaisu/dsh-ai-soul/issues/426#issuecomment-7274384069) · [提交前复验](https://github.com/zuohaisu/dsh-ai-soul/issues/426#issuecomment-7275059582)
- **随后验收**：正常入口依赖上游 #66。记录持久回执、召回来源、模型服务收到的内容和真实模型回答时，分别注明实际观察结果。首次使用者操作与所有者四代号验收均待完成，首个包含该路径的发行版本待定。[上游进展](https://github.com/zuohaisu/self-model/issues/66) · [本仓验收](https://github.com/zuohaisu/dsh-ai-soul/issues/426)

## 旧路线图与研究记录

2026 年 12 月以前的 M0–M8 记录了 Genesis、Exodus、Soul Core、治理和连续性实验。旧路径的证据仍可用于维护已发布版本；个体容器与人格演化研究按上游路线推进。[M0–M8 原文快照](https://github.com/zuohaisu/dsh-ai-soul/blob/9af1106a6b61efa4fd6e0627466bb180abb41c49/ROADMAP.md) · [旧路径选择性成长 #27](https://github.com/zuohaisu/dsh-ai-soul/issues/27)
