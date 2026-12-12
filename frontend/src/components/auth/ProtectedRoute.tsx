import { useEffect, useState } from 'react'
import { Navigate, Outlet } from 'react-router-dom'
import { getAccessToken } from '@/lib/auth'

export function ProtectedRoute() {
  const [hasToken, setHasToken] = useState(() => Boolean(getAccessToken()))

  useEffect(() => {
    const syncAuth = () => setHasToken(Boolean(getAccessToken()))
    window.addEventListener('nanodrive:auth-cleared', syncAuth)
    window.addEventListener('storage', syncAuth)
    return () => {
      window.removeEventListener('nanodrive:auth-cleared', syncAuth)
      window.removeEventListener('storage', syncAuth)
    }
  }, [])

  return hasToken ? <Outlet /> : <Navigate to="/login" replace />
}
