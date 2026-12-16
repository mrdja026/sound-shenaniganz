import { expect, test } from '@playwright/test'
import { makeMashup, type Notes } from '../app/studio/mashup'
import { firstDownbeat, projectEnd, sectionEnd, songGrid, speed, toBeats, type LibrarySong, type PartKind, type Project, type Track } from '../app/studio/model'

type Plan = [PartKind, number][]   // part and its length in bars
const VERSES: Plan = [['intro', 8], ['verse', 16], ['chorus', 16], ['inst', 8], ['verse', 16], ['chorus', 16], ['outro', 8]]
const SOLO: Plan = [['intro', 8], ['verse', 16], ['chorus', 16], ['solo', 16], ['verse', 16], ['chorus', 16], ['outro', 8]]
const CHORDS = [[0, 4, 7], [9, 0, 4], [5, 9, 0], [7, 11, 2]]   // C, A minor, F, G

// A song made of numbers: four chords that repeat, with singing in the verses and choruses.
function invent(name: string, bpm: number, up: number, key: string, plan: Plan, { sings = true, cents = 0, start = 0.5 } = {}) {
  const bar = 240 / bpm, parts: { kind: PartKind, start: number, end: number }[] = []
  let at = start
  for (const [kind, bars] of plan) { parts.push({ kind, start: at, end: at + bars * bar }); at += bars * bar }
  parts[0].start = 0
  const seconds = at, rows = Math.ceil(seconds * 20), data = new Float32Array(rows * 40)
  for (let r = 0; r < rows; r++) {
    const time = (r + 0.5) / 20, part = parts.find(item => time < item.end) ?? parts.at(-1)!, position = Math.max(0, time - start) / bar, chord = CHORDS[Math.floor(position) % 4].map(note => (note + up) % 12), row = data.subarray(r * 40, r * 40 + 40)
    const sung = sings && (part.kind === 'verse' || part.kind === 'chorus'), strong = part.kind === 'chorus' ? 3 : 0
    row.set([-18 + strong, -16 + strong, -20 + strong, sung ? -17 + strong : -90])
    if (sung) row[4 + chord[Math.floor(position * 4) % 3]] = 1
    row[16 + chord[0]] = 1
    for (const note of chord) row[28 + note] = 1
  }
  const id = crypto.randomUUID(), stems = ['vocals', 'drums', 'bass', 'other'].map(kind => ({ id: crypto.randomUUID(), name: kind + '.wav', kind }))
  const song = { id, name, duration: seconds, stems, parts, fingerprint: 'x', analysis: { result: { bpm, downbeat: start, firstBeat: start, beats: [], key: { tonic: key.split(' ')[0], mode: key.split(' ')[1], label: key, camelot: { C: '8B', D: '10B', E: '12B' }[key[0]], confidence: 0.9 }, keyConfidence: 0.9 } } } as unknown as LibrarySong
  return { song, seconds, notes: { cents, voiceCents: cents, rate: 20, data } as Notes }
}
type Invented = ReturnType<typeof invent>
const mix = (vocals: Invented, music: Invented) => makeMashup(vocals.song, music.song, { vocals: vocals.notes, music: music.notes }, { vocals: vocals.seconds, music: music.seconds })
// The part of a song that sounds at one beat of the mix.
function partAt(project: Project, track: Track, song: LibrarySong, beat: number) {
  const section = track.sections.find(item => beat >= item.start && beat < sectionEnd(project, track, item))
  if (!section) return null
  const time = section.a + (beat - section.start) / toBeats(project, 1) * speed(project, track)
  return song.parts!.find(part => time < part.end)?.kind ?? null
}

