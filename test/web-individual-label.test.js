import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

// A stateful stand-in for React's hooks: a re-render reads whatever the last
// setter stored, exactly like the shipped client entry relies on.
async function mount() {
  const requests = []
  let component, cleanup, resolveRead, retry
  const states = []
  let cursor = 0
  let captured = []
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState(initial) {
      const index = cursor++
      if (!(index in states)) states[index] = initial
      return [states[index], value => { states[index] = value }]
    },
    useEffect(fn) { captured.push(fn) },
  }
  const factoryHost = { load({ id, factory }) {
    assert.equal(id, 'dsh-ai-soul')
    const plugin = factory(key => { assert.equal(key, 'react'); return react })
    plugin.apply({ slots: { inject: (_, start) => start(), register: (entry, entryComponent) => {
      assert.equal(entry.name, 'conversation.session.header.utilities')
      component = entryComponent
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
  let status
  const render = props => {
    cursor = 0
    captured = []
    return { tree: status(props), effects: captured }
  }
  const open = sessionId => {
    const element = component({ sessionId })
    assert.ok(element, 'a session id mounts the status element')
    status = element.type
    const first = render({ sessionId })
    assert.equal(first.tree, null)
    for (const effect of first.effects) cleanup = effect()
    return first.tree
  }
  return { requests, open, render, cleanup: () => cleanup(), retry: () => retry,
    pending: () => resolveRead, resolve: value => resolveRead(value) }
}

const tick = () => new Promise(resolve => setImmediate(resolve))
const find = (node, predicate) => {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = find(child, predicate)
      if (hit) return hit
    }
    return null
  }
  if (!node || typeof node !== 'object') return null
  if (predicate(node)) return node
  return find(node.props?.children ?? [], predicate)
}
const textOf = node => Array.isArray(node) ? node.map(textOf).join('')
  : typeof node === 'string' ? node : textOf(node.props?.children ?? [])

test('Web header keys its status to the selected session and ignores a late answer after switching', async () => {
  const m = await mount()
  m.open('first')
  assert.equal(m.requests[0].url, 'api/ai-soul.status?sessionId=first')
  const late = m.pending()
  m.cleanup()
  assert.equal(m.requests[0].options.signal.aborted, true)
  m.open('second')
  late(Response.json({ status: 'bound', name: 'Other session' }))
  await tick()
  assert.equal(m.render({ sessionId: 'second' }).tree, null, 'a late answer from a closed session is ignored')
  m.cleanup()
})

test('Web header renders the bound individual, revision and captured position', async () => {
  const m = await mount()
  m.open('first')
  m.resolve(Response.json({
    status: 'bound', name: 'Cedar', individualId: 'isolated-individual', generation: 1, revision: 7,
    capturedThrough: 42, pending: false, failed: false, failure: null,
  }))
  await tick()
  const tree = m.render({ sessionId: 'first' }).tree
  assert.equal(tree.props['data-ai-soul-status'], 'bound')
  const dot = find(tree, node => node.props?.['aria-hidden'] === 'true')
  assert.equal(dot.props.style.background, '#2ea043')
  const label = find(tree, node => node.props?.['data-ai-soul-individual'] === 'Cedar')
  assert.equal(textOf(label), 'Cedar')
  assert.equal(find(tree, node => node.props?.['data-ai-soul-popover']), null, 'details stay closed until hover')
  tree.props.onMouseEnter()
  const hovered = m.render({ sessionId: 'first' }).tree
  const popover = find(hovered, node => node.props?.['data-ai-soul-popover'] === '')
  assert.ok(popover)
  assert.deepEqual(textOf(popover), '个体: isolated-individualRevision: 7已捕获至: #42绑定代数: 1')
  assert.equal(typeof m.retry(), 'function', 'a bound session keeps polling')
})

test('Web header names a capture failure and keeps internals out of the popover', async () => {
  const m = await mount()
  m.open('first')
  m.resolve(Response.json({ status: 'failed', name: null, individualId: 'isolated-individual', generation: 1, revision: 0,
    capturedThrough: 12, pending: false, failed: true, failure: 'receipt, authority or host persistence not confirmed' }))
  await tick()
  const tree = m.render({ sessionId: 'first' }).tree
  assert.equal(tree.props['data-ai-soul-status'], 'failed')
  const dot = find(tree, node => node.props?.['aria-hidden'] === 'true')
  assert.equal(dot.props.style.background, '#f85149')
  tree.props.onMouseEnter()
  const popover = find(m.render({ sessionId: 'first' }).tree, node => node.props?.['data-ai-soul-popover'] === '')
  assert.match(textOf(popover), /最近失败: receipt, authority or host persistence not confirmed/)
  assert.equal(textOf(popover).includes('/private'), false)
})

test('Web header clears and stops polling when the route is absent', async () => {
  const m = await mount()
  m.open('first')
  m.resolve(new Response(null, { status: 404 }))
  await tick()
  assert.equal(m.render({ sessionId: 'first' }).tree, null)
  assert.equal(m.retry(), undefined, 'a missing route does not schedule another read')
})
