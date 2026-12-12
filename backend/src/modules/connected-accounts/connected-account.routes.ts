import { Router } from 'express'
import { google } from 'googleapis'
import { z } from 'zod'
import { env } from '../../config/env.js'
import { prisma } from '../../config/prisma.js'
import { getGlobalGoogleConfig } from '../google/google-config.js'
import { HttpError } from '../../utils/http-error.js'
import { requireAuth, type AuthRequest } from '../../middleware/auth.middleware.js'
import { decryptText, encryptText, hashToken, randomToken } from '../../utils/crypto.js'
import { findOrCreateGoogleUser, normalizeEmail } from '../auth/registration.js'
import { createOAuthClient, syncGoogleQuota } from '../google/google.service.js'
import { syncS3Quota, testS3Connection } from '../s3/s3.service.js'

export const connectedAccountRouter = Router()

const s3ConnectSchema = z.object({
  name: z.string().trim().min(1).max(191),
  bucket: z.string().trim().min(1).max(191),
  region: z.string().trim().min(1).max(191),
  endpoint: z.string().url().optional().or(z.literal('')),
  accessKeyId: z.string().min(1),
  secretAccessKey: z.string().min(1),
  forcePathStyle: z.boolean().optional(),
  quotaBytes: z.string().regex(/^\d+$/).optional().nullable(),
})

function isBlockedMetadataEndpoint(endpointUrl: string) {
  try {
    const parsed = new URL(endpointUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true
    const host = parsed.hostname.toLowerCase()
    return host === '169.254.169.254' || host.startsWith('169.254.') || host === 'metadata.google.internal'
  } catch {
    return true
  }
}

function makeS3ProviderAccountId(bucket: string, endpointOrRegion: string) {
  const combined = `${bucket}:${endpointOrRegion}`
  if (combined.length <= 191) return combined
  return `${bucket.slice(0, 120)}:${hashToken(endpointOrRegion).slice(0, 64)}`
}

function serializeAccount(
  { accessTokenEncrypted: _a, refreshTokenEncrypted: _r, ...account }: Record<string, unknown> & { accessTokenEncrypted?: unknown; refreshTokenEncrypted?: unknown },
  quota: { totalBytes: bigint | null; usedBytes: bigint; availableBytes: bigint | null; trashBytes: bigint | null } | null,
) {
  return {
    ...account,
    storageAccount: quota
      ? {
          ...quota,
          totalBytes: quota.totalBytes?.toString() ?? null,
          usedBytes: quota.usedBytes.toString(),
          availableBytes: quota.availableBytes?.toString() ?? null,
          trashBytes: quota.trashBytes?.toString() ?? null,
        }
      : null,
  }
}

async function syncQuotaForAccount(account: { id: string; provider: string }) {
  if (account.provider === 's3') return syncS3Quota(account.id)
  return syncGoogleQuota(account.id)
}

connectedAccountRouter.get('/', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const accounts = await prisma.connectedAccount.findMany({
      where: { userId: req.user!.id, status: 'connected' },
      include: { storageAccount: true },
      orderBy: { createdAt: 'desc' },
    })
    const missingQuota = accounts.filter((account) => !account.storageAccount?.lastSyncedAt)
    for (const account of missingQuota) await syncQuotaForAccount(account).catch(() => undefined)

    const syncedAccounts = missingQuota.length > 0
      ? await prisma.connectedAccount.findMany({
        where: { userId: req.user!.id, status: 'connected' },
        include: { storageAccount: true },
        orderBy: { createdAt: 'desc' },
      })
      : accounts

    return res.json({
      accounts: syncedAccounts.map(({ storageAccount, ...account }) => serializeAccount(account, storageAccount)),
    })
  } catch (error) {
    return next(error)
  }
})

