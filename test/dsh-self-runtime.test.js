import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { apply } from '../src/index.js'
import { mountSelfRuntime, validateSelfRuntimeConfig } from '../src/adapters/self-runtime.js'
import { hash, isDshRoot, projectDshObservations } from '../src/adapters/self-runtime-events.js'

const cfg = { mode: 'synthetic', profileId: 'test-profile', runtimeDir: '/synthetic/runtime', hostStateDir: '/synthetic/dsh', individualId: 'test-person', namespace: 'test-dsh', taskId: 'test-task', branchId: 'main' }
const token = 'c'.repeat(64)
const binding = { handle: 'a'.repeat(64), commitVersion: 'b'.repeat(64), individualVersion: 'c'.repeat(64), recallVersion: 'd'.repeat(64), capabilities: ['getContext', 'appendObservations'] }
const text = 'fixture context {{not-interpolated}}'
const context = { delivery: 'unobserved', section: 'self-runtime:individual', commitVersion: binding.commitVersion, recallVersion: binding.recallVersion, deliveryRef: 'e'.repeat(64), context: { text, individualId: cfg.individualId, individualVersion: binding.individualVersion, hash: hash(text) } }
const header = { id: 'dsh-root', version: 4, createdAt: 0, isSeeded: false }
const getAgent = (sessionHeader = header, journal = []) => {
  const sections = []
  return { session: { id: sessionHeader.id, header: sessionHeader, snapshotEvents: () => [...journal] }, sections, ctx: { systemPrompt: { context: x => sections.push(x) } } }
}
const event = (seq, type, data, extra = {}) => ({ seq, time: 42, type, data, ...extra })
const human = seq => event(seq, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'synthetic input' }] })
const assistant = seq => event(seq, 'assistant/message', { message: { id: `s${seq}`, content: [{ type: 'text', text: 'synthetic answer' }] } })
const receipt = e => `experience:${e.individualId}:${hash(JSON.stringify({ eventId: e.eventId, namespace: e.namespace }))}`
const receiptEvents = f => f.emitted.filter(x => x.name.endsWith('-receipt')).map(x => x.payload)

async function within(fn) {
  for (let i = 0; i < 200; i++) { if (fn()) return; await sleep(5) }
  assert.fail('asynchronous capture did not settle')
}
async function fixture(t, dir, { getContext = async () => context, flush = async () => true, bind = async () => binding, append, onEmit } = {}) {
  if (!dir) { dir = await mkdtemp(join(tmpdir(), 'self-runtime-test-')); t.after(() => rm(dir, { recursive: true, force: true })) }
  const on = new Map(), emitted = [], observed = [], calls = [], commands = []
  const ctx = {
    on: (name, fn) => on.set(name, fn), sessions: { flush }, commands: { register: command => commands.push(command) },
    emit(name, payload) { emitted.push({ name, payload }); onEmit?.(name, payload) },
  }
  const client = {
    async bindSession(s) { calls.push(s); return bind(s) }, getContext,
    async appendObservations(_handle, observations) {
      observed.push(...observations)
      return append ? append(observations) : { receipts: observations.map(({ event }) => ({ status: 'persisted', receiptRef: receipt(event) })) }
    },
    close() {},
  }
  mountSelfRuntime(ctx, cfg, dir, client)
  t.after(() => on.get('dispose')())
  return { on, emitted, observed, dir, calls, commands }
}

test('synthetic enablement requires a scoped fixture credential and never enters the legacy store', async () => {
  const { token: validated } = validateSelfRuntimeConfig({ selfRuntime: cfg }, { DSH_SOUL_SELF_RUNTIME_TOKEN: token })
  assert.equal(validated, token)
  assert.throws(() => validateSelfRuntimeConfig({ selfRuntime: cfg }, {}), /requires DSH_SOUL_SELF_RUNTIME_TOKEN/)
  assert.throws(() => validateSelfRuntimeConfig({ selfRuntime: { ...cfg, mode: 'real' } }, {}), /explicit synthetic/)
  let touched = false
  const ctx = { systemPrompt: { context() { touched = true } }, on() { touched = true }, emit() { touched = true } }
  await assert.rejects(apply(ctx, { selfRuntime: cfg, soulId: 'legacy', storeDir: '/synthetic/legacy' }), /cannot be combined/)
  assert.equal(touched, false)
})

