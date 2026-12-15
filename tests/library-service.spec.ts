import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLibrary } from '../server/library'
import { wave } from './wave'
import { createHash } from 'node:crypto'
import { createSeparation } from '../server/separation'

test('discovers library files and preserves their identity across service restarts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sound-library-test-'))
  const song = join(root, 'A song')
  await mkdir(song)
  await writeFile(join(song, 'vocals.wav'), wave('vocals.wav', 1).buffer)
  await writeFile(join(song, 'notes.txt'), 'ignore')
  async function start() {
    const handler = createLibrary(root)
    const server = createServer((req, res) => handler(req, res, () => res.writeHead(404).end()))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No test port')
    return { server, base: `http://127.0.0.1:${address.port}` }
  }
  let { server, base } = await start()
  const headers = { 'X-Stem-Request': '1' }
  try {
    expect((await fetch(base)).status).toBe(403)
    const first = await (await fetch(base, { headers })).json()
    expect(first.songs).toHaveLength(1)
    expect(first.songs[0].stems.map((stem: { name: string }) => stem.name)).toEqual(['vocals.wav'])
    expect((await fetch(base + '/stems/' + first.songs[0].stems[0].id, { headers })).status).toBe(200)
    await new Promise<void>(resolve => server.close(() => resolve()))
    ;({ server, base } = await start())
    expect((await (await fetch(base, { headers })).json()).songs).toEqual(first.songs)
    expect(JSON.parse(await readFile(join(root, 'library.json'), 'utf8')).version).toBe(1)
    await rm(join(song, 'vocals.wav'))
    expect((await (await fetch(base, { headers })).json()).songs).toEqual([])
    await writeFile(join(song, 'vocals.wav'), wave('vocals.wav', 1).buffer)
    expect((await (await fetch(base, { headers })).json()).songs).toEqual(first.songs)
    await writeFile(join(root, 'library.json'), '{ invalid')
    expect((await fetch(base, { headers })).status).toBe(500)
    expect(await readFile(join(root, 'library.json'), 'utf8')).toBe('{ invalid')
    expect(await readFile(join(song, 'vocals.wav'))).toEqual(wave('vocals.wav', 1).buffer)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(root, { recursive: true, force: true })
  }
})

test('processor failure retains usable partial stems for saving', async () => {
  const handler = createSeparation(async (_source, output) => {
    await mkdir(output, { recursive: true })
    await writeFile(join(output, 'bass.wav'), wave('bass.wav', 1).buffer)
    throw new Error('Processor failed')
  })
  const server = createServer((req, res) => handler(req, res, () => res.writeHead(404).end()))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test port')
  const base = `http://127.0.0.1:${address.port}`
  const headers = { 'X-Stem-Request': '1' }
  try {
    const response = await fetch(base + '/wav', { method: 'POST', headers, body: wave('source.wav', 1).buffer })
    const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line))
    const partial = events.find(event => event.token)
    expect(partial).toMatchObject({ files: ['bass.wav'], warning: expect.stringContaining('Processor failed') })
    expect((await fetch(base + '/' + partial.token + '/bass.wav', { headers })).status).toBe(200)
    await fetch(base + '/' + partial.token, { method: 'DELETE', headers })
  } finally { await new Promise<void>(resolve => server.close(() => resolve())) }
})

test('saves separated stems, tracks duplicate audio and persists edited metadata', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sound-library-save-'))
  const library = join(root, 'library'), job = join(root, 'job')
  await mkdir(join(job, 'stems'), { recursive: true })
  const audio = wave('source.wav', 1).buffer
  await writeFile(join(job, 'source.wav'), audio)
  await writeFile(join(job, 'stems', 'bass.wav'), audio)
  const hash = createHash('sha256').update(audio).digest('hex')
  const token = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const handler = createLibrary(library, id => id === token ? job : undefined)
  const server = createServer((req, res) => handler(req, res, () => res.writeHead(404).end()))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test port')
  const base = `http://127.0.0.1:${address.port}`
  const headers = { 'X-Stem-Request': '1', 'Content-Type': 'application/json' }
  try {
    const save = () => fetch(base + '/save/' + token, { method: 'POST', headers,
      body: JSON.stringify({ filename: 'Example.wav', hash }) })
    const first = await save()
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ name: 'Example', saved: ['bass.wav'], failed: [] })
    const duplicate = await fetch(base + '/duplicates', { method: 'POST', headers,
      body: JSON.stringify({ name: 'different', hash }) })
    expect((await duplicate.json()).matches).toEqual([{ name: 'Example', identical: true }])
    expect((await save()).status).toBe(200)
    const songs = (await (await fetch(base, { headers })).json()).songs
    expect(songs).toHaveLength(2)
    expect(songs[0].id).not.toBe(songs[1].id)
    expect(songs[0].duration).toBeCloseTo(1)
    expect((await fetch(base + '/songs/' + songs[0].id, { method: 'PATCH', headers,
      body: JSON.stringify({ name: 'Edited title', artist: 'Artist' }) })).status).toBe(204)
    expect((await (await fetch(base, { headers })).json()).songs[0]).toMatchObject({ name: 'Edited title', artist: 'Artist' })
    expect(await readFile(join(library, 'Example', 'bass.wav'))).toEqual(audio)
    expect(await readFile(join(library, 'Example (2)', 'bass.wav'))).toEqual(audio)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(root, { recursive: true, force: true })
  }
})
