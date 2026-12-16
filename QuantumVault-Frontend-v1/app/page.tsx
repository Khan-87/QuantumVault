"use client"

import { useEffect, useState } from "react"
import { LandingPage } from "@/components/landing-page"
import { LoginView } from "@/components/login-view"
import { Dashboard } from "@/components/dashboard"

import { clearVaultState } from "@/lib/vault-state"
import { clearSessionPrivateKey } from "@/lib/session-keys"
import { clearPersistedSession, persistSession, restorePersistedSession } from "@/lib/persisted-session"

export interface UserSession {
  token: string
  email: string
  kyberPublicKey: Uint8Array
  vaultKey?: CryptoKey
}

export default function Page() {
  const [authMode, setAuthMode] = useState<"signin" | "signup" | null>(null)
  const [session, setSession] = useState<UserSession | null>(null)
  const [restoring, setRestoring] = useState(true)
  const [landingSection, setLandingSection] = useState(false)
  const [signInNotice, setSignInNotice] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const syncSection = () => setLandingSection(['#features', '#security', '#articles', '#pricing'].includes(window.location.hash))
    syncSection()
    window.addEventListener('hashchange', syncSection)
    const url = new URL(window.location.href)
    const mode = url.searchParams.get("auth")
    if (mode === "signin" || mode === "signup") {
      setAuthMode(mode)
      url.searchParams.delete("auth")
      window.history.replaceState(null, "", url.pathname + url.search + url.hash)
    }
    void restorePersistedSession().then(saved => {
      if (active && saved) setSession(saved)
    }).finally(() => { if (active) setRestoring(false) })
    return () => { active = false; window.removeEventListener("hashchange", syncSection) }
  }, [])

  if (restoring) return <main className="flex min-h-screen items-center justify-center bg-surface text-on-surface">Opening your workspace…</main>

  if ((!session || landingSection) && !authMode) return <LandingPage onAuth={mode => {
    if (session) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search)
      setLandingSection(false)
    } else setAuthMode(mode)
  }} />

  if (!session) {
    return (
      <LoginView
        initialMode={authMode ?? "signin"}
        notice={signInNotice}
        onBack={() => { setSignInNotice(null); setAuthMode(null) }}
        onSignIn={(token, email, kyberPublicKey) => {
          const nextSession = { token, email, kyberPublicKey }
          setSignInNotice(null)
          persistSession(nextSession)
          setSession(nextSession)
        }}
      />
    )
  }

  return (
    <Dashboard
      session={session}
      onSignOut={() => { clearPersistedSession(); clearSessionPrivateKey(); clearVaultState(); setSession(null); setAuthMode(null) }}
      onSessionTokenChanged={token => setSession(current => { if (!current) return null; const updated = { ...current, token }; persistSession(updated); return updated })}
      onSessionExpired={() => {
        // The server already rejects this session, so there is nothing left to save.
        clearPersistedSession(); clearSessionPrivateKey(); clearVaultState(); setSession(null)
        setSignInNotice("You've been signed out. Please sign in again."); setAuthMode("signin")
      }}
    />
  )
}
