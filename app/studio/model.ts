import { effectiveBpm, effectiveKey, KEY_OPTIONS, type KeyInfo, type SongAnalysis } from '../analysis'

// A song is one track. It is cut into sections, and every section decides which stems play in it.
// Section positions are in beats of the mix; a and b are seconds in the original song.

export const STEMS = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'] as const
export type StemKey = typeof STEMS[number]
export const STEM_LABEL: Record<StemKey, string> = { vocals: 'Vocals', drums: 'Drums', bass: 'Bass', guitar: 'Guitar', piano: 'Piano', other: 'Other' }
export const BAR = 4
export const DEFAULT_BPM = 120
export const MIN_BEATS = 0.25

export type Channel = { volume: number, muted: boolean, solo: boolean }
export type Stems = Record<StemKey, boolean>
export type Section = { id: string, start: number, a: number, b: number, on: Stems }
export type Track = Channel & { id: string, songId: string, color: number, open: boolean, stems: Record<StemKey, Channel>, sections: Section[],
  // sync: follows the tempo of the mix. tempo: the real tempo of the song, copied from the library.
  // auto: shifts to a key that fits the mix. semitones: the shift chosen by hand when auto is off.
  sync: boolean, tempo: number | null, auto: boolean, semitones: number }
export type Project = { id: string, name: string, bpm: number | null, key: string | null, tracks: Track[] }
export type LibraryStem = { id: string, name: string, kind?: string, missing?: boolean, changed?: boolean, excluded?: boolean }
export type LibrarySong = { id: string, name: string, artist?: string, duration?: number, fingerprint?: string, analysis?: SongAnalysis, excluded?: boolean, stems: LibraryStem[] }

const perStem = <T>(value: (stem: StemKey) => T) => Object.fromEntries(STEMS.map(stem => [stem, value(stem)])) as Record<StemKey, T>
export const ALL = perStem(() => true)
export const VOCALS = perStem(stem => stem === 'vocals')
export const INSTRUMENTAL = perStem(stem => stem !== 'vocals')
export const newId = () => crypto.randomUUID()
const newChannel = (): Channel => ({ volume: 1, muted: false, solo: false })

export const newProject = (name: string): Project => ({ id: newId(), name, bpm: null, key: null, tracks: [] })
export const mixBpm = (project: Project) => project.bpm ?? DEFAULT_BPM
export const toSeconds = (project: Project, beats: number) => beats * 60 / mixBpm(project)
export const toBeats = (project: Project, seconds: number) => seconds * mixBpm(project) / 60
// How much faster than the original a song plays. 70 BPM in a 140 BPM mix counts as the same tempo.
export function speed(project: Project, track: Track) {
  if (!track.sync || !track.tempo) return 1
  return tempoRatio(track.tempo, mixBpm(project))
}
export function tempoRatio(from: number, to: number) {
  let ratio = to / from
  while (ratio > 1.42) ratio /= 2
  while (ratio < 0.71) ratio *= 2
  return Math.abs(ratio - 1) < 5e-6 ? 1 : Math.round(ratio * 1e6) / 1e6
}
export const sectionBeats = (project: Project, track: Track, section: Section) => toBeats(project, (section.b - section.a) / speed(project, track))
export const sectionEnd = (project: Project, track: Track, section: Section) => section.start + sectionBeats(project, track, section)
export const projectEnd = (project: Project) => Math.max(0, ...project.tracks.flatMap(track => track.sections.map(section => sectionEnd(project, track, section))))

export function stemOf(song: LibrarySong | undefined, key: StemKey) {
  return song?.stems.find(stem => !stem.missing && !stem.excluded && (stem.kind ?? stem.name.replace(/\.wav$/i, '')).toLowerCase() === key)
}

