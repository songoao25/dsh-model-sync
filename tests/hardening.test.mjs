import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseLiveListing } from '../src/fetchers.js'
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
