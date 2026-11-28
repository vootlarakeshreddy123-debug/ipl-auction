import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

if (!url || !key) {
  throw new Error(
    'Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. Copy .env.example to .env.local.'
  )
}

/**
 * Give every browser tab its own stable auth key. window.name survives a
 * reload, but a newly opened tab gets a new browsing-context name. This
 * prevents two participant tabs from sharing/rotating the same refresh token.
 */
function getTabId(): string {
  const prefix = '__ipl_auction_tab__:'
  const currentName = window.name

  if (currentName.startsWith(prefix)) {
    return currentName.slice(prefix.length)
  }

  const legacyTabId = window.sessionStorage.getItem('ipl-auction-tab-id')
  const openedFromAnotherTab = !!window.opener
  const tabId =
    legacyTabId && !openedFromAnotherTab
      ? legacyTabId
      : typeof window.crypto.randomUUID === 'function'
        ? window.crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`

  window.name = `${prefix}${tabId}`
  window.sessionStorage.setItem('ipl-auction-tab-id', tabId)
  return tabId
}

const tabId = getTabId()
const authStorageKey = `ipl-auction-auth-${tabId}`
const legacyStorageKey = `ipl-auction-auth-${window.sessionStorage.getItem('ipl-auction-tab-id') ?? ''}`

// Move an existing same-tab session from sessionStorage to durable,
// tab-specific localStorage. A newly opened tab must not inherit the opener's
// participant identity, so migration is skipped when window.opener is present.
if (!window.opener && !window.localStorage.getItem(authStorageKey)) {
  const legacySession = window.sessionStorage.getItem(legacyStorageKey)
  if (legacySession) window.localStorage.setItem(authStorageKey, legacySession)
}

const tabAuthStorage = {
  getItem: (key: string) => window.localStorage.getItem(key),
  setItem: (key: string, value: string) => window.localStorage.setItem(key, value),
  removeItem: (key: string) => window.localStorage.removeItem(key),
}

export const supabase = createClient(url, key, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storage: tabAuthStorage,
    storageKey: authStorageKey,
  },

  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
})
