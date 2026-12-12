import { Router } from 'express'
import { google } from 'googleapis'
import { z } from 'zod'
import { prisma } from '../../config/prisma.js'
import { requireAuth, type AuthRequest } from '../../middleware/auth.middleware.js'
import { getAuthedGoogleClient, ensureGoogleAppFolder } from '../google/google.service.js'
import { createAuditLog } from '../../utils/audit.js'

export const folderRouter = Router()
folderRouter.use(requireAuth)

const defaultFolderColor = '#3b82f6'
const defaultFolderIconUrl = 'https://api.iconify.design/lucide:folder.svg'
const iconUrlSchema = z.string().url().startsWith('https://api.iconify.design/lucide:').max(2048)
const colorSchema = z.string().regex(/^(#[0-9a-fA-F]{6}|text-[a-z]+-[0-9]+)$/).max(64)

const createSchema = z.object({
  name: z.string().min(1).max(255),
  color: colorSchema.optional(),
  iconUrl: iconUrlSchema.nullable().optional(),
  parentId: z.string().nullable().optional().transform((v) => (v === '' ? null : v)),
})

function serializeFolder(folder: { id: string; name: string; color: string; iconUrl?: string | null; parentId?: string | null; providerFolderId?: string | null; createdAt: Date; updatedAt: Date }) {
  return { ...folder, providerFolderId: folder.providerFolderId ?? null, createdAt: folder.createdAt.toISOString(), updatedAt: folder.updatedAt.toISOString() }
}

function sortFoldersTopologically<T extends { id: string; parentId: string | null }>(folders: T[]): T[] {
  const byId = new Map(folders.map((f) => [f.id, f]))
  const depthCache = new Map<string, number>()
  const visiting = new Set<string>()

  function getDepth(id: string): number {
    if (depthCache.has(id)) return depthCache.get(id)!
    if (visiting.has(id)) return 0
    visiting.add(id)
    const folder = byId.get(id)
    const depth = folder?.parentId && byId.has(folder.parentId) ? getDepth(folder.parentId) + 1 : 0
    visiting.delete(id)
    depthCache.set(id, depth)
    return depth
  }

  return [...folders].sort((a, b) => getDepth(a.id) - getDepth(b.id))
}

async function ensureProviderFolderIds(
  folders: Array<{ id: string; name: string; parentId: string | null; providerFolderId: string | null }>,
  userId: string
) {
  const foldersWithoutId = sortFoldersTopologically(folders.filter((f) => !f.providerFolderId))
  if (foldersWithoutId.length === 0) return

  const googleAccounts = await prisma.connectedAccount.findMany({
    where: { userId, provider: 'google_drive', status: 'connected' },
    orderBy: { createdAt: 'asc' },
  })
  if (googleAccounts.length === 0) return

  const accountById = new Map(googleAccounts.map((a) => [a.id, a]))
  const defaultAccount = googleAccounts[0]
  const folderMap = new Map(folders.map((f) => [f.id, f]))

  for (const folder of foldersWithoutId) {
    try {
      let parentFolder: { id: string; providerFolderId: string | null; connectedAccountId: string | null } | null = null
      if (folder.parentId) {
        const cachedParent = folderMap.get(folder.parentId)
        const dbParent = await prisma.folder.findFirst({
          where: { id: folder.parentId, userId },
          select: { id: true, providerFolderId: true, connectedAccountId: true },
        })
        if (dbParent) {
          parentFolder = {
            id: dbParent.id,
            providerFolderId: cachedParent?.providerFolderId ?? dbParent.providerFolderId,
            connectedAccountId: dbParent.connectedAccountId,
          }
        }
      }

      const targetAccount = (parentFolder?.connectedAccountId ? accountById.get(parentFolder.connectedAccountId) : undefined) ?? defaultAccount
      const auth = await getAuthedGoogleClient(targetAccount)
      const drive = google.drive({ version: 'v3', auth })
      const appFolderId = await ensureGoogleAppFolder(targetAccount)

      const parentGoogleId = (parentFolder?.providerFolderId && (!parentFolder.connectedAccountId || parentFolder.connectedAccountId === targetAccount.id))
        ? parentFolder.providerFolderId
        : appFolderId

      const driveFolder = await drive.files.create({
        requestBody: {
          name: folder.name,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parentGoogleId]
        },
        fields: 'id'
      })

      const gId = driveFolder.data.id ?? null
      if (gId) {
        await prisma.folder.update({
          where: { id: folder.id },
          data: { providerFolderId: gId, connectedAccountId: targetAccount.id }
        })
        folder.providerFolderId = gId
      }
    } catch (error) {
      console.error(`Failed self-healing for folder ${folder.id}:`, error)
    }
  }
}

folderRouter.get('/', async (req: AuthRequest, res, next) => {
  try {
    const query = z.object({
      parentId: z.string().nullable().optional().transform((v) => (v === '' ? null : v)),
      all: z.string().optional(),
    }).parse(req.query)
    const folders = await prisma.folder.findMany({
      where: { userId: req.user!.id, deletedAt: null, ...(query.all === '1' ? {} : { parentId: query.parentId ?? null }) },
      select: { id: true, name: true, color: true, iconUrl: true, parentId: true, providerFolderId: true, createdAt: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
    })
    await ensureProviderFolderIds(folders, req.user!.id)
    return res.json({ folders: folders.map(serializeFolder) })
  } catch (error) {
    return next(error)
  }
})

folderRouter.get('/recent', async (req: AuthRequest, res, next) => {
  try {
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(4).default(4) }).parse(req.query)
    const folders = await prisma.folder.findMany({
      where: { userId: req.user!.id, deletedAt: null },
      select: { id: true, name: true, color: true, iconUrl: true, parentId: true, providerFolderId: true, createdAt: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
      take: limit,
    })
    await ensureProviderFolderIds(folders, req.user!.id)
    return res.json({ folders: folders.map(serializeFolder) })
  } catch (error) {
    return next(error)
  }
})

folderRouter.post('/', async (req: AuthRequest, res, next) => {
  try {
    const body = createSchema.parse(req.body)
    let parentFolder = null
    if (body.parentId) {
      parentFolder = await prisma.folder.findFirstOrThrow({
        where: { id: body.parentId, userId: req.user!.id, deletedAt: null }
      })
    }

    const connectedAccount = (parentFolder?.connectedAccountId
      ? await prisma.connectedAccount.findFirst({ where: { id: parentFolder.connectedAccountId, userId: req.user!.id, provider: 'google_drive', status: 'connected' } })
      : null)
      ?? await prisma.connectedAccount.findFirst({
        where: { userId: req.user!.id, provider: 'google_drive', status: 'connected' },
        orderBy: { createdAt: 'asc' },
      })

    let providerFolderId: string | null = null
    if (connectedAccount) {
      try {
        const auth = await getAuthedGoogleClient(connectedAccount)
        const drive = google.drive({ version: 'v3', auth })

        let googleParentId = await ensureGoogleAppFolder(connectedAccount)
        if (parentFolder?.providerFolderId && (!parentFolder.connectedAccountId || parentFolder.connectedAccountId === connectedAccount.id)) {
          googleParentId = parentFolder.providerFolderId
        }

        const driveFolder = await drive.files.create({
          requestBody: {
            name: body.name,
            mimeType: 'application/vnd.google-apps.folder',
            parents: [googleParentId]
          },
          fields: 'id'
        })
        providerFolderId = driveFolder.data.id ?? null
      } catch (error) {
        console.error('Failed to create folder on Google Drive:', error)
      }
    }

    const folder = await prisma.folder.create({
      data: {
        userId: req.user!.id,
        name: body.name,
        color: body.color ?? defaultFolderColor,
        iconUrl: body.iconUrl ?? defaultFolderIconUrl,
        parentId: body.parentId ?? null,
        providerFolderId,
        connectedAccountId: connectedAccount?.id ?? null
      },
      select: { id: true, name: true, color: true, iconUrl: true, parentId: true, providerFolderId: true, createdAt: true, updatedAt: true },
    })
    await createAuditLog(req.user!.id, 'CREATE_FOLDER', 'folder', folder.id, { name: folder.name })
    return res.status(201).json({ folder: serializeFolder(folder) })
  } catch (error) {
    return next(error)
  }
})

folderRouter.patch('/:id', async (req: AuthRequest, res, next) => {
  try {
    const body = createSchema.partial().parse(req.body)
    const folderId = String(req.params.id)
    if (body.parentId === folderId) return res.status(400).json({ code: 'FOLDER_INVALID_PARENT', message: 'Folder cannot be moved into itself.' })

    const folderRecord = await prisma.folder.findFirstOrThrow({
      where: { id: folderId, userId: req.user!.id, deletedAt: null },
      include: { connectedAccount: true }
    })

    if (body.parentId) {
      await prisma.folder.findFirstOrThrow({ where: { id: body.parentId, userId: req.user!.id, deletedAt: null } })
      const folders = await prisma.folder.findMany({ where: { userId: req.user!.id, deletedAt: null }, select: { id: true, parentId: true } })
      const descendantIds = new Set<string>([folderId])
      let changed = true
      while (changed) {
        changed = false
        for (const folder of folders) {
          if (folder.parentId && descendantIds.has(folder.parentId) && !descendantIds.has(folder.id)) {
            descendantIds.add(folder.id)
            changed = true
          }
        }
      }
      if (descendantIds.has(body.parentId)) return res.status(400).json({ code: 'FOLDER_INVALID_PARENT', message: 'Folder cannot be moved into itself or a child folder.' })
    }

    // Update name on Google Drive if changed
    if (body.name && folderRecord.providerFolderId && folderRecord.connectedAccount?.status === 'connected') {
      try {
        const auth = await getAuthedGoogleClient(folderRecord.connectedAccount)
        const drive = google.drive({ version: 'v3', auth })
        await drive.files.update({
          fileId: folderRecord.providerFolderId,
          requestBody: { name: body.name }
        })
      } catch (error) {
        console.error('Failed to rename folder on Google Drive:', error)
      }
    }

    // Update parent on Google Drive if moved
    if (body.parentId !== undefined && folderRecord.providerFolderId && folderRecord.connectedAccount?.status === 'connected') {
      try {
        const auth = await getAuthedGoogleClient(folderRecord.connectedAccount)
        const drive = google.drive({ version: 'v3', auth })

        let newGoogleParentId = await ensureGoogleAppFolder(folderRecord.connectedAccount)
        if (body.parentId) {
          const newParent = await prisma.folder.findFirst({ where: { id: body.parentId, userId: req.user!.id } })
          if (newParent?.providerFolderId && newParent.connectedAccountId === folderRecord.connectedAccountId) {
            newGoogleParentId = newParent.providerFolderId
          }
        }

        const fileInfo = await drive.files.get({ fileId: folderRecord.providerFolderId, fields: 'parents' })
        const previousParents = fileInfo.data.parents?.join(',')

        await drive.files.update({
          fileId: folderRecord.providerFolderId,
          addParents: newGoogleParentId,
          removeParents: previousParents,
          fields: 'id, parents'
        })
      } catch (error) {
        console.error('Failed to move folder on Google Drive:', error)
      }
    }

    const folder = await prisma.folder.updateMany({
      where: { id: folderId, userId: req.user!.id, deletedAt: null },
      data: { ...(body.name ? { name: body.name } : {}), ...(body.color ? { color: body.color } : {}), ...(body.iconUrl !== undefined ? { iconUrl: body.iconUrl } : {}), ...(body.parentId !== undefined ? { parentId: body.parentId } : {}) },
    })
    if (folder.count === 0) return res.status(404).json({ code: 'FOLDER_NOT_FOUND', message: 'Folder not found.' })
    const updated = await prisma.folder.findFirstOrThrow({
      where: { id: folderId, userId: req.user!.id },
      select: { id: true, name: true, color: true, iconUrl: true, parentId: true, providerFolderId: true, createdAt: true, updatedAt: true },
    })
    await createAuditLog(req.user!.id, 'UPDATE_FOLDER', 'folder', updated.id, { name: updated.name, updates: body })
    return res.json({ folder: serializeFolder(updated) })
  } catch (error) {
    return next(error)
  }
})

folderRouter.delete('/:id', async (req: AuthRequest, res, next) => {
  try {
    const rootId = String(req.params.id)
    const root = await prisma.folder.findFirstOrThrow({ where: { id: rootId, userId: req.user!.id, deletedAt: null } })
    const folders = await prisma.folder.findMany({ where: { userId: req.user!.id, deletedAt: null }, select: { id: true, parentId: true } })
    const folderIds = new Set<string>([root.id])
    let changed = true
    while (changed) {
      changed = false
      for (const folder of folders) {
        if (folder.parentId && folderIds.has(folder.parentId) && !folderIds.has(folder.id)) {
          folderIds.add(folder.id)
          changed = true
        }
      }
    }

    // Same as trashing a single file: only the database changes here. Provider copies stay
    // until the user deletes them permanently from Trash, so this can always be undone.
    const deletedAt = new Date()
    await prisma.$transaction([
      prisma.file.updateMany({ where: { userId: req.user!.id, status: 'active', folderId: { in: [...folderIds] } }, data: { status: 'deleted', deletedAt } }),
      prisma.folder.updateMany({ where: { id: { in: [...folderIds] }, userId: req.user!.id }, data: { deletedAt } }),
    ])

    await createAuditLog(req.user!.id, 'DELETE_FOLDER', 'folder', root.id, { name: root.name })
    return res.json({ status: 'ok' })
  } catch (error) {
    return next(error)
  }
})
