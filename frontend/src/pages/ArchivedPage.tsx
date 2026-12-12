import { useEffect, useState } from 'react'
import { Archive, CheckCircle2, FileText, HardDrive, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { MetricCard } from '@/components/drive/MetricCard'
import { PageHeader } from '@/components/drive/PageHeader'
import { apiFetch, formatBytes, formatDate } from '@/lib/api'

type ArchivedFile = {
  id: string
  name: string
  mimeType: string
  sizeBytes: string
  provider: string
  archivedAt: string | null
  createdAt: string
  folder?: { id: string; name: string } | null
  connectedAccount: {
    email: string
    provider: string
  }
}

export function ArchivedPage() {
  const [files, setFiles] = useState<ArchivedFile[]>([])
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState<'success' | 'error' | ''>('')

  async function loadArchived() {
    setLoading(true)
    try {
      const data = await apiFetch<{ files: ArchivedFile[] }>('/files/archived')
      setFiles(data.files)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to load archived files')
      setMessageType('error')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadArchived().catch(() => undefined)
  }, [])

  function toggleSelect(id: string) {
    const next = new Set(selectedIds)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelectedIds(next)
  }

  function toggleSelectAll() {
    if (selectedIds.size === files.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(files.map((f) => f.id)))
    }
  }

  async function handleRestore(ids: string[]) {
    if (ids.length === 0) return
    setLoading(true)
    setMessage('')
    try {
      const result = await apiFetch<{ restoredIds: string[]; failed: unknown[] }>('/files/batch/unarchive', {
        method: 'POST',
        body: JSON.stringify({ fileIds: ids }),
      })
      const restoredIds = new Set(result.restoredIds)
      setFiles((prev) => prev.filter((f) => !restoredIds.has(f.id)))
      setSelectedIds((prev) => {
        const next = new Set(prev)
        restoredIds.forEach((id) => next.delete(id))
        return next
      })
      setMessage(result.failed.length > 0
        ? `Restored ${restoredIds.size} file(s). ${result.failed.length} could not be restored.`
        : `Restored ${restoredIds.size} file(s) to All Files.`)
      setMessageType(result.failed.length > 0 ? 'error' : 'success')
      window.dispatchEvent(new Event('nanodrive:storage-changed'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to restore archived files')
      setMessageType('error')
    } finally {
      setLoading(false)
    }
  }

  async function handlePermanentDelete(ids: string[]) {
    if (ids.length === 0) return
    if (!confirm(`Are you sure you want to permanently delete ${ids.length} archived file(s)? This action cannot be undone.`)) return
    setLoading(true)
    setMessage('')
    try {
      await apiFetch('/files/batch/permanent', {
        method: 'DELETE',
        body: JSON.stringify({ fileIds: ids }),
      })
      setFiles((prev) => prev.filter((f) => !ids.includes(f.id)))
      setSelectedIds((prev) => {
        const next = new Set(prev)
        ids.forEach((id) => next.delete(id))
        return next
      })
      setMessage(`Permanently deleted ${ids.length} archived file(s).`)
      setMessageType('success')
      window.dispatchEvent(new Event('nanodrive:storage-changed'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to permanently delete archived files')
      setMessageType('error')
    } finally {
      setLoading(false)
    }
  }

  const totalBytes = files.reduce((sum, file) => sum + BigInt(file.sizeBytes || '0'), 0n)

  return (
    <>
      <PageHeader
        title="Archived"
        description="Older files kept out of active workspace."
        actions={
          selectedIds.size > 0 ? (
            <>
              <Button variant="outline" onClick={() => handleRestore(Array.from(selectedIds))} disabled={loading}>
                <RotateCcw className="h-4 w-4" /> Restore ({selectedIds.size})
              </Button>
              <Button variant="danger" onClick={() => handlePermanentDelete(Array.from(selectedIds))} disabled={loading}>
                <Trash2 className="h-4 w-4" /> Delete Permanently ({selectedIds.size})
              </Button>
            </>
          ) : null
        }
      />

      {message ? (
        <p className={`mt-5 flex items-center gap-2 rounded-xl p-3 text-sm ${messageType === 'success' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
          {messageType === 'success' ? <CheckCircle2 className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
          {message}
        </p>
      ) : null}

      <Card className="mt-8 border-amber-500/20 bg-amber-50 p-4 text-sm text-amber-700">
        Archived files stay stored on your connected Drive/S3 account and stay out of your active workspace until restored.
      </Card>

      <div className="mt-8 grid gap-4 md:grid-cols-3">
        <MetricCard label="Archived Items" value={String(files.length)} icon={Archive} />
        <MetricCard label="Recoverable" value={String(files.length)} icon={RotateCcw} />
        <MetricCard label="Storage Used" value={formatBytes(totalBytes)} icon={HardDrive} />
      </div>

      <Card className="mt-8 overflow-hidden">
        {loading && files.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">Loading archived files...</p>
        ) : files.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center">
            <Archive className="mb-3 h-12 w-12 text-slate-400" />
            <p className="text-base font-bold">No archived files</p>
            <p className="mt-1 text-sm text-slate-500">Use Archive from the file menu in All Files to store older files here.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 text-sm font-semibold text-slate-500">
                  <th className="w-12 p-4">
                    <input
                      type="checkbox"
                      checked={selectedIds.size === files.length && files.length > 0}
                      onChange={toggleSelectAll}
                      className="rounded border-slate-300"
                    />
                  </th>
                  <th className="p-4">Name</th>
                  <th className="p-4">Original Folder</th>
                  <th className="p-4">Account</th>
                  <th className="p-4">Size</th>
                  <th className="p-4">Archived At</th>
                  <th className="p-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {files.map((file) => (
                  <tr key={file.id} className="border-b border-slate-100 hover:bg-slate-50/50 transition">
                    <td className="p-4">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(file.id)}
                        onChange={() => toggleSelect(file.id)}
                        className="rounded border-slate-300"
                      />
                    </td>
                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        <FileText className="h-5 w-5 shrink-0 text-slate-400" />
                        <span className="block max-w-xs truncate font-medium sm:max-w-md" title={file.name}>{file.name}</span>
                      </div>
                    </td>
                    <td className="p-4 text-sm text-slate-500">{file.folder?.name ?? 'All Files'}</td>
                    <td className="p-4 text-sm text-slate-500">{file.connectedAccount.email} ({file.provider})</td>
                    <td className="p-4 text-sm font-semibold">{formatBytes(file.sizeBytes)}</td>
                    <td className="p-4 text-sm text-slate-500">{file.archivedAt ? formatDate(file.archivedAt) : formatDate(file.createdAt)}</td>
                    <td className="p-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Button variant="ghost" size="sm" onClick={() => handleRestore([file.id])} disabled={loading} title="Restore to All Files">
                          <RotateCcw className="h-4 w-4" />
                        </Button>
                        <Button variant="danger" size="sm" onClick={() => handlePermanentDelete([file.id])} disabled={loading} title="Delete Permanently">
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  )
}
