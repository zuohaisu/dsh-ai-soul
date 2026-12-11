const USAGE = 'Usage: /ai-soul-rename <name>'

/**
 * Owner-facing entry for the Runtime's governed rename. The adapter never stores
 * a name locally: the Runtime owns identity and its grant decides the authority.
 */
export function createRenameCommand({ rename } = {}) {
  if (typeof rename !== 'function') throw new TypeError('rename command requires a rename function')
  return Object.freeze({
    name: 'ai-soul-rename',
    description: 'Set the Runtime individual name shown in the conversation header (requires the renameIndividual capability)',
    input: { hint: '<name>' },
    recordInput: false,
    async handler(invocation) {
      const name = typeof invocation?.rawInput === 'string' ? invocation.rawInput.trim() : ''
      if (name === '') return { kind: 'error', text: USAGE }
      let result
      try {
        result = await rename(name)
      } catch (error) {
        if (error?.code === 'FORBIDDEN') {
          return { kind: 'error', text: 'This installation is not authorized to rename the individual; the Runtime grant needs the renameIndividual capability.' }
        }
        if (error?.code === 'INVALID_REQUEST') return { kind: 'error', text: `The name must be 1-100 visible characters. ${USAGE}` }
        return { kind: 'error', text: 'Rename failed; the Runtime name is unchanged.' }
      }
      if (typeof result?.name !== 'string' || result.name === '') {
        return { kind: 'error', text: 'Rename was not confirmed by the Runtime; the name is unchanged.' }
      }
      return { kind: 'success', text: `Renamed to "${result.name}".` }
    },
  })
}

export function registerRenameCommand(ctx, options) {
  const commands = typeof ctx?.get === 'function' ? ctx.get('commands') : ctx?.commands
  if (!commands || typeof commands.register !== 'function') return { status: 'unavailable' }
  commands.register(createRenameCommand(options))
  return { status: 'registered' }
}
