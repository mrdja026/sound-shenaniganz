export function expectedFrameCount(frames: number, stretchRatio: number) {
  return Math.max(1, Math.floor(frames / stretchRatio + 0.5))
}

export function encodeFloatWav(buffer: AudioBuffer) {
  const channels = buffer.numberOfChannels
  const frames = buffer.length
  const bytes = new ArrayBuffer(44 + frames * channels * 4)
  const view = new DataView(bytes)
  const ascii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
  }
  ascii(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); ascii(8, 'WAVE')
  ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 3, true)
  view.setUint16(22, channels, true); view.setUint32(24, buffer.sampleRate, true)
  view.setUint32(28, buffer.sampleRate * channels * 4, true)
  view.setUint16(32, channels * 4, true); view.setUint16(34, 32, true)
  ascii(36, 'data'); view.setUint32(40, frames * channels * 4, true)
  const data = new Float32Array(bytes, 44)
  const channelData = Array.from({ length: channels }, (_, channel) => buffer.getChannelData(channel))
  for (let i = 0; i < frames; i++) {
    for (let channel = 0; channel < channels; channel++) {
      data[i * channels + channel] = channelData[channel][i]
    }
  }
  return new Blob([bytes], { type: 'audio/wav' })
}

export async function requestTransform(
  context: AudioContext,
  buffer: AudioBuffer,
  stretchRatio: number,
  semitones = 0,
  targetFrames?: number,
) {
  const params = new URLSearchParams({
    stretch_ratio: String(stretchRatio),
    semitones: String(semitones),
  })
  if (targetFrames !== undefined) params.set('target_frames', String(targetFrames))
  const response = await fetch('/api/transform/run?' + params, {
    method: 'POST',
    headers: { 'X-Stem-Request': '1', 'Content-Type': 'audio/wav' },
    body: encodeFloatWav(buffer),
  })
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { error?: string }
    throw new Error(data.error || 'Audio processing failed (' + response.status + ').')
  }
  return context.decodeAudioData(await response.arrayBuffer())
}
