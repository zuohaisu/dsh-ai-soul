import { resolve } from 'node:path'

import {
  createCandidatePromotionProposal,
  FileCognitiveMemoryStore,
  FileSoulStore,
  MAX_VISIBLE_COGNITIVE_MEMORIES,
  projectCognitiveMemoryVisibility,
  projectSoulContext,
  renderCognitiveMemoryVisibility,
  renderSoulContext,
  retrieveCognitiveMemories,
} from './core/index.js'
import { FileEvolutionLedgerStore } from './core/evolution-ledger-store.js'
import { renderDshContinuityDigest } from './adapters/continuity-digest-context.js'
import { createDshGovernanceConsumer } from './adapters/governance-consumer.js'
import { registerDshGovernanceCommand } from './adapters/governance-command.js'
import { processDshHumanInteraction } from './adapters/interaction-processing.js'
import { deriveDshInteractionRecallKey } from './adapters/request-memory-selector.js'
import { applySelfRuntime } from './adapters/self-runtime.js'
import { registerDshSoulContextCommand } from './adapters/soul-context-command.js'
import { registerDshSoulStatusCommand } from './adapters/soul-status-command.js'

export const name = 'ai-soul'
export const inject = ['systemPrompt']

function validateConfig(config = {}) {
  if (!config.soulId || typeof config.soulId !== 'string') throw new TypeError('dsh-ai-soul config error: config.soulId is required')
  if (!config.storeDir || typeof config.storeDir !== 'string') throw new TypeError('dsh-ai-soul config error: config.storeDir is required')
  if (!config.firstEncounterParticipant?.id || typeof config.firstEncounterParticipant.id !== 'string') throw new TypeError('dsh-ai-soul config error: config.firstEncounterParticipant.id is required')
  if (config.cognitiveMemorySelection !== undefined && !Array.isArray(config.cognitiveMemorySelection)) throw new TypeError('dsh-ai-soul config error: config.cognitiveMemorySelection must be an explicitly supplied array')
  if (config.cognitiveMemoryStoreDir !== undefined && (!config.cognitiveMemoryStoreDir || typeof config.cognitiveMemoryStoreDir !== 'string')) throw new TypeError('dsh-ai-soul config error: config.cognitiveMemoryStoreDir must be a directory path string')
  return {
    soulId: config.soulId,
    storeDir: resolve(config.storeDir),
    contextOrder: Number.isFinite(config.contextOrder) ? config.contextOrder : -10,
    firstEncounterParticipant: structuredClone(config.firstEncounterParticipant),
    cognitiveMemorySelection: config.cognitiveMemorySelection === undefined ? undefined : structuredClone(config.cognitiveMemorySelection),
    cognitiveMemoryStoreDir: config.cognitiveMemoryStoreDir === undefined ? undefined : resolve(config.cognitiveMemoryStoreDir),
  }
}

function requestScopedMemorySelection(requestContext) {
  if (!requestContext || typeof requestContext !== 'object' || Array.isArray(requestContext)) return undefined
  if (!Object.hasOwn(requestContext, 'aiSoulCognitiveMemorySelection')) return undefined
  const selection = requestContext.aiSoulCognitiveMemorySelection
  if (!Array.isArray(selection)) throw new TypeError('dsh-ai-soul request context error: aiSoulCognitiveMemorySelection must be an explicitly supplied array')
  return selection
}

function hasRequestScopedMemorySelector(requestContext) {
  return Boolean(
    requestContext
    && typeof requestContext === 'object'
    && !Array.isArray(requestContext)
    && Object.hasOwn(requestContext, 'aiSoulCognitiveMemorySelector'),
  )
}

/**
 * Request-scoped Cognitive Memory authority resolution, strictest first:
 * explicit materialized records, then the interaction-conditioned selection
 * derived from the current provenance-bound human interaction, then the static
 * startup selection. An explicit request-scoped selector requires the async
 * runtime-neutral retrieval boundary and cannot be resolved by this synchronous
 * renderer, so its presence fails closed instead of being silently ignored.
 */
function resolveMemorySelectionForRequest(requestContext, interactionSelection, startupSelection) {
  const requestSelection = requestScopedMemorySelection(requestContext)
  const requestSelector = hasRequestScopedMemorySelector(requestContext)
  if (requestSelection !== undefined && requestSelector) {
    throw new TypeError('dsh-ai-soul request context error: explicit Cognitive Memory records and selector are mutually exclusive')
  }
  if (requestSelector) {
    throw new TypeError('dsh-ai-soul request context error: request-scoped Cognitive Memory selectors require the runtime-neutral resolveRequestScopedCognitiveMemorySelection boundary and are not resolvable by the live synchronous context renderer')
  }
  if (requestSelection !== undefined) return requestSelection
  if (interactionSelection !== undefined) return interactionSelection
  return startupSelection
}

