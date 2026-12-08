import { applySelfRuntime } from './adapters/self-runtime.js'

export const name = 'ai-soul'
export const inject = ['systemPrompt']

const retiredFields = [
  'soulId',
  'storeDir',
  'firstEncounterParticipant',
  'contextOrder',
  'cognitiveMemorySelection',
  'cognitiveMemoryStoreDir',
]

function configError(code, message) {
  return Object.assign(new TypeError(message), { code })
}

export async function apply(ctx, rawConfig = {}) {
  const config = rawConfig ?? {}
  const hasRuntime = Object.hasOwn(config, 'selfRuntime')
  if (retiredFields.some(key => Object.hasOwn(config, key))) {
    if (hasRuntime) {
      throw configError(
        'DSH_AI_SOUL_MIXED_PROFILE',
        'Self Runtime and legacy Soul settings cannot be combined. Configure a separate Self Runtime profile.',
      )
    }
    throw configError(
      'DSH_AI_SOUL_LEGACY_PROFILE',
      'Legacy Soul profiles are retired. Configure Self Runtime in a separate DSH profile.',
    )
  }
  if (!hasRuntime) {
    throw configError(
      'DSH_AI_SOUL_RUNTIME_NOT_CONFIGURED',
      'Explicit Self Runtime profile configuration is required.',
    )
  }

  if (!ctx) throw new TypeError('dsh-ai-soul runtime error: DSH context is required')
  if (!ctx.systemPrompt?.context) throw new TypeError('dsh-ai-soul runtime error: required DSH systemPrompt service is unavailable')
  if (typeof ctx.on !== 'function' || typeof ctx.emit !== 'function') throw new TypeError('dsh-ai-soul runtime error: required DSH event API is unavailable')
  return applySelfRuntime(ctx, config)
}
