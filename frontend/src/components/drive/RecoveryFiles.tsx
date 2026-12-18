import { useState } from 'react'
import { Archive, RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { PageHeader } from '@/components/drive/PageHeader'
import { ListStatus, ResourceIcon, useDriveList } from '@/components/drive/DriveList'
import { apiFetch, formatBytes, formatDate } from '@/lib/api'

type StoredFile = {
  id: string
  name: string
  mimeType: string
  sizeBytes: string
  archivedAt?: string | null
  deletedAt?: string | null
  folder?: { name: string } | null
  connectedAccount?: { email: string } | null
}

type BatchResponse = { restoredIds?: string[]; deletedIds?: string[] }
const batchLimit = 100

export function RecoveryFiles({ source }: { source: 'trash' | 'archived' }) {
  const archived = source === 'archived'
  const Icon = archived ? Archive : Trash2
  const title = archived ? 'Archived' : 'Recycle Bin'
  const list = useDriveList<{ files: StoredFile[] }>(`/files/${source}`)
  const files = list.data?.files ?? []
  const [selection, setSelection] = useState(new Set<string>())
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error: boolean }>()
  const selected = files.filter(file => selection.has(file.id)).map(file => file.id)
  const allSelected = selected.length === files.length && files.length > 0
  const total = files.reduce((sum, file) => sum + BigInt(file.sizeBytes), 0n)

  function toggle(id: string) {
    setSelection(current => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function applyAction(ids: string[], permanent = false) {
    if (busy || !ids.length) return
    const target = ids.length === 1 ? `“${files.find(file => file.id === ids[0])?.name}”` : `${ids.length} files`
    if (permanent && !window.confirm(`Permanently delete ${target}? This cannot be undone.`)) return

    const action = permanent ? 'permanent' : archived ? 'unarchive' : 'restore'
    const completed = new Set<string>()
    setBusy(true)
    setNotice(undefined)
    let failure = ''
    try {
      for (let offset = 0; offset < ids.length; offset += batchLimit) {
        const fileIds = ids.slice(offset, offset + batchLimit)
        const result = await apiFetch<BatchResponse>(`/files/batch/${action}`, {
          method: permanent ? 'DELETE' : 'POST',
          body: JSON.stringify({ fileIds }),
        })
        const confirmed = permanent ? result.deletedIds : result.restoredIds
        for (const id of confirmed ?? []) completed.add(id)
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : 'The request failed.'
    } finally {
      // A storage provider may reject only some files, including in a successful HTTP response.
      const partial = completed.size !== ids.length
      const verb = permanent ? 'Permanently deleted' : 'Restored'
      const result = `${verb} ${completed.size} of ${ids.length} ${ids.length === 1 ? 'file' : 'files'}.`
      setNotice({ text: partial ? `${result} ${failure || 'Check the remaining files and try again.'}` : result, error: partial })
      if (completed.size) {
        list.setData({ files: files.filter(file => !completed.has(file.id)) })
        setSelection(new Set(selected.filter(id => !completed.has(id))))
        window.dispatchEvent(new Event('nanodrive:storage-changed'))
      }
      if (partial) {
        // Reconcile stale IDs or ambiguous network outcomes before allowing another operation.
        list.setData(null)
        list.reload()
      }
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader title={title} description={archived
        ? 'Archived files stay in your storage account until you restore or permanently delete them.'
        : 'Restore deleted files or remove them permanently from storage.'} />
      {notice && (
        <p role={notice.error ? 'alert' : 'status'} className={notice.error
          ? 'mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-700'
          : 'mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-700'}>{notice.text}</p>
      )}
      <Card className="mt-6 overflow-hidden" aria-busy={busy}>
        {!list.data || list.error ? <ListStatus label={archived ? 'archived files' : 'deleted files'} {...list} /> : files.length === 0 ? (
          <div className="px-5 py-14 text-center">
            <Icon className="mx-auto mb-4 size-12 rounded-2xl bg-indigo-500/10 p-3 text-indigo-600 dark:text-indigo-300" />
            <p className="font-semibold">{archived ? 'No archived files' : 'Recycle Bin is empty'}</p>
            <p className="mt-1 text-sm text-slate-500">{archived ? 'Choose Archive from a file’s menu to move it here.' : 'Deleted files will appear here.'}</p>
          </div>
        ) : (
          <>
            <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2 sm:px-5">
              <label className="flex items-center gap-3 text-sm font-semibold">
                <input type="checkbox" aria-label="Select all files" className="size-4 accent-indigo-600"
                  ref={input => { if (input) input.indeterminate = selected.length > 0 && !allSelected }}
                  checked={allSelected} disabled={busy}
                  onChange={() => setSelection(new Set(allSelected ? [] : files.map(file => file.id)))} />
                {selected.length ? `${selected.length} selected` : `${files.length} ${files.length === 1 ? 'file' : 'files'} · ${formatBytes(total)}`}
              </label>
              {selected.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => applyAction(selected)}>
                    <RotateCcw className="size-4" /> Restore
                  </Button>
                  <Button variant="danger" size="sm" disabled={busy} onClick={() => applyAction(selected, true)}>
                    <Trash2 className="size-4" /> Delete permanently
                  </Button>
                </div>
              )}
            </div>
            <ul className="divide-y divide-slate-100">
              {files.map(file => {
                const date = archived ? file.archivedAt : file.deletedAt
                return (
                  <li key={file.id} className="flex items-center gap-2 px-4 py-3 text-sm hover:bg-slate-50 sm:gap-4 sm:px-5">
                    <label className="flex min-w-0 flex-1 items-center gap-3">
                      <input type="checkbox" className="size-4 shrink-0 accent-indigo-600" aria-label={`Select ${file.name}`}
                        checked={selection.has(file.id)} disabled={busy} onChange={() => toggle(file.id)} />
                      <span className="hidden sm:block"><ResourceIcon {...file} /></span>
                      <span className="min-w-0">
                        <span className="block truncate font-semibold" title={file.name}>{file.name}</span>
                        <span className="block truncate text-xs text-slate-500">{formatBytes(file.sizeBytes)} · {file.folder?.name ?? 'All Files'}</span>
                        <span className="block truncate text-xs text-slate-500 md:hidden">{file.connectedAccount?.email}</span>
                        {date && <span className="block text-xs text-slate-500 xl:hidden">{archived ? 'Archived' : 'Deleted'} {formatDate(date)}</span>}
                      </span>
                    </label>
                    <span className="hidden w-1/4 truncate text-slate-500 md:block" title={file.connectedAccount?.email}>{file.connectedAccount?.email}</span>
                    <span className="hidden w-56 text-slate-500 xl:block">{date ? `${archived ? 'Archived' : 'Deleted'} ${formatDate(date)}` : '—'}</span>
                    <div className="flex">
                      <Button variant="ghost" size="icon" disabled={busy} title="Restore" aria-label={`Restore ${file.name}`} onClick={() => applyAction([file.id])}>
                        <RotateCcw className="size-4" />
                      </Button>
                      <Button variant="danger" size="icon" disabled={busy} title="Delete permanently" aria-label={`Permanently delete ${file.name}`} onClick={() => applyAction([file.id], true)}>
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </Card>
    </>
  )
}
