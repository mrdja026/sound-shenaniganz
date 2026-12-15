import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, readdir, rename, writeFile, realpath } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Connect } from 'vite'

type Stem = { id: string, name: string, path: string }
type Song = { id: string, name: string, path: string, stems: Stem[] }
type Index = { version: 1, songs: Song[] }
const stemName = /^(vocals|drums|bass|guitar|piano|other)\.wav$/i
const validId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i

function validIndex(index: Index) {
  if (!index || index.version !== 1 || !Array.isArray(index.songs)) return false
  const ids = new Set<string>()
  const paths = new Set<string>()
  const unique = (value: string, set: Set<string>) => {
    if (set.has(value)) return false
    set.add(value)
    return true
  }
  return index.songs.every(song => song && typeof song.id === 'string' && validId.test(song.id) &&
    unique(song.id, ids) && typeof song.name === 'string' && typeof song.path === 'string' &&
    song.path !== '.' && song.path !== '..' && !/[\\/]/.test(song.path) && unique(song.path, paths) &&
    Array.isArray(song.stems) && song.stems.every(stem => stem && typeof stem.id === 'string' &&
      validId.test(stem.id) && unique(stem.id, ids) && typeof stem.name === 'string' &&
      stemName.test(stem.name) && stem.path === song.path + '/' + stem.name && unique(stem.path, paths)))
}

export function createLibrary(root: string): Connect.NextHandleFunction {
  const base = resolve(root)
  const indexPath = join(base, 'library.json')
  let pending: Promise<unknown> = Promise.resolve()

  async function scan(): Promise<Index> {
    await mkdir(base, { recursive: true })
    let index: Index
    try {
      const data: unknown = JSON.parse(await readFile(indexPath, 'utf8'))
      if (!data || typeof data !== 'object' || !validIndex(data as Index)) throw new Error('Invalid library index')
      index = data as Index
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Cannot read library index; no files were changed.')
      index = { version: 1, songs: [] }
    }
    const songs: Song[] = []
    for (const entry of await readdir(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const old = index.songs.find(song => song.path === entry.name)
      const stems: Stem[] = []
      for (const file of await readdir(join(base, entry.name), { withFileTypes: true })) {
        if (!file.isFile() || file.isSymbolicLink() || !stemName.test(file.name)) continue
        const path = entry.name + '/' + file.name
        const previous = old?.stems.find(stem => stem.path === path)
        stems.push({ ...previous, id: previous?.id ?? randomUUID(), name: file.name, path })
      }
      if (stems.length) songs.push({ ...old, id: old?.id ?? randomUUID(), name: old?.name ?? entry.name, path: entry.name, stems })
    }
    const result: Index = { version: 1, songs }
    const stored: Index = { ...index, songs: [
      ...songs.map(song => ({ ...song, stems: [...song.stems,
        ...(index.songs.find(old => old.id === song.id)?.stems ?? []).filter(old => !song.stems.some(stem => stem.id === old.id))] })),
      ...index.songs.filter(old => !songs.some(song => song.id === old.id)),
    ] }
    if (JSON.stringify(index) !== JSON.stringify(stored)) {
      const temp = join(base, '.library-' + randomUUID() + '.tmp')
      await writeFile(temp, JSON.stringify(stored, null, 2), { flag: 'wx' })
      await rename(temp, indexPath)
    }
    return result
  }
  function synchronizedScan() {
    const next = pending.then(scan, scan)
    pending = next
    return next
  }
  return async (req, res) => {
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '') ||
      req.headers['x-stem-request'] !== '1' ||
      (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) return void res.writeHead(403).end()
    if (req.method !== 'GET') return void res.writeHead(405).end()
    res.setHeader('Cache-Control', 'no-store')
    try {
      const index = await synchronizedScan()
      if (req.url === '/' || req.url === '') {
        res.setHeader('Content-Type', 'application/json')
        return void res.end(JSON.stringify({ songs: index.songs.map(({ id, name, stems }) =>
          ({ id, name, stems: stems.map(({ id, name }) => ({ id, name })) })) }))
      }
      const match = /^\/stems\/([a-f0-9-]+)$/i.exec(req.url ?? '')
      const stem = index.songs.flatMap(song => song.stems).find(item => item.id === match?.[1])
      if (!stem) return void res.writeHead(404).end()
      const path = resolve(base, stem.path)
      if (relative(base, path).startsWith('..') || dirname(path) === base || basename(path) !== stem.name)
        return void res.writeHead(403).end()
      const actual = await realpath(path)
      const actualBase = await realpath(base)
      if (!actual.startsWith(actualBase + sep)) return void res.writeHead(403).end()
      res.setHeader('Content-Type', 'audio/wav')
      await pipeline(createReadStream(actual), res).catch(() => res.destroy())
    } catch (error) {
      if (!res.headersSent) res.writeHead(500).end(error instanceof Error ? error.message : 'Library unavailable')
      else res.destroy()
    }
  }
}
