import { BAR, firstDownbeat, INSTRUMENTAL, newId, newTrack, shiftKey, songGrid, songKey, songParts, stemOf, STEMS, tempoRatio, VOCALS, type LibrarySong, type PartKind, type Project, type Section, type Track } from './model'

// Puts the singing of one song over the music of another. The result is an ordinary mix of two tracks, so it can be edited like any other.

// What the notes helper heard: one row per 50 ms with the loudness of bass, drums, everything else and vocals, then 12 notes of the voice, the bass and the chords.
export type Notes = { cents: number, voiceCents: number, rate: number, data: Float32Array }
const WIDTH = 40, VOICE = 4, BASS = 16, CHORDS = 28
export function readNotes(bytes: ArrayBuffer): Notes {
  const all = new Float32Array(bytes)
  if (all[0] !== 1 || (all.length - 4) % WIDTH) throw new Error('The notes of this song could not be read.')
  return { rate: all[1], cents: all[2], voiceCents: all[3], data: all.subarray(4) }
}

type Label = PartKind | '-'
type Phrase = { start: number, end: number, entry: number, sung: number }   // in bars; entry is where the voice really begins
type Heard = { bars: number[], count: number, label: Label[], starts: number[], voice: number[][], bass: number[][], chords: number[][], riff: number[][], sing: number[][],
  music: number[], drums: number[], singing: number[], row: { time: number, active: boolean, voice: number, music: number }[], phrases: Phrase[], certainty: number }
type Step = { bar: number, count: number, sung: number | null }
export type Version = { id: string, name: string, about: string, project: Project }
export type Mashup = { vocals: string, music: string, versions: Version[], bpm: number, shift: number, cents: number, fit: 'good' | 'fair' | 'poor', warnings: string[] }

const sum = (list: ArrayLike<number>) => { let total = 0; for (let i = 0; i < list.length; i++) total += list[i]; return total }
const mean = (list: number[]) => list.length ? sum(list) / list.length : 0
const at = (list: number[], part: number) => list.length ? [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(part * (list.length - 1)))] : 0
const power = (db: number) => 10 ** (db / 10)
const decibels = (value: number) => 10 * Math.log10(value + 1e-12)
const dot = (a: number[], b: number[]) => { let total = 0; for (let i = 0; i < a.length; i++) total += a[i] * b[i]; return total }
const share = (list: number[]) => { const total = sum(list) + 1e-9; return list.map(value => value / total) }
const turn = (list: number[], steps: number) => list.map((_, i) => list[((i - steps) % 12 + 12) % 12])
const correlation = (a: number[], b: number[]) => { const x = mean(a), y = mean(b), p = a.map(v => v - x), q = b.map(v => v - y); return dot(p, q) / (Math.sqrt(dot(p, p) * dot(q, q)) + 1e-9) }
const cosine = (a: number[], b: number[]) => dot(a, b) / (Math.sqrt(dot(a, a) * dot(b, b)) + 1e-9)

// The downbeats of a song in seconds. A song at 70 BPM in a 140 BPM mix counts every half bar as a bar, and the other way round.
function barTimes(song: LibrarySong, length: number, times: number) {
  const grid = songGrid(song)!, bar = 60 / grid.bpm * BAR, result = [firstDownbeat(song, 0)]
  while (result.at(-1)! + bar * 0.5 < length) {
    const next = result.at(-1)! + bar, found = firstDownbeat(song, next - bar * 0.15)
    result.push(Math.abs(found - next) < bar * 0.15 ? found : next)
  }
  if (times > 1) return result.flatMap((time, i) => i + 1 < result.length ? [time, (time + result[i + 1]) / 2] : [time])
  if (times < 1) {
    const borders = songParts(song).slice(1).map(part => part.start), hits = (from: number) => result.filter((time, i) => i % 2 === from && borders.some(border => Math.abs(border - time) < bar / 4)).length
    const from = hits(1) > hits(0) ? 1 : 0
    return result.filter((_, i) => i % 2 === from)
  }
  return result
}

