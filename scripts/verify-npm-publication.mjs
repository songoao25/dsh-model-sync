// Read-back verification for the scoped npm package @songoao25/dsh-model-sync.
//
// `npm publish` returning 0 only means npm accepted the upload; the version
// becomes publicly downloadable after server-side scanning/validation. This
// script polls the registry, verifies the published tarball's sha512 integrity,
// and (optionally) repairs a lagging `latest` dist-tag. It is deliberately
// separate from the publish job so npm's async queue never blocks publishing.
//
// Environment:
//   NPM_RELEASE_VERSION         version to verify (must equal package.json)
//   NPM_RELEASE_EPOCH           release time in unix seconds (default now)
//   NPM_VERIFY_WAIT_MS          max polling time (default 0 = one read)
//   NPM_VERIFY_GRACE_MS         grace period before treating missing as failed
//   NPM_VERIFY_STUCK_MS         max time in validating/pending (default 6h)
//   NPM_VERIFY_REPAIR_DIST_TAG  set to 1 to allow dist-tag repair (needs NPM_TOKEN)
//   NPM_TOKEN                   optional read token for lifecycle status/repair
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const REGISTRY = 'https://registry.npmjs.org'
const MAX_WAIT_MS = 30 * 60 * 1000
const noCache = { 'cache-control': 'no-cache', pragma: 'no-cache' }

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const PACKAGE = pkg.name
if (typeof PACKAGE !== 'string' || !PACKAGE.startsWith('@songoao25/')) throw new Error('package.json name must be in the @songoao25 scope')
// Scoped registry paths keep the leading @ and encode the slash.
const PACKAGE_PATH = '@' + PACKAGE.slice(1).replace('/', '%2F')
const TARBALL_NAME = PACKAGE.slice(PACKAGE.indexOf('/') + 1)
const requestedVersion = String(process.env.NPM_RELEASE_VERSION || pkg.version).replace(/^v/, '')

if (!/^\d+\.\d+\.\d+$/.test(requestedVersion) || requestedVersion !== pkg.version) {
  throw new Error('Release version must exactly match package.json')
}

