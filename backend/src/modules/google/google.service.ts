import { google } from 'googleapis'
import type { ConnectedAccount, ProviderConfig } from '@prisma/client'
import { prisma } from '../../config/prisma.js'
import { decryptText, encryptText } from '../../utils/crypto.js'
import { HttpError } from '../../utils/http-error.js'

const googleDriveFolderMimeType = 'application/vnd.google-apps.folder'
const appFolderName = 'nanodrive'
const pendingAppFolders = new Map<string, Promise<string>>()

export function createOAuthClient(config: ProviderConfig) {
  return new google.auth.OAuth2(decryptText(config.clientIdEncrypted), decryptText(config.clientSecretEncrypted), config.redirectUri)
}

export async function getAuthedGoogleClient(account: ConnectedAccount) {
  if (account.status !== 'connected') throw new HttpError(400, 'ACCOUNT_DISCONNECTED', 'Google Drive account is disconnected.')
  if (!account.accessTokenEncrypted || !account.refreshTokenEncrypted || !account.tokenExpiresAt) throw new Error('Google account tokens are missing.')
  if (!account.providerConfigId) throw new Error('Google provider config is missing.')
  const config = await prisma.providerConfig.findUniqueOrThrow({ where: { id: account.providerConfigId } })
  const client = createOAuthClient(config)
  client.setCredentials({
    access_token: decryptText(account.accessTokenEncrypted),
    refresh_token: decryptText(account.refreshTokenEncrypted),
    expiry_date: account.tokenExpiresAt.getTime(),
  })

  if (account.tokenExpiresAt.getTime() < Date.now() + 60_000) {
    const result = await client.refreshAccessToken()
    const credentials = result.credentials
    if (credentials.access_token) {
      await prisma.connectedAccount.update({
        where: { id: account.id },
        data: {
          accessTokenEncrypted: encryptText(credentials.access_token),
          ...(credentials.refresh_token ? { refreshTokenEncrypted: encryptText(credentials.refresh_token) } : {}),
          tokenExpiresAt: new Date(credentials.expiry_date ?? Date.now() + 3600_000),
        },
      })
      client.setCredentials(credentials)
    }
  }

  return client
}

export async function syncGoogleQuota(accountId: string) {
  const account = await prisma.connectedAccount.findUniqueOrThrow({ where: { id: accountId } })
  const auth = await getAuthedGoogleClient(account)
  const drive = google.drive({ version: 'v3', auth })
  const about = await drive.about.get({ fields: 'storageQuota,user' })
  const quota = about.data.storageQuota
  const total = quota?.limit ? BigInt(quota.limit) : null
  const used = quota?.usage ? BigInt(quota.usage) : 0n
  return prisma.storageAccount.upsert({
    where: { connectedAccountId: accountId },
    create: {
      connectedAccountId: accountId,
      totalBytes: total,
      usedBytes: used,
      availableBytes: total === null ? null : total - used,
      trashBytes: quota?.usageInDriveTrash ? BigInt(quota.usageInDriveTrash) : null,
      lastSyncedAt: new Date(),
    },
    update: {
      totalBytes: total,
      usedBytes: used,
      availableBytes: total === null ? null : total - used,
      trashBytes: quota?.usageInDriveTrash ? BigInt(quota.usageInDriveTrash) : null,
      lastSyncedAt: new Date(),
    },
  })
}

function escapeDriveQueryValue(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

export async function ensureGoogleAppFolder(account: ConnectedAccount): Promise<string> {
  const inflight = pendingAppFolders.get(account.id)
  if (inflight) return inflight

  const task = (async () => {
    const auth = await getAuthedGoogleClient(account)
    const drive = google.drive({ version: 'v3', auth })
    const queryName = escapeDriveQueryValue(appFolderName)
    const existing = await drive.files.list({
      q: `name = '${queryName}' and mimeType = '${googleDriveFolderMimeType}' and 'root' in parents and trashed = false`,
      spaces: 'drive',
      fields: 'files(id,name)',
      pageSize: 1,
    })
    const folderId = existing.data.files?.[0]?.id ?? (await drive.files.create({
      requestBody: { name: appFolderName, mimeType: googleDriveFolderMimeType, parents: ['root'] },
      fields: 'id',
    })).data.id

    if (!folderId) throw new Error('Failed to create Google Drive app folder.')
    return folderId
  })()

  pendingAppFolders.set(account.id, task)
  try {
    return await task
  } finally {
    pendingAppFolders.delete(account.id)
  }
}

// Moves a file out of a Drive folder the app no longer tracks, so sync can still find it.
export async function moveGoogleFileToAppFolder(account: ConnectedAccount, fileId: string) {
  const auth = await getAuthedGoogleClient(account)
  const drive = google.drive({ version: 'v3', auth })
  const appFolderId = await ensureGoogleAppFolder(account)
  const metadata = await drive.files.get({ fileId, fields: 'parents' })
  await drive.files.update({ fileId, addParents: appFolderId, removeParents: metadata.data.parents?.join(','), fields: 'id' })
}

export type GoogleAppFolderSyncResult = {
  accountId: string
  created: number
  updated: number
  deleted: number
}

type DriveFileMetadata = {
  id: string
  name: string
  mimeType: string
  sizeBytes: bigint
  parentId: string
}

export async function syncGoogleAppFolderFiles(accountId: string, userId: string): Promise<GoogleAppFolderSyncResult> {
  const account = await prisma.connectedAccount.findFirstOrThrow({ where: { id: accountId, userId, provider: 'google_drive', status: 'connected' } })
  const auth = await getAuthedGoogleClient(account)
  const drive = google.drive({ version: 'v3', auth })
  const appFolderId = await ensureGoogleAppFolder(account)

  const userFolders = await prisma.folder.findMany({
    where: { userId, connectedAccountId: account.id, deletedAt: null },
    select: { id: true, providerFolderId: true }
  })
  const parentIds = [
    appFolderId,
    ...userFolders.map((f) => f.providerFolderId).filter((id): id is string => !!id)
  ]

  const driveFileById = new Map<string, DriveFileMetadata>()
  const chunkSize = 20
  for (let i = 0; i < parentIds.length; i += chunkSize) {
    const chunk = parentIds.slice(i, i + chunkSize)
    const parentsQuery = chunk.map((id) => `'${escapeDriveQueryValue(id)}' in parents`).join(' or ')
    const q = `(${parentsQuery}) and mimeType != '${googleDriveFolderMimeType}' and trashed = false`
    let pageToken: string | undefined

    do {
      const response = await drive.files.list({
        q,
        spaces: 'drive',
        fields: 'nextPageToken,files(id,name,mimeType,size,parents)',
        pageSize: 1000,
        pageToken,
      })
      for (const file of response.data.files ?? []) {
        if (!file.id || !file.name || !file.mimeType) continue
        const parentId = file.parents?.[0] ?? appFolderId
        driveFileById.set(file.id, { id: file.id, name: file.name, mimeType: file.mimeType, sizeBytes: BigInt(file.size ?? 0), parentId })
      }
      pageToken = response.data.nextPageToken ?? undefined
    } while (pageToken)
  }

  const driveFiles = [...driveFileById.values()]
  const existingFiles = await prisma.file.findMany({ where: { userId, connectedAccountId: account.id, provider: 'google_drive' } })
  const existingByProviderId = new Map(existingFiles.map((file) => [file.providerFileId, file]))
  const driveFileIds = new Set(driveFiles.map((file) => file.id))
  let created = 0
  let updated = 0
  let deleted = 0

  const folderIdMap = new Map(userFolders.filter((f) => f.providerFolderId).map((f) => [f.providerFolderId!, f.id]))
  const syncedFolderIds = new Set(userFolders.filter((f) => f.providerFolderId).map((f) => f.id))

  for (const driveFile of driveFiles) {
    const existing = existingByProviderId.get(driveFile.id)
    if (existing?.status === 'deleted' || existing?.status === 'archived') continue

    let dbFolderId = driveFile.parentId === appFolderId ? null : (folderIdMap.get(driveFile.parentId) ?? null)
    if (driveFile.parentId === appFolderId && existing?.folderId && !syncedFolderIds.has(existing.folderId)) {
      dbFolderId = existing.folderId
    }

    if (!existing) {
      await prisma.file.create({
        data: { userId, connectedAccountId: account.id, provider: 'google_drive', providerFileId: driveFile.id, name: driveFile.name, mimeType: driveFile.mimeType, sizeBytes: driveFile.sizeBytes, status: 'active', folderId: dbFolderId },
      })
      created += 1
      continue
    }

    const needsUpdate = existing.name !== driveFile.name || existing.mimeType !== driveFile.mimeType || existing.sizeBytes !== driveFile.sizeBytes || existing.folderId !== dbFolderId
    if (needsUpdate) {
      await prisma.file.update({
        where: { id: existing.id },
        data: { name: driveFile.name, mimeType: driveFile.mimeType, sizeBytes: driveFile.sizeBytes, folderId: dbFolderId },
      })
      updated += 1
    }
  }

  const missingActiveIds = existingFiles.filter((file) => file.status === 'active' && !driveFileIds.has(file.providerFileId)).map((file) => file.id)
  if (missingActiveIds.length > 0) {
    const result = await prisma.file.updateMany({ where: { id: { in: missingActiveIds }, userId }, data: { status: 'deleted', deletedAt: new Date() } })
    deleted = result.count
  }

  await syncGoogleQuota(account.id).catch(() => undefined)
  return { accountId: account.id, created, updated, deleted }
}
