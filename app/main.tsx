import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FolderOpen, Pause, Play, SkipBack, Plus, Layers3 } from 'lucide-react'
import '@fontsource-variable/space-grotesk'
import '@fontsource/ibm-plex-mono/latin-500.css'
import { Orbit, Ribbons } from './Orbit'
import { Transport, type ClipRange } from './transport'
import { Mixer, newSong, soundOf, type KeyMatch, type Stem, type Song, type TempoMatch } from './Mixer'
import { Separation } from './Separation'
import { Library, type LibrarySong } from './Library'
import { saveLibraryCorrections } from './libraryCorrections'
import { Meter } from './meter'
import { renderMix } from './export'
import { AnalysisPanel } from './AnalysisPanel'
import {
  effectiveBpm, effectiveKey, requestSongAnalysis, songFingerprint, songsFromStems,
  type KeyInfo, type SongAnalysis,
} from './analysis'
import { expectedFrameCount, requestTransform } from './transform'
import { clipsOverlap, effectiveClip, sourceClips, tempoRatio } from './clipMapping'
import {
  effectiveReferenceKey, semitoneLabel, stemAffectedByKeyScope,
  type KeyMatchPlan,
} from './matching'
import './style.css'

const digits = (n: number) => String(Math.floor(n)).padStart(2, '0')
const clock = (s: number) => digits(s / 60) + ':' + digits(s % 60)
let stemSerial = 0

async function audioFingerprint(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('')
}

function playbackClips(stems: Stem[]) {
  return stems.flatMap<Stem & { clip?: ClipRange }>(stem => stem.unavailable ? [] : sourceClips(stem).filter(clip => clip.sourceEnd <= stem.originalBuffer.duration).map(clip => ({ ...stem, clip: effectiveClip(clip, tempoRatio(stem), stem.buffer.sampleRate) })))
}

type SavedStem = Omit<Stem, 'buffer' | 'originalBuffer' | 'sourceFile' | 'unavailable'> & { sourceSampleRate?: number }
type Workspace = { id: string, name: string, stems: SavedStem[], sourceFingerprints?: Record<string, string> }
type WorkspaceStore = { version: 1, active: string, workspaces: Workspace[], revision?: number }
type ArrangementEdit = { before: Stem[], after: Stem[] }

function savedStems(stems: Stem[]): SavedStem[] {
  const protectedSongs = new Set<string>()
  for (const { song } of stems) {
    if (song.tempoMatch?.status === 'applied') { protectedSongs.add(song.id); protectedSongs.add(song.tempoMatch.referenceId) }
    if (song.keyMatch?.status === 'applied') { protectedSongs.add(song.id); protectedSongs.add(song.keyMatch.referenceId); protectedSongs.add(song.keyMatch.targetSongId) }
  }
  return stems.map(({ buffer: _buffer, originalBuffer, sourceFile: _file, unavailable, song, ...stem }) => {
    if (unavailable) {
      const saved = unavailable.saved as SavedStem
      if (protectedSongs.has(song.id) || song.analysis?.manualBpm !== undefined || song.analysis?.manualKey !== undefined) return { ...saved, song }
      const { analysis: _analysis, ...withoutAnalysis } = song
      return { ...saved, song: withoutAnalysis }
    }
    if (protectedSongs.has(song.id) || song.analysis?.manualBpm !== undefined || song.analysis?.manualKey !== undefined) return { ...stem, song, sourceSampleRate: originalBuffer.sampleRate, sourceDuration: originalBuffer.duration }
    const { analysis: _analysis, ...withoutAnalysis } = song
    return { ...stem, song: withoutAnalysis, sourceSampleRate: originalBuffer.sampleRate, sourceDuration: originalBuffer.duration }
  })
}

