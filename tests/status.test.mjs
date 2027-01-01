import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { publicConfigSummary, readCacheFile, summarizeSyncStatus } from '../src/status.js'
import { PACKAGE_NAME } from '../src/version.js'
import defaultPlugin, { name, sanitizeConfig } from '../src/index.js'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

describe('package identity and config read', () => {
  it('uses the scoped package name consistently in manifest, cordis row and plugin export', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    assert.equal(pkg.name, '@songoao25/dsh-model-sync')
    assert.equal(PACKAGE_NAME, pkg.name)
    assert.equal(name, pkg.name)
    assert.equal(pkg.exports['./client'], './lib/client.js')
    assert.equal(pkg.dsh.client.platform, 'web')
    assert.equal(pkg.publishConfig.access, 'public')
    const patch = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
    assert.match(patch, new RegExp("name: '" + PACKAGE_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "'"))
    assert.match(patch, /- id: model-sync/)
  })

  it('targets DSH 0.4 and injects the migrated std:timer service', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    assert.equal(pkg.engines.dsh, '^0.4.0-rc.2')
    assert.ok(defaultPlugin.inject.includes('std:timer'), 'injects std:timer')
    assert.ok(!defaultPlugin.inject.includes('timer'), 'no legacy timer injection')
    const source = readFileSync(join(ROOT, 'src', 'index.js'), 'utf8')
    assert.match(source, /auth: 'required'/, 'route admission is owned by WebServer')
  })

  it('keeps the agent tool named model_sync', async () => {
    const { createModelSyncTool } = await import('../src/index.js')
    const def = createModelSyncTool({ sync: { syncAll: async () => ({ results: [] }) }, cacheDir: tmpdir() })
    assert.equal(def.name, 'model_sync')
    assert.deepEqual(def.parameters.properties.action.enum, ['refresh', 'status'])
  })

  it('publicConfigSummary exposes a bounded read-only view of sanitized YAML config', () => {
    const cfg = sanitizeConfig({ intervalHours: 12, timeoutMs: 9000, retryMinutes: 5, routes: ['a', 'b', '', 42], skipRoutes: ['c'], customRows: false, modelsDev: false })
    const summary = publicConfigSummary(cfg)
    assert.equal(summary.enabled, true)
    assert.equal(summary.intervalHours, 12)
    assert.equal(summary.timeoutMs, 9000)
    assert.equal(summary.retryMinutes, 5)
    assert.deepEqual(summary.routes, ['a', 'b'])
    assert.deepEqual(summary.skipRoutes, ['c'])
    assert.equal(summary.customRows, false)
    assert.equal(summary.modelsDev, false)
    assert.equal(summary.source, 'profile-yaml')
    assert.equal(summary.editable, false)
    assert.equal(summary.userAgent, undefined)
    assert.equal(publicConfigSummary(null).intervalHours, null)
  })
})

