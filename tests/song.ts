export const RATE = 44100
export const midi = (note: number) => 440 * 2 ** ((note - 69) / 12)

// A small song in C major, made from nothing: eight bars of music, then 16 bars with singing, and again. Four channels: bass, drums, chords, voice.
export function song(seconds: number, bpm: number) {
  const x = new Float32Array(seconds * RATE * 4), chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]], tune = [76, 74, 72, 69, 72, 74, 76, 79], pace = bpm / 60
  let seed = 1
  const noise = () => { seed = seed * 48271 % 2147483647; return seed / 1073741823.5 - 1 }
  for (let i = 0; i < seconds * RATE; i++) {
    const t = i / RATE, beat = t * pace, inBeat = beat % 1 / pace, bar = Math.floor(beat / 4), chord = chords[bar % 4], hiss = noise()
    const sings = bar % 24 >= 8, wide = bar % 24 >= 16 ? 1 : 0.6
    x[i * 4] = 0.3 * (Math.sin(2 * Math.PI * midi(chord[0] - 24) * t) + 0.3 * Math.sin(4 * Math.PI * midi(chord[0] - 24) * t)) * Math.exp(-inBeat * 3)
    x[i * 4 + 1] = (Math.floor(beat) % 2 ? 0.3 * hiss * Math.exp(-inBeat * 18) : 0.7 * Math.sin(2 * Math.PI * (45 * inBeat + 4 * (1 - Math.exp(-inBeat * 30)))) * Math.exp(-inBeat * 9)) + 0.06 * hiss * Math.exp(-(beat * 2 % 1) / pace / 2 * 60)
    for (const note of chord) for (const k of [1, 2, 3]) x[i * 4 + 2] += 0.09 * wide / k * Math.sin(2 * Math.PI * midi(note) * k * t)
    if (sings) { const held = beat / 2 % 1, note = midi(tune[Math.floor(beat / 2) % 8]); for (const k of [1, 2, 3, 4]) x[i * 4 + 3] += 0.25 / k * Math.sin(2 * Math.PI * note * k * t) * Math.min(1, held * 20, (1 - held) * 10) }
  }
  return x
}
// The whole song, or only one of its channels, as a 16-bit WAV file.
export function songFile(x: Float32Array, channel?: number) {
  const count = x.length / 4, file = Buffer.alloc(44 + count * 2)
  file.write('RIFF'); file.writeUInt32LE(file.length - 8, 4); file.write('WAVEfmt ', 8)
  file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22); file.writeUInt32LE(RATE, 24)
  file.writeUInt32LE(RATE * 2, 28); file.writeUInt16LE(2, 32); file.writeUInt16LE(16, 34); file.write('data', 36); file.writeUInt32LE(count * 2, 40)
  for (let i = 0; i < count; i++) {
    const value = channel === undefined ? x[i * 4] + x[i * 4 + 1] + x[i * 4 + 2] + x[i * 4 + 3] : x[i * 4 + channel]
    file.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value / 2)) * 32000), 44 + i * 2)
  }
  return file
}
