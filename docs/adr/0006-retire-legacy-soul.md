# ADR 0006 — Retire the legacy Soul runtime

Accepted for [#431](https://github.com/zuohaisu/dsh-ai-soul/issues/431). The owner chose direct retirement and authorized this work with automatic binding, isolation across two sessions and recall after Runtime restart still pending personal acceptance.

The npm package remains a DSH plugin. Its active paths are Self Runtime and the Web conversation header label. DSH continues to load the package root. The plugin validates the resolved configuration before starting either supported Self Runtime mode.

- Any own legacy field in `soulId`, `storeDir`, `firstEncounterParticipant`, `contextOrder`, `cognitiveMemorySelection` or `cognitiveMemoryStoreDir` selects a fixed retirement error, even for an empty value. When `selfRuntime` is also present, the plugin reports the mixed-configuration error.
- A resolved configuration without an explicit `selfRuntime` section fails with a fixed setup-required error. Self Runtime continues validating its explicit mode, scope, credentials and private directories.
- Rejection happens before access to profile or Store data, SDK loading and host registration. Errors carry stable codes and fixed messages. This plugin offers no compatibility adapter, automatic migration or session reassignment.
- The standalone legacy CLI, library exports, DSH commands and implementation retire with the old runtime. Operators can keep their legacy data paired with the last plugin and DSH versions they validated. Self Runtime setup uses a separate profile with the matching private SDK and an explicit grant.
