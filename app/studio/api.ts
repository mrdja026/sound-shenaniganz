import type { SongAnalysis } from '../analysis'
import type { Want } from './engine'
import { readNotes } from './mashup'
import type { SavedMashup } from './mash-screen'
import type { LibrarySong, Part, PartKind, Project } from './model'

const headers = { 'X-Stem-Request': '1' }
const json = { ...headers, 'Content-Type': 'application/json' }
async function request(url: string, options: RequestInit = {}, failure = 'The request failed.') {
  const response = await fetch(url, { headers, ...options })
  if (!response.ok) throw Object.assign(new Error(await response.text().catch(() => '') || failure), { status: response.status })
  return response
}

export type Store = { version: 1, active: string, revision?: number, snap?: number, screen?: 'mash' | 'edit', mashup?: SavedMashup, projects: Project[] }
// What the network heard in a song: its parts and its beats.
export type Found = { parts: Part[], beats?: number[], first?: number }
export function giveParts(song: LibrarySong, found: Found) {
  if (found.parts.length) song.parts = found.parts
  if (found.beats?.length) song.pulse = { beats: found.beats, first: found.first ?? 0 }
}
export type Peaks = { peak: Uint8Array, level: Uint8Array }

const lengths = new Map<string, number>()
export async function loadLibrary(): Promise<LibrarySong[]> {
  const [{ songs }, parts] = await Promise.all([
    request('/api/library', {}, 'Could not open the library.').then(response => response.json() as Promise<{ songs: LibrarySong[] }>),
    request('/api/studio/parts').then(response => response.json() as Promise<Record<string, Found>>).catch(() => ({} as Record<string, Found>)),
  ])
  for (const song of songs) if (parts[song.id]) giveParts(song, parts[song.id])
  const usable = songs.filter(song => !song.excluded && song.stems.some(stem => !stem.missing && !stem.excluded))
  // Folders that were copied in by hand have no stored length.
  await Promise.all(usable.filter(song => !song.duration).map(async song => {
    const stem = song.stems.find(item => !item.missing && !item.excluded)!
    if (!lengths.has(stem.id)) lengths.set(stem.id, (await loadPeaks(stem.id).catch(() => ({ peak: [] }))).peak.length / 100)
    song.duration = lengths.get(stem.id) || undefined
  }))
  return usable
}
export async function loadTake({ id, ratio, semitones }: Want, signal: AbortSignal, cachedOnly: boolean) {
  if (ratio === 1 && semitones === 0) return { bytes: await (await request('/api/library/stems/' + id, { signal }, 'Could not load a stem.')).arrayBuffer(), gain: 1 }
  const response = await request(`/api/studio/stretch/${id}?ratio=${ratio}&semitones=${semitones}${cachedOnly ? '&cached=1' : ''}`, { signal }, 'Could not change the tempo of a stem.')
  return response.status === 204 ? null : { bytes: await response.arrayBuffer(), gain: Number(response.headers.get('X-Gain')) || 1 }
}
export async function exportMix(sound: Float32Array<ArrayBuffer>, about: { format: string, title: string, bpm: number, key: string }) {
  const query = new URLSearchParams({ ...about, bpm: String(about.bpm) })
  return (await request('/api/studio/export?' + query, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body: sound }, 'The mix could not be saved.')).arrayBuffer()   // not blob(): the desktop window fails on large ones
}
export const trashSong = (id: string) => request('/api/studio/trash/' + id, { method: 'POST' }, 'Could not move the song to the Trash.')
export async function loadPeaks(id: string): Promise<Peaks> {
  const data = new Uint8Array(await (await request('/api/studio/peaks/' + id, {}, 'Could not draw a waveform.')).arrayBuffer())
  return { peak: data.subarray(0, data.length / 2), level: data.subarray(data.length / 2) }
}
export async function analyzeSong(song: LibrarySong) {
  const save = (analysis: SongAnalysis) => request('/api/library/songs/' + song.id + '/analysis',
    { method: 'PUT', headers: { ...json, 'X-Preserve-Corrections': '1' }, body: JSON.stringify(analysis) }, 'Could not save the analysis.')
  try {
    const result = await (await request('/api/studio/analyze/' + song.id, { method: 'POST' }, 'Could not find the tempo and key.')).json()
    await save({ status: 'ready', fingerprint: song.fingerprint!, result })
  } catch (error) {
    await save({ status: 'failed', fingerprint: song.fingerprint!, error: error instanceof Error ? error.message : String(error) }).catch(() => {})
    throw error
  }
}
// Measures only the key again. The tempo and everything corrected by hand stay.
export async function updateKey(song: LibrarySong) {
  const { status, fingerprint, result } = song.analysis!
  const key = await (await request('/api/studio/key/' + song.id, { method: 'POST' }, 'Could not find the key of this song.')).json()
  await request('/api/library/songs/' + song.id + '/analysis', { method: 'PUT', headers: { ...json, 'X-Preserve-Corrections': '1' }, body: JSON.stringify({ status, fingerprint, result: { ...result!, ...key } }) }, 'Could not save the key.')
}
export const findParts = async (id: string) => (await request('/api/studio/parts/' + id, { method: 'POST' }, 'Could not find the parts of this song.')).json() as Promise<Found>
export const loadNotes = async (id: string) => readNotes(await (await request('/api/studio/notes/' + id, {}, 'Could not read the notes of this song.')).arrayBuffer())
export const renamePart = (id: string, start: number, kind: PartKind | null) => request('/api/studio/parts/' + id,
  { method: 'PATCH', headers: json, body: JSON.stringify({ start, kind }) }, 'Could not save the name.')
export const correctBpm = (id: string, manualBpm: number | null) => request('/api/library/songs/' + id + '/corrections',
  { method: 'PATCH', headers: json, body: JSON.stringify({ manualBpm }) }, 'Could not save the tempo.')
export const correctKey = (id: string, manualKey: string | null) => request('/api/library/songs/' + id + '/corrections',
  { method: 'PATCH', headers: json, body: JSON.stringify({ manualKey }) }, 'Could not save the key.')
export const renameSong = (id: string, name: string, artist: string) => request('/api/library/songs/' + id,
  { method: 'PATCH', headers: json, body: JSON.stringify({ name, artist }) }, 'Could not rename the song.')
export const loadProjects = async () => (await request('/api/studio/projects', {}, 'Could not open the projects.')).json() as Promise<Store | null>
export const saveProjects = async (store: Store) => (await request('/api/studio/projects',
  { method: 'PUT', headers: json, body: JSON.stringify(store) }, 'Could not save.')).json() as Promise<{ revision: number }>
