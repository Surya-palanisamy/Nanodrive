import Busboy from 'busboy'
import type { NextFunction, Response } from 'express'
import { Router } from 'express'
import { PassThrough, Transform } from 'node:stream'
import { z } from 'zod'
import { google } from 'googleapis'
import { env } from '../../config/env.js'
import { prisma } from '../../config/prisma.js'
import { requireAuth, type AuthRequest } from '../../middleware/auth.middleware.js'
import { ensureGoogleAppFolder, getAuthedGoogleClient, syncGoogleQuota } from '../google/google.service.js'
import { buildS3ObjectKey, deleteS3Object, getS3ConfigForAccount, syncS3Quota, uploadS3Object } from '../s3/s3.service.js'
import { createAuditLog } from '../../utils/audit.js'

export const uploadRouter = Router()

type UploadMeta = { fieldName: string; fileName: string; mimeType: string; sizeBytes: bigint; folderId?: string }
type RoutingMode = 'most_available' | 'round_robin' | 'priority'

const batchMetaSchema = z.array(z.object({
  fieldName: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]).transform((value) => BigInt(value)),
  folderId: z.string().nullish().transform((value) => (value ? value : undefined)),
}))

function logUpload(message: string, metadata?: Record<string, unknown>) {
  console.info('[upload]', message, metadata ?? '')
}

function syncQuotaInBackground(accountId: string, sessionId: string) {
  logUpload('quota sync started', { accountId, sessionId })
  syncGoogleQuota(accountId)
    .then(() => logUpload('quota sync completed', { accountId, sessionId }))
    .catch((error) => logUpload('quota sync failed', { accountId, sessionId, message: error instanceof Error ? error.message : 'Unknown error' }))
}

function normalizePriorityAccountIds(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function byPriority<T extends { account: { id: string; createdAt: Date } }>(items: T[], priorityAccountIds: string[]) {
  const order = new Map(priorityAccountIds.map((id, index) => [id, index]))
  return [...items].sort((a, b) => {
    const aOrder = order.get(a.account.id)
    const bOrder = order.get(b.account.id)
    if (aOrder !== undefined && bOrder !== undefined) return aOrder - bOrder
    if (aOrder !== undefined) return -1
    if (bOrder !== undefined) return 1
    return a.account.createdAt.getTime() - b.account.createdAt.getTime()
  })
}

async function getOrCreatePolicy(userId: string) {
  try {
    return await prisma.uploadRoutingPolicy.upsert({
      where: { userId },
      create: { userId, mode: 'most_available', priorityAccountIds: [] },
      update: {},
    })
  } catch {
    return prisma.uploadRoutingPolicy.findUniqueOrThrow({ where: { userId } })
  }
}

async function selectAccount(userId: string, sizeBytes: bigint, reservedBytesByAccount = new Map<string, bigint>(), targetAccountId?: string | null) {
  const listAccounts = () => prisma.connectedAccount.findMany({
    where: { userId, provider: { in: ['google_drive', 's3'] }, status: 'connected', ...(targetAccountId ? { id: targetAccountId } : {}) },
    include: { storageAccount: true },
  })

  const accounts = await listAccounts()
  const stale = accounts.filter((account) => !account.storageAccount?.lastSyncedAt || account.storageAccount.lastSyncedAt.getTime() < Date.now() - 5 * 60_000)
  await Promise.allSettled(stale.map(async (account) => {
    try {
      if (account.provider === 's3') {
        await syncS3Quota(account.id)
      } else {
        await syncGoogleQuota(account.id)
      }
    } catch (err: any) {
      console.error(`[upload] failed to sync quota for account ${account.email} (${account.id}):`, err.message || err)
      await prisma.connectedAccount.update({
        where: { id: account.id },
        data: { lastError: err.message || 'Quota sync failed' }
      }).catch(() => undefined)
    }
  }))

  const fresh = stale.length ? await listAccounts() : accounts

  const eligible = fresh
    .map((account) => ({ account, availableBytes: account.storageAccount?.availableBytes === null || account.storageAccount?.availableBytes === undefined ? null : account.storageAccount.availableBytes - (reservedBytesByAccount.get(account.id) ?? 0n) }))
    .filter(({ availableBytes }) => availableBytes === null || availableBytes >= sizeBytes)

  if (eligible.length === 0) return null

  if (targetAccountId) {
    const target = eligible.find((e) => e.account.id === targetAccountId)
    return target?.account ?? null
  }

  const policy = await getOrCreatePolicy(userId)
  const mode = (['most_available', 'round_robin', 'priority'].includes(policy.mode) ? policy.mode : 'most_available') as RoutingMode
  const priorityAccountIds = normalizePriorityAccountIds(policy.priorityAccountIds)

  if (mode === 'priority') return byPriority(eligible, priorityAccountIds)[0]?.account ?? null

  if (mode === 'round_robin') {
    const ordered = byPriority(eligible, priorityAccountIds)
    const { roundRobinCursor } = await prisma.uploadRoutingPolicy.update({
      where: { userId },
      data: { roundRobinCursor: { increment: 1 } },
    })
    return ordered[(roundRobinCursor - 1) % ordered.length].account
  }

  return eligible
    .sort((a, b) => {
      if (a.availableBytes === null && b.availableBytes === null) return a.account.provider === 's3' ? -1 : 1
      if (a.availableBytes === null) return a.account.provider === 's3' ? -1 : 1
      if (b.availableBytes === null) return b.account.provider === 's3' ? 1 : -1
      return b.availableBytes > a.availableBytes ? 1 : b.availableBytes < a.availableBytes ? -1 : 0
    })[0]?.account
}

function createByteCountingStream(expectedBytes: bigint, maxBytes: bigint) {
  let bytesRead = 0n
  const transform = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytesRead += BigInt(chunk.length)
      if (bytesRead > expectedBytes || bytesRead > maxBytes) {
        callback(new Error('Streamed byte count exceeded declared size.'))
        return
      }
      callback(null, chunk)
    },
  })
  return { transform, getBytesRead: () => bytesRead }
}

