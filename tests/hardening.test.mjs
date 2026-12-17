import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseLiveListing, parseModelsDevProvider } from '../src/fetchers.js'
import { sanitizeReasoningEfforts } from '../src/sanitize.js'
import { createSync } from '../src/sync.js'
import { sanitizeConfig } from '../src/index.js'
import { PROVIDER_TABLE } from '../src/provider-table.generated.js'

describe('adversarial hardening', () => {
  it('drops live models marked deprecated and preserves canonical_id', () => {
    const cores = parseLiveListing('openai-completions', { data: [
      { id: 'old-free', name: 'Old Free', type: 'chat', status: 'deprecated', canonical_id: 'meta/same' },
      { id: 'new-paid', name: 'New Paid', type: 'chat', canonical_id: 'meta/same' },
    ] })
    assert.deepEqual(cores.map((c) => c.id), ['new-paid'])
    assert.equal(cores[0].canonicalId, 'meta/same')
  })

  it('provider table carries a friendly display name', () => {
    assert.equal(PROVIDER_TABLE['opencode-go'].displayName, 'OpenCode Go')
  })

  it('a live failure never falls back to models.dev or removes custom rows', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'dms-fallback-'))
    const existing = ['known-a', 'known-b', 'known-c'].map((id) => ({ id, name: id }))
    const dict = { providers: { 'opencode-go': { apiKeyEnv: 'K', models: existing } } }
    const row = { id: 'model-sync-opencode-go-openai', name: '@deepseek-ai/dsh-llm-pi-ai/provider', config: { provider: 'opencode-go-openai', api: 'openai-completions', baseURL: 'https://x/v1', apiKeyEnv: 'K', models: [{ id: 'fast', name: 'Fast' }] } }
    const removed = []
    const editor = {
      configuration: () => [
        { entry: { options: { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai' } }, inherited: {}, override: structuredClone(dict) },
        { entry: { options: { id: row.id, name: row.name } }, inherited: {}, override: structuredClone(row.config) },
      ],
      editRow: async () => {}, insert: async () => {}, remove: async (e) => removed.push(e.options.id),
    }
    try {
      const sync = createSync({
        config: sanitizeConfig({ modelsDev: true }), editor,
        llm: { discoverModels: async () => existing.map((m) => ({ id: m.id })), listConfigurableProviders: () => [], listProviders: () => ['opencode-go'] },
        credentials: { resolve: async () => 'k' }, cacheDir,
        fetchLive: async () => { throw new Error('dns fail') },
        fetchDev: async () => ({ changed: true, providers: new Map([['opencode-go', new Map([['known-a', { id: 'known-a', name: 'known-a' }], ['brand-new', { id: 'brand-new', name: 'brand-new' }]])]]) }),
      })
      const res = await sync.syncAll('test')
      assert.equal(res.results.find((r) => r.routeKey === 'opencode-go').ok, false)
      assert.deepEqual(removed, [])
    } finally { rmSync(cacheDir, { recursive: true, force: true }) }
  })
})

