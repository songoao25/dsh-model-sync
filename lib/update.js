// Update controller for dsh-model-sync.
//
// Policy (see docs/UPDATE-KIT.md):
//   * Host-managed registry installs (DSH 0.2.2-rc.1+ / pluginManager) update
//     through the official bridge (listVersions + updateBundle), scheduled by
//     this plugin. DSH owns profile/lockfile writes, compatibility checks and
//     restoration.
//   * Installs the host cannot manage fall back to the vendored self-updater,
//     which still refuses pinned profile specs (install-owner gate).
//   * The user can switch to official-only manual mode when the host manages
//     the install; the scheduler then does nothing until the user asks for a
//     check/install or uses the DSH Plugins page.
import { randomUUID } from 'node:crypto'
import {
  autoUpdateThroughDshHost, classifyRestart, compareVersions, createSelfUpdater,
  describeInstallOwner, resolveDshUpdateRoute, SELF_UPDATE_DEFAULT_RETRY_MS,
  selfUpdateDelayMs, selfUpdateIntervalMs,
} from './update-kit.js'
import { PACKAGE_DIR, PACKAGE_NAME, packageVersion, UPDATE_REGISTRY_ORIGIN } from './version.js'

export const UPDATE_DELAY_ENV = 'DSH_MODEL_SYNC_UPDATE_DELAY_MS'
export const UPDATE_INTERVAL_ENV = 'DSH_MODEL_SYNC_UPDATE_INTERVAL_MS'
export const UPDATE_OFF_ENV = 'DSH_MODEL_SYNC_SELF_UPDATE'

const SOURCE_SELF = 'self'
const SOURCE_OFFICIAL = 'official'
const DEFAULT_ROUTE_TIMEOUT_MS = 3000
// These reasons mean the host inventory could not be read yet (service still
// starting or pluginManager call failed). Do not self-write on a guess: retry.
const DEFER_TRANSIENT_REASONS = new Set([
  'host-inventory-failed',
  'bundle-not-listed',
  'host-probe-timeout',
  'host-probe-failed',
])

function text(value, max = 240) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

function errorText(error) {
  return text(error && error.message ? error.message : String(error || '')) || 'unknown error'
}

export function updateStartDelayMs(env, random) {
  return selfUpdateDelayMs(env, random, { envVar: UPDATE_DELAY_ENV })
}

export function updateIntervalMs(env, random) {
  return selfUpdateIntervalMs(env, random, { envVar: UPDATE_INTERVAL_ENV })
}

function withTimeout(promise, ms, fallback) {
  let timer
  return Promise.race([
    Promise.resolve(promise).finally(() => { if (timer) clearTimeout(timer) }),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms)
      if (timer && typeof timer.unref === 'function') timer.unref()
    }),
  ])
}

function normalizeRoute(route) {
  if (!route || typeof route !== 'object') return { backend: 'self', reason: 'host-probe-failed' }
  const backend = route.backend === 'host' || route.backend === 'self' || route.backend === 'none' ? route.backend : 'self'
  return {
    backend,
    strategy: typeof route.strategy === 'string' ? route.strategy : null,
    installed: typeof route.installed === 'string' ? route.installed : undefined,
    source: typeof route.source === 'string' ? route.source : undefined,
    reason: typeof route.reason === 'string' ? route.reason : null,
  }
}

function summarizeInstallOwner(owner) {
  const value = owner && typeof owner === 'object' ? owner : {}
  return {
    owner: typeof value.owner === 'string' ? value.owner : 'unknown',
    reason: typeof value.reason === 'string' ? value.reason : null,
    spec: typeof value.spec === 'string' ? value.spec : null,
    selfUpdateAllowed: value.selfUpdateAllowed !== false,
  }
}

