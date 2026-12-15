import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rename, writeFile, realpath } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Connect } from 'vite'
import { separationJob } from './separation'

type Stem = { id: string, name: string, path: string }
type Song = { id: string, name: string, path: string, stems: Stem[], artist?: string, duration?: number, sourceHash?: string, sourceName?: string }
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

async function requestJson(req: NodeJS.ReadableStream) {
  let data = ''
  for await (const part of req) {
    data += part.toString()
    if (data.length > 16384) throw new Error('Request is too large.')
  }
  return JSON.parse(data)
}

async function probe(path: string) {
  try {
    const { stdout } = await promisify(execFile)('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:format_tags=title,artist', '-of', 'json', path], { timeout: 15000, maxBuffer: 1024 * 1024 })
    const format = JSON.parse(stdout).format ?? {}
    const tags = Object.fromEntries(Object.entries(format.tags ?? {}).map(([key, value]) => [key.toLowerCase(), value]))
    return { title: typeof tags.title === 'string' ? tags.title.trim() : '', artist: typeof tags.artist === 'string' ? tags.artist.trim() : '',
      duration: Number.isFinite(Number(format.duration)) && Number(format.duration) > 0 ? Number(format.duration) : undefined }
  } catch { return { title: '', artist: '', duration: undefined } }
}

export function createLibrary(root: string, getJob = separationJob): Connect.NextHandleFunction {
  const base = resolve(root)
  const indexPath = join(base, 'library.json')
  let pending: Promise<unknown> = Promise.resolve()
  const saving = new Map<string, { folder: string, saved: string[] }>()

  async function writeIndex(index: Index) {
    const temp = join(base, '.library-' + randomUUID() + '.tmp')
    await writeFile(temp, JSON.stringify(index, null, 2), { flag: 'wx' })
    await rename(temp, indexPath)
  }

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
      await writeIndex(stored)
    }
    return result
  }
  function synchronized<T>(work: () => Promise<T>) {
    const next = pending.then(work, work)
    pending = next
    return next
  }
  return async (req, res) => {
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '') ||
      req.headers['x-stem-request'] !== '1' ||
      (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) return void res.writeHead(403).end()
    res.setHeader('Cache-Control', 'no-store')
    try {
      if (req.method === 'POST' && req.url === '/duplicates') {
        const input = await requestJson(req)
        if (typeof input.name !== 'string' || !/^[a-f0-9]{64}$/.test(input.hash)) return void res.writeHead(400).end()
        const index = await synchronized(scan)
        const name = input.name.trim().toLowerCase()
        const matches = index.songs.filter(song => song.sourceHash === input.hash || song.name.trim().toLowerCase() === name || song.sourceName?.toLowerCase() === name)
          .map(song => ({ name: song.name, identical: song.sourceHash === input.hash }))
        res.setHeader('Content-Type', 'application/json')
        return void res.end(JSON.stringify({ matches }))
      }
      const save = /^\/save\/([a-f0-9-]+)$/i.exec(req.url ?? '')
      if (req.method === 'POST' && save) {
        const input = await requestJson(req)
        const job = getJob(save[1])
        if (!job || typeof input.filename !== 'string' || input.filename.length > 255 || !/^[a-f0-9]{64}$/.test(input.hash)) return void res.writeHead(400).end()
        const source = (await readdir(job)).find(name => /^source\.(wav|mp3|flac)$/.test(name))
        if (!source) return void res.writeHead(404).end('Source audio unavailable.')
        const sourcePath = join(job, source)
        const hash = createHash('sha256')
        for await (const part of createReadStream(sourcePath)) hash.update(part)
        if (hash.digest('hex') !== input.hash) return void res.writeHead(400).end('Source audio changed.')
        const metadata = await probe(sourcePath)
        const result = await synchronized(async () => {
          await scan()
          const index: Index = JSON.parse(await readFile(indexPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return '{"version":1,"songs":[]}'
            throw error
          }))
          const fallback = basename(input.filename).replace(/\.[^.]+$/, '').trim() || 'Song'
          const title = metadata.title || fallback
          let safe = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 100) || 'Song'
          if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(safe)) safe = 'Song ' + safe
          let draft = saving.get(save[1])
          if (!draft) {
            let folder = safe
            for (let n = 2; ; n++) {
              try { await mkdir(join(base, folder)); break }
              catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; folder = safe + ' (' + n + ')' }
            }
            draft = { folder, saved: [] }
            saving.set(save[1], draft)
            setTimeout(() => saving.delete(save[1]), 30 * 60 * 1000).unref()
          }
          const { folder, saved } = draft
          const failed: string[] = []
          const files = (await readdir(join(job, 'stems'), { withFileTypes: true })).filter(file => file.isFile() && !file.isSymbolicLink() && stemName.test(file.name))
          for (const file of files) {
            if (saved.includes(file.name)) continue
            try { await copyFile(join(job, 'stems', file.name), join(base, folder, file.name), constants.COPYFILE_EXCL); saved.push(file.name) }
            catch { failed.push(file.name) }
          }
          if (!saved.length) throw new Error('Could not save stems. Check disk space and library access.')
          const existing = index.songs.find(song => song.path === folder)
          const song: Song = { ...existing, id: existing?.id ?? randomUUID(), name: title, path: folder, artist: metadata.artist, duration: metadata.duration, sourceHash: input.hash, sourceName: fallback,
            stems: saved.map(name => ({ id: existing?.stems.find(stem => stem.name === name)?.id ?? randomUUID(), name, path: folder + '/' + name })) }
          if (existing) index.songs.splice(index.songs.indexOf(existing), 1, song)
          else index.songs.push(song)
          await writeIndex(index)
          saving.delete(save[1])
          return { name: title, saved, failed, metadataWarning: metadata.duration === undefined ? 'Could not read song duration or audio tags.' : '' }
        })
        res.setHeader('Content-Type', 'application/json')
        return void res.end(JSON.stringify(result))
      }
      const edit = /^\/songs\/([a-f0-9-]+)$/i.exec(req.url ?? '')
      if (req.method === 'PATCH' && edit) {
        const input = await requestJson(req)
        if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 255 ||
            typeof input.artist !== 'string' || input.artist.length > 255) return void res.writeHead(400).end()
        const updated = await synchronized(async () => {
          await scan()
          const index: Index = JSON.parse(await readFile(indexPath, 'utf8'))
          const song = index.songs.find(item => item.id === edit[1])
          if (!song) return false
          song.name = input.name.trim()
          song.artist = input.artist.trim()
          await writeIndex(index)
          return true
        })
        return void res.writeHead(updated ? 204 : 404).end()
      }
      if (req.method !== 'GET') return void res.writeHead(405).end()
      const index = await synchronized(scan)
      if (req.url === '/' || req.url === '') {
        res.setHeader('Content-Type', 'application/json')
        return void res.end(JSON.stringify({ songs: index.songs.map(({ id, name, artist, duration, stems }) =>
          ({ id, name, artist, duration, stems: stems.map(({ id, name }) => ({ id, name })) })) }))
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
