import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Clock, Download, LoaderCircle, Star, StarOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ListStatus, ResourceIcon, useDriveList } from '@/components/drive/DriveList'
import { apiFetch, fetchWithAuth, formatBytes, formatDate } from '@/lib/api'

type QuickFile = {
  id: string
  name: string
  mimeType: string
  sizeBytes: string
  lastOpenedAt: string | null
  updatedAt: string
  starredAt: string | null
  folder?: { id: string; name: string } | null
}

type Props = { source: 'starred' | 'recent'; onDownloaded?: () => void }

export function QuickFiles({ source, onDownloaded }: Props) {
  const starred = source === 'starred'
  const Icon = starred ? Star : Clock
  const list = useDriveList<{ files: QuickFile[] }>(`/files?${source}=1`, starred ? undefined : 'nanodrive:upload-completed')
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>()
  const [pending, setPending] = useState(new Set<string>())

  async function run(file: QuickFile, action: 'unstar' | 'download') {
    if (pending.has(file.id)) return
    setPending(current => new Set(current).add(file.id))
    setNotice(undefined)
    try {
      if (action === 'unstar') {
        await apiFetch(`/files/${file.id}`, { method: 'PATCH', body: JSON.stringify({ starred: false }) })
        list.setData(current => current && { files: current.files.filter(item => item.id !== file.id) })
        setNotice({ text: `Removed “${file.name}” from Starred.` })
        return
      }
      const response = await fetchWithAuth(`/files/${file.id}/download`)
      if (!response.ok) throw new Error('Download failed.')
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = file.name
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
      if (!starred) list.reload()
      onDownloaded?.()
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Unable to update this file.', error: true })
    } finally {
      setPending(current => {
        const next = new Set(current)
        next.delete(file.id)
        return next
      })
    }
  }

  const files = list.data?.files ?? []
  const total = files.reduce((sum, file) => sum + BigInt(file.sizeBytes), 0n)
  const folders = new Set(files.map(file => file.folder?.id).filter(Boolean)).size

  return (
    <Card className="mt-6 overflow-hidden">
      {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error
        ? 'break-all bg-red-50 p-3 text-sm text-red-700'
        : 'break-all bg-emerald-50 p-3 text-sm text-emerald-700'}>{notice.text}</p>}
      {!list.data || list.error ? <ListStatus label={`${source} files`} {...list} /> : !files.length ? (
        <div className="px-5 py-14 text-center">
          <Icon className="mx-auto mb-4 size-12 rounded-2xl bg-indigo-500/10 p-3 text-indigo-600 dark:text-indigo-300" />
          <p className="font-semibold">No {source} files yet</p>
          <p className="mt-1 text-sm text-slate-500">{starred ? 'Star a file from its menu in All Files to keep it here.' : 'Files you upload, open or download will appear here.'}</p>
          <Link to="/all-files" className="mt-4 inline-block text-sm font-semibold text-blue-600 hover:underline">Browse All Files</Link>
        </div>
      ) : (
        <>
          <h2 className="px-4 py-4 text-sm font-semibold sm:px-5">
            {files.length} {files.length === 1 ? 'file' : 'files'} · {formatBytes(total)}
            {starred && ` · ${folders} ${folders === 1 ? 'folder' : 'folders'}`}
          </h2>
          <ul>
            {files.map(file => {
              const date = starred ? file.starredAt : file.lastOpenedAt
              const timestamp = date ? `${starred ? 'Starred' : 'Opened'} ${formatDate(date)}` : ''
              const busy = pending.has(file.id)
              return (
                <li key={file.id} className="flex items-center gap-2 border-t border-slate-100 px-3 py-3 text-sm hover:bg-slate-50 sm:gap-4 sm:px-5">
                  <ResourceIcon {...file} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold" title={file.name}>{file.name}</p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                      <Link to={file.folder ? `/all-files?folderId=${encodeURIComponent(file.folder.id)}` : '/all-files'} className="truncate hover:underline" title={file.folder?.name}>
                        {file.folder?.name ?? 'All Files'}
                      </Link>
                      <span className="shrink-0">· {formatBytes(file.sizeBytes)}</span>
                    </p>
                    {timestamp && <p className="mt-1 text-xs text-slate-500 md:hidden">{timestamp}</p>}
                    {!starred && <p className="text-xs text-slate-500 md:hidden">Modified {formatDate(file.updatedAt)}</p>}
                  </div>
                  <div className="hidden text-right text-xs text-slate-500 md:block">
                    <p>{timestamp}</p>
                    {!starred && <p>Modified {formatDate(file.updatedAt)}</p>}
                  </div>
                  <div className="flex">
                    <Button variant="ghost" size="icon" disabled={busy} onClick={() => run(file, 'download')} title="Download" aria-label={`Download ${file.name}`}>
                      {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Download className="size-4" />}
                    </Button>
                    {starred && (
                      <Button variant="ghost" size="icon" disabled={busy} onClick={() => run(file, 'unstar')} title="Remove star" aria-label={`Remove ${file.name} from Starred`}>
                        <StarOff className="size-4 text-amber-500" />
                      </Button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </Card>
  )
}
