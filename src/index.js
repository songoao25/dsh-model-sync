// dsh-model-sync — keep llm-pi-ai route model lists fresh.
//
// The adapter serves whatever its route config declares, and hand-written
// `models` tables freeze at edit time. This plugin re-syncs those tables
// from each provider's live listing (or the models.dev catalog) at startup
// and on an interval, writing through configEditor so the next request
// already serves the fresh table. See docs/DESIGN.md.
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createSync } from './sync.js'

export const name = 'dsh-model-sync'

function log(message) {
  try { console.warn('[dsh-model-sync]', message) } catch { /* logging must never break sync */ }
}

function numberIn(value, fallback, min, max) {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function stringArray(value) {
  return Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v.length > 0) : []
}

export function sanitizeConfig(config) {
  const raw = config && typeof config === 'object' ? config : {}
  return {
    enabled: raw.enabled !== false,
    intervalHours: numberIn(raw.intervalHours, 6, 0, 168),
    timeoutMs: Math.round(numberIn(raw.timeoutMs, 15000, 1000, 120000)),
    retryMinutes: numberIn(raw.retryMinutes, 10, 0, 1440),
    routes: stringArray(raw.routes),
    skipRoutes: stringArray(raw.skipRoutes),
    customRows: raw.customRows !== false,
    modelsDev: raw.modelsDev !== false,
    userAgent: typeof raw.userAgent === 'string' && raw.userAgent.trim().length > 0
      ? raw.userAgent.trim().slice(0, 200)
      : 'dsh-model-sync/1.0 (+https://github.com/songoao25/dsh-model-sync)',
  }
}

/**
 * Manual refresh/status tool. Plain-object definition (no host tool
 * package import) so the bundle stays dependency-free; registration
 * is guarded in apply() — if the host rejects it, scheduled syncs
 * keep working unchanged.
 */
export function createModelSyncTool({ sync, cacheDir }) {
  const summarize = (results) => (Array.isArray(results) ? results : []).slice(0, 60).map((r) => ({
    route: r.routeKey, ok: r.ok === true, skipped: r.skipped === true,
    ...(r.source ? { source: r.source } : {}),
    ...(typeof r.count === 'number' ? { count: r.count } : {}),
    ...(Array.isArray(r.added) ? { added: r.added.length } : {}),
    ...(Array.isArray(r.removed) ? { removed: r.removed.length } : {}),
    ...(r.reason ? { reason: String(r.reason).slice(0, 200) } : {}),
  }))
  return {
    name: 'model_sync',
    description: 'Refresh llm-pi-ai provider model lists from upstream now (action=refresh), or read the last sync result (action=status). Refresh contacts each configured provider listing over the network and writes changes through the config editor; failures keep the previous models.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['action'],
      properties: { action: { type: 'string', enum: ['refresh', 'status'], description: 'refresh runs a sync now; status reads the cached last result without network access.' } },
    },
    timeoutMs: 180000,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        action: { type: 'string' }, refreshed: { type: 'boolean' }, updatedAt: { type: 'string' },
        routes: { type: 'array', items: { type: 'object', additionalProperties: true } },
      } },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args) {
      const action = args?.action === 'refresh' ? 'refresh' : 'status'
      if (action === 'refresh') {
        const res = await sync.syncAll('tool')
        return { action, refreshed: true, routes: summarize(res?.results) }
      }
      let updatedAt = ''
      let routes = []
      try {
        const cache = JSON.parse(readFileSync(join(cacheDir, 'cache.json'), 'utf8'))
        updatedAt = typeof cache?.updatedAt === 'string' ? cache.updatedAt : ''
        routes = summarize(cache?.lastResults)
      } catch { /* no sync yet */ }
      return { action, refreshed: false, ...(updatedAt ? { updatedAt } : {}), routes }
    },
  }
}

