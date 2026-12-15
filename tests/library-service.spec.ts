import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLibrary } from '../server/library'
import { wave } from './wave'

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
