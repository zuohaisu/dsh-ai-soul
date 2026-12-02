// Test operator only: seed the default through the installed SDK, not the user-facing plugin.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { LocalRuntimeClient } from '@self-model/runtime-sdk'
const directory = process.argv[2]
assert.ok(directory && isAbsolute(directory), 'usage: node provision-single.mjs ABS_SYNTHETIC_FIXTURE')
const { a } = JSON.parse(await readFile(join(directory, 'probe-access.json'), 'utf8'))
assert.match(a.profileId, /^fixture-[a-f0-9]+$/)
const client = new LocalRuntimeClient({ ...a, directory })
try {
  const list = await client.listIndividuals()
  assert.equal(list.candidates.length, 1)
  assert.equal(list.creationSlot, null)
  const { individualId } = list.candidates[0]
  if (list.current === null) await client.confirmIndividual((await client.previewIndividual(individualId)).confirmation)
  assert.equal((await client.listIndividuals()).current, individualId)
} finally { client.close() }
