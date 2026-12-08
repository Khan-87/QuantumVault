"use client"
import { useState } from "react"
import { changePassword } from "@/lib/api"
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
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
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
    event.preventDefault(); setSaving(true); setError(null); setMessage(null)
    try { await onSaveProfile({ firstName: first, lastName: last }); setMessage("Profile saved.") }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save your profile.") }
    finally { setSaving(false) }
  }
  async function savePassword(event: React.FormEvent) {
    event.preventDefault(); setError(null); setMessage(null)
    if (!current || !next || !confirm) { setError("Please fill in all fields."); return }
    if (next !== confirm) { setError("New passwords do not match."); return }
    setSaving(true)
    try { await changePassword(token, email, current, next); onPasswordChanged() }
    catch (e) { setError(e instanceof Error ? e.message : "Could not update your password.") }
    finally { setCurrent(""); setNext(""); setConfirm(""); setSaving(false) }
  }
  const input = "mt-1.5 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2.5 text-sm outline-none focus:border-primary"
  return <section className="mx-auto w-full max-w-3xl space-y-6 py-3">
    <div><h1 className="font-headline text-2xl font-semibold">{view === 'profile' ? 'Your profile' : 'Settings'}</h1><p className="mt-1 text-sm text-on-surface-variant">{view === 'profile' ? 'Manage your personal information.' : 'Manage your account and password.'}</p></div>
    <form onSubmit={saveName} className="space-y-5 rounded-xl border border-outline-variant bg-surface-container-low p-6">
      <div className="flex items-center gap-4"><div className="flex size-14 items-center justify-center overflow-hidden rounded-full bg-primary-container text-xl font-semibold text-secondary">{avatar ? <img src={avatar} alt="Profile" className="size-full object-cover" /> : (first || email).charAt(0).toUpperCase()}</div><div><h2 className="font-semibold">Profile information</h2><label className="cursor-pointer text-sm text-secondary">Change picture<input type="file" accept="image/*" className="sr-only" onChange={event => uploadAvatar(event.target.files?.[0])} /></label></div></div>
      <div className="grid gap-4 sm:grid-cols-2"><label className="text-sm">First name<input value={first} onChange={e => setFirst(e.target.value)} maxLength={80} required className={input} /></label><label className="text-sm">Last name<input value={last} onChange={e => setLast(e.target.value)} maxLength={80} required className={input} /></label></div>
      <div><span className="text-sm">Email address</span><p className="mt-1 text-sm text-on-surface-variant">{email}</p></div>
      <p className="text-sm text-on-surface-variant">{formatBytes(used)} of {formatBytes(STORAGE_LIMIT)} used · Plan details unavailable</p>
      <button disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save changes'}</button>
    </form>
    {view !== 'profile' && <><form onSubmit={savePassword} className="space-y-4 rounded-xl border border-outline-variant bg-surface-container-low p-6">
      <div><h2 className="font-semibold">Change password</h2><p className="mt-1 text-sm text-on-surface-variant">Use at least 12 characters with uppercase and lowercase letters, a number, and a symbol.</p></div>
      <label className="block text-sm">Current password<input type="password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} className={input} /></label>
      <label className="block text-sm">New password<input type="password" autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} className={input} /></label>
      <label className="block text-sm">Confirm new password<input type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} className={input} /></label>
      <p className="text-sm text-on-surface-variant">If you forget your password, your files cannot be recovered.</p>
      <button disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{saving ? 'Updating…' : 'Update password'}</button>
    </form><div className="space-y-5 rounded-xl border border-outline-variant bg-surface-container-low p-6"><h2 className="font-semibold">Security</h2><p className="text-sm text-on-surface-variant">Two-factor authentication and active sessions · Coming soon</p><button disabled className="rounded border border-outline-variant px-3 py-2 text-sm opacity-50">Manage security · Coming soon</button></div><div className="space-y-4 rounded-xl border border-outline-variant bg-surface-container-low p-6"><h2 className="font-semibold">Notifications</h2><label className="flex items-center gap-2 text-sm text-on-surface-variant"><input type="checkbox" disabled /> Share notifications · Coming soon</label><label className="flex items-center gap-2 text-sm text-on-surface-variant"><input type="checkbox" disabled /> Storage warnings · Coming soon</label></div><div className="rounded-xl border border-outline-variant bg-surface-container-low p-6"><h2 className="font-semibold">Storage</h2><p className="mt-2 text-sm text-on-surface-variant">{formatBytes(used)} of {formatBytes(STORAGE_LIMIT)} used · Plan details unavailable</p><div className="mt-3 grid grid-cols-2 gap-2 text-sm">{breakdown.map(item => <p key={item.type} className="capitalize">{item.type}: {formatBytes(item.bytes)}</p>)}</div></div><div className="space-y-3 rounded-xl border border-outline-variant bg-surface-container-low p-6"><h2 className="font-semibold">Account</h2><p className="text-sm text-on-surface-variant">Data export and account deletion are coming soon.</p><div className="flex flex-wrap gap-3"><button disabled className="rounded border border-outline-variant px-3 py-2 text-sm opacity-50">Export data · Coming soon</button><button disabled className="rounded border border-outline-variant px-3 py-2 text-sm opacity-50">Delete account · Coming soon</button></div></div></>}
    {error && <p role="alert" className="text-sm text-error">{error}</p>}{message && <p role="status" className="text-sm text-secondary">{message}</p>}
  </section>
}
