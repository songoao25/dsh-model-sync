// Generates src/provider-table.generated.js from the pi-ai catalog data
// files bundled with a DSH installation.
//
// Run with the DSH runtime node (asar-aware) or against an npm-installed
// @earendil-works/pi-ai copy:
//   ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/gen-provider-table.mjs
//   DSH_PI_AI_DATA_DIR=/path/to/pi-ai/dist/providers/data node scripts/gen-provider-table.mjs
//
// The table records, per provider: whether its chat catalog spans more than
// one wire protocol, how to reach its live model listing, which models.dev
// entry (if any) mirrors it, and which environment variable names its
// auth resolver reads. Manual overrides live in this script; regenerate
// the committed table instead of editing it by hand.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const LISTABLE = new Set(['anthropic-messages', 'google-generative-ai', 'openai-completions', 'openai-responses'])

// Providers whose live listing is known to work at a provider-level
// OpenAI-style /models endpoint even though the pi-ai catalog itself spans
// several wire protocols. baseURL is the listing root (listing appends
// /models). Values marked unverified are best-effort from vendor docs.
const MANUAL_LISTING = {
  'opencode-go': { api: 'openai-completions', baseURL: 'https://opencode.ai/inference/go/v1' },
  'opencode': { api: 'openai-completions', baseURL: 'https://opencode.ai/zen/v1' },
  'openrouter': { api: 'openai-completions', baseURL: 'https://openrouter.ai/api/v1' },
  'fireworks': { api: 'openai-completions', baseURL: 'https://api.fireworks.ai/inference/v1' },
  'vercel-ai-gateway': { api: 'openai-completions', baseURL: 'https://ai-gateway.vercel.sh/v1' },
}

// Providers that must never be polled generically: subscription/OAuth-only
// catalogs, account-filtered sets, deployment-templated endpoints, or
// protocols outside llm-pi-ai discovery's listable set with no public
// listing. models.dev fallback is disabled where the available set is
// account-specific (github-copilot) or absent upstream (openai-codex).
const LIVE_NONE = new Set(['openai-codex', 'google-ai-ultra', 'github-copilot', 'azure', 'cloudflare-ai-gateway', 'cloudflare-workers-ai', 'radius', 'typesafe'])
const MODELSDEV_NONE = new Set(['openai-codex', 'google-ai-ultra', 'github-copilot', 'radius', 'typesafe', 'ant-ling', 'zai-coding-cn'])

// models.dev provider ids verified by exact-id match against the pi-ai
// catalog on 2026-12-16 (see docs/DESIGN.md). Anything not listed here and
// not in MODELSDEV_ALIASES gets no models.dev source.
const MODELSDEV_EXACT = new Set(['amazon-bedrock', 'anthropic', 'azure', 'baseten', 'cerebras', 'cloudflare-ai-gateway', 'cloudflare-workers-ai', 'deepseek', 'google', 'google-vertex', 'groq', 'huggingface', 'meta', 'minimax', 'minimax-cn', 'mistral', 'moonshotai', 'moonshotai-cn', 'nvidia', 'openai', 'opencode', 'opencode-go', 'openrouter', 'xai', 'xiaomi', 'xiaomi-token-plan-ams', 'xiaomi-token-plan-cn', 'xiaomi-token-plan-sgp', 'zai'])

// Alias ids spot-checked 2026-12-16 (api endpoint matches the pi-ai
// catalog base). Alias sources enrich fields of known ids only; they never
// introduce new ids (see DESIGN.md).
const MODELSDEV_ALIASES = {
  'together': 'togetherai',
  'fireworks': 'fireworks-ai',
  'vercel-ai-gateway': 'vercel',
  'kimi-coding': 'kimi-code-plan-global',
  'qwen-token-plan': 'alibaba-token-plan',
}

const SESSION_HEADER_PROVIDERS = new Set(['opencode', 'opencode-go'])

