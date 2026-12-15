import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, rm, readFile, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorkspaces } from '../server/workspaces'

test('workspace writes reject stale and invalid data without replacing the saved copy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'workspace-service-'))
  const handler = createWorkspaces(root)
  const server = createServer((req, res) => handler(req, res, () => res.writeHead(404).end()))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test port')
  const base = `http://127.0.0.1:${address.port}`
  const headers = { 'X-Stem-Request': '1', 'Content-Type': 'application/json' }
  const id = '08f4817a-6d11-4fc5-a8ea-72c5b8b2915a'
  const initial = { version: 1, revision: 0, active: id, workspaces: [{ id, name: 'Mix', stems: [] }] }
  try {
    expect((await fetch(base, { method: 'PUT', headers, body: JSON.stringify(initial) })).status).toBe(200)
    const saved = await readFile(join(root, '.workspaces', 'workspaces.json'), 'utf8')
    expect((await fetch(base, { method: 'PUT', headers, body: JSON.stringify(initial) })).status).toBe(409)
    expect((await fetch(base, { method: 'PUT', headers, body: JSON.stringify({ ...initial, revision: 1, active: 'bad' }) })).status).toBe(400)
    expect(await readFile(join(root, '.workspaces', 'workspaces.json'), 'utf8')).toBe(saved)
    expect((await (await fetch(base, { headers })).json()).active).toBe(id)
    const otherHandler = createWorkspaces(root)
    const other = createServer((req, res) => otherHandler(req, res, () => res.writeHead(404).end()))
    await new Promise<void>(resolve => other.listen(0, '127.0.0.1', resolve))
    try {
      const otherAddress = other.address()
      if (!otherAddress || typeof otherAddress === 'string') throw new Error('No test port')
      const next = JSON.stringify({ ...initial, revision: 1 })
      const results = await Promise.all([base, `http://127.0.0.1:${otherAddress.port}`].map(url => fetch(url, { method: 'PUT', headers, body: next })))
      expect(results.map(result => result.status).sort()).toEqual([200, 409])
    } finally { await new Promise<void>(resolve => other.close(() => resolve())) }
    const lock = join(root, '.workspaces', '.write-lock')
    await mkdir(lock)
    const stale = new Date(Date.now() - 120000)
    await utimes(lock, stale, stale)
    expect((await fetch(base, { headers })).status).toBe(200)
    const invalid = JSON.stringify({ version: 999, active: id, workspaces: [] })
    await writeFile(join(root, '.workspaces', 'workspaces.json'), invalid)
    expect((await fetch(base, { headers })).status).toBe(500)
    expect((await fetch(base, { method: 'PUT', headers, body: JSON.stringify(initial) })).status).toBe(500)
    expect(await readFile(join(root, '.workspaces', 'workspaces.json'), 'utf8')).toBe(invalid)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(root, { recursive: true, force: true })
  }
})