test('flush is a prerequisite; receipts are ordered, provider status stays unobserved, and replay is stable', async (t) => {
  let flushed = false, release
  const gate = new Promise(resolve => { release = resolve })
  const log = [], agent = getAgent(header, log)
  const f = await fixture(t, undefined, { flush: async () => { await gate; flushed = true; return true } })
  await f.on.get('agent/created')({ agent })
  assert.deepEqual(f.calls, [{ individualId: cfg.individualId, namespace: cfg.namespace, sessionId: 'dsh-root', taskId: cfg.taskId, branchId: cfg.branchId }])
  assert.equal(agent.sections[0].text(), text)
  assert.equal(agent.sections[0].interpolate, false)
  assert.equal(agent.sections[0].required, true)
  log.push(human(0), event(1, 'user/message', { source: { kind: 'runtime-context', sections: [{ name: context.section, text }] }, content: [] }), assistant(2))
  assert.equal(f.on.get('session/event')(agent.session, log.at(-1)), undefined)
  assert.equal(f.observed.length, 0)
  release()
  await within(() => receiptEvents(f).length === 2)
  assert.equal(flushed, true)
  assert.deepEqual(receiptEvents(f).map(x => x.seq), [0, 2])
  assert.equal(f.observed[1].previousEventId, f.observed[0].event.eventId)
  const report = JSON.parse((await f.commands[0].handler({ session: agent.session })).text)
  assert.equal(report.admittedSeq, 1)
  assert.equal(report.providerDelivery, 'unobserved')
  assert.equal(report.modelUse, 'unverified')
  const restored = await fixture(t, f.dir)
  const replay = getAgent({ ...header, delegationDepth: 0 }, log)
  await restored.on.get('agent/created')({ agent: replay })
  await within(() => receiptEvents(restored).length === 2)
  assert.deepEqual(restored.observed, f.observed)
  assert.deepEqual(receiptEvents(restored), receiptEvents(f))
})

test('fork, child, earlier legacy history and unauthorized scope cannot register context or write experiences', async (t) => {
  const f = await fixture(t, undefined, { bind: async () => { throw new Error('FORBIDDEN') } })
  for (const meta of [{ isSeeded: true, parentSession: 'parent' }, { origin: 'subagent', delegationDepth: 1 }, { delegationDepth: 2 }, { version: 3 }]) {
    const agent = getAgent({ ...header, ...meta })
    assert.equal(isDshRoot(agent.session), false)
    await f.on.get('agent/created')({ agent })
    assert.equal(agent.sections.length, 0)
  }
  await assert.rejects(f.on.get('agent/created')({ agent: getAgent(header, [human(0)]) }), /retrospective binding/)
  await assert.rejects(f.on.get('agent/created')({ agent: getAgent(header, [event(0, 'agent/inbox/spliced', { inserted: [{ source: { kind: 'user' } }] })]) }), /retrospective binding/)
  assert.equal(f.calls.length, 0)
  const agent = getAgent()
  await assert.rejects(f.on.get('agent/created')({ agent }), /FORBIDDEN/)
  assert.equal(f.observed.length, 0)
  assert.equal(agent.sections.length, 0)
  assert.deepEqual(await readdir(f.dir), [])
})

test('restore rejects a changed version; a fresh session can accept a newly effective commit', async (t) => {
  const f = await fixture(t)
  await f.on.get('agent/created')({ agent: getAgent() })
  const newer = { ...binding, individualVersion: 'f'.repeat(64), commitVersion: '1'.repeat(64) }
  const updated = { ...context, commitVersion: newer.commitVersion, context: { ...context.context, individualVersion: newer.individualVersion } }
  const g = await fixture(t, f.dir, { bind: async () => newer, getContext: async () => updated })
  await assert.rejects(g.on.get('agent/created')({ agent: getAgent() }), /pinned binding changed/)
  const fresh = getAgent({ ...header, id: 'fresh-dsh' })
  await g.on.get('agent/created')({ agent: fresh })
  assert.equal(fresh.sections.length, 1)
  assert.equal(g.emitted.find(x => x.name.endsWith('-generated')).payload.commitVersion, newer.commitVersion)
})

