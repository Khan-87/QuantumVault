"use client"

import { useState } from "react"
import { LoginView } from "@/components/login-view"
import { Dashboard } from "@/components/dashboard"

import { clearVaultState } from "@/lib/vault-state"
import { clearSessionPrivateKey } from "@/lib/session-keys"

export interface UserSession {
  token: string
  email: string
  kyberPublicKey: Uint8Array
  vaultKey?: CryptoKey
}

export default function Page() {
  const [session, setSession] = useState<UserSession | null>(null)

  if (!session) {
    return (
      <LoginView
        onSignIn={(token, email, kyberPublicKey) => {
          setSession({ token, email, kyberPublicKey })
        }}
      />
    )
  }

  return (
    <Dashboard
      session={session}
      onSignOut={() => { clearSessionPrivateKey(); clearVaultState(); setSession(null) }}
    />
  )
}
