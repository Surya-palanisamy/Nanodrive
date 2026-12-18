import { useState } from 'react'
import {
  Folder, FolderOpen, Folders, Files, FileText, FileImage, FileVideo, FileMusic, FileCode,
  FileArchive, Briefcase, Archive, Cloud, CloudUpload, CloudDownload, HardDrive, Database,
  Server, Image, Images, Video, Film, Music, Headphones, Code, Terminal, Package, Box,
  BookOpen, Notebook, GraduationCap, Receipt, Wallet, ChartColumn, Calendar, Clock, Users,
  UserCheck, Share2, Lock, Shield, Star, Heart, Rocket, Sparkles,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { FolderItem } from '@/data/drive-data'

const legacyColorMap: Record<string, string> = {
  'text-blue-500': '#3b82f6',
  'text-lime-500': '#84cc16',
  'text-cyan-400': '#22d3ee',
  'text-yellow-400': '#facc15',
  'text-orange-500': '#f97316',
}

export const defaultFolderColor = '#3b82f6'
export const defaultFolderIconUrl = 'https://api.iconify.design/lucide:folder.svg'

// Keep the stored URL format compatible while rendering the built-in icons offline.
export const folderIconOptions = [
  { label: 'Folder', url: defaultFolderIconUrl, icon: Folder },
  { label: 'Folder Open', url: 'https://api.iconify.design/lucide:folder-open.svg', icon: FolderOpen },
  { label: 'Folders', url: 'https://api.iconify.design/lucide:folders.svg', icon: Folders },
  { label: 'Files', url: 'https://api.iconify.design/lucide:files.svg', icon: Files },
  { label: 'File Text', url: 'https://api.iconify.design/lucide:file-text.svg', icon: FileText },
  { label: 'File Image', url: 'https://api.iconify.design/lucide:file-image.svg', icon: FileImage },
  { label: 'File Video', url: 'https://api.iconify.design/lucide:file-video.svg', icon: FileVideo },
  { label: 'File Music', url: 'https://api.iconify.design/lucide:file-music.svg', icon: FileMusic },
  { label: 'File Code', url: 'https://api.iconify.design/lucide:file-code.svg', icon: FileCode },
  { label: 'File Archive', url: 'https://api.iconify.design/lucide:file-archive.svg', icon: FileArchive },
  { label: 'Briefcase', url: 'https://api.iconify.design/lucide:briefcase.svg', icon: Briefcase },
  { label: 'Archive', url: 'https://api.iconify.design/lucide:archive.svg', icon: Archive },
  { label: 'Cloud', url: 'https://api.iconify.design/lucide:cloud.svg', icon: Cloud },
  { label: 'Cloud Upload', url: 'https://api.iconify.design/lucide:cloud-upload.svg', icon: CloudUpload },
  { label: 'Cloud Download', url: 'https://api.iconify.design/lucide:cloud-download.svg', icon: CloudDownload },
  { label: 'Hard Drive', url: 'https://api.iconify.design/lucide:hard-drive.svg', icon: HardDrive },
  { label: 'Database', url: 'https://api.iconify.design/lucide:database.svg', icon: Database },
  { label: 'Server', url: 'https://api.iconify.design/lucide:server.svg', icon: Server },
  { label: 'Image', url: 'https://api.iconify.design/lucide:image.svg', icon: Image },
  { label: 'Images', url: 'https://api.iconify.design/lucide:images.svg', icon: Images },
  { label: 'Video', url: 'https://api.iconify.design/lucide:video.svg', icon: Video },
  { label: 'Film', url: 'https://api.iconify.design/lucide:film.svg', icon: Film },
  { label: 'Music', url: 'https://api.iconify.design/lucide:music.svg', icon: Music },
  { label: 'Headphones', url: 'https://api.iconify.design/lucide:headphones.svg', icon: Headphones },
  { label: 'Code', url: 'https://api.iconify.design/lucide:code.svg', icon: Code },
  { label: 'Terminal', url: 'https://api.iconify.design/lucide:terminal.svg', icon: Terminal },
  { label: 'Package', url: 'https://api.iconify.design/lucide:package.svg', icon: Package },
  { label: 'Box', url: 'https://api.iconify.design/lucide:box.svg', icon: Box },
  { label: 'Book Open', url: 'https://api.iconify.design/lucide:book-open.svg', icon: BookOpen },
  { label: 'Notebook', url: 'https://api.iconify.design/lucide:notebook.svg', icon: Notebook },
  { label: 'Graduation Cap', url: 'https://api.iconify.design/lucide:graduation-cap.svg', icon: GraduationCap },
  { label: 'Receipt', url: 'https://api.iconify.design/lucide:receipt.svg', icon: Receipt },
  { label: 'Wallet', url: 'https://api.iconify.design/lucide:wallet.svg', icon: Wallet },
  { label: 'Chart', url: 'https://api.iconify.design/lucide:chart-column.svg', icon: ChartColumn },
  { label: 'Calendar', url: 'https://api.iconify.design/lucide:calendar.svg', icon: Calendar },
  { label: 'Clock', url: 'https://api.iconify.design/lucide:clock.svg', icon: Clock },
  { label: 'Users', url: 'https://api.iconify.design/lucide:users.svg', icon: Users },
  { label: 'User Check', url: 'https://api.iconify.design/lucide:user-check.svg', icon: UserCheck },
  { label: 'Share', url: 'https://api.iconify.design/lucide:share-2.svg', icon: Share2 },
  { label: 'Lock', url: 'https://api.iconify.design/lucide:lock.svg', icon: Lock },
  { label: 'Shield', url: 'https://api.iconify.design/lucide:shield.svg', icon: Shield },
  { label: 'Star', url: 'https://api.iconify.design/lucide:star.svg', icon: Star },
  { label: 'Heart', url: 'https://api.iconify.design/lucide:heart.svg', icon: Heart },
  { label: 'Rocket', url: 'https://api.iconify.design/lucide:rocket.svg', icon: Rocket },
  { label: 'Sparkles', url: 'https://api.iconify.design/lucide:sparkles.svg', icon: Sparkles },
]

const builtInIcons = new Map(folderIconOptions.map(option => [option.url, option.icon]))

export const folderColorOptions = ['#3b82f6', '#84cc16', '#22d3ee', '#facc15', '#f97316', '#ef4444', '#a855f7', '#14b8a6']

export function normalizeFolderColor(color?: string | null) {
  if (color?.startsWith('#')) return color
  return legacyColorMap[color ?? ''] ?? defaultFolderColor
}

export function iconUrlWithColor(iconUrl: string, color: string) {
  const separator = iconUrl.includes('?') ? '&' : '?'
  return `${iconUrl}${separator}color=${encodeURIComponent(color)}`
}

export function FolderVisual({ folder, className, iconClassName }: { folder: Pick<FolderItem, 'color' | 'iconUrl'>; className?: string; iconClassName?: string }) {
  const color = normalizeFolderColor(folder.color)
  const [failedUrl, setFailedUrl] = useState('')
  const iconUrl = folder.iconUrl || defaultFolderIconUrl
  const Icon = builtInIcons.get(iconUrl)
  const iconClass = cn('size-full', iconClassName)
  return (
    <span aria-hidden="true" className={cn('inline-flex shrink-0 items-center justify-center', className)} style={{ color }}>
      {Icon && Icon !== Folder ? (
        <Icon className={iconClass} />
      ) : !Icon && failedUrl !== iconUrl ? (
        <img loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedUrl(iconUrl)} src={iconUrlWithColor(iconUrl, color)} alt="" className={cn(iconClass, 'object-contain')} />
      ) : (
        <svg viewBox="0 0 40 34" fill="currentColor" className={iconClass}>
          <path d="M1 6a4 4 0 0 1 4-4h9c2 0 3 1 4 2l3 3h14a4 4 0 0 1 4 4v17a4 4 0 0 1-4 4H5a4 4 0 0 1-4-4Z" />
          <path fill="#0f172a" opacity=".18" d="M1 10h38v16H1z" />
          <rect x="5" y="10" width="30" height="11" rx="2" fill="white" opacity=".9" />
          <rect x="1" y="13" width="38" height="19" rx="4" />
          <path fill="white" opacity=".12" d="M5 13h30a4 4 0 0 1 4 4v3L1 27V17a4 4 0 0 1 4-4Z" />
        </svg>
      )}
    </span>
  )
}
