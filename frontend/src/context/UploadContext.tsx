import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { API_URL, apiFetch, fetchWithAuth, refreshAccessToken } from '@/lib/api'
import { getRefreshToken, getAccessToken } from '@/lib/auth'
import { collectFolderPaths, type UploadCandidate } from '@/lib/folder-upload'

export type UploadProgressStatus = 'uploading' | 'done' | 'error' | 'partial'
export type UploadProgressFile = { name: string; size: number; percent: number; status: UploadProgressStatus; error?: string; retryable?: boolean }
export type UploadProgressState = { open: boolean; fileName: string; percent: number; status: UploadProgressStatus; files: UploadProgressFile[] }

type ResumableSession = { sessionId: string; file: File; folderId?: string | null; targetAccountId?: string | null }
type UploadTask = {
  progress: UploadProgressFile
  controller: AbortController
  batch: AbortController
  session?: ResumableSession
}
type BackendFolderSummary = { id: string; name: string; parentId?: string | null }

type UploadContextType = {
  uploadProgress: UploadProgressState
  setUploadProgress: React.Dispatch<React.SetStateAction<UploadProgressState>>
  uploadFiles: (files: Array<File | UploadCandidate>, folderId: string | null, targetAccountId?: string | null, explicitFolderPaths?: string[]) => Promise<void>
  retryFailedUpload: (fileName: string) => Promise<void>
  cancelUpload: (fileName?: string) => void
}

const UploadContext = createContext<UploadContextType | undefined>(undefined)

function summarize(files: UploadProgressFile[]): UploadProgressState {
  const uploading = files.some(file => file.status === 'uploading')
  const failed = files.filter(file => file.status === 'error').length
  const bytes = files.reduce((sum, file) => sum + file.size, 0)
  const transferred = files.reduce((sum, file) => sum + file.size * file.percent, 0)
  const status = uploading ? 'uploading' : !failed ? 'done' : failed === files.length ? 'error' : 'partial'
  return {
    open: files.length > 0,
    files,
    fileName: files.length === 1 ? files[0].name : `${files.length} files`,
    status,
    percent: status === 'done' && files.length ? 100 : bytes ? Math.min(99, Math.round(transferred / bytes)) : 0,
  }
}

