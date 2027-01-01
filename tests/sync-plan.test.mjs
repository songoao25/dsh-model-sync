import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { resolvePlan, dirNativeAuthNames } from '../src/sync.js'
import { PROVIDER_TABLE } from '../src/provider-table.generated.js'

const CFG = {}

describe('resolvePlan catalog routes', () => {
  it('plans a single-protocol catalog route (openai) as protocol live with canAddNew', () => {
    const table = PROVIDER_TABLE.openai
    const plan = resolvePlan('openai', {}, undefined, CFG)
    assert.equal(plan.isCatalog, true)
    assert.equal(plan.liveMode, 'protocol')
    assert.equal(plan.canAddNew, true)
    assert.equal(plan.multiProtocol, false)
    assert.equal(plan.listingApi, table.listingApi)
    assert.equal(plan.listingBaseURL, table.listingBaseURL)
    assert.equal(plan.devId, table.modelsDev)
    assert.equal(plan.sessionHeader, false)
  })

  it('plans opencode-go as multi-protocol manual with table listing and session header', () => {
    const table = PROVIDER_TABLE['opencode-go']
    const plan = resolvePlan('opencode-go', {}, undefined, CFG)
    assert.equal(plan.isCatalog, true)
    assert.equal(plan.liveMode, 'manual')
    assert.equal(plan.canAddNew, false)
    assert.equal(plan.multiProtocol, true)
    assert.equal(plan.listingApi, 'openai-completions')
    assert.equal(plan.listingBaseURL, table.listingBaseURL)
    assert.equal(plan.sessionHeader, true)
    assert.equal(plan.devId, 'opencode-go')
    assert.deepEqual(plan.envHints, table.envHints)
  })

  it('lets a profile api declaration flip canAddNew on a multi-protocol route', () => {
    const plan = resolvePlan('opencode-go', { api: 'anthropic-messages' }, undefined, CFG)
    assert.equal(plan.canAddNew, true)
    assert.equal(plan.listingApi, 'anthropic-messages')
    assert.equal(plan.listingBaseURL, PROVIDER_TABLE['opencode-go'].listingBaseURL)
    assert.equal(plan.liveMode, 'manual')
  })

  it('lets profile baseURL override the catalog listing base', () => {
    const plan = resolvePlan('opencode-go', { baseURL: 'https://custom.example/v1' }, undefined, CFG)
    assert.equal(plan.listingBaseURL, 'https://custom.example/v1')
    assert.equal(plan.listingApi, 'openai-completions')
  })

  it('falls back to the directory base URL when the table has none', () => {
    const plan = resolvePlan('amazon-bedrock', {}, { defaultBaseURL: 'https://bedrock.example/v1' }, CFG)
    assert.equal(plan.isCatalog, true)
    assert.equal(plan.listingBaseURL, 'https://bedrock.example/v1')
    assert.equal(plan.liveMode, 'none')
    const plan2 = resolvePlan('amazon-bedrock', {}, { baseUrl: 'https://bedrock2.example/v1' }, CFG)
    assert.equal(plan2.listingBaseURL, 'https://bedrock2.example/v1')
  })

  it('disables live listing for a non-listable profile api', () => {
    const plan = resolvePlan('openai', { api: 'some-weird-protocol' }, undefined, CFG)
    assert.equal(plan.liveMode, 'none')
    assert.equal(plan.canAddNew, true)
  })

  it('flags models.dev alias-only providers', () => {
    const plan = resolvePlan('fireworks', {}, undefined, CFG)
    assert.equal(plan.devId, 'fireworks-ai')
    assert.equal(plan.devAliasOnly, true)
    const plain = resolvePlan('opencode-go', {}, undefined, CFG)
    assert.equal(plain.devAliasOnly, false)
  })

  it('nulls devId when modelsDev is disabled in config', () => {
    const plan = resolvePlan('opencode-go', {}, undefined, { modelsDev: false })
    assert.equal(plan.devId, null)
    const enabled = resolvePlan('opencode-go', {}, undefined, { modelsDev: true })
    assert.equal(enabled.devId, 'opencode-go')
    const absent = resolvePlan('opencode-go', {}, undefined, undefined)
    assert.equal(absent.devId, 'opencode-go')
  })

  it('plans openai-codex with no live source and no dev catalog', () => {
    const plan = resolvePlan('openai-codex', { apiKeyEnv: 'FAKE_CODEX_ENV' }, undefined, CFG)
    assert.equal(plan.isCatalog, true)
    assert.equal(plan.liveMode, 'none')
    assert.equal(plan.devId, null)
    assert.equal(plan.listingApi, undefined)
    assert.equal(plan.listingBaseURL, undefined)
  })
})