function listen(song: LibrarySong, notes: Notes, length: number, times: number): Heard {
  const bars = barTimes(song, length, times), count = bars.length - 1, beats = count * BAR, rows = notes.data.length / WIDTH
  const beatTime = (beat: number) => { const bar = Math.min(count - 1, Math.floor(beat / BAR)); return bars[bar] + (bars[bar + 1] - bars[bar]) * (beat - bar * BAR) / BAR }
  const grid = (): number[][] => Array.from({ length: beats }, () => Array(12).fill(0))
  const voice = grid(), bass = grid(), chords = grid(), hits = Array(beats).fill(0), loud = Array.from({ length: beats }, () => [0, 0, 0, 0])
  const row: Heard['row'] = []
  for (let r = 0, beat = 0; r < rows; r++) {
    const time = (r + 0.5) / notes.rate, from = r * WIDTH, level = notes.data.subarray(from, from + 4)
    row.push({ time, active: false, voice: level[3], music: decibels(power(level[0]) + power(level[1]) + power(level[2])) })
    while (beat < beats && beatTime(beat + 1) <= time) beat++
    if (beat >= beats || time < bars[0]) continue
    hits[beat]++
    for (let i = 0; i < 4; i++) loud[beat][i] += power(level[i])
    for (let i = 0; i < 12; i++) { voice[beat][i] += notes.data[from + VOICE + i]; bass[beat][i] += notes.data[from + BASS + i]; chords[beat][i] += notes.data[from + CHORDS + i] }
  }
  hits.forEach((n, beat) => { if (n) for (let i = 0; i < 12; i++) { bass[beat][i] /= n; chords[beat][i] /= n; if (i < 4) loud[beat][i] /= n } })
  const riff = bass.map((item, i) => { const low = share(item), high = share(chords[i]); return low.map((value, k) => value + 0.7 * high[k]) })
  const level = (list: number[][]) => { const top = at(list.map(sum), 0.9) + 1e-12; return list.map(item => item.map(value => Math.min(2, value / top))) }
  const smooth = (list: number[][]) => list.map((item, i) => item.map((value, k) => (value + list[Math.max(0, i - 1)][k] + list[Math.min(list.length - 1, i + 1)][k]) / 3))
  const perBar = (pick: (item: number[]) => number) => Array.from({ length: count }, (_, bar) => decibels(mean(loud.slice(bar * BAR, bar * BAR + BAR).map(pick))))
  const label: Label[] = Array(count + 8).fill('-'), starts: number[] = []
  const position = (time: number) => {
    let i = bars.findIndex(value => value > time) - 1
    if (i < 0) i = time < bars[0] ? 0 : count - 1
    return i + (time - bars[i]) / (bars[i + 1] - bars[i])
  }
  for (const part of songParts(song)) {
    const from = Math.max(0, Math.round(position(part.start))), to = Math.min(count, Math.round(position(part.end)))
    if (to <= from) continue
    starts.push(from)
    label.fill(part.kind, from, to)
  }
  const singing = perBar(item => item[3]), voiceTop = at(voice.map(sum), 0.9) + 1e-9, amplitude = loud.map(item => Math.sqrt(item[3])), ampTop = at(amplitude, 0.95) + 1e-9
  const heard: Heard = { bars, count, label, starts, voice, bass: smooth(level(bass)), chords: smooth(level(chords)), riff, music: perBar(item => item[0] + item[1] + item[2]), drums: perBar(item => item[1]), singing, row, phrases: [],
    sing: voice.map((item, i) => [...item.map(value => Math.min(1.5, value / voiceTop)), Math.min(1.5, amplitude[i] / ampTop)]),
    certainty: song.analysis?.manualKey ? 1 : song.analysis?.result?.keyConfidence ?? 0 }
  markSinging(heard)
  heard.phrases = phrases(heard, position)
  return heard
}

