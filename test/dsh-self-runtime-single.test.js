import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { validateSelfRuntimeConfig } from '../src/adapters/self-runtime.js'
import { mountSingleIndividual, oneAuthorizedIndividual } from '../src/adapters/self-runtime-single.js'
import { hash } from '../src/adapters/self-runtime-events.js'

const cfg = { mode: 'synthetic-single', namespace: 'dsh-single', taskId: 'fixture-task', branchId: 'main', profileId: 'fixture-profile', runtimeDir: '/synthetic/runtime', hostStateDir: '/synthetic/state' }
const allowed = { candidates: [{ individualId: 'fixture-one' }], current: 'fixture-one', generation: 1, creationSlot: null }
const token = '1'.repeat(64), hex = c => c.repeat(64)
const binding = { status: 'bound', handle: hex('a'), individualId: 'fixture-one', commitVersion: hex('b'), individualVersion: hex('c'), recallVersion: hex('d'), capabilities: ['getContext', 'appendObservations'] }
const text = 'fixture authorized context'
const ref = event => `experience:${event.individualId}:${hash(JSON.stringify({ eventId: event.eventId, namespace: event.namespace }))}`
const event = (seq, type, data) => ({ seq, type, data, time: 20 + seq })
const human = { source: { kind: 'user' }, content: [{ type: 'text', text: 'fixture marker' }] }

async function setup(t, list = allowed) {
  const dir = await mkdtemp(join(tmpdir(), 'single-dsh-test-'))
  const log = [], hooks = new Map(), rows = [], sections = [], stored = []
  const session = { id: 'fixture-root', header: { version: 4, id: 'fixture-root', isSeeded: false, createdAt: 0 }, snapshotEvents: () => [...log] }
  const agent = { session, ctx: { systemPrompt: { context: sec => sections.push(sec) } } }
  const routes = new Map()
  const web = { connection: { fetch: { register: route => { routes.set(route.path, route) } } },
    sessionPersistence: { stat: async id => id === session.id ? { header: session.header } : undefined } }
  const commands = new Map()
  const commandsService = { register: definition => commands.set(definition.name, definition) }
  const ctx = { on: (name, fn) => hooks.set(name, fn), emit: (name, row) => rows.push({ name, row }),
    inject: (services, mount) => mount(services.includes('commands')
      ? { get: key => key === 'commands' ? commandsService : undefined } : web),
    sessions: { flush: async () => true } }
  const feedback = [], persisted = new Map()
  const record = observation => {
    const receiptRef = ref(observation.event)
    if (persisted.has(receiptRef)) assert.deepEqual(persisted.get(receiptRef), observation)
    else { persisted.set(receiptRef, observation); stored.push(observation) }
    return { status: 'persisted', receiptRef }
  }
  const client = {
    async listIndividuals() { return list }, async beginRound() { return binding },
    async getContext() { return { section: 'self-runtime:individual', commitVersion: binding.commitVersion, recallVersion: binding.recallVersion, delivery: 'unobserved', deliveryRef: hex('e'), context: { text, hash: hash(text), individualId: binding.individualId, individualVersion: binding.individualVersion } } },
    async getMemoryContext() { return { retrieval: { historicalSources: [] } } },
    async appendObservations(_, entries) { return { receipts: entries.map(record) } },
    async appendRoundReply(_, { observation }) { return record(observation) },
    async appendReplyFeedback(handle, replyRef, change) {
      feedback.push({ handle, replyRef, change })
      return { status: 'persisted', receiptRef: ref({ eventId: JSON.stringify([session.id, change.source.seq]), namespace: cfg.namespace, individualId: binding.individualId }) }
    },
    async finishRound() { return null }, close() {},
  }
  mountSingleIndividual(ctx, cfg, dir, client)
  t.after(async () => { hooks.get('dispose')(); await rm(dir, { recursive: true, force: true }) })
  await hooks.get('agent/created')({ agent })
  return { agent, log, rows, sections, stored, hooks, client, ctx, feedback, routes, web, commands, dir }
}

