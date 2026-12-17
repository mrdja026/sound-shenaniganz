import { expect, test } from '@playwright/test'
import { spawn } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { RATE, midi, song } from './song'

// The helpers must hear the same on every computer. The reference was measured on a Mac with Apple's own calculations.
// SHENANIGANZ_NATIVE=<folder> checks another build; SHENANIGANZ_NATIVE_WRITE=1 measures the reference again.
const folder = resolve(process.env.SHENANIGANZ_NATIVE || 'media/desktop-build/stretch'), reference = 'tests/native-reference.json'
async function run(name: string, args: string[], sound: Float32Array) {
  const child = spawn(resolve(folder, 'shenaniganz-' + name + (process.platform === 'win32' ? '.exe' : '')), args, { cwd: folder }), out: Buffer[] = []
  let problem = ''
  child.stdout.on('data', chunk => out.push(chunk))
  child.stderr.on('data', chunk => { problem += chunk })
  child.stdin.on('error', () => {})
  child.stdin.end(Buffer.from(sound.buffer))
  const code = await new Promise(done => { child.on('close', done); child.on('error', error => { problem += error; done(-1) }) })
  expect(problem).toBe('')
  expect(code).toBe(0)
  return Buffer.concat(out)
}
const floats = (data: Buffer) => new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length))

const SECONDS = 96, four = song(SECONDS, 120)
const channel = (c: number) => Float32Array.from({ length: SECONDS * RATE }, (_, i) => four[i * 4 + c])
const level = (x: Float32Array, hertz: number, from: number, to: number) => { let a = 0, b = 0; for (let i = from; i < to; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i - from) / (to - from)); a += w * x[i * 2] * Math.cos(2 * Math.PI * hertz * i / RATE); b += w * x[i * 2] * Math.sin(2 * Math.PI * hertz * i / RATE) } return Math.hypot(a, b) / (to - from) * 4 }
const stereo = (x: Float32Array) => Float32Array.from({ length: x.length * 2 }, (_, i) => x[i >> 1])

test('the helpers hear the key, the beats, the parts and the notes as on a Mac', async () => {
  test.setTimeout(300000)
  const mono = Float32Array.from({ length: SECONDS * RATE }, (_, i) => four[i * 4] + four[i * 4 + 1] + four[i * 4 + 2] + four[i * 4 + 3])
  const start = Date.now(), key = JSON.parse(String(await run('key', ['key-model.bin'], mono))).key as number[], keyTime = Date.now()
  const { parts, beats, first } = JSON.parse(String(await run('parts', ['parts-model.bin'], four))) as { parts: { start: number, end: number, sung: number, lift: number, chance: Record<string, number>, like: number[] }[], beats: number[], first: number }
  const partsTime = Date.now(), notes = floats(await run('notes', [], four))
  console.log(`key ${(keyTime - start) / 1000} s, parts ${(partsTime - keyTime) / 1000} s, notes ${(Date.now() - partsTime) / 1000} s`)
  // What anybody would hear.
  expect(key.indexOf(Math.max(...key))).toBe(3)   // C major
  expect(beats.length).toBeGreaterThan(SECONDS * 2 - 12)
  for (let i = 1; i < beats.length; i++) expect(Math.abs(beats[i] - beats[i - 1] - 0.5)).toBeLessThan(0.045)
  expect([notes[0], notes[1], notes.length]).toEqual([1, 20, 4 + SECONDS * 20 * 40])
  // The same numbers as in the reference.
  const rows = Array.from({ length: 48 }, (_, i) => Array.from(notes.slice(4 + (i * 40 + 7) * 40, 4 + (i * 40 + 8) * 40), v => Number(v.toFixed(4))))
  const now = { key, parts, beats, first, tuning: [notes[2], notes[3]].map(v => Number(v.toFixed(3))), rows }
  if (process.env.SHENANIGANZ_NATIVE_WRITE) await writeFile(reference, JSON.stringify(now) + '\n')
  const then = JSON.parse(await readFile(reference, 'utf8')) as typeof now
  const close = (a: number[], b: number[], within: number) => { expect(a).toHaveLength(b.length); expect(Math.max(0, ...a.map((v, i) => Math.abs(v - b[i])))).toBeLessThanOrEqual(within) }
  close(now.key, then.key, 0.002)
  close(now.beats, then.beats, 0.0101)
  expect(now.first).toBe(then.first)
  close(now.parts.map(part => part.start), then.parts.map(part => part.start), 0.0201)
  close(now.parts.flatMap(part => [part.sung, ...Object.values(part.chance), ...part.like]), then.parts.flatMap(part => [part.sung, ...Object.values(part.chance), ...part.like]), 0.011)
  close(now.tuning, then.tuning, 0.02)
  close(now.rows.flat(), then.rows.flat(), 0.002)
})

test('the helpers change the tempo and the key as on a Mac', async () => {
  // A held A, 10 % faster and two semitones up.
  const tone = stereo(Float32Array.from({ length: 6 * RATE }, (_, i) => 0.3 * Math.sin(2 * Math.PI * 440 * i / RATE))), sung = floats(await run('stretch', ['1.1', '2', 'tonal'], tone))
  expect(sung.length).toBe(2 * Math.round(6 * RATE / 1.1))
  for (let from = RATE; from < 4 * RATE; from += RATE / 4) {
    expect(Math.abs(level(sung, midi(71), from, from + RATE / 4) - 0.3)).toBeLessThan(0.02)
    expect(level(sung, 440, from, from + RATE / 4)).toBeLessThan(0.01)
  }
  // Every drum hit lands where the new tempo puts it, within half a millisecond.
  const drums = channel(1).slice(0, 12 * RATE), slower = floats(await run('stretch', ['0.9', '0', 'drums'], stereo(drums)))
  expect(slower.length).toBe(2 * Math.round(12 * RATE / 0.9))
  for (let beat = 2; beat < 20; beat += 2) {
    const from = beat * RATE / 2, to = Math.round(from / 0.9)
    let best = 0, shift = -999
    for (let lag = -200; lag <= 200; lag++) { let sum = 0; for (let i = 0; i < 1200; i++) sum += drums[from + i] * slower[2 * (to + lag + i)]; if (sum > best) { best = sum; shift = lag } }
    expect(Math.abs(shift)).toBeLessThanOrEqual(22)
  }
})
