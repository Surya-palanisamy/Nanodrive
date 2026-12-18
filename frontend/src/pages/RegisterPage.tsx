import { useEffect, useRef, useState } from 'react'
import { AuthForm } from '@/components/auth/AuthForm'
import { apiFetch } from '@/lib/api'

const recaptchaSiteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY?.trim()

declare global {
  interface Window {
    grecaptcha?: {
      ready: (callback: () => void) => void
      render: (element: HTMLElement, options: {
        sitekey: string
        size: 'compact' | 'normal'
        callback: (token: string) => void
        'expired-callback': () => void
        'error-callback': () => void
      }) => number
      reset: (widgetId?: number) => void
    }
  }
}

export function RegisterPage() {
  const [registrationOpen, setRegistrationOpen] = useState<boolean | null>(null)
  const [captchaToken, setCaptchaToken] = useState('')
  const [captchaFailed, setCaptchaFailed] = useState(false)
  const recaptchaRef = useRef<HTMLDivElement | null>(null)
  const recaptchaWidgetId = useRef<number | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    apiFetch<{ open: boolean }>('/auth/registration', { skipAuth: true, signal: controller.signal })
      .then((data) => setRegistrationOpen(data.open))
      .catch(() => {
        // The registration endpoint still enforces the server policy on submit.
        if (!controller.signal.aborted) setRegistrationOpen(true)
      })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!recaptchaSiteKey || !registrationOpen) return
    let active = true
    function failed() {
      if (!active) return
      setCaptchaToken('')
      setCaptchaFailed(true)
    }
    function renderCaptcha() {
      // The loader script can finish before the localized widget is ready.
      const captcha = window.grecaptcha
      if (!captcha) return failed()
      captcha.ready(() => {
        const container = recaptchaRef.current
        if (!active || !container || recaptchaWidgetId.current !== null) return
        try {
          recaptchaWidgetId.current = captcha.render(container, {
            sitekey: recaptchaSiteKey,
            size: container.clientWidth < 304 ? 'compact' : 'normal',
            callback: setCaptchaToken,
            'expired-callback': () => setCaptchaToken(''),
            'error-callback': failed,
          })
        } catch {
          failed()
        }
      })
    }

    const existing = document.querySelector<HTMLScriptElement>('#google-recaptcha-script')
    const script = existing ?? document.createElement('script')
    function onScriptError() {
      script.remove()
      failed()
    }
    if (window.grecaptcha) {
      renderCaptcha()
    } else {
      script.addEventListener('load', renderCaptcha)
      script.addEventListener('error', onScriptError)
      if (!existing) {
        script.id = 'google-recaptcha-script'
        script.src = 'https://www.google.com/recaptcha/api.js?render=explicit'
        script.async = true
        document.body.appendChild(script)
      }
    }
    return () => {
      active = false
      script.removeEventListener('load', renderCaptcha)
      script.removeEventListener('error', onScriptError)
    }
  }, [registrationOpen])

  function reset() {
    if (recaptchaWidgetId.current !== null) window.grecaptcha?.reset(recaptchaWidgetId.current)
    setCaptchaToken('')
  }

  const widget = captchaFailed ? (
    <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-700">
      The security check could not load. <button type="button" className="underline" onClick={() => window.location.reload()}>Reload page</button>
    </p>
  ) : <div ref={recaptchaRef} className="min-h-[78px]" />

  return (
    <AuthForm registration={{
      open: registrationOpen,
      captcha: recaptchaSiteKey ? { widget, token: captchaToken, reset } : undefined,
    }} />
  )
}
