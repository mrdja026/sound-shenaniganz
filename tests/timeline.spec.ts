import { wave } from './wave'
import { expect, test } from '@playwright/test'

test('both channels land on the same frames across a pause, resume and live seek', async ({ page }) => {
  await page.goto('/')
  const frames = await page.evaluate(async () => {
    const url = '/transport.ts'
    const { Transport }: typeof import('../app/transport') = await import(url)
    const context = new OfflineAudioContext(2, 32768, 16384)
    const stems = [0, 1].map(channel => {
      const buffer = context.createBuffer(2, 32768, 16384)
      for (const frame of [4096, 8192, 12288, 24576]) buffer.getChannelData(channel)[frame] = 0.5
      return buffer
    })
    const transport = new Transport(context, stems)
    const paused = context.suspend(0.375)
    const resumed = context.suspend(0.625)
    const seek = context.suspend(1)
    transport.play()
    const rendered = context.startRendering()
    await paused
    transport.pause()
    await context.resume()
    await resumed
    transport.play()
    await context.resume()
    await seek
    transport.seek(1.25)
    await context.resume()
    const result = await rendered
    return [0, 1].map(c => Array.from(result.getChannelData(c))
      .flatMap((value, index) => value ? [index] : []))
  })
  expect(frames).toEqual([[4096, 12288, 20480], [4096, 12288, 20480]])
})

test('select labeled WAVs and control the shared playhead past the shorter stem', async ({ page }) => {
  await page.goto('/')
  const input = page.getByLabel('Add timeline stem files')
  await expect(input).toHaveCount(1, { timeout: 2000 })
  await input.setInputFiles([wave('guitar.wav', 8), wave('bass.wav', 2)])
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 1')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  for (const name of ['guitar.wav', 'bass.wav']) {
    await expect(page.getByTitle(name, { exact: true })).toBeVisible()
    const canvas = page.getByRole('img', { name: name + ' waveform' })
    await expect(canvas).toBeVisible()
    await expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) =>
      el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data.some(v => v > 0)
    )).toBe(true)
  }
  const seek = page.getByRole('slider', { name: 'Seek' })
  const position = async () => Number(await seek.inputValue())
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(position).toBeGreaterThan(0.1)
  await page.getByRole('button', { name: 'Pause' }).click()
  const paused = await position()
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 120)))
  expect(await position()).toEqual(paused)
  await seek.click()
  expect(await position()).toBeCloseTo(4, 1)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(position).toBeGreaterThan(4.1)
  await seek.press('End')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(position).toBeLessThan(2)
})

test('finishes at the longest stem and resets when new material is added', async ({ page }) => {
  await page.goto('/')
  const input = page.getByLabel('Add timeline stem files')
  await input.setInputFiles([wave('short.wav', 1), wave('second.wav', 2)])
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 1')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  const seek = page.getByRole('slider', { name: 'Seek' })
  const play = page.getByRole('button', { name: 'Play', exact: true })
  await play.click()
  await expect(seek).toHaveValue('2')
  await expect(play).toBeVisible()
  await play.click()
  await input.setInputFiles([wave('third.wav', 3), { name: 'broken.wav', mimeType: 'audio/wav', buffer: Buffer.from('broken') }])
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 2')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByRole('alert')).toContainText('broken.wav')
  await expect(page.getByRole('img')).toHaveCount(3)
  await expect(seek).toHaveValue('0')
  await expect(play).toBeVisible()
})

test('adding a stem cancels playback waiting for the audio device', async ({ page }) => {
  await page.addInitScript(() => {
    const resume = AudioContext.prototype.resume
    AudioContext.prototype.resume = async function () {
      const pending = new Promise<void>(resolve =>
        window.addEventListener('release-device', () => resolve(), { once: true }))
      await resume.call(this)
      await pending
    }
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      document.body.dataset.started = 'yes'
      start.apply(this, args)
    }
  })
  await page.goto('/')
  const input = page.getByLabel('Add timeline stem files')
  await input.setInputFiles(wave('one.wav', 5))
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 1')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await input.setInputFiles(wave('two.wav', 5))
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 2')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByText('two.wav')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('release-device')))
  expect(await page.locator('body').getAttribute('data-started')).toBeNull()
})