const evidence = (f, kind) => f.rows.filter(row => row.name.endsWith(`-${kind}`)).map(row => row.row)
async function eventually(predicate) {
  for (let i = 0; i < 100; i++) { if (predicate()) return; await sleep(5) }
  assert.fail('timed out waiting for adapter work')
}
function append(f, type, data) {
  const e = event(f.log.length, type, data)
  f.log.push(e)
  f.hooks.get('session/event')(f.agent.session, e)
  return e.seq
}
function admit(f, turn, next = () => 'enter') {
  return f.hooks.get('agent/pre-step')({ agent: f.agent, messages: [human], turn }, next)
}
function attach(f) { return f.hooks.get('agent/created')({ agent: f.agent }) }
function detach(f) { return f.hooks.get('agent/disposed')({ agent: f.agent }) }
function put(f, messageId, rating) { return { sessionId: f.agent.session.id, item: { messageId, rating } } }
const reply = { message: { id: 'fixture-reply', content: [{ type: 'text', text: 'fixture answer' }] } }
async function settle(f) {
  append(f, 'turn/start', { turn: 1 })
  assert.equal(await admit(f, 1), 'enter')
  append(f, 'user/message', human)
  append(f, 'assistant/message', reply)
  const end = append(f, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  await eventually(() => evidence(f, 'capture').some(row => row.capturedThrough === end))
}

async function statusOf(f, sessionId = f.agent.session.id) {
  const route = f.routes.get('/api/ai-soul.status')
  const response = await route.fetch(new Request(`https://fixture.invalid/api/ai-soul.status?${new URLSearchParams({ sessionId })}`))
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return response.json()
}

test('Web status displays authorized receipt progress and hides data when the binding cannot be confirmed', async t => {
  const listing = { ...allowed, candidates: [{ individualId: 'fixture-one', name: 'Cedar' }] }
  const f = await setup(t, listing)
  const getContext = f.client.getContext
  f.client.getContext = async () => {
    const generated = await getContext()
    const revised = `Individual context v1\nRevision: 7\n${generated.context.text}`
    return { ...generated, context: { ...generated.context, text: revised, hash: hash(revised) } }
  }
  assert.deepEqual(await statusOf(f), { status: 'unbound' })
  await settle(f)
  const receipt = evidence(f, 'receipt').at(-1)
  assert.deepEqual(await statusOf(f), {
    status: 'bound', name: 'Cedar', individualId: 'fixture-one', generation: 1, revision: 7,
    capturedThrough: receipt.seq, pending: false, failed: false, failure: null,
  })
  assert.deepEqual(await statusOf(f, 'unknown'), { status: 'unavailable' })
  detach(f)
  const cold = await statusOf(f)
  assert.equal(cold.status, 'bound')
  assert.equal(cold.revision, null)
  assert.equal(cold.capturedThrough, null)
  listing.generation++
  assert.deepEqual(await statusOf(f), { status: 'unavailable' })
  listing.generation--
  f.web.sessionPersistence.stat = async () => ({ header: { ...f.agent.session.header, parentSession: 'fixture-parent' } })
  assert.deepEqual(await statusOf(f), { status: 'unavailable' })
})

test('Web status displays an authorized capture failure and never advances on an unconfirmed receipt', async t => {
  const f = await setup(t)
  await settle(f)
  const before = (await statusOf(f)).capturedThrough
  let rejectWrite
  f.client.appendObservations = () => new Promise((_, reject) => { rejectWrite = reject })
  append(f, 'turn/start', { turn: 2 })
  assert.equal(await admit(f, 2), 'enter')
  append(f, 'user/message', human)
  append(f, 'turn/end', { turn: 2, reason: { kind: 'completed' } })
  await eventually(() => typeof rejectWrite === 'function')
  const pending = await statusOf(f)
  assert.equal(pending.status, 'pending')
  assert.equal(pending.pending, true)
  assert.equal(pending.capturedThrough, before)
  rejectWrite(new Error('fixture storage unavailable'))
  await eventually(() => evidence(f, 'failure').some(row => row.phase === 'capture'))
  const failed = await statusOf(f)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.capturedThrough, before)
  assert.equal(failed.failure, 'receipt, authority or host persistence not confirmed')
  f.client.listIndividuals = async () => { throw new Error('fixture authorization unavailable') }
  assert.deepEqual(await statusOf(f), { status: 'unavailable' })
})

test('single mode needs no individual ID and refuses an explicitly supplied ID or legacy store', () => {
  const env = { DSH_SOUL_SELF_RUNTIME_TOKEN: token }
  assert.equal(validateSelfRuntimeConfig({ selfRuntime: cfg }, env).mode, 'synthetic-single')
  assert.throws(() => validateSelfRuntimeConfig({ selfRuntime: { ...cfg, individualId: 'fixture-one' } }, env), /explicit synthetic/)
  assert.throws(() => validateSelfRuntimeConfig({ selfRuntime: cfg, storeDir: '/legacy' }, env), /cannot be combined/)
})

