import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  mergeRouteModels,
  syncTrustworthy,
  groupCustomCores,
  customRouteKey,
  customRowId,
  CUSTOM_ROW_ID_PREFIX,
  entriesEqual,
  coreFieldsOf,
} from '../src/merge.js'
import { makeCore, makeExisting } from './fixtures.mjs'

describe('mergeRouteModels survivors', () => {
  it('keeps extension fields and hand-tuned capacities when upstream omits them', () => {
    const existing = [makeExisting({
      name: 'Hand Name',
      contextWindow: 111111,
      maxTokens: 2222,
      reasoningEfforts: [{ value: 'low' }, { value: 'high' }],
      compat: { supportsReasoningEffort: true },
      input: ['text'],
    })]
    const upstream = [makeCore({ name: 'model-a' })]
    const { entries, addedIds, removedIds } = mergeRouteModels({ existing, upstream })
    assert.deepEqual(entries, [{
      id: 'model-a',
      name: 'Hand Name',
      contextWindow: 111111,
      maxTokens: 2222,
      reasoningEfforts: [{ value: 'low' }, { value: 'high' }],
      compat: { supportsReasoningEffort: true },
      input: ['text'],
    }])
    assert.deepEqual(addedIds, [])
    assert.deepEqual(removedIds, [])
  })

  it('upstream-reported core fields overwrite the survivor', () => {
    const existing = [makeExisting({ name: 'Old', contextWindow: 1, maxTokens: 2, input: ['text'] })]
    const upstream = [makeCore({ name: 'Fresh Name', contextWindow: 999, maxTokens: 88, input: ['text', 'image'] })]
    const { entries } = mergeRouteModels({ existing, upstream })
    assert.deepEqual(entries, [{
      id: 'model-a', name: 'Fresh Name', contextWindow: 999, maxTokens: 88, input: ['text', 'image'],
    }])
  })

  it('a core name equal to the id never clobbers a hand-tuned name', () => {
    const existing = [makeExisting({ name: 'Curated' })]
    const { entries } = mergeRouteModels({ existing, upstream: [makeCore()] })
    assert.equal(entries[0].name, 'Curated')
  })

  it('fills a missing name from the core when the entry has none', () => {
    const existing = [{ id: 'model-a' }]
    const { entries } = mergeRouteModels({ existing, upstream: [makeCore()] })
    assert.equal(entries[0].name, 'model-a')
  })

  it('does not mutate the existing entry objects', () => {
    const prior = makeExisting({ name: 'Before' })
    const { entries } = mergeRouteModels({
      existing: [prior],
      upstream: [makeCore({ name: 'After', contextWindow: 5 })],
    })
    assert.equal(prior.name, 'Before')
    assert.equal('contextWindow' in prior, false)
    assert.notEqual(entries[0], prior)
  })
})

