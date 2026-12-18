import { FileArchive, FileAudio, FileCode, FileImage, FilePlay, FileSpreadsheet, FileText, Presentation } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { FileItem } from '@/data/drive-data'

const fileTypes = {
  image: { icon: FileImage, color: 'bg-teal-500/12 text-teal-700 dark:text-teal-300' },
  video: { icon: FilePlay, color: 'bg-violet-500/12 text-violet-600 dark:text-violet-300' },
  pdf: { icon: FileText, color: 'bg-rose-500/12 text-rose-600 dark:text-rose-300' },
  doc: { icon: FileText, color: 'bg-blue-500/12 text-blue-600 dark:text-blue-300' },
  audio: { icon: FileAudio, color: 'bg-pink-500/12 text-pink-600 dark:text-pink-300' },
  archive: { icon: FileArchive, color: 'bg-amber-500/15 text-amber-800 dark:text-amber-300' },
  code: { icon: FileCode, color: 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-300' },
  sheet: { icon: FileSpreadsheet, color: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' },
  slides: { icon: Presentation, color: 'bg-orange-500/12 text-orange-700 dark:text-orange-300' },
}

function fileType(kind: FileItem['kind'], name: string) {
  if (kind !== 'doc') return kind
  if (/\.(mp3|wav|flac|ogg|m4a|aac)$/i.test(name)) return 'audio'
  if (/\.(zip|tar|gz|bz2|7z|rar)$/i.test(name)) return 'archive'
  if (/\.(js|jsx|ts|tsx|json|html|css|py|java|cpp|sql|xml)$/i.test(name)) return 'code'
  if (/\.(csv|xls|xlsx|ods)$/i.test(name)) return 'sheet'
  if (/\.(ppt|pptx|odp)$/i.test(name)) return 'slides'
  return kind
}

export function FileIcon({ kind, name = '', className }: { kind: FileItem['kind']; name?: string; className?: string }) {
  const { icon: Icon, color } = fileTypes[fileType(kind, name)]
  return <Icon aria-hidden="true" strokeWidth={1.8} className={cn('size-9 shrink-0 rounded-xl p-2', color, className)} />
}
