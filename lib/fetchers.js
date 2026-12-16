// Upstream listing fetchers and parsers.
//
// Live listings mirror the URL rules and field candidates of llm-pi-ai's
// own discovery (discovery.ts), extended with the enriched fields some
// gateways return (display name, limits, modalities, per-model api).
// models.dev is the fallback catalog source for pi-ai providers whose
// live endpoint cannot be polled generically.
import { sanitizeCore, sanitizeModelId, sanitizeName, saneCapacity, normalizeInputModalities, isChatType } from './sanitize.js'

export const LISTABLE_PROTOCOLS = new Set([
  'anthropic-messages',
  'google-generative-ai',
  'openai-completions',
  'openai-responses',
])

export const MODELSDEV_URL = 'https://models.dev/api.json'
// models.dev sits behind Cloudflare bot filtering that refuses generic
// script user agents (verified 2026-12-16: python/curl default agents get
// 403 error 1010, a browser agent gets 200). Vendor listing endpoints get
// the plugin's own UA instead; see buildListingHeaders.
export const MODELSDEV_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

const MAX_LISTING_BYTES = 4 * 1024 * 1024
const MAX_MODELSDEV_BYTES = 16 * 1024 * 1024
const ANTHROPIC_VERSION = '2023-06-01'

/** Listing URL for a protocol + base, mirroring llm-pi-ai discovery. */
export function listingUrl(api, baseURL) {
  const base = String(baseURL).replace(/\/+$/, '')
  if (api === 'google-generative-ai') return `${base}/models?pageSize=1000`
  if (api !== 'anthropic-messages') return `${base}/models`
  const root = base.endsWith('/v1') ? base.slice(0, -3) : base
  return `${root}/v1/models?limit=1000`
}

/** Headers for one listing request. `key` may be undefined (keyless route). */
export function buildListingHeaders(api, key, { userAgent, sessionHeader = false, extra = undefined } = {}) {
  const headers = { accept: 'application/json' }
  if (extra && typeof extra === 'object') {
    for (const [k, v] of Object.entries(extra)) if (typeof v === 'string') headers[k] = v
  }
  if (userAgent) headers['user-agent'] = userAgent
  if (api === 'anthropic-messages') {
    if (key) headers['x-api-key'] = key
    headers['anthropic-version'] = ANTHROPIC_VERSION
  } else if (api === 'google-generative-ai') {
    if (key) headers['x-goog-api-key'] = key
  } else if (key) {
    headers.authorization = `Bearer ${key}`
  }
  // OpenCode Go asks clients for a stable own user-agent and session id.
  if (sessionHeader) headers['x-opencode-session'] = 'dsh-model-sync-listing'
  // Drop case-variant duplicates of auth headers seeded from profile.headers.
  for (const authKey of ['authorization', 'x-api-key', 'x-goog-api-key']) {
    if (!(authKey in headers)) continue
    for (const k of Object.keys(headers)) if (k !== authKey && k.toLowerCase() === authKey) delete headers[k]
  }
  return headers
}

function timeoutSignal(timeoutMs, signal) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('listing request timed out')), timeoutMs)
  if (typeof timer.unref === 'function') timer.unref()
  const onAbort = () => controller.abort(signal.reason)
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason)
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  return { signal: controller.signal, done: () => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort) } }
}

/** GET JSON with a hard size ceiling, timeout, and no redirects (a redirect
 *  could carry the Authorization header to a different origin). */
