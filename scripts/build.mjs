// Build: copy src/*.js to lib/ (plain ESM, no bundler) and syntax-check.
// lib/ is committed so GitHub installs work without a build step.
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = join(root, 'src')
const libDir = join(root, 'lib')
mkdirSync(libDir, { recursive: true })
for (const file of readdirSync(srcDir).filter((f) => f.endsWith('.js')).sort()) {
  copyFileSync(join(srcDir, file), join(libDir, file))
  execFileSync(process.execPath, ['--check', join(libDir, file)], { stdio: 'inherit' })
  console.log(`lib/${file} ok`)
}
