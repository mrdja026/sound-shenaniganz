import { expect, test, type Dialog, type Page } from '@playwright/test'
import { access, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { wave } from './wave'

let previousStore: { version: number, active: string, workspaces: unknown[], revision?: number }

test.beforeEach(async ({ request }) => {
  const headers = { 'X-Stem-Request': '1' }
  const response = await request.get('/api/workspaces', { headers })
  expect(response.ok()).toBeTruthy()
  previousStore = await response.json()
})

test.afterEach(async ({ page, request }) => {
  // The server is created with a fresh temporary library by tests/server.ts. Close
  // the page first so autosave cannot race restoration of that test-only store.
  await page.close()
  const headers = { 'X-Stem-Request': '1' }
  const current = await (await request.get('/api/workspaces', { headers })).json()
  const id = randomUUID()
  const original = previousStore.workspaces.length ? previousStore : {
    version: 1, active: id, workspaces: [{ id, name: 'Untitled workspace', stems: [] }],
  }
  const restored = await request.put('/api/workspaces', {
    headers, data: { ...original, revision: current.revision ?? 0 },
  })
  expect(restored.ok()).toBeTruthy()
})

async function namedWorkspace(page: Page, name: string, copy = false) {
  await page.getByRole('button', { name: copy ? 'Save as' : 'New workspace', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: copy ? 'Save workspace as' : 'New workspace' })
  await dialog.getByLabel('Workspace name').fill(name)
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText(name)
}

async function importSong(page: Page, name: string) {
  const acceptDuplicate = (dialog: Dialog) => dialog.accept()
  page.on('dialog', acceptDuplicate)
  await page.getByLabel('Files to import into library').setInputFiles([wave('vocals.wav', 4), wave('drums.wav', 4)])
  await page.getByLabel('Song name', { exact: true }).fill(name)
  await page.getByRole('button', { name: 'Import to library' }).click()
  await expect(page.getByRole('status')).toContainText('Imported ' + name)
  page.off('dialog', acceptDuplicate)
  await page.locator('summary').filter({ hasText: name }).click()
  await page.getByRole('button', { name: 'Add all stems from ' + name }).click()
}

async function editVocal(page: Page, sourceStart: string, sourceEnd: string, timelineStart?: string) {
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Clip source start').fill(sourceStart)
  await editor.getByLabel('Clip source end').fill(sourceEnd)
  if (timelineStart) await editor.getByLabel('Clip timeline start').fill(timelineStart)
  await editor.getByRole('button', { name: 'Apply' }).click()
}

async function save(page: Page) {
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' }).getByText('Saved', { exact: true })).toBeVisible()
}

test('an identical relink repairs the shared stem without losing either workspace arrangement', async ({ page }) => {
  const song = 'Shared recovery song'
  const folder = join(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!, song)
  const original = wave('vocals.wav', 4)
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: async () => (await navigator.storage.getDirectory()).getFileHandle('recovery-test.wav', { create: true }) }))
  await page.goto('/')
  await namedWorkspace(page, 'Shared recovery original')
  await importSong(page, song)
  const snap = page.getByRole('button', { name: 'Snap offsets to beat grid' })
  if (await snap.isEnabled() && await snap.getAttribute('aria-pressed') === 'true') await snap.click()
  await editVocal(page, '0.5', '3')
  await save(page)
  await namedWorkspace(page, 'Shared recovery copy', true)
  await editVocal(page, '1', '3.5')
  await save(page)

  await rm(join(folder, 'vocals.wav'))
  await page.reload()
  await expect(page.locator('.identity').filter({ hasText: 'Missing: vocals.wav' })).toBeVisible()
  await page.getByRole('button', { name: 'Select passage 1 drums.wav' }).click()
  await expect(page.getByRole('button', { name: 'Edit passage drums.wav' })).toBeVisible()
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Saved recovery-test.wav.')).toBeAttached()
  const peak = await page.evaluate(async () => {
    const file = await (await (await navigator.storage.getDirectory()).getFileHandle('recovery-test.wav')).getFile()
    const bytes = new DataView(await file.arrayBuffer())
    const rate = bytes.getUint32(24, true)
    return Math.max(...Array.from({ length: 100 }, (_, i) => Math.abs(bytes.getFloat32(44 + (Math.round(rate * 0.25) + i) * 8, true))))
  })
  expect(peak).toBeGreaterThan(0.1)
  const card = page.locator('details.library-song').filter({ hasText: song })
  await card.locator('summary').click()
  const bpm = card.getByLabel('Library BPM correction for ' + song)
  await expect(bpm).toBeVisible()
  const correction = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/api/library/songs/'))
  await bpm.fill('123')
  await bpm.blur()
  expect((await correction).ok()).toBeTruthy()
  await save(page)
  await page.reload()
  await expect(page.locator('.identity').filter({ hasText: 'Missing: vocals.wav' })).toBeVisible()
  await card.locator('summary').click()
  await page.route('**/api/library/relink/*', route => route.fulfill({ status: 500, body: 'Replacement storage unavailable' }))
  page.once('dialog', dialog => dialog.accept())
  await card.getByLabel('Relink vocals.wav').setInputFiles(original)
  await expect(page.getByRole('alert').filter({ hasText: 'Replacement storage unavailable' })).toBeVisible()
  expect(await access(join(folder, 'vocals.wav')).then(() => true, () => false)).toBe(false)
  expect(await readFile(join(folder, 'drums.wav'))).toEqual(wave('drums.wav', 4).buffer)
  await page.unroute('**/api/library/relink/*')
  page.once('dialog', dialog => dialog.accept())
  await card.getByLabel('Relink vocals.wav').setInputFiles(original)
  await expect(card.getByLabel('Select vocals.wav')).toBeEnabled()
  expect(await readFile(join(folder, 'vocals.wav'))).toEqual(original.buffer)
  await page.reload()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await expect(editor.getByLabel('Clip source start')).toHaveValue('1')
  await expect(editor.getByLabel('Clip source end')).toHaveValue('3.5')
  await editor.getByRole('button', { name: 'Cancel' }).click()
  await page.getByLabel('Choose workspace').selectOption({ label: 'Shared recovery original' })
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(editor.getByLabel('Clip source start')).toHaveValue('0.5')
  await expect(editor.getByLabel('Clip source end')).toHaveValue('3')
})

