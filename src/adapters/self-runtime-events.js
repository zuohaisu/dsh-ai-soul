import { createHash } from 'node:crypto'

export const hash = value => createHash('sha256').update(value).digest('hex')
const lifecycle = new Set([
  'agent/inbox/spliced', 'developer/message', 'model/selection', 'request/context',
  'session/end-seed', 'session/title', 'session/title-llm-request', 'step/end', 'step/start',
  'system/message', 'turn/end', 'turn/start', 'working-directory/change', 'workspace-root/change',
  'command/run', 'command/done',
  // Stock TUI records its initial permissions before the first turn. These
  // host settings are neither user input nor observations about the individual.
  'permission/preset', 'sandbox/mode', 'approval/policy',
  // DSH appends log-only audit, UI-state and transport bookkeeping inside an
  // ordinary tool turn. These are host records, not observations about the individual.
  'agent-preset/selected', 'approval/asked', 'approval/decided', 'hook/invoked', 'hook/result',
  'llm/retry', 'llm/retry-started', 'plan/mode', 'todo/write', 'workspace/changes',
])
const recovery = new Set(['TOOL_NOT_STARTED', 'TOOL_OUTCOME_UNKNOWN'])
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const label = value => typeof value === 'string' && value.trim().length > 0
const position = value => Number.isSafeInteger(value) && value >= 0
const requireShape = (ok, message) => { if (!ok) throw new TypeError(message) }

/**
 * Only this adapter's own refusals are safe to surface: their messages are static
 * host vocabulary plus a sequence number. `skipTurn` marks a deterministic
 * transcript-shape refusal raised before any Runtime write.
 */
export class CaptureRefusal extends Error {
  constructor(message, { skipTurn = false } = {}) {
    super(message)
    this.name = 'CaptureRefusal'
    this.skipTurn = skipTurn
  }
}

export function isDshRoot(session) {
  const h = session?.header
  return h?.version === 4 && label(session.id) && h.id === session.id && position(h.createdAt)
    && h.isSeeded === false && h.origin === undefined && h.parentSession === undefined
    && (h.delegationDepth === undefined || h.delegationDepth === 0)
}

function visibleText(parts) {
  requireShape(Array.isArray(parts), 'invalid DSH message content')
  const texts = []
  for (const part of parts) {
    requireShape(record(part) && label(part.type), 'invalid DSH message part')
    if (part.type === 'text') {
      requireShape(typeof part.text === 'string', 'invalid DSH text part')
      texts.push(part.text)
    }
  }
  const text = texts.join('\n')
  return text.trim() ? text : null
}

