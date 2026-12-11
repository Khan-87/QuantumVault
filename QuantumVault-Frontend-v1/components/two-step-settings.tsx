"use client"
import { AuthenticatorSettings } from "./authenticator-settings"
import { useEffect, useRef, useState } from "react"
import { twoStepSettings, fetchUserSalt } from "@/lib/api"
import { flushVaultState } from "@/lib/vault-state"
import { deriveWrappingKey, DEFAULT_ARGON2_PARAMS } from "@/lib/crypto"

export function TwoStepSettings({email, token, onSessionEnded}: {email: string; token: string; onSessionEnded: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [unavailable, setUnavailable] = useState("")
  const [password, setPassword] = useState("")
  const [code, setCode] = useState("")
  const [challenge, setChallenge] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [done, setDone] = useState(false)
  useEffect(() => {
    let active = true
    twoStepSettings(token).then(result => {if (active) setEnabled(result.emailEnabled === true)})
      .catch(e => {if (active) setUnavailable(e.message)})
    return () => {active = false}
  }, [token])
  function close() {
    if (busy) return
    dialog.current?.close(); setPassword(""); setCode(""); setChallenge(""); setError("")
    if (done) onSessionEnded()
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("")
    const purpose = enabled ? 'disable-email' : 'enable-email'
    try {
      if (challenge) {
        await flushVaultState()
        await twoStepSettings(token, {action: 'confirm', purpose, challengeId: challenge, code})
        setDone(true); setCode("")
      } else {
        const salt = await fetchUserSalt(email)
        if (!salt) throw new Error("Could not load your account.")
        const derived = await deriveWrappingKey(password, salt.salt, salt.argon2Params || DEFAULT_ARGON2_PARAMS)
        const result = await twoStepSettings(token, {action: 'start', purpose, authHash: derived.authKey})
        if (!result.challengeId) throw new Error("Could not start verification.")
        setChallenge(result.challengeId); setPassword("")
      }
    } catch (e) {setError(e instanceof Error ? e.message : "Could not update verification.")}
    finally {setBusy(false)}
  }
  return <section className="space-y-4 rounded-xl border border-outline-variant bg-surface-container-low p-6">
    <h2 className="font-semibold">Two-step verification</h2>
    <div className="flex items-center justify-between gap-4"><div><h3>Email verification</h3><p className="text-sm text-on-surface-variant">Receive a code at every new sign-in.</p></div>
      <button type="button" role="switch" aria-checked={enabled === true} aria-label="Email verification" disabled={enabled === null} onClick={() => {setDone(false); dialog.current?.showModal()}} className={`h-7 w-12 shrink-0 rounded-full p-1 disabled:opacity-50 ${enabled ? 'bg-primary' : 'bg-outline-variant'}`}><span className={`block size-5 rounded-full bg-white transition-transform ${enabled ? 'translate-x-5' : ''}`} /></button>
    </div>
    {unavailable && <p role="status" className="text-sm text-on-surface-variant">{unavailable}</p>}
    <AuthenticatorSettings email={email} token={token} onSessionEnded={onSessionEnded} />
    <dialog ref={dialog} onCancel={event => {event.preventDefault(); close()}} className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-outline-variant bg-surface-container-low p-6 text-on-surface backdrop:bg-black/50">
      {done ? <div className="space-y-5"><h2 className="text-xl font-semibold">Verification setting updated</h2><p role="status">Email verification is now {enabled ? 'off' : 'on'}. Your previous sessions have been signed out.</p><button autoFocus onClick={close} className="rounded-lg bg-primary px-4 py-2 text-on-primary">Sign in again</button></div> : <form onSubmit={submit} className="space-y-5">
        <h2 className="text-xl font-semibold">{enabled ? 'Turn off' : 'Set up'} email verification</h2>
        <p className="text-sm text-on-surface-variant">{challenge ? `Enter the code sent to ${email}. It expires in 10 minutes.` : 'Confirm your password, then verify the code sent to your email.'}</p>
        <p className="text-sm text-on-surface-variant">After this change, sign in again on your devices. If enabled, you need access to this email to sign in, including after password recovery.</p>
        {challenge ? <label className="block text-sm">Verification code<input autoFocus required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{8}" maxLength={8} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} className="mt-2 h-12 w-full rounded-lg border border-outline-variant bg-surface-container px-3" /></label> : <label className="block text-sm">Current password<input autoFocus type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} className="mt-2 h-12 w-full rounded-lg border border-outline-variant bg-surface-container px-3" /></label>}
        {challenge && <p className="text-xs text-on-surface-variant">Need a new code? Cancel, wait a minute, and start again.</p>}
        {error && <p role="alert" className="text-sm text-error">{error}</p>}
        <div className="flex justify-between gap-4"><button type="button" disabled={busy} onClick={close}>Cancel</button><button disabled={busy} className="rounded-lg bg-primary px-4 py-2 text-on-primary disabled:opacity-50">{busy ? 'Please wait…' : challenge ? 'Confirm' : 'Send code'}</button></div>
      </form>}
    </dialog>
  </section>
}
