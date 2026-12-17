import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { API_URL, apiFetch, fetchWithAuth, refreshAccessToken } from '@/lib/api'
import { clearAuthSession, getAccessToken } from '@/lib/auth'
import { collectFolderPaths, type UploadCandidate } from '@/lib/folder-upload'

export type UploadProgressStatus = 'uploading' | 'done' | 'error' | 'partial'
export type UploadProgressFile = { name: string; size: number; percent: number; status: UploadProgressStatus }
export type UploadProgressState = { open: boolean; fileName: string; percent: number; status: UploadProgressStatus; files: UploadProgressFile[] }

type ResumableSession = { sessionId: string; file: File; folderId?: string | null; targetAccountId?: string | null }
type BackendFolderSummary = { id: string; name: string; parentId?: string | null }

type UploadContextType = {
  uploadProgress: UploadProgressState
  setUploadProgress: React.Dispatch<React.SetStateAction<UploadProgressState>>
  uploadFiles: (files: Array<File | UploadCandidate>, folderId: string | null, targetAccountId?: string | null, explicitFolderPaths?: string[]) => Promise<void>
  retryFailedUpload: (fileName: string) => Promise<void>
  cancelUpload: (fileName?: string) => void
}

const UploadContext = createContext<UploadContextType | undefined>(undefined)

function isAbortError(error: unknown) {
  return (error instanceof DOMException || error instanceof Error) && error.name === 'AbortError'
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
        if (await refreshAccessToken()) {
          uploadMultipartWithProgress(file, folderId, targetAccountId, onProgress, signal, true).then(resolve, reject)
          return
        }
        clearAuthSession()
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
): Promise<Map<string, string>> {
  const pathToFolderId = new Map<string, string>()
  if (folderPaths.length === 0) return pathToFolderId

  const existing = await apiFetch<{ folders: BackendFolderSummary[] }>('/folders?all=1')
  const lookup = new Map<string, string>()
  for (const folder of existing.folders) {
    lookup.set(`${folder.parentId ?? ''}::${folder.name}`, folder.id)
  }

  for (const fullPath of folderPaths) {
    const parts = fullPath.split('/').filter(Boolean)
    const name = parts[parts.length - 1]
    const parentPath = parts.slice(0, -1).join('/')
    const parentId = parentPath ? (pathToFolderId.get(parentPath) ?? baseFolderId) : baseFolderId
    const key = `${parentId ?? ''}::${name}`
    let folderId = lookup.get(key)
    if (!folderId) {
      const created = await apiFetch<{ folder: BackendFolderSummary }>('/folders', {
        method: 'POST',
        body: JSON.stringify({ name, parentId: parentId ?? null }),
      })
      folderId = created.folder.id
      lookup.set(key, folderId)
    }
    pathToFolderId.set(fullPath, folderId)
  }

  return pathToFolderId
}