async function finalizeGoogleResumableUpload(
  session: { id: string; userId: string; folderId: string | null; fileName: string; mimeType: string; sizeBytes: bigint },
  account: { id: string },
  fileMeta: { id: string; name?: string; mimeType?: string },
) {
  let existingFile = await prisma.file.findFirst({
    where: { providerFileId: fileMeta.id, userId: session.userId }
  })

  if (!existingFile) {
    existingFile = await prisma.file.create({
      data: {
        userId: session.userId,
        connectedAccountId: account.id,
        folderId: session.folderId,
        provider: 'google_drive',
        providerFileId: fileMeta.id,
        name: fileMeta.name || session.fileName,
        mimeType: fileMeta.mimeType || session.mimeType,
        sizeBytes: session.sizeBytes,
      }
    })
  }

  await prisma.uploadSession.update({
    where: { id: session.id },
    data: { status: 'completed', completedAt: new Date() }
  })

  await createAuditLog(session.userId, 'UPLOAD_FILE', 'file', existingFile.id, { name: existingFile.name, size: existingFile.sizeBytes.toString() })
  syncQuotaInBackground(account.id, session.id)
  return existingFile
}

export async function handleUpload(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    logUpload('request started', { userId: req.user!.id, contentLength: req.headers['content-length'] })
    const contentType = req.headers['content-type']
    if (!contentType?.includes('multipart/form-data')) return res.status(400).json({ code: 'UPLOAD_INVALID_CONTENT_TYPE', message: 'multipart/form-data required.' })

    const busboy = Busboy({ headers: req.headers, limits: { files: 25, fileSize: env.MAX_UPLOAD_BYTES } })
    const fields: { sizeBytes?: bigint; fileName?: string; mimeType?: string; folderId?: string; targetAccountId?: string } = {}
    let batchMeta: UploadMeta[] | null = null
    let responded = false
    let fileSeen = false
    const reservedBytesByAccount = new Map<string, bigint>()
    const completed: Array<Record<string, unknown>> = []
    const failed: Array<{ fileName: string; code: string; message: string }> = []
    const pendingUploads: Array<Promise<void>> = []

    const fail = async (status: number, code: string, message: string) => {
      if (responded) return
      responded = true
      req.unpipe(busboy)
      req.resume()
      return res.status(status).json({ code, message })
    }

    const parseBatchMeta = (value: string): UploadMeta[] => batchMetaSchema.parse(JSON.parse(value))

    const metaForFile = (fieldName: string, info: { filename?: string; mimeType: string }) => {
      if (batchMeta) return batchMeta.find((item) => item.fieldName === fieldName)
      const sizeBytes = fields.sizeBytes
      if (!sizeBytes) return null
      return { fieldName, sizeBytes, fileName: fields.fileName || info.filename || 'upload', mimeType: fields.mimeType || info.mimeType || 'application/octet-stream', folderId: fields.folderId }
    }

    const uploadOne = async (
      fieldName: string,
      fileStream: NodeJS.ReadableStream,
      info: { filename?: string; mimeType: string },
      getStreamError: () => Error | null,
    ) => {
      const meta = metaForFile(fieldName, info)
      const fileName = meta?.fileName || info.filename || 'upload'
      let sessionId: string | null = null
      let s3FileId: string | null = null
      let s3ObjectKey: string | null = null
      let googleFileId: string | null = null
      let selectedAccount: Awaited<ReturnType<typeof selectAccount>> = null

      try {
        fileStream.on('limit', () => logUpload('file stream size limit reached', { fileName }))
        if (!meta?.sizeBytes || meta.sizeBytes <= 0n) {
          fileStream.resume()
          failed.push({ fileName, code: 'UPLOAD_SIZE_REQUIRED', message: 'sizeBytes field must be sent before file field.' })
          return
        }
        if (meta.sizeBytes > BigInt(env.MAX_UPLOAD_BYTES)) {
          fileStream.resume()
          failed.push({ fileName, code: 'UPLOAD_TOO_LARGE', message: 'File exceeds max upload size.' })
          return
        }

        const folderId = meta.folderId || null
        let targetAccountId: string | undefined = fields.targetAccountId || undefined
        if (folderId) {
          const folderRecord = await prisma.folder.findFirstOrThrow({ where: { id: folderId, userId: req.user!.id, deletedAt: null } })
          if (folderRecord.connectedAccountId) {
            targetAccountId = folderRecord.connectedAccountId
          }
        }

        const account = await selectAccount(req.user!.id, meta.sizeBytes, reservedBytesByAccount, targetAccountId)
        if (!account) {
          fileStream.resume()
          failed.push({ fileName, code: 'NO_ACCOUNT_WITH_ENOUGH_SPACE', message: 'No connected storage account has enough space for this upload.' })
          return
        }
        selectedAccount = account
        reservedBytesByAccount.set(account.id, (reservedBytesByAccount.get(account.id) ?? 0n) + meta.sizeBytes)

        const session = await prisma.uploadSession.create({ data: { userId: req.user!.id, targetConnectedAccountId: account.id, folderId, fileName, mimeType: meta.mimeType, sizeBytes: meta.sizeBytes, status: 'uploading' } })
        sessionId = session.id
        logUpload('file upload started', { sessionId: session.id, accountId: account.id, fileName, sizeBytes: meta.sizeBytes.toString() })

        const initialStreamError = getStreamError()
        if (initialStreamError) throw initialStreamError

        const { transform: countingStream, getBytesRead } = createByteCountingStream(meta.sizeBytes, BigInt(env.MAX_UPLOAD_BYTES))
        const bodyStream = new PassThrough()
        // The source can fail while we are still preparing provider credentials.
        // A consumer attached later will also see the stream's stored error.
        bodyStream.on('error', () => fileStream.resume())
        fileStream.on('error', (err) => bodyStream.destroy(err))
        countingStream.on('error', (err) => bodyStream.destroy(err))
        fileStream.pipe(countingStream).pipe(bodyStream)
        fileStream.resume()

        let uploadedName = fileName
        let uploadedMimeType = meta.mimeType

        if (account.provider === 's3') {
          const config = await getS3ConfigForAccount(account.id, req.user!.id)
          const provisionalFile = await prisma.file.create({
            data: { userId: req.user!.id, connectedAccountId: account.id, folderId, provider: 's3', providerFileId: 'pending', name: fileName, mimeType: meta.mimeType, sizeBytes: meta.sizeBytes, status: 'uploading' },
          })
          s3FileId = provisionalFile.id
          s3ObjectKey = buildS3ObjectKey(config, req.user!.id, provisionalFile.id, fileName)
          await uploadS3Object(config, s3ObjectKey, bodyStream, meta.mimeType)

          if (getBytesRead() !== meta.sizeBytes) {
            throw new Error('Streamed byte count did not match declared size.')
          }

          await prisma.file.update({ where: { id: provisionalFile.id }, data: { providerFileId: s3ObjectKey, status: 'active' } })
          completed.push({ ...provisionalFile, providerFileId: s3ObjectKey, status: 'active', sizeBytes: provisionalFile.sizeBytes.toString() })
          await createAuditLog(req.user!.id, 'UPLOAD_FILE', 'file', provisionalFile.id, { name: fileName, size: meta.sizeBytes.toString() })
          logUpload('s3 upload completed', { sessionId: session.id, accountId: account.id, fileName })
        } else {
          const auth = await getAuthedGoogleClient(account)
          const drive = google.drive({ version: 'v3', auth })
          const appFolderId = await ensureGoogleAppFolder(account)
          let targetParentId = appFolderId
          if (folderId) {
            const folderRecord = await prisma.folder.findFirst({ where: { id: folderId, userId: req.user!.id } })
            if (folderRecord?.providerFolderId) {
              targetParentId = folderRecord.providerFolderId
            }
          }
          const uploaded = await drive.files.create({
            requestBody: { name: fileName, parents: [targetParentId] },
            media: { mimeType: meta.mimeType, body: bodyStream },
            fields: 'id,name,mimeType,size',
          })
          googleFileId = uploaded.data.id ?? null
          uploadedName = uploaded.data.name ?? fileName
          uploadedMimeType = uploaded.data.mimeType ?? meta.mimeType

          if (getBytesRead() !== meta.sizeBytes) {
            throw new Error('Streamed byte count did not match declared size.')
          }

          const file = await prisma.file.create({
            data: { userId: req.user!.id, connectedAccountId: account.id, folderId, provider: 'google_drive', providerFileId: googleFileId ?? '', name: uploadedName, mimeType: uploadedMimeType, sizeBytes: meta.sizeBytes },
          })
          logUpload('google upload completed', { sessionId: session.id, accountId: account.id, fileName })
          completed.push({ ...file, sizeBytes: file.sizeBytes.toString() })
          await createAuditLog(req.user!.id, 'UPLOAD_FILE', 'file', file.id, { name: file.name, size: file.sizeBytes.toString() })
        }

        await prisma.uploadSession.update({ where: { id: session.id }, data: { status: 'completed', completedAt: new Date() } })
        if (account.provider === 's3') syncS3Quota(account.id).catch(() => undefined)
        else syncQuotaInBackground(account.id, session.id)
      } catch (error) {
        fileStream.resume()
        const message = error instanceof Error ? error.message : 'Upload failed'
        if (s3FileId) {
          if (s3ObjectKey && selectedAccount) {
            await deleteS3Object({ connectedAccountId: selectedAccount.id, providerFileId: s3ObjectKey } as any).catch(() => undefined)
          }
          await prisma.file.delete({ where: { id: s3FileId } }).catch(() => undefined)
        }
        if (googleFileId && selectedAccount) {
          const auth = await getAuthedGoogleClient(selectedAccount).catch(() => null)
          if (auth) {
            await google.drive({ version: 'v3', auth }).files.delete({ fileId: googleFileId }).catch(() => undefined)
          }
        }
        if (sessionId) {
          await prisma.uploadSession.update({ where: { id: sessionId }, data: { status: 'failed', errorMessage: message } }).catch(() => undefined)
        }
        logUpload('file upload failed', { fileName, message })
        failed.push({ fileName, code: message.includes('byte count') ? 'UPLOAD_SIZE_MISMATCH' : 'UPLOAD_FAILED', message })
      }
    }

    busboy.on('field', (name, value) => {
      // Listeners run outside this function's try/catch, so an uncaught throw here stops the process.
      try {
        if (name === 'sizeBytes') fields.sizeBytes = BigInt(value)
        if (name === 'fileName') fields.fileName = value
        if (name === 'mimeType') fields.mimeType = value
        if (name === 'folderId') fields.folderId = value || undefined
        if (name === 'targetAccountId') fields.targetAccountId = value || undefined
        if (name === 'filesMeta') batchMeta = parseBatchMeta(value)
      } catch {
        void fail(400, 'UPLOAD_INVALID_METADATA', 'Upload metadata is invalid.')
      }
    })

    busboy.on('file', (name, fileStream, info) => {
      fileSeen = true
      if (responded) {
        fileStream.resume()
        return
      }
      // Pause and attach error handler synchronously before any awaits in uploadOne.
      let streamError: Error | null = null
      fileStream.on('error', (err) => {
        streamError = err
      })
      fileStream.pause()
      pendingUploads.push(uploadOne(name, fileStream, info, () => streamError))
    })

    busboy.on('error', (error) => {
      logUpload('multipart parser failed', { message: error instanceof Error ? error.message : 'Unknown error' })
      if (!responded) {
        responded = true
        next(error)
      }
    })

    busboy.on('finish', () => {
      if (!responded && !fileSeen) return fail(400, 'UPLOAD_FILE_REQUIRED', 'file field required.')
      Promise.all(pendingUploads).then(() => {
        if (responded) return
        responded = true
        logUpload('response sent', { completed: completed.length, failed: failed.length })
        if (completed.length === 0) return res.status(400).json({ code: failed[0]?.code ?? 'UPLOAD_FAILED', message: failed[0]?.message ?? 'Upload failed', failed })
        if (!batchMeta && completed.length === 1 && failed.length === 0) return res.status(201).json({ file: completed[0] })
        return res.status(201).json({ files: completed, failed })
      }).catch(next)
    })

    req.on('aborted', () => {
      responded = true
      busboy.destroy(new Error('Upload cancelled.'))
    })
    req.pipe(busboy)
  } catch (error) {
    return next(error)
  }
}

