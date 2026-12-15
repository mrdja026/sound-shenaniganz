import { test, expect } from '@playwright/test'
import { wave } from './wave'

test('offset schedules stems together and seeking into the song preserves timing', async ({ page }) => {
  await page.goto('/')
  const samples = await page.evaluate(async () => {
    const url = '/transport.ts'
    const { Transport }: typeof import('../app/transport') = await import(url)
    const ctx = new OfflineAudioContext(2, 32768, 8192)
    const buffers = [0, 1].map(channel => {
      const buffer = ctx.createBuffer(2, 16384, 8192)
      buffer.getChannelData(channel)[4096] = 0.5
      return buffer
    })
    const transport = new Transport(ctx, buffers, [1, 1])
    transport.seek(0.5)
    transport.play()
    const audio = await ctx.startRendering()
    return [0, 1].map(channel => Array.from(audio.getChannelData(channel)).flatMap((v, i) => v ? [i] : []))
  })
  expect(samples).toEqual([[8192], [8192]])
})

test('song offset moves all its stems and removal leaves other songs', async ({ page }) => {
  await page.goto('/')
  const files = page.getByLabel('Add timeline stem files')
  await files.setInputFiles([wave('bass.wav', 4), wave('drums.wav', 4)])
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 1')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByRole('img')).toHaveCount(2)
  await files.setInputFiles(wave('vocals.wav', 4))
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 2')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByRole('img')).toHaveCount(3)
  await page.getByRole('button', { name: 'Manage Song 1' }).click()
  const offset = page.getByLabel('Offset in seconds')
  await offset.fill('2.25')
  await page.getByRole('button', { name: 'Apply offset' }).click()
  await expect(page.getByLabel('Offset Song 1')).toHaveText('2.25 s')
  await expect(page.getByLabel('Offset Song 2')).toHaveText('0.00 s')
  const handle = page.getByRole('button', { name: 'Drag Song 2' })
  const bounds = (await handle.boundingBox())!
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width / 2 + 60, bounds.y + bounds.height / 2, { steps: 5 })
  await page.mouse.up()
  await expect(page.getByLabel('Offset Song 2')).not.toHaveText('0.00 s')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.getByRole('button', { name: 'Manage Song 1' }).click()
  await page.getByRole('button', { name: 'Remove song' }).click()
  await expect(page.getByRole('img')).toHaveCount(1)
  await expect(page.getByText('vocals.wav', { exact: true })).toBeVisible()
})
