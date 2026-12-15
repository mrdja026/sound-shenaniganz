import { effectiveBpm } from './analysis'
import type { Song } from './Mixer'

export type BeatGrid = { bpm: number, beat: number, bar: number, anchor: number }

function analysisAnchor(song: Song) {
  const result = song.analysis?.result
  if (!result) return null
  return result.downbeat ?? result.firstBeat ?? result.beats[0] ?? null
}

const round3 = (value: number) => Math.round(value * 1000) / 1000

export function referenceBeatGrid(song: Song): BeatGrid | null {
  const bpm = effectiveBpm(song.analysis)
  const anchor = analysisAnchor(song)
  if (bpm === null || bpm <= 0 || anchor === null) return null
  const beat = 60 / bpm
  return { bpm, beat, bar: beat * 4, anchor }
}

export function sourceBeatGrid(song: Song): BeatGrid | null {
  const anchor = analysisAnchor(song)
  if (anchor === null) return null
  const matched = song.tempoMatch?.status === 'applied'
  const ratio = matched ? song.tempoMatch!.ratio : 1
  const bpm = matched ? song.tempoMatch!.targetBpm : effectiveBpm(song.analysis)
  if (bpm === null || bpm <= 0) return null
  const beat = 60 / bpm
  return { bpm, beat, bar: beat * 4, anchor: anchor / ratio }
}

export function alignOffsetForTempo(source: Song, reference: Song, ratio: number) {
  const grid = referenceBeatGrid(reference)
  const anchor = analysisAnchor(source)
  if (!grid || anchor === null || ratio <= 0) return null
  const sourceDownbeat = anchor / ratio
  const steps = Math.max(0, Math.ceil((sourceDownbeat - grid.anchor) / grid.bar - 1e-9))
  const offset = grid.anchor + steps * grid.bar - sourceDownbeat
  return round3(Math.max(0, offset))
}

export function snapOffsetToGrid(offset: number, source: Song, reference: Song) {
  const grid = referenceBeatGrid(reference)
  if (!grid) return round3(Math.max(0, offset))
  const sourceAnchor = sourceBeatGrid(source)?.anchor ?? 0
  const desired = offset + sourceAnchor
  let steps = Math.round((desired - grid.anchor) / grid.beat)
  let snapped = grid.anchor + steps * grid.beat - sourceAnchor
  while (steps < 0 || snapped < -1e-9) {
    steps += 1
    snapped = grid.anchor + steps * grid.beat - sourceAnchor
  }
  return round3(Math.max(0, snapped))
}

export function nudgeOffset(offset: number, reference: Song, unit: 'beat' | 'bar', direction: number) {
  const grid = referenceBeatGrid(reference)
  if (!grid) return round3(Math.max(0, offset))
  const step = unit === 'bar' ? grid.bar : grid.beat
  return round3(Math.max(0, offset + direction * step))
}
