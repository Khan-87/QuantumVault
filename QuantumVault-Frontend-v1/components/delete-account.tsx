"use client"
import { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, X } from 'lucide-react'
import { requestDeletionCode, verifyDeletionCode, startAccountDeletion, cancelAccountDeletion } from '@/lib/account-deletion'

type Step = 'password' | 'code' | 'confirm' | 'accepted'
export function DeleteAccount({email, token, onDeleted}: {email: string; token: string; onDeleted: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false), [step, setStep] = useState<Step>('password')
  const [password, setPassword] = useState(''), [code, setCode] = useState(''), [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  // Retain a separate final-confirmation state on network failure: retry is idempotent on the server.
  const submitted = useRef(false)
  useEffect(() => { if (open) dialog.current?.showModal(); else if (dialog.current?.open) dialog.current.close() }, [open])
  async function close() {
    if (busy || submitted.current) return
    setOpen(false); setPassword(''); setCode(''); setError(''); setNotice(''); setShow(false)
    void cancelAccountDeletion(token).catch(() => { /* An unused challenge also expires after ten minutes. */ })
    trigger.current?.focus()
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      if (step === 'password') {
        await requestDeletionCode(token, email, password); setPassword(''); setShow(false); setStep('code')
        setNotice('A verification code has been sent to your email. Check your inbox and spam folder.')
      } else if (step === 'code') {
        await verifyDeletionCode(token, code); setCode(''); setNotice(''); setStep('confirm')
      } else if (step === 'confirm') {
        submitted.current = true
        await startAccountDeletion(token); setStep('accepted')
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not complete the request.') }
    finally { setBusy(false) }
  }
  const input = 'mt-2 w-full rounded-lg border border-outline-variant bg-surface-container px-3 py-2.5 text-on-surface'
  return <section className="space-y-3 rounded-xl border border-error/40 bg-surface-container-low p-6">
    <h2 className="font-semibold">Delete account</h2>
    <p className="text-sm text-on-surface-variant">Permanently remove your account, stored files, and sharing access. Download anything you want to keep first.</p>
    <button ref={trigger} type="button" className="rounded-lg border border-error px-4 py-2 text-sm text-error" onClick={() => {setStep('password'); submitted.current = false; setOpen(true)}}>Delete account</button>
    <dialog ref={dialog} aria-labelledby="delete-account-title" onCancel={event => {event.preventDefault(); void close()}} className="m-auto w-[calc(100%_-_2rem)] max-w-lg rounded-2xl border border-outline-variant bg-surface-container-low p-6 text-on-surface shadow-xl backdrop:bg-black/60 sm:p-8">
      <div className="flex items-start justify-between gap-4"><div><h2 id="delete-account-title" className="text-xl font-semibold">{step === 'accepted' ? 'Account deletion requested' : step === 'confirm' ? 'Are you sure?' : step === 'code' ? 'Verify your email' : 'Confirm your password'}</h2><p className="mt-1 break-all text-sm text-on-surface-variant">{email}</p></div>
        {step !== 'accepted' && !submitted.current && <button type="button" aria-label="Close" disabled={busy} onClick={() => void close()}><X className="size-5" /></button>}
      </div>
      {step === 'accepted' ? <div className="mt-5 space-y-5"><p role="status">Your account is locked and deletion is queued. File cleanup runs in the background. You will be signed out.</p><button autoFocus type="button" onClick={onDeleted} className="rounded-lg bg-primary px-4 py-2 text-on-primary">Return to home</button></div> : <form onSubmit={submit} className="mt-5 space-y-4">
        {step === 'password' && <><p className="text-sm text-on-surface-variant">Confirm your current password to receive an email verification code. Your account will be deleted only after the final confirmation.</p><label className="block text-sm">Current password<span className="relative block"><input autoFocus required autoComplete="current-password" type={show ? 'text' : 'password'} disabled={busy} value={password} onChange={e => setPassword(e.target.value)} className={`${input} pr-12`} /><button type="button" aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} onClick={() => setShow(!show)} className="absolute right-3 top-1/2 -translate-y-1/2">{show ? <EyeOff size={18} /> : <Eye size={18} />}</button></span></label></>}
        {step === 'code' && <><p className="text-sm text-on-surface-variant">Enter the 8-digit code sent to your email. It expires after 10 minutes.</p><label className="block text-sm">Verification code<input autoFocus required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{8}" maxLength={8} disabled={busy} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} className={input} /></label><button type="button" disabled={busy} onClick={() => {setStep('password'); setCode(''); setError(''); setNotice('Enter your password again to request a new code.')}} className="text-sm text-secondary underline">Request a new code</button></>}
        {step === 'confirm' && <div className="space-y-3 text-sm"><p>Deleting your account permanently removes access to your files and folders, including Trash, and removes sharing access.</p><p>Recipients may already have downloaded copies. Historical service backups expire under their retention policies.</p><p className="font-semibold text-error">This action cannot be undone.</p></div>}
        {notice && <p role="status" className="text-sm text-on-surface-variant">{notice}</p>}
        {error && <p role="alert" className="text-sm text-error">{error}{submitted.current && ' The request may already have been accepted. Retry to confirm its status.'}</p>}
        <div className="flex justify-between gap-4 pt-3">{!submitted.current && <button type="button" disabled={busy} onClick={() => void close()} className="rounded-lg border border-outline-variant px-4 py-2 text-sm">Cancel</button>}<button disabled={busy} className={`ml-auto rounded-lg px-4 py-2 text-sm disabled:opacity-50 ${step === 'confirm' ? 'bg-error text-white' : 'bg-primary text-on-primary'}`}>{busy ? 'Please wait…' : step === 'password' ? 'Send verification code' : step === 'code' ? 'Verify code' : submitted.current ? 'Check deletion request' : 'Delete account permanently'}</button></div>
      </form>}
    </dialog>
  </section>
}
