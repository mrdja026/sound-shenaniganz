import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream, createWriteStream } from 'node:fs'
import { copyFile, link, mkdir, mkdtemp, open, readFile, readdir, rename, rm, writeFile, realpath, stat, lstat, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { lock } from 'proper-lockfile'
import type { Connect } from 'vite'
import { AUDIO_EXTENSIONS, separationJob } from './separation'
import type { SongAnalysis } from '../app/analysis'
import { keyByLabel } from '../app/analysis'

type Stem = { id: string, name: string, path: string, kind?: string, contentHash?: string, hashSignature?: string, missing?: boolean, changed?: boolean, unreadable?: boolean, excluded?: boolean, replacementHistory?: string[] }
type Song = { id: string, name: string, path: string, stems: Stem[], unidentified?: Stem[], artist?: string, duration?: number, sourceHash?: string, sourceName?: string, fingerprint?: string, analysis?: SongAnalysis, analysisError?: string, excluded?: boolean }
type Index = { version: 1, songs: Song[] }
type ImportFile = { path: string, name: string, kind: string, hash: string }
type ImportSession = { name: string, dir: string, files: ImportFile[], folder?: string, saved: { file: ImportFile, name: string }[] }
const stemName = /^(vocals|drums|bass|guitar|piano|other)\.wav$/i
const kinds = ['Vocals', 'Drums', 'Bass', 'Guitar', 'Piano', 'Other']
const wavName = /^[^\\/]+\.wav$/i
const validId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b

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
    Array.isArray(song.stems) && (song.unidentified === undefined || Array.isArray(song.unidentified)) &&
    [...song.stems, ...(song.unidentified ?? [])].every(stem => stem && typeof stem.id === 'string' &&
      validId.test(stem.id) && unique(stem.id, ids) && typeof stem.name === 'string' &&
      wavName.test(stem.name) && (stem.kind === undefined || kinds.includes(stem.kind)) &&
      (stem.replacementHistory === undefined || (Array.isArray(stem.replacementHistory) && stem.replacementHistory.length <= 1000 && stem.replacementHistory.every(value => value === 'none' || /^[a-f0-9]{64}$/.test(value)))) &&
      stem.path === song.path + '/' + stem.name && unique(stem.path, paths)))
}

