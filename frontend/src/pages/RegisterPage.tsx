import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link as RouterLink, useNavigate } from 'react-router-dom'
import { Alert, Button, Divider, Link, Stack, TextField } from '@mui/material'
import { AuthShell } from '@/components/auth/AuthShell'
import { GoogleLogo } from '@/components/auth/GoogleLogo'
import { apiFetch } from '@/lib/api'
import { setAuthSession, type AuthUser } from '@/lib/auth'

type AuthResponse = { accessToken: string; refreshToken: string; user: AuthUser }
const recaptchaSiteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY?.trim()

declare global {
  interface Window {
    grecaptcha?: {
      render: (element: HTMLElement, options: { sitekey: string; callback: (token: string) => void; 'expired-callback': () => void }) => number
      reset: (widgetId?: number) => void
    }
  }
}

export function RegisterPage() {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [captchaToken, setCaptchaToken] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [registrationOpen, setRegistrationOpen] = useState(true)
  const recaptchaRef = useRef<HTMLDivElement | null>(null)
  const recaptchaWidgetId = useRef<number | null>(null)

  useEffect(() => {
    apiFetch<{ open: boolean }>('/auth/registration', { skipAuth: true })
      .then((data) => setRegistrationOpen(data.open))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!recaptchaSiteKey) return
    const scriptId = 'google-recaptcha-script'
    const renderCaptcha = () => {
      if (!recaptchaRef.current || !window.grecaptcha || recaptchaWidgetId.current !== null) return
      recaptchaWidgetId.current = window.grecaptcha.render(recaptchaRef.current, {
        sitekey: recaptchaSiteKey,
        callback: setCaptchaToken,
        'expired-callback': () => setCaptchaToken(''),
      })
    }

    const existingScript = document.getElementById(scriptId) as HTMLScriptElement | null
    if (!existingScript) {
      const script = document.createElement('script')
      script.id = scriptId
      script.src = 'https://www.google.com/recaptcha/api.js?render=explicit'
      script.async = true
      script.defer = true
      script.addEventListener('load', renderCaptcha)
      document.body.appendChild(script)
    } else if (window.grecaptcha) {
      renderCaptcha()
    } else {
      existingScript.addEventListener('load', renderCaptcha)
      return () => existingScript.removeEventListener('load', renderCaptcha)
    }
  }, [])

  async function continueWithGoogle() {
    setGoogleLoading(true)
    setError('')
    try {
      const data = await apiFetch<{ url: string }>('/auth/google/url', { skipAuth: true })
      window.location.href = data.url
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google register failed')
      setGoogleLoading(false)
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setLoading(true)
    setError('')
    if (recaptchaSiteKey && !captchaToken) {
      setError('Please complete the captcha.')
      setLoading(false)
      return
    }
    try {
      const data = await apiFetch<AuthResponse>('/auth/register', { method: 'POST', skipAuth: true, body: JSON.stringify({ name, email, password, captchaToken }) })
      setAuthSession(data.accessToken, data.refreshToken, data.user)
      navigate('/all-files')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Register failed')
      if (recaptchaWidgetId.current !== null) window.grecaptcha?.reset(recaptchaWidgetId.current)
      setCaptchaToken('')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell
      eyebrow="GET STARTED"
      title="Create your account"
      description="Bring your cloud accounts together and get a clear view of your storage from day one."
      footer={<>Already have an account?{' '}<Link component={RouterLink} to="/login" underline="hover" sx={{ fontWeight: 750 }}>Sign in</Link></>}
    >
      <Stack component="form" onSubmit={submit} spacing={2}>
        <TextField label="Your name" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} required fullWidth />
        <TextField label="Email address" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required fullWidth />
        <TextField label="Password" type="password" autoComplete="new-password" helperText="Use at least 8 characters." slotProps={{ htmlInput: { minLength: 8 } }} value={password} onChange={(event) => setPassword(event.target.value)} required fullWidth />
        {recaptchaSiteKey ? <div className="min-h-[78px] overflow-hidden rounded-xl bg-slate-50 p-2"><div ref={recaptchaRef} /></div> : null}
        {!registrationOpen ? <Alert severity="warning">Registration is disabled on this server. Ask the administrator to create your account.</Alert> : null}
        {error ? <Alert severity="error">{error}</Alert> : null}
        <Button type="submit" variant="contained" size="large" disabled={loading || !registrationOpen} fullWidth sx={{ minHeight: 48 }}>
          {loading ? 'Creating account…' : 'Create account'}
        </Button>
        <Divider sx={{ color: 'text.secondary', fontSize: 12 }}>OR</Divider>
        <Button type="button" variant="outlined" size="large" disabled={googleLoading || !registrationOpen} onClick={continueWithGoogle} startIcon={<GoogleLogo />} fullWidth sx={{ minHeight: 48, color: 'text.primary' }}>
          {googleLoading ? 'Connecting to Google…' : 'Continue with Google'}
        </Button>
      </Stack>
    </AuthShell>
  )
}
