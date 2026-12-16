import type { Stem } from './Mixer'
import type { ClipRange } from './transport'
import { effectiveBpm } from './analysis'
import type { Song } from './Mixer'

export function tempoRatio(stem: Stem): number {
  return stem.song.tempoMatch?.status === 'applied' ? stem.song.tempoMatch.ratio : 1
}

export function sourceClips(stem: Stem): ClipRange[] {
  if (stem.unavailable && !stem.clips) return stem.sourceDuration ? [{ start: stem.song.offset, sourceStart: 0, sourceEnd: stem.sourceDuration }] : []
  return stem.clips ?? [{ start: stem.song.offset, sourceStart: 0, sourceEnd: stem.originalBuffer.duration }]
}

export function effectiveClip(clip: ClipRange, ratio: number, sampleRate?: number): ClipRange {
  const map = (time: number) => sampleRate ? Math.round(time * sampleRate / ratio) / sampleRate : time / ratio
  return { ...clip, sourceStart: map(clip.sourceStart), sourceEnd: map(clip.sourceEnd) }
}

export function clipsOverlap(stem: Stem, ratio: number): boolean {
  const clips = sourceClips(stem).map(clip => effectiveClip(clip, ratio, stem.originalBuffer.sampleRate)).sort((a, b) => a.start - b.start)
  return clips.some((clip, index) => index > 0 && clips[index - 1].start + clips[index - 1].sourceEnd - clips[index - 1].sourceStart > clip.start + 1e-8)
}

export function proposedBeatOffset(source: Song, reference: Song, stems: Stem[]): number | null {
  function anchor(song: Song) {
    const result = song.analysis?.result
    return result ? result.downbeat ?? result.firstBeat ?? result.beats[0] ?? null : null
  }
  function earliest(song: Song) {
    return stems.filter(stem => stem.song.id === song.id).flatMap(stem => sourceClips(stem).map(clip => ({ clip, ratio: tempoRatio(stem) })))
      .sort((a, b) => a.clip.start - b.clip.start)[0]
  }
  const bpm = effectiveBpm(reference.analysis), referenceAnchor = anchor(reference), sourceAnchor = anchor(source)
  const ref = earliest(reference), selected = earliest(source)
  if (bpm === null || bpm <= 0 || referenceAnchor === null || sourceAnchor === null || !ref || !selected) return null
  const targetAnchor = ref.clip.start + (referenceAnchor - ref.clip.sourceStart) / ref.ratio
  const relativeAnchor = selected.clip.start - source.offset + (sourceAnchor - selected.clip.sourceStart) / selected.ratio
  const bar = 240 / bpm
  const firstStart = Math.min(...stems.filter(stem => stem.song.id === source.id).flatMap(stem => sourceClips(stem).map(clip => clip.start)))
  const minimumOffset = Math.max(0, source.offset - firstStart)
  const steps = Math.max(0, Math.ceil((minimumOffset + relativeAnchor - targetAnchor) / bar - 1e-9))
  return Math.round(Math.max(0, targetAnchor + steps * bar - relativeAnchor) * 1000) / 1000
}