/** The DSH transcript is the replay source. The synthetic SDK receives only bounded observations. */
export function projectDshObservations(events, scope, { messageFeedback = true, omit = [] } = {}) {
  const mapped = [], calls = new Map(), assistants = new Set(), feedback = new Map()
  let model = null
  for (const [seq, event] of events.entries()) {
    try {
      requireShape(record(event) && event.seq === seq && record(event.data) && position(event.time), 'invalid or noncontiguous DSH event')
      // An explicitly uncaptured turn stays out of later settlements; its boundary
      // is durably recorded and reported, never silently reinterpreted.
      if (omit.some(([from, to]) => seq >= from && seq <= to)) continue
      requireShape(event.type === 'system/message' || event.surfaceOp === undefined || event.surfaceOp === 'append', 'unsupported DSH surface rewrite')
      const { type, data } = event
      if (type === 'session/end-seed') requireShape(data.inherited !== true, 'inherited transcript cannot be attributed')
      if (lifecycle.has(type)) continue
      if (type === 'request/header') {
        const { provider, model: modelName } = data.header?.config ?? {}
        requireShape(label(provider) && label(modelName), 'invalid DSH model route')
        model = JSON.stringify({ provider, model: modelName })
        continue
      }
      let kind, text, trust = 'host_observed', target = null
      switch (type) {
        case 'user/message':
          requireShape(label(data.source?.kind), 'missing DSH user message source')
          if (data.source.kind !== 'user') continue
          kind = 'input'; text = visibleText(data.content)
          break
        case 'assistant/message':
          requireShape(label(data.message?.id) && !assistants.has(data.message.id), 'invalid DSH assistant settlement')
          assistants.add(data.message.id)
          kind = 'claim'; trust = 'model_report'; text = visibleText(data.message.content)
          break
        case 'assistant/attempt':
          requireShape(Array.isArray(data.stream), 'invalid DSH assistant attempt')
          kind = 'claim'; trust = 'model_report'; text = null
          break
        case 'tool/call':
          requireShape(label(data.callId) && label(data.name) && typeof data.arguments === 'string'
            && !calls.has(data.callId) && position(data.turn) && position(data.step), 'invalid or duplicate DSH tool call')
          calls.set(data.callId, { turn: data.turn, step: data.step })
          kind = 'action'; text = JSON.stringify({ callId: data.callId, name: data.name, arguments: data.arguments })
          break
        case 'tool/result': {
          const { message } = data
          const callId = message?.source?.callId, code = data.error?.code
          requireShape(message?.source?.kind === 'tool' && label(callId) && message.toolCallId === callId
            && position(data.turn) && position(data.step), 'invalid DSH tool result source')
          const call = calls.get(callId)
          requireShape(code === 'TOOL_NOT_STARTED' ? !calls.has(callId) : call?.turn === data.turn && call.step === data.step, 'unpaired DSH tool result')
          calls.set(callId, null)
          const output = visibleText(message.content)
          kind = 'result'
          text = recovery.has(code) || output === null ? null : JSON.stringify({
            callId, text: output, isError: typeof message.isError === 'boolean' ? message.isError : null,
            errorCode: typeof code === 'string' ? code : null,
          })
          break
        }
        case 'feedback/record':
          requireShape(data.text === undefined || label(data.text), 'invalid DSH session feedback')
          kind = 'feedback'; text = data.text ?? null
          break
        case 'feedback/message-put':
        case 'feedback/message-delete': {
          if (!messageFeedback) continue // entry mode owns this chain via authenticated reply feedback
          const put = type === 'feedback/message-put'
          const item = put ? data.item : data
          requireShape(data.sessionId === scope.sessionId && assistants.has(item?.messageId), 'unbound DSH feedback target')
          const previous = feedback.get(item.messageId)
          requireShape(put ? ['positive', 'negative'].includes(item.rating) : previous?.kind && previous.kind !== 'withdrawal', 'invalid DSH feedback change')
          kind = put ? previous ? 'correction' : 'feedback' : 'withdrawal'
          text = put ? JSON.stringify({ messageId: item.messageId, rating: item.rating, ...(typeof item.note === 'string' ? { note: item.note } : {}), ...(typeof item.category === 'string' ? { category: item.category } : {}) }) : null
          if (previous) target = { individualId: scope.individualId, key: previous.key }
          break
        }
        default:
          throw new TypeError(`unsupported DSH event type${/^[a-z0-9/-]{1,64}$/i.test(type) ? `: ${type}` : ''}`)
      }
      // No silent truncation under a stable evidence identity. The raw transcript remains available.
      requireShape(text === null || Buffer.byteLength(text) <= 16_000, 'DSH observation exceeds the synthetic capture budget')
      const eventId = JSON.stringify([scope.sessionId, seq])
      if (type.startsWith('feedback/message-')) {
        const messageId = data.item?.messageId ?? data.messageId
        feedback.set(messageId, { kind, key: hash(JSON.stringify({ eventId, namespace: scope.namespace })) })
      }
      const experience = {
        schema: 'experience/1', individualId: scope.individualId, namespace: scope.namespace,
        sessionId: scope.sessionId, eventId, host: 'deepseek-harness', individualVersion: scope.individualVersion,
        model, at: new Date(event.time).toISOString(), mode: 'simulated', trust,
        transcriptRef: scope.transcript === undefined
          ? JSON.stringify({ namespace: scope.namespace, sessionId: scope.sessionId, seq })
          : JSON.stringify({ seq, transcript: scope.transcript }),
        kind, text, salience: 0, origins: [], target,
      }
      mapped.push({ seq, type, observation: { event: experience, previousEventId: mapped.at(-1)?.observation.event.eventId ?? null } })
    } catch (error) {
      throw new CaptureRefusal(`DSH event at seq ${seq}: ${error.message}`, { skipTurn: true })
    }
  }
  return mapped
}

export function observedAdmission(events, section, text) {
  return events.findLast(e => e.type === 'user/message' && e.data?.source?.kind === 'runtime-context'
    && Array.isArray(e.data.source.sections) && e.data.source.sections.some(s => s?.name === section && s.text === text))?.seq ?? null
}
