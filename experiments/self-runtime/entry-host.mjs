// Pre-TUI engineering check: opens real sdk-minimal sessions via JSON-RPC.
// This driver owns the logical windows; it is NOT evidence of normal terminal UX.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { lstat, mkdir, open as openFile, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { LocalRuntimeClient } from '@self-model/runtime-sdk'

const [dist] = process.argv.slice(2), root = process.cwd(), fixture = join(root, 'fixture')
assert.ok(dist && isAbsolute(dist) && !process.env.DSH_HOME, 'run in an isolated staging directory: node entry-host.mjs ABS_DSH_INSTALL_ROOT')
const { b: grant } = JSON.parse(await readFile(join(fixture, 'probe-access.json'), 'utf8'))
assert.match(grant.profileId, /^fixture-[a-f0-9]+$/)
const home = join(root, 'home'), dshHome = join(root, 'dsh'), workspace = join(root, 'workspace')
assert.equal(fileURLToPath(new URL('.', import.meta.url)), `${join(dshHome, 'profiles/sdk-minimal')}/`,
  'copy the two test scripts beside the installed profile dependencies')
const adapter = name => import(new URL(`./adapters/${name}`, import.meta.resolve('dsh-ai-soul')))
const { appendClosedRoundFeedback, routeIndividualSubmission, settleIndividualRound } = await adapter('self-runtime-round.js')
const { createIndividualEntryCommand } = await adapter('self-runtime-individual-entry.js')
const A = 'isolated-individual', B = 'other-individual', codes = ['alpha', 'beta', 'gamma', 'delta'].map(word => `synthetic ledger marker ${word}-426`)
const refsDir = join(root, 'reply-refs')
await mkdir(workspace, { mode: 0o700 })
await mkdir(refsDir, { mode: 0o700 })
await mkdir(home, { mode: 0o700, recursive: true })
const overlay = join(root, 'entry-overlay.yml')
const disabled = ['ai-soul', 'llm-deepseek', 'session-log-deepseek', 'plugin-package-inventory-deepseek', 'deepseek-llm-api-extensions', 'persistent-bash', 'persistent-pwsh', 'tool-fs', 'tool-working-directory']
await writeFile(overlay, disabled.map(id => `- id: ${id}\n  disabled: true\n`).join('') + `- insert:\n    - id: message-feedback\n      name: '@deepseek-ai/dsh-message-feedback'\n      config: { maxNoteBytes: 4096 }\n    - id: synthetic-entry-host\n      name: ${JSON.stringify(fileURLToPath(new URL('./entry-host-fixture.mjs', import.meta.url)))}\n`, { mode: 0o600, flag: 'wx' })
const client = () => new LocalRuntimeClient({ ...grant, directory: fixture })
const budget = { encoding: 'rules', maxChars: 9000, maxEntries: 12 }
const section = 'self-runtime:individual'
const hash = text => createHash('sha256').update(text).digest('hex')
let nextSession = 0, nextRound = 0

