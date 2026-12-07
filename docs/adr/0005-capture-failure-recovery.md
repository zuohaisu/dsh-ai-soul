# ADR 0005: Capture failure recovers per turn instead of poisoning session admission

Accepted recovery boundary for [#440](https://github.com/zuohaisu/dsh-ai-soul/issues/440). Extends [ADR 0003](0003-single-individual-dsh-profile.md); it does not relax the unique authorized grant, DSH flush, matching receipts or the original reply/source boundaries.

## Context

`synthetic-single` admitted exactly one turn per DSH session. Two independent defects produced that:

1. **Root cause.** `projectDshObservations` refused every durable DSH event type outside a narrow whitelist. The installed harness also appends log-only audit, UI-state and transport bookkeeping inside an ordinary tool turn (`approval/asked`, `approval/decided`, `todo/write`, `hook/*`, `llm/retry*`, `plan/mode`, `workspace/changes`, `agent-preset/selected`). One such event aborted the whole turn's settlement.
2. **Lock.** `notify()` set a single sticky `state.failed` on any capture failure, and `agent/pre-step` treated it as a permanent gate while re-running the identical prefix. A deterministic refusal therefore could never recover, and each later turn ended `blocked` with zero steps.

Both `catch` blocks discarded the exception, so the failing step was not locatable from service logs.

## Decision

- Host log-only bookkeeping is not an observation about the individual. The projection skips the verified set above and still refuses any type it does not interpret; unknown events are never silently reinterpreted.
- A refusal is **skippable only when this adapter raised it itself, before the first Runtime write** (`CaptureRefusal.skipTurn`): transcript shape, settlement scope, turn boundary, missing human input. Such a turn's round is explicitly finished, its boundary is durably recorded as `uncaptured` in the private host metadata directory, and the failure is reported with its turn and seq range. Later settlements omit exactly that recorded range, because settlement projects the whole prefix. No receipt is invented and the turn's experience is deliberately not captured.
- Everything else stays fail-closed and retryable, and still gates admission: unconfirmed DSH flush, mismatched or missing receipts, unrecognized session/round authority, reply-retention failure, unconfirmed round finish, and any foreign SDK or storage error. A skipped turn is never used to bypass these.
- Feedback is a separate narrow port over already-closed replies. Its refusal is reported on its own phase and never gates admission of a later turn.
- Diagnostics surface only this adapter's own refusal messages, which are static host vocabulary plus a sequence number and a bounded event-type name. A foreign error collapses to one fixed constant. No session text, credential, handle, host path or raw stack is emitted.

## Consequences

An uncapturable turn loses its memory explicitly and loudly rather than silently, and the conversation continues. This is a deliberate product trade: the previous behavior lost every later turn as well. The `uncaptured` marker is narrow private host metadata, written `0600` and validated against the session identity, individual and exact boundary before it may omit anything; a stale or foreign marker is refused.

If the round cannot be confirmed finished, or the marker cannot be durably recorded, capture stays blocked and reports the real reason. A crash between those two writes can leave a closed round without a marker; replay then re-settles the same prefix and depends on `finishRound` being idempotent for an already-closed round. That SDK behavior is not asserted here, so an unconfirmed finish keeps the session blocked rather than guessing — the same fail-closed outcome as before this decision.

## Verification

`test/dsh-self-runtime-single.test.js` covers continuous multi-turn capture with an approved tool call and host bookkeeping, explicit closure and non-retry of an uncapturable boundary across reattach, flush recovery, unconfirmed receipts and permanently denied grants staying closed, unmatched feedback not blocking later turns, and diagnostics leaking no credential, handle or path.