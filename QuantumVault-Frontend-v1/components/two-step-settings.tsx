"use client"
import { useEffect, useRef, useState } from "react"
import QRCode from "qrcode"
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

export function AuthenticatorSettings({email, token, onSessionEnded}: {email:string;token:string;onSessionEnded:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [enabled,setEnabled]=useState<boolean|null>(null)
  const [password,setPassword]=useState("")
  const [code,setCode]=useState("")
  const [challenge,setChallenge]=useState("")
  const [uri,setUri]=useState("")
  const [qr,setQr]=useState("")
  const [backupCodes,setBackupCodes]=useState<string[]>([])
  const [saved,setSaved]=useState(false)
  const [busy,setBusy]=useState(false)
  const [done,setDone]=useState(false)
  const [error,setError]=useState("")
  useEffect(()=>{let mounted=true; twoStepSettings(token).then(v=>{if(mounted)setEnabled(v.authenticatorEnabled===true)}).catch(()=>{});return()=>{mounted=false}},[token])
  useEffect(()=>{let active=true;if(!uri){setQr("");return} QRCode.toDataURL(uri,{errorCorrectionLevel:'M',margin:2,width:220}).then(v=>{if(active)setQr(v)}).catch(()=>{if(active)setError('Could not generate the QR code. Use the setup key instead.')});return()=>{active=false}},[uri])
  function close(){if(busy)return;dialog.current?.close();setPassword("");setCode("");setChallenge("");setUri("");setBackupCodes([]);setSaved(false);setError("");if(done)onSessionEnded()}
  function download(){const blob=new Blob([`QuantumVault authenticator backup codes for ${email}\nEach code can be used once. Keep these private.\n\n${backupCodes.join('\n')}\n`],{type:'text/plain'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='quantumvault-authenticator-backup-codes.txt';a.click();URL.revokeObjectURL(url)}
  async function submit(event:React.FormEvent){event.preventDefault();setBusy(true);setError("");try{
    const purpose=enabled?'disable-authenticator':'enable-authenticator'
    if(challenge){
      if(!saved)throw new Error('Save your backup codes first.')
      await flushVaultState()
      await twoStepSettings(token,{action:'confirm',purpose,challengeId:challenge,code,backupSaved:true})
      setDone(true);setCode("");setUri("");setBackupCodes([])
    }else{
      const salt=await fetchUserSalt(email);if(!salt)throw new Error('Could not load your account.')
      const derived=await deriveWrappingKey(password,salt.salt,salt.argon2Params||DEFAULT_ARGON2_PARAMS)
      if(enabled)await flushVaultState()
      const result=await twoStepSettings(token,{action:'start',purpose,authHash:derived.authKey,...(enabled?{code}:{})})
      setPassword("");setCode("")
      if(enabled){setDone(true)}else{
        if(!result.challengeId||!result.provisioningUri||!result.backupCodes?.length)throw new Error('Could not start authenticator setup.')
        setChallenge(result.challengeId);setUri(result.provisioningUri);setBackupCodes(result.backupCodes)
      }
    }
  }catch(e){setError(e instanceof Error?e.message:'Could not update authenticator settings.')}finally{setBusy(false)}}
  const secret=uri?new URL(uri).searchParams.get('secret'):''
  return <div className="flex items-center justify-between gap-4"><div><h3>Authenticator app</h3><p className="text-sm text-on-surface-variant">Use codes from a compatible authenticator app.</p></div>
    <button type="button" role="switch" aria-checked={enabled===true} aria-label="Authenticator app" disabled={enabled===null} onClick={()=>{setDone(false);dialog.current?.showModal()}} className={`h-7 w-12 shrink-0 rounded-full p-1 disabled:opacity-50 ${enabled?'bg-primary':'bg-outline-variant'}`}><span className={`block size-5 rounded-full bg-white transition-transform ${enabled?'translate-x-5':''}`}/></button>
    <dialog ref={dialog} onCancel={e=>{e.preventDefault();close()}} className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border border-outline-variant bg-surface-container-low p-6 text-on-surface backdrop:bg-black/50">
      {done?<div className="space-y-5"><h2 className="text-xl font-semibold">Authenticator {enabled?'turned off':'enabled'}</h2><p role="status">Your previous sessions have been signed out. If you enabled the authenticator, wait for a new app code before signing in.</p><button autoFocus onClick={close} className="rounded-lg bg-primary px-4 py-2 text-on-primary">Sign in again</button></div>:<form onSubmit={submit} className="space-y-4">
        <h2 className="text-xl font-semibold">{enabled?'Turn off authenticator':'Set up authenticator'}</h2>
        {!challenge?<><p className="text-sm text-on-surface-variant">{enabled?'Enter your password and a current authenticator or backup code.':'Confirm your password to set up a compatible authenticator app.'}</p><label className="block text-sm">Current password<input autoFocus type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} className="mt-2 h-12 w-full rounded-lg border border-outline-variant bg-surface-container px-3"/></label>{enabled&&<label className="block text-sm">Authenticator code or backup code<input autoComplete="one-time-code" required value={code} onChange={e=>setCode(e.target.value)} className="mt-2 h-12 w-full rounded-lg border border-outline-variant bg-surface-container px-3"/></label>}</>:<><p className="text-sm text-on-surface-variant">Scan this code in your authenticator app. Setup expires in 10 minutes.</p>{qr&&<img src={qr} width={220} height={220} alt="Authenticator setup QR code" className="mx-auto rounded bg-white"/>}<p className="break-all text-sm">Setup key: <strong>{secret}</strong></p><p className="text-sm text-on-surface-variant">Save these one-use backup codes somewhere private. They are separate from your file recovery key and will only be shown now.</p><pre className="whitespace-pre-wrap rounded border border-outline-variant bg-surface-container p-3 text-sm">{backupCodes.join('\n')}</pre><button type="button" onClick={download} className="text-sm text-secondary underline">Download backup codes</button><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={saved} onChange={e=>setSaved(e.target.checked)}/>I have saved my backup codes safely.</label><label className="block text-sm">Six-digit authenticator code<input autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} className="mt-2 h-12 w-full rounded-lg border border-outline-variant bg-surface-container px-3"/></label></>}
        <p className="text-sm text-on-surface-variant">Password recovery does not turn off authenticator verification. Keep your app or backup codes available.</p>
        {error&&<p role="alert" className="text-sm text-error">{error}</p>}
        <div className="flex justify-between gap-4"><button type="button" disabled={busy} onClick={close}>Cancel</button><button disabled={busy||(!!challenge&&!saved)} className="rounded-lg bg-primary px-4 py-2 text-on-primary disabled:opacity-50">{busy?'Please wait…':challenge?'Enable authenticator':enabled?'Turn off':'Continue'}</button></div>
      </form>}
    </dialog>
  </div>
}