export type Grid = { bpm: number, downbeat: number, steady: boolean }
const measured = new Map<string, Grid>()
const wave = (beats: number[], bpm: number) => {
  let x = 0, y = 0
  for (const beat of beats) { const angle = 2 * Math.PI * beat * bpm / 60; x += Math.cos(angle); y += Math.sin(angle) }
  return { size: Math.hypot(x, y) / Math.max(1, beats.length), phase: Math.atan2(y, x) / (2 * Math.PI) * 60 / bpm }
}
// The detector rounds beats to about 23 ms and loses count in quiet parts, so an average of its beats is slightly wrong.
// This looks for the tempo at which all the beats fall on the same point of the bar grid.
export function measureGrid(song: LibrarySong | undefined): Grid | null {
  const result = song?.analysis?.result, beats = result?.beats ?? []
  if (!result?.bpm) return null
  const key = [song!.id, beats.length, result.bpm, result.downbeat, beats[0], beats.at(-1)].join(':'), known = measured.get(key)
  if (known) return known
  let grid: Grid = { bpm: result.bpm, downbeat: result.downbeat ?? result.firstBeat ?? 0, steady: true }
  if (beats.length >= 16) {
    const gaps = beats.slice(1).map((beat, i) => beat - beats[i]), middle = [...gaps].sort((a, b) => a - b)[gaps.length >> 1]
    const usual = gaps.filter(gap => Math.abs(gap / middle - 1) < 0.06), center = 60 * usual.length / usual.reduce((sum, gap) => sum + gap, 0)
    const search = (score: (bpm: number) => number) => {
      let best = center, top = -1, step = 0.03
      for (let bpm = center * 0.985; bpm < center * 1.015; bpm += step) { const value = score(bpm); if (value > top) { top = value; best = bpm } }
      for (; step > 1e-5; step /= 3) for (const bpm of [best - step / 1.5, best - step / 3, best + step / 3, best + step / 1.5]) { const value = score(bpm); if (value > top) { top = value; best = bpm } }
      return { best, top }
    }
    const whole = search(bpm => wave(beats, bpm).size)
    if (Math.abs(center / result.bpm - 1) < 0.03) {
      if (whole.top >= 0.85) {
        const { phase } = wave(beats, whole.best), period = 60 / whole.best
        grid = { bpm: whole.best, downbeat: phase + Math.round((grid.downbeat - phase) / period) * period, steady: true }
      } else {
        // Breaks or a live drummer: the tempo of short parts is still reliable, one grid for the whole song is not.
        const parts: number[][] = []
        for (let i = 0; i < beats.length; i += 48) parts.push(beats.slice(i, i + 48))
        grid = { bpm: search(bpm => parts.reduce((sum, part) => sum + wave(part, bpm).size * part.length, 0)).best, downbeat: grid.downbeat, steady: false }
      }
    }
  }
  measured.set(key, grid)
  return grid
}
export function songGrid(song: LibrarySong | undefined): Grid | null {
  const found = measureGrid(song), typed = song?.analysis?.manualBpm
  if (typed === undefined) return found
  return { bpm: typed, downbeat: found?.downbeat ?? 0, steady: true }
}
// The first downbeat at or after this second of the song. In an uneven song it follows the beats around that place.
export function firstDownbeat(song: LibrarySong | undefined, from: number) {
  const grid = songGrid(song)
  if (!grid) return from
  const beat = 60 / grid.bpm, bar = beat * BAR
  let found = grid.downbeat + Math.ceil((from - grid.downbeat) / bar - 1e-6) * bar
  if (grid.steady) return found
  const near = (song?.analysis?.result?.beats ?? []).filter(value => value >= from - beat / 2 && value < from + beat * 16), local = wave(near, grid.bpm)
  if (near.length < 6 || local.size < 0.7) return found
  found = local.phase + Math.round((found - local.phase) / beat) * beat
  return found < from - 0.05 ? found + bar : found
}