function renderCurrentSoulContext(state, soulId, startupMemorySelection, requestContext, interactionSelection = undefined) {
  try {
    const canonicalContext = renderSoulContext(projectSoulContext(state))
    const continuityContext = renderDshContinuityDigest(state)
    const baseContext = continuityContext ? `${canonicalContext}\n\n${continuityContext}` : canonicalContext
    const cognitiveMemorySelection = resolveMemorySelectionForRequest(requestContext, interactionSelection, startupMemorySelection)
    if (cognitiveMemorySelection === undefined) return baseContext
    const memoryContext = renderCognitiveMemoryVisibility(projectCognitiveMemoryVisibility({ soulId, memories: cognitiveMemorySelection }))
    return memoryContext ? `${baseContext}\n\n${memoryContext}` : baseContext
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`dsh-ai-soul context-projection error for soulId=${soulId}: ${detail}`, { cause: error })
  }
}

function createLiveGovernanceProposal(candidateClaim, transitionIntent = null) {
  const operation = transitionIntent?.operation
  const reason = operation === 'replace'
    ? 'A bounded, provenance-linked candidate claim explicitly supersedes one exact current Soul-state value and requires independent governance.'
    : operation === 'retire'
      ? 'A bounded, provenance-linked explicit forget request asks to retire one exact current Soul-state value and requires independent governance.'
      : operation === 'consolidate'
        ? 'A bounded, provenance-linked explicit consolidation request asks to replace multiple exact current Soul-state values with one supplied compact claim and requires independent governance.'
        : 'A bounded, provenance-linked candidate claim from live DSH interaction requires independent governance.'

  return createCandidatePromotionProposal(candidateClaim, {
    id: `proposal:dsh-live:${encodeURIComponent(candidateClaim.id)}`,
    at: candidateClaim.createdAt,
    reason,
    proposer: 'dsh-ai-soul:live-interaction',
    provenance: { source: 'dsh-session-event', boundary: 'ai-soul/governance-proposal-v1' },
    ...((operation === 'replace' || operation === 'retire')
      ? { operation, previousValue: transitionIntent.previousValue }
      : operation === 'consolidate'
        ? { operation, previousValues: transitionIntent.previousValues }
        : {}),
  })
}

export async function apply(ctx, rawConfig = {}) {
  if (!ctx) throw new TypeError('dsh-ai-soul runtime error: DSH context is required')
  if (!ctx.systemPrompt?.context) throw new TypeError('dsh-ai-soul runtime error: required DSH systemPrompt service is unavailable')
  if (typeof ctx.on !== 'function' || typeof ctx.emit !== 'function') throw new TypeError('dsh-ai-soul runtime error: required DSH event API is unavailable')

  if (Object.hasOwn(rawConfig, 'selfRuntime')) return applySelfRuntime(ctx, rawConfig)

  const config = validateConfig(rawConfig)
  // Keep the append-only audit ledger physically detached from the canonical Soul-store
  // directory. FileSoulStore validates every entry under storeDir as Soul state, so a
  // nested sidecar directory would violate the store boundary and make every load fail.
  const evolutionLedger = new FileEvolutionLedgerStore({ rootDir: `${config.storeDir}.evolution` })
  const store = new FileSoulStore({ rootDir: config.storeDir, evolutionLedger })
  // Interaction-conditioned Cognitive Memory recall stays detached and explicit:
  // without cognitiveMemoryStoreDir the ordinary composition path is unchanged.
  const cognitiveMemoryStore = config.cognitiveMemoryStoreDir === undefined
    ? null
    : new FileCognitiveMemoryStore({ rootDir: config.cognitiveMemoryStoreDir })
  // Ephemeral request-scoped authority: the bounded selection derived from the
  // latest accepted human interaction. Never persisted and recomputed per interaction.
  let interactionMemorySelection
  let currentState
  try { currentState = await store.load(config.soulId) } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`dsh-ai-soul store-load error: unable to load soulId=${config.soulId} from storeDir=${config.storeDir}: ${detail}`, { cause: error })
  }

  renderCurrentSoulContext(currentState, config.soulId, config.cognitiveMemorySelection)
  ctx.systemPrompt.context({ name: `ai-soul:${config.soulId}`, order: config.contextOrder, text: (requestContext) => renderCurrentSoulContext(currentState, config.soulId, config.cognitiveMemorySelection, requestContext, interactionMemorySelection) })
  const governanceConsumer = createDshGovernanceConsumer(ctx, { store, getState: () => currentState })

  let interactionQueue = Promise.resolve()
  ctx.on('session/event', (session, event) => {
    interactionQueue = interactionQueue.then(async () => {
      const processed = await processDshHumanInteraction({ store, soulId: config.soulId, session, event, participant: config.firstEncounterParticipant })
      if (processed.firstEncounter?.status === 'recorded') currentState = await store.load(config.soulId)
      if (processed.candidateClaim) {
        const proposal = createLiveGovernanceProposal(processed.candidateClaim, processed.transitionIntent)
        await ctx.emit('ai-soul/governance-proposal', { soulId: config.soulId, proposal })
      }
      const recallKey = deriveDshInteractionRecallKey({ session, event, participant: config.firstEncounterParticipant })
      if (cognitiveMemoryStore && recallKey) {
        interactionMemorySelection = await retrieveCognitiveMemories({
          store: cognitiveMemoryStore,
          soulId: config.soulId,
          selector: { recallKey },
          limit: MAX_VISIBLE_COGNITIVE_MEMORIES,
        })
      }
      return processed
    })
    return interactionQueue
  })

  let refreshQueue = Promise.resolve()
  ctx.on('ai-soul/state-committed', (payload) => {
    refreshQueue = refreshQueue.then(async () => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload) || typeof payload.soulId !== 'string') throw new TypeError('dsh-ai-soul state-committed event requires payload.soulId')
      if (payload.soulId !== config.soulId) return { status: 'ignored', soulId: payload.soulId }
      currentState = await store.load(config.soulId)
      return { status: 'refreshed', soulId: config.soulId }
    })
    return refreshQueue
  })

  registerDshGovernanceCommand(ctx, { consumer: governanceConsumer, soulId: config.soulId, reviewerId: `human:${config.firstEncounterParticipant.id}`, getState: () => currentState })
  registerDshSoulStatusCommand(ctx, { soulId: config.soulId, getContext: () => projectSoulContext(currentState) })
  registerDshSoulContextCommand(ctx, { soulId: config.soulId, getContext: () => projectSoulContext(currentState) })
  console.log(`[dsh-ai-soul] loaded Soul ${config.soulId}`)
}

