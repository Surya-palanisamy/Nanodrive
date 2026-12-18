import { MoreHorizontal } from 'lucide-react'
import type { MouseEvent } from 'react'
import { cn } from '@/lib/utils'
import type { FolderItem } from '@/data/drive-data'
import { FolderVisual } from '@/components/drive/FolderVisual'

export type FolderSizeScale = 'xs' | 'sm' | 'md' | 'lg'

const scaleConfig = {
  xs: 'grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-6',
  sm: 'grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5',
  md: 'grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4',
  lg: 'grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3',
}

const fileDragType = 'application/x-nanodrive-file-id'

export function FolderGrid({
  items,
  mobileTwoColumns = false,
  sizeScale = 'md',
  onFolderMenu,
  onFolderOpen,
  onDropItem,
}: {
  items: FolderItem[]
  mobileTwoColumns?: boolean
  sizeScale?: FolderSizeScale
  onFolderMenu?: (event: MouseEvent<HTMLElement>, folder: FolderItem) => void
  onFolderOpen?: (folder: FolderItem) => void
  onDropItem?: (fileId: string, folderId: string) => void
}) {
  return (
    <div className={cn('mt-3 grid', scaleConfig[sizeScale], mobileTwoColumns && 'grid-cols-2')}>
      {items.map(folder => (
        <div
          key={folder.id || folder.name}
          onContextMenu={(event) => onFolderMenu?.(event, folder)}
          onDragOver={(event) => {
            if (!onDropItem || !folder.id || !event.dataTransfer.types.includes(fileDragType)) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            event.currentTarget.classList.add('ring-2', 'ring-indigo-500')
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) {
              event.currentTarget.classList.remove('ring-2', 'ring-indigo-500')
            }
          }}
          onDrop={(event) => {
            event.currentTarget.classList.remove('ring-2', 'ring-indigo-500')
            const fileId = event.dataTransfer.getData(fileDragType)
            if (fileId && folder.id && onDropItem) {
              event.preventDefault()
              onDropItem(fileId, folder.id)
            }
          }}
          className="folder-tile group relative min-w-0 rounded-2xl border border-[var(--card-border)] bg-[var(--card-bg)] transition-colors hover:border-indigo-400"
        >
          <button
            type="button"
            className="flex min-h-20 w-full items-center gap-3 rounded-xl p-3 pr-10 text-left sm:p-4 sm:pr-12"
            onClick={() => onFolderOpen?.(folder)}
            title={folder.name}
            aria-label={folder.name}
          >
            <FolderVisual folder={folder} className="size-10 shrink-0 transition-transform motion-safe:group-hover:scale-105" />
            <span className="block w-full min-w-0">
              <span className="block truncate text-sm font-semibold">{folder.name}</span>
              <span className="mt-0.5 block truncate text-xs text-slate-500" title={folder.updated}>{folder.updated}</span>
            </span>
          </button>
          {onFolderMenu && (
            <button
              type="button"
              className="absolute right-1.5 top-1.5 flex size-10 items-center justify-center rounded-xl text-slate-500 hover:bg-indigo-500/10 sm:right-2 sm:top-2"
              onClick={(event) => onFolderMenu(event, folder)}
              aria-label={`Open ${folder.name} menu`}
              aria-haspopup="menu"
            >
              <MoreHorizontal className="size-5" />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