// Where somebody really sings. Short holes are filled, and short bursts are noise from the separation.
function markSinging({ row }: Heard) {
  const top = at(row.map(item => item.voice), 0.97), music = at(row.map(item => item.music), 0.9)
  if (top < -50 || top < music - 26) return
  let on = row.map(item => item.voice > top - 24)
  const spread = (list: boolean[], side: number, value: boolean) => list.map((_, i) => { for (let k = -side; k <= side; k++) if (list[i + k] === value) return value; return !value })
  on = spread(spread(on, 3, true), 3, false)
  on = spread(spread(on, 1, false), 1, true)
  row.forEach((item, i) => { item.active = on[i] })
}
const sungShare = (heard: Heard, from: number, to: number) => {
  const a = heard.bars[Math.max(0, from)], b = heard.bars[Math.min(heard.count, to)], inside = heard.row.filter(item => item.time >= a && item.time < b)
  return inside.length ? inside.filter(item => item.active).length / inside.length : 0
}
// Singing without a long pause. It starts on a downbeat, and its length is a multiple of four bars, as the music under it.
function phrases(heard: Heard, position: (time: number) => number): Phrase[] {
  const spans: { from: number, to: number, sung: number }[] = []
  let open: number | null = null
  heard.row.forEach((item, i) => {
    const here = position(item.time)
    if (item.active && open === null) open = here
    if (open !== null && (!item.active || i === heard.row.length - 1)) {
      const last = spans.at(-1)
      if (last && open - last.to < 1.25) { last.sung += here - open; last.to = here } else spans.push({ from: open, to: here, sung: here - open })
      open = null
    }
  })
  const result: Phrase[] = []
  for (const { from, to, sung } of spans) {
    if (to - from < 2 || sung < 1.2 || from < -1) continue
    // A voice that comes in just after a part has started belongs to that part. Otherwise the first words lead to the next downbeat.
    const part = heard.starts.find(start => from > start - 1.1 && from < start + 0.8), start = Math.max(0, part ?? Math.ceil(from - 0.2))
    const length = Math.max(4, Math.ceil((to - start - 0.3) / 4) * 4)
    result.push({ start, end: Math.min(start + length, heard.count - 1), entry: from, sung })
  }
  for (const phrase of result) while (phrase.end - phrase.start > 4 && sungShare(heard, phrase.end - 4, phrase.end) < 0.45) phrase.end -= 4
  result.forEach((phrase, i) => { if (result[i + 1]) phrase.end = Math.min(phrase.end, result[i + 1].start) })
  return result.filter(phrase => phrase.end - phrase.start >= 2)
}
// The strong phrases in the order of the song, up to a number of bars.
function strongPhrases(heard: Heard, limit: number) {
  const top = at(heard.singing, 0.95), result: Phrase[] = []
  let total = 0
  for (const phrase of heard.phrases) {
    const length = phrase.end - phrase.start
    if (length < 4 || Math.max(...heard.singing.slice(phrase.start, phrase.end)) < top - 9 || (phrase.sung < length * 0.35 && length < 8)) continue
    result.push(phrase)
    total += length
    if (total >= limit) break
  }
  return result
}

/* ---------- pitch ---------- */
// How well a sung note sits over a note of the chords or of the bass, from the same note up to eleven semitones above.
const OVER_CHORD = [1, -1, 0, 0.3, 0.3, 0.3, -0.6, 0.6, 0.1, 0.2, 0.1, -0.8], OVER_BASS = [0.8, -1, 0.2, 0.7, 0.5, 0.4, -0.4, 0.9, 0.1, 0.2, 0.5, -0.4]
const rate = (sung: number[], played: number[], table: number[]) => { let total = 0; for (let v = 0; v < 12; v++) if (sung[v]) for (let m = 0; m < 12; m++) total += sung[v] * played[m] * table[(v - m + 12) % 12]; return total }
function melodyFit(voice: number[][], bass: number[][], chords: number[][], shift: number) {
  let total = 0, weight = 0
  voice.forEach((item, i) => {
    const size = sum(item)
    if (!size || !bass[i]) return
    const sung = share(turn(item, shift))
    total += size * (rate(sung, share(chords[i]), OVER_CHORD) + rate(sung, share(bass[i]), OVER_BASS))
    weight += size
  })
  return weight ? total / weight : 0
}
const average = (list: number[][]) => { const used = list.filter(item => sum(item) > 0.2).map(share); return Array.from({ length: 12 }, (_, i) => mean(used.map(item => item[i]))) }
// The keys say which shift is right when they are known well. The melody decides between close calls and when a key is doubtful.
function keyMatch(from: string | null, to: string | null) {
  if (!from || !to) return 0
  const distance = ((parseInt(from) - parseInt(to)) % 12 + 12) % 12, same = from.slice(-1) === to.slice(-1)
  if (distance === 0) return same ? 1 : 0.85
  if (!same) return distance === (from.endsWith('d') ? 9 : 3) ? 0.6 : 0   // A major and A minor
  return distance === 1 || distance === 11 ? 0.25 : 0
}
export function chooseShift(a: Heard, b: Heard, from: string | null, to: string | null) {
  const voice = [Array.from({ length: 12 }, (_, i) => sum(a.voice.map(item => item[i])))], mine = [average(a.bass), average(a.chords)], theirs = [average(b.bass), average(b.chords)]
  const certainty = a.certainty * b.certainty
  return Array.from({ length: 12 }, (_, i) => i - 6).map(shift => {
    const melody = melodyFit(voice, [theirs[0]], [theirs[1]], shift), music = (correlation(turn(mine[0], shift), theirs[0]) + correlation(turn(mine[1], shift), theirs[1])) / 2
    const key = from ? keyMatch(shiftKey(from, shift), to) : 0
    return { shift, fit: melody + 0.5 * music, score: melody + 0.5 * music + 0.35 * key * certainty - 0.02 * Math.abs(shift) }
  }).sort((x, y) => y.score - x.score)[0]
}