function uploadMultipartWithProgress(
  file: File,
  folderId: string | null,
  targetAccountId: string | null | undefined,
  onProgress: (percent: number) => void,
  signal?: AbortSignal,
  retried = false,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Upload cancelled', 'AbortError'))
      return
    }

    const formData = new FormData()
    formData.append('sizeBytes', String(file.size))
    formData.append('fileName', file.name)
    formData.append('mimeType', file.type || 'application/octet-stream')
    if (folderId) formData.append('folderId', folderId)
    if (targetAccountId) formData.append('targetAccountId', targetAccountId)
    formData.append('file-0', file)

    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${API_URL}/uploads`)
    const token = getAccessToken()
    const refreshToken = getRefreshToken()
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)

    const onAbort = () => xhr.abort()
    signal?.addEventListener('abort', onAbort, { once: true })

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)))
      }
    }

    xhr.onabort = () => {
      signal?.removeEventListener('abort', onAbort)
      reject(new DOMException('Upload cancelled', 'AbortError'))
    }

    xhr.onload = async () => {
      signal?.removeEventListener('abort', onAbort)
      if (xhr.status === 401 && !retried) {
        try {
          if (await refreshAccessToken(token, refreshToken) && getRefreshToken() === refreshToken) {
            uploadMultipartWithProgress(file, folderId, targetAccountId, onProgress, signal, true).then(resolve, reject)
            return
          }
        } catch (error) {
          reject(error)
          return
        }
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100)
        resolve()
        return
      }
      let message = 'Upload failed'
      try {
        const parsed = JSON.parse(xhr.responseText) as { message?: string }
        if (parsed.message) message = parsed.message
      } catch {
        // ignore non-JSON body
      }
      reject(new Error(message))
    }

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort)
      reject(new Error('Network error during upload'))
    }
    xhr.send(formData)
  })
}

async function resolveSubfolderMap(
  baseFolderId: string | null,
  folderPaths: string[],
  signal: AbortSignal,
): Promise<Map<string, string>> {
  const pathToFolderId = new Map<string, string>()
  if (folderPaths.length === 0) return pathToFolderId

  const existing = await apiFetch<{ folders: BackendFolderSummary[] }>('/folders?all=1', { signal })
  const lookup = new Map<string, string>()
  for (const folder of existing.folders) {
    lookup.set(`${folder.parentId ?? ''}::${folder.name}`, folder.id)
  }

  for (const fullPath of folderPaths) {
    signal.throwIfAborted()
    const parts = fullPath.split('/').filter(Boolean)
    const name = parts[parts.length - 1]
    const parentPath = parts.slice(0, -1).join('/')
    const parentId = parentPath ? (pathToFolderId.get(parentPath) ?? baseFolderId) : baseFolderId
    const key = `${parentId ?? ''}::${name}`
    let folderId = lookup.get(key)
    if (!folderId) {
      const created = await apiFetch<{ folder: BackendFolderSummary }>('/folders', {
        method: 'POST',
        signal,
        body: JSON.stringify({ name, parentId: parentId ?? null }),
      })
      folderId = created.folder.id
      lookup.set(key, folderId)
    }
    pathToFolderId.set(fullPath, folderId)
  }

  return pathToFolderId
}

async function uploadSingleFileResumable(
  session: ResumableSession,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
) {
  const { file, folderId, targetAccountId } = session
  if (file.size <= 0) throw new Error('Empty files are not supported.')

  let startOffset = 0
  if (session.sessionId) {
    const data = await apiFetch<{ status: string; offset: string }>(`/uploads/resumable/status/${session.sessionId}`, { signal })
    if (data.status === 'completed') return
    if (data.status === 'failed') {
      session.sessionId = ''
    } else {
      startOffset = Number(data.offset)
      if (data.status !== 'uploading' || !Number.isSafeInteger(startOffset) || startOffset < 0 || startOffset >= file.size) {
        throw new Error('Could not confirm the upload position. Retry to check again.')
      }
    }
  }

  if (!session.sessionId) {
    const init = await apiFetch<{ sessionId?: string; provider: string; targetAccountId?: string }>('/uploads/resumable/init', {
      method: 'POST',
      signal,
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: String(file.size),
        folderId: folderId || undefined,
        targetAccountId: targetAccountId || undefined,
      }),
    })
    if (init.provider === 's3') {
      return uploadMultipartWithProgress(file, folderId ?? null, init.targetAccountId ?? targetAccountId, onProgress, signal)
    }
    if (!init.sessionId) throw new Error('Missing upload session ID.')
    session.sessionId = init.sessionId
  }

  const chunkSize = 5 * 1024 * 1024 // Google requires multiples of 256 KiB.
  while (startOffset < file.size) {
    signal.throwIfAborted()
    const endOffset = Math.min(startOffset + chunkSize, file.size)
    const response = await fetchWithAuth(`/uploads/resumable/chunk/${session.sessionId}`, {
      method: 'PUT',
      signal,
      headers: {
        'Content-Range': `bytes ${startOffset}-${endOffset - 1}/${file.size}`,
        'Content-Type': 'application/octet-stream',
      },
      body: file.slice(startOffset, endOffset),
    })
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { message?: string } | null
      throw new Error(error?.message || 'Chunk upload failed.')
    }
    const data = await response.json() as { status: string; offset?: string }
    if (data.status === 'completed') return

    const nextOffset = Number(data.offset)
    if (data.status !== 'uploading' || !Number.isSafeInteger(nextOffset) || nextOffset <= startOffset || nextOffset > endOffset || nextOffset === file.size) {
      throw new Error('Storage did not confirm this chunk. Retry to check the upload position.')
    }
    startOffset = nextOffset
    onProgress(Math.min(99, Math.round((startOffset / file.size) * 100)))
  }
}

function notifyUploaded() {
  window.dispatchEvent(new Event('nanodrive:storage-changed'))
  window.dispatchEvent(new Event('nanodrive:upload-completed'))
}

export function UploadProvider({ children }: { children: ReactNode }) {
  const [uploadProgress, setUploadProgress] = useState(() => summarize([]))
  // Only failed transfers retain a File for retry. Completed rows hold display metadata.
  const tasks = useRef(new Map<string, UploadTask>())

  function publish() {
    setUploadProgress(summarize(Array.from(tasks.current.values(), task => task.progress)))
  }

  function fail(task: UploadTask, error: unknown) {
    if (task.controller.signal.aborted) return
    const retryable = Boolean(task.session && task.session.file.size > 0)
    if (!retryable) task.session = undefined
    task.progress = {
      ...task.progress,
      status: 'error',
      error: error instanceof Error ? error.message : 'Upload failed.',
      retryable,
    }
  }

  async function runTask(task: UploadTask) {
    const { signal } = task.controller
    if (signal.aborted || !task.session) return false
    try {
      await uploadSingleFileResumable(task.session, percent => {
        if (signal.aborted || percent === task.progress.percent || percent === 100) return
        task.progress = { ...task.progress, percent }
        publish()
      }, signal)
      if (signal.aborted) return false
      task.progress = { ...task.progress, percent: 100, status: 'done' }
      task.session = undefined
      return true
    } catch (error) {
      fail(task, error)
      return false
    } finally {
      if (!signal.aborted) publish()
    }
  }

  async function uploadFiles(
    itemsToUpload: Array<File | UploadCandidate>,
    targetFolderId: string | null,
    targetAccountId?: string | null,
    explicitFolderPaths: string[] = [],
  ) {
    const candidates = itemsToUpload.map(item => item instanceof File
      ? { file: item, relativePath: item.webkitRelativePath || item.name }
      : item)
    const folderPaths = collectFolderPaths(candidates, explicitFolderPaths)
    if (!candidates.length && !folderPaths.length) return

    const batch = new AbortController()
    if (![...tasks.current.values()].some(task => task.progress.status !== 'done')) tasks.current.clear()

    function enqueue(path: string, size: number) {
      // The UI uses this label for cancel/retry. Never change the name sent to storage.
      let name = path
      for (let suffix = 2; tasks.current.has(name); suffix++) name = `${path} (${suffix})`
      const task: UploadTask = {
        batch,
        controller: new AbortController(),
        progress: { name, size, percent: 0, status: 'uploading' },
      }
      tasks.current.set(name, task)
      return task
    }

    const queued = candidates.map(({ file, relativePath }) => enqueue(relativePath, file.size))
    if (!queued.length) queued.push(enqueue(folderPaths[0], 0))
    publish()

    let folders: Map<string, string>
    try {
      folders = await resolveSubfolderMap(targetFolderId, folderPaths, batch.signal)
    } catch (error) {
      if (batch.signal.aborted) return
      for (const task of queued) fail(task, error)
      publish()
      return
    }
    if (batch.signal.aborted) return
    if (!candidates.length) {
      queued[0].progress = { ...queued[0].progress, status: 'done', percent: 100 }
      publish()
    }

    let uploaded = false
    for (const [index, task] of queued.entries()) {
      if (batch.signal.aborted) break
      if (task.controller.signal.aborted || !candidates[index]) continue
      const { file, relativePath } = candidates[index]
      const parentPath = relativePath.replace(/\\/g, '/').split('/').slice(0, -1).join('/')
      const folderId = folders.get(parentPath) ?? targetFolderId
      task.session = { file, folderId, targetAccountId, sessionId: '' }
      if (await runTask(task)) uploaded = true
    }
    if (uploaded || folderPaths.length) notifyUploaded()
  }

  async function retryFailedUpload(fileName: string) {
    const task = tasks.current.get(fileName)
    if (!task?.session || task.progress.status !== 'error') return
    task.progress = { ...task.progress, status: 'uploading', percent: 0, error: undefined }
    publish()
    if (await runTask(task)) notifyUploaded()
  }

  function cancelUpload(fileName?: string) {
    if (fileName === undefined) {
      for (const task of tasks.current.values()) {
        task.batch.abort()
        task.controller.abort()
      }
      tasks.current.clear()
    } else {
      const task = tasks.current.get(fileName)
      if (!task) return
      tasks.current.delete(fileName)
      task.controller.abort()
      if (![...tasks.current.values()].some(other => other.batch === task.batch && other.progress.status === 'uploading')) {
        task.batch.abort()
      }
    }
    publish()
  }

  useEffect(() => {
    const clear = () => cancelUpload()
    const onStorage = (event: StorageEvent) => {
      // Never continue a queued file under another tab's newly signed-in account.
      if (event.key === null || event.key === 'nanodrive.refreshToken') clear()
    }
    window.addEventListener('nanodrive:auth-cleared', clear)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('nanodrive:auth-cleared', clear)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  return (
    <UploadContext.Provider value={{ uploadProgress, setUploadProgress, uploadFiles, retryFailedUpload, cancelUpload }}>
      {children}
    </UploadContext.Provider>
  )
}

export function useUpload() {
  const context = useContext(UploadContext)
  if (context === undefined) {
    throw new Error('useUpload must be used within an UploadProvider')
  }
  return context
}