test('a shorter replacement requires confirmation and preserves unavailable passages across workspaces', async ({ page }) => {
  const song = 'Short replacement song'
  const folder = join(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!, song)
  const replacement = wave('replacement.wav', 1)
  await page.goto('/')
  await namedWorkspace(page, 'Short replacement original')
  await importSong(page, song)
  const snap = page.getByRole('button', { name: 'Snap offsets to beat grid' })
  if (await snap.isEnabled() && await snap.getAttribute('aria-pressed') === 'true') await snap.click()
  await editVocal(page, '2', '3', '8')
  await save(page)
  await namedWorkspace(page, 'Short replacement copy', true)
  await rm(join(folder, 'vocals.wav'))
  await page.reload()
  await expect(page.locator('.identity').filter({ hasText: 'Missing: vocals.wav' })).toBeVisible()
  const card = page.locator('details.library-song').filter({ hasText: song })
  await card.locator('summary').click()
  const declined = new Promise<string>(resolve => page.once('dialog', async dialog => {
    const message = dialog.message()
    await dialog.dismiss()
    resolve(message)
  }))
  await card.getByLabel('Relink vocals.wav').setInputFiles(replacement)
  const prompt = await declined
  expect(prompt).toContain('Short replacement original')
  expect(prompt).toContain('Short replacement copy')
  expect(prompt).toContain('1')
  expect(await access(join(folder, 'vocals.wav')).then(() => true, () => false)).toBe(false)
  expect(await readFile(join(folder, 'drums.wav'))).toEqual(wave('drums.wav', 4).buffer)

  page.once('dialog', dialog => dialog.accept())
  await card.getByLabel('Relink vocals.wav').setInputFiles(replacement)
  await expect(card.getByLabel('Select vocals.wav')).toBeEnabled()
  await page.reload()
  await expect(page.getByLabel('Unavailable passage vocals.wav, source 2 to 3 seconds')).toBeVisible()
  await expect(page.getByLabel('Seek', { exact: true })).toHaveAttribute('max', '9')
  await page.getByRole('button', { name: 'Select passage 1 drums.wav' }).click()
  await expect(page.getByRole('button', { name: 'Edit passage drums.wav' })).toBeVisible()
  await page.getByLabel('Choose workspace').selectOption({ label: 'Short replacement original' })
  await expect(page.getByLabel('Unavailable passage vocals.wav, source 2 to 3 seconds')).toBeVisible()
  expect(await readFile(join(folder, 'drums.wav'))).toEqual(wave('drums.wav', 4).buffer)
})

