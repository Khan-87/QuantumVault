/**
 * Detects when this device's sign-in has been ended elsewhere, for example by a
 * password change with "Sign out of all other devices", a recovery-key reset or
 * the token expiring.
 *
 * Some 401 responses mean something else (such as "Current password is
 * incorrect"), so a 401 alone never signs anyone out. It only triggers a check
 * against an endpoint that accepts any valid session; the device is signed out
 * only if that check is also rejected.
 */

const API_URL = process.env.NEXT_PUBLIC_API_URL || ''
const PROBE_PATH = 'auth/two-step'
const FOCUS_CHECK_INTERVAL_MS = 30_000
/** While the tab is visible, re-check this often so an idle screen also notices. */
const BACKGROUND_CHECK_INTERVAL_MS = 60_000

function apiBase(): string {
  return new URL(API_URL || '/', window.location.href).href
}

function requestUrl(input: RequestInfo | URL): string {
  if (input instanceof Request) return input.url
  return new URL(String(input), window.location.href).href
}

function hasBearerToken(input: RequestInfo | URL, init?: RequestInit): boolean {
  const headers = new Headers(input instanceof Request ? input.headers : undefined)
  new Headers(init?.headers).forEach((value, name) => headers.set(name, value))
  return /^Bearer \S+/.test(headers.get('Authorization') || '')
}

/**
 * Watch for an ended session while the workspace is open. Returns a cleanup
 * function that removes the watcher.
 */
export function watchSessionExpiry(getToken: () => string, onExpired: () => void): () => void {
  const originalFetch = window.fetch.bind(window)
  const base = apiBase()
  let checking: Promise<void> | null = null
  let lastFocusCheck = 0
  let ended = false

  function check(): Promise<void> {
    if (ended) return Promise.resolve()
    if (checking) return checking
    checking = (async () => {
      try {
        const token = getToken()
        const response = await originalFetch(`${API_URL}${PROBE_PATH}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        // If this device received a replacement token meanwhile (its own password
        // change), the rejected request used the old token: stay signed in.
        if (response.status === 401 && !ended && token === getToken()) {
          ended = true
          onExpired()
        }
      } catch {
        // Network problems are not a signed-out session; try again later.
      } finally {
        checking = null
      }
    })()
    return checking
  }

  const watchedFetch: typeof window.fetch = async (input, init) => {
    const response = await originalFetch(input, init)
    if (response.status === 401 && !ended && requestUrl(input).startsWith(base) && hasBearerToken(input, init)) void check()
    return response
  }
  window.fetch = watchedFetch

  // Also check when the person returns to this tab, so they see the sign-in
  // screen straight away instead of only after their next action fails.
  function onVisible() {
    if (document.visibilityState !== 'visible') return
    const now = Date.now()
    if (now - lastFocusCheck < FOCUS_CHECK_INTERVAL_MS) return
    lastFocusCheck = now
    void check()
  }
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('focus', onVisible)
  const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void check() }, BACKGROUND_CHECK_INTERVAL_MS)

  return () => {
    ended = true
    if (window.fetch === watchedFetch) window.fetch = originalFetch
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('focus', onVisible)
  }
}
