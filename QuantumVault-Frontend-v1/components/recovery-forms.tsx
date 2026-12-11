"use client"

import { useEffect, useState } from "react"
import { generateRecoveryKey } from "@/lib/recovery-key"
import { requestRecoveryCode, resetPasswordWithRecovery, setupSessionRecovery, recoveryStatus } from "@/lib/recovery-flow"

const input = "mt-2 w-full rounded-md border border-outline-variant bg-surface-container p-3 text-on-surface"
const button = "rounded-md bg-primary px-4 py-2 text-on-primary disabled:opacity-50"

export function RecoveryKeyDownload({ value, saved, onSaved }: { value: string; saved: boolean; onSaved: (saved: boolean) => void }) {
  const [downloaded, setDownloaded] = useState(false)
  function download() {
    const url = URL.createObjectURL(new Blob([value + "\n"], { type: "text/plain" }))
    const a = document.createElement("a"); a.href = url; a.download = "QuantumVault-recovery-key.txt"; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000); setDownloaded(true)
  }
  return <div className="space-y-3 rounded-md border border-outline-variant p-4">
    <h2 className="font-semibold">Save your recovery key</h2>
    <p className="text-sm text-on-surface-variant">Keep this key somewhere private and safe, outside QuantumVault. You need it and access to your email to reset a forgotten password. Without your password or this key, we cannot recover your files.</p>
    <button type="button" className={button} onClick={download}>Download recovery key</button>
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={!downloaded} checked={saved} onChange={e => onSaved(e.target.checked)} />I have saved my recovery key safely.</label>
  </div>
}

export function RecoverySetup({ token, email }: { token: string; email: string }) {
  const [key, setKey] = useState(""); const [saved, setSaved] = useState(false)
  const [password, setPassword] = useState(""); const [busy, setBusy] = useState(false)
  const [error, setError] = useState(""); const [done, setDone] = useState(false)
  const [checked, setChecked] = useState(false)
  useEffect(() => {
    let active = true
    recoveryStatus(token).then(result => { if (active) { setDone(result.enabled); setChecked(true) } })
      .catch(() => { if (active) setError("Could not check recovery status. Reload Settings to retry.") })
    return () => { active = false }
  }, [token])
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (!saved) return; setBusy(true); setError("")
    try { await setupSessionRecovery(token, email, password, key); setDone(true); setKey(""); setPassword("") }
    catch (e) { setError(e instanceof Error ? e.message : "Could not enable recovery.") }
    finally { setBusy(false) }
  }
  return <section className="rounded-xl border border-outline-variant bg-surface-container-low p-5 space-y-3">
    <h2 className="font-semibold">Password recovery</h2>
    <p className="text-sm text-on-surface-variant">Enable recovery before you forget your password. An existing recovery key remains valid; this setup cannot replace it.</p>
    {!checked ? <p role="status">{error || "Checking recovery status…"}</p> : done ? <p role="status">Recovery is enabled. Keep your downloaded key safe.</p> : key ? <form onSubmit={submit} className="space-y-4">
      <RecoveryKeyDownload value={key} saved={saved} onSaved={setSaved} />
      <label className="block">Current password<input className={input} type="password" autoComplete="current-password" required value={password} disabled={busy} onChange={e => setPassword(e.target.value)} /></label>
      {error && <p role="alert" className="text-error">{error}</p>}
      <div className="flex justify-between gap-4"><button type="button" disabled={busy} onClick={() => {setKey(""); setPassword(""); setSaved(false); setError("")}}>Cancel</button><button className={button} disabled={!saved || busy}>{busy ? "Enabling…" : "Enable recovery"}</button></div>
    </form> : <button className={button} onClick={() => setKey(generateRecoveryKey())}>Set up recovery key</button>}
  </section>
}

export function ForgotPassword({ initialEmail, onBack }: { initialEmail: string; onBack: () => void }) {
  const [email, setEmail] = useState(initialEmail); const [sent, setSent] = useState(false)
  const [code, setCode] = useState(""); const [key, setKey] = useState("")
  const [password, setPassword] = useState(""); const [confirm, setConfirm] = useState("")
  const [busy, setBusy] = useState(false); const [error, setError] = useState("")
  const [notice, setNotice] = useState(""); const [done, setDone] = useState(false)
  async function send() {
    setBusy(true); setError("")
    try { await requestRecoveryCode(email); setSent(true); setNotice("If recovery is enabled for this account, a code is on its way. Check your inbox and spam folder.") }
    catch (e) { setError(e instanceof Error ? e.message : "Could not request a code.") }
    finally { setBusy(false) }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (!sent) { await send(); return }
    setError(""); if (password !== confirm) { setError("Passwords do not match."); return }
    setBusy(true)
    try { await resetPasswordWithRecovery(email, code, key, password); setDone(true); setCode(""); setKey(""); setPassword(""); setConfirm(""); setNotice("") }
    catch (e) { setError(e instanceof Error ? e.message : "Could not reset your password.") }
    finally { setBusy(false) }
  }
  return <main className="flex min-h-screen items-center justify-center bg-surface p-4"><section className="w-full max-w-md rounded-xl border border-outline-variant bg-surface-container-low p-6 space-y-4">
    <h1 className="text-xl font-semibold">Reset password</h1>
    {done ? <p role="status">Your password has been reset. Sign in with your new password. Previous sessions can no longer make authenticated requests.</p> : <>
      <p className="text-sm text-on-surface-variant">Use the recovery key you saved when setting up your account and a code sent to your email. Email alone cannot unlock your encrypted files.</p>
      <form onSubmit={submit} className="space-y-4">
        <label className="block">Email<input className={input} type="email" autoComplete="email" required disabled={sent || busy} value={email} onChange={e => setEmail(e.target.value)} /></label>
        {sent && <>
          <label className="block">Email verification code<input className={input} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}" maxLength={8} required disabled={busy} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} /></label>
          <label className="block">Recovery key<input className={input} type="password" autoComplete="off" placeholder="QV1-…" required disabled={busy} value={key} onChange={e => setKey(e.target.value.trim())} /></label>
          <label className="block">New password<input className={input} type="password" autoComplete="new-password" required disabled={busy} value={password} onChange={e => setPassword(e.target.value)} /></label>
          <p className="text-sm text-on-surface-variant">Use at least 12 characters with uppercase and lowercase letters, a number, and a symbol.</p>
          <label className="block">Confirm password<input className={input} type="password" autoComplete="new-password" required disabled={busy} value={confirm} onChange={e => setConfirm(e.target.value)} /></label>
        </>}
        {error && <p role="alert" className="text-error">{error}</p>}
        {notice && <p role="status" className="text-sm">{notice}</p>}
        <div className="flex items-center justify-between gap-4">{sent && <button type="button" disabled={busy} onClick={() => void send()} className="text-secondary underline">Resend code</button>}<button className={button} disabled={busy}>{busy ? "Please wait…" : sent ? "Reset password" : "Send verification code"}</button></div>
      </form>
    </>}
    <button disabled={busy} onClick={onBack} className="text-secondary underline">Back to sign in</button>
  </section></main>
}
