import type { Prisma } from '@prisma/client'
import { Router } from 'express'
import { google } from 'googleapis'
import { z } from 'zod'
import { prisma } from '../../config/prisma.js'
import { env } from '../../config/env.js'
import { requireAuth, type AuthRequest } from '../../middleware/auth.middleware.js'
import { hashToken, randomToken } from '../../utils/crypto.js'
import { ensureGoogleAppFolder, getAuthedGoogleClient, moveGoogleFileToAppFolder, syncGoogleAppFolderFiles, syncGoogleQuota } from '../google/google.service.js'
import { deleteS3Object, syncS3Quota, createS3Client, getS3ConfigForAccount } from '../s3/s3.service.js'
import { streamProviderFile } from './stream-file.js'
import { googleDownloadExportMimeTypes, normalizeHeaders, withExtension } from './stream-google-file.js'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import { Readable } from 'node:stream'
import { ZipArchive } from 'archiver'
import { createAuditLog } from '../../utils/audit.js'



export const fileRouter = Router()

fileRouter.get('/preview/:token', async (req, res, next) => {
  try {
    const token = String(req.params.token)
    const preview = await prisma.filePreviewToken.findFirst({
      where: { tokenHash: hashToken(token), expiresAt: { gt: new Date() } },
      include: { file: { include: { connectedAccount: true } } },
    })
    if (!preview || preview.file.status !== 'active' || preview.file.connectedAccount.status !== 'connected') {
      return res.status(404).json({ code: 'PREVIEW_NOT_FOUND', message: 'Preview token not found.' })
    }
    return streamProviderFile(preview.file, req.headers.range, res, { disposition: 'inline' })
  } catch (error) {
    return next(error)
  }
})

fileRouter.use(requireAuth)

// Escape SQL LIKE wildcards so search matches the user's text literally.
function fileNameFilter(query?: string) {
  return query ? { name: { contains: query.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const } } : {}
}

const typeFilters = {
  image: { startsWith: 'image/' },
  video: { startsWith: 'video/' },
  pdf: { equals: 'application/pdf' },
  doc: { in: [
    'text/plain', 'text/csv', 'application/rtf', 'application/msword',
    'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet',
    'application/vnd.oasis.opendocument.presentation', 'application/vnd.google-apps.document',
    'application/vnd.google-apps.spreadsheet', 'application/vnd.google-apps.presentation',
  ] },
  archive: { in: [
    'application/zip', 'application/x-zip-compressed', 'application/x-rar-compressed',
    'application/vnd.rar', 'application/x-tar', 'application/x-7z-compressed',
    'application/gzip', 'application/x-gzip', 'application/x-bzip2', 'application/x-xz',
  ] },
}

fileRouter.get('/', async (req: AuthRequest, res, next) => {
  try {
    const optionalInt = z.preprocess((v) => (v === '' || v === undefined ? undefined : v), z.coerce.number().int().nonnegative().optional())
    const query = z.object({
      folderId: z.string().optional(),
      q: z.string().trim().max(255).optional(),
      kind: z.enum(['image', 'video', 'pdf', 'doc', 'archive']).optional(),
      accountId: z.string().optional(),
      minSize: optionalInt,
      maxSize: optionalInt,
      startDate: z.string().datetime().optional(),
      endDate: z.string().datetime().optional(),
      starred: z.enum(['1', 'true']).optional(),
      recent: z.enum(['1', 'true']).optional(),
    }).parse(req.query)

    const where: Prisma.FileWhereInput = {
      userId: req.user!.id,
      status: 'active',
      ...(query.folderId ? { folderId: query.folderId } : {}),
      ...fileNameFilter(query.q),
      ...(query.accountId ? { connectedAccountId: query.accountId } : {}),
      ...(query.kind ? { mimeType: typeFilters[query.kind] } : {}),
      ...(query.starred ? { starredAt: { not: null } } : {}),
      ...(query.minSize !== undefined || query.maxSize !== undefined ? {
        sizeBytes: {
          ...(query.minSize !== undefined ? { gte: BigInt(query.minSize) } : {}),
          ...(query.maxSize !== undefined ? { lte: BigInt(query.maxSize) } : {})
        }
      } : {}),
      ...(query.startDate || query.endDate ? {
        createdAt: {
          ...(query.startDate ? { gte: new Date(query.startDate) } : {}),
          ...(query.endDate ? { lte: new Date(query.endDate) } : {})
        }
      } : {})
    }

    const files = await prisma.file.findMany({
      where,
      include: {
        connectedAccount: { select: { id: true, email: true, provider: true } },
        folder: { select: { id: true, name: true } }
      },
      orderBy: query.starred
        ? { starredAt: 'desc' }
        : query.recent
          ? [{ lastOpenedAt: 'desc' }, { updatedAt: 'desc' }]
          : { createdAt: 'desc' },
      ...(query.recent ? { take: 50 } : {}),
    })
    return res.json({ files: files.map((file) => ({ ...file, sizeBytes: file.sizeBytes.toString() })) })
  } catch (error) {
    return next(error)
  }
})

