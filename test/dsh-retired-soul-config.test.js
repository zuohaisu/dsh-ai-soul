import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'

const sourceDir = realpathSync(fileURLToPath(new URL('../src', import.meta.url)))
const plugin = pathToFileURL(`${sourceDir}/index.js`).href
const permission = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission'

test('retired, mixed and empty plugin configurations fail before file access or host effects', () => {
  const child = spawnSync(process.execPath, [
    '--no-warnings', permission, `--allow-fs-read=${sourceDir}/`,
    '--input-type=module', '--eval', `
      import assert from 'node:assert/strict'
      import fs from 'node:fs/promises'
      import { syncBuiltinESMExports } from 'node:module'
      import { apply } from ${JSON.stringify(plugin)}

      const access = []
      for (const name of ['readFile', 'writeFile', 'open', 'readdir', 'lstat', 'stat', 'realpath', 'mkdir', 'link', 'rename', 'unlink']) {
        fs[name] = async () => { access.push(name); throw new Error('unexpected filesystem operation') }
      }
      syncBuiltinESMExports()
      const touched = []
      const record = name => () => { touched.push(name) }
      const ctx = {
        systemPrompt: { context: record('context') },
        commands: { register: record('command') },
        get: record('get'), inject: record('inject'), on: record('on'), emit: record('emit'),
      }
      const storeDir = '/synthetic/legacy-store-secret'
      const runtimeDir = '/synthetic/runtime-secret'
      assert.equal(process.permission.has('fs.read', storeDir), false)
      assert.equal(process.permission.has('fs.read', runtimeDir), false)
      const legacy = {
        soulId: 'secret-soul',
        storeDir,
        firstEncounterParticipant: { id: 'secret-participant' },
        contextOrder: -10,
        cognitiveMemorySelection: [],
        cognitiveMemoryStoreDir: '/synthetic/memory-secret',
      }
      const legacyError = {
        code: 'DSH_AI_SOUL_LEGACY_PROFILE',
        message: 'Legacy Soul profiles are retired. Configure Self Runtime in a separate DSH profile.',
      }
      const mixedError = {
        code: 'DSH_AI_SOUL_MIXED_PROFILE',
        message: 'Self Runtime and legacy Soul settings cannot be combined. Configure a separate Self Runtime profile.',
      }
      const missingError = {
        code: 'DSH_AI_SOUL_RUNTIME_NOT_CONFIGURED',
        message: 'Explicit Self Runtime profile configuration is required.',
      }
      for (const [key, value] of Object.entries(legacy)) {
        await assert.rejects(apply(ctx, { [key]: value }), legacyError)
        await assert.rejects(apply(ctx, { [key]: null }), legacyError)
        await assert.rejects(apply(ctx, { [key]: null, selfRuntime: { runtimeDir } }), mixedError)
      }
      await assert.rejects(apply(ctx, legacy), legacyError)
      await assert.rejects(apply(ctx, { ...legacy, selfRuntime: { runtimeDir } }), mixedError)
      await assert.rejects(apply(ctx, {}), missingError)
      await assert.rejects(apply(ctx), missingError)
      assert.deepEqual(access, [])
      assert.deepEqual(touched, [])
    `,
  ], { encoding: 'utf8', env: {} })
  assert.ifError(child.error)
  assert.equal(child.status, 0, child.stderr)
  assert.equal(child.stdout, '')
  assert.equal(child.stderr, '')
})
