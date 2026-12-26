import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { PACKAGE_NAME } from '../src/version.js'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

function loadClient() {
  const source = readFileSync(join(ROOT, 'lib', 'client.js'), 'utf8')
  let loaded = null
  const removed = []
  const document = {
    head: { appendChild() {} },
    createElement(tag) {
      return { tag, attrs: {}, textContent: '', setAttribute(name, value) { this.attrs[name] = value }, remove() { removed.push(tag) } }
    },
  }
  const window = { __ModuleLoader__: { load(entry) { loaded = entry } } }
  vm.runInNewContext(source, { window, document, console, Date, JSON, Promise, Math, String, Number, Array, Object, isFinite })
  assert.ok(loaded, 'client bundle registers a module loader entry')
  assert.equal(typeof loaded.factory, 'function')
  const React = {
    createElement() { return {} },
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
    useEffect() {},
    useRef(value) { return { current: value } },
  }
  const mod = loaded.factory((name) => { if (name === 'react') return React; throw new Error('unexpected require: ' + name) })
  return { loaded, mod, removed }
}

describe('client configuration page registration', () => {
  it('registers a lazy factory whose id equals the scoped package name', () => {
    const { loaded, mod } = loadClient()
    assert.equal(loaded.id, PACKAGE_NAME)
    assert.equal(loaded.id, '@songoao25/dsh-model-sync')
    assert.deepEqual(Array.from(mod.inject), ['slots', 'locale'])
    assert.equal(typeof mod.apply, 'function')
  })

  it('registers the plugins.bundle.config card keyed by package name with locale dictionary and styles', () => {
    const { mod, removed } = loadClient()
    const injected = []
    const registrations = []
    let card = null
    const effects = []
    const ctx = {
      locale: {
        register(namespace, dictionaries) { registrations.push({ namespace, dictionaries }); return () => {} },
        bind(namespace) {
          return (key) => (registrations.find((r) => r.namespace === namespace)?.dictionaries?.zh || {})[key] || key
        },
      },
      effect(fn, label) { const dispose = fn(); if (typeof dispose === 'function') effects.push({ label, dispose }); return dispose },
      slots: {
        inject(owner, callback) { injected.push(owner); return callback() },
        register(options, component) { card = { options, component }; return () => {} },
      },
    }
    mod.apply(ctx)
    assert.deepEqual(injected, ['plugins.bundle.config'])
    assert.ok(card, 'card registered through slots.register')
    assert.equal(card.options.name, 'plugins.bundle.config')
    assert.equal(card.options.key, PACKAGE_NAME)
    assert.equal(card.options.locale, 'model-sync')
    assert.equal(typeof card.options.label, 'function')
    assert.equal(card.options.label(), '模型列表同步')
    assert.equal(typeof card.component, 'function')
    assert.equal(registrations.length, 1)
    assert.equal(registrations[0].namespace, 'model-sync')
    assert.ok(registrations[0].dictionaries.zh && registrations[0].dictionaries.en)
    assert.ok(effects.some((entry) => entry.label === 'dsh-model-sync: styles'))
    for (const entry of effects) { try { entry.dispose() } catch {} }
    assert.ok(removed.includes('style'))
  })

  it('keeps sync status, refresh, update source and update controls wired to host RPC methods', () => {
    const source = readFileSync(join(ROOT, 'src', 'client-bundle.js'), 'utf8')
    for (const method of ['getState', 'refreshSync', 'checkUpdate', 'installUpdate', 'setUpdateSource', 'setUpdateAuto']) {
      assert.match(source, new RegExp("'" + method + "'"), method)
    }
    assert.match(source, /立即刷新/)
    assert.match(source, /更新来源/)
    assert.match(source, /安装更新到/)
    assert.match(source, /profile YAML/)
    assert.match(source, /settings-card-fill/)
    assert.doesNotMatch(source, /contenteditable|<textarea|<input/)
  })
})