const batchFileSchema = z.object({ fileIds: z.array(z.string().min(1)).min(1).max(100) })

async function syncGoogleFileParent(
  file: { provider: string; providerFileId: string; connectedAccount: any },
  targetFolder: { providerFolderId: string | null; connectedAccountId: string | null } | null,
) {
  if (file.provider !== 'google_drive' || file.connectedAccount.status !== 'connected') return
  try {
    const auth = await getAuthedGoogleClient(file.connectedAccount)
    const drive = google.drive({ version: 'v3', auth })
    // Another account's folder is virtual for this file. Keep its physical copy at
    // this account's app root so a later Drive sync won't move it back to its old folder.
    const nextParentId = targetFolder?.providerFolderId && targetFolder.connectedAccountId === file.connectedAccount.id
      ? targetFolder.providerFolderId
      : await ensureGoogleAppFolder(file.connectedAccount)
    const metadata = await drive.files.get({ fileId: file.providerFileId, fields: 'parents' })
    const previousParents = metadata.data.parents ?? []
    if (previousParents.length === 1 && previousParents[0] === nextParentId) return
    await drive.files.update({
      fileId: file.providerFileId,
      addParents: nextParentId,
      removeParents: previousParents.join(',') || undefined,
      fields: 'id',
    })
  } catch (error) {
    console.error('Failed to update file parent on Google Drive:', error instanceof Error ? error.message : error)
  }
}

fileRouter.patch('/batch', async (req: AuthRequest, res, next) => {
  try {
    const body = batchFileSchema.extend({
      folderId: z.string().nullable().optional(),
      starred: z.boolean().optional(),
    }).parse(req.body)
    const normalizedFolderId = body.folderId === '' ? null : body.folderId?.toLowerCase()
    const targetFolder = normalizedFolderId
      ? await prisma.folder.findFirstOrThrow({ where: { id: normalizedFolderId, userId: req.user!.id, deletedAt: null }, select: { id: true, providerFolderId: true, connectedAccountId: true } })
      : null
    const filesToMove = normalizedFolderId !== undefined
      ? await prisma.file.findMany({ where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'active' }, include: { connectedAccount: true } })
      : []
    const result = await prisma.file.updateMany({
      where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'active' },
      data: {
        ...(normalizedFolderId !== undefined ? { folderId: targetFolder?.id ?? null } : {}),
        ...(body.starred !== undefined ? { starredAt: body.starred ? new Date() : null } : {}),
      },
    })
    if (normalizedFolderId !== undefined) {
      for (const file of filesToMove) await syncGoogleFileParent(file, targetFolder)
    }
    if (normalizedFolderId !== undefined) {
      await createAuditLog(req.user!.id, 'MOVE_FILES', 'file', undefined, { count: result.count, folderId: normalizedFolderId ?? null })
    }
    if (body.starred !== undefined) {
      await createAuditLog(req.user!.id, body.starred ? 'STAR_FILES' : 'UNSTAR_FILES', 'file', undefined, { count: result.count })
    }
    return res.json({ status: 'ok', moved: result.count, updated: result.count })
  } catch (error) {
    return next(error)
  }
})

