// Package identity and DSH environment facts for dsh-model-sync.
// Kept in one place so the host updater, client page, build and release checks
// all agree on the scoped npm package name.
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PACKAGE_NAME = '@songoao25/dsh-model-sync'
export const UPDATE_REGISTRY_ORIGIN = 'https://registry.npmjs.org'
export const PACKAGE_FILE = new URL('../package.json', import.meta.url)
export const PACKAGE_DIR = dirname(fileURLToPath(PACKAGE_FILE))

export function packageVersion(packageDir = PACKAGE_DIR) {
  try {
    const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0'
  } catch { return '0.0.0' }
}

export function resolveDshHome(env = process.env) {
  const configured = typeof env?.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  return configured.length > 0 ? configured : join(homedir(), '.dsh')
}

// Self-update is enabled only when this package is actually loaded from a
// profile's installed package directory. A checkout or link: install resolves
// outside DSH_HOME/profiles and must never rewrite the user's working copy.
export function isLoadedAsProfilePlugin(packageDir = PACKAGE_DIR, env = process.env) {
  try {
    const real = realpathSync(packageDir)
    const profilesRoot = realpathSync(join(resolveDshHome(env), 'profiles')) + sep
    if (process.platform === 'win32' || process.platform === 'darwin') {
      return real.toLowerCase().startsWith(profilesRoot.toLowerCase())
    }
    return real.startsWith(profilesRoot)
  } catch { return false }
}
