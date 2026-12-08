// src/api/dbClient.js
// Universal Database Switcher: Provides seamless switching between Supabase and Cloudflare D1

import { supabase } from '../supabase'
import { d1 } from './d1Client'

export function resolveDbProvider({ urlDb = '', stored = '', envProvider = '', allowOverride = false } = {}) {
  if (allowOverride && (urlDb === 'd1' || urlDb === 'supabase')) return urlDb
  if (allowOverride && (stored === 'd1' || stored === 'supabase')) return stored
  return envProvider === 'supabase' ? 'supabase' : 'd1'
}

export function getActiveDbProvider() {
  let urlDb = ''
  let stored = ''
  // Provider switching is a development/migration tool only. Production must
  // never let a URL or localStorage value move the app to the legacy backend.
  const allowOverride = Boolean(import.meta.env.DEV)

  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search)
    urlDb = params.get('db') || ''
    stored = sessionStorage.getItem('textileops_db_provider') || localStorage.getItem('textileops_db_provider') || ''
    if (allowOverride && (urlDb === 'd1' || urlDb === 'supabase')) {
      sessionStorage.setItem('textileops_db_provider', urlDb)
    }
  }

  return resolveDbProvider({
    urlDb,
    stored,
    envProvider: import.meta.env.VITE_DB_PROVIDER,
    allowOverride,
  })
}

export function setDbProvider(provider) {
  if (typeof window !== 'undefined') {
    if (provider === 'd1' || provider === 'supabase') {
      localStorage.setItem('textileops_db_provider', provider)
      sessionStorage.setItem('textileops_db_provider', provider)
      window.location.reload()
    }
  }
}

// Active client proxy: transparently delegates calls to Supabase or D1
export const db = new Proxy({}, {
  get(target, prop) {
    const provider = getActiveDbProvider()
    const activeClient = provider === 'd1' ? d1 : supabase
    const value = activeClient[prop]
    return typeof value === 'function' ? value.bind(activeClient) : value
  }
})

export default db
