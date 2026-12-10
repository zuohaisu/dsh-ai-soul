import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const packageJson = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))

function npm(args, options = {}) {
  return execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  })
}

test('npm artifact contains only release-safe package inputs and installs cleanly', () => {
  const dryRun = JSON.parse(npm(['pack', '--dry-run', '--json'], { cwd: repoRoot }))[0]
  const paths = dryRun.files.map((file) => file.path)

  assert.equal(dryRun.name, packageJson.name)
  assert.equal(dryRun.version, packageJson.version)
  assert.ok(paths.includes('LICENSE'), 'Apache-2.0 LICENSE must ship')
  assert.ok(paths.includes('package.json'))
  assert.ok(paths.includes('cordis.patch.yml'))
  assert.ok(paths.includes('src/index.js'))
  assert.ok(paths.every((path) => !path.startsWith('test/')), 'tests must not ship')
  assert.ok(paths.every((path) => !path.startsWith('souls/')), 'local Soul data must not ship')
  assert.ok(paths.every((path) => !path.startsWith('docs/evidence/')), 'runtime evidence must not ship')
  assert.ok(paths.every((path) => !path.includes('.env')), 'environment files must not ship')

  const work = mkdtempSync(join(tmpdir(), 'dsh-ai-soul-pack-'))
  try {
    const packed = JSON.parse(npm(['pack', '--json', '--pack-destination', work], { cwd: repoRoot }))[0]
    const tarball = join(work, packed.filename)
    npm(['init', '-y'], { cwd: work })
    const sdk = join(work, 'fixture-sdk')
    mkdirSync(sdk)
    writeFileSync(join(sdk, 'package.json'), JSON.stringify({
      name: '@self-model/runtime-sdk', version: '0.0.0', type: 'module', exports: './index.js',
    }))
    writeFileSync(join(sdk, 'index.js'), `
      import assert from 'node:assert/strict'
      export class LocalRuntimeClient {
        constructor({ profileId, token, directory }) {
          assert.equal(profileId, 'fixture-profile')
          assert.equal(token, 'c'.repeat(64))
          assert.equal(directory, process.env.FIXTURE_RUNTIME_DIR)
        }
      }
    `)
    npm(['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', tarball, sdk], { cwd: work })

    const installedPackage = JSON.parse(readFileSync(join(work, 'node_modules', packageJson.name, 'package.json'), 'utf8'))
    assert.equal(installedPackage.license, 'Apache-2.0')
    assert.deepEqual(installedPackage.dsh, packageJson.dsh)

    assert.deepEqual(installedPackage.exports, {
      '.': './src/index.js',
      './client': './src/client/individual-label.js',
      './package.json': './package.json',
    })
    assert.equal(installedPackage.bin, undefined)
    assert.ok(!paths.some(path => /^src\/(cli|core)\//.test(path)))

    const runtimeDir = join(work, 'fixture-runtime')
    const hostStateDir = join(work, 'fixture-host-state')
    mkdirSync(runtimeDir, { mode: 0o700 })
    mkdirSync(hostStateDir, { mode: 0o700 })
    const importScript = `
      import assert from 'node:assert/strict'
      import * as plugin from 'dsh-ai-soul'
      assert.deepEqual(Object.keys(plugin), ['apply', 'inject', 'name'])
      assert.equal(plugin.name, 'ai-soul')
      assert.deepEqual(plugin.inject, ['systemPrompt'])
      assert.match(import.meta.resolve('dsh-ai-soul/client'), /src\\/client\\/individual-label\\.js$/)
      assert.match(import.meta.resolve('dsh-ai-soul/package.json'), /dsh-ai-soul\\/package\\.json$/)
      await assert.rejects(import('dsh-ai-soul/core'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
      await assert.rejects(import('dsh-ai-soul/profile-configure'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
      const base = {
        profileId: 'fixture-profile', namespace: 'fixture-installation', taskId: 'fixture-task', branchId: 'main',
        runtimeDir: ${JSON.stringify(runtimeDir)}, hostStateDir: ${JSON.stringify(hostStateDir)},
      }
      const installedModes = [
        { ...base, mode: 'synthetic', individualId: 'fixture-individual' },
        { ...base, mode: 'synthetic-single' },
      ]
      for (const selfRuntime of installedModes) {
        const events = new Set()
        const commands = []
        const sub = {
          on: event => events.add(event),
          commands: { register: command => commands.push(command.name) },
          inject: (services, mount) => {
            if (services.includes('commands')) {
              assert.deepEqual(services, ['commands'])
              return mount({ commands: { register: command => commands.push(command.name) } })
            }
            assert.deepEqual(services, ['connection', 'sessionPersistence'])
          },
        }
        const ctx = {
          ...sub, systemPrompt: { context() {} }, emit() {},
          inject(services, mount) {
            assert.deepEqual(services, ['sessions'])
            mount(sub)
          },
        }
        await plugin.apply(ctx, { selfRuntime })
        assert.equal(events.has('agent/created'), true)
        assert.equal(events.has('session/event'), true)
        assert.equal(events.has('agent/pre-step'), selfRuntime.mode === 'synthetic-single')
        assert.deepEqual(commands, selfRuntime.mode === 'synthetic' ? ['self-runtime-status'] : ['ai-soul-rename'])
      }
    `
    execFileSync(process.execPath, ['--input-type=module', '--eval', importScript], {
      cwd: work, stdio: 'pipe',
      env: { DSH_SOUL_SELF_RUNTIME_TOKEN: 'c'.repeat(64), FIXTURE_RUNTIME_DIR: runtimeDir },
    })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})
