"use client"
import { useState } from "react"

export function SigninCodeForm({email, emailRequired, authenticatorRequired, onVerify, onCancel}: {
  email: string; emailRequired: boolean; authenticatorRequired: boolean;
  onVerify: (emailCode: string, authenticatorCode: string) => Promise<void>; onCancel: () => void
}) {
  const [code, setCode] = useState("")
  const [authenticator, setAuthenticator] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("")
    try { await onVerify(code, authenticator.trim()) } catch (e) {setError(e instanceof Error ? e.message : "Could not verify code."); setBusy(false)}
  }
  return <main className="flex min-h-screen items-center justify-center bg-surface p-4">
    <form onSubmit={submit} className="w-full max-w-md space-y-5 rounded-xl border border-outline-variant bg-surface-container-low p-8">
      <h1 className="text-xl font-semibold">Verify your sign-in</h1>
      {emailRequired && <><p className="text-sm text-on-surface-variant">Enter the 8-digit code sent to {email}. It expires in 10 minutes.</p>
        <label className="block text-sm">Email verification code<input autoFocus autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{8}" maxLength={8} required disabled={busy} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} className="mt-2 h-12 w-full rounded-lg border border-outline-variant bg-surface-container px-3" /></label></>}
      {authenticatorRequired && <label className="block text-sm">Authenticator code or backup code<input autoFocus={!emailRequired} autoComplete={emailRequired ? "off" : "one-time-code"} required disabled={busy} value={authenticator} maxLength={23} onChange={e => setAuthenticator(e.target.value)} className="mt-2 h-12 w-full rounded-lg border border-outline-variant bg-surface-container px-3" /><span className="mt-1 block text-xs text-on-surface-variant">Enter the six-digit code from your authenticator app, or a one-use backup code.</span></label>}
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
      <button disabled={busy} className="w-full rounded-lg bg-primary px-4 py-3 text-on-primary disabled:opacity-50">{busy ? "Signing in…" : "Verify and sign in"}</button>
      <button type="button" disabled={busy} onClick={onCancel} className="text-sm text-secondary underline">Back to sign-in</button>
      {emailRequired && <p className="text-xs text-on-surface-variant">Need a new code? Wait a minute, then return to sign-in and enter your password again.</p>}
    </form>
  </main>
}
