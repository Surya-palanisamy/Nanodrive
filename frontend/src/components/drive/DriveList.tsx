import { useCallback, useEffect, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { apiFetch } from '@/lib/api'
import { FileIcon } from '@/components/drive/FileIcon'

/** Keep independent lists usable when a sibling request fails. */
export function useDriveList<T>(path: string, refreshEvent?: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion(value => value + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setError('')
    apiFetch<T>(path, { signal })
      .then(result => {
        if (!signal.aborted) setData(result)
      })
      .catch(err => {
        if (!signal.aborted) setError(err instanceof Error && err.message ? err.message : 'Unable to load this list.')
      })
    if (refreshEvent) window.addEventListener(refreshEvent, reload)
    return () => {
      controller.abort()
      if (refreshEvent) window.removeEventListener(refreshEvent, reload)
    }
  }, [path, refreshEvent, version, reload])

  return { data, setData, error, reload }
}

export function ListStatus({ label, error, reload }: { label: string; error: string; reload: () => void }) {
  return error ? (
    <div role="alert" className="flex flex-wrap items-center justify-center gap-3 p-5 text-sm text-red-700">
      <p className="break-words">Could not load {label}. {error}</p>
      <Button size="sm" variant="outline" onClick={reload}>Retry</Button>
    </div>
  ) : (
    <p role="status" className="flex items-center justify-center gap-2 p-8 text-sm text-slate-500">
      <LoaderCircle className="size-4 animate-spin" /> Loading {label}…
    </p>
  )
}

export function ResourceIcon({ name, mimeType = '' }: { name: string; mimeType?: string }) {
  const kind = mimeType.startsWith('image/') ? 'image'
    : mimeType.startsWith('video/') ? 'video'
    : mimeType.includes('pdf') ? 'pdf' : 'doc'
  return <FileIcon kind={kind} name={name} />
}
