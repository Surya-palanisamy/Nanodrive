import { useEffect, useRef, useState, type DragEvent, type FormEvent, type InputHTMLAttributes, type MouseEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Archive, CheckCircle, ClipboardPaste, Download, FolderInput, FolderPlus, LayoutGrid, List, RefreshCw, Trash2, Upload, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DummyModal } from '@/components/drive/DummyModal'
import { EmptyAreaContextMenu } from '@/components/drive/EmptyAreaContextMenu'
import { FileContextMenu } from '@/components/drive/FileContextMenu'
import { FileDetailsDrawer } from '@/components/drive/FileDetailsDrawer'
import { FileGrid } from '@/components/drive/FileGrid'
import { FileTable } from '@/components/drive/FileTable'
import { FolderContextMenu } from '@/components/drive/FolderContextMenu'
import { FolderGrid } from '@/components/drive/FolderGrid'
import { FolderVisual, defaultFolderColor, defaultFolderIconUrl, folderColorOptions, folderIconOptions, normalizeFolderColor } from '@/components/drive/FolderVisual'
import { PageHeader } from '@/components/drive/PageHeader'
import { Input } from '@/components/ui/input'
import { API_URL, apiFetch, fetchWithAuth, formatBytes, formatDate } from '@/lib/api'
import { createPlyr, ensurePlyr } from '@/lib/plyr'
import { getPreviewKind, officeViewerUrl } from '@/lib/preview'
import type { FileItem, FolderItem } from '@/data/drive-data'
import { candidatesFromFileList, extractFromDataTransfer, type ExtractedUploadSelection, type UploadCandidate } from '@/lib/folder-upload'
import { useUpload } from '@/context/UploadContext'
import { useDriveLayoutActions } from '@/layouts/DriveLayout'

type BackendFile = { id: string; name: string; mimeType: string; sizeBytes: string; createdAt: string; starredAt?: string | null; archivedAt?: string | null; lastOpenedAt?: string | null; folderId?: string | null; connectedAccount?: { email: string; provider: string }; folder?: { id: string; name: string } | null }
type BackendFolder = { id: string; name: string; color: string; iconUrl?: string | null; parentId?: string | null; providerFolderId?: string | null; updatedAt: string }

type FileViewMode = 'list' | 'grid'

const fileViewStorageKey = 'nanodrive:all-files-view-mode'

function getStoredFileViewMode(): FileViewMode {
  const stored = localStorage.getItem(fileViewStorageKey)
  return stored === 'grid' || stored === 'list' ? stored : 'list'
}

function mimeToKind(mimeType: string): FileItem['kind'] {
  if (mimeType.startsWith('image/')) return 'image'
  if (mimeType.startsWith('video/')) return 'video'
  if (mimeType.includes('pdf')) return 'pdf'
  return 'doc'
}

function providerLabel(provider: string | undefined) {
  if (provider === 's3') return 'S3 Storage'
  return 'Google Drive'
}

function mapFile(file: BackendFile): FileItem {
  return { id: file.id, name: file.name, mimeType: file.mimeType, sizeBytes: file.sizeBytes, createdAt: file.createdAt, starredAt: file.starredAt ?? null, starredDate: file.starredAt ? formatDate(file.starredAt) : undefined, archivedAt: file.archivedAt ?? null, lastOpenedAt: file.lastOpenedAt ?? null, accountEmail: file.connectedAccount?.email, accountProvider: providerLabel(file.connectedAccount?.provider), date: formatDate(file.createdAt), size: formatBytes(file.sizeBytes), access: file.connectedAccount?.email ?? providerLabel(file.connectedAccount?.provider), kind: mimeToKind(file.mimeType), shared: 1, folderId: file.folderId, folderName: file.folder?.name }
}

function mapFolder(folder: BackendFolder): FolderItem {
  return { id: folder.id, name: folder.name, color: folder.color, iconUrl: folder.iconUrl, parentId: folder.parentId, providerFolderId: folder.providerFolderId, updated: `Updated ${formatDate(folder.updatedAt).split(', ').slice(0, 2).join(', ')}` }
}



function FolderAppearanceFields({ color, iconUrl, onColorChange, onIconChange }: { color: string; iconUrl: string; onColorChange: (color: string) => void; onIconChange: (iconUrl: string) => void }) {
  const normalizedColor = normalizeFolderColor(color)
  return (
    <div className="grid gap-4">
      <label className="grid gap-2 text-sm font-semibold">Folder Color<Input type="color" value={normalizedColor} onChange={(event) => onColorChange(event.target.value)} className="h-12 p-1" /></label>
      <div className="flex flex-wrap gap-2">{folderColorOptions.map((option) => <button key={option} type="button" onClick={() => onColorChange(option)} className={normalizedColor === option ? 'h-8 w-8 rounded-lg border-2 border-blue-600' : 'h-8 w-8 rounded-lg border border-slate-200'} style={{ backgroundColor: option }} aria-label={`Use ${option} folder color`} />)}</div>
      <div className="grid gap-2 text-sm font-semibold"><span>Folder Icon</span><div className="grid max-h-40 grid-cols-5 gap-2 overflow-y-auto sm:grid-cols-8">{folderIconOptions.map((option) => <button key={option.url} type="button" onClick={() => onIconChange(option.url)} className={iconUrl === option.url ? 'flex h-12 items-center justify-center rounded-xl border-2 border-blue-600 bg-blue-50 p-2' : 'flex h-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-2 hover:bg-slate-100'} title={option.label} aria-label={`Use ${option.label} icon`}><FolderVisual folder={{ color: normalizedColor, iconUrl: option.url }} className="size-6" /></button>)}</div></div>
    </div>
  )
}

function menuPosition(event: MouseEvent<HTMLElement>) {
  if (event.type === 'click' && event.detail === 0) {
    const { left, bottom } = event.currentTarget.getBoundingClientRect()
    return { x: left, y: bottom }
  }
  return { x: event.clientX, y: event.clientY }
}