describe('mergeRouteModels additions, removals and skips', () => {
  it('adds a new id when canAddNew is true', () => {
    const { entries, addedIds, skippedNewIds } = mergeRouteModels({
      existing: [],
      upstream: [makeCore({ name: 'New One', contextWindow: 10 })],
      canAddNew: true,
    })
    assert.deepEqual(entries, [{ id: 'model-a', name: 'New One', contextWindow: 10 }])
    assert.deepEqual(addedIds, ['model-a'])
    assert.deepEqual(skippedNewIds, [])
  })

  it('adds a catalog-known new id even when canAddNew is false', () => {
    const { entries, addedIds, skippedNewIds } = mergeRouteModels({
      existing: [],
      upstream: [makeCore()],
      catalogIds: new Set(['model-a']),
      canAddNew: false,
    })
    assert.deepEqual(entries.map((e) => e.id), ['model-a'])
    assert.deepEqual(addedIds, ['model-a'])
    assert.deepEqual(skippedNewIds, [])
  })

  it('skips an unknown new id when canAddNew is false and the catalog does not know it', () => {
    const core = makeCore({ apiGroup: { api: 'openai-completions', baseURL: 'https://x.example/v1' } })
    const { entries, skippedNewIds, skippedCores } = mergeRouteModels({
      existing: [],
      upstream: [core],
      catalogIds: new Set(['someone-else']),
      canAddNew: false,
    })
    assert.deepEqual(entries, [])
    assert.deepEqual(skippedNewIds, ['model-a'])
    assert.deepEqual(skippedCores, [core])
  })

  it('skips new ids when canAddNew is false and catalogIds is null', () => {
    const { entries, skippedNewIds } = mergeRouteModels({
      existing: [],
      upstream: [makeCore()],
      catalogIds: null,
      canAddNew: false,
    })
    assert.deepEqual(entries, [])
    assert.deepEqual(skippedNewIds, ['model-a'])
  })

  it('evicts a surviving entry that the catalog does not know into the skipped path', () => {
    const existing = [makeExisting({ id: 'outsider', name: 'Outsider Hand' })]
    const core = makeCore({ id: 'outsider', name: 'Outsider Upstream', apiGroup: { api: 'openai-completions', baseURL: 'https://example.com/v1' } })
    const { entries, skippedNewIds, skippedCores, removedIds } = mergeRouteModels({
      existing,
      upstream: [core],
      catalogIds: new Set(['known-a']),
      canAddNew: false,
    })
    assert.deepEqual(entries, [])
    assert.deepEqual(skippedNewIds, ['outsider'])
    assert.deepEqual(skippedCores, [core])
    assert.deepEqual(removedIds, ['outsider'])
  })

  it('keeps a catalog outsider inline when its core has no apiGroup to relocate it with', () => {
    const existing = [makeExisting({ id: 'outsider', name: 'Outsider Hand' })]
    const { entries, skippedNewIds } = mergeRouteModels({
      existing,
      upstream: [makeCore({ id: 'outsider', name: 'Outsider Upstream' })],
      catalogIds: new Set(['known-a']),
      canAddNew: false,
    })
    assert.deepEqual(entries.map((e) => e.id), ['outsider'])
    assert.deepEqual(skippedNewIds, [])
  })

  it('keeps surviving entries when catalogIds is null even if canAddNew is false', () => {
    const existing = [makeExisting({ id: 'outsider', name: 'Outsider Hand' })]
    const { entries, skippedNewIds } = mergeRouteModels({
      existing,
      upstream: [makeCore({ id: 'outsider', name: 'Upstream Name' })],
      catalogIds: null,
      canAddNew: false,
    })
    assert.deepEqual(entries.map((e) => e.id), ['outsider'])
    assert.equal(entries[0].name, 'Upstream Name')
    assert.deepEqual(skippedNewIds, [])
  })

  it('keeps a catalog-known survivor inline on a multi-protocol route', () => {
    const existing = [makeExisting({ id: 'known-a' })]
    const { entries, skippedNewIds } = mergeRouteModels({
      existing,
      upstream: [makeCore({ id: 'known-a' })],
      catalogIds: new Set(['known-a']),
      canAddNew: false,
    })
    assert.deepEqual(entries.map((e) => e.id), ['known-a'])
    assert.deepEqual(skippedNewIds, [])
  })

  it('reports ids the upstream dropped as removed', () => {
    const existing = [makeExisting({ id: 'gone' }), makeExisting({ id: 'kept' })]
    const { entries, removedIds } = mergeRouteModels({
      existing,
      upstream: [makeCore({ id: 'kept' })],
    })
    assert.deepEqual(entries.map((e) => e.id), ['kept'])
    assert.deepEqual(removedIds, ['gone'])
  })

  it('orders survivors in existing order, then additions in upstream order', () => {
    const existing = [makeExisting({ id: 'b-model' }), makeExisting({ id: 'a-model' })]
    const upstream = [
      makeCore({ id: 'a-model' }),
      makeCore({ id: 'z-new' }),
      makeCore({ id: 'b-model' }),
      makeCore({ id: 'y-new' }),
    ]
    const { entries } = mergeRouteModels({ existing, upstream })
    assert.deepEqual(entries.map((e) => e.id), ['b-model', 'a-model', 'z-new', 'y-new'])
  })
})

describe('mergeRouteModels duplicates', () => {
  it('lets the first upstream duplicate win', () => {
    const { entries } = mergeRouteModels({
      existing: [],
      upstream: [
        makeCore({ name: 'First', contextWindow: 1 }),
        makeCore({ name: 'Second', contextWindow: 2 }),
      ],
    })
    assert.deepEqual(entries, [{ id: 'model-a', name: 'First', contextWindow: 1 }])
  })

  it('keeps only the first existing duplicate', () => {
    const existing = [
      makeExisting({ name: 'First Entry', tag: 'first' }),
      makeExisting({ name: 'Second Entry', tag: 'second' }),
    ]
    const { entries, removedIds } = mergeRouteModels({
      existing,
      upstream: [makeCore({ name: 'model-a' })],
    })
    assert.equal(entries.length, 1)
    assert.equal(entries[0].tag, 'first')
    assert.equal(entries[0].name, 'First Entry')
    assert.deepEqual(removedIds, [])
  })

  it('ignores malformed existing and upstream rows', () => {
    const { entries } = mergeRouteModels({
      existing: [null, 'junk', { name: 'no id' }, makeExisting()],
      upstream: [null, { name: 'no id' }, makeCore()],
    })
    assert.deepEqual(entries.map((e) => e.id), ['model-a'])
  })
})

describe('syncTrustworthy', () => {
  it('never trusts an empty upstream', () => {
    assert.equal(syncTrustworthy(0, 0), false)
    assert.equal(syncTrustworthy(10, 0), false)
    assert.equal(syncTrustworthy(10, -1), false)
    assert.equal(syncTrustworthy(3, 0), false)
  })

  it('trusts any non-empty upstream below four existing models', () => {
    assert.equal(syncTrustworthy(0, 1), true)
    assert.equal(syncTrustworthy(1, 1), true)
    assert.equal(syncTrustworthy(3, 1), true)
  })

  it('enforces the 40 percent floor at and above four existing models', () => {
    assert.equal(syncTrustworthy(4, 1), false)
    assert.equal(syncTrustworthy(4, 2), true)
    assert.equal(syncTrustworthy(5, 1), false)
    assert.equal(syncTrustworthy(5, 2), true)
    assert.equal(syncTrustworthy(10, 3), false)
    assert.equal(syncTrustworthy(10, 4), true)
    assert.equal(syncTrustworthy(100, 39), false)
    assert.equal(syncTrustworthy(100, 40), true)
  })
})