fileRouter.delete('/batch', async (req: AuthRequest, res, next) => {
  try {
    const body = batchFileSchema.parse(req.body)
    const files = await prisma.file.findMany({ where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'active' } })
    const result = await prisma.file.updateMany({
      where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'active' },
      data: { status: 'deleted', deletedAt: new Date() }
    })
    for (const f of files) {
      await createAuditLog(req.user!.id, 'TRASH_FILE', 'file', f.id, { name: f.name })
    }
    return res.json({ status: 'ok', deleted: result.count })
  } catch (error) {
    return next(error)
  }
})

fileRouter.get('/trash', async (req: AuthRequest, res, next) => {
  try {
    const query = z.object({ q: z.string().trim().max(255).optional() }).parse(req.query)
    const files = await prisma.file.findMany({
      where: {
        userId: req.user!.id,
        status: 'deleted',
        ...fileNameFilter(query.q)
      },
      include: {
        connectedAccount: { select: { id: true, email: true, provider: true } },
        folder: { select: { id: true, name: true } }
      },
      orderBy: { deletedAt: 'desc' }
    })
    return res.json({ files: files.map((file) => ({ ...file, sizeBytes: file.sizeBytes.toString() })) })
  } catch (error) {
    return next(error)
  }
})

async function restoreFilesFromStatus(userId: string, fileIds: string[], fromStatus: 'deleted' | 'archived') {
  const files = await prisma.file.findMany({
    where: { id: { in: fileIds }, userId, status: fromStatus },
    include: { connectedAccount: true, folder: { select: { deletedAt: true } } },
  })
  const restoredIds: string[] = []
  const failed: Array<{ fileId: string; message: string }> = []

  for (const file of files) {
    try {
      const folderDeleted = file.folderId !== null && (!file.folder || file.folder.deletedAt !== null)
      if (folderDeleted && file.provider === 'google_drive') await moveGoogleFileToAppFolder(file.connectedAccount, file.providerFileId)
      await prisma.file.update({
        where: { id: file.id, status: fromStatus },
        data: {
          status: 'active',
          deletedAt: null,
          archivedAt: null,
          ...(folderDeleted ? { folderId: null } : {}),
        },
      })
      restoredIds.push(file.id)
      await createAuditLog(userId, fromStatus === 'archived' ? 'RESTORE_ARCHIVED_FILE' : 'RESTORE_FILE', 'file', file.id, { name: file.name })
    } catch (error) {
      console.error(`Failed to restore file ${file.id}:`, error instanceof Error ? error.message : error)
      failed.push({ fileId: file.id, message: 'This file could not be restored from its storage account.' })
    }
  }
  return { restoredIds, failed }
}