test('a longer replacement retains the original implicit passage duration', async ({ page }) => {
  const song = 'Long replacement song'
  const folder = join(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!, song)
  await page.goto('/')
  await namedWorkspace(page, 'Long replacement workspace')
  await importSong(page, song)
  await expect(page.getByRole('button', { name: 'Mute Long replacement song vocals.wav' })).toBeVisible()
  await save(page)
  await rm(join(folder, 'vocals.wav'))
  await page.reload()
  await expect(page.locator('.identity').filter({ hasText: 'Missing: vocals.wav' })).toBeVisible()
  const card = page.locator('details.library-song').filter({ hasText: song })
  await card.locator('summary').click()
  page.once('dialog', dialog => dialog.accept())
  await card.getByLabel('Relink vocals.wav').setInputFiles(wave('replacement.wav', 6))
  await expect(card.getByLabel('Select vocals.wav')).toBeEnabled()
  await page.reload()
  await page.getByRole('button', { name: 'Select passage 1 vocals.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(page.getByLabel('Clip source end')).toHaveValue('4')
})

test('a legacy workspace retains an unknown original range after replacing missing audio', async ({ page, request }) => {
  const song = 'Unknown duration song'
  const folder = join(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!, song)
  const headers = { 'X-Stem-Request': '1' }
  await page.goto('/')
  await namedWorkspace(page, 'Unknown duration workspace')
  await importSong(page, song)
  await expect(page.getByRole('button', { name: 'Mute Unknown duration song vocals.wav' })).toBeVisible()
  await save(page)
  await namedWorkspace(page, 'Unknown duration copy', true)
  const store = await (await request.get('/api/workspaces', { headers })).json()
  for (const name of ['Unknown duration workspace', 'Unknown duration copy']) {
    const saved = store.workspaces.find((item: { name: string }) => item.name === name)
    const vocal = saved.stems.find((stem: { name: string }) => stem.name === 'vocals.wav')
    delete vocal.clips
    delete vocal.sourceDuration
  }
  expect((await request.put('/api/workspaces', { headers, data: store })).ok()).toBeTruthy()
  await rm(join(folder, 'vocals.wav'))
  await page.reload()
  await expect(page.locator('.identity').filter({ hasText: 'Missing: vocals.wav' })).toBeVisible()
  const card = page.locator('details.library-song').filter({ hasText: song })
  await card.locator('summary').click()
  page.once('dialog', dialog => dialog.accept())
  await card.getByLabel('Relink vocals.wav').setInputFiles(wave('replacement.wav', 2))
  await expect(card.getByLabel('Select vocals.wav')).toBeEnabled()
  await page.reload()
  await expect(page.getByText('Original passage duration unknown: vocals.wav')).toBeVisible()
  await expect(page.getByText('Passage duration unknown', { exact: true })).toBeVisible()
  const preserved = await (await request.get('/api/workspaces', { headers })).json()
  const preservedVocal = preserved.workspaces.find((item: { id: string }) => item.id === preserved.active).stems.find((stem: { name: string }) => stem.name === 'vocals.wav')
  expect(preservedVocal.clips).toBeUndefined()
  expect(preservedVocal.sourceDuration).toBeUndefined()
  const declined = new Promise<string>(resolve => page.once('dialog', async dialog => { const message = dialog.message(); await dialog.dismiss(); resolve(message) }))
  await page.getByRole('button', { name: 'Use full replacement for vocals.wav' }).click()
  const warning = await declined
  expect(warning).toContain('original passage length')
  expect(warning).toContain('Other workspaces will not be changed')
  await expect(page.getByText('Original passage duration unknown: vocals.wav')).toBeVisible()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Use full replacement for vocals.wav' }).click()
  await expect(page.getByText('Original passage duration unknown: vocals.wav')).toHaveCount(0)
  await page.getByRole('button', { name: 'Select passage 1 vocals.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(page.getByLabel('Clip source end')).toHaveValue('2')
  await page.getByRole('dialog', { name: 'Edit clip vocals.wav' }).getByRole('button', { name: 'Cancel' }).click()
  await page.reload()
  await page.getByRole('button', { name: 'Select passage 1 vocals.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(page.getByLabel('Clip source end')).toHaveValue('2')
  await page.getByRole('dialog', { name: 'Edit clip vocals.wav' }).getByRole('button', { name: 'Cancel' }).click()
  await page.getByLabel('Choose workspace').selectOption({ label: 'Unknown duration workspace' })
  await expect(page.getByText('Original passage duration unknown: vocals.wav')).toBeVisible()
})
