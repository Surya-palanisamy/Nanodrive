import type { ReactNode } from 'react'
import { Box, Container, Paper, Stack, Typography } from '@mui/material'
import { Cloud, FolderOpen, Layers3, ShieldCheck } from 'lucide-react'
import { BrandLogo } from '@/components/drive/BrandLogo'

type AuthShellProps = {
  eyebrow: string
  title: string
  description: string
  children: ReactNode
  footer: ReactNode
}

const highlights = [
  { icon: Layers3, title: 'One unified workspace', detail: 'Keep multiple storage accounts together.' },
  { icon: FolderOpen, title: 'Files, neatly organized', detail: 'Search, share, and manage from one place.' },
  { icon: ShieldCheck, title: 'Your storage stays yours', detail: 'Self-hosted, with direct-to-provider uploads.' },
]

export function AuthShell({ eyebrow, title, description, children, footer }: AuthShellProps) {
  return (
    <Box
      sx={{
        position: 'relative',
        display: 'flex',
        minHeight: '100vh',
        overflow: 'hidden',
        alignItems: 'center',
        background: 'radial-gradient(ellipse at 12% 18%, rgba(116, 144, 255, .18), transparent 34%), radial-gradient(ellipse at 86% 78%, rgba(143, 111, 240, .13), transparent 32%), var(--bg-gradient)',
      }}
    >
      <Box aria-hidden sx={{ position: 'absolute', width: 360, height: 360, right: -170, top: -180, borderRadius: '50%', border: '1px solid rgba(115, 137, 213, .18)' }} />
      <Box aria-hidden sx={{ position: 'absolute', width: 500, height: 500, left: -320, bottom: -300, borderRadius: '50%', border: '1px solid rgba(115, 137, 213, .16)' }} />
      <Container maxWidth="lg" sx={{ position: 'relative', py: { xs: 3, sm: 5, lg: 7 } }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.05fr) minmax(390px, .8fr)' }, gap: { xs: 3, md: 8, lg: 12 }, alignItems: 'center' }}>
          <Box sx={{ display: { xs: 'none', md: 'block' }, px: { md: 1, lg: 2 } }}>
            <Stack direction="row" spacing={1.5} sx={{ mb: 8, alignItems: 'center' }}>
              <BrandLogo className="h-12 w-12 shadow-none" />
              <Typography variant="h6" sx={{ fontWeight: 800, letterSpacing: '-.03em' }}>NanoDrive</Typography>
              <Box sx={{ width: 1, height: 22, bgcolor: 'divider', mx: 1 }} />
              <Typography variant="caption" color="text.secondary">PRIVATE CLOUD WORKSPACE</Typography>
            </Stack>
            <Typography variant="overline" sx={{ color: 'primary.main', letterSpacing: '.16em', fontWeight: 800 }}>{eyebrow}</Typography>
            <Typography variant="h2" sx={{ mt: 1, maxWidth: 610, fontSize: { md: '3.2rem', lg: '3.9rem' }, lineHeight: 1.08 }}>
              One home for <Box component="span" sx={{ color: 'primary.main' }}>all your files.</Box>
            </Typography>
            <Typography color="text.secondary" sx={{ mt: 2.5, maxWidth: 520, fontSize: '1.08rem', lineHeight: 1.8 }}>
              {description}
            </Typography>
            <Stack spacing={2.2} sx={{ mt: 5 }}>
              {highlights.map(({ icon: Icon, title: itemTitle, detail }) => (
                <Stack key={itemTitle} direction="row" spacing={2} sx={{ alignItems: 'center' }}>
                  <Box sx={{ display: 'grid', placeItems: 'center', width: 44, height: 44, borderRadius: 3, color: 'primary.main', backgroundColor: 'rgba(49, 95, 219, .09)' }}>
                    <Icon size={20} />
                  </Box>
                  <Box>
                    <Typography variant="subtitle2" sx={{ fontWeight: 750 }}>{itemTitle}</Typography>
                    <Typography variant="body2" color="text.secondary">{detail}</Typography>
                  </Box>
                </Stack>
              ))}
            </Stack>
            <Stack direction="row" spacing={1} sx={{ mt: 6, alignItems: 'center', color: 'text.secondary' }}>
              <Cloud size={16} />
              <Typography variant="caption">Google Drive and S3-compatible storage, together.</Typography>
            </Stack>
          </Box>

          <Paper
            component="section"
            variant="outlined"
            sx={{
              width: '100%',
              maxWidth: 470,
              justifySelf: { xs: 'center', md: 'end' },
              p: { xs: 3, sm: 4.5 },
              borderRadius: { xs: 4, sm: 5 },
              borderColor: 'var(--card-border)',
              backgroundColor: 'var(--card-bg)',
              boxShadow: '0 28px 80px rgba(23, 39, 82, .13)',
            }}
          >
            <Stack direction="row" spacing={1.25} sx={{ display: { xs: 'flex', md: 'none' }, mb: 3, alignItems: 'center' }}>
              <BrandLogo className="h-10 w-10 shadow-none" />
              <Typography variant="h6" sx={{ fontWeight: 800 }}>NanoDrive</Typography>
            </Stack>
            <Typography variant="overline" sx={{ color: 'primary.main', fontWeight: 800, letterSpacing: '.12em' }}>{eyebrow}</Typography>
            <Typography variant="h4" sx={{ mt: .5, fontSize: { xs: '1.8rem', sm: '2rem' } }}>{title}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1, mb: 3.5, lineHeight: 1.65 }}>{description}</Typography>
            {children}
            <Box sx={{ mt: 3, pt: 2.5, borderTop: '1px solid', borderColor: 'divider', textAlign: 'center' }}>{footer}</Box>
          </Paper>
        </Box>
      </Container>
    </Box>
  )
}