fileRouter.get('/archived', async (req: AuthRequest, res, next) => {
  try {
    const query = z.object({ q: z.string().trim().max(255).optional() }).parse(req.query)
    const files = await prisma.file.findMany({
      where: {
        userId: req.user!.id,
        status: 'archived',
        ...fileNameFilter(query.q),
      },
      include: {
        connectedAccount: { select: { id: true, email: true, provider: true } },
        folder: { select: { id: true, name: true } },
      },
      orderBy: { archivedAt: 'desc' },
    })
    return res.json({ files: files.map((file) => ({ ...file, sizeBytes: file.sizeBytes.toString() })) })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/batch/archive', async (req: AuthRequest, res, next) => {
  try {
    const body = batchFileSchema.parse(req.body)
    const files = await prisma.file.findMany({ where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'active' } })
    const result = await prisma.file.updateMany({
      where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'active' },
      data: { status: 'archived', archivedAt: new Date() },
    })
    for (const f of files) {
      await createAuditLog(req.user!.id, 'ARCHIVE_FILE', 'file', f.id, { name: f.name })
    }
    return res.json({ status: 'ok', archived: result.count })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/batch/unarchive', async (req: AuthRequest, res, next) => {
  try {
    const body = batchFileSchema.parse(req.body)
    const { restoredIds, failed } = await restoreFilesFromStatus(req.user!.id, body.fileIds, 'archived')
    if (restoredIds.length === 0 && failed.length > 0) {
      return res.status(400).json({ code: 'FILES_RESTORE_FAILED', message: 'No files were restored.', restored: 0, restoredIds, failed })
    }
    return res.json({ status: 'ok', restored: restoredIds.length, restoredIds, failed })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/batch/restore', async (req: AuthRequest, res, next) => {
  try {
    const body = batchFileSchema.parse(req.body)
    const { restoredIds, failed } = await restoreFilesFromStatus(req.user!.id, body.fileIds, 'deleted')

    if (restoredIds.length === 0 && failed.length > 0) {
      return res.status(400).json({ code: 'FILES_RESTORE_FAILED', message: 'No files were restored.', restored: 0, restoredIds, failed })
    }
    return res.json({ status: 'ok', restored: restoredIds.length, restoredIds, failed })
  } catch (error) {
    return next(error)
  }
})

fileRouter.delete('/batch/permanent', async (req: AuthRequest, res, next) => {
  try {
    const body = batchFileSchema.parse(req.body)
    const files = await prisma.file.findMany({
      where: { id: { in: body.fileIds }, userId: req.user!.id, status: { in: ['deleted', 'archived'] } },
      include: { connectedAccount: true }
    })
    const deletedIds: string[] = []
    const syncedAccountIds = new Set<string>()
    const failed: Array<{ fileId: string; message: string }> = []

    for (const file of files) {
      try {
        if (file.provider === 's3') {
          await deleteS3Object(file)
        } else {
          const auth = await getAuthedGoogleClient(file.connectedAccount)
          const drive = google.drive({ version: 'v3', auth })
          try {
            await drive.files.delete({ fileId: file.providerFileId })
          } catch (driveError: any) {
            const status = driveError?.code ?? driveError?.status ?? driveError?.response?.status
            if (status !== 404) throw driveError
          }
        }
        deletedIds.push(file.id)
        syncedAccountIds.add(file.connectedAccountId)
        await createAuditLog(req.user!.id, 'PERMANENT_DELETE_FILE', 'file', file.id, { name: file.name })
      } catch (error) {
        failed.push({ fileId: file.id, message: error instanceof Error ? error.message : 'Delete failed' })
      }
    }

    if (deletedIds.length > 0) {
      await prisma.file.deleteMany({
        where: { id: { in: deletedIds }, userId: req.user!.id }
      })
    }

    for (const accountId of syncedAccountIds) {
      const account = files.find((file) => file.connectedAccountId === accountId)?.connectedAccount
      if (account?.provider === 's3') {
        await syncS3Quota(accountId).catch(() => undefined)
      } else {
        await syncGoogleQuota(accountId).catch(() => undefined)
      }
    }

    if (deletedIds.length === 0 && failed.length > 0) {
      return res.status(400).json({ code: 'FILES_DELETE_FAILED', message: 'No files were permanently deleted.', deleted: 0, failed })
    }
    return res.json({ status: 'ok', deleted: deletedIds.length, deletedIds, failed })
  } catch (error) {
    return next(error)
  }
})

fileRouter.get('/shared-links', async (req: AuthRequest, res, next) => {
  try {
    const shares = await prisma.fileShare.findMany({
      where: { userId: req.user!.id, enabled: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      include: { file: { include: { connectedAccount: { select: { email: true, provider: true } }, folder: { select: { id: true, name: true } } } } },
      orderBy: { createdAt: 'desc' },
    })
    return res.json({
      shares: shares.filter((share) => share.file.status === 'active').map((share) => {
        const url = share.token ? `${env.FRONTEND_URL}/public/files/${share.token}` : null
        return {
          id: share.id,
          url,
          createdAt: share.createdAt.toISOString(),
          expiresAt: share.expiresAt?.toISOString() ?? null,
          file: { ...share.file, sizeBytes: share.file.sizeBytes.toString() },
        }
      })
    })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/sync-google', async (req: AuthRequest, res, next) => {
  try {
    const body = z.object({ connectedAccountId: z.string().min(1).optional() }).parse(req.body ?? {})
    const accounts = await prisma.connectedAccount.findMany({
      where: { userId: req.user!.id, provider: 'google_drive', status: 'connected', ...(body.connectedAccountId ? { id: body.connectedAccountId } : {}) },
      select: { id: true },
    })

    const results = []
    for (const account of accounts) results.push(await syncGoogleAppFolderFiles(account.id, req.user!.id))

    return res.json({
      status: 'ok',
      results,
    })
  } catch (error) {
    return next(error)
  }
})

fileRouter.get('/:id', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id }, include: { connectedAccount: { select: { id: true, email: true, provider: true } }, folder: { select: { id: true, name: true } } } })
    return res.json({ file: { ...file, sizeBytes: file.sizeBytes.toString() } })
  } catch (error) {
    return next(error)
  }
})

