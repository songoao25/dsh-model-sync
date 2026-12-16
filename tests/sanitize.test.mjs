import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  sanitizeModelId,
  sanitizeName,
  saneCapacity,
  normalizeInputModalities,
  isChatType,
  sanitizeCore,
  jsonEqual,
} from '../src/sanitize.js'

describe('sanitizeModelId', () => {
  it('accepts plain ids and ids with slash, colon and @', () => {
    assert.equal(sanitizeModelId('gpt-5'), 'gpt-5')
    assert.equal(sanitizeModelId('openai/gpt-5'), 'openai/gpt-5')
    assert.equal(sanitizeModelId('meta-llama/Llama-3.1-8B'), 'meta-llama/Llama-3.1-8B')
    assert.equal(sanitizeModelId('model:v1'), 'model:v1')
    assert.equal(sanitizeModelId('model@latest'), 'model@latest')
    assert.equal(sanitizeModelId('a/b:c@d.e_f-g'), 'a/b:c@d.e_f-g')
    assert.equal(sanitizeModelId('9lives'), '9lives')
  })

  it('trims surrounding whitespace', () => {
    assert.equal(sanitizeModelId('  openai/gpt-5  '), 'openai/gpt-5')
    assert.equal(sanitizeModelId('\tmodel-a\n'), 'model-a')
  })

  it('rejects double slash and trailing slash', () => {
    assert.equal(sanitizeModelId('a//b'), undefined)
    assert.equal(sanitizeModelId('//'), undefined)
    assert.equal(sanitizeModelId('a/b/'), undefined)
    assert.equal(sanitizeModelId('a/'), undefined)
  })

  it('rejects spaces inside, leading punctuation and empty input', () => {
    assert.equal(sanitizeModelId('a b'), undefined)
    assert.equal(sanitizeModelId('a\tb'), undefined)
    assert.equal(sanitizeModelId('_abc'), undefined)
    assert.equal(sanitizeModelId('-abc'), undefined)
    assert.equal(sanitizeModelId('/abc'), undefined)
    assert.equal(sanitizeModelId(':abc'), undefined)
    assert.equal(sanitizeModelId(''), undefined)
    assert.equal(sanitizeModelId('   '), undefined)
    assert.equal(sanitizeModelId('modellé'), undefined)
  })

  it('rejects non-strings', () => {
    for (const v of [undefined, null, 123, true, {}, [], ['a']]) {
      assert.equal(sanitizeModelId(v), undefined, String(v))
    }
  })

  it('enforces the 190 character ceiling', () => {
    assert.equal(sanitizeModelId('a'.repeat(190)), 'a'.repeat(190))
    assert.equal(sanitizeModelId('a'.repeat(191)), undefined)
    assert.equal(sanitizeModelId('a'.repeat(500)), undefined)
  })
})

describe('sanitizeName', () => {
  it('collapses runs of whitespace to single spaces and trims', () => {
    assert.equal(sanitizeName('  Hello   brave\n new\t world  ', 'x'), 'Hello brave new world')
  })

  it('falls back to the id for empty, blank or non-string names', () => {
    assert.equal(sanitizeName('', 'model-a'), 'model-a')
    assert.equal(sanitizeName('   \n\t ', 'model-a'), 'model-a')
    assert.equal(sanitizeName(undefined, 'model-a'), 'model-a')
    assert.equal(sanitizeName(null, 'model-a'), 'model-a')
    assert.equal(sanitizeName(42, 'model-a'), 'model-a')
  })

  it('truncates to 200 characters', () => {
    const name = sanitizeName('a'.repeat(250), 'x')
    assert.equal(name.length, 200)
    assert.equal(name, 'a'.repeat(200))
  })
})

