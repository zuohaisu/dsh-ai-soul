import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
const root = process.cwd(), dist = process.argv[2], dsh = join(dist, 'lib/bin.js'), mode = process.argv[3] ?? 'both'
const fixture = join(root, 'fixture'), hostState = join(root, 'host-state'), work = join(root, 'workspace'), home = join(root, 'dsh')
const isolatedHome = join(root, 'home')
const options = JSON.parse(await readFile(join(fixture, 'probe-access.json'), 'utf8')).a
assert.match(options.profileId, /^fixture-[a-f0-9]+$/)
assert.match(options.token, /^[a-f0-9]{64}$/)
assert.ok(!process.env.DSH_HOME, 'driver sets its own DSH_HOME; do not inherit a user profile')
assert.ok(['both', 'deny', 'versions'].includes(mode), 'usage: node drive.mjs DSH_INSTALL_DIR [both|deny|versions] [FIXTURE_LABEL]')
for (const d of [hostState, work, isolatedHome]) await mkdir(d, { mode: 0o700, recursive: true })
const section = 'self-runtime:individual'
const config = { mode: 'synthetic', runtimeDir: fixture, hostStateDir: hostState, profileId: options.profileId, individualId: 'isolated-individual', namespace: 'app-a', taskId: 'test-dsh-scope', branchId: 'main' }
const overlay = join(root, 'overlay.yml')
const disabled = ['llm-deepseek', 'session-log-deepseek', 'plugin-package-inventory-deepseek', 'deepseek-llm-api-extensions', 'persistent-bash', 'persistent-pwsh', 'tool-fs', 'tool-working-directory']
await writeFile(overlay, disabled.map(id => `- id: ${id}\n  disabled: true\n`).join('') + `- id: ai-soul\n  config:\n    selfRuntime: ${JSON.stringify(config)}\n- insert:\n    - id: commands\n      name: '@deepseek-ai/dsh-commands'\n    - id: message-feedback\n      name: '@deepseek-ai/dsh-message-feedback'\n      config: { maxNoteBytes: 4096 }\n    - id: synthetic-fixture\n      name: ${JSON.stringify(fileURLToPath(new URL('./provider.mjs', import.meta.url)))}\n`, { mode: 0o600 })
const tag = process.argv[4] ?? 'verified'
assert.match(tag, /^[a-z0-9-]+$/)
const sessions = [`synthetic-dsh-${tag}`, `synthetic-dsh-fresh-${tag}`]
const sha = text => createHash('sha256').update(text).digest('hex')
async function host(label, action) {
  const audit = join(root, `${label}.jsonl`)
  await writeFile(audit, '', { mode: 0o600 })
  const p = spawn(process.execPath, [dsh, '--profile', 'sdk-minimal', '--patch', overlay], { cwd: work, env: {
    PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: isolatedHome, DSH_HOME: home, DSH_AGENTS_HOME: join(root, 'agents'),
    DSH_SOUL_SELF_RUNTIME_TOKEN: mode === 'deny' ? '0'.repeat(64) : options.token, DSH_DIST: dist, AUDIT: audit,
  }, stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'] })
  let stderr = '', stdout = '', id = 0
  p.stderr.on('data', c => { stderr += String(c) })
  const exit = once(p, 'close'), replies = new Map(), events = []
  createInterface({ input: p.stdout }).on('line', line => {
    stdout += `${line}\n`
    let data
    try { data = JSON.parse(line) } catch { return }
    if (replies.has(data.id)) replies.get(data.id)(data)
    if (data.method === 'session.event') events.push(data.params)
  })
  const feedback = createInterface({ input: p.stdio[4] })
  async function rpc(method, params) {
    const next = ++id
    let timer
    try {
      return await Promise.race([
        new Promise(resolve => { replies.set(next, resolve); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: next, method, params })}\n`) }),
        exit.then(([code]) => { throw new Error(`DSH exit ${code}: ${method}`) }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timeout ${method}`)), 7000) }),
      ])
    } finally { clearTimeout(timer); replies.delete(next) }
  }
  async function ok(method, params) { const r = await rpc(method, params); assert.ok(!r.error, JSON.stringify(r)); return r.result }
  async function hostFeedback(method, args) {
    const result = once(feedback, 'line', { signal: AbortSignal.timeout(5000) })
    p.stdio[3].write(`${JSON.stringify({ method, args })}\n`)
    return JSON.parse((await result)[0])
  }
  async function rows() { return (await readFile(audit, 'utf8')).split('\n').slice(0, -1).map(JSON.parse) }
  async function waitCapture(s, seq) {
    for (let i = 0; i < 120; i++) {
      const evidence = await rows()
      const captured = evidence.findLast(r => r.type === 'capture' && r.payload.sessionId === s && r.payload.capturedThrough >= seq)
      if (captured) return captured.payload
      await sleep(50)
    }
    throw new Error(`missing capture ${s} seq ${seq}`)
  }
  try {
    await ok('initialize', { cwd: work, provider: 'synthetic-fixture', model: 'scripted', maxTokens: 128 })
    return await action({ rpc, ok, events, hostFeedback, rows, waitCapture })
  } finally {
    p.stdio[3].end(); p.stdin.end()
    const timer = setTimeout(() => p.kill('SIGTERM'), 1200), kill = setTimeout(() => p.kill('SIGKILL'), 3000)
    try { await exit } finally { clearTimeout(timer); clearTimeout(kill) }
    await writeFile(join(root, `${label}.stderr`), stderr, { mode: 0o600 })
    await writeFile(join(root, `${label}.rpc.jsonl`), stdout, { mode: 0o600 })
    if (stderr) process.stderr.write(stderr)
  }
}
const primary = sessions[0]
if (mode === 'versions') {
  const expected = JSON.parse(await readFile(join(root, 'expected-versions.json'), 'utf8'))
  await host(`versions-${expected.phase}`, async h => {
    await h.ok('session/resume', { sessionId: primary })
    const old = await h.waitCapture(primary, 1)
    assert.equal(old.commitVersion, expected.originalCommit)
    assert.equal(old.individualVersion, expected.originalVersion)
    const newSession = `synthetic-${tag}-${expected.phase}`
    await h.ok('session/prompt', { sessionId: newSession, contentBlocks: [{ type: 'text', text: 'synthetic governed revision check' }] })
    await h.ok('session/wait', { sessionId: newSession })
    const end = h.events.findLast(x => x.sessionId === newSession && x.event.type === 'turn/end').event
    assert.equal(end.data.reason.kind, 'completed')
    const current = await h.waitCapture(newSession, end.seq)
    assert.equal(current.commitVersion, expected.commit)
    assert.equal(current.individualVersion, expected.version)
    const requests = (await h.rows()).filter(r => r.type === 'provider')
    assert.equal(requests.length, 2)
    assert.ok(requests.every(r => r.compiledHash === current.compiledHash))
  })
  console.log(`Old DSH session stayed pinned; fresh session/provider used expected ${expected.phase} version`)
} else if (mode === 'deny') {
  const stateDir = join(fixture, 'individuals/isolated-individual/events')
  const list = () => readdir(stateDir).catch(error => { if (error.code === 'ENOENT') return []; throw error })
  const previous = (await list()).sort()
  await host('deny', async h => {
    const response = await h.rpc('session/prompt', { sessionId: 'unauthorized-root', contentBlocks: [{ type: 'text', text: 'synthetic must not deliver' }] })
    assert.ok(response.error)
    const rows = await h.rows()
    assert.equal(rows.length, 0)
  })
  assert.deepEqual((await list()).sort(), previous)
  console.log('Invalid synthetic grant refused before any provider call or canonical observation')
  process.exitCode = 0
} else if (mode === 'both') {
  const start = await host('first', async h => {
    await h.ok('session/prompt', { sessionId: primary, contentBlocks: [{ type: 'text', text: 'synthetic first code alpha-426' }] })
    await h.ok('session/wait', { sessionId: primary })
    const transcript = h.events.filter(x => x.sessionId === primary).map(x => x.event)
    const end = transcript.findLast(e => e.type === 'turn/end')
    assert.equal(end?.data.reason.kind, 'completed')
    const capture = await h.waitCapture(primary, end.seq)
    assert.notEqual(capture.admittedSeq, null)
    const report = await h.hostFeedback('status', { sessionId: primary })
    assert.equal(report?.result?.kind, 'success', JSON.stringify(report))
    assert.equal(JSON.parse(report.result.text).status, 'captured')
    const assistant = transcript.findLast(e => e.type === 'assistant/message')
    const item = { sessionId: primary, messageId: assistant.data.message.id, rating: 'positive', note: 'synthetic feedback 426', ifVersion: null }
    const put = await h.hostFeedback('put', item)
    assert.ok(put.ok, JSON.stringify(put))
    const edited = await h.hostFeedback('put', { ...item, rating: 'negative', ifVersion: put.value.version })
    assert.ok(edited.ok, JSON.stringify(edited))
    const removed = await h.hostFeedback('delete', { sessionId: primary, messageId: item.messageId, ifVersion: edited.value.version })
    assert.ok(removed.ok, JSON.stringify(removed))
    const last = h.events.findLast(x => x.sessionId === primary && x.event.type === 'feedback/message-delete')?.event
    assert.ok(last)
    const completed = await h.waitCapture(primary, last.seq)
    const rows = await h.rows()
    assert.equal(rows.filter(r => r.type === 'tool-executed').length, 1)
    assert.equal(rows.filter(r => r.type === 'provider').length, 2)
    assert.ok(rows.filter(r => r.type === 'provider').every(r => r.compiledHash === capture.compiledHash))
    assert.equal(sha(transcript.find(e => e.seq === capture.admittedSeq).data.source.sections.find(x => x.name === section).text), capture.compiledHash)
    return { completed, receipts: rows.filter(r => r.type === 'receipt').map(x => x.payload) }
  })
  const reloaded = await host('restart', async h => {
    await h.ok('session/resume', { sessionId: primary })
    const restored = await h.waitCapture(primary, start.completed.capturedThrough)
    assert.equal(restored.commitVersion, start.completed.commitVersion)
    assert.deepEqual((await h.rows()).filter(r => r.type === 'receipt').map(r => r.payload), start.receipts)
    await h.ok('session/prompt', { sessionId: sessions[1], contentBlocks: [{ type: 'text', text: 'synthetic fresh code beta-426' }] })
    await h.ok('session/wait', { sessionId: sessions[1] })
    const end = h.events.findLast(x => x.sessionId === sessions[1] && x.event.type === 'turn/end').event
    assert.equal(end.data.reason.kind, 'completed')
    const fresh = await h.waitCapture(sessions[1], end.seq)
    const rows = await h.rows()
    assert.equal(rows.filter(r => r.type === 'tool-executed').length, 1)
    assert.equal(rows.filter(r => r.type === 'provider').length, 2)
    assert.ok(rows.filter(r => r.type === 'provider').every(r => r.compiledHash === fresh.compiledHash))
    return rows
  })
  const all = [...start.receipts, ...reloaded.filter(r => r.type === 'receipt' && r.payload.sessionId === sessions[1]).map(r => r.payload)]
  const paths = await readdir(join(home, 'sessions'), { recursive: true })
  const transcripts = new Map()
  for (const id of sessions) {
    const file = paths.find(p => p.endsWith(`/${id}/session.v4.jsonl`))
    assert.ok(file, `missing durable DSH transcript ${id}`)
    const [header, ...events] = (await readFile(join(home, 'sessions', file), 'utf8')).trim().split('\n').map(JSON.parse)
    assert.equal(header.id, id)
    transcripts.set(id, new Map(events.map(e => [e.seq, e])))
    const rows = all.filter(r => r.sessionId === id)
    assert.deepEqual(rows.map(r => r.seq), [...new Set(rows.map(r => r.seq))].sort((a, b) => a - b))
  }
  assert.equal(new Set(all.map(r => r.receiptRef)).size, all.length)
  for (const row of all) {
    const key = row.receiptRef.split(':').at(-1)
    const entry = JSON.parse(await readFile(join(fixture, 'individuals/isolated-individual/events', `${key}.json`), 'utf8')).event
    assert.equal(entry.sessionId, row.sessionId)
    assert.deepEqual(JSON.parse(entry.transcriptRef), { namespace: 'app-a', sessionId: row.sessionId, seq: row.seq })
    const original = transcripts.get(row.sessionId).get(row.seq)
    assert.equal(original.type, row.type)
    if (row.type === 'user/message') assert.equal(entry.text, original.data.content[0].text)
    if (row.type === 'tool/result') {
      assert.equal(original.data.message.content[0].text, 'synthetic-tool-result-426')
      assert.equal(JSON.parse(entry.text).text, original.data.message.content[0].text)
      assert.equal(JSON.parse(entry.text).callId, original.data.message.toolCallId)
    }
    if (row.type === 'feedback/message-put') assert.equal(JSON.parse(entry.text).note, original.data.item.note)
  }
  console.log(JSON.stringify({ twoRealDshLaunches: true, distinctSessions: 2, providerRequests: 4, toolsExecuted: 2, durableReceiptsAndSources: all.length, deduplicatedOnRestart: start.receipts.length, feedbackEvents: all.filter(r => r.type.startsWith('feedback')).length, transcriptFileCount: paths.filter(p => p.endsWith('.jsonl')).length }))
}