describe('customRouteKey and customRowId', () => {
  it('maps the four known protocols to their slugs', () => {
    assert.equal(customRouteKey('opencode-go', 'openai-completions'), 'opencode-go-openai')
    assert.equal(customRouteKey('opencode-go', 'anthropic-messages'), 'opencode-go-anthropic')
    assert.equal(customRouteKey('opencode-go', 'openai-responses'), 'opencode-go-responses')
    assert.equal(customRouteKey('google', 'google-generative-ai'), 'google-google')
  })

  it('slugifies unknown protocols and provider ids', () => {
    assert.equal(customRouteKey('My Provider!', 'Some_New API'), 'my-provider-some-new-api')
    assert.equal(customRouteKey('--Weird__Name--', 'openai-completions'), 'weird-name-openai')
  })

  it('prefixes row ids with model-sync-', () => {
    assert.equal(CUSTOM_ROW_ID_PREFIX, 'model-sync-')
    assert.equal(customRowId('opencode-go', 'openai-completions'), 'model-sync-opencode-go-openai')
    assert.equal(customRowId('opencode-go', 'anthropic-messages'), 'model-sync-opencode-go-anthropic')
  })
})

describe('groupCustomCores', () => {
  const g = (id, api, baseURL, extra = {}) => makeCore({ id, apiGroup: { api, baseURL }, ...extra })

  it('groups by (api, baseURL) and keeps cores in input order', () => {
    const groups = groupCustomCores('prov', [
      g('m1', 'openai-completions', 'https://a.example/v1'),
      g('m2', 'openai-completions', 'https://b.example/v1'),
      g('m3', 'openai-completions', 'https://a.example/v1'),
    ])
    assert.equal(groups.length, 2)
    const a = groups.find((x) => x.baseURL === 'https://a.example/v1')
    assert.deepEqual(a.cores.map((c) => c.id), ['m1', 'm3'])
  })

  it('sorts groups deterministically by api then baseURL', () => {
    const groups = groupCustomCores('prov', [
      g('m1', 'openai-completions', 'https://b.example/v1'),
      g('m2', 'anthropic-messages', 'https://a.example/v1'),
      g('m3', 'openai-completions', 'https://a.example/v1'),
    ])
    assert.deepEqual(groups.map((x) => [x.api, x.baseURL]), [
      ['anthropic-messages', 'https://a.example/v1'],
      ['openai-completions', 'https://a.example/v1'],
      ['openai-completions', 'https://b.example/v1'],
    ])
  })

  it('skips cores without an apiGroup', () => {
    const groups = groupCustomCores('prov', [
      makeCore({ id: 'plain' }),
      g('grouped', 'openai-completions', 'https://a.example/v1'),
    ])
    assert.deepEqual(groups.map((x) => x.cores.map((c) => c.id)), [['grouped']])
    assert.deepEqual(groupCustomCores('prov', [makeCore()]), [])
    assert.deepEqual(groupCustomCores('prov', []), [])
  })

  it('reduces cores to entry fields and stamps routeKey and rowId', () => {
    const groups = groupCustomCores('opencode-go', [
      g('m1', 'openai-completions', 'https://a.example/v1', {
        name: 'Model One', contextWindow: 100, type: 'chat',
      }),
    ])
    assert.equal(groups[0].routeKey, 'opencode-go-openai')
    assert.equal(groups[0].rowId, 'model-sync-opencode-go-openai')
    assert.deepEqual(groups[0].cores, [{ id: 'm1', name: 'Model One', contextWindow: 100 }])
  })
})

describe('entriesEqual and coreFieldsOf', () => {
  it('entriesEqual treats null and undefined as empty lists', () => {
    assert.equal(entriesEqual([], []), true)
    assert.equal(entriesEqual(null, []), true)
    assert.equal(entriesEqual(undefined, undefined), true)
    assert.equal(entriesEqual(null, [makeExisting()]), false)
  })

  it('entriesEqual is a deep JSON comparison', () => {
    assert.equal(entriesEqual([makeExisting()], [makeExisting()]), true)
    assert.equal(entriesEqual([makeExisting({ extra: 1 })], [makeExisting()]), false)
    assert.equal(entriesEqual([{ id: 'a', n: { x: 1 } }], [{ n: { x: 1 }, id: 'a' }]), true)
  })

  it('coreFieldsOf copies only entry-carried fields', () => {
    assert.deepEqual(
      coreFieldsOf(makeCore({ contextWindow: 1, maxTokens: 2, input: ['text'], type: 'chat', apiGroup: { api: 'x', baseURL: 'y' } })),
      { name: 'model-a', contextWindow: 1, maxTokens: 2, input: ['text'] },
    )
    assert.deepEqual(coreFieldsOf(makeCore()), { name: 'model-a' })
  })
})
