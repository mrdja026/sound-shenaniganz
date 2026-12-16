import type { Song, Stem } from './Mixer'

export const ANALYSIS_SAMPLE_RATE = 22050

export type BpmAlternative = { bpm: number, label: string, confidence: number }
export type KeyInfo = { tonic: string, mode: string, label: string, camelot: string, confidence: number }
export type DetectedAnalysis = {
  bpm: number | null
  bpmConfidence: number
  bpmAlternatives: BpmAlternative[]
  key: KeyInfo | null
  keyConfidence: number
  keyAlternatives: KeyInfo[]
  firstBeat: number | null
  downbeat: number | null
  beats: number[]
  beatConfidence: number
  tempoFallback: boolean
  keyVersion?: number
}
// Goes up when the key is measured in a better way, so older results are measured again once.
export const KEY_VERSION = 2
export type SongAnalysis = {
  status: 'analyzing' | 'ready' | 'failed'
  fingerprint: string
  result?: DetectedAnalysis
  manualBpm?: number
  manualKey?: KeyInfo
  error?: string
}

type TempoResponse = {
  bpm: number | null
  confidence: number
  alternatives: BpmAlternative[]
  firstBeat: number | null
  downbeat: number | null
  beats: number[]
  beatConfidence: number
  fallback: boolean
}
type KeyResponse = { key: KeyInfo | null, confidence: number, alternatives: KeyInfo[] }

const TONICS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const MAJOR_CAMELOT: Record<number, number> = {
  0: 8, 7: 9, 2: 10, 9: 11, 4: 12, 11: 1, 6: 2, 1: 3, 8: 4, 3: 5, 10: 6, 5: 7,
}

function camelot(tonic: string, mode: string) {
  const index = TONICS.indexOf(tonic)
  const major = mode === 'major' ? index : (index + 3) % 12
  return String(MAJOR_CAMELOT[major]) + (mode === 'major' ? 'B' : 'A')
}

export const KEY_OPTIONS: KeyInfo[] = TONICS.flatMap((tonic, index) =>
  (['major', 'minor'] as const).map(mode => ({
    tonic, mode, label: tonic + ' ' + mode, camelot: camelot(tonic, mode), confidence: 1,
  })),
)
const KEYS_BY_LABEL = new Map(KEY_OPTIONS.map(key => [key.label, key]))

export function keyByLabel(label: string) {
  return KEYS_BY_LABEL.get(label)
}

export function effectiveBpm(analysis?: SongAnalysis) {
  if (!analysis) return null
  return analysis.manualBpm ?? analysis.result?.bpm ?? null
}

export function effectiveKey(analysis?: SongAnalysis) {
  return analysis?.manualKey ?? analysis?.result?.key ?? null
}

export function songsFromStems(stems: Stem[]) {
  return [...new Map(stems.map(stem => [stem.song.id, stem.song])).values()]
}

export function songFingerprint(stems: Stem[], song: Song) {
  return stems.filter(stem => stem.song.id === song.id)
    .map(stem => stem.id + ':' + stem.sound.toLowerCase())
    .sort()
    .join('|')
}

export function encodeMonoFloatWav(samples: Float32Array, sampleRate: number) {
  const bytes = new ArrayBuffer(44 + samples.length * 4)
  const view = new DataView(bytes)
  const ascii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
  }
  ascii(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); ascii(8, 'WAVE')
  ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 3, true)
  view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 4, true); view.setUint16(32, 4, true)
  view.setUint16(34, 32, true); ascii(36, 'data'); view.setUint32(40, samples.length * 4, true)
  for (let i = 0; i < samples.length; i++) view.setFloat32(44 + i * 4, samples[i], true)
  return new Blob([bytes], { type: 'audio/wav' })
}

function downmix(buffers: AudioBuffer[]) {
  const duration = Math.max(0, ...buffers.map(buffer => buffer.duration))
  if (!buffers.length || duration <= 0) return new Float32Array()
  const frames = Math.max(1, Math.ceil(duration * ANALYSIS_SAMPLE_RATE))
  const output = new Float32Array(frames)
  for (const buffer of buffers) {
    const channels = Array.from({ length: buffer.numberOfChannels },
      (_, channel) => buffer.getChannelData(channel))
    const step = buffer.sampleRate / ANALYSIS_SAMPLE_RATE
    const end = Math.min(frames, Math.ceil(buffer.length / step))
    for (let i = 0; i < end; i++) {
      const position = i * step
      const lower = Math.floor(position)
      if (lower >= buffer.length) break
      const upper = Math.min(lower + 1, buffer.length - 1)
      const fraction = position - lower
      let sample = 0
      for (const channel of channels) {
        sample += (channel[lower] * (1 - fraction) + channel[upper] * fraction) / channels.length
      }
      output[i] += sample
    }
  }
  return output
}

async function postAnalysis(mode: 'tempo' | 'key', body: Blob, fallback = false) {
  const response = await fetch('/api/analyze/' + mode + (fallback ? '?fallback=1' : ''), {
    method: 'POST',
    headers: { 'X-Stem-Request': '1', 'Content-Type': 'audio/wav' },
    body,
  })
  const data = await response.json().catch(() => ({})) as { error?: string }
  if (!response.ok) throw new Error(data.error || 'Analysis failed (' + response.status + ').')
  return data
}

export async function requestSongAnalysis(stems: Pick<Stem, 'sound' | 'buffer'>[]): Promise<DetectedAnalysis> {
  if (!stems.length) throw new Error('No stems to analyze.')
  const drums = stems.filter(stem => stem.sound.toLowerCase() === 'drums')
  const pitched = stems.filter(stem => stem.sound.toLowerCase() !== 'drums')
  const tempoFallback = drums.length === 0
  const tempoSamples = downmix((tempoFallback ? stems : drums).map(stem => stem.buffer))
  const keySamples = pitched.length ? downmix(pitched.map(stem => stem.buffer)) : null
  const [tempoData, keyData] = await Promise.all([
    postAnalysis('tempo', encodeMonoFloatWav(tempoSamples, ANALYSIS_SAMPLE_RATE), tempoFallback),
    keySamples
      ? postAnalysis('key', encodeMonoFloatWav(keySamples, ANALYSIS_SAMPLE_RATE))
      : Promise.resolve(null),
  ])
  const tempo = tempoData as TempoResponse
  const key = keyData as KeyResponse | null
  return {
    bpm: tempo.bpm ?? null,
    bpmConfidence: tempo.confidence ?? 0,
    bpmAlternatives: tempo.alternatives ?? [],
    key: key?.key ?? null,
    keyConfidence: key?.confidence ?? 0,
    keyAlternatives: key?.alternatives ?? [],
    firstBeat: tempo.firstBeat ?? null,
    downbeat: tempo.downbeat ?? null,
    beats: tempo.beats ?? [],
    beatConfidence: tempo.beatConfidence ?? 0,
    tempoFallback,
  }
}
