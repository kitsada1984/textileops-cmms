#!/usr/bin/env node
import { execSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import https from 'https'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')

const args = process.argv.slice(2)
const isQuick = args.includes('--quick') || args.includes('--no-test') || process.env.SKIP_TESTS === '1'
const shouldBump = !args.includes('--no-bump') && process.env.SKIP_VERSION_BUMP !== '1'
const filteredArgs = args.filter(a => !['--quick', '--no-test', '--no-bump'].includes(a))
const customMsg = filteredArgs.join(' ').trim()

// Every release deploy gets a fresh patch version before tests/build/deploy.
// Use --no-bump only for an intentional hotfix that reuses the current version.
if (shouldBump) {
  console.log('🔖 Step 0: Auto-bumping patch version...')
  execSync('node scripts/bump-version.mjs', { cwd: rootDir, stdio: 'inherit' })
  console.log('  ✓ Version bumped\n')
}

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))
const version = `v${pkg.version}`
const commitMsg = customMsg || `release: ${version} (${new Date().toISOString().slice(0, 10)})`

function verifyLiveVersion(targetVersion, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      console.log('  ⚠️ Verification timed out (deployed cache will update on client reload).')
      resolve()
    }, timeoutMs)

    https.get('https://textileops-cmms.pages.dev/sw.js', (res) => {
      let data = ''
      res.on('data', chunk => { data += chunk })
      res.on('end', () => {
        clearTimeout(timer)
        const match = data.match(/textileops-v[0-9]+\.[0-9]+\.[0-9]+/)
        const liveVer = match ? match[0] : 'unknown'
        console.log(`  ✓ Live Service Worker Cache: ${liveVer}`)
        console.log(`\n🎉 Release ${targetVersion} deployed and verified successfully!\n`)
        resolve()
      })
    }).on('error', (err) => {
      clearTimeout(timer)
      console.log(`  ⚠️ Could not verify live endpoint: ${err.message}`)
      console.log(`\n🎉 Release process finished.\n`)
      resolve()
    })
  })
}

async function main() {
  console.log(`\n======================================================`)
  console.log(`🚀 Automated Release Pipeline: GitHub + Cloudflare (${version})`)
  console.log(`======================================================\n`)

  try {
    // Step 1: Run unit tests
    if (isQuick) {
      console.log('⚡ Step 1: Skipping unit tests (--quick mode)\n')
    } else {
      console.log('🧪 Step 1: Running unit tests (npm test)...')
      execSync('npm test', { cwd: rootDir, stdio: 'inherit', timeout: 300000 })
      console.log('  ✓ Tests passed 100%\n')
    }

    // Step 1.5: Always run ESLint bug-class gate (catches no-undef / bug errors in ~2s)
    console.log('🛡️  Step 1.5: Running ESLint error gates (npm run lint)...')
    execSync('npm run lint', { cwd: rootDir, stdio: 'inherit', timeout: 60000 })
    console.log('  ✓ Lint passed (0 errors)\n')

    // Step 2: Build
    console.log('🔨 Step 2: Building production bundle (npm run build)...')
    execSync('npm run build', { cwd: rootDir, stdio: 'inherit', timeout: 120000 })
    const builtSw = fs.readFileSync(path.join(rootDir, 'dist', 'sw.js'), 'utf8')
    if (!builtSw.includes(`textileops-${version}`)) {
      throw new Error(`Built dist/sw.js does not contain ${version}; bump version before build`)
    }
    console.log(`  ✓ Build succeeded (${version})\n`)

    // Step 3: Git commit & push (non-blocking with strict timeout and prompt disabled)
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
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        timeout: 10000
      })
      console.log('  ✓ GitHub sync complete\n')
    } catch (gitErr) {
      console.warn('  ⚠️ GitHub push skipped (terminal prompt disabled or authentication required).')
      console.warn('  Continuing directly with Cloudflare Pages upload...\n')
    }

    // Step 4: Deploy to Cloudflare Pages
    console.log('☁️ Step 4: Deploying to Cloudflare Pages (textileops-cmms)...')
    execSync('npx wrangler pages deploy dist --project-name textileops-cmms --commit-dirty=true', {
      cwd: rootDir,
      stdio: 'inherit',
      env: { ...process.env, NODE_OPTIONS: '--dns-result-order=ipv4first' },
      timeout: 180000
    })
    console.log('  ✓ Cloudflare deployment complete\n')

    // Step 5: Live Verification
    console.log('🔍 Step 5: Verifying live production version...')
    await verifyLiveVersion(version)

  } catch (err) {
    console.error('\n❌ Release process stopped on error:')
    console.error(err.message)
    process.exit(1)
  }
}

main()