describe('sync status summary', () => {
  it('summarizes refreshed, skipped and failed routes with bounded errors', () => {
    const cache = {
      version: 1,
      updatedAt: '2026-12-26T00:00:00.000Z',
      lastResults: [
        { routeKey: 'opencode-go', ok: true, changed: true, source: 'live', count: 30, added: ['a', 'b'], removed: ['x'] },
        { routeKey: 'openai-codex', ok: true, skipped: true, reason: 'no automatic listing source' },
        { routeKey: 'broken', ok: false, reason: 'credential KEY did not resolve' },
        { routeKey: 'slow', ok: false, reason: 'x'.repeat(500) },
      ],
    }
    const status = summarizeSyncStatus(cache)
    assert.equal(status.updatedAt, cache.updatedAt)
    assert.equal(status.ok, false)
    assert.equal(status.totalRoutes, 4)
    assert.equal(status.okRoutes, 1)
    assert.equal(status.skippedRoutes, 1)
    assert.equal(status.failedRoutes, 2)
    assert.equal(status.routes.length, 4)
    assert.deepEqual(status.routes[0], {
      routeKey: 'opencode-go', ok: true, skipped: false, changed: true, source: 'live', count: 30, added: 2, removed: 1, reason: null,
    })
    assert.equal(status.routes[1].skipped, true)
    assert.deepEqual(status.errors[0], { routeKey: 'broken', reason: 'credential KEY did not resolve' })
    assert.ok(status.errors[1].reason.length <= 240)
  })

  it('treats an empty or missing cache as not synced yet and accepts lastError override', () => {
    const empty = summarizeSyncStatus(null)
    assert.deepEqual(empty, { updatedAt: null, ok: null, totalRoutes: 0, okRoutes: 0, skippedRoutes: 0, failedRoutes: 0, routes: [], errors: [], lastError: null })
    const failed = summarizeSyncStatus({ updatedAt: '2026-12-26T00:00:00.000Z', lastResults: [{ routeKey: 'a', ok: true }] }, { lastError: 'disk full' })
    assert.equal(failed.ok, false)
    assert.equal(failed.lastError, 'disk full')
    assert.equal(failed.failedRoutes, 0)
  })

  it('caps displayed routes while keeping whole-round counts', () => {
    const results = Array.from({ length: 75 }, (_, i) => ({ routeKey: 'r' + i, ok: i % 5 !== 0 }))
    const status = summarizeSyncStatus({ lastResults: results })
    assert.equal(status.totalRoutes, 75)
    assert.equal(status.routes.length, 60)
    assert.equal(status.failedRoutes, 15)
    assert.equal(status.okRoutes, 60)
    assert.equal(status.errors.length, 8)
  })

  it('readCacheFile tolerates missing or corrupt files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dms-status-'))
    try {
      assert.equal(readCacheFile(dir), null)
      writeFileSync(join(dir, 'cache.json'), '{broken')
      assert.equal(readCacheFile(dir), null)
      writeFileSync(join(dir, 'cache.json'), JSON.stringify({ version: 1, updatedAt: 'x' }))
      assert.equal(readCacheFile(dir).updatedAt, 'x')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('host RPC status and config endpoints', () => {
  function makeHarness(config, cache) {
    const home = mkdtempSync(join(tmpdir(), 'dms-host-'))
    const dataDir = join(home, 'dsh-model-sync')
    mkdirSync(dataDir, { recursive: true })
    if (cache) writeFileSync(join(dataDir, 'cache.json'), JSON.stringify(cache))
    let registered = null
    const disposers = []
    const editor = { configuration: () => [] }
    const webCtx = {
      webServer: { register(options) { registered = options; return () => {} } },
      effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
      get() { return undefined },
    }
    const ctx = {
      get(serviceName) { return serviceName === 'configEditor' ? editor : undefined },
      effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
      interval() {},
      on() { return () => {} },
      inject(names, callback) { callback(webCtx) },
    }
    const previousHome = process.env.DSH_HOME
    const previousProfile = process.env.DSH_PROFILE
    process.env.DSH_HOME = home
    process.env.DSH_PROFILE = 'desktop'
    let cleanupPlugin = null
    try { cleanupPlugin = defaultPlugin.apply(ctx, config) } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome
      if (previousProfile === undefined) delete process.env.DSH_PROFILE; else process.env.DSH_PROFILE = previousProfile
    }
    return { home, dataDir, registered, disposers, cleanup() { try { if (typeof cleanupPlugin === 'function') cleanupPlugin() } catch {} for (const dispose of disposers) { try { dispose() } catch {} } rmSync(home, { recursive: true, force: true }) } }
  }

  function call(handler, method, option = {}) {
    return new Promise((resolve, reject) => {
      const handlers = {}
      const req = {
        method: option.method || 'GET',
        url: '/_dsh/dsh-model-sync/' + method,
        on(event, cb) { handlers[event] = cb; return req },
        destroy() {},
      }
      const res = {
        headersSent: false,
        writeHead(status, headers) { this.status = status; this.headers = headers },
        end(body) { try { resolve({ status: this.status, headers: this.headers, json: JSON.parse(body) }) } catch (error) { reject(error) } },
        destroy() {},
      }
      handler(req, res)
      if (option.method === 'POST') {
        queueMicrotask(() => {
          if (option.raw !== undefined) handlers.data && handlers.data(Buffer.from(option.raw))
          else if (option.body !== undefined) handlers.data && handlers.data(Buffer.from(JSON.stringify(option.body)))
          handlers.end && handlers.end()
        })
      }
    })
  }

  it('serves sync status, read-only config and a disabled update state over GET', async () => {
    const cache = { version: 1, updatedAt: '2026-12-26T00:00:00.000Z', lastResults: [{ routeKey: 'opencode-go', ok: true, source: 'live', count: 30 }] }
    const harness = makeHarness({ intervalHours: 12, routes: ['opencode-go'], customRows: false }, cache)
    try {
      assert.ok(harness.registered, 'web route registered')
      assert.equal(harness.registered.kind, 'prefix')
      assert.equal(harness.registered.path, '/_dsh/dsh-model-sync')
      assert.equal(harness.registered.auth, 'required')
      const res = await call(harness.registered.handler, 'getState')
      assert.equal(res.status, 200)
      assert.equal(res.headers['Cache-Control'], 'no-store')
      assert.equal(res.json.package.name, '@songoao25/dsh-model-sync')
      assert.equal(res.json.config.intervalHours, 12)
      assert.deepEqual(res.json.config.routes, ['opencode-go'])
      assert.equal(res.json.config.customRows, false)
      assert.equal(res.json.config.editable, false)
      assert.equal(res.json.sync.ok, true)
      assert.equal(res.json.sync.totalRoutes, 1)
      assert.equal(res.json.sync.routes[0].count, 30)
      assert.equal(res.json.update.disabled, true)
      assert.equal(res.json.update.packageName, '@songoao25/dsh-model-sync')
    } finally { harness.cleanup() }
  })

  it('requires POST for refresh and returns a refresh outcome', async () => {
    const harness = makeHarness({ intervalHours: 0 }, null)
    try {
      const get = await call(harness.registered.handler, 'refreshSync')
      assert.equal(get.status, 405)
      const post = await call(harness.registered.handler, 'refreshSync', { method: 'POST', body: {} })
      assert.equal(post.status, 200)
      assert.equal(post.json.refresh.skipped, 'no-llm-pi-ai-entry')
      assert.equal(post.json.refresh.ok, false)
      assert.equal(post.json.sync.totalRoutes, 0)
    } finally { harness.cleanup() }
  })

  it('rejects malformed JSON bodies and unknown methods cleanly', async () => {
    const harness = makeHarness({}, null)
    try {
      const bad = await call(harness.registered.handler, 'setUpdateSource', { method: 'POST', raw: '{broken' })
      assert.equal(bad.status, 400)
      const unknown = await call(harness.registered.handler, 'nope')
      assert.equal(unknown.status, 404)
    } finally { harness.cleanup() }
  })
})
