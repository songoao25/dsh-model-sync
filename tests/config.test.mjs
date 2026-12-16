import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeConfig } from '../src/index.js'

const DEFAULT_UA = 'dsh-model-sync/1.0 (+https://github.com/songoao25/dsh-model-sync)'

describe('sanitizeConfig defaults', () => {
  it('returns the documented defaults for empty input', () => {
    assert.deepEqual(sanitizeConfig({}), {
      enabled: true,
      intervalHours: 6,
      timeoutMs: 15000,
      retryMinutes: 10,
      routes: [],
      skipRoutes: [],
      customRows: true,
      modelsDev: true,
      userAgent: DEFAULT_UA,
    })
  })

  it('treats missing or non-object config as empty', () => {
    for (const raw of [undefined, null, 'nope', 42]) {
      const cfg = sanitizeConfig(raw)
      assert.equal(cfg.enabled, true, String(raw))
      assert.equal(cfg.intervalHours, 6, String(raw))
      assert.equal(cfg.timeoutMs, 15000, String(raw))
    }
  })
})

describe('sanitizeConfig numeric clamping', () => {
  it('clamps intervalHours into [0, 168]', () => {
    assert.equal(sanitizeConfig({ intervalHours: -3 }).intervalHours, 0)
    assert.equal(sanitizeConfig({ intervalHours: 0 }).intervalHours, 0)
    assert.equal(sanitizeConfig({ intervalHours: 24 }).intervalHours, 24)
    assert.equal(sanitizeConfig({ intervalHours: 1.5 }).intervalHours, 1.5)
    assert.equal(sanitizeConfig({ intervalHours: 168 }).intervalHours, 168)
    assert.equal(sanitizeConfig({ intervalHours: 9999 }).intervalHours, 168)
  })

  it('falls back to 6h for non-numeric intervalHours', () => {
    assert.equal(sanitizeConfig({ intervalHours: 'abc' }).intervalHours, 6)
    assert.equal(sanitizeConfig({ intervalHours: Number.NaN }).intervalHours, 6)
    assert.equal(sanitizeConfig({ intervalHours: Number.POSITIVE_INFINITY }).intervalHours, 6)
    assert.equal(sanitizeConfig({ intervalHours: undefined }).intervalHours, 6)
  })

  it('accepts numeric strings for intervalHours', () => {
    assert.equal(sanitizeConfig({ intervalHours: '12' }).intervalHours, 12)
  })

  it('clamps and rounds timeoutMs into [1000, 120000]', () => {
    assert.equal(sanitizeConfig({ timeoutMs: 1 }).timeoutMs, 1000)
    assert.equal(sanitizeConfig({ timeoutMs: -500 }).timeoutMs, 1000)
    assert.equal(sanitizeConfig({ timeoutMs: 1000 }).timeoutMs, 1000)
    assert.equal(sanitizeConfig({ timeoutMs: 1500.4 }).timeoutMs, 1500)
    assert.equal(sanitizeConfig({ timeoutMs: 1500.6 }).timeoutMs, 1501)
    assert.equal(sanitizeConfig({ timeoutMs: 120000 }).timeoutMs, 120000)
    assert.equal(sanitizeConfig({ timeoutMs: 10 ** 9 }).timeoutMs, 120000)
  })

  it('falls back to 15000 for non-numeric timeoutMs', () => {
    assert.equal(sanitizeConfig({ timeoutMs: 'abc' }).timeoutMs, 15000)
    assert.equal(sanitizeConfig({ timeoutMs: Number.NaN }).timeoutMs, 15000)
    assert.equal(sanitizeConfig({ timeoutMs: undefined }).timeoutMs, 15000)
  })
})

describe('sanitizeConfig routes filtering', () => {
  it('keeps only non-empty strings in routes and skipRoutes', () => {
    const cfg = sanitizeConfig({ routes: ['openai', '', 'groq', 42, null], skipRoutes: ['xai', {}, 'deepseek'] })
    assert.deepEqual(cfg.routes, ['openai', 'groq'])
    assert.deepEqual(cfg.skipRoutes, ['xai', 'deepseek'])
  })

  it('returns empty arrays for non-array routes values', () => {
    assert.deepEqual(sanitizeConfig({ routes: 'openai' }).routes, [])
    assert.deepEqual(sanitizeConfig({ routes: undefined }).routes, [])
    assert.deepEqual(sanitizeConfig({ skipRoutes: 42 }).skipRoutes, [])
  })
})

describe('sanitizeConfig boolean semantics', () => {
  it('honors explicit false for enabled, customRows and modelsDev', () => {
    const cfg = sanitizeConfig({ enabled: false, customRows: false, modelsDev: false })
    assert.equal(cfg.enabled, false)
    assert.equal(cfg.customRows, false)
    assert.equal(cfg.modelsDev, false)
  })

  it('treats every other value as true, including falsy non-booleans', () => {
    for (const v of [undefined, null, 0, '', 'false']) {
      const cfg = sanitizeConfig({ enabled: v, customRows: v, modelsDev: v })
      assert.equal(cfg.enabled, true, String(v))
      assert.equal(cfg.customRows, true, String(v))
      assert.equal(cfg.modelsDev, true, String(v))
    }
    const cfg = sanitizeConfig({ enabled: true, customRows: true, modelsDev: true })
    assert.equal(cfg.enabled, true)
    assert.equal(cfg.customRows, true)
    assert.equal(cfg.modelsDev, true)
  })
})

describe('sanitizeConfig userAgent', () => {
  it('falls back to the default UA for empty, blank or non-string values', () => {
    for (const v of [undefined, null, '', '   ', 42]) {
      assert.equal(sanitizeConfig({ userAgent: v }).userAgent, DEFAULT_UA, String(v))
    }
  })

  it('trims a provided UA', () => {
    assert.equal(sanitizeConfig({ userAgent: '  my-agent/2.0  ' }).userAgent, 'my-agent/2.0')
  })

  it('truncates an overlong UA to 200 characters', () => {
    const ua = sanitizeConfig({ userAgent: 'u'.repeat(500) }).userAgent
    assert.equal(ua.length, 200)
    assert.equal(ua, 'u'.repeat(200))
  })
})
