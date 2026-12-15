import { expect, test } from '@playwright/test'
import { wave } from './wave'

test('separation saves to the library without adding to the timeline', async ({ page }) => {
  let library = { songs: [] as object[] }
  await page.route('**/api/library', route => route.fulfill({ json: library }))
  await page.route('**/api/library/duplicates', route => route.fulfill({ json: { matches: [] } }))
  await page.route('**/api/separate/**', route => {
    if (route.request().method() === 'DELETE') return route.fulfill({ status: 204 })
    return route.fulfill({ body: JSON.stringify({ token: 'job', files: ['bass.wav'] }) + '\n' })
  })
  await page.route('**/api/library/save/job', route => {
    library = { songs: [{ id: 'one', name: 'demo', stems: [{ id: 'bass', name: 'bass.wav' }] }] }
    return route.fulfill({ json: { name: 'demo', saved: ['bass.wav'], failed: [] } })
  })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Choose output folder' })).toHaveCount(0)
  await page.getByLabel('Source song', { exact: true }).setInputFiles(wave('demo.wav', 2))
  await page.getByRole('button', { name: 'Separate song' }).click()
  await expect(page.getByRole('status')).toContainText('Missing stems: vocals')
  await expect(page.locator('summary').filter({ hasText: 'demo' })).toBeVisible()
  await expect(page.getByText('0 stems', { exact: true })).toBeVisible()
})

test('duplicate warning can cancel or keep another copy, and failed stems are reported', async ({ page }) => {
  let starts = 0
  await page.route('**/api/library/duplicates', route => route.fulfill({ json: { matches: [{ identical: true }] } }))
  await page.route('**/api/separate/**', route => {
    if (route.request().method() === 'DELETE') return route.fulfill({ status: 204 })
    starts++
    return route.fulfill({ body: JSON.stringify({ token: 'job', files: ['bass.wav', 'guitar.wav'] }) + '\n' })
  })
  await page.route('**/api/library/save/job', route => route.fulfill({ json: { name: 'demo', saved: ['bass.wav'], failed: ['guitar.wav'] } }))
  await page.goto('/')
  await page.getByLabel('Source song', { exact: true }).setInputFiles(wave('demo.wav', 1))
  page.once('dialog', dialog => { expect(dialog.message()).toContain('Identical audio'); void dialog.dismiss() })
  await page.getByRole('button', { name: 'Separate song' }).click()
  await expect(page.getByRole('status')).toContainText('cancelled')
  expect(starts).toBe(0)
  page.once('dialog', dialog => { void dialog.accept() })
  await page.getByRole('button', { name: 'Separate song' }).click()
  await expect(page.getByRole('status')).toContainText('Could not save: guitar.wav')
  expect(starts).toBe(1)
  await expect(page.getByText('0 stems', { exact: true })).toBeVisible()
})

test('failed saves can be retried without running separation again', async ({ page }) => {
  let starts = 0, saves = 0, deletes = 0
  await page.route('**/api/library/duplicates', route => route.fulfill({ json: { matches: [] } }))
  await page.route('**/api/separate/**', route => {
    if (route.request().method() === 'DELETE') { deletes++; return route.fulfill({ status: 204 }) }
    starts++
    return route.fulfill({ body: JSON.stringify({ token: 'job', files: ['bass.wav'] }) + '\n' })
  })
  await page.route('**/api/library/save/job', route => {
    saves++
    return saves === 1 ? route.fulfill({ status: 500, body: 'Disk full' })
      : route.fulfill({ json: { name: 'demo', saved: ['bass.wav'], failed: [] } })
  })
  await page.goto('/')
  await page.getByLabel('Source song', { exact: true }).setInputFiles(wave('demo.wav', 1))
  await page.getByRole('button', { name: 'Separate song' }).click()
  await expect(page.getByRole('alert')).toContainText('Disk full')
  expect(deletes).toBe(0)
  await page.getByRole('button', { name: 'Retry saving' }).click()
  await expect(page.getByRole('status')).toContainText('Saved to library')
  expect(starts).toBe(1)
  await expect.poll(() => deletes).toBe(1)
})

test('GPU separation saves stems in the library', async ({ page }) => {
  test.skip(!process.env.TEST_GPU, 'Requires the local Python CUDA environment')
  test.setTimeout(120000)
  await page.goto('/')
  await page.getByLabel('Source song', { exact: true }).setInputFiles(wave('gpu-example.wav', 2))
  await page.getByRole('button', { name: 'Separate song' }).click()
  await expect(page.getByRole('status')).toContainText('Saved to library', { timeout: 90000 })
  await expect(page.locator('summary').filter({ hasText: 'gpu-example' })).toBeVisible()
  await expect(page.getByText('0 stems', { exact: true })).toBeVisible()
})
