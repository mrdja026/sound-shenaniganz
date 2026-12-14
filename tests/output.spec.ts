import { wave } from './wave'
import { expect, test } from '@playwright/test'

test('choose and change the stem destination without losing it on cancel', async ({ page }) => {
  await page.addInitScript(() => {
    const choices = ['Studio', '', 'Mixes']
    Object.defineProperty(window, 'showDirectoryPicker', { value: async (options: { mode: string }) => {
      if (options.mode !== 'readwrite') throw new Error('Expected write access')
      const name = choices.shift()
      if (!name) throw new DOMException('Cancelled', 'AbortError')
      return (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true })
    } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Choose output folder' }).click({ timeout: 2000 })
  await expect(page.getByText('Studio', { exact: true })).toBeVisible()
  const change = page.getByRole('button', { name: 'Change folder' })
  await change.click()
  await expect(page.getByText('Studio', { exact: true })).toBeVisible()
  await change.click()
  await expect(page.getByText('Mixes', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Separate song' })).toBeDisabled()
})

test('GPU separation saves a new song folder and loads the saved WAVs at zero', async ({ page }) => {
  test.skip(!process.env.TEST_GPU, 'Requires the local Python CUDA environment')
  test.setTimeout(120000)
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { value: async () => {
      const root = await navigator.storage.getDirectory()
      const folder = await root.getDirectoryHandle('Outputs', { create: true })
      await folder.getDirectoryHandle('example', { create: true })
      return folder
    } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Choose output folder' }).click()
  await page.getByLabel('Source song', { exact: true }).setInputFiles(wave('example.wav', 2))
  await page.getByRole('button', { name: 'Separate song' }).click()
  await expect(page.getByRole('status')).toContainText('example (2)', { timeout: 90000 })
  await expect(page.getByRole('img')).toHaveCount(6)
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveValue('0')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  expect(await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const dest = await (await root.getDirectoryHandle('Outputs')).getDirectoryHandle('example (2)')
    const file = await (await dest.getFileHandle('guitar.wav')).getFile()
    return file.slice(0, 4).text()
  })).toBe('RIFF')
})

test('separation errors allow retry and incomplete results identify missing stems', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { value: async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('Stems', { create: true }) })
  })
  let attempts = 0
  await page.route('**/api/separate/**', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ body: wave('bass.wav', 1).buffer })
    if (route.request().method() === 'DELETE') return route.fulfill({ status: 204 })
    const event = attempts++ === 0 ? { error: 'GPU unavailable' } : { token: 'test', files: ['bass.wav'] }
    await route.fulfill({ body: JSON.stringify(event) + '\n' })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Choose output folder' }).click()
  await page.getByLabel('Source song', { exact: true }).setInputFiles(wave('demo.wav', 2))
  const separate = page.getByRole('button', { name: 'Separate song' })
  await separate.click()
  await expect(page.getByRole('alert')).toContainText('GPU unavailable')
  await separate.click()
  await expect(page.getByRole('status')).toContainText('Missing stems: vocals, guitar')
  await expect(page.getByText('bass.wav', { exact: true })).toBeVisible()
})

test('a failed WAV transfer keeps the stems saved before and after it', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { value: async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('Output', { create: true }) })
  })
  await page.route('**/api/separate/**', async route => {
    if (route.request().method() === 'DELETE') return route.fulfill({ status: 204 })
    if (route.request().method() === 'POST') return route.fulfill({
      body: JSON.stringify({ token: 'test', files: ['bass.wav', 'guitar.wav', 'drums.wav'] }) + '\n',
    })
    if (route.request().url().endsWith('guitar.wav')) return route.abort()
    await route.fulfill({ body: wave('stem.wav', 1).buffer })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Choose output folder' }).click()
  await page.getByLabel('Source song', { exact: true }).setInputFiles(wave('example.wav', 1))
  await page.getByRole('button', { name: 'Separate song' }).click()
  await expect(page.getByRole('img')).toHaveCount(2, { timeout: 2000 })
  await expect(page.getByRole('status')).toContainText('guitar')
})
