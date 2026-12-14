export function wave(name: string, seconds: number) {
  const size = 8000 * seconds * 2
  const buffer = Buffer.alloc(44 + size)
  buffer.write('RIFF')
  buffer.writeUInt32LE(size + 36, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(8000, 24)
  buffer.writeUInt32LE(16000, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(size, 40)
  for (let i = 44; i < buffer.length; i += 2) buffer.writeInt16LE(8000 * Math.sin(i / 10), i)
  return { name, mimeType: 'audio/wav', buffer }
}
