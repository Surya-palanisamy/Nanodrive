import * as React from 'react'
import { styled } from '@mui/material/styles'
import { cn } from '@/lib/utils'

const MaterialInput = styled('input')(({ theme }) => ({
  boxSizing: 'border-box',
  width: '100%',
  minHeight: 42,
  border: '1px solid var(--input-border)',
  borderRadius: 12,
  padding: '9px 13px',
  backgroundColor: 'var(--input-bg)',
  color: 'var(--text-primary)',
  font: 'inherit',
  fontSize: theme.typography.body2.fontSize,
  transition: 'border-color .18s ease, box-shadow .18s ease, background-color .18s ease',
  '&::placeholder': { color: 'var(--text-secondary)', opacity: .8 },
  '&:hover': { borderColor: '#8da6e8' },
  '&:focus': { outline: 0, borderColor: theme.palette.primary.main, boxShadow: '0 0 0 3px rgba(49, 95, 219, .14)' },
  '&:disabled': { cursor: 'not-allowed', opacity: .6 },
  '&[type="color"]': { padding: 4, cursor: 'pointer' },
}))

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <MaterialInput className={cn(className)} {...props} />
}
