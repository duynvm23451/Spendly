import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { errorMessage } from '../api'
import { useAuth } from '../auth'
import { buttonClass, ErrorBanner, Field, inputClass, LanguageSwitcher } from '../components/ui'
import { useT } from '../i18n'

// One component for both pages; only the copy and the submit action differ.
export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { login, register } = useAuth()
  const { t } = useT()
  const [email, setEmail] = useState(mode === 'login' ? 'demo@spendly.local' : '')
  const [password, setPassword] = useState(mode === 'login' ? 'demo-password-123' : '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [showPhoto, setShowPhoto] = useState(true)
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
    <div className="stage flex flex-col">
      <header>
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6 sm:px-10">
          <LanguageSwitcher />
          <span className="wordmark text-3xl">spendly</span>
        </div>
      </header>

      {/* Like the reference: the title and its line sit low on the left;
          the middle is left for a photograph (web/public/hero.jpg). */}
      {/* Left: the cup, then the title below it, one block. Right: the form.
          Centred vertically, with more room below than above so the page sits high. */}
      <main className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-12 px-6 pt-2 pb-40 sm:px-10 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="poster min-w-0">
          {showPhoto && (
            <img
              src="/hero.jpg"
              alt=""
              className="poster-photo"
              width={1200}
              height={1200}
              fetchPriority="high"
              onError={() => setShowPhoto(false)}
            />
          )}
          <p className="poster-title relative">{t('auth.tagline1')}</p>
          <p className="tagline relative mt-3">{t('auth.tagline2')}</p>
        </div>

        <form onSubmit={onSubmit} className="sheet space-y-4 p-6">
          <h1>{isLogin ? t('auth.welcomeBack') : t('auth.createAccount')}</h1>
          <ErrorBanner message={error} />
          <Field label={t('auth.email')}>
            <input type="email" name="email" required autoComplete="email" className={inputClass}
              value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label={t('auth.password')}>
            <input type="password" name="password" required minLength={8} maxLength={72}
              autoComplete={isLogin ? 'current-password' : 'new-password'} className={inputClass}
              value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {!isLogin && <p className="text-sm text-muted">{t('auth.passwordHint')}</p>}
          <button type="submit" disabled={busy} aria-busy={busy} className={`${buttonClass} w-full`}>
            {busy ? t('auth.pleaseWait') : isLogin ? t('auth.logIn') : t('auth.signUp')}
          </button>
          <p className="text-sm text-muted">
            {isLogin ? t('auth.newHere') : t('auth.haveAccount')}{' '}
            <Link to={isLogin ? '/register' : '/login'} className="link font-medium">
              {isLogin ? t('auth.toRegister') : t('auth.toLogin')}
            </Link>
          </p>
          {isLogin && <p className="border-t border-rule pt-3 text-sm text-muted">{t('auth.demo')}</p>}
        </form>
      </main>
    </div>
  )
}
