import { expect, test } from '@playwright/test'
import { wave } from './wave'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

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

test('imports stems, assigns unknown names and keeps the timeline empty', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Files to import into library').setInputFiles([wave('lead.wav', 1), wave('drums.wav', 1)])
  await page.getByLabel('Song name', { exact: true }).fill('My imported song')
  await page.getByLabel('Import type for lead.wav').selectOption('Vocals')
  await page.getByRole('button', { name: 'Import to library' }).click()
  await expect(page.getByRole('status')).toContainText('Imported My imported song')
  await page.locator('summary').filter({ hasText: 'My imported song' }).click()
  await expect(page.getByLabel('Select vocals.wav').last()).toBeVisible()
  await expect(page.getByLabel('Select drums.wav')).toBeVisible()
  await expect(page.getByText('0 stems', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('My imported song')).toBeVisible()
})

test('identifies an unfamiliar existing stem and adds it with the chosen type', async ({ page }) => {
  const root = process.env.SHENANIGANZ_LIBRARY_TEST_ROOT
  if (!root) throw new Error('Missing isolated library root')
  const folder = join(root, 'Manual assignment')
  await mkdir(folder)
  await writeFile(join(folder, 'lead.wav'), wave('lead.wav', 1).buffer)
  try {
    await page.goto('/')
    await page.getByText('Manual assignment').click()
    await page.getByLabel('Stem type for lead.wav').selectOption('Vocals')
    await page.getByRole('button', { name: 'Save type' }).click()
    await expect(page.getByLabel('Select lead.wav')).toBeVisible()
    await page.getByRole('button', { name: 'Add all stems from Manual assignment' }).click()
    await expect(page.getByText('Vocals', { exact: true })).toBeVisible()
  } finally { await rm(folder, { recursive: true, force: true }) }
})

test('keeps usable stems when another imported WAV is invalid', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Files to import into library').setInputFiles([
    wave('vocals.wav', 1), { name: 'bass.wav', mimeType: 'audio/wav', buffer: Buffer.from('not audio') },
  ])
  await page.getByLabel('Song name', { exact: true }).fill('Partial import')
  await page.getByRole('button', { name: 'Import to library' }).click()
  await expect(page.getByRole('status')).toContainText('Could not import: bass.wav')
  await page.locator('summary').filter({ hasText: 'Partial import' }).click()
  await expect(page.locator('details').filter({ hasText: 'Partial import' }).getByLabel('Select vocals.wav')).toBeVisible()
})

test('imports a folder without changing its source files', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'stem-source-'))
  const folder = join(root, 'Folder song')
  await mkdir(folder)
  await writeFile(join(folder, 'bass.wav'), wave('bass.wav', 1).buffer)
  try {
    await page.goto('/')
    await page.getByLabel('Folder to import into library').setInputFiles(folder)
    await expect(page.getByLabel('Song name', { exact: true })).toHaveValue('Folder song')
    await page.getByRole('button', { name: 'Import to library' }).click()
    await expect(page.getByRole('status')).toContainText('Imported Folder song')
    await expect(page.locator('summary').filter({ hasText: 'Folder song' })).toBeVisible()
  } finally { await rm(root, { recursive: true, force: true }) }
})
