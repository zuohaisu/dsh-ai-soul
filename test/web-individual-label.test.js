import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

async function mount() {
  const requests = [], alerts = [], prompts = []
  let component, cleanup, resolveRead, retry, post = null, promptAnswer = null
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
  }
}

const tick = () => new Promise(resolve => setImmediate(resolve))
const textOf = node => (node?.props?.children ?? []).filter(child => typeof child === 'string').join('')

test('the header label keys to the session, aborts on close and stops on 404', async () => {
  const m = await mount()
  m.open()
  assert.equal(m.requests[0].url, 'api/ai-soul.individual-label?sessionId=session')
  m.resolve(Response.json({ name: 'Cedar' }))
  await tick()
  assert.equal(textOf(m.render().tree), 'Cedar')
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
  m.answer('  Juniper  ')
  m.respond(Response.json({ status: 'renamed', name: 'Juniper' }))
  await tree.props.onClick()
  assert.deepEqual(m.prompts.at(-1), ['个体名称', 'Cedar'])
  const post = m.requests.at(-1)
  assert.equal(post.url, 'api/ai-soul.rename')
  assert.equal(post.options.method, 'POST')
  assert.deepEqual(JSON.parse(post.options.body), { sessionId: 'session', name: 'Juniper' })
  const after = m.render().tree
  assert.equal(after.type, 'button')
  assert.equal(textOf(after), 'Juniper')
})

test('a cancelled prompt sends nothing and a refusal is surfaced without changing the name', async () => {
  const m = await mount()
  m.open()
  m.resolve(Response.json({ name: 'Cedar' }))
  await tick()
  const tree = m.render().tree
  m.answer(null)
  await tree.props.onClick()
  assert.equal(m.requests.length, 1, 'cancel sends no rename request')
  m.answer('Later')
  m.respond(Response.json({ status: 'error', message: 'Not authorized.' }, { status: 403 }))
  await tree.props.onClick()
  assert.deepEqual(m.alerts, ['Not authorized.'])
  assert.equal(textOf(m.render().tree), 'Cedar')
})
