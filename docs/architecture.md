# DSH plugin architecture

The DSH package root exports `name`, `inject` and `apply`. Its bundle patch registers `ai-soul`. The [configuration boundary](adr/0006-retire-legacy-soul.md) rejects retired profiles before starting work. Valid configurations delegate to the [Self Runtime adapter](../src/adapters/self-runtime.js), which loads the private SDK installed in the profile. The Web client is exposed through `dsh-ai-soul/client`.

## Ownership and data flow

1. DSH retains the original session transcript. The adapter binds an eligible root to the individual authorized by Self Runtime and checks compiled context before host delivery.
2. The adapter projects flushed transcript events into source-linked observations and sends them to Self Runtime. Durable receipts determine the acknowledged boundary. Self Runtime owns canonical individual state and authorization.
3. DSH host metadata is private and separate from the Runtime directory. Reattaching a session verifies the recorded binding, scope and versions. The [per-turn recovery decision](adr/0005-capture-failure-recovery.md) defines the capture failure boundary.
4. The single-individual Web endpoint projects the verified current binding into the conversation header. See [the label decision](adr/0004-web-session-individual-label.md).

The [isolated DSH guide](self-runtime-dsh.md) records the explicit-binding and single-individual modes and their verification procedures.