/* ---------- arrangement ---------- */
const PAIRS: [Label, Label, number][] = [['verse', 'verse', 0.45], ['chorus', 'chorus', 0.6], ['chorus', 'drop', 0.55], ['bridge', 'bridge', 0.4], ['bridge', 'break', 0.35], ['bridge', 'inst', 0.3], ['bridge', 'solo', 0.2], ['bridge', 'verse', 0.1],
  ['verse', 'inst', 0.35], ['verse', 'break', 0.1], ['verse', 'chorus', -0.15], ['chorus', 'verse', -0.15], ['verse', 'drop', -0.2], ['verse', 'solo', -0.35], ['chorus', 'solo', -0.35], ['chorus', 'inst', 0.35]]
const ALONE: Partial<Record<Label, number>> = { solo: 0.4, inst: 0.4, drop: 0.5, break: 0.1 }
const together = (sung: Label, played: Label) => PAIRS.find(([a, b]) => a === sung && b === played)?.[2] ?? 0

// Places where the sound changes. The named parts are always there, and changes inside a part are added to them.
function musicBlocks(heard: Heard) {
  const look = heard.music.map((_, bar) => { const beats = [0, 1, 2, 3].map(i => bar * BAR + i), notes = (list: number[][]) => share(Array.from({ length: 12 }, (_, k) => sum(beats.map(i => list[i][k])))).map(value => value * 2)
    return [Math.max(-4, heard.music[bar] / 12), heard.drums[bar] / 12, heard.singing[bar] / 12, ...notes(heard.bass), ...notes(heard.chords)] })
  const block = (from: number, to: number) => look[0].map((_, k) => mean(look.slice(Math.max(0, from), Math.min(look.length, to)).map(item => item[k]))), far = (a: number[], b: number[]) => Math.sqrt(sum(a.map((value, i) => (value - b[i]) ** 2)))
  const change = look.map((_, bar) => bar ? far(block(bar - 4, bar), block(bar, bar + 4)) + 0.5 * far(look[bar - 1], look[bar]) : 0), usual = at(change, 0.5) + 1e-9
  const cost: Record<number, number> = { 8: 0, 4: 0.9, 16: 0.6, 12: 0.8, 2: 2.2, 6: 1.8, 1: 3, 3: 3, 5: 3, 7: 3 }, best = [{ score: 0, from: 0 }]
  for (let bar = 1; bar <= heard.count; bar++) best.push(Object.entries(cost).filter(([length]) => bar >= Number(length)).map(([length, price]) => ({ score: best[bar - Number(length)].score + (change[bar] ?? 0) / usual - 1 - price * 0.9, from: bar - Number(length) })).reduce((x, y) => y.score > x.score ? y : x))
  let cuts: number[] = [heard.count]
  while (cuts[0] > 0) cuts.unshift(best[cuts[0]].from)
  for (const start of heard.starts) cuts = [...cuts.filter(cut => cut === start || Math.abs(cut - start) > 2), start]
  cuts = [...new Set([0, ...cuts, heard.count])].sort((x, y) => x - y)
  return cuts.slice(0, -1).map((from, i) => ({ from, to: cuts[i + 1] }))
}

const place = (list: number[], from: number) => (mean(list.slice(from, from + 4)) - at(list, 0.5)) / 6
const tune = (heard: Heard, list: number[][], bar: number, count = 4) => list.slice(bar * BAR, (bar + count) * BAR)
// One line can differ when the lines around it are the same.
function alike(heard: Heard, a: number, b: number) {
  const same = (x: number, y: number) => {
    const p = x < 0 ? [] : tune(heard, heard.sing, x), q = y < 0 ? [] : tune(heard, heard.sing, y)
    if (p.length < 16 || q.length < 16) return 0
    const centre = (list: number[][]) => { const middle = list[0].map((_, k) => mean(list.map(item => item[k]))); return list.flatMap(item => item.map((value, k) => value - middle[k])) }
    return cosine(centre(p), centre(q))
  }
  const own = same(a, b)
  return Math.max(own, (own + same(a + 4, b + 4)) / 2, (own + same(a - 4, b - 4)) / 2)
}

