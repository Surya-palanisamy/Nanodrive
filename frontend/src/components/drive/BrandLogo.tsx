import { Folder } from 'lucide-react'
import { cn } from '@/lib/utils'

export function BrandLogo({ className }: { className?: string }) {
  return (
    <div className={cn('flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-lg shadow-blue-200', className)}>
      <Folder className="h-[58%] w-[58%]" strokeWidth={2.2} role="img" aria-label="NanoDrive logo" />
    </div>
  )
}
