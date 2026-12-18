import { Router } from 'express'
import { exec, spawn } from 'child_process'
import path from 'path'
import fs from 'fs'
import { z } from 'zod'
import { requireAdmin, requireAuth } from '../../middleware/auth.middleware.js'
import { prisma } from '../../config/prisma.js'
import { decryptText, encryptText } from '../../utils/crypto.js'
import Busboy from 'busboy'

const googleConfigSchema = z.object({
  clientId: z.string().trim().min(1, 'Client ID is required.'),
  clientSecret: z.string().trim().optional(),
  redirectUri: z.string().trim().url('Redirect URI must be a valid URL.').optional().or(z.literal('')),
})

export const systemRouter = Router()

// Everything under /system changes or exposes instance-wide state, so it is admin-only.
systemRouter.use(requireAuth, requireAdmin)


systemRouter.post('/update', (req, res, next) => {
  const projectRoot = path.resolve(process.cwd(), '..')
  const updateScript = path.join(projectRoot, 'update.sh')

  // Check if git is installed
  exec('git --version', (gitError) => {
    if (gitError) {
      return res.status(400).json({
        code: 'GIT_NOT_FOUND',
        message: 'Git is not installed inside this container. Update by running git pull and docker compose up -d --build on the host.'
      })
    }

    if (fs.existsSync(updateScript)) {
      try {
        // Clear old update log to prevent race conditions on frontend polling
        const logFile = path.join(projectRoot, 'update.log')
        fs.writeFileSync(logFile, 'Initiating update...\n')

        const child = spawn('bash', ['update.sh'], {
          cwd: projectRoot,
          detached: true,
          stdio: 'ignore'
        })
        child.on('error', (spawnErr) => {
          console.error('Failed to spawn update.sh:', spawnErr)
        })
        child.unref()

        return res.json({
          status: 'success',
          message: 'System update initiated. Rebuilding and restarting backend & frontend in the background. Please wait ~1 minute and refresh the page.'
        })
      } catch (err: any) {
        return res.status(500).json({
          code: 'UPDATE_FAILED',
          message: 'Failed to start update script.',
          error: err.message
        })
      }
    } else {
      // Fallback to simple git pull if update.sh doesn't exist
      exec('git pull', { cwd: projectRoot }, (error, stdout, stderr) => {
        if (error) {
          console.error('System update failed:', error)
          return res.status(500).json({
            code: 'UPDATE_FAILED',
            message: 'Failed to run git pull. Make sure git is installed and configured.',
            error: error.message,
            stderr
          })
        }

        console.log('System update stdout:', stdout)
        if (stderr) {
          console.warn('System update stderr:', stderr)
        }

        return res.json({
          status: 'success',
          message: 'System code updated successfully. Dev servers will auto-restart.',
          stdout,
          stderr
        })
      })
    }
  })
})

systemRouter.get('/update-log', (req, res) => {
  const projectRoot = path.resolve(process.cwd(), '..')
  const logFile = path.join(projectRoot, 'update.log')

  if (!fs.existsSync(logFile)) {
    return res.json({
      log: 'No update history found.'
    })
  }

  try {
    const logContent = fs.readFileSync(logFile, 'utf8')
    return res.json({
      log: logContent
    })
  } catch (error: any) {
    return res.status(500).json({
      code: 'READ_LOG_FAILED',
      message: 'Failed to read update log file.',
      error: error.message
    })
  }
})

systemRouter.get('/google-config', async (req, res, next) => {
  try {
    const config = await prisma.providerConfig.findFirst({
      where: { userId: null, provider: 'google_drive', status: 'active' },
      orderBy: { createdAt: 'desc' }
    })

    const defaultRedirect = `${req.protocol}://${req.get('host')}/connected-accounts/google/callback`

    if (!config) {
      return res.json({
        exists: false,
        defaultRedirectUri: defaultRedirect
      })
    }

    let clientId = ''
    try {
      clientId = decryptText(config.clientIdEncrypted)
    } catch {
      clientId = ''
    }

    return res.json({
      exists: true,
      clientId,
      redirectUri: config.redirectUri,
      hasSecret: !!config.clientSecretEncrypted,
      defaultRedirectUri: defaultRedirect
    })
  } catch (error) {
    return next(error)
  }
})

systemRouter.post('/google-config', async (req, res, next) => {
  try {
    const parsed = googleConfigSchema.parse(req.body)
    const defaultRedirect = `${req.protocol}://${req.get('host')}/connected-accounts/google/callback`
    const finalRedirectUri = parsed.redirectUri || defaultRedirect

    const scopes = [
      'https://www.googleapis.com/auth/drive',
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/userinfo.profile',
    ]

    let finalSecret = parsed.clientSecret
    if (!finalSecret) {
      const existingConfig = await prisma.providerConfig.findFirst({
        where: { userId: null, provider: 'google_drive' },
        orderBy: { createdAt: 'desc' }
      })
      if (existingConfig) {
        try {
          finalSecret = decryptText(existingConfig.clientSecretEncrypted)
        } catch {
          // ignore
        }
      }
    }

    if (!finalSecret) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'Client Secret is required for first-time setup.' })
    }

    const config = await prisma.$transaction(async (tx) => {
      await tx.providerConfig.updateMany({
        where: { userId: null, provider: 'google_drive', status: 'active' },
        data: { status: 'disabled' }
      })
      return tx.providerConfig.create({
        data: {
          userId: null,
          provider: 'google_drive',
          clientIdEncrypted: encryptText(parsed.clientId),
          clientSecretEncrypted: encryptText(finalSecret),
          redirectUri: finalRedirectUri,
          scopes,
          status: 'active'
        }
      })
    })

    return res.status(201).json({
      status: 'success',
      message: 'Global Google OAuth configuration updated successfully.',
      id: config.id
    })
  } catch (error) {
    return next(error)
  }
})