describe('saneCapacity', () => {
  it('accepts positive integers and floors fractions', () => {
    assert.equal(saneCapacity(128000), 128000)
    assert.equal(saneCapacity(128000.7), 128000)
    assert.equal(saneCapacity(1.9), 1)
    assert.equal(saneCapacity(1), 1)
  })

  it('rejects zero, negatives and sub-one fractions', () => {
    assert.equal(saneCapacity(0), undefined)
    assert.equal(saneCapacity(-5), undefined)
    assert.equal(saneCapacity(0.9), undefined)
    assert.equal(saneCapacity(-0.5), undefined)
  })

  it('rejects NaN, infinities and non-numbers', () => {
    assert.equal(saneCapacity(Number.NaN), undefined)
    assert.equal(saneCapacity(Number.POSITIVE_INFINITY), undefined)
    assert.equal(saneCapacity(Number.NEGATIVE_INFINITY), undefined)
    assert.equal(saneCapacity('128000'), undefined)
    assert.equal(saneCapacity(undefined), undefined)
    assert.equal(saneCapacity(null), undefined)
  })

  it('clamps to the 20,000,000 ceiling', () => {
    assert.equal(saneCapacity(20000000), 20000000)
    assert.equal(saneCapacity(20000001), 20000000)
    assert.equal(saneCapacity(1e12), 20000000)
  })
})

describe('normalizeInputModalities', () => {
  it('maps mime arrays to the text/image vocabulary', () => {
    assert.deepEqual(normalizeInputModalities(['text/plain', 'image/png']), ['text', 'image'])
    assert.deepEqual(normalizeInputModalities(['text']), ['text'])
    assert.deepEqual(normalizeInputModalities(['text/plain']), ['text'])
    assert.deepEqual(normalizeInputModalities(['image']), ['text', 'image'])
    assert.deepEqual(normalizeInputModalities(['image/jpeg']), ['text', 'image'])
  })

  it('is case-insensitive and skips non-string entries', () => {
    assert.deepEqual(normalizeInputModalities(['TEXT', 'Image/PNG']), ['text', 'image'])
    assert.deepEqual(normalizeInputModalities([123, null, 'text', {}]), ['text'])
  })

  it('accepts the { input: [...] } object form', () => {
    assert.deepEqual(normalizeInputModalities({ input: ['text', 'image/png'] }), ['text', 'image'])
    assert.deepEqual(normalizeInputModalities({ input: ['text'] }), ['text'])
  })

  it('returns undefined when nothing recognizable is present', () => {
    assert.equal(normalizeInputModalities(['audio']), undefined)
    assert.equal(normalizeInputModalities(['audio/speech', 'video/mp4']), undefined)
    assert.equal(normalizeInputModalities([]), undefined)
    assert.equal(normalizeInputModalities({ input: [] }), undefined)
    assert.equal(normalizeInputModalities('text'), undefined)
    assert.equal(normalizeInputModalities({ input: 'image' }), undefined)
    assert.equal(normalizeInputModalities(undefined), undefined)
    assert.equal(normalizeInputModalities(null), undefined)
    assert.equal(normalizeInputModalities(42), undefined)
  })
})

describe('isChatType', () => {
  it('treats absent or empty type as chat', () => {
    assert.equal(isChatType(undefined), true)
    assert.equal(isChatType(null), true)
    assert.equal(isChatType(''), true)
    assert.equal(isChatType(42), true)
  })

  it('accepts chat and unknown types', () => {
    assert.equal(isChatType('chat'), true)
    assert.equal(isChatType('language'), true)
    assert.equal(isChatType('CHAT'), true)
  })

  it('rejects the non-chat types case-insensitively', () => {
    for (const t of ['embedding', 'decision', 'image', 'speech', 'audio', 'video', 'transcription', 'moderation', 'rerank', 'classifier']) {
      assert.equal(isChatType(t), false, t)
    }
    assert.equal(isChatType('EMBEDDING'), false)
    assert.equal(isChatType(' Decision '), false)
  })
})

