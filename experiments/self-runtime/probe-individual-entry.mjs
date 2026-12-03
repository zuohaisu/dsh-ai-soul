// Contract probe for the installed #66 SDK. Not a DSH input or UI test.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { LocalRuntimeClient } from '@self-model/runtime-sdk'

const [directory, adapters] = process.argv.slice(2)
assert.ok(directory && isAbsolute(directory) && adapters && isAbsolute(adapters),
  'usage: node probe-individual-entry.mjs ABS_NEW_SYNTHETIC_FIXTURE ABS_ADAPTER_DIR')
const { createIndividualEntryCommand } = await import(pathToFileURL(join(adapters, 'self-runtime-individual-entry.js')))
const { prepareIndividualRound } = await import(pathToFileURL(join(adapters, 'self-runtime-round.js')))
const { b: grant } = JSON.parse(await readFile(join(directory, 'probe-access.json'), 'utf8'))
assert.match(grant.profileId, /^fixture-[a-f0-9]+$/)
const A = 'isolated-individual', B = 'other-individual', C = 'synthetic-creation-slot'
const clients = []
const connect = () => {
  const client = new LocalRuntimeClient({ ...grant, directory })
  clients.push(client)
  return client
}
async function waitForExit() {
  for (let i = 0; i < 100; i++) {
    try { await lstat(join(directory, 'runtime.sock')) }
    catch (error) { if (error.code === 'ENOENT') return; throw error }
    await sleep(50)
  }
  assert.fail('isolated Runtime socket still present')
}
const scope = (sessionId, roundId = 'first') => ({ namespace: 'app-b', taskId: 'dsh-contract', branchId: 'main', sessionId, roundId })
const budget = { encoding: 'rules', maxChars: 9000, maxEntries: 12 }
const history = { history: true, primacy: false, recency: false }
const digest = s => createHash('sha256').update(s).digest('hex')
const id = (s, n) => JSON.stringify([s.sessionId, n])
function event(s, bound, seq, kind, text, trust = 'host_observed') {
  return { previousEventId: seq ? id(s, seq - 1) : null, event: {
    schema: 'experience/1', individualId: bound.individualId, namespace: s.namespace,
    sessionId: s.sessionId, individualVersion: bound.individualVersion, eventId: id(s, seq),
    host: 'synthetic-contract-probe', model: null, at: new Date().toISOString(), mode: 'simulated', trust,
    transcriptRef: `synthetic://${s.sessionId}/${seq}`, kind, text, origins: [], target: null, salience: 0,
  } }
}
async function append(client, round, observation) {
  const { receipts } = await client.appendObservations(round.handle, [observation])
  const { eventId, namespace, individualId } = observation.event
  assert.deepEqual(receipts, [{ status: 'persisted', receiptRef: `experience:${individualId}:${digest(JSON.stringify({ eventId, namespace }))}` }])
  return receipts[0]
}
async function choose(client, choice) {
  let seen
  const command = createIndividualEntryCommand({ client, dialogs: {
    async select({ options }) { assert.ok(options.some(row => row.id === choice)); return choice },
    async confirm({ message }) { seen = message; return true },
  } })
  assert.equal(command.recordInput, false)
  assert.deepEqual(await command.handler({ rawInput: '' }), { kind: 'success', text: 'Individual selection updated.' })
  if (choice.startsWith('select:')) assert.ok(seen?.includes(choice.slice(7)))
}
async function bind(client, request, individualId) {
  const { sessionId, ...rest } = request
  const route = await prepareIndividualRound(client, { ...rest, session: {
    id: sessionId, header: { id: sessionId, createdAt: 0, version: 4, isSeeded: false },
  } })
  assert.equal(route.status, 'bound')
  assert.equal(route.binding.individualId, individualId)
  assert.ok(route.generated.text.includes(`Individual: ${individualId}`))
  return route.binding
}
async function recall(client, round, query) {
  const result = await client.getMemoryContext(round.handle, query, budget, history)
  return Promise.all(result.retrieval.historicalSources.map(key => client.readMemorySource(round.handle, key)))
}