test('unique selected grant is authoritative, not list order, an empty slot or an ID guessed by the plugin', async () => {
  assert.equal(await oneAuthorizedIndividual({ listIndividuals: async () => allowed }), 'fixture-one')
  for (const state of [{ ...allowed, current: null }, { ...allowed, current: 'unauthorized' }, { ...allowed, candidates: [] },
    { ...allowed, candidates: [...allowed.candidates, { individualId: 'fixture-two' }] }, { ...allowed, creationSlot: 'unused' }]) {
    await assert.rejects(oneAuthorizedIndividual({ listIndividuals: async () => state }), /one pre-provisioned/)
  }
})

test('Web label reads only the addressed durable root binding and a current matching grant', async t => {
  const list = { ...allowed, candidates: [{ individualId: 'fixture-one', name: 'Cedar' }] }
  const f = await setup(t, list)
  const route = f.routes.get('/api/ai-soul.individual-label')
  const read = async (id = f.agent.session.id) => {
    const response = await route.fetch(new Request(`https://fixture.invalid/api/ai-soul.individual-label?sessionId=${id}`))
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return response.json()
  }
  assert.equal(route.path, '/api/ai-soul.individual-label')
  assert.deepEqual(await read(), { name: null })
  let release
  f.client.beginRound = () => new Promise(resolve => { release = () => resolve(binding) })
  append(f, 'turn/start', { turn: 1 })
  const first = admit(f, 1)
  await eventually(() => typeof release === 'function')
  assert.deepEqual(await read(), { name: null })
  release()
  assert.equal(await first, 'enter')
  assert.deepEqual(await read(), { name: 'Cedar' })
  assert.deepEqual(await read('other-session'), { name: null })
  detach(f)
  assert.deepEqual(await read(), { name: 'Cedar' })
  list.candidates[0].name = null
  assert.deepEqual(await read(), { name: 'Unnamed individual' })
  list.current = null
  assert.deepEqual(await read(), { name: null })
  list.current = 'fixture-one'
  list.generation++
  assert.deepEqual(await read(), { name: null }, 'selecting the same individual again does not reauthorize the earlier session')
  list.generation--
  f.web.sessionPersistence.stat = async () => ({ header: { ...f.agent.session.header, createdAt: 9 } })
  assert.deepEqual(await read(), { name: null })
  f.web.sessionPersistence.stat = async () => { throw new Error('private storage detail') }
  assert.deepEqual(await read(), { name: null })
})

test('a denied grant cannot reach provider admission, register a body or write', async t => {
  const f = await setup(t, { ...allowed, current: null })
  f.log.push(event(0, 'turn/start', { turn: 1 }))
  assert.deepEqual(await f.hooks.get('agent/pre-step')({ agent: f.agent, messages: [human], turn: 1 }, () => assert.fail('provider gate was opened')), { kind: 'reject' })
  assert.equal(f.sections[0].text(), '')
  assert.equal(f.stored.length, 0)
  assert.ok(f.rows.some(r => r.name.endsWith('-failure') && r.row.phase === 'admission'))
})

test('authorized input uses a frozen section and captures it only after the host turn ends', async t => {
  const f = await setup(t)
  f.log.push(event(0, 'turn/start', { turn: 1 }))
  assert.equal(await f.hooks.get('agent/pre-step')({ agent: f.agent, messages: [human], turn: 1 }, () => 'enter'), 'enter')
  assert.equal(f.sections[0].text(), text)
  assert.equal(f.stored.length, 0)
  const { session } = f.agent
  f.log.push(event(1, 'user/message', human), event(2, 'user/message', { source: { kind: 'runtime-context', sections: [{ name: 'self-runtime:individual', text }] }, content: [] }),
    event(3, 'assistant/message', { message: { id: 'synthetic-answer', content: [{ type: 'text', text: 'fixture answer' }] } }), event(4, 'turn/end', { turn: 1, reason: { kind: 'completed' } }))
  f.hooks.get('session/event')(session, f.log.at(-1))
  for (let i = 0; i < 100 && !f.rows.some(r => r.name.endsWith('-capture')); i++) await sleep(5)
  assert.deepEqual(f.stored.map(x => x.event.kind), ['input', 'claim'])
  assert.equal(f.rows.find(r => r.name.endsWith('-admission'))?.row.admittedSeq, 2)
  assert.equal(f.sections[0].text(), '')
})

