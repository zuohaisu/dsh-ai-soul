import assert from 'node:assert/strict'
import test from 'node:test'
import { createIndividualEntryCommand } from '../src/adapters/self-runtime-individual-entry.js'
import { appendClosedRoundFeedback, prepareIndividualRound, routeIndividualSubmission, settleIndividualRound } from '../src/adapters/self-runtime-round.js'
import { hash } from '../src/adapters/self-runtime-events.js'

const confirmation = '00000000-0000-4000-8000-000000000001'
const list = { candidates: [{ individualId: 'fixture-a', name: null }], current: 'fixture-a', generation: 4, creationSlot: 'fixture-b' }
const preview = { ...list.candidates[0], introduction: 'private note\u202e', sessions: [{ title: 'private title', lastActiveAt: '2026-12-01T08:00:00.000Z' }], confirmation }
function command({ choice = 'select:fixture-a', answer = true, listing = list, response = preview, onConfirm, confirmError } = {}) {
  const calls = [], seen = []
  const client = {
    async listIndividuals() { calls.push(['list']); return listing },
    async createIndividual(slot) { calls.push(['create', slot]) },
    async previewIndividual(id) { calls.push(['preview', id]); return response },
    async confirmIndividual(token) { calls.push(['confirm', token]); if (confirmError) throw confirmError },
    async cancelIndividualPreview(token) { calls.push(['cancel', token]) },
    async clearIndividual(generation) { calls.push(['clear', generation]) },
  }
  const dialogs = {
    async select(options) { seen.push(options); return choice },
    async confirm(message) { seen.push(message); onConfirm?.(); return answer },
  }
  return { definition: createIndividualEntryCommand({ client, dialogs }), calls, seen }
}

test('a single authorized candidate still requires private preview and explicit confirmation', async () => {
  const { definition, calls, seen } = command()
  assert.equal(definition.recordInput, false)
  const result = await definition.handler({ rawInput: '' })
  assert.deepEqual(calls, [['list'], ['preview', 'fixture-a'], ['confirm', confirmation]])
  assert.equal(seen[1].message, [
    'Unnamed individual (fixture-a)', 'private note', 'Recent sessions:',
    '• private title — 2026-12-01T08:00:00.000Z',
  ].join('\n'))
  assert.doesNotMatch(seen[1].message, /\u202e/)
  assert.deepEqual(result, { kind: 'success', text: 'Individual selection updated.' })
  assert.doesNotMatch(JSON.stringify(result), /fixture-a|private|00000000/)
})

test('cancelled, aborted and mismatched preview never change the environment selection', async () => {
  const cancelled = command({ answer: false })
  assert.equal((await cancelled.definition.handler()).text, 'No change made.')
  assert.deepEqual(cancelled.calls.at(-1), ['cancel', confirmation])
  const controller = new AbortController()
  const aborted = command({ onConfirm: () => controller.abort() })
  assert.equal((await aborted.definition.handler({ signal: controller.signal })).kind, 'error')
  assert.deepEqual(aborted.calls.at(-1), ['cancel', confirmation])
  const mismatched = command({ response: { ...preview, individualId: 'other' } })
  assert.equal((await mismatched.definition.handler()).kind, 'error')
  assert.equal(mismatched.seen.length, 1)
  assert.deepEqual(mismatched.calls, [['list'], ['preview', 'fixture-a'], ['cancel', confirmation]])
  assert.ok(![...cancelled.calls, ...aborted.calls].some(([call]) => call === 'confirm'))
})

test('explicit create and clear pass the Runtime slot or generation and never echo private data', async () => {
  for (const [choice, expected] of [['create', ['create', 'fixture-b']], ['clear', ['clear', 4]]]) {
    const f = command({ choice })
    assert.equal((await f.definition.handler()).kind, 'success')
    assert.deepEqual(f.calls, [['list'], expected])
  }
  const unknown = command({ confirmError: new Error('sensitive transport detail') })
  const result = await unknown.definition.handler()
  assert.equal(result.kind, 'error')
  assert.match(result.text, /not confirmed/)
  assert.doesNotMatch(result.text, /sensitive transport detail/)
  assert.deepEqual(unknown.calls.at(-1), ['confirm', confirmation])
  const bad = command({ choice: 'select:unlisted' })
  assert.equal((await bad.definition.handler()).text, 'No change made.')
  assert.deepEqual(bad.calls, [['list']])
})