uploadRouter.post('/', requireAuth, handleUpload)

// Resumable upload endpoints

// 1. Initialize resumable session
uploadRouter.post('/resumable/init', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const body = z.object({
      fileName: z.string().min(1),
      mimeType: z.string().min(1),
      sizeBytes: z.string().regex(/^\d+$/, 'sizeBytes must be a non-negative integer'),
      folderId: z.string().nullable().optional(),
      targetAccountId: z.string().nullable().optional()
    }).parse(req.body)

    const sizeBytes = BigInt(body.sizeBytes)
    if (sizeBytes <= 0n) return res.status(400).json({ code: 'UPLOAD_SIZE_REQUIRED', message: 'Valid sizeBytes required.' })
    if (sizeBytes > BigInt(env.MAX_UPLOAD_BYTES)) return res.status(400).json({ code: 'UPLOAD_TOO_LARGE', message: 'File exceeds max upload size.' })

    const folderId = body.folderId || null
    let targetAccountId = body.targetAccountId || null
    if (folderId) {
      const folderRecord = await prisma.folder.findFirstOrThrow({ where: { id: folderId, userId: req.user!.id, deletedAt: null } })
      if (folderRecord.connectedAccountId) {
        targetAccountId = folderRecord.connectedAccountId
      }
    }

    const account = await selectAccount(req.user!.id, sizeBytes, undefined, targetAccountId)
    if (!account) return res.status(400).json({ code: 'NO_ACCOUNT_WITH_ENOUGH_SPACE', message: 'No connected storage account has enough space.' })

    if (account.provider !== 'google_drive') {
      // Multipart uploads create their own session. Pin the routing choice so
      // the subsequent request doesn't advance the round-robin cursor again.
      return res.status(201).json({ provider: account.provider, targetAccountId: account.id, offset: 0 })
    }

    const auth = await getAuthedGoogleClient(account)
    const appFolderId = await ensureGoogleAppFolder(account)
    let targetParentId = appFolderId
    if (folderId) {
      const folderRecord = await prisma.folder.findFirst({ where: { id: folderId, userId: req.user!.id } })
      if (folderRecord?.providerFolderId) {
        targetParentId = folderRecord.providerFolderId
      }
    }

    // Initiate Google Drive Resumable Session
    const headers = new Headers()
    const token = await auth.getAccessToken()
    headers.set('Authorization', `Bearer ${token.token}`)
    headers.set('Content-Type', 'application/json')
    headers.set('X-Upload-Content-Type', body.mimeType)
    headers.set('X-Upload-Content-Length', sizeBytes.toString())

    const initRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: body.fileName,
        parents: [targetParentId]
      })
    })

    if (!initRes.ok) {
      const errText = await initRes.text()
      throw new Error(`Google API Init Error: ${errText}`)
    }

    const sessionUri = initRes.headers.get('location')
    if (!sessionUri) throw new Error('Google API did not return Location header.')

    const session = await prisma.uploadSession.create({
      data: {
        userId: req.user!.id,
        targetConnectedAccountId: account.id,
        folderId,
        fileName: body.fileName,
        mimeType: body.mimeType,
        sizeBytes,
        status: 'uploading',
        googleSessionUri: sessionUri
      }
    })

    return res.status(201).json({ sessionId: session.id, provider: 'google_drive', offset: 0 })
  } catch (error) {
    return next(error)
  }
})