export function AllFilesPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeFolderId = searchParams.get('folderId')
  const searchQuery = searchParams.get('q')?.trim() ?? ''
  const [uploadOpen, setUploadOpen] = useState(false)
  const [folderOpen, setFolderOpen] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
  const [folderRenameOpen, setFolderRenameOpen] = useState(false)
  const [folderDeleteOpen, setFolderDeleteOpen] = useState(false)
  const [moveOpen, setMoveOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [detailOpen, setDetailOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [shareUrl, setShareUrl] = useState('')
  const [copiedShareLink, setCopiedShareLink] = useState(false)
  const [previewUrl, setPreviewUrl] = useState('')
  const [previewError, setPreviewError] = useState('')
  const [previewLoading, setPreviewLoading] = useState(false)
  const [files, setFiles] = useState<FileItem[]>([])
  const [allFolders, setAllFolders] = useState<FolderItem[]>([])
  const [selectedFiles, setSelectedFiles] = useState<UploadCandidate[]>([])
  const [selectedFolderPaths, setSelectedFolderPaths] = useState<string[]>([])
  const [uploadFolderId, setUploadFolderId] = useState('')
  const [selectedFolderId, setSelectedFolderId] = useState('')
  const [isUploadDragging, setIsUploadDragging] = useState(false)
  const [isWorkspaceDragging, setIsWorkspaceDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const folderInputRef = useRef<HTMLInputElement | null>(null)
  const [folderName, setFolderName] = useState('')
  const [folderColor, setFolderColor] = useState(defaultFolderColor)
  const [folderIconUrl, setFolderIconUrl] = useState(defaultFolderIconUrl)
  const [renameValue, setRenameValue] = useState('')
  const [folderRenameValue, setFolderRenameValue] = useState('')
  const [folderRenameColor, setFolderRenameColor] = useState(defaultFolderColor)
  const [folderRenameIconUrl, setFolderRenameIconUrl] = useState(defaultFolderIconUrl)
  const [activeFile, setActiveFile] = useState<FileItem | null>(null)
  const [activeFolderForMenu, setActiveFolderForMenu] = useState<FolderItem | null>(null)
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set())
  const [cutFolder, setCutFolder] = useState<FolderItem | null>(null)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; file: FileItem | null }>({ x: 0, y: 0, file: null })
  const [folderContextMenu, setFolderContextMenu] = useState<{ x: number; y: number; folder: FolderItem | null }>({ x: 0, y: 0, folder: null })
  const [emptyContextMenu, setEmptyContextMenu] = useState<{ x: number; y: number; open: boolean }>({ x: 0, y: 0, open: false })
  const [message, setMessage] = useState('')
  const [gdrivePublicUrl, setGdrivePublicUrl] = useState('')
  const [makingPublic, setMakingPublic] = useState(false)
  const [loading, setLoading] = useState(false)
  const [syncingDrive, setSyncingDrive] = useState(false)
  const [fileViewMode, setFileViewMode] = useState<FileViewMode>(getStoredFileViewMode)
  const { uploadFiles } = useUpload()
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState('viewer')
  const [inviteTargetType, setInviteTargetType] = useState<'file' | 'folder'>('file')
  const [inviteTargetId, setInviteTargetId] = useState('')
  const [inviteMessage, setInviteMessage] = useState('')
  const [inviting, setInviting] = useState(false)
  const previewVideoRef = useRef<HTMLVideoElement | null>(null)
  const { setHeaderActions, accounts: connectedAccounts } = useDriveLayoutActions()
  const [selectedTargetAccountId, setSelectedTargetAccountId] = useState('')

  const fileRequest = useRef(0)
  const folderRequest = useRef(0)
  const [listing, setListing] = useState(true)
  const [failed, setFailed] = useState(false)
  const folders = allFolders.filter(folder => (folder.parentId ?? null) === activeFolderId)

  async function loadFiles() {
    const request = ++fileRequest.current
    const params = new URLSearchParams()
    if (activeFolderId) params.set('folderId', activeFolderId)
    if (searchQuery) params.set('q', searchQuery)

    // Add advanced search filters
    const kind = searchParams.get('kind')
    const accountId = searchParams.get('accountId')
    const minSize = searchParams.get('minSize')
    const maxSize = searchParams.get('maxSize')
    const startDate = searchParams.get('startDate')
    const endDate = searchParams.get('endDate')

    if (kind) params.set('kind', kind)
    if (accountId) params.set('accountId', accountId)
    if (minSize) params.set('minSize', minSize)
    if (maxSize) params.set('maxSize', maxSize)
    if (startDate) params.set('startDate', startDate)
    if (endDate) params.set('endDate', endDate)

    const query = params.toString()
    const path = query ? `/files?${query}` : '/files'
    try {
      const data = await apiFetch<{ files: BackendFile[] }>(path)
      if (request !== fileRequest.current) return
      setFiles(data.files.map(mapFile))
      setFailed(false)
    } catch (error) {
      if (request !== fileRequest.current) return
      setFailed(true)
      throw error
    } finally {
      if (request === fileRequest.current) setListing(false)
    }
  }

  async function loadFolders() {
    const request = ++folderRequest.current
    const allData = await apiFetch<{ folders: BackendFolder[] }>('/folders?all=1')
    if (request !== folderRequest.current) return
    setAllFolders(allData.folders.map(mapFolder))
  }

  async function loadAll() {
    await Promise.all([loadFiles(), loadFolders()])
  }

  async function handleDropItem(fileId: string, targetFolderId: string) {
    const fileIds = selectedFileIds.has(fileId) ? Array.from(selectedFileIds) : [fileId]
    setLoading(true)
    setMessage('')
    try {
      await apiFetch('/files/batch', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIds, folderId: targetFolderId })
      })
      setMessage(`Successfully moved ${fileIds.length} item(s).`)
      loadAll().catch(() => undefined)
      setSelectedFileIds(new Set())
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to move items')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadFolders().catch(() => setMessage('Could not load folders.'))
  }, [])

  const searchParamsKey = searchParams.toString()

  useEffect(() => {
    setListing(true)
    setFiles([])
    setMessage('')
    loadFiles().catch(error => setMessage(error instanceof Error ? error.message : 'Failed to load files'))
    setSelectedFileIds(new Set())
  }, [searchParamsKey])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input,textarea,select'))) return
      if (event.key === 'Escape') setContextMenu({ x: 0, y: 0, file: null })
      if (event.key === 'Escape') setFolderContextMenu({ x: 0, y: 0, folder: null })
      if (event.key === 'Escape') setEmptyContextMenu({ x: 0, y: 0, open: false })
      if (event.ctrlKey && event.key.toLowerCase() === 'x' && activeFolderForMenu) {
        event.preventDefault()
        cutSelectedFolder(activeFolderForMenu)
      }
      if (event.ctrlKey && event.key.toLowerCase() === 'v' && cutFolder) {
        event.preventDefault()
        pasteFolder().catch((error) => setMessage(error instanceof Error ? error.message : 'Failed to paste folder'))
      }
    }

    function onOpenMoveShortcut(e: Event) {
      const file = (e as CustomEvent).detail as FileItem
      clearSelection()
      setActiveFile(file)
      setSelectedFolderId(file.folderId || '')
      setMoveOpen(true)
    }

    window.addEventListener('keydown', onKey)
    window.addEventListener('nanodrive:open-move-modal', onOpenMoveShortcut)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('nanodrive:open-move-modal', onOpenMoveShortcut)
    }
  }, [activeFolderForMenu, cutFolder, activeFolderId])

  useEffect(() => {
    if (!previewOpen || !activeFile?.mimeType?.startsWith('video/') || !previewVideoRef.current) return undefined
    let disposed = false
    let player: { destroy: () => void } | null = null

    ensurePlyr().then(() => {
      if (disposed || !previewVideoRef.current) return
      player = createPlyr(previewVideoRef.current)
    }).catch(() => undefined)

    return () => {
      disposed = true
      player?.destroy()
    }
  }, [previewOpen, activeFile?.mimeType, previewUrl])

  async function createFolder(event: FormEvent) {
    event.preventDefault()
    setMessage('')
    try {
      await apiFetch('/folders', { method: 'POST', body: JSON.stringify({ name: folderName, color: folderColor, iconUrl: folderIconUrl, parentId: activeFolderId ?? null }) })
      setFolderName('')
      setFolderColor(defaultFolderColor)
      setFolderIconUrl(defaultFolderIconUrl)
      setFolderOpen(false)
      await loadFolders()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to create folder')
    }
  }

  function cancelUploadDialog() {
    setSelectedFiles([])
    setSelectedFolderPaths([])
    setUploadFolderId('')
    setSelectedTargetAccountId('')
    setUploadOpen(false)
  }

  async function uploadFile(event: FormEvent) {
    event.preventDefault()
    if (selectedFiles.length === 0 && selectedFolderPaths.length === 0) return
    setLoading(true)
    setMessage('')

    const uploadingFiles = [...selectedFiles]
    const uploadingFolderPaths = [...selectedFolderPaths]
    const targetFolderId = activeFolderId || uploadFolderId
    const targetAccountId = selectedTargetAccountId || null

    setSelectedFiles([])
    setSelectedFolderPaths([])
    setUploadFolderId('')
    setSelectedTargetAccountId('')
    setUploadOpen(false)

    try {
      await uploadFiles(uploadingFiles, targetFolderId, targetAccountId, uploadingFolderPaths)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not start upload.')
    } finally {
      setLoading(false)
    }
  }


  async function syncGoogleDrive() {
    setSyncingDrive(true)
    setMessage('')
    try {
      const response = await apiFetch<{ results: { created: number; updated: number; deleted: number }[] }>('/files/sync-google', { method: 'POST', body: JSON.stringify({}) })

      let created = 0, updated = 0, deleted = 0
      for (const res of response.results) {
        created += res.created
        updated += res.updated
        deleted += res.deleted
      }
      const accounts = response.results.length

      setMessage(`Google Drive synced. ${created} added, ${updated} updated, ${deleted} removed across ${accounts} account${accounts === 1 ? '' : 's'}.`)
      await loadAll()
      window.dispatchEvent(new Event('nanodrive:storage-changed'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to sync Google Drive')
    } finally {
      setSyncingDrive(false)
    }
  }

  function applyUploadSelection(selection: ExtractedUploadSelection) {
    if (selection.files.length === 0 && selection.folderPaths.length === 0) return
    setSelectedFiles(selection.files)
    setSelectedFolderPaths(selection.folderPaths)
  }

  function selectUploadFiles(files: FileList | File[] | null | undefined) {
    applyUploadSelection(candidatesFromFileList(files))
  }

  function removeUploadFile(index: number) {
    setSelectedFiles((files) => {
      const next = files.filter((_, fileIndex) => fileIndex !== index)
      if (next.length === 0) setSelectedFolderPaths([])
      return next
    })
  }

  async function handleUploadDrag(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()
    if (event.type === 'dragenter' || event.type === 'dragover') setIsUploadDragging(true)
    if (event.type === 'dragleave' && !event.currentTarget.contains(event.relatedTarget as Node)) {
      setIsUploadDragging(false)
    }
    if (event.type === 'drop') {
      setIsUploadDragging(false)
      const fallback = Array.from(event.dataTransfer.files)
      const selection = await extractFromDataTransfer(event.dataTransfer).catch(() => candidatesFromFileList(fallback))
      applyUploadSelection(selection)
    }
  }

  async function handleWorkspaceDrag(event: DragEvent<HTMLDivElement>) {
    if (!Array.from(event.dataTransfer.types ?? []).includes('Files')) return
    event.preventDefault()
    if (event.type === 'dragenter' || event.type === 'dragover') {
      event.dataTransfer.dropEffect = 'copy'
      setIsWorkspaceDragging(true)
      return
    }
    if (event.type === 'dragleave') {
      if (!event.currentTarget.contains(event.relatedTarget as Node)) setIsWorkspaceDragging(false)
      return
    }
    if (event.type === 'drop') {
      setIsWorkspaceDragging(false)
      const fallback = Array.from(event.dataTransfer.files)
      const selection = await extractFromDataTransfer(event.dataTransfer).catch(() => candidatesFromFileList(fallback))
      if (selection.files.length > 0 || selection.folderPaths.length > 0) {
        applyUploadSelection(selection)
        setUploadOpen(true)
      }
    }
  }



  function openContext(event: MouseEvent<HTMLElement>, file: FileItem) {
    event.preventDefault()
    event.stopPropagation()
    clearSelection()
    setSelectedFolderId(file.folderId || '')
    setActiveFile(file)
    setContextMenu({ ...menuPosition(event), file })
  }

  function toggleFileSelection(file: FileItem) {
    if (!file.id) return
    setSelectedFileIds((current) => {
      const next = new Set(current)
      if (next.has(file.id!)) next.delete(file.id!)
      else next.add(file.id!)
      return next
    })
  }

  function toggleAllVisibleFiles() {
    const visibleIds = files.map((file) => file.id).filter(Boolean) as string[]
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedFileIds.has(id))
    setSelectedFileIds(allSelected ? new Set() : new Set(visibleIds))
  }

  function clearSelection() {
    setSelectedFileIds(new Set())
  }

  function changeFileViewMode(mode: FileViewMode) {
    setFileViewMode(mode)
    localStorage.setItem(fileViewStorageKey, mode)
  }

  function openFolderMenu(event: MouseEvent<HTMLElement>, folder: FolderItem) {
    event.preventDefault()
    event.stopPropagation()
    setActiveFolderForMenu(folder)
    setFolderContextMenu({ ...menuPosition(event), folder })
  }

  function openFolder(folder: FolderItem) {
    if (!folder.id) return
    openFolderById(folder.id)
  }

  function openFolderById(folderId: string) {
    const next = new URLSearchParams(searchParams)
    next.set('folderId', folderId)
    setSearchParams(next)
  }

  function openEmptyContextMenu(event: MouseEvent<HTMLElement>) {
    event.preventDefault()
    setEmptyContextMenu({ x: event.clientX, y: event.clientY, open: true })
  }

  function closeFolder() {
    const next = new URLSearchParams(searchParams)
    next.delete('folderId')
    setSearchParams(next)
  }

  const previewRequest = useRef(0)

  async function viewFile(file = activeFile) {
    if (!file?.id) return
    const request = ++previewRequest.current
    setActiveFile(file)
    setPreviewUrl('')
    setPreviewError('')
    setPreviewLoading(true)
    setPreviewOpen(true)
    setContextMenu({ x: 0, y: 0, file: null })
    try {
      const data = await apiFetch<{ path?: string; url: string }>(`/files/${file.id}/preview-token`, { method: 'POST' })
      if (request !== previewRequest.current) return
      const previewPath = data.path ?? new URL(data.url).pathname
      setPreviewUrl(`${API_URL}${previewPath}`)
    } catch (error) {
      if (request !== previewRequest.current) return
      setPreviewError(error instanceof Error ? error.message : 'Failed to load preview')
    } finally {
      if (request === previewRequest.current) setPreviewLoading(false)
    }
  }

  async function downloadFile() {
    if (!activeFile?.id) return
    setContextMenu({ x: 0, y: 0, file: null })
    try {
      const response = await fetchWithAuth(`/files/${activeFile.id}/download`)
      if (!response.ok) throw new Error('Download failed')
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = activeFile.name
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Download failed')
    }
  }

  async function downloadBatchAsZip() {
    const selectedIds = [...selectedFileIds]
    if (selectedIds.length === 0) return
    setLoading(true)
    setMessage('')
    try {
      const response = await fetchWithAuth('/files/batch-download', {
        method: 'POST',
        body: JSON.stringify({ fileIds: selectedIds })
      })
      if (!response.ok) throw new Error('Failed to download ZIP file')
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'nanodrive-download.zip'
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
      clearSelection()
      setMessage('Batch download complete.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Batch download failed')
    } finally {
      setLoading(false)
    }
  }


  async function renameFile(event: FormEvent) {
    event.preventDefault()
    if (!activeFile?.id) return
    try {
      await apiFetch(`/files/${activeFile.id}`, { method: 'PATCH', body: JSON.stringify({ name: renameValue }) })
      setRenameOpen(false)
      await loadFiles()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to rename file')
    }
  }

  async function moveFile(event: FormEvent) {
    event.preventDefault()
    const selectedIds = [...selectedFileIds]
    try {
      if (selectedIds.length > 0) await apiFetch('/files/batch', { method: 'PATCH', body: JSON.stringify({ fileIds: selectedIds, folderId: selectedFolderId || null }) })
      else if (activeFile?.id) await apiFetch(`/files/${activeFile.id}`, { method: 'PATCH', body: JSON.stringify({ folderId: selectedFolderId || null }) })
      else return
      setMoveOpen(false)
      setSelectedFolderId('')
      clearSelection()
      await loadFiles()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to move file')
    }
  }

  async function deleteFile() {
    const selectedIds = [...selectedFileIds]
    try {
      if (selectedIds.length > 0) await apiFetch('/files/batch', { method: 'DELETE', body: JSON.stringify({ fileIds: selectedIds }) })
      else if (activeFile?.id) await apiFetch(`/files/${activeFile.id}`, { method: 'DELETE' })
      else return
      setDeleteOpen(false)
      clearSelection()
      await loadFiles()
      window.dispatchEvent(new Event('nanodrive:storage-changed'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to delete file')
    }
  }

  async function toggleStarFile() {
    if (!activeFile?.id) return
    const nextStarred = !activeFile.starredAt
    setContextMenu({ x: 0, y: 0, file: null })
    try {
      await apiFetch(`/files/${activeFile.id}`, { method: 'PATCH', body: JSON.stringify({ starred: nextStarred }) })
      setMessage(nextStarred ? `Starred "${activeFile.name}".` : `Removed "${activeFile.name}" from Starred.`)
      await loadFiles()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to update star status')
    }
  }

  async function archiveFiles(explicitIds?: string[]) {
    const selectedIds = explicitIds ?? (selectedFileIds.size > 0 ? [...selectedFileIds] : (activeFile?.id ? [activeFile.id] : []))
    if (selectedIds.length === 0) return
    setContextMenu({ x: 0, y: 0, file: null })
    try {
      await apiFetch('/files/batch/archive', { method: 'POST', body: JSON.stringify({ fileIds: selectedIds }) })
      clearSelection()
      setMessage(`Archived ${selectedIds.length} ${selectedIds.length === 1 ? 'file' : 'files'}.`)
      await loadFiles()
      window.dispatchEvent(new Event('nanodrive:storage-changed'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to archive files')
    }
  }

  async function shareFile() {
    if (!activeFile?.id) return
    setContextMenu({ x: 0, y: 0, file: null })
    try {
      const data = await apiFetch<{ url: string }>(`/files/${activeFile.id}/share`, { method: 'POST' })
      setShareUrl(data.url)
      setCopiedShareLink(false)
      setGdrivePublicUrl('')
      setMakingPublic(false)
      setShareOpen(true)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to create share link')
    }
  }

  async function copyShareLinkDirect(file = activeFile) {
    if (!file?.id) return
    setContextMenu({ x: 0, y: 0, file: null })
    try {
      const data = await apiFetch<{ url: string | null }>(`/files/${file.id}/view-url`)
      if (!data.url) {
        setMessage('No provider link available. Use Share to create a public link.')
        return
      }
      await navigator.clipboard.writeText(data.url)
      setMessage('Google Drive link copied.')
    } catch {
      setMessage('Could not copy the link.')
    }
  }

  async function inviteToFile() {
    if (!activeFile?.id) return
    setInviteTargetType('file')
    setInviteTargetId(activeFile.id)
    setInviteOpen(true)
    setContextMenu({ x: 0, y: 0, file: null })
  }

  async function inviteToFolder() {
    if (!activeFolderForMenu?.id) return
    setInviteTargetType('folder')
    setInviteTargetId(activeFolderForMenu.id)
    setInviteOpen(true)
    setFolderContextMenu({ x: 0, y: 0, folder: null })
  }

  async function copyFolderLink() {
    if (!activeFolderForMenu?.id) return
    setFolderContextMenu({ x: 0, y: 0, folder: null })
    let url = `${window.location.origin}/all-files?folderId=${activeFolderForMenu.id}`
    if (activeFolderForMenu.providerFolderId) {
      url = `https://drive.google.com/open?id=${activeFolderForMenu.providerFolderId}`
    }
    try {
      await navigator.clipboard.writeText(url)
      setMessage('Folder link copied to clipboard!')
      setTimeout(() => setMessage(''), 2500)
    } catch {
      setMessage('Failed to copy folder link.')
    }
  }

  async function sendInvite(event: FormEvent) {
    event.preventDefault()
    if (!inviteTargetId) return
    setInviting(true)
    setInviteMessage('')
    try {
      await apiFetch('/invites', { method: 'POST', body: JSON.stringify({ email: inviteEmail, role: inviteRole, targetType: inviteTargetType, targetId: inviteTargetId }) })
      setInviteEmail('')
      setInviteRole('viewer')
      setInviteMessage('Invite saved. Member will appear in Shared.')
      window.dispatchEvent(new Event('nanodrive:invites-changed'))
    } catch (error) {
      setInviteMessage(error instanceof Error ? error.message : 'Failed to send invite')
    } finally {
      setInviting(false)
    }
  }

  async function copyShareLink() {
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopiedShareLink(true)
      window.setTimeout(() => setCopiedShareLink(false), 1600)
    } catch {
      setMessage('Failed to copy link to clipboard.')
    }
  }

  async function renameFolder(event: FormEvent) {
    event.preventDefault()
    if (!activeFolderForMenu?.id) return
    try {
      await apiFetch(`/folders/${activeFolderForMenu.id}`, { method: 'PATCH', body: JSON.stringify({ name: folderRenameValue, color: folderRenameColor, iconUrl: folderRenameIconUrl }) })
      setFolderRenameOpen(false)
      await loadAll()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to rename folder')
    }
  }

  async function deleteFolder() {
    if (!activeFolderForMenu?.id) return
    try {
      await apiFetch(`/folders/${activeFolderForMenu.id}`, { method: 'DELETE' })
      setFolderDeleteOpen(false)
      clearSelection()
      await loadAll()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Failed to delete folder')
    }
  }

  function cutSelectedFolder(folder: FolderItem | null) {
    if (!folder?.id) return
    setCutFolder(folder)
    setFolderContextMenu({ x: 0, y: 0, folder: null })
    setMessage(`Folder "${folder.name}" ready to move. Open target folder and press Ctrl+V.`)
  }

  async function pasteFolder() {
    if (!cutFolder?.id) return
    await apiFetch(`/folders/${cutFolder.id}`, { method: 'PATCH', body: JSON.stringify({ parentId: activeFolderId ?? null }) })
    setMessage(`Folder "${cutFolder.name}" moved.`)
    setCutFolder(null)
    await loadFolders()
  }

  function closePreview() {
    previewRequest.current++
    setPreviewUrl('')
    setPreviewError('')
    setPreviewLoading(false)
    setPreviewOpen(false)
  }

  useEffect(() => {
    function handleUploadCompleted() {
      loadAll().catch(() => undefined)
    }
    window.addEventListener('nanodrive:upload-completed', handleUploadCompleted)
    return () => window.removeEventListener('nanodrive:upload-completed', handleUploadCompleted)
  }, [searchParamsKey])

  useEffect(() => {
    setHeaderActions(
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={() => setUploadOpen(true)}>
          <Upload className="h-3.5 w-3.5" />Upload
        </Button>
        <Button size="sm" variant="outline" onClick={() => setFolderOpen(true)}>
          <FolderPlus className="h-3.5 w-3.5" />New Folder
        </Button>
        <Button size="sm" variant="outline" disabled={syncingDrive} onClick={syncGoogleDrive}>
          <RefreshCw className={syncingDrive ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />
          {syncingDrive ? 'Syncing...' : 'Sync'}
        </Button>
      </div>
    )
    return () => setHeaderActions(null)
  }, [syncingDrive, searchParamsKey])


  const activeFolder = allFolders.find((folder) => folder.id === activeFolderId)
  const folderBreadcrumbs = (() => {
    if (!activeFolder) return []
    const foldersById = new Map(allFolders.map((folder) => [folder.id, folder]))
    const path: FolderItem[] = []
    const visited = new Set<string>()
    let current: FolderItem | undefined = activeFolder
    while (current?.id && !visited.has(current.id)) {
      path.unshift(current)
      visited.add(current.id)
      current = current.parentId ? foldersById.get(current.parentId) : undefined
    }
    return path
  })()
  const allVisibleSelected = files.length > 0 && files.every((file) => file.id && selectedFileIds.has(file.id))
  const activePreviewKind = getPreviewKind(activeFile?.mimeType)

  return (
    <>
      <div
        onContextMenu={openEmptyContextMenu}
        onDragEnter={handleWorkspaceDrag}
        onDragOver={handleWorkspaceDrag}
        onDragLeave={handleWorkspaceDrag}
        onDrop={handleWorkspaceDrag}
        className={isWorkspaceDragging ? 'relative min-h-[620px] w-full min-w-0 rounded-2xl ring-2 ring-dashed ring-blue-500 bg-blue-50/20 transition' : 'relative min-h-[620px] w-full min-w-0'}
      >
      {isWorkspaceDragging ? (
        <div className="pointer-events-none fixed inset-x-4 bottom-6 z-40 mx-auto max-w-md rounded-2xl border border-blue-500/40 bg-blue-600 px-4 py-3 text-center text-sm font-bold text-white shadow-xl">
          Drop files or folders here to upload with subfolder structure
        </div>
      ) : null}
      <PageHeader title={activeFolder ? <span className="block min-w-0 truncate"><button className="text-blue-600 hover:underline" onClick={closeFolder}>All Files</button>{folderBreadcrumbs.map((folder, index) => <span key={folder.id}><span className="text-slate-400"> / </span>{index === folderBreadcrumbs.length - 1 ? <span>{folder.name}</span> : <button className="text-blue-600 hover:underline" onClick={() => folder.id && openFolderById(folder.id)}>{folder.name}</button>}</span>)}</span> : 'All Files'} />
      {/* Action buttons row — visible on mobile/tablet, hidden on desktop (desktop uses header slot) */}
      <div className="mt-4 flex flex-wrap items-center gap-2 lg:hidden">
        <Button size="sm" onClick={() => setUploadOpen(true)}><Upload className="h-3.5 w-3.5" />Upload</Button>
        <Button size="sm" variant="outline" onClick={() => setFolderOpen(true)}><FolderPlus className="h-3.5 w-3.5" />New Folder</Button>
        <Button size="sm" variant="outline" disabled={syncingDrive} onClick={syncGoogleDrive}><RefreshCw className={syncingDrive ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />{syncingDrive ? 'Syncing...' : 'Sync'}</Button>
      </div>
      {message ? <p className="mt-3 rounded-xl bg-blue-50 p-3 text-sm text-blue-700">{message}</p> : null}
      {folders.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-3 font-bold">Folders <span className="text-sm text-slate-500">{folders.length}</span></h2>
          <FolderGrid items={folders} mobileTwoColumns sizeScale="md" onFolderMenu={openFolderMenu} onFolderOpen={openFolder} onDropItem={handleDropItem} />
        </section>
      )}
      <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3"><h2 className="font-bold">{searchQuery ? 'Search results' : 'Files'} <span className="text-sm text-slate-500">{!listing && !failed && files.length}</span></h2>{selectedFileIds.size > 0 ? <div className="flex w-full flex-col gap-3 rounded-2xl border border-indigo-500/20 bg-indigo-500/10 p-3 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:border-0 sm:bg-transparent sm:p-0"><span className="text-sm font-extrabold text-slate-700">{selectedFileIds.size} selected</span><div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap"><Button className="w-full sm:w-auto" variant="outline" onClick={downloadBatchAsZip}><Download className="h-4 w-4" />ZIP</Button><Button className="w-full sm:w-auto" variant="outline" onClick={() => { setSelectedFolderId(''); setMoveOpen(true) }}><FolderInput className="h-4 w-4" />Move</Button><Button className="w-full sm:w-auto" variant="outline" onClick={() => archiveFiles([...selectedFileIds])}><Archive className="h-4 w-4" />Archive</Button><Button className="w-full sm:w-auto" variant="danger" onClick={() => setDeleteOpen(true)}><Trash2 className="h-4 w-4" />Delete</Button><Button className="w-full sm:w-auto" variant="ghost" onClick={clearSelection}>Clear</Button></div></div> : null}</div>
        <div className="flex items-center gap-3">
          {files.length > 0 && (
            <button className={fileViewMode === 'list' ? 'text-xs font-semibold text-blue-700 sm:hidden' : 'text-xs font-semibold text-blue-700'} onClick={toggleAllVisibleFiles}>
              {allVisibleSelected ? 'Deselect all' : 'Select all'}
            </button>
          )}
          <div className="view-picker"><Button variant={fileViewMode === 'grid' ? 'soft' : 'outline'} size="icon" aria-label="Show files as grid" aria-pressed={fileViewMode === 'grid'} onClick={() => changeFileViewMode('grid')}><LayoutGrid className="h-5 w-5" /></Button><Button variant={fileViewMode === 'list' ? 'soft' : 'outline'} size="icon" aria-label="Show files as list" aria-pressed={fileViewMode === 'list'} onClick={() => changeFileViewMode('list')}><List className="h-5 w-5" /></Button></div></div>
      </div>
      {cutFolder ? <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-700"><ClipboardPaste className="mr-2 inline h-4 w-4" />Cut folder: {cutFolder.name}. Press Ctrl+V or right-click empty area to paste here.</p> : null}
      {listing ? <p role="status" className="py-8 text-slate-500">Loading files…</p> : failed ? (
        <Button className="mt-4" onClick={() => {
          setListing(true)
          setMessage('')
          loadFiles().catch(() => setMessage('Could not load files.'))
        }}>Retry</Button>
      ) : files.length === 0 ? (
        <div className="empty-files mt-3 flex flex-col items-center gap-3 rounded-2xl px-4 py-12 text-center">
          <div className="rounded-2xl bg-blue-50 p-4 text-blue-700"><Upload className="size-7" /></div>
          <h3 className="font-bold">{searchParams.size > Number(!!activeFolderId) ? 'No matching files' : 'No files here yet'}</h3>
          {searchParams.size > Number(!!activeFolderId) ? (
            <Button variant="outline" onClick={() => setSearchParams(activeFolderId ? { folderId: activeFolderId } : {})}>Clear filters</Button>
          ) : connectedAccounts.length ? (
            <>
              <p className="text-sm text-slate-500">Drop files or folders here to upload them.</p>
              <Button onClick={() => setUploadOpen(true)}>Choose files</Button>
            </>
          ) : <a className="text-blue-700 underline" href="/settings">Connect storage in Settings</a>}
        </div>
      ) : (
        <div className="mt-3">
          {fileViewMode === 'grid' ? (
            <FileGrid files={files} selectedFileIds={selectedFileIds} sizeScale="md" onToggleFile={toggleFileSelection} onFileContextMenu={openContext} onPreview={viewFile} onCopyLink={copyShareLinkDirect} />
          ) : (
            <FileTable files={files} selectedFileIds={selectedFileIds} allSelected={allVisibleSelected} onToggleFile={toggleFileSelection} onToggleAll={toggleAllVisibleFiles} onFileContextMenu={openContext} onPreview={viewFile} onCopyLink={copyShareLinkDirect} />
          )}
        </div>
      )}
      </div>
      <EmptyAreaContextMenu x={emptyContextMenu.x} y={emptyContextMenu.y} open={emptyContextMenu.open} canPasteFolder={Boolean(cutFolder)} onClose={() => setEmptyContextMenu({ x: 0, y: 0, open: false })} onUpload={() => { setUploadOpen(true); setEmptyContextMenu({ x: 0, y: 0, open: false }) }} onCreateFolder={() => { setFolderOpen(true); setEmptyContextMenu({ x: 0, y: 0, open: false }) }} onPasteFolder={() => { pasteFolder().catch((error) => setMessage(error instanceof Error ? error.message : 'Failed to paste folder')); setEmptyContextMenu({ x: 0, y: 0, open: false }) }} />
      <FileContextMenu x={contextMenu.x} y={contextMenu.y} file={contextMenu.file} onClose={() => setContextMenu({ x: 0, y: 0, file: null })} onView={() => viewFile()} onDownload={downloadFile} onRename={() => { setRenameValue(activeFile?.name ?? ''); setRenameOpen(true); setContextMenu({ x: 0, y: 0, file: null }) }} onMove={() => { setMoveOpen(true); setContextMenu({ x: 0, y: 0, file: null }) }} onToggleStar={toggleStarFile} onArchive={() => archiveFiles(activeFile?.id ? [activeFile.id] : [])} onDetails={() => { setDetailOpen(true); setContextMenu({ x: 0, y: 0, file: null }) }} onShare={shareFile} onCopyLink={() => copyShareLinkDirect()} onInvite={inviteToFile} onDelete={() => { setDeleteOpen(true); setContextMenu({ x: 0, y: 0, file: null }) }} />
      <FolderContextMenu x={folderContextMenu.x} y={folderContextMenu.y} folder={folderContextMenu.folder} onClose={() => setFolderContextMenu({ x: 0, y: 0, folder: null })} onCut={() => cutSelectedFolder(activeFolderForMenu)} onRename={() => { setFolderRenameValue(activeFolderForMenu?.name ?? ''); setFolderRenameColor(normalizeFolderColor(activeFolderForMenu?.color)); setFolderRenameIconUrl(activeFolderForMenu?.iconUrl ?? defaultFolderIconUrl); setFolderRenameOpen(true); setFolderContextMenu({ x: 0, y: 0, folder: null }) }} onInvite={inviteToFolder} onCopyLink={copyFolderLink} onDelete={() => { setFolderDeleteOpen(true); setFolderContextMenu({ x: 0, y: 0, folder: null }) }} />
      <FileDetailsDrawer open={detailOpen} file={activeFile} onClose={() => setDetailOpen(false)} />

      <DummyModal open={uploadOpen} title="Upload Files or Folder" description="Choose or drop files or a folder to stream uploads while keeping subfolder structure." onClose={cancelUploadDialog}>
        <form onSubmit={uploadFile} className="grid gap-4">
          <div
            onDragEnter={handleUploadDrag}
            onDragOver={handleUploadDrag}
            onDragLeave={handleUploadDrag}
            onDrop={handleUploadDrag}
            className={isUploadDragging ? 'grid gap-3 rounded-2xl border-2 border-dashed border-blue-500 bg-blue-50 p-4 text-center transition sm:p-6' : 'grid gap-3 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 p-4 text-center transition hover:border-blue-300 hover:bg-blue-50/50 sm:p-6'}
          >
            <Upload className={isUploadDragging ? 'mx-auto h-8 w-8 text-blue-600' : 'mx-auto h-8 w-8 text-slate-500'} />
            <span className="text-sm font-extrabold text-slate-950">Drop files or a folder here</span>
            <span className="text-xs text-slate-500">Subfolder hierarchy is created automatically during upload.</span>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => fileInputRef.current?.click()}>
                <Upload className="h-3.5 w-3.5" />Choose Files
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => folderInputRef.current?.click()}>
                <FolderPlus className="h-3.5 w-3.5" />Choose Folder
              </Button>
            </div>
            <input ref={fileInputRef} type="file" className="sr-only" multiple onChange={(event) => { selectUploadFiles(event.target.files); event.target.value = '' }} />
            <input
              ref={folderInputRef}
              type="file"
              className="sr-only"
              multiple
              {...({ webkitdirectory: '', directory: '' } as InputHTMLAttributes<HTMLInputElement>)}
              onChange={(event) => { selectUploadFiles(event.target.files); event.target.value = '' }}
            />
          </div>
          <label className="grid gap-2 text-sm font-semibold">
            Target Storage Account
            <select
              className="h-11 rounded-xl border border-slate-200 px-3 text-sm bg-white"
              value={selectedTargetAccountId}
              onChange={(event) => setSelectedTargetAccountId(event.target.value)}
            >
              <option value="">Automatic (Default)</option>
              {connectedAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.email || account.displayName || account.id} ({account.provider === 's3' ? 'S3' : 'Google Drive'})
                </option>
              ))}
            </select>
          </label>
          {activeFolder ? <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">Uploading to: <b>{activeFolder.name}</b></p> : <label className="grid gap-2 text-sm font-semibold">Virtual Folder<select className="h-11 rounded-xl border border-slate-200 px-3 text-sm bg-white" value={uploadFolderId} onChange={(event) => setUploadFolderId(event.target.value)}><option value="">No folder</option>{allFolders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}</select></label>}
          {selectedFiles.length > 0 || selectedFolderPaths.length > 0 ? (
            <div className="grid max-h-56 gap-2 overflow-y-auto rounded-xl bg-slate-50 p-3 text-sm text-slate-600">
              <div className="flex items-center justify-between gap-3">
                <span className="font-bold text-slate-950">
                  {selectedFiles.length} {selectedFiles.length === 1 ? 'file' : 'files'}
                  {selectedFolderPaths.length > 0 ? ` across ${selectedFolderPaths.length} ${selectedFolderPaths.length === 1 ? 'folder' : 'folders'}` : ''}
                </span>
                <span className="shrink-0">{formatBytes(selectedFiles.reduce((total, item) => total + item.file.size, 0))}</span>
              </div>
              {selectedFiles.map((item, index) => (
                <div key={`${item.relativePath}-${item.file.size}-${index}`} className="flex min-w-0 items-center justify-between gap-3 rounded-lg bg-white px-3 py-2">
                  <span className="min-w-0 flex-1 truncate" title={item.relativePath}>{item.relativePath}</span>
                  <span className="shrink-0 text-xs text-slate-500">{formatBytes(item.file.size)}</span>
                  <button type="button" className="shrink-0 text-slate-500 hover:text-red-600" onClick={() => removeUploadFile(index)} aria-label={`Remove ${item.relativePath}`}><X className="h-4 w-4" /></button>
                </div>
              ))}
            </div>
          ) : null}
          <div className="grid gap-3 sm:flex sm:justify-end">
            <Button type="button" variant="outline" onClick={cancelUploadDialog}>Cancel</Button>
            <Button disabled={loading || (selectedFiles.length === 0 && selectedFolderPaths.length === 0)}>
              {loading ? 'Uploading...' : `Upload${selectedFiles.length > 1 ? ` ${selectedFiles.length} files` : selectedFiles.length === 0 && selectedFolderPaths.length > 0 ? ` ${selectedFolderPaths.length} folders` : ''}`}
            </Button>
          </div>
        </form>
      </DummyModal>
       <DummyModal open={folderOpen} title="New Folder" description="Create a virtual folder for organizing files." onClose={() => setFolderOpen(false)}>
        <form onSubmit={createFolder} className="grid gap-4">
          <label className="grid gap-2 text-sm font-semibold">Folder Name<Input value={folderName} onChange={(event) => setFolderName(event.target.value)} placeholder="Project Assets" required /></label>
          <FolderAppearanceFields color={folderColor} iconUrl={folderIconUrl} onColorChange={setFolderColor} onIconChange={setFolderIconUrl} />
          <div className="grid gap-3 pt-2 sm:flex sm:justify-end"><Button type="button" variant="outline" onClick={() => setFolderOpen(false)}>Cancel</Button><Button>Create Folder</Button></div>
        </form>
      </DummyModal>
      <DummyModal open={renameOpen} title="Rename File" description={activeFile?.name ?? ''} onClose={() => setRenameOpen(false)}><form onSubmit={renameFile} className="grid gap-4"><Input value={renameValue} onChange={(event) => setRenameValue(event.target.value)} required /><div className="flex justify-end gap-3"><Button type="button" variant="outline" onClick={() => setRenameOpen(false)}>Cancel</Button><Button>Rename</Button></div></form></DummyModal>
      <DummyModal open={moveOpen} title="Move to Folder" description={selectedFileIds.size > 0 ? `Move ${selectedFileIds.size} files` : activeFile?.name ?? ''} onClose={() => setMoveOpen(false)}><form onSubmit={moveFile} className="grid gap-4"><select className="h-11 rounded-xl border border-slate-200 px-3 text-sm" value={selectedFolderId} onChange={(event) => setSelectedFolderId(event.target.value)}><option value="">No folder</option>{allFolders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}</select><div className="flex justify-end gap-3"><Button type="button" variant="outline" onClick={() => setMoveOpen(false)}>Cancel</Button><Button>Move</Button></div></form></DummyModal>
      <DummyModal open={deleteOpen} title={selectedFileIds.size > 0 ? 'Delete Files' : 'Delete File'} description={selectedFileIds.size > 0 ? `Move ${selectedFileIds.size} selected items to the recycle bin?` : `Move ${activeFile?.name ?? 'file'} to the recycle bin?`} onClose={() => setDeleteOpen(false)}><div className="flex justify-end gap-3"><Button variant="outline" onClick={() => setDeleteOpen(false)}>Cancel</Button><Button variant="danger" onClick={deleteFile}>Delete</Button></div></DummyModal>
      <DummyModal open={shareOpen} title="Share Link" description={activeFile?.name ?? ''} onClose={() => setShareOpen(false)}>
        <div className="grid gap-4">
          <div>
            <label className="text-xs font-bold text-slate-500 block mb-1">NanoDrive Public Share Link (No GDrive login required)</label>
            <Input value={shareUrl} readOnly />
          </div>
          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={() => setShareOpen(false)}>Close</Button>
            <Button onClick={copyShareLink}>{copiedShareLink ? <CheckCircle className="h-4 w-4" /> : null}{copiedShareLink ? 'Copied!' : 'Copy Link'}</Button>
          </div>
          {copiedShareLink ? <p className="rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-700">Share link copied to clipboard.</p> : null}

          {activeFile?.accountProvider === 'Google Drive' && (
            <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 grid gap-3">
              <div>
                <label className="text-xs font-bold text-slate-500 block mb-1">Google Drive Direct Link (Public Access)</label>
                <p className="text-xs text-slate-500 mb-2">Configure this file to be publicly accessible on Google Drive so external tools can edit/download it.</p>
              </div>
              {gdrivePublicUrl ? (
                <div className="grid gap-2">
                  <Input value={gdrivePublicUrl} readOnly />
                  <p className="rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-700">Google Drive public link generated and copied to clipboard!</p>
                </div>
              ) : (
                <Button
                  variant="outline"
                  disabled={makingPublic}
                  onClick={async () => {
                    if (!activeFile?.id) return
                    setMakingPublic(true)
                    try {
                      const res = await apiFetch<{ url: string }>('/files/' + activeFile.id + '/public-permission', { method: 'POST' })
                      setGdrivePublicUrl(res.url)
                      await navigator.clipboard.writeText(res.url)
                    } catch (err: any) {
                      alert('Failed to update Google Drive permission: ' + (err.message || err))
                    } finally {
                      setMakingPublic(false)
                    }
                  }}
                  className="w-full text-blue-700 bg-blue-50 border-blue-200 hover:bg-blue-100 dark:text-blue-400 dark:bg-blue-950/30 dark:border-blue-900/50"
                >
                  {makingPublic ? 'Making Public...' : 'Make Public (View Only) & Copy GDrive Link'}
                </Button>
              )}
            </div>
          )}
        </div>
      </DummyModal>
      <DummyModal open={folderRenameOpen} title="Rename Folder" description={activeFolderForMenu?.name ?? ''} onClose={() => setFolderRenameOpen(false)}><form onSubmit={renameFolder} className="grid gap-4"><Input value={folderRenameValue} onChange={(event) => setFolderRenameValue(event.target.value)} required /><FolderAppearanceFields color={folderRenameColor} iconUrl={folderRenameIconUrl} onColorChange={setFolderRenameColor} onIconChange={setFolderRenameIconUrl} /><div className="flex justify-end gap-3"><Button type="button" variant="outline" onClick={() => setFolderRenameOpen(false)}>Cancel</Button><Button>Rename</Button></div></form></DummyModal>
      <DummyModal open={folderDeleteOpen} title="Delete Folder" description={`Delete folder ${activeFolderForMenu?.name ?? ''} and its subfolders? Files inside move to Trash, where you can restore them.`} onClose={() => setFolderDeleteOpen(false)}><div className="flex justify-end gap-3"><Button variant="outline" onClick={() => setFolderDeleteOpen(false)}>Cancel</Button><Button variant="danger" onClick={deleteFolder}>Delete</Button></div></DummyModal>
      <DummyModal open={inviteOpen} title="Invite Member" description={`Share ${inviteTargetType === 'file' ? (activeFile?.name ?? 'file') : (activeFolderForMenu?.name ?? 'folder')} with a team member.`} onClose={() => setInviteOpen(false)}>
        <form onSubmit={sendInvite} className="grid gap-4">
          <label className="grid gap-2 text-sm font-semibold">Email Address<Input type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="member@example.com" required /></label>
          <label className="grid gap-2 text-sm font-semibold">Role<select className="h-11 rounded-xl border border-slate-200 px-3 text-sm" value={inviteRole} onChange={(event) => setInviteRole(event.target.value)}><option value="viewer">Can view</option><option value="editor">Can edit</option></select></label>
          {inviteMessage ? <p className="rounded-xl bg-blue-50 p-3 text-sm font-semibold text-blue-700">{inviteMessage}</p> : null}
          <div className="flex justify-end gap-3 pt-2"><Button type="button" variant="outline" onClick={() => setInviteOpen(false)}>Cancel</Button><Button disabled={inviting}>{inviting ? 'Sending...' : 'Send Invite'}</Button></div>
        </form>
      </DummyModal>
      <DummyModal open={previewOpen} title="File Preview" description={activeFile?.name ?? ''} onClose={closePreview} className="overflow-hidden sm:max-w-[95vw] xl:max-w-[1400px]">
        <div className="flex h-[72dvh] w-full items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50 sm:h-[80vh]">
          {previewLoading ? <div className="p-6 text-center text-sm font-semibold text-slate-500">Loading preview...</div> : null}
          {previewError ? <div className="p-6 text-center text-sm text-red-600">{previewError}</div> : null}
          {!previewLoading && !previewError && activePreviewKind === 'image' && previewUrl ? <img src={previewUrl} alt={activeFile?.name ?? 'File preview'} className="max-h-full max-w-full object-contain" onError={() => setPreviewError('Failed to load preview.')} /> : null}
          {!previewLoading && !previewError && activePreviewKind === 'video' && previewUrl ? <div className="shared-video-shell"><video ref={previewVideoRef} controls playsInline preload="metadata" onError={() => setPreviewError('Failed to load preview.')}><source src={previewUrl} type={activeFile?.mimeType} /></video></div> : null}
          {!previewLoading && !previewError && activePreviewKind === 'document' && previewUrl ? <iframe src={previewUrl} title={activeFile?.name ?? 'File preview'} className="h-full w-full border-0 bg-white" /> : null}
          {!previewLoading && !previewError && activePreviewKind === 'office' && previewUrl ? <iframe src={officeViewerUrl(previewUrl)} title={activeFile?.name ?? 'File preview'} className="h-full w-full border-0 bg-white" /> : null}
          {!previewLoading && !previewError && !activePreviewKind ? <div className="p-6 text-center text-sm text-slate-500">Preview not available for this file type. Use Download instead.</div> : null}
        </div>
      </DummyModal>
    </>
  )
}