function readNumber(name, fallback) {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid ${name}`)
  return value
}

const waitMs = Math.min(readNumber('NPM_VERIFY_WAIT_MS', 0), MAX_WAIT_MS)
const graceMs = readNumber('NPM_VERIFY_GRACE_MS', 45 * 60 * 1000)
const stuckMs = readNumber('NPM_VERIFY_STUCK_MS', 6 * 60 * 60 * 1000)
const repairEnabled = process.env.NPM_VERIFY_REPAIR_DIST_TAG === '1' && Boolean(process.env.NPM_TOKEN)
const releaseEpochMs = readNumber('NPM_RELEASE_EPOCH', Math.floor(Date.now() / 1000)) * 1000
const releaseAgeMs = () => Math.max(0, Date.now() - releaseEpochMs)

const fmt = (ms) => {
  const seconds = Math.round(ms / 1000)
  if (seconds < 90) return seconds + 's'
  const minutes = Math.round(seconds / 60)
  if (minutes < 90) return minutes + 'min'
  return (minutes / 60).toFixed(1) + 'h'
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number)
  const pb = String(b).split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0)
  }
  return 0
}

async function lifecycle() {
  if (!process.env.NPM_TOKEN) return { state: 'unknown', detail: 'no token' }
  try {
    const response = await fetch(`${REGISTRY}/-/package/${PACKAGE_PATH}/version/${requestedVersion}/status`, {
      headers: { authorization: `Bearer ${process.env.NPM_TOKEN}`, ...noCache },
    })
    if (response.status === 404) return { state: 'missing', detail: 'HTTP 404' }
    if (!response.ok) return { state: 'unknown', detail: `HTTP ${response.status}` }
    const body = await response.json()
    const status = typeof body.status === 'string' ? body.status : 'unknown'
    return { state: status, detail: status }
  } catch (error) {
    return { state: 'unknown', detail: error.name || 'network error' }
  }
}

async function packument() {
  const response = await fetch(`${REGISTRY}/${PACKAGE_PATH}`, { headers: noCache })
  if (!response.ok) return null
  return response.json()
}

// Returns null when the version is public and its tarball matches the published
// integrity; otherwise returns a human-readable reason it is not ready yet.
async function versionReadback() {
  const versionResponse = await fetch(`${REGISTRY}/${PACKAGE_PATH}/${requestedVersion}`, { headers: noCache })
  if (!versionResponse.ok) return `version metadata HTTP ${versionResponse.status}`
  const version = await versionResponse.json()
  if (version.version !== requestedVersion || typeof version.dist?.integrity !== 'string'
    || !version.dist.integrity.startsWith('sha512-')) return 'version metadata or integrity mismatch'
  const advertised = typeof version.dist.tarball === 'string' ? version.dist.tarball : null
  let tarballUrl = `${REGISTRY}/${PACKAGE_PATH}/-/${TARBALL_NAME}-${requestedVersion}.tgz`
  if (advertised) {
    try { if (new URL(advertised).hostname === 'registry.npmjs.org') tarballUrl = advertised } catch { /* keep fallback */ }
  }
  const tarballResponse = await fetch(tarballUrl, { headers: noCache })
  if (!tarballResponse.ok) return `tarball HTTP ${tarballResponse.status}`
  const bytes = Buffer.from(await tarballResponse.arrayBuffer())
  const actual = createHash('sha512').update(bytes).digest('base64')
  if (`sha512-${actual}` !== version.dist.integrity) return 'tarball integrity mismatch'
  return null
}

async function repairLatestTag(latestVersion) {
  const doc = await packument()
  const published = doc ? Object.keys(doc.versions || {}) : []
  const highest = published.reduce((acc, v) => (/^\d+\.\d+\.\d+$/.test(v) && compareVersions(v, acc) > 0 ? v : acc), '0.0.0')
  if (compareVersions(requestedVersion, highest) < 0) {
    console.log(`latest is ${latestVersion}, but registry already has higher ${highest}; not repairing.`)
    return false
  }
  const spec = `${PACKAGE}@${requestedVersion}`
  console.log(`npm published ${spec} but latest is ${latestVersion}; running npm dist-tag add ${spec} latest`)
  const result = spawnSync('npm', ['dist-tag', 'add', spec, 'latest'], {
    encoding: 'utf8',
    env: { ...process.env, NODE_AUTH_TOKEN: process.env.NPM_TOKEN, npm_config_registry: REGISTRY },
  })
  const output = `${result.stdout || ''}${result.stderr || ''}`.trim()
  if (output) console.log(output)
  if (result.status !== 0) {
    console.error(`latest repair failed (exit ${result.status})`)
    return false
  }
  await sleep(3_000)
  const after = await packument()
  const nowLatest = after?.['dist-tags']?.latest
  console.log(`latest after repair: ${nowLatest || 'unknown'}`)
  return nowLatest === requestedVersion
}

const deadline = Date.now() + waitMs
let last = ''
let repairAttempted = false

for (;;) {
  let problem = null
  try {
    problem = await versionReadback()
  } catch (error) {
    problem = `readback error: ${error.name || 'network error'}`
  }
  if (!problem) {
    const doc = await packument()
    const latestVersion = doc?.['dist-tags']?.latest
    if (typeof latestVersion === 'string' && compareVersions(latestVersion, requestedVersion) >= 0) {
      console.log(`${PACKAGE}@${requestedVersion} is public, latest=${latestVersion}, tarball integrity verified`)
      process.exit(0)
    }
    if (!repairAttempted && repairEnabled) {
      repairAttempted = true
      if (await repairLatestTag(latestVersion || 'unknown')) {
        console.log(`${PACKAGE}@${requestedVersion} is public, latest repaired, tarball integrity verified`)
        process.exit(0)
      }
    }
    problem = `latest still ${latestVersion || 'unknown'}`
  }
  if (problem !== last) {
    const state = await lifecycle()
    console.log(`${PACKAGE}@${requestedVersion} is not ready yet: ${problem}`)
    console.log(`  age ${fmt(releaseAgeMs())}, grace ${fmt(graceMs)}, npm lifecycle: ${state.detail}`)
  }
  last = problem
  const state = await lifecycle()
  if (state.state === 'validating' || state.state === 'pending') {
    if (releaseAgeMs() >= stuckMs) {
      console.error(`${PACKAGE}@${requestedVersion} stayed ${fmt(releaseAgeMs())} in npm ${state.detail}, above ${fmt(stuckMs)}.`)
      console.error('npm accepted the publish but did not release it; contact npm support.')
      process.exit(1)
    }
    if (Date.now() >= deadline) break
    await sleep(Math.min(20_000, Math.max(0, deadline - Date.now())))
    continue
  }
  if (releaseAgeMs() >= graceMs) {
    console.error(`${PACKAGE}@${requestedVersion} still not public ${fmt(releaseAgeMs())} after release, and npm has no such version (${state.detail}).`)
    if (!(await packument())) {
      console.error('Registry has no packument for ' + PACKAGE + ' at all. For a brand-new scoped package the OIDC publish job cannot create it:')
      console.error('  1) manually run `npm publish --access public` from the release tag as the @songoao25 owner,')
      console.error('  2) configure the Trusted Publisher for publish-npm.yml on npmjs.com, or publish token-backed,')
      console.error('  3) re-run the publish/verify workflow. See docs/RELEASE.md.')
    } else {
      console.error('The publish did not take effect (job did not run / was rejected / version mismatch). Check the publish logs.')
    }
    process.exit(1)
  }
  if (Date.now() >= deadline) break
  await sleep(Math.min(20_000, Math.max(0, deadline - Date.now())))
}

const finalState = await lifecycle()
if (finalState.state === 'validating' || finalState.state === 'pending') {
  console.error(`Result: not public yet — npm accepted ${PACKAGE}@${requestedVersion} (${finalState.detail}); re-run verification later.`)
} else {
  console.error(`Result: publish not confirmed — ${PACKAGE}@${requestedVersion} is still not publicly downloadable (${finalState.detail}). Check publish logs and npm authorization.`)
}
process.exit(1)