export * from './core/index.js'
export { MAX_DSH_EXPERIENCE_TEXT_CHARS, mapDshHumanMessageToExperience, normalizeDshHumanInteraction } from './adapters/runtime-event.js'
export { DSH_AGENCY_PRESENCE_VERSION, projectAgencyIntentToDshPresence } from './adapters/agency-presence.js'
export { composeGovernedAgencyPresenceForDsh } from './adapters/governed-agency-presence.js'
export { createDshAgencyPresenceView, renderDshAgencyPresence } from './adapters/agency-presence-view.js'
export { composeDshSoulPresenceSnapshot, DSH_SOUL_PRESENCE_RUNTIME_ID, DSH_SOUL_PRESENCE_SURFACES, projectDshSoulPresence } from './adapters/soul-presence.js'
export { EXPLICIT_USER_REQUEST_EVIDENCE_POLICY, deriveExplicitUserRequestEvidenceFromDsh } from './adapters/explicit-user-request-evidence.js'
export { GOVERNED_REFLECTION_AGENCY_TRIGGER_POLICY, deriveAgencyTriggerEvidenceFromReflection } from './adapters/reflection-agency-trigger.js'
export { createHomeostasisSafetyTrigger } from './adapters/homeostasis-safety-trigger.js'
export { captureFirstEncounterFromDshEvent } from './adapters/first-encounter.js'
export {
  EXPLICIT_DURABLE_PREFERENCE_POLICY,
  EXPLICIT_DURABLE_PREFERENCE_REVISION_POLICY,
  EXPLICIT_DURABLE_PREFERENCE_FORGET_POLICY,
  inferExplicitDurableUserPreference,
  inferExplicitDurableUserPreferenceRevision,
  inferExplicitDurableUserPreferenceForget,
} from './adapters/durable-preference.js'
export { EXPLICIT_USER_MODEL_CONSOLIDATION_POLICY, inferExplicitUserModelConsolidation } from './adapters/user-model-consolidation.js'
export { EXPLICIT_RELATIONSHIP_STATE_POLICY, inferExplicitRelationshipState } from './adapters/relationship-state.js'
export { EXPLICIT_SELF_MODEL_POLICY, inferExplicitSelfModel } from './adapters/self-model.js'
export { EXPLICIT_WORLD_CONTEXT_POLICY, inferExplicitWorldContext } from './adapters/world-context.js'
export { DSH_SIGNIFICANCE_BASELINE_POLICY, createFailClosedSignificanceAssessment, processDshHumanInteraction } from './adapters/interaction-processing.js'
export {
  DSH_COGNITIVE_MEMORY_SELECTION_FIELD,
  DSH_COGNITIVE_MEMORY_SELECTOR_FIELD,
  deriveDshInteractionRecallKey,
  resolveRequestScopedCognitiveMemorySelection,
} from './adapters/request-memory-selector.js'
export { createDshGovernanceConsumer } from './adapters/governance-consumer.js'
export { createDshGovernanceCommand, registerDshGovernanceCommand } from './adapters/governance-command.js'
export { createDshSoulContextCommand, registerDshSoulContextCommand, renderDshSoulContext } from './adapters/soul-context-command.js'
export { createDshSoulStatusCommand, registerDshSoulStatusCommand, renderDshSoulStatus } from './adapters/soul-status-command.js'
export { preflightSoul } from './preflight.js'
export { parseAiSoulPatch, preflightDshProfile, preflightDshProfileDir, SURFACE_BUNDLES } from './profile-preflight.js'
export { preflightDshSurfaceContinuity, preflightDshSurfaceContinuityDirs } from './surface-continuity-preflight.js'