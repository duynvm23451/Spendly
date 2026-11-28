import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { errorMessage } from '../api'
import { useAuth } from '../auth'
import { Logo } from '../components/Layout'
import { buttonClass, ErrorBanner, Field, inputClass } from '../components/ui'

// One component for both pages; only the copy and the submit action differ.
export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { login, register } = useAuth()
  const [email, setEmail] = useState(mode === 'login' ? 'demo@spendly.local' : '')
  const [password, setPassword] = useState(mode === 'login' ? 'demo-password-123' : '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const isLogin = mode === 'login'

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await (isLogin ? login : register)(email, password)
      // Success: the token changes and <GuestOnly> redirects to the dashboard.
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-slate-950 px-4">
      {/* decorative blurred blobs */}
      <div className="pointer-events-none absolute -top-40 -left-32 h-96 w-96 rounded-full bg-indigo-600/40 blur-3xl" />
      <div className="pointer-events-none absolute -right-32 -bottom-40 h-96 w-96 rounded-full bg-pink-600/30 blur-3xl" />

      <div className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="rounded-2xl bg-white/95 px-4 py-2 shadow-lg">
            <Logo />
          </div>
          <p className="mt-4 text-sm text-slate-400">Track spending. Stay under budget. 家計を、シンプルに。</p>
        </div>

        <form onSubmit={onSubmit} className="space-y-4 rounded-3xl bg-white p-7 shadow-2xl shadow-black/40">
          <h1 className="text-xl font-bold text-slate-900">{isLogin ? 'Welcome back' : 'Create your account'}</h1>
          <ErrorBanner message={error} />
          <Field label="Email">
            <input type="email" required autoComplete="email" className={inputClass}
              value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Password">
            <input type="password" required minLength={8} maxLength={72}
              autoComplete={isLogin ? 'current-password' : 'new-password'} className={inputClass}
              value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {!isLogin && <p className="text-xs text-slate-500">At least 8 characters.</p>}
          <button type="submit" disabled={busy} className={`${buttonClass} w-full`}>
            {busy ? 'Please wait…' : isLogin ? 'Log in' : 'Sign up'}
          </button>
          <p className="text-center text-sm text-slate-500">
            {isLogin ? 'New here? ' : 'Already have an account? '}
            <Link to={isLogin ? '/register' : '/login'} className="font-semibold text-indigo-600 hover:underline">
              {isLogin ? 'Create an account' : 'Log in'}
            </Link>
          </p>
        </form>
        {isLogin && (
          <p className="mt-4 text-center text-xs text-slate-500">Demo account is pre-filled.</p>
        )}
      </div>
    </div>
  )
}
