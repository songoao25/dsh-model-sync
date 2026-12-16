// Sanitizers for model records arriving from provider listings and the
// models.dev catalog. Anything that reaches a route config passed through
// here first: listings are untrusted input (a compromised or buggy mirror
// must not be able to write arbitrary shapes into the profile patch).

const ID_PATTERN = /^~?[A-Za-z0-9][A-Za-z0-9._\-/:@]{0,189}$/

/** Return a trimmed model id, or undefined when it cannot be a route id. */
export function sanitizeModelId(value) {
  if (typeof value !== 'string') return undefined
  const id = value.trim()
  if (!ID_PATTERN.test(id)) return undefined
  if (id.includes('//') || id.endsWith('/')) return undefined
  if (id.split('/').some((seg) => seg === '.' || seg === '..')) return undefined
  return id
}

/** Return a one-line display name, falling back to the id. */
export function sanitizeName(value, fallbackId) {
  if (typeof value === 'string') {
    const name = value.replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\u200B-\u200F\uFEFF]/g, '').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200)
    if (name.length > 0) return name
  }
  return fallbackId
}

/** Return a positive integer capacity, clamped, or undefined. */
export function saneCapacity(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  const n = Math.floor(value)
  if (n <= 0) return undefined
  return Math.min(n, 20_000_000)
}

/**
 * Normalize a provider's input modality list to DSH's ['text'] /
 * ['text', 'image'] vocabulary. Accepts mime types ('image/png') and the
 * plain words ('image'). Returns undefined when the source says nothing
 * recognizable, so callers keep whatever the existing entry declared.
 */
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/heic', 'image/heif', 'image/bmp', 'image/tiff', 'image/tif'])

export function normalizeInputModalities(value) {
  const list = Array.isArray(value) ? value : (value && Array.isArray(value.input) ? value.input : undefined)
  if (list === undefined) return undefined
  let text = false
  let image = false
  for (const item of list) {
    if (typeof item !== 'string') continue
    const v = item.trim().toLowerCase()
    if (v === 'text' || v.startsWith('text/')) text = true
    if (v === 'image' || IMAGE_MIMES.has(v)) image = true
  }
  if (!text && !image) return undefined
  return image ? ['text', 'image'] : ['text']
}

// Listing `type` values that are not chat models. Absent type means chat
// on the endpoints that omit it (plain OpenAI-style listings).
const NON_CHAT_TYPES = new Set(['embedding', 'embeddings', 'decision', 'decisions', 'image', 'images', 'speech', 'audio', 'video', 'transcription', 'transcriptions', 'moderation', 'moderations', 'rerank', 'reranks', 'reranking', 'classifier', 'classifiers', 'evaluation', 'evaluations', 'realtime', 'extraction', 'extractions'])

/** True when a listing type (if the source reports one) is a chat model. */
export function isChatType(type) {
  if (typeof type !== 'string' || type.length === 0) return true
  return !NON_CHAT_TYPES.has(type.trim().toLowerCase())
}

const REASONING_LEVELS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh', 'max'])

/**
 * Normalize an upstream reasoning effort list to DSH reasoningEfforts.
 * Unknown levels are dropped; 'none' and an explicit toggle become an
 * empty `off` (protocol-default off), but an off-only result declares
 * nothing (DSH refuses it) and returns undefined, so existing entries
 * keep their declaration.
 */
export function sanitizeReasoningEfforts(value) {
  if (!value || typeof value !== 'object') return undefined
  const list = Array.isArray(value.effort) ? value.effort : (Array.isArray(value.efforts) ? value.efforts : undefined)
  const out = {}
  if (list) {
    for (const item of list) {
      if (typeof item !== 'string') continue
      const level = item.trim().toLowerCase()
      if (REASONING_LEVELS.has(level)) out[level] = level
      else if (level === 'none') out.off = null
    }
  }
  if (value.toggle === true) out.off = null
  // DSH rejects a declaration offering no level beyond `off`; an
  // off-only upstream signal means "no declared levels", not a config.
  if (!Object.keys(out).some((k) => k !== 'off')) return undefined
  return out
}

/**
 * Validate an upstream-reported base URL for a custom provider row:
 * https only (http allowed only on loopback), no userinfo/query/
 * fragment, sane host. Anything else returns undefined and the model
 * is skipped for custom-row purposes — an unchecked baseURL would
 * copy the route's credential reference to an arbitrary endpoint.
 */
export function saneHttpsBaseURL(value) {
  if (typeof value !== 'string' || value.length > 500) return undefined
  let url
  try { url = new URL(value) } catch { return undefined }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1'
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) return undefined
  if (url.username || url.password || url.search || url.hash) return undefined
  if (!/^[A-Za-z0-9.-]+$/.test(url.hostname) && !loopback) return undefined
  return value.replace(/\/+$/, '')
}

/**
 * Turn one raw upstream record into a sanitized core:
 * { id, name, contextWindow?, maxTokens?, input?, type?, apiGroup? }.
 * Returns undefined for records without a usable id.
 */
export function sanitizeCore(raw) {
  if (!raw || typeof raw !== 'object') return undefined
  const id = sanitizeModelId(raw.id)
  if (id === undefined) return undefined
  const core = { id, name: sanitizeName(raw.name, id) }
  const contextWindow = saneCapacity(raw.contextWindow)
  if (contextWindow !== undefined) core.contextWindow = contextWindow
  const maxTokens = saneCapacity(raw.maxTokens)
  if (maxTokens !== undefined) core.maxTokens = maxTokens
  const input = normalizeInputModalities(raw.input)
  if (input !== undefined) core.input = input
  if (typeof raw.type === 'string' && raw.type.length > 0) core.type = raw.type
  const canonicalId = sanitizeModelId(raw.canonicalId)
  if (canonicalId !== undefined) core.canonicalId = canonicalId
  if (raw.apiGroup && typeof raw.apiGroup === 'object') {
    const { api, baseURL } = raw.apiGroup
    const safeBase = saneHttpsBaseURL(baseURL)
    if (typeof api === 'string' && api.length > 0 && safeBase !== undefined) {
      core.apiGroup = { api, baseURL: safeBase }
    }
  }
  if (core.contextWindow !== undefined && core.maxTokens !== undefined && core.maxTokens > core.contextWindow) {
    delete core.maxTokens
  }
  const efforts = sanitizeReasoningEfforts(raw.reasoningEfforts)
  if (efforts !== undefined) core.reasoningEfforts = efforts
  if (raw.compat && typeof raw.compat === 'object' && !Array.isArray(raw.compat)) {
    const compat = {}
    if (typeof raw.compat.thinkingFormat === 'string' && raw.compat.thinkingFormat.length > 0) compat.thinkingFormat = raw.compat.thinkingFormat.slice(0, 60)
    if (Object.keys(compat).length > 0) core.compat = compat
  }
  return core
}

/** Deep-equal check for plain JSON values (config entries are JSON-shaped). */
export function jsonEqual(a, b) {
  if (a === b) return true
  if (typeof a !== typeof b || a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, i) => jsonEqual(item, b[i]))
  }
  if (typeof a === 'object') {
    const keysA = Object.keys(a)
    const keysB = Object.keys(b)
    if (keysA.length !== keysB.length) return false
    return keysA.every((k) => Object.prototype.hasOwnProperty.call(b, k) && jsonEqual(a[k], b[k]))
  }
  return false
}