export async function fetchJsonBounded(url, { headers = {}, timeoutMs = 15000, signal = undefined, maxBytes = MAX_LISTING_BYTES } = {}) {
  const { signal: merged, done } = timeoutSignal(timeoutMs, signal)
  try {
    const response = await fetch(url, { headers, redirect: 'error', signal: merged })
    if (response.status === 304) return { status: 304, body: undefined, etag: response.headers.get('etag') ?? undefined }
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${url.replace(/\/\/[^/@\s]+@/, '//').split('?')[0]}`)
    const declared = Number(response.headers.get('content-length') ?? Number.NaN)
    if (Number.isFinite(declared) && declared > maxBytes) throw new Error(`listing from ${url} exceeds ${maxBytes} bytes`)
    const reader = response.body?.getReader()
    let text
    if (reader) {
      const chunks = []
      let total = 0
      for (;;) {
        const { done: end, value } = await reader.read()
        if (end) break
        total += value.length
        if (total > maxBytes) { await reader.cancel().catch(() => {}); throw new Error(`listing from ${url} exceeds ${maxBytes} bytes`) }
        chunks.push(value)
      }
      text = new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c)), total))
    } else {
      text = await response.text()
      if (Buffer.byteLength(text) > maxBytes) throw new Error(`listing from ${url} exceeds ${maxBytes} bytes`)
    }
    return { status: response.status, body: JSON.parse(text), etag: response.headers.get('etag') ?? undefined }
  } finally { done() }
}

function capacityOf(...values) {
  for (const v of values) { const c = saneCapacity(v); if (c !== undefined) return c }
  return undefined
}

function outputsText(modalities) {
  const out = modalities && Array.isArray(modalities.output) ? modalities.output : undefined
  if (out === undefined || out.length === 0) return true
  return out.some((m) => typeof m === 'string' && (m.toLowerCase() === 'text' || m.toLowerCase().startsWith('text/')))
}

function dedupeCores(cores) {
  const seen = new Set()
  const out = []
  for (const core of cores) {
    if (!core) continue
    const key = core.id.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(core)
  }
  return out
}

const API_KEY_MAP = {
  'chat-completions': 'openai-completions',
  'openai-completions': 'openai-completions',
  'anthropic-messages': 'anthropic-messages',
  'messages': 'anthropic-messages',
  'openai-responses': 'openai-responses',
  'responses': 'openai-responses',
  'google-generative-ai': 'google-generative-ai',
  'generate-content': 'google-generative-ai',
}

function apiGroupOf(entry) {
  const api = entry && typeof entry === 'object' ? entry.api : undefined
  if (!api || typeof api !== 'object' || Array.isArray(api)) return undefined
  const preferred = typeof entry.recommended_api === 'string' ? entry.recommended_api : undefined
  const keys = Object.keys(api)
  const ordered = preferred && keys.includes(preferred) ? [preferred, ...keys.filter((k) => k !== preferred)] : keys
  for (const key of ordered) {
    const mapped = API_KEY_MAP[key]
    const slot = api[key]
    const baseURL = slot && typeof slot === 'object' ? (slot.base_url ?? slot.baseURL) : undefined
    if (mapped && typeof baseURL === 'string' && baseURL.length > 0) {
      const compat = slot && typeof slot === 'object' && slot.compatibility && typeof slot.compatibility === 'object' ? slot.compatibility : undefined
      const thinkingFormat = compat?.reasoning_field === 'reasoning_content' ? 'deepseek' : undefined
      return { api: mapped, baseURL, ...(thinkingFormat ? { thinkingFormat } : {}) }
    }
  }
  return undefined
}

function parseStandardListing(body) {
  const listing = body && typeof body === 'object' ? body : {}
  let rows
  if (Array.isArray(listing.data)) rows = listing.data.map((raw) => ({ raw, key: undefined }))
  else if (listing.models && typeof listing.models === 'object' && !Array.isArray(listing.models)) {
    rows = Object.entries(listing.models)
      .filter(([, raw]) => raw !== null && typeof raw === 'object' && !Array.isArray(raw))
      .map(([key, raw]) => ({ raw, key }))
  } else throw new Error('listing has neither a "data" array nor a "models" object')
  const cores = []
  for (const { raw, key } of rows) {
    const entry = raw && typeof raw === 'object' ? raw : {}
    const id = sanitizeModelId(key) ?? sanitizeModelId(entry.id)
    if (id === undefined) continue
    if (!isChatType(entry.type)) continue
    if (String(entry.status ?? '').toLowerCase() === 'deprecated') continue
    if (!outputsText(entry.modalities)) continue
    cores.push(sanitizeCore({
      canonicalId: typeof entry.canonical_id === 'string' ? entry.canonical_id : undefined,
      id,
      name: sanitizeName(entry.name ?? entry.display_name ?? entry.displayName, id),
      contextWindow: capacityOf(entry.contextWindow, entry.context_window, entry.context_length, entry.max_input_tokens, entry.limit?.context),
      maxTokens: capacityOf(entry.maxOutputTokens, entry.max_output_tokens, entry.maxTokens, entry.max_tokens, entry.max_completion_tokens, entry.limit?.output, entry.top_provider?.max_completion_tokens),
      input: normalizeInputModalities(entry.modalities) ?? normalizeInputModalities(entry.inputModalities) ?? normalizeInputModalities(entry.input),
      type: typeof entry.type === 'string' ? entry.type : undefined,
      apiGroup: apiGroupOf(entry),
      reasoningEfforts: entry.capabilities?.reasoning,
      compat: apiGroupOf(entry)?.thinkingFormat ? { thinkingFormat: apiGroupOf(entry).thinkingFormat } : undefined,
    }))
  }
  return dedupeCores(cores)
}

function parseGoogleListing(body) {
  const list = body && Array.isArray(body.models) ? body.models : undefined
  if (list === undefined) throw new Error('google listing has no "models" array')
  const cores = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const methods = entry.supportedGenerationMethods
    if (Array.isArray(methods) && methods.length > 0 && !methods.includes('generateContent')) continue
    const rawId = typeof entry.name === 'string' ? entry.name.replace(/^models\//, '') : undefined
    const id = sanitizeModelId(rawId)
    if (id === undefined) continue
    cores.push(sanitizeCore({
      id,
      name: sanitizeName(entry.displayName ?? entry.title, id),
      contextWindow: capacityOf(entry.inputTokenLimit),
      maxTokens: capacityOf(entry.outputTokenLimit),
    }))
  }
  return dedupeCores(cores)
}

/** Parse a live listing body for the given wire protocol into cores. */
export function parseLiveListing(api, body) {
  return api === 'google-generative-ai' ? parseGoogleListing(body) : parseStandardListing(body)
}

/** Parse one models.dev provider entry into a Map<id, core>. */
export function parseModelsDevProvider(provider) {
  const out = new Map()
  const models = provider && typeof provider === 'object' ? provider.models : undefined
  if (!models || typeof models !== 'object') return out
  for (const [key, entry] of Object.entries(models)) {
    if (!entry || typeof entry !== 'object') continue
    if (!isChatType(entry.type)) continue
    if (String(entry.status ?? '').toLowerCase() === 'deprecated') continue
    if (!outputsText(entry.modalities)) continue
    const id = sanitizeModelId(key) ?? sanitizeModelId(entry.id)
    if (id === undefined) continue
    const core = sanitizeCore({
      id,
      name: sanitizeName(entry.name, id),
      contextWindow: capacityOf(entry.limit?.context),
      maxTokens: capacityOf(entry.limit?.output),
      input: normalizeInputModalities(entry.modalities),
      type: typeof entry.type === 'string' ? entry.type : undefined,
      canonicalId: typeof entry.canonical_model_id === 'string' ? entry.canonical_model_id : undefined,
    })
    if (core) out.set(id, core)
  }
  return out
}

/**
 * Fetch models.dev once and extract only the wanted providers.
 * Returns { changed, etag, providers } where providers maps dev provider
 * id -> Map<model id, core>. changed=false means HTTP 304 (caller reuses
 * its cache).
 */
export async function fetchModelsDevSubset({ wanted = [], timeoutMs = 30000, etag = undefined } = {}) {
  const headers = { accept: 'application/json', 'user-agent': MODELSDEV_USER_AGENT }
  if (etag) headers['if-none-match'] = etag
  const { status, body, etag: nextEtag } = await fetchJsonBounded(MODELSDEV_URL, { headers, timeoutMs, maxBytes: MAX_MODELSDEV_BYTES })
  if (status === 304) return { changed: false, etag: etag ?? nextEtag, providers: new Map() }
  const providers = new Map()
  for (const devId of wanted) {
    const parsed = parseModelsDevProvider(body?.[devId])
    if (parsed.size > 0) providers.set(devId, parsed)
  }
  return { changed: true, etag: nextEtag, providers }
}
