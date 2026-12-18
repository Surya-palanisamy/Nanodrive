import { useState } from 'react'
import { Copy, ExternalLink, Folder, Link2Off, UserMinus } from 'lucide-react'
import { ListStatus, ResourceIcon, useDriveList } from '@/components/drive/DriveList'
import { PageHeader } from '@/components/drive/PageHeader'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { apiFetch, formatBytes, formatDate } from '@/lib/api'
import { cn } from '@/lib/utils'

type Resource = { id: string; name: string; mimeType?: string; sizeBytes?: string }
type Invite = {
  id: string
  email: string
  role: string
  status: string
  targetType: 'file' | 'folder'
  target: Resource | null
  createdAt: string
}
type Share = { id: string; url: string | null; createdAt: string; expiresAt: string | null; file: Resource }

function Invites({ items, revoke, busy }: { items: Invite[]; revoke?: (invite: Invite) => void; busy: boolean }) {
  const accepted = items.filter(item => item.status === 'accepted').length
  const pending = items.filter(item => item.status === 'pending').length
  return (
    <Card className="mt-5 px-4 sm:px-5">
      <h2 className="py-4 font-bold">{revoke ? 'Invitations sent' : 'Shared with you'} <span className="ml-1 text-sm text-slate-500">{items.length}</span></h2>
      {revoke && items.length > 0 && <p className="-mt-2 mb-3 text-xs text-slate-500">{accepted} accepted · {pending} pending</p>}
      {!items.length && (
        <p className="pb-5 text-sm text-slate-500">{revoke
          ? 'Choose Invite from a file or folder menu in All Files to share it with someone.'
          : 'Files and folders shared with your email will appear here.'}</p>
      )}
      {items.map(invite => (
        <div key={invite.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 py-3">
          <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
            {invite.targetType === 'folder' ? <Folder className="size-9 shrink-0 rounded-xl bg-indigo-500/10 p-2 text-indigo-500" />
              : <ResourceIcon name={invite.target?.name ?? ''} mimeType={invite.target?.mimeType} />}
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold" title={invite.target?.name}>{invite.target?.name ?? 'Unavailable resource'}</p>
              {revoke && <p className="break-all text-sm text-slate-500">{invite.email}</p>}
              <p className="mt-1 text-xs text-slate-500">
                <span className="capitalize">{invite.role}</span>{invite.target?.sizeBytes && ` · ${formatBytes(invite.target.sizeBytes)}`} · {formatDate(invite.createdAt)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className={cn('rounded-full px-3 py-1 text-xs font-semibold capitalize', invite.status === 'accepted' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700')}>{invite.status}</span>
            {revoke && <Button variant="danger" size="sm" disabled={busy} onClick={() => revoke(invite)} aria-label={`Revoke invitation for ${invite.email} to ${invite.target?.name ?? 'unavailable resource'}`}><UserMinus className="size-4" /> Revoke</Button>}
          </div>
        </div>
      ))}
    </Card>
  )
}

export function SharedPage() {
  const invites = useDriveList<{ sent: Invite[]; received: Invite[] }>('/invites', 'nanodrive:invites-changed')
  const links = useDriveList<{ shares: Share[] }>('/files/shared-links')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>()

  async function revokeInvite(invite: Invite) {
    if (busy || !window.confirm(`Revoke ${invite.email}’s invitation to ${invite.target?.name ?? 'this resource'}?`)) return
    setBusy(true)
    try {
      await apiFetch(`/invites/${invite.id}`, { method: 'DELETE' })
      invites.setData(current => current && { ...current, sent: current.sent.filter(item => item.id !== invite.id) })
      invites.reload()
      setNotice({ text: 'Invitation revoked.' })
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Failed to revoke invitation.', error: true })
    } finally {
      setBusy(false)
    }
  }

  async function revokeLink(file: Resource) {
    if (busy || !window.confirm(`Disable all public NanoDrive links to “${file.name}”? This does not change Google Drive permissions or invitations.`)) return
    setBusy(true)
    try {
      await apiFetch(`/files/${file.id}/share`, { method: 'DELETE' })
      links.setData(current => current && { shares: current.shares.filter(share => share.file.id !== file.id) })
      setNotice({ text: 'Public NanoDrive links disabled for this file.' })
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Failed to revoke link.', error: true })
    } finally {
      setBusy(false)
    }
  }

  async function copyLink(url: string | null) {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setNotice({ text: 'Public link copied.' })
    } catch {
      setNotice({ text: 'Clipboard unavailable. Open the file name and copy the URL from the address bar.', error: true })
    }
  }

  return (
    <>
      <PageHeader title="Shared" description="Manage invitations and public NanoDrive links." />
      {notice && <p role={notice.error ? 'alert' : 'status'} className={cn('mt-4 rounded-xl p-3 text-sm', notice.error ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700')}>{notice.text}</p>}
      {!invites.data || invites.error ? <ListStatus label="invitations" {...invites} /> : (
        <>
          <Invites items={invites.data.received} busy={busy} />
          <Invites items={invites.data.sent} revoke={revokeInvite} busy={busy} />
        </>
      )}
      <Card className="mt-5 px-4 sm:px-5">
        <h2 className="py-4 font-bold">Public links <span className="ml-1 text-sm text-slate-500">{links.data?.shares.length}</span></h2>
        {!links.data || links.error ? <ListStatus label="public links" {...links} /> : !links.data.shares.length ? (
          <p className="pb-5 text-sm text-slate-500">No active public links.</p>
        ) : links.data.shares.map(share => (
          <div key={share.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 py-3">
            <div className="flex min-w-0 flex-1 basis-52 items-center gap-3">
              <ResourceIcon {...share.file} />
              <div className="min-w-0 text-sm">
                {share.url ? (
                  <a className="flex items-center gap-2 font-semibold hover:underline" href={share.url} target="_blank" rel="noopener noreferrer">
                    <span className="truncate">{share.file.name}</span><ExternalLink className="size-3.5 shrink-0" />
                  </a>
                ) : <p className="break-all font-semibold">{share.file.name} · URL unavailable</p>}
                <p className="mt-1 text-xs text-slate-500">{share.expiresAt ? `Expires ${formatDate(share.expiresAt)}` : `Created ${formatDate(share.createdAt)}`}</p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {share.url && <Button variant="outline" size="sm" disabled={busy} onClick={() => copyLink(share.url)}><Copy className="size-4" /> Copy link</Button>}
              <Button variant="danger" size="sm" disabled={busy} onClick={() => revokeLink(share.file)} aria-label={`Revoke public links for ${share.file.name}`}><Link2Off className="size-4" /> Revoke</Button>
            </div>
          </div>
        ))}
      </Card>
    </>
  )
}
