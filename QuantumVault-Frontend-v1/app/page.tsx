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

  useEffect(() => {
    let active = true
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
    return () => { active = false }
  }, [])

  if (restoring) return <main className="flex min-h-screen items-center justify-center bg-surface text-on-surface">Opening your workspace…</main>

  if (!session && !authMode) return <LandingPage onAuth={setAuthMode} />

  if (!session) {
    return (
      <LoginView
        initialMode={authMode ?? "signin"}
        onBack={() => setAuthMode(null)}
        onSignIn={(token, email, kyberPublicKey) => {
          const nextSession = { token, email, kyberPublicKey }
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
    />
  )
}
