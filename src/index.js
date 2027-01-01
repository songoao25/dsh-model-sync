// @songoao25/dsh-model-sync — keep llm-pi-ai route model lists fresh.
//
// The adapter serves whatever its route config declares, and hand-written
// `models` tables freeze at edit time. This plugin re-syncs those tables
// from each provider's live listing (or the models.dev catalog) at startup
// and on an interval, writing through configEditor so the next request
// already serves the fresh table. See docs/DESIGN.md.
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createSync } from './sync.js'
import { publicConfigSummary, readCacheFile, summarizeSyncStatus } from './status.js'
import { createUpdateController } from './update.js'
import { isLoadedAsProfilePlugin, PACKAGE_DIR, PACKAGE_NAME, packageVersion, resolveDshHome } from './version.js'

export const name = PACKAGE_NAME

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
  // DSH 0.4 moved the timer service into the std namespace; ctx.interval()
  // requires injecting std:timer (injecting 'timer' no longer activates).
  inject: ['configEditor', 'llm', 'credentials', 'std:timer'],
  apply(ctx, config) {
    const cfg = sanitizeConfig(config)
    if (!cfg.enabled) { log('disabled by config'); return () => {} }
    const service = (name) => { try { return ctx.get(name) } catch { return undefined } }
    const editor = service('configEditor')
    if (!editor) { log('configEditor service unavailable; inactive'); return () => {} }
    const profileName = process.env.DSH_PROFILE || 'desktop'
    const cacheDir = join(resolveDshHome(), profileName === 'desktop' ? 'dsh-model-sync' : `dsh-model-sync-${profileName.replace(/[^A-Za-z0-9_-]/g, '_')}`)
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
    let lastSyncError = null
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
        lastSyncError = null
        scheduleRetry(res)
        return res
      } catch (err) {
        const message = err?.message ?? String(err)
        fileLog(`sync (${reason}) failed: ${message}`)
        lastSyncError = message
        scheduleRetry({ results: [{ ok: false, routeKey: 'sync' }] })
        return { error: message, results: [{ ok: false, routeKey: 'sync', reason: message }] }
      }
    }
    // Update controller: host-managed registry installs use the official bridge
    // (updateBundle); host-unmanaged installs fall back to the self-updater and
    // its install-owner gate. The client configuration page talks to this host
    // through the authenticated webServer route below.
    const UPDATE_ENABLED = process.env.DSH_MODEL_SYNC_SELF_UPDATE !== 'off' && isLoadedAsProfilePlugin(PACKAGE_DIR)
    const updateController = createUpdateController({
      ctx,
      packageDir: PACKAGE_DIR,
      dataDir: cacheDir,
      packageName: PACKAGE_NAME,
      runningVersion: packageVersion(),
      enabled: UPDATE_ENABLED,
      log: (message) => fileLog(`update: ${message}`),
    })
    const refreshOutcome = (res) => {
      if (!res) return { ok: false, skipped: null, error: 'no sync result' }
      if (res.error) return { ok: false, skipped: null, error: String(res.error) }
      if (res.skipped) return { ok: false, skipped: String(res.skipped), error: null }
      const results = Array.isArray(res.results) ? res.results : []
      const failed = results.filter((r) => r && r.ok === false)
      return { ok: failed.length === 0, skipped: null, error: failed.length > 0 ? `${failed.length} route(s) failed` : null, total: results.length, failed: failed.length }
    }
    const hostState = async (updateOverride) => {
      let update = updateOverride
      if (!update) {
        try { update = await updateController.getUpdateState() } catch (error) {
          update = { disabled: !UPDATE_ENABLED, error: error?.message ?? String(error) }
        }
      }
      return {
        package: { name: PACKAGE_NAME, version: packageVersion() },
        config: publicConfigSummary(cfg),
        sync: summarizeSyncStatus(readCacheFile(cacheDir), { lastError: lastSyncError }),
        update,
      }
    }
    const ROUTE_PREFIX = '/_dsh/dsh-model-sync'
    const ROUTES = {
      getState: async () => hostState(),
      refreshSync: async () => {
        const res = await run('refresh')
        return Object.assign({}, await hostState(), { refresh: refreshOutcome(res) })
      },
      checkUpdate: async () => hostState(await updateController.checkUpdate()),
      installUpdate: async (args) => hostState(await updateController.installUpdate(args)),
      setUpdateSource: async (args) => hostState(await updateController.setUpdateSource(args && args.source)),
      setUpdateAuto: async (args) => hostState(await updateController.setUpdateAuto(!(args && args.enabled === false))),
    }
    const POST_ONLY = new Set(['refreshSync', 'checkUpdate', 'installUpdate', 'setUpdateSource', 'setUpdateAuto'])
    const readBody = (req, maxBytes) => new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > maxBytes) { const error = new Error('body too large'); error.status = 413; reject(error); req.destroy(); return }
        chunks.push(chunk)
      })
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      req.on('error', reject)
    })
    const respond = (res, status, payload) => {
      const body = JSON.stringify(payload)
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' })
      res.end(body)
    }
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        try {
          webCtx.effect(() => {
            const dispose = webCtx.webServer.register({
              kind: 'prefix',
              path: ROUTE_PREFIX,
              // DSH 0.4 WebServer admits a route before dispatch: the default
              // `required` policy only lets an authenticated Peer through
              // (request-trust checks plus credential verification). The old
              // connection.requestRejection() helper no longer exists.
              auth: 'required',
              handler: async (req, res) => {
                let method = ''
                try {
                  const url = new URL(req.url || '/', 'http://localhost')
                  const path = url.pathname
                  if (!path.startsWith(ROUTE_PREFIX + '/')) { respond(res, 404, { error: 'not found' }); return }
                  method = decodeURIComponent(path.slice(ROUTE_PREFIX.length + 1))
                  const fn = Object.hasOwn(ROUTES, method) ? ROUTES[method] : null
                  if (typeof fn !== 'function') { respond(res, 404, { error: 'unknown method: ' + method }); return }
                  if (POST_ONLY.has(method) && req.method !== 'POST') { respond(res, 405, { error: 'mutating methods require POST' }); return }
                  let args = {}
                  if (req.method === 'POST' || req.method === 'PUT') {
                    const raw = await readBody(req, 64 * 1024)
                    if (raw.length > 0) {
                      try { args = JSON.parse(raw) } catch { respond(res, 400, { error: 'invalid JSON body' }); return }
                      if (!args || typeof args !== 'object' || Array.isArray(args)) { respond(res, 400, { error: 'invalid JSON body' }); return }
                    }
                  }
                  const result = await fn(args)
                  respond(res, 200, result)
                } catch (error) {
                  const status = (error && error.status) || 500
                  if (status === 500) fileLog(`RPC ${method || 'unknown'} failed: ${String((error && error.stack) || error)}`)
                  if (res.headersSent) { res.destroy(error); return }
                  respond(res, status, { error: status === 500 ? 'internal error' : String((error && error.message) || error) })
                }
              },
            })
            return () => { dispose() }
          }, 'dsh-model-sync: web routes')
        } catch (err) { fileLog(`web routes registration skipped: ${err?.message ?? err}`) }
      })
    }
    // The update scheduler owns its own timers and cleans up with the plugin.
    const startUpdates = () => {
      if (!UPDATE_ENABLED) return () => {}
      updateController.start()
      return () => updateController.stop()
    }
    try {
      if (typeof ctx.effect === 'function') ctx.effect(startUpdates, 'dsh-model-sync: update scheduler')
      else startUpdates()
    } catch (err) { fileLog(`update scheduler start skipped: ${err?.message ?? err}`) }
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
    return () => { disposed = true; updateController.stop(); clearTimeout(kickoff); clearRetry(); if (credentialTimer) clearTimeout(credentialTimer) }
  },
}
