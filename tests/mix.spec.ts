import { test, expect } from '@playwright/test'
import { wave } from './wave'

test('live gain changes preserve timing, combine solos and restore the original mutes', async ({ page }) => {
  await page.goto('/')
  const samples = await page.evaluate(async () => {
    const url = '/transport.ts'
    const { Transport }: typeof import('../app/transport') = await import(url)
    const context = new OfflineAudioContext(1, 32768, 16384)
    const buffers = [0.125, 0.25, 0.5].map(level => {
      const buffer = context.createBuffer(1, 32768, 16384)
      buffer.getChannelData(0).fill(level)
      return buffer
    })
    const transport = new Transport(context, buffers)
    const mix = buffers.map((_, i) => ({ muted: i === 0, solo: false, volume: i === 1 ? 0.5 : 1 }))
    transport.setMix(mix)
    const one = context.suspend(0.5)
    const two = context.suspend(1)
    const clear = context.suspend(1.5)
    transport.play()
    const rendering = context.startRendering()
    await one
    mix[0].solo = true
    transport.setMix(mix)
    await context.resume()
    await two
    mix[1].solo = true
    transport.setMix(mix)
    await context.resume()
    await clear
    mix[0].solo = mix[1].solo = false
    mix[1].volume = 0.75
    transport.setMix(mix)
    await context.resume()
    const data = (await rendering).getChannelData(0)
    return [4096, 12288, 20480, 28672].map(i => data[i])
  })
  expect(samples).toEqual([0.625, 0.125, 0.25, 0.6875])
})

test('folder and loose stems can share a song, with controls preserved across imports', async ({ page }, info) => {
  const { mkdir, writeFile } = await import('node:fs/promises')
  const folder = info.outputPath('Blue')
  await mkdir(folder, { recursive: true })
  for (const name of ['bass.wav', 'drums.wav']) {
    await writeFile(info.outputPath('Blue', name), wave(name, 8).buffer)
  }
  await writeFile(info.outputPath('Blue', 'report.json'), '{}')
  await page.goto('/')
  await page.getByLabel('Stem folder').setInputFiles(folder, { timeout: 2000 })
  const mute = page.getByRole('button', { name: 'Mute Blue bass.wav' })
  await mute.click()
  const volume = page.getByRole('slider', { name: 'Volume Blue drums.wav' })
  await volume.focus()
  await volume.press('ArrowLeft')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.getByLabel('Add timeline stem files').setInputFiles([wave('bass.wav', 8), wave('lead.wav', 8)])
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 2')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByRole('img')).toHaveCount(4)
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveValue('0')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(mute).toHaveAttribute('aria-pressed', 'true')
  await expect(volume).toHaveValue('99')
  expect(await page.getByRole('img').evaluateAll(images => images.map(image => image.getAttribute('aria-label'))))
    .toEqual(['drums.wav waveform', 'bass.wav waveform', 'bass.wav waveform', 'lead.wav waveform'])
  await page.getByRole('button', { name: 'Assign Song 2 lead.wav' }).click()
  await page.getByLabel('Song name', { exact: true }).fill('Blue')
  await page.getByLabel('Sound group').fill('Guitar')
  await page.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByRole('button', { name: 'Assign Blue lead.wav' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Timeline' }).getByText('Guitar', { exact: true })).toBeVisible()
  const solo = page.getByRole('button', { name: 'Solo Song 2 bass.wav' })
  await solo.click()
  await page.getByRole('button', { name: 'Solo Blue lead.wav' }).click()
  await expect(solo).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Clear solos' }).click()
  await expect(solo).toHaveAttribute('aria-pressed', 'false')
  await expect(mute).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(page.getByText('Drop WAV stems here')).toBeVisible()
  await expect(page.getByRole('img')).toHaveCount(0)
})

test('custom sounds ignore case and merging songs keeps new colors unique', async ({ page }) => {
  await page.goto('/')
  const files = page.getByLabel('Add timeline stem files')
  for (let i = 1; i <= 8; i++) {
    await files.setInputFiles(wave(i === 1 ? 'Strings.wav' : 'strings.wav', 1))
    await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song ' + i)
    await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
    await expect(page.getByRole('img')).toHaveCount(i)
  }
  await page.getByRole('button', { name: 'Assign Song 7 strings.wav' }).click()
  await page.getByLabel('Song name', { exact: true }).fill('Song 1')
  await page.getByRole('button', { name: 'Apply' }).click()
  await files.setInputFiles(wave('strings.wav', 1))
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 9')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  const images = page.getByRole('img')
  await expect(images).toHaveCount(9)
  const colors = await images.evaluateAll(elements => elements.map(el => getComputedStyle(el).color))
  expect(new Set(colors).size).toBe(8)
  await expect(page.getByText(/^strings$/i)).toHaveCount(1)
})
