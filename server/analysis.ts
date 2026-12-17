import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Connect } from 'vite'
import { startProcessor } from './python'

const MAX_BODY = 256 * 1024 * 1024
const stub = process.env.SHENANIGANZ_ANALYSIS_STUB === '1'

function analyze(mode: 'tempo' | 'key', source: string, fallback: boolean) {
  return new Promise<string>((done, fail) => {
    const args = [mode, source]
    if (fallback) args.push('--fallback')
    const child = startProcessor('analysis', 'analyze_audio.py', args)
    child.on('error', () => fail(new Error('Check the Python environment in media/bench-env.')))
    let output = ''
    let detail = ''
    child.stdout.on('data', chunk => { output += String(chunk) })
    createInterface({ input: child.stderr }).on('line', line => {
      if (line.trim()) detail = line
    })
    child.on('close', code => code === 0
      ? done(output.trim())
      : fail(new Error(detail || 'Analysis failed.')))
  })
}

async function readBody(req: Connect.IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_BODY) throw new Error('Analysis upload is too large.')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

export async function runAnalysis(mode: 'tempo' | 'key', source: string, fallback: boolean): Promise<any> {
  return stub ? {} : JSON.parse(await analyze(mode, source, fallback))
}

export const analysis: Connect.NextHandleFunction = async (req, res) => {
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '') ||
      req.headers['x-stem-request'] !== '1' ||
      (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) {
    res.writeHead(403).end()
    return
  }
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') {
    res.writeHead(405).end()
    return
  }
  const url = new URL(req.url ?? '/', 'http://localhost')
  const mode = url.pathname.replace(/^\/+/, '')
  if (mode !== 'tempo' && mode !== 'key') {
    res.writeHead(404).end()
    return
  }
  const fallback = mode === 'tempo' && ['1', 'true'].includes(url.searchParams.get('fallback') ?? '')
  if (stub) {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(mode === 'tempo'
      ? { bpm: null, confidence: 0, alternatives: [], firstBeat: null, downbeat: null,
          beats: [], beatConfidence: 0, fallback }
      : { key: null, confidence: 0, alternatives: [] }))
    return
  }
  let directory = ''
  try {
    const body = await readBody(req)
    if (!body.length) throw new Error('No audio was sent for analysis.')
    directory = await mkdtemp(join(tmpdir(), 'shenaniganz-analysis-'))
    const source = join(directory, 'source.wav')
    await writeFile(source, body)
    const result = await analyze(mode, source, fallback)
    res.setHeader('Content-Type', 'application/json')
    res.end(result)
  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
  } finally {
    if (directory) {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 })
        .catch(error => console.error('Temporary analysis cleanup failed', error))
    }
  }
}
