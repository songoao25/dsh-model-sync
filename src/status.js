// Pure read-only summaries for the plugin configuration page.
// The page shows what the last sync did and which YAML parameters are active;
// parameters themselves are still edited in the profile YAML / Plugins row.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MAX_ROUTES = 60
const MAX_ERRORS = 8
const MAX_TEXT = 240

function text(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT) : ''
}
function count(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null
}

export function readCacheFile(cacheDir) {
  try {
    const parsed = JSON.parse(readFileSync(join(cacheDir, 'cache.json'), 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch { return null }
}

// Shape the last sync round into a bounded, JSON-safe summary. Never throws on
// missing or legacy cache shapes: an empty summary means nothing synced yet.
export function summarizeSyncStatus(cache, options = {}) {
  const rawResults = cache && Array.isArray(cache.lastResults) ? cache.lastResults : []
  const routes = []
  const errors = []
  let okRoutes = 0
  let skippedRoutes = 0
  let failedRoutes = 0
  for (const raw of rawResults) {
    if (!raw || typeof raw !== 'object') continue
    const routeKey = text(raw.routeKey) || 'unknown'
    const ok = raw.ok === true
    const skipped = raw.skipped === true
    const reason = ok ? null : (text(raw.reason) || 'refresh failed')
    if (ok) {
      if (skipped) skippedRoutes += 1
      else okRoutes += 1
    } else {
      failedRoutes += 1
      if (errors.length < MAX_ERRORS) errors.push({ routeKey, reason })
    }
    if (routes.length < MAX_ROUTES) {
      routes.push({
        routeKey,
        ok,
        skipped,
        changed: raw.changed === true,
        source: text(raw.source) || null,
        count: count(raw.count),
        added: Array.isArray(raw.added) ? raw.added.length : 0,
        removed: Array.isArray(raw.removed) ? raw.removed.length : 0,
        reason,
      })
    }
  }
  const updatedAt = typeof cache?.updatedAt === 'string' && cache.updatedAt.trim().length > 0 ? cache.updatedAt : null
  const lastError = text(options.lastError) || null
  const ok = lastError ? false : (rawResults.length === 0 ? null : failedRoutes === 0)
  return {
    updatedAt,
    ok,
    totalRoutes: rawResults.length,
    okRoutes,
    skippedRoutes,
    failedRoutes,
    routes,
    errors,
    lastError,
  }
}

// Read-only view of the sanitized row config. The settings page never edits or
// persists config; parameters stay in the profile YAML / Plugins row.
export function publicConfigSummary(config) {
  const cfg = config && typeof config === 'object' ? config : {}
  const routes = Array.isArray(cfg.routes) ? cfg.routes.filter((item) => typeof item === 'string').slice(0, 20) : []
  const skipRoutes = Array.isArray(cfg.skipRoutes) ? cfg.skipRoutes.filter((item) => typeof item === 'string').slice(0, 20) : []
  return {
    enabled: cfg.enabled !== false,
    intervalHours: count(cfg.intervalHours),
    timeoutMs: count(cfg.timeoutMs),
    retryMinutes: count(cfg.retryMinutes),
    routes,
    skipRoutes,
    customRows: cfg.customRows !== false,
    modelsDev: cfg.modelsDev !== false,
    source: 'profile-yaml',
    editable: false,
  }
}
