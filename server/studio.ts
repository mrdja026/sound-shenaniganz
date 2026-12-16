import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import type { Connect } from 'vite'
import { runAnalysis } from './analysis'
import { watch } from './python'

// Server side of the studio screen: waveforms, whole-song analysis and saved projects.
// Everything it writes lives in <library>/.studio, so the classic workspaces are never touched.

const STEMS = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']
const uuid = /^[a-f0-9-]{36}$/i
export const PEAK_RATE = 100
const DECODE_RATE = 44100
// Separated stems can be louder than full scale, which FLAC cannot hold. They are stored quieter and raised again in the header below.
const STORED_GAIN = 0.25
const CACHE_LIMIT = 3 * 1024 ** 3
const STRETCH_VERSION = 1

type StoredStem = { id: string, name: string, path: string, kind?: string, missing?: boolean, excluded?: boolean }
type StoredSong = { id: string, path: string, stems: StoredStem[] }
type Options = { trash?: (path: string) => Promise<void> }

const finite = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
const channel = (value: any) => value && finite(value.volume, 0, 2) && typeof value.muted === 'boolean' && typeof value.solo === 'boolean'

export function validProjects(value: any): boolean {
  if (!value || value.version !== 1 || !Array.isArray(value.projects) || !value.projects.length || value.projects.length > 1000) return false
  const ids = new Set<string>()
  for (const project of value.projects) {
    if (!project || typeof project.id !== 'string' || !uuid.test(project.id) || ids.has(project.id) || typeof project.name !== 'string' ||
      !project.name.trim() || project.name.length > 255 || !(project.bpm === null || finite(project.bpm, 20, 400)) ||
      !(project.key === undefined || project.key === null || /^([1-9]|1[0-2])[dm]$/.test(project.key)) ||
      !Array.isArray(project.tracks) || project.tracks.length > 200) return false
    ids.add(project.id)
    for (const track of project.tracks) {
      if (!channel(track) || typeof track.id !== 'string' || typeof track.songId !== 'string' || !uuid.test(track.songId) ||
        !track.stems || !STEMS.every(stem => channel(track.stems[stem])) || !Array.isArray(track.sections) || track.sections.length > 2000 ||
        (track.sync !== undefined && (typeof track.sync !== 'boolean' || typeof track.auto !== 'boolean' || !(track.tempo === null || finite(track.tempo, 10, 500)) ||
          !finite(track.semitones, -12, 12)))) return false
      for (const section of track.sections) {
        if (!section || typeof section.id !== 'string' || !finite(section.start, 0, 1e6) || !finite(section.a, 0, 1e6) || !finite(section.b, 0, 1e6) ||
          section.b <= section.a || (section.part !== undefined && !STEMS.includes(section.part)) || !section.on || !STEMS.every(stem => typeof section.on[stem] === 'boolean')) return false
      }
    }
  }
  return ids.has(value.active)
}

function ffmpeg(args: string[], onData?: (chunk: Buffer) => void) {
  return new Promise<void>((done, fail) => {
    const child = spawn('ffmpeg', ['-v', 'error', '-nostdin', ...args], { windowsHide: true })
    let detail = ''
    child.stderr.on('data', chunk => { detail = (detail + chunk).slice(-500) })
    if (onData) child.stdout.on('data', onData)
    else child.stdout.resume()
    child.on('error', () => fail(new Error('FFmpeg is not available.')))
    child.on('close', code => code === 0 ? done() : fail(new Error(detail.trim() || 'Could not read the audio.')))
  })
}

// Peak and RMS per 10 ms, square-root companded so quiet parts keep their detail in one byte.
export async function readPeaks(path: string) {
  const perPoint = DECODE_RATE / PEAK_RATE * 2
  const peaks: number[] = [], levels: number[] = []
  let rest = Buffer.alloc(0), count = 0, peak = 0, sum = 0
  const byte = (value: number) => Math.min(255, Math.round(255 * Math.sqrt(Math.min(1, value / 1.5))))
  const flush = () => { if (count) { peaks.push(byte(peak)); levels.push(byte(Math.sqrt(sum / count))); count = 0; peak = 0; sum = 0 } }
  await ffmpeg(['-i', path, '-map', '0:a:0', '-ac', '2', '-ar', String(DECODE_RATE), '-f', 'f32le', '-'], chunk => {
    const data = rest.length ? Buffer.concat([rest, chunk]) : chunk
    const whole = data.length - data.length % 4
    for (let i = 0; i < whole; i += 4) {
      const value = Math.abs(data.readFloatLE(i))
      if (value > peak) peak = value
      sum += value * value
      if (++count === perPoint) flush()
    }
    rest = Buffer.from(data.subarray(whole))
  })
  flush()
  return Buffer.concat([Buffer.from(peaks), Buffer.from(levels)])
}