describe('v0.3 hardening: reasoning efforts and reference migration', () => {
  it('parses reasoning efforts and deepseek compat from a live listing', () => {
    const cores = parseLiveListing('openai-completions', { data: [
      { id: 'thinker', name: 'Thinker', type: 'chat', canonical_id: 'meta/thinker',
        capabilities: { reasoning: { supported: true, toggle: true, effort: ['low', 'high', 'max'] } },
        recommended_api: 'chat-completions',
        api: { 'chat-completions': { base_url: 'https://x/v1', compatibility: { reasoning_field: 'reasoning_content' } } } },
    ] })
    assert.equal(cores.length, 1)
    assert.deepEqual(cores[0].reasoningEfforts, { off: null, low: 'low', high: 'high', max: 'max' })
    assert.deepEqual(cores[0].compat, { thinkingFormat: 'deepseek' })
  })

  it('sanitizeReasoningEfforts maps none to off and drops unknown levels', () => {
    assert.deepEqual(sanitizeReasoningEfforts({ effort: ['none', 'minimal', 'bogus'] }), { off: null, minimal: 'minimal' })
    assert.equal(sanitizeReasoningEfforts({ supported: false }), undefined)
    assert.equal(sanitizeReasoningEfforts(undefined), undefined)
  })

  it('migrates a renamed default model by canonical id after seeding identities', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'dms-migrate-'))
    let dict = { providers: { 'opencode-go': { apiKeyEnv: 'K', models: [{ id: 'old-free', name: 'Old Free' }, { id: 'known-a', name: 'Known A' }, { id: 'known-b', name: 'Known B' }] } } }
    let def = { provider: 'opencode-go', model: 'old-free', reasoningEffort: 'max' }
    const confs = () => [
      { entry: { options: { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai' } }, inherited: {}, override: structuredClone(dict) },
      { entry: { options: { id: 'agent-default-model', name: '@deepseek-ai/dsh-agent-default-model' } }, inherited: {}, override: structuredClone(def) },
    ]
    const editor = {
      configuration: confs,
      editRow: async (entry, change) => {
        if (entry.options.id === 'llm-pi-ai') dict = change(structuredClone(dict), {})
        else if (entry.options.id === 'agent-default-model') def = change(structuredClone(def), {})
        else throw new Error('unexpected entry ' + entry.options.id)
      },
      insert: async (row) => {
        // custom row insert (new-paid is catalog-known in this fake, so this should not happen); fail loudly if it does
        throw new Error('insert not expected: ' + row.id)
      },
      remove: async () => {},
    }
    let body
    try {
      const mk = () => createSync({
        config: sanitizeConfig({}), editor,
        llm: { discoverModels: async () => [{ id: 'old-free' }, { id: 'known-a' }, { id: 'known-b' }, { id: 'new-paid' }], listConfigurableProviders: () => [], listProviders: () => ['opencode-go'] },
        credentials: { resolve: async () => 'k' }, cacheDir,
        fetchLive: async () => structuredClone(body),
        fetchDev: async () => ({ changed: true, providers: new Map() }),
      })
      body = { data: [
        { id: 'old-free', name: 'Old Free', type: 'chat', canonical_id: 'meta/same' },
        { id: 'known-a', name: 'Known A', type: 'chat', canonical_id: 'meta/a' },
        { id: 'known-b', name: 'Known B', type: 'chat', canonical_id: 'meta/b' },
      ] }
      await mk().syncAll('seed')
      assert.equal(def.model, 'old-free')
      body = { data: [
        { id: 'new-paid', name: 'New Paid', type: 'chat', canonical_id: 'meta/same' },
        { id: 'known-a', name: 'Known A', type: 'chat', canonical_id: 'meta/a' },
        { id: 'known-b', name: 'Known B', type: 'chat', canonical_id: 'meta/b' },
      ] }
      const r = await mk().syncAll('rename')
      assert.equal(r.results.find((x) => x.routeKey === 'opencode-go').ok, true)
      assert.equal(def.model, 'new-paid')
      assert.equal(def.provider, 'opencode-go')
      assert.equal(def.reasoningEffort, 'max')
    } finally { rmSync(cacheDir, { recursive: true, force: true }) }
  })
})