try {
  let left = connect(), right = connect()
  const original = await left.ready()
  assert.equal((await right.ready()).instanceId, original.instanceId)
  const initial = await left.listIndividuals()
  assert.equal(initial.current, null)
  assert.equal(initial.creationSlot, C)
  assert.ok(!initial.candidates.some(row => row.individualId === C))
  await choose(left, 'create')
  assert.equal((await right.listIndividuals()).current, C)
  const preview = await left.previewIndividual(A)
  assert.equal(preview.introduction, null)
  assert.deepEqual(preview.sessions, [])
  await left.cancelIndividualPreview(preview.confirmation)
  await assert.rejects(left.confirmIndividual(preview.confirmation), { code: 'STALE_PREVIEW' })
  assert.equal((await left.listIndividuals()).current, C)
  await choose(left, `select:${A}`)
  assert.equal((await right.listIndividuals()).current, A)
  await assert.rejects(left.bindSession({ individualId: A, namespace: 'app-b', sessionId: 'old-path', taskId: 'dsh-contract', branchId: 'main' }), { code: 'ROUND_REQUIRED' })

  const s1 = scope('window-left'), s2 = scope('window-right')
  const one = await bind(left, s1, A), two = await bind(right, s2, A)
  const alpha = event(s1, one, 0, 'input', 'temporary marker alpha-426')
  const beta = event(s2, two, 0, 'input', 'temporary marker beta-426')
  const first = await append(left, one, alpha)
  await append(right, two, beta)
  await left.reportSessionMetadata(one.handle, { revision: 1, title: 'Synthetic left', lastActiveAt: alpha.event.at })
  await right.reportSessionMetadata(two.handle, { revision: 1, title: 'Synthetic right', lastActiveAt: beta.event.at })
  const seen = await left.previewIndividual(A)
  assert.deepEqual(seen.sessions.map(s => s.title).sort(), ['Synthetic left', 'Synthetic right'])
  await left.cancelIndividualPreview(seen.confirmation)
  await left.finishRound(one.handle)
  await right.finishRound(two.handle)
  left.close(); right.close()
  await waitForExit()
  left = connect(); right = connect()
  assert.notEqual((await left.ready()).instanceId, original.instanceId)
  assert.equal((await right.listIndividuals()).current, A)
  assert.deepEqual(await append(left, one, alpha), first)
  const lookup = await bind(left, scope('new-after-restart'), A)
  const references = await recall(left, lookup, 'temporary marker')
  assert.deepEqual(references.map(x => [x.text, x.transcriptRef]).sort(), [
    ['temporary marker alpha-426', 'synthetic://window-left/0'], ['temporary marker beta-426', 'synthetic://window-right/0'],
  ])
  await left.finishRound(lookup.handle)

  const runningScope = scope('window-left', 'before-switch'), running = await bind(left, runningScope, A)
  const frozen = await left.getContext(running.handle, '', budget)
  assert.equal(frozen.context.individualId, A)
  await choose(right, `select:${B}`)
  assert.equal((await left.listIndividuals()).current, B)
  assert.deepEqual(await left.beginRound(scope('window-left', 'after-switch')), { status: 'clean_session' })
  await assert.rejects(left.getContext(running.handle, '', budget), { code: 'STALE_ROUND' })
  const delayed = event(runningScope, running, 1, 'claim', 'late synthetic reply under A', 'model_report')
  await append(left, running, delayed)
  await left.finishRound(running.handle)
  // Distinguish replay from *new* feedback that arrives after the round has ended.
  await append(left, running, delayed)
  const lateFeedback = event(runningScope, running, 2, 'feedback', 'synthetic feedback after finishRound')
  assert.deepEqual((await left.appendObservations(running.handle, [lateFeedback])).receipts, [{ status: 'invalid_observation' }])

  const s3 = scope('fresh-b'); const b = await bind(left, s3, B)
  assert.deepEqual(await recall(left, b, 'temporary marker'), [])
  await append(left, b, event(s3, b, 0, 'input', 'temporary marker gamma-426'))
  assert.deepEqual((await recall(left, b, 'temporary marker')).map(x => x.text), ['temporary marker gamma-426'])
  await choose(right, 'clear')
  assert.equal((await left.listIndividuals()).current, null)
  assert.deepEqual(await left.beginRound(scope(s3.sessionId, 'after-clear')), { status: 'clean_session' })
  assert.deepEqual(await right.beginRound(scope('fresh-ordinary')), { status: 'no_individual' })
  await left.finishRound(b.handle)
  await choose(left, `select:${A}`)
  const after = await bind(left, scope('fresh-a-again'), A)
  assert.deepEqual((await recall(left, after, 'temporary marker')).map(x => x.text).sort(), ['temporary marker alpha-426', 'temporary marker beta-426'])
  assert.equal((await recall(left, after, 'late synthetic reply'))[0]?.text, 'late synthetic reply under A')
  await left.finishRound(after.handle)
  console.log(JSON.stringify({ host: 'adapter and installed SDK (scripted dialogs, no DSH UI)', rawSourcesAfterRestart: references.length,
    createAndSelect: true, switchAndClearRoute: true, lateReplyAttributedToA: true, newFeedbackAfterFinish: 'invalid_observation' }))
} finally {
  for (const client of clients) client.close()
  await waitForExit()
}
