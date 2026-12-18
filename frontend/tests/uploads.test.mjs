// Run from frontend with node --test tests/uploads.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { runnerImport } from 'vite'

const source = fileURLToPath(new URL('../src', import.meta.url))
const { module: { UploadProvider, useUpload } } = await runnerImport(source + '/context/UploadContext.tsx', {
  configFile: false,
  resolve: { alias: { '@': source } },
})

globalThis.window = new EventTarget()
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null } })

// Capture the public queue operations with real React hooks, without requiring a DOM.
function queue() {
  let controls
  function Capture() {
    controls = useUpload()
    return null
  }
  renderToString(createElement(UploadProvider, null, createElement(Capture)))
  return controls
}

const testFile = () => new File(['test'], 'note.txt')
const google = { provider: 'google_drive', sessionId: 'id' }

test('Google retries send raw bytes from the confirmed offset and stop on zero progress', async t => {
  const uploads = queue()
  const ranges = []
  const bodies = []
  t.mock.method(globalThis, 'fetch', async (url, { headers, body }) => {
    if (url.endsWith('/init')) return Response.json(google)
    if (url.endsWith('/status/id')) return Response.json({ status: 'uploading', offset: '2' })
    ranges.push(headers.get('Content-Range'))
    bodies.push([headers.get('Content-Type'), await body.text()])
    return Response.json(ranges.length === 1 ? { status: 'uploading', offset: '0' } : { status: 'completed' })
  })
  await uploads.uploadFiles([testFile()], null)
  assert.equal(ranges.length, 1)
  await uploads.retryFailedUpload('note.txt')
  await uploads.retryFailedUpload('note.txt')
  assert.deepEqual(ranges, ['bytes 0-3/4', 'bytes 2-3/4'])
  assert.deepEqual(bodies, [['application/octet-stream', 'test'], ['application/octet-stream', 'st']])
})

test('a failed server session restarts with a new session on retry', async t => {
  const uploads = queue()
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url.split('/resumable/')[1])
    if (url.endsWith('/init')) return Response.json({ ...google, sessionId: String(calls.length) })
    if (url.endsWith('/status/1')) return Response.json({ status: 'failed', offset: '0' })
    if (url.endsWith('/chunk/1')) return Response.json({ message: 'Expired' }, { status: 502 })
    return Response.json({ status: 'completed' })
  })
  await uploads.uploadFiles([testFile()], null)
  await uploads.retryFailedUpload('note.txt')
  assert.deepEqual(calls, ['init', 'chunk/1', 'status/1', 'init', 'chunk/4'])
})

test('cancelling a duplicate queued name preserves the first file', async t => {
  const uploads = queue()
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url.split('/resumable/')[1])
    return Response.json(url.endsWith('/init') ? google : { status: 'completed' })
  })
  const pending = uploads.uploadFiles([testFile(), testFile()], null)
  uploads.cancelUpload('note.txt (2)')
  await pending
  assert.deepEqual(calls, ['init', 'chunk/id'])
})

test('closing the queue stops folder creation and does not interfere with new transfers', async t => {
  const uploads = queue()
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    calls.push(url.split('/').pop())
    if (url.includes('/folders?')) {
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    }
    return Response.json(url.endsWith('/init') ? google : { status: 'completed' })
  })
  const pending = uploads.uploadFiles([{ file: testFile(), relativePath: 'notes/note.txt' }], null)
  uploads.cancelUpload()
  await Promise.all([pending, uploads.uploadFiles([testFile()], null)])
  assert.deepEqual(calls, ['folders?all=1', 'init', 'id'])
})

test('S3 multipart uses the account selected during initialization', async t => {
  const uploads = queue()
  let account
  t.mock.method(globalThis, 'fetch', async () => Response.json({ provider: 's3', targetAccountId: 'bucket' }))
  globalThis.XMLHttpRequest = class {
    upload = {}
    status = 201
    open() {}
    send(body) {
      account = body.get('targetAccountId')
      this.onload()
    }
  }
  t.after(() => { delete globalThis.XMLHttpRequest })
  await uploads.uploadFiles([testFile()], null)
  assert.equal(account, 'bucket')
})
