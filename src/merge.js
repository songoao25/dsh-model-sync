// Merge one route's upstream cores into its configured model entries.
//
// Rules (see docs/DESIGN.md):
// - Surviving ids keep every existing field (reasoningEfforts, compat,
//   hand-tuned capacities the upstream source does not report); upstream
//   core fields overwrite only when the source actually reported them.
// - Ids the upstream no longer lists are dropped (reported in removedIds).
// - New ids are admitted only when the route can infer their wire
//   protocol (catalog-known id, single-protocol route, or hand-declared
//   route). Otherwise they are returned as skippedCores for custom rows.
import { jsonEqual } from './sanitize.js'

/** The fields of a core that a route config entry may carry. */
export function coreFieldsOf(core) {
  const fields = { name: core.name }
  if (core.contextWindow !== undefined) fields.contextWindow = core.contextWindow
  if (core.maxTokens !== undefined) fields.maxTokens = core.maxTokens
  if (core.input !== undefined) fields.input = core.input
  if (core.reasoningEfforts !== undefined) fields.reasoningEfforts = core.reasoningEfforts
  // compat is deliberately not emitted here: DSH validates compat fields
  // against the model's resolved protocol, which merge cannot see for
  // catalog routes. Custom rows attach it in groupCustomCores, gated to
  // the one protocol that takes thinkingFormat.
  return fields
}

/**
 * Guardrail against trusting a partial or wrong listing: an empty result
 * never rewrites a route, and a result far smaller than the existing
 * table is treated as a failed fetch, not a mass deletion.
 */
/**
 * Floor for catalog routes: an upstream listing smaller than half the
 * installed catalog is treated as partial no matter how the configured
 * table was narrowed, which stops gradual shrink ratcheting.
 */
export function catalogTrustFloor(catalogSize) {
  if (typeof catalogSize !== 'number' || !Number.isFinite(catalogSize) || catalogSize <= 0) return 0
  return Math.ceil(catalogSize * 0.5)
}

export function syncTrustworthy(existingCount, upstreamCount) {
  if (upstreamCount <= 0) return false
  if (existingCount < 4) return true
  return upstreamCount >= Math.ceil(existingCount * 0.4)
}

/**
 * Merge upstream cores into existing config entries for one route.
 * @returns {{entries, addedIds, removedIds, skippedNewIds, skippedCores}}
 */
