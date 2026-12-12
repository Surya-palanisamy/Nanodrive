import { prisma } from '../../config/prisma.js'
import { env } from '../../config/env.js'
import { randomToken } from '../../utils/crypto.js'
import { hashPassword } from '../../utils/password.js'
import { HttpError } from '../../utils/http-error.js'

export type UserRole = 'admin' | 'user'

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase()
}

async function hasNoUsers() {
  return (await prisma.user.count()) === 0
}

// The first account can always be created so a fresh install can be set up,
// even when ALLOW_REGISTRATION=false.
export async function isRegistrationOpen() {
  return env.ALLOW_REGISTRATION || hasNoUsers()
}

async function withUserCreationLock<T>(fn: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT GET_LOCK('nanodrive_user_create', 10)`
    try {
      return await fn(tx)
    } finally {
      await tx.$queryRaw`SELECT RELEASE_LOCK('nanodrive_user_create')`.catch(() => undefined)
    }
  })
}

// Only the very first account on an instance becomes the admin. Existing installs get
// their oldest account promoted by the user_roles migration; use `npm run user:set-role`
// to change it afterwards.
export async function createRegisteredUser(input: { email: string; name: string; passwordHash: string }) {
  const email = normalizeEmail(input.email)
  return withUserCreationLock(async (tx) => {
    const userCount = await tx.user.count()
    const open = env.ALLOW_REGISTRATION || userCount === 0
    if (!open) throw new HttpError(403, 'REGISTRATION_DISABLED', 'Registration is disabled on this server.')
    const existing = await tx.user.findUnique({ where: { email } })
    if (existing) throw new HttpError(409, 'AUTH_EMAIL_TAKEN', 'Email already registered.')
    const role: UserRole = userCount === 0 ? 'admin' : 'user'
    return tx.user.create({ data: { email, name: input.name, passwordHash: input.passwordHash, role } })
  })
}

// Google sign-in for an existing email logs into that account. A new email creates an
// account only while registration is open; otherwise this returns null.
export async function findOrCreateGoogleUser(rawEmail: string, name: string) {
  const email = normalizeEmail(rawEmail)
  const passwordHash = await hashPassword(randomToken(32))
  return withUserCreationLock(async (tx) => {
    const existing = await tx.user.findUnique({ where: { email } })
    if (existing) {
      if (existing.status !== 'active') throw new HttpError(403, 'AUTH_ACCOUNT_DISABLED', 'Account is disabled.')
      return tx.user.update({ where: { id: existing.id }, data: { name } })
    }
    const userCount = await tx.user.count()
    if (!env.ALLOW_REGISTRATION && userCount > 0) return null
    const role: UserRole = userCount === 0 ? 'admin' : 'user'
    return tx.user.create({ data: { email, name, passwordHash, role } })
  })
}