export function UploadProvider({ children }: { children: ReactNode }) {
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState>({
    open: false,
    fileName: '',
    percent: 0,
    status: 'uploading',
    files: []
  })
  const [resumableSessions, setResumableSessions] = useState<Record<string, ResumableSession>>({})
  const abortControllersRef = useRef<Record<string, AbortController>>({})
  const cancelledKeysRef = useRef<Set<string>>(new Set())
  const batchCancelledRef = useRef(false)

  async function uploadSingleFileResumable(
    file: File,
    folderId: string | null,
    onProgress: (percent: number) => void,
    sessionIdToRetry?: string,
    targetAccountId?: string | null,
    sessionKey?: string,
  ) {
    if (file.size <= 0) {
      throw new Error('Empty (0-byte) files are not supported.')
    }

    const key = sessionKey || file.name
    const controller = new AbortController()
    abortControllersRef.current[key] = controller
    const signal = controller.signal

    const CHUNK_SIZE = 5 * 1024 * 1024 // 5MB chunks (must be multiple of 256KB for Google Drive)
    let sessionId = sessionIdToRetry || ''
    let startOffset = 0

    // Pre-save session parameters so that retry is functional even if the init API call fails
    setResumableSessions(prev => ({
      ...prev,
      [key]: { sessionId, file, folderId, targetAccountId }
    }))

    try {
      // 1. Initialize or get status
      if (!sessionId) {
        const initData = await apiFetch<{ sessionId: string; provider: string }>('/uploads/resumable/init', {
          method: 'POST',
          signal,
          body: JSON.stringify({
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            sizeBytes: String(file.size),
            folderId: folderId || undefined,
            targetAccountId: targetAccountId || undefined
          })
        })
        if (initData.provider !== 'google_drive') {
          await uploadMultipartWithProgress(file, folderId, targetAccountId, onProgress, signal)
          return
        }
        sessionId = initData.sessionId
        setResumableSessions(prev => ({
          ...prev,
          [key]: { sessionId, file, folderId, targetAccountId }
        }))
      } else {
        const statusData = await apiFetch<{ status: string; offset: string }>(`/uploads/resumable/status/${sessionId}`, { signal })
        startOffset = Number(statusData.offset)
        if (statusData.status === 'completed') {
          onProgress(100)
          return
        }
      }

      // 2. Upload chunk by chunk
      while (startOffset < file.size) {
        if (signal.aborted) throw new DOMException('Upload cancelled', 'AbortError')
        const endOffset = Math.min(startOffset + CHUNK_SIZE, file.size)
        const chunk = file.slice(startOffset, endOffset)

        const response = await fetchWithAuth(`/uploads/resumable/chunk/${sessionId}`, {
          method: 'PUT',
          signal,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Range': `bytes ${startOffset}-${endOffset - 1}/${file.size}`,
            'Content-Length': String(chunk.size)
          },
          body: chunk
        })

        if (!response.ok) {
          const err = await response.json().catch(() => ({ message: 'Chunk upload failed' })) as { message?: string }
          throw new Error(err.message || 'Chunk upload failed')
        }

        const resData = await response.json() as { status: string; offset?: string }
        if (resData.status === 'completed') {
          onProgress(100)
          break
        }

        startOffset = Number(resData.offset)
        const percent = Math.min(99, Math.round((startOffset / file.size) * 100))
        onProgress(percent)
      }
    } finally {
      if (abortControllersRef.current[key] === controller) {
        delete abortControllersRef.current[key]
      }
    }
  }

  async function uploadFiles(
    itemsToUpload: Array<File | UploadCandidate>,
    targetFolderId: string | null,
    targetAccountId?: string | null,
    explicitFolderPaths: string[] = [],
  ) {
    const candidates: UploadCandidate[] = itemsToUpload.map((item) =>
      item instanceof File
        ? { file: item, relativePath: item.webkitRelativePath || item.name }
        : item,
    )
    const folderPaths = collectFolderPaths(candidates, explicitFolderPaths)
    if (candidates.length === 0 && folderPaths.length === 0) return

    if (candidates.length === 0) {
      await resolveSubfolderMap(targetFolderId, folderPaths)
      window.dispatchEvent(new Event('nanodrive:upload-completed'))
      return
    }

    batchCancelledRef.current = false
    cancelledKeysRef.current.clear()

    setUploadProgress({
      open: true,
      fileName: candidates.length === 1 ? candidates[0].relativePath : `${candidates.length} files`,
      percent: 0,
      status: 'uploading',
      files: candidates.map(c => ({ name: c.relativePath, size: c.file.size, percent: 0, status: 'uploading' }))
    })

    let pathToFolderId = new Map<string, string>()
    if (folderPaths.length > 0) {
      try {
        pathToFolderId = await resolveSubfolderMap(targetFolderId, folderPaths)
      } catch (err) {
        console.error('Failed to create subfolders for upload:', err)
        setUploadProgress((current) => ({
          ...current,
          status: 'error',
          files: current.files.map((f) => ({ ...f, status: 'error' })),
        }))
        return
      }
    }

    let hadError = false
    let anyUploaded = false

    for (let i = 0; i < candidates.length; i++) {
      if (batchCancelledRef.current) break
      const { file, relativePath } = candidates[i]
      if (cancelledKeysRef.current.has(relativePath)) continue
      const parentPath = relativePath.split('/').slice(0, -1).join('/')
      const resolvedFolderId = parentPath ? (pathToFolderId.get(parentPath) ?? targetFolderId) : targetFolderId
      try {
        await uploadSingleFileResumable(file, resolvedFolderId, (filePercent) => {
          setUploadProgress((current) => {
            const nextFiles = current.files.map((item) =>
              item.name === relativePath
                ? { ...item, percent: filePercent, status: filePercent >= 100 ? ('done' as const) : ('uploading' as const) }
                : item,
            )
            const overallPercent = nextFiles.length > 0
              ? Math.round(nextFiles.reduce((sum, f) => sum + f.percent, 0) / nextFiles.length)
              : 0
            return {
              ...current,
              percent: overallPercent,
              files: nextFiles
            }
          })
        }, undefined, targetAccountId, relativePath)
        anyUploaded = true
      } catch (err) {
        if (isAbortError(err) || batchCancelledRef.current || cancelledKeysRef.current.has(relativePath)) {
          continue
        }
        hadError = true
        console.error('File upload failed:', relativePath, err)
        setUploadProgress((current) => {
          const nextFiles = current.files.map((item) =>
            item.name === relativePath ? { ...item, status: 'error' as const } : item,
          )
          return {
            ...current,
            status: 'partial',
            files: nextFiles
          }
        })
      }
    }

    if (!batchCancelledRef.current) {
      setUploadProgress((current) => {
        if (current.files.length === 0) return { ...current, open: false }
        const allDone = !hadError && current.files.every((f) => f.status === 'done')
        return {
          ...current,
          status: allDone ? 'done' : (current.files.some((f) => f.status === 'error') ? 'partial' : 'done'),
        }
      })
    }

    if (anyUploaded) {
      window.dispatchEvent(new Event('nanodrive:storage-changed'))
      window.dispatchEvent(new Event('nanodrive:upload-completed'))
    }
  }

  async function retryFailedUpload(fileName: string) {
    const session = resumableSessions[fileName]
    if (!session) return

    cancelledKeysRef.current.delete(fileName)
    batchCancelledRef.current = false

    setUploadProgress((current) => {
      const nextFiles = current.files.map(f => f.name === fileName ? { ...f, status: 'uploading' as const } : f)
      return {
        ...current,
        status: 'uploading',
        files: nextFiles
      }
    })

    try {
      await uploadSingleFileResumable(session.file, session.folderId || null, (filePercent) => {
        setUploadProgress((current) => {
          const nextFiles = current.files.map((item) =>
            item.name === fileName
              ? { ...item, percent: filePercent, status: filePercent >= 100 ? ('done' as const) : ('uploading' as const) }
              : item,
          )
          const overallPercent = nextFiles.length > 0
            ? Math.round(nextFiles.reduce((sum, f) => sum + f.percent, 0) / nextFiles.length)
            : 0
          const allDone = nextFiles.every(f => f.status === 'done')
          return {
            ...current,
            percent: overallPercent,
            status: allDone ? 'done' : 'uploading',
            files: nextFiles
          }
        })
      }, session.sessionId, session.targetAccountId, fileName)

      window.dispatchEvent(new Event('nanodrive:storage-changed'))
      window.dispatchEvent(new Event('nanodrive:upload-completed'))
    } catch (err) {
      if (isAbortError(err) || cancelledKeysRef.current.has(fileName)) return
      console.error('Retry upload failed:', fileName, err)
      setUploadProgress((current) => {
        const nextFiles = current.files.map(f => f.name === fileName ? { ...f, status: 'error' as const } : f)
        return {
          ...current,
          status: 'partial',
          files: nextFiles
        }
      })
    }
  }

  function cancelUpload(fileName?: string) {
    if (!fileName) {
      batchCancelledRef.current = true
      for (const controller of Object.values(abortControllersRef.current)) {
        controller.abort()
      }
      abortControllersRef.current = {}
      setResumableSessions({})
      setUploadProgress({ open: false, fileName: '', percent: 0, status: 'done', files: [] })
      return
    }

    cancelledKeysRef.current.add(fileName)
    abortControllersRef.current[fileName]?.abort()
    delete abortControllersRef.current[fileName]
    setResumableSessions((prev) => {
      const next = { ...prev }
      delete next[fileName]
      return next
    })
    setUploadProgress((current) => {
      const nextFiles = current.files.filter((f) => f.name !== fileName)
      if (nextFiles.length === 0) {
        return { open: false, fileName: '', percent: 0, status: 'done', files: [] }
      }
      const overallPercent = Math.round(nextFiles.reduce((sum, f) => sum + f.percent, 0) / nextFiles.length)
      const hasError = nextFiles.some((f) => f.status === 'error')
      const hasUploading = nextFiles.some((f) => f.status === 'uploading')
      return {
        ...current,
        fileName: nextFiles.length === 1 ? nextFiles[0].name : `${nextFiles.length} files`,
        percent: overallPercent,
        status: hasUploading ? 'uploading' : (hasError ? 'partial' : 'done'),
        files: nextFiles,
      }
    })
  }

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
