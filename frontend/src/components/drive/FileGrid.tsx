import { Star } from 'lucide-react'
import { FileIcon } from '@/components/drive/FileIcon'
import { FileActions, type FileViewProps } from '@/components/drive/FileTable'
import { cn } from '@/lib/utils'

export type FileSizeScale = 'xs' | 'sm' | 'md' | 'lg'

const dateFormatter = new Intl.DateTimeFormat('en', { dateStyle: 'medium' })

const scaleConfig = {
  xs: 'grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-6',
  sm: 'grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5',
  md: 'grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5',
  lg: 'grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3',
}

export function FileGrid({ files, selectedFileIds, sizeScale = 'md', onFileContextMenu, onToggleFile, onPreview, onCopyLink }: FileViewProps & { sizeScale?: FileSizeScale }) {
  return (
    <div className={cn('mt-3 grid', scaleConfig[sizeScale])}>
      {files.map(file => {
        const createdAt = file.createdAt && Date.parse(file.createdAt)
        const date = typeof createdAt === 'number' && Number.isFinite(createdAt) ? dateFormatter.format(createdAt) : file.date
        const selected = file.id && selectedFileIds?.has(file.id)
        return (
          <article
            key={file.id ?? file.name}
            draggable={!!file.id}
            onDragStart={(event) => {
              event.dataTransfer.setData('application/x-nanodrive-file-id', file.id ?? '')
              event.dataTransfer.effectAllowed = 'move'
            }}
            onClick={() => onToggleFile?.(file)}
            onContextMenu={(event) => onFileContextMenu?.(event, file)}
            className={cn(
              'group min-w-0 overflow-hidden rounded-2xl border bg-[var(--card-bg)] p-3 transition-colors sm:p-4',
              selected ? 'border-indigo-500 ring-1 ring-indigo-500' : 'border-[var(--card-border)] hover:border-indigo-400',
            )}
          >
            <div className="-mr-1.5 -mt-1.5 flex items-center justify-between">
              {onToggleFile && (
                <input
                  type="checkbox" aria-label={`Select ${file.name}`}
                  className="size-4 shrink-0 cursor-pointer accent-indigo-600"
                  checked={!!selected}
                  onChange={() => onToggleFile(file)}
                  onClick={event => event.stopPropagation()}
                />
              )}
              <FileActions file={file} onFileContextMenu={onFileContextMenu} onCopyLink={onCopyLink} />
            </div>
            <button
              type="button"
              title={file.name}
              className="flex w-full flex-col items-center gap-3 pb-2 hover:underline"
              onClick={(event) => { if (onPreview) { event.stopPropagation(); onPreview(file) } }}
            >
              <FileIcon kind={file.kind} name={file.name} className="size-14 rounded-2xl p-3 sm:size-16 sm:p-3.5" />
              <span className="flex max-w-full items-center gap-1 text-sm font-semibold">
                <span className="truncate">{file.name}</span>
                {file.starredAt && <Star aria-label="Starred" className="size-3.5 shrink-0 fill-amber-400 text-amber-400" />}
              </span>
            </button>
            <p className="text-center text-xs text-slate-500" title={file.date}>{file.size} · <span className="whitespace-nowrap">{date}</span></p>
            <p className="mt-1 truncate text-center text-xs text-slate-500" title={file.access}>{file.access}</p>
          </article>
        )
      })}
    </div>
  )
}