// Chooses music for every four bars of singing. Music is cut only where that is not heard, similar singing gets similar music, and nothing is repeated without need.
function arrange(a: Heard, b: Heard, shift: number, sung: Phrase[], intro: number): Step[] {
  const blocks = musicBlocks(b), firsts = new Set(blocks.map(item => item.from)), lasts = new Set(blocks.map(item => item.to)), full = at(b.music, 0.9), beat = at(b.drums, 0.8)
  const good = (bar: number) => bar >= 0 && bar + 4 <= b.count && Math.min(...b.music.slice(bar, bar + 4)) > full - 8 && Math.min(...b.drums.slice(bar, bar + 4)) > beat - 10
  let spots = blocks.flatMap(({ from, to }) => Array.from({ length: Math.floor((to - from) / 4) }, (_, i) => from + i * 4)).filter(good)
  if (spots.length < 4) spots = Array.from({ length: Math.floor(b.count / 4) }, (_, i) => i * 4)
  if (!spots.length) throw new Error('The music is too short for a mashup.')
  const units: { from: number | null, first: boolean, odd: boolean }[] = []
  sung.forEach((phrase, i) => {
    if (i && (phrase.start - sung[i - 1].end >= 2 || phrase.start < sung[i - 1].start)) units.push({ from: null, first: true, odd: false })
    for (let bar = phrase.start; bar < phrase.end; bar += 4) units.push({ from: bar, first: bar === phrase.start, odd: (bar - phrase.start) % 8 === 4 })
  })
  const opening = blocks.find(({ from, to }) => to - from >= 4 && mean(b.music.slice(from, to)) > full - 12) ?? blocks[0], length = Math.min(intro, opening.to - opening.from), lead = opening.from <= 2 ? opening.from : 0, after = opening.from + length
  let wish = units.map(() => spots.map(() => 0)), path: number[] = []
  const base = units.map(({ from, odd }) => spots.map(spot => from === null ? (ALONE[b.label[spot]] ?? 0) + 0.2 * place(b.music, spot)
    : together(a.label[from], b.label[spot]) + 0.8 * melodyFit(tune(a, a.voice, from), tune(b, b.bass, spot), tune(b, b.chords, spot), shift) - 0.15 * Math.abs(place(a.music, from) - place(b.music, spot)) + (firsts.has(spot) ? odd ? -0.25 : 0.25 : 0)))
  for (let round = 0; round < 5; round++) {
    const score: number[][] = [], back: number[][] = []
    units.forEach((unit, i) => {
      score.push([]); back.push([])
      spots.forEach((spot, j) => {
        const own = base[i][j] + wish[i][j], start = firsts.has(spot)
        if (!i) { score[0].push(own + (start ? 0.9 : 0) + (spot === after ? 0.4 : spot < after ? -0.5 : -0.006 * (spot - after))); back[0].push(0); return }
        const fresh = unit.first || units[i - 1].from === null
        let top = -Infinity, from = 0
        spots.forEach((old, k) => {
          const on = old + 4 === spot, jump = spot < old + 4 ? (fresh && start ? 0.02 * (old + 4 - spot) : 0.45) : 0.012 * (spot - old - 4), again = old === spot ? 0.35 : 0
          const value = score[i - 1][k] - jump - again + (fresh && start ? on ? 0.9 : 0.7 : on ? 0 : start && lasts.has(old + 4) ? -0.5 : start ? -0.8 : -1.6)
          if (value > top) { top = value; from = k }
        })
        score[i].push(top + own); back[i].push(from)
      })
    })
    let j = score.at(-1)!.indexOf(Math.max(...score.at(-1)!))
    const order = [j]
    for (let i = units.length - 1; i > 0; i--) order.unshift(j = back[i][j])
    path = order.map(index => spots[index])
    // Settled phrase by phrase: the first one keeps its music, and the later ones follow it.
    let group = 0
    wish = units.map((unit, i) => {
      if (i && unit.first) group++
      if (group <= 2 * round) return spots.map(spot => spot === path[i] ? 3 : 0)
      const used = spots.map(spot => path.slice(0, i).some(old => Math.abs(old - spot) < 4) ? -0.45 : 0)
      if (unit.from === null) return used
      let best = 0, twin = -1
      units.slice(0, i).forEach((other, k) => { if (other.from === null || other.from > unit.from! - 8) return; const value = alike(a, unit.from!, other.from); if (value > best) { best = value; twin = k } })
      if (best <= 0.45) return used
      const music = tune(b, b.riff, path[twin]).flat()
      return spots.map((spot, k) => used[k] + 1.2 * best * Math.min(0.9, cosine(music, tune(b, b.riff, spot).flat())))
    })
  }
  const plan: Step[] = [{ bar: opening.from - lead, count: length + lead, sung: null }, ...units.map((unit, i) => ({ bar: path[i], count: 4, sung: unit.from }))]
  // The music goes on for a while after the last line.
  let last = path.at(-1)! + 4
  if (b.count - last < 4) last = [...spots].reverse().find(spot => firsts.has(spot)) ?? spots.at(-1)!
  return [...plan, { bar: last, count: Math.min(8, b.count - last), sung: null }]
}

