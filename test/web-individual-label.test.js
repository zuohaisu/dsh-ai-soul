import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

test('Web header keys its label to the selected session and ignores a late answer after switching', async () => {
  let register, cleanup, retry, resolveRead
  const rendered = [], requests = []
  const react = {
    createElement: (component, props) => ({ component, props }),
    useState: initial => [initial, value => rendered.push(value)],
    useEffect: effect => { cleanup = effect() },
  }
  const factoryHost = { load({ id, factory }) {
    assert.equal(id, 'dsh-ai-soul')
    const plugin = factory(key => { assert.equal(key, 'react'); return react })
    plugin.apply({ slots: { inject: (_, mount) => mount(), register: (entry, component) => {
      assert.equal(entry.name, 'conversation.session.header.utilities')
      register = component
    } } })
  } }
  runInNewContext(await readFile(new URL('../src/client/individual-label.js', import.meta.url), 'utf8'), {
    window: { __ModuleLoader__: factoryHost }, URLSearchParams, AbortController, AbortSignal,
    setTimeout: fn => { retry = fn }, clearTimeout: () => {},
    fetch: (url, options) => {
      requests.push({ url, options })
      return new Promise(resolve => { resolveRead = resolve })
    },
  })
  const open = sessionId => {
    const { component, props } = register({ sessionId })
    assert.equal(props.key, sessionId)
    assert.equal(component(props), null)
  }
  const tick = () => new Promise(resolve => setImmediate(resolve))
  open('first')
  const old = resolveRead
  cleanup()
  open('second')
  old(Response.json({ name: 'Other session' }))
  await tick()
  assert.deepEqual(rendered, [])
  resolveRead(Response.json({ name: null }))
  await tick()
  assert.deepEqual(rendered, [null])
  retry()
  resolveRead(Response.json({ name: 'Cedar' }))
  await tick()
  retry()
  resolveRead(new Response(null, { status: 503 }))
  await tick()
  assert.deepEqual(rendered, [null, 'Cedar', null])
  assert.deepEqual(requests.map(row => row.url.split('=')[1]), ['first', 'second', 'second', 'second'])
  assert.equal(requests[0].options.signal.aborted, true)
  cleanup()
})
