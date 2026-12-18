// Run with NANODRIVE_TEST_DATABASE_URL pointing at a migrated, disposable PostgreSQL database:
// node --import tsx --test tests/file-management.test.ts
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'

const database = process.env.NANODRIVE_TEST_DATABASE_URL
test('File management', { skip: !database }, async t => {
  process.env.DATABASE_URL = database
  process.env.JWT_ACCESS_SECRET = randomUUID()
  process.env.TOKEN_ENCRYPTION_KEY = randomUUID()
  process.env.FRONTEND_URL = 'http://localhost'
  const { app } = await import('../src/app.js')
  const { prisma } = await import('../src/config/prisma.js')
  const { signAccessToken } = await import('../src/utils/jwt.js')
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port
  const userId = randomUUID()
  t.after(async () => {
    server.close()
    await prisma.auditLog.deleteMany({ where: { userId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  })
  const accountId = randomUUID()
  const sessionId = randomUUID()
  await prisma.user.create({ data: {
    id: userId, email: userId + '@example.org', name: 'Test', passwordHash: 'unused',
    sessions: { create: { id: sessionId, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60000) } },
    connectedAccounts: { create: { id: accountId, provider: 's3', providerAccountId: 'test', email: 'test@example.org', scopes: [] } },
  } })
  const token = signAccessToken({ sub: userId, sid: sessionId })
  async function request(path: string, method = 'GET', body?: unknown, status = 200) {
    const response = await fetch(base + path, {
      method, body: JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    })
    const data = await response.json()
    assert.equal(response.status, status, method + ' ' + path + ' ' + (data.message ?? ''))
    return data
  }
  function createFile(name: string, mimeType: string) {
    return prisma.file.create({ data: { userId, connectedAccountId: accountId, provider: 's3', providerFileId: randomUUID(), name, mimeType, sizeBytes: 10n } })
  }
  const photo = await createFile('25%_sale.avif', 'image/avif')
  const movie = await createFile('25fps.mkv', 'video/x-matroska')
  const document = await createFile('Budget.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  const listIds = async (query: string) => (await request('/files?' + query)).files.map((f: { id: string }) => f.id)

  await t.test('search treats SQL wildcard characters as literal text', async () => {
    assert.deepEqual(await listIds('q=%25'), [photo.id])
    assert.deepEqual(await listIds('q=_'), [photo.id])
  })
  await t.test('file type filters match modern formats', async () => {
    assert.deepEqual(await listIds('kind=image'), [photo.id])
    assert.deepEqual(await listIds('kind=video'), [movie.id])
    assert.deepEqual(await listIds('kind=doc'), [document.id])
  })
  await t.test('sharing a file with a legacy hash-only link returns a usable URL', async () => {
    await prisma.fileShare.create({ data: { userId, fileId: photo.id, tokenHash: randomUUID() } })
    const share = await request('/files/' + photo.id + '/share', 'POST', {}, 201)
    const path = new URL(share.url).pathname
    assert.equal((await request(path)).file.id, photo.id)
    assert.equal((await request('/files/' + photo.id + '/share', 'POST', {})).shareId, share.shareId)
  })
  await t.test('moving into a descendant is rejected even with mixed-case UUIDs', async () => {
    const { folder: parent } = await request('/folders', 'POST', { name: 'Parent' }, 201)
    const { folder: child } = await request('/folders', 'POST', { name: 'Child', parentId: parent.id }, 201)
    await request('/folders/' + parent.id, 'PATCH', { parentId: child.id.toUpperCase() }, 400)
  })
  await t.test('simultaneous opposite moves cannot introduce a cycle', async () => {
    const { folder: left } = await request('/folders', 'POST', { name: 'Left' }, 201)
    const { folder: right } = await request('/folders', 'POST', { name: 'Right' }, 201)
    const move = async (id: string, parentId: string) => {
      const response = await fetch(base + '/folders/' + id, {
        method: 'PATCH', body: JSON.stringify({ parentId }),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      })
      const result = await response.json()
      return result.code ?? response.status
    }
    const results = await Promise.all([move(left.id, right.id), move(right.id, left.id)])
    assert.deepEqual(results.sort(), [200, 'FOLDER_INVALID_PARENT'])
  })
  await t.test('nested folder deletion and restoring archived or trashed files to root', async () => {
    const { folder: root } = await request('/folders', 'POST', { name: 'Folder' }, 201)
    const { folder: child } = await request('/folders', 'POST', { name: 'Nested', parentId: root.id }, 201)
    const fileIds = [photo.id, movie.id]
    await request('/files/batch', 'PATCH', { fileIds, folderId: child.id.toUpperCase() })
    await request('/files/batch/archive', 'POST', { fileIds: [movie.id] })
    await request('/folders/' + root.id, 'DELETE')
    await request('/files/' + document.id, 'PATCH', { folderId: child.id }, 404)
    assert.deepEqual((await request('/files/batch/restore', 'POST', { fileIds })).restoredIds, [photo.id])
    assert.deepEqual((await request('/files/batch/unarchive', 'POST', { fileIds })).restoredIds, [movie.id])
    for (const id of fileIds) assert.equal((await request('/files/' + id)).file.folderId, null)
  })
  await t.test('round-robin S3 routing selects one account per request without orphaned upload sessions', async () => {
    const second = randomUUID()
    await prisma.connectedAccount.create({ data: {
      id: second, userId, provider: 's3', providerAccountId: 'backup', email: 'backup@example.org', scopes: [],
    } })
    await prisma.storageAccount.createMany({ data: [accountId, second].map(connectedAccountId => ({
      connectedAccountId, availableBytes: 1000n, lastSyncedAt: new Date(),
    })) })
    await prisma.uploadRoutingPolicy.create({ data: { userId, mode: 'round_robin', priorityAccountIds: [accountId, second] } })
    const init = () => request('/uploads/resumable/init', 'POST', {
      fileName: 'text.txt', mimeType: 'text/plain', sizeBytes: '4',
    }, 201)
    const results = await Promise.all([init(), init()])
    assert.deepEqual(results.map(result => result.targetAccountId).sort(), [accountId, second].sort())
    assert.equal(await prisma.uploadSession.count({ where: { userId } }), 0)
  })
})
