// Sync orchestration: enumerate llm-pi-ai routes from the live profile
// configuration, refresh each route's model list from its best upstream
// source, and write the result back through configEditor so the change
// applies on the next request without a restart.
//
// Sources per route, in order: live endpoint listing (when the route's
// protocol + baseURL + credential can be resolved), then the models.dev
// catalog (exact pi-ai provider entries can replace; alias entries only
// enrich). Routes with neither source keep their configured/built-in
// models untouched. See docs/DESIGN.md for the full policy.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PROVIDER_TABLE } from './provider-table.generated.js'
import { LISTABLE_PROTOCOLS, buildListingHeaders, fetchJsonBounded, fetchModelsDevSubset, listingUrl, parseLiveListing } from './fetchers.js'
import { mergeRouteModels, groupCustomCores, syncTrustworthy, catalogTrustFloor, entriesEqual, CUSTOM_ROW_ID_PREFIX, customRouteKey, customRowId } from './merge.js'
import { jsonEqual, sanitizeCore } from './sanitize.js'

const DICT_ENTRY_NAME = '@deepseek-ai/dsh-llm-pi-ai'
const ROW_ENTRY_NAME = '@deepseek-ai/dsh-llm-pi-ai/provider'

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) }

function dirBaseURL(dirEntry) {
  if (!isPlainObject(dirEntry)) return undefined
  for (const key of ['defaultBaseURL', 'baseURL', 'baseUrl']) {
    if (typeof dirEntry[key] === 'string' && dirEntry[key].length > 0) return dirEntry[key]
  }
  return undefined
}

/** Collect env-var-looking names from a directory entry's nativeAuth. */
export function dirNativeAuthNames(dirEntry) {
  const found = []
  const seen = new Set()
  const visit = (value, depth) => {
    if (depth > 3 || value === null || value === undefined) return
    if (typeof value === 'string') {
      if (/^[A-Z][A-Z0-9_]{2,}$/.test(value) && !seen.has(value)) { seen.add(value); found.push(value) }
      return
    }
    if (Array.isArray(value)) { for (const item of value) visit(item, depth + 1); return }
    if (typeof value === 'object') { for (const item of Object.values(value)) visit(item, depth + 1) }
  }
  if (isPlainObject(dirEntry)) {
    visit(dirEntry.nativeAuth, 0)
    visit(dirEntry.authEnvVars, 0)
    visit(dirEntry.envVars, 0)
  }
  return found.slice(0, 6)
}

/**
 * Decide how one route can be refreshed.
 * plan = { isCatalog, liveMode, listingApi, listingBaseURL, canAddNew,
 *          multiProtocol, devId, devAliasOnly, sessionHeader, envHints }
 */
export function resolvePlan(routeKey, profile, dirEntry, config, runtime = undefined) {
  const table = PROVIDER_TABLE[routeKey]
  const declared = isPlainObject(dirEntry) ? dirEntry.declared : undefined
  const isCatalog = declared === true ? false : (declared === false ? true : !!table)
  const profileApi = typeof profile?.api === 'string' ? profile.api : undefined
  const profileBase = typeof profile?.baseURL === 'string' ? profile.baseURL : undefined
  const useDev = config?.modelsDev !== false
  if (isCatalog && table) {
    const listingApi = profileApi ?? table.listingApi
    const listingBaseURL = profileBase ?? dirBaseURL(dirEntry) ?? table.listingBaseURL
    const liveMode = table.live !== 'none' && listingApi && listingBaseURL && !listingBaseURL.includes('{') && LISTABLE_PROTOCOLS.has(listingApi) ? table.live : 'none'
    return {
      isCatalog: true,
      liveMode,
      listingApi,
      listingBaseURL,
      multiProtocol: table.multiProtocol === true,
      canAddNew: profileApi !== undefined || table.multiProtocol !== true,
      devId: useDev ? (table.modelsDev ?? null) : null,
      devAliasOnly: !!table.modelsDevAlias,
      sessionHeader: table.sessionHeader === true,
      envHints: Array.isArray(table.envHints) ? table.envHints : [],
    }
  }
  // No generated-table row (new pi-ai provider after a DSH upgrade):
  // derive the plan at runtime from the live catalog shape when it is
  // single-protocol and listable, so users never regenerate anything.
  if (!table && runtime && Array.isArray(runtime.apis) && runtime.apis.length === 1 && LISTABLE_PROTOCOLS.has(runtime.apis[0])) {
    const runtimeBase = profileBase ?? dirBaseURL(dirEntry) ?? runtime.baseURL
    if (runtimeBase && !String(runtimeBase).includes('{')) {
      return {
        isCatalog: true,
        liveMode: 'protocol',
        listingApi: runtime.apis[0],
        listingBaseURL: runtimeBase,
        multiProtocol: false,
        canAddNew: profileApi !== undefined || true,
        devId: null,
        devAliasOnly: false,
        sessionHeader: false,
        envHints: [],
        runtimeDerived: true,
      }
    }
  }
  const listingApi = profileApi ?? 'openai-completions'
  return {
    isCatalog: false,
    liveMode: LISTABLE_PROTOCOLS.has(listingApi) && profileBase ? 'protocol' : 'none',
    listingApi,
    listingBaseURL: profileBase,
    multiProtocol: false,
    canAddNew: true,
    devId: null,
    devAliasOnly: false,
    sessionHeader: false,
    envHints: [],
  }
}

