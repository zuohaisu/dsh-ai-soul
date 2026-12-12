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
const text = `fixture context {{not-interpolated}}\nQuery: ${hash(JSON.stringify('synthetic input'))}\n`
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
async function fixture(t, dir, { getContext: compile = async () => context, flush = async () => true, bind = async () => binding, append, onEmit } = {}) {
  if (!dir) { dir = await mkdtemp(join(tmpdir(), 'self-runtime-test-')); t.after(() => rm(dir, { recursive: true, force: true })) }
  const on = new Map(), emitted = [], observed = [], calls = [], commands = [], compiled = []
  const ctx = {
    on: (name, fn) => on.set(name, fn), sessions: { flush }, commands: { register: command => commands.push(command) },
    emit(name, payload) { emitted.push({ name, payload }); onEmit?.(name, payload) },
  }
  const client = {
    async bindSession(s) { calls.push(s); return bind(s) },
    async getContext(handle, query) { compiled.push({ handle, query }); return compile(handle, query) },
    async appendObservations(_handle, observations) {
      observed.push(...observations)
      return append ? append(observations) : { receipts: observations.map(({ event }) => ({ status: 'persisted', receiptRef: receipt(event) })) }
    },
    close() {},
  }
  mountSelfRuntime(ctx, cfg, dir, client)
  t.after(() => on.get('dispose')())
  return { on, emitted, observed, dir, calls, commands, compiled }
}

const userMessage = text => ({ source: { kind: 'user' }, content: [{ type: 'text', text }] })
const next = async () => ({ kind: 'enter' })
const admit = (f, agent, text, turn = 1) => f.on.get('agent/pre-step')({ agent, messages: [userMessage(text)], turn }, next)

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
  assert.equal(agent.sections[0].text(), '')
  assert.deepEqual(f.compiled, [])
  log.push(human(0))
  assert.deepEqual(await admit(f, agent, 'synthetic input'), { kind: 'enter' })
  assert.deepEqual(f.compiled, [{ handle: binding.handle, query: 'synthetic input' }])
  assert.equal(agent.sections[0].text(), text)
  assert.equal(agent.sections[0].interpolate, false)
  assert.equal(agent.sections[0].required, true)
  log.splice(0, log.length, event(0, 'turn/start', { turn: 1 }), human(1),
    event(2, 'user/message', { source: { kind: 'runtime-context', sections: [{ name: context.section, text }] }, content: [] }), assistant(3))
  assert.equal(f.on.get('session/event')(agent.session, log.at(-1)), undefined)
  assert.equal(f.observed.length, 0)
  release()
  await within(() => receiptEvents(f).length === 2)
  assert.equal(flushed, true)
  assert.deepEqual(receiptEvents(f).map(x => x.seq), [1, 3])
  assert.equal(f.observed[1].previousEventId, f.observed[0].event.eventId)
  const report = JSON.parse((await f.commands[0].handler({ session: agent.session })).text)
  assert.equal(report.admittedSeq, 2)
  assert.equal(report.providerDelivery, 'unobserved')
  assert.equal(report.modelUse, 'unverified')
  const restored = await fixture(t, f.dir)
  const replay = getAgent({ ...header, delegationDepth: 0 }, log)
  await restored.on.get('agent/created')({ agent: replay })
  assert.deepEqual(restored.compiled, [{ handle: binding.handle, query: 'synthetic input' }])
  assert.equal(replay.sections[0].text(), text)
  assert.deepEqual(await admit(restored, replay, 'synthetic continuation'), { kind: 'enter' })
  assert.deepEqual(restored.compiled, [{ handle: binding.handle, query: 'synthetic input' }, { handle: binding.handle, query: 'synthetic input' }])
  await within(() => receiptEvents(restored).length === 2)
  assert.deepEqual(restored.observed, f.observed)
  assert.deepEqual(receiptEvents(restored), receiptEvents(f))
})

