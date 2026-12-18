import { Archive, Copy, Download, Edit3, Eye, FolderInput, Info, Link2, Star, Trash2, UserPlus } from 'lucide-react'
import type { FileItem } from '@/data/drive-data'

import { ActionMenu, MenuDivider, MenuItem } from './ActionMenu'
import { FileIcon } from './FileIcon'

type Props = {
  x: number
  y: number
  file: FileItem | null
  onClose: () => void
  onView: () => void
  onDownload: () => void
  onRename: () => void
  onMove: () => void
  onToggleStar?: () => void
  onArchive?: () => void
  onDetails: () => void
  onShare: () => void
  onCopyLink: () => void
  onInvite: () => void
  onDelete: () => void
}

export function FileContextMenu({ x, y, file, onClose, onView, onDownload, onRename, onMove, onToggleStar, onArchive, onDetails, onShare, onCopyLink, onInvite, onDelete }: Props) {
  if (!file) return null

  return (
    <ActionMenu
      x={x}
      y={y}
      type="file"
      name={file.name}
      description={`${file.size} · ${file.folderName || 'All Files'}`}
      icon={<FileIcon kind={file.kind} name={file.name} />}
      onClose={onClose}
    >
      <MenuItem icon={Eye} label="Preview" onClick={onView} />
      <MenuItem icon={Download} label="Download" onClick={onDownload} />
      <MenuItem icon={Edit3} label="Rename" onClick={onRename} />
      <MenuItem icon={FolderInput} label="Move to Folder" onClick={onMove} />
      {onToggleStar && <MenuItem icon={Star} label={file.starredAt ? 'Remove Star' : 'Add to Starred'} onClick={onToggleStar} />}
      {onArchive && <MenuItem icon={Archive} label="Archive" onClick={onArchive} />}
      <MenuItem icon={Info} label="Details" onClick={onDetails} />
      <MenuDivider />
      <MenuItem icon={Link2} label="Share Link" onClick={onShare} />
      <MenuItem icon={Copy} label="Copy Link" onClick={onCopyLink} />
      <MenuItem icon={UserPlus} label="Invite Member" onClick={onInvite} />
      <MenuDivider />
      <MenuItem icon={Trash2} label="Delete" onClick={onDelete} danger />
    </ActionMenu>
  )
}
