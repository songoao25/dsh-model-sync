// dsh-model-sync — keep llm-pi-ai route model lists fresh.
//
// The adapter serves whatever its route config declares, and hand-written
// `models` tables freeze at edit time. This plugin re-syncs those tables
// from each provider's live listing (or the models.dev catalog) at startup
// and on an interval, writing through configEditor so the next request
// already serves the fresh table. See docs/DESIGN.md.
import { appendFileSync, mkdirSync } from 'node:fs'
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
    routes: stringArray(raw.routes),
    skipRoutes: stringArray(raw.skipRoutes),
    customRows: raw.customRows !== false,
    modelsDev: raw.modelsDev !== false,
    userAgent: typeof raw.userAgent === 'string' && raw.userAgent.trim().length > 0
      ? raw.userAgent.trim().slice(0, 200)
      : 'dsh-model-sync/1.0 (+https://github.com/songoao25/dsh-model-sync)',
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
    const cacheDir = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'dsh-model-sync')
    const fileLog = (message) => {
      log(message)
      try { mkdirSync(cacheDir, { recursive: true, mode: 0o700 }); appendFileSync(join(cacheDir, 'plugin.log'), `${new Date().toISOString()} ${message}\n`, { mode: 0o600 }) } catch { /* mirror is best-effort */ }
    }
    const sync = createSync({
      config: cfg,
      editor,
      llm: service('llm'),
      credentials: service('credentials'),
      hmr: service('hmr'),
      cacheDir,
      log: fileLog,
    })
    let disposed = false
    let credentialTimer
    let lastOkAt = 0
    const run = (reason) => sync.syncAll(reason)
      .then((res) => { if (res?.results?.some((r) => r.ok)) lastOkAt = Date.now(); return res })
      .catch((err) => fileLog(`sync (${reason}) failed: ${err?.message ?? err}`))
    // Startup sync is deferred and asynchronous: apply() sits on the host
    // boot path, and the previous tables keep serving until it lands.
    const kickoff = setTimeout(() => { if (!disposed) void run('startup') }, 2000)
    if (typeof kickoff.unref === 'function') kickoff.unref()
    ctx.effect(() => () => { disposed = true; clearTimeout(kickoff); if (credentialTimer) clearTimeout(credentialTimer) }, 'dsh-model-sync: timers')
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
    // Timers registered while this plugin was applied inside an HMR
    // transaction inherit that transaction's AsyncLocalStorage context,
    // so configEditor writes from them reject as nested. A turn-end
    // event fires from the agent runtime in a clean context; use the
    // first one after a skipped/failed sync to retry there.
    try {
      ctx.effect(() => ctx.on('turn/end', () => {
        if (disposed) return
        if (Date.now() - lastOkAt > 10 * 60 * 1000) void run('turn-end')
      }), 'dsh-model-sync: turn-end retry')
    } catch { /* no event surface; interval sync still covers it */ }
    fileLog(`active (interval ${cfg.intervalHours}h, timeout ${cfg.timeoutMs}ms)`)
    return () => { disposed = true; clearTimeout(kickoff); if (credentialTimer) clearTimeout(credentialTimer) }
  },
}
