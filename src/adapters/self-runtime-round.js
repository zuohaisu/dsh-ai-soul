import { compiledContext } from './self-runtime.js'
import { CaptureRefusal, hash, isDshRoot, projectDshObservations } from './self-runtime-events.js'

const label = value => typeof value === 'string' && value.length <= 256 && value.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(value)
const version = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const person = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(value)
const budget = { encoding: 'rules', maxChars: 10_000, maxEntries: 20 }
const receiptOf = (individualId, namespace, sessionId, seq) => `experience:${individualId}:${hash(JSON.stringify({ eventId: JSON.stringify([sessionId, seq]), namespace }))}`
const sourceOf = (namespace, sessionId) => JSON.stringify({ namespace, sessionId })
function requireReceipt(receipt, expected, seq) {
  if (receipt?.status !== 'persisted' || receipt.receiptRef !== expected) {
    throw new CaptureRefusal(`Self Runtime observation not confirmed at DSH seq ${seq}`)
  }
}

/**
 * Consumer of #66's pre-admission contract. The host owns the session and
 * input, chooses the stable request ID, and keeps a bound result with that
 * turn until DSH flush plus durable capture. Nothing here changes the window
 * or sends text. The host must not release input after an error or uncertainty.
 */
export async function prepareIndividualRound(client, { session, namespace, taskId, branchId, roundId, query = '', signal }) {
  signal?.throwIfAborted()
  if (!isDshRoot(session) || ![session.id, namespace, taskId, branchId, roundId].every(label)) {
    throw new TypeError('Self Runtime requires a validated DSH v4 root and stable round scope')
  }
  if (typeof query !== 'string' || query.length > 4096) throw new TypeError('Self Runtime query exceeds the SDK budget')
  const scope = Object.freeze({ namespace, taskId, branchId, sessionId: session.id, roundId })
  const route = await client.beginRound(scope)
  signal?.throwIfAborted()
  if (route?.status === 'clean_session' || route?.status === 'no_individual') return Object.freeze({ status: route.status })
  if (route?.status !== 'bound' || !person(route.individualId) || !version(route.handle) || !version(route.individualVersion)
    || !version(route.commitVersion) || !version(route.recallVersion) || !Array.isArray(route.capabilities)
    || !['getContext', 'appendObservations'].every(cap => route.capabilities.includes(cap))) {
    throw new Error('Self Runtime did not return an authorized round binding')
  }
  const binding = Object.freeze({ handle: route.handle, individualId: route.individualId, individualVersion: route.individualVersion,
    commitVersion: route.commitVersion, recallVersion: route.recallVersion })
  const generated = compiledContext(await client.getContext(binding.handle, query, budget), binding, binding.individualId)
  signal?.throwIfAborted()
  return Object.freeze({ status: 'bound', scope, binding, generated })
}

/** Prepare before enqueue. Only the host can provide a clean, unadopted root. */
export async function routeIndividualSubmission(client, input, openCleanSession) {
  const route = await prepareIndividualRound(client, input)
  if (route.status !== 'clean_session') return Object.freeze({ session: input.session, route, replace: false })
  input.signal?.throwIfAborted()
  const replacement = await openCleanSession({ from: input.session, signal: input.signal })
  input.signal?.throwIfAborted()
  if (!isDshRoot(replacement) || replacement.id === input.session.id
    || typeof replacement.snapshotEvents !== 'function' || replacement.snapshotEvents().length !== 0) {
    throw new Error('Self Runtime requires a different, empty DSH root for a selection change')
  }
  const rerouted = await prepareIndividualRound(client, { ...input, session: replacement })
  if (rerouted.status === 'clean_session') throw new Error('Self Runtime clean-session routing could not be confirmed')
  return Object.freeze({ session: replacement, route: rerouted, replace: true })
}

/**
 * Settle one bound turn from its actual flushed host prefix. The caller owns
 * admission, persists/reuses the original route, and must retain it on failure.
 * A later selection is not consulted. Feedback after finish is a separate port.
 */