fileRouter.patch('/:id', async (req: AuthRequest, res, next) => {
  try {
    const body = z.object({
      name: z.string().min(1).max(255).optional(),
      folderId: z.string().nullable().optional(),
      starred: z.boolean().optional(),
    }).parse(req.body)
    const normalizedFolderId = body.folderId === '' ? null : body.folderId?.toLowerCase()
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id, status: 'active' }, include: { connectedAccount: true } })
    const targetFolder = normalizedFolderId
      ? await prisma.folder.findFirstOrThrow({ where: { id: normalizedFolderId, userId: req.user!.id, deletedAt: null }, select: { id: true, providerFolderId: true, connectedAccountId: true } })
      : null
    if (body.name && file.provider === 'google_drive') {
      const drive = google.drive({ version: 'v3', auth: await getAuthedGoogleClient(file.connectedAccount) })
      await drive.files.update({ fileId: file.providerFileId, requestBody: { name: body.name } })
    }
    if (normalizedFolderId !== undefined) {
      await syncGoogleFileParent(file, targetFolder)
    }
    const updated = await prisma.file.update({
      where: { id: file.id, status: 'active' },
      data: {
        ...(body.name ? { name: body.name } : {}),
        ...(normalizedFolderId !== undefined ? { folderId: targetFolder?.id ?? null } : {}),
        ...(body.starred !== undefined ? { starredAt: body.starred ? new Date() : null } : {}),
      },
      include: { connectedAccount: { select: { id: true, email: true, provider: true } }, folder: { select: { id: true, name: true } } },
    })
    await createAuditLog(req.user!.id, body.starred !== undefined && !body.name && normalizedFolderId === undefined ? (body.starred ? 'STAR_FILE' : 'UNSTAR_FILE') : 'UPDATE_FILE', 'file', updated.id, { name: updated.name, updates: { ...body, ...(normalizedFolderId !== undefined ? { folderId: normalizedFolderId } : {}) } })
    return res.json({ file: { ...updated, sizeBytes: updated.sizeBytes.toString() } })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/:id/share', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id, status: 'active' } })
    // Older shares have only a token hash. Keep those links valid but never return /null.
    const existingShare = await prisma.fileShare.findFirst({
      where: {
        fileId: file.id, userId: req.user!.id, enabled: true, token: { not: null },
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      orderBy: { createdAt: 'desc' },
    })

    let shareId = existingShare?.id
    let token = existingShare?.token
    if (!existingShare) {
      token = randomToken(32)
      const share = await prisma.fileShare.create({ data: { fileId: file.id, userId: req.user!.id, token, tokenHash: hashToken(token) } })
      shareId = share.id
    }

    return res.status(existingShare ? 200 : 201).json({ url: `${env.FRONTEND_URL}/public/files/${token}`, shareId })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/:id/public-permission', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id, status: 'active' }, include: { connectedAccount: true } })
    if (file.provider !== 'google_drive') {
      return res.status(400).json({ code: 'UNSUPPORTED_PROVIDER', message: 'Only Google Drive files can be made public.' })
    }
    const auth = await getAuthedGoogleClient(file.connectedAccount)
    const drive = google.drive({ version: 'v3', auth })
    // Explicit, user-initiated sharing: anyone with the link can view, not edit.
    await drive.permissions.create({
      fileId: file.providerFileId,
      requestBody: {
        role: 'reader',
        type: 'anyone'
      }
    })
    const metadata = await drive.files.get({ fileId: file.providerFileId, fields: 'webViewLink,webContentLink' })
    return res.json({ status: 'ok', url: metadata.data.webViewLink ?? metadata.data.webContentLink })
  } catch (error: any) {
    if (error?.name?.startsWith('Prisma') || error?.status) return next(error)
    return res.status(500).json({ code: 'GOOGLE_API_ERROR', message: error.message || 'Failed to update Google Drive permissions.' })
  }
})

