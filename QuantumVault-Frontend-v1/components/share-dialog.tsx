"use client"
import { useEffect, useState } from "react"
import type { FolderShareAccess } from "@/lib/folder-share-api"
import { listFileShares, revokeFileShare, shareFileWithUser, type ShareAccess } from "@/lib/api"

export function ShareDialog({token, fileId, fileName, onClose, onChanged}: {token: string; fileId: string; fileName: string; onClose: () => void; onChanged: () => void}) {
  const [email, setEmail] = useState("")
  const [expiry, setExpiry] = useState("")
  const [shares, setShares] = useState<ShareAccess[]>([])
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  async function refresh() { try {setShares(await listFileShares(token, fileId)); setError("")} catch (e) {setError(e instanceof Error ? e.message : "Could not load access.")} }
  useEffect(() => { void refresh() }, [fileId, token])
  useEffect(() => {const close = (e: KeyboardEvent) => {if (e.key === "Escape") onClose()}; window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close)}, [onClose])
  async function grant(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("")
    try {const expiresAt = expiry ? new Date(`${expiry}T23:59:59`).getTime() : undefined; await shareFileWithUser(token, fileId, email, expiresAt); setEmail(""); setExpiry(""); setMessage("Access granted."); await refresh(); onChanged()} catch (e) {setError(e instanceof Error ? e.message : "Could not share file.")} finally {setBusy(false)}
  }
  async function revoke(recipient: string) {setBusy(true); setError(""); try {await revokeFileShare(token, fileId, recipient); setMessage("Access removed."); await refresh(); onChanged()} catch (e) {setError(e instanceof Error ? e.message : "Could not remove access.")} finally {setBusy(false)}}
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}><div role="dialog" aria-modal="true" aria-label={`Share ${fileName}`} onClick={e => e.stopPropagation()} className="w-full max-w-md space-y-4 rounded-xl border border-outline-variant bg-surface-container-low p-6"><h2 className="text-lg font-semibold">Share “{fileName}”</h2><form onSubmit={grant} className="space-y-3"><label className="block text-sm">Account email<input type="email" required value={email} onChange={e => setEmail(e.target.value)} className="mt-1 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2" /></label><label className="block text-sm">Access<select disabled value="view" className="mt-1 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2"><option value="view">View and download</option></select></label><label className="block text-sm">Expires on (optional)<input type="date" value={expiry} onChange={e => setExpiry(e.target.value)} className="mt-1 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2" /></label><button disabled={busy} className="rounded-lg bg-primary px-4 py-2 text-sm text-white disabled:opacity-50">Give access</button></form><div><h3 className="font-medium">People with access</h3>{shares.length ? <ul className="mt-2 space-y-2">{shares.map(share => <li key={share.recipient} className="flex items-center justify-between gap-2 text-sm"><span className="min-w-0 truncate">{share.recipient} · View{share.expiresAt ? ` · until ${new Date(share.expiresAt).toLocaleDateString()}` : ""}</span><button disabled={busy} onClick={() => void revoke(share.recipient)} className="text-error">Remove</button></li>)}</ul> : <p className="mt-2 text-sm text-on-surface-variant">No one has access yet.</p>}</div><p className="text-xs text-on-surface-variant">People with access can download a copy. Removing access prevents future access but cannot remove copies already downloaded.</p>{error && <p role="alert" className="text-sm text-error">{error}</p>}{message && <p role="status" className="text-sm text-secondary">{message}</p>}<div className="text-right"><button onClick={onClose}>Close</button></div></div></div>
}

/** The caller owns the sharing operation, including synchronizing folder contents. */
export function FolderShareDialog({ folderName, listAccess, giveAccess, removeAccess, onClose }: {
  folderName: string
  listAccess: () => Promise<FolderShareAccess[]>
  giveAccess: (email: string, expiresAt?: number) => Promise<void>
  removeAccess: (email: string) => Promise<void>
  onClose: () => void
}) {
  const [email, setEmail] = useState("")
  const [expiry, setExpiry] = useState("")
  const [shares, setShares] = useState<FolderShareAccess[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")

  useEffect(() => {
    let active = true
    void listAccess().then(value => { if (active) setShares(value) }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : "Could not load access.")
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
    // Load once per opened dialog; callers may pass new callback instances on render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", keydown)
    return () => window.removeEventListener("keydown", keydown)
  }, [busy, onClose])

  async function grant(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true); setError(""); setMessage("")
    try {
      const expiresAt = expiry ? new Date(`${expiry}T23:59:59`).getTime() : undefined
      if (expiresAt !== undefined && (!Number.isFinite(expiresAt) || expiresAt <= Date.now())) throw new Error("Choose a future expiration date.")
      await giveAccess(email.trim().toLowerCase(), expiresAt)
      setEmail(""); setExpiry("")
      setShares(await listAccess())
      setMessage("Access granted.")
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not share folder.") }
    finally { setBusy(false) }
  }
  async function revoke(recipient: string) {
    setBusy(true); setError(""); setMessage("")
    try {
      await removeAccess(recipient)
      setShares(await listAccess())
      setMessage("Access removed.")
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not remove access.") }
    finally { setBusy(false) }
  }

  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => { if (!busy) onClose() }}>
    <div role="dialog" aria-modal="true" aria-label={`Share ${folderName}`} onClick={event => event.stopPropagation()} className="max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto rounded-xl border border-outline-variant bg-surface-container-low p-6">
      <h2 className="text-lg font-semibold">Share “{folderName}”</h2>
      <form onSubmit={grant} className="space-y-3">
        <label className="block text-sm">Account email<input type="email" required autoFocus value={email} onChange={event => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2" /></label>
        <label className="block text-sm">Access<select disabled value="view" className="mt-1 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2"><option value="view">View and download</option></select></label>
        <label className="block text-sm">Expires on (optional)<input type="date" value={expiry} onChange={event => setExpiry(event.target.value)} className="mt-1 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2" /></label>
        <button disabled={busy || loading} className="rounded-lg bg-primary px-4 py-2 text-sm text-white disabled:opacity-50">Give access</button>
      </form>
      <div><h3 className="font-medium">People with access</h3>{loading ? <p className="mt-2 text-sm text-on-surface-variant">Loading access…</p> : shares.length ? <ul className="mt-2 space-y-2">{shares.map(share => <li key={share.recipient} className="flex items-center justify-between gap-2 text-sm"><span className="min-w-0 truncate">{share.recipient} · View{share.expiresAt ? ` · until ${new Date(share.expiresAt).toLocaleDateString()}` : ""}</span><button type="button" disabled={busy} onClick={() => void revoke(share.recipient)} className="text-error disabled:opacity-50">Remove</button></li>)}</ul> : <p className="mt-2 text-sm text-on-surface-variant">No one has access yet.</p>}</div>
      <p className="text-xs text-on-surface-variant">People with access can download copies. Removing access cannot remove copies already downloaded.</p>
      {error && <p role="alert" className="text-sm text-error">{error}</p>}{message && <p role="status" className="text-sm text-secondary">{message}</p>}
      <div className="text-right"><button type="button" disabled={busy} onClick={onClose}>Close</button></div>
    </div>
  </div>
}
