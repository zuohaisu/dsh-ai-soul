// Fixture producer, not part of the DSH runtime or end-user onboarding.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [upstreamBuild, directory] = process.argv.slice(2)
assert.ok(upstreamBuild && directory && isAbsolute(upstreamBuild) && isAbsolute(directory),
  'usage: node seed.mjs ABS_UPSTREAM_CONTAINER_DIST ABS_NEW_FIXTURE_DIR')
const { setup, synthetic } = await import(pathToFileURL(join(upstreamBuild, 'test/fixtures/local-runtime.js')).href)
assert.equal(synthetic, 'isolated-individual')
await mkdir(directory, { mode: 0o700 }) // Refuse any existing directory, including a live service.
const { a } = await setup(directory, 0, 500)
await writeFile(join(directory, 'probe-access.json'), JSON.stringify({ a }), { mode: 0o600, flag: 'wx' })