export async function settleIndividualRound(client, route, { session, before, through, flush, saveReplies, omit = [] }) {
  if (typeof client?.appendRoundReply !== 'function' || typeof saveReplies !== 'function') {
    throw new CaptureRefusal('Self Runtime entry needs SDK 0.2.0 and durable host reply references')
  }
  if (route?.status !== 'bound' || !isDshRoot(session) || session.id !== route.scope.sessionId
    || !Number.isSafeInteger(before) || before < -1 || !Number.isSafeInteger(through) || through <= before) {
    throw new CaptureRefusal('invalid Self Runtime settlement scope', { skipTurn: true })
  }
  const original = session.snapshotEvents().slice(0, through + 1)
  const end = original.at(-1)
  const starts = original.slice(before + 1).filter(e => e.type === 'turn/start')
  if (end?.seq !== through || end.type !== 'turn/end' || starts.length !== 1 || !Number.isSafeInteger(end.data?.turn)
    || starts[0].data?.turn !== end.data.turn || original.slice(before + 1, through).some(e => e.type === 'turn/end')) {
    throw new CaptureRefusal('Self Runtime settlement requires an exact single DSH turn boundary', { skipTurn: true })
  }
  if (await flush(session) !== true) throw new CaptureRefusal('DSH transcript persistence has not acknowledged flush')
  const { namespace, sessionId } = route.scope, { handle, individualId, individualVersion } = route.binding
  const transcript = sourceOf(namespace, sessionId)
  const scope = { ...route.scope, individualId, individualVersion, transcript }
  const mapped = projectDshObservations(original, scope, { messageFeedback: false, omit }).filter(row => row.seq > before)
  if (!mapped.some(row => row.observation.event.kind === 'input')) throw new CaptureRefusal('DSH turn has no observed human input', { skipTurn: true })
  const receiptRefs = [], replies = []
  for (const { seq, type, observation } of mapped) {
    let receipt
    if (type === 'assistant/message') {
      const messageId = original[seq].data.message.id
      receipt = await client.appendRoundReply(handle, { sourceType: type, messageId, observation })
      requireReceipt(receipt, receiptOf(individualId, namespace, sessionId, seq), seq)
      replies.push(Object.freeze({ handle, individualId, namespace, sessionId, seq, messageId, replyRef: receipt.receiptRef }))
    } else {
      const result = await client.appendObservations(handle, [observation])
      if (!Array.isArray(result?.receipts) || result.receipts.length !== 1) throw new CaptureRefusal('missing Self Runtime round receipt')
      receipt = result.receipts[0]
      requireReceipt(receipt, receiptOf(individualId, namespace, sessionId, seq), seq)
    }
    receiptRefs.push({ seq, type, receiptRef: receipt.receiptRef })
  }
  if (replies.length && await saveReplies(Object.freeze(replies)) !== true) throw new CaptureRefusal('DSH reply references have not been durably retained')
  if (await client.finishRound(handle) !== null) throw new CaptureRefusal('Self Runtime round finish not confirmed')
  return receiptRefs
}

/** Replays the supported feedback chain for a single proven, already-closed reply. */
export async function appendClosedRoundFeedback(client, reply, { session, flush }) {
  if (!isDshRoot(session) || reply?.sessionId !== session.id || !label(reply.namespace) || !person(reply.individualId)
    || !version(reply.handle) || !label(reply.messageId) || !Number.isSafeInteger(reply.seq) || reply.seq < 0
    || reply.replyRef !== receiptOf(reply.individualId, reply.namespace, reply.sessionId, reply.seq)) {
    throw new TypeError('invalid original Self Runtime reply reference')
  }
  const events = session.snapshotEvents()
  const original = events[reply.seq]
  if (original?.seq !== reply.seq || original.type !== 'assistant/message' || original.data?.message?.id !== reply.messageId) {
    throw new Error('original DSH reply not confirmed')
  }
  const changes = []
  const transcript = sourceOf(reply.namespace, reply.sessionId)
  for (let seq = reply.seq + 1; seq < events.length; seq++) {
    const event = events[seq]
    if (event?.seq !== seq) throw new Error('noncontiguous DSH feedback prefix')
    if (!['feedback/message-put', 'feedback/message-delete'].includes(event.type)) continue
    const put = event.type === 'feedback/message-put', { data } = event
    const message = put ? data?.item : data
    if (message?.messageId !== reply.messageId) continue
    if (data.sessionId !== session.id || !Number.isSafeInteger(event.time) || event.time < 0
      || (put && !['positive', 'negative'].includes(message.rating))) throw new Error('invalid original DSH feedback source')
    const previous = changes.at(-1)
    if (!put && (!previous || previous.operation === 'withdraw')) throw new Error('DSH feedback withdrawal lacks a live predecessor')
    changes.push({ messageId: reply.messageId, source: { transcript, seq, at: new Date(event.time).toISOString() },
      operation: put ? previous ? 'correct' : 'add' : 'withdraw', ...(put ? { rating: message.rating } : {}),
      ...(previous ? { previousFeedbackRef: receiptOf(reply.individualId, reply.namespace, reply.sessionId, previous.source.seq) } : {}),
    })
  }
  if (!changes.length) return []
  if (await flush(session) !== true) throw new Error('DSH feedback persistence has not acknowledged flush')
  const receipts = []
  for (const change of changes) {
    const seq = change.source.seq
    const receipt = await client.appendReplyFeedback(reply.handle, reply.replyRef, change)
    requireReceipt(receipt, receiptOf(reply.individualId, reply.namespace, reply.sessionId, seq), seq)
    receipts.push({ seq, type: events[seq].type, receiptRef: receipt.receiptRef })
  }
  return receipts
}
