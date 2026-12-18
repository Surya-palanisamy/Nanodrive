import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, Eye, EyeOff, LoaderCircle } from 'lucide-react'
import { BrandLogo } from '@/components/drive/BrandLogo'
import { GoogleLogo } from '@/components/auth/GoogleLogo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { apiFetch } from '@/lib/api'
import { setAuthSession, type AuthUser } from '@/lib/auth'
import illustration from './drive-art.svg'
import './auth.css'

type AuthResponse = { accessToken: string; refreshToken: string; user: AuthUser }
type Registration = {
  open: boolean | null
  captcha?: { widget: ReactNode; token: string; reset: () => void }
}

export function AuthForm({ registration }: { registration?: Registration }) {
  const navigate = useNavigate()
  const [showPassword, setShowPassword] = useState(false)
  const [pending, setPending] = useState<'email' | 'google' | null>(null)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  const disabled = pending !== null || (!!registration && !registration.open)

  useEffect(() => {
    // A browser can restore the sign-in form from its cache after Google redirects.
    function onReturn(event: PageTransitionEvent) {
      if (event.persisted) setPending(null)
    }
    window.addEventListener('pageshow', onReturn)
    return () => {
      request.current?.abort()
      window.removeEventListener('pageshow', onReturn)
    }
  }, [])

  async function continueWithGoogle() {
    if (disabled) return
    const controller = new AbortController()
    request.current = controller
    setPending('google')
    setError('')
    try {
      const data = await apiFetch<{ url: string }>('/auth/google/url', { skipAuth: true, signal: controller.signal })
      if (!controller.signal.aborted) window.location.assign(data.url)
    } catch (err) {
      if (controller.signal.aborted) return
      setError(err instanceof Error ? err.message : 'Could not connect to Google.')
      setPending(null)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled) return
    const fields = new FormData(event.currentTarget)
    const name = String(fields.get('name') ?? '').trim()
    if (registration && name.length < 2) {
      setError('Enter a name with at least two characters.')
      return
    }
    const captcha = registration?.captcha
    if (captcha && !captcha.token) {
      setError('Please complete the security check.')
      return
    }

    const controller = new AbortController()
    request.current = controller
    setPending('email')
    setError('')
    try {
      const data = await apiFetch<AuthResponse>(registration ? '/auth/register' : '/auth/login', {
        method: 'POST',
        signal: controller.signal,
        skipAuth: true,
        body: JSON.stringify({
          name: registration ? name : undefined,
          email: String(fields.get('email')).trim(),
          password: fields.get('password'),
          captchaToken: captcha?.token,
        }),
      })
      if (controller.signal.aborted) return
      setAuthSession(data.accessToken, data.refreshToken, data.user)
      navigate('/all-files', { replace: true })
    } catch (err) {
      if (controller.signal.aborted) return
      setError(err instanceof Error ? err.message : 'Could not submit the form.')
      setPending(null)
      captcha?.reset()
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-brand">
        <BrandLogo className="size-9" />
        NanoDrive
      </div>

      <section className="auth-content" aria-labelledby="auth-title">
        <h1 id="auth-title">{registration ? 'Create your account' : 'Welcome back'}</h1>
        {registration?.open === false ? (
          <p role="status" className="auth-muted mt-4">Registration is closed. Contact your administrator to request an account.</p>
        ) : (
          <>
            <p className="auth-muted mt-2">{registration ? 'Start organizing your files in NanoDrive.' : 'Sign in to access your files.'}</p>
            <Button type="button" variant="outline" className="auth-action mt-7" disabled={disabled} onClick={continueWithGoogle}>
              {pending === 'google' ? <LoaderCircle aria-hidden className="size-5 animate-spin" /> : <GoogleLogo className="size-5" />}
              {pending === 'google' ? 'Connecting…' : 'Continue with Google'}
            </Button>
            {registration && <p className="auth-muted mt-2 text-center text-xs">Signing up with Google also connects your Drive.</p>}
            <div className="auth-divider">or</div>
            <form onSubmit={submit} className="grid gap-4">
              {registration && (
                <label className="grid gap-2">Name
                  <Input name="name" autoComplete="name" placeholder="Your name" minLength={2} required />
                </label>
              )}
              <label className="grid gap-2">Email
                <Input name="email" type="email" autoComplete="username" placeholder="you@example.com" required />
              </label>
              <div className="grid gap-2">
                <label htmlFor="auth-password">Password</label>
                <div className="relative">
                  <Input id="auth-password" name="password" className="pr-12" type={showPassword ? 'text' : 'password'}
                    autoComplete={registration ? 'new-password' : 'current-password'}
                    placeholder={registration ? 'At least 8 characters' : 'Enter your password'}
                    minLength={registration ? 8 : undefined} required />
                  <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="auth-eye absolute inset-y-0 right-0 grid w-11 place-items-center rounded-lg"
                    onClick={() => setShowPassword(value => !value)}>
                    {showPassword ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
                  </button>
                </div>
              </div>
              {registration?.captcha?.widget}
              {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
              <Button type="submit" className="auth-action mt-1" disabled={disabled}>
                {pending === 'email' && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
                {registration ? (pending === 'email' ? 'Creating account…' : 'Create Account') : (pending === 'email' ? 'Signing in…' : 'Sign in')}
                {!pending && <ArrowRight size={17} aria-hidden />}
              </Button>
            </form>
          </>
        )}
        <p className="auth-muted mt-6 text-center text-sm">
          {registration ? 'Already have an account? ' : 'New to NanoDrive? '}
          <Link to={registration ? '/login' : '/register'}>{registration ? 'Sign in' : 'Create an account'}</Link>
        </p>
      </section>

      <section className="auth-art">
        <img src={illustration} width="560" height="410" alt="" />
        <h2>All your files, one place.</h2>
        <p>Search, organize and share files across your Google Drive accounts and S3 buckets.</p>
      </section>
    </main>
  )
}
