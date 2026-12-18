import { Link } from 'react-router-dom'
import { Download, Edit3, Eye, FileText, FolderOpen, Upload } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { ListStatus, useDriveList } from '@/components/drive/DriveList'
import { PageHeader } from '@/components/drive/PageHeader'
import { QuickFiles } from '@/components/drive/QuickFiles'
import { formatDate } from '@/lib/api'

type AuditLogEntry = {
  id: string
  action: string
  entityType: string
  createdAt: string
  metadata?: { name?: string; count?: number } | null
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
  const activity = useDriveList<{ logs: AuditLogEntry[] }>('/audit-logs', 'nanodrive:upload-completed')
  const logs = activity.data?.logs ?? []
  const modifiedCount = logs.filter(log => log.action === 'UPDATE_FILE' || log.action === 'UPLOAD_FILE').length
  const openCount = logs.filter(log => log.action === 'PREVIEW_FILE' || log.action === 'DOWNLOAD_FILE').length

  return (
    <>
      <PageHeader title="Recent" description="Your most recently opened and modified files." />
      <QuickFiles source="recent" onDownloaded={activity.reload} />
      <Card className="mt-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">Recent activity</h2>
          <Link to="/activity" className="text-sm font-semibold text-blue-600 hover:underline">View activity log</Link>
        </div>
        {!activity.data || activity.error ? <ListStatus label="activity" {...activity} /> : !logs.length ? (
          <p className="pt-3 text-sm text-slate-500">No activity recorded yet.</p>
        ) : (
          <>
            <p className="mb-3 mt-1 text-xs text-slate-500">{modifiedCount} uploads and edits · {openCount} opens and downloads</p>
            {logs.slice(0, 6).map(log => {
              const { text, icon: Icon } = describeAuditAction(log)
              return (
                <div key={log.id} className="flex items-center gap-3 border-t border-slate-100 py-3">
                  <Icon className="size-4 shrink-0 text-slate-500" />
                  <div className="min-w-0 flex-1 text-sm sm:flex sm:justify-between sm:gap-4">
                    <p className="truncate font-medium">{text}</p>
                    <p className="shrink-0 text-slate-500">{formatDate(log.createdAt)}</p>
                  </div>
                </div>
              )
            })}
          </>
        )}
      </Card>
    </>
  )
}