// 2. Query/Resume resumable status
uploadRouter.get('/resumable/status/:id', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const session = await prisma.uploadSession.findFirstOrThrow({
      where: { id: String(req.params.id), userId: req.user!.id }
    })

    if (session.status === 'completed') {
      return res.json({ status: 'completed', offset: session.sizeBytes.toString() })
    }

    if (session.status !== 'uploading' || !session.googleSessionUri || !session.targetConnectedAccountId) {
      return res.json({ status: 'failed', offset: '0' })
    }

    const account = await prisma.connectedAccount.findFirstOrThrow({
      where: { id: session.targetConnectedAccountId, userId: req.user!.id, status: 'connected' }
    })
    const auth = await getAuthedGoogleClient(account)
    const token = await auth.getAccessToken()

    // Query Google Drive for uploaded offset
    const queryHeaders = new Headers()
    queryHeaders.set('Authorization', `Bearer ${token.token}`)
    queryHeaders.set('Content-Range', `bytes */${session.sizeBytes}`)

    const queryRes = await fetch(session.googleSessionUri, {
      method: 'PUT',
      redirect: 'manual',
      headers: queryHeaders
    })

    if (queryRes.status === 308) {
      return res.json({ status: 'uploading', offset: confirmedOffset(queryRes) })
    }
    if (queryRes.ok) {
      const fileMeta = await queryRes.json() as { id: string; name?: string; mimeType?: string }
      if (!fileMeta?.id) return res.status(502).json({ message: 'Missing file ID from Google Drive.' })
      await finalizeGoogleResumableUpload(session, account, fileMeta)
      return res.json({ status: 'completed', offset: session.sizeBytes.toString() })
    }
    if (queryRes.status === 404 || queryRes.status === 410) {
      await prisma.uploadSession.update({ where: { id: session.id }, data: { status: 'failed', errorMessage: 'Upload session expired.' } })
      return res.json({ status: 'failed', offset: '0' })
    }
    return res.status(502).json({ message: 'Could not confirm the upload position with Google Drive.' })
  } catch (error) {
    return next(error)
  }
})

