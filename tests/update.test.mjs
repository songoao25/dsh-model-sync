import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createUpdateController, updateIntervalMs, updateStartDelayMs } from '../src/update.js'
import { isLoadedAsProfilePlugin, PACKAGE_NAME } from '../src/version.js'

const REGISTRY = 'https://registry.npmjs.org'
const NOW = 1760000000000

function makeFixture(options = {}) {
  const base = mkdtempSync(join(tmpdir(), 'dms-update-'))
  const profileDir = join(base, 'profiles', 'desktop')
  const packageDir = join(profileDir, 'node_modules', ...PACKAGE_NAME.split('/'))
  const dataDir = join(base, 'data')
  mkdirSync(join(packageDir, 'lib'), { recursive: true })
  mkdirSync(dataDir, { recursive: true })
  const version = options.version || '1.0.0'
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: PACKAGE_NAME, version, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  writeFileSync(join(packageDir, 'cordis.patch.yml'), '- id: model-sync\n')
  writeFileSync(join(packageDir, 'lib', 'index.js'), '// old\n')
  if (options.spec !== undefined) {
    writeFileSync(join(profileDir, 'package.json'), JSON.stringify({ name: 'dsh-profile-desktop', private: true, dependencies: { [PACKAGE_NAME]: options.spec } }))
  }
  return { base, profileDir, packageDir, dataDir, cleanup() { rmSync(base, { recursive: true, force: true }) } }
}

function makeHost(options = {}) {
  const calls = []
  const manager = {
    async listBundles(query) {
      calls.push(['listBundles', query])
      if (options.unlisted) return []
      return [{ name: PACKAGE_NAME, version: options.installed || '1.0.0', update: options.strategy || 'registry', source: options.source || (PACKAGE_NAME + '@1.0.0') }]
    },
    async listVersions(name, query) {
      calls.push(['listVersions', name, query])
      if (options.listProblem) return { status: 'refused', problem: options.listProblem, reason: 'simulated listing failure', versions: [] }
      const rows = (options.versions || [{ version: '1.1.0', bundle: true, prerelease: false }]).map((row) => typeof row === 'string' ? { version: row, bundle: true, prerelease: false } : row)
      return { status: 'listed', installed: options.installed || '1.0.0', registry: REGISTRY, versions: rows, attempts: [], omitted: 0 }
    },
    async updateBundle(name, version, payload) {
      calls.push(['updateBundle', name, version, payload])
      if (options.updateError) throw new Error(options.updateError)
      return { from: options.installed || '1.0.0', to: version, step: 'install', result: { changed: true, application: options.application || 'applied', stage: 'install', target: name } }
    },
  }
  const ctx = { get(name) { return name === 'pluginManager' ? manager : undefined } }
  return { ctx, calls }
}

function makeSelfFetch(options = {}) {
  const calls = []
  const latest = options.latest || '1.2.0'
  const integrity = options.integrity || ('sha512-' + 'A'.repeat(86) + '==')
  const tarball = options.tarball || Buffer.from('not a gzip payload')
  const fetchImpl = async (url) => {
    calls.push(String(url))
    if (String(url).endsWith('/latest')) {
      return { ok: true, status: 200, json: async () => ({ version: latest, dist: { integrity, tarball: 'https://registry.npmjs.org/@songoao25%2fdsh-model-sync/-/dsh-model-sync-' + latest + '.tgz' } }) }
    }
    return { ok: true, status: 200, arrayBuffer: async () => tarball }
  }
  return { calls, fetch: fetchImpl }
}

function makeController(fx, options = {}) {
  return createUpdateController({
    ctx: options.ctx,
    packageDir: fx.packageDir,
    dataDir: fx.dataDir,
    packageName: PACKAGE_NAME,
    runningVersion: options.runningVersion || '1.0.0',
    enabled: options.enabled !== false,
    fetch: options.fetch,
    resolveRoute: options.resolveRoute,
    routeCacheTtlMs: 0,
    now: () => NOW,
    startDelayMs: options.startDelayMs,
    intervalMs: options.intervalMs,
    retryMs: options.retryMs,
    timers: options.timers,
    log: options.log,
  })
}

function callsOf(calls, type) { return calls.filter((call) => call[0] === type) }
function flush() { return new Promise((resolve) => setImmediate(resolve)).then(() => new Promise((resolve) => setImmediate(resolve))) }