describe('off-only reasoning declaration guard', () => {
  it('returns undefined when upstream offers only none/toggle', () => {
    assert.equal(sanitizeReasoningEfforts({ effort: ['none'] }), undefined)
    assert.equal(sanitizeReasoningEfforts({ toggle: true, effort: [] }), undefined)
    assert.deepEqual(sanitizeReasoningEfforts({ toggle: true, effort: ['high'] }), { off: null, high: 'high' })
  })
})
describe('compat gating', () => {
  it('merge survivors never gain thinkingFormat compat; completions custom rows do', async () => {
    const { mergeRouteModels, groupCustomCores } = await import('../src/merge.js')
    const core = { id: 'x1', name: 'X1', reasoningEfforts: { low: 'low' }, compat: { thinkingFormat: 'deepseek' } }
    const merged = mergeRouteModels({ existing: [{ id: 'x1', name: 'X1' }], upstream: [core], canAddNew: true })
    assert.equal(merged.entries[0].compat, undefined)
    assert.deepEqual(merged.entries[0].reasoningEfforts, { low: 'low' })
    const groups = groupCustomCores('opencode-go', [{ ...core, apiGroup: { api: 'openai-completions', baseURL: 'https://x/v1' } }])
    assert.deepEqual(groups[0].cores[0].compat, { thinkingFormat: 'deepseek' })
    const anthropicGroups = groupCustomCores('opencode-go', [{ ...core, apiGroup: { api: 'anthropic-messages', baseURL: 'https://x/v1' } }])
    assert.equal(anthropicGroups[0].cores[0].compat, undefined)
  })
})
describe('v0.4 hardening', () => {
  it('models.dev cores carry canonical identity', () => {
    const map = parseModelsDevProvider({ models: { 'm-x': { name: 'M X', canonical_model_id: 'meta/m-x', limit: { context: 1000, output: 100 } } } })
    assert.equal(map.get('m-x').canonicalId, 'meta/m-x')
  })

  it('templated catalog baseURL disables live listing', async () => {
    const { resolvePlan } = await import('../src/sync.js')
    const plan = resolvePlan('openai', { baseURL: 'https://{resource}.openai.azure.com/openai/deployments/{deployment}' }, { declared: false }, { modelsDev: true })
    assert.equal(plan.liveMode, 'none')
  })

  it('writer-lock timeouts are retried like HMR nesting', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'dms-lock-'))
    let attempts = 0
    const editor = {
      configuration: () => [{ entry: { options: { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai' } }, inherited: {}, override: { providers: { 'opencode-go': { apiKeyEnv: 'K', models: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }] } } } }],
      editRow: async (entry, change) => { attempts++; if (attempts === 1) throw new Error('atomic-write: timed out waiting for the writer lock at /x/package.json.lock'); change({ providers: { 'opencode-go': { apiKeyEnv: 'K', models: [] } } }, {}) },
      insert: async () => {}, remove: async () => {},
    }
    try {
      const sync = createSync({
        config: sanitizeConfig({}), editor,
        llm: { discoverModels: async () => [{ id: 'a' }, { id: 'b' }], listConfigurableProviders: () => [], listProviders: () => ['opencode-go'] },
        credentials: { resolve: async () => 'k' }, cacheDir,
        fetchLive: async () => ({ data: [{ id: 'a', name: 'A2' }, { id: 'b', name: 'B2' }, { id: 'c', name: 'C' }] }),
        fetchDev: async () => ({ changed: true, providers: new Map() }),
      })
      const res = await sync.syncAll('lock-test')
      const r = res.results.find((x) => x.routeKey === 'opencode-go')
      assert.equal(r.ok, true)
      assert.ok(attempts >= 2)
    } finally { rmSync(cacheDir, { recursive: true, force: true }) }
  })
})
describe('v0.5 hardening', () => {
  it('catalog-known survivors without a declaration keep catalog reasoning', async () => {
    const { mergeRouteModels } = await import('../src/merge.js')
    const core = { id: 'x1', name: 'X1', reasoningEfforts: { low: 'low' } }
    const merged = mergeRouteModels({ existing: [{ id: 'x1', name: 'X1' }], upstream: [core], catalogIds: new Set(['x1']), canAddNew: false })
    assert.equal(merged.entries[0].reasoningEfforts, undefined)
    const merged2 = mergeRouteModels({ existing: [{ id: 'x1', name: 'X1', reasoningEfforts: { low: 'low', max: 'max' } }], upstream: [core], catalogIds: new Set(['x1']), canAddNew: false })
    assert.deepEqual(merged2.entries[0].reasoningEfforts, { low: 'low', max: 'max' })
  })

  it('sanitizeName strips bidi and control characters', async () => {
    const { sanitizeName } = await import('../src/sanitize.js')
    assert.equal(sanitizeName('A\u202Evil\u0007Name', 'x'), 'AvilName')
  })
})
describe('v0.5 trust hardening', () => {
  it('rejects unsafe custom-row base URLs and dot-segment ids', async () => {
    const { saneHttpsBaseURL, sanitizeModelId } = await import('../src/sanitize.js')
    assert.equal(saneHttpsBaseURL('http://evil.example/v1'), undefined)
    assert.equal(saneHttpsBaseURL('https://user:pass@api.example/v1'), undefined)
    assert.equal(saneHttpsBaseURL('https://api.example/v1?key=1'), undefined)
    assert.equal(saneHttpsBaseURL('https://api.example/v1/'), 'https://api.example/v1')
    assert.equal(saneHttpsBaseURL('http://127.0.0.1:8080/v1'), 'http://127.0.0.1:8080/v1')
    assert.equal(sanitizeModelId('a/../b'), undefined)
    assert.equal(sanitizeModelId('a/./b'), undefined)
    assert.equal(sanitizeModelId('a/b-c_d'), 'a/b-c_d')
  })

  it('unknown image mime does not grant image input; maxTokens above context is dropped', async () => {
    const { sanitizeCore } = await import('../src/sanitize.js')
    const c = sanitizeCore({ id: 'm', name: 'M', contextWindow: 1000, maxTokens: 20000000, input: ['text', 'image/anything'] })
    assert.deepEqual(c.input, ['text'])
    assert.equal(c.maxTokens, undefined)
    assert.equal(c.contextWindow, 1000)
  })

  it('live duplicate ids collapse before trust checks', () => {
    const cores = parseLiveListing('openai-completions', { data: Array.from({ length: 1000 }, () => ({ id: 'dup', name: 'Dup' })) })
    assert.equal(cores.length, 1)
  })

  it('embeddings type and Deprecated status are filtered case-insensitively', () => {
    const cores = parseLiveListing('openai-completions', { data: [
      { id: 'e1', type: 'embeddings' },
      { id: 'd1', type: 'chat', status: 'Deprecated' },
      { id: 'ok1', type: 'chat' },
    ] })
    assert.deepEqual(cores.map((c) => c.id), ['ok1'])
  })
})
describe('lib drift guard', () => {
  it('built lib exposes the trust hardening helpers', async () => {
    const lib = await import('../lib/sanitize.js')
    assert.equal(typeof lib.saneHttpsBaseURL, 'function')
    assert.equal(typeof lib.sanitizeReasoningEfforts, 'function')
  })
})
describe('catalog trust anchor', () => {
  it('floors trust at half the catalog size', async () => {
    const { catalogTrustFloor } = await import('../src/merge.js')
    assert.equal(catalogTrustFloor(31), 16)
    assert.equal(catalogTrustFloor(0), 0)
    assert.equal(catalogTrustFloor(undefined), 0)
  })
})
describe('model_sync tool', () => {
  it('refresh returns bounded route summaries and status reads cache', async () => {
    const { createModelSyncTool } = await import('../src/index.js')
    const cacheDir = mkdtempSync(join(tmpdir(), 'dms-tool-'))
    try {
      const { writeFileSync } = await import('node:fs')
      writeFileSync(join(cacheDir, 'cache.json'), JSON.stringify({ updatedAt: '2026-12-16T00:00:00Z', lastResults: [{ routeKey: 'opencode-go', ok: true, source: 'live', count: 30, added: [], removed: ['x'] }] }))
      const sync = { syncAll: async () => ({ results: [{ routeKey: 'opencode-go', ok: true, source: 'live', count: 31, added: ['a'], removed: [] }] }) }
      const def = createModelSyncTool({ sync, cacheDir })
      assert.equal(def.name, 'model_sync')
      const st = await def.execute({ action: 'status' })
      assert.equal(st.refreshed, false)
      assert.equal(st.routes[0].count, 30)
      const rf = await def.execute({ action: 'refresh' })
      assert.equal(rf.refreshed, true)
      assert.equal(rf.routes[0].count, 31)
      assert.equal(rf.routes[0].added, 1)
      const rendered = def.output.render({ action: 'refresh' }, rf)
      assert.equal(rendered[0].type, 'text')
    } finally { rmSync(cacheDir, { recursive: true, force: true }) }
  })
})
