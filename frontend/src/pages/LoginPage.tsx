import { useState, type FormEvent } from 'react'
import { Link as RouterLink, useNavigate } from 'react-router-dom'
import { Alert, Button, Divider, Link, Stack, TextField } from '@mui/material'
import { AuthShell } from '@/components/auth/AuthShell'
import { GoogleLogo } from '@/components/auth/GoogleLogo'
import { apiFetch } from '@/lib/api'
import { setAuthSession, type AuthUser } from '@/lib/auth'

type AuthResponse = { accessToken: string; refreshToken: string; user: AuthUser }

export function LoginPage() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)

  async function continueWithGoogle() {
    setGoogleLoading(true)
    setError('')
    try {
      const data = await apiFetch<{ url: string }>('/auth/google/url', { skipAuth: true })
      window.location.href = data.url
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google login failed')
      setGoogleLoading(false)
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setLoading(true)
    setError('')
    try {
      const data = await apiFetch<AuthResponse>('/auth/login', { method: 'POST', skipAuth: true, body: JSON.stringify({ email, password }) })
      setAuthSession(data.accessToken, data.refreshToken, data.user)
      navigate('/all-files')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell
      eyebrow="WELCOME BACK"
      title="Sign in to NanoDrive"
      description="Pick up where you left off. Your connected storage and files are waiting in one secure workspace."
      footer={<>New to NanoDrive?{' '}<Link component={RouterLink} to="/register" underline="hover" sx={{ fontWeight: 750 }}>Create an account</Link></>}
    >
      <Stack component="form" onSubmit={submit} spacing={2.2}>
        <TextField
          label="Email address"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
          fullWidth
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
          fullWidth
        />
        {error ? <Alert severity="error">{error}</Alert> : null}
        <Button type="submit" variant="contained" size="large" disabled={loading} fullWidth sx={{ minHeight: 48, mt: .5 }}>
          {loading ? 'Signing in…' : 'Sign in'}
        </Button>
        <Divider sx={{ color: 'text.secondary', fontSize: 12 }}>OR CONTINUE WITH</Divider>
        <Button
          type="button"
          variant="outlined"
          size="large"
          disabled={googleLoading}
          onClick={continueWithGoogle}
          startIcon={<GoogleLogo />}
          fullWidth
          sx={{ minHeight: 48, color: 'text.primary', backgroundColor: 'background.paper' }}
        >
          {googleLoading ? 'Connecting to Google…' : 'Continue with Google'}
        </Button>
      </Stack>
    </AuthShell>
  )
}
