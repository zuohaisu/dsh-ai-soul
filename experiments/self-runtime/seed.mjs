// Fixture producer, not part of the DSH runtime or end-user onboarding.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [upstreamBuild, directory, mode, ...extra] = process.argv.slice(2)
assert.ok(upstreamBuild && directory && isAbsolute(upstreamBuild) && isAbsolute(directory)
  && [undefined, '--individual-entry', '--single-individual'].includes(mode) && extra.length === 0,
  'usage: node seed.mjs ABS_UPSTREAM_CONTAINER_DIST ABS_NEW_FIXTURE_DIR [--individual-entry|--single-individual]')
const { setup, synthetic, other } = await import(pathToFileURL(join(upstreamBuild, 'test/fixtures/local-runtime.js')).href)
assert.equal(synthetic, 'isolated-individual')
assert.equal(other, 'other-individual')
await mkdir(directory, { mode: 0o700 }) // Refuse any existing directory, including a live service.
const entry = mode === '--individual-entry', single = mode === '--single-individual'
const { a, b } = await setup(directory, 0, 500, entry ? [synthetic, other, 'synthetic-creation-slot'] : undefined)
const file = (name, value) => writeFile(join(directory, name), JSON.stringify(value), { mode: 0o600, flag: 'wx' })
if (entry) {
  const profile = JSON.parse(await readFile(join(directory, 'profile.json'), 'utf8'))
  assert.deepEqual(profile.grants.find(g => g.id === 'b')?.individuals, [synthetic, other, 'synthetic-creation-slot'],
    'entry probe requires the #66 upstream fixture')
  await file('individual-entry.json', { schema: 'synthetic-individual-entry/1' })
  await file('task-memory.json', { schema: 'synthetic-task-memory/1', tasks: [synthetic, other].map(individualId => ({
    individualId, taskId: 'dsh-contract', branchId: 'main', grants: ['b'],
  })) })
}
if (single) {
  await file('individual-entry.json', { schema: 'synthetic-individual-entry/1' })
  await file('task-memory.json', { schema: 'synthetic-task-memory/1', tasks: [
    { individualId: synthetic, taskId: 'dsh-single', branchId: 'main', grants: ['a'] },
  ] })
}
await file('probe-access.json', entry ? { b } : { a })