async function createGoogleConnectUrl(req: AuthRequest) {
  const query = z.object({ providerConfigId: z.string().min(1).optional() }).parse(req.query)
  const config = query.providerConfigId
    ? await prisma.providerConfig.findFirstOrThrow({ where: { id: query.providerConfigId, OR: [{ userId: req.user!.id }, { userId: null }], provider: 'google_drive', status: 'active' } })
    : await getGlobalGoogleConfig()
  const state = randomToken()
  await prisma.oauthState.create({ data: { userId: req.user!.id, providerConfigId: config.id, flow: 'connect', stateHash: hashToken(state), expiresAt: new Date(Date.now() + 10 * 60_000) } })
  const client = createOAuthClient(config)
  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: true,
    scope: config.scopes as string[],
    state,
  })
}

connectedAccountRouter.post('/s3', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const body = s3ConnectSchema.parse(req.body)
    if (body.endpoint && isBlockedMetadataEndpoint(body.endpoint)) {
      throw new HttpError(400, 'INVALID_ENDPOINT', 'Invalid S3 endpoint URL.')
    }

    const accessKeyIdEncrypted = encryptText(body.accessKeyId)
    const secretAccessKeyEncrypted = encryptText(body.secretAccessKey)
    const forcePathStyle = body.forcePathStyle ?? Boolean(body.endpoint)
    const endpoint = body.endpoint || null

    try {
      await testS3Connection({
        bucket: body.bucket,
        region: body.region,
        endpoint,
        accessKeyIdEncrypted,
        secretAccessKeyEncrypted,
        forcePathStyle,
      })
    } catch (error) {
      console.error('S3 connection test failed:', error instanceof Error ? error.message : error)
      throw new HttpError(400, 'S3_CONNECTION_FAILED', 'Could not connect to the S3 bucket. Check the endpoint, bucket, region and credentials.')
    }

    const providerAccountId = makeS3ProviderAccountId(body.bucket, body.endpoint || body.region)
    const existingAccount = await prisma.connectedAccount.findUnique({ where: { userId_provider_providerAccountId: { userId: req.user!.id, provider: 's3', providerAccountId } } })
    const account = existingAccount
      ? await prisma.connectedAccount.update({
        where: { id: existingAccount.id },
        data: {
          providerConfigId: null,
          email: `${body.bucket} (S3)`,
          displayName: body.name,
          accessTokenEncrypted: encryptText('s3'),
          refreshTokenEncrypted: encryptText(randomToken()),
          tokenExpiresAt: new Date(Date.now() + 100 * 365 * 24 * 60 * 60 * 1000),
          scopes: [],
          status: 'connected',
        },
      })
      : await prisma.connectedAccount.create({ data: {
        userId: req.user!.id,
        providerConfigId: null,
        provider: 's3',
        providerAccountId,
        email: `${body.bucket} (S3)`,
        displayName: body.name,
        accessTokenEncrypted: encryptText('s3'),
        refreshTokenEncrypted: encryptText(randomToken()),
        tokenExpiresAt: new Date(Date.now() + 100 * 365 * 24 * 60 * 60 * 1000),
        scopes: [],
        status: 'connected',
      } })

    await prisma.s3StorageConfig.upsert({
      where: { connectedAccountId: account.id },
      create: {
        userId: req.user!.id,
        connectedAccountId: account.id,
        name: body.name,
        bucket: body.bucket,
        region: body.region,
        endpoint,
        accessKeyIdEncrypted,
        secretAccessKeyEncrypted,
        forcePathStyle,
        quotaBytes: body.quotaBytes ? BigInt(body.quotaBytes) : null,
      },
      update: {
        name: body.name,
        bucket: body.bucket,
        region: body.region,
        endpoint,
        accessKeyIdEncrypted,
        secretAccessKeyEncrypted,
        forcePathStyle,
        quotaBytes: body.quotaBytes ? BigInt(body.quotaBytes) : null,
        status: 'active',
      },
    })

    const quota = await syncS3Quota(account.id)
    return res.status(201).json({
      account: serializeAccount(account, quota),
    })
  } catch (error) {
    return next(error)
  }
})

