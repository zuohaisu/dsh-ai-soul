import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

async function mount() {
  const requests = [], alerts = [], prompts = []
  let component, cleanup, resolveRead, retry, post = null, promptAnswer = null, profileResponse = null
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
  const window = {
    __ModuleLoader__: { load({ id, factory }) {
      assert.equal(id, 'dsh-ai-soul')
      const plugin = factory(key => { assert.equal(key, 'react'); return react })
      plugin.apply({ slots: { inject: (_, start) => start(), register: (entry, registered) => {
        assert.equal(entry.name, 'conversation.session.header.utilities')
        component = registered
      } } })
    } },
    prompt: (message, value) => { prompts.push([message, value]); return promptAnswer },
    alert: message => { alerts.push(message) },
  }
  runInNewContext(await readFile(new URL('../src/client/individual-label.js', import.meta.url), 'utf8'), {
    window, URLSearchParams, AbortController, AbortSignal,
    setTimeout: fn => { retry = fn }, clearTimeout: () => {},
    fetch: (url, options) => {
      const call = { url: String(url), options }
      requests.push(call)
      if (call.url.startsWith('api/ai-soul.rename')) return Promise.resolve(post)
      if (call.url.startsWith('api/ai-soul.profile')) return Promise.resolve(profileResponse)
      return new Promise(resolve => { resolveRead = resolve })
    },
  })
  let status
  const render = () => {
    cursor = 0
    captured = []
    return { tree: status({ sessionId: 'session' }), effects: captured }
  }
  let mounted = false
  const open = () => {
    const element = component({ sessionId: 'session' })
    status = element.type
    const first = render()
    if (!mounted) { assert.equal(first.tree, null); mounted = true }
    for (const effect of first.effects) cleanup = effect()
  }
  return {
    requests, alerts, prompts, render, open,
    cleanup: () => cleanup(), retry: () => retry, resolve: value => resolveRead(value),
    answer: value => { promptAnswer = value }, respond: value => { post = value },
    profile: value => { profileResponse = value },
  }
}

const tick = () => new Promise(resolve => setImmediate(resolve))
const textOf = node => Array.isArray(node) ? node.map(textOf).join('')
  : typeof node === 'string' ? node : textOf(node?.props?.children ?? [])
const find = (node, predicate) => {
  if (!node || typeof node !== 'object') return null
  if (predicate(node)) return node
  for (const child of node.props?.children ?? []) {
    const hit = find(child, predicate)
    if (hit) return hit
  }
  return null
}

test('the header label keys to the session, aborts on close and stops on 404', async () => {
  const m = await mount()
  m.open()
  assert.equal(m.requests[0].url, 'api/ai-soul.individual-label?sessionId=session')
  m.resolve(Response.json({ name: 'Cedar' }))
  await tick()
  assert.equal(textOf(find(m.render().tree, node => node.props?.['data-ai-soul-individual'] !== undefined)), 'Cedar')
  m.cleanup()
  assert.equal(m.requests[0].options.signal.aborted, true)
  m.open()
  assert.equal(m.requests.length, 2)
  m.resolve(new Response(null, { status: 404 }))
  await tick()
  assert.equal(m.requests.length, 2, 'a missing route stops polling')
  assert.equal(m.render().tree, null)
})

test('clicking the header name prompts, posts and shows the Runtime-confirmed name', async () => {
  const m = await mount()
  m.open()
  m.resolve(Response.json({ name: 'Cedar' }))
  await tick()
  const tree = m.render().tree
  const nameButton = find(tree, node => node.props?.['data-ai-soul-individual'] !== undefined)
  m.answer('  Juniper  ')
  m.respond(Response.json({ status: 'renamed', name: 'Juniper' }))
  await nameButton.props.onClick()
  assert.deepEqual(m.prompts.at(-1), ['个体名称', 'Cedar'])
  const post = m.requests.at(-1)
  assert.equal(post.url, 'api/ai-soul.rename')
  assert.equal(post.options.method, 'POST')
  assert.deepEqual(JSON.parse(post.options.body), { sessionId: 'session', name: 'Juniper' })
  const after = find(m.render().tree, node => node.props?.['data-ai-soul-individual'] !== undefined)
  assert.equal(textOf(after), 'Juniper')
})

test('a cancelled prompt sends nothing and a refusal is surfaced without changing the name', async () => {
  const m = await mount()
  m.open()
  m.resolve(Response.json({ name: 'Cedar' }))
  await tick()
  const tree = m.render().tree
  const nameButton = find(tree, node => node.props?.['data-ai-soul-individual'] !== undefined)
  m.answer(null)
  await nameButton.props.onClick()
  assert.equal(m.requests.length, 1, 'cancel sends no rename request')
  m.answer('Later')
  m.respond(Response.json({ status: 'error', message: 'Not authorized.' }, { status: 403 }))
  await nameButton.props.onClick()
  assert.deepEqual(m.alerts, ['Not authorized.'])
  assert.equal(textOf(find(m.render().tree, node => node.props?.['data-ai-soul-individual'] !== undefined)), 'Cedar')
})

test('the profile control opens a read-only panel with the admitted snapshot', async () => {
  const m = await mount()
  m.open()
  m.resolve(Response.json({ name: 'Cedar' }))
  await tick()
  const tree = m.render().tree
  const toggle = find(tree, node => node.props?.['data-ai-soul-profile'] !== undefined)
  m.profile(Response.json({ available: true, individualId: 'isolated-individual', revision: 3,
    capturedAt: '2026-12-10T07:48:16.726Z', text: 'Individual context v1\nIndividual: isolated-individual\nRevision: 3' }))
  await toggle.props.onClick()
  const panel = find(m.render().tree, node => node.props?.['data-ai-soul-profile-panel'] !== undefined)
  assert.ok(panel)
  assert.match(textOf(panel), /Revision 3/)
  assert.match(textOf(panel), /Individual context v1/)
  assert.equal(m.requests.at(-1).url, 'api/ai-soul.profile?sessionId=session')
})
