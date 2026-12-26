// Build: copy host modules from src/ to lib/ and syntax-check them, then wrap
// src/client-bundle.js into the browser module format lib/client.js.
// lib/ is committed so GitHub and npm installs work without a build step.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = join(root, 'src')
const libDir = join(root, 'lib')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
mkdirSync(libDir, { recursive: true })

const hostFiles = readdirSync(srcDir).filter((f) => f.endsWith('.js') && f !== 'client-bundle.js').sort()
for (const file of hostFiles) {
  copyFileSync(join(srcDir, file), join(libDir, file))
  execFileSync(process.execPath, ['--check', join(libDir, file)], { stdio: 'inherit' })
  console.log(`lib/${file} ok`)
}

// The client artifact registers a lazy factory whose id equals the package name
// (DSH module table key), matching the official plugin client bundle shape.
const clientSource = readFileSync(join(srcDir, 'client-bundle.js'), 'utf8')
const wrapped = [
  `window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => {`,
  'var module = { exports: {} }; var exports = module.exports;',
  clientSource,
  'return module.exports;',
  '} });',
  '',
].join('\n')
writeFileSync(join(libDir, 'client.js'), wrapped)
execFileSync(process.execPath, ['--check', join(libDir, 'client.js')], { stdio: 'inherit' })
console.log('lib/client.js ok')
