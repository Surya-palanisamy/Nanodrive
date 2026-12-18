// Run from frontend with node --test tests/api.test.mjs
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'

const source = fileURLToPath(new URL('../src', import.meta.url))
const { module: api } = await runnerImport(`${source}/lib/api.ts`, {
  configFile: false,
  resolve: { alias: { '@': source } },
})

const accessKey = 'nanodrive.accessToken'
const refreshKey = 'nanodrive.refreshToken'
const storage = new Map()
globalThis.window = new EventTarget()
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key),
} })

beforeEach(() => {
  storage.set(accessKey, 'expired')
  storage.set(refreshKey, 'first')
})

test('concurrent and late 401 responses share one refresh and retry once', async t => {
  let refreshes = 0
  let retries = 0
  let release
  const late = new Promise(resolve => { release = resolve })
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    if (url.endsWith('/auth/refresh')) {
      refreshes++
      return Response.json({ accessToken: 'renewed' })
    }
    if (headers.get('Authorization') === 'Bearer renewed') {
      retries++
      return Response.json({ ok: true })
    }
    if (url.endsWith('/late')) await late
    return new Response(null, { status: 401 })
  })
  const pending = api.apiFetch('/late')
  await Promise.all([api.apiFetch('/files'), api.apiFetch('/folders')])
  release()
  assert.deepEqual(await pending, { ok: true })
  assert.equal(refreshes, 1)
  assert.equal(retries, 3)
})

test('a delayed refresh cannot reopen a signed-out session', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ accessToken: 'stale' }))
  const pending = api.refreshAccessToken()
  storage.clear()
  assert.equal(await pending, false)
  assert.equal(storage.size, 0)
})

test('a late 401 never retries as a different user or clears their credentials', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 401 }))
  const pending = api.apiFetch('/files', { method: 'DELETE' })
  storage.set(refreshKey, 'different')
  storage.set(accessKey, 'current')
  await assert.rejects(pending)
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(storage.get(accessKey), 'current')
})

test('transient refresh errors preserve login, expired refresh tokens clear it', async t => {
  let status = 503
  t.mock.method(globalThis, 'fetch', async url => new Response(null, {
    status: url.endsWith('/auth/refresh') ? status : 401,
  }))
  await assert.rejects(api.apiFetch('/files'))
  assert.equal(storage.get(refreshKey), 'first')
  status = 401
  await assert.rejects(api.apiFetch('/files'))
  assert.equal(storage.size, 0)
})

test('binary bodies keep their content type and no-content responses need no JSON', async t => {
  t.mock.method(globalThis, 'fetch', async (_, { headers }) => {
    assert.equal(headers.has('Content-Type'), false)
    return new Response(null, { status: 204 })
  })
  assert.equal(await api.apiFetch('/chunk', { method: 'PUT', body: new Blob(['data']) }), undefined)
})

test('invalid sizes and dates have safe fallback text', () => {
  assert.equal(api.formatDate('invalid'), '--')
  assert.equal(api.formatBytes(-5), '--')
  assert.equal(api.formatBytes('1024'), '1.00 KB')
})