describe('update routing and install-owner gate', () => {
  it('host-managed registry auto cycle uses official listVersions + updateBundle and never the self fetch', async () => {
    const fx = makeFixture({ spec: '^1.0.0' })
    const host = makeHost({ versions: ['1.1.0'] })
    const self = makeSelfFetch()
    try {
      const controller = makeController(fx, { ctx: host.ctx, fetch: self.fetch })
      const outcome = await controller.runAutoCycle()
      assert.equal(outcome.backend, 'host')
      assert.equal(outcome.installed, true)
      assert.equal(outcome.failed, false)
      assert.equal(self.calls.length, 0, 'self updater must not fetch on a host-managed install')
      assert.equal(callsOf(host.calls, 'listVersions').length, 1)
      assert.equal(callsOf(host.calls, 'updateBundle').length, 1)
      assert.equal(callsOf(host.calls, 'updateBundle')[0][2], '1.1.0')
      const payload = await controller.getUpdateState()
      assert.equal(payload.packageName, '@songoao25/dsh-model-sync')
      assert.equal(payload.managedByHost, true)
      assert.equal(payload.officialAvailable, true)
      assert.equal(payload.effectiveEngine, 'host-auto')
      assert.equal(payload.updateSource, 'self')
      assert.equal(payload.latest, '1.1.0')
      assert.equal(payload.available, true)
      assert.equal(payload.hostUpdate.installed, true)
      assert.equal(payload.hostUpdate.application, 'applied')
      assert.equal(payload.lastCheckAt, NOW)
      assert.equal(payload.installOwner.selfUpdateAllowed, true)
      // Manual check asks the host for versions only; manual install calls updateBundle once.
      host.calls.length = 0
      const checked = await controller.checkUpdate()
      assert.equal(checked.action.kind, 'checked')
      assert.equal(checked.action.available, true)
      assert.equal(callsOf(host.calls, 'updateBundle').length, 0)
      assert.equal(callsOf(host.calls, 'listVersions').length, 1)
      host.calls.length = 0
      const installed = await controller.installUpdate({})
      assert.equal(installed.action.kind, 'installed')
      assert.equal(installed.action.version, '1.1.0')
      assert.equal(callsOf(host.calls, 'updateBundle').length, 1)
      assert.equal(self.calls.length, 0)
    } finally { fx.cleanup() }
  })

  it('official manual mode stops automatic scheduling but still allows manual check/install', async () => {
    const fx = makeFixture({ spec: '^1.0.0' })
    const host = makeHost({ versions: ['1.1.0'] })
    const self = makeSelfFetch()
    try {
      const controller = makeController(fx, { ctx: host.ctx, fetch: self.fetch })
      const switched = await controller.setUpdateSource('official')
      assert.equal(switched.action.kind, 'source-set')
      assert.equal(switched.updateSource, 'official')
      assert.equal(switched.updateSourceRequested, 'official')
      assert.equal(switched.effectiveEngine, 'official-manual')
      host.calls.length = 0
      const auto = await controller.runAutoCycle()
      assert.equal(auto.backend, 'official')
      assert.equal(auto.skipped, true)
      assert.equal(callsOf(host.calls, 'listVersions').length, 0, 'official manual mode must not auto-check')
      assert.equal(callsOf(host.calls, 'updateBundle').length, 0, 'official manual mode must not auto-install')
      const checked = await controller.checkUpdate()
      assert.equal(checked.action.kind, 'checked')
      assert.equal(checked.action.available, true)
      assert.equal(callsOf(host.calls, 'listVersions').length, 1)
      assert.equal(callsOf(host.calls, 'updateBundle').length, 0)
      const installed = await controller.installUpdate({})
      assert.equal(installed.action.kind, 'installed')
      assert.equal(callsOf(host.calls, 'updateBundle').length, 1)
      assert.equal(self.calls.length, 0)
    } finally { fx.cleanup() }
  })

  it('autoUpdate=false makes host auto only check; manual install still calls updateBundle', async () => {
    const fx = makeFixture({ spec: '^1.0.0' })
    const host = makeHost({ versions: ['1.1.0'] })
    try {
      const controller = makeController(fx, { ctx: host.ctx, fetch: makeSelfFetch().fetch })
      const mode = await controller.setUpdateAuto(false)
      assert.equal(mode.action.kind, 'auto-set')
      assert.equal(mode.action.enabled, false)
      assert.equal(mode.autoUpdate, false)
      host.calls.length = 0
      const auto = await controller.runAutoCycle()
      assert.equal(auto.backend, 'host')
      assert.equal(auto.installed, false)
      assert.equal(auto.failed, false)
      assert.equal(callsOf(host.calls, 'listVersions').length, 1)
      assert.equal(callsOf(host.calls, 'updateBundle').length, 0)
      const installed = await controller.installUpdate({})
      assert.equal(installed.action.kind, 'installed')
      assert.equal(callsOf(host.calls, 'updateBundle').length, 1)
    } finally { fx.cleanup() }
  })

  it('old host with a pinned source falls back to the self-updater gate and reports managed-by-package-manager', async () => {
    const fx = makeFixture({ spec: 'github:songoao25/dsh-model-sync#main' })
    const self = makeSelfFetch({ latest: '1.2.0' })
    try {
      const controller = makeController(fx, { ctx: { get() { return undefined } }, fetch: self.fetch })
      const outcome = await controller.runAutoCycle()
      assert.equal(outcome.backend, 'self')
      assert.equal(outcome.skipped, 'managed-by-package-manager')
      assert.equal(outcome.failed, false)
      assert.equal(self.calls.length, 1, 'gate must stop before the tarball request')
      assert.match(self.calls[0], /@songoao25%2fdsh-model-sync\/latest$/)
      assert.equal(JSON.parse(readFileSync(join(fx.packageDir, 'package.json'), 'utf8')).version, '1.0.0')
      const payload = await controller.getUpdateState()
      assert.equal(payload.effectiveEngine, 'self-auto')
      assert.equal(payload.routeReason, 'host-update-api-unavailable')
      assert.equal(payload.installOwner.owner, 'package-manager')
      assert.equal(payload.installOwner.reason, 'pinned-source')
      assert.equal(payload.installOwner.selfUpdateAllowed, false)
      assert.equal(payload.latest, '1.2.0')
      assert.equal(payload.available, true)
      // Manual check still reports the newer version; manual install is still blocked by the gate.
      const checked = await controller.checkUpdate()
      assert.equal(checked.action.kind, 'checked')
      assert.equal(checked.action.available, true)
      assert.equal(self.calls.length, 2)
      const installed = await controller.installUpdate({})
      assert.equal(installed.action.kind, 'skipped')
      assert.equal(installed.action.reason, 'managed-by-package-manager')
      assert.equal(self.calls.length, 3)
      assert.equal(self.calls.filter((url) => !url.endsWith('/latest')).length, 0, 'gate must never fetch a tarball')
    } finally { fx.cleanup() }
  })

  it('old host with a range spec falls back to the self-updater and attempts the tarball', async () => {
    const fx = makeFixture({ spec: '^1.0.0' })
    const self = makeSelfFetch({ latest: '1.2.0' })
    try {
      const controller = makeController(fx, { ctx: { get() { return undefined } }, fetch: self.fetch })
      const outcome = await controller.runAutoCycle()
      assert.equal(outcome.backend, 'self')
      assert.equal(self.calls.length, 2, 'self updater checks metadata then downloads')
      assert.equal(self.calls.filter((url) => !url.endsWith('/latest')).length, 1)
      assert.ok(outcome.state.lastError, 'invalid tarball in this fixture is recorded as a failed update')
      assert.equal(JSON.parse(readFileSync(join(fx.packageDir, 'package.json'), 'utf8')).version, '1.0.0')
      const payload = await controller.getUpdateState()
      assert.equal(payload.effectiveEngine, 'self-auto')
      assert.equal(payload.installOwner.owner, 'self')
      assert.equal(payload.installOwner.selfUpdateAllowed, true)
      assert.equal(payload.latest, '1.2.0')
    } finally { fx.cleanup() }
  })

  it('transient host inventory failures defer instead of self-writing', async () => {
    const fx = makeFixture({ spec: '^1.0.0' })
    const self = makeSelfFetch({ latest: '1.2.0' })
    try {
      const controller = makeController(fx, {
        ctx: { get() { return undefined } },
        fetch: self.fetch,
        resolveRoute: async () => ({ backend: 'self', reason: 'host-inventory-failed' }),
      })
      const outcome = await controller.runAutoCycle()
      assert.equal(outcome.backend, 'self')
      assert.equal(outcome.failed, true)
      assert.equal(outcome.skipped, true)
      assert.equal(outcome.reason, 'host-inventory-failed')
      assert.equal(self.calls.length, 0, 'a transient inventory failure must not trigger self-update')
      const checked = await controller.checkUpdate()
      assert.equal(checked.action.kind, 'failed')
      assert.equal(checked.action.reason, 'host-inventory-failed')
      const installed = await controller.installUpdate({})
      assert.equal(installed.action.kind, 'skipped')
      assert.equal(installed.action.reason, 'host-inventory-failed')
      assert.equal(self.calls.length, 0)
    } finally { fx.cleanup() }
  })

  it('official source is rejected when the host cannot manage the install', async () => {
    const fx = makeFixture({ spec: '^1.0.0' })
    try {
      const controller = makeController(fx, { ctx: { get() { return undefined } }, fetch: makeSelfFetch().fetch })
      const result = await controller.setUpdateSource('official')
      assert.equal(result.action.kind, 'source-rejected')
      assert.equal(result.action.source, 'self')
      assert.equal(result.action.requested, 'official')
      assert.equal(result.updateSourceRequested, 'self')
      assert.equal(result.updateSource, 'self')
      assert.equal(result.officialAvailable, false)
      assert.equal(result.effectiveEngine, 'self-auto')
    } finally { fx.cleanup() }
  })

  it('disabled controllers report disabled and perform no network work', async () => {
    const fx = makeFixture({ spec: '^1.0.0' })
    const self = makeSelfFetch()
    const host = makeHost()
    try {
      const controller = makeController(fx, { enabled: false, ctx: host.ctx, fetch: self.fetch })
      const cycle = await controller.runAutoCycle()
      assert.equal(cycle.disabled, true)
      assert.equal(cycle.failed, false)
      const payload = await controller.getUpdateState()
      assert.equal(payload.disabled, true)
      assert.equal(payload.effectiveEngine, 'disabled')
      assert.equal(payload.installOwner.owner, 'self')
      const checked = await controller.checkUpdate()
      assert.equal(checked.action.kind, 'skipped')
      assert.equal(checked.action.reason, 'disabled')
      const installed = await controller.installUpdate({})
      assert.equal(installed.action.reason, 'disabled')
      const switched = await controller.setUpdateSource('official')
      assert.equal(switched.action.reason, 'disabled')
      assert.equal(self.calls.length, 0)
      assert.equal(host.calls.length, 0)
    } finally { fx.cleanup() }
  })
})