connectedAccountRouter.get('/google/connect-url', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const url = await createGoogleConnectUrl(req)
    return res.json({ url })
  } catch (error) {
    return next(error)
  }
})

connectedAccountRouter.get('/google/connect', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const url = await createGoogleConnectUrl(req)
    return res.redirect(url)
  } catch (error) {
    return next(error)
  }
})

function errorRedirectForFlow(flow: string | undefined, reason?: string) {
  const path = flow === 'connect' ? '/google-connected' : '/google-auth'
  return `${env.FRONTEND_URL}${path}?status=error${reason ? `&reason=${encodeURIComponent(reason)}` : ''}`
}

connectedAccountRouter.get('/google/callback', async (req, res) => {
  let flow: string | undefined
  try {
    const query = z.object({ code: z.string(), state: z.string() }).parse(req.query)
    const oauthState = await prisma.oauthState.findUnique({ where: { stateHash: hashToken(query.state) }, include: { providerConfig: true } })
    flow = oauthState?.flow
    if (!oauthState) return res.redirect(errorRedirectForFlow(flow))
    const consumed = await prisma.oauthState.updateMany({
      where: { id: oauthState.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    })
    if (consumed.count !== 1) return res.redirect(errorRedirectForFlow(flow))

    const client = createOAuthClient(oauthState.providerConfig)
    const tokenResult = await client.getToken(query.code)
    const tokens = tokenResult.tokens
    if (!tokens.access_token) return res.redirect(errorRedirectForFlow(flow))
    client.setCredentials(tokens)
    const oauth2 = google.oauth2({ version: 'v2', auth: client })
    const profile = await oauth2.userinfo.get()
    const providerAccountId = profile.data.id
    const email = profile.data.email ? normalizeEmail(profile.data.email) : undefined
    if (!providerAccountId || !email) return res.redirect(errorRedirectForFlow(flow))

    if (oauthState.flow === 'login') {
      const name = profile.data.name || email.split('@')[0] || 'Google User'
      const user = await findOrCreateGoogleUser(email, name)
      if (!user) return res.redirect(errorRedirectForFlow('login', 'registration_disabled'))
      const existingAccount = await prisma.connectedAccount.findUnique({ where: { userId_provider_providerAccountId: { userId: user.id, provider: 'google_drive', providerAccountId } } })
      const refreshTokenEncrypted = tokens.refresh_token ? encryptText(tokens.refresh_token) : existingAccount?.refreshTokenEncrypted
      if (!refreshTokenEncrypted) {
        console.error('Google login failed: no refresh token received and no existing account. Has refresh_token:', !!tokens.refresh_token)
        return res.redirect(errorRedirectForFlow('login'))
      }
      const account = await prisma.connectedAccount.upsert({
        where: { userId_provider_providerAccountId: { userId: user.id, provider: 'google_drive', providerAccountId } },
        create: {
          userId: user.id,
          providerConfigId: oauthState.providerConfigId,
          provider: 'google_drive',
          providerAccountId,
          email,
          displayName: profile.data.name,
          avatarUrl: profile.data.picture,
          accessTokenEncrypted: encryptText(tokens.access_token),
          refreshTokenEncrypted,
          tokenExpiresAt: new Date(tokens.expiry_date ?? Date.now() + 3600_000),
          scopes: oauthState.providerConfig.scopes as string[],
          status: 'connected',
        },
        update: {
          providerConfigId: oauthState.providerConfigId,
          email,
          displayName: profile.data.name,
          avatarUrl: profile.data.picture,
          accessTokenEncrypted: encryptText(tokens.access_token),
          refreshTokenEncrypted,
          tokenExpiresAt: new Date(tokens.expiry_date ?? Date.now() + 3600_000),
          scopes: oauthState.providerConfig.scopes as string[],
          status: 'connected',
        },
      })
      await prisma.oauthState.update({ where: { id: oauthState.id }, data: { userId: user.id } })
      await syncGoogleQuota(account.id).catch(() => undefined)
      const handoffToken = randomToken()
      await prisma.authHandoff.create({ data: { userId: user.id, tokenHash: hashToken(handoffToken), expiresAt: new Date(Date.now() + 5 * 60_000) } })
      return res.redirect(`${env.FRONTEND_URL}/google-auth?token=${handoffToken}`)
    }

    if (oauthState.flow !== 'connect' || !oauthState.userId) return res.redirect(errorRedirectForFlow(flow))
    const existingAccount = await prisma.connectedAccount.findUnique({ where: { userId_provider_providerAccountId: { userId: oauthState.userId, provider: 'google_drive', providerAccountId } } })
    const refreshTokenEncrypted = tokens.refresh_token ? encryptText(tokens.refresh_token) : existingAccount?.refreshTokenEncrypted
    if (!refreshTokenEncrypted) return res.redirect(errorRedirectForFlow('connect'))

    const account = await prisma.connectedAccount.upsert({
      where: { userId_provider_providerAccountId: { userId: oauthState.userId, provider: 'google_drive', providerAccountId } },
      create: {
        userId: oauthState.userId,
        providerConfigId: oauthState.providerConfigId,
        provider: 'google_drive',
        providerAccountId,
        email,
        displayName: profile.data.name,
        avatarUrl: profile.data.picture,
        accessTokenEncrypted: encryptText(tokens.access_token),
        refreshTokenEncrypted,
        tokenExpiresAt: new Date(tokens.expiry_date ?? Date.now() + 3600_000),
        scopes: oauthState.providerConfig.scopes as string[],
        status: 'connected',
      },
      update: {
        providerConfigId: oauthState.providerConfigId,
        email,
        displayName: profile.data.name,
        avatarUrl: profile.data.picture,
        accessTokenEncrypted: encryptText(tokens.access_token),
        refreshTokenEncrypted,
        tokenExpiresAt: new Date(tokens.expiry_date ?? Date.now() + 3600_000),
        scopes: oauthState.providerConfig.scopes as string[],
        status: 'connected',
      },
    })
    await syncGoogleQuota(account.id).catch(() => undefined)
    return res.redirect(`${env.FRONTEND_URL}/google-connected?status=success`)
  } catch (error) {
    console.error('Google OAuth callback failed:', error)
    return res.redirect(errorRedirectForFlow(flow))
  }
})

connectedAccountRouter.post('/:id/sync-quota', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const accountId = String(req.params.id)
    const account = await prisma.connectedAccount.findFirstOrThrow({ where: { id: accountId, userId: req.user!.id, status: 'connected' } })
    const quota = await syncQuotaForAccount(account)
    return res.json({
      quota: {
        ...quota,
        totalBytes: quota.totalBytes?.toString() ?? null,
        usedBytes: quota.usedBytes.toString(),
        availableBytes: quota.availableBytes?.toString() ?? null,
        trashBytes: quota.trashBytes?.toString() ?? null,
      },
    })
  } catch (error) {
    return next(error)
  }
})

connectedAccountRouter.delete('/:id', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const accountId = String(req.params.id)
    const account = await prisma.connectedAccount.findFirst({ where: { id: accountId, userId: req.user!.id } })
    if (!account) return res.status(404).json({ code: 'ACCOUNT_NOT_FOUND', message: 'Connected account not found.' })
    await prisma.$transaction([
      prisma.connectedAccount.update({
        where: { id: account.id },
        data: {
          status: 'disconnected',
          accessTokenEncrypted: encryptText(''),
          refreshTokenEncrypted: encryptText(''),
        },
      }),
      prisma.s3StorageConfig.updateMany({
        where: { connectedAccountId: account.id },
        data: {
          status: 'disabled',
          accessKeyIdEncrypted: encryptText(''),
          secretAccessKeyEncrypted: encryptText(''),
        },
      }),
    ])
    return res.json({ status: 'ok' })
  } catch (error) {
    return next(error)
  }
})
