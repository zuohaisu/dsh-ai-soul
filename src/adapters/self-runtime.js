import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, open, realpath, unlink } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { setImmediate as yieldToHost } from 'node:timers/promises'
import { hash, isDshRoot, observedAdmission, projectDshObservations } from './self-runtime-events.js'

const version = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const label = value => typeof value === 'string' && value.length <= 128 && /^[a-z0-9][a-z0-9_-]*$/i.test(value)
const budget = { encoding: 'rules', maxChars: 10_000, maxEntries: 20 }
const section = 'self-runtime:individual'
const shallowInside = (parent, child) => {
  const rel = relative(parent, child)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

export function validateSelfRuntimeConfig(raw, env = process.env) {
  if (Object.keys(raw).some(k => k !== 'selfRuntime')) throw new TypeError('Self Runtime and legacy Soul settings cannot be combined')
  const cfg = raw.selfRuntime
  const single = cfg?.mode === 'synthetic-single'
  const scope = ['branchId', 'namespace', 'profileId', 'taskId', ...(single ? [] : ['individualId'])]
  if (!cfg || Object.keys(cfg).sort().join(',') !== [...scope, 'hostStateDir', 'mode', 'runtimeDir'].sort().join(',')
    || (!single && cfg.mode !== 'synthetic') || !scope.every(k => label(cfg[k]))
    || !['runtimeDir', 'hostStateDir'].every(k => typeof cfg[k] === 'string' && isAbsolute(cfg[k]))) {
    throw new TypeError('Self Runtime requires an explicit synthetic mode, binding scope and absolute private directories')
  }
  const token = env.DSH_SOUL_SELF_RUNTIME_TOKEN
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new TypeError('Self Runtime requires DSH_SOUL_SELF_RUNTIME_TOKEN (synthetic fixture credential)')
  return { ...cfg, token }
}

async function privateHostState(cfg) {
  const st = await lstat(cfg.hostStateDir)
  if (!st.isDirectory() || (st.mode & 0o777) !== 0o700 || st.uid !== process.getuid()) throw new Error('invalid private Self Runtime host-state directory')
  const dir = await realpath(cfg.hostStateDir), runtime = await realpath(cfg.runtimeDir)
  if (shallowInside(runtime, dir) || shallowInside(dir, runtime)) throw new Error('Self Runtime host metadata and canonical state must be disjoint')
  return dir
}

export async function readBinding(path) {
  let file
  try { file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK) }
  catch (error) { if (error.code === 'ENOENT') return null; throw error }
  try {
    const st = await file.stat()
    if (!st.isFile() || (st.mode & 0o777) !== 0o600 || st.uid !== process.getuid() || st.size > 4096) throw new Error('invalid Self Runtime host binding file')
    return JSON.parse(await file.readFile('utf8'))
  } finally { await file.close() }
}

