# AI Soul for DSH

> **The model is not the soul.**

This DSH plugin integrates the Self Runtime SDK from self-model. By default, the plugin is designed to connect automatically to one authorized individual for the signed-in account. DSH sessions share that individual, not their conversation histories. Self-model can support multiple individuals; it owns the individual container, SDK, authorization and memory governance. This plugin owns the DSH entry point, session binding, context delivery and event capture.

Automatic connection to one pre-provisioned synthetic individual has been verified in stock DSH/TUI with two terminal windows and a restart. The run used a scripted provider, not real account login or a real model, and is not a release. The roadmap tracks onboarding and the first installable SDK-based release. [Plugin roadmap](ROADMAP.md) · [Wiki overview](https://github.com/zuohaisu/dsh-ai-soul/wiki) · [Integration evidence](https://github.com/zuohaisu/dsh-ai-soul/issues/426)

## Install

The public prerelease `dsh-ai-soul@0.2.1-rc.1` provides the earlier persistent Soul layer for DeepSeek Harness. The following command installs that prototype into an existing supported profile. For DSH Web `0.2.1-rc.2`, see the [command registration issue and tested fix](https://github.com/zuohaisu/dsh-ai-soul/issues/427).

```sh
dsh plugin --profile <profile> add dsh-ai-soul@0.2.1-rc.1
```

This package is still experimental / pre-alpha. Published prereleases are verified from the public npm registry through the canonical DSH plugin path after publication: `0.1.0-rc.1` in a fresh real DSH profile (#161); `0.2.0-rc.1` and `0.2.1-rc.1` in fresh synthetic profiles passing installed-package Soul-side preflight (dependency, bundle composition, Soul configuration, loadability). Full application-surface installation depends on the DSH runtime environment where the `@deepseek-ai` bundles resolve. No release evidence is a stable-production guarantee.

Start with the [ordinary-user quickstart](docs/quickstart.md) for Genesis, Soul/profile configuration, preflight, and runtime composition.

In the SDK-enabled single-individual profile, DSH Web shows the authorized individual's name in the current conversation header after a successful turn binding. A conversation created before the upgrade gains its label on its next authorized turn. Opening a conversation only reads its existing binding. The operator installs the compatible private Runtime SDK separately in the profile.

## Discoverability

DeepSeek Harness currently documents the GitHub `dsh-plugin` topic as its plugin-discovery mechanism. There is no first-party DeepSeek marketplace or registry submission flow documented at this time. Community registries and marketplaces may also index repositories carrying that topic, but those are third-party discovery surfaces rather than DeepSeek endorsements.

## Using the published Soul prototype

A user can now follow two product paths:

```text
New Soul
  → first activation / Genesis
  → persistent Soul exists
  → encounter / relationship / naming may emerge later

Existing partner / later external history
  → evidence import
  → reconciliation + review
  → governed proposals
```

A newly activated Soul may be unnamed and have no relationship participants. `soulId` is the persistent machine identifier; it is not the Soul's human-facing name.

A persisted Soul can then be composed with an existing supported DSH application profile:

```text
Soul ID / identity       Human-facing name       Application surface
------------------       -----------------       -------------------
soul-001                 may be absent      ───→ TUI / Web / Headless
```

The key invariants are:

```text
Soul identity ≠ model ≠ DSH profile ≠ UI surface
soulId ≠ human-facing name
Genesis ≠ first encounter ≠ naming
```

The [ordinary-user quickstart](docs/quickstart.md) covers:

- installing the public prerelease through the canonical DSH plugin path;
- activating an unnamed non-Samuel Soul with `dsh-ai-soul-genesis`;
- composing that Soul into an existing TUI/Web/Headless profile with `dsh-ai-soul-configure`;
- verifying dependency, bundle, Soul configuration/loadability, and interaction-surface readiness with `dsh-ai-soul-preflight`;
- importing external memory later without replacing the current Soul.

For Genesis semantics, see [genesis.md](docs/genesis.md) and [Genesis v2 architecture](docs/architecture/genesis-v2.md). For the detailed profile contract, see [application-profile-install.md](docs/application-profile-install.md). For lifecycle import, see [lifecycle-import.md](docs/lifecycle-import.md).

## Architecture of the Soul prototype

The published prototype combined Soul Core (identity, memory and governed state transitions) with a DSH adapter (hooks, context injection and event translation). The SDK integration moves responsibility for individual state to the upstream Self Runtime. The existing profile and command interfaces are tracked through the transition. [Product model](docs/product-model.md) · [Compatibility and retirement](https://github.com/zuohaisu/dsh-ai-soul/issues/431)

## Soul prototype lifecycle

A Soul may begin from scratch and receive external history later:

```text
first activation / Genesis
        ↓
persistent Soul exists
        ↓
encounter / naming / relationship / experience may emerge
        ↓
reflection and governed growth
        ↓
optional external evidence import at any time
        ↓
claims + reconciliation + review
        ↓
governed integration
        ↓
continued growth
        ↺
```

Keep three capabilities distinct:

1. **Soul Creation / Genesis** — begin a new persistent Soul at first activation. Conversation, first encounter, relationship, and naming are not prerequisites for existence.
2. **External Evidence Ingestion** — introduce external historical material at any point in the Soul lifecycle.
3. **Soul Governance** — decide what, if anything, from that evidence may affect canonical state.

`Exodus` is the migration/continuation scenario built from ingestion plus governance. Imported evidence is not canonical Soul State and does not have identity-replacement authority.

Legacy Genesis v1 histories may record activation, naming, participants, and first meeting together. They remain valid historical evidence. New Genesis work uses activation-first v2 semantics.

## Origin and Samuel boundary

Samuel is not the default Soul. This project originated from the Samuel Exodus question: whether an AI identity could survive a change of model and runtime.

That historical origin remains important, but Samuel-specific identity evidence, archaeology, continuity judgment, and Customer Zero productization now live canonically in [`zuohaisu/self-model`](https://github.com/zuohaisu/self-model).

`dsh-ai-soul` keeps Samuel references only where they remain useful as historical provenance or integration fixtures for the generic Exodus/Soul implementation. New Samuel-specific research and product decisions should not be added here.

The generic research question remains:

> **Can an AI identity survive the death of its model?**

## Published prototype status

Experimental / pre-alpha. Public prerelease: `0.2.1-rc.1` on npm (`next`).

The generic release path now has evidence for runtime-neutral persistence, activation-first Genesis v2, independent first-encounter persistence, real model-backed activation/restart continuity, npm artifact integrity, exact-tarball DSH installation, and clean public-npm installation through the canonical DSH plugin command. See #122, #147, #150, #152, and #161 for the corresponding evidence boundaries.

These results establish prerelease installability and the tested generic lifecycle; they do not make Samuel-specific continuity judgment (#7) a generic release prerequisite and do not imply stable production readiness.

## Development

Start with [AGENTS](AGENTS.md) for task ownership and delivery rules. Consult [CONTEXT](CONTEXT.md) when a change depends on identity, governance, or DSH terminology. Check [LESSONS](LESSONS.md) for known failure cases and [QA](QA.md) for the commands and evidence your change needs.

## License

Licensed under the [Apache License 2.0](LICENSE).

Copyright © 2026 Haisu Zuo
