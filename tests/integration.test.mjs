import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSync } from '../src/sync.js'
import { sanitizeConfig } from '../src/index.js'
import { parseModelsDevProvider } from '../src/fetchers.js'

// Adapted from the hand-run fake-dependency script (/tmp/test-sync-fake.mjs):
// fake editor/llm/credentials/fetchLive/fetchDev drive a full syncAll.
// All data is inline and synthetic; the only credential is a placeholder
// env-var name resolved to the literal string 'test-key' by the fake.

function makeFakeWorld({ existingGo, liveBody, catalogIds, devModels }) {
  const cacheDir = mkdtempSync(join(tmpdir(), 'dsh-model-sync-test-'))
  let dictConfig = {
    providers: {
      'opencode-go': { apiKeyEnv: 'TEST_OPENCODE_GO_KEY', models: structuredClone(existingGo) },
      'openai-codex': { apiKeyEnv: 'TEST_CODEX_KEY', displayName: 'ChatGPT' },
    },
  }
  const dictEntry = { options: { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai' } }
  const customRows = new Map()
  const editCalls = []
  const insertCalls = []
  const removeCalls = []
  const liveCalls = []
  const devCalls = []
  const logs = []

  function confs() {
    const list = [{ entry: dictEntry, inherited: {}, override: structuredClone(dictConfig), inserted: false }]
    for (const row of customRows.values()) {
      list.push({ entry: { options: { id: row.id, name: row.name } }, inherited: {}, override: structuredClone(row.config), inserted: true })
    }
    return list
  }

  const editor = {
    configuration: () => confs(),
    editRow: async (entry, change) => {
      editCalls.push(entry.options.id)
      if (entry.options.id === 'llm-pi-ai') dictConfig = change(structuredClone(dictConfig), {})
      else {
        const row = customRows.get(entry.options.id)
        row.config = change(structuredClone(row.config), {})
      }
    },
    insert: async (row) => { insertCalls.push(row.id); customRows.set(row.id, row) },
    remove: async (entry) => { removeCalls.push(entry.options.id); customRows.delete(entry.options.id) },
  }

  const llm = {
    discoverModels: async (ns, { provider } = {}) =>
      provider === 'opencode-go' ? catalogIds.map((id) => ({ id })) : [],
    listConfigurableProviders: () => [],
    listProviders: () => ['opencode-go', 'openai-codex'],
  }

  const credentials = {
    resolve: async (ref) => (ref === 'TEST_OPENCODE_GO_KEY' ? 'test-key' : undefined),
  }

  const fetchLive = async (url, headers) => {
    liveCalls.push({ url, headers: { ...headers } })
    if (!url.includes('inference/go/v1/models')) throw new Error('bad url ' + url)
    if (headers.authorization !== 'Bearer test-key') throw new Error('bad auth header')
    if (!headers['x-opencode-session']) throw new Error('missing session header')
    return structuredClone(liveBody)
  }

  const fetchDev = async (wanted, etag) => {
    devCalls.push({ wanted: [...wanted], etag })
    return {
      changed: true,
      etag: '"test-v1"',
      providers: new Map([['opencode-go', parseModelsDevProvider({ models: devModels })]]),
    }
  }

  const sync = createSync({
    config: sanitizeConfig({}),
    editor,
    llm,
    credentials,
    cacheDir,
    log: (m) => logs.push(m),
    fetchLive,
    fetchDev,
  })

  return {
    sync,
    getDictConfig: () => dictConfig,
    customRows,
    editCalls,
    insertCalls,
    removeCalls,
    liveCalls,
    devCalls,
    logs,
    cleanup: () => rmSync(cacheDir, { recursive: true, force: true }),
  }
}

const EXISTING_GO = [
  { id: 'known-a', name: 'Hand A', contextWindow: 111, reasoningEfforts: [{ value: 'low' }], compat: { supportsReasoningEffort: true } },
  { id: 'known-b', name: 'Hand B' },
  { id: 'catalog-outsider', name: 'Outsider Hand', contextWindow: 555 },
  { id: 'gone-model', name: 'Gone' },
]

const LIVE_BODY = {
  data: [
    {
      id: 'known-a',
      name: 'Known A Live',
      limit: { context: 128000, output: 8192 },
      modalities: { input: ['text', 'image/png'], output: ['text'] },
      type: 'chat',
    },
    { id: 'known-b' },
    { id: 'new-catalog', name: 'New Catalog', limit: { context: 64000 } },
    {
      id: 'catalog-outsider',
      name: 'Outsider Upstream',
      recommended_api: 'chat-completions',
      api: { 'chat-completions': { base_url: 'https://outsider.opencode.ai/v1' } },
    },
    {
      id: 'unknown-new',
      name: 'Unknown New',
      api: { 'anthropic-messages': { base_url: 'https://unknown.opencode.ai/anthropic' } },
    },
  ],
}

const CATALOG_IDS = ['known-a', 'known-b', 'new-catalog']
const CODEX_PROFILE = { apiKeyEnv: 'TEST_CODEX_KEY', displayName: 'ChatGPT' }

describe('syncAll integration with fake dependencies', () => {
  it('updates the main table, moves catalog outsiders to custom rows, then writes nothing on an unchanged second run', async () => {
    const world = makeFakeWorld({
      existingGo: EXISTING_GO,
      liveBody: LIVE_BODY,
      catalogIds: CATALOG_IDS,
      devModels: { 'dev-only-model': { name: 'Dev Only', limit: { context: 32000, output: 2048 } } },
    })
    try {
      const r1 = await world.sync.syncAll('test1')
      const go = world.getDictConfig().providers['opencode-go']

      // Main table: survivors in existing order, then the catalog-known addition.
      assert.deepEqual(go.models.map((m) => m.id), ['known-a', 'known-b', 'new-catalog'])
      const knownA = go.models.find((m) => m.id === 'known-a')
      assert.equal(knownA.name, 'Known A Live')
      assert.equal(knownA.contextWindow, 128000)
      assert.equal(knownA.maxTokens, 8192)
      assert.deepEqual(knownA.input, ['text', 'image'])
      assert.deepEqual(knownA.reasoningEfforts, [{ value: 'low' }])
      assert.deepEqual(knownA.compat, { supportsReasoningEffort: true })
      // Bare-id upstream name does not clobber the hand-tuned name.
      assert.equal(go.models.find((m) => m.id === 'known-b').name, 'Hand B')
      assert.deepEqual(go.models.find((m) => m.id === 'new-catalog'), {
        id: 'new-catalog', name: 'New Catalog', contextWindow: 64000,
      })
      // The models.dev-only model is enrichment-only when a live listing exists.
      assert.equal(go.models.some((m) => m.id === 'dev-only-model'), false)

      // Catalog outsiders (evicted existing + unknown new) land in custom rows.
      assert.deepEqual([...world.customRows.keys()].sort(), [
        'model-sync-opencode-go-anthropic',
        'model-sync-opencode-go-openai',
      ])
      const openaiRow = world.customRows.get('model-sync-opencode-go-openai')
      assert.equal(openaiRow.name, '@deepseek-ai/dsh-llm-pi-ai/provider')
      assert.equal(openaiRow.config.provider, 'opencode-go-openai')
      assert.equal(openaiRow.config.api, 'openai-completions')
      assert.equal(openaiRow.config.baseURL, 'https://outsider.opencode.ai/v1')
      assert.equal(openaiRow.config.apiKeyEnv, 'TEST_OPENCODE_GO_KEY')
      assert.equal(openaiRow.config.displayName, 'OpenCode Go (OpenAI-compatible)')
      assert.deepEqual(openaiRow.config.models, [{ id: 'catalog-outsider', name: 'Outsider Upstream' }])
      const anthropicRow = world.customRows.get('model-sync-opencode-go-anthropic')
      assert.equal(anthropicRow.config.api, 'anthropic-messages')
      assert.equal(anthropicRow.config.baseURL, 'https://unknown.opencode.ai/anthropic')
      assert.deepEqual(anthropicRow.config.models, [{ id: 'unknown-new', name: 'Unknown New' }])

      // openai-codex has no live/dev source and stays byte-identical.
      assert.deepEqual(world.getDictConfig().providers['openai-codex'], CODEX_PROFILE)

      // Route summaries and the fake transport calls.
      const goResult = r1.results.find((r) => r.routeKey === 'opencode-go')
      assert.equal(goResult.ok, true)
      assert.equal(goResult.source, 'live+models.dev')
      assert.equal(goResult.changed, true)
      assert.deepEqual(goResult.added, ['new-catalog'])
      assert.deepEqual(goResult.removed, ['catalog-outsider', 'gone-model'])
      assert.deepEqual(goResult.skippedNew, ['catalog-outsider', 'unknown-new'])
      const codexResult = r1.results.find((r) => r.routeKey === 'openai-codex')
      assert.equal(codexResult.ok, true)
      assert.equal(codexResult.skipped, true)
      assert.equal(world.liveCalls.length, 1)
      assert.equal(world.liveCalls[0].url, 'https://opencode.ai/inference/go/v1/models')
      assert.equal(world.liveCalls[0].headers.authorization, 'Bearer test-key')
      assert.equal(world.liveCalls[0].headers['x-opencode-session'], 'dsh-model-sync-listing')
      assert.deepEqual(world.devCalls[0].wanted, ['opencode-go'])

      // Second run with identical upstream data: zero editor writes.
      const editsAfter1 = world.editCalls.length
      const insertsAfter1 = world.insertCalls.length
      const removesAfter1 = world.removeCalls.length
      const dictAfter1 = structuredClone(world.getDictConfig())
      const r2 = await world.sync.syncAll('test2')
      assert.equal(world.editCalls.length - editsAfter1, 0)
      assert.equal(world.insertCalls.length - insertsAfter1, 0)
      assert.equal(world.removeCalls.length - removesAfter1, 0)
      assert.deepEqual(world.getDictConfig(), dictAfter1)
      assert.deepEqual(world.getDictConfig().providers['openai-codex'], CODEX_PROFILE)
      const goResult2 = r2.results.find((r) => r.routeKey === 'opencode-go')
      assert.equal(goResult2.ok, true)
      assert.equal(goResult2.changed, false)
    } finally {
      world.cleanup()
    }
  })

  it('keeps the configured table when the live listing is untrustworthily small', async () => {
    const existing = Array.from({ length: 10 }, (_, i) => ({ id: 'ex-' + i, name: 'Existing ' + i }))
    const world = makeFakeWorld({
      existingGo: existing,
      liveBody: { data: [{ id: 'ex-0' }] },
      catalogIds: existing.map((m) => m.id),
      devModels: {},
    })
    try {
      const r = await world.sync.syncAll('test-untrustworthy')
      assert.deepEqual(world.getDictConfig().providers['opencode-go'].models, existing)
      assert.deepEqual(world.getDictConfig().providers['openai-codex'], CODEX_PROFILE)
      assert.deepEqual(world.editCalls, [])
      assert.deepEqual(world.insertCalls, [])
      const goResult = r.results.find((x) => x.routeKey === 'opencode-go')
      assert.equal(goResult.ok, false)
      assert.equal(goResult.reason, 'untrustworthy listing')
    } finally {
      world.cleanup()
    }
  })
})
