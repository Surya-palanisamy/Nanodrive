import { cn } from '@/lib/utils'

export function BrandLogo({ className }: { className?: string }) {
  return <img src="/favicon.svg" alt="NanoDrive logo" className={cn('size-10', className)} />
}
