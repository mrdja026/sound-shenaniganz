import { level, type Mix } from './transport'

export type ExportStem = Mix & { buffer: AudioBuffer, song: { offset: number } }

export async function renderMix(stems: ExportStem[], sampleRate: number) {
  const soloing = stems.some(stem => stem.solo)
  const audible = stems.map(stem => ({ stem, gain: level(stem, soloing) })).filter(item => item.gain > 0)
  if (!audible.length) throw new Error('No audible stems to export.')
  const frames = Math.max(...audible.map(({ stem }) =>
    Math.round(stem.song.offset * sampleRate) + Math.ceil(stem.buffer.duration * sampleRate - 1e-8)))
  if (!Number.isSafeInteger(frames) || frames * 8 > 0xffffffff - 36) throw new Error('Mix is too long for WAV export.')
  const context = new OfflineAudioContext(2, frames, sampleRate)
  for (const { stem, gain } of audible) {
    const source = context.createBufferSource()
    source.buffer = stem.buffer
    const volume = context.createGain()
    volume.gain.value = gain
    source.connect(volume).connect(context.destination)
    source.start(stem.song.offset)
  }
  const rendered = await context.startRendering()
  const bytes = new ArrayBuffer(44 + frames * 8)
  const view = new DataView(bytes)
  function ascii(offset: number, value: string) {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
  }
  ascii(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); ascii(8, 'WAVE')
  ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 3, true)
  view.setUint16(22, 2, true); view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 8, true); view.setUint16(32, 8, true)
  view.setUint16(34, 32, true); ascii(36, 'data'); view.setUint32(40, frames * 8, true)
  const left = rendered.getChannelData(0), right = rendered.getChannelData(1)
  for (let i = 0; i < frames; i++) {
    view.setFloat32(44 + i * 8, left[i], true)
    view.setFloat32(48 + i * 8, right[i], true)
  }
  return new Blob([bytes], { type: 'audio/wav' })
}