systemRouter.get('/backup', (req, res, next) => {
  try {
    const dbPath = getDatabaseFilePath()
    if (!dbPath) {
      return res.status(501).json({ code: 'UNSUPPORTED_DATABASE', message: 'File backup is only supported for SQLite databases. Use pg_dump for PostgreSQL.' })
    }
    if (!fs.existsSync(dbPath)) {
      return res.status(404).json({ code: 'NOT_FOUND', message: 'Database file not found.' })
    }
    res.setHeader('Content-Disposition', 'attachment; filename=nanodrive-backup.db')
    res.setHeader('Content-Type', 'application/octet-stream')
    const fileStream = fs.createReadStream(dbPath)
    fileStream.on('error', (err) => {
      if (!res.headersSent) next(err)
      else res.destroy(err)
    })
    return fileStream.pipe(res)
  } catch (error) {
    return next(error)
  }
})

systemRouter.post('/restore', (req, res, next) => {
  try {
    const dbPath = getDatabaseFilePath()
    if (!dbPath) {
      return res.status(501).json({ code: 'UNSUPPORTED_DATABASE', message: 'File restore is only supported for SQLite databases. Use pg_restore or psql for PostgreSQL.' })
    }
    const contentType = req.headers['content-type']
    if (!contentType?.includes('multipart/form-data')) {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'multipart/form-data required.' })
    }

    const busboy = Busboy({ headers: req.headers, limits: { files: 1, fileSize: 512 * 1024 * 1024 } })
    let fileReceived = false

    busboy.on('file', (name, fileStream, info) => {
      fileReceived = true
      const tempDbPath = dbPath + '.tmp'
      const writeStream = fs.createWriteStream(tempDbPath)

      fileStream.on('error', (err) => {
        writeStream.destroy()
        if (!res.headersSent) next(err)
      })

      fileStream.pipe(writeStream)

      writeStream.on('finish', async () => {
        try {
          await prisma.$disconnect()
          fs.renameSync(tempDbPath, dbPath)

          if (!res.headersSent) {
            res.json({
              status: 'success',
              message: 'Database restored successfully. Server will restart in 2 seconds.'
            })
          }

          setTimeout(() => {
            console.log('Database restored. Exiting to allow process manager restart.')
            process.exit(0)
          }, 2000)
        } catch (err: any) {
          if (fs.existsSync(tempDbPath)) {
            try { fs.unlinkSync(tempDbPath) } catch {}
          }
          console.error('Failed to restore database:', err)
          if (!res.headersSent) {
            res.status(500).json({
              code: 'RESTORE_FAILED',
              message: 'Failed to restore database.',
              error: err.message
            })
          }
        }
      })

      writeStream.on('error', (err) => {
        if (fs.existsSync(tempDbPath)) {
          try { fs.unlinkSync(tempDbPath) } catch {}
        }
        console.error('Write error on temp DB:', err)
        if (!res.headersSent) {
          res.status(500).json({
            code: 'WRITE_ERROR',
            message: 'Failed to write temporary database file.',
            error: err.message
          })
        }
      })
    })

    busboy.on('error', (err) => {
      console.error('Busboy error:', err)
      if (!res.headersSent) {
        next(err)
      }
    })

    busboy.on('finish', () => {
      if (!fileReceived && !res.headersSent) {
        return res.status(400).json({ code: 'BAD_REQUEST', message: 'No file uploaded.' })
      }
    })

    req.pipe(busboy)
  } catch (error) {
    return next(error)
  }
})

function getDatabaseFilePath(): string | null {
  const dbUrl = process.env.DATABASE_URL || ''
  if (!dbUrl.startsWith('sqlite:') && !dbUrl.startsWith('file:')) {
    return null
  }
  let cleanPath = dbUrl.replace(/^(sqlite|file):/, '')

  if (cleanPath.includes('?')) {
    cleanPath = cleanPath.split('?')[0]
  }

  if (!path.isAbsolute(cleanPath)) {
    let baseDir = path.resolve(process.cwd(), 'prisma')
    if (!fs.existsSync(baseDir)) {
      baseDir = path.resolve(process.cwd(), 'backend', 'prisma')
    }
    if (!fs.existsSync(baseDir)) {
      baseDir = path.resolve(process.cwd(), '..', 'backend', 'prisma')
    }
    return path.resolve(baseDir, cleanPath)
  }

  return cleanPath
}