function envHintsFor(providerJs) {
  const hints = []
  for (const match of providerJs.matchAll(/['"]([A-Z][A-Z0-9_]{2,})['"]/g)) {
    const name = match[1]
    if (name.includes('BASE_URL') || name.includes('BASEURL') || name === 'URL') continue
    if (!/(_API_KEY|_TOKEN|_AUTH|_KEY)$/.test(name)) continue
    if (!hints.includes(name)) hints.push(name)
    if (hints.length >= 4) break
  }
  return hints
}

function mostCommon(values) {
  const counts = new Map()
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1)
  let best
  let bestCount = 0
  for (const [v, c] of counts) if (c > bestCount) { best = v; bestCount = c }
  return best
}

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = process.env.DSH_PI_AI_DATA_DIR
  ?? '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/@earendil-works/pi-ai/dist/providers/data'
const providersDir = join(dataDir, '..')

const files = readdirSync(dataDir).filter((f) => f.endsWith('.json') && f !== '.manifest.json').sort()
const table = {}
for (const file of files) {
  const providerId = file.slice(0, -'.json'.length)
  const buckets = JSON.parse(readFileSync(join(dataDir, file), 'utf8'))
  const chat = []
  for (const bucket of Object.values(buckets)) {
    if (!bucket || typeof bucket !== 'object') continue
    for (const [key, model] of Object.entries(bucket)) {
      if (key.startsWith('chat:') && model && typeof model === 'object') chat.push(model)
    }
  }
  const apis = [...new Set(chat.map((m) => m.api).filter(Boolean))]
  const singleApi = apis.length === 1 ? apis[0] : undefined
  const commonBase = mostCommon(chat.map((m) => m.baseUrl))
  const templated = typeof commonBase === 'string' && commonBase.includes('{')
  let live
  let listingApi
  let listingBaseURL
  if (LIVE_NONE.has(providerId)) {
    live = 'none'
  } else if (MANUAL_LISTING[providerId]) {
    live = 'manual'
    listingApi = MANUAL_LISTING[providerId].api
    listingBaseURL = MANUAL_LISTING[providerId].baseURL
  } else if (singleApi && LISTABLE.has(singleApi) && commonBase && !templated) {
    live = 'protocol'
    listingApi = singleApi
    listingBaseURL = commonBase
  } else {
    live = 'none'
  }
  let providerJs = ''
  try { providerJs = readFileSync(join(providersDir, `${providerId}.js`), 'utf8') } catch { /* hints stay empty */ }
  const nameMatch = providerJs.match(/\bname:\s*['"]([^'"]+)['"]/)
  const displayName = nameMatch ? nameMatch[1] : undefined
  table[providerId] = {
    ...(displayName ? { displayName } : {}),
    multiProtocol: apis.length > 1,
    chatCount: chat.length,
    live,
    ...(listingApi ? { listingApi } : {}),
    ...(listingBaseURL ? { listingBaseURL } : {}),
    sessionHeader: SESSION_HEADER_PROVIDERS.has(providerId),
    modelsDev: MODELSDEV_NONE.has(providerId) ? null : (MODELSDEV_EXACT.has(providerId) ? providerId : (MODELSDEV_ALIASES[providerId] ?? null)),
    modelsDevAlias: MODELSDEV_NONE.has(providerId) || MODELSDEV_EXACT.has(providerId) ? null : (MODELSDEV_ALIASES[providerId] ?? null),
    envHints: envHintsFor(providerJs),
  }
}

const out = [
  '// Generated by scripts/gen-provider-table.mjs — do not edit by hand.',
  '// Source: pi-ai catalog data bundled with the installed DSH (see',
  '// docs/DESIGN.md for the override tables and their provenance).',
  'export const PROVIDER_TABLE = ' + JSON.stringify(table, null, 2) + '\n',
  'export const PROVIDER_TABLE_META = { generatedFrom: ' + JSON.stringify(`pi-ai catalog data in ${dataDir}`) + ' }\n',
].join('\n')
writeFileSync(join(repoRoot, 'src/provider-table.generated.js'), out)
console.log(`wrote src/provider-table.generated.js (${Object.keys(table).length} providers)`)
