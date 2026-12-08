# Product model for the DSH plugin

The plugin brings the Self Runtime SDK into DeepSeek Harness. The intended flow connects a signed-in account to one authorized individual. The configured single-individual mode uses a pre-provisioned grant. Each DSH session keeps its own transcript and source references. Self Runtime owns the individual, versions, authorization and memory governance. The plugin owns the DSH entry point, session binding, context delivery, event capture and current conversation label.

[Plugin roadmap](../ROADMAP.md) · [Account and session rules](decisions/2026-11-26-dsh-environment-individual-selection.md) · [Engineering verification](self-runtime-dsh.md)

The former Soul and Exodus product design is documented in the [historical product model](https://github.com/zuohaisu/dsh-ai-soul/blob/62b445cd80ab1c8077c8aa01e78ed74ef019a6fd/docs/product-model.md).
