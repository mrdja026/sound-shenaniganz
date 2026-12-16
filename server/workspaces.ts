import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Connect } from 'vite'
import { lock } from 'proper-lockfile'

function validStore(value: any): boolean {
  if (!value || value.version !== 1 || typeof value.active !== 'string' || !Array.isArray(value.workspaces) || value.workspaces.length > 1000) return false
  const ids = new Set<string>(), names = new Set<string>()
  for (const workspace of value.workspaces) {
    if (!workspace || typeof workspace.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(workspace.id) || ids.has(workspace.id) ||
      typeof workspace.name !== 'string' || !workspace.name.trim() || workspace.name.length > 255 || names.has(workspace.name.toLowerCase()) || !Array.isArray(workspace.stems)) return false
    ids.add(workspace.id); names.add(workspace.name.toLowerCase())
    if (workspace.sourceFingerprints !== undefined && (!workspace.sourceFingerprints || typeof workspace.sourceFingerprints !== 'object' || Array.isArray(workspace.sourceFingerprints) ||
      Object.entries(workspace.sourceFingerprints).some(([id, value]) => !/^[a-f0-9-]{36}$/i.test(id) || typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)))) return false
    if (workspace.sourceFingerprints && workspace.stems.some((stem: any) => typeof workspace.sourceFingerprints[stem.libraryStemId] !== 'string')) return false
    const stems = new Set<string>()
    for (const stem of workspace.stems) {
      if (!stem || typeof stem.id !== 'string' || stems.has(stem.id) || typeof stem.name !== 'string' || typeof stem.sound !== 'string' ||
        typeof stem.libraryStemId !== 'string' || !/^[a-f0-9-]{36}$/i.test(stem.libraryStemId) || typeof stem.librarySongId !== 'string' || !/^[a-f0-9-]{36}$/i.test(stem.librarySongId) ||
        typeof stem.volume !== 'number' || !Number.isFinite(stem.volume) || stem.volume < 0 || stem.volume > 1.5 || typeof stem.muted !== 'boolean' || typeof stem.solo !== 'boolean' ||
        !stem.song || typeof stem.song.id !== 'string' || typeof stem.song.name !== 'string' || typeof stem.song.color !== 'string' || !Number.isFinite(stem.song.offset) || stem.song.offset < 0) return false
      stems.add(stem.id)
      if (stem.sourceSampleRate !== undefined && (!Number.isInteger(stem.sourceSampleRate) || stem.sourceSampleRate < 8000 || stem.sourceSampleRate > 384000)) return false
      if (stem.sourceDuration !== undefined && (!Number.isFinite(stem.sourceDuration) || stem.sourceDuration <= 0 || stem.sourceDuration > 10000000)) return false
      const tempo = stem.song.tempoMatch
      if (tempo !== undefined && (!tempo || !['applied', 'stale', 'failed'].includes(tempo.status) ||
        !Number.isFinite(tempo.ratio) || tempo.ratio <= 0 || tempo.ratio > 100 ||
        !Number.isFinite(tempo.targetBpm) || tempo.targetBpm <= 0 || !Number.isFinite(tempo.sourceBpm) || tempo.sourceBpm <= 0 ||
        typeof tempo.fingerprint !== 'string' || typeof tempo.referenceId !== 'string' || typeof tempo.referenceFingerprint !== 'string')) return false
      const key = stem.song.keyMatch
      if (key !== undefined && (!key || !['applied', 'stale', 'failed'].includes(key.status) ||
        !['whole-song-except-drums', 'vocals-only'].includes(key.scope) || !Number.isInteger(key.semitones) || Math.abs(key.semitones) > 12 ||
        !key.targetKey || typeof key.targetKey.label !== 'string' || typeof key.sourceKeyLabel !== 'string' ||
        typeof key.referenceId !== 'string' || typeof key.targetSongId !== 'string' || typeof key.fingerprint !== 'string' ||
        typeof key.targetFingerprint !== 'string' || typeof key.referenceFingerprint !== 'string')) return false
      if (stem.clips !== undefined && (!Array.isArray(stem.clips) || !stem.clips.length || stem.clips.some((clip: any) => !clip || !Number.isFinite(clip.start) || clip.start < 0 || !Number.isFinite(clip.sourceStart) || clip.sourceStart < 0 || !Number.isFinite(clip.sourceEnd) || clip.sourceEnd <= clip.sourceStart))) return false
      if (stem.clips) {
        const clips = [...stem.clips].sort((a: any, b: any) => a.start - b.start)
        const ratio = tempo?.status === 'applied' ? tempo.ratio : 1
        const map = (time: number) => stem.sourceSampleRate ? Math.round(time * stem.sourceSampleRate / ratio) / stem.sourceSampleRate : time / ratio
        if (clips.some((clip: any, index: number) => index > 0 && clips[index - 1].start + map(clips[index - 1].sourceEnd) - map(clips[index - 1].sourceStart) > clip.start + 1e-8)) return false
      }
    }
  }
  return ids.has(value.active)
}

