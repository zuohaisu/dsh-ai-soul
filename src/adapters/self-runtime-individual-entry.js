// Controls for the entry-enabled #66 SDK. A host with an authoritative
// pre-admission seam must own registration; this module never reroutes a prompt.
const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(value)
const previewToken = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const generation = value => Number.isSafeInteger(value) && value > 0
const plain = (value, limit) => typeof value === 'string'
  ? value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, limit)
  : ''
const displayName = name => plain(name, 100) || 'Unnamed individual'
const abort = signal => signal?.throwIfAborted()
const result = (text, kind = 'success') => ({ kind, text })

function validateListing(list) {
  if (!list || !Array.isArray(list.candidates) || list.candidates.length > 100
    || !list.candidates.every(row => id(row?.individualId) && (row.name === null || typeof row.name === 'string'))
    || new Set(list.candidates.map(row => row.individualId)).size !== list.candidates.length
    || (list.current === null ? list.generation !== null : !generation(list.generation) || !list.candidates.some(row => row.individualId === list.current))
    || !(list.creationSlot === null || (id(list.creationSlot) && !list.candidates.some(row => row.individualId === list.creationSlot)))) {
    throw new Error('invalid Self Runtime individual listing')
  }
  return list
}

function previewMessage(preview, expected) {
  if (preview?.individualId !== expected || !previewToken(preview.confirmation) || !Array.isArray(preview.sessions) || preview.sessions.length > 5
    || !(preview.name === null || typeof preview.name === 'string')
    || !(preview.introduction === null || typeof preview.introduction === 'string')
    || preview.sessions.some(s => typeof s?.title !== 'string' || typeof s.lastActiveAt !== 'string'
      || !Number.isFinite(Date.parse(s.lastActiveAt)) || new Date(s.lastActiveAt).toISOString() !== s.lastActiveAt)) {
    throw new Error('invalid Self Runtime individual preview')
  }
  return [
    `${displayName(preview.name)} (${expected})`,
    plain(preview.introduction, 600) || 'No current introduction.',
    ...(preview.sessions.length ? ['Recent sessions:', ...preview.sessions.map(s => `• ${plain(s.title, 120) || 'Untitled'} — ${s.lastActiveAt}`)] : ['No recent sessions.']),
  ].join('\n')
}

/** DSH logs command results: render preview only in managed host dialogs. */
export function createIndividualEntryCommand({ client, dialogs } = {}) {
  if (!['listIndividuals', 'createIndividual', 'previewIndividual', 'confirmIndividual', 'cancelIndividualPreview', 'clearIndividual']
    .every(method => typeof client?.[method] === 'function') || typeof dialogs?.select !== 'function' || typeof dialogs.confirm !== 'function') {
    throw new TypeError('individual entry requires the entry-enabled SDK and private host dialogs')
  }
  let dialogOpen = false
  return Object.freeze({
    name: 'individual',
    description: 'Create, select, switch or remove a synthetic individual for this DSH environment',
    recordInput: false,
    async handler({ rawInput, signal } = {}) {
      if (typeof rawInput === 'string' && rawInput.trim()) return result('Run /individual without arguments.', 'error')
      if (dialogOpen) return result('An individual dialog is already open.', 'error')
      dialogOpen = true
      let confirmation = null, mutationStarted = false
      try {
        abort(signal)
        const list = validateListing(await client.listIndividuals())
        const options = list.candidates.map(row => ({ id: `select:${row.individualId}`,
          label: `${displayName(row.name)} (${row.individualId})`,
          ...(row.individualId === list.current ? { description: 'Current selection' } : {}) }))
        if (list.creationSlot !== null) options.push({ id: 'create', label: 'Create an unnamed individual' })
        if (list.current !== null) options.push({ id: 'clear', label: 'Remove current selection (keep its history)' })
        abort(signal)
        if (!options.length) return result('No authorized individuals or creation slot.')
        const choice = await dialogs.select({ title: 'Self Runtime — choose an action', options, signal })
        if (!options.some(option => option.id === choice)) return result('No change made.')
        abort(signal)
        if (choice === 'create' || choice === 'clear') {
          const prompt = choice === 'create' ? 'Create and select an unnamed individual?' : 'Remove the current selection? Its history will remain.'
          if (await dialogs.confirm({ title: prompt, signal }) !== true) return result('No change made.')
          abort(signal)
          mutationStarted = true
          if (choice === 'create') await client.createIndividual(list.creationSlot)
          else await client.clearIndividual(list.generation)
        } else {
          const individualId = choice.slice('select:'.length)
          const preview = await client.previewIndividual(individualId)
          if (previewToken(preview?.confirmation)) confirmation = preview.confirmation
          abort(signal)
          const message = previewMessage(preview, individualId)
          if (await dialogs.confirm({ title: 'Select this individual for the DSH environment?', message, signal }) !== true) return result('No change made.')
          abort(signal)
          mutationStarted = true
          await client.confirmIndividual(confirmation)
          confirmation = null
        }
        return result('Individual selection updated.')
      } catch {
        // A transport failure can occur after the durable selection write.
        return result(mutationStarted ? 'Selection result not confirmed. Reopen /individual to check before retrying.' : 'Individual entry unavailable. No change requested.', 'error')
      } finally {
        if (confirmation && !mutationStarted) {
          try { await client.cancelIndividualPreview(confirmation) } catch { /* Unused confirmation expires in the Runtime. */ }
        }
        dialogOpen = false
      }
    },
  })
}
