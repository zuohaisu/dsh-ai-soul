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
  let labelRoute
  const web = { connection: { fetch: { register: route => { labelRoute = route } } },
    sessionPersistence: { stat: async id => id === session.id ? { header: session.header } : undefined } }
  const ctx = { on: (name, fn) => hooks.set(name, fn), emit: (name, row) => rows.push({ name, row }),
    inject: (_, mount) => mount(web), sessions: { flush: async () => true } }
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
  return { agent, log, rows, sections, stored, hooks, client, ctx, feedback, labelRoute, web }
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
  const read = async (id = f.agent.session.id) => {
    const response = await f.labelRoute.fetch(new Request(`https://fixture.invalid/api/ai-soul.individual-label?sessionId=${id}`))
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return response.json()
  }
  assert.equal(f.labelRoute.path, '/api/ai-soul.individual-label')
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
