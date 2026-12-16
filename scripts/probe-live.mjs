// Dev probe: fetch one provider's live listing and print the parsed cores.
//
//   node scripts/probe-live.mjs opencode-go
//   node scripts/probe-live.mjs openai --base-url https://api.openai.com/v1 --api openai-responses
//
// Credential lookup (key value is never printed):
//   1. process env under the provider table's env hints
//   2. ~/.dsh/.credentials.yaml (override with DSH_CREDENTIALS_FILE)
//      keys are the env-var names themselves (DSH credential references)
//   3. for opencode-go also OPENCODE_GO_API_KEY in both places
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { PROVIDER_TABLE } from '../src/provider-table.generated.js'
import { buildListingHeaders, fetchJsonBounded, listingUrl, parseLiveListing } from '../src/fetchers.js'

function credentialFromFile(names) {
  const path = process.env.DSH_CREDENTIALS_FILE || join(homedir(), '.dsh', '.credentials.yaml')
  let text
  try { text = readFileSync(path, 'utf8') } catch { return undefined }
  for (const name of names) {
    const match = text.match(new RegExp(`^\\s*${name}:\\s*["']?([^"'\\s]+)` , 'm'))
    if (match) return { value: match[1], source: `credentials file (${name})` }
  }
  return undefined
}

function resolveProbeCredential(providerId, hints) {
  const names = [...new Set([...hints, ...(providerId === 'opencode-go' ? ['OPENCODE_GO_API_KEY'] : [])])]
  for (const name of names) {
    const v = process.env[name]
    if (v && v.length > 0) return { value: v, source: `env (${name})` }
  }
  return credentialFromFile(names)
}

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const flag = (name) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined }
const providerId = args[0]
if (!providerId) { console.error('usage: probe-live.mjs <providerId> [--base-url URL] [--api API]'); process.exit(2) }
const table = PROVIDER_TABLE[providerId]
if (!table) { console.error(`unknown provider: ${providerId}`); process.exit(2) }
const api = flag('--api') ?? table.listingApi
const baseURL = flag('--base-url') ?? table.listingBaseURL
if (!api || !baseURL) { console.error(`no live listing plan for ${providerId} (live=${table.live})`); process.exit(2) }
const credential = resolveProbeCredential(providerId, table.envHints ?? [])
console.log(`provider: ${providerId} api=${api} baseURL=${baseURL}`)
console.log(`credential: ${credential ? credential.source : 'none (keyless attempt)'}`)
const headers = buildListingHeaders(api, credential?.value, {
  userAgent: 'dsh-model-sync-probe/1.0 (+https://github.com/songoao25/dsh-model-sync)',
  sessionHeader: table.sessionHeader === true,
})
const url = listingUrl(api, baseURL)
console.log(`GET ${url}`)
try {
  const { body } = await fetchJsonBounded(url, { headers, timeoutMs: 30000 })
  const cores = parseLiveListing(api, body)
  console.log(`chat cores: ${cores.length}`)
  for (const core of cores.slice(0, 8)) console.log(' ', JSON.stringify(core))
  const deepseek = cores.filter((c) => c.id.includes('deepseek'))
  if (deepseek.length > 0) { console.log('deepseek entries:'); for (const c of deepseek) console.log(' ', JSON.stringify(c)) }
} catch (err) {
  console.error(`fetch failed: ${err?.message ?? err}`)
  process.exit(3)
}
