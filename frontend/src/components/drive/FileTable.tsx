import { FolderInput, FolderOpen, Link2, MoreHorizontal, Star } from 'lucide-react'
import type { MouseEvent } from 'react'
import { FileIcon } from '@/components/drive/FileIcon'
import type { FileItem } from '@/data/drive-data'
import { cn } from '@/lib/utils'

export type FileViewProps = {
  files: FileItem[]
  selectedFileIds?: Set<string>
  onFileContextMenu?: (event: MouseEvent<HTMLElement>, file: FileItem) => void
  onToggleFile?: (file: FileItem) => void
  onPreview?: (file: FileItem) => void
  onCopyLink?: (file: FileItem) => void
}

const columnTitles = {
  default: 'Type',
  shared: 'Owner',
  recent: 'Last opened',
  starred: 'Starred on',
  archived: 'Archived on',
}

type TableProps = FileViewProps & {
  mode?: keyof typeof columnTitles
  allSelected?: boolean
  onToggleAll?: () => void
}

const actionClass = 'flex size-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-indigo-500/10 hover:text-indigo-600 dark:hover:text-indigo-300'

export function FileActions({ file, onFileContextMenu, onCopyLink }: Pick<FileViewProps, 'onFileContextMenu' | 'onCopyLink'> & { file: FileItem }) {
  return (
    <div className="flex items-center justify-end">
      <div className="hidden opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 xl:flex">
        {onCopyLink && (
          <button
            type="button" title="Copy Link" aria-label={`Copy link for ${file.name}`}
            className={actionClass}
            onClick={(event) => { event.stopPropagation(); onCopyLink(file) }}
          >
            <Link2 className="size-4" />
          </button>
        )}
        <button
          type="button" title="Move File" aria-label={`Move ${file.name}`}
          className={actionClass}
          onClick={(event) => {
            event.stopPropagation()
            window.dispatchEvent(new CustomEvent('nanodrive:open-move-modal', { detail: file }))
          }}
        >
          <FolderInput className="size-4" />
        </button>
      </div>
      {onFileContextMenu && (
        <button
          type="button" aria-haspopup="menu" aria-label={`Open ${file.name} menu`}
          className={actionClass}
          onClick={(event) => { event.stopPropagation(); onFileContextMenu(event, file) }}
        >
          <MoreHorizontal className="size-5" />
        </button>
      )}
    </div>
  )
}

export function FileTable({ files, mode = 'default', selectedFileIds, allSelected = false, onFileContextMenu, onToggleFile, onToggleAll, onPreview, onCopyLink }: TableProps) {
  const partial = !allSelected && files.some(file => file.id && selectedFileIds?.has(file.id))

  return (
    <div className="workspace-table mt-3 overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card-bg)]">
      <table aria-label="Files" className="w-full table-fixed border-collapse text-left text-sm">
        <thead className="hidden bg-slate-50 text-xs sm:table-header-group">
          <tr className="[&>th]:py-3 [&>th]:font-semibold [&>th]:text-slate-500">
            {onToggleFile && (
              <th scope="col" className="w-11 text-center">
                {onToggleAll && (
                  <input
                    type="checkbox" aria-label="Select all files"
                    className="size-4 cursor-pointer align-middle accent-indigo-600"
                    ref={node => { if (node) node.indeterminate = partial }}
                    checked={allSelected}
                    onChange={onToggleAll}
                  />
                )}
              </th>
            )}
            <th scope="col" className={onToggleFile ? '' : 'pl-3'}>Name</th>
            <th scope="col" className="hidden w-[15%] md:table-cell">{columnTitles[mode]}</th>
            <th scope="col" className="w-[21%]">{mode === 'archived' ? 'Original location' : 'Added'}</th>
            <th scope="col" className="w-24">Size</th>
            <th scope="col" className="hidden w-[17%] xl:table-cell">{mode === 'default' ? 'Storage' : 'Access'}</th>
            <th scope="col" className="w-12 xl:w-[120px]"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {files.map(file => {
            const selected = file.id && selectedFileIds?.has(file.id)
            const detail = {
              default: file.mimeType || file.kind,
              shared: file.owner,
              recent: file.openedDate,
              starred: file.starredDate,
              archived: file.archivedDate,
            }[mode]
            const date = mode === 'archived' ? file.location : file.date
            return (
              <tr
                key={file.id ?? file.name}
                draggable={!!file.id}
                onDragStart={(event) => {
                  event.dataTransfer.setData('application/x-nanodrive-file-id', file.id ?? '')
                  event.dataTransfer.effectAllowed = 'move'
                }}
                onContextMenu={(event) => onFileContextMenu?.(event, file)}
                onClick={() => onToggleFile?.(file)}
                className={cn(
                  'group border-t border-[var(--card-border)] transition-colors max-sm:first:border-t-0',
                  selected ? 'bg-indigo-500/10' : 'hover:bg-indigo-500/5',
                )}
              >
                {onToggleFile && (
                  <td className="w-10 text-center sm:w-11">
                    <input
                      type="checkbox"
                      aria-label={`Select ${file.name}`}
                      className="size-4 cursor-pointer align-middle accent-indigo-600"
                      checked={!!selected}
                      onChange={() => onToggleFile(file)}
                      onClick={(event) => event.stopPropagation()}
                    />
                  </td>
                )}
                <td className={cn('py-3 pr-2', !onToggleFile && 'pl-3')}>
                  <div className="flex min-w-0 items-center gap-2.5">
                    <FileIcon kind={file.kind} name={file.name} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold">
                        {onPreview ? (
                          <button
                            type="button"
                            title={file.name}
                            className="truncate text-left hover:underline"
                            onClick={(event) => { event.stopPropagation(); onPreview(file) }}
                          >
                            {file.name}
                          </button>
                        ) : <span className="truncate" title={file.name}>{file.name}</span>}
                        {(mode === 'starred' || file.starredAt) && <Star aria-label="Starred" className="size-3.5 shrink-0 fill-amber-400 text-amber-400" />}
                      </div>
                      <p className="mt-0.5 flex gap-1.5 text-xs text-slate-500 sm:hidden">
                        <span className="shrink-0 text-slate-500">{file.size}</span>·
                        <span className="truncate text-slate-500">{detail || date}</span>
                      </p>
                    </div>
                  </div>
                </td>
                <td title={detail || undefined} className="hidden pr-2 text-xs text-slate-500 md:table-cell">
                  <div className="flex items-center gap-1.5">
                    {mode === 'default' && detail && <FolderOpen className="size-4 shrink-0 text-slate-400" />}
                    <span className="truncate text-slate-500">{detail || '—'}</span>
                  </div>
                </td>
                <td title={date} className="hidden truncate pr-3 text-xs text-slate-500 sm:table-cell">{date || '—'}</td>
                <td className="hidden text-xs text-slate-500 sm:table-cell">{file.size}</td>
                <td title={file.access} className="hidden truncate text-xs text-slate-500 xl:table-cell">{file.access}</td>
                <td className="w-11 pr-2 sm:w-12 xl:w-[120px]">
                  <FileActions file={file} onFileContextMenu={onFileContextMenu} onCopyLink={onCopyLink} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
