#!/usr/bin/env node
import { execSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))
const version = pkg.version || 'unknown'
const customMsg = process.argv.slice(2).join(' ').trim()
const commitMsg = customMsg || `sync: automatic sync v${version} (${new Date().toISOString().slice(0, 10)})`

console.log(`\n========================================`)
console.log(`🔄 Syncing with GitHub (v${version})`)
console.log(`========================================\n`)

try {
  // Check git status
  const status = execSync('git status --porcelain', { cwd: rootDir, encoding: 'utf8' }).trim()
  if (!status) {
    console.log('ℹ️  No changes to commit. Everything is up to date locally.')
  } else {
    console.log('📦 Staging changes (git add .)...')
    execSync('git add .', { cwd: rootDir, stdio: 'inherit' })

    console.log(`📝 Committing: "${commitMsg}"...`)
    execSync(`git commit -m "${commitMsg.replace(/"/g, '\\"')}"`, { cwd: rootDir, stdio: 'inherit' })
  }

  console.log('🚀 Pushing to GitHub (origin master)...')
  execSync('git push origin master', {
    cwd: rootDir,
    stdio: 'inherit',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    timeout: 15000
  })
  console.log('\n✅ Successfully pushed to GitHub master branch!\n')
} catch (err) {
  console.error('\n❌ Git sync encountered an issue:')
  console.error(err.message)
  console.log('\n💡 Tip: If authentication failed, ensure your SSH key is added to GitHub (https://github.com/settings/keys) or GitHub Personal Access Token is configured.\n')
  process.exit(1)
}
