"use client"
import { useState } from "react"
import { changePassword, requestPasswordChangeCode, verifyCurrentPassword } from "@/lib/api"
import { Eye, EyeOff, KeyRound, RefreshCw, ShieldCheck, X } from "lucide-react"
import { type Profile } from "@/lib/profile"
import { type NavView } from "@/components/sidebar"
import { formatBytes, STORAGE_LIMIT } from "@/lib/mock-data"
import { readVaultValue, writeVaultValue } from "@/lib/vault-state"

export function AccountSettings({ email, profile, onSaveProfile, token, onPasswordChanged, view, used, breakdown }: {
  email: string; profile: Profile; onSaveProfile: (value: Profile) => Promise<void>; token: string; onPasswordChanged: () => void; view: NavView; used: number; breakdown: {type: string; bytes: number}[]
}) {
  const [first, setFirst] = useState(profile.firstName)
  const [last, setLast] = useState(profile.lastName)
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const [verificationCode, setVerificationCode] = useState("")
  const [codeSent, setCodeSent] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [profileSaving, setProfileSaving] = useState(false)
  const [passwordSaving, setPasswordSaving] = useState(false)
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [passwordChanged, setPasswordChanged] = useState(false)
  const [passwordDialog, setPasswordDialog] = useState(false)
  const [passwordVerified, setPasswordVerified] = useState(false)
  const [showCurrentPassword, setShowCurrentPassword] = useState(false)
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [forgotPassword, setForgotPassword] = useState(false)
  const [passwordGenerated, setPasswordGenerated] = useState(false)
  const [avatar, setAvatar] = useState(() => readVaultValue<string>(`qv_avatar_${email.toLowerCase().trim()}`, ""))
  function uploadAvatar(file: File | undefined) {
    if (!file) return
    if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) { setError("Choose an image smaller than 5 MB."); return }
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas"); canvas.width = 128; canvas.height = 128
        const context = canvas.getContext("2d")
        if (!context) throw new Error("Could not process image")
        const side = Math.min(image.width, image.height)
        context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 128, 128)
        const value = canvas.toDataURL("image/jpeg", 0.75)
        writeVaultValue(`qv_avatar_${email.toLowerCase().trim()}`, value); setAvatar(value); setError(null); setMessage("Profile picture saved.")
      } catch { setError("Could not save your profile picture.") } finally { URL.revokeObjectURL(url) }
    }
    image.onerror = () => { URL.revokeObjectURL(url); setError("Could not read that image.") }
    image.src = url
  }
  async function saveName(event: React.FormEvent) {
    event.preventDefault(); setProfileSaving(true); setError(null); setMessage(null)
    try { await onSaveProfile({ firstName: first, lastName: last }); setMessage("Profile saved.") }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save your profile.") }
    finally { setProfileSaving(false) }
  }
  function closePasswordDialog() {
    if (passwordSaving) return
    setPasswordDialog(false); setPasswordVerified(false); setShowCurrentPassword(false); setShowNewPassword(false); setShowConfirmPassword(false); setForgotPassword(false); setPasswordGenerated(false)
    setCurrent(""); setNext(""); setConfirm(""); setVerificationCode(""); setCodeSent(false)
    setPasswordError(null); setPasswordMessage(null); setPasswordChanged(false)
  }
  function generatePassword() {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*_-+="
    const limit = 256 - (256 % alphabet.length)
    let generated = ""
    do {
      generated = ""
      while (generated.length < 20) {
        const bytes = crypto.getRandomValues(new Uint8Array(32))
        for (const byte of bytes) {
          if (byte < limit) generated += alphabet[byte % alphabet.length]
          if (generated.length === 20) break
        }
      }
    } while (!/[a-z]/.test(generated) || !/[A-Z]/.test(generated) || !/[0-9]/.test(generated) || !/[^a-zA-Z0-9\s]/.test(generated))
    setNext(generated); setConfirm(generated); setShowNewPassword(true); setPasswordGenerated(true); setPasswordError(null)
  }
  async function authenticatePassword(event: React.FormEvent) {
    event.preventDefault(); setPasswordError(null)
    if (!current) { setPasswordError("Enter your current password."); return }
    setPasswordSaving(true)
    try { await verifyCurrentPassword(email, current); setPasswordVerified(true) }
    catch (e) { setPasswordError(e instanceof Error ? e.message : "Could not verify your password.") }
    finally { setPasswordSaving(false) }
  }
  async function savePassword(event: React.FormEvent) {
    event.preventDefault(); setPasswordError(null); setPasswordMessage(null)
    if (!current || !next || !confirm) { setPasswordError("Please fill in all fields."); return }
    if (next !== confirm) { setPasswordError("New passwords do not match."); return }
    const { passwordPolicyError } = await import("@/lib/password-policy")
    const policyError = passwordPolicyError(next)
    if (policyError) { setPasswordError(policyError); return }
    setPasswordSaving(true)
    try {
      if (!codeSent) {
        await requestPasswordChangeCode(token, email, current)
        setCodeSent(true); setPasswordMessage("A verification code has been sent to your email.")
      } else {
        if (!/^\d{8}$/.test(verificationCode)) throw new Error("Enter the 8-digit verification code.")
        await changePassword(token, email, current, next, verificationCode)
        setCurrent(""); setNext(""); setConfirm(""); setVerificationCode(""); setCodeSent(false)
        setPasswordChanged(true); setPasswordMessage("Password updated successfully. Please sign out and sign in with your new password.")
      }
    } catch (e) { setPasswordError(e instanceof Error ? e.message : "Could not update your password.") }
    finally { setPasswordSaving(false) }
  }
  async function resendPasswordCode() {
    setPasswordSaving(true); setPasswordError(null); setPasswordMessage(null)
    try { await requestPasswordChangeCode(token, email, current); setPasswordMessage("A new verification code has been sent.") }
    catch (e) { setPasswordError(e instanceof Error ? e.message : "Could not send a verification code.") }
    finally { setPasswordSaving(false) }
  }
  const input = "mt-1.5 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2.5 text-sm outline-none focus:border-primary"
  return <section className="mx-auto w-full max-w-3xl space-y-6 py-3">
    <div><h1 className="font-headline text-2xl font-semibold">{view === 'profile' ? 'Your profile' : 'Settings'}</h1><p className="mt-1 text-sm text-on-surface-variant">{view === 'profile' ? 'Manage your personal information.' : 'Manage your account and password.'}</p></div>
    <form onSubmit={saveName} className="space-y-5 rounded-xl border border-outline-variant bg-surface-container-low p-6">
      <div className="flex items-center gap-4"><div className="flex size-14 items-center justify-center overflow-hidden rounded-full bg-primary-container text-xl font-semibold text-secondary">{avatar ? <img src={avatar} alt="Profile" className="size-full object-cover" /> : (first || email).charAt(0).toUpperCase()}</div><div><h2 className="font-semibold">Profile information</h2><label className="cursor-pointer text-sm text-secondary">Change picture<input type="file" accept="image/*" className="sr-only" onChange={event => uploadAvatar(event.target.files?.[0])} /></label></div></div>
      <div className="grid gap-4 sm:grid-cols-2"><label className="text-sm">First name<input value={first} onChange={e => setFirst(e.target.value)} maxLength={80} required className={input} /></label><label className="text-sm">Last name<input value={last} onChange={e => setLast(e.target.value)} maxLength={80} required className={input} /></label></div>
      <div><span className="text-sm">Email address</span><p className="mt-1 text-sm text-on-surface-variant">{email}</p></div>
      <p className="text-sm text-on-surface-variant">{formatBytes(used)} of {formatBytes(STORAGE_LIMIT)} used · Plan details unavailable</p>
      <button disabled={profileSaving} className="ml-auto block rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{profileSaving ? 'Saving…' : 'Save changes'}</button>
    </form>
    {view !== 'profile' && <><div className="space-y-4">
      <div><h2 className="font-semibold">Password</h2><p className="mt-1 text-sm text-on-surface-variant">Choose a strong password and don't reuse it for other accounts.</p></div>
      <div className="flex items-center gap-4 rounded-xl border border-outline-variant bg-surface-container-low p-6">
        <KeyRound aria-hidden="true" className="size-5 text-on-surface-variant" />
        <span className="font-medium">Password</span>
        <button type="button" onClick={() => setPasswordDialog(true)} className="ml-auto rounded-lg border border-outline-variant px-4 py-2 text-sm font-medium hover:bg-surface-container">Change</button>
      </div>
    </div>
    {passwordDialog && <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/60 p-4" onClick={closePasswordDialog}>
      <div role="dialog" aria-modal="true" aria-labelledby="password-dialog-title" onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Escape") closePasswordDialog() }} className={`my-auto w-full ${passwordVerified && !passwordChanged ? "max-w-3xl" : "max-w-md"} rounded-2xl border border-outline-variant bg-surface-container-low p-6 text-on-surface shadow-xl sm:p-8`}>
        <div className="flex items-start justify-between gap-4">
          <div><h2 id="password-dialog-title" className="text-xl font-semibold">{forgotPassword ? "Reset password" : passwordVerified ? "Change password" : "Verify it’s you"}</h2><p className="mt-1 break-all text-sm text-on-surface-variant">{email}</p></div>
          <button type="button" aria-label="Close" disabled={passwordSaving} onClick={closePasswordDialog} className="rounded p-1 text-on-surface-variant hover:bg-surface-container disabled:opacity-50"><X className="size-5" /></button>
        </div>
        {forgotPassword ? <div className="mt-6 space-y-5">
          <p className="text-sm">Password recovery by email is not available yet. Your password protects the key needed to open your files, so an email code alone cannot recover them.</p>
          <button type="button" onClick={() => setForgotPassword(false)} className="rounded-lg border border-outline-variant px-4 py-2 text-sm">Back</button>
        </div> : !passwordVerified ? <form onSubmit={authenticatePassword} className="mt-6 space-y-5">
          <p className="text-sm">To help keep your account safe, confirm it’s really you before continuing.</p>
          <label className="block text-sm font-medium">QuantumVault password
            <span className="relative block"><input autoFocus type={showCurrentPassword ? "text" : "password"} autoComplete="current-password" value={current} onChange={event => setCurrent(event.target.value)} className={`${input} pr-12`} />
              <button type="button" aria-label={showCurrentPassword ? "Hide password" : "Show password"} onClick={() => setShowCurrentPassword(!showCurrentPassword)} className="absolute inset-y-0 right-0 mt-1.5 px-3 text-on-surface-variant">{showCurrentPassword ? <EyeOff className="size-5" /> : <Eye className="size-5" />}</button>
            </span>
          </label>
          <button type="button" onClick={() => { setPasswordError(null); setForgotPassword(true) }} className="text-sm text-secondary underline">Forgot password?</button>
          {passwordError && <p role="alert" className="text-sm text-error">{passwordError}</p>}
          <div className="flex justify-between gap-3 pt-2"><button type="button" disabled={passwordSaving} onClick={closePasswordDialog} className="rounded-lg border border-outline-variant px-4 py-2 text-sm disabled:opacity-50">Cancel</button><button disabled={passwordSaving} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{passwordSaving ? "Please wait…" : "Authenticate"}</button></div>
        </form> : <form onSubmit={savePassword} className="mt-6 space-y-4">
          {!passwordChanged && <div className="grid gap-6 md:grid-cols-[1fr_0.8fr] md:gap-8">
            <div className="space-y-4">
              <p className="text-sm text-on-surface-variant">Your password protects the key used to open your files.</p>
              <label className="block text-sm">New password<span className="relative block"><input autoFocus type={showNewPassword ? "text" : "password"} autoComplete="new-password" value={next} onChange={e => { setNext(e.target.value); setPasswordGenerated(false) }} className={`${input} pr-12`} /><button type="button" aria-label={showNewPassword ? "Hide new password" : "Show new password"} onClick={() => setShowNewPassword(!showNewPassword)} className="absolute inset-y-0 right-0 mt-1.5 px-3 text-on-surface-variant">{showNewPassword ? <EyeOff className="size-5" /> : <Eye className="size-5" />}</button></span></label>
              <label className="block text-sm">Confirm new password<span className="relative block"><input type={showConfirmPassword ? "text" : "password"} autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} className={`${input} pr-12`} /><button type="button" aria-label={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"} onClick={() => setShowConfirmPassword(!showConfirmPassword)} className="absolute inset-y-0 right-0 mt-1.5 px-3 text-on-surface-variant">{showConfirmPassword ? <EyeOff className="size-5" /> : <Eye className="size-5" />}</button></span></label>
              <p className="text-sm text-on-surface-variant">If you forget your password, your files cannot be recovered.</p>
              {codeSent && <label className="block text-sm">Email verification code<input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={verificationCode} onChange={event => setVerificationCode(event.target.value.replace(/\D/g, ""))} className={input} /></label>}
            </div>
            <div className="space-y-4 border-t border-outline-variant pt-5 md:border-l md:border-t-0 md:pl-8 md:pt-0">
              <ShieldCheck aria-hidden="true" className="size-8 text-secondary" />
              <p className="text-sm font-semibold">Password requirements</p>
              <ul className="space-y-2 text-sm text-on-surface-variant">{[[next.length >= 12, "At least 12 characters"], [/[a-z]/.test(next) && /[A-Z]/.test(next), "Uppercase and lowercase letters"], [/[0-9]/.test(next), "A number"], [/[^a-zA-Z0-9\s]/.test(next), "A symbol"]].map(([met, label]) => <li key={String(label)} className={met ? "text-secondary" : ""}>{met ? "✓" : "○"} {label}</li>)}</ul>
              <button type="button" onClick={generatePassword} className="inline-flex items-center gap-2 rounded-lg border border-outline-variant px-3 py-2 text-sm text-secondary hover:bg-surface-container"><RefreshCw className="size-4" />Generate password</button>
              {passwordGenerated && <p role="status" className="text-sm text-on-surface-variant">Save this password somewhere safe before continuing.</p>}
            </div>
          </div>}
          {passwordError && <p role="alert" className="text-sm text-error">{passwordError}</p>}
          {passwordMessage && <p role="status" className="text-sm text-secondary">{passwordMessage}</p>}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            {codeSent ? <button type="button" disabled={passwordSaving} onClick={() => void resendPasswordCode()} className="text-sm text-secondary underline disabled:opacity-50">Resend code</button> : <button type="button" disabled={passwordSaving} onClick={closePasswordDialog} className="rounded-lg border border-outline-variant px-4 py-2 text-sm disabled:opacity-50">{passwordChanged ? "Close" : "Cancel"}</button>}
            {passwordChanged ? <button type="button" onClick={onPasswordChanged} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white">Sign out</button> : <button disabled={passwordSaving} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{passwordSaving ? "Please wait…" : codeSent ? "Update Password" : "Send verification code"}</button>}
          </div>
        </form>}
      </div>
    </div>}<div className="space-y-5 rounded-xl border border-outline-variant bg-surface-container-low p-6"><h2 className="font-semibold">Security</h2><p className="text-sm text-on-surface-variant">Two-factor authentication and active sessions · Coming soon</p><button disabled className="rounded border border-outline-variant px-3 py-2 text-sm opacity-50">Manage security · Coming soon</button></div><div className="space-y-4 rounded-xl border border-outline-variant bg-surface-container-low p-6"><h2 className="font-semibold">Notifications</h2><label className="flex items-center gap-2 text-sm text-on-surface-variant"><input type="checkbox" disabled /> Share notifications · Coming soon</label><label className="flex items-center gap-2 text-sm text-on-surface-variant"><input type="checkbox" disabled /> Storage warnings · Coming soon</label></div><div className="rounded-xl border border-outline-variant bg-surface-container-low p-6"><h2 className="font-semibold">Storage</h2><p className="mt-2 text-sm text-on-surface-variant">{formatBytes(used)} of {formatBytes(STORAGE_LIMIT)} used · Plan details unavailable</p><div className="mt-3 grid grid-cols-2 gap-2 text-sm">{breakdown.map(item => <p key={item.type} className="capitalize">{item.type}: {formatBytes(item.bytes)}</p>)}</div></div><div className="space-y-3 rounded-xl border border-outline-variant bg-surface-container-low p-6"><h2 className="font-semibold">Account</h2><p className="text-sm text-on-surface-variant">Data export and account deletion are coming soon.</p><div className="flex flex-wrap gap-3"><button disabled className="rounded border border-outline-variant px-3 py-2 text-sm opacity-50">Export data · Coming soon</button><button disabled className="rounded border border-outline-variant px-3 py-2 text-sm opacity-50">Delete account · Coming soon</button></div></div></>}
    {error && <p role="alert" className="text-sm text-error">{error}</p>}{message && <p role="status" className="text-sm text-secondary">{message}</p>}
  </section>
}