fileRouter.delete('/:id/share', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    await prisma.fileShare.updateMany({ where: { fileId, userId: req.user!.id, enabled: true }, data: { enabled: false } })
    return res.json({ status: 'ok' })
  } catch (error) {
    return next(error)
  }
})

fileRouter.post('/:id/preview-token', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id, status: 'active' } })
    const token = randomToken(32)
    await Promise.all([
      prisma.filePreviewToken.create({ data: { fileId: file.id, userId: req.user!.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 10 * 60_000) } }),
      prisma.file.update({ where: { id: file.id }, data: { lastOpenedAt: new Date() } }),
    ])
    await createAuditLog(req.user!.id, 'PREVIEW_FILE', 'file', file.id, { name: file.name })
    const path = `/files/preview/${token}`
    return res.status(201).json({ path, url: `${req.protocol}://${req.get('host')}${path}` })
  } catch (error) {
    return next(error)
  }
})

fileRouter.get('/:id/view-url', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id }, include: { connectedAccount: true } })
    await prisma.file.update({ where: { id: file.id }, data: { lastOpenedAt: new Date() } }).catch(() => undefined)
    if (file.provider === 's3') return res.json({ url: null })
    const auth = await getAuthedGoogleClient(file.connectedAccount)
    const drive = google.drive({ version: 'v3', auth })
    const metadata = await drive.files.get({ fileId: file.providerFileId, fields: 'webViewLink,webContentLink' })
    return res.json({ url: metadata.data.webViewLink ?? metadata.data.webContentLink })
  } catch (error) {
    return next(error)
  }
})

fileRouter.get('/:id/download', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id }, include: { connectedAccount: true } })
    await prisma.file.update({ where: { id: file.id }, data: { lastOpenedAt: new Date() } }).catch(() => undefined)
    if (!req.headers.range) {
      await createAuditLog(req.user!.id, 'DOWNLOAD_FILE', 'file', file.id, { name: file.name })
    }
    return streamProviderFile(file, req.headers.range, res, { disposition: 'attachment' })
  } catch (error) {
    return next(error)
  }
})