// Leaves the music as it was recorded and looks for the best place for every phrase.
function overWholeSong(a: Heard, b: Heard, shift: number, sung: Phrase[]): Step[] {
  const quiet = at(b.music, 0.9) - 14
  type Way = { score: number, end: number, steps: { bar: number, phrase: Phrase }[] }
  let ways: Way[] = [{ score: 0, end: 4, steps: [] }]
  for (const [i, phrase] of sung.entries()) {
    const count = phrase.end - phrase.start, pause = i ? Math.min(8, Math.max(phrase.start - sung[i - 1].end >= 2 ? 2 : 0, phrase.start - sung[i - 1].end)) : 0, next: Way[] = [...ways]
    for (let bar = 4; bar + count <= b.count - 1; bar++) {
      const before = [...b.starts].reverse().find(start => start <= bar) ?? 0, onFour = (bar - before) % 4 === 0
      if (!onFour || b.music[bar] < quiet) continue
      let value = b.starts.includes(bar) ? 0.6 : 0
      for (let k = 0; k < count; k += 4) value += 0.9 + together(a.label[phrase.start + k], b.label[bar + k]) + 0.8 * melodyFit(tune(a, a.voice, phrase.start + k), tune(b, b.bass, bar + k), tune(b, b.chords, bar + k), shift) - 0.15 * Math.abs(place(a.music, phrase.start + k) - place(b.music, bar + k)) - (mean(b.music.slice(bar + k, bar + k + 4)) < quiet ? 1 : 0)
      let best: Way | null = null
      for (const way of ways) {
        const gap = bar - way.end - (way.steps.length ? Math.min(2, pause) : 0)
        if (gap < 0) continue
        const score = way.score + value - 0.03 * Math.max(0, gap - Math.max(0, pause - 2))
        if (!best || score > best.score) best = { score, end: bar + count, steps: [...way.steps, { bar, phrase }] }
      }
      if (best) next.push(best)
    }
    // Only the best way for every end is worth keeping.
    const kept = new Map<number, Way>()
    for (const way of next) if ((kept.get(way.end)?.score ?? -Infinity) < way.score) kept.set(way.end, way)
    ways = [...kept.values()]
  }
  const { steps } = ways.reduce((x, y) => y.score > x.score ? y : x)
  if (!steps.length) throw new Error('The music is too short for this singing.')
  const plan: Step[] = []
  let bar = 0
  for (const step of steps) {
    if (step.bar > bar) plan.push({ bar, count: step.bar - bar, sung: null })
    plan.push({ bar: step.bar, count: step.phrase.end - step.phrase.start, sung: step.phrase.start })
    bar = step.bar + step.phrase.end - step.phrase.start
  }
  const rest = b.count - bar
  return rest > 0 ? [...plan, { bar, count: rest <= 16 ? rest : 8, sung: null }] : plan
}

// The chorus comes first, then a verse, then the chorus again.
function shortPhrases(heard: Heard, strong: Phrase[]): Phrase[] {
  const chunks: (Phrase & { label: Label })[] = []
  for (const phrase of strong) for (let bar = phrase.start; bar < phrase.end; bar += 4) {
    const label = heard.label[bar], last = chunks.at(-1)
    if (last && last.label === label && last.end === bar && bar !== phrase.start && last.end - last.start < 12) last.end = Math.min(phrase.end, bar + 4)
    else chunks.push({ start: bar, end: Math.min(phrase.end, bar + 4), entry: bar === phrase.start ? phrase.entry : bar, sung: 4, label })
  }
  const level = (item: Phrase) => Math.max(...heard.singing.slice(item.start, item.end)), long = chunks.filter(item => item.end - item.start >= 4)
  const hooks = long.filter(item => item.label === 'chorus' && item.end - item.start >= Math.min(8, Math.max(...long.map(other => other.end - other.start)))), hook = hooks[0] ?? [...long].sort((x, y) => level(y) - level(x))[0]
  if (!hook) return strong
  const verse = long.find(item => item.label === 'verse' && item !== hook) ?? long.find(item => item !== hook)
  return [hook, ...verse ? [verse] : [], hooks[1] ?? hook]
}

