"use client"

import { ForgotPassword, RecoveryKeyDownload } from "./recovery-forms"
import { generateRecoveryKey } from "@/lib/recovery-key"
import { useEffect, useRef, useState } from "react"
import { Eye, EyeOff, Lock, Mail, User, Loader2 } from "lucide-react"
import { openVaultSession } from "@/lib/auth-session"
import { passwordPolicyError } from "@/lib/password-policy"
import { requestVerificationCode, verifySigninCode, type LoginResult, type SigninChallenge } from "@/lib/api"
import { BrandMark } from "@/components/brand-mark"

export function LoginView({
  onSignIn,
  initialMode = "signin",
  onBack,
  notice: sessionNotice,
}: {
  initialMode?: "signin" | "signup"
  /** Shown above the sign-in form, e.g. after this device was signed out remotely. */
  notice?: string | null
  onBack?: () => void
  onSignIn: (
    token: string,
    email: string,
    kyberPublicKey: Uint8Array
  ) => void
}) {
  const [isRegistering, setIsRegistering] = useState(initialMode === "signup")
  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [verificationCode, setVerificationCode] = useState("")
  const [notice, setNotice] = useState("")
  const [showRecoveryNotice, setShowRecoveryNotice] = useState(false)
  const [recoveryKey, setRecoveryKey] = useState("")
  const [recoverySaved, setRecoverySaved] = useState(false)
  const [signinChallenge, setSigninChallenge] = useState<SigninChallenge | null>(null)
  const pendingSignin = useRef<{resolve: (result: LoginResult) => void; reject: (error: Error) => void} | null>(null)
  useEffect(() => () => {pendingSignin.current?.reject(new Error("Sign-in cancelled.")); pendingSignin.current = null}, [])
  async function completeSigninCode(code: string, authenticatorCode: string) {
    if (!signinChallenge || !pendingSignin.current) return
    const result = await verifySigninCode(signinChallenge.challengeId, code, authenticatorCode)
    pendingSignin.current.resolve(result); pendingSignin.current = null
  }
  const policyError = isRegistering ? passwordPolicyError(password) : null

  async function sendCode() {
    setLoading(true); setError(null); setNotice("")
    try { await requestVerificationCode(email); setVerifying(true); setNotice("If the address can be used, a code is on its way. Check your inbox and spam folder.") }
    catch (err) { setError(err instanceof Error ? err.message : "Could not send the code.") }
    finally { setLoading(false) }
  }

  async function verifyAndCreate(e: React.FormEvent) {
    e.preventDefault(); setError(null); setNotice("")
    if (!/^\d{8}$/.test(verificationCode)) { setError("Enter the 8-digit code from your email."); return }
    if (!recoverySaved || !recoveryKey) { setError("Download and save your recovery key first."); return }
    setLoading(true)
    try {
      const result = await openVaultSession(email, password, {firstName, lastName, verificationCode, recoveryKey})
      setPassword(""); setConfirmPassword(""); setVerificationCode(""); setRecoveryKey(""); setRecoverySaved(false)
      onSignIn(result.token, result.email, result.kyberPublicKey)
    } catch (err) { setError(err instanceof Error ? err.message : "Could not create your account.") }
    finally { setLoading(false) }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)

    if (isRegistering) {
      if (!firstName || !lastName || !email || !password || !confirmPassword) {
        setError("Please fill in all fields")
        return
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match")
        return
      }
      if (policyError) {
        setError(policyError)
        return
      }
    } else {
      if (!email || !password) {
        setError("Please fill in all fields")
        return
      }
    }

    setLoading(true)

    try {
      if (isRegistering) { if (!recoveryKey) setRecoveryKey(generateRecoveryKey()); await sendCode(); return }
      const result = await openVaultSession(email, password, undefined, challenge => {
        setSigninChallenge(challenge); setPassword("")
        return new Promise<LoginResult>((resolve, reject) => { pendingSignin.current = {resolve, reject} })
      })
      onSignIn(result.token, result.email, result.kyberPublicKey)
    } catch (err: any) {
      console.error(err)
      setError(err.message || "An authentication error occurred")
    } finally {
      if (!isRegistering) { setPassword(""); setConfirmPassword("") }
      setLoading(false); setSigninChallenge(null)
    }
  }

  if (signinChallenge) return <SigninCodeForm email={email} emailRequired={signinChallenge.emailRequired !== false} authenticatorRequired={signinChallenge.authenticatorRequired === true} onVerify={completeSigninCode} onCancel={() => {
    pendingSignin.current?.reject(new Error("Sign-in cancelled. Enter your password to request a new code."))
    pendingSignin.current = null; setSigninChallenge(null)
  }} />

  if (showRecoveryNotice) return <ForgotPassword initialEmail={email} onBack={() => setShowRecoveryNotice(false)} />

  if (verifying) return <main className="flex min-h-screen items-center justify-center bg-surface px-4 py-8"><div className="w-full max-w-md">
    <button type="button" disabled={loading} onClick={() => {setVerifying(false); setVerificationCode(""); setError(null); setNotice("")}} className="mb-4 text-sm text-secondary hover:underline">← Change account details</button>
    <div className="rounded-xl border border-outline-variant bg-surface-container-low p-6 sm:p-8 shadow-xl">
      <h1 className="text-xl font-semibold">Check your email</h1><p className="mt-2 text-sm text-on-surface-variant">Enter the 8-digit verification code sent to <strong className="break-all">{email.trim().toLowerCase()}</strong>. It expires after 10 minutes.</p>
      <form onSubmit={verifyAndCreate} className="mt-5 flex flex-col gap-4">
        {error && <p role="alert" className="rounded-md border border-error/50 bg-error-container/40 p-3 text-xs text-on-error-container">{error}</p>}
        {notice && <p role="status" className="text-xs text-on-surface-variant">{notice}</p>}
        <label htmlFor="verificationCode" className="text-sm">Verification code</label>
        <input id="verificationCode" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}" maxLength={8} required value={verificationCode} onChange={event => setVerificationCode(event.target.value.replace(/\D/g, ''))} disabled={loading} className="h-10 rounded-md border border-outline-variant bg-surface-container px-3 text-on-surface outline-none focus:border-primary" />
        <RecoveryKeyDownload value={recoveryKey} saved={recoverySaved} onSaved={setRecoverySaved} />
        <button disabled={loading || !recoverySaved} className="h-10 rounded-md bg-primary font-medium text-on-primary disabled:opacity-50">{loading ? "Creating your account…" : "Verify and create account"}</button>
      </form>
      <button type="button" disabled={loading} onClick={() => void sendCode()} className="mt-4 text-sm text-secondary underline disabled:opacity-50">Resend code</button>
    </div>
  </div></main>

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface px-4 py-8">
      <div className="w-full max-w-md">
        {onBack && <button type="button" onClick={onBack} className="mb-4 text-sm text-secondary hover:underline">← Back to home</button>}
        <div className="mb-8 flex flex-col items-center text-center">
          <BrandMark className="mb-3 size-12" />
          <h1 className="qv-brand-name text-headline-lg text-on-surface">QuantumVault</h1>
          <p className="font-body text-body-sm text-on-surface-variant mt-1">
            A simple home for all your files
          </p>
        </div>

        <div className="rounded-xl border border-outline-variant bg-surface-container-low p-6 sm:p-8 shadow-xl">
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {sessionNotice && !isRegistering && !error && (
              <div role="status" className="rounded-md border border-secondary/50 bg-surface-container p-3 text-sm text-on-surface">
                {sessionNotice}
              </div>
            )}
            {error && (
              <div className="rounded-md bg-error-container/40 border border-error/50 p-3 text-xs text-on-error-container">
                {error}
              </div>
            )}

            {isRegistering && (
              <div className="flex gap-3">
                <div className="flex flex-1 flex-col gap-1.5">
                  <label htmlFor="firstName" className="font-label text-label-sm text-on-surface-variant">
                    First Name
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-on-surface-variant" aria-hidden="true" />
                    <input
                      id="firstName"
                      type="text"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      placeholder="Jane"
                      className="h-10 w-full rounded-md border border-outline-variant bg-surface-container pl-9 pr-3 text-sm text-on-surface outline-none placeholder:text-on-surface-variant/60 focus:border-primary focus:ring-1 focus:ring-primary"
                      disabled={loading}
                    />
                  </div>
                </div>
                <div className="flex flex-1 flex-col gap-1.5">
                  <label htmlFor="lastName" className="font-label text-label-sm text-on-surface-variant">
                    Last Name
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-on-surface-variant" aria-hidden="true" />
                    <input
                      id="lastName"
                      type="text"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      placeholder="Doe"
                      className="h-10 w-full rounded-md border border-outline-variant bg-surface-container pl-9 pr-3 text-sm text-on-surface outline-none placeholder:text-on-surface-variant/60 focus:border-primary focus:ring-1 focus:ring-primary"
                      disabled={loading}
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="email" className="font-label text-label-sm text-on-surface-variant">
                Email
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-on-surface-variant" aria-hidden="true" />
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="h-10 w-full rounded-md border border-outline-variant bg-surface-container pl-9 pr-3 text-sm text-on-surface outline-none placeholder:text-on-surface-variant/60 focus:border-primary focus:ring-1 focus:ring-primary"
                  disabled={loading}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="password" className="font-label text-label-sm text-on-surface-variant">
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-on-surface-variant" aria-hidden="true" />
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="h-10 w-full rounded-md border border-outline-variant bg-surface-container pl-9 pr-10 text-sm text-on-surface outline-none placeholder:text-on-surface-variant/60 focus:border-primary focus:ring-1 focus:ring-primary"
                  disabled={loading}
                />
                <button type="button" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface">
                  {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                </button>
              </div>
              {!isRegistering && <div className="mt-1 text-right">
                <button type="button" onClick={() => setShowRecoveryNotice(!showRecoveryNotice)} className="text-sm text-secondary hover:underline">Forgot password?</button>

              </div>}
              {isRegistering && <p className="text-xs text-on-surface-variant">Use 12 or more characters, including uppercase and lowercase letters, a number, and a symbol.</p>}
              {password && policyError && <p role="status" className="text-xs text-error">{policyError}</p>}
            </div>

            {isRegistering && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="confirmPassword" className="font-label text-label-sm text-on-surface-variant">
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-on-surface-variant" aria-hidden="true" />
                  <input
                    id="confirmPassword"
                    type={showConfirmPassword ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="h-10 w-full rounded-md border border-outline-variant bg-surface-container pl-9 pr-10 text-sm text-on-surface outline-none placeholder:text-on-surface-variant/60 focus:border-primary focus:ring-1 focus:ring-primary"
                    disabled={loading}
                  />
                  <button type="button" aria-label={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"} aria-pressed={showConfirmPassword} onClick={() => setShowConfirmPassword(!showConfirmPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface">
                    {showConfirmPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              className="mt-2 flex h-10 w-full items-center justify-center rounded-md bg-primary hover:bg-secondary text-on-primary hover:text-on-secondary font-label text-label-md font-medium transition-colors disabled:opacity-50"
              disabled={loading}
            >
              {loading ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />
                  {isRegistering ? "Creating your account…" : "Signing in…"}
                </>
              ) : isRegistering ? (
                "Create account"
              ) : (
                "Sign in"
              )}
            </button>
          </form>

          <div className="mt-6 text-center">
            <button
              type="button"
              onClick={() => {
                setIsRegistering(!isRegistering)
                setError(null)
                setShowPassword(false)
                setShowConfirmPassword(false)
              }}
              className="font-body text-body-sm text-secondary hover:underline"
            >
              {isRegistering ? "Already have an account? Sign in" : "New here? Create an account"}
            </button>
          </div>
        </div>


      </div>
    </main>
  )
}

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
