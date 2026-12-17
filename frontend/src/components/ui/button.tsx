import MuiButton, { type ButtonProps as MuiButtonProps } from '@mui/material/Button'
import type { SxProps, Theme } from '@mui/material/styles'
import { cn } from '@/lib/utils'

type ButtonVariant = 'default' | 'outline' | 'ghost' | 'soft' | 'danger'
type ButtonSize = 'default' | 'sm' | 'icon'

export type ButtonProps = Omit<MuiButtonProps, 'variant' | 'size' | 'color'> & {
  variant?: ButtonVariant
  size?: ButtonSize
}

export function Button({ className, variant = 'default', size = 'default', sx, ...props }: ButtonProps) {
  const muiVariant = variant === 'default' || variant === 'soft' ? 'contained' : variant === 'outline' ? 'outlined' : 'text'
  const color = variant === 'danger' ? 'error' : variant === 'default' ? 'primary' : 'inherit'
  const sxItems = (Array.isArray(sx) ? sx : sx ? [sx] : []) as SxProps<Theme>[]

  return (
    <MuiButton
      className={cn(className)}
      color={color}
      variant={muiVariant}
      size={size === 'default' ? 'medium' : 'small'}
      sx={[
        {
          minHeight: size === 'sm' ? 36 : 42,
          ...(size === 'icon' ? { minWidth: 40, width: 40, height: 40, p: 0 } : {}),
          ...(variant === 'outline' ? { color: 'text.primary', borderColor: 'divider', '&:hover': { borderColor: 'primary.main', backgroundColor: 'action.hover' } } : {}),
          ...(variant === 'ghost' ? { color: 'text.secondary', '&:hover': { color: 'text.primary', backgroundColor: 'action.hover' } } : {}),
          ...(variant === 'soft' ? { color: 'text.primary', backgroundColor: 'action.hover', '&:hover': { backgroundColor: 'action.selected' } } : {}),
        },
        ...sxItems,
      ] as SxProps<Theme>}
      {...props}
    />
  )
}
