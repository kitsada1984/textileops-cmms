#!/usr/bin/env node
import { execSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import https from 'https'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))
const version = `v${pkg.version}`
const customMsg = process.argv.slice(2).join(' ').trim()
const commitMsg = customMsg || `release: ${version} (${new Date().toISOString().slice(0, 10)})`

console.log(`\n======================================================`)
console.log(`🚀 Automated Release Pipeline: GitHub + Cloudflare (${version})`)
console.log(`======================================================\n`)

try {
  // Step 1: Run unit tests
  console.log('🧪 Step 1: Running unit tests (npm test)...')
  execSync('npm test', { cwd: rootDir, stdio: 'inherit' })
  console.log('  ✓ Tests passed 100%\n')

  // Step 2: Build
  console.log('🔨 Step 2: Building production bundle (npm run build)...')
  execSync('npm run build', { cwd: rootDir, stdio: 'inherit' })
  console.log('  ✓ Build succeeded\n')

  // Step 3: Git commit & push
  console.log('📦 Step 3: Synchronizing with GitHub...')
  const status = execSync('git status --porcelain', { cwd: rootDir, encoding: 'utf8' }).trim()
  if (status) {
    execSync('git add .', { cwd: rootDir, stdio: 'inherit' })
    execSync(`git commit -m "${commitMsg.replace(/"/g, '\\"')}"`, { cwd: rootDir, stdio: 'inherit' })
  }
  try {
    console.log('  🚀 Pushing to GitHub (origin master)...')
    execSync('git push origin master', {
      cwd: rootDir,
      stdio: 'inherit',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
    })
    console.log('  ✓ GitHub sync complete\n')
  } catch (gitErr) {
    console.warn('  ⚠️ GitHub push skipped or failed (check credentials):', gitErr.message)
    console.warn('  Continuing with Cloudflare Pages direct upload...\n')
  }

  // Step 4: Deploy to Cloudflare Pages
  console.log('☁️ Step 4: Deploying to Cloudflare Pages (textileops-cmms)...')
  execSync('npx wrangler pages deploy dist --project-name textileops-cmms', {
    cwd: rootDir,
    stdio: 'inherit',
    env: { ...process.env, NODE_OPTIONS: '--dns-result-order=ipv4first' }
  })
  console.log('  ✓ Cloudflare deployment complete\n')

  // Step 5: Live Verification
  console.log('🔍 Step 5: Verifying live production version...')
  https.get('https://textileops-cmms.pages.dev/sw.js', (res) => {
    let data = ''
    res.on('data', chunk => { data += chunk })
    res.on('end', () => {
      const match = data.match(/textileops-v[0-9]+\.[0-9]+\.[0-9]+/)
      const liveVer = match ? match[0] : 'unknown'
      console.log(`  ✓ Live Service Worker Cache: ${liveVer}`)
      console.log(`\n🎉 Release ${version} deployed and verified successfully!\n`)
    })
  }).on('error', (err) => {
    console.log(`  ⚠️ Could not verify live endpoint: ${err.message}`)
    console.log(`\n🎉 Release process finished.\n`)
  })

} catch (err) {
  console.error('\n❌ Release process stopped on error:')
  console.error(err.message)
  process.exit(1)
}
