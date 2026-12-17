import { spawn } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { watch } from './python'

// Turns a finished mix (32-bit float, stereo, 44.1 kHz) into an MP3 or WAV file that is as loud as other songs.

const TARGET = -11      // LUFS, close to the released songs people mix
const CEILING = -1.2    // dBTP, so the file does not distort after MP3 or on a phone
const SQUEEZE = 7       // dB, the most that the loudest hits are turned down. A very uneven mix stays a little quieter instead.
const LIMIT = 2_000_000_000
const RAW = ['-f', 'f32le', '-ar', '44100', '-ac', '2']
export const FORMATS = {
  mp3: { type: 'audio/mpeg', args: ['-c:a', 'libmp3lame', '-b:a', '320k', '-id3v2_version', '3'] },
  wav: { type: 'audio/wav', args: ['-c:a', 'pcm_s16le'] },
}
export type Format = keyof typeof FORMATS
export type About = { title: string, bpm?: number, key?: string }

function run(args: string[], signal: AbortSignal) {
  return new Promise<string>((done, fail) => {
    const child = watch(spawn('ffmpeg', ['-hide_banner', '-nostats', '-nostdin', '-y', ...args], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })), stop = () => child.kill()
    let text = ''
    signal.addEventListener('abort', stop, { once: true })
    child.stderr!.on('data', chunk => { text = (text + chunk).slice(-4000) })
    child.on('error', () => fail(new Error('FFmpeg is not available.')))
    child.on('close', code => { signal.removeEventListener('abort', stop); if (code === 0) done(text); else fail(new Error('The mix could not be saved.')) })
  })
}
async function measure(args: string[], filters: string, signal: AbortSignal) {
  const text = await run([...args, '-af', filters + 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-'], signal), summary = text.slice(text.lastIndexOf('Summary:'))
  const read = (name: string) => Number(summary.match(new RegExp(name + ':\\s+(-?[\\d.]+|-inf)'))?.[1].replace('-inf', '-200') ?? -200)
  return { loudness: read('I'), peak: read('Peak') }
}
// The limiter works at four times the rate, where it also sees the peaks between samples.
const limited = (gain: number) => `volume=${gain.toFixed(2)}dB,aresample=176400,alimiter=limit=${(10 ** (CEILING / 20)).toFixed(5)}:attack=5:release=50:level=0:latency=1,aresample=44100`

export async function finishMix(source: string, target: string, format: Format, about: About, signal: AbortSignal) {
  const input = [...RAW, '-i', source], mix = await measure(input, '', signal)
  if (mix.peak < -90) throw new Error('The mix is silent.')
  const most = CEILING + SQUEEZE - mix.peak
  let gain = Math.min(TARGET - mix.loudness, most)
  // Turning the hits down makes the whole a little quieter, so the rest is added in a second step.
  const first = await measure(input, limited(gain) + ',', signal)
  gain = Math.min(gain + Math.max(0, Math.min(1.5, TARGET - first.loudness)), most)
  const tags = [['title', about.title], ['TBPM', about.bpm && String(Math.round(about.bpm * 100) / 100)], ['TKEY', about.key]].flatMap(([name, value]) => value ? ['-metadata', `${name}=${value}`] : [])
  const dither = format === 'wav' ? ':osf=s16:dither_method=triangular' : ''
  await run([...input, '-af', limited(gain) + dither, ...tags, ...FORMATS[format].args, '-f', format, target], signal)
}

// When the app is closed while it saves, its working copy of the mix stays behind. The next save removes it.
const WORK = 'shenaniganz-export-'
async function cleanUp() {
  for (const name of await readdir(tmpdir())) if (name.startsWith(WORK)) {
    const old = join(tmpdir(), name)
    if (Date.now() - (await stat(old).catch(() => ({ mtimeMs: Date.now() }))).mtimeMs > 3600_000) await rm(old, { recursive: true, force: true })
  }
}

export async function exportRoute(req: IncomingMessage, res: ServerResponse) {
  const query = new URL(req.url!, 'http://localhost').searchParams, format = query.get('format') as Format, bpm = Number(query.get('bpm')), key = query.get('key') ?? ''
  if (!Object.hasOwn(FORMATS, format)) return void res.writeHead(400).end('Unknown file format.')
  await cleanUp().catch(() => {})
  const stop = new AbortController(), folder = await mkdtemp(join(tmpdir(), WORK))
  res.once('close', () => stop.abort())
  try {
    const source = join(folder, 'mix.f32'), target = join(folder, 'mix.' + format)
    let size = 0
    await pipeline(req, async function* (chunks) { for await (const chunk of chunks) { size += chunk.length; if (size > LIMIT) throw new Error('The mix is too long to save.'); yield chunk } }, createWriteStream(source))
    if (!size || size % 8) return void res.writeHead(400).end('Invalid sound.')
    await finishMix(source, target, format, { title: (query.get('title') ?? '').slice(0, 250), bpm: bpm > 0 && bpm < 1000 ? bpm : undefined, key: /^[A-G]#?m?$/.test(key) ? key : undefined }, stop.signal)
    res.writeHead(200, { 'Content-Type': FORMATS[format].type, 'Content-Length': (await stat(target)).size, 'Cache-Control': 'no-store' })
    await pipeline(createReadStream(target), res)
  } finally { await rm(folder, { recursive: true, force: true }) }
}
