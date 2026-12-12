import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, FolderOpen, HardDrive, Star, StarOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { MetricCard } from '@/components/drive/MetricCard'
import { PageHeader } from '@/components/drive/PageHeader'
import { FileIcon } from '@/components/drive/FileIcon'
import { apiFetch, fetchWithAuth, formatBytes, formatDate } from '@/lib/api'

type StarredFile = {
  id: string
  name: string
  mimeType: string
  sizeBytes: string
  starredAt: string | null
  createdAt: string
  folderId: string | null
  folder?: { id: string; name: string } | null
  connectedAccount?: { id: string; email: string; provider: string }
}

function mimeToKind(mimeType: string): 'doc' | 'image' | 'video' | 'pdf' {
  if (mimeType.startsWith('image/')) return 'image'
  if (mimeType.startsWith('video/')) return 'video'
  if (mimeType.includes('pdf')) return 'pdf'
  return 'doc'
}

export function StarredPage() {
  const [files, setFiles] = useState<StarredFile[]>([])
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')

  async function loadStarred() {
    setLoading(true)
    try {
      const data = await apiFetch<{ files: StarredFile[] }>('/files?starred=1')
      setFiles(data.files)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to load starred files')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadStarred().catch(() => undefined)
  }, [])

  async function unstarFile(file: StarredFile) {
    setMessage('')
    try {
      await apiFetch(`/files/${file.id}`, { method: 'PATCH', body: JSON.stringify({ starred: false }) })
      setFiles((prev) => prev.filter((item) => item.id !== file.id))
      setMessage(`Removed "${file.name}" from Starred.`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to update star status')
    }
  }

  async function downloadFile(file: StarredFile) {
    setMessage('')
    try {
      const response = await fetchWithAuth(`/files/${file.id}/download`)
      if (!response.ok) throw new Error('Download failed')
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = file.name
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Download failed')
    }
  }

  const totalBytes = files.reduce((sum, file) => sum + BigInt(file.sizeBytes || '0'), 0n)
  const uniqueFolderCount = new Set(files.map((file) => file.folderId).filter(Boolean)).size

  return (
    <>
      <PageHeader title="Starred" description="Pinned files for quick access." />
      {message ? <p className="mt-5 rounded-xl bg-blue-50 p-3 text-sm text-blue-700">{message}</p> : null}

      <div className="mt-8 grid gap-4 md:grid-cols-3">
        <MetricCard label="Starred Files" value={String(files.length)} icon={Star} />
        <MetricCard label="Total Size" value={formatBytes(totalBytes)} icon={HardDrive} />
        <MetricCard label="Folders" value={String(uniqueFolderCount)} icon={FolderOpen} />
      </div>

      {files.length > 0 ? (
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {files.slice(0, 3).map((file) => (
            <Card key={file.id} className="p-5">
              <div className="flex items-start justify-between gap-2">
                <Star className="h-5 w-5 fill-yellow-400 text-yellow-400" />
                <button
                  type="button"
                  onClick={() => unstarFile(file)}
                  className="text-xs font-semibold text-slate-500 hover:text-red-600"
                  title="Remove from Starred"
                >
                  Unstar
                </button>
              </div>
              <h2 className="mt-4 truncate font-extrabold" title={file.name}>{file.name}</h2>
              <p className="mt-1 text-sm text-slate-500">
                {file.starredAt ? `Starred ${formatDate(file.starredAt)}` : formatDate(file.createdAt)} · {formatBytes(file.sizeBytes)}
              </p>
            </Card>
          ))}
        </div>
      ) : null}

      <Card className="mt-8 overflow-hidden">
        {loading && files.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">Loading starred files...</p>
        ) : files.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center">
            <Star className="mb-3 h-12 w-12 text-slate-400" />
            <p className="text-base font-bold">No starred files yet</p>
            <p className="mt-1 text-sm text-slate-500">Right-click any file in All Files and choose Add to Starred.</p>
            <Link to="/all-files" className="mt-4">
              <Button variant="outline" size="sm">Browse All Files</Button>
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="p-4 font-semibold">Name</th>
                  <th className="p-4 font-semibold">Folder</th>
                  <th className="p-4 font-semibold">Starred On</th>
                  <th className="p-4 font-semibold">Size</th>
                  <th className="p-4 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {files.map((file) => (
                  <tr key={file.id} className="border-b border-slate-100 hover:bg-slate-50/50 transition">
                    <td className="p-4 font-semibold">
                      <div className="flex items-center gap-3">
                        <FileIcon kind={mimeToKind(file.mimeType)} />
                        <span className="truncate max-w-xs sm:max-w-md" title={file.name}>{file.name}</span>
                      </div>
                    </td>
                    <td className="p-4 text-slate-500">
                      {file.folder ? (
                        <Link to={`/all-files?folderId=${file.folder.id}`} className="text-blue-600 hover:underline">
                          {file.folder.name}
                        </Link>
                      ) : (
                        'All Files'
                      )}
                    </td>
                    <td className="p-4 text-slate-500">{file.starredAt ? formatDate(file.starredAt) : formatDate(file.createdAt)}</td>
                    <td className="p-4 font-semibold">{formatBytes(file.sizeBytes)}</td>
                    <td className="p-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Button variant="ghost" size="sm" onClick={() => downloadFile(file)} title="Download">
                          <Download className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => unstarFile(file)} title="Remove Star">
                          <StarOff className="h-4 w-4 text-amber-500" />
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