const API_LABELS = {
  'openai-completions': 'OpenAI-compatible',
  'anthropic-messages': 'Anthropic',
  'openai-responses': 'OpenAI Responses',
  'google-generative-ai': 'Google',
}

export function createSync(deps) {
  const { config, editor, llm, credentials, cacheDir } = deps
  const log = typeof deps.log === 'function' ? deps.log : () => {}
  const fetchLive = deps.fetchLive ?? (async (url, headers) => (await fetchJsonBounded(url, { headers, timeoutMs: config.timeoutMs })).body)
  const fetchDev = deps.fetchDev ?? (async (wanted, etag) => fetchModelsDevSubset({ wanted, timeoutMs: Math.max(config.timeoutMs, 30000), etag }))
  const failStreak = new Set()
  const warnedUnknown = new Set()
  let running = false
  function warnUnknownOnce(routeKey, plan) {
    if (warnedUnknown.has(routeKey)) return
    warnedUnknown.add(routeKey)
    if (!PROVIDER_TABLE[routeKey] && plan.isCatalog === false) log(`${routeKey}: provider is not in the bundled provider table and has no runtime listing plan; it will be skipped until a plugin update ships coverage for it`)
  }

  // configEditor writes run inside an HMR transaction; when another
  // transaction is already open (a recomposition, a Models-page save)
  // the editor rejects with 'HMR transactions cannot be nested' instead
  // of queueing. Wait for the outer transaction to finish and retry.
  //
  // Timers registered while this plugin was applied inside such a
  // transaction inherit its AsyncLocalStorage context forever, so the
  // rejection would repeat on every cycle until restart. The HMR
  // service's own store is the one consulted for nesting, so running
  // the write inside `als.run(false, ...)` starts from a clean context
  // and lets runExclusive queue normally. Defensive: when the service
  // or its store cannot be found, fall back to calling fn directly.
  function runOutsideTransaction(fn) {
    const hmr = typeof deps.hmr === 'function' ? deps.hmr() : deps.hmr
    const als = hmr?.executing
    return als && typeof als.run === 'function' ? als.run(false, fn) : fn()
  }
  async function editorOp(label, fn) {
    const delays = [0, 1000, 3000, 10000, 30000, 60000]
    let lastErr
    for (let i = 0; i < delays.length; i++) {
      if (delays[i] > 0) await new Promise((r) => setTimeout(r, delays[i]))
      if (typeof deps.shouldContinue === 'function' && !deps.shouldContinue()) throw new Error('dsh-model-sync disposed')
      try { return await runOutsideTransaction(fn) } catch (err) {
        lastErr = err
        if (!/HMR transactions cannot be nested|timed out waiting for the writer lock|writer lock|no longer available|changed during reload|no longer active/i.test(String(err?.message ?? err))) throw err
        log(`${label}: config writer busy, retrying`)
      }
    }
    throw lastErr
  }

  function loadCache() {
    try {
      const parsed = JSON.parse(readFileSync(join(cacheDir, 'cache.json'), 'utf8'))
      return parsed && parsed.version === 1 ? parsed : {}
    } catch { return {} }
  }
  function saveCache(state) {
    try {
      mkdirSync(cacheDir, { recursive: true, mode: 0o700 })
      const tmp = join(cacheDir, 'cache.json.tmp')
      writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
      renameSync(tmp, join(cacheDir, 'cache.json'))
    } catch (err) { log(`cache write failed: ${err?.message ?? err}`) }
  }

  async function withTimeout(label, promise, ms) {
    let timer
    try {
      return await Promise.race([
        promise,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms); if (typeof timer.unref === 'function') timer.unref() }),
      ])
    } finally { clearTimeout(timer) }
  }

  async function resolveCredential(routeKey, profile, plan, dirEntry) {
    if (!credentials) return undefined
    const extract = (v) => {
      const s = typeof v === 'string' ? v : (v && typeof v.value === 'string' ? v.value : undefined)
      return s !== undefined && s.trim().length > 0 ? s.trim() : undefined
    }
    const tryResolve = async (name) => {
      try { return extract(await withTimeout(`credential ${name}`, credentials.resolve(name), config.timeoutMs)) }
      catch (err) { log(`${routeKey}: credential ${name} resolve error: ${String(err?.message ?? err).slice(0, 200)}`); return undefined }
    }
    if (typeof profile?.apiKeyEnv === 'string' && profile.apiKeyEnv.length > 0) {
      // Mirror llm-pi-ai: a named reference that does not resolve must fail
      // loud for requests, and must never silently fall back to an
      // unrelated ambient key. Skip the live listing instead.
      const v = await tryResolve(profile.apiKeyEnv)
      if (v === undefined) log(`${routeKey}: credential ${profile.apiKeyEnv} did not resolve; skipping live listing`)
      return v
    }
    const candidates = [...new Set([...dirNativeAuthNames(dirEntry), ...(plan.envHints ?? [])])]
    for (const name of candidates) {
      const v = await tryResolve(name)
      if (v !== undefined) return v
      const env = process.env[name]
      if (typeof env === 'string' && env.length > 0) return env
    }
    return undefined
  }

  async function catalogModelsFor(ns, routeKey) {
    if (!llm || typeof llm.discoverModels !== 'function' || !ns) return null
    const result = await withTimeout(`discoverModels ${routeKey}`, llm.discoverModels(ns, { provider: routeKey }), config.timeoutMs)
    const list = Array.isArray(result) ? result : (Array.isArray(result?.models) ? result.models : undefined)
    return list ?? null
  }

  async function catalogIdsFor(ns, routeKey) {
    if (!llm || typeof llm.discoverModels !== 'function' || !ns) return null
    try {
      const result = await withTimeout(`discoverModels ${routeKey}`, llm.discoverModels(ns, { provider: routeKey }), config.timeoutMs)
      const list = Array.isArray(result) ? result : (Array.isArray(result?.models) ? result.models : undefined)
      if (list === undefined) return null
      const ids = new Set()
      for (const item of list) if (item && typeof item.id === 'string') ids.add(item.id)
      return ids.size > 0 ? ids : null
    } catch { return null }
  }

  function registeredRouteKeys() {
    try {
      const list = llm?.listProviders?.()
      if (!Array.isArray(list)) return null
      const out = new Set()
      for (const item of list) {
        if (typeof item === 'string') out.add(item)
        else if (item && typeof item === 'object') {
          const key = item.provider ?? item.id ?? item.name
          if (typeof key === 'string') out.add(key)
        }
      }
      return out
    } catch { return null }
  }

  function findDictConf(confs) {
    return confs.find((c) => c.entry?.options?.name === DICT_ENTRY_NAME)
      ?? confs.find((c) => c.entry?.options?.id === 'llm-pi-ai')
  }

  function providersOf(conf) {
    const overrideProviders = conf?.override?.providers
    if (isPlainObject(overrideProviders)) return overrideProviders
    return isPlainObject(conf?.inherited?.providers) ? conf.inherited.providers : {}
  }

  function profileOfRow(conf) {
    return { ...(isPlainObject(conf.inherited) ? conf.inherited : {}), ...(isPlainObject(conf.override) ? conf.override : {}) }
  }

  function enumerateTargets(confs) {
    const dictConf = findDictConf(confs)
    const rowConfs = confs.filter((c) => c.entry?.options?.name === ROW_ENTRY_NAME)
    const rows = []
    for (const conf of rowConfs) {
      // Rows this plugin owns are managed by syncCustomRows, never as
      // independent routes (their baseURL is a chat endpoint, and its
      // /models sibling does not necessarily exist).
      if (typeof conf.entry?.options?.id === 'string' && conf.entry.options.id.startsWith(CUSTOM_ROW_ID_PREFIX)) continue
      const profile = profileOfRow(conf)
      if (typeof profile.provider !== 'string' || profile.provider.length === 0) continue
      rows.push({ kind: 'row', conf, routeKey: profile.provider, profile })
    }
    const rowKeys = new Set(rows.map((r) => r.routeKey))
    const targets = []
    if (dictConf) {
      for (const [routeKey, profile] of Object.entries(providersOf(dictConf))) {
        if (!isPlainObject(profile)) continue
        if (rowKeys.has(routeKey)) continue // a provider row wins over the dictionary
        targets.push({ kind: 'dict', conf: dictConf, routeKey, profile })
      }
    }
    targets.push(...rows)
    const allow = Array.isArray(config.routes) && config.routes.length > 0 ? new Set(config.routes) : null
    const deny = Array.isArray(config.skipRoutes) && config.skipRoutes.length > 0 ? new Set(config.skipRoutes) : null
    return targets.filter((t) => (allow === null || allow.has(t.routeKey)) && (deny === null || !deny.has(t.routeKey)))
  }

  async function writeModels(target, entries) {
    if (target.kind === 'dict') {
      const routeKey = target.routeKey
      await editorOp(`${routeKey} write`, () => editor.editRow(target.conf.entry, (current, inherited) => {
        const next = { ...current }
        const baseProviders = isPlainObject(inherited?.providers) ? inherited.providers : {}
        const providers = { ...baseProviders, ...(isPlainObject(next.providers) ? next.providers : {}) }
        if (!isPlainObject(providers[routeKey])) throw new Error(`route ${routeKey} no longer configured; refusing to resurrect it`)
        providers[routeKey] = { ...providers[routeKey], models: entries }
        next.providers = providers
        return next
      }))
    } else {
      await editorOp(`${target.routeKey} write`, () => editor.editRow(target.conf.entry, (current) => ({ ...current, models: entries })))
    }
  }

  async function syncCustomRows(routeKey, profile, groups, registered, dirEntry = undefined, cleanupStale = true) {
    const summary = { inserted: [], updated: [], removed: [] }
    const wantedIds = new Set(groups.map((g) => g.rowId))
    const providerSlugPrefix = `${CUSTOM_ROW_ID_PREFIX}${String(routeKey).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase()}-`
    for (const group of groups) {
      const confs = editor.configuration()
      const existing = confs.find((c) => c.entry?.options?.id === group.rowId)
      const dirName = typeof dirEntry?.displayName === 'string' && dirEntry.displayName.length > 0 ? dirEntry.displayName : (typeof dirEntry?.name === 'string' && dirEntry.name.length > 0 ? dirEntry.name : undefined)
      const tableName = typeof PROVIDER_TABLE[routeKey]?.displayName === 'string' && PROVIDER_TABLE[routeKey].displayName.length > 0 ? PROVIDER_TABLE[routeKey].displayName : undefined
      const displayBase = (typeof profile?.displayName === 'string' && profile.displayName.length > 0 ? profile.displayName : undefined) ?? tableName ?? dirName ?? routeKey
      const displayName = `${displayBase} (${API_LABELS[group.api] ?? group.api})`
      const desiredFields = {
        provider: group.routeKey,
        displayName,
        api: group.api,
        baseURL: group.baseURL,
        ...(typeof profile?.apiKeyEnv === 'string' ? { apiKeyEnv: profile.apiKeyEnv } : {}),
        ...(isPlainObject(profile?.headers) ? { headers: profile.headers } : {}),
        ...(group.compat ? { compat: group.compat } : {}),
      }
      if (existing) {
        const currentProfile = profileOfRow(existing)
        const merged = mergeRouteModels({ existing: Array.isArray(currentProfile.models) ? currentProfile.models : [], upstream: group.cores, canAddNew: true })
        const managedKeys = ['provider', 'displayName', 'api', 'baseURL', 'apiKeyEnv', 'headers', 'compat']
        const fieldsDiffer = managedKeys.some((k) => !jsonEqual(currentProfile[k], desiredFields[k]))
        if (!entriesEqual(currentProfile.models ?? [], merged.entries) || fieldsDiffer) {
          await editorOp(`${group.routeKey} write`, () => editor.editRow(existing.entry, (current, inherited) => {
            const next = { ...(isPlainObject(inherited) ? inherited : {}), ...current }
            for (const k of managedKeys) { if (k in desiredFields) next[k] = desiredFields[k]; else delete next[k] }
            next.models = merged.entries
            return next
          }))
          summary.updated.push(group.routeKey)
        }
      } else {
        if (registered && registered.has(group.routeKey)) {
          log(`${routeKey}: custom route ${group.routeKey} is already registered by another adapter; skipping`)
          continue
        }
        const rowConfig = {
          provider: group.routeKey,
          displayName,
          ...(typeof profile?.apiKeyEnv === 'string' ? { apiKeyEnv: profile.apiKeyEnv } : {}),
          ...(isPlainObject(profile?.headers) ? { headers: profile.headers } : {}),
          ...(group.compat ? { compat: group.compat } : {}),
          api: group.api,
          baseURL: group.baseURL,
          models: group.cores,
        }
        try {
          await editorOp(`${group.routeKey} insert`, () => editor.insert({ id: group.rowId, name: ROW_ENTRY_NAME, config: rowConfig }))
          summary.inserted.push(group.routeKey)
        } catch (err) {
          // Lost a race with another writer: adopt the row by editing it.
          const retry = editor.configuration().find((c) => c.entry?.options?.id === group.rowId)
          if (!retry) throw err
          await editorOp(`${group.routeKey} write`, () => editor.editRow(retry.entry, (current) => ({ ...current, ...rowConfig, models: mergeRouteModels({ existing: Array.isArray(current.models) ? current.models : [], upstream: group.cores, canAddNew: true }).entries })))
          summary.updated.push(group.routeKey)
        }
      }
    }
    const stale = cleanupStale ? editor.configuration().filter((c) => {
      const id = c.entry?.options?.id
      if (typeof id !== 'string' || !id.startsWith(providerSlugPrefix) || wantedIds.has(id)) return false
      const rowProfile = profileOfRow(c)
      // Prefix alone collides across providers (opencode vs opencode-go):
      // only rows whose own provider/api map back to this routeKey are ours.
      return typeof rowProfile?.api === 'string' && customRowId(routeKey, rowProfile.api) === id
    }) : []
    for (const conf of stale) {
      try { await editorOp(`${conf.entry.options.id} remove`, () => editor.remove(conf.entry)); summary.removed.push(conf.entry.options.id) }
      catch (err) { log(`${routeKey}: could not remove stale custom row ${conf.entry.options.id}: ${err?.message ?? err}`) }
    }
    return summary
  }

  const DEFAULT_MODEL_NAME = '@deepseek-ai/dsh-agent-default-model'
  const SUBAGENT_SETTINGS_NAME = '@deepseek-ai/dsh-tool-subagent/model-selection-settings'

  async function migrateReferences(renames) {
    if (!renames || renames.length === 0) return []
    const changed = []
    for (const conf of editor.configuration()) {
      const id = conf.entry?.options?.id
      const name = conf.entry?.options?.name
      const effective = { ...(isPlainObject(conf.inherited) ? conf.inherited : {}), ...(isPlainObject(conf.override) ? conf.override : {}) }
      if (name === DEFAULT_MODEL_NAME || id === 'agent-default-model') {
        const hit = renames.find((r) => r.oldProvider === effective.provider && r.oldId === effective.model)
        if (hit) {
          await editorOp('default model migrate', () => editor.editRow(conf.entry, (current, inherited) => ({ ...(isPlainObject(inherited) ? inherited : {}), ...current, provider: hit.newProvider, model: hit.newId })))
          changed.push({ entry: 'agent-default-model', ...hit })
        }
        continue
      }
      if ((name === SUBAGENT_SETTINGS_NAME || id === 'subagent-model-selection-settings') && Array.isArray(effective.allowedModels)) {
        const next = effective.allowedModels.map((item) => {
          const hit = renames.find((r) => item && item.provider === r.oldProvider && item.model === r.oldId)
          return hit ? { ...item, provider: hit.newProvider, model: hit.newId } : item
        })
        if (!jsonEqual(next, effective.allowedModels)) {
          await editorOp('subagent model settings migrate', () => editor.editRow(conf.entry, (current, inherited) => ({ ...(isPlainObject(inherited) ? inherited : {}), ...current, allowedModels: next })))
          changed.push({ entry: 'subagent-model-selection-settings' })
        }
      }
    }
    for (const c of changed) log(`migrated ${c.entry} reference${c.oldId ? ` ${c.oldProvider}/${c.oldId} -> ${c.newProvider}/${c.newId}` : ''}`)
    return changed
  }

  async function syncRoute(target, ctx) {
    const { routeKey, profile } = target
    const plan = resolvePlan(routeKey, profile, ctx.directory.get(routeKey), config, ctx.runtimeCatalog?.get(routeKey))
    const existing = Array.isArray(profile.models) ? profile.models : []
    let liveCores
    let liveError
    if (plan.liveMode !== 'none' && plan.listingApi && plan.listingBaseURL) {
      try {
        const key = await resolveCredential(routeKey, profile, plan, ctx.directory.get(routeKey))
        if (typeof profile?.apiKeyEnv === 'string' && profile.apiKeyEnv.length > 0 && key === undefined) {
          liveError = `credential ${profile.apiKeyEnv} did not resolve`
        } else {
          const url = listingUrl(plan.listingApi, plan.listingBaseURL)
          const headers = buildListingHeaders(plan.listingApi, key, { userAgent: config.userAgent, sessionHeader: plan.sessionHeader, extra: isPlainObject(profile.headers) ? profile.headers : undefined })
          const body = await fetchLive(url, headers)
          liveCores = parseLiveListing(plan.listingApi, body)
        }
      } catch (err) { liveError = err?.message ?? String(err) }
    }
    const devMap = plan.devId ? ctx.devProviders.get(plan.devId) : undefined
    const hasLivePlan = plan.liveMode !== 'none' && plan.listingApi && plan.listingBaseURL
    const fromLive = Array.isArray(liveCores) && liveCores.length > 0
    let upstream
    let source
    if (fromLive) {
      upstream = liveCores
      source = devMap ? 'live+models.dev' : 'live'
      if (devMap) {
        upstream = liveCores.map((core) => {
          const dev = devMap.get(core.id)
          if (!dev) return core
          return {
            ...core,
            name: core.name === core.id && dev.name !== dev.id ? dev.name : core.name,
            contextWindow: core.contextWindow ?? dev.contextWindow,
            maxTokens: core.maxTokens ?? dev.maxTokens,
            input: core.input ?? dev.input,
          }
        })
      }
    } else if (devMap && !plan.devAliasOnly && (!hasLivePlan || !plan.multiProtocol)) {
      // models.dev is a field source only for routes that have no live
      // listing plan. It lacks apiGroup data, so it must never drive the
      // custom-row lifecycle or override a live-sourced table.
      upstream = [...devMap.values()]
      source = 'models.dev'
    } else if (!hasLivePlan && !plan.devId) {
      warnUnknownOnce(routeKey, plan)
      return { routeKey, ok: true, skipped: true, reason: 'no automatic listing source' }
    } else {
      const reason = liveError ?? (hasLivePlan ? 'empty live listing' : 'models.dev alias is enrich-only')
      if (!failStreak.has(routeKey)) log(`${routeKey}: refresh failed (${reason}); keeping ${existing.length} configured models`)
      failStreak.add(routeKey)
      return { routeKey, ok: false, reason }
    }
    const catalogIds = plan.isCatalog ? await catalogIdsFor(ctx.ns, routeKey) : null
    const uniqueCount = new Set(upstream.map((c) => String(c.id).toLowerCase())).size
    if (uniqueCount > 5000 || !syncTrustworthy(existing.length, uniqueCount) || uniqueCount < catalogTrustFloor(catalogIds?.size)) {
      if (!failStreak.has(routeKey)) log(`${routeKey}: upstream returned ${uniqueCount} unique models against ${existing.length} configured; treating as a partial listing and keeping the configured table`)
      failStreak.add(routeKey)
      return { routeKey, ok: false, reason: 'untrustworthy listing' }
    }
    if (plan.liveMode === 'manual' && plan.listingApi && plan.listingBaseURL) {
      for (const core of upstream) {
        if (!core.apiGroup) core.apiGroup = { api: plan.listingApi, baseURL: plan.listingBaseURL }
      }
    }
    const merged = mergeRouteModels({ existing, upstream, catalogIds, canAddNew: plan.canAddNew })
    if (source === 'models.dev') {
      // A catalog snapshot must never delete deployment-specific entries
      // it simply does not know about.
      const upstreamIds = new Set(upstream.map((c) => c.id))
      const kept = existing.filter((e) => e && typeof e.id === 'string' && !upstreamIds.has(e.id))
      if (kept.length > 0) {
        merged.entries.push(...kept)
        merged.removedIds = merged.removedIds.filter((id) => !kept.some((e) => e.id === id))
      }
    }
    let groups = config.customRows === false ? [] : groupCustomCores(routeKey, merged.skippedCores)
    if (plan.listingBaseURL) {
      const registrable = (host) => {
        if (!host) return undefined
        if (host === 'localhost' || host.includes(':') || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return host
        const parts = host.split('.').filter(Boolean)
        if (parts.length <= 2) return host
        const last = parts[parts.length - 1]
        const second = parts[parts.length - 2]
        if (last.length === 2 && ['co', 'com', 'org', 'net', 'ac', 'gov'].includes(second)) return parts.slice(-3).join('.')
        return parts.slice(-2).join('.')
      }
      let listingDomain
      try { listingDomain = registrable(new URL(plan.listingBaseURL).hostname) } catch { listingDomain = undefined }
      if (listingDomain) {
        const kept = []
        for (const g of groups) {
          let host
          try { host = new URL(g.baseURL).hostname } catch { host = undefined }
          if (registrable(host) === listingDomain) kept.push(g)
          else log(`${routeKey}: skipping custom row ${g.routeKey} — endpoint host ${host ?? '?'} is outside listing domain ${listingDomain}`)
        }
        groups = kept
      }
    }
    { const seenRouteKeys = new Set(); groups = groups.filter((g) => { if (seenRouteKeys.has(g.routeKey)) { log(`${routeKey}: skipping duplicate custom route ${g.routeKey} (same protocol, different endpoint)`); return false } seenRouteKeys.add(g.routeKey); return true }) }
    const changed = !entriesEqual(existing, merged.entries)
    let customSummary = { inserted: [], updated: [], removed: [] }
    const hasStaleCustom = editor.configuration().some((c) => typeof c.entry?.options?.id === 'string' && c.entry.options.id.startsWith(`${CUSTOM_ROW_ID_PREFIX}${routeKey.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}-`))
    // Custom rows first: if the dict write then fails, the model is
    // served by its custom row and the old dict entry is harmless.
    // Without apiGroup data (models.dev fallback, or a listing that lost
    // its api info) the custom-row set is unknown: never treat existing
    // rows as stale in that case.
    const cleanupStale = fromLive && merged.skippedCores.every((c) => c.apiGroup)
    if (groups.length > 0 || (cleanupStale && hasStaleCustom)) {
      customSummary = await syncCustomRows(routeKey, profile, groups, ctx.registered, ctx.directory.get(routeKey), cleanupStale)
    }
    if (changed) await writeModels(target, merged.entries)
    if (failStreak.delete(routeKey)) log(`${routeKey}: refresh recovered`)
    const identities = upstream.filter((c) => c && typeof c.id === 'string' && typeof c.canonicalId === 'string').map((c) => ({ id: c.id, canonicalId: c.canonicalId }))
    const prevIdentities = ctx.previousIdentities?.get(routeKey) ?? []
    const currentIds = new Set(upstream.map((c) => c.id))
    const canonicalToId = new Map(upstream.filter((c) => c.canonicalId).map((c) => [c.canonicalId, c.id]))
    const renames = []
    for (const p of prevIdentities) {
      if (typeof p?.id !== 'string' || typeof p?.canonicalId !== 'string' || currentIds.has(p.id)) continue
      const newId = canonicalToId.get(p.canonicalId)
      if (!newId || newId === p.id) continue
      const newProvider = merged.entries.some((e) => e.id === newId) ? routeKey : groups.find((g) => g.cores.some((c) => c.id === newId))?.routeKey
      if (newProvider) renames.push({ oldProvider: routeKey, oldId: p.id, newProvider, newId })
    }
    const summary = {
      routeKey, ok: true, source, changed,
      added: merged.addedIds, removed: merged.removedIds, skippedNew: merged.skippedNewIds,
      custom: customSummary, count: merged.entries.length, identities, renames,
    }
    if (changed || customSummary.inserted.length > 0 || customSummary.removed.length > 0 || merged.skippedNewIds.length > 0) {
      log(`${routeKey}: ${source} -> ${merged.entries.length} models (+${merged.addedIds.length} -${merged.removedIds.length})${merged.skippedNewIds.length > 0 ? `, ${merged.skippedNewIds.length} new ids via custom rows` : ''}${customSummary.inserted.length > 0 ? `, custom rows: ${customSummary.inserted.join(', ')}` : ''}`)
    }
    return summary
  }

  async function syncAll(reason = 'timer') {
    if (running) return { skipped: 'in-progress' }
    running = true
    const started = Date.now()
    try {
      const confs = editor.configuration()
      const dictConf = findDictConf(confs)
      if (!dictConf && !confs.some((c) => c.entry?.options?.name === ROW_ENTRY_NAME)) {
        log('llm-pi-ai entry not found; nothing to sync')
        return { skipped: 'no-llm-pi-ai-entry' }
      }
      const targets = enumerateTargets(confs)
      const ns = dictConf?.entry?.options?.id ?? 'llm-pi-ai'
      const directory = new Map()
      try {
        const entries = llm?.listConfigurableProviders?.() ?? []
        if (Array.isArray(entries)) {
          for (const entry of entries) {
              const key = entry?.provider ?? entry?.id ?? entry?.route
              if (typeof key === 'string') directory.set(key, entry)
          }
        }
      } catch { /* directory is advisory only */ }
      const runtimeCatalog = new Map()
      for (const t of targets) {
        if (PROVIDER_TABLE[t.routeKey]) continue
        const models = await catalogModelsFor(ns, t.routeKey).catch(() => null)
        if (Array.isArray(models) && models.length > 0) {
          const apis = [...new Set(models.map((m) => m?.api).filter((a) => typeof a === 'string'))]
          const bases = models.map((m) => (typeof m?.baseUrl === 'string' ? m.baseUrl : (typeof m?.baseURL === 'string' ? m.baseURL : undefined))).filter(Boolean)
          runtimeCatalog.set(t.routeKey, { apis, baseURL: bases[0] })
        }
      }
      const plans = targets.map((t) => resolvePlan(t.routeKey, t.profile, directory.get(t.routeKey), config, runtimeCatalog.get(t.routeKey)))
      const wanted = [...new Set(plans.map((p) => p.devId).filter(Boolean))]
      const cache = loadCache()
      let devProviders = new Map()
      let devEtag = typeof cache.etag === 'string' ? cache.etag : undefined
      let devSubset = isPlainObject(cache.dev) ? cache.dev : undefined
      if (wanted.length > 0) {
        try {
          const result = await fetchDev(wanted, devEtag)
          devEtag = result.etag ?? devEtag
          if (result.changed) {
            devProviders = result.providers
            devSubset = Object.fromEntries([...result.providers.entries()].map(([id, map]) => [id, [...map.values()]]))
          } else if (devSubset && wanted.every((id) => Array.isArray(devSubset[id]))) {
            // 304: reuse the subset persisted last cycle.
            for (const [devId, cores] of Object.entries(devSubset)) {
              if (Array.isArray(cores)) devProviders.set(devId, new Map(cores.map((c) => sanitizeCore(c)).filter(Boolean).map((c) => [c.id, c])))
            }
          } else {
            // 304 but nothing cached for at least one wanted provider:
            // refetch once without the etag instead of syncing blind.
            const retry = await fetchDev(wanted, undefined)
            devEtag = retry.etag ?? devEtag
            if (retry.changed) {
              devProviders = retry.providers
              devSubset = Object.fromEntries([...retry.providers.entries()].map(([id, map]) => [id, [...map.values()]]))
            }
          }
        } catch (err) { log(`models.dev fetch failed: ${err?.message ?? err}`) }
      }
      const previousIdentities = new Map()
      for (const [key, entry] of Object.entries(isPlainObject(cache.routes) ? cache.routes : {})) {
        if (Array.isArray(entry?.identities)) previousIdentities.set(key, entry.identities)
      }
      const ctx = { directory, devProviders, ns, registered: registeredRouteKeys(), previousIdentities, runtimeCatalog }
      const results = []
      for (const target of targets) {
        try { results.push(await syncRoute(target, ctx)) }
        catch (err) {
          if (!failStreak.has(target.routeKey)) log(`${target.routeKey}: sync failed: ${err?.message ?? err}`)
          failStreak.add(target.routeKey)
          results.push({ routeKey: target.routeKey, ok: false, reason: err?.message ?? String(err) })
        }
      }
      const allRenames = results.flatMap((r) => Array.isArray(r.renames) ? r.renames : [])
      let migrations = []
      let migrationFailed = false
      try { migrations = await migrateReferences(allRenames) }
      catch (err) { migrationFailed = true; log(`reference migration failed: ${err?.message ?? err}`) }
      const targetKeys = new Set(targets.map((t) => t.routeKey))
      const routesCache = Object.fromEntries(Object.entries(isPlainObject(cache.routes) ? cache.routes : {}).filter(([k]) => targetKeys.has(k)))
      for (const r of results) {
        if (!r.ok || r.skipped) continue
        const prior = routesCache[r.routeKey] ?? {}
        routesCache[r.routeKey] = {
          at: new Date().toISOString(), source: r.source, count: r.count, added: r.added, removed: r.removed, skippedNew: r.skippedNew,
          identities: !migrationFailed && Array.isArray(r.identities) && r.identities.length > 0 ? r.identities : prior.identities,
        }
      }
      saveCache({ version: 1, etag: devEtag, dev: devSubset, updatedAt: new Date().toISOString(), routes: routesCache, lastResults: results, migrations })
      log(`sync (${reason}) finished in ${Date.now() - started}ms: ${results.filter((r) => r.ok && !r.skipped).length}/${results.length} routes refreshed`)
      return { results }
    } finally { running = false }
  }

  return { syncAll }
}