function wire(write, read, closed) {
  const r = createInterface({ input: read }), replies = new Map()
  let id = 0
  r.on('line', line => {
    if (!line.startsWith('{')) return
    const reply = JSON.parse(line)
    replies.get(reply.id)?.(reply)
  })
  return async message => {
    const key = ++id
    let timer
    try {
      const reply = await Promise.race([
        new Promise(resolve => { replies.set(key, resolve); write.write(`${JSON.stringify({ id: key, ...message })}\n`) }),
        closed.then(([code]) => { throw new Error(`isolated DSH closed (${code})`) }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('isolated DSH request timed out')), 8000) }),
      ])
      assert.equal(reply.error, undefined, JSON.stringify(reply.error))
      return reply.result
    } finally { clearTimeout(timer); replies.delete(key) }
  }
}
async function withHost(label, action) {
  const audit = join(root, `${label}-provider.jsonl`)
  await writeFile(audit, '', { mode: 0o600, flag: 'wx' })
  const p = spawn(process.execPath, [join(dist, 'lib/bin.js'), '--profile', 'sdk-minimal', '--patch', overlay], { cwd: workspace, env: {
    HOME: home, DSH_HOME: dshHome, DSH_AGENTS_HOME: join(root, 'agents'), PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, DSH_DIST: dist, AUDIT: audit,
  }, stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'] })
  const exited = once(p, 'close')
  p.stderr.pipe(process.stderr, { end: false })
  const rpc = wire(p.stdin, p.stdout, exited), pipe = wire(p.stdio[3], p.stdio[4], exited)
  const call = (method, params) => rpc({ jsonrpc: '2.0', method, params })
  const rows = async () => (await readFile(audit, 'utf8')).split('\n').slice(0, -1).map(JSON.parse)
  try {
    await call('initialize', { cwd: workspace, provider: 'synthetic-entry', model: 'scripted', maxTokens: 128 })
    return await action({ call, pipe, rows })
  } finally {
    p.stdio[3].end(); p.stdin.end()
    const kill = setTimeout(() => p.kill('SIGKILL'), 2500)
    try { await exited } finally { clearTimeout(kill) }
  }
}
async function select(c, choice) {
  const command = createIndividualEntryCommand({ client: c, dialogs: {
    async select({ options }) { assert.ok(options.some(row => row.id === choice)); return choice }, async confirm() { return true },
  } })
  assert.deepEqual(await command.handler({ rawInput: '' }), { kind: 'success', text: 'Individual selection updated.' })
}
function sessionOf({ header, events }) { return { id: header.id, header, snapshotEvents: () => events } }
async function open(h) {
  const sessionId = `synthetic-root-${++nextSession}`
  await h.call('session/working-directory/get', { sessionId })
  return sessionOf(await h.pipe({ op: 'snapshot', sessionId }))
}
const args = (session, query) => ({ session, query, namespace: 'app-b', taskId: 'dsh-contract', branchId: 'main', roundId: `input-${++nextRound}` })
async function admit(h, c, window, text) {
  const planned = await routeIndividualSubmission(c, args(window.session, text), () => open(h))
  const { session, route, replace } = planned
  const verified = await h.pipe({ op: 'snapshot', sessionId: session.id })
  const before = verified.events.at(-1)?.seq ?? -1
  await h.pipe({ op: 'set-context', sessionId: session.id, text: route.generated?.text ?? null })
  await h.call('session/prompt', { sessionId: session.id, contentBlocks: [{ type: 'text', text }] })
  window.session = session
  return { sessionId: session.id, before, route, replace, text }
}
const found = []
const refFile = sessionId => join(refsDir, `${sessionId}.json`)
async function saveReplies(rows) {
  const file = await openFile(refFile(rows[0].sessionId), 'wx', 0o600)
  try { await file.writeFile(JSON.stringify(rows)); await file.sync() } finally { await file.close() }
  const dir = await openFile(refsDir, 'r')
  try { await dir.sync() } finally { await dir.close() }
  return true
}
async function settle(h, c, admitted) {
  await h.call('session/wait', { sessionId: admitted.sessionId })
  const log = await h.pipe({ op: 'snapshot', sessionId: admitted.sessionId })
  assert.equal(log.flushed, true)
  const end = log.events.findLast(e => e.type === 'turn/end')
  assert.equal(end?.data.reason.kind, 'completed')
  const turn = log.events.filter(e => e.seq > admitted.before)
  assert.deepEqual(turn.filter(e => e.type === 'user/message' && e.data.source.kind === 'user').map(e => e.data.content[0].text), [admitted.text])
  const projected = turn.filter(e => e.type === 'user/message' && e.data.source.kind === 'runtime-context')
    .flatMap(e => e.data.source.sections ?? []).find(x => x.name === section)
  if (admitted.route.status === 'bound') {
    assert.equal(hash(projected.text), admitted.route.generated.hash)
    const rows = await settleIndividualRound(c, admitted.route, { session: sessionOf(log), before: admitted.before, through: end.seq, flush: async () => log.flushed, saveReplies })
    for (const row of rows) found.push({ ...row, sessionId: admitted.sessionId, individualId: admitted.route.binding.individualId })
  } else assert.equal(projected, undefined)
  const request = (await h.rows()).findLast(row => row.inputs.at(-1) === admitted.text)
  assert.equal(request?.contextHash, admitted.route.generated?.hash ?? null)
  return request
}
async function idle() {
  for (let i = 0; i < 100; i++) {
    try { await lstat(join(fixture, 'runtime.sock')) }
    catch (error) { if (error.code === 'ENOENT') return; throw error }
    await sleep(50)
  }
  assert.fail('private Runtime did not stop')
}
let firstInstance, heldReplySession
let left = client(), right = client()
try {
  firstInstance = (await left.ready()).instanceId
  assert.equal((await right.ready()).instanceId, firstInstance)
  await select(left, 'create')
  await select(left, `select:${A}`)
  await withHost('start', async h => {
    const one = { session: await open(h) }, two = { session: await open(h) }
    await settle(h, left, await admit(h, left, one, codes[0]))
    await settle(h, right, await admit(h, right, two, codes[1]))
  })
  left.close(); right.close(); await idle()
  left = client(); right = client()
  assert.notEqual((await left.ready()).instanceId, firstInstance)
  assert.equal((await right.listIndividuals()).current, A)
  await withHost('restart', async h => {
    const window = { session: await open(h) }
    const recall = await routeIndividualSubmission(left, args(window.session, ''), () => assert.fail('new root cannot require reroute'))
    const { retrieval } = await left.getMemoryContext(recall.route.binding.handle, 'synthetic ledger marker', budget, { history: true, primacy: false, recency: false })
    const raw = await Promise.all(retrieval.historicalSources.map(key => left.readMemorySource(recall.route.binding.handle, key)))
    const userInputs = raw.filter(e => e.kind === 'input')
    assert.deepEqual(userInputs.map(e => e.text).sort(), codes.slice(0, 2).sort())
    assert.deepEqual(userInputs.map(e => JSON.parse(JSON.parse(e.transcriptRef).transcript).sessionId).sort(), ['synthetic-root-1', 'synthetic-root-2'])
    await left.finishRound(recall.route.binding.handle)
    const late = await admit(h, left, window, 'synthetic hold prior reply')
    for (let i = 0; i < 100 && !(await h.rows()).some(row => row.inputs.at(-1) === late.text); i++) await sleep(20)
    assert.ok((await h.rows()).some(row => row.inputs.at(-1) === late.text))
    assert.ok(!(await h.pipe({ op: 'snapshot', sessionId: late.sessionId })).events.some(e => e.type === 'turn/end'))
    await select(right, `select:${B}`)
    const three = await admit(h, left, window, codes[2])
    assert.equal(three.replace, true)
    assert.equal(three.route.binding.individualId, B)
    assert.deepEqual((await settle(h, left, three)).inputs, [codes[2]])
    await h.pipe({ op: 'release' })
    await settle(h, left, late)
    heldReplySession = late.sessionId
    const old = await h.pipe({ op: 'snapshot', sessionId: late.sessionId })
    assert.ok(old.events.some(e => e.type === 'assistant/message' && e.data.message.content[0].text === 'late synthetic reply'))
    await select(right, 'clear')
    const four = await admit(h, left, window, codes[3])
    assert.equal(four.replace, true)
    assert.equal(four.route.status, 'no_individual')
    assert.deepEqual((await settle(h, left, four)).inputs, [codes[3]])
  })
  const previous = (await left.ready()).instanceId
  left.close(); right.close(); await idle()
  left = client(); right = client()
  assert.notEqual((await left.ready()).instanceId, previous)
  await select(right, `select:${B}`)
  await withHost('closed-feedback', async h => {
    await h.call('session/resume', { sessionId: heldReplySession })
    const [reply] = JSON.parse(await readFile(refFile(heldReplySession), 'utf8'))
    assert.equal(reply.individualId, A)
    const args = { sessionId: reply.sessionId, messageId: reply.messageId }
    const put = await h.pipe({ ...args, op: 'feedback-put', rating: 'positive', ifVersion: null })
    assert.ok(put.ok, JSON.stringify(put))
    const correction = await h.pipe({ ...args, op: 'feedback-put', rating: 'negative', ifVersion: put.value.version })
    assert.ok(correction.ok, JSON.stringify(correction))
    const withdrawal = await h.pipe({ ...args, op: 'feedback-delete', ifVersion: correction.value.version })
    assert.ok(withdrawal.ok, JSON.stringify(withdrawal))
    const log = await h.pipe({ op: 'snapshot', sessionId: reply.sessionId })
    const source = { session: sessionOf(log), flush: async () => log.flushed }
    const receipts = await appendClosedRoundFeedback(left, reply, source)
    assert.equal(receipts.length, 3)
    assert.deepEqual(await appendClosedRoundFeedback(left, reply, source), receipts)
    assert.equal((await left.listIndividuals()).current, B)
    assert.deepEqual(await h.rows(), [])
    for (const row of receipts) found.push({ ...row, sessionId: reply.sessionId, individualId: A })
  })
} finally { left.close(); right.close(); await idle() }

const paths = await readdir(join(dshHome, 'sessions'), { recursive: true })
const transcripts = new Map()
for (const path of paths.filter(p => p.endsWith('/session.v4.jsonl'))) {
  const [header, ...events] = (await readFile(join(dshHome, 'sessions', path), 'utf8')).trim().split('\n').map(JSON.parse)
  transcripts.set(header.id, events)
}
const records = new Map()
for (const row of found) {
  const key = row.receiptRef.split(':').at(-1)
  const { event } = JSON.parse(await readFile(join(fixture, 'individuals', row.individualId, 'events', `${key}.json`), 'utf8'))
  const source = JSON.parse(event.transcriptRef)
  assert.equal(source.seq, row.seq)
  assert.deepEqual(JSON.parse(source.transcript), { namespace: 'app-b', sessionId: row.sessionId })
  assert.equal(transcripts.get(row.sessionId).find(e => e.seq === row.seq)?.type, row.type)
  records.set(row.receiptRef, event)
}
assert.equal(found.length, records.size)
const belonging = text => [...records.values()].filter(e => e.text === text).map(e => e.individualId)
assert.deepEqual(codes.map(belonging), [[A], [A], [B], []])
assert.deepEqual(belonging('late synthetic reply'), [A])
const feedback = [...records.values()].filter(e => ['feedback', 'correction', 'withdrawal'].includes(e.kind))
assert.deepEqual(feedback.map(e => [e.kind, e.individualId]), [['feedback', A], ['correction', A], ['withdrawal', A]])
assert.ok(feedback.every(e => !e.text.includes('synthetic fixture note')))
const feedbackKeys = [...records.entries()].filter(([, entry]) => feedback.includes(entry)).map(([ref]) => ref.split(':').at(-1))
assert.equal(feedback[0].target, null)
assert.deepEqual(feedback.slice(1).map(e => e.target?.key), feedbackKeys.slice(0, 2))
const delayed = [...records.values()].find(e => e.text === 'late synthetic reply')
for (const event of feedback) {
  assert.equal(event.sessionId, delayed.sessionId)
  assert.equal(event.individualVersion, delayed.individualVersion)
  assert.equal(event.model, delayed.model)
}
for (const individualId of [A, B]) {
  const files = await readdir(join(fixture, 'individuals', individualId, 'events'))
  assert.equal(files.filter(file => file.endsWith('.json')).length, [...records.values()].filter(e => e.individualId === individualId).length)
}
console.log(JSON.stringify({ surface: 'real DSH SDK app, simulated windows; not TUI', durableReceipts: found.length,
  codes: ['A', 'A', 'B', 'none'], delayedReply: 'A', closedFeedbackAfterRestart: feedback.length,
  freshProviderHistoryVerified: true, restoredSourceCount: 2, realModel: false }))