describe('resolvePlan hand-written routes', () => {
  it('plans a hand-written api+baseURL route as protocol live', () => {
    const plan = resolvePlan('my-custom', { api: 'openai-completions', baseURL: 'https://mine.example/v1' }, undefined, CFG)
    assert.equal(plan.isCatalog, false)
    assert.equal(plan.liveMode, 'protocol')
    assert.equal(plan.canAddNew, true)
    assert.equal(plan.listingApi, 'openai-completions')
    assert.equal(plan.listingBaseURL, 'https://mine.example/v1')
    assert.equal(plan.devId, null)
    assert.equal(plan.sessionHeader, false)
    assert.deepEqual(plan.envHints, [])
  })

  it('plans a hand-written route without baseURL as live none', () => {
    const plan = resolvePlan('my-custom', { api: 'openai-completions' }, undefined, CFG)
    assert.equal(plan.isCatalog, false)
    assert.equal(plan.liveMode, 'none')
    assert.equal(plan.listingBaseURL, undefined)
  })

  it('defaults the listing api to openai-completions for hand-written routes', () => {
    const plan = resolvePlan('my-custom', { baseURL: 'https://mine.example/v1' }, undefined, CFG)
    assert.equal(plan.listingApi, 'openai-completions')
    assert.equal(plan.liveMode, 'protocol')
  })

  it('plans a hand-written route with a non-listable api as live none', () => {
    const plan = resolvePlan('my-custom', { api: 'weird-protocol', baseURL: 'https://mine.example/v1' }, undefined, CFG)
    assert.equal(plan.liveMode, 'none')
    assert.equal(plan.canAddNew, true)
  })

  it('treats a declared directory entry as hand-written even for catalog keys', () => {
    const plan = resolvePlan('openai', { api: 'openai-completions', baseURL: 'https://mine.example/v1' }, { declared: true }, CFG)
    assert.equal(plan.isCatalog, false)
    assert.equal(plan.liveMode, 'protocol')
    assert.equal(plan.devId, null)
  })

  it('treats an explicitly undeclared catalog entry as catalog', () => {
    const plan = resolvePlan('openai', {}, { declared: false }, CFG)
    assert.equal(plan.isCatalog, true)
    assert.equal(plan.liveMode, 'protocol')
  })

  it('falls back to the hand-written plan for unknown keys even when undeclared', () => {
    const plan = resolvePlan('totally-unknown', {}, { declared: false }, CFG)
    assert.equal(plan.isCatalog, false)
    assert.equal(plan.liveMode, 'none')
    assert.equal(plan.devId, null)
  })

  it('needs a profile api and baseURL for an unknown provider (no runtime derivation)', () => {
    const plan = resolvePlan('new-catalog-provider', {}, { declared: false, defaultBaseURL: 'https://new.example/v1' }, CFG)
    assert.equal(plan.isCatalog, false)
    assert.equal(plan.liveMode, 'none')
    assert.equal(plan.devId, null)
    const explicit = resolvePlan('new-catalog-provider', { api: 'openai-completions', baseURL: 'https://new.example/v1' }, { declared: false }, CFG)
    assert.equal(explicit.liveMode, 'protocol')
    assert.equal(explicit.listingApi, 'openai-completions')
  })

  it('tolerates missing profile pieces', () => {
    const plan = resolvePlan('my-custom', null, null, CFG)
    assert.equal(plan.isCatalog, false)
    assert.equal(plan.liveMode, 'none')
    assert.equal(plan.listingApi, 'openai-completions')
  })
})

describe('dirNativeAuthNames', () => {
  it('collects env-looking names from the three auth fields', () => {
    const names = dirNativeAuthNames({
      nativeAuth: { envVar: 'MY_API_KEY' },
      authEnvVars: ['OTHER_KEY_1'],
      envVars: { nested: ['THIRD_KEY'] },
    })
    assert.deepEqual(names, ['MY_API_KEY', 'OTHER_KEY_1', 'THIRD_KEY'])
  })

  it('recurses through nested objects and arrays within the depth cap', () => {
    const names = dirNativeAuthNames({
      nativeAuth: { a: { b: 'DEEP_KEY' }, list: [['LIST_KEY']] },
    })
    assert.deepEqual(names, ['DEEP_KEY', 'LIST_KEY'])
  })

  it('stops recursing beyond depth three', () => {
    const names = dirNativeAuthNames({
      nativeAuth: { a: { b: { c: { d: 'TOO_DEEP_KEY' } } } },
    })
    assert.deepEqual(names, [])
  })

  it('only matches fully env-looking strings', () => {
    const names = dirNativeAuthNames({
      nativeAuth: ['lower_key', 'Mixed_Case', 'AB', '1STARTS_DIGIT', 'has-dash', 'GOOD_KEY_2', 'A1_'],
    })
    assert.deepEqual(names, ['GOOD_KEY_2', 'A1_'])
  })

  it('deduplicates while preserving first-seen order', () => {
    const names = dirNativeAuthNames({
      authEnvVars: ['FIRST_KEY', 'SECOND_KEY'],
      envVars: ['SECOND_KEY', 'THIRD_KEY', 'FIRST_KEY'],
    })
    assert.deepEqual(names, ['FIRST_KEY', 'SECOND_KEY', 'THIRD_KEY'])
  })

  it('caps the result at six names', () => {
    const many = ['KEY_ONE', 'KEY_TWO', 'KEY_THREE', 'KEY_FOUR', 'KEY_FIVE', 'KEY_SIXE', 'KEY_SEVEN', 'KEY_EIGHT']
    const names = dirNativeAuthNames({ nativeAuth: many })
    assert.deepEqual(names, many.slice(0, 6))
  })

  it('ignores other fields and non-string leaves', () => {
    assert.deepEqual(dirNativeAuthNames({ other: 'IGNORED_KEY', nativeAuth: [42, null, true] }), [])
  })

  it('returns an empty list for non-plain entries', () => {
    assert.deepEqual(dirNativeAuthNames(undefined), [])
    assert.deepEqual(dirNativeAuthNames(null), [])
    assert.deepEqual(dirNativeAuthNames('string'), [])
    assert.deepEqual(dirNativeAuthNames(['A_KEY']), [])
    assert.deepEqual(dirNativeAuthNames(42), [])
  })
})
