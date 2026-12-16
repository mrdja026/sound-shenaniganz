import { expect, test } from '@playwright/test'

test('exports a selected source passage at its timeline position', async ({ page }) => {
  await page.goto('/')
  const samples = await page.evaluate(async () => {
    const url = '/export.ts'
    const { renderMix }: typeof import('../app/export') = await import(url)
    const context = new OfflineAudioContext(2, 4000, 8000)
    const buffer = context.createBuffer(1, 4000, 8000)
    buffer.getChannelData(0).fill(0.5, 800, 2400)
    const wav = await renderMix([{ buffer, song: { offset: 0 }, volume: 1, muted: false, solo: false,
      clip: { sourceStart: 0.1, sourceEnd: 0.3, start: 0.2 } }], 8000)
    const view = new DataView(await wav.arrayBuffer())
    return { frames: (view.byteLength - 44) / 8, before: view.getFloat32(44 + 800 * 8, true),
      during: view.getFloat32(44 + 2400 * 8, true) }
  })
  expect(samples.frames).toBe(3200)
  expect(samples.before).toBe(0)
  expect(samples.during).toBeCloseTo(0.5)
})
import { wave } from './wave'

test('WAV export honors offsets, volume and solo and preserves over-range samples', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const url = '/export.ts'
    const { renderMix } = await import(url)
    const context = new OfflineAudioContext(2, 48000, 48000)
    function buffer(length: number, value: number) {
      const audio = context.createBuffer(2, length, 48000)
      for (let c = 0; c < 2; c++) audio.getChannelData(c).fill(value)
      return audio
    }
    const song = (offset: number) => ({ offset })
    const stems = [
      { buffer: buffer(48000, 0.5), song: song(0.5), volume: 1.5, solo: true, muted: true },
      { buffer: buffer(24000, 0.75), song: song(1), volume: 1, solo: true, muted: false },
      { buffer: buffer(96000, 0.9), song: song(2), volume: 1, solo: false, muted: false },
    ]
    const wav: ArrayBuffer = await (await renderMix(stems, 48000)).arrayBuffer()
    const data = new DataView(wav)
    return { format: data.getUint16(20, true), rate: data.getUint32(24, true),
      bytes: wav.byteLength, early: data.getFloat32(44, true),
      first: data.getFloat32(44 + 24000 * 8, true),
      both: data.getFloat32(44 + 48000 * 8, true) }
  })
  expect(result).toEqual({ format: 3, rate: 48000, bytes: 44 + 72000 * 8,
    early: 0, first: 0.75, both: 1.5 })
})

test('muted stems do not extend the export and fractional offsets end on the correct frame', async ({ page }) => {
  await page.goto('/')
  const frames = await page.evaluate(async () => {
    const url = '/export.ts'
    const { renderMix } = await import(url)
    const ctx = new OfflineAudioContext(2, 44100, 44100)
    const stem = (seconds: number, offset: number, muted: boolean) => ({
      buffer: ctx.createBuffer(1, seconds * 44100, 44100), song: { offset },
      volume: 1, muted, solo: false,
    })
    const file = await renderMix([stem(1, 0.35, false), stem(2, 0, true)], 44100)
    return (file.size - 44) / 8
  })
  expect(frames).toBe(59535)
})

test('a write failure is visible in export activity', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: async () => ({
      name: 'mix.wav', createWritable: async () => { throw new DOMException('Disk full', 'AbortError') },
    }) })
  })
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(wave('bass.wav', 1))
  const dialog = page.getByRole('dialog', { name: 'Name source song' })
  await dialog.getByLabel('Song name').fill('Example')
  await dialog.getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByRole('img')).toHaveCount(1)
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Export failed. Disk full')).toBeVisible()
})

test('exports to the chosen WAV and reports clipping during playback', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: async () => {
      const root = await navigator.storage.getDirectory()
      return root.getFileHandle('mix.wav', { create: true })
    } })
  })
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(Array.from({ length: 6 }, (_, i) => wave('stem' + i + '.wav', 3)))
  const dialog = page.getByRole('dialog', { name: 'Name source song' })
  await dialog.getByLabel('Song name').fill('Example')
  await dialog.getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByRole('img')).toHaveCount(6)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByRole('button', { name: 'CLIP' })).toBeVisible({ timeout: 5000 })
  await page.getByRole('button', { name: 'Pause' }).click()
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Saved mix.wav.')).toBeAttached({ timeout: 10000 })
  const header = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const file = await (await root.getFileHandle('mix.wav')).getFile()
    return (await file.slice(0, 4).text()) + ':' + file.size
  })
  expect(header).toMatch(/^RIFF:[1-9]\d+$/)
})
