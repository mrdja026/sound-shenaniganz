import { expect, test } from '@playwright/test'
import { wave } from './wave'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

let previousStore: { version: number, active: string, workspaces: unknown[], revision?: number }
test.beforeEach(async ({ request }, info) => {
  if (info.title.startsWith('a workspace keeps a missing passage')) previousStore = await (await request.get('/api/workspaces', { headers: { 'X-Stem-Request': '1' } })).json()
})
test.afterEach(async ({ page, request }, info) => {
  if (!info.title.startsWith('a workspace keeps a missing passage')) return
  await page.close()
  const headers = { 'X-Stem-Request': '1' }
  const current = await (await request.get('/api/workspaces', { headers })).json()
  const id = randomUUID()
  const original = previousStore.workspaces.length ? previousStore : { version: 1, active: id, workspaces: [{ id, name: 'Untitled workspace', stems: [] }] }
  expect((await request.put('/api/workspaces', { headers, data: { ...original, revision: current.revision ?? 0 } })).ok()).toBeTruthy()
})

test('a workspace keeps a missing passage visible while the other stem remains usable', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Files to import into library').setInputFiles([wave('vocals.wav', 2), wave('drums.wav', 2)])
  await page.getByLabel('Song name', { exact: true }).fill('Partially missing workspace')
  await page.getByRole('button', { name: 'Import to library' }).click()
  await expect(page.getByRole('status')).toContainText('Imported Partially missing workspace')
  await page.locator('summary').filter({ hasText: 'Partially missing workspace' }).click()
  await page.getByRole('button', { name: 'Add all stems from Partially missing workspace' }).click()
  await expect(page.getByRole('button', { name: 'Mute Partially missing workspace drums.wav' })).toBeVisible()
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' }).getByText('Saved', { exact: true })).toBeVisible()
  await rm(join(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!, 'Partially missing workspace', 'vocals.wav'))
  await page.reload()
  await expect(page.locator('.identity').filter({ hasText: 'Missing: vocals.wav' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mute Partially missing workspace drums.wav' })).toBeVisible()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
})

test('a saved workspace restores an edited library stem after reload', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Files to import into library').setInputFiles(wave('vocals.wav', 2))
  await page.getByLabel('Song name', { exact: true }).fill('Workspace test song')
  await page.getByRole('button', { name: 'Import to library' }).click()
  await expect(page.getByRole('status')).toContainText('Imported Workspace test song')
  await page.locator('summary').filter({ hasText: 'Workspace test song' }).click()
  await page.getByRole('button', { name: 'Add all stems from Workspace test song' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Clip source start').fill('0.5')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' }).getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(editor.getByLabel('Clip source start')).toHaveValue('0.5')
  await editor.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Save as' }).click()
  const saveAs = page.getByRole('dialog', { name: 'Save workspace as' })
  await saveAs.getByLabel('Workspace name').fill('Alternate mix')
  await saveAs.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByLabel('Choose workspace')).toHaveValue(/.+/)
  await expect(page.getByLabel('Choose workspace').locator('option')).toHaveCount(2)
  await page.getByLabel('Choose workspace').selectOption({ label: 'Untitled workspace' })
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(editor.getByLabel('Clip source start')).toHaveValue('0.5')
  await editor.getByLabel('Clip source start').fill('0.7')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByRole('region', { name: 'Workspace' }).getByText('Unsaved changes', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Workspace' }).getByText('Saved', { exact: true })).toBeVisible({ timeout: 15000 })
  await page.reload()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(editor.getByLabel('Clip source start')).toHaveValue('0.7')
  await editor.getByRole('button', { name: 'Cancel' }).click()
  await page.getByLabel('Choose workspace').selectOption({ label: 'Alternate mix' })
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(editor.getByLabel('Clip source start')).toHaveValue('0.5')
  await editor.getByRole('button', { name: 'Cancel' }).click()
  await page.getByLabel('Choose workspace').selectOption({ label: 'Untitled workspace' })
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Untitled workspace')
  await page.route('**/api/workspaces', route => route.request().method() === 'PUT'
    ? route.fulfill({ status: 500, body: 'Disk full' }) : route.continue())
  await page.getByLabel('Choose workspace').selectOption({ label: 'Alternate mix' })
  await expect(page.getByRole('region', { name: 'Workspace' }).getByText(/Could not open workspace:.*Disk full/)).toBeVisible()
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Untitled workspace')
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(editor.getByLabel('Clip source start')).toHaveValue('0.7')
})

test('imports a directly added stem without losing its arrangement', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(wave('direct.wav', 2))
  const naming = page.getByRole('dialog', { name: 'Name source song' })
  await naming.getByLabel('Song name').fill('Direct workspace song')
  await naming.getByRole('button', { name: 'Add stems' }).click()
  await page.getByRole('button', { name: 'Select passage 1 direct.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage direct.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip direct.wav' })
  await editor.getByLabel('Clip source start').fill('0.4')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await page.getByRole('button', { name: 'Import timeline files to library' }).click()
  await expect(page.getByRole('button', { name: 'Import timeline files to library' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' }).getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Select passage 1 direct.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage direct.wav' }).click()
  await expect(editor.getByLabel('Clip source start')).toHaveValue('0.4')
})

test('a missing stem does not prevent opening a different workspace', async ({ page, request }) => {
  const headers = { 'X-Stem-Request': '1' }
  const store = await (await request.get('/api/workspaces', { headers })).json()
  const missingId = randomUUID(), emptyId = randomUUID()
  store.active = missingId
  store.workspaces.push({ id: missingId, name: 'Missing recovery', stems: [{ id: 'missing', name: 'missing.wav', sound: 'Vocals', volume: 1, muted: false, solo: false,
    librarySongId: randomUUID(), libraryStemId: randomUUID(), song: { id: 'missing-song', name: 'Missing song', color: '#ffffff', offset: 0 } }] })
  store.workspaces.push({ id: emptyId, name: 'Empty recovery', stems: [] })
  store.revision ??= 0
  expect((await request.put('/api/workspaces', { headers, data: store })).ok()).toBeTruthy()
  await page.goto('/')
  await expect(page.getByText('Missing: missing.wav')).toBeVisible()
  await page.getByLabel('Choose workspace').selectOption({ label: 'Empty recovery' })
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Empty recovery')
  const after = await (await request.get('/api/workspaces', { headers })).json()
  expect(after.workspaces.find((item: { id: string }) => item.id === missingId).stems).toHaveLength(1)
})

test('switching waits for a pending save and preserves an edit made during it', async ({ page }) => {
  await page.goto('/')
  page.on('dialog', dialog => dialog.accept())
  await page.getByLabel('Files to import into library').setInputFiles(wave('vocals.wav', 2))
  await page.getByLabel('Song name', { exact: true }).fill('Concurrent workspace song')
  await page.getByRole('button', { name: 'Import to library' }).click()
  await expect(page.getByRole('status')).toContainText('Imported Concurrent workspace song')
  await page.locator('summary').filter({ hasText: 'Concurrent workspace song' }).click()
  await page.getByRole('button', { name: 'Add all stems from Concurrent workspace song' }).click()
  await expect(page.getByRole('button', { name: 'Edit passage vocals.wav' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' }).getByText('Saved', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save as' }).click()
  const saveAs = page.getByRole('dialog', { name: 'Save workspace as' })
  await saveAs.getByLabel('Workspace name').fill('Concurrent copy')
  await saveAs.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Concurrent copy')
  const edit = page.getByRole('button', { name: 'Edit passage vocals.wav' }).last()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await edit.click(); await editor.getByLabel('Clip source start').fill('0.5'); await editor.getByRole('button', { name: 'Apply' }).click()
  let release!: () => void, started!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const requested = new Promise<void>(resolve => { started = resolve })
  let delayed = false
  await page.route('**/api/workspaces', async route => {
    if (route.request().method() === 'PUT' && !delayed) { delayed = true; started(); await gate }
    await route.continue()
  })
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await requested
  await edit.click(); await editor.getByLabel('Clip source start').fill('0'); await editor.getByRole('button', { name: 'Apply' }).click()
  await page.getByLabel('Choose workspace').selectOption({ label: 'Untitled workspace' })
  release()
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Untitled workspace')
  await page.getByLabel('Choose workspace').selectOption({ label: 'Concurrent copy' })
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Concurrent copy')
  await edit.click()
  await expect(editor.getByLabel('Clip source start')).toHaveValue('0')
})

test('a workspace cannot switch while a library stem is still loading', async ({ page, request }) => {
  const headers = { 'X-Stem-Request': '1' }
  const store = await (await request.get('/api/workspaces', { headers })).json()
  const cleanId = randomUUID()
  store.workspaces.push({ id: cleanId, name: 'Slow clean', stems: [] })
  store.active = cleanId; store.revision ??= 0
  expect((await request.put('/api/workspaces', { headers, data: store })).ok()).toBeTruthy()
  await page.route('**/api/library', route => route.fulfill({ json: { songs: [{ id: randomUUID(), name: 'Slow song', stems: [{ id: randomUUID(), name: 'slow.wav', kind: 'Vocals' }] }] } }))
  let release!: () => void, started!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const requested = new Promise<void>(resolve => { started = resolve })
  await page.route('**/api/library/stems/*', async route => { started(); await gate; await route.fulfill({ contentType: 'audio/wav', body: wave('slow.wav', 2).buffer }) })
  try {
    await page.goto('/')
    await page.getByRole('button', { name: 'New workspace' }).click()
    const dialog = page.getByRole('dialog', { name: 'New workspace' })
    await dialog.getByLabel('Workspace name').fill('Slow target')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Slow target')
    await page.getByText('Slow song').click()
    await page.getByRole('button', { name: 'Add all stems from Slow song' }).click()
    await requested
    await page.getByLabel('Choose workspace').selectOption({ label: 'Slow clean' })
    await expect(page.getByText('Wait for audio processing to finish before switching workspaces.')).toBeVisible()
    await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Slow target')
    release()
    await expect(page.getByRole('button', { name: 'Edit passage slow.wav' })).toBeVisible()
  } finally { release() }
})
