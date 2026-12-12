import type { Prisma } from '@prisma/client'
import { prisma } from '../config/prisma.js'

function sanitizeJsonValue(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined
  return JSON.parse(
    JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? item.toString() : item)),
  ) as Prisma.InputJsonValue
}

export async function createAuditLog(userId: string, action: string, entityType: string, entityId?: string, metadata?: unknown) {
  try {
    await prisma.auditLog.create({
      data: {
        userId,
        action,
        entityType,
        entityId,
        metadata: sanitizeJsonValue(metadata),
      },
    })
  } catch (error) {
    console.error('Failed to create audit log:', error)
  }
}