test('the last notification at capture completion is drained without another event', async (t) => {
  const log = [], agent = getAgent(header, log)
  const f = await fixture(t, undefined, { onEmit(name, payload) {
    if (name !== 'ai-soul/self-runtime-capture' || payload.capturedThrough !== -1 || log.length) return
    // The first hop lets the drain exit; the second lands before a chained Promise.finally would run.
    queueMicrotask(() => queueMicrotask(() => {
      log.push(human(0))
      f.on.get('session/event')(agent.session, log[0])
    }))
  } })
  await f.on.get('agent/created')({ agent })
  await within(() => f.emitted.some(({ name, payload }) => name === 'ai-soul/self-runtime-capture' && payload.capturedThrough === 0))
  assert.equal(f.observed.length, 1)
  assert.deepEqual(receiptEvents(f), [{ sessionId: agent.session.id, seq: 0, type: 'user/message', receiptRef: receipt(f.observed[0].event) }])
  const report = JSON.parse((await f.commands[0].handler({ session: agent.session })).text)
  assert.equal(report.capturedThrough, 0)
  assert.equal(report.failure, null)
})

test('capture failure does not advance without matching receipts; later notification retries original evidence', async (t) => {
  let flushOK = false, appendOK = false
  const log = [], agent = getAgent(header, log)
  const f = await fixture(t, undefined, { flush: async () => flushOK, append: events => ({ receipts: events.map(({ event }) => appendOK ? { status: 'persisted', receiptRef: receipt(event) } : { status: 'persisted', receiptRef: 'unknown' }) }) })
  const report = async () => JSON.parse((await f.commands[0].handler({ session: agent.session })).text)
  await f.on.get('agent/created')({ agent })
  log.push(human(0))
  await sleep(30)
  assert.equal((await report()).status, 'failed')
  assert.equal(f.observed.length, 0)
  flushOK = true
  f.on.get('session/event')(agent.session, log[0])
  await within(() => f.observed.length === 1)
  assert.equal((await report()).capturedThrough, -1)
  assert.equal(receiptEvents(f).length, 0)
  appendOK = true
  f.on.get('session/event')(agent.session, log[0])
  await within(() => receiptEvents(f).length === 1)
  assert.deepEqual(f.observed[0], f.observed[1])
  assert.equal((await report()).status, 'captured')
})

test('stock TUI permission bootstrap stays in the transcript, not in Runtime observations', () => {
  const scope = { ...cfg, sessionId: header.id, individualVersion: binding.individualVersion }
  const events = [event(0, 'permission/preset', { preset: 'workspace-write' }), event(1, 'sandbox/mode', { mode: 'workspace-write' }),
    event(2, 'approval/policy', { policy: 'ask' }), human(3), assistant(4)]
  assert.deepEqual(projectDshObservations(events, scope).map(row => [row.seq, row.observation.event.kind]), [[3, 'input'], [4, 'claim']])
  assert.throws(() => projectDshObservations([events[0], { ...events[1], seq: 3 }], scope), /noncontiguous/)
})

test('tool repair preserves unknown; feedback edits and withdrawal share original source; unknown events fail closed', () => {
  const scope = { ...cfg, sessionId: header.id, individualVersion: binding.individualVersion }
  const message = { source: { kind: 'tool', callId: 'absent' }, toolCallId: 'absent', content: [{ type: 'text', text: 'must not become known' }] }
  const events = [human(0), event(1, 'tool/result', { turn: 1, step: 1, error: { code: 'TOOL_NOT_STARTED' }, message }), assistant(2),
    event(3, 'feedback/message-put', { sessionId: header.id, item: { messageId: 's2', rating: 'positive', note: 'fixture note' } }),
    event(4, 'feedback/message-put', { sessionId: header.id, item: { messageId: 's2', rating: 'negative' } }),
    event(5, 'feedback/message-delete', { sessionId: header.id, messageId: 's2' })]
  const mapped = projectDshObservations(events, scope).map(x => x.observation.event)
  assert.equal(mapped[1].text, null)
  assert.deepEqual(mapped.slice(3).map(e => e.kind), ['feedback', 'correction', 'withdrawal'])
  assert.equal(JSON.parse(mapped[3].text).note, 'fixture note')
  assert.equal(mapped[4].target.key, receipt(mapped[3]).split(':').at(-1))
  assert.equal(mapped[5].target.key, receipt(mapped[4]).split(':').at(-1))
  assert.throws(() => projectDshObservations([human(1)], scope), /noncontiguous/)
  assert.throws(() => projectDshObservations([...events, event(6, 'unknown/ext', {})], scope), /unsupported DSH event/)
})