test('an unconfirmed DSH flush cannot write the captured input or admit the next turn', async t => {
  const f = await setup(t)
  f.log.push(event(0, 'turn/start', { turn: 1 }))
  const admit = f.hooks.get('agent/pre-step')
  assert.equal(await admit({ agent: f.agent, messages: [human], turn: 1 }, () => 'enter'), 'enter')
  f.ctx.sessions.flush = async () => false
  f.log.push(event(1, 'user/message', human), event(2, 'turn/end', { turn: 1, reason: { kind: 'completed' } }))
  f.hooks.get('session/event')(f.agent.session, f.log.at(-1))
  f.log.push(event(3, 'turn/start', { turn: 2 }))
  assert.deepEqual(await admit({ agent: f.agent, messages: [human], turn: 2 }, () => assert.fail('provider gate was opened')), { kind: 'reject' })
  assert.equal(f.stored.length, 0)
  assert.ok(f.rows.some(r => r.name.endsWith('-failure') && r.row.phase === 'capture'))
  assert.ok(!f.rows.some(r => r.name.endsWith('-receipt') || r.name.endsWith('-capture')))
})

test('a stock DSH blocked turn can be followed by first binding, including after restart', async t => {
  const f = await setup(t)
  const list = f.client.listIndividuals
  f.client.listIndividuals = async () => { throw new Error('fixture SDK temporarily unavailable') }
  append(f, 'agent/inbox/spliced', {})
  append(f, 'turn/start', { turn: 1 })
  append(f, 'agent/inbox/spliced', {})
  assert.deepEqual(await admit(f, 1, () => assert.fail('blocked work reached the provider')), { kind: 'reject' })
  detach(f)
  append(f, 'turn/end', { turn: 1, reason: { kind: 'blocked' } })
  assert.equal(f.sections[0].text(), '')
  assert.deepEqual(f.stored, [])
  await attach(f)
  f.client.listIndividuals = list
  append(f, 'turn/start', { turn: 2 })
  assert.equal(await admit(f, 2), 'enter')
  const admitted = append(f, 'user/message', human)
  append(f, 'turn/end', { turn: 2, reason: { kind: 'completed' } })
  await eventually(() => evidence(f, 'capture').length === 1)
  assert.deepEqual(evidence(f, 'receipt').map(row => row.seq), [admitted])
})

test('a blocked reason cannot authorize historical input that the host already recorded', async t => {
  const f = await setup(t)
  append(f, 'turn/start', { turn: 1 })
  append(f, 'user/message', human)
  append(f, 'turn/end', { turn: 1, reason: { kind: 'blocked' } })
  append(f, 'turn/start', { turn: 2 })
  assert.deepEqual(await admit(f, 2, () => assert.fail('unbound history was adopted')), { kind: 'reject' })
  assert.equal(f.stored.length, 0)
})

test('source recall rejects a foreign individual, namespace, mode or transcript reference before provider admission', async t => {
  const f = await setup(t)
  const key = hex('f')
  f.client.getMemoryContext = async () => ({ retrieval: { historicalSources: [key] } })
  const source = { individualId: binding.individualId, namespace: cfg.namespace, mode: 'simulated', kind: 'input',
    trust: 'host_observed', text: 'must not be delivered', transcriptRef: 'invalid reference' }
  const invalid = [{ individualId: 'fixture-other' }, { namespace: 'another-app' }, { mode: 'live' }, {}]
  for (const [i, override] of invalid.entries()) {
    f.client.readMemorySource = async () => ({ ...source, ...override })
    const turn = 1 + i
    append(f, 'turn/start', { turn })
    assert.deepEqual(await admit(f, turn, () => assert.fail('untrusted recall reached provider')), { kind: 'reject' })
    append(f, 'turn/end', { turn, reason: { kind: 'blocked' } })
    assert.equal(f.sections[0].text(), '')
  }
  assert.equal(evidence(f, 'failure').length, invalid.length)
  assert.deepEqual(evidence(f, 'generated'), [])
  assert.deepEqual(f.stored, [])
})

test('reattach replays original reply and input receipts without a new round or duplicate observations', async t => {
  const f = await setup(t)
  await settle(f)
  const original = evidence(f, 'receipt')
  detach(f)
  f.client.beginRound = async () => assert.fail('reattach requested a new round')
  await attach(f)
  await eventually(() => evidence(f, 'capture').length === 2)
  assert.deepEqual(evidence(f, 'receipt').slice(2), original)
  assert.deepEqual(f.stored.map(x => x.event.kind), ['input', 'claim'])
})