export default {
  inject: ['configEditor', 'llm', 'credentials', 'timer'],
  apply(ctx, config) {
    const cfg = sanitizeConfig(config)
    if (!cfg.enabled) { log('disabled by config'); return () => {} }
    const service = (name) => { try { return ctx.get(name) } catch { return undefined } }
    const editor = service('configEditor')
    if (!editor) { log('configEditor service unavailable; inactive'); return () => {} }
    const profileName = process.env.DSH_PROFILE || 'desktop'
    const cacheDir = join(process.env.DSH_HOME || join(homedir(), '.dsh'), profileName === 'desktop' ? 'dsh-model-sync' : `dsh-model-sync-${profileName.replace(/[^A-Za-z0-9_-]/g, '_')}`)
    const fileLog = (message) => {
      log(message)
      try {
        mkdirSync(cacheDir, { recursive: true, mode: 0o700 })
        const logPath = join(cacheDir, 'plugin.log')
        try { if (statSync(logPath).size > 1024 * 1024) renameSync(logPath, logPath + '.1') } catch { /* no log yet */ }
        appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`, { mode: 0o600 })
      } catch { /* mirror is best-effort */ }
    }
    let disposed = false
    const sync = createSync({
      config: cfg,
      editor,
      llm: service('llm'),
      credentials: service('credentials'),
      hmr: () => service('hmr'),
      shouldContinue: () => !disposed,
      cacheDir,
      log: fileLog,
    })
    let credentialTimer
    let retryTimer
    let retryCount = 0
    const clearRetry = () => { if (retryTimer) { clearTimeout(retryTimer); retryTimer = undefined } }
    const scheduleRetry = (res) => {
      if (!res || !Array.isArray(res.results)) return
      clearRetry()
      const failed = res.results.filter((r) => r.ok === false)
      if (failed.length === 0 || cfg.retryMinutes <= 0) { retryCount = 0; return }
      retryCount += 1
      const minutes = Math.min(cfg.retryMinutes * 2 ** Math.min(retryCount - 1, 3), 240)
      retryTimer = setTimeout(() => { retryTimer = undefined; if (!disposed) void run('retry') }, minutes * 60000)
      if (typeof retryTimer.unref === 'function') retryTimer.unref()
      fileLog(`retry in ${minutes}m for failed routes: ${failed.map((r) => r.routeKey).join(', ')}`)
    }
    const run = async (reason) => {
      try {
        const res = await sync.syncAll(reason)
        scheduleRetry(res)
        return res
      } catch (err) {
        fileLog(`sync (${reason}) failed: ${err?.message ?? err}`)
        scheduleRetry({ results: [{ ok: false, routeKey: 'sync' }] })
      }
    }
    // Startup sync is deferred and asynchronous: apply() sits on the host
    // boot path, and the previous tables keep serving until it lands.
    const kickoff = setTimeout(() => { if (!disposed) void run('startup') }, 2000)
    if (typeof kickoff.unref === 'function') kickoff.unref()
    ctx.effect(() => () => { disposed = true; clearTimeout(kickoff); clearRetry(); if (credentialTimer) clearTimeout(credentialTimer) }, 'dsh-model-sync: timers')
    if (cfg.intervalHours > 0) {
      ctx.interval(Math.round(cfg.intervalHours * 3600 * 1000), () => { if (!disposed) void run('timer') })
    }
    try {
      ctx.effect(() => ctx.on('credentials/reference-updated', () => {
        if (disposed) return
        if (credentialTimer) clearTimeout(credentialTimer)
        credentialTimer = setTimeout(() => { if (!disposed) void run('credentials') }, 5000)
        if (typeof credentialTimer.unref === 'function') credentialTimer.unref()
      }), 'dsh-model-sync: credential listener')
    } catch { /* event surface differs; interval sync still covers it */ }
    try {
      const toolsSvc = service('tools')
      if (toolsSvc && typeof toolsSvc.register === 'function') {
        const dispose = toolsSvc.register(createModelSyncTool({ sync, cacheDir }))
        ctx.effect(() => dispose, 'dsh-model-sync: tool')
      }
    } catch (err) { fileLog(`tool registration skipped: ${err?.message ?? err}`) }
    fileLog(`active (interval ${cfg.intervalHours}h, timeout ${cfg.timeoutMs}ms)`)
    return () => { disposed = true; clearTimeout(kickoff); clearRetry(); if (credentialTimer) clearTimeout(credentialTimer) }
  },
}
