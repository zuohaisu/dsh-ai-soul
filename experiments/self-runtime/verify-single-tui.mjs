// Offline evidence check for the synthetic stock-TUI run. This reads files only.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

const root = process.argv[2]
assert.ok(root && isAbsolute(root), 'usage: node verify-single-tui.mjs ABSOLUTE_STAGING_DIR')
const file = name => join(root, name)
const json = name => JSON.parse(readFileSync(file(name), 'utf8'))
const jsonl = text => text.trim().split('\n').map(JSON.parse)
assert.match(json('fixture/probe-access.json').a.profileId, /^fixture-[a-f0-9]+$/)
const recovered = existsSync(file('recover.audit'))
const windows = ['alpha', 'beta', 'recall', 'resume', ...(recovered ? ['recover'] : [])]
const audits = new Map([...windows, 'feedback-add', 'feedback-edit', 'deny'].map(slot => [slot, jsonl(readFileSync(file(`${slot}.audit`), 'utf8'))]))
const sessions = new Map()
for (const name of readdirSync(file('dsh/sessions'), { recursive: true }).filter(p => /\/session\.v4\.jsonl(?:\.zstd)?$/.test(p))) {
  const path = file(join('dsh/sessions', name))
  // The native JSONL writer produces concatenated zstd frames.
  const raw = name.endsWith('.zstd') ? execFileSync('zstd', ['-dc', path], { encoding: 'utf8' }) : readFileSync(path, 'utf8')
  const [header, ...events] = jsonl(raw)
  assert.equal(header.version, 4)
  sessions.set(header.id, events)
}
const store = 'fixture/individuals/isolated-individual/events'
const events = new Map(readdirSync(file(store)).filter(p => p.endsWith('.json')).map(p => [p.slice(0, -5), json(join(store, p)).event]))
const refs = new Set(), feedback = new Map()
let replays = 0
for (const rows of audits.values()) {
  for (const { payload: row } of rows.filter(x => x.type === 'receipt')) {
    assert.match(row.receiptRef, /^experience:isolated-individual:[a-f0-9]{64}$/)
    const key = row.receiptRef.split(':').at(-1)
    const stored = events.get(key)
    const { seq, transcript } = JSON.parse(stored.transcriptRef)
    const host = sessions.get(row.sessionId)[seq]
    assert.equal(seq, row.seq)
    assert.deepEqual(JSON.parse(transcript), { namespace: 'app-a', sessionId: row.sessionId })
    assert.equal(host.seq, seq)
    assert.equal(host.type, row.type)
    if (host.type === 'user/message') assert.equal(stored.text, host.data.content[0].text)
    if (host.type === 'assistant/message') assert.equal(stored.text, host.data.message.content[0].text)
    if (host.type.startsWith('feedback/')) {
      const { type, data } = JSON.parse(stored.text)
      assert.equal(type, host.type)
      const item = host.data.item ?? host.data
      assert.equal((data.item ?? data).messageId, item.messageId)
      assert.equal(data.item?.rating, host.data.item?.rating)
      assert.equal(sessions.get(row.sessionId).find(e => e.type === 'assistant/message').data.message.id, item.messageId)
      feedback.set(key, { sessionId: row.sessionId, kind: stored.kind, target: stored.target?.key ?? null })
    }
    if (refs.has(key)) replays++
    refs.add(key)
  }
}
assert.deepEqual(refs, new Set(events.keys()))
assert.equal(refs.size, recovered ? 14 : 12)
assert.ok(replays >= 2)
const generated = slot => audits.get(slot).find(x => x.type === 'generated').payload
const alpha = generated('alpha'), beta = generated('beta'), resumed = generated('resume'), fresh = generated('recall')
const effective = json('expected-versions.json')
assert.notEqual(alpha.sessionId, beta.sessionId)
assert.notEqual(fresh.sessionId, alpha.sessionId)
assert.notEqual(fresh.sessionId, beta.sessionId)
assert.notEqual(effective.originalVersion, effective.version)
assert.deepEqual([alpha.commitVersion, alpha.individualVersion], [effective.originalCommit, effective.originalVersion])
assert.deepEqual([beta.commitVersion, beta.individualVersion], [alpha.commitVersion, alpha.individualVersion])
assert.deepEqual([resumed.sessionId, resumed.commitVersion, resumed.individualVersion], [alpha.sessionId, alpha.commitVersion, alpha.individualVersion])
assert.deepEqual([fresh.commitVersion, fresh.individualVersion], [effective.commit, effective.version])
for (const slot of windows) {
  const rows = audits.get(slot)
  const compiled = generated(slot)
  assert.equal(compiled.individualId, 'isolated-individual')
  const admitted = rows.find(x => x.type === 'admission' && x.payload.turn === compiled.turn).payload
  const requests = rows.filter(x => x.type === 'provider')
  assert.equal(requests.length, 1)
  const request = requests[0]
  const admittedEvent = sessions.get(compiled.sessionId)[admitted.admittedSeq]
  const section = admittedEvent.data.source.sections.find(x => x.name === 'self-runtime:individual').text
  assert.equal(createHash('sha256').update(section).digest('hex'), compiled.hash)
  assert.equal(admitted.contextHash, compiled.hash)
  assert.equal(request.hash, compiled.hash)
  if (slot === 'recall') assert.deepEqual(new Map(request.sources.map(x => [x.sessionId, x.text])),
    new Map([[alpha.sessionId, 'synthetic ledger marker tui-alpha-426'], [beta.sessionId, 'synthetic ledger marker tui-beta-426']]))
  for (const source of request.sources) {
    assert.equal(events.get(source.key).text, source.text)
    assert.equal(sessions.get(source.sessionId)[source.seq].data.content[0].text, source.text)
  }
  assert.ok(sessions.get(compiled.sessionId).some(x => x.type === 'assistant/message' && x.seq > admitted.admittedSeq))
  assert.match(readFileSync(file(`${slot}.pty`), 'utf8'), /7501;state=done:app=dsh-tui/)
}
const chain = [...feedback].filter(([, row]) => row.sessionId === alpha.sessionId)
assert.deepEqual(chain.map(([, row]) => row.kind), ['feedback', 'correction', 'withdrawal'])
assert.deepEqual(chain.slice(1).map(([, row]) => row.target), chain.slice(0, -1).map(([key]) => key))
assert.equal(feedback.size, 4)
const denied = audits.get('deny').find(x => x.type === 'failure' && x.payload.phase === 'admission')?.payload
assert.ok(denied)
assert.ok(!audits.get('deny').some(x => ['provider', 'receipt', 'generated'].includes(x.type)))
if (recovered) {
  const next = generated('recover')
  assert.equal(next.sessionId, denied.sessionId)
  assert.equal(next.turn, 2)
  const log = sessions.get(denied.sessionId)
  const blocked = log.find(e => e.type === 'turn/end' && e.data.turn === 1)
  assert.equal(blocked.data.reason.kind, 'blocked')
  assert.ok(!log.slice(0, blocked.seq).some(e => ['user/message', 'assistant/message', 'step/start'].includes(e.type)))
  const observations = [...events.values()].filter(e => e.sessionId === denied.sessionId)
  assert.deepEqual(observations.map(e => e.kind).sort(), ['claim', 'input'])
  assert.equal(observations.find(e => e.kind === 'input').text, 'synthetic first authorized input after a blocked turn')
}
console.log(JSON.stringify({ uniqueDurableReceipts: refs.size, matchingReplays: replays, scriptedRequests: windows.length,
  coldFeedback: feedback.size, sameSessionRecovery: recovered }))
