// For a private, keyless stock-TUI acceptance process only.
import { appendFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
const { LlmAdapter } = await import(join(process.env.DSH_DIST, 'node_modules/@deepseek-ai/dsh-llm/lib/index.js'))
export const inject = ['llm']
const audit = row => appendFileSync(process.env.AUDIT, `${JSON.stringify(row)}\n`, { mode: 0o600 })

class Scripted extends LlmAdapter {
  async *stream(options) {
    const section = options.messages.filter(m => m.source?.kind === 'runtime-context')
      .flatMap(m => m.source.sections ?? []).findLast(s => s.name === 'self-runtime:individual')
    if (!section?.text.includes('Individual: isolated-individual')) throw new Error('missing the expected synthetic individual')
    const own = options.messages.findLast(m => m.source?.kind === 'user')?.content.filter(p => p.type === 'text').map(p => p.text).join('\n')
    const sources = section.text.split('\n').filter(line => line.startsWith('{"key":')).map(JSON.parse)
    audit({ type: 'provider', input: own, sources, hash: createHash('sha256').update(section.text).digest('hex') })
    const text = sources.length ? `synthetic source result: ${sources.map(x => x.text).join(' / ')}` : 'synthetic terminal reply'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
export function apply(ctx) {
  ctx.llm.registerAdapter(['synthetic-fixture'], new Scripted())
  for (const kind of ['generated', 'admission', 'receipt', 'capture', 'failure']) ctx.on(`ai-soul/self-runtime-${kind}`, payload => audit({ type: kind, payload }))
}
