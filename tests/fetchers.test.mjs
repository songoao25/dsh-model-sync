import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  listingUrl,
  buildListingHeaders,
  parseLiveListing,
  parseModelsDevProvider,
  LISTABLE_PROTOCOLS,
} from '../src/fetchers.js'
import { enrichedEntry, googleEntry, modelsDevEntry } from './fixtures.mjs'

describe('listingUrl', () => {
  it('builds the openai-style URL for completions and responses', () => {
    assert.equal(listingUrl('openai-completions', 'https://api.example.com/v1'), 'https://api.example.com/v1/models')
    assert.equal(listingUrl('openai-responses', 'https://api.example.com/v1'), 'https://api.example.com/v1/models')
    assert.equal(listingUrl('openai-completions', 'https://api.example.com/v1///'), 'https://api.example.com/v1/models')
  })

  it('builds the anthropic URL with and without a /v1 suffix', () => {
    assert.equal(listingUrl('anthropic-messages', 'https://api.anthropic.com/v1'), 'https://api.anthropic.com/v1/models?limit=1000')
    assert.equal(listingUrl('anthropic-messages', 'https://api.anthropic.com'), 'https://api.anthropic.com/v1/models?limit=1000')
    assert.equal(listingUrl('anthropic-messages', 'https://api.anthropic.com/v1/'), 'https://api.anthropic.com/v1/models?limit=1000')
    assert.equal(listingUrl('anthropic-messages', 'https://proxy.example/anthropic'), 'https://proxy.example/anthropic/v1/models?limit=1000')
  })

  it('builds the google URL with pageSize', () => {
    assert.equal(listingUrl('google-generative-ai', 'https://generativelanguage.googleapis.com/v1beta'), 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000')
    assert.equal(listingUrl('google-generative-ai', 'https://x.example/v1beta/'), 'https://x.example/v1beta/models?pageSize=1000')
  })

  it('exposes exactly the four listable protocols', () => {
    assert.deepEqual([...LISTABLE_PROTOCOLS].sort(), [
      'anthropic-messages',
      'google-generative-ai',
      'openai-completions',
      'openai-responses',
    ])
  })
})

describe('buildListingHeaders', () => {
  it('sends the anthropic key header plus version, never Bearer', () => {
    const h = buildListingHeaders('anthropic-messages', 'secret-placeholder')
    assert.equal(h['x-api-key'], 'secret-placeholder')
    assert.equal(h['anthropic-version'], '2023-06-01')
    assert.equal('authorization' in h, false)
    assert.equal(h.accept, 'application/json')
  })

  it('sends the google key header', () => {
    const h = buildListingHeaders('google-generative-ai', 'secret-placeholder')
    assert.equal(h['x-goog-api-key'], 'secret-placeholder')
    assert.equal('authorization' in h, false)
    assert.equal('x-api-key' in h, false)
  })

  it('sends Bearer auth for openai protocols', () => {
    for (const api of ['openai-completions', 'openai-responses']) {
      const h = buildListingHeaders(api, 'secret-placeholder')
      assert.equal(h.authorization, 'Bearer secret-placeholder', api)
    }
  })

  it('sends no auth header when the key is missing or empty', () => {
    const a = buildListingHeaders('anthropic-messages', undefined)
    assert.equal('x-api-key' in a, false)
    assert.equal(a['anthropic-version'], '2023-06-01')
    const g = buildListingHeaders('google-generative-ai', undefined)
    assert.equal('x-goog-api-key' in g, false)
    const o = buildListingHeaders('openai-completions', '')
    assert.equal('authorization' in o, false)
  })

  it('adds the opencode session header only when requested', () => {
    const withSession = buildListingHeaders('openai-completions', 'k', { sessionHeader: true })
    assert.equal(withSession['x-opencode-session'], 'dsh-model-sync-listing')
    const without = buildListingHeaders('openai-completions', 'k')
    assert.equal('x-opencode-session' in without, false)
    const explicit = buildListingHeaders('openai-completions', 'k', { sessionHeader: false })
    assert.equal('x-opencode-session' in explicit, false)
  })

  it('copies only string-valued extra headers', () => {
    const h = buildListingHeaders('openai-completions', 'k', {
      extra: { 'x-tenant': 't1', 'x-count': 3, 'x-flag': true, 'x-nil': null, 'x-obj': {} },
    })
    assert.equal(h['x-tenant'], 't1')
    assert.equal('x-count' in h, false)
    assert.equal('x-flag' in h, false)
    assert.equal('x-nil' in h, false)
    assert.equal('x-obj' in h, false)
  })

  it('sets user-agent only when provided', () => {
    assert.equal(buildListingHeaders('openai-completions', 'k', { userAgent: 'my-agent/1' })['user-agent'], 'my-agent/1')
    assert.equal('user-agent' in buildListingHeaders('openai-completions', 'k'), false)
  })
})

describe('parseLiveListing (standard shape)', () => {
  it('parses the enriched opencode-style entry and maps chat-completions', () => {
    const cores = parseLiveListing('openai-completions', { data: [enrichedEntry()] })
    assert.equal(cores.length, 1)
    assert.deepEqual(cores[0], {
      id: 'enriched-model',
      name: 'Enriched Model',
      contextWindow: 128000,
      maxTokens: 8192,
      input: ['text', 'image'],
      type: 'chat',
      apiGroup: { api: 'openai-completions', baseURL: 'https://enriched.example/v1' },
    })
  })

  it('prefers recommended_api over insertion order in the api map', () => {
    const entry = enrichedEntry({
      recommended_api: 'anthropic-messages',
      api: {
        'chat-completions': { base_url: 'https://enriched.example/v1' },
        'anthropic-messages': { baseURL: 'https://enriched.example/anthropic' },
      },
    })
    const [core] = parseLiveListing('openai-completions', { data: [entry] })
    assert.deepEqual(core.apiGroup, { api: 'anthropic-messages', baseURL: 'https://enriched.example/anthropic' })
  })

  it('falls back to api map order and skips slots without a base URL', () => {
    const entry = enrichedEntry({
      recommended_api: undefined,
      api: {
        'unknown-protocol': { base_url: 'https://ignored.example/v1' },
        'chat-completions': {},
        'openai-responses': { base_url: 'https://enriched.example/responses' },
      },
    })
    const [core] = parseLiveListing('openai-completions', { data: [entry] })
    assert.deepEqual(core.apiGroup, { api: 'openai-responses', baseURL: 'https://enriched.example/responses' })
  })

  it('omits apiGroup when no api slot maps to a listable protocol', () => {
    const entry = enrichedEntry({ api: { 'weird-api': { base_url: 'https://x.example/v1' } } })
    const [core] = parseLiveListing('openai-completions', { data: [entry] })
    assert.equal('apiGroup' in core, false)
  })

  it('parses the pure id shape', () => {
    const cores = parseLiveListing('openai-completions', { data: [{ id: 'bare-model' }, { id: 'other/model:1' }] })
    assert.deepEqual(cores, [
      { id: 'bare-model', name: 'bare-model' },
      { id: 'other/model:1', name: 'other/model:1' },
    ])
  })

  it('parses the models-map shape with the key winning over the entry id', () => {
    const cores = parseLiveListing('openai-completions', {
      models: {
        'key-id': { id: 'entry-id', name: 'Key Name' },
        'second-key': { name: 'Second' },
      },
    })
    assert.deepEqual(cores.map((c) => c.id), ['key-id', 'second-key'])
    assert.equal(cores[0].name, 'Key Name')
  })

  it('falls back to the entry id when the map key is unusable', () => {
    const cores = parseLiveListing('openai-completions', {
      models: { 'bad//key': { id: 'good-id' }, 'also-bad key': { id: 'good-2' } },
    })
    assert.deepEqual(cores.map((c) => c.id), ['good-id', 'good-2'])
  })

  it('skips non-object values in the models map and rows without an id', () => {
    const cores = parseLiveListing('openai-completions', {
      models: { 'a-model': { id: 'a-model' }, 'junk': 'nope', 'list': [1] },
    })
    assert.deepEqual(cores.map((c) => c.id), ['a-model'])
    const cores2 = parseLiveListing('openai-completions', { data: [{ name: 'no id' }, null, 'junk', { id: 'ok' }] })
    assert.deepEqual(cores2.map((c) => c.id), ['ok'])
  })

  it('throws when the body has neither data array nor models object', () => {
    assert.throws(() => parseLiveListing('openai-completions', {}), /neither/)
    assert.throws(() => parseLiveListing('openai-completions', null), /neither/)
    assert.throws(() => parseLiveListing('openai-completions', { data: 'nope' }), /neither/)
  })

  it('parses the anthropic-native shape', () => {
    const cores = parseLiveListing('anthropic-messages', {
      data: [{
        id: 'claude-test',
        display_name: 'Claude Test',
        max_input_tokens: 200000,
        max_tokens: 8192,
        created_at: '2026-01-01T00:00:00Z',
      }],
    })
    assert.deepEqual(cores, [{
      id: 'claude-test',
      name: 'Claude Test',
      contextWindow: 200000,
      maxTokens: 8192,
    }])
  })

  it('reads the capacity candidate chains in order', () => {
    const [a] = parseLiveListing('openai-completions', {
      data: [{ id: 'm', context_window: 100, context_length: 200, max_output_tokens: 10, max_completion_tokens: 99 }],
    })
    assert.equal(a.contextWindow, 100)
    assert.equal(a.maxTokens, 10)
    const [b] = parseLiveListing('openai-completions', {
      data: [{ id: 'm', contextLength: 300, maxTokens: 12 }],
    })
    assert.equal(b.contextWindow, undefined)
    assert.equal(b.maxTokens, 12)
  })

  it('uses top_provider.max_completion_tokens as the last maxTokens candidate', () => {
    const [core] = parseLiveListing('openai-completions', {
      data: [{ id: 'm', top_provider: { max_completion_tokens: 4096 } }],
    })
    assert.equal(core.maxTokens, 4096)
    const [preferred] = parseLiveListing('openai-completions', {
      data: [{ id: 'm', max_tokens: 2048, top_provider: { max_completion_tokens: 4096 } }],
    })
    assert.equal(preferred.maxTokens, 2048)
  })

  it('accepts displayName and inputModalities fallbacks', () => {
    const [core] = parseLiveListing('openai-completions', {
      data: [{ id: 'm', displayName: 'Shown Name', inputModalities: ['text', 'image/png'] }],
    })
    assert.equal(core.name, 'Shown Name')
    assert.deepEqual(core.input, ['text', 'image'])
  })
})

describe('parseLiveListing (non-chat filtering)', () => {
  it('skips entries whose type is not chat', () => {
    const cores = parseLiveListing('openai-completions', {
      data: [
        { id: 'embedder', type: 'embedding' },
        { id: 'decider', type: 'decision' },
        { id: 'chatter', type: 'chat' },
        { id: 'untyped' },
      ],
    })
    assert.deepEqual(cores.map((c) => c.id), ['chatter', 'untyped'])
  })

  it('skips entries whose modalities.output has no text', () => {
    const cores = parseLiveListing('openai-completions', {
      data: [
        { id: 'image-only', modalities: { input: ['text'], output: ['image'] } },
        { id: 'text-out', modalities: { input: ['text'], output: ['text'] } },
        { id: 'mime-out', modalities: { input: ['text'], output: ['text/plain'] } },
        { id: 'no-output-field', modalities: { input: ['text'] } },
        { id: 'empty-output', modalities: { input: ['text'], output: [] } },
      ],
    })
    assert.deepEqual(cores.map((c) => c.id), ['text-out', 'mime-out', 'no-output-field', 'empty-output'])
  })
})

describe('parseLiveListing (google)', () => {
  it('parses google entries and strips the models/ prefix', () => {
    const cores = parseLiveListing('google-generative-ai', { models: [googleEntry()] })
    assert.deepEqual(cores, [{
      id: 'gemini-test',
      name: 'Gemini Test',
      contextWindow: 1000000,
      maxTokens: 8192,
    }])
  })

  it('skips entries whose generation methods lack generateContent', () => {
    const cores = parseLiveListing('google-generative-ai', {
      models: [
        googleEntry({ name: 'models/embed-only', supportedGenerationMethods: ['embedContent'] }),
        googleEntry({ name: 'models/gen-ok', supportedGenerationMethods: ['generateContent'] }),
        googleEntry({ name: 'models/no-methods', supportedGenerationMethods: undefined }),
        googleEntry({ name: 'models/empty-methods', supportedGenerationMethods: [] }),
      ],
    })
    assert.deepEqual(cores.map((c) => c.id), ['gen-ok', 'no-methods', 'empty-methods'])
  })

  it('falls back to title when displayName is absent', () => {
    const [core] = parseLiveListing('google-generative-ai', {
      models: [googleEntry({ displayName: undefined, title: 'Titled Model' })],
    })
    assert.equal(core.name, 'Titled Model')
    assert.equal(core.id, 'gemini-test')
  })

  it('falls back to the id when neither displayName nor title exists', () => {
    const [core] = parseLiveListing('google-generative-ai', {
      models: [googleEntry({ displayName: undefined, title: undefined })],
    })
    assert.equal(core.name, 'gemini-test')
  })

  it('keeps names without the models/ prefix and skips unusable entries', () => {
    const cores = parseLiveListing('google-generative-ai', {
      models: [
        googleEntry({ name: 'bare-name' }),
        googleEntry({ name: 'models/' }),
        googleEntry({ name: undefined }),
        null,
        'junk',
      ],
    })
    assert.deepEqual(cores.map((c) => c.id), ['bare-name'])
  })

  it('throws when the google body has no models array', () => {
    assert.throws(() => parseLiveListing('google-generative-ai', {}), /no "models" array/)
    assert.throws(() => parseLiveListing('google-generative-ai', { models: {} }), /no "models" array/)
  })
})

describe('parseModelsDevProvider', () => {
  it('parses a provider map into cores keyed by model id', () => {
    const out = parseModelsDevProvider({
      models: {
        'dev-model': modelsDevEntry(),
        'bare': { name: 'Bare Dev' },
      },
    })
    assert.equal(out instanceof Map, true)
    assert.deepEqual(out.get('dev-model'), {
      id: 'dev-model',
      name: 'Dev Model',
      contextWindow: 64000,
      maxTokens: 4096,
      input: ['text', 'image'],
      type: 'chat',
    })
    assert.deepEqual(out.get('bare'), { id: 'bare', name: 'Bare Dev' })
  })

  it('prefers the map key over the entry id', () => {
    const out = parseModelsDevProvider({ models: { 'key-id': modelsDevEntry({ id: 'entry-id' }) } })
    assert.deepEqual([...out.keys()], ['key-id'])
    assert.equal(out.get('key-id').id, 'key-id')
  })

  it('skips deprecated, non-chat and non-text-output entries', () => {
    const out = parseModelsDevProvider({
      models: {
        'old': modelsDevEntry({ status: 'deprecated' }),
        'embedder': modelsDevEntry({ type: 'embedding' }),
        'img-out': modelsDevEntry({ modalities: { input: ['text'], output: ['image'] } }),
        'live': modelsDevEntry({ status: 'active' }),
      },
    })
    assert.deepEqual([...out.keys()], ['live'])
  })

  it('drops zero limits instead of emitting zero capacities', () => {
    const out = parseModelsDevProvider({
      models: { 'zeroed': modelsDevEntry({ limit: { context: 0, output: 0 } }) },
    })
    const core = out.get('zeroed')
    assert.equal('contextWindow' in core, false)
    assert.equal('maxTokens' in core, false)
  })

  it('returns an empty map for missing or malformed providers', () => {
    assert.equal(parseModelsDevProvider(undefined).size, 0)
    assert.equal(parseModelsDevProvider(null).size, 0)
    assert.equal(parseModelsDevProvider({}).size, 0)
    assert.equal(parseModelsDevProvider({ models: 'nope' }).size, 0)
    assert.equal(parseModelsDevProvider({ models: { 'bad': null, 'also-bad': 'x' } }).size, 0)
  })
})