export function createWorkspaces(libraryRoot: string): Connect.NextHandleFunction {
  const folder = join(libraryRoot, '.workspaces')
  const path = join(folder, 'workspaces.json')
  let pending: Promise<unknown> = Promise.resolve()
  async function acquireLock() {
    return lock(folder, { lockfilePath: join(folder, '.write-lock'), stale: 60000,
      retries: { retries: 100, factor: 1, minTimeout: 50, maxTimeout: 50 } })
  }
  return (req, res) => {
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '') || req.headers['x-stem-request'] !== '1' || (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) return void res.writeHead(403).end()
    const run = pending.then(async () => {
      await mkdir(folder, { recursive: true })
      const release = await acquireLock()
      try {
      let data: { version: number, active: string, workspaces: unknown[] }
      try {
        data = JSON.parse(await readFile(path, 'utf8'))
        if (!validStore(data)) throw new Error('Invalid workspace file')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        data = { version: 1, active: '', workspaces: [] }
      }
      if (req.method === 'GET') { res.setHeader('Content-Type', 'application/json'); return void res.end(JSON.stringify(data)) }
      if (req.method !== 'PUT') return void res.writeHead(405).end()
      const expectedStem = req.headers['x-expected-library-stem']
      const expectedHash = req.headers['x-expected-library-hash']
      if (expectedStem !== undefined || expectedHash !== undefined) {
        if (typeof expectedStem !== 'string' || !/^[a-f0-9-]{36}$/i.test(expectedStem) || typeof expectedHash !== 'string' || !/^[a-f0-9]{64}$/.test(expectedHash)) return void res.writeHead(400).end('Invalid audio identity precondition')
        const library = JSON.parse(await readFile(join(libraryRoot, 'library.json'), 'utf8')) as { songs: { stems: { id: string, contentHash?: string }[], unidentified?: { id: string, contentHash?: string }[] }[] }
        const stem = library.songs.flatMap(song => [...song.stems, ...(song.unidentified ?? [])]).find(item => item.id === expectedStem)
        if (stem?.contentHash !== expectedHash) return void res.writeHead(409).end('Replacement audio changed since confirmation. Review it again.')
      }
      let body = ''
      for await (const chunk of req) { body += chunk.toString(); if (body.length > 4_000_000) throw new Error('Workspace is too large') }
      const next = JSON.parse(body)
      if (!validStore(next)) return void res.writeHead(400).end('Invalid workspace data')
      const currentRevision = Number.isSafeInteger((data as any).revision) ? (data as any).revision : 0
      if (next.revision !== currentRevision) return void res.writeHead(409).end('Workspace data changed in another window. Reload before saving.')
      next.revision = currentRevision + 1
      const temporary = join(folder, '.workspaces-' + randomUUID() + '.tmp')
      await writeFile(temporary, JSON.stringify(next), { flag: 'wx' })
      await rename(temporary, path)
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ revision: next.revision }))
      } finally { await release() }
    }).catch(error => { if (!res.headersSent) res.writeHead(500).end(error instanceof Error ? error.message : 'Workspace error') })
    pending = run
  }
}
