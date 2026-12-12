export type UploadCandidate = {
  file: File
  relativePath: string
}

export type ExtractedUploadSelection = {
  files: UploadCandidate[]
  folderPaths: string[]
}

function normalizeRelativePath(path: string, fallbackName: string) {
  const cleaned = path.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  return cleaned || fallbackName
}

export function candidatesFromFileList(files: FileList | File[] | null | undefined): ExtractedUploadSelection {
  if (!files) return { files: [], folderPaths: [] }
  const items = Array.from(files)
  const folderSet = new Set<string>()
  const candidates: UploadCandidate[] = items.map((file) => {
    const rel = normalizeRelativePath(file.webkitRelativePath || file.name, file.name)
    const parts = rel.split('/').filter(Boolean)
    for (let i = 1; i < parts.length; i++) {
      folderSet.add(parts.slice(0, i).join('/'))
    }
    return { file, relativePath: rel }
  })
  return { files: candidates, folderPaths: [...folderSet] }
}

function readAllDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const entries: FileSystemEntry[] = []
    function readNext() {
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) {
            resolve(entries)
            return
          }
          entries.push(...batch)
          readNext()
        },
        (error) => reject(error),
      )
    }
    readNext()
  })
}

function readFileEntry(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject)
  })
}

async function traverseEntry(
  entry: FileSystemEntry,
  parentPath: string,
  files: UploadCandidate[],
  folderSet: Set<string>,
): Promise<void> {
  const currentPath = parentPath ? `${parentPath}/${entry.name}` : entry.name
  if (entry.isFile) {
    const file = await readFileEntry(entry as FileSystemFileEntry)
    files.push({ file, relativePath: normalizeRelativePath(currentPath, file.name) })
    return
  }
  if (entry.isDirectory) {
    folderSet.add(normalizeRelativePath(currentPath, entry.name))
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    const children = await readAllDirectoryEntries(reader)
    for (const child of children) {
      await traverseEntry(child, currentPath, files, folderSet)
    }
  }
}

export async function extractFromDataTransfer(dataTransfer: DataTransfer): Promise<ExtractedUploadSelection> {
  // Capture FileSystemEntry objects synchronously before DataTransfer items are cleared across awaits.
  const entries = Array.from(dataTransfer.items ?? [])
    .map((item) => (typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null))
    .filter((entry): entry is FileSystemEntry => entry !== null)

  if (entries.length > 0) {
    const files: UploadCandidate[] = []
    const folderSet = new Set<string>()
    for (const entry of entries) {
      await traverseEntry(entry, '', files, folderSet)
    }
    if (files.length > 0 || folderSet.size > 0) {
      return { files, folderPaths: [...folderSet] }
    }
  }

  return candidatesFromFileList(dataTransfer.files)
}

export function collectFolderPaths(files: UploadCandidate[], explicitFolders: string[] = []): string[] {
  const folderSet = new Set<string>()
  for (const folderPath of explicitFolders) {
    const parts = folderPath.replace(/\\/g, '/').split('/').filter(Boolean)
    for (let i = 1; i <= parts.length; i++) {
      folderSet.add(parts.slice(0, i).join('/'))
    }
  }
  for (const item of files) {
    const parts = item.relativePath.replace(/\\/g, '/').split('/').filter(Boolean)
    for (let i = 1; i < parts.length; i++) {
      folderSet.add(parts.slice(0, i).join('/'))
    }
  }
  return [...folderSet].sort((a, b) => {
    const depthDiff = a.split('/').length - b.split('/').length
    return depthDiff !== 0 ? depthDiff : a.localeCompare(b)
  })
}
