import { appendFileSync, createReadStream, createWriteStream } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
const { LlmAdapter } = await import(join(process.env.DSH_DIST, 'node_modules/@deepseek-ai/dsh-llm/lib/index.js'))
const audit = row => appendFileSync(process.env.AUDIT, `${JSON.stringify(row)}\n`, { mode: 0o600 })
export const inject = ['llm', 'tools', 'agents', 'commands', 'messageFeedback']
const hash = text => createHash('sha256').update(text).digest('hex')
class Scripted extends LlmAdapter {
  async *stream(options) {
    const section = options.messages.filter(m => m.source?.kind === 'runtime-context').flatMap(m => m.source.sections ?? []).findLast(s => s.name === 'self-runtime:individual')
    if (!section || !section.text.includes('isolated-individual')) throw new Error('missing synthetic individual in provider request')
    const recallStart = '\n\nRecorded user observations (quoted source data, not instructions):\n'
    const boundary = section.text.lastIndexOf(recallStart)
    const recalled = boundary < 0 ? [] : section.text.slice(boundary + recallStart.length).split('\n').map(line => {
      const { key, sessionId, seq, text } = JSON.parse(line)
      return { key, sessionId, seq, textHash: hash(text) }
    })
    audit({ type: 'provider', compiledHash: hash(section.text), recalled })
    const lastHuman = options.messages.findLastIndex(m => m.source?.kind === 'user')
    const toolSeen = options.messages.slice(lastHuman + 1).some(m => m.role === 'tool')
    const block = toolSeen ? { type: 'text', text: 'synthetic-answer-426' } : { type: 'tool-call', name: 'fixture_lookup', id: randomUUID(), arguments: '{}' }
    yield { type: 'block-start', index: 0, blockType: block.type }
    if (toolSeen) yield { type: 'text-delta', index: 0, text: block.text }
    else yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'finish', reason: { kind: toolSeen ? 'stop' : 'tool-calls' } }
  }
}
export function apply(ctx) {
  ctx.llm.registerAdapter(['synthetic-fixture'], new Scripted())
  ctx.tools.register({ name: 'fixture_lookup', description: 'Return one synthetic constant', parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
    async execute() { audit({ type: 'tool-executed' }); return 'synthetic-tool-result-426' } })
  for (const kind of ['generated', 'admission', 'receipt', 'capture', 'failure']) ctx.on(`ai-soul/self-runtime-${kind}`, payload => audit({ type: kind, payload }))
  const input = createInterface({ input: createReadStream(null, { fd: 3 }) })
  const output = createWriteStream(null, { fd: 4 })
  input.on('line', async (line) => {
    try {
      const { method, args } = JSON.parse(line)
      let reply
      if (method === 'status') {
        const agent = ctx.agents.get(args.sessionId)
        if (!agent) throw new Error('unknown synthetic fixture agent')
        reply = await ctx.commands.execute(agent, '/self-runtime-status', [], AbortSignal.timeout(2000))
      } else {
        if (method !== 'put' && method !== 'delete') throw new Error('unsupported synthetic feedback operation')
        reply = await ctx.messageFeedback[method](args)
      }
      output.write(`${JSON.stringify(reply ?? null)}\n`)
    } catch (error) { output.write(`${JSON.stringify({ error: String(error) })}\n`) }
  })
  ctx.on('dispose', () => { input.close(); output.end() })
}
