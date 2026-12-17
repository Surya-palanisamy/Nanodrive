import { StrictMode, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { CssBaseline, ThemeProvider } from '@mui/material'
import type { PaletteMode } from '@mui/material/styles'
import App from './App'
import { createAppTheme } from './theme'
import './style.css'

function AppRoot() {
  const [mode, setMode] = useState<PaletteMode>(() => localStorage.getItem('nanodrive:theme') === 'light' ? 'light' : 'dark')
  const theme = useMemo(() => createAppTheme(mode), [mode])

  useEffect(() => {
    const syncTheme = () => setMode(localStorage.getItem('nanodrive:theme') === 'light' ? 'light' : 'dark')
    window.addEventListener('nanodrive:theme-changed', syncTheme)
    return () => window.removeEventListener('nanodrive:theme-changed', syncTheme)
  }, [])

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ThemeProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppRoot />
  </StrictMode>,
)