export function mergeRouteModels({ existing = [], upstream = [], catalogIds = null, canAddNew = true }) {
  const existingById = new Map()
  for (const entry of existing) {
    if (entry && typeof entry.id === 'string' && !existingById.has(entry.id)) existingById.set(entry.id, entry)
  }
  const upstreamById = new Map()
  for (const core of upstream) {
    if (core && typeof core.id === 'string' && !upstreamById.has(core.id)) upstreamById.set(core.id, core)
  }
  const entries = []
  const addedIds = []
  const skippedNewIds = []
  const skippedCores = []
  const seen = new Set()
  const pushSurvivor = (id, core, prior) => {
    const merged = { ...prior }
    // A source-reported display name wins; a bare id fallback never
    // clobbers a curated name.
    if (core.name && core.name !== id) merged.name = core.name
    else if (merged.name === undefined) merged.name = core.name ?? id
    if (core.contextWindow !== undefined) merged.contextWindow = core.contextWindow
    if (core.maxTokens !== undefined) merged.maxTokens = core.maxTokens
    if (core.input !== undefined) merged.input = core.input
    // Catalog-known survivors ride the installed catalog's reasoning map;
    // an upstream effort list must not narrow it unless the entry already
    // declares its own levels, in which case union (upstream cannot
    // silently drop a level). Unknown/hand models adopt upstream levels.
    const catalogKnown = catalogIds !== null && catalogIds.has(prior.id)
    if (core.reasoningEfforts !== undefined) {
      if (prior.reasoningEfforts !== undefined && prior.reasoningEfforts !== null && typeof prior.reasoningEfforts === 'object') {
        merged.reasoningEfforts = { ...prior.reasoningEfforts, ...core.reasoningEfforts }
      } else if (!catalogKnown) {
        merged.reasoningEfforts = core.reasoningEfforts
      }
    }
    entries.push(merged)
    seen.add(id)
  }
  for (const entry of existing) {
    if (!entry || typeof entry.id !== 'string' || seen.has(entry.id)) continue
    const core = upstreamById.get(entry.id)
    if (!core) continue
    // A configured entry the installed catalog does not know cannot be
    // served inline on a multi-protocol route (the adapter cannot infer
    // its protocol). Move it to the skipped/custom path instead of
    // keeping a broken entry in the table.
    if (!canAddNew && catalogIds !== null && !catalogIds.has(entry.id) && core.apiGroup) {
      skippedNewIds.push(entry.id)
      skippedCores.push(core)
      seen.add(entry.id)
      continue
    }
    pushSurvivor(entry.id, core, entry)
  }
  for (const core of upstreamById.values()) {
    if (seen.has(core.id)) continue
    const known = catalogIds !== null && catalogIds.has(core.id)
    if (known || canAddNew) {
      const fields = coreFieldsOf(core)
      // Catalog-known additions ride the installed entry's reasoning map;
      // declaring a subset here would pin the rest to null.
      if (known && catalogIds !== null) delete fields.reasoningEfforts
      entries.push({ id: core.id, ...fields })
      addedIds.push(core.id)
      seen.add(core.id)
    } else {
      skippedNewIds.push(core.id)
      skippedCores.push(core)
    }
  }
  const removedIds = [...existingById.keys()].filter((id) => !entries.some((e) => e.id === id))
  return { entries, addedIds, removedIds, skippedNewIds, skippedCores }
}

const API_SLUGS = {
  'openai-completions': 'openai',
  'anthropic-messages': 'anthropic',
  'openai-responses': 'responses',
  'google-generative-ai': 'google',
}

/** Stable route key for a custom row: provider + protocol slug. */
export function customRouteKey(providerId, api) {
  const slug = API_SLUGS[api] ?? String(api).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase()
  const provider = String(providerId).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase()
  return `${provider}-${slug}`
}

/** Entry id prefix owned by this plugin in the profile patch. */
export const CUSTOM_ROW_ID_PREFIX = 'model-sync-'

export function customRowId(providerId, api) {
  return `${CUSTOM_ROW_ID_PREFIX}${customRouteKey(providerId, api)}`
}

/**
 * Group skipped cores that carry a live-reported apiGroup by
 * (api, baseURL). Returns [{ api, baseURL, routeKey, rowId, cores }]
 * with cores reduced to config-entry fields, deterministically ordered.
 */
export function groupCustomCores(providerId, skippedCores) {
  const groups = new Map()
  for (const core of skippedCores) {
    const group = core?.apiGroup
    if (!group) continue
    const key = `${group.api}\n${group.baseURL}`
    if (!groups.has(key)) groups.set(key, { api: group.api, baseURL: group.baseURL, cores: [] })
    groups.get(key).cores.push(core)
  }
  return [...groups.values()]
    .sort((a, b) => `${a.api}\n${a.baseURL}`.localeCompare(`${b.api}\n${b.baseURL}`))
    .map((g) => {
      const formats = g.api === 'openai-completions' ? [...new Set(g.cores.map((c) => c.compat?.thinkingFormat).filter(Boolean))] : []
      return {
        ...g,
        ...(formats.length === 1 ? { compat: { thinkingFormat: formats[0] } } : {}),
        routeKey: customRouteKey(providerId, g.api),
        rowId: customRowId(providerId, g.api),
        cores: g.cores.map((c) => ({ id: c.id, ...coreFieldsOf(c), ...(g.api === 'openai-completions' && c.compat ? { compat: c.compat } : {}) })),
      }
    })
}

/** True when two entry lists are identical (skip the write). */
export function entriesEqual(a, b) {
  return jsonEqual(a ?? [], b ?? [])
}