test('cold feedback uses the committed host prefix and the original reply for add, correct and withdraw', async t => {
  const f = await setup(t)
  await settle(f)
  const original = evidence(f, 'receipt').at(-1)
  detach(f)
  f.ctx.sessions.flush = () => assert.fail('cold feedback has no live session to flush')
  const committed = f.hooks.get('feedback/committed')
  const { header } = f.agent.session
  const initial = [...f.log]
  append(f, 'feedback/message-put', put(f, reply.message.id, 'positive'))
  await committed({ meta: header, inheritedEventCount: 1, events: f.log })
  await committed({ meta: { ...header, createdAt: 1 }, inheritedEventCount: 0, events: f.log })
  await committed({ meta: header, inheritedEventCount: 0, events: initial })
  assert.deepEqual(f.feedback, [])
  await committed({ meta: header, inheritedEventCount: 0, events: f.log })
  append(f, 'feedback/message-put', put(f, reply.message.id, 'negative'))
  append(f, 'feedback/message-delete', { sessionId: f.agent.session.id, messageId: reply.message.id })
  await committed({ meta: header, inheritedEventCount: 0, events: f.log })
  assert.deepEqual(f.feedback.map(x => x.change.operation), ['add', 'add', 'correct', 'withdraw'])
  assert.ok(f.feedback.every(x => x.handle === binding.handle && x.replyRef === original.receiptRef && x.change.messageId === reply.message.id))
  const receipts = evidence(f, 'receipt').slice(2)
  assert.equal(receipts[0].receiptRef, receipts[1].receiptRef)
  assert.deepEqual(f.feedback.slice(2).map(x => x.change.previousFeedbackRef), receipts.slice(1, 3).map(x => x.receiptRef))
})

// A stock multi-step DSH turn: provider route, two steps, one approved tool call
// and the log-only host bookkeeping the real harness appends around them.
async function multiStepTurn(f, turn, bookkeeping = []) {
  append(f, 'turn/start', { turn })
  const entered = await admit(f, turn)
  append(f, 'user/message', human)
  append(f, 'user/message', { source: { kind: 'runtime-context', sections: [{ name: 'self-runtime:individual', text }] }, content: [] })
  append(f, 'request/header', { header: { config: { provider: 'synthetic', model: 'fixture-model' } } })
  append(f, 'step/start', { turn, step: 0 })
  append(f, 'assistant/message', { message: { id: `fixture-reply-${turn}-a`, content: [{ type: 'text', text: 'fixture step answer' }] } })
  append(f, 'tool/call', { callId: `fixture-call-${turn}`, name: 'bash', arguments: '{"command":"fixture"}', turn, step: 0 })
  for (const [type, data] of bookkeeping) append(f, type, data)
  append(f, 'tool/result', { message: { source: { kind: 'tool', callId: `fixture-call-${turn}` }, toolCallId: `fixture-call-${turn}`,
    content: [{ type: 'text', text: 'fixture output' }] }, turn, step: 0 })
  append(f, 'step/end', { turn, step: 0 })
  append(f, 'step/start', { turn, step: 1 })
  append(f, 'assistant/message', { message: { id: `fixture-reply-${turn}-b`, content: [{ type: 'text', text: 'fixture final answer' }] } })
  append(f, 'step/end', { turn, step: 1 })
  const end = append(f, 'turn/end', { turn, reason: { kind: 'completed' } })
  return { entered, end }
}
const hostBookkeeping = [
  ['approval/asked', { id: 'fixture-approval', toolName: 'bash', callId: 'fixture-call-1', reason: 'fixture approval' }],
  ['approval/decided', { id: 'fixture-approval', outcome: 'allowed-once' }],
  ['hook/invoked', { hook: 'fixture' }], ['hook/result', { hook: 'fixture' }],
  ['llm/retry', { attempt: 1 }], ['plan/mode', { active: false }],
  ['todo/write', { todos: [{ content: 'fixture task', status: 'completed' }] }],
]
function countFinishes(f) {
  const finishes = [], original = f.client.finishRound
  f.client.finishRound = async handle => { finishes.push(handle); return original(handle) }
  return finishes
}
function captureConsole(t) {
  const lines = [], original = console.error
  console.error = (...args) => lines.push(args.join(' '))
  t.after(() => { console.error = original })
  return lines
}

test('a multi-step turn with an approved tool call captures, and the same session keeps admitting later turns', async t => {
  const f = await setup(t)
  const first = await multiStepTurn(f, 1, hostBookkeeping)
  assert.equal(first.entered, 'enter')
  await eventually(() => evidence(f, 'capture').some(row => row.capturedThrough === first.end))
  assert.deepEqual(evidence(f, 'failure'), [])
  assert.deepEqual(f.stored.map(x => x.event.kind), ['input', 'claim', 'action', 'result', 'claim'])
  for (const turn of [2, 3]) {
    const next = await multiStepTurn(f, turn)
    assert.equal(next.entered, 'enter', `turn ${turn} was blocked after a captured first turn`)
    await eventually(() => evidence(f, 'capture').some(row => row.capturedThrough === next.end))
  }
  assert.deepEqual(evidence(f, 'failure'), [])
  assert.equal(evidence(f, 'receipt').length, 15)
})

