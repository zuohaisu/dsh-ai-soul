# Self Runtime #66: DSH integration boundary and local probe

**Historical experiment, not the current #426 acceptance.** The probes below exercise the upstream multi-individual selector, handoff and closed-round feedback. `dsh-ai-soul` now defaults to the signed-in account's one authorized individual; see the [current acceptance](decisions/2026-11-26-dsh-environment-individual-selection.md#当前验收). No upstream capability is removed. The prior experiment was not wired to normal TUI input and is not a deployment guide. The [explicit-binding mode](self-runtime-dsh.md) can still use profiles with no entry marker: `bindSession` is rejected in entry mode instead of bypassing authorization.

## SDK integration verified separately from DSH UI

[self-model #66 / PR #72](https://github.com/zuohaisu/self-model/pull/72) provides the management calls, `beginRound`, `finishRound`, and session metadata. The plugin's adapter prepares a bound round and verifies the compiled individual/version/hash or returns the SDK's `clean_session` / `no_individual` route, with no prompt delivery side effect. The `/individual` command factory uses private managed dialogs for previews; command output is fixed status text, not identity/preview/title/token data. It is deliberately not registered by the production entry point or required by the current MVP. The adapter never stores a local catalog/grant, and the original capture path remains unchanged.

To reproduce the SDK-level integration, use the private SDK package built from `6672f3f03d4f4463ab97118947845bb66afd71e9` and an authorized checkout's compiled `container/dist` from that revision for the fixture only. It is also labelled `0.1.0`; distinguish it from PR #61 by SHA-256 `ad8f6bf079b617c769d167f11306c2532ffaee2fcd3d8bc05cb288bef9d2c3ef`. From the repository with Node 24, define `SDK_TGZ` and `UPSTREAM_CONTAINER_DIST` as absolute paths. Use a new private `STAGING` directory, never an existing profile:

```sh
printf '%s  %s\n' ad8f6bf079b617c769d167f11306c2532ffaee2fcd3d8bc05cb288bef9d2c3ef "$SDK_TGZ" | shasum -a 256 -c
node experiments/self-runtime/seed.mjs "$UPSTREAM_CONTAINER_DIST" "$STAGING/fixture" --individual-entry
cp experiments/self-runtime/probe-individual-entry.mjs "$STAGING/"
ADAPTERS="$PWD/src/adapters"
(cd "$STAGING" && npm install --offline --ignore-scripts --engine-strict --no-audit --no-fund "$SDK_TGZ" \
  && node probe-individual-entry.mjs "$STAGING/fixture" "$ADAPTERS")
```

The fixture preauthorizes two identities plus one unused creation slot, scoped task history, and a test credential. The actual SDK and service validate create/preview/select/clear, two sessions' literal text/source recall after restart, pinned late reply, clean-route responses and rejects. Dialog gestures and transcript events are synthetic, not sent by a real UI. The probe does not claim provider delivery or model use.

## Real SDK-host rehearsal (not TUI acceptance)

In a separate fresh private staging directory, set `SDK_TGZ` to the private `@self-model/runtime-sdk@0.2.0` package from [self-model PR #75](https://github.com/zuohaisu/self-model/pull/75), head `75814fbef53fd26ddb4d4d04647afab9fbfadb91`. Verify SHA-256 `c5dd76b8105b98ee182b55f5b35cd1a534fa0401c6d89fca3359f535aab76b04`. Seed a new entry fixture as above using the compiled upstream build from that revision. With Node 24 and pnpm on `PATH`, set `DSH_DIST` to the absolute directory of the installed DSH package. Use the package-name imports by copying the two test-only driver files beside the isolated profile's dependencies. The fixture disables the production `ai-soul` activation in this profile and supplies the host bridge itself; this is not a proposed deployment.

```sh
PLUGIN_TGZ="$STAGING/$(npm pack --ignore-scripts --pack-destination "$STAGING")"
mkdir -m 700 "$STAGING/home"
HOME="$STAGING/home" DSH_HOME="$STAGING/dsh" dsh plugin --profile sdk-minimal add --offline \
  "$PLUGIN_TGZ" "$SDK_TGZ"
cp experiments/self-runtime/{entry-host,entry-host-fixture}.mjs "$STAGING/dsh/profiles/sdk-minimal/"
(cd "$STAGING" && node dsh/profiles/sdk-minimal/entry-host.mjs "$DSH_DIST")
```

The driver owns two logical windows, calls the standard DSH `session/prompt` on the selected root, and deliberately holds a scripted reply open across the A → B switch. The SDK app writes real DSH v4 JSONL. The driver tests matching provider context hashes, two user inputs with original references after Runtime restart, one new clean session for B, one clean ordinary session after removal, and a late reply captured using A's original round. Bound rounds finish only after flush, matching receipts and retaining the original reply references. After separately restarting DSH and Runtime, the fixture invokes the real DSH feedback service for A's closed reply while B is selected. The adapter maps the persisted add/correct/withdraw chain through the installed SDK, verifies original version/model/session and stable replay, and does not copy the raw feedback note. It does not wire TUI submission or prove independent user operation.

## Host boundaries observed in the earlier experiment

| Earlier user action | Observed boundary on DSH `0.2.1-rc.2` / dsh-TUI `0.17.0` | Implication if pursuing that action |
| --- | --- | --- |
| Click or type in an old window after a switch or clear | `SessionCommands.prompt()` resolves the addressed agent and invokes `agent.followup()` / `steer()`; its receipt is `{ accepted: true }` without a replacement session ID. On TUI, `TuiInputDecision` supports text replacement, handled or cancellation, not redirection; `runUserTextDecision` drops an input if its captured session changes while the hook is awaiting. The timeout/exception policy treats broken handlers as no opinion, not a closed gate. `agent/pre-step` is after inbox claim. | A supported client/host pre-enqueue route: gate the original submit, accept it once into a clean root, adopt the matching session in that window and preserve the previous running agent. It must keep attachment ownership/cancellation and fail closed. Do not reuse `/new` or suppress prompts to simulate this path. |
| Preview in the ordinary UI | The installed TUI declares `tuiDialogs` for private rendering, while `commands.execute` logs its result. This branch exercises the factory with scripted dialogs only. | Register the discoverable command with the isolated surface when the above gate is present; verify real dialogs and absence of preview data from transcript/provider, including abort. |
| Leave or edit feedback for a completed A turn after changing selection to B | SDK 0.2.0 (#74) accepts feedback exclusively under the original reply reference and original authorization. The rehearsal verified it using real DSH records after restart. | In the normal host, retain reply references durably before finishing their rounds and run capture on the original transcript's feedback notifications, including cold sessions. Do not keep rounds open indefinitely or attribute feedback to B. Replies captured without a #74 reference are not migrated. |

### Prior private TUI experiment proposal (not approved)

Automatic handoff, selection and removal of individuals are outside the current plugin default. The following proposal describes the earlier multi-individual flow; it is not an active plan to modify TUI.

Use a private isolated source copy of dsh-TUI `v0.17.0` (`103834cb1000a84569a71646fec7162f18a058c8`), not the installed copy or an upstream branch. Put the opt-in, awaited route in the DSH channel's input delivery path before inbox submission. Reuse the channel's own session prepare/adopt lifecycle, but leave a replaced agent parked until its pending turn settles; ordinary `/new` is not this operation. If route, adoption or acknowledgement is uncertain, preserve the input and do not replay against an old or new session automatically. Verify that attachment-bearing input is either handled under its real ownership semantics or explicitly rejected with the draft retained. No changes to the DSH core protocol are assumed: the private SDK-app rehearsal demonstrated that a host owner can select a clean root and send the original submit to that root using the existing DSH prompt operation.

The four-code rehearsal remains evidence for the previous routing scope. It does not replace [current single-individual acceptance](decisions/2026-11-26-dsh-environment-individual-selection.md#当前验收) and does not authorize deployment.
