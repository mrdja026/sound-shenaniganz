import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { Connect } from 'vite'

const MAX_BODY = 512 * 1024 * 1024

function runTransform(source: string, destination: string, stretchRatio: number,
  semitones: number, targetFrames: number | undefined) {
  return new Promise<void>((done, fail) => {
    const python = resolve('media/bench-env/Scripts/python.exe')
    const args = ['-u', 'transform_audio.py', source, destination,
      '--stretch-ratio', String(stretchRatio), '--semitones', String(semitones)]
    if (targetFrames !== undefined) args.push('--target-frames', String(targetFrames))
    const child = spawn(python, args, {
      windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' },
    })
    child.on('error', () => fail(new Error('Check the Python environment in media/bench-env.')))
    child.stdout.resume()
    let detail = ''
    createInterface({ input: child.stderr }).on('line', line => {
      if (line.trim()) detail = line
    })
    child.on('close', code => code === 0
      ? done()
      : fail(new Error(detail || 'Audio processing failed.')))
  })
}

async function readBody(req: Connect.IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_BODY) throw new Error('Audio upload is too large.')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

export const transform: Connect.NextHandleFunction = async (req, res) => {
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
  let directory = ''
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const stretchRatio = Number(url.searchParams.get('stretch_ratio') ?? '1')
    const semitones = Number(url.searchParams.get('semitones') ?? '0')
    const targetValue = url.searchParams.get('target_frames')
    const targetFrames = targetValue === null ? undefined : Number(targetValue)
    if (!Number.isFinite(stretchRatio) || stretchRatio <= 0 || !Number.isFinite(semitones)) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Invalid stretch ratio or semitone shift.' }))
      return
    }
    if (targetFrames !== undefined &&
        (!Number.isInteger(targetFrames) || targetFrames <= 0)) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Invalid target frame count.' }))
      return
    }
    const body = await readBody(req)
    if (!body.length) throw new Error('No audio was sent for processing.')
    directory = await mkdtemp(join(tmpdir(), 'shenaniganz-transform-'))
    const source = join(directory, 'source.wav')
    const destination = join(directory, 'output.wav')
    await writeFile(source, body)
    await runTransform(source, destination, stretchRatio, semitones, targetFrames)
    const output = await readFile(destination)
    res.setHeader('Content-Type', 'audio/wav')
    res.end(output)
  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
  } finally {
    if (directory) {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 })
        .catch(error => console.error('Temporary transform cleanup failed', error))
    }
  }
}