function App() {
  const input = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const audio = useRef<AudioContext | null>(null)
  const meter = useRef<Meter | null>(null)
  const playbackRequest = useRef(0)
  const transport = useRef<Transport | null>(null)
  const [stems, setStems] = useState<Stem[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState('')
  const [separating, setSeparating] = useState(false)
  const processingRef = useRef(false)
  processingRef.current = !!loading || separating
  const [libraryRevision, setLibraryRevision] = useState(0)
  const [libraryRetry, setLibraryRetry] = useState<{ id: string, serial: number }>()
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [importName, setImportName] = useState('')
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [peak, setPeak] = useState(0)
  const [clipped, setClipped] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [activity, setActivity] = useState<string[]>([])
  const [correctionFailures, setCorrectionFailures] = useState<Record<string, string>>({})
  const [analysisTick, setAnalysisTick] = useState(0)
  const stemsRef = useRef<Stem[]>([])
  const history = useRef<{ undo: ArrangementEdit[], redo: ArrangementEdit[] }>({ undo: [], redo: [] })
  const historyMutation = useRef(false)
  const [, setHistoryRevision] = useState(0)
  const analysisBusy = useRef(false)
  const libraryAdding = useRef(false)
  const addingFiles = useRef(false)
  const librarySongsRef = useRef<LibrarySong[]>([])
  const deferredLibrarySongs = useRef<LibrarySong[] | null>(null)
  const pendingCorrections = useRef(new Map<string, { bpmChanged: boolean, keyChanged: boolean, generation: number, acknowledged: number, manualBpm?: number, manualKey?: KeyInfo }>())
  const matchingSongs = useRef(new Set<string>())
  const transformCache = useRef(new Map<string, AudioBuffer>())
  const loadedFingerprints = useRef(new WeakMap<AudioBuffer, string>())
  const sourceFileHashes = useRef(new WeakMap<File, string>())
  const workspaceStore = useRef<WorkspaceStore>({ version: 1, active: '', workspaces: [] })
  const workspaceReady = useRef(false)
  const workspaceBusyRef = useRef(false)
  const workspaceDirty = useRef(false)
  const workspaceSaveError = useRef('')
  const savedSignature = useRef('[]')
  const workspaceQueue = useRef<Promise<void>>(Promise.resolve())
  const [workspaceList, setWorkspaceList] = useState<Workspace[]>([])
  const [workspaceId, setWorkspaceId] = useState('')
  const [workspaceStatus, setWorkspaceStatus] = useState('Loading workspace…')
  const [workspaceBusy, setWorkspaceBusy] = useState(true)
  const [workspaceRecovery, setWorkspaceRecovery] = useState('')
  const [analysisRestoreWarning, setAnalysisRestoreWarning] = useState('')
  const preserveRestoredAnalysis = useRef(new Set<string>())
  const restoredCorrectionEdits = useRef(new Map<string, { bpmChanged?: boolean, keyChanged?: boolean, manualBpm?: number, manualKey?: KeyInfo }>())
  const [workspaceNameMode, setWorkspaceNameMode] = useState<'new' | 'copy'>()
  const [workspaceName, setWorkspaceName] = useState('')
  const duration = Math.max(transport.current?.duration ?? 0, ...stems.flatMap(stem => sourceClips(stem).map(clip => clip.start + (clip.sourceEnd - clip.sourceStart) / tempoRatio(stem))), stems.some(stem => stem.unavailable) ? 1 : 0)
  const songs = useMemo(() => songsFromStems(stems), [stems])

  async function persistWorkspace(store: WorkspaceStore, expectedAudio?: { id: string, hash: string }) {
    store.revision ??= 0
    const headers: Record<string, string> = { 'X-Stem-Request': '1', 'Content-Type': 'application/json' }
    if (expectedAudio) { headers['X-Expected-Library-Stem'] = expectedAudio.id; headers['X-Expected-Library-Hash'] = expectedAudio.hash }
    const response = await fetch('/api/workspaces', { method: 'PUT', headers, body: JSON.stringify(store) })
    if (!response.ok) throw new Error(await response.text() || 'Could not save workspace')
    store.revision = (await response.json() as { revision: number }).revision
  }

  function workspaceHasChanges(current: Stem[]) {
    return JSON.stringify(savedStems(current)) !== savedSignature.current
  }

  async function saveWorkspace() {
    if (!workspaceReady.current) return false
    const current = stemsRef.current
    if (current.some(stem => !stem.libraryStemId || !stem.librarySongId)) {
      workspaceSaveError.current = 'Use Import stem files in the library before saving direct WAV files.'
      setWorkspaceStatus(workspaceSaveError.current)
      return false
    }
    if (current.some(stem => stem.song.tempoMatch?.status === 'processing' || stem.song.keyMatch?.status === 'processing' || stem.song.analysis?.status === 'analyzing') || matchingSongs.current.size || pendingCorrections.current.size) {
      workspaceSaveError.current = 'Wait for analysis, corrections and audio processing to finish before saving.'
      setWorkspaceStatus(workspaceSaveError.current)
      return false
    }
    const saved = savedStems(current)
    const signature = JSON.stringify(saved)
    const store = workspaceStore.current
    const snapshot: WorkspaceStore = { ...store, workspaces: store.workspaces.map(item => item.id === store.active ? { ...item, stems: saved } : item) }
    setWorkspaceStatus('Saving…')
    try {
      const queued = workspaceQueue.current.catch(() => {}).then(async () => {
        const response = await fetch('/api/library', { headers: { 'X-Stem-Request': '1' } })
        if (!response.ok) throw new Error('Could not verify library audio')
        const library = await response.json() as { songs: LibrarySong[] }
        const sourceFingerprints: Record<string, string> = {}
        for (const stem of current) {
          if (stem.unavailable) {
            const previous = store.workspaces.find(item => item.id === store.active)?.sourceFingerprints?.[stem.libraryStemId!]
            if (previous) sourceFingerprints[stem.libraryStemId!] = previous
            continue
          }
          const libraryStem = library.songs.find(song => song.id === stem.librarySongId)?.stems.find(item => item.id === stem.libraryStemId)
          if (libraryStem?.changed || libraryStem?.missing) throw new Error('Library audio changed since it was loaded. Restore the original audio before saving.')
          const fingerprint = libraryStem?.contentHash
          if (!fingerprint) throw new Error('Cannot verify library audio for this workspace')
          if (loadedFingerprints.current.get(stem.originalBuffer) !== fingerprint) throw new Error('Library audio changed since it was loaded. Restore the original audio before saving.')
          sourceFingerprints[stem.libraryStemId!] = fingerprint
        }
        const target = snapshot.workspaces.find(item => item.id === snapshot.active)
        if (target) {
          if (!current.every(stem => sourceFingerprints[stem.libraryStemId!]) && target.sourceFingerprints) throw new Error('Cannot safely update incomplete audio identities while a stem is unavailable.')
          target.sourceFingerprints = current.every(stem => sourceFingerprints[stem.libraryStemId!]) ? sourceFingerprints : undefined
        }
        snapshot.revision = workspaceStore.current.revision
        await persistWorkspace(snapshot)
      })
      workspaceQueue.current = queued
      await queued
      workspaceStore.current = snapshot
      setWorkspaceList(snapshot.workspaces)
      savedSignature.current = signature
      workspaceSaveError.current = ''
      workspaceDirty.current = workspaceHasChanges(stemsRef.current)
      setWorkspaceStatus(workspaceDirty.current ? 'Unsaved changes' : 'Saved')
      return !workspaceDirty.current
    } catch (error) { workspaceDirty.current = true; workspaceSaveError.current = 'Save failed: ' + String(error); setWorkspaceStatus(workspaceSaveError.current); return false }
  }

  async function importTimelineFiles() {
    if (workspaceBusyRef.current) return
    workspaceBusyRef.current = true; setWorkspaceBusy(true)
    const headers = { 'X-Stem-Request': '1' }
    try {
      const direct = stemsRef.current.filter(stem => !stem.libraryStemId)
      const songs = [...new Map(direct.map(stem => [stem.song.id, stem.song])).values()]
      for (const song of songs) {
        const group = stemsRef.current.filter(stem => stem.song.id === song.id && !stem.libraryStemId)
        if (group.some(stem => !stem.sourceFile)) throw new Error('Original files are not available for ' + song.name)
        const started = await fetch('/api/library/imports', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: song.name }) })
        if (!started.ok) throw new Error('Could not start library import')
        let id = (await started.json() as { id: string }).id
        try {
          for (const stem of group) {
            const kind = ['Vocals', 'Drums', 'Bass', 'Guitar', 'Piano', 'Other'].find(item => item.toLowerCase() === stem.sound.toLowerCase()) ?? 'Other'
            const response = await fetch('/api/library/imports/' + id + '/files', { method: 'POST', headers: { ...headers, 'X-Stem-Name': encodeURIComponent(stem.id + '.wav'), 'X-Stem-Kind': kind }, body: stem.sourceFile })
            if (!response.ok) throw new Error('Could not import ' + stem.name)
          }
          const check = await fetch('/api/library/imports/' + id + '/duplicates', { headers })
          if (!check.ok) throw new Error('Could not check library duplicates')
          const matches = (await check.json() as { matches: { identical: boolean }[] }).matches
          if (matches.length && !window.confirm(matches.some(match => match.identical) ? 'Matching audio is already in the library. Keep a separate copy?' : 'A song with this name is already in the library. Keep a separate copy?')) throw new Error('Import cancelled')
          const response = await fetch('/api/library/imports/' + id + '/finish', { method: 'POST', headers })
          if (!response.ok) throw new Error('Could not save imported stems')
          const result = await response.json() as { songId: string, imported: { original: string, id: string }[], failed: string[] }
          id = ''
          const ids = new Map(result.imported.map(item => [item.original.replace(/\.wav$/i, ''), item.id]))
          const scanned = await fetch('/api/library', { headers })
          if (!scanned.ok) throw new Error('Could not verify imported audio')
          const imported = ((await scanned.json()) as { songs: LibrarySong[] }).songs.find(item => item.id === result.songId)
          for (const stem of group) {
            const id = ids.get(stem.id)
            if (!id) continue
            const fingerprint = imported?.stems.find(item => item.id === id)?.contentHash
            if (!fingerprint || !stem.sourceFile || sourceFileHashes.current.get(stem.sourceFile) !== fingerprint) throw new Error('Imported audio differs from the file originally loaded; the timeline was preserved.')
            loadedFingerprints.current.set(stem.originalBuffer, fingerprint)
          }
          update(stemsRef.current.map(stem => ids.has(stem.id) ? { ...stem, librarySongId: result.songId, libraryStemId: ids.get(stem.id), sourceFile: undefined } : stem))
          setLibraryRevision(value => value + 1)
          if (result.failed.length) throw new Error('Could not import some files: ' + result.failed.join(', '))
        } finally { if (id) await fetch('/api/library/imports/' + id, { method: 'DELETE', headers }).catch(() => {}) }
      }
      workspaceSaveError.current = ''; setWorkspaceStatus('Files imported. Save the workspace.')
    } catch (error) { workspaceSaveError.current = 'Import failed: ' + String(error); setWorkspaceStatus(workspaceSaveError.current) }
    finally { workspaceBusyRef.current = false; setWorkspaceBusy(false) }
  }

  async function decodeWorkspace(workspace: Workspace, expectedAudio?: { id: string, hash: string }) {
    const context = audio.current ??= new AudioContext()
    meter.current ??= await Meter.create(context, value => { setPeak(value); if (value >= 1) setClipped(true) })
    if (workspace.stems.some(stem => stem.song.tempoMatch?.status === 'applied' || stem.song.keyMatch?.status === 'applied') &&
      workspace.stems.some(stem => !stem.libraryStemId || !workspace.sourceFingerprints?.[stem.libraryStemId])) throw new Error('Saved matched audio identity is incomplete; this workspace was not changed.')
    const fingerprints: Record<string, string> = {}
    const unavailable = new Map<string, string>()
    if (workspace.stems.length) {
      const response = await fetch('/api/library', { headers: { 'X-Stem-Request': '1' } })
      if (!response.ok) throw new Error('Could not verify library audio')
      const library = await response.json() as { songs: LibrarySong[] }
      for (const stem of workspace.stems) {
        const id = stem.libraryStemId!
        const libraryStem = library.songs.find(song => song.id === stem.librarySongId)?.stems.find(item => item.id === id)
        if (libraryStem?.changed) { unavailable.set(id, 'Changed audio'); continue }
        if (libraryStem?.missing) { unavailable.set(id, 'Missing'); continue }
        const fingerprint = libraryStem?.contentHash
        if (!fingerprint) { unavailable.set(id, 'Missing'); continue }
        if (expectedAudio?.id === id && expectedAudio.hash !== fingerprint) throw new Error('Replacement audio changed since confirmation. Review it again.')
        const previous = workspace.sourceFingerprints?.[id] ?? 'none'
        const approvedReplacement = previous !== fingerprint && !!libraryStem.replacementHistory?.includes(previous)
        if (previous !== 'none' && previous !== fingerprint && !approvedReplacement) { unavailable.set(id, 'Changed audio'); continue }
        if (approvedReplacement && !stem.clips && !stem.sourceDuration) { unavailable.set(id, 'Original passage duration unknown'); continue }
        fingerprints[id] = fingerprint
      }
    }
    const restored: Stem[] = []
    const restoredSongs = new Map<string, Song>()
    for (const saved of workspace.stems) {
      const serial = /^stem-(\d+)$/.exec(saved.id)
      if (serial) stemSerial = Math.max(stemSerial, Number(serial[1]))
      const reason = unavailable.get(saved.libraryStemId!)
      if (reason) {
        const existing = restoredSongs.get(saved.song.id)
        if (existing && JSON.stringify(existing) !== JSON.stringify(saved.song)) throw new Error('Inconsistent saved song settings: ' + saved.song.name)
        const song = existing ?? saved.song
        restoredSongs.set(song.id, song)
        const buffer = context.createBuffer(1, 1, saved.sourceSampleRate ?? context.sampleRate)
        restored.push({ ...saved, song, buffer, originalBuffer: buffer, unavailable: { reason, saved } })
        continue
      }
      const response = await fetch('/api/library/stems/' + encodeURIComponent(saved.libraryStemId ?? ''), { headers: { 'X-Stem-Request': '1' } })
      if (!response.ok) throw new Error('Missing stem: ' + saved.name)
      const bytes = await response.arrayBuffer()
      if (await audioFingerprint(bytes) !== fingerprints[saved.libraryStemId!]) throw new Error('Library audio changed while opening this workspace. Please retry.')
      const buffer = await context.decodeAudioData(bytes)
      loadedFingerprints.current.set(buffer, fingerprints[saved.libraryStemId!])
      const existing = restoredSongs.get(saved.song.id)
      if (existing && JSON.stringify(existing) !== JSON.stringify(saved.song)) throw new Error('Inconsistent saved song settings: ' + saved.song.name)
      const song = existing ?? saved.song
      restoredSongs.set(song.id, song)
      const clips = saved.clips ?? (saved.sourceDuration && Math.abs(saved.sourceDuration - buffer.duration) > 1e-8
        ? [{ start: saved.song.offset, sourceStart: 0, sourceEnd: saved.sourceDuration }] : undefined)
      restored.push({ ...saved, clips, song, buffer, originalBuffer: buffer })
    }
    if (restored.length) {
      const response = await fetch('/api/library', { headers: { 'X-Stem-Request': '1' } })
      if (!response.ok) throw new Error('Could not verify library audio')
      const library = await response.json() as { songs: LibrarySong[] }
      if (restored.some(stem => {
        if (stem.unavailable) return false
        const item = library.songs.find(song => song.id === stem.librarySongId)?.stems.find(item => item.id === stem.libraryStemId)
        return item?.missing || item?.changed || item?.contentHash !== fingerprints[stem.libraryStemId!]
      })) throw new Error('Library audio changed while opening this workspace. Please retry.')
    }
    const groups = songsFromStems(restored)
    const reference = groups[0]
    const missingSongs = new Set(restored.filter(stem => stem.unavailable).map(stem => stem.song.id))
    for (const song of groups) {
      const group = restored.filter(stem => stem.song.id === song.id)
      const matchingNeedsMissing = (song.tempoMatch?.status === 'applied' && (missingSongs.has(song.id) || missingSongs.has(song.tempoMatch.referenceId))) ||
        (song.keyMatch?.status === 'applied' && (missingSongs.has(song.id) || missingSongs.has(song.keyMatch.referenceId) || missingSongs.has(song.keyMatch.targetSongId)))
      if (group.some(stem => stem.unavailable) || matchingNeedsMissing) {
        if (song.tempoMatch?.status === 'applied' || song.keyMatch?.status === 'applied') {
          for (const stem of group) if (!stem.unavailable) stem.unavailable = { reason: 'Matching requires missing audio', saved: workspace.stems.find(saved => saved.id === stem.id)! }
        }
        continue
      }
      if (song.tempoMatch?.status === 'processing' || song.keyMatch?.status === 'processing') throw new Error('Saved processing is incomplete for ' + song.name)
      const tempo = song.tempoMatch?.status === 'applied' ? song.tempoMatch : undefined
      const key = song.keyMatch?.status === 'applied' ? song.keyMatch : undefined
      const target = key && groups.find(item => item.id === key.targetSongId)
      if ((tempo || key) && (!reference || (tempo && (tempo.referenceId !== reference.id || tempo.fingerprint !== songFingerprint(restored, song) || tempo.referenceFingerprint !== songFingerprint(restored, reference))) ||
        (key && (!target || key.referenceId !== reference.id || key.fingerprint !== songFingerprint(restored, song) || key.referenceFingerprint !== songFingerprint(restored, reference) || key.targetFingerprint !== songFingerprint(restored, target))))) throw new Error('Saved matching references are inconsistent for ' + song.name)
      if (tempo && group.some(stem => clipsOverlap(stem, tempo.ratio))) throw new Error('Saved matching would overlap passages for ' + song.name)
      if (song.tempoMatch?.status === 'applied' || song.keyMatch?.status === 'applied') {
        setWorkspaceStatus('Restoring matched audio: ' + song.name)
        const result = await processSong(context, song, group, false)
        const commonFrames = Math.max(...group.map(stem => stem.originalBuffer.length))
        for (const stem of group) {
          const buffer = result.buffers.get(stem.id)
          const expected = tempo ? expectedFrameCount(commonFrames, tempo.ratio) : stem.originalBuffer.length
          if (!buffer || buffer.length !== expected || buffer.sampleRate !== stem.originalBuffer.sampleRate || buffer.numberOfChannels !== stem.originalBuffer.numberOfChannels) throw new Error('Audio processing returned incomplete audio for ' + stem.name)
          stem.buffer = buffer
        }
      }
    }
    return restored
  }

  function activateWorkspace(restored: Stem[]) {
    clearHistory()
    const context = audio.current!
    transport.current?.pause()
    const clips = playbackClips(restored)
    transport.current = new Transport(context, clips.map(stem => stem.buffer), clips.map(stem => stem.song.offset), meter.current!.input, clips.map(stem => stem.clip))
    transport.current.setMix(clips)
    stemsRef.current = restored
    const protectedSongs = new Set<string>()
    for (const stem of restored) {
      const { song } = stem
      if (song.analysis?.manualBpm !== undefined || song.analysis?.manualKey !== undefined) protectedSongs.add(song.id)
      if (song.tempoMatch?.status === 'applied') { protectedSongs.add(song.id); protectedSongs.add(song.tempoMatch.referenceId) }
      if (song.keyMatch?.status === 'applied') { protectedSongs.add(song.id); protectedSongs.add(song.keyMatch.referenceId); protectedSongs.add(song.keyMatch.targetSongId) }
    }
    preserveRestoredAnalysis.current = new Set(restored.filter(stem => protectedSongs.has(stem.song.id)).map(stem => stem.librarySongId!).filter(Boolean))
    restoredCorrectionEdits.current.clear()
    setAnalysisRestoreWarning('')
    savedSignature.current = JSON.stringify(savedStems(restored))
    setStems(restored)
    receiveLibrarySongs(librarySongsRef.current)
    refresh()
  }

  useEffect(() => {
    void (async () => {
      workspaceBusyRef.current = true
      try {
        const response = await fetch('/api/workspaces', { headers: { 'X-Stem-Request': '1' } })
        if (!response.ok) throw new Error(await response.text())
        const store = await response.json() as WorkspaceStore
        if (!store.workspaces.length) {
          const initial = { id: crypto.randomUUID(), name: 'Untitled workspace', stems: [] }
          store.workspaces.push(initial); store.active = initial.id
          await persistWorkspace(store)
        }
        const active = store.workspaces.find(item => item.id === store.active)
        if (!active) throw new Error('Active workspace not found')
        workspaceStore.current = store; setWorkspaceList(store.workspaces); setWorkspaceId(store.active)
        workspaceReady.current = true
        try {
          if (active.stems.length) activateWorkspace(await decodeWorkspace(active))
          workspaceDirty.current = false; setWorkspaceStatus('Saved')
        } catch (error) { setWorkspaceRecovery('Could not open this workspace: ' + String(error)) }
      } catch (error) { setWorkspaceStatus('Workspace unavailable: ' + String(error)) }
      finally { workspaceBusyRef.current = false; setWorkspaceBusy(false) }
    })()
  }, [])

  useEffect(() => {
    const target = window as Window & { saveWorkspaceBeforeClose?: () => Promise<boolean> }
    target.saveWorkspaceBeforeClose = async () => {
      if (!workspaceReady.current || workspaceBusyRef.current || processingRef.current || libraryAdding.current || addingFiles.current || matchingSongs.current.size || pendingCorrections.current.size) return false
      workspaceBusyRef.current = true; setWorkspaceBusy(true)
      let saved = false
      try {
        try { await workspaceQueue.current } catch { return false }
        saved = !workspaceHasChanges(stemsRef.current) || await saveWorkspace()
        return saved
      } finally { if (!saved) { workspaceBusyRef.current = false; setWorkspaceBusy(false) } }
    }
    return () => { delete target.saveWorkspaceBeforeClose }
  }, [])

  useEffect(() => {
    if (!workspaceReady.current) return
    const dirty = workspaceHasChanges(stems)
    workspaceDirty.current = dirty
    setWorkspaceStatus(workspaceSaveError.current || (dirty ? 'Unsaved changes' : 'Saved'))
  }, [stems])
  useEffect(() => {
    const timer = window.setInterval(() => { if (workspaceDirty.current && !workspaceBusyRef.current) void saveWorkspace() }, 10000)
    const beforeUnload = (event: BeforeUnloadEvent) => { if (workspaceBusyRef.current || processingRef.current || libraryAdding.current || pendingCorrections.current.size || workspaceHasChanges(stemsRef.current)) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', beforeUnload)
    return () => { window.clearInterval(timer); window.removeEventListener('beforeunload', beforeUnload) }
  }, [])

  async function switchWorkspace(id: string) {
    if (workspaceBusyRef.current || processingRef.current || libraryAdding.current || addingFiles.current || matchingSongs.current.size) { setWorkspaceStatus('Wait for audio processing to finish before switching workspaces.'); return }
    workspaceBusyRef.current = true; setWorkspaceBusy(true)
    try {
      await workspaceQueue.current
      if (workspaceHasChanges(stemsRef.current) && !await saveWorkspace()) return
      const store = workspaceStore.current
      const selected = store.workspaces.find(item => item.id === id)
      if (!selected) return
      const restored = await decodeWorkspace(selected)
      const next = { ...store, active: id }
      await persistWorkspace(next)
      activateWorkspace(restored)
      setWorkspaceRecovery('')
      workspaceStore.current = next; setWorkspaceId(id); workspaceDirty.current = false; setWorkspaceStatus('Saved')
    } catch (error) { const message = 'Could not open workspace: ' + String(error); setWorkspaceStatus(message); if (workspaceRecovery) setWorkspaceRecovery(message) }
    finally { workspaceBusyRef.current = false; setWorkspaceBusy(false) }
  }

  async function resolveUnknownPassage(stem: Stem) {
    if (workspaceBusyRef.current || stem.unavailable?.reason !== 'Original passage duration unknown' || !stem.libraryStemId) return
    workspaceBusyRef.current = true; setWorkspaceBusy(true)
    try {
      await workspaceQueue.current
      if (workspaceHasChanges(stemsRef.current) && !await saveWorkspace()) return
      const response = await fetch('/api/library', { headers: { 'X-Stem-Request': '1' } })
      if (!response.ok) throw new Error('Could not verify library audio')
      const library = await response.json() as { songs: LibrarySong[] }
      const libraryStem = library.songs.find(song => song.id === stem.librarySongId)?.stems.find(item => item.id === stem.libraryStemId)
      const active = workspaceStore.current.workspaces.find(item => item.id === workspaceStore.current.active)
      const previous = active?.sourceFingerprints?.[stem.libraryStemId] ?? 'none'
      if (!active || !libraryStem?.contentHash || libraryStem.missing || libraryStem.changed || !libraryStem.replacementHistory?.includes(previous)) throw new Error('The replacement audio changed. Refresh and try again.')
      const audioResponse = await fetch('/api/library/stems/' + encodeURIComponent(stem.libraryStemId), { headers: { 'X-Stem-Request': '1' } })
      if (!audioResponse.ok) throw new Error('Could not open replacement audio')
      const bytes = await audioResponse.arrayBuffer()
      if (await audioFingerprint(bytes) !== libraryStem.contentHash) throw new Error('Replacement audio changed while loading. Try again.')
      const buffer = await audio.current!.decodeAudioData(bytes)
      if (!window.confirm('The original passage length for ' + stem.name + ' is unknown. Use the entire replacement audio (' + buffer.duration.toFixed(2) + ' seconds) in this workspace? The original range cannot be recovered from the saved data. Other workspaces will not be changed.')) return
      const next: WorkspaceStore = { ...workspaceStore.current, workspaces: workspaceStore.current.workspaces.map(item => item.id !== active.id ? item : {
        ...item,
        sourceFingerprints: item.sourceFingerprints ? { ...item.sourceFingerprints, [stem.libraryStemId!]: libraryStem.contentHash! } : undefined,
        stems: item.stems.map(saved => saved.id !== stem.id ? saved : { ...saved, sourceDuration: buffer.duration, sourceSampleRate: buffer.sampleRate,
          clips: [{ start: saved.song.offset, sourceStart: 0, sourceEnd: buffer.duration }] }),
      }) }
      const resolved = next.workspaces.find(item => item.id === active.id)!
      const expected = { id: stem.libraryStemId, hash: libraryStem.contentHash }
      const restored = await decodeWorkspace(resolved, expected)
      await persistWorkspace(next, expected)
      workspaceStore.current = next; setWorkspaceList(next.workspaces)
      activateWorkspace(restored)
      workspaceDirty.current = false; workspaceSaveError.current = ''; setWorkspaceStatus('Saved')
    } catch (error) { setWorkspaceStatus('Could not resolve passage: ' + String(error)) }
    finally { workspaceBusyRef.current = false; setWorkspaceBusy(false) }
  }

  async function newWorkspace(copy: boolean, requestedName: string) {
    if (workspaceBusyRef.current || processingRef.current || libraryAdding.current || addingFiles.current || matchingSongs.current.size) { setWorkspaceStatus('Wait for audio processing to finish before changing workspaces.'); return }
    workspaceBusyRef.current = true; setWorkspaceBusy(true)
    try {
    await workspaceQueue.current
    if (workspaceHasChanges(stemsRef.current) && !await saveWorkspace()) return
    const name = requestedName.trim()
    if (!name) return
    const store = workspaceStore.current
    if (store.workspaces.some(item => item.name.toLowerCase() === name.toLowerCase())) { setWorkspaceStatus('A workspace with that name already exists.'); return }
    const current = store.workspaces.find(item => item.id === store.active)
    const item: Workspace = { id: crypto.randomUUID(), name, stems: copy ? structuredClone(current?.stems ?? []) : [], sourceFingerprints: copy && current?.sourceFingerprints ? structuredClone(current.sourceFingerprints) : undefined }
    const next = { ...store, active: item.id, workspaces: [...store.workspaces, item] }
    try {
      const empty = copy ? undefined : await decodeWorkspace(item)
      await persistWorkspace(next)
      if (empty) activateWorkspace(empty)
      else clearHistory()
      workspaceStore.current = next; setWorkspaceList(next.workspaces); setWorkspaceId(item.id); workspaceDirty.current = false; setWorkspaceStatus('Saved')
      setWorkspaceNameMode(undefined)
    } catch (error) { setWorkspaceStatus('Could not create workspace: ' + String(error)) }
    } finally { workspaceBusyRef.current = false; setWorkspaceBusy(false) }
  }

  function refresh() {
    setPosition(transport.current?.position ?? 0)
    setPlaying(transport.current?.playing ?? false)
  }

  useEffect(() => {
    if (!playing) return
    let frame: number
    function update() {
      refresh()
      if (transport.current?.playing) frame = requestAnimationFrame(update)
    }
    frame = requestAnimationFrame(update)
    return () => cancelAnimationFrame(frame)
  }, [playing])

  function prepareMembershipChange(current: Stem[], proposed: Stem[]): Stem[] | null {
    const currentSongs = songsFromStems(current)
    const proposedSongs = songsFromStems(proposed)
    const oldReference = currentSongs[0], newReference = proposedSongs[0]
    const unsafe = currentSongs.filter(song => song.tempoMatch?.status === 'applied' &&
      proposed.filter(stem => stem.song.id === song.id).some(stem => clipsOverlap(stem, 1)))
    const affected = songsFromStems(current).filter(song => {
      if (song.tempoMatch?.status !== 'applied' && song.keyMatch?.status !== 'applied') return false
      const before = current.filter(stem => stem.song.id === song.id)
      const after = proposed.filter(stem => stem.song.id === song.id)
      return songFingerprint(current, song) !== songFingerprint(proposed, song) ||
        before.some(stem => after.find(item => item.id === stem.id)?.originalBuffer !== stem.originalBuffer)
    })
    const affectedIds = new Set(affected.map(song => song.id))
    const originalIds = new Set(current.filter(stem => affectedIds.has(stem.song.id)).map(stem => stem.id))
    if (proposed.some(stem => (affectedIds.has(stem.song.id) || originalIds.has(stem.id)) && clipsOverlap(stem, 1))) {
      setError('Move or trim overlapping passages before changing the stems in this matched song.')
      return null
    }
    const analysisChanged = (id: string | undefined) => {
      const before = currentSongs.find(song => song.id === id), after = proposedSongs.find(song => song.id === id)
      return !!before && (!after || JSON.stringify(before.analysis) !== JSON.stringify(after.analysis) ||
        songFingerprint(current, before) !== songFingerprint(proposed, after) ||
        current.filter(stem => stem.song.id === before.id).some(stem => proposed.find(item => item.id === stem.id)?.originalBuffer !== stem.originalBuffer))
    }
    if (unsafe.length && (oldReference?.id !== newReference?.id || unsafe.some(song =>
      analysisChanged(song.id) || analysisChanged(oldReference?.id) || analysisChanged(song.keyMatch?.targetSongId) ||
      analysisChanged(oldReference?.keyMatch?.targetSongId) || keySignature(oldReference?.keyMatch) !== keySignature(newReference?.keyMatch)))) {
      setError('Move or trim overlapping passages before changing the analysis or reference song.')
      return null
    }
    if (!affected.length) return proposed
    const ids = new Set(affected.map(song => song.id))
    const moved = new Set(current.filter(stem => ids.has(stem.song.id)).map(stem => stem.id))
    const songs = new Map<string, Song>()
    for (const song of affected) releaseCache(current.filter(stem => stem.song.id === song.id))
    return proposed.map(stem => {
      if (!ids.has(stem.song.id)) return moved.has(stem.id) ? { ...stem, buffer: stem.originalBuffer } : stem
      let song = songs.get(stem.song.id)
      if (!song) {
        song = { ...stem.song,
          tempoMatch: stem.song.tempoMatch?.status === 'applied' ? { ...stem.song.tempoMatch, status: 'stale' } : stem.song.tempoMatch,
          keyMatch: stem.song.keyMatch?.status === 'applied' ? { ...stem.song.keyMatch, status: 'stale' } : stem.song.keyMatch }
        songs.set(song.id, song)
      }
      return { ...stem, buffer: stem.originalBuffer, song }
    })
  }

  function update(proposed: Stem[]) {
    const current = stemsRef.current
    const next = prepareMembershipChange(current, proposed)
    if (!next) return false
    const matchedDependencies = new Set<string>()
    for (const edit of [...history.current.undo, ...history.current.redo]) for (const stem of [...edit.before, ...edit.after]) {
      const { tempoMatch, keyMatch } = stem.song
      if (tempoMatch?.status === 'applied') { matchedDependencies.add(stem.song.id); matchedDependencies.add(tempoMatch.referenceId) }
      if (keyMatch?.status === 'applied') { matchedDependencies.add(stem.song.id); matchedDependencies.add(keyMatch.referenceId); matchedDependencies.add(keyMatch.targetSongId) }
    }
    if (!historyMutation.current && (history.current.undo.length || history.current.redo.length) &&
      (current.length !== next.length || current.some((stem, i) => stem.id !== next[i]?.id || stem.buffer !== next[i]?.buffer ||
        stem.libraryStemId !== next[i]?.libraryStemId || stem.librarySongId !== next[i]?.librarySongId || stem.sourceFile !== next[i]?.sourceFile ||
        stem.sound !== next[i]?.sound || stem.song.id !== next[i]?.song.id || stem.song.name !== next[i]?.song.name || stem.song.color !== next[i]?.song.color ||
        stem.song.offset !== next[i]?.song.offset || JSON.stringify(stem.clips) !== JSON.stringify(next[i]?.clips) ||
        (matchedDependencies.has(stem.song.id) && (stem.song.analysis?.manualBpm !== next[i]?.song.analysis?.manualBpm ||
          JSON.stringify(stem.song.analysis?.manualKey) !== JSON.stringify(next[i]?.song.analysis?.manualKey))) ||
        JSON.stringify(stem.song.tempoMatch) !== JSON.stringify(next[i]?.song.tempoMatch) || JSON.stringify(stem.song.keyMatch) !== JSON.stringify(next[i]?.song.keyMatch)))) clearHistory()
    const old = transport.current
    const changed = current.length !== next.length || current.some((stem, i) =>
      stem.buffer !== next[i]?.buffer || stem.song.offset !== next[i]?.song.offset || stem.clips !== next[i]?.clips)
    const clips = playbackClips(next)
    if (changed && audio.current) {
      playbackRequest.current++
      const position = old?.position ?? 0
      const playing = old?.playing ?? false
      old?.pause()
      transport.current = new Transport(audio.current, clips.map(stem => stem.buffer), clips.map(stem => stem.song.offset), meter.current!.input, clips.map(stem => stem.clip))
      transport.current.setMix(clips)
      transport.current.seek(position)
      if (playing && position < transport.current.duration) transport.current.play()
      refresh()
    } else old?.setMix(clips)
    const present = new Set(next.map(stem => stem.id))
    for (const key of [...transformCache.current.keys()]) {
      const stemId = key.slice(0, key.indexOf(':'))
      if (!present.has(stemId)) transformCache.current.delete(key)
    }
    stemsRef.current = next
    setStems(next)
    return true
  }

  function clearHistory() {
    history.current = { undo: [], redo: [] }
    setHistoryRevision(value => value + 1)
  }

  function arrange(next: Stem[]) {
    const before = stemsRef.current
    historyMutation.current = true
    let applied: boolean
    try {
      applied = update(next)
      if (applied) {
        const stable = invalidateMatches(stemsRef.current)
        if (stable !== stemsRef.current) applied = update(stable)
      }
    } finally { historyMutation.current = false }
    if (applied) {
      const after = stemsRef.current
      if (JSON.stringify(savedStems(before)) === JSON.stringify(savedStems(after))) return
      history.current.undo.push({ before, after })
      history.current.redo = []
      setHistoryRevision(value => value + 1)
    }
  }

  function travel(direction: 'undo' | 'redo') {
    const source = history.current[direction]
    const edit = source[source.length - 1]
    if (!edit) return
    const current = stemsRef.current
    const expected = direction === 'undo' ? edit.after : edit.before
    const target = direction === 'undo' ? edit.before : edit.after
    if (current.length !== expected.length || expected.some(stem => {
      const actual = current.find(item => item.id === stem.id)
      return !actual || actual.buffer !== stem.buffer || actual.originalBuffer !== stem.originalBuffer || actual.song.id !== stem.song.id ||
        actual.song.offset !== stem.song.offset || JSON.stringify(actual.clips) !== JSON.stringify(stem.clips) ||
        JSON.stringify(actual.song.tempoMatch) !== JSON.stringify(stem.song.tempoMatch) || JSON.stringify(actual.song.keyMatch) !== JSON.stringify(stem.song.keyMatch)
    })) {
      setError('The arrangement or matching changed since this edit. Undo history was cleared to protect the mix.')
      clearHistory()
      return
    }
    const songs = new Map<string, Song>()
    const changedMatches = new Set(target.filter(stem => {
      const before = expected.find(item => item.song.id === stem.song.id)?.song
      return (stem.song.tempoMatch?.status === 'applied' || stem.song.keyMatch?.status === 'applied' || before?.tempoMatch?.status === 'applied' || before?.keyMatch?.status === 'applied') &&
        (JSON.stringify(before?.tempoMatch) !== JSON.stringify(stem.song.tempoMatch) || JSON.stringify(before?.keyMatch) !== JSON.stringify(stem.song.keyMatch))
    }).map(stem => stem.song.id))
    const next = target.map(stem => {
      const actual = current.find(item => item.id === stem.id)
      const source = actual ?? stem
      let song = songs.get(stem.song.id)
      if (!song) {
        song = { ...source.song, offset: stem.song.offset, ...(changedMatches.has(stem.song.id) ? { analysis: stem.song.analysis, tempoMatch: stem.song.tempoMatch, keyMatch: stem.song.keyMatch } : {}) }
        songs.set(stem.song.id, song)
      }
      return { ...source, buffer: changedMatches.has(stem.song.id) ? stem.buffer : source.buffer, clips: stem.clips, song }
    })
    if (next.some(stem => clipsOverlap(stem, tempoRatio(stem)))) {
      setError('This history action would create overlapping passages or invalidate matching.')
      return
    }
    historyMutation.current = true
    let applied: boolean
    try { applied = update(next) } finally { historyMutation.current = false }
    if (!applied) {
      setError('This history action would create overlapping passages or invalidate matching.')
      return
    }
    source.pop()
    history.current[direction === 'undo' ? 'redo' : 'undo'].push(edit)
    setHistoryRevision(value => value + 1)
  }

  function releaseCache(stemsToRelease: Stem[]) {
    const ids = new Set(stemsToRelease.map(stem => stem.id))
    for (const key of [...transformCache.current.keys()]) {
      if (ids.has(key.slice(0, key.indexOf(':')))) transformCache.current.delete(key)
    }
  }

  function tempoSignature(match?: TempoMatch) {
    return match ? [match.status, match.targetBpm, match.sourceBpm, match.ratio,
      match.fingerprint, match.referenceId, match.referenceFingerprint].join(':') : ''
  }

  function keySignature(match?: KeyMatch) {
    return match ? [match.status, match.scope, match.semitones, match.targetKey.label,
      match.sourceKeyLabel, match.referenceId, match.targetSongId,
      match.fingerprint, match.targetFingerprint, match.referenceFingerprint].join(':') : ''
  }

  function songPlans(song: Song, songStems: Stem[]) {
    const tempo = song.tempoMatch?.status === 'applied' ? song.tempoMatch : undefined
    const keyMatch = song.keyMatch?.status === 'applied' ? song.keyMatch : undefined
    const commonFrames = Math.max(...songStems.map(stem => stem.originalBuffer.length))
    const targetFrames = tempo ? expectedFrameCount(commonFrames, tempo.ratio) : undefined
    return songStems.map(stem => {
      const ratio = tempo?.ratio ?? 1
      const semitones = keyMatch && stemAffectedByKeyScope(stem, keyMatch.scope)
        ? keyMatch.semitones : 0
      const frameMismatch = !!tempo && stem.originalBuffer.length !== commonFrames
      const affected = ratio !== 1 || semitones !== 0 || frameMismatch
      const cacheKey = [stem.id, ratio.toFixed(8), String(semitones),
        targetFrames ?? 'auto'].join(':')
      return { stem, ratio, semitones, targetFrames, affected, cacheKey }
    })
  }

  async function processSong(context: AudioContext, song: Song, songStems: Stem[], useCache = true) {
    const plans = songPlans(song, songStems)
    const processed = await Promise.all(plans.map(async plan => {
      if (!plan.affected) return { plan, buffer: plan.stem.originalBuffer }
      const cached = useCache ? transformCache.current.get(plan.cacheKey) : undefined
      const buffer = cached ?? await requestTransform(context, plan.stem.originalBuffer,
        plan.ratio, plan.semitones, plan.targetFrames)
      return { plan, buffer }
    }))
    const buffers = new Map<string, AudioBuffer>()
    const entries = new Map<string, AudioBuffer>()
    for (const item of processed) {
      buffers.set(item.plan.stem.id, item.buffer)
      if (item.plan.affected) entries.set(item.plan.cacheKey, item.buffer)
    }
    return { buffers, entries }
  }

  function commitSong(songId: string, patch: Partial<Song>,
    buffers: Map<string, AudioBuffer>, entries: Map<string, AudioBuffer>) {
    const latest = stemsRef.current
    const latestSong = songsFromStems(latest).find(song => song.id === songId)
    if (!latestSong) return
    releaseCache(latest.filter(stem => stem.song.id === songId))
    for (const [key, buffer] of entries) transformCache.current.set(key, buffer)
    const updated = { ...latestSong, ...patch }
    if ('tempoMatch' in patch && patch.tempoMatch === undefined) delete updated.tempoMatch
    if ('keyMatch' in patch && patch.keyMatch === undefined) delete updated.keyMatch
    update(latest.map(stem => stem.song.id === songId
      ? { ...stem, buffer: buffers.get(stem.id) ?? stem.originalBuffer, song: updated }
      : stem))
  }

  async function recomputeAfterRevert(songId: string, patch: Partial<Song>) {
    if (matchingSongs.current.has(songId)) return
    const current = stemsRef.current
    const owner = songsFromStems(current).find(song => song.id === songId)
    if (!owner) return
    const songStems = current.filter(stem => stem.song.id === songId)
    const fingerprint = songFingerprint(current, owner)
    const nextSong = { ...owner, ...patch }
    const ratio = nextSong.tempoMatch?.status === 'applied' ? nextSong.tempoMatch.ratio : 1
    if (songStems.some(stem => clipsOverlap(stem, ratio))) {
      setError('Reverting this match would make passages on the same stem overlap. Move or trim a passage first.')
      return
    }
    const applied = nextSong.tempoMatch?.status === 'applied' ||
      nextSong.keyMatch?.status === 'applied'
    if (!applied) {
      releaseCache(songStems)
      const cleared = { ...nextSong }
      if ('tempoMatch' in patch && patch.tempoMatch === undefined) delete cleared.tempoMatch
      if ('keyMatch' in patch && patch.keyMatch === undefined) delete cleared.keyMatch
      update(current.map(stem => stem.song.id === songId
        ? { ...stem, buffer: stem.originalBuffer, song: cleared }
        : stem))
      return
    }
    const context = audio.current
    if (!context) return
    matchingSongs.current.add(songId)
    playbackRequest.current++
    transport.current?.pause()
    refresh()
    try {
      const result = await processSong(context, nextSong, songStems)
      const latest = stemsRef.current
      const afterSong = songsFromStems(latest).find(song => song.id === songId)
      if (!afterSong || tempoSignature(afterSong.tempoMatch) !== tempoSignature(owner.tempoMatch) ||
          keySignature(afterSong.keyMatch) !== keySignature(owner.keyMatch)) return
      if (songFingerprint(latest, afterSong) !== fingerprint || songStems.some(stem => {
        const after = latest.find(item => item.id === stem.id && item.song.id === songId)
        return !after || after.originalBuffer !== stem.originalBuffer || JSON.stringify(sourceClips(after)) !== JSON.stringify(sourceClips(stem))
      })) {
        setError('The passages changed during processing. Please retry reverting the match.')
        return
      }
      commitSong(songId, patch, result.buffers, result.entries)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setActivity(log => ['Match update failed for ' + owner.name + ': ' + message, ...log])
    } finally {
      matchingSongs.current.delete(songId)
    }
  }

  useEffect(() => {
    if (analysisBusy.current) return
    const current = stemsRef.current
    if (!current.length) return
    const songMap = new Map<string, Song>()
    for (const stem of current) {
      if (!songMap.has(stem.song.id)) songMap.set(stem.song.id, stem.song)
    }
    for (const song of songMap.values()) {
      if (current.some(stem => stem.song.id === song.id && stem.unavailable)) continue
      const fingerprint = songFingerprint(current, song)
      if (current.filter(stem => stem.song.id === song.id).every(stem => stem.librarySongId && stem.librarySongId === current.find(item => item.song.id === song.id)?.librarySongId)) continue
      if (song.analysis?.fingerprint === fingerprint) continue
      analysisBusy.current = true
      const songStems = current.filter(stem => stem.song.id === song.id)
      const analyzing = { ...song, analysis: { status: 'analyzing', fingerprint } as SongAnalysis }
      update(current.map(stem => stem.song.id === song.id ? { ...stem, song: analyzing } : stem))
      void requestSongAnalysis(songStems).then(result => {
        const latest = stemsRef.current
        const latestSong = latest.find(stem => stem.song.id === song.id)?.song
        if (!latestSong || songFingerprint(latest, latestSong) !== fingerprint) return
        const analysis: SongAnalysis = { status: 'ready', fingerprint, result }
        const updated = { ...latestSong, analysis }
        update(latest.map(stem => stem.song.id === song.id ? { ...stem, song: updated } : stem))
      }).catch(error => {
        const latest = stemsRef.current
        const latestSong = latest.find(stem => stem.song.id === song.id)?.song
        if (!latestSong || songFingerprint(latest, latestSong) !== fingerprint) return
        const message = error instanceof Error ? error.message : String(error)
        const analysis: SongAnalysis = { status: 'failed', fingerprint, error: message }
        const updated = { ...latestSong, analysis }
        setActivity(log => ['Analysis failed for ' + latestSong.name + ': ' + message, ...log])
        update(latest.map(stem => stem.song.id === song.id ? { ...stem, song: updated } : stem))
      }).finally(() => {
        analysisBusy.current = false
        setAnalysisTick(value => value + 1)
      })
      return
    }
  }, [stems, analysisTick])

  const receiveLibrarySongs = useCallback((librarySongs: LibrarySong[]) => {
    librarySongsRef.current = librarySongs
    if (workspaceBusyRef.current) { deferredLibrarySongs.current = librarySongs; return }
    const current = stemsRef.current
    let next = current
    let changedSavedAnalysis = false
    for (const librarySong of librarySongs) {
      const source = librarySong.analysis
      let pending = pendingCorrections.current.get(librarySong.id)
      if (pending && pending.acknowledged === pending.generation && source && (!pending.bpmChanged || source.manualBpm === pending.manualBpm) &&
          (!pending.keyChanged || source.manualKey?.label === pending.manualKey?.label)) {
        pendingCorrections.current.delete(librarySong.id)
        pending = undefined
      }
      const group = next.filter(stem => stem.librarySongId === librarySong.id)
      const song = group[0]?.song
      if (!song || !group.every(stem => stem.song.id === song.id) || !next.filter(stem => stem.song.id === song.id).every(stem => stem.librarySongId === librarySong.id)) continue
      let analysis: SongAnalysis | undefined = librarySong.analysisError
        ? { status: 'failed', fingerprint: songFingerprint(next, song), error: librarySong.analysisError }
        : source && source.fingerprint === librarySong.fingerprint ? { ...source, fingerprint: songFingerprint(next, song),
          manualBpm: pending?.bpmChanged ? pending.manualBpm : source.manualBpm,
          manualKey: pending?.keyChanged ? pending.manualKey : source.manualKey } : undefined
      if (preserveRestoredAnalysis.current.has(librarySong.id)) {
        const edits = restoredCorrectionEdits.current.get(librarySong.id)
        const preserved = song.analysis ? { ...song.analysis } : undefined
        if (preserved && edits?.bpmChanged) {
          if (edits.manualBpm === undefined) delete preserved.manualBpm
          else preserved.manualBpm = edits.manualBpm
        }
        if (preserved && edits?.keyChanged) {
          if (edits.manualKey === undefined) delete preserved.manualKey
          else preserved.manualKey = edits.manualKey
        }
        if (JSON.stringify(preserved) !== JSON.stringify(analysis)) changedSavedAnalysis = true
        analysis = preserved
      }
      if (JSON.stringify(song.analysis) === JSON.stringify(analysis)) continue
      const updated = { ...song, analysis }
      next = next.map(stem => stem.song.id === song.id ? { ...stem, song: updated } : stem)
    }
    setAnalysisRestoreWarning(changedSavedAnalysis ? 'Library analysis has changed; this workspace is using its saved matching decisions. Review the library before changing them.' : '')
    if (next !== current && !update(next)) deferredLibrarySongs.current = librarySongs
    else deferredLibrarySongs.current = null
  }, [])

  useEffect(() => { if (!workspaceBusy && deferredLibrarySongs.current) receiveLibrarySongs(deferredLibrarySongs.current) }, [stems, workspaceBusy, receiveLibrarySongs])

  async function persistCorrection(id: string) {
    const pending = pendingCorrections.current.get(id)
    if (!pending) return
    const generation = pending.generation
    const patch: Record<string, string | number | null> = {}
    if (pending.bpmChanged) patch.manualBpm = pending.manualBpm ?? null
    if (pending.keyChanged) patch.manualKey = pending.manualKey?.label ?? null
    return saveLibraryCorrections(id, patch).then(() => {
      const latest = pendingCorrections.current.get(id)
      if (latest && latest.generation === generation) {
        latest.acknowledged = generation
        setCorrectionFailures(current => { const next = { ...current }; delete next[id]; return next })
      }
      setLibraryRevision(value => value + 1)
    }).catch(error => {
      const message = error instanceof Error ? error.message : String(error)
      if (pendingCorrections.current.get(id)?.generation === generation) setCorrectionFailures(current => ({ ...current, [id]: message }))
      setActivity(log => [String(error), ...log])
      throw error
    })
  }

  function queueCorrection(id: string, change: Partial<SongAnalysis>) {
    if (preserveRestoredAnalysis.current.has(id)) {
      const edits = restoredCorrectionEdits.current.get(id) ?? {}
      if ('manualBpm' in change) { edits.bpmChanged = true; edits.manualBpm = change.manualBpm }
      if ('manualKey' in change) { edits.keyChanged = true; edits.manualKey = change.manualKey }
      restoredCorrectionEdits.current.set(id, edits)
    }
    const pending = pendingCorrections.current.get(id) ?? { bpmChanged: false, keyChanged: false, generation: 0, acknowledged: 0 }
    if ('manualBpm' in change) { pending.bpmChanged = true; pending.manualBpm = change.manualBpm }
    if ('manualKey' in change) { pending.keyChanged = true; pending.manualKey = change.manualKey }
    pending.generation++
    pendingCorrections.current.set(id, pending)
    return persistCorrection(id)
  }

  function changeAnalysis(songId: string, change: (analysis: SongAnalysis) => SongAnalysis) {
    const current = stemsRef.current
    const song = current.find(stem => stem.song.id === songId)?.song
    if (!song?.analysis) return
    const changed = change(song.analysis)
    const updated = { ...song, analysis: changed }
    if (!update(current.map(stem => stem.song.id === songId ? { ...stem, song: updated } : stem))) return
    const group = current.filter(stem => stem.song.id === songId)
    const libraryId = group[0]?.librarySongId
    if (libraryId && group.every(stem => stem.librarySongId === libraryId)) {
      const patch: Record<string, string | number | null> = {}
      if (changed.manualBpm !== song.analysis.manualBpm) patch.manualBpm = changed.manualBpm ?? null
      if (changed.manualKey?.label !== song.analysis.manualKey?.label) patch.manualKey = changed.manualKey?.label ?? null
      if (Object.keys(patch).length) {
        const correction: Partial<SongAnalysis> = {}
        if ('manualBpm' in patch) correction.manualBpm = changed.manualBpm
        if ('manualKey' in patch) correction.manualKey = changed.manualKey
        void queueCorrection(libraryId, correction).catch(() => {})
      }
    }
  }

  function setManualBpm(songId: string, value: number | undefined) {
    changeAnalysis(songId, analysis => {
      const next = { ...analysis }
      if (value === undefined) delete next.manualBpm
      else next.manualBpm = value
      return next
    })
  }

  function setManualKey(songId: string, value: KeyInfo | undefined) {
    changeAnalysis(songId, analysis => {
      const next = { ...analysis }
      if (value === undefined) delete next.manualKey
      else next.manualKey = value
      return next
    })
  }

  function retryAnalysis(songId: string) {
    const current = stemsRef.current
    const song = current.find(stem => stem.song.id === songId)?.song
    if (!song) return
    const group = current.filter(stem => stem.song.id === songId)
    const libraryId = group[0]?.librarySongId
    if (libraryId && group.every(stem => stem.librarySongId === libraryId)) {
      preserveRestoredAnalysis.current.delete(libraryId)
      restoredCorrectionEdits.current.delete(libraryId)
      setLibraryRetry(previous => ({ id: libraryId, serial: (previous?.serial ?? 0) + 1 }))
      return
    }
    const updated = { ...song, analysis: undefined }
    update(current.map(stem => stem.song.id === songId ? { ...stem, song: updated } : stem))
  }

  function invalidateMatches(current: Stem[]) {
    const songsList = songsFromStems(current)
    if (!songsList.length) return current
    const reference = songsList[0]
    const referenceBpm = effectiveBpm(reference.analysis)
    function tempoValid(song: Song) {
      const match = song.tempoMatch
      if (!match || match.status !== 'applied') return true
      return song.id !== reference.id &&
        match.referenceId === reference.id &&
        match.referenceFingerprint === songFingerprint(current, reference) &&
        referenceBpm !== null &&
        match.targetBpm === referenceBpm &&
        match.sourceBpm === effectiveBpm(song.analysis) &&
        match.fingerprint === songFingerprint(current, song)
    }
    function keyValid(song: Song) {
      const match = song.keyMatch
      if (!match || match.status !== 'applied') return true
      const ownerKey = effectiveKey(song.analysis)
      if (!ownerKey || ownerKey.label !== match.sourceKeyLabel ||
          match.referenceId !== reference.id ||
          match.referenceFingerprint !== songFingerprint(current, reference) ||
          match.fingerprint !== songFingerprint(current, song)) return false
      if (song.id !== reference.id) {
        const referenceKey = effectiveReferenceKey(reference)
        return match.targetSongId === reference.id && referenceKey !== null &&
          referenceKey.label === match.targetKey.label
      }
      const target = songsList.find(item => item.id === match.targetSongId)
      if (!target || target.id === reference.id) return false
      const targetKey = effectiveKey(target.analysis)
      return targetKey !== null && targetKey.label === match.targetKey.label &&
        match.targetFingerprint === songFingerprint(current, target) &&
        target.keyMatch?.status !== 'applied'
    }
    const restored = new Set<string>()
    const updatedSongs = new Map<string, Song>()
    for (const song of songsList) {
      const tempoApplied = song.tempoMatch?.status === 'applied'
      const keyApplied = song.keyMatch?.status === 'applied'
      if (!tempoApplied && !keyApplied) continue
      if (tempoValid(song) && keyValid(song)) continue
      const songStems = current.filter(stem => stem.song.id === song.id)
      if (tempoApplied && songStems.some(stem => clipsOverlap(stem, 1))) {
        setError('A match needs to be updated, but reverting it would overlap passages. Move or trim a passage first.')
        continue
      }
      const isReference = song.id === reference.id
      const nextSong = { ...song }
      if (tempoApplied) {
        const previousOffset = song.tempoMatch!.previousOffset
        const appliedOffset = song.tempoMatch!.appliedOffset
        if (previousOffset !== undefined &&
            (appliedOffset === undefined || song.offset === appliedOffset)) {
          nextSong.offset = previousOffset
        }
        nextSong.tempoMatch = isReference
          ? undefined : { ...song.tempoMatch!, status: 'stale' }
      }
      if (keyApplied) {
        nextSong.keyMatch = isReference
          ? undefined : { ...song.keyMatch!, status: 'stale' }
      }
      if ('tempoMatch' in nextSong && nextSong.tempoMatch === undefined) delete nextSong.tempoMatch
      if ('keyMatch' in nextSong && nextSong.keyMatch === undefined) delete nextSong.keyMatch
      for (const stem of songStems) restored.add(stem.id)
      releaseCache(songStems)
      updatedSongs.set(song.id, nextSong)
    }
    if (!updatedSongs.size) return current
    return current.map(stem => {
      const nextSong = updatedSongs.get(stem.song.id)
      if (!nextSong) return stem
      return {
        ...stem,
        buffer: restored.has(stem.id) ? stem.originalBuffer : stem.buffer,
        song: nextSong,
      }
    })
  }
  useEffect(() => {
    const current = stemsRef.current
    const next = invalidateMatches(current)
    if (next !== current) update(next)
  }, [stems])

  async function matchTempo(songId: string) {
    const current = stemsRef.current
    const songsList = songsFromStems(current)
    const reference = songsList[0]
    const song = songsList.find(item => item.id === songId)
    const context = audio.current
    if (!song || !reference || song.id === reference.id || !context ||
        song.tempoMatch?.status === 'processing' || matchingSongs.current.has(songId)) return
    const referenceBpm = effectiveBpm(reference.analysis)
    const sourceBpm = effectiveBpm(song.analysis)
    if (referenceBpm === null || sourceBpm === null || sourceBpm <= 0) return
    const ratio = referenceBpm / sourceBpm
    const fingerprint = songFingerprint(current, song)
    const referenceFingerprint = songFingerprint(current, reference)
    const songStems = current.filter(stem => stem.song.id === song.id)
    if (!songStems.length) return
    if (songStems.some(stem => clipsOverlap(stem, ratio))) { setError('Tempo matching would make passages on the same stem overlap. Move or trim a passage and try again.'); return }
    const processing: TempoMatch = {
      status: 'processing', targetBpm: referenceBpm, sourceBpm, ratio, fingerprint,
      referenceId: reference.id, referenceFingerprint,
    }
    matchingSongs.current.add(songId)
    playbackRequest.current++
    transport.current?.pause()
    refresh()
    update(current.map(stem => stem.song.id === songId
      ? { ...stem, song: { ...song, tempoMatch: processing } }
      : stem))
    try {
      const applied: TempoMatch = { ...processing, status: 'applied' }
      const result = await processSong(context, { ...song, tempoMatch: applied }, songStems)
      const latest = stemsRef.current
      const latestSongs = songsFromStems(latest)
      const latestReference = latestSongs[0]
      const latestSong = latestSongs.find(item => item.id === songId)
      if (!latestSong || !latestReference) return
      const latestReferenceBpm = effectiveBpm(latestReference.analysis)
      const changed = latestReference.id !== reference.id ||
        songFingerprint(latest, latestReference) !== referenceFingerprint ||
        latestReferenceBpm !== referenceBpm ||
        latestSong.id === latestReference.id ||
        effectiveBpm(latestSong.analysis) !== sourceBpm ||
        songFingerprint(latest, latestSong) !== fingerprint ||
        keySignature(latestSong.keyMatch) !== keySignature(song.keyMatch) ||
        songStems.some(stem => {
          const after = latest.find(item => item.id === stem.id)
          return !after || JSON.stringify(sourceClips(after)) !== JSON.stringify(sourceClips(stem))
        })
      if (changed) {
        const stale: TempoMatch = { ...processing, status: 'stale' }
        update(latest.map(stem => stem.song.id === songId
          ? { ...stem, song: { ...latestSong, tempoMatch: stale } }
          : stem))
        return
      }
      commitSong(songId, { tempoMatch: applied },
        result.buffers, result.entries)
    } catch (error) {
      const latest = stemsRef.current
      const latestSong = songsFromStems(latest).find(item => item.id === songId)
      if (!latestSong) return
      const message = error instanceof Error ? error.message : String(error)
      const failed: TempoMatch = { ...processing, status: 'failed', error: message }
      setActivity(log => ['Tempo match failed for ' + latestSong.name + ': ' + message, ...log])
      update(latest.map(stem => stem.song.id === songId
        ? { ...stem, song: { ...latestSong, tempoMatch: failed } }
        : stem))
    } finally {
      matchingSongs.current.delete(songId)
    }
  }

  async function revertTempoMatch(songId: string) {
    await recomputeAfterRevert(songId, { tempoMatch: undefined })
  }

  function alignSong(songId: string, offset: number) {
    const current = stemsRef.current
    const song = songsFromStems(current).find(item => item.id === songId)
    if (!song || matchingSongs.current.has(songId)) return
    const delta = offset - song.offset
    if (current.some(stem => stem.song.id === songId && stem.clips?.some(clip => clip.start + delta < -1e-8))) {
      setError('Beat alignment would move a passage before the start of the timeline.')
      return
    }
    const updated = { ...song, offset }
    if (delta !== 0) arrange(current.map(stem => stem.song.id === songId ? { ...stem, song: updated, clips: stem.clips?.map(clip => ({ ...clip, start: clip.start + delta })) } : stem))
  }

  async function applyKeyMatch(plan: KeyMatchPlan) {
    const current = stemsRef.current
    const songsList = songsFromStems(current)
    const reference = songsList[0]
    const owner = songsList.find(song => song.id === plan.ownerSongId)
    const targetSong = songsList.find(song => song.id === plan.targetSongId)
    const context = audio.current
    if (!reference || !owner || !targetSong || !context ||
        owner.id === targetSong.id || matchingSongs.current.has(owner.id) ||
        owner.keyMatch?.status === 'processing') return
    const ownerKey = effectiveKey(owner.analysis)
    const ownerStems = current.filter(stem => stem.song.id === owner.id)
    const affected = ownerStems.filter(stem => stemAffectedByKeyScope(stem, plan.scope))
    if (!ownerKey || !ownerStems.length || !affected.length ||
        !Number.isInteger(plan.semitones) || plan.semitones === 0 ||
        Math.abs(plan.semitones) > 12) return
    const fingerprint = songFingerprint(current, owner)
    const targetFingerprint = songFingerprint(current, targetSong)
    const referenceFingerprint = songFingerprint(current, reference)
    const referenced = owner.id === reference.id
    const processing: KeyMatch = {
      status: 'processing', scope: plan.scope, semitones: plan.semitones,
      targetKey: plan.targetKey, sourceKeyLabel: ownerKey.label,
      referenceId: reference.id, targetSongId: targetSong.id,
      fingerprint, targetFingerprint, referenceFingerprint,
    }
    matchingSongs.current.add(owner.id)
    playbackRequest.current++
    transport.current?.pause()
    refresh()
    update(current.map(stem => stem.song.id === owner.id
      ? { ...stem, song: { ...owner, keyMatch: processing } }
      : stem))
    try {
      const applied: KeyMatch = { ...processing, status: 'applied' }
      const result = await processSong(context, { ...owner, keyMatch: applied }, ownerStems)
      const latest = stemsRef.current
      const latestSongs = songsFromStems(latest)
      const latestReference = latestSongs[0]
      const latestOwner = latestSongs.find(song => song.id === owner.id)
      const latestTarget = latestSongs.find(song => song.id === targetSong.id)
      if (!latestOwner || !latestReference || !latestTarget) return
      const latestOwnerKey = effectiveKey(latestOwner.analysis)
      let changed = !latestOwnerKey || latestOwnerKey.label !== ownerKey.label ||
        songFingerprint(latest, latestOwner) !== fingerprint ||
        latestReference.id !== reference.id ||
        songFingerprint(latest, latestReference) !== referenceFingerprint ||
        tempoSignature(latestOwner.tempoMatch) !== tempoSignature(owner.tempoMatch) ||
        ownerStems.some(stem => {
          const after = latest.find(item => item.id === stem.id)
          return !after || JSON.stringify(sourceClips(after)) !== JSON.stringify(sourceClips(stem))
        })
      if (!referenced) {
        const latestReferenceKey = effectiveReferenceKey(latestReference)
        changed = changed || latestOwner.id === latestReference.id ||
          latestTarget.id !== latestReference.id ||
          latestReferenceKey === null ||
          latestReferenceKey.label !== plan.targetKey.label
      } else {
        const latestTargetKey = effectiveKey(latestTarget.analysis)
        changed = changed || latestOwner.id !== latestReference.id ||
          latestTarget.id === latestOwner.id ||
          latestTargetKey === null ||
          latestTargetKey.label !== plan.targetKey.label ||
          songFingerprint(latest, latestTarget) !== targetFingerprint ||
          latestTarget.keyMatch?.status === 'applied'
      }
      if (changed) {
        const stale: KeyMatch = { ...processing, status: 'stale' }
        update(latest.map(stem => stem.song.id === owner.id
          ? { ...stem, song: { ...latestOwner, keyMatch: stale } }
          : stem))
        return
      }
      commitSong(owner.id, { keyMatch: applied }, result.buffers, result.entries)
    } catch (error) {
      const latest = stemsRef.current
      const latestOwner = songsFromStems(latest).find(song => song.id === owner.id)
      if (!latestOwner) return
      const message = error instanceof Error ? error.message : String(error)
      const failed: KeyMatch = { ...processing, status: 'failed', error: message }
      setActivity(log => ['Key match failed for ' + latestOwner.name + ': ' + message, ...log])
      update(latest.map(stem => stem.song.id === owner.id
        ? { ...stem, song: { ...latestOwner, keyMatch: failed } }
        : stem))
    } finally {
      matchingSongs.current.delete(owner.id)
    }
  }

  async function revertKeyMatch(songId: string) {
    await recomputeAfterRevert(songId, { keyMatch: undefined })
  }

  async function add(files: File[], sourceName?: string, library?: { songId: string, stemIds: string[], kinds: (string | undefined)[], fingerprints: (string | undefined)[], analysis?: SongAnalysis }) {
    if (!files.length || loading || addingFiles.current || workspaceBusyRef.current) return
    addingFiles.current = true
    setError('')
    playbackRequest.current++
    transport.current?.pause()
    refresh()
    const added: Stem[] = []
    const available = [...songsFromStems(stemsRef.current)]
    const imported = new Map<string, Song>()
    const invalid = []
    try {
      const context = audio.current ??= new AudioContext()
      meter.current ??= await Meter.create(context, value => {
        setPeak(value)
        if (value >= 1) setClipped(true)
      })
      for (const [fileIndex, file] of files.entries()) {
        setLoading(file.name)
        try {
          if (!/\.wav$/i.test(file.name)) throw new Error()
          const bytes = await file.arrayBuffer()
          const digest = await audioFingerprint(bytes)
          if (library?.fingerprints[fileIndex] && library.fingerprints[fileIndex] !== digest) throw new Error('Library audio changed while loading')
          sourceFileHashes.current.set(file, digest)
          const buffer = await context.decodeAudioData(bytes)
          if (library?.fingerprints[fileIndex]) loadedFingerprints.current.set(buffer, library.fingerprints[fileIndex]!)
          const path = file.webkitRelativePath.split('/').slice(0, -1)
          const key = path.join('/')
          let song = imported.get(key) ?? (library ? stemsRef.current.find(stem => stem.librarySongId === library.songId)?.song : undefined)
          if (!song) {
            const folderName = path.at(-1)?.toLowerCase() === 'stems' ? path.at(-2) : path.at(-1)
            song = newSong(available, sourceName || folderName || 'Song ' + (available.length + 1))
            available.push(song)
            imported.set(key, song)
          }
          added.push({
            id: 'stem-' + (++stemSerial), name: file.name, buffer, originalBuffer: buffer, song,
            librarySongId: library?.songId, libraryStemId: library?.stemIds[fileIndex],
            sourceFile: library ? undefined : file,
            sound: library?.kinds[fileIndex] ?? soundOf(file.name, [...stemsRef.current, ...added]),
            volume: 1, muted: false, solo: false,
          })
        } catch {
          invalid.push(file.name)
        }
      }
      if (invalid.length) setError('Could not open as WAV: ' + invalid.join(', '))
      if (added.length) {
        let next = [...stemsRef.current, ...added]
        const latestLibrarySong = library && librarySongsRef.current.find(item => item.id === library.songId)
        const sourceAnalysis = latestLibrarySong ? latestLibrarySong.analysis?.fingerprint === latestLibrarySong.fingerprint ? latestLibrarySong.analysis : undefined : library?.analysis
        if (sourceAnalysis || latestLibrarySong?.analysisError) {
          const song = added[0].song
          const analysis: SongAnalysis = latestLibrarySong?.analysisError
            ? { status: 'failed', error: latestLibrarySong.analysisError, fingerprint: songFingerprint(next, song) }
            : { ...sourceAnalysis!, fingerprint: songFingerprint(next, song) }
          const updated = { ...song, analysis }
          next = next.map(stem => stem.song.id === song.id ? { ...stem, song: updated } : stem)
        }
        const prepared = prepareMembershipChange(stemsRef.current, next)
        if (!prepared) return
        next = prepared
        clearHistory()
        const clips = playbackClips(next)
        transport.current = new Transport(context, clips.map(stem => stem.buffer), clips.map(stem => stem.song.offset), meter.current.input, clips.map(stem => stem.clip))
        transport.current.setMix(clips)
        stemsRef.current = next
        setStems(next)
        refresh()
      }
    } catch {
      setError('Audio unavailable. Check your playback device and try again.')
    } finally {
      addingFiles.current = false
      setLoading('')
    }
  }

  async function addLibrary(song: LibrarySong, requested: LibrarySong['stems']) {
    if (libraryAdding.current) return
    const existing = new Set(stemsRef.current.map(stem => stem.libraryStemId))
    const missing = requested.filter(stem => !existing.has(stem.id))
    if (!missing.length) return
    libraryAdding.current = true
    try {
      const files = await Promise.all(missing.map(async stem => {
        const response = await fetch('/api/library/stems/' + encodeURIComponent(stem.id), { headers: { 'X-Stem-Request': '1' } })
        if (!response.ok) throw new Error('Could not open ' + stem.name)
        return new File([await response.blob()], stem.name, { type: 'audio/wav' })
      }))
      if (missing.every(stem => stem.contentHash)) {
        const response = await fetch('/api/library', { headers: { 'X-Stem-Request': '1' } })
        if (!response.ok) throw new Error('Could not verify library audio')
        const latest = ((await response.json()) as { songs: LibrarySong[] }).songs.find(item => item.id === song.id)
        if (missing.some(stem => latest?.stems.find(item => item.id === stem.id)?.contentHash !== stem.contentHash)) throw new Error('Library audio changed while loading. Please retry.')
      }
      await add(files, song.name, { songId: song.id, stemIds: missing.map(stem => stem.id), kinds: missing.map(stem => stem.kind), fingerprints: missing.map(stem => stem.contentHash), analysis: song.analysis?.fingerprint === song.fingerprint ? song.analysis : undefined })
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      libraryAdding.current = false
    }
  }

  async function toggle() {
    const player = transport.current
    if (!player || loading) return
    const request = ++playbackRequest.current
    if (player.playing) player.pause()
    else {
      try {
        await audio.current!.resume()
        if (request !== playbackRequest.current) return
        player.play()
      } catch {
        setError('Playback failed. Check your audio device.')
      }
    }
    refresh()
  }

  function seek(seconds: number) {
    transport.current?.seek(seconds)
    refresh()
  }

  function importIndividual(files: File[]) {
    if (!files.length) return
    const first = files[0].name.replace(/\.wav$/i, '')
    const prefix = first.match(/^(.+?)\s*[-_–—]\s*(?:vocals|drums|bass|guitar|piano|other)$/i)?.[1]
    setImportName(prefix ?? '')
    setPendingFiles(files)
  }

  async function exportWav() {
    if (exporting || !audio.current) return
    const picker = (window as Window & { showSaveFilePicker?: (options: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker
    if (!picker) { setActivity(log => ['Export failed. Open the app in Chrome or Edge.', ...log]); return }
    let handle: FileSystemFileHandle
    try {
      handle = await picker.call(window, { suggestedName: 'sound-shenaniganz.wav',
        types: [{ description: 'WAV audio', accept: { 'audio/wav': ['.wav'] } }] })
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        setActivity(log => ['Export failed. ' + (e instanceof Error ? e.message : String(e)), ...log])
      return
    }
    try {
      setExporting(true)
      setActivity(log => ['Rendering ' + handle.name + '…', ...log])
      const wav = await renderMix(playbackClips(stems), audio.current.sampleRate)
      const output = await handle.createWritable()
      await output.write(wav)
      await output.close()
      setActivity(log => ['Saved ' + handle.name + '.', ...log.slice(1)])
    } catch (e) {
      setActivity(log => ['Export failed. ' + (e instanceof Error ? e.message : String(e)),
        ...log.filter(entry => !entry.startsWith('Rendering '))])
    } finally {
      setExporting(false)
    }
  }

  if (!workspaceBusy && workspaceRecovery) return <main><p role="alert">{workspaceRecovery}</p>
    <p>The saved workspace has not been changed. Restore the missing audio or choose another workspace.</p>
    <label>Open another workspace <select aria-label="Choose another workspace" value={workspaceId} onChange={event => void switchWorkspace(event.target.value)}>
      {workspaceList.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label><button onClick={() => window.location.reload()}>Retry</button></main>
  if (!workspaceBusy && !workspaceId) return <main><p role="alert">{workspaceStatus}</p><button onClick={() => window.location.reload()}>Retry</button></main>
  return <main inert={workspaceBusy} className={playing ? 'playing' : ''} onDragOver={e => e.preventDefault()} onDrop={e => {
    e.preventDefault()
    if (!separating) importIndividual(Array.from(e.dataTransfer.files))
  }}>
    <input hidden type="file" accept=".wav" multiple aria-label="Add timeline stem files" ref={input} onChange={e => {
      importIndividual(Array.from(e.target.files ?? []))
      e.target.value = ''
    }} />
    {pendingFiles.length > 0 && <dialog ref={node => { if (node && !node.open) node.showModal() }}
      aria-label="Name source song" onCancel={() => setPendingFiles([])}>
      <form onSubmit={event => {
        event.preventDefault()
        const name = importName.trim()
        if (!name) return
        const files = pendingFiles
        setPendingFiles([])
        void add(files, name)
      }}>
        <h2>Name this song</h2>
        <p>Enter the source song name for these stems.</p>
        <label>Song name<input autoFocus required value={importName} onChange={event => setImportName(event.target.value)} /></label>
        <footer><button type="button" onClick={() => setPendingFiles([])}>Cancel</button>
          <button className="import" disabled={!importName.trim()}>Add stems</button></footer>
      </form>
    </dialog>}
    <input hidden type="file" aria-label="Stem folder" ref={node => {
      folder.current = node
      if (node) node.webkitdirectory = true
    }} onChange={e => {
      const files = Array.from(e.target.files ?? []).filter(file => /\.wav$/i.test(file.name))
      if (files.length) void add(files)
      else setError('No WAV stems found in this folder.')
      e.target.value = ''
    }} />
    <header>
      <div className="brand"><Orbit id="logo" /><div>Sound <span>Shenaniganz</span></div></div>
      {duration > 0 && <div className="header-art"><Ribbons compact /></div>}
      <button className="folder" disabled={!!loading || separating} onClick={() => folder.current?.click()}>
        <FolderOpen size={18} /> Add folder
      </button>
      <button className="import" disabled={!!loading || separating} onClick={() => input.current?.click()}>
        <Plus size={19} /> Add stems
      </button>
    </header>
    <section className="workspace-toolbar" aria-label="Workspace">
      <label>Workspace <select disabled={!!loading || separating} aria-label="Choose workspace" value={workspaceId} onChange={event => { const requested = event.target.value; event.target.value = workspaceId; void switchWorkspace(requested) }}>
        {workspaceList.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <button disabled={!workspaceId || !!loading || separating} onClick={() => void saveWorkspace()}>Save workspace</button>
      <button disabled={!workspaceId || !!loading || separating} onClick={() => { setWorkspaceName('Workspace copy'); setWorkspaceNameMode('copy') }}>Save as</button>
      <button disabled={!workspaceId || !!loading || separating} onClick={() => { setWorkspaceName('Untitled workspace'); setWorkspaceNameMode('new') }}>New workspace</button>
      {stems.some(stem => !stem.libraryStemId) && <button disabled={!!loading || separating} onClick={() => void importTimelineFiles()}>Import timeline files to library</button>}
      <span aria-live="polite">{workspaceStatus}</span>
    </section>
    {stems.some(stem => stem.unavailable) && <div role="alert">
      {stems.some(stem => stem.unavailable?.reason === 'Changed audio') ? 'Library audio changed since this workspace was saved. ' : ''}
      Some audio is unavailable. Saved passages remain in the workspace. Restore the audio in the library, then{' '}
      <button onClick={() => void switchWorkspace(workspaceId)}>Retry</button>.
      {stems.filter(stem => stem.unavailable?.reason === 'Original passage duration unknown').map(stem => <p key={stem.id}>
        The original passage length for {stem.name} is unknown.{' '}
        <button onClick={() => void resolveUnknownPassage(stem)}>Use full replacement for {stem.name}</button>
      </p>)}
    </div>}
    {workspaceNameMode && <dialog ref={node => { if (node && !node.open) node.showModal() }} aria-label={workspaceNameMode === 'copy' ? 'Save workspace as' : 'New workspace'} onCancel={() => setWorkspaceNameMode(undefined)}>
      <form onSubmit={event => { event.preventDefault(); void newWorkspace(workspaceNameMode === 'copy', workspaceName) }}>
        <h2>{workspaceNameMode === 'copy' ? 'Save workspace as' : 'New workspace'}</h2>
        <label>Workspace name<input aria-label="Workspace name" required maxLength={255} value={workspaceName} onChange={event => setWorkspaceName(event.target.value)} /></label>
        <footer><button type="button" onClick={() => setWorkspaceNameMode(undefined)}>Cancel</button><button type="submit">Save</button></footer>
      </form>
    </dialog>}
    <Separation busy={separating || !!loading} setBusy={setSeparating} onSaved={() => setLibraryRevision(value => value + 1)} />
    <Library busy={separating || !!loading} add={addLibrary} revision={libraryRevision} onSongs={receiveLibrarySongs} retry={libraryRetry} onCorrection={queueCorrection} />
    {analysisRestoreWarning && !stems.some(stem => stem.unavailable) && <p role="alert">{analysisRestoreWarning}</p>}
    {Object.entries(correctionFailures).map(([id, message]) => <p role="alert" key={id}>
      Unsaved library correction for {librarySongsRef.current.find(song => song.id === id)?.name ?? 'song'}: {message}.{' '}
      <button onClick={() => void persistCorrection(id).catch(() => {})}>Retry correction save</button>
    </p>)}
    <section className="transport" aria-label="Playback">
      <button disabled={!history.current.undo.length || !!loading || separating} onClick={() => travel('undo')}>Undo</button>
      <button disabled={!history.current.redo.length || !!loading || separating} onClick={() => travel('redo')}>Redo</button>
      <button aria-label="Return to start" disabled={!duration || !!loading} onClick={() => seek(0)}>
        <SkipBack fill="currentColor" size={19} />
      </button>
      <button className="play" disabled={!duration || !!loading} aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
        {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
      </button>
      <div className="time">{clock(position)}<span>.{digits(position * 100 % 100)}</span></div>
      <small>/ {clock(duration)}</small>
      <div className="output-meter" aria-label="Output level">
        <small>Output</small>
        <div role="meter" aria-label="Output peak" aria-valuemin={0} aria-valuemax={1}
          aria-valuenow={Math.min(1, peak)} aria-valuetext={peak > 0 ? (20 * Math.log10(peak)).toFixed(1) + ' dBFS' : 'Silence'}>
          <i style={{ width: Math.min(100, Math.max(0, (20 * Math.log10(peak || 0.0001) + 60) / 60 * 100)) + '%',
            background: peak >= 1 ? '#ff6189' : peak >= 0.7 ? '#ffe47f' : '#67f9de' }} />
        </div>
        {clipped && <button className="clip" onClick={() => setClipped(false)} title="Clear clipping warning">CLIP</button>}
      </div>
      <button className="export-button" disabled={!duration || exporting || !!loading || separating} onClick={exportWav}>
        {exporting ? 'Exporting…' : 'Export WAV'}
      </button>
      <div className="legend" aria-label="Source songs">
        {songs.map(song => <span key={song.id} title={song.name} style={{ color: song.color }}>{song.name}</span>)}
      </div>
      <div className="count"><Layers3 size={16} /><small>{stems.length} {stems.length === 1 ? 'stem' : 'stems'}</small></div>
      {duration > 0 && <div className="progress" aria-hidden="true" style={{ transform: 'scaleX(' + position / duration + ')' }} />}
    </section>
    {activity.length > 0 && <details open className="activity"><summary>Activity</summary>
      <ul>{activity.map((message, index) => <li key={index}>{message}</li>)}</ul>
    </details>}
    {error && <p role="alert">{error}</p>}
    {loading && !separating && <p role="status">Opening {loading}…</p>}
    {!duration ? <button className="empty" disabled={!!loading || separating} onClick={() => input.current?.click()}>
      <Ribbons />
      <Orbit id="record" />
      <strong>Drop WAV stems here</strong>
      <span>or click to select files from your computer</span>
    </button> : <>
      <AnalysisPanel songs={songs} stems={stems} onManualBpm={setManualBpm}
        onManualKey={setManualKey} onRetry={retryAnalysis}
        onMatchTempo={matchTempo} onRevertTempo={revertTempoMatch} onAlign={alignSong}
        onApplyKeyMatch={applyKeyMatch} onRevertKeyMatch={revertKeyMatch} />
      <Mixer stems={stems} songs={songs} update={update} arrange={arrange} duration={duration} position={position} seek={seek}
        clock={clock} loading={!!loading || separating} saveWorkspace={() => void saveWorkspace()} saveDisabled={!workspaceId || !!loading || separating} workspaceStatus={workspaceStatus} />
    </>}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
