import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Clock, Download, Edit3, Eye, FileText, FolderOpen, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { MetricCard } from '@/components/drive/MetricCard'
import { PageHeader } from '@/components/drive/PageHeader'
import { FileIcon } from '@/components/drive/FileIcon'
import { apiFetch, fetchWithAuth, formatBytes, formatDate } from '@/lib/api'

type RecentFile = {
  id: string
  name: string
  mimeType: string
  sizeBytes: string
  lastOpenedAt: string | null
  updatedAt: string
  createdAt: string
  folderId: string | null
  folder?: { id: string; name: string } | null
  connectedAccount?: { id: string; email: string; provider: string }
}

type AuditLogEntry = {
  id: string
  action: string
  entityType: string
  createdAt: string
  metadata?: { name?: string; count?: number } | null
}

function mimeToKind(mimeType: string): 'doc' | 'image' | 'video' | 'pdf' {
  if (mimeType.startsWith('image/')) return 'image'
  if (mimeType.startsWith('video/')) return 'video'
  if (mimeType.includes('pdf')) return 'pdf'
  return 'doc'
}

function describeAuditAction(log: AuditLogEntry) {
  const name = log.metadata?.name
  switch (log.action) {
    case 'UPLOAD_FILE':
      return { text: name ? `Uploaded ${name}` : 'Uploaded file', icon: Upload }
    case 'PREVIEW_FILE':
      return { text: name ? `Previewed ${name}` : 'Previewed file', icon: Eye }
    case 'DOWNLOAD_FILE':
      return { text: name ? `Downloaded ${name}` : 'Downloaded file', icon: Download }
    case 'UPDATE_FILE':
      return { text: name ? `Updated ${name}` : 'Updated file', icon: Edit3 }
    case 'CREATE_FOLDER':
      return { text: name ? `Created folder ${name}` : 'Created folder', icon: FolderOpen }
    case 'UPDATE_FOLDER':
      return { text: name ? `Edited folder ${name}` : 'Edited folder', icon: Edit3 }
    default:
      return { text: name ? `${log.action.replace(/_/g, ' ').toLowerCase()} · ${name}` : log.action.replace(/_/g, ' '), icon: FileText }
  }
}

export function RecentPage() {
  const [files, setFiles] = useState<RecentFile[]>([])
  const [logs, setLogs] = useState<AuditLogEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')

  async function loadRecent() {
    setLoading(true)
    try {
      const [filesRes, logsRes] = await Promise.all([
        apiFetch<{ files: RecentFile[] }>('/files?recent=1'),
        apiFetch<{ logs: AuditLogEntry[] }>('/audit-logs'),
      ])
      setFiles(filesRes.files)
      setLogs(logsRes.logs)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to load recent files')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadRecent().catch(() => undefined)
  }, [])

  async function downloadFile(file: RecentFile) {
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
      loadRecent().catch(() => undefined)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Download failed')
    }
  }

  const modifiedCount = logs.filter((log) => log.action === 'UPDATE_FILE' || log.action === 'UPLOAD_FILE').length
  const openDownloadCount = logs.filter((log) => log.action === 'PREVIEW_FILE' || log.action === 'DOWNLOAD_FILE').length

  return (
    <>
      <PageHeader title="Recent" description="Latest opened and modified files." />
      {message ? <p className="mt-5 rounded-xl bg-blue-50 p-3 text-sm text-blue-700">{message}</p> : null}

      <div className="mt-8 grid gap-4 md:grid-cols-3">
        <MetricCard label="Recent Files" value={String(files.length)} icon={Clock} />
        <MetricCard label="Uploads & Edits" value={String(modifiedCount)} icon={Edit3} />
        <MetricCard label="Opens & Downloads" value={String(openDownloadCount)} icon={Eye} />
      </div>

      <Card className="mt-8 p-5">
        <h2 className="font-extrabold">Recent Activity</h2>
        <div className="mt-4 grid gap-3">
          {logs.length === 0 ? (
            <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">No activity recorded yet.</p>
          ) : (
            logs.slice(0, 6).map((log) => {
              const info = describeAuditAction(log)
              const Icon = info.icon
              return (
                <div key={log.id} className="flex items-center gap-3 rounded-xl bg-slate-50 p-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-blue-600 shadow-sm">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{info.text}</p>
                    <p className="text-sm text-slate-500">{formatDate(log.createdAt)}</p>
                  </div>
                  <Clock className="h-4 w-4 shrink-0 text-slate-400" />
                </div>
              )
            })
          )}
        </div>
      </Card>

      <Card className="mt-8 overflow-hidden">
        {loading && files.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">Loading recent files...</p>
        ) : files.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center">
            <Clock className="mb-3 h-12 w-12 text-slate-400" />
            <p className="text-base font-bold">No recent files yet</p>
            <p className="mt-1 text-sm text-slate-500">Uploaded, previewed, and downloaded files will show up here.</p>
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
                  <th className="p-4 font-semibold">Last Opened</th>
                  <th className="p-4 font-semibold">Last Modified</th>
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
                    <td className="p-4 text-slate-500">{file.lastOpenedAt ? formatDate(file.lastOpenedAt) : '—'}</td>
                    <td className="p-4 text-slate-500">{formatDate(file.updatedAt)}</td>
                    <td className="p-4 font-semibold">{formatBytes(file.sizeBytes)}</td>
                    <td className="p-4 text-right">
                      <Button variant="ghost" size="sm" onClick={() => downloadFile(file)} title="Download">
                        <Download className="h-4 w-4" />
                      </Button>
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