async function requestJson(req: NodeJS.ReadableStream) {
  let data = ''
  for await (const part of req) {
    data += part.toString()
    if (data.length > 1048576) throw new Error('Request is too large.')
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
  const imports = new Map<string, ImportSession>()
  const hashes = new Map<string, { signature: string, hash: string }>()

  async function cleanupImport(id: string) {
    const session = imports.get(id)
    if (!session) return
    imports.delete(id)
    await rm(session.dir, { recursive: true, force: true })
  }

  function safeFolder(title: string) {
    let safe = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 100).replace(/[. ]+$/, '') || 'Song'
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(safe)) safe = 'Song ' + safe
    return safe
  }

  async function reserveFolder(title: string) {
    const safe = safeFolder(title)
    let folder = safe
    for (let n = 2; ; n++) {
      try { await mkdir(join(base, folder)); return folder }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; folder = safe + ' (' + n + ')' }
    }
  }

  async function hashFile(path: string) {
    const hash = createHash('sha256')
    for await (const part of createReadStream(path)) hash.update(part)
    return hash.digest('hex')
  }

  async function stemHash(path: string, stem: Stem) {
    const before = await stat(path)
    const signature = [before.size, before.mtimeMs, before.ctimeMs, before.ino].join(':')
    const cached = hashes.get(path)
    if (cached?.signature === signature) return cached.hash
    if (stem.hashSignature === signature && /^[a-f0-9]{64}$/.test(stem.contentHash ?? '')) {
      hashes.set(path, { signature, hash: stem.contentHash! })
      return stem.contentHash!
    }
    const hash = await hashFile(path)
    const after = await stat(path)
    const finalSignature = [after.size, after.mtimeMs, after.ctimeMs, after.ino].join(':')
    if (signature !== finalSignature) throw new Error('A library stem changed while it was being read; please retry.')
    hashes.set(path, { signature, hash })
    stem.contentHash = hash
    stem.hashSignature = signature
    return hash
  }

  async function copyStem(source: string, target: string) {
    const temporary = join(dirname(target), '.import-' + randomUUID() + '.part')
    try {
      await copyFile(source, temporary, constants.COPYFILE_EXCL)
      await link(temporary, target)
    } finally { await rm(temporary, { force: true }).catch(() => {}) }
  }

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
      const unidentified: Stem[] = []
      for (const file of await readdir(join(base, entry.name), { withFileTypes: true })) {
        if (!file.isFile() || file.isSymbolicLink() || !wavName.test(file.name)) continue
        const path = entry.name + '/' + file.name
        const previous = old?.stems.find(stem => stem.path === path)
        const unknown = old?.unidentified?.find(stem => stem.path === path)
        const item = { ...(previous ?? unknown), id: previous?.id ?? unknown?.id ?? randomUUID(), name: file.name, path }
        delete item.missing
        delete item.changed
        delete item.unreadable
        if (previous || stemName.test(file.name)) stems.push(item)
        else unidentified.push(item)
      }
      for (const previous of old?.stems ?? []) if (!stems.some(stem => stem.id === previous.id)) stems.push({ ...previous, missing: true, unreadable: undefined })
      for (const previous of old?.unidentified ?? []) if (!unidentified.some(stem => stem.id === previous.id) && !stems.some(stem => stem.id === previous.id)) unidentified.push({ ...previous, missing: true, unreadable: undefined })
      if (stems.length || unidentified.length) {
        let fingerprint: string | undefined
        let analysisError: string | undefined
        try {
          const parts = await Promise.all([...stems, ...unidentified].filter(stem => !stem.missing).map(async stem => {
            const original = [...(old?.stems ?? []), ...(old?.unidentified ?? [])].find(item => item.id === stem.id)
            let digest: string
            try { digest = await stemHash(join(base, stem.path), stem) }
            catch (error) {
              stem.missing = true
              stem.unreadable = true
              analysisError = error instanceof Error ? error.message : 'Could not read song files'
              return undefined
            }
            if (original && ((original.contentHash && original.contentHash !== digest) || (original.missing && !original.contentHash && !original.unreadable))) {
              stem.contentHash = original.contentHash
              stem.hashSignature = original.hashSignature
              stem.missing = true
              stem.changed = true
              return undefined
            }
            return stem.excluded ? undefined : [stem.id, stem.kind ?? stem.name.toLowerCase(), digest].join(':')
          }))
          const available = parts.filter((part): part is string => part !== undefined)
          fingerprint = available.length ? createHash('sha256').update(available.sort().join('|')).digest('hex') : undefined
        } catch (error) { analysisError = error instanceof Error ? error.message : 'Could not read song files' }
        songs.push({ ...old, id: old?.id ?? randomUUID(), name: old?.name ?? entry.name, path: entry.name, stems, unidentified, fingerprint, analysisError })
      }
    }
    for (const old of index.songs.filter(old => !songs.some(song => song.id === old.id))) {
      songs.push({ ...old, stems: old.stems.map(stem => ({ ...stem, missing: true, unreadable: undefined })), unidentified: old.unidentified?.map(stem => ({ ...stem, missing: true, unreadable: undefined })), fingerprint: undefined })
    }
    const result: Index = { version: 1, songs }
    const stored: Index = { ...index, songs: [
      ...songs.map(song => ({ ...song, stems: [...song.stems,
        ...(index.songs.find(old => old.id === song.id)?.stems ?? []).filter(old => !song.stems.some(stem => stem.id === old.id))],
        unidentified: [...(song.unidentified ?? []), ...(index.songs.find(old => old.id === song.id)?.unidentified ?? [])
          .filter(old => !(song.unidentified ?? []).some(stem => stem.id === old.id) && !song.stems.some(stem => stem.id === old.id))] })),
      ...index.songs.filter(old => !songs.some(song => song.id === old.id)),
    ] }
    if (JSON.stringify(index) !== JSON.stringify(stored)) {
      await writeIndex(stored)
    }
    return result
  }
  function synchronized<T>(work: () => Promise<T>) {
    const guarded = async () => {
      await mkdir(base, { recursive: true })
      const release = await lock(base, { lockfilePath: join(base, '.library-write-lock'), stale: 60000,
        retries: { retries: 100, factor: 1, minTimeout: 50, maxTimeout: 50 } })
      try { return await work() } finally { await release() }
    }
    const next = pending.then(guarded, guarded)
    pending = next
    return next
  }
  return async (req, res) => {
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '') ||
      req.headers['x-stem-request'] !== '1' ||
      (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) return void res.writeHead(403).end()
    res.setHeader('Cache-Control', 'no-store')
    try {
      if (req.method === 'POST' && req.url === '/imports') {
        const input = await requestJson(req)
        if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 255) return void res.writeHead(400).end()
        const id = randomUUID()
        const dir = await mkdtemp(join(tmpdir(), 'shenaniganz-import-'))
        imports.set(id, { name: input.name.trim(), dir, files: [], saved: [] })
        setTimeout(() => void cleanupImport(id).catch(() => {}), 60 * 60 * 1000).unref()
        res.setHeader('Content-Type', 'application/json')
        return void res.end(JSON.stringify({ id }))
      }
      const importRoute = /^\/imports\/([a-f0-9-]+)(?:\/(files|duplicates|finish))?$/i.exec(req.url ?? '')
      if (importRoute) {
        const [, id, action] = importRoute
        const session = imports.get(id)
        if (!session) return void res.writeHead(404).end('Import session expired.')
        if (req.method === 'DELETE' && !action) {
          await cleanupImport(id)
          return void res.writeHead(204).end()
        }
        if (req.method === 'POST' && action === 'files') {
          const kind = req.headers['x-stem-kind']
          let name: string
          try { name = decodeURIComponent(String(req.headers['x-stem-name'] ?? '')) } catch { return void res.writeHead(400).end() }
          if (typeof kind !== 'string' || !kinds.includes(kind) || !wavName.test(name) || name.length > 255) return void res.writeHead(400).end()
          const path = join(session.dir, randomUUID() + '.wav')
          try {
            await pipeline(req, createWriteStream(path, { flags: 'wx' }))
            const file = await open(path, 'r')
            const header = Buffer.alloc(12)
            try { await file.read(header, 0, 12, 0) } finally { await file.close() }
            if (header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAV file: ' + name)
            if ((await probe(path)).duration === undefined) throw new Error('Cannot read WAV audio: ' + name)
            session.files.push({ path, name, kind, hash: await hashFile(path) })
          } catch (error) {
            await rm(path, { force: true }).catch(() => {})
            throw error
          }
          return void res.writeHead(200).end()
        }
        if (req.method === 'GET' && action === 'duplicates') {
          const index = await synchronized(scan)
          const matches: { name: string, identical: boolean }[] = []
          for (const song of index.songs) {
            let identical = !(song.unidentified?.length) && song.stems.length === session.files.length && session.files.length > 0
            if (identical) {
              const available = [...session.files]
              for (const stem of song.stems) {
                const kind = stem.kind ?? kinds.find(value => value.toLowerCase() === stem.name.replace(/\.wav$/i, '').toLowerCase())
                const digest = await hashFile(join(base, stem.path)).catch(() => '')
                const found = available.findIndex(file => file.kind === kind && file.hash === digest)
                if (found < 0) { identical = false; break }
                available.splice(found, 1)
              }
            }
            if (identical || song.name.toLowerCase() === session.name.toLowerCase()) matches.push({ name: song.name, identical })
          }
          res.setHeader('Content-Type', 'application/json')
          return void res.end(JSON.stringify({ matches }))
        }
        if (req.method === 'POST' && action === 'finish') {
          if (!session.files.length) return void res.writeHead(400).end('No stems were uploaded.')
          const metadata = await probe(session.files[0].path)
          const result = await synchronized(async () => {
            await scan()
            const index: Index = JSON.parse(await readFile(indexPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
              if (error.code === 'ENOENT') return '{"version":1,"songs":[]}'
              throw error
            }))
            session.folder ??= await reserveFolder(session.name)
            const failed: string[] = []
            for (const file of session.files) {
              if (session.saved.some(item => item.file === file)) continue
              const prefix = file.kind.toLowerCase()
              let name = prefix + '.wav'
              for (let n = 2; session.saved.some(item => item.name.toLowerCase() === name.toLowerCase()); n++) name = prefix + ' (' + n + ').wav'
              try { await copyStem(file.path, join(base, session.folder, name)); session.saved.push({ file, name }) }
              catch { failed.push(file.name) }
            }
            if (!session.saved.length) throw new Error('Could not copy any stems into the library.')
            const existing = index.songs.find(song => song.path === session.folder)
            const song: Song = { ...existing, id: existing?.id ?? randomUUID(), name: session.name, artist: metadata.artist || existing?.artist, path: session.folder, duration: metadata.duration,
              unidentified: (existing?.unidentified ?? []).filter(stem => !session.saved.some(item => item.name === stem.name)),
              stems: session.saved.map(({ file, name }) => ({ id: existing?.stems.find(stem => stem.name === name)?.id ?? existing?.unidentified?.find(stem => stem.name === name)?.id ?? randomUUID(), name, path: session.folder + '/' + name, kind: file.kind, contentHash: file.hash })) }
            if (existing) index.songs.splice(index.songs.indexOf(existing), 1, song)
            else index.songs.push(song)
            await writeIndex(index)
            return { name: song.name, songId: song.id, imported: session.saved.map(item => ({ original: item.file.name, id: song.stems.find(stem => stem.name === item.name)!.id })), saved: session.saved.map(item => item.file.name), failed }
          })
          await cleanupImport(id).catch(error => console.error('Import cleanup failed', error))
          res.setHeader('Content-Type', 'application/json')
          return void res.end(JSON.stringify(result))
        }
        return void res.writeHead(405).end()
      }
      if (req.method === 'POST' && req.url === '/duplicates') {
        const input = await requestJson(req)
        if (typeof input.name !== 'string' || !/^[a-f0-9]{64}$/.test(input.hash)) return void res.writeHead(400).end()
        const index = await synchronized(scan)
        const name = input.name.trim().toLowerCase()
        const matches = index.songs.filter(song => song.sourceHash === input.hash || song.name.trim().toLowerCase() === name || song.sourceName?.toLowerCase() === name)
          .map(song => ({ name: song.name, identical: song.sourceHash === input.hash && song.stems.some(stem => !stem.missing) }))
        res.setHeader('Content-Type', 'application/json')
        return void res.end(JSON.stringify({ matches }))
      }
      const save = /^\/save\/([a-f0-9-]+)$/i.exec(req.url ?? '')
      if (req.method === 'POST' && save) {
        const input = await requestJson(req)
        const job = getJob(save[1])
        if (!job || typeof input.filename !== 'string' || input.filename.length > 255 || !/^[a-f0-9]{64}$/.test(input.hash)) return void res.writeHead(400).end()
        const source = (await readdir(job)).find(name => AUDIO_EXTENSIONS.some(extension => name === 'source.' + extension))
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
          let draft = saving.get(save[1])
          if (!draft) {
            const folder = await reserveFolder(title)
            draft = { folder, saved: [] }
            saving.set(save[1], draft)
            setTimeout(() => saving.delete(save[1]), 30 * 60 * 1000).unref()
          }
          const { folder, saved } = draft
          const failed: string[] = []
          const files = (await readdir(join(job, 'stems'), { withFileTypes: true })).filter(file => file.isFile() && !file.isSymbolicLink() && stemName.test(file.name))
          for (const file of files) {
            if (saved.includes(file.name)) continue
            try { await copyStem(join(job, 'stems', file.name), join(base, folder, file.name)); saved.push(file.name) }
            catch { failed.push(file.name) }
          }
          if (!saved.length) throw new Error('Could not save stems. Check disk space and library access.')
          const existing = index.songs.find(song => song.path === folder)
          const song: Song = { ...existing, id: existing?.id ?? randomUUID(), name: title, path: folder, artist: metadata.artist, duration: metadata.duration, sourceHash: input.hash, sourceName: fallback,
            stems: await Promise.all(saved.map(async name => ({ id: existing?.stems.find(stem => stem.name === name)?.id ?? randomUUID(), name, path: folder + '/' + name, contentHash: await hashFile(join(base, folder, name)) }))) }
          if (existing) index.songs.splice(index.songs.indexOf(existing), 1, song)
          else index.songs.push(song)
          await writeIndex(index)
          saving.delete(save[1])
          return { name: title, saved, failed, metadataWarning: metadata.duration === undefined ? 'Could not read song duration or audio tags.' : '' }
        })
        res.setHeader('Content-Type', 'application/json')
        return void res.end(JSON.stringify(result))
      }
      const analysisRoute = /^\/songs\/([a-f0-9-]+)\/analysis$/i.exec(req.url ?? '')
      if (req.method === 'PUT' && analysisRoute) {
        const input = await requestJson(req) as SongAnalysis
        if (!input || !['ready', 'failed'].includes(input.status) || typeof input.fingerprint !== 'string') return void res.writeHead(400).end()
        const status = await synchronized(async () => {
          const current = await scan()
          const visible = current.songs.find(song => song.id === analysisRoute[1])
          if (!visible) return 404
          if (visible.fingerprint !== input.fingerprint) return 409
          const index: Index = JSON.parse(await readFile(indexPath, 'utf8'))
          const song = index.songs.find(item => item.id === visible.id)!
          if (input.status === 'failed' && song.analysis?.status === 'ready' && song.analysis.fingerprint === input.fingerprint) return 204
          song.analysis = req.headers['x-preserve-corrections'] === '1'
            ? { ...input, manualBpm: song.analysis?.manualBpm, manualKey: song.analysis?.manualKey }
            : input
          await writeIndex(index)
          return 204
        })
        return void res.writeHead(status).end()
      }
      const correctionRoute = /^\/songs\/([a-f0-9-]+)\/corrections$/i.exec(req.url ?? '')
      if (req.method === 'PATCH' && correctionRoute) {
        const input = await requestJson(req)
        if (!input || typeof input !== 'object' || Object.keys(input).some(key => key !== 'manualBpm' && key !== 'manualKey') ||
          ('manualBpm' in input && input.manualBpm !== null && (typeof input.manualBpm !== 'number' || !Number.isFinite(input.manualBpm) || input.manualBpm <= 0 || input.manualBpm > 400)) ||
          ('manualKey' in input && input.manualKey !== null && (typeof input.manualKey !== 'string' || !keyByLabel(input.manualKey)))) return void res.writeHead(400).end()
        const found = await synchronized(async () => {
          await scan()
          const index: Index = JSON.parse(await readFile(indexPath, 'utf8'))
          const song = index.songs.find(item => item.id === correctionRoute[1])
          if (!song?.analysis) return false
          if ('manualBpm' in input) song.analysis.manualBpm = input.manualBpm ?? undefined
          if ('manualKey' in input) song.analysis.manualKey = input.manualKey === null ? undefined : keyByLabel(input.manualKey)
          await writeIndex(index)
          return true
        })
        return void res.writeHead(found ? 204 : 404).end()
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
      const identify = /^\/identify\/([a-f0-9-]+)$/i.exec(req.url ?? '')
      if (req.method === 'POST' && identify) {
        const input = await requestJson(req)
        if (!kinds.includes(input.kind)) return void res.writeHead(400).end()
        const found = await synchronized(async () => {
          await scan()
          const index: Index = JSON.parse(await readFile(indexPath, 'utf8'))
          const song = index.songs.find(item => item.unidentified?.some(stem => stem.id === identify[1]))
          const stem = song?.unidentified?.find(item => item.id === identify[1])
          if (!song || !stem) return false
          song.unidentified = song.unidentified!.filter(item => item.id !== stem.id)
          song.stems.push({ ...stem, kind: input.kind })
          await writeIndex(index)
          return true
        })
        return void res.writeHead(found ? 204 : 404).end()
      }
      const exclusion = /^\/(songs|stems)\/([a-f0-9-]+)\/exclusion$/i.exec(req.url ?? '')
      if (req.method === 'PUT' && exclusion) {
        const input = await requestJson(req)
        if (typeof input.excluded !== 'boolean') return void res.writeHead(400).end()
        const found = await synchronized(async () => {
          await scan()
          const index: Index = JSON.parse(await readFile(indexPath, 'utf8'))
          const item = exclusion[1] === 'songs' ? index.songs.find(song => song.id === exclusion[2])
            : index.songs.flatMap(song => [...song.stems, ...(song.unidentified ?? [])]).find(stem => stem.id === exclusion[2])
          if (!item) return false
          item.excluded = input.excluded || undefined
          await writeIndex(index)
          return true
        })
        return void res.writeHead(found ? 204 : 404).end()
      }
      const deletion = /^\/(songs|stems)\/([a-f0-9-]+)\/delete$/i.exec(req.url ?? '')
      if (req.method === 'POST' && deletion) {
        const input = await requestJson(req)
        if (input.confirmed !== true || !input.hashes || typeof input.hashes !== 'object' || Array.isArray(input.hashes)) return void res.writeHead(400).end('Deletion requires confirmation of the selected audio.')
        const result = await synchronized(async () => {
          await scan()
          const index: Index = JSON.parse(await readFile(indexPath, 'utf8'))
          const song = index.songs.find(item => deletion[1] === 'songs' ? item.id === deletion[2] : [...item.stems, ...(item.unidentified ?? [])].some(stem => stem.id === deletion[2]))
          if (!song) return undefined
          const targets = [...song.stems, ...(song.unidentified ?? [])].filter(stem => deletion[1] === 'songs' ? !stem.excluded : stem.id === deletion[2])
          const deleted: string[] = [], failed: string[] = []
          for (const stem of targets) {
            try {
              const folder = join(base, song.path), path = join(folder, stem.name)
              const folderInfo = await lstat(folder), info = await lstat(path)
              const actualBase = await realpath(base), actualFolder = await realpath(folder)
              if (!folderInfo.isDirectory() || folderInfo.isSymbolicLink() || !samePath(actualFolder, join(actualBase, song.path)) || !info.isFile() || info.isSymbolicLink()) throw new Error('Unsafe file path')
              if (!/^[a-f0-9]{64}$/.test(input.hashes[stem.id] ?? '') || await hashFile(path) !== input.hashes[stem.id]) throw new Error('Audio changed since confirmation; refresh and try again')
              await unlink(path)
              deleted.push(stem.name)
            } catch (error) { failed.push(stem.name + ': ' + (error instanceof Error ? error.message : String(error))) }
          }
          return { deleted, failed }
        })
        if (!result) return void res.writeHead(404).end()
        res.setHeader('Content-Type', 'application/json')
        return void res.end(JSON.stringify(result))
      }
      const relink = /^\/relink\/([a-f0-9-]+)$/i.exec(req.url ?? '')
      if (req.method === 'POST' && relink) {
        if (req.headers['x-confirm-relink'] !== '1') return void res.writeHead(400).end('Relinking requires confirmation.')
        const dir = await mkdtemp(join(tmpdir(), 'shenaniganz-relink-'))
        const source = join(dir, 'replacement.wav')
        try {
          await pipeline(req, createWriteStream(source, { flags: 'wx' }))
          if ((await probe(source)).duration === undefined) return void res.writeHead(400).end('Cannot read WAV audio.')
          const restored = await synchronized(async () => {
            const index = await scan()
            const song = index.songs.find(item => [...item.stems, ...(item.unidentified ?? [])].some(stem => stem.id === relink[1]))
            const stem = song && [...song.stems, ...(song.unidentified ?? [])].find(item => item.id === relink[1])
            if (!song || !stem || (!stem.missing && req.headers['x-allow-replacement'] !== '1')) return false
            const hash = await hashFile(source)
            const replacement = hash !== stem.contentHash || !stem.contentHash
            if (!replacement && !stem.missing) return true
            if (replacement && req.headers['x-allow-replacement'] !== '1') throw new Error('The replacement does not match the original audio. Different replacements require workspace recovery support.')
            if (replacement && (req.headers['x-expected-original'] !== (stem.contentHash ?? 'none') || req.headers['x-replacement-hash'] !== hash)) throw new Error('Audio identity changed since confirmation; please review the replacement again.')
            const acceptedHashes = new Set([...(stem.replacementHistory ?? []), stem.contentHash ?? 'none'])
            let releaseWorkspace: (() => Promise<void>) | undefined
            if (replacement) {
              const workspaces = join(base, '.workspaces')
              await mkdir(workspaces, { recursive: true })
              releaseWorkspace = await lock(workspaces, { lockfilePath: join(workspaces, '.write-lock'), stale: 60000, retries: { retries: 100, factor: 1, minTimeout: 50, maxTimeout: 50 } })
              try {
                const store = JSON.parse(await readFile(join(workspaces, 'workspaces.json'), 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return '{"revision":0,"workspaces":[]}'; throw error }))
                if (String(store.revision ?? 0) !== req.headers['x-workspace-revision']) throw new Error('Workspaces changed since confirmation; review the replacement again.')
                if (!Array.isArray(store.workspaces)) throw new Error('Cannot inspect saved workspaces; the replacement was not applied.')
                for (const workspace of store.workspaces) {
                  if (!Array.isArray(workspace.stems)) throw new Error('Cannot inspect saved workspace stems; the replacement was not applied.')
                  if (!workspace.stems.some((item: { libraryStemId?: string }) => item?.libraryStemId === stem.id)) continue
                  const savedHash: unknown = workspace.sourceFingerprints?.[stem.id]
                  if (savedHash !== undefined) {
                    if (typeof savedHash !== 'string' || !/^[a-f0-9]{64}$/.test(savedHash)) throw new Error('A saved workspace audio identity is invalid; the replacement was not applied.')
                    acceptedHashes.add(savedHash)
                  } else acceptedHashes.add('none')
                }
                if (acceptedHashes.size > 1000) throw new Error('Too many previous audio identities; the replacement was not applied.')
              } catch (error) { await releaseWorkspace(); throw error }
            }
            try {
            const folder = join(base, song.path)
            await mkdir(folder, { recursive: false }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error })
            const actualBase = await realpath(base)
            const folderInfo = await lstat(folder)
            if (!folderInfo.isDirectory() || folderInfo.isSymbolicLink() || !samePath(await realpath(folder), join(actualBase, song.path))) throw new Error('Library folder is not safe for relinking.')
            const newName = stem.changed || !stem.missing ? stem.name.replace(/\.wav$/i, '') + ' recovered ' + randomUUID() + '.wav' : stem.name
            await copyStem(source, join(folder, newName))
            if (replacement || stem.changed) {
              stem.name = newName
              stem.path = song.path + '/' + newName
              stem.contentHash = hash
              delete stem.hashSignature
              delete stem.missing
              delete stem.changed
              delete stem.unreadable
              if (replacement) stem.replacementHistory = [...acceptedHashes]
              try { await writeIndex(index) }
              catch (error) {
                throw new Error('Could not update the library after copying the replacement. The copied audio was preserved at ' + join(folder, newName) + '. ' + (error instanceof Error ? error.message : String(error)))
              }
            }
            await scan()
            return true
            } finally { await releaseWorkspace?.() }
          })
          return void res.writeHead(restored ? 204 : 409).end(restored ? undefined : 'Stem is no longer missing.')
        } finally { await rm(dir, { recursive: true, force: true }) }
      }
      if (req.method !== 'GET') return void res.writeHead(405).end()
      const index = await synchronized(scan)
      if (req.url === '/' || req.url === '') {
        res.setHeader('Content-Type', 'application/json')
        return void res.end(JSON.stringify({ songs: index.songs.map(({ id, name, artist, duration, stems, unidentified, fingerprint, analysis, analysisError, excluded }) =>
          ({ id, name, artist, duration, fingerprint, analysis, analysisError, excluded, stems: stems.map(({ id, name, kind, missing, changed, excluded, contentHash, replacementHistory }) => ({ id, name, kind, missing, changed, excluded, contentHash, replacementHistory })),
            unidentified: (unidentified ?? []).map(({ id, name, missing, changed, excluded, contentHash, replacementHistory }) => ({ id, name, missing, changed, excluded, contentHash, replacementHistory })) })) }))
      }
      const match = /^\/stems\/([a-f0-9-]+)$/i.exec(req.url ?? '')
      const stem = index.songs.flatMap(song => [...song.stems, ...(song.unidentified ?? [])]).find(item => item.id === match?.[1])
      if (!stem) return void res.writeHead(404).end()
      if (stem.missing) return void res.writeHead(404).end('Stem file is missing.')
      const path = resolve(base, stem.path)
      if (relative(base, path).startsWith('..') || dirname(path) === base || basename(path) !== stem.name)
        return void res.writeHead(403).end()
      const actual = await realpath(path)
      const actualBase = await realpath(base)
      if (!actual.startsWith(actualBase + sep)) return void res.writeHead(403).end()
      const dir = await mkdtemp(join(tmpdir(), 'shenaniganz-playback-'))
      const snapshot = join(dir, 'stem.wav')
      try {
        await copyFile(actual, snapshot, constants.COPYFILE_EXCL)
        if (!stem.contentHash || await hashFile(snapshot) !== stem.contentHash) return void res.writeHead(409).end('Stem audio changed while loading; refresh the library.')
        res.setHeader('Content-Type', 'audio/wav')
        await pipeline(createReadStream(snapshot), res).catch(() => res.destroy())
      } finally { await rm(dir, { recursive: true, force: true }) }
    } catch (error) {
      if (!res.headersSent) res.writeHead(500).end(error instanceof Error ? error.message : 'Library unavailable')
      else res.destroy()
    }
  }
}
