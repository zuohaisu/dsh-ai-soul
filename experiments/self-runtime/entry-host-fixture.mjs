// Test-only keyless provider and inherited pipe. Not a TUI, plugin, or production input hook.
import { appendFileSync, createReadStream, createWriteStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
const { LlmAdapter } = await import(join(process.env.DSH_DIST, 'node_modules/@deepseek-ai/dsh-llm/lib/index.js'))
export const inject = ['llm', 'agents', 'sessions', 'systemPrompt', 'messageFeedback']
const section = 'self-runtime:individual'
const digest = text => createHash('sha256').update(text).digest('hex')

export function apply(ctx) {
  let release
  const held = new Promise(resolve => { release = resolve })
  class Scripted extends LlmAdapter {
    async *stream(options) {
      const inputs = options.messages.filter(m => m.source?.kind === 'user').flatMap(m => m.content.filter(p => p.type === 'text').map(p => p.text))
      const prompt = inputs.at(-1)
      const texts = options.messages.filter(m => m.source?.kind === 'runtime-context')
        .flatMap(m => m.source.sections ?? []).filter(s => s.name === section)
      const context = texts.at(-1)?.text ?? null
      appendFileSync(process.env.AUDIT, `${JSON.stringify({ inputs, contextHash: context === null ? null : digest(context) })}\n`, { mode: 0o600 })
      if (prompt === 'synthetic hold prior reply') await held
      const text = prompt === 'synthetic hold prior reply' ? 'late synthetic reply' : 'plain synthetic reply'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.llm.registerAdapter(['synthetic-entry'], new Scripted())
  const inputs = createInterface({ input: createReadStream(null, { fd: 3 }) })
  const output = createWriteStream(null, { fd: 4 })
  const registered = new Map()
  inputs.on('line', async line => {
    let id
    try {
      const request = JSON.parse(line)
      id = request.id
      let result
      if (request.op === 'release') release()
      else {
        const agent = ctx.agents.get(request.sessionId)
        if (!agent || !/^synthetic-[a-z0-9-]+$/.test(request.sessionId)) throw new Error('unknown synthetic session')
        if (request.op === 'snapshot') {
          const events = agent.session.snapshotEvents()
          result = { header: agent.session.header, events, flushed: await ctx.sessions.flush(agent.session) }
        } else if (request.op === 'set-context') {
          if (request.text !== null && (typeof request.text !== 'string' || request.text.length > 10_000)) throw new Error('invalid fixture context')
          const prior = registered.get(agent.session.id)
          if (prior?.agent !== agent) {
            const row = { agent, text: request.text }
            if (row.text !== null) agent.ctx.systemPrompt.context({ name: section, required: true, interpolate: false, order: -10, text: () => row.text })
            registered.set(agent.session.id, row)
          } else {
            if ((prior.text === null) !== (request.text === null)) throw new Error('cannot change mode on a live root')
            prior.text = request.text
          }
        } else if (request.op === 'feedback-put' || request.op === 'feedback-delete') {
          const { messageId, ifVersion, rating } = request
          if (typeof messageId !== 'string' || !messageId.length) throw new Error('invalid feedback target')
          const args = { sessionId: agent.session.id, messageId, ifVersion }
          result = request.op === 'feedback-put'
            ? await ctx.messageFeedback.put({ ...args, rating, note: 'synthetic fixture note remains in DSH' })
            : await ctx.messageFeedback.delete(args)
        } else throw new Error('unknown fixture operation')
      }
      output.write(`${JSON.stringify({ id, result: result ?? null })}\n`)
    } catch (error) { output.write(`${JSON.stringify({ id, error: error.message })}\n`) }
  })
  ctx.on('dispose', () => { release(); inputs.close(); output.end() })
}