// Open Key notation, used only inside the program: C major is 1d, A minor is 1m.
function openKey(song: LibrarySong | undefined) {
  const key = effectiveKey(song?.analysis)
  return key ? fromCamelot(key) : null
}
const fromCamelot = (key: Pick<KeyInfo, 'camelot' | 'mode'>) => ((parseInt(key.camelot) - 8 + 12) % 12 + 1) + (key.mode === 'major' ? 'd' : 'm')
// The name under which the library stores a key.
export const keyLabel = (key: string) => KEY_OPTIONS.find(item => fromCamelot(item) === key)!.label
// What the program heard, the most likely key first.
export function measuredKeys(song: LibrarySong | undefined) {
  const result = song?.analysis?.result
  return [...new Set([result?.key, ...(result?.keyAlternatives ?? [])].filter(key => !!key).map(key => fromCamelot(key!)))]
}

// Keys are shown as notes, C maj or G# min. Inside, the number and letter stay, because they make it easy to see which keys fit.
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export const KEYS = [...NOTES.map((note, i) => ({ key: i * 7 % 12 + 1 + 'd', name: note + ' maj' })), ...NOTES.map((note, i) => ({ key: (i + 3) * 7 % 12 + 1 + 'm', name: note + ' min' }))]
export const keyName = (key: string) => KEYS.find(item => item.key === key)?.name ?? key
export const songKey = (song: LibrarySong | undefined) => openKey(song)
export const shiftKey = (key: string, semitones: number) => ((parseInt(key) - 1 + 7 * semitones) % 12 + 12) % 12 + 1 + key.slice(-1)
// The same rule as for DJ mixing: the same number, or a neighbour with the same letter.
export function keysFit(a: string, b: string) {
  const distance = ((parseInt(a) - parseInt(b)) % 12 + 12) % 12
  return distance === 0 || (a.slice(-1) === b.slice(-1) && (distance === 1 || distance === 11))
}
export function fitSemitones(from: string | null, to: string | null) {
  if (!from || !to) return 0
  return [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6].find(shift => keysFit(shiftKey(from, shift), to)) ?? 0
}
export const semitones = (project: Project, track: Track, song: LibrarySong | undefined) =>
  track.auto ? fitSemitones(songKey(song), project.key) : track.semitones

// Moves a part of a song so that its first downbeat falls on a bar line at or after the given beat.
function onBar(project: Project, track: Track, song: LibrarySong | undefined, section: Section, at: number) {
  const lead = toBeats(project, (firstDownbeat(song, section.a) - section.a) / speed(project, track))
  return at + (lead > 1e-6 ? Math.ceil(lead / BAR - 1e-6) * BAR - lead : 0)
}
export function songSection(project: Project, track: Track, song: LibrarySong, duration: number, at: number): Section {
  const section: Section = { id: newId(), start: 0, a: 0, b: duration, on: { ...ALL } }
  section.start = songGrid(song) ? onBar(project, track, song, section, Math.max(0, at)) : Math.max(0, at)
  return section
}
export function addSong(project: Project, song: LibrarySong, duration: number, at: number): Track {
  const grid = songGrid(song)
  if (!project.tracks.length) { project.bpm = null; project.key = null }
  if (project.bpm === null && grid) retime(project, () => { project.bpm = grid.bpm })
  project.key ??= songKey(song)
  const used = new Set(project.tracks.filter(track => track.songId !== song.id).map(track => track.color))
  const same = project.tracks.find(track => track.songId === song.id)
  let color = same?.color ?? 0
  if (!same) while (used.has(color)) color++
  const track: Track = { ...newChannel(), id: newId(), songId: song.id, color, open: false, stems: perStem(newChannel), sections: [],
    sync: !!grid, tempo: grid?.bpm ?? null, auto: true, semitones: 0 }
  track.sections.push(songSection(project, track, song, duration, at))
  project.tracks.push(track)
  return track
}

