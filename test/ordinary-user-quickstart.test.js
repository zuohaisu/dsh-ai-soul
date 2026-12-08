import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const quickstart = await readFile(new URL('../docs/quickstart.md', import.meta.url), 'utf8')
const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')

test('quickstart uses DSH to install the plugin and SDK into an isolated profile', () => {
  assert.match(quickstart, /verified plugin package, matching private `@self-model\/runtime-sdk`/)
  assert.match(quickstart, /isolated DSH home/)
  assert.match(quickstart, /dsh plugin --profile sdk-minimal add --offline "\$PLUGIN_TGZ" "\$SDK_TGZ"/)
  assert.match(quickstart, /\x60selfRuntime\x60 section/)
  assert.match(quickstart, /\x60synthetic-single\x60/)
  assert.match(quickstart, /DSH_SOUL_SELF_RUNTIME_TOKEN/)
})

test('README points to the current install and preserves the historical instructions', () => {
  assert.match(readme, /connects DeepSeek Harness to Self Runtime/)
  assert.match(readme, /\]\(docs\/quickstart\.md\)/)
  assert.match(readme, /Configure Self Runtime in a separate profile/)
  assert.match(readme, /github\.com\/zuohaisu\/dsh-ai-soul\/blob\/[0-9a-f]{40}\/docs\/quickstart\.md/)
})

test('quickstart explains what to do with each retirement diagnostic', () => {
  assert.match(quickstart, /DSH_AI_SOUL_LEGACY_PROFILE/)
  assert.match(quickstart, /DSH_AI_SOUL_MIXED_PROFILE/)
  assert.match(quickstart, /DSH_AI_SOUL_RUNTIME_NOT_CONFIGURED/)
  assert.doesNotMatch(quickstart, /dsh-ai-soul-(genesis|configure|preflight)/)
})
