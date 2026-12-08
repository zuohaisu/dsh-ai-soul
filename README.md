# AI Soul for DSH

> **The model is not the soul.**

`dsh-ai-soul` connects DeepSeek Harness to Self Runtime. The plugin connects a configured profile to one authorized individual. Each DSH session keeps its own transcript and source references. Self Runtime owns the individual, its authorization and its durable memory.

## Install

An authorized operator installs the plugin and the matching verified private SDK as dependencies of a separate DSH profile. Follow the [installation quickstart](docs/quickstart.md) and the [isolated DSH verification guide](docs/self-runtime-dsh.md).

In a single-individual profile, DSH Web shows the authorized individual's name after the current root conversation has an authorized turn binding. Opening a conversation reads its existing binding. The label clears if the session changes or authorization cannot be verified.

## Existing Soul profiles

The legacy Soul Store path, CLI, JavaScript APIs and DSH slash commands are retired in this source tree. Keep existing legacy profiles, transcripts and data with the last plugin and DSH versions you verified. Configure Self Runtime in a separate profile. [Retirement decision](docs/adr/0006-retire-legacy-soul.md) · [Historical install and commands](https://github.com/zuohaisu/dsh-ai-soul/blob/62b445cd80ab1c8077c8aa01e78ed74ef019a6fd/docs/quickstart.md)

## Development

Run `npm run check` with Node.js ≥20. CI uses Node.js 24. [Architecture](docs/architecture.md) · [QA](QA.md) · [Roadmap](ROADMAP.md)

## License

[Apache-2.0](LICENSE)