fileRouter.delete('/:id', async (req: AuthRequest, res, next) => {
  try {
    const fileId = String(req.params.id)
    const file = await prisma.file.findFirstOrThrow({ where: { id: fileId, userId: req.user!.id, status: 'active' } })
    await prisma.file.update({ where: { id: file.id, status: 'active' }, data: { status: 'deleted', deletedAt: new Date() } })
    await createAuditLog(req.user!.id, 'TRASH_FILE', 'file', file.id, { name: file.name })
    return res.json({ status: 'ok' })
  } catch (error) {
    return next(error)
  }
})

function sanitizeZipEntryName(rawName: string, usedNames: Set<string>) {
  const base = rawName.replace(/[\\/\u0000-\u001f\u007f]+/g, '_').replace(/^\.+/, '') || 'file'
  if (!usedNames.has(base)) {
    usedNames.add(base)
    return base
  }
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  const ext = dot > 0 ? base.slice(dot) : ''
  let counter = 1
  while (usedNames.has(`${stem} (${counter})${ext}`)) counter += 1
  const candidate = `${stem} (${counter})${ext}`
  usedNames.add(candidate)
  return candidate
}

fileRouter.post('/batch-download', async (req: AuthRequest, res, next) => {
  try {
    const body = batchFileSchema.parse(req.body)
    const files = await prisma.file.findMany({
      where: { id: { in: body.fileIds }, userId: req.user!.id, status: 'active' },
      include: { connectedAccount: true }
    })
    if (files.length === 0) return res.status(404).json({ code: 'FILES_NOT_FOUND', message: 'No files found.' })

    res.setHeader('Content-Type', 'application/zip')
    res.setHeader('Content-Disposition', 'attachment; filename="nanodrive-download.zip"')

    const archive = new ZipArchive({ zlib: { level: 6 } })
    let archiveFailed = false
    archive.on('error', (err: any) => {
      archiveFailed = true
      console.error('Zip archive error:', err)
      if (!res.headersSent) next(err)
      else res.destroy(err)
    })
    res.on('close', () => {
      if (!res.writableEnded) archive.abort()
    })
    archive.pipe(res)

    const usedNames = new Set<string>()
    for (const file of files) {
      if (archiveFailed || res.destroyed) break
      if (file.connectedAccount.status !== 'connected') continue
      try {
        let stream: Readable | undefined
        let fileName = file.name
        if (file.provider === 's3') {
          const config = await getS3ConfigForAccount(file.connectedAccountId)
          const client = createS3Client(config)
          const response = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: file.providerFileId }))
          stream = response.Body as Readable | undefined
          if (!stream) continue
        } else {
          const auth = await getAuthedGoogleClient(file.connectedAccount)
          const headers = normalizeHeaders(await auth.getRequestHeaders())
          const exportTarget = googleDownloadExportMimeTypes[file.mimeType]
          if (exportTarget) {
            fileName = withExtension(file.name, exportTarget.extension)
          }
          const url = exportTarget
            ? `https://www.googleapis.com/drive/v3/files/${file.providerFileId}/export?mimeType=${encodeURIComponent(exportTarget.mimeType)}`
            : `https://www.googleapis.com/drive/v3/files/${file.providerFileId}?alt=media`
          const response = await fetch(url, { headers })
          if (!response.ok || !response.body) continue
          stream = Readable.fromWeb(response.body as any)
        }
        const entryName = sanitizeZipEntryName(fileName, usedNames)
        await new Promise<void>((resolve) => {
          const onEntry = (entry: { name?: string }) => {
            if (entry.name === entryName) {
              archive.off('entry', onEntry)
              resolve()
            }
          }
          archive.on('entry', onEntry)
          stream!.on('error', (streamErr) => {
            console.error(`Stream error for zip entry ${entryName}:`, streamErr)
            archive.off('entry', onEntry)
            resolve()
          })
          archive.append(stream!, { name: entryName })
        })
      } catch (err) {
        console.error(`Failed to add file ${file.name} to zip:`, err)
      }
    }

    if (!archiveFailed && !res.destroyed) {
      await archive.finalize()
    }
  } catch (error) {
    return next(error)
  }
})