test('a turn the host transcript cannot settle is closed explicitly and never blocks the rest of the session', async t => {
  const f = await setup(t)
  const finishes = countFinishes(f)
  // compaction/start is a real DSH durable event whose replacement protocol this
  // adapter does not interpret; it stays refused rather than guessed.
  const first = await multiStepTurn(f, 1, [['compaction/start', { owner: 1 }]])
  assert.equal(first.entered, 'enter')
  await eventually(() => evidence(f, 'failure').some(row => row.phase === 'capture-skipped'))
  const skipped = evidence(f, 'failure').find(row => row.phase === 'capture-skipped')
  assert.equal(skipped.turn, 1)
  assert.equal(skipped.through, first.end)
  assert.match(skipped.reason, /unsupported DSH event type: compaction\/start/)
  assert.deepEqual(finishes, [binding.handle], 'the uncaptured round is closed exactly once')
  assert.deepEqual(f.stored, [], 'a skipped turn invents no observation or receipt')
  assert.deepEqual(evidence(f, 'receipt'), [])
  const failed = await statusOf(f)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.capturedThrough, null)
  for (const turn of [2, 3]) {
    const next = await multiStepTurn(f, turn)
    assert.equal(next.entered, 'enter', `turn ${turn} was blocked by an earlier uncapturable turn`)
    await eventually(() => evidence(f, 'capture').some(row => row.capturedThrough === next.end))
    const recovered = await statusOf(f)
    assert.equal(recovered.status, 'bound')
    assert.equal(recovered.failure, null)
    assert.equal(recovered.capturedThrough, evidence(f, 'receipt').at(-1).seq)
  }
  assert.equal(f.stored.length, 10)
  detach(f)
  f.client.beginRound = async () => assert.fail('replay requested a new round')
  await attach(f)
  await eventually(() => evidence(f, 'capture').length >= 4)
  assert.equal(evidence(f, 'failure').filter(row => row.phase === 'capture-skipped').length, 1,
    'replay does not retry the skipped boundary')
  assert.equal(f.stored.length, 10)
})

