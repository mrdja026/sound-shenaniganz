import { expect, test } from '@playwright/test'
import { createHash, randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { wave } from './wave'

const headers = { 'X-Stem-Request': '1' }
let previousStore: { version: number, active: string, workspaces: unknown[], revision?: number }

test.beforeEach(async ({ request }) => { previousStore = await (await request.get('/api/workspaces', { headers })).json() })
test.afterEach(async ({ page, request }) => {
  await page.close()
  const current = await (await request.get('/api/workspaces', { headers })).json()
  const id = randomUUID()
  const original = previousStore.workspaces.length ? previousStore : { version: 1, active: id, workspaces: [{ id, name: 'Untitled workspace', stems: [] }] }
  expect((await request.put('/api/workspaces', { headers, data: { ...original, revision: current.revision ?? 0 } })).ok()).toBeTruthy()
})

test('an unavailable library entry keeps other tracks usable and survives saving', async ({ page, request }) => {
  await page.goto('/')
  await page.getByLabel('Files to import into library').setInputFiles(wave('drums.wav', 4))
  await page.getByLabel('Song name', { exact: true }).fill('Missing index song')
  await page.getByRole('button', { name: 'Import to library' }).click()
  await expect(page.getByRole('status')).toContainText('Imported Missing index song')
  await page.locator('summary').filter({ hasText: 'Missing index song' }).click()
  await page.getByRole('button', { name: 'Add all stems from Missing index song' }).click()
  await expect(page.getByRole('button', { name: 'Mute Missing index song drums.wav' })).toBeVisible()
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  const store = await (await request.get('/api/workspaces', { headers })).json()
  const workspace = store.workspaces.find((item: { id: string }) => item.id === store.active)
  const missing = { ...workspace.stems[0], id: 'stem-9999', name: 'missing.wav', libraryStemId: randomUUID(), clips: [{ start: 6, sourceStart: 1, sourceEnd: 3 }] }
  workspace.stems.push(missing)
  delete workspace.sourceFingerprints
  expect((await request.put('/api/workspaces', { headers, data: store })).ok()).toBeTruthy()
  await page.reload()
  await expect(page.getByText('Missing: missing.wav')).toBeVisible()
  await expect(page.getByLabel('Unavailable passage missing.wav, source 1 to 3 seconds')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mute Missing index song drums.wav' })).toBeEnabled()
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  await page.reload()
  await expect(page.getByText('Missing: missing.wav')).toBeVisible()
  await page.getByLabel('Files to import into library').setInputFiles(wave('bass.wav', 2))
  await page.getByLabel('Song name', { exact: true }).fill('After missing entry')
  await page.getByRole('button', { name: 'Import to library' }).click()
  await expect(page.getByRole('status')).toContainText('Imported After missing entry')
  await page.locator('summary').filter({ hasText: 'After missing entry' }).click()
  await page.getByRole('button', { name: 'Add all stems from After missing entry' }).click()
  await expect(page.getByRole('button', { name: 'Mute After missing entry bass.wav' })).toBeVisible()
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  const after = await (await request.get('/api/workspaces', { headers })).json()
  const savedStems = after.workspaces.find((item: { id: string }) => item.id === after.active).stems
  expect(savedStems.find((stem: { id: string }) => stem.id === missing.id).clips).toEqual(missing.clips)
  expect(new Set(savedStems.map((stem: { id: string }) => stem.id)).size).toBe(savedStems.length)
})

test('resolving an unknown passage rejects audio replaced after confirmation', async ({ page, request }) => {
  const songName = 'Raced unknown passage'
  await page.goto('/')
  await page.getByLabel('Files to import into library').setInputFiles(wave('vocals.wav', 4))
  await page.getByLabel('Song name', { exact: true }).fill(songName)
  await page.getByRole('button', { name: 'Import to library' }).click()
  await expect(page.getByRole('status')).toContainText('Imported ' + songName)
  await page.locator('summary').filter({ hasText: songName }).click()
  await page.getByRole('button', { name: 'Add all stems from ' + songName }).click()
  await expect(page.getByRole('button', { name: 'Edit passage vocals.wav' })).toBeVisible()
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  const store = await (await request.get('/api/workspaces', { headers })).json()
  const saved = store.workspaces.find((item: { id: string }) => item.id === store.active)
  const vocal = saved.stems.find((stem: { name: string }) => stem.name === 'vocals.wav')
  delete vocal.clips
  delete vocal.sourceDuration
  delete saved.sourceFingerprints
  expect((await request.put('/api/workspaces', { headers, data: store })).ok()).toBeTruthy()
  await rm(join(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!, songName, 'vocals.wav'))
  await page.reload()
  await expect(page.locator('.identity').filter({ hasText: 'Missing: vocals.wav' })).toBeVisible()
  const card = page.locator('details.library-song').filter({ hasText: songName })
  await card.locator('summary').click()
  page.once('dialog', dialog => dialog.accept())
  await card.getByLabel('Relink vocals.wav').setInputFiles(wave('first.wav', 2))
  await expect(card.getByLabel('Select vocals.wav')).toBeEnabled()
  await page.reload()
  await expect(page.getByText('Original passage duration unknown: vocals.wav')).toBeVisible()
  let replaced = false
  await page.route('**/api/workspaces', async route => {
    if (!replaced && route.request().method() === 'PUT' && route.request().headers()['x-expected-library-stem']) {
      replaced = true
      const library = await (await request.get('/api/library', { headers })).json()
      const current = library.songs.find((song: { name: string }) => song.name === songName).stems[0]
      const revision = (await (await request.get('/api/workspaces', { headers })).json()).revision
      const second = wave('second.wav', 3).buffer
      const relink = await request.post('/api/library/relink/' + current.id, { headers: { ...headers, 'X-Confirm-Relink': '1', 'X-Allow-Replacement': '1',
        'X-Expected-Original': current.contentHash, 'X-Replacement-Hash': createHash('sha256').update(second).digest('hex'), 'X-Workspace-Revision': String(revision) }, data: second })
      expect(relink.status()).toBe(204)
    }
    await route.continue()
  })
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Use full replacement for vocals.wav' }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Replacement audio changed since confirmation')
  expect(replaced).toBe(true)
  const after = await (await request.get('/api/workspaces', { headers })).json()
  const preserved = after.workspaces.find((item: { id: string }) => item.id === after.active).stems.find((stem: { id: string }) => stem.id === vocal.id)
  expect(preserved.clips).toBeUndefined()
  expect(preserved.sourceDuration).toBeUndefined()
})
