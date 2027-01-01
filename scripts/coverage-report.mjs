// Prints the provider coverage matrix from the generated table + resolvePlan.
// Usage: node scripts/coverage-report.mjs > docs/PROVIDER-COVERAGE.md
import { PROVIDER_TABLE } from '../src/provider-table.generated.js'
import { resolvePlan } from '../src/sync.js'

const cfg = { modelsDev: true }
const rows = []
for (const [pid, t] of Object.entries(PROVIDER_TABLE)) {
  const plan = resolvePlan(pid, {}, { declared: false }, cfg)
  const cls = plan.liveMode !== 'none' ? 'live-first' : (plan.devId ? 'models.dev only' : 'not auto-refreshed')
  rows.push(`| ${pid} | ${t.chatCount} | ${plan.liveMode} | ${plan.listingApi ?? '-'} | ${plan.listingBaseURL ?? '-'} | ${plan.devId ?? '-'} | ${plan.canAddNew} | ${cls} |`)
}
console.log('# Provider coverage matrix')
console.log('')
console.log('Generated from `src/provider-table.generated.js` (pi-ai ' + '1.11.0 catalog data bundled with DSH ' + '0.4.0-rc.2) via `scripts/coverage-report.mjs`.')
console.log('A route is only synced when it is configured in the profile (`llm-pi-ai`')
console.log('dictionary or a provider row). Unconfigured providers cost nothing.')
console.log('')
console.log('| Provider | Catalog chat models | Live mode | Listing API | Listing base URL | models.dev source | New ids inline (no route api declared) | Class |')
console.log('|---|---:|---|---|---|---|---|---|')
for (const r of rows) console.log(r)
console.log('')
console.log('Classes:')
console.log('- **live-first** (33): GET the provider listing on startup/every 6 h + on failure backoff; models.dev only enriches fields.')
console.log('- **models.dev only** (6): no generic live listing (deployment-templated or non-listable protocol); refresh comes from models.dev where its ids can be admitted.')
console.log('- **not auto-refreshed** (5): OAuth/subscription-only or classifier-only catalogs (openai-codex, google-ai-ultra, github-copilot, radius, typesafe); they follow DSH releases.')
console.log('')
console.log('Spot checks 2026-12-16 (keyless): openrouter /models returns 200 publicly;')
console.log('anthropic/google/groq/together/fireworks/deepseek/cerebras return auth errors')
console.log('(endpoint exists, key required — the plugin supplies the route credential).')
console.log('HuggingFace/Mistral TLS was unreachable from the audit machine; the plugin')
console.log('keeps the old table and retries with backoff in that case.')