// Changes a tempo or SYNC. Sections that touch stay together, and the others keep their place in the mix.
// Songs returned by align are put back on the bar lines.
export function retime(project: Project, work: () => void, align: (track: Track) => LibrarySong | undefined = () => undefined) {
  const before = project.tracks.map(track => {
    const groups: Section[][] = []
    for (const section of [...track.sections].sort((a, b) => a.start - b.start)) {
      const last = groups.at(-1)?.at(-1)
      if (last && Math.abs(sectionEnd(project, track, last) - section.start) < 1e-3) groups.at(-1)!.push(section)
      else groups.push([section])
    }
    return { track, groups, rate: mixBpm(project) / speed(project, track) }
  })
  work()
  for (const { track, groups, rate } of before) {
    const song = align(track)
    if (!song && Math.abs(mixBpm(project) / speed(project, track) / rate - 1) < 1e-9) continue
    let free = 0
    for (const group of groups) {
      let start = group[0].start
      if (song && songGrid(song)) {
        const lead = toBeats(project, (firstDownbeat(song, group[0].a) - group[0].a) / speed(project, track))
        start = Math.round((start + lead) / BAR) * BAR - lead
        while (start < free - 1e-6) start += BAR
      }
      start = Math.max(start, free)
      for (const section of group) { section.start = start; start = sectionEnd(project, track, section) }
      free = start
    }
  }
}
export const setMixTempo = (project: Project, bpm: number) => retime(project, () => { project.bpm = bpm })
export const setSync = (project: Project, track: Track, song: LibrarySong | undefined, on: boolean) =>
  retime(project, () => { track.sync = on }, item => on && item === track ? song : undefined)

// Copies the song tempos from the library into the tracks, and completes projects saved before SYNC existed.
export function refreshTracks(project: Project, find: (id: string) => LibrarySong | undefined) {
  if (project.key === undefined) {
    const first = find(project.tracks[0]?.songId), grid = songGrid(first)
    project.key = songKey(first)
    if (grid && project.bpm !== null && Math.abs(project.bpm / grid.bpm - 1) < 0.005) project.bpm = grid.bpm
  }
  for (const track of project.tracks) {
    const song = find(track.songId), grid = songGrid(song)
    if (track.sync === undefined) {
      Object.assign(track, { sync: !!grid && tempoRatio(grid.bpm, mixBpm(project)) === 1, tempo: grid?.bpm ?? null, auto: false, semitones: 0 })
      // It was placed with a rougher tempo, so it can sit a few hundredths of a second beside the bar line.
      const first = track.sections[0]
      if (track.sync && first) {
        const downbeat = first.start + toBeats(project, firstDownbeat(song, first.a) - first.a), offset = downbeat - Math.round(downbeat / BAR) * BAR
        if (Math.abs(offset) < 0.08 && track.sections.every(section => section.start >= offset)) for (const section of track.sections) section.start -= offset
      }
    }
    if (!grid || (track.tempo !== null && Math.abs(track.tempo - grid.bpm) < 1e-4)) continue
    const only = project.tracks.every(item => item.songId === track.songId)
    retime(project, () => {
      if (track.tempo === null) track.sync = true
      for (const item of project.tracks) if (item.songId === track.songId) item.tempo = grid.bpm
      if (only) project.bpm = grid.bpm
    }, item => item.songId === track.songId && item.sync ? song : undefined)
  }
}

export const findSection = (project: Project, id: string | null) => {
  for (const track of project.tracks) for (const section of track.sections) if (section.id === id) return { track, section }
  return null
}

export function splitAt(project: Project, track: Track, beat: number) {
  const section = track.sections.find(item => beat > item.start + MIN_BEATS && beat < sectionEnd(project, track, item) - MIN_BEATS)
  if (!section) return null
  const middle = section.a + toSeconds(project, beat - section.start) * speed(project, track)
  const right: Section = { id: newId(), start: beat, a: middle, b: section.b, on: { ...section.on } }
  section.b = middle
  track.sections.push(right)
  return right
}

// A section moves freely and only sticks when the song's own downbeat comes close to a line of the mix.
// A small offset that was set by ear is kept, so moving the section further does not undo it.
export function magnet(project: Project, track: Track, song: LibrarySong | undefined, section: Section, wanted: number, step: number, reach: number) {
  const target = Math.max(0, wanted)
  if (!step) return target
  const lead = toBeats(project, (firstDownbeat(song, section.a) - section.a) / speed(project, track))
  const now = section.start + lead, offset = now - Math.round(now / step) * step
  const base = (Math.abs(offset) < 0.12 ? offset : 0) - lead
  const near = base + Math.max(Math.ceil(-base / step - 1e-9), Math.round((target - base) / step)) * step
  return Math.abs(near - target) <= reach ? Math.max(0, near) : target
}