const session = { id: 'dsh-root', header: { id: 'dsh-root', version: 4, createdAt: 0, isSeeded: false } }
const scope = { namespace: 'test-dsh', taskId: 'test-task', branchId: 'main', roundId: 'request-1' }
const binding = { status: 'bound', handle: 'a'.repeat(64), commitVersion: 'b'.repeat(64), individualVersion: 'c'.repeat(64), recallVersion: 'd'.repeat(64), individualId: 'fixture-a', capabilities: ['getContext', 'appendObservations'] }
const text = 'synthetic context'
const compiled = { delivery: 'unobserved', section: 'self-runtime:individual', commitVersion: binding.commitVersion, recallVersion: binding.recallVersion, deliveryRef: 'e'.repeat(64), context: { text, hash: hash(text), individualId: 'fixture-a', individualVersion: binding.individualVersion } }

test('route helper pins one round, and clean/no-individual routes do not load context', async () => {
  const calls = []
  const client = { async beginRound(input) { calls.push(input); return binding }, async getContext(handle, query) { calls.push([handle, query]); return compiled } }
  const routed = await prepareIndividualRound(client, { ...scope, session, query: 'fixture' })
  assert.deepEqual(calls, [{ ...scope, sessionId: session.id }, [binding.handle, 'fixture']])
  assert.equal(routed.status, 'bound')
  assert.equal(routed.binding.individualId, 'fixture-a')
  assert.ok(Object.isFrozen(routed.binding) && Object.isFrozen(routed.generated))
  for (const status of ['clean_session', 'no_individual']) {
    const client = { async beginRound() { return { status } } }
    assert.deepEqual(await prepareIndividualRound(client, { ...scope, session }), { status })
  }
})

test('round authorization, format, stale context and abort errors never become pass-through', async () => {
  const f = { async beginRound() { assert.fail('subagent must not reach the SDK') } }
  await assert.rejects(prepareIndividualRound(f, { ...scope, session: { ...session, header: { ...session.header, origin: 'subagent', delegationDepth: 1 } } }), /validated DSH v4 root/)
  const unsafe = { async beginRound() { return { ...binding, capabilities: ['getContext'] } } }
  await assert.rejects(prepareIndividualRound(unsafe, { ...scope, session }), /authorized round/)
  const stale = new Error('STALE_ROUND')
  await assert.rejects(prepareIndividualRound({ async beginRound() { return binding }, async getContext() { throw stale } }, { ...scope, session }), stale)
  const badText = { async beginRound() { return binding }, async getContext() { return { ...compiled, context: { ...compiled.context, text: 'not the hashed text' } } } }
  await assert.rejects(prepareIndividualRound(badText, { ...scope, session }), /does not match/)
  const controller = new AbortController()
  await assert.rejects(prepareIndividualRound({ async beginRound() { controller.abort(); return binding } }, { ...scope, session, signal: controller.signal }), { name: 'AbortError' })
})

const dshRoot = (id, events = []) => ({ id, header: { ...session.header, id }, snapshotEvents: () => events })
const fixtureEvent = (seq, type, data) => ({ seq, type, time: 1 + seq, data })
const transcript = JSON.stringify({ namespace: scope.namespace, sessionId: session.id })
const ref = seq => `experience:fixture-a:${hash(JSON.stringify({ eventId: JSON.stringify([session.id, seq]), namespace: scope.namespace }))}`
const reply = { handle: binding.handle, individualId: binding.individualId, namespace: scope.namespace, sessionId: session.id,
  seq: 2, messageId: 'answer', replyRef: ref(2) }
const dshEvents = [
  fixtureEvent(0, 'turn/start', { turn: 1 }),
  fixtureEvent(1, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'fixture input under A' }] }),
  fixtureEvent(2, 'assistant/message', { message: { id: 'answer', content: [{ type: 'text', text: 'late fixture reply under A' }] } }),
  fixtureEvent(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
]

test('switch retries the same request only on a different empty root, never over old history', async () => {
  const calls = []
  const client = { async beginRound(input) { calls.push(input); return input.sessionId === 'old' ? { status: 'clean_session' } : { status: 'no_individual' } } }
  const old = dshRoot('old', dshEvents), replacement = dshRoot('new')
  const input = { ...scope, session: old }
  const routed = await routeIndividualSubmission(client, input, async ({ from }) => { assert.equal(from, old); return replacement })
  assert.deepEqual(routed, { session: replacement, route: { status: 'no_individual' }, replace: true })
  assert.deepEqual(calls, [{ ...scope, sessionId: old.id }, { ...scope, sessionId: replacement.id }])
  assert.equal(old.snapshotEvents().length, 4)
  for (const invalid of [old, dshRoot('with-history', dshEvents)]) {
    await assert.rejects(routeIndividualSubmission(client, input, async () => invalid), /different, empty DSH root/)
  }
  await assert.rejects(routeIndividualSubmission({ async beginRound() { return { status: 'clean_session' } } }, input, async () => replacement), /could not be confirmed/)
  const control = new AbortController()
  await assert.rejects(routeIndividualSubmission(client, { ...input, signal: control.signal }, async () => { control.abort(); return replacement }), { name: 'AbortError' })
})