test('an unconfirmed flush stays fail-closed and the same session recovers once the host acknowledges it', async t => {
  const f = await setup(t)
  let flushed = false
  f.ctx.sessions.flush = async () => flushed
  const finishes = countFinishes(f)
  append(f, 'turn/start', { turn: 1 })
  assert.equal(await admit(f, 1), 'enter')
  append(f, 'user/message', human)
  const end = append(f, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  await eventually(() => evidence(f, 'failure').some(row => row.phase === 'capture'))
  append(f, 'turn/start', { turn: 2 })
  assert.deepEqual(await admit(f, 2, () => assert.fail('an unflushed prefix reached the provider')), { kind: 'reject' })
  append(f, 'turn/end', { turn: 2, reason: { kind: 'blocked' } })
  assert.deepEqual(f.stored, [])
  assert.deepEqual(finishes, [], 'a retryable failure does not close or skip the round')
  flushed = true
  append(f, 'turn/start', { turn: 3 })
  assert.equal(await admit(f, 3), 'enter', 'the session recovered after flush was acknowledged')
  append(f, 'user/message', human)
  const third = append(f, 'turn/end', { turn: 3, reason: { kind: 'completed' } })
  await eventually(() => evidence(f, 'capture').some(row => row.capturedThrough === third))
  assert.equal(f.stored.length, 2)
  assert.ok(evidence(f, 'receipt').length > 0)
  assert.equal(end < third, true)
})

test('an unconfirmed receipt is never skipped: the session stays closed and no authority is inferred', async t => {
  const f = await setup(t)
  const finishes = countFinishes(f)
  f.client.appendObservations = async () => ({ receipts: [{ status: 'persisted', receiptRef: hex('9') }] })
  const first = await multiStepTurn(f, 1)
  assert.equal(first.entered, 'enter')
  await eventually(() => evidence(f, 'failure').some(row => row.phase === 'capture'))
  assert.deepEqual(evidence(f, 'failure').filter(row => row.phase === 'capture-skipped'), [])
  assert.deepEqual(finishes, [])
  assert.deepEqual(f.stored, [])
  append(f, 'turn/start', { turn: 2 })
  assert.deepEqual(await admit(f, 2, () => assert.fail('an unconfirmed receipt reached the provider')), { kind: 'reject' })
  append(f, 'turn/end', { turn: 2, reason: { kind: 'blocked' } })
  assert.deepEqual(evidence(f, 'receipt'), [])
})

test('a permanently denied grant keeps every later turn closed and writes nothing', async t => {
  const f = await setup(t)
  await multiStepTurn(f, 1)
  await eventually(() => evidence(f, 'capture').length === 1)
  const before = f.stored.length
  f.client.listIndividuals = async () => ({ ...allowed, current: null })
  for (const turn of [2, 3]) {
    append(f, 'turn/start', { turn })
    assert.deepEqual(await admit(f, turn, () => assert.fail('a denied grant reached the provider')), { kind: 'reject' })
    append(f, 'turn/end', { turn, reason: { kind: 'blocked' } })
  }
  assert.equal(f.stored.length, before)
  assert.equal(f.sections[0].text(), '')
  assert.ok(evidence(f, 'failure').every(row => row.phase !== 'capture-skipped'))
})

test('failure diagnostics name only host vocabulary; foreign SDK errors leak no credential, handle or path', async t => {
  const f = await setup(t)
  const lines = captureConsole(t)
  const secret = `token=${token} handle=${binding.handle} /private/runtime/socket`
  f.client.appendObservations = async () => { throw new Error(`connect ECONNREFUSED ${secret}`) }
  const first = await multiStepTurn(f, 1)
  assert.equal(first.entered, 'enter')
  await eventually(() => evidence(f, 'failure').some(row => row.phase === 'capture'))
  const failure = evidence(f, 'failure').find(row => row.phase === 'capture')
  assert.equal(typeof failure.reason, 'string')
  const published = JSON.stringify(f.rows) + lines.join('\n')
  for (const leak of [token, binding.handle, '/private/runtime/socket', 'ECONNREFUSED']) {
    assert.ok(!published.includes(leak), `diagnostics leaked ${leak}`)
  }
  assert.deepEqual(f.stored, [])
  append(f, 'turn/start', { turn: 2 })
  assert.deepEqual(await admit(f, 2, () => assert.fail('a foreign capture error opened the provider gate')), { kind: 'reject' })
})

test('a feedback event that cannot be matched does not block later turns of the same session', async t => {
  const f = await setup(t)
  const first = await multiStepTurn(f, 1)
  await eventually(() => evidence(f, 'capture').some(row => row.capturedThrough === first.end))
  append(f, 'feedback/message-put', put(f, 'fixture-missing', 'positive'))
  await eventually(() => evidence(f, 'failure').some(row => row.phase === 'feedback'))
  const second = await multiStepTurn(f, 2)
  assert.equal(second.entered, 'enter', 'unmatched feedback poisoned turn admission')
  await eventually(() => evidence(f, 'receipt').length === 10)
  assert.equal(evidence(f, 'capture').at(-1).capturedThrough, first.end, 'unmatched feedback is not acknowledged as captured')
})

test('live feedback waits for flush and refuses to acknowledge a missing earlier reply', async t => {
  const f = await setup(t)
  await settle(f)
  let flushed = false
  f.ctx.sessions.flush = async () => flushed
  const seq = append(f, 'feedback/message-put', put(f, reply.message.id, 'positive'))
  await eventually(() => evidence(f, 'failure').length === 1)
  assert.deepEqual(f.feedback, [])
  flushed = true
  f.hooks.get('session/event')(f.agent.session, f.log[seq])
  await eventually(() => evidence(f, 'capture').at(-1).capturedThrough === seq)
  assert.equal(f.feedback.length, 1)
  const missing = append(f, 'feedback/message-put', put(f, 'fixture-missing', 'positive'))
  await eventually(() => evidence(f, 'failure').length === 2)
  assert.equal(evidence(f, 'capture').at(-1).capturedThrough, seq)
  f.hooks.get('session/event')(f.agent.session, f.log[missing])
  await eventually(() => evidence(f, 'failure').length === 3)
  assert.equal(f.feedback.length, 1)
  assert.equal(evidence(f, 'capture').at(-1).capturedThrough, seq)
})

const labelOf = async (f, id = f.agent.session.id) => {
  const response = await f.routes.get('/api/ai-soul.individual-label').fetch(new Request(`https://fixture.invalid/api/ai-soul.individual-label?sessionId=${id}`))
  return (await response.json()).name
}

test('the rename command forwards the owner name and leaves the label to the Runtime', async t => {
  const list = { ...allowed, candidates: [{ individualId: 'fixture-one', name: null }] }
  const f = await setup(t, list)
  await settle(f)
  assert.equal(await labelOf(f), 'Unnamed individual')
  const command = f.commands.get('ai-soul-rename')
  assert.equal(command.name, 'ai-soul-rename')
  assert.equal(command.recordInput, false)
  assert.equal((await command.handler({ rawInput: '   ' })).kind, 'error')
  const calls = []
  f.client.renameIndividual = async (individualId, name) => {
    calls.push([individualId, name])
    list.candidates[0].name = name
    return { individualId, name }
  }
  const renamed = await command.handler({ rawInput: '  Juniper  Meridian ' })
  assert.equal(renamed.kind, 'success')
  assert.match(renamed.text, /Juniper {1,2}Meridian/)
  assert.deepEqual(calls, [['fixture-one', 'Juniper  Meridian']])
  assert.equal(await labelOf(f), 'Juniper  Meridian')
  const refused = Object.assign(new Error('grant missing rename capability'), { code: 'FORBIDDEN' })
  f.client.renameIndividual = async () => { throw refused }
  const denied = await command.handler({ rawInput: 'Later' })
  assert.equal(denied.kind, 'error')
  assert.match(denied.text, /renameIndividual capability/)
  assert.equal(JSON.stringify(denied).includes('grant missing'), false)
  f.client.renameIndividual = async () => { throw Object.assign(new Error('secret /path'), { code: 'STORAGE' }) }
  const failed = await command.handler({ rawInput: 'Later' })
  assert.equal(failed.kind, 'error')
  assert.equal(JSON.stringify(failed).includes('secret'), false)
  assert.equal(await labelOf(f), 'Juniper  Meridian')
})

test('the Web rename route forwards an authorized name and refuses everything else', async t => {
  const list = { ...allowed, candidates: [{ individualId: 'fixture-one', name: 'Cedar' }] }
  const f = await setup(t, list)
  await settle(f)
  const route = f.routes.get('/api/ai-soul.rename')
  assert.equal(route.path, '/api/ai-soul.rename')
  const call = body => route.fetch(new Request('https://fixture.invalid/api/ai-soul.rename', { method: 'POST', body: JSON.stringify(body) }))
  assert.equal((await call({ sessionId: f.agent.session.id, name: '   ' })).status, 400)
  assert.equal((await call({ sessionId: f.agent.session.id, name: 'x'.repeat(101) })).status, 400)
  assert.equal((await call({ sessionId: 'other-session', name: 'Juniper' })).status, 403)
  assert.equal((await call({ sessionId: f.agent.session.id })).status, 400)
  const calls = []
  f.client.renameIndividual = async (individualId, name) => { calls.push([individualId, name]); return { individualId, name } }
  const renamed = await call({ sessionId: f.agent.session.id, name: ' Juniper ' })
  assert.equal(renamed.status, 200)
  assert.deepEqual(await renamed.json(), { status: 'renamed', name: 'Juniper' })
  assert.deepEqual(calls, [['fixture-one', 'Juniper']])
  assert.deepEqual(await (await f.routes.get('/api/ai-soul.individual-label').fetch(
    new Request(`https://fixture.invalid/api/ai-soul.individual-label?sessionId=${f.agent.session.id}`))).json(), { name: 'Cedar' })
  f.client.renameIndividual = async () => { throw Object.assign(new Error('grant missing rename capability'), { code: 'FORBIDDEN' }) }
  const denied = await call({ sessionId: f.agent.session.id, name: 'Later' })
  assert.equal(denied.status, 403)
  assert.equal(JSON.stringify(await denied.json()).includes('grant missing'), false)
  f.client.renameIndividual = async () => { throw Object.assign(new Error('secret /path'), { code: 'STORAGE' }) }
  const failed = await call({ sessionId: f.agent.session.id, name: 'Later' })
  assert.equal(failed.status, 409)
  assert.equal(JSON.stringify(await failed.json()).includes('secret'), false)
})

test('the Soul Profile route serves the admitted snapshot read-only', async t => {
  const list = { ...allowed, candidates: [{ individualId: 'fixture-one', name: 'Cedar' }] }
  const f = await setup(t, list)
  await settle(f)
  const route = f.routes.get('/api/ai-soul.profile')
  assert.equal(route.path, '/api/ai-soul.profile')
  const read = id => route.fetch(new Request(`https://fixture.invalid/api/ai-soul.profile?sessionId=${id}`))
  const ok = await read(f.agent.session.id)
  assert.equal(ok.status, 200)
  const body = await ok.json()
  assert.equal(body.available, true)
  assert.equal(body.individualId, 'fixture-one')
  assert.equal(body.revision, null)
  assert.match(body.text, /fixture authorized context/)
  assert.equal(typeof body.capturedAt, 'string')
  assert.equal((await read('other-session')).status, 403)
  assert.equal((await read('')).status, 400)
  const file = join(f.dir, `soul-profile-${hash(JSON.stringify(['synthetic-single', 'profile', 'dsh-single', 'fixture-one']))}.json`)
  await rm(file, { force: true })
  assert.deepEqual(await (await read(f.agent.session.id)).json(), { available: false })
})
