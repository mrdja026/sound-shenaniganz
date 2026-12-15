import { expect, test } from '@playwright/test'
import { wave } from './wave'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

test('browse a library and add only the selected stems once', async ({ page }) => {
  await page.route('**/api/library', route => route.fulfill({ json: { songs: [
    { id: 'one', name: 'First song', stems: [
      { id: 'vocals', name: 'vocals.wav' }, { id: 'drums', name: 'drums.wav' },
    ] },
    { id: 'two', name: 'Second song', stems: [{ id: 'bass', name: 'bass.wav' }] },
  ] } }))
  await page.route('**/api/library/stems/*', route => route.fulfill({
    contentType: 'audio/wav', body: wave('stem.wav', 1).buffer,
  }))
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Library' })).toBeVisible()
  await page.getByLabel('Search library').fill('First')
  await expect(page.getByText('Second song')).toHaveCount(0)
  await page.getByText('First song').click()
  await page.getByLabel('Select vocals.wav').check()
  await page.getByRole('button', { name: 'Add selected stems from First song' }).click()
  await expect(page.getByText('1 stem', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Add all stems from First song' }).click()
  await expect(page.getByText('2 stems', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('First song')).toBeVisible()
  await expect(page.getByText('0 stems', { exact: true })).toBeVisible()
})

test('discovers a real library song and plays its stem', async ({ page }) => {
  const root = process.env.SHENANIGANZ_LIBRARY_TEST_ROOT
  if (!root) throw new Error('Missing isolated library root')
  const song = join(root, 'Library integration song')
  await mkdir(song)
  await writeFile(join(song, 'vocals.wav'), wave('vocals.wav', 1).buffer)
  try {
    await page.goto('/')
    await page.getByText('Library integration song').click()
    await page.getByRole('button', { name: 'Add all stems from Library integration song' }).click()
    await expect(page.getByText('1 stem', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
    await page.reload()
    await expect(page.getByText('Library integration song')).toBeVisible()
    await expect(page.getByText('0 stems', { exact: true })).toBeVisible()
  } finally {
    await rm(song, { recursive: true, force: true })
  }
})
