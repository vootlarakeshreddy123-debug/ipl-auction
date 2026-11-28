import { useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { adminUpdatePassword } from '../services/auth'
import { useAuth } from '../state/AuthProvider'
import { Button } from '../components/ui/Button'
import { Field, Input } from '../components/ui/Form'
import { Wordmark } from '../components/Wordmark'
import { errMsg } from '../lib/format'

export default function ResetPassword() {
  const nav = useNavigate()
  const { session, loading } = useAuth()
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError(null)
    if (pw.length < 8) return setError('Password must be at least 8 characters')
    if (pw !== pw2) return setError('Passwords do not match')
    setBusy(true)
    try { await adminUpdatePassword(pw); nav('/admin', { replace: true }) } catch (err) { setError(errMsg(err)) } finally { setBusy(false) }
  }
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <Wordmark />
      <h1 className="display mt-8 text-[28px]">Set a new password</h1>
      {!loading && !session ? (
        <p className="mt-3 text-[13px] text-slate-400">This reset link has expired or was already used. Request a new one from the sign-in page.</p>
      ) : (
        <form onSubmit={e => void submit(e)} className="mt-5 space-y-4">
          <Field label="New password" htmlFor="p1"><Input id="p1" type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" required /></Field>
          <Field label="Confirm password" htmlFor="p2" error={error}><Input id="p2" type="password" value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password" required /></Field>
          <Button type="submit" variant="primary" block loading={busy}>Update password</Button>
        </form>
      )}
    </main>
  )
}
