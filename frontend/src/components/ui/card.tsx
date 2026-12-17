import MuiCard, { type CardProps as MuiCardProps } from '@mui/material/Card'
import type { SxProps, Theme } from '@mui/material/styles'
import { cn } from '@/lib/utils'

type CardProps = Omit<MuiCardProps, 'variant'>

export function Card({ className, sx, ...props }: CardProps) {
  const sxItems = (Array.isArray(sx) ? sx : sx ? [sx] : []) as SxProps<Theme>[]
  return (
    <MuiCard
      className={cn(className)}
      variant="outlined"
      sx={[
        {
          borderRadius: 3,
          borderColor: 'var(--card-border)',
          backgroundColor: 'var(--card-bg)',
          boxShadow: '0 10px 28px rgba(15, 23, 42, .055)',
        },
        ...sxItems,
      ] as SxProps<Theme>}
      {...props}
    />
  )
}
