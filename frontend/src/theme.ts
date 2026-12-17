import { createTheme, type PaletteMode } from '@mui/material/styles'

export function createAppTheme(mode: PaletteMode) {
  const dark = mode === 'dark'
  return createTheme({
    palette: {
      mode,
      primary: { main: '#315fdb', dark: '#234bb7', light: '#6f8ef0', contrastText: '#ffffff' },
      secondary: { main: '#6f5ce8', dark: '#5744cf', light: '#988af5' },
      success: { main: '#16866a' },
      warning: { main: '#c27b12' },
      error: { main: '#d14343' },
      background: { default: dark ? '#101521' : '#f5f7fb', paper: dark ? '#192131' : '#ffffff' },
      text: { primary: dark ? '#f1f5f9' : '#0f172a', secondary: dark ? '#94a3b8' : '#475569' },
      divider: dark ? '#303c50' : '#dfe5ee',
    },
    shape: { borderRadius: 14 },
    typography: {
      fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      h1: { fontWeight: 800, letterSpacing: '-0.045em' },
      h2: { fontWeight: 800, letterSpacing: '-0.04em' },
      h3: { fontWeight: 750, letterSpacing: '-0.03em' },
      h4: { fontWeight: 750, letterSpacing: '-0.025em' },
      h5: { fontWeight: 720, letterSpacing: '-0.02em' },
      h6: { fontWeight: 700 },
      button: { textTransform: 'none', fontWeight: 700, letterSpacing: 0 },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          body: { minHeight: '100vh', color: dark ? '#f1f5f9' : '#0f172a' },
          '::selection': { backgroundColor: 'rgba(49, 95, 219, .18)' },
        },
      },
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiCard: {
        styleOverrides: {
          root: {
            borderColor: dark ? '#303c50' : '#dfe5ee',
            backgroundColor: dark ? '#192131' : '#ffffff',
            boxShadow: dark ? '0 10px 28px rgba(0, 0, 0, .2)' : '0 10px 28px rgba(15, 23, 42, .055)',
          },
        },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: { minHeight: 42, borderRadius: 12, fontWeight: 700, textTransform: 'none', paddingInline: 18 },
          outlined: { borderColor: dark ? '#3b4658' : '#dfe5ee' },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 12,
            backgroundColor: dark ? '#192131' : '#ffffff',
            '& .MuiOutlinedInput-notchedOutline': { borderColor: dark ? '#3b4658' : '#dfe5ee' },
            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: '#8da6e8' },
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderWidth: 1.5 },
          },
        },
      },
      MuiAlert: { styleOverrides: { root: { borderRadius: 12, alignItems: 'center' } } },
    },
  })
}