export function createUpdateController(options) {
  const config = options || {}
  const ctx = config.ctx || null
  const packageDir = config.packageDir || PACKAGE_DIR
  const dataDir = config.dataDir
  if (!dataDir) throw new Error('createUpdateController needs dataDir')
  const packageName = config.packageName || PACKAGE_NAME
  const enabled = config.enabled !== false
  const env = config.env || process.env
  const now = typeof config.now === 'function' ? config.now : () => Date.now()
  const log = typeof config.log === 'function' ? config.log : () => {}
  const timers = config.timers || {}
  const setTimer = typeof timers.setTimeout === 'function' ? timers.setTimeout : setTimeout
  const clearTimer = typeof timers.clearTimeout === 'function' ? timers.clearTimeout : clearTimeout
  const resolveRoute = typeof config.resolveRoute === 'function'
    ? config.resolveRoute
    : (context, name) => resolveDshUpdateRoute(context, name)
  const routeTimeoutMs = Number.isFinite(config.routeTimeoutMs) ? Math.max(1, config.routeTimeoutMs) : DEFAULT_ROUTE_TIMEOUT_MS
  const routeCacheTtlMs = Number.isFinite(config.routeCacheTtlMs) ? Math.max(0, config.routeCacheTtlMs) : 5000
  const retryMs = Number.isFinite(config.retryMs) ? Math.max(0, config.retryMs) : SELF_UPDATE_DEFAULT_RETRY_MS
  const startDelayMs = Number.isFinite(config.startDelayMs) ? Math.max(0, config.startDelayMs) : updateStartDelayMs(env)
  const intervalMs = Number.isFinite(config.intervalMs) ? Math.max(0, config.intervalMs) : updateIntervalMs(env)
  const runningVersion = typeof config.runningVersion === 'string' && config.runningVersion.length > 0
    ? config.runningVersion
    : packageVersion(packageDir)

  let disposed = false
  let started = false
  let timer = null
  let autoRun = null
  let checking = null
  let installing = false
  let hostStatus = null
  let lastKnownLatest = null
  let selfUpdater = null
  let routeValue = null
  let routeValueAt = 0
  let routePromise = null

  function storedSource() {
    if (!selfUpdater) return SOURCE_SELF
    try { return selfUpdater.getState().updateSource === SOURCE_OFFICIAL ? SOURCE_OFFICIAL : SOURCE_SELF } catch { return SOURCE_SELF }
  }
  function autoUpdateEnabled() {
    if (!selfUpdater) return true
    try { return selfUpdater.getState().autoUpdate !== false } catch { return true }
  }
  function safeSelfState() {
    if (selfUpdater) {
      try { return selfUpdater.getState() } catch { /* fall through */ }
    }
    return {
      disabled: true, autoUpdate: false, pendingVersion: null, holdVersion: null, updatedAt: null,
      lastError: null, lastCheckAt: null, updated: false, lastErrorKind: null, installOwner: null,
    }
  }

  if (enabled) {
    const selfOptions = {
      packageDir, dataDir, packageName, runningVersion, registry: config.registry || UPDATE_REGISTRY_ORIGIN,
      now, log,
      // Re-checked by update-kit after the download and before any write, so a
      // user switching to official mode during a slow download stops the write.
      autoInstallAllowed: () => !disposed && storedSource() !== SOURCE_OFFICIAL,
    }
    if (typeof config.fetch === 'function') selfOptions.fetch = config.fetch
    selfUpdater = createSelfUpdater(selfOptions)
    selfUpdater.loadState()
  }

  async function getRoute() {
    const wall = Date.now()
    if (routeValue && routeCacheTtlMs > 0 && wall - routeValueAt < routeCacheTtlMs) return routeValue
    if (routePromise) return routePromise
    const pending = withTimeout(
      Promise.resolve().then(() => resolveRoute(ctx, packageName)),
      routeTimeoutMs,
      { backend: 'self', reason: 'host-probe-timeout' },
    ).then((route) => {
      const normalized = normalizeRoute(route)
      const transient = normalized.backend === 'self' && (
        normalized.reason === 'host-update-api-unavailable'
        || normalized.reason === 'host-inventory-failed'
        || normalized.reason === 'bundle-not-listed'
        || normalized.reason === 'host-probe-timeout'
        || normalized.reason === 'host-probe-failed'
      )
      if (routeCacheTtlMs > 0 && !transient) { routeValue = normalized; routeValueAt = Date.now() }
      return normalized
    }).catch(() => ({ backend: 'self', reason: 'host-probe-failed' }))
      .finally(() => { routePromise = null })
    routePromise = pending
    return pending
  }

  function recordHostOutcome(outcome, mode) {
    const out = outcome && typeof outcome === 'object' ? outcome : {}
    const result = out.result && typeof out.result === 'object' ? out.result : null
    const listed = out.listed && typeof out.listed === 'object' ? out.listed : null
    let error = null
    let errorKind = null
    if (out.handled !== true) {
      error = text(out.reason || 'host update unavailable')
      errorKind = 'check-failed'
    } else if (listed && listed.status !== 'listed') {
      error = text([listed.problem, listed.reason].filter(Boolean).join(': ') || 'host version listing failed')
      errorKind = 'check-failed'
    } else if (result && result.ok !== true) {
      error = text(result.error || result.application || 'host update failed')
      errorKind = 'unknown'
    }
    const latest = typeof out.latest === 'string' ? out.latest : (listed && typeof listed.latest === 'string' ? listed.latest : null)
    hostStatus = {
      checkedAt: now(),
      mode: mode || 'auto',
      latest,
      available: out.available === true,
      installed: out.installed === true,
      application: result && typeof result.application === 'string' ? result.application : null,
      ok: error ? false : (result ? result.ok === true : null),
      error,
      errorKind,
      reason: typeof out.reason === 'string' ? out.reason : null,
    }
    if (latest) lastKnownLatest = latest
    else if (listed && listed.status === 'listed') lastKnownLatest = packageVersion(packageDir)
    return hostStatus
  }

  async function runHostCycle(route, autoInstall, mode) {
    const outcome = await autoUpdateThroughDshHost(ctx, packageName, {
      route,
      // Disk version, not in-memory version: after a host update wrote a new
      // version and asked for a restart, the next tick must not reinstall it.
      runningVersion: packageVersion(packageDir),
      autoInstall,
      requestId: randomUUID(),
    })
    const status = recordHostOutcome(outcome, mode)
    return { outcome, status }
  }

  function actionForHost(outcome, mode) {
    const out = outcome && typeof outcome === 'object' ? outcome : {}
    const listed = out.listed && typeof out.listed === 'object' ? out.listed : null
    const result = out.result && typeof out.result === 'object' ? out.result : null
    if (out.handled !== true) return { kind: 'skipped', reason: text(out.reason) || 'host-update-unavailable' }
    if (listed && listed.status !== 'listed') {
      return { kind: 'failed', reason: text([listed.problem, listed.reason].filter(Boolean).join(': ')) || 'host-version-listing-failed' }
    }
    if (result && result.ok !== true) {
      return { kind: 'failed', reason: text(result.error || result.application || 'host-update-failed') }
    }
    if (mode === 'install') {
      if (out.installed === true) {
        return {
          kind: 'installed',
          version: typeof out.latest === 'string' ? out.latest : null,
          application: result ? result.application || null : null,
          restartRequired: !!(result && (result.restartRequired === true || result.application === 'restart-required')),
        }
      }
      return { kind: 'skipped', reason: text(out.reason) || 'not-installed' }
    }
    if (out.reason === 'git-version-listing-unsupported') return { kind: 'skipped', reason: out.reason }
    return { kind: 'checked', available: out.available === true, latest: typeof out.latest === 'string' ? out.latest : null }
  }

  function withAction(payload, action) {
    return Object.assign({}, payload, { action })
  }

  async function runAutoCycle() {
    if (disposed || !enabled) return { backend: 'none', skipped: true, failed: false, disabled: !enabled }
    if (autoRun) return autoRun
    const run = (async () => {
      try {
        const route = await getRoute()
        const managed = route.backend === 'host'
        const stored = storedSource()
        if (stored === SOURCE_OFFICIAL && managed) {
          return { backend: 'official', skipped: true, failed: false }
        }
        if (managed) {
          const autoInstall = autoUpdateEnabled()
          const { outcome, status } = await runHostCycle(route, autoInstall, 'auto')
          if (route.strategy !== 'registry') {
            return { backend: 'host', skipped: true, failed: false, reason: status.reason || 'git-version-listing-unsupported', outcome }
          }
          let failed = false
          if (outcome.handled !== true) failed = true
          else if (outcome.listed && outcome.listed.status !== 'listed') failed = true
          else if (outcome.result && outcome.result.ok !== true) failed = true
          else if (autoInstall && outcome.installed !== true && (outcome.available === true || (outcome.listed && outcome.listed.status === 'listed'))) failed = true
          return { backend: 'host', installed: outcome.installed === true, failed, outcome, status }
        }
        if (route.backend === 'self' && DEFER_TRANSIENT_REASONS.has(route.reason)) {
          return { backend: 'self', skipped: true, failed: true, reason: route.reason || 'host-probe-transient' }
        }
        if (route.backend === 'self') {
          if (!selfUpdater) return { backend: 'self', skipped: true, failed: false, disabled: true }
          const state = await selfUpdater.run()
          if (state && typeof state.latest === 'string') lastKnownLatest = state.latest
          let failed = false
          if (!state || state.latest === null) failed = true
          else if (state.skipped === 'busy') failed = true
          return { backend: 'self', skipped: state ? state.skipped || null : null, failed, state }
        }
        return { backend: route.backend || 'none', skipped: true, failed: false, reason: route.reason || null }
      } catch (error) {
        log('update cycle failed: ' + errorText(error))
        return { backend: 'none', failed: true, error: errorText(error) }
      }
    })()
    autoRun = run.finally(() => { autoRun = null })
    return autoRun
  }

  async function settleAuto() {
    if (!autoRun) return
    try { await autoRun } catch { /* the auto pass already logged its failure */ }
  }

  async function checkUpdate() {
    if (!enabled) return withAction(await getUpdateState(), { kind: 'skipped', reason: 'disabled' })
    if (checking) return checking
    const run = (async () => {
      try {
        await settleAuto()
        const route = await getRoute()
        if (route.backend === 'host') {
          const { outcome } = await runHostCycle(route, false, 'check')
          return withAction(await getUpdateState(), actionForHost(outcome, 'check'))
        }
        if (route.backend === 'self' && DEFER_TRANSIENT_REASONS.has(route.reason)) {
          return withAction(await getUpdateState(), { kind: 'failed', reason: route.reason || 'host-probe-transient' })
        }
        if (route.backend === 'self' && selfUpdater) {
          const state = await selfUpdater.run({ mode: 'check', manual: true })
          if (state && typeof state.latest === 'string') lastKnownLatest = state.latest
          const payload = await getUpdateState()
          if (!state || state.latest === null) return withAction(payload, { kind: 'failed', reason: 'check-failed' })
          return withAction(payload, { kind: 'checked', available: payload.available, latest: payload.latest })
        }
        return withAction(await getUpdateState(), { kind: 'skipped', reason: route.reason || 'no-update-source' })
      } catch (error) {
        log('update check failed: ' + errorText(error))
        return withAction(await getUpdateState(), { kind: 'failed', reason: errorText(error) || 'check-failed' })
      }
    })()
    checking = run.finally(() => { checking = null })
    return checking
  }

  async function installUpdate(args) {
    const force = !!(args && args.force === true)
    if (!enabled) return withAction(await getUpdateState(), { kind: 'skipped', reason: 'disabled' })
    if (installing) return withAction(await getUpdateState(), { kind: 'skipped', reason: 'busy' })
    installing = true
    try {
      await settleAuto()
      const route = await getRoute()
      if (route.backend === 'host') {
        if (route.strategy !== 'registry') {
          return withAction(await getUpdateState(), { kind: 'skipped', reason: 'git-version-listing-unsupported' })
        }
        const { outcome } = await runHostCycle(route, true, 'install')
        return withAction(await getUpdateState(), actionForHost(outcome, 'install'))
      }
      if (route.backend === 'self' && DEFER_TRANSIENT_REASONS.has(route.reason)) {
        return withAction(await getUpdateState(), { kind: 'skipped', reason: route.reason || 'host-probe-transient' })
      }
      if (route.backend === 'self' && selfUpdater) {
        const state = await selfUpdater.run({ mode: 'install', manual: true, force })
        if (state && typeof state.latest === 'string') lastKnownLatest = state.latest
        const payload = await getUpdateState()
        let action
        if (state && state.skipped) action = { kind: 'skipped', reason: state.skipped }
        else if (state && state.lastError) action = { kind: 'failed', reason: state.lastErrorKind || state.lastError }
        else if (state && state.pendingVersion) action = { kind: 'installed', version: state.pendingVersion, restartRequired: payload.pendingRestart }
        else action = { kind: 'noop' }
        return withAction(payload, action)
      }
      return withAction(await getUpdateState(), { kind: 'skipped', reason: route.reason || 'no-update-source' })
    } catch (error) {
      log('update install failed: ' + errorText(error))
      return withAction(await getUpdateState(), { kind: 'failed', reason: errorText(error) || 'install-failed' })
    } finally { installing = false }
  }

  async function setUpdateSource(source) {
    const requested = source === SOURCE_OFFICIAL ? SOURCE_OFFICIAL : SOURCE_SELF
    if (!enabled || !selfUpdater) return withAction(await getUpdateState(), { kind: 'skipped', reason: 'disabled' })
    let allowed = true
    let rejected = null
    if (requested === SOURCE_OFFICIAL) {
      const route = await getRoute()
      allowed = route.backend === 'host'
      if (!allowed) rejected = route.reason || 'official-unavailable'
    }
    const next = allowed ? requested : SOURCE_SELF
    selfUpdater.setUpdateSource(next)
    if (next === SOURCE_SELF) rescheduleSoon()
    return withAction(await getUpdateState(), {
      kind: allowed ? 'source-set' : 'source-rejected', source: next, requested, reason: rejected,
    })
  }

  async function setUpdateAuto(flag) {
    if (!enabled || !selfUpdater) return withAction(await getUpdateState(), { kind: 'skipped', reason: 'disabled' })
    const value = flag !== false
    selfUpdater.setAutoUpdate(value)
    return withAction(await getUpdateState(), { kind: 'auto-set', enabled: value })
  }

  async function getUpdateState() {
    // A disabled controller must stay side-effect free: do not probe the host
    // plugin inventory just to render "disabled" on the settings page.
    const route = enabled ? await getRoute() : { backend: 'none', reason: 'disabled' }
    const managedByHost = enabled && route.backend === 'host'
    const stored = storedSource()
    const effectiveSource = stored === SOURCE_OFFICIAL && managedByHost ? SOURCE_OFFICIAL : SOURCE_SELF
    const self = safeSelfState()
    const diskVersion = packageVersion(packageDir)
    const delta = compareVersions(diskVersion, runningVersion)
    const holdVersion = self.holdVersion || null
    const restartKind = classifyRestart({ diskVersion, runningVersion, holdVersion })
    const owner = self.installOwner
      ? summarizeInstallOwner(self.installOwner)
      : summarizeInstallOwner(describeInstallOwner(packageDir, packageName))
    let effectiveEngine = 'none'
    if (!enabled) effectiveEngine = 'disabled'
    else if (effectiveSource === SOURCE_OFFICIAL) effectiveEngine = 'official-manual'
    else if (managedByHost) effectiveEngine = route.strategy === 'registry' ? 'host-auto' : 'host-git'
    else if (route.backend === 'self') effectiveEngine = 'self-auto'
    const latest = lastKnownLatest
    const available = !!(latest && compareVersions(latest, diskVersion) > 0)
    const stamps = [self.lastCheckAt, hostStatus && hostStatus.checkedAt].filter((value) => typeof value === 'number' && Number.isFinite(value) && value > 0)
    const lastCheckAt = stamps.length > 0 ? Math.max(...stamps) : null
    return {
      disabled: !enabled,
      packageName,
      runningVersion,
      diskVersion,
      updateSource: effectiveSource,
      updateSourceRequested: stored,
      officialAvailable: managedByHost,
      managedByHost,
      routeBackend: route.backend,
      routeReason: route.reason || null,
      strategy: route.strategy || null,
      effectiveEngine,
      autoUpdate: self.autoUpdate !== false,
      pendingVersion: self.pendingVersion || null,
      holdVersion,
      updated: self.updated === true,
      latest: latest || null,
      available,
      pendingRestart: delta !== 0,
      restartKind,
      lastCheckAt,
      lastError: self.lastError || (hostStatus && hostStatus.error) || null,
      lastErrorKind: self.lastErrorKind || (hostStatus && hostStatus.errorKind) || null,
      installOwner: owner,
      hostUpdate: hostStatus ? Object.assign({}, hostStatus) : null,
    }
  }

  async function tick() {
    if (disposed) return
    let failed = false
    try {
      const outcome = await runAutoCycle()
      failed = !!(outcome && outcome.failed === true)
    } catch (error) {
      failed = true
      log('scheduled update failed: ' + errorText(error))
    }
    if (disposed) return
    if (intervalMs <= 0) return
    arm(failed ? Math.min(retryMs, intervalMs) : intervalMs)
  }

  function arm(delay) {
    if (disposed || !started) return
    if (timer) { clearTimer(timer); timer = null }
    timer = setTimer(() => {
      timer = null
      if (!disposed) void tick()
    }, Math.max(0, delay))
    if (timer && typeof timer.unref === 'function') timer.unref()
  }

  function rescheduleSoon() {
    if (disposed || !started) return
    if (timer) { clearTimer(timer); timer = null }
    arm(Math.min(1500, intervalMs > 0 ? intervalMs : 1500))
  }

  function start() {
    if (started || !enabled) return
    started = true
    disposed = false
    if (intervalMs > 0 || startDelayMs >= 0) arm(startDelayMs)
  }

  function stop() {
    disposed = true
    started = false
    if (timer) { clearTimer(timer); timer = null }
  }

  return {
    start,
    stop,
    runAutoCycle,
    getUpdateState,
    checkUpdate,
    installUpdate,
    setUpdateSource,
    setUpdateAuto,
  }
}
