// Sanitizers for model records arriving from provider listings and the
// models.dev catalog. Anything that reaches a route config passed through
// here first: listings are untrusted input (a compromised or buggy mirror
// must not be able to write arbitrary shapes into the profile patch).

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._\-/:@]{0,189}$/

/** Return a trimmed model id, or undefined when it cannot be a route id. */
export function sanitizeModelId(value) {
  if (typeof value !== 'string') return undefined
  const id = value.trim()
  if (!ID_PATTERN.test(id)) return undefined
  if (id.includes('//') || id.endsWith('/')) return undefined
  return id
}

/** Return a one-line display name, falling back to the id. */
export function sanitizeName(value, fallbackId) {
  if (typeof value === 'string') {
    const name = value.replace(/\s+/g, ' ').trim().slice(0, 200)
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
export function normalizeInputModalities(value) {
  const list = Array.isArray(value) ? value : (value && Array.isArray(value.input) ? value.input : undefined)
  if (list === undefined) return undefined
  let text = false
  let image = false
  for (const item of list) {
    if (typeof item !== 'string') continue
    const v = item.trim().toLowerCase()
    if (v === 'text' || v.startsWith('text/')) text = true
    if (v === 'image' || v.startsWith('image/')) image = true
  }
  if (!text && !image) return undefined
  return image ? ['text', 'image'] : ['text']
}

// Listing `type` values that are not chat models. Absent type means chat
// on the endpoints that omit it (plain OpenAI-style listings).
const NON_CHAT_TYPES = new Set(['embedding', 'decision', 'image', 'speech', 'audio', 'video', 'transcription', 'moderation', 'rerank', 'classifier'])

/** True when a listing type (if the source reports one) is a chat model. */
export function isChatType(type) {
  if (typeof type !== 'string' || type.length === 0) return true
  return !NON_CHAT_TYPES.has(type.trim().toLowerCase())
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
  if (typeof raw.canonicalId === 'string' && raw.canonicalId.length > 0) core.canonicalId = raw.canonicalId.slice(0, 200)
  if (raw.apiGroup && typeof raw.apiGroup === 'object') {
    const { api, baseURL } = raw.apiGroup
    if (typeof api === 'string' && api.length > 0 && typeof baseURL === 'string' && baseURL.length > 0) {
      core.apiGroup = { api, baseURL }
    }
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