test('settlement uses the original round and ends it only after matching durable receipts', async () => {
  const dsh = dshRoot('dsh-root', [...dshEvents, fixtureEvent(4, 'feedback/message-put', { synthetic: 'outside the turn' })])
  const oldClient = { async beginRound() { return binding }, async getContext() { return compiled } }
  const old = await prepareIndividualRound(oldClient, { ...scope, session: dsh })
  const calls = []
  const client = {
    async appendObservations(handle, [{ event }]) {
      calls.push('append')
      assert.equal(handle, binding.handle)
      assert.deepEqual([event.individualId, event.kind, event.text], ['fixture-a', 'input', 'fixture input under A'])
      return { receipts: [{ status: 'persisted', receiptRef: ref(1) }] }
    },
    async appendRoundReply(handle, data) {
      calls.push('register')
      assert.equal(handle, binding.handle)
      assert.equal(data.sourceType, 'assistant/message')
      assert.equal(data.messageId, 'answer')
      assert.equal(data.observation.previousEventId, JSON.stringify([session.id, 1]))
      assert.deepEqual([data.observation.event.individualId, data.observation.event.text], ['fixture-a', 'late fixture reply under A'])
      assert.equal(data.observation.event.transcriptRef, JSON.stringify({ seq: 2, transcript: transcript }))
      return { status: 'persisted', receiptRef: ref(2) }
    },
    async finishRound(handle) { calls.push('finish'); assert.equal(handle, binding.handle); return null },
  }
  const input = { session: dsh, before: -1, through: 3, async flush() { calls.push('flush'); return true },
    async saveReplies(rows) { calls.push('save'); assert.deepEqual(rows, [reply]); return true } }
  assert.deepEqual((await settleIndividualRound(client, old, input)).map(x => x.seq), [1, 2])
  assert.deepEqual(calls, ['flush', 'append', 'register', 'save', 'finish'])
  await assert.rejects(settleIndividualRound(client, old, { ...input, through: 2 }), /exact single DSH turn boundary/)
  await assert.rejects(settleIndividualRound(client, old, { ...input, flush: async () => false }), /has not acknowledged flush/)
  await assert.rejects(settleIndividualRound({ ...client, appendObservations: async () => ({ receipts: [{ status: 'persisted', receiptRef: 'wrong' }] }) }, old, input), /not confirmed/)
  await assert.rejects(settleIndividualRound(client, old, { ...input, saveReplies: async () => false }), /not been durably retained/)
  assert.deepEqual(calls, ['flush', 'append', 'register', 'save', 'finish', 'flush', 'flush', 'append', 'register'])
})

test('closed feedback keeps the proven reply and projects only its durably observed source chain', async () => {
  const put = (seq, messageId, rating) => fixtureEvent(seq, 'feedback/message-put', { sessionId: session.id, item: { messageId, rating, note: 'private source-only note' } })
  const events = [...dshEvents, put(4, 'unrelated', 'positive'), put(5, 'answer', 'positive'), put(6, 'answer', 'negative'),
    fixtureEvent(7, 'feedback/message-delete', { sessionId: session.id, messageId: 'answer' })]
  const calls = []
  const client = { async appendReplyFeedback(handle, receipt, change) {
    assert.equal(handle, binding.handle)
    assert.equal(receipt, reply.replyRef)
    assert.equal(change.source.transcript, transcript)
    assert.equal(change.messageId, 'answer')
    assert.ok(!JSON.stringify(change).includes('private source-only note'))
    calls.push([change.operation, change.previousFeedbackRef ?? null, change.rating ?? null])
    return { status: 'persisted', receiptRef: ref(change.source.seq) }
  } }
  const source = { session: dshRoot(session.id, events), async flush() { calls.push('flush'); return true } }
  assert.deepEqual((await appendClosedRoundFeedback(client, reply, source)).map(x => x.seq), [5, 6, 7])
  assert.deepEqual(calls, ['flush', ['add', null, 'positive'], ['correct', ref(5), 'negative'], ['withdraw', ref(6), null]])
  await assert.rejects(appendClosedRoundFeedback(client, { ...reply, messageId: 'wrong' }, source), /not confirmed/)
  await assert.rejects(appendClosedRoundFeedback(client, reply, { ...source, flush: async () => false }), /not acknowledged/)
  await assert.rejects(appendClosedRoundFeedback(client, reply, { ...source, session: dshRoot(session.id, [...dshEvents, { ...events[7], seq: 4 }]) }), /lacks a live predecessor/)
  assert.equal(calls.length, 4)
})