// Decodes a stem, changes its speed and pitch, and stores it as FLAC.
async function stretch(source: string, target: string, ratio: number, semitones: number, mode: 'drums' | 'tonal', signal: AbortSignal) {
  const helper = process.env.SHENANIGANZ_STRETCH || resolve('media/desktop-build/stretch/shenaniganz-stretch')
  const raw = ['-f', 'f32le', '-ac', '2', '-ar', String(DECODE_RATE)], quiet = ['-v', 'error', '-nostdin']
  const decode = watch(spawn('ffmpeg', [...quiet, '-i', source, '-map', '0:a:0', ...raw, '-'], { signal, stdio: ['ignore', 'pipe', 'pipe'] }))
  const change = watch(spawn(helper, [String(ratio), String(semitones), mode], { signal, stdio: ['pipe', 'pipe', 'pipe'] }))
  const encode = watch(spawn('ffmpeg', ['-v', 'error', ...raw, '-i', 'pipe:0', '-af', `volume=${STORED_GAIN}:precision=float`, '-c:a', 'flac', '-sample_fmt', 's32', '-compression_level', '2', '-f', 'flac', '-y', target],
    { signal, stdio: ['pipe', 'ignore', 'pipe'] }))
  let detail = ''
  const steps = [decode, change, encode].map(child => new Promise<void>((done, fail) => {
    child.stderr!.on('data', chunk => { detail = (detail + chunk).slice(-400) })
    child.on('error', error => fail(child === change && (error as NodeJS.ErrnoException).code === 'ENOENT' ? new Error('The tempo helper is missing from the app.') : error))
    child.on('close', code => code === 0 ? done() : fail(new Error(detail.trim() || 'Could not change the tempo.')))
  }))
  // A step that stops early closes its pipe; the reason is reported by that step.
  change.stdin!.on('error', () => {})
  encode.stdin!.on('error', () => {})
  decode.stdout!.pipe(change.stdin!)
  change.stdout!.pipe(encode.stdin!)
  try { await Promise.all(steps) }
  catch (error) { for (const child of [decode, change, encode]) child.kill(); await Promise.allSettled(steps); throw error }
}