describe('sanitizeCore', () => {
  it('returns undefined for non-objects and unusable ids', () => {
    assert.equal(sanitizeCore(undefined), undefined)
    assert.equal(sanitizeCore(null), undefined)
    assert.equal(sanitizeCore('model-a'), undefined)
    assert.equal(sanitizeCore(42), undefined)
    assert.equal(sanitizeCore({}), undefined)
    assert.equal(sanitizeCore({ id: 'a//b' }), undefined)
    assert.equal(sanitizeCore({ id: 42 }), undefined)
  })

  it('keeps only id and name when optional fields are absent', () => {
    assert.deepEqual(sanitizeCore({ id: 'model-a' }), { id: 'model-a', name: 'model-a' })
  })

  it('normalizes a full record', () => {
    const core = sanitizeCore({
      id: 'openai/gpt-x',
      name: '  GPT   X ',
      contextWindow: 128000.9,
      maxTokens: 8192,
      input: ['text', 'image/png'],
      type: 'chat',
    })
    assert.deepEqual(core, {
      id: 'openai/gpt-x',
      name: 'GPT X',
      contextWindow: 128000,
      maxTokens: 8192,
      input: ['text', 'image'],
      type: 'chat',
    })
  })

  it('omits invalid capacities, unknown input and empty type', () => {
    const core = sanitizeCore({
      id: 'model-a',
      contextWindow: 0,
      maxTokens: 'big',
      input: ['audio'],
      type: '',
    })
    assert.deepEqual(core, { id: 'model-a', name: 'model-a' })
    const core2 = sanitizeCore({ id: 'model-a', type: 42 })
    assert.deepEqual(core2, { id: 'model-a', name: 'model-a' })
  })

  it('falls back to the id when the name is blank', () => {
    assert.equal(sanitizeCore({ id: 'model-a', name: '   ' }).name, 'model-a')
  })

  it('keeps a complete apiGroup and drops extra keys', () => {
    const core = sanitizeCore({
      id: 'model-a',
      apiGroup: { api: 'openai-completions', baseURL: 'https://x.example/v1', extra: 'drop' },
    })
    assert.deepEqual(core.apiGroup, { api: 'openai-completions', baseURL: 'https://x.example/v1' })
  })

  it('drops apiGroup when any field is missing, empty or mistyped', () => {
    const bad = [
      { baseURL: 'https://x.example/v1' },
      { api: 'openai-completions' },
      { api: '', baseURL: 'https://x.example/v1' },
      { api: 'openai-completions', baseURL: '' },
      { api: 42, baseURL: 'https://x.example/v1' },
      { api: 'openai-completions', baseURL: 42 },
      'openai-completions',
      null,
    ]
    for (const apiGroup of bad) {
      const core = sanitizeCore({ id: 'model-a', apiGroup })
      assert.equal('apiGroup' in core, false, JSON.stringify(apiGroup))
    }
  })
})

describe('jsonEqual', () => {
  it('compares primitives and null', () => {
    assert.equal(jsonEqual(1, 1), true)
    assert.equal(jsonEqual('a', 'a'), true)
    assert.equal(jsonEqual(null, null), true)
    assert.equal(jsonEqual(undefined, undefined), true)
    assert.equal(jsonEqual(1, 2), false)
    assert.equal(jsonEqual(1, '1'), false)
    assert.equal(jsonEqual(null, {}), false)
    assert.equal(jsonEqual(Number.NaN, Number.NaN), false)
  })

  it('is insensitive to object key order, recursively', () => {
    assert.equal(jsonEqual({ a: 1, b: { c: 2, d: [3] } }, { b: { d: [3], c: 2 }, a: 1 }), true)
  })

  it('is sensitive to array order and length', () => {
    assert.equal(jsonEqual([1, 2, 3], [1, 2, 3]), true)
    assert.equal(jsonEqual([1, 2], [2, 1]), false)
    assert.equal(jsonEqual([1], [1, 2]), false)
    assert.equal(jsonEqual([{ a: 1 }], [{ a: 2 }]), false)
  })

  it('rejects shape mismatches', () => {
    assert.equal(jsonEqual({ a: 1 }, { a: 1, b: 2 }), false)
    assert.equal(jsonEqual({ a: 1, b: 2 }, { a: 1 }), false)
    assert.equal(jsonEqual({ a: 1 }, { b: 1 }), false)
    assert.equal(jsonEqual([1, 2], { 0: 1, 1: 2 }), false)
    assert.equal(jsonEqual({ a: undefined }, {}), false)
    assert.equal(jsonEqual([], {}), false)
  })
})
