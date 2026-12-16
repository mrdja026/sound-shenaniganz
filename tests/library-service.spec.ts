import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLibrary } from '../server/library'
import { wave } from './wave'
import { createHash } from 'node:crypto'
import { createSeparation } from '../server/separation'

test('explicitly replacing missing audio preserves the stem identity and unrelated files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'library-replace-'))
  const folder = join(root, 'Song')
  await mkdir(folder)
  const original = wave('vocals.wav', 1).buffer, replacement = wave('vocals.wav', 2).buffer
  await writeFile(join(folder, 'vocals.wav'), original)
  const handler = createLibrary(root)
  const server = createServer((req, res) => handler(req, res, () => res.writeHead(404).end()))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test port')
  const base = `http://127.0.0.1:${address.port}`, headers = { 'X-Stem-Request': '1' }
  try {
    const stem = (await (await fetch(base, { headers })).json()).songs[0].stems[0]
    await writeFile(join(folder, 'vocals.wav'), replacement)
    await mkdir(join(root, '.workspaces'))
    await writeFile(join(root, '.workspaces', 'workspaces.json'), JSON.stringify({ revision: 1, workspaces: [{ name: 'Old mix', stems: [{ libraryStemId: stem.id }] }] }))
    const stale = await fetch(base + '/relink/' + stem.id, { method: 'POST', headers: { ...headers,
      'X-Confirm-Relink': '1', 'X-Allow-Replacement': '1', 'X-Expected-Original': stem.contentHash,
      'X-Replacement-Hash': createHash('sha256').update(replacement).digest('hex'), 'X-Workspace-Revision': '9' }, body: replacement })
    expect(stale.ok).toBe(false)
    expect(await readFile(join(folder, 'vocals.wav'))).toEqual(replacement)
    const response = await fetch(base + '/relink/' + stem.id, { method: 'POST', headers: { ...headers,
      'X-Confirm-Relink': '1', 'X-Allow-Replacement': '1', 'X-Expected-Original': stem.contentHash,
      'X-Replacement-Hash': createHash('sha256').update(replacement).digest('hex'), 'X-Workspace-Revision': '1' }, body: replacement })
    expect(response.status).toBe(204)
    const updated = (await (await fetch(base, { headers })).json()).songs[0].stems.find((item: { id: string }) => item.id === stem.id)
    expect(updated.contentHash).toBe(createHash('sha256').update(replacement).digest('hex'))
    expect(updated.replacementHistory).toContain(stem.contentHash)
    expect(updated.replacementHistory).toContain('none')
    expect(await readFile(join(folder, 'vocals.wav'))).toEqual(replacement)
    expect(Buffer.from(await (await fetch(base + '/stems/' + stem.id, { headers })).arrayBuffer())).toEqual(replacement)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(root, { recursive: true, force: true })
  }
})

test('a legacy missing stem without a fingerprint requires explicit replacement confirmation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'library-legacy-'))
  const folder = join(root, 'Song')
  await mkdir(folder)
  const original = wave('vocals.wav', 1).buffer
  await writeFile(join(folder, 'vocals.wav'), original)
  const handler = createLibrary(root)
  const server = createServer((req, res) => handler(req, res, () => res.writeHead(404).end()))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test port')
  const base = `http://127.0.0.1:${address.port}`, headers = { 'X-Stem-Request': '1' }
  try {
    const first = (await (await fetch(base, { headers })).json()).songs[0].stems[0]
    await rm(join(folder, 'vocals.wav'))
    await fetch(base, { headers })
    const index = JSON.parse(await readFile(join(root, 'library.json'), 'utf8'))
    delete index.songs[0].stems[0].contentHash
    delete index.songs[0].stems[0].hashSignature
    await writeFile(join(root, 'library.json'), JSON.stringify(index))
    const knownHash = createHash('sha256').update(original).digest('hex')
    await mkdir(join(root, '.workspaces'))
    await writeFile(join(root, '.workspaces', 'workspaces.json'), JSON.stringify({ revision: 1, workspaces: [{ name: 'Legacy mix', stems: [{ libraryStemId: first.id }], sourceFingerprints: { [first.id]: knownHash } }] }))
    const candidate = wave('vocals.wav', 2).buffer
    const plain = await fetch(base + '/relink/' + first.id, { method: 'POST', headers: { ...headers, 'X-Confirm-Relink': '1' }, body: candidate })
    expect(plain.ok).toBe(false)
    const accepted = await fetch(base + '/relink/' + first.id, { method: 'POST', headers: { ...headers, 'X-Confirm-Relink': '1', 'X-Allow-Replacement': '1', 'X-Expected-Original': 'none', 'X-Workspace-Revision': '1', 'X-Replacement-Hash': createHash('sha256').update(candidate).digest('hex') }, body: candidate })
    expect(accepted.status).toBe(204)
    const stem = (await (await fetch(base, { headers })).json()).songs[0].stems[0]
    expect(stem.id).toBe(first.id)
    expect(stem.replacementHistory).toContain('none')
    expect(stem.replacementHistory).toContain(knownHash)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(root, { recursive: true, force: true })
  }
})