test('a mashup matches tempo and key, and puts the singing on the bar over the right parts', () => {
  const vocals = invent('Singer', 124, 0, 'C major', VERSES), music = invent('Band', 120, 2, 'D major', SOLO), result = mix(vocals, music)
  expect(result).toMatchObject({ bpm: 122, shift: 2, cents: 0, fit: 'good', warnings: [], vocals: vocals.song.id, music: music.song.id })
  expect(result.versions.map(version => version.name)).toEqual(['Full song', 'Original music', 'Short'])
  for (const { name, project } of result.versions) {
    const [under, over] = project.tracks, end = projectEnd(project)
    expect(project.name).toBe('Singer × Band')
    expect([under.songId, over.songId, under.semitones, over.semitones]).toEqual([music.song.id, vocals.song.id, 0, 2])
    expect([under.sections.every(item => item.on.drums && !item.on.vocals), over.sections.every(item => item.on.vocals && !item.on.drums)]).toEqual([true, true])
    // The music never stops before the end, and never plays twice at once.
    const pieces = [...under.sections].sort((x, y) => x.start - y.start)
    expect(pieces[0].start).toBe(0)
    pieces.slice(1).forEach((piece, i) => expect(Math.abs(piece.start - sectionEnd(project, under, pieces[i]))).toBeLessThan(0.002))
    // Every downbeat of the singing falls on a downbeat of the mix.
    for (const section of over.sections) {
      const first = firstDownbeat(vocals.song, section.a + 0.01), beat = section.start + toBeats(project, (first - section.a) / speed(project, over))
      expect(Math.abs(beat / 4 - Math.round(beat / 4)) * 4).toBeLessThan(0.02)
    }
    const together = { chorus: 0, other: 0, solo: 0, free: 0 }
    for (let beat = 0.5; beat < end; beat++) {
      const voice = partAt(project, over, vocals.song, beat), below = partAt(project, under, music.song, beat)
      if (voice === 'chorus') together[below === 'chorus' ? 'chorus' : 'other']++
      if (below === 'solo') together[voice ? 'solo' : 'free']++
    }
    expect(together.chorus, name).toBeGreaterThan(together.other * 3)
    if (name === 'Original music') {
      expect(under.sections).toHaveLength(1)
      expect(together.solo).toBeLessThan(together.free / 4)
    }
  }
  const length = (index: number) => projectEnd(result.versions[index].project)
  expect(length(2)).toBeLessThan(length(0) * 0.75)
})

test('a mashup is fine tuned, shares a big change of key, and explains what does not fit', () => {
  // The recording of the singer is 30 cents too high.
  expect(mix(invent('Singer', 120, 0, 'C major', VERSES, { cents: 30 }), invent('Band', 120, 2, 'D major', SOLO)).versions[0].project.tracks.map(track => track.semitones)).toEqual([0, 1.7])
  // Four semitones: the voice goes up by two and the music down by two.
  const far = mix(invent('Singer', 120, 0, 'C major', VERSES), invent('Band', 120, 4, 'E major', SOLO))
  expect(far.shift).toBe(4)
  expect(far.versions[0].project.tracks.map(track => track.semitones)).toEqual([-2, 2])
  expect(far.versions[0].project.key).toBe('3d')   // D major
  expect(mix(invent('Singer', 100, 0, 'C major', VERSES), invent('Band', 125, 0, 'C major', SOLO)).warnings[0]).toMatch(/tempos are far apart.*about 1[12] %/)
  // A singer at half tempo is not a problem.
  expect(mix(invent('Singer', 62, 0, 'C major', VERSES), invent('Band', 124, 0, 'C major', SOLO)).warnings).toEqual([])
  expect(() => mix(invent('Quiet', 120, 0, 'C major', VERSES, { sings: false }), invent('Band', 120, 0, 'C major', SOLO))).toThrow('not enough singing in Quiet')
  expect(() => mix(invent('Singer', 120, 0, 'C major', VERSES), invent('Jingle', 120, 0, 'C major', [['intro', 4]]))).toThrow('too short')
})

test('beats heard by the network give one grid to a steady song, and real bars to a live drummer', () => {
  const song = (beats: number[], first: number) => ({ id: crypto.randomUUID(), name: 'Beats', stems: [], pulse: { beats, first }, analysis: { result: { bpm: 118, downbeat: 0, beats: [] } } }) as unknown as LibrarySong
  // Rounded to 10 ms as the network does it, with a wrong bar in the first quarter.
  const steady = song(Array.from({ length: 400 }, (_, i) => Math.round((0.3 + i * 60 / 124.3) * 100) / 100), 2), grid = songGrid(steady)!
  expect(grid.steady).toBe(true)
  expect(grid.bpm).toBeCloseTo(124.3, 2)
  expect(firstDownbeat(steady, 100) - (0.3 + 2 * 60 / 124.3)).toBeCloseTo(Math.round((firstDownbeat(steady, 100) - 0.3 - 2 * 60 / 124.3) / (240 / 124.3)) * 240 / 124.3, 1)
  // From 118 to 126 BPM during the song.
  const times = [0.4]
  while (times.length < 480) times.push(times.at(-1)! + 60 / (118 + 8 * times.length / 480))
  const live = song(times.map(time => Math.round(time * 100) / 100), 0)
  expect(songGrid(live)!.steady).toBe(false)
  for (const bar of [1, 40, 80, 118]) expect(Math.abs(firstDownbeat(live, times[bar * 4] - 0.3) - times[bar * 4])).toBeLessThan(0.015)
})