/* ---------- from a plan to a mix ---------- */
const BEFORE = 0.012   // cuts in the music fall just before the downbeat, so the hit itself is whole
function build(name: string, plan: Step[], a: Heard, b: Heard, vocals: LibrarySong, music: LibrarySong, bpm: number, pitch: { voice: number, music: number }, gain: { voice: number, music: number }, length: number): Project {
  const key = songKey(music), project: Project = { id: newId(), name, bpm, key: key && shiftKey(key, pitch.music), tracks: [] }
  const track = (song: LibrarySong, color: number, semitones: number, volume: number): Track => Object.assign(newTrack(song, color), { auto: false, semitones, volume })
  const under = track(music, 0, pitch.music, gain.music), over = track(vocals, 1, pitch.voice, gain.voice), bar = 240 / bpm, beat = 60 / bpm
  project.tracks = [under, over]
  const steps: (Step & { at: number })[] = []
  let total = 0
  for (const step of plan) { steps.push({ ...step, at: total }); total += step.count }
  const add = (to: Track, on: Section['on'], start: number, from: number, until: number) => { const section: Section = { id: newId(), start: start / beat, a: from, b: until, on: { ...on } }; to.sections.push(section); return section }
  // A live band drifts from a steady tempo, so long pieces are put back on the bar where that is needed.
  const pieces = (list: { at: number, bar: number, count: number }[], heard: Heard, speed: number, allowed: number) => list.flatMap(item => {
    const result = [{ ...item }]
    for (let k = 4; k < item.count; k += 4) {
      const last = result.at(-1)!, expected = heard.bars[last.bar] + (item.at + k - last.at) * bar * speed
      if (Math.abs(heard.bars[item.bar + k] - expected) > allowed) { last.count = item.at + k - last.at; result.push({ at: item.at + k, bar: item.bar + k, count: item.count - k }) }
    }
    return result
  })
  const join = <T extends { at: number, count: number }>(list: T[], follows: (last: T, next: T) => boolean) => list.reduce<T[]>((all, item) => { const last = all.at(-1); if (last && follows(last, item)) last.count += item.count; else all.push({ ...item }); return all }, [])

  const musicSpeed = tempoRatio(under.tempo!, bpm), played = pieces(join(steps, (last, next) => last.bar + last.count === next.bar), b, musicSpeed, 0.025)
  played.forEach((piece, i) => {
    const early = i ? BEFORE : 0, end = piece.at + piece.count === total ? null : BEFORE
    const from = b.bars[piece.bar] - early * musicSpeed, until = from + (piece.count * bar + early - (end ?? 0)) * musicSpeed
    const section = add(under, INSTRUMENTAL, piece.at * bar - early, from, Math.min(until, length))
    if (end === null) {
      if (piece.bar + piece.count >= b.count - 1) section.b = length   // the real end of the song
      else section.out = Math.min(4, piece.count / 2) * BAR
    }
  })
  const voiceSpeed = tempoRatio(over.tempo!, bpm), voiced = steps.filter((step): step is Step & { at: number, sung: number } => step.sung !== null)
  const lines = join(voiced.map(step => ({ at: step.at, bar: step.sung, count: step.count })), (last, next) => last.bar + last.count === next.bar && last.at + last.count === next.at)
  for (const line of lines) {
    // The first words often come before the downbeat.
    let pickup = 0.06
    const phrase = a.phrases.find(item => item.start === line.bar), zero = a.bars[line.bar], size = bar * voiceSpeed
    if (phrase) pickup += Math.max(0, Math.min(1, phrase.start - phrase.entry))
    else {
      const rows = a.row.filter(item => item.time > zero - size && item.time < zero), quiet = rows.map(item => item.active).lastIndexOf(false)
      if (quiet >= 0 && quiet < rows.length - 1) pickup += (zero - rows[quiet + 1].time) / size
    }
    const parts = pieces([line], a, voiceSpeed, 0.04)
    parts.forEach((piece, i) => {
      const early = i ? 0.02 : Math.min(pickup, piece.at), tail = i === parts.length - 1 ? 0.35 : -0.02, from = a.bars[piece.bar] - early * size
      add(over, VOCALS, (piece.at - early) * bar + Math.max(0, -from) / voiceSpeed, Math.max(0, from), a.bars[piece.bar] + (piece.count + tail) * size)
    })
  }
  over.sections.sort((x, y) => x.start - y.start)
  over.sections.forEach((section, i) => { const next = over.sections[i + 1]; if (next) section.b = Math.min(section.b, section.a + (next.start - section.start) * beat * voiceSpeed) })
  over.sections = over.sections.filter(section => section.b - section.a > 0.1)
  return project
}

const loudness = (levels: number[]) => { const all = levels.map(power), some = mean(all); return decibels(mean(all.filter(value => value > some * 0.1))) }
export const canSing = (song: LibrarySong | undefined) => !!stemOf(song, 'vocals')
export const canPlay = (song: LibrarySong | undefined) => STEMS.some(stem => stem !== 'vocals' && stemOf(song, stem))

