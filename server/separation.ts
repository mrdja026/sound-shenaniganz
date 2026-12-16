import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { pipeline } from 'node:stream/promises'
import type { Connect } from 'vite'
import { startProcessor } from './python'

export const AUDIO_EXTENSIONS = ['wav', 'flac', 'mp3', 'm4a', 'aac', 'aif', 'aiff', 'ogg']
const jobs = new Map<string, string>()
export function separationJob(id: string) { return jobs.get(id) }
const isStem = (name: string) => /^[a-z]+\.wav$/.test(name)
let busy = false

async function cleanup(id: string) {
  const dir = jobs.get(id)
  if (!dir) return
  jobs.delete(id)
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
    .catch(error => console.error('Temporary audio cleanup failed', error))
}

function separate(source: string, output: string, update: (text: string) => void) {
  return new Promise<void>((done, fail) => {
    const child = startProcessor('separation', 'validate_gpu.py', [source, output,
      '--device', process.env.SHENANIGANZ_DEVICE || 'auto'])
    child.on('error', () => fail(new Error('Check the Python environment in media/bench-env.')))
    child.stdout.resume()
    let detail = ''
    createInterface({ input: child.stderr }).on('line', line => {
      const percent = line.match(/(\d+%)\|/)
      if (line.startsWith('Downloading ') || line.startsWith('Using device:') || line.includes('retrying on CPU.')) update(line)
      else if (percent) update('Separating song ' + percent[1])
      else if (line.trim()) detail = line
    })
    child.on('close', code => code === 0 ? done() : fail(new Error(detail || 'Separation failed. Check the source file and local processing setup.')))
  })
}

export function createSeparation(run = separate): Connect.NextHandleFunction { return async (req, res) => {
  // Only the local app can submit audio or retrieve temporary files.
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '') ||
      req.headers['x-stem-request'] !== '1' ||
      (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) {
    res.writeHead(403).end()
    return
  }
  res.setHeader('Cache-Control', 'no-store')
  const [, id, file] = (req.url ?? '').split('/')
  if (req.method !== 'POST') {
    const dir = jobs.get(id)
    if (!dir) return void res.writeHead(404).end()
    if (req.method === 'DELETE') {
      await cleanup(id)
      res.writeHead(204).end()
    } else if (req.method === 'GET' && isStem(file)) {
      res.setHeader('Content-Type', 'audio/wav')
      await pipeline(createReadStream(join(dir, 'stems', file)), res).catch(() => res.destroy())
    } else res.writeHead(400).end()
    return
  }
  if (!AUDIO_EXTENSIONS.includes(id)) return void res.writeHead(400).end()
  if (busy) return void res.writeHead(409).end('Another song is being separated.')
  busy = true
  const token = randomUUID()
  try {
    const dir = await mkdtemp(join(tmpdir(), 'shenaniganz-'))
    jobs.set(token, dir)
    const source = join(dir, 'source.' + id)
    const output = join(dir, 'stems')
    await pipeline(req, createWriteStream(source))
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
    const send = (event: object) => res.write(JSON.stringify(event) + '\n')
    send({ status: 'Preparing separation' })
    await run(source, output, status => send({ status }))
    const files = (await readdir(output)).filter(isStem)
    if (!files.length) throw new Error('No stems were generated.')
    send({ token, files })
    setTimeout(() => void cleanup(token), 30 * 60 * 1000).unref()
  } catch (error) {
    const dir = jobs.get(token)
    const files = dir ? await readdir(join(dir, 'stems')).catch(() => []) : []
    const usable = files.filter(isStem)
    if (usable.length) {
      res.write(JSON.stringify({ token, files: usable, warning: 'Separation stopped early: ' + String(error) }) + '\n')
      setTimeout(() => void cleanup(token), 30 * 60 * 1000).unref()
    } else {
      res.write(JSON.stringify({ error: String(error) }) + '\n')
      await cleanup(token)
    }
  } finally {
    res.end()
    busy = false
  }
} }

export const separation = createSeparation()
