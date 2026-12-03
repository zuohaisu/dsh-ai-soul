// Synthetic upstream governance probe. Offline only; the DSH plugin has no such authority.
import assert from 'node:assert/strict'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const phase = process.argv[2], flow = process.argv[3]
assert.ok(['rejected', 'accepted', 'undone'].includes(phase) && (flow === undefined || (flow === 'single' && phase === 'accepted')),
  'usage: node govern.mjs rejected|accepted|undone [single (accepted only)]')
const root = process.cwd(), dir = join(root, 'fixture'), id = 'isolated-individual'
const fixture = JSON.parse(await readFile(join(dir, 'probe-access.json'), 'utf8')).a
assert.match(fixture.profileId, /^fixture-[a-f0-9]+$/)
const socket = join(dir, 'runtime.sock')
let stopped = false
for (let i = 0; i < 50; i++) {
  try { await lstat(socket) }
  catch (error) { if (error.code !== 'ENOENT') throw error; stopped = true; break }
  await sleep(100)
}
assert.ok(stopped, 'stop the isolated SDK service and close its clients first')
const servicePath = join(root, 'dsh/profiles/sdk-minimal/node_modules/@self-model/runtime-sdk/dist')
const { EvolutionStore } = await import(pathToFileURL(join(servicePath, 'state/evolution-store.js')))
const store = new EvolutionStore(join(dir, 'individuals'), id)
const current = await store.load()
const labels = flow === 'single' ? ['single-first'] : ['first', 'restart']
const audits = await Promise.all(labels.map(label => readFile(join(root, `${label}.jsonl`), 'utf8').then(data => data.trim().split('\n').map(JSON.parse))))
const original = audits[0].find(row => row.type === 'generated').payload
const toolReceipts = audits.flat().filter(row => row.type === 'receipt' && row.payload.type === 'tool/result').map(row => row.payload.receiptRef.split(':').at(-1))
const sourceRefs = [...new Set(toolReceipts)].map(key => ({ individualId: id, key }))
assert.equal(sourceRefs.length, 2)
const at = new Date().toISOString()
let result
if (phase === 'undone') {
  assert.equal(current.commit.decision?.status, 'accepted')
  result = await store.undo(original.commitVersion, current.version, at, 'synthetic-426-undo')
  assert.deepEqual(result.state.personality.rules, [])
} else {
  const supports = phase === 'accepted' ? sourceRefs : sourceRefs.slice(0, 1)
  result = await store.evolve({ schema: 'evolution-candidate/1', individualId: id, baseVersion: current.commit.stateVersion,
    memory: { schema: 'memory/1', id: `fixture-${phase}`, individualId: id, parent: null, kind: 'pattern',
      text: 'Synthetic fixed-tool test only', context: 'information incomplete', confidence: 1, salience: 1, at,
      supports, opposes: [], proposer: 'synthetic-426-fixture-controller', status: 'candidate' },
    change: { kind: 'localParameter', parameter: 'errorCostWeight', before: 1, after: 1.1 },
  }, at, `synthetic-426-${phase}`)
  assert.equal(result.commit.decision?.status, phase)
  assert.equal(result.commit.stateVersion === current.commit.stateVersion, phase === 'rejected')
}
await writeFile(join(root, 'expected-versions.json'), JSON.stringify({ phase, originalCommit: original.commitVersion,
  originalVersion: original.individualVersion, commit: result.version, version: result.commit.stateVersion }), { mode: 0o600 })
console.log(`Trusted synthetic offline operator recorded ${phase}; no plugin governance path was used`)