export function makeMashup(vocals: LibrarySong, music: LibrarySong, notes: { vocals: Notes, music: Notes }, seconds: { vocals: number, music: number }): Mashup {
  const own = songGrid(vocals), theirs = songGrid(music)
  if (!own || !theirs) throw new Error(`The tempo of ${(own ? music : vocals).name} is unknown. Set it with ••• on the song first.`)
  const ratio = tempoRatio(own.bpm, theirs.bpm), exact = theirs.bpm / Math.sqrt(ratio), bpm = Math.abs(ratio - 1) < 0.002 ? Math.round(theirs.bpm * 100) / 100 : Math.round(exact * 2) / 2
  const times = (from: number) => bpm / tempoRatio(from, bpm) / from
  const a = listen(vocals, notes.vocals, seconds.vocals, Math.round(times(own.bpm) * 4) / 4), b = listen(music, notes.music, seconds.music, Math.round(times(theirs.bpm) * 4) / 4)
  if (a.count < 8 || b.count < 12) throw new Error('One of these songs is too short for a mashup.')
  const strong = strongPhrases(a, 52)
  if (!strong.length) throw new Error(`There is not enough singing in ${vocals.name}. Choose another song for the vocals.`)

  const found = chooseShift(a, b, songKey(vocals), songKey(music)), half = Math.abs(found.shift) > 2 ? Math.trunc(found.shift / 2) : 0
  const wrap = (value: number) => ((value + 50) % 100 + 100) % 100 - 50, voiceOff = wrap(notes.vocals.voiceCents - notes.vocals.cents)
  const tuned = wrap(notes.vocals.cents + (Math.abs(voiceOff) < 20 ? voiceOff / 2 : 0) - notes.music.cents), cents = Math.abs(tuned) < 4 ? 0 : Math.round(tuned)
  const pitch = { voice: Math.round((found.shift - half) * 100 - cents) / 100, music: -half || 0 }

  const loud = (plan: Step[]) => {
    const inside = (heard: Heard, from: number, to: number) => heard.row.filter(item => item.time >= heard.bars[from] && item.time < heard.bars[Math.min(heard.count, to)])
    const sung = plan.filter(step => step.sung !== null), voice = loudness(sung.flatMap(step => inside(a, step.sung!, step.sung! + step.count).filter(item => item.active).map(item => item.voice)))
    const played = loudness(sung.flatMap(step => inside(b, step.bar, step.bar + step.count).map(item => item.music))), both = b.row.filter(item => item.active)
    // The voice gets the place that the singer of the other song had.
    const wanted = both.length > 200 ? Math.max(-3, Math.min(0.5, loudness(both.map(item => item.voice)) - loudness(both.map(item => item.music)))) : -1
    const gain = 10 ** ((played + wanted - voice) / 20), down = Math.min(1, 1.4 / gain)
    return { voice: Math.round(gain * down * 1000) / 1000, music: Math.round(down * 1000) / 1000 }
  }
  const title = `${vocals.name} × ${music.name}`.slice(0, 200)
  const version = (name: string, about: string, plan: Step[]): Version => ({ id: newId(), name, about, project: build(title, plan, a, b, vocals, music, bpm, pitch, loud(plan), seconds.music) })
  const short = shortPhrases(a, strong), tries: [string, string, () => Step[]][] = [
    ['Full song', 'Verses over verses, choruses over choruses', () => arrange(a, b, found.shift, strong, 8)],
    ['Original music', 'The music stays as recorded, only the singing is placed over it', () => overWholeSong(a, b, found.shift, a.phrases.filter(phrase => phrase.end - phrase.start >= 4))],
    ['Short', 'Starts with the chorus, then a verse and the chorus again', () => arrange(a, b, found.shift, short, 4)],
  ]
  const versions = tries.flatMap(([name, about, plan]) => { try { return [version(name, about, plan())] } catch { return [] } })
  if (!versions.length) throw new Error('These two songs are too different in length for a mashup.')
  const change = Math.max(Math.abs(bpm / own.bpm / times(own.bpm) - 1), Math.abs(bpm / theirs.bpm / times(theirs.bpm) - 1)), warnings: string[] = []
  if (change > 0.08) warnings.push(`The tempos are far apart, so both songs change by about ${Math.round(change * 100)} %.`)
  if (Math.abs(found.shift) > 4) warnings.push('The keys are far apart, so the voice can sound unnatural.')
  if (found.fit < 0.4) warnings.push('The melody does not fit this music very well.')
  return { vocals: vocals.id, music: music.id, versions, bpm, shift: found.shift, cents, fit: found.fit < 0.4 || change > 0.12 ? 'poor' : found.fit < 0.6 || change > 0.08 ? 'fair' : 'good', warnings }
}