export function createStudio(root: string, options: Options = {}): Connect.NextHandleFunction {
  const base = resolve(root), folder = join(base, '.studio'), path = join(folder, 'projects.json')
  let pending: Promise<unknown> = Promise.resolve()
  let backedUp = false
  const reading = new Map<string, Promise<Buffer>>()
  const stretching = new Map<string, { work: Promise<void>, users: number, stop: AbortController }>()

  async function songs(): Promise<StoredSong[]> {
    const index = JSON.parse(await readFile(join(base, 'library.json'), 'utf8'))
    return Array.isArray(index?.songs) ? index.songs : []
  }
  async function stemPath(stem: StoredStem) {
    const actual = await realpath(join(base, stem.path))
    if (!actual.startsWith(await realpath(base) + sep)) throw new Error('Unsafe stem path.')
    return actual
  }
  async function peaks(stem: StoredStem) {
    const file = await stemPath(stem), info = await stat(file)
    const key = createHash('sha256').update([stem.id, info.size, info.mtimeMs, PEAK_RATE].join(':')).digest('hex')
    const cached = join(folder, 'peaks', key)
    const running = reading.get(key)
    if (running) return running
    const work = (async () => {
      const saved = await readFile(cached).catch(() => undefined)
      if (saved?.length) return saved
      const data = await readPeaks(file)
      await mkdir(join(folder, 'peaks'), { recursive: true })
      const temporary = cached + '.' + randomUUID() + '.tmp'
      await writeFile(temporary, data)
      await rename(temporary, cached)
      return data
    })()
    reading.set(key, work)
    void work.finally(() => reading.delete(key)).catch(() => {})
    return work
  }
  async function tidyCache() {
    const directory = join(folder, 'stretch'), files = await Promise.all((await readdir(directory)).filter(name => name.endsWith('.flac')).map(async name => {
      const { size, mtimeMs } = await stat(join(directory, name))
      return { path: join(directory, name), size, mtimeMs }
    }))
    let total = files.reduce((sum, file) => sum + file.size, 0)
    for (const file of files.sort((a, b) => a.mtimeMs - b.mtimeMs)) {
      if (total <= CACHE_LIMIT || Date.now() - file.mtimeMs < 10 * 60 * 1000) break
      await rm(file.path, { force: true })
      total -= file.size
    }
  }
  // The prepared sound of a stem, or null when only a ready one was asked for.
  async function stretched(stem: StoredStem, ratio: number, semitones: number, cachedOnly: boolean, closed: (stop: () => void) => void) {
    const file = await stemPath(stem), info = await stat(file)
    const mode = (stem.kind ?? stem.name.replace(/\.wav$/i, '')).toLowerCase() === 'drums' && semitones === 0 ? 'drums' : 'tonal'
    const key = createHash('sha256').update([STRETCH_VERSION, stem.id, info.size, info.mtimeMs, ratio, semitones, mode].join(':')).digest('hex')
    const target = join(folder, 'stretch', key + '.flac')
    if (await stat(target).catch(() => null)) { await utimes(target, new Date(), new Date()).catch(() => {}); return readFile(target) }
    if (cachedOnly) return null
    let job = stretching.get(key)
    if (!job) {
      const stop = new AbortController(), temporary = target + '.' + randomUUID() + '.tmp'
      const work = (async () => {
        await mkdir(join(folder, 'stretch'), { recursive: true })
        try { await stretch(file, temporary, ratio, semitones, mode, stop.signal); await rename(temporary, target) }
        catch (error) { await rm(temporary, { force: true }); throw error }
        await tidyCache().catch(error => console.error('Could not tidy the sound cache', error))
      })()
      job = { work, users: 0, stop }
      stretching.set(key, job)
      void work.catch(() => {}).finally(() => stretching.delete(key))
    }
    const mine = job
    mine.users++
    closed(() => { if (--mine.users === 0) mine.stop.abort() })
    await mine.work
    return readFile(target)
  }
  async function trashSong(song: StoredSong) {
    const path = join(base, song.path), actual = await realpath(path)
    if (!(await lstat(path)).isDirectory() || !actual.startsWith(await realpath(base) + sep)) throw new Error('Unsafe song folder.')
    if (options.trash) return options.trash(actual)
    // Without the desktop app there is no system Trash, so the folder is only moved aside.
    await mkdir(join(folder, 'trash'), { recursive: true })
    await rename(actual, join(folder, 'trash', randomUUID()))
  }
  async function analyzeSong(song: StoredSong) {
    const usable = song.stems.filter(stem => !stem.missing && !stem.excluded)
    if (!usable.length) throw new Error('No stems to analyze.')
    const isDrums = (stem: StoredStem) => (stem.kind ?? stem.name.replace(/\.wav$/i, '')).toLowerCase() === 'drums'
    const drums = usable.filter(isDrums), pitched = usable.filter(stem => !isDrums(stem)), fallback = !drums.length
    const directory = await mkdtemp(join(tmpdir(), 'shenaniganz-studio-'))
    try {
      const mixdown = async (stems: StoredStem[], name: string) => {
        const target = join(directory, name)
        const inputs = (await Promise.all(stems.map(stemPath))).flatMap(file => ['-i', file])
        const filter = stems.length > 1 ? ['-filter_complex', `amix=inputs=${stems.length}:normalize=0`] : []
        await ffmpeg([...inputs, ...filter, '-ac', '1', '-ar', '22050', '-c:a', 'pcm_f32le', target])
        return target
      }
      const [tempo, key] = await Promise.all([
        mixdown(fallback ? usable : drums, 'tempo.wav').then(file => runAnalysis('tempo', file, fallback)),
        pitched.length ? mixdown(pitched, 'key.wav').then(file => runAnalysis('key', file, false)) : null,
      ])
      return {
        bpm: tempo.bpm ?? null, bpmConfidence: tempo.confidence ?? 0, bpmAlternatives: tempo.alternatives ?? [],
        key: key?.key ?? null, keyConfidence: key?.confidence ?? 0, keyAlternatives: key?.alternatives ?? [],
        firstBeat: tempo.firstBeat ?? null, downbeat: tempo.downbeat ?? null, beats: tempo.beats ?? [],
        beatConfidence: tempo.beatConfidence ?? 0, tempoFallback: fallback,
      }
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(error => console.error('Temporary analysis cleanup failed', error))
    }
  }
  async function readProjects() {
    let text: string
    try { text = await readFile(path, 'utf8') }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
    const data = JSON.parse(text)
    if (!validProjects(data)) throw new Error('The saved projects file cannot be read. It was left unchanged.')
    return data
  }

  return async (req, res) => {
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '') || req.headers['x-stem-request'] !== '1' ||
      (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) return void res.writeHead(403).end()
    res.setHeader('Cache-Control', 'no-store')
    const json = (value: unknown) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)) }
    try {
      const [, action, id] = (req.url ?? '').split('?')[0].split('/')
      if (action === 'stretch' && req.method === 'GET') {
        const query = new URL(req.url!, 'http://localhost').searchParams, ratio = Number(query.get('ratio')), semitones = Number(query.get('semitones'))
        if (!finite(ratio, 0.5, 2) || !Number.isInteger(semitones) || Math.abs(semitones) > 12) return void res.writeHead(400).end('Invalid tempo or key.')
        const stem = (await songs()).flatMap(song => song.stems).find(item => item.id === id && !item.missing)
        if (!stem) return void res.writeHead(404).end('This stem is no longer in the library.')
        const data = await stretched(stem, ratio, semitones, query.has('cached'), stop => res.once('close', stop))
        if (!data) return void res.writeHead(204).end()
        res.setHeader('Content-Type', 'audio/flac')
        res.setHeader('X-Gain', String(1 / STORED_GAIN))
        return void res.end(data)
      }
      if (action === 'trash' && req.method === 'POST') {
        const song = (await songs()).find(item => item.id === id)
        if (!song) return void res.writeHead(404).end('This song is no longer in the library.')
        await trashSong(song)
        return void res.writeHead(204).end()
      }
      if (action === 'peaks' && req.method === 'GET') {
        const stem = (await songs()).flatMap(song => song.stems).find(item => item.id === id)
        if (!stem) return void res.writeHead(404).end()
        const data = await peaks(stem)
        res.setHeader('Content-Type', 'application/octet-stream')
        return void res.end(data)
      }
      if (action === 'analyze' && req.method === 'POST') {
        const song = (await songs()).find(item => item.id === id)
        if (!song) return void res.writeHead(404).end()
        return void json(await analyzeSong(song))
      }
      if (action === 'projects' && req.method === 'GET') return void json(await readProjects())
      if (action === 'projects' && req.method === 'PUT') {
        let body = ''
        for await (const chunk of req) { body += chunk.toString(); if (body.length > 8_000_000) throw new Error('Projects are too large.') }
        const next = JSON.parse(body)
        if (!validProjects(next)) return void res.writeHead(400).end('Invalid project data.')
        const work = pending.catch(() => {}).then(async () => {
          const current = await readProjects()
          if ((current?.revision ?? 0) !== (next.revision ?? 0)) return 409
          await mkdir(folder, { recursive: true })
          if (current && !backedUp) await copyFile(path, join(folder, 'projects.backup.json'))
          backedUp = true
          next.revision = (current?.revision ?? 0) + 1
          const temporary = join(folder, '.projects-' + randomUUID() + '.tmp')
          await writeFile(temporary, JSON.stringify(next), { flag: 'wx' })
          await rename(temporary, path)
          return 200
        })
        pending = work
        if (await work === 409) return void res.writeHead(409).end('Projects changed in another window.')
        return void json({ revision: next.revision })
      }
      res.writeHead(404).end()
    } catch (error) {
      if (!res.headersSent) res.writeHead(500).end(error instanceof Error ? error.message : 'Studio error')
      else res.destroy()
    }
  }
}