export async function recordBinding(dir, path, claim) {
  const temp = join(dir, `.binding-${randomUUID()}`)
  const file = await open(temp, 'wx', 0o600)
  try {
    try { await file.writeFile(JSON.stringify(claim)); await file.sync() }
    finally { await file.close() }
    try { await link(temp, path) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
  } finally { await unlink(temp) }
  const actual = await readBinding(path)
  if (JSON.stringify(actual) !== JSON.stringify(claim)) throw new Error('Self Runtime host binding conflict')
  const parent = await open(dir, 'r')
  try { await parent.sync() } finally { await parent.close() }
}

export function compiledContext(result, binding, individualId) {
  const text = result?.context?.text
  if (result?.delivery !== 'unobserved' || result.section !== section || result.commitVersion !== binding.commitVersion
    || result.recallVersion !== binding.recallVersion || result.context?.individualId !== individualId
    || result.context?.individualVersion !== binding.individualVersion || !version(result.deliveryRef)
    || typeof text !== 'string' || !text.length || text.length > budget.maxChars || hash(text) !== result.context.hash) {
    throw new Error('Self Runtime compiled context does not match the bound individual/version')
  }
  return Object.freeze({ text, hash: result.context.hash, deliveryRef: result.deliveryRef })
}

const emit = (ctx, name, payload) => ctx.emit(`ai-soul/self-runtime-${name}`, Object.freeze(payload))

export function mountSelfRuntime(ctx, cfg, dir, client) {
  const active = new Map(), captures = new Set()
  let stopping = false
  const flush = async (session) => {
    // Snapshot before the barrier, so concurrent tail events do not sneak in unflushed.
    const original = session.snapshotEvents()
    if (!await ctx.sessions.flush(session)) throw new Error('DSH transcript persistence has not acknowledged flush')
    return original
  }

  async function capture(state) {
    const events = await flush(state.session)
    const mapped = projectDshObservations(events, state.scope)
    const last = events.at(-1)?.seq ?? -1
    if (last < state.through || mapped.length < state.count) throw new Error('DSH transcript prefix regressed')
    while (state.count < mapped.length) {
      const batch = mapped.slice(state.count, state.count + 4)
      const result = await client.appendObservations(state.binding.handle, batch.map(row => row.observation))
      if (!Array.isArray(result?.receipts) || result.receipts.length !== batch.length) throw new Error('missing Self Runtime receipts')
      for (const [i, receipt] of result.receipts.entries()) {
        const item = batch[i]
        const eventId = item.observation.event.eventId
        const key = hash(JSON.stringify({ eventId, namespace: state.scope.namespace }))
        if (receipt?.status !== 'persisted' || receipt.receiptRef !== `experience:${state.scope.individualId}:${key}`) {
          const reason = ['conflict', 'missing_predecessor', 'invalid_observation', 'deleted'].includes(receipt?.status) ? receipt.status : 'unknown'
          throw new Error(`Self Runtime append ${reason} at seq ${item.seq}`)
        }
        state.count++
        emit(ctx, 'receipt', { sessionId: state.session.id, seq: item.seq, type: item.type, receiptRef: receipt.receiptRef })
      }
    }
    state.through = last
    state.admittedSeq = observedAdmission(events, section, state.generated.text)
    state.failure = null
    emit(ctx, 'capture', { sessionId: state.session.id, ...status(state) })
  }

  function status(state) {
    if (!state) return { status: 'unbound' }
    return {
      status: state.failure ? 'failed' : state.through < 0 ? 'pending' : 'captured',
      individualId: state.scope.individualId, commitVersion: state.binding.commitVersion,
      individualVersion: state.binding.individualVersion, compiledHash: state.generated.hash,
      deliveryRef: state.generated.deliveryRef, admittedSeq: state.admittedSeq,
      providerDelivery: 'unobserved', modelUse: 'unverified', capturedThrough: state.through,
      observations: state.count, failure: state.failure,
    }
  }

  function notify(state) {
    state.pending = true
    if (state.work) return
    state.work = yieldToHost().then(async () => {
      try {
        while (state.pending) {
          state.pending = false
          try { await capture(state) }
          catch (error) {
            // Do not log SDK error details: they may include credentials or host paths.
            state.failure = error.message.startsWith('DSH ') || error.message.startsWith('Self Runtime append ')
              ? error.message : 'Self Runtime capture failed; receipt or source not confirmed'
            emit(ctx, 'failure', { sessionId: state.session.id, ...status(state) })
            console.error(`[dsh-ai-soul] ${state.failure}`)
          }
        }
      } finally {
        // Release the worker in the same turn as the final pending check, so a late notify starts a new drain.
        captures.delete(state.work)
        state.work = null
      }
    })
    captures.add(state.work)
  }

  ctx.on('agent/created', async ({ agent }) => {
    const { session } = agent
    if (stopping || !isDshRoot(session)) return
    if (active.has(session.id)) throw new Error('duplicate active Self Runtime session')
    const scope = { individualId: cfg.individualId, namespace: cfg.namespace, sessionId: session.id, taskId: cfg.taskId, branchId: cfg.branchId }
    const path = join(dir, `${hash(JSON.stringify([cfg.namespace, session.id]))}.json`)
    const identity = { profileId: cfg.profileId, ...scope, createdAt: session.header.createdAt }
    const prior = await readBinding(path)
    if (prior && JSON.stringify(prior.identity) !== JSON.stringify(identity)) throw new Error('Self Runtime refuses a changed host binding')
    const initial = session.snapshotEvents()
    if (!prior && (projectDshObservations(initial, scope).length || initial.some(e => e.type === 'user/message'
      || e.type === 'turn/start' || (e.type === 'agent/inbox/spliced' && e.data.inserted?.length)))) {
      throw new Error('Self Runtime refuses retrospective binding; open a fresh DSH session')
    }
    const binding = await client.bindSession(scope)
    if (!version(binding?.handle) || !version(binding.commitVersion) || !version(binding.individualVersion) || !version(binding.recallVersion)
      || !['getContext', 'appendObservations'].every(cap => binding.capabilities?.includes(cap))) throw new Error('Self Runtime requires an authorized read/write binding')
    const claim = { identity, handle: binding.handle, commitVersion: binding.commitVersion, individualVersion: binding.individualVersion, recallVersion: binding.recallVersion }
    if (prior && JSON.stringify(prior) !== JSON.stringify(claim)) throw new Error('Self Runtime pinned binding changed on restore')
    const generated = compiledContext(await client.getContext(binding.handle, '', budget), binding, scope.individualId)
    await recordBinding(dir, path, claim)
    if (stopping) throw new Error('Self Runtime adapter is stopping')
    agent.ctx.systemPrompt.context({ name: section, required: true, interpolate: false, order: -10, text: () => generated.text })
    const state = { session, scope: { ...scope, individualVersion: binding.individualVersion }, binding, generated, count: 0, through: -1, admittedSeq: null, failure: null, pending: false, work: null }
    active.set(session.id, state)
    emit(ctx, 'generated', { sessionId: session.id, ...status(state) })
    notify(state)
  })

  ctx.on('session/event', (session) => {
    const state = active.get(session.id)
    // This is intentionally void: DSH emit is not an awaitable barrier.
    if (!stopping && state?.session === session) notify(state)
  })
  ctx.on('agent/disposed', ({ agent }) => {
    const state = active.get(agent.session.id)
    if (state?.session === agent.session) active.delete(agent.session.id)
  })
  ctx.on('dispose', () => {
    stopping = true
    active.clear()
    void Promise.allSettled([...captures]).then(() => client.close())
  })
  const commands = typeof ctx.get === 'function' ? ctx.get('commands') : ctx.commands
  commands?.register({
    name: 'self-runtime-status', description: 'Show synthetic individual binding and durable capture status', recordInput: false,
    async handler(context) { return { kind: 'success', text: JSON.stringify(status(active.get(context.session?.id ?? context.agent?.session?.id))) } },
  })
}

export async function applySelfRuntime(ctx, raw) {
  const cfg = validateSelfRuntimeConfig(raw)
  const dir = await privateHostState(cfg)
  const { LocalRuntimeClient } = await import('@self-model/runtime-sdk').catch(() => {
    throw new Error('Self Runtime requires the verified @self-model/runtime-sdk installed in the DSH profile')
  })
  if (typeof ctx.inject !== 'function') throw new Error('Self Runtime requires DSH Cordis service injection')
  const mount = cfg.mode === 'synthetic-single' ? (await import('./self-runtime-single.js')).mountSingleIndividual : mountSelfRuntime
  ctx.inject(['sessions'], sub => {
    const { token, runtimeDir: directory, profileId } = cfg
    const client = new LocalRuntimeClient({ directory, profileId, token })
    mount(sub, cfg, dir, client)
  })
}