describe('update scheduler', () => {
  it('arms after the configured delay, retries failed checks sooner, then re-arms at the interval until stopped', async () => {
    const fx = makeFixture({ spec: '^1.0.0' })
    const scheduled = []
    const cleared = []
    let nextId = 1
    const timers = {
      setTimeout(fn, ms) { const entry = { id: nextId++, fn, ms }; scheduled.push(entry); return entry.id },
      clearTimeout(id) { cleared.push(id) },
    }
    let transient = true
    try {
      const controller = makeController(fx, {
        ctx: { get() { return undefined } },
        fetch: makeSelfFetch().fetch,
        resolveRoute: async () => transient ? ({ backend: 'self', reason: 'host-inventory-failed' }) : ({ backend: 'none', reason: 'local-install' }),
        timers,
        startDelayMs: 30000,
        intervalMs: 6 * 60 * 60 * 1000,
        retryMs: 15 * 60 * 1000,
      })
      controller.start()
      assert.equal(scheduled.length, 1)
      assert.equal(scheduled[0].ms, 30000)
      scheduled[0].fn()
      await flush()
      assert.equal(scheduled.length, 2)
      assert.equal(scheduled[1].ms, 15 * 60 * 1000)
      transient = false
      scheduled[1].fn()
      await flush()
      assert.equal(scheduled.length, 3)
      assert.equal(scheduled[2].ms, 6 * 60 * 60 * 1000)
      const lastId = scheduled[2].id
      controller.stop()
      assert.ok(cleared.includes(lastId))
      scheduled[2].fn()
      await flush()
      assert.equal(scheduled.length, 3, 'a stopped controller must not run or re-arm')
    } finally { fx.cleanup() }
  })

  it('bounds delay and interval helpers and honors plugin-specific env vars', () => {
    assert.equal(updateStartDelayMs({}, () => 0), 30000)
    assert.equal(updateStartDelayMs({ DSH_MODEL_SYNC_UPDATE_DELAY_MS: '1200' }, () => 0), 1200)
    assert.equal(updateStartDelayMs({ DSH_MODEL_SYNC_UPDATE_DELAY_MS: 'bogus' }, () => 0), 30000)
    assert.equal(updateIntervalMs({}, () => 0), 6 * 60 * 60 * 1000)
    assert.equal(updateIntervalMs({ DSH_MODEL_SYNC_UPDATE_INTERVAL_MS: '0' }, () => 1), 0)
    assert.equal(updateIntervalMs({ DSH_MODEL_SYNC_UPDATE_INTERVAL_MS: '60000' }, () => 0), 60000)
  })

  it('recognizes profile-installed package directories and rejects checkouts', () => {
    const fx = makeFixture({ spec: '^1.0.0' })
    try {
      assert.equal(isLoadedAsProfilePlugin(fx.packageDir, { DSH_HOME: fx.base }), true)
      assert.equal(isLoadedAsProfilePlugin('/tmp/not-a-profile-package', { DSH_HOME: fx.base }), false)
    } finally { fx.cleanup() }
  })
})
