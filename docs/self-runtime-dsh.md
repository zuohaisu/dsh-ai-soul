# Explicit synthetic Self Runtime on DSH

[#426](https://github.com/zuohaisu/dsh-ai-soul/issues/426) validates the existing `dsh-ai-soul` plugin with a separately installed internal SDK in an isolated DSH profile. It does not change the ordinary Soul configuration, read or migrate a legacy Store, or use a real model. See the [ownership decision](adr/0001-explicit-self-runtime-profile.md) and [target user behavior](decisions/2026-11-26-dsh-environment-individual-selection.md).

## Isolated operator configuration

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

New v4 root sessions bind before DSH admits work. Reattaching an adapter-owned session checks the original host identity and SDK versions; an earlier unrelated conversation cannot be retroactively attributed. Forks and subagents are not bound or injected. The adapter compiles session-level context with an empty query; it does not yet do cross-session live recall or treat transcripts as a second memory index. Opening a new DSH session requests a new binding. The local SDK v1 fixture can cache an effective head until its service exits; hot adoption of an external governance update is not asserted. Resuming the original session never requests a version switch.

`/self-runtime-status` is read-only on surfaces with the DSH commands service. The adapter also emits `ai-soul/self-runtime-{generated,receipt,capture,failure}`. `admittedSeq` is a matching DSH transcript section, not a provider acknowledgement; `providerDelivery` and `modelUse` remain unobserved/unverified in plugin status. Events are scheduled after the fire-and-forget callback, include only a supported v4 root prefix, and advance only after DSH flush and matching Runtime receipts. A notification arriving as the capture worker finishes still schedules capture without waiting for another host event. Recovery replays the original prefix on reattach; other dormant sessions (including cold feedback until reattach) are not continuously scanned. Unsupported events, malformed sources or over-budget observations halt capture rather than generate partial/misattributed evidence. Tool recovery records the fact that a result is unknown, not that an action succeeded.

## Engineering reproduction (not first-use UX)

1. Obtain the internal `@self-model/runtime-sdk@0.1.0` from the authorized [self-model PR #61](https://github.com/zuohaisu/self-model/pull/61) build (`eb550737c7aee53a4cae0761e6ac3992bc176bb7`). Verify SHA-256 `36a47fbe76f58a3faf51baef5db685f751b7d43731b6bc47254f153a145aa6b0` before installing. For a local rebuild and synthetic fixture, in an authorized checkout of that exact upstream revision run `cd container && npm ci && npm run build && npm run pack:runtime-sdk -- "$OUT"` with Node 24. Use its `container/dist` only to seed the fixture, never for plugin resolution.
2. On the test machine prepare an empty, private staging directory and a new synthetic home. With Node 24 and pnpm on `PATH`, use the **installed** DSH CLI (`0.2.1-rc.2` tested). Set `DSH_DIST` to the root of that DSH npm installation (contains `lib/bin.js`), `SDK_TGZ` to the verified absolute package path and `STAGING` to the absolute staging directory. Use an isolated `HOME` and no real model environment. From this worktree:

   ```sh
   npm pack --ignore-scripts --pack-destination "$STAGING"
   node experiments/self-runtime/seed.mjs "$UPSTREAM_CONTAINER_DIST" "$STAGING/fixture"
   mkdir -m 700 "$STAGING/home"
   HOME="$STAGING/home" DSH_HOME="$STAGING/dsh" dsh plugin --profile sdk-minimal add --offline \
     "$STAGING/dsh-ai-soul-0.2.1-rc.1.tgz" "$SDK_TGZ"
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

## User path not yet verified

The operator fixture is not a normal-user setup flow. For creation/selection/switch/removal, [self-model #66](https://github.com/zuohaisu/self-model/issues/66) needs to supply authorized create/list, bounded preview and confirm/reconnect, durable environment selection and an admission/route signal when it changes. The DSH surface must open/adopt a clean session before admitting input while leaving an old running turn attached to its original transcript. This adapter does not implement local substitutes for these contracts. The [four-code walkthrough](decisions/2026-11-26-dsh-environment-individual-selection.md#首轮用户验收) is the remaining shortest human check once those interfaces are installed.
