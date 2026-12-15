import { test, expect } from '@playwright/test'
import { wave } from './wave'

const tempoReply = (bpm: number) => ({
  bpm,
  confidence: 0.9,
  alternatives: [],
  firstBeat: 0,
  downbeat: 0,
  beats: [0],
  beatConfidence: 0.8,
  fallback: false,
})

const keyReply = {
  key: { tonic: 'C', mode: 'major', label: 'C major', camelot: '8B', confidence: 0.9 },
  confidence: 0.9,
  alternatives: [],
}

function wav(frames: number, sampleRate: number, channels: number) {
  const dataSize = frames * channels * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF'); buffer.writeUInt32LE(36 + dataSize, 4); buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(channels, 22)
  buffer.writeUInt32LE(sampleRate, 24); buffer.writeUInt32LE(sampleRate * channels * 2, 28)
  buffer.writeUInt16LE(channels * 2, 32); buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36); buffer.writeUInt32LE(dataSize, 40)
  for (let frame = 0; frame < frames; frame++) {
    const sample = Math.round(5000 * Math.sin(frame / 20))
    for (let channel = 0; channel < channels; channel++) {
      buffer.writeInt16LE(sample, 44 + (frame * channels + channel) * 2)
    }
  }
  return buffer
}

async function addStems(page: import('@playwright/test').Page,
  files: ReturnType<typeof wave>[], song: string) {
  await page.getByLabel('Add timeline stem files').setInputFiles(files)
  const dialog = page.getByRole('dialog', { name: 'Name source song' })
  await dialog.getByLabel('Song name').fill(song)
  await dialog.getByRole('button', { name: 'Add stems' }).click()
}

async function mockAnalysis(page: import('@playwright/test').Page, bpms: number[]) {
  let index = 0
  await page.route('**/api/analyze/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/tempo')) {
      const bpm = bpms[Math.min(index++, bpms.length - 1)]
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(tempoReply(bpm)) })
    } else {
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(keyReply) })
    }
  })
}

async function mockTransform(page: import('@playwright/test').Page, options: {
  gate?: () => Promise<void>
  failAttempt?: (attempt: number) => boolean
} = {}) {
  let attempts = 0
  const calls: string[] = []
  await page.route('**/api/transform/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const body = request.postDataBuffer()!
    expect(body.subarray(0, 4).toString()).toBe('RIFF')
    calls.push(url.search)
    const attempt = ++attempts
    if (options.gate) await options.gate()
    if (options.failAttempt?.(attempt)) {
      await route.fulfill({ status: 500, contentType: 'application/json',
        body: JSON.stringify({ error: 'Engine offline' }) })
      return
    }
    const sampleRate = body.readUInt32LE(24)
    const channels = body.readUInt16LE(22)
    const targetFrames = Number(url.searchParams.get('target_frames'))
    await route.fulfill({ contentType: 'audio/wav', body: wav(targetFrames, sampleRate, channels) })
  })
  return calls
}

test('tempo match previews ratio and warning, processes to effective audio, and reverts', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  let openGate!: () => void
  const gate = new Promise<void>(resolve => { openGate = resolve })
  const transformCalls = await mockTransform(page, { gate: () => gate })
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Song 1')
  await expect(page.getByLabel('Detected BPM Song 1')).toHaveText('100.0 BPM')
  await expect(page.getByLabel('Reference song Song 1')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Match tempo for Song 1' })).toHaveCount(0)
  await addStems(page, [wave('bass.wav', 10)], 'Song 2')
  await expect(page.getByLabel('Detected BPM Song 2')).toHaveText('80.0 BPM')
  const card = page.getByLabel('Analysis Song 2')
  await expect(card).toContainText('Target 100.0 BPM · ×1.250')
  await expect(card).toContainText('Large stretch')
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await expect(page.getByLabel('Tempo match status Song 2')).toContainText('Matching Song 2 to 100.0 BPM')
  openGate()
  await expect(page.getByLabel('Tempo match Song 2')).toHaveText('Matched to 100.0 BPM (×1.250)')
  await expect(page.getByRole('button', { name: 'Revert tempo match for Song 2' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '8')
  const sampleRate = await page.evaluate(async () => { const context = new AudioContext(); const rate = context.sampleRate; await context.close(); return rate })
  expect(transformCalls).toEqual(['?stretch_ratio=1.25&semitones=0&target_frames=' + 8 * sampleRate])
  await expect(page.getByRole('img')).toHaveCount(2)
  await page.getByRole('button', { name: 'Revert tempo match for Song 2' }).click()
  await expect(page.getByRole('button', { name: 'Match tempo for Song 2' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
})

test('removing the reference song promotes the next source song and restores its original audio', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Song 1')
  await addStems(page, [wave('bass.wav', 10)], 'Song 2')
  await expect(page.getByLabel('Detected BPM Song 2')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await expect(page.getByLabel('Tempo match Song 2')).toHaveText('Matched to 100.0 BPM (×1.250)')
  await page.getByRole('button', { name: 'Manage Song 1' }).click()
  await page.getByRole('button', { name: 'Remove song' }).click()
  await expect(page.getByLabel('Reference song Song 2')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Revert tempo match for Song 2' })).toHaveCount(0)
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
})

test('changing the reference BPM revokes an applied match and marks it stale', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Song 1')
  await addStems(page, [wave('bass.wav', 10)], 'Song 2')
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await expect(page.getByLabel('Tempo match Song 2')).toHaveText('Matched to 100.0 BPM (×1.250)')
  await page.getByLabel('BPM override for Song 1').fill('120')
  const card = page.getByLabel('Analysis Song 2')
  await expect(card).toContainText('Tempo match stale — apply again.')
  await expect(card).toContainText('Target 120.0 BPM · ×1.500')
  await expect(page.getByRole('button', { name: 'Match tempo for Song 2' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
})

test('WAV export renders the tempo-matched effective audio', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: async () => {
      const root = await navigator.storage.getDirectory()
      return root.getFileHandle('mix.wav', { create: true })
    } })
  })
  await mockAnalysis(page, [100, 80])
  const transformCalls = await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Song 1')
  await addStems(page, [wave('bass.wav', 10)], 'Song 2')
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await expect(page.getByLabel('Tempo match Song 2')).toHaveText('Matched to 100.0 BPM (×1.250)')
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Saved mix.wav.')).toBeAttached({ timeout: 10000 })
  const frames = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const file = await (await root.getFileHandle('mix.wav')).getFile()
    return (file.size - 44) / 8
  })
  expect(frames).toBe(Number(new URLSearchParams(transformCalls[0]).get('target_frames')))
})

test('tempo match failure is atomic, logged, retryable, and keeps the previous audio', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  const transformCalls = await mockTransform(page, {
    failAttempt: attempt => attempt === 2,
  })
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Song 1')
  await addStems(page, [wave('bass.wav', 10), wave('guitar.wav', 10)], 'Song 2')
  await expect(page.getByLabel('Detected BPM Song 2')).toHaveText('80.0 BPM')
  await expect(page.getByRole('img')).toHaveCount(3)
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  const card = page.getByLabel('Analysis Song 2')
  await expect(card).toContainText('Tempo match failed: Engine offline')
  await expect(page.getByText('Tempo match failed for Song 2: Engine offline')).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
  await expect(page.getByRole('img')).toHaveCount(3)
  expect(transformCalls).toHaveLength(2)
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await expect(page.getByLabel('Tempo match Song 2')).toHaveText('Matched to 100.0 BPM (×1.250)')
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '8')
  expect(transformCalls).toHaveLength(4)
})