// Google reports the last byte persisted, which may be less than the bytes sent.
function confirmedOffset(response: globalThis.Response) {
  const range = response.headers.get('range')
  if (!range) return '0'
  const match = /^bytes=0-(\d+)$/i.exec(range)
  if (!match) throw new Error('Invalid Google Drive upload range.')
  return (BigInt(match[1]) + 1n).toString()
}

// 3. Upload chunk
uploadRouter.put('/resumable/chunk/:id', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const session = await prisma.uploadSession.findFirstOrThrow({
      where: { id: String(req.params.id), userId: req.user!.id }
    })

    if (session.status !== 'uploading') {
      return res.status(409).json({ code: 'UPLOAD_SESSION_NOT_ACTIVE', message: 'Upload session is not active.' })
    }

    const rangeHeader = req.headers['content-range']
    if (!rangeHeader || typeof rangeHeader !== 'string') {
      return res.status(400).json({ code: 'MISSING_CONTENT_RANGE', message: 'Content-Range header is required.' })
    }

    // Parse Content-Range, e.g. bytes 0-5242879/10485760
    const match = rangeHeader.match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/)
    if (!match) return res.status(400).json({ code: 'INVALID_CONTENT_RANGE', message: 'Invalid Content-Range format.' })

    const startByte = BigInt(match[1])
    const endByte = BigInt(match[2])
    const totalBytes = BigInt(match[3])

    if (endByte < startByte || endByte >= totalBytes || totalBytes !== session.sizeBytes || totalBytes > BigInt(env.MAX_UPLOAD_BYTES)) {
      return res.status(400).json({ code: 'INVALID_CONTENT_RANGE', message: 'Content-Range bounds do not match upload session size.' })
    }

    if (!session.googleSessionUri || !session.targetConnectedAccountId) {
      return res.status(400).json({ code: 'UNSUPPORTED_PROVIDER', message: 'Only Google Drive resumable uploads supported.' })
    }

    const account = await prisma.connectedAccount.findFirstOrThrow({
      where: { id: session.targetConnectedAccountId, userId: req.user!.id, status: 'connected' }
    })
    const auth = await getAuthedGoogleClient(account)
    const token = await auth.getAccessToken()

    // Stream chunk body from client to Google Drive resumable URI
    const putHeaders = new Headers()
    putHeaders.set('Authorization', `Bearer ${token.token}`)
    putHeaders.set('Content-Range', rangeHeader)
    putHeaders.set('Content-Length', (endByte - startByte + 1n).toString())

    const putRes = await fetch(session.googleSessionUri, {
      method: 'PUT',
      redirect: 'manual',
      headers: putHeaders,
      body: req as any,
      duplex: 'half'
    } as any)

    if (putRes.status === 308) {
      return res.json({ status: 'uploading', offset: confirmedOffset(putRes) })
    }

    if (putRes.ok) {
      const fileMeta = await putRes.json() as { id: string; name: string; mimeType: string }
      if (!fileMeta?.id) return res.status(502).json({ message: 'Missing file ID from Google Drive.' })
      const existingFile = await finalizeGoogleResumableUpload(session, account, fileMeta)
      return res.status(201).json({ status: 'completed', file: { ...existingFile, sizeBytes: existingFile.sizeBytes.toString() } })
    }

    // A transient provider error can be resumed. Only invalidate terminal sessions.
    if (putRes.status >= 400 && putRes.status < 500 && ![408, 429].includes(putRes.status)) {
      await prisma.uploadSession.update({
        where: { id: session.id },
        data: { status: 'failed', errorMessage: `Google Drive returned ${putRes.status}.` }
      })
    }
    return res.status(502).json({ code: 'UPLOAD_FAILED', message: 'Google Drive could not accept this chunk. Retry the upload.' })
  } catch (error) {
    return next(error)
  }
})