// Moves one section, or a whole track, and stops at its neighbours. Returns how far it really went.
export function shift(project: Project, track: Track, section: Section | undefined, beats: number) {
  const moving = section ? [section] : track.sections
  let amount = beats
  for (const item of moving) {
    amount = Math.max(amount, -item.start)
    for (const other of track.sections) {
      if (moving.includes(other)) continue
      if (other.start >= sectionEnd(project, track, item) - 1e-6) amount = Math.min(amount, Math.max(0, other.start - sectionEnd(project, track, item)))
      else if (sectionEnd(project, track, other) <= item.start + 1e-6) amount = Math.max(amount, Math.min(0, sectionEnd(project, track, other) - item.start))
    }
  }
  for (const item of moving) item.start += amount
  return amount
}

// Closest free place on the track for a section of this length.
export function freeStart(project: Project, track: Track, wanted: number, length: number, ignore?: Section) {
  const busy = track.sections.filter(item => item !== ignore).map(item => [item.start, sectionEnd(project, track, item)]).sort((x, y) => x[0] - y[0])
  let from = 0, best = Infinity, place = 0
  for (const [start, end] of [...busy, [Infinity, Infinity]]) {
    if (start - from >= length - 1e-6) {
      const candidate = Math.max(from, Math.min(wanted, start - length))
      if (Math.abs(candidate - wanted) < best) { best = Math.abs(candidate - wanted); place = candidate }
    }
    from = Math.max(from, end)
  }
  return place
}

export function duplicateSection(project: Project, track: Track, section: Section, snap: number) {
  const length = sectionBeats(project, track, section)
  const step = snap || 0
  let start = section.start + (step ? Math.ceil(length / step - 1e-6) * step : length)
  const overlaps = (at: number) => track.sections.filter(item => at < sectionEnd(project, track, item) - 1e-6 && at + length > item.start + 1e-6)
  for (let hit = overlaps(start); hit.length; hit = overlaps(start)) {
    const after = Math.max(...hit.map(item => sectionEnd(project, track, item))) - section.start
    start = section.start + (step ? Math.ceil(after / step - 1e-6) * step : after)
  }
  const copy: Section = { ...section, id: newId(), start, on: { ...section.on } }
  track.sections.push(copy)
  return copy
}

export function audible(project: Project, track: Track, stem: StemKey) {
  const channel = track.stems[stem]
  if (track.muted || channel.muted) return false
  if (STEMS.some(key => track.stems[key].solo)) return channel.solo
  const soloing = project.tracks.some(item => item.solo || STEMS.some(key => item.stems[key].solo))
  return !soloing || track.solo
}
export const channelGain = (project: Project, track: Track, stem: StemKey) =>
  audible(project, track, stem) ? track.volume * track.stems[stem].volume : 0

export type Run = { start: number, a: number, b: number }
// Neighbouring sections that continue each other play as one piece, so a cut alone is never heard.
export function runs(project: Project, track: Track, stem: StemKey): Run[] {
  const result: Run[] = [], rate = speed(project, track)
  for (const section of track.sections.filter(item => item.on[stem]).sort((x, y) => x.start - y.start)) {
    const start = toSeconds(project, section.start), last = result.at(-1)
    if (last && Math.abs(last.start + (last.b - last.a) / rate - start) < 1e-4 && Math.abs(last.b - section.a) < 1e-4) last.b = section.b
    else result.push({ start, a: section.a, b: section.b })
  }
  return result
}

// A corrected song key also corrects the key of the mix, if the mix took its key from that song.
export function followKey(project: Project, find: (id: string) => LibrarySong | undefined, songId: string, before: string | null) {
  const first = project.tracks.find(track => track.songId === songId || songKey(find(track.songId)))
  if (first?.songId === songId && project.key === before) project.key = songKey(find(songId))
}
