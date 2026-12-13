# Synthetic Self Runtime on DSH

[#426](https://github.com/zuohaisu/dsh-ai-soul/issues/426) exercised the `dsh-ai-soul` plugin with a separately installed private SDK, a synthetic grant and a scripted provider in an isolated DSH profile. The current plugin requires an explicit Self Runtime configuration. See the [retirement decision](adr/0006-retire-legacy-soul.md) and [target user behavior](decisions/2026-11-26-dsh-environment-individual-selection.md).

## Explicit-binding operator configuration (`synthetic`)

Use Node 24, a fresh DSH home and profile, and a pre-provisioned synthetic Runtime profile with a scoped grant for both `getContext` and `appendObservations`. The Runtime and DSH host metadata directories must be disjoint. The `hostStateDir` must already exist, belong to the current OS user, and have mode `0700`. Reuse it on DSH restart. Use **one stable namespace per transcript installation**; don't reuse it with another DSH home or regenerate it on restart. The legacy settings (`storeDir`, `soulId`, and so on) cannot appear in the same plugin object. Example patch:

```yaml
- id: ai-soul
  config:
    selfRuntime:
      mode: synthetic
      profileId: fixture-profile
      individualId: synthetic-individual
      namespace: synthetic-dsh-installation
      taskId: synthetic-task
      branchId: main
      runtimeDir: /absolute/path/to/isolated-runtime
      hostStateDir: /absolute/path/to/isolated-host-metadata
```

Provide the existing scoped synthetic credential in `DSH_SOUL_SELF_RUNTIME_TOKEN`, not in the patch or audit. Install the verified SDK tarball as a sibling profile dependency. Never use a production profile or credentials. The plugin lazily imports the package by name only in synthetic mode; it does not bundle the private SDK, set up users or grant itself access.

New v4 root sessions bind before DSH admits work and compile their context in the first `agent/pre-step`, from that turn's first real user input, before the first provider dispatch. Reattaching an adapter-owned session rebuilds the input of the step that produced the earliest persisted section from the host transcript and re-authorizes it on the pinned binding, so the first recall survives a normal restart; a legacy session whose persisted first-turn section used an empty query keeps that projection. A persisted section with missing or mismatched query evidence refuses recovery with a static reason. Before every step, the adapter recompiles the pinned query and requires every experience entry in a persisted section to appear byte-for-byte in the current compile; a missing, changed, or unconfirmable entry rejects the dispatch with a static failure, independently of the resume-time display context. This treats an entry merely unselected by the current budget as unconfirmable and refuses it; the SDK exposes no separate source-visibility API today. The guard does not rewrite the transcript or add history/compaction/SDK contracts. No query text or compiled context is added to host state. Forks and subagents are not bound or injected. The adapter compiles session-level context through the granted `getContext` capability; it does not read raw memory sources, treat transcripts as a second memory index, or widen the grant. In a synced profile the Runtime may include observations pulled from another installation namespace in that compiled context, with their original source reference; `getMemoryContext` and `readMemorySource` are not configured for synced profiles today. Opening a new DSH session requests a new binding. The local SDK v1 fixture can cache an effective head until its service exits; hot adoption of an external governance update is not asserted. Resuming the original session never requests a version switch.

`/self-runtime-status` is read-only on surfaces with the DSH commands service. The adapter also emits `ai-soul/self-runtime-{generated,receipt,capture,failure}`. `admittedSeq` is a matching DSH transcript section, not a provider acknowledgement; `providerDelivery` and `modelUse` remain unobserved/unverified in plugin status. Events are scheduled after the fire-and-forget callback, include only a supported v4 root prefix, and advance only after DSH flush and matching Runtime receipts. A notification arriving as the capture worker finishes still schedules capture without waiting for another host event. Recovery replays the original prefix on reattach; other dormant sessions (including cold feedback until reattach) are not continuously scanned. Unsupported events, malformed sources or over-budget observations never generate partial/misattributed evidence.

## Explicit-binding reproduction (not first-use UX)

1. Obtain the internal `@self-model/runtime-sdk@0.1.0` from the authorized [self-model PR #61](https://github.com/zuohaisu/self-model/pull/61) build (`eb550737c7aee53a4cae0761e6ac3992bc176bb7`). Verify SHA-256 `36a47fbe76f58a3faf51baef5db685f751b7d43731b6bc47254f153a145aa6b0` before installing. For a local rebuild and synthetic fixture, in an authorized checkout of that exact upstream revision run `cd container && npm ci && npm run build && npm run pack:runtime-sdk -- "$OUT"` with Node 24. Use its `container/dist` only to seed the fixture, never for plugin resolution.
2. On the test machine prepare an empty, private staging directory and a new synthetic home. With Node 24 and pnpm on `PATH`, use the **installed** DSH CLI (`0.2.1-rc.2` tested). Set `DSH_DIST` to the root of that DSH npm installation (contains `lib/bin.js`), `SDK_TGZ` to the verified absolute package path and `STAGING` to the absolute staging directory. Use an isolated `HOME` and no real model environment. From this worktree:

   ```sh
   PLUGIN_TGZ="$STAGING/$(npm pack --ignore-scripts --pack-destination "$STAGING")"
   node experiments/self-runtime/seed.mjs "$UPSTREAM_CONTAINER_DIST" "$STAGING/fixture"
   mkdir -m 700 "$STAGING/home"
   HOME="$STAGING/home" DSH_HOME="$STAGING/dsh" dsh plugin --profile sdk-minimal add --offline \
     "$PLUGIN_TGZ" "$SDK_TGZ"
   DRIVER="$PWD/experiments/self-runtime/drive.mjs"
   (cd "$STAGING" && node "$DRIVER" "$DSH_DIST" both acceptance)
   (cd "$STAGING" && node "$DRIVER" "$DSH_DIST" deny acceptance)
   # Optional governance probe on this fixture only: no DSH or other SDK clients may be active.
   GOVERN="$PWD/experiments/self-runtime/govern.mjs"
   for phase in rejected accepted undone; do
     (cd "$STAGING" && node "$GOVERN" "$phase" && node "$DRIVER" "$DSH_DIST" versions acceptance) || break
   done
   ```

   If building locally and testing remotely, transfer only the verified tarballs, synthetic fixture and driver files via an authorized private channel. The driver uses the real SDK application profile and a keyless in-process scripted provider that executes one constant-result tool per turn. It compares compiled/admitted context and provider request hashes; matches SDK receipts with on-disk DSH JSONL (seq, type, tool call/result and feedback); repeats the first transcript after restart; and checks a rejected credential makes no provider call or observation. The optional offline controller checks rejected, accepted and undone commits through the upstream governance API, then verifies old-session pinning and new-session delivery after the service exits and restarts. It does not give governance authority to the plugin or verify hot effective-head updates. Request delivery is tested, actual model behavior is not. Do not publish generated logs, stores, credentials or SDK artifacts.
3. In the worktree run `npm run check`, `git diff --check` and `git status --short` per [QA](../QA.md). The [adapter regression](../test/dsh-self-runtime.test.js) forces the capture-completion timing offline and checks that the final notification alone produces one matching receipt. The installed-host run verifies normal capture and replay; it does not force that timing.

## Single-individual engineering reproduction (`synthetic-single`)

Use the same isolation as above, but use a separate empty staging directory, set `mode: synthetic-single` and omit `individualId`. The synthetic operator provisions the grant and its one selected individual; the plugin cannot create, select or switch it. The driver sets up the adapter profile overlay. Obtain the private SDK `0.2.0` from the authorized [self-model PR #75](https://github.com/zuohaisu/self-model/pull/75) build, head `75814fbef53fd26ddb4d4d04647afab9fbfadb91`. Verify SHA-256 `c5dd76b8105b98ee182b55f5b35cd1a534fa0401c6d89fca3359f535aab76b04` and use the matching build's `container/dist` to seed. The single-individual adapter recovers capture failures per turn. A refusal the adapter raises itself before any Runtime write closes that turn's round, durably records the boundary as uncaptured and reports it, so the same session keeps admitting later turns; later settlements omit only that recorded range. Unconfirmed flush, mismatched receipts, unrecognized authority and storage or SDK failures stay fail-closed and retryable and still gate admission, and a feedback refusal is reported separately without gating a later turn. Failure diagnostics carry only the adapter's own static refusal text, never session content, credentials, handles or raw stacks. [Recovery decision](adr/0005-capture-failure-recovery.md). Tool recovery records the fact that a result is unknown, not that an action succeeded.

With no real credentials or other processes using staging:

```sh
umask 077
ROOT="$PWD"  # this worktree, before cd
PLUGIN_TGZ="$STAGING/$(npm pack --ignore-scripts --pack-destination "$STAGING")"
node experiments/self-runtime/seed.mjs "$UPSTREAM_CONTAINER_DIST" "$STAGING/fixture" --single-individual
mkdir -m 700 "$STAGING/home"
HOME="$STAGING/home" DSH_HOME="$STAGING/dsh" dsh plugin --profile sdk-minimal add --offline \
  "$PLUGIN_TGZ" "$SDK_TGZ"
PROFILE="$STAGING/dsh/profiles/sdk-minimal"
cp experiments/self-runtime/provision-single.mjs "$PROFILE/"
node "$PROFILE/provision-single.mjs" "$STAGING/fixture"
(cd "$STAGING" && node "$ROOT/experiments/self-runtime/drive.mjs" "$DSH_DIST" single acceptance)
(cd "$STAGING" && node "$ROOT/experiments/self-runtime/drive.mjs" "$DSH_DIST" single-deny acceptance)
```

On installed DSH `0.2.1-rc.2` (`sdk-minimal`, Node 24), this run matched 23 durable receipts to DSH transcript sources, restored two separate input histories, and verified their exact recalled text hashes in the scripted provider request. It observed eight scripted requests and three cold feedback changes (add, correct, withdraw) bound to the original reply. Restart replay did not add extra observations. A separate offline fixture operator advanced the effective version; a resumed session stayed pinned while a fresh session used the new version. An invalid grant made zero provider requests and wrote zero observations. The adapter's `admission` evidence is based on a matching transcript section; provider audit is separate and neither proves actual model use.

## Stock DSH/TUI verification (pre-provisioned synthetic profile)

The [current #426 acceptance](decisions/2026-11-26-dsh-environment-individual-selection.md#当前验收) was exercised through the original `dsh-tui` launcher in two concurrent terminal windows, using a fresh private install of the public packages `@deepseek-ai/dsh@0.2.2-rc.5` and `@deepseek-harness-tui/dsh-tui@0.20.2` on Node `24.11.1`. Install the public pair together in an empty directory with `npm install --save-exact --ignore-scripts --no-audit --no-fund @deepseek-ai/dsh@0.2.2-rc.5 @deepseek-harness-tui/dsh-tui@0.20.2`; keep its lockfile only in staging. Install the plugin and verified private SDK offline as above, but use the `dsh-tui` profile and expose the published TUI as a profile bundle after `@deepseek-ai/dsh-base`. Keep the SDK, credentials, and runtime and transcript data private.

In the disposable profile only, use the seeded `app-a` namespace, `dsh-single` task, `main` branch, and `synthetic-single` mode. Set the TUI route to the keyless `synthetic-fixture` / `scripted` provider from `experiments/self-runtime/single-tui-provider.mjs` and select the bundled `minimal` preset; disable the real account and provider layers. DSH replaces whole config objects, so keep the stock launcher fields `sessionId: !!js process.env.DSH_TUI_RESUME_SESSION ?? undefined`, `workspace: !!js process.env.DSH_TUI_WORKSPACE_TARGET ?? undefined` and `backend: !!js process.env.DSH_TUI_BACKEND || undefined` when setting that route. The fixture represents an already set up installation (the general TUI onboarding wizard is not part of this acceptance). The launch command remains `dsh-tui --backend dsh`; the windows do not choose or edit an individual.

1. In two live terminal processes submit `synthetic ledger marker tui-alpha-426` and `synthetic ledger marker tui-beta-426`. Wait for capture acknowledgement in `alpha.audit` and `beta.audit`, then exit both processes. Record both original session IDs.
2. With the terminals closed, use the stock DSH `messageFeedback.put` service on the two persisted assistant message IDs (`positive`, `ifVersion: null`); record `feedback-add.audit`. Do not edit the transcript or call Runtime feedback directly. Stop the host; the offline synthetic fixture operator advances the version using the two observed feedback receipts from distinct sessions, leaving the old session bindings untouched. Save `{originalCommit,originalVersion,commit,version}` in `expected-versions.json`.
3. Launch a fresh terminal and send `synthetic ledger marker please recall` (`recall.audit`). Then launch `dsh-tui --backend dsh --resume <alpha-session-id>` and send `synthetic continuation tui-alpha-426` (`resume.audit`). Check that the new session uses the advanced version, that the old session stays pinned, and that its replay uses the identical receipt references without creating duplicate observations. Close the terminals and use the DSH feedback service to correct (negative) and withdraw the original alpha feedback (`feedback-edit.audit`), passing the latest feedback version each time.
4. In a fresh terminal use an invalid synthetic credential (`deny.audit`). Check that the store remains byte-for-byte unchanged and that there is no compilation, provider delivery, or new receipt. Then restore the valid synthetic credential, resume that same blocked session and send `synthetic first authorized input after a blocked turn` (`recover.audit`). Only the newly authorized input and reply may be written. Save the raw terminal output for the four positive slots and recovery as `<slot>.pty`. From the worktree, `node experiments/self-runtime/verify-single-tui.mjs "$STAGING"` checks the evidence against durable DSH JSONL (including concatenated zstd frames; `zstd` must be on `PATH`) and Runtime records.

**Observed:** five scripted requests, fourteen distinct durable receipts, six matching replay acknowledgements, two exact recalled inputs with their respective session sources, and four cold message feedback writes (two additions, one correction and one withdrawal through the native DSH service, not a TUI feedback control). The blocked session recovered under the restored grant without attributing the rejected input. Compilation, matching transcript section and request delivery were checked separately. The invalid grant made zero provider requests and zero canonical writes. The TUI's permission bootstrap events remained DSH metadata, not individual experiences. Real login, real-model use and other host/preset combinations were not tested by this run. Earlier installed pairs failed on an empty terminal frame or mismatched persistence exports; the [entry-mode adapter probe](self-runtime-individual-entry.md) is also historical. No TUI source or production installation/profile was changed.