test('first user input admits the only compilation, before the first provider step', async (t) => {
  let queries = 0
  const f = await fixture(t, undefined, { getContext: async (_handle, query) => { queries++; return { ...context, context: { ...context.context, text: `${text}:${query}`, hash: hash(`${text}:${query}`) } } } })
  const agent = getAgent()
  await f.on.get('agent/created')({ agent })
  assert.equal(queries, 0)
  assert.equal(agent.sections[0].text(), '')
  const report = JSON.parse((await f.commands[0].handler({ session: agent.session })).text)
  assert.equal(report.compiledHash, null)
  assert.equal(report.deliveryRef, null)

  // Nothing to recall: no input in this step must not compile an empty query.
  assert.deepEqual(await f.on.get('agent/pre-step')({ agent, messages: [{ source: { kind: 'runtime-context' }, content: [] }], turn: 1 }, next), { kind: 'enter' })
  assert.equal(queries, 0)

  const messages = [userMessage('synthetic first input'), { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'quoted host data' }] }]
  assert.deepEqual(await f.on.get('agent/pre-step')({ agent, messages, turn: 1 }, next), { kind: 'enter' })
  assert.deepEqual(f.compiled, [{ handle: binding.handle, query: 'synthetic first input' }])
  assert.equal(agent.sections[0].text(), `${text}:synthetic first input`)
  assert.deepEqual(await f.on.get('agent/pre-step')({ agent, messages: [userMessage('synthetic second step')], turn: 1 }, next), { kind: 'enter' })
  assert.deepEqual(await f.on.get('agent/pre-step')({ agent, messages: [userMessage('synthetic later turn')], turn: 2 }, next), { kind: 'enter' })
  assert.equal(queries, 3)
  assert.deepEqual(f.compiled, Array(3).fill({ handle: binding.handle, query: 'synthetic first input' }))
  assert.equal(agent.sections[0].text(), `${text}:synthetic first input`)
})

test('a refused first-turn compilation dispatches no provider step and may retry', async (t) => {
  let fail = true
  const f = await fixture(t, undefined, { getContext: async () => { if (fail) throw new Error('FORBIDDEN with /private/path'); return context } })
  const agent = getAgent()
  await f.on.get('agent/created')({ agent })
  assert.deepEqual(await admit(f, agent, 'synthetic denied'), { kind: 'reject' })
  assert.equal(agent.sections[0].text(), '')
  assert.ok(!f.emitted.some(x => x.name.endsWith('-generated')))
  fail = false
  assert.deepEqual(await admit(f, agent, 'synthetic allowed'), { kind: 'enter' })
  assert.equal(agent.sections[0].text(), text)
  assert.equal(f.compiled.at(-1).query, 'synthetic allowed')
})