test('library analysis and corrections survive a fresh service', async () => {
  const root = await mkdtemp(join(tmpdir(), 'library-analysis-'))
  await mkdir(join(root, 'Song'))
  await writeFile(join(root, 'Song', 'vocals.wav'), wave('vocals.wav', 1).buffer)
  async function start() {
    const handler = createLibrary(root)
    const server = createServer((req, res) => handler(req, res, () => res.writeHead(404).end()))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No test port')
    return { server, base: `http://127.0.0.1:${address.port}` }
  }
  let { server, base } = await start()
  const headers = { 'X-Stem-Request': '1', 'Content-Type': 'application/json' }
  try {
    const song = (await (await fetch(base, { headers })).json()).songs[0]
    const analysis = { status: 'ready', fingerprint: song.fingerprint, manualBpm: 123,
      result: { bpm: 120, bpmConfidence: 0.8, bpmAlternatives: [], key: null, keyConfidence: 0,
        keyAlternatives: [], firstBeat: 0.5, downbeat: 0.5, beats: [0.5], beatConfidence: 0.8, tempoFallback: true } }
    const saved = await fetch(base + '/songs/' + song.id + '/analysis', { method: 'PUT', headers, body: JSON.stringify(analysis) })
    expect(saved.status).toBe(204)
    await new Promise<void>(resolve => server.close(() => resolve()))
    ;({ server, base } = await start())
    const restored = (await (await fetch(base, { headers })).json()).songs[0]
    expect(restored.analysis).toEqual(analysis)
    await writeFile(join(root, 'Song', 'drums.wav'), wave('drums.wav', 1).buffer)
    const changed = (await (await fetch(base, { headers })).json()).songs[0]
    expect(changed.fingerprint).not.toBe(analysis.fingerprint)
    expect(changed.analysis.manualBpm).toBe(123)
    expect((await fetch(base + '/songs/' + song.id + '/analysis', { method: 'PUT', headers, body: JSON.stringify(analysis) })).status).toBe(409)
    const replacement = Buffer.from(wave('vocals.wav', 1).buffer)
    replacement[replacement.length - 1] ^= 1
    await writeFile(join(root, 'Song', 'vocals.wav'), replacement)
    const replaced = (await (await fetch(base, { headers })).json()).songs[0]
    expect(replaced.fingerprint).not.toBe(changed.fingerprint)
    expect(replaced.analysis.manualBpm).toBe(123)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(root, { recursive: true, force: true })
  }
})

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
    expect((await (await fetch(base, { headers })).json()).songs[0]).toMatchObject({ id: first.songs[0].id, stems: [{ id: first.songs[0].stems[0].id, missing: true }] })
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

test('unrecognized WAV files can be assigned a stem type and survive restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sound-library-identify-'))
  await mkdir(join(root, 'Unknown song'))
  await writeFile(join(root, 'Unknown song', 'lead.wav'), wave('lead.wav', 1).buffer)
  const handler = createLibrary(root)
  const server = createServer((req, res) => handler(req, res, () => res.writeHead(404).end()))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test port')
  const base = `http://127.0.0.1:${address.port}`
  const headers = { 'X-Stem-Request': '1', 'Content-Type': 'application/json' }
  try {
    const song = (await (await fetch(base, { headers })).json()).songs[0]
    expect(song.unidentified.map((item: { name: string }) => item.name)).toEqual(['lead.wav'])
    expect((await fetch(base + '/identify/' + song.unidentified[0].id, {
      method: 'POST', headers, body: JSON.stringify({ kind: 'Vocals' }),
    })).status).toBe(204)
    const updated = (await (await fetch(base, { headers })).json()).songs[0]
    expect(updated.stems[0]).toMatchObject({ name: 'lead.wav', kind: 'Vocals' })
    expect(updated.unidentified).toEqual([])
    expect(await readFile(join(root, 'Unknown song', 'lead.wav'))).toEqual(wave('lead.wav', 1).buffer)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(root, { recursive: true, force: true })
  }
})

test('imports selected stems by copying them and warns when the same audio is imported again', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sound-library-import-'))
  const handler = createLibrary(root)
  const server = createServer((req, res) => handler(req, res, () => res.writeHead(404).end()))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test port')
  const base = `http://127.0.0.1:${address.port}`
  const headers = { 'X-Stem-Request': '1', 'Content-Type': 'application/json' }
  const audio = wave('lead.wav', 1).buffer
  async function prepare() {
    const session = await (await fetch(base + '/imports', { method: 'POST', headers, body: JSON.stringify({ name: 'Imported song' }) })).json()
    const upload = await fetch(base + '/imports/' + session.id + '/files', { method: 'POST',
      headers: { 'X-Stem-Request': '1', 'X-Stem-Name': 'lead.wav', 'X-Stem-Kind': 'Vocals' }, body: audio })
    expect(upload.status).toBe(200)
    return session.id as string
  }
  try {
    const id = await prepare()
    const first = await fetch(base + '/imports/' + id + '/finish', { method: 'POST', headers })
    expect(first.status).toBe(200)
    const songs = (await (await fetch(base, { headers })).json()).songs
    expect(songs[0].stems).toHaveLength(1)
    expect(songs[0].stems[0].kind).toBe('Vocals')
    expect(await readFile(join(root, 'Imported song', 'vocals.wav'))).toEqual(audio)
    const second = await prepare()
    const matches = await (await fetch(base + '/imports/' + second + '/duplicates', { headers })).json()
    expect(matches.matches[0].identical).toBe(true)
    expect((await fetch(base + '/imports/' + second + '/finish', { method: 'POST', headers })).status).toBe(200)
    expect((await (await fetch(base, { headers })).json()).songs).toHaveLength(2)
    expect(await readFile(join(root, 'Imported song (2)', 'vocals.wav'))).toEqual(audio)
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