test('restart rebuilds the first-turn query from the persisted transcript', async (t) => {
  const first = await fixture(t)
  await first.on.get('agent/created')({ agent: getAgent() })
  const sectionText = query => `Individual context v1\nQuery: ${hash(JSON.stringify(query))}\n`
  const transcript = (section, input = 'synthetic input') => [
    event(0, 'agent/inbox/spliced', { inserted: [{ id: 'm1', source: { kind: 'user' }, content: [{ type: 'text', text: input }] }] }),
    event(1, 'turn/start', { turn: 1 }),
    event(2, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: input }], id: 'm1' }),
    ...(section ? [event(3, 'user/message', { source: { kind: 'runtime-context', sections: [{ name: 'self-runtime:individual', text: section }] }, content: [] })]
      : [event(3, 'step/start', { turn: 1, step: 1 })]),
    event(4, 'assistant/message', { message: { id: 'a1', content: [{ type: 'text', text: 'synthetic answer' }] } }),
    event(5, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]
  const contextFor = query => ({ ...context, context: { ...context.context, text: `${text}:${query}`, hash: hash(`${text}:${query}`) } })
  const cases = [
    ['current first-turn query', sectionText('synthetic input'), 'synthetic input'],
    ['legacy empty-query section', sectionText(''), ''],
    ['failed before the first section', null, 'synthetic input'],
  ]
  for (const [name, persisted, expected] of cases) {
    const g = await fixture(t, first.dir, { getContext: async (_handle, query) => contextFor(query) })
    const agent = getAgent(header, transcript(persisted))
    await g.on.get('agent/created')({ agent })
    assert.deepEqual(g.compiled, [{ handle: binding.handle, query: expected }], name)
    assert.equal(agent.sections[0].text(), `${text}:${expected}`, name)
    await g.on.get('dispose')()
  }
  const twoTurns = section => [
    event(0, 'agent/inbox/spliced', { inserted: [{ id: 'e0', source: { kind: 'user' }, content: [{ type: 'text', text: '' }] }] }),
    event(1, 'turn/start', { turn: 1 }),
    event(2, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '' }], id: 'e0' }),
    event(3, 'step/start', { turn: 1, step: 1 }),
    event(4, 'assistant/message', { message: { id: 'a0', content: [{ type: 'text', text: 'synthetic answer' }] } }),
    event(5, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    event(6, 'agent/inbox/spliced', { inserted: [{ id: 'e1', source: { kind: 'user' }, content: [{ type: 'text', text: 'synthetic input' }] }] }),
    event(7, 'turn/start', { turn: 2 }),
    event(8, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'synthetic input' }], id: 'e1' }),
    ...(section ? [event(9, 'user/message', { source: { kind: 'runtime-context', sections: [{ name: 'self-runtime:individual', text: section }] }, content: [] })]
      : [event(9, 'step/start', { turn: 2, step: 1 })]),
    event(10, 'assistant/message', { message: { id: 'a1', content: [{ type: 'text', text: 'synthetic answer' }] } }),
    event(11, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ]
  for (const [name, section] of [['section in the first non-empty turn', sectionText('synthetic input')], ['no section', null]]) {
    const g = await fixture(t, first.dir, { getContext: async (_handle, query) => contextFor(query) })
    await g.on.get('agent/created')({ agent: getAgent(header, twoTurns(section)) })
    assert.deepEqual(g.compiled, [{ handle: binding.handle, query: 'synthetic input' }], name)
    await g.on.get('dispose')()
  }
  for (const [name, persisted] of [['missing query evidence', 'persisted section without a query line'],
    ['mismatched query evidence', sectionText('a different query')]]) {
    const g = await fixture(t, first.dir, { getContext: async (_handle, query) => contextFor(query) })
    const agent = getAgent(header, transcript(persisted))
    await assert.rejects(g.on.get('agent/created')({ agent }), /refuses recovery/, name)
    assert.equal(agent.sections.length, 0, name)
    assert.deepEqual(g.compiled, [], name)
    assert.ok(!g.emitted.some(x => x.name.endsWith('-generated')), name)
    await g.on.get('dispose')()
  }
  // A section compiled in a later step of turn 1 must recover that step's input.
  const laterStep = [
    event(0, 'agent/inbox/spliced', { inserted: [{ id: 'i0', source: { kind: 'user' }, content: [{ type: 'text', text: '' }] }] }),
    event(1, 'turn/start', { turn: 1 }),
    event(2, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '' }], id: 'i0' }),
    event(3, 'step/start', { turn: 1, step: 1 }),
    event(4, 'request/header', { header: { config: { provider: 'synthetic-fixture', model: 'scripted' } } }),
    event(5, 'assistant/message', { message: { id: 'a0', content: [{ type: 'text', text: 'synthetic answer' }] } }),
    event(6, 'agent/inbox/spliced', { inserted: [{ id: 'm1', source: { kind: 'user' }, content: [{ type: 'text', text: 'synthetic input' }] }] }),
    event(7, 'step/start', { turn: 1, step: 2 }),
    event(8, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'synthetic input' }], id: 'm1' }),
    event(9, 'user/message', { source: { kind: 'runtime-context', sections: [{ name: 'self-runtime:individual', text: sectionText('synthetic input') }] }, content: [] }),
    event(10, 'request/header', { header: { config: { provider: 'synthetic-fixture', model: 'scripted' } } }),
    event(11, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]
  const g = await fixture(t, first.dir, { getContext: async (_handle, query) => contextFor(query) })
  await g.on.get('agent/created')({ agent: getAgent(header, laterStep) })
  assert.deepEqual(g.compiled, [{ handle: binding.handle, query: 'synthetic input' }])
  await g.on.get('dispose')()
  // A source present in an old section but absent from the current compile is stale.
  const ref = 'experience:synthetic-individual:7e54e5a357891acd8dfaaad1123ab6ef164bf708c1b8b2cacd90fbbb6bce3fd0 @ {"namespace":"app-a","sessionId":"s","seq":0}'
  const entry = { confidence: 1, id: 'observation-old', individualId: 'synthetic-individual', relevance: 1,
    source: { kind: 'experience', ref }, text: '[Recorded observation; not verified fact] old source text' }
  const entryLine = `CONTEXT "memory:observation-old" => ${JSON.stringify(entry)}\n`
  const staleSection = `${sectionText('synthetic input')}${entryLine}`
  const withRef = query => { const value = `${text}:${query}\n${entryLine}`; return { ...context, context: { ...context.context, text: value, hash: hash(value) } } }
  const stale = await fixture(t, first.dir, { getContext: async (_handle, query) => contextFor(query) })
  const staleAgent = getAgent(header, transcript(staleSection))
  await stale.on.get('agent/created')({ agent: staleAgent })
  assert.deepEqual(await admit(stale, staleAgent, 'synthetic next input'), { kind: 'reject' })
  assert.equal(staleAgent.sections[0].text(), `${text}:synthetic input`)
  assert.ok(stale.emitted.some(x => x.name.endsWith('-failure') && x.payload.phase === 'reauthorization'))
  await stale.on.get('dispose')()
  const trusted = await fixture(t, first.dir, { getContext: async (_handle, query) => withRef(query) })
  const trustedAgent = getAgent(header, transcript(staleSection))
  await trusted.on.get('agent/created')({ agent: trustedAgent })
  assert.deepEqual(await admit(trusted, trustedAgent, 'synthetic next input'), { kind: 'enter' })
  await trusted.on.get('dispose')()
  // The guard must not trust the resume-time display text after a later revocation.
  let revoked = false
  const dynamic = await fixture(t, first.dir, { getContext: async (_handle, query) => revoked ? contextFor(query) : withRef(query) })
  const dynamicAgent = getAgent(header, transcript(staleSection))
  await dynamic.on.get('agent/created')({ agent: dynamicAgent })
  revoked = true
  assert.deepEqual(await admit(dynamic, dynamicAgent, 'synthetic after revoke'), { kind: 'reject' })
  assert.ok(dynamic.emitted.some(x => x.name.endsWith('-failure') && x.payload.phase === 'reauthorization'))
  await dynamic.on.get('dispose')()
  // Same ref with changed body is not confirmed either.
  const changedLine = `CONTEXT "memory:observation-old" => ${JSON.stringify({ ...entry, text: '[Recorded observation; not verified fact] changed source text' })}\n`
  const changed = await fixture(t, first.dir, { getContext: async (_handle, query) => {
    const value = `${text}:${query}\n${changedLine}`
    return { ...context, context: { ...context.context, text: value, hash: hash(value) } }
  } })
  const changedAgent = getAgent(header, transcript(staleSection))
  await changed.on.get('agent/created')({ agent: changedAgent })
  assert.deepEqual(await admit(changed, changedAgent, 'synthetic changed body'), { kind: 'reject' })
  await changed.on.get('dispose')()
  // A spliced-only first turn (rejected before DSH appended user/message) still recovers the input.
  const h = await fixture(t, first.dir, { getContext: async (_handle, query) => contextFor(query) })
  const spliced = [event(0, 'agent/inbox/spliced', { inserted: [{ id: 'm1', source: { kind: 'user' }, content: [{ type: 'text', text: 'spliced input' }] }] }),
    event(1, 'turn/start', { turn: 1 }), event(2, 'turn/end', { turn: 1, reason: { kind: 'completed' } })]
  await h.on.get('agent/created')({ agent: getAgent(header, spliced) })
  assert.deepEqual(h.compiled, [{ handle: binding.handle, query: 'spliced input' }])
})

test('restart re-authorizes before registering context and fails closed when the grant is gone', async (t) => {
  const first = await fixture(t)
  await first.on.get('agent/created')({ agent: getAgent() })
  for (const code of ['FORBIDDEN', 'DEVICE_REVOKED']) {
    const g = await fixture(t, first.dir, { bind: async () => { throw Object.assign(new Error(code), { code }) } })
    const agent = getAgent(header, [event(0, 'turn/start', { turn: 1 }), human(1), assistant(2), event(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } })])
    await assert.rejects(g.on.get('agent/created')({ agent }), new RegExp(code))
    assert.equal(agent.sections.length, 0)
    assert.deepEqual(g.compiled, [])
    assert.ok(!g.emitted.some(x => x.name.endsWith('-generated')))
    await g.on.get('dispose')()
  }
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
  assert.equal(fresh.sections[0].text(), '')
  assert.deepEqual(await admit(g, fresh, 'synthetic fresh input'), { kind: 'enter' })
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
  assert.deepEqual(await admit(f, agent, 'synthetic input'), { kind: 'enter' })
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
  assert.deepEqual(await admit(f, agent, 'synthetic input'), { kind: 'enter' })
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
