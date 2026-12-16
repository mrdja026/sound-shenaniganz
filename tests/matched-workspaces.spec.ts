import { expect, test, type Page } from '@playwright/test'
import { wave } from './wave'
import { randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

test.afterEach(async ({ request }) => {
  const headers = { 'X-Stem-Request': '1' }
  const store = await (await request.get('/api/workspaces', { headers })).json()
  const id = randomUUID()
  await request.put('/api/workspaces', { headers, data: { version: 1, active: id, revision: store.revision ?? 0, workspaces: [{ id, name: 'Untitled workspace', stems: [] }] } })
})

async function addSong(page: Page, name: string, file: ReturnType<typeof wave>) {
  await page.getByLabel('Add timeline stem files').setInputFiles(file)
  const dialog = page.getByRole('dialog', { name: 'Name source song' })
  await dialog.getByLabel('Song name').fill(name)
  await dialog.getByRole('button', { name: 'Add stems' }).click()
}

async function mockAudio(page: Page, fail: () => boolean = () => false) {
  let tempo = 0
  await page.route('**/api/analyze/**', route => route.fulfill({ json: route.request().url().includes('/tempo')
    ? { bpm: tempo++ === 0 ? 100 : 80, confidence: 0.9, alternatives: [], firstBeat: 0, downbeat: 0, beats: [0], beatConfidence: 0.9, fallback: false }
    : { key: null, confidence: 0, alternatives: [] } }))
  await page.route('**/api/transform/**', route => {
    if (fail()) return route.fulfill({ status: 503, json: { error: 'Processor unavailable' } })
    const input = route.request().postDataBuffer()!
    const rate = input.readUInt32LE(24), channels = input.readUInt16LE(22)
    const target = new URL(route.request().url()).searchParams.get('target_frames')
    const frames = target ? Number(target) : (input.length - 44) / (channels * 4)
    const bytes = Buffer.alloc(44 + frames * channels * 2)
    bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8)
    bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(channels, 22)
    bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * channels * 2, 28)
    bytes.writeUInt16LE(channels * 2, 32); bytes.writeUInt16LE(16, 34)
    bytes.write('data', 36); bytes.writeUInt32LE(bytes.length - 44, 40)
    for (let i = 44; i < bytes.length; i += 2) bytes.writeInt16LE(8192, i)
    return route.fulfill({ contentType: 'audio/wav', body: bytes })
  })
}

async function prepareMatched(page: Page, suffix: string) {
  page.on('dialog', dialog => dialog.accept())
  await page.goto('/')
  await addSong(page, 'Reference ' + suffix, wave('drums.wav', 2))
  await expect(page.getByLabel('Detected BPM Reference ' + suffix)).toHaveText('100.0 BPM')
  await addSong(page, 'Passage ' + suffix, wave('vocals.wav', 5))
  await expect(page.getByLabel('Detected BPM Passage ' + suffix)).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Import timeline files to library' }).click()
  await expect(page.getByRole('button', { name: 'Import timeline files to library' })).toHaveCount(0)
  await page.getByLabel('BPM override for Reference ' + suffix).fill('100')
  await page.getByLabel('BPM override for Passage ' + suffix).fill('80')
  await expect(page.getByLabel('Detected BPM Reference ' + suffix)).toHaveText('100.0 BPM')
  await expect(page.getByLabel('Detected BPM Passage ' + suffix)).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage ' + suffix }).click()
  await expect(page.getByLabel('Tempo match Passage ' + suffix)).toContainText('×1.250')
}

test('a shorter replacement keeps matched passages and unaffected audio intact', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: async () => (await navigator.storage.getDirectory()).getFileHandle('matched-recovery.wav', { create: true }) }))
  await mockAudio(page)
  await prepareMatched(page, 'short replacement')
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('2.5')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await expect(page.getByRole('button', { name: /Select passage \d vocals\.wav/ })).toHaveCount(2)
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')

  await rm(join(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!, 'Passage short replacement', 'vocals.wav'))
  await page.reload()
  await expect(page.locator('.identity').filter({ hasText: 'Missing: vocals.wav' })).toBeVisible()
  const card = page.locator('details.library-song').filter({ hasText: 'Passage short replacement' })
  await card.locator('summary').click()
  await card.getByLabel('Relink vocals.wav').setInputFiles(wave('replacement.wav', 3))
  await expect(card.getByLabel('Select vocals.wav')).toBeEnabled()
  await page.reload()
  await expect(page.getByLabel('Tempo match Passage short replacement')).toContainText('×1.250')
  await expect(page.getByLabel('Unavailable passage vocals.wav, source 2.5 to 5 seconds')).toBeVisible()
  await page.getByRole('button', { name: 'Select passage 1 vocals.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(editor.getByLabel('Clip source start')).toHaveValue('0')
  await expect(editor.getByLabel('Clip source end')).toHaveValue('2.5')
  await editor.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Mute Passage short replacement vocals.wav' }).click()
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Saved matched-recovery.wav.')).toBeAttached()
  const peak = await page.evaluate(async () => {
    const file = await (await (await navigator.storage.getDirectory()).getFileHandle('matched-recovery.wav')).getFile()
    const bytes = new DataView(await file.arrayBuffer())
    const rate = bytes.getUint32(24, true)
    return Math.max(...Array.from({ length: 100 }, (_, i) => Math.abs(bytes.getFloat32(44 + (Math.round(rate * 0.25) + i) * 8, true))))
  })
  expect(peak).toBeGreaterThan(0.1)
})

test('a matched arrangement can be saved, reopened and restored', async ({ page }) => {
  await mockAudio(page)
  await prepareMatched(page, 'roundtrip')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  await page.reload()
  await expect(page.getByLabel('Tempo match Passage roundtrip')).toContainText('×1.250')
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '4')
})

test('undo and redo edits to a matched workspace before saving and reopening', async ({ page }) => {
  await mockAudio(page)
  await prepareMatched(page, 'undo roundtrip')
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('2.5')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  const clips = page.getByRole('button', { name: /Select passage \d vocals\.wav/ })
  await expect(clips).toHaveCount(2)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(clips).toHaveCount(1)
  await expect(page.getByLabel('Tempo match Passage undo roundtrip')).toContainText('×1.250')
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(clips).toHaveCount(2)
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  await page.reload()
  await expect(page.getByLabel('Tempo match Passage undo roundtrip')).toContainText('×1.250')
  await expect(clips).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Redo', exact: true })).toBeDisabled()
})

test('a failed matched-workspace save keeps undo available and allows retry', async ({ page }) => {
  await mockAudio(page)
  await prepareMatched(page, 'undo save failure')
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('2.5')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await page.route('**/api/workspaces', route => route.request().method() === 'PUT' ? route.fulfill({ status: 500, body: 'Disk full' }) : route.continue())
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Disk full')
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByRole('button', { name: /Select passage \d vocals\.wav/ })).toHaveCount(1)
  await page.unroute('**/api/workspaces')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  await page.reload()
  await expect(page.getByLabel('Tempo match Passage undo save failure')).toContainText('×1.250')
  await expect(page.getByRole('button', { name: /Select passage \d vocals\.wav/ })).toHaveCount(1)
})

test('a failed matched-workspace switch preserves undo until a switch succeeds', async ({ page }) => {
  let unavailable = false
  await mockAudio(page, () => unavailable)
  await prepareMatched(page, 'undo switch failure')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  await page.getByRole('button', { name: 'Save as' }).click()
  const copy = page.getByRole('dialog', { name: 'Save workspace as' })
  await copy.getByLabel('Workspace name').fill('Undo matched copy')
  await copy.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Undo matched copy')
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('2.5')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  unavailable = true
  await page.getByLabel('Choose workspace').selectOption({ label: 'Untitled workspace' })
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Processor unavailable')
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Undo matched copy')
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByRole('button', { name: /Select passage \d vocals\.wav/ })).toHaveCount(1)
  unavailable = false
  await page.getByLabel('Choose workspace').selectOption({ label: 'Untitled workspace' })
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Untitled workspace')
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
})

test('a split matched passage is saved even when its original ranges would overlap', async ({ page }) => {
  await mockAudio(page)
  await prepareMatched(page, 'overlap')
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('2.5')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await expect(page.getByRole('button', { name: /Select passage \d vocals\.wav/ })).toHaveCount(2)
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  await page.reload()
  await expect(page.getByLabel('Tempo match Passage overlap')).toContainText('×1.250')
  await expect(page.getByRole('button', { name: /Select passage \d vocals\.wav/ })).toHaveCount(2)
})

test('failed restoration keeps the saved workspace and succeeds on retry', async ({ page }) => {
  let unavailable = false
  await mockAudio(page, () => unavailable)
  await prepareMatched(page, 'retry')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  unavailable = true
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Processor unavailable')
  await expect(page.getByText('The saved workspace has not been changed.')).toBeVisible()
  unavailable = false
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByLabel('Tempo match Passage retry')).toContainText('×1.250')
})

test('a changed library file cannot silently replace a saved matched arrangement', async ({ page }) => {
  await mockAudio(page)
  await prepareMatched(page, 'changed')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  const path = join(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!, 'Passage changed', 'vocals.wav')
  const original = await readFile(path)
  const replacement = Buffer.from(original)
  replacement[replacement.length - 1] ^= 1
  await writeFile(path, replacement)
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Library audio changed since this workspace was saved')
  expect(await readFile(path)).toEqual(replacement)
  await writeFile(path, original)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByLabel('Tempo match Passage changed')).toContainText('×1.250')
})

test('reopening rejects audio bytes that differ from both library scans', async ({ page }) => {
  await mockAudio(page)
  await prepareMatched(page, 'changed stream')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  await page.route('**/api/library/stems/*', route => route.fulfill({ contentType: 'audio/wav', body: wave('replacement.wav', 2).buffer }))
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Library audio changed while opening this workspace')
  await page.unroute('**/api/library/stems/*')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByLabel('Tempo match Passage changed stream')).toContainText('×1.250')
})

test('a matched workspace without saved audio identities is not silently reopened', async ({ page, request }) => {
  await mockAudio(page)
  await prepareMatched(page, 'missing identity')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  const headers = { 'X-Stem-Request': '1' }
  const store = await (await request.get('/api/workspaces', { headers })).json()
  delete store.workspaces.find((workspace: { id: string }) => workspace.id === store.active).sourceFingerprints
  expect((await request.put('/api/workspaces', { headers, data: store })).ok()).toBe(true)
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Saved matched audio identity is incomplete')
  const preserved = await (await request.get('/api/workspaces', { headers })).json()
  expect(preserved.workspaces.find((workspace: { id: string }) => workspace.id === preserved.active).stems).toHaveLength(2)
})

test('an unmatched legacy workspace without saved hashes still reopens', async ({ page, request }) => {
  await mockAudio(page)
  await page.goto('/')
  await addSong(page, 'Legacy workspace song', wave('vocals.wav', 2.25))
  await page.getByRole('button', { name: 'Import timeline files to library' }).click()
  await expect(page.getByRole('button', { name: 'Import timeline files to library' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  const headers = { 'X-Stem-Request': '1' }
  const store = await (await request.get('/api/workspaces', { headers })).json()
  const saved = store.workspaces.find((workspace: { id: string }) => workspace.id === store.active)
  delete saved.sourceFingerprints
  for (const stem of saved.stems) delete stem.sourceSampleRate
  expect((await request.put('/api/workspaces', { headers, data: store })).ok()).toBe(true)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Select passage 1 vocals.wav' })).toBeVisible()
})

test('adding an unused library stem does not block reopening a saved match', async ({ page }) => {
  await mockAudio(page)
  await prepareMatched(page, 'unused stem')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  const path = join(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!, 'Passage unused stem', 'guitar.wav')
  await writeFile(path, wave('guitar.wav', 5).buffer)
  await page.reload()
  await expect(page.getByLabel('Tempo match Passage unused stem')).toContainText('×1.250')
})

test('saving refuses audio changed after it was loaded', async ({ page }) => {
  await mockAudio(page)
  await prepareMatched(page, 'before save')
  const path = join(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!, 'Passage before save', 'vocals.wav')
  const original = await readFile(path)
  const replacement = Buffer.from(original)
  replacement[replacement.length - 1] ^= 1
  await writeFile(path, replacement)
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Library audio changed since it was loaded')
  expect(await readFile(path)).toEqual(replacement)
  await writeFile(path, original)
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
})

test('importing a changed direct file does not attach different library audio to the timeline', async ({ page }) => {
  const path = join(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!, 'direct-source.wav')
  const original = wave('direct-source.wav', 2).buffer
  await writeFile(path, original)
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(path)
  const dialog = page.getByRole('dialog', { name: 'Name source song' })
  await dialog.getByLabel('Song name').fill('Changed direct audio')
  await dialog.getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByRole('button', { name: 'Import timeline files to library' })).toBeVisible()
  const replacement = Buffer.from(original)
  replacement[replacement.length - 1] ^= 1
  await writeFile(path, replacement)
  await page.getByRole('button', { name: 'Import timeline files to library' }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Import failed')
  await expect(page.getByRole('button', { name: 'Import timeline files to library' })).toBeVisible()
  expect(await readFile(path)).toEqual(replacement)
})

test('matched export is the same after restoring the workspace', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: async () => {
    const root = await navigator.storage.getDirectory()
    return root.getFileHandle(localStorage.getItem('export-name') || 'before.wav', { create: true })
  } }))
  await mockAudio(page)
  await prepareMatched(page, 'export')
  await page.getByRole('button', { name: 'Mute Reference export drums.wav' }).click()
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Saved before.wav.')).toBeAttached()
  await page.evaluate(() => localStorage.setItem('export-name', 'after.wav'))
  await page.reload()
  await expect(page.getByLabel('Tempo match Passage export')).toContainText('×1.250')
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Saved after.wav.')).toBeAttached()
  const equal = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const before = new Uint8Array(await (await (await root.getFileHandle('before.wav')).getFile()).arrayBuffer())
    const after = new Uint8Array(await (await (await root.getFileHandle('after.wav')).getFile()).arrayBuffer())
    return before.length === after.length && before.every((value, index) => value === after[index])
  })
  expect(equal).toBe(true)
})

test('tempo and key decisions survive restart and recompute together', async ({ page }) => {
  await mockAudio(page)
  await prepareMatched(page, 'key')
  await page.getByLabel('Key override for Reference key').selectOption('C major')
  await page.getByLabel('Key override for Passage key').selectOption('C minor')
  await expect(page.getByLabel('Detected key Reference key')).toContainText('C major')
  await expect(page.getByLabel('Detected key Passage key')).toContainText('C minor')
  await page.getByRole('button', { name: 'Shift Passage key whole song except Drums -3 st to C major' }).click()
  await expect(page.getByLabel('Key match Passage key')).toContainText('-3')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  await page.reload()
  await expect(page.getByLabel('Tempo match Passage key')).toContainText('×1.250')
  await expect(page.getByLabel('Key match Passage key')).toContainText('-3')
  await expect(page.getByLabel('Detected key Reference key')).toContainText('C major')
  await expect(page.getByLabel('Detected key Passage key')).toContainText('C minor')
})

test('changed library analysis does not silently replace saved matching decisions', async ({ page }) => {
  let changed = false
  await mockAudio(page)
  await page.route('**/api/library', async route => {
    try {
    const response = await route.fetch()
    const data = await response.json() as { songs: { name: string, analysis?: { manualBpm?: number } }[] }
    if (changed) {
      const reference = data.songs.find(song => song.name === 'Reference analysis')
      if (reference?.analysis) reference.analysis.manualBpm = 140
    }
    await route.fulfill({ response, json: data })
    } catch (error) { if (!(error instanceof Error) || !/disposed|closed|interrupted/i.test(error.message)) throw error }
  })
  await prepareMatched(page, 'analysis')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  changed = true
  await page.reload()
  await expect(page.getByLabel('Tempo match Passage analysis')).toContainText('×1.250')
  await expect(page.getByLabel('Detected BPM Reference analysis')).toHaveText('100.0 BPM')
  await expect(page.getByRole('alert').filter({ hasText: 'Library analysis has changed' })).toBeVisible()
})

test('correcting an unrelated song does not discard restored matching decisions', async ({ page }) => {
  let changed = false
  await mockAudio(page)
  await page.route('**/api/library', async route => {
    try {
    const response = await route.fetch()
    const data = await response.json() as { songs: { name: string, analysis?: { manualBpm?: number } }[] }
    if (changed) {
      const reference = data.songs.find(song => song.name === 'Reference unrelated')
      if (reference?.analysis) reference.analysis.manualBpm = 140
    }
    await route.fulfill({ response, json: data })
    } catch (error) { if (!(error instanceof Error) || !/disposed|closed|interrupted/i.test(error.message)) throw error }
  })
  await prepareMatched(page, 'unrelated')
  await addSong(page, 'Third unrelated', wave('guitar.wav', 3))
  await page.getByRole('button', { name: 'Import timeline files to library' }).click()
  await expect(page.getByRole('button', { name: 'Import timeline files to library' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  changed = true
  await page.reload()
  await expect(page.getByRole('alert').filter({ hasText: 'Library analysis has changed' })).toBeVisible()
  await page.getByLabel('BPM override for Third unrelated').fill('110')
  await expect(page.getByLabel('Detected BPM Third unrelated')).toHaveText('110.0 BPM')
  await expect(page.getByLabel('Detected BPM Reference unrelated')).toHaveText('100.0 BPM')
  await expect(page.getByLabel('Tempo match Passage unrelated')).toContainText('×1.250')
})

test('an unrelated saved manual correction survives a later library correction', async ({ page }) => {
  let changed = false
  await mockAudio(page)
  await page.route('**/api/library', async route => {
    try {
      const response = await route.fetch()
      const data = await response.json() as { songs: { name: string, analysis?: { manualBpm?: number } }[] }
      if (changed) {
        const song = data.songs.find(item => item.name === 'Third manual')
        if (song?.analysis) song.analysis.manualBpm = 140
      }
      await route.fulfill({ response, json: data })
    } catch (error) { if (!(error instanceof Error) || !/disposed|closed|interrupted/i.test(error.message)) throw error }
  })
  await prepareMatched(page, 'manual')
  await addSong(page, 'Third manual', wave('guitar.wav', 3))
  await page.getByRole('button', { name: 'Import timeline files to library' }).click()
  await expect(page.getByRole('button', { name: 'Import timeline files to library' })).toHaveCount(0)
  await page.getByLabel('BPM override for Third manual').fill('110')
  await expect(page.getByLabel('Detected BPM Third manual')).toHaveText('110.0 BPM')
  await expect(async () => {
    await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved', { timeout: 1000 })
  }).toPass({ timeout: 10000 })
  changed = true
  await page.reload()
  await expect(page.getByLabel('Detected BPM Third manual')).toHaveText('110.0 BPM')
  await expect(page.getByRole('alert').filter({ hasText: 'Library analysis has changed' })).toBeVisible()
})

test('changing one restored correction keeps the other saved decision', async ({ page }) => {
  let changed = false
  await mockAudio(page)
  await page.route('**/api/library', async route => {
    try {
      const response = await route.fetch()
      const data = await response.json() as { songs: { name: string, analysis?: { manualBpm?: number, manualKey?: object } }[] }
      if (changed) {
        const song = data.songs.find(item => item.name === 'Third fields')
        if (song?.analysis) { song.analysis.manualBpm = 140; song.analysis.manualKey = { tonic: 'D', mode: 'major', label: 'D major', camelot: '10B', confidence: 1 } }
      }
      await route.fulfill({ response, json: data })
    } catch (error) { if (!(error instanceof Error) || !/disposed|closed|interrupted/i.test(error.message)) throw error }
  })
  await prepareMatched(page, 'fields')
  await addSong(page, 'Third fields', wave('guitar.wav', 3))
  await page.getByRole('button', { name: 'Import timeline files to library' }).click()
  await expect(page.getByRole('button', { name: 'Import timeline files to library' })).toHaveCount(0)
  await page.getByLabel('BPM override for Third fields').fill('110')
  await page.getByLabel('Key override for Third fields').selectOption('C major')
  await expect(page.getByLabel('Detected BPM Third fields')).toHaveText('110.0 BPM')
  await expect(page.getByLabel('Detected key Third fields')).toContainText('C major')
  await expect(async () => {
    await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved', { timeout: 1000 })
  }).toPass({ timeout: 10000 })
  changed = true
  await page.reload()
  await expect(page.getByLabel('Detected BPM Third fields')).toHaveText('110.0 BPM')
  await expect(page.getByLabel('Detected key Third fields')).toContainText('C major')
  let patchAcknowledged = false
  const refreshed = new Promise<void>(resolve => page.on('response', response => {
    if (response.url().includes('/corrections') && response.request().method() === 'PATCH' && response.request().postData()?.includes('F major')) patchAcknowledged = true
    if (patchAcknowledged && response.url().endsWith('/api/library') && response.request().method() === 'GET') resolve()
  }))
  await page.getByLabel('Key override for Third fields').selectOption('F major')
  await refreshed
  await page.locator('details.library-song summary').filter({ hasText: 'Third fields' }).click()
  await expect(page.getByLabel('Library key correction for Third fields')).toHaveValue('D major')
  await expect(page.getByLabel('Detected key Third fields')).toContainText('F major')
  await expect(page.getByLabel('Detected BPM Third fields')).toHaveText('110.0 BPM')
})

test('switch failure preserves the current workspace and succeeds on retry', async ({ page }) => {
  let unavailable = false
  await mockAudio(page, () => unavailable)
  await prepareMatched(page, 'switch')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  await page.getByRole('button', { name: 'New workspace' }).click()
  const dialog = page.getByRole('dialog', { name: 'New workspace' })
  await dialog.getByLabel('Workspace name').fill('Independent switch target')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Independent switch target')
  unavailable = true
  await page.getByLabel('Choose workspace').selectOption({ label: 'Untitled workspace' })
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Processor unavailable')
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Independent switch target')
  unavailable = false
  await page.getByLabel('Choose workspace').selectOption({ label: 'Untitled workspace' })
  await expect(page.getByLabel('Tempo match Passage switch')).toContainText('×1.250')
})

test('a late library correction during switching cannot overwrite saved matching decisions', async ({ page }) => {
  await mockAudio(page)
  await prepareMatched(page, 'late update')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  await page.getByRole('button', { name: 'New workspace' }).click()
  const dialog = page.getByRole('dialog', { name: 'New workspace' })
  await dialog.getByLabel('Workspace name').fill('Late update target')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Late update target')
  await page.getByLabel('Choose workspace').selectOption({ label: 'Untitled workspace' })
  await expect(page.getByLabel('Tempo match Passage late update')).toBeVisible()
  let correctionStarted!: () => void, releaseCorrection!: () => void
  const correction = new Promise<void>(resolve => { correctionStarted = resolve })
  const correctionGate = new Promise<void>(resolve => { releaseCorrection = resolve })
  let switchStarted!: () => void, releaseSwitch!: () => void
  const switching = new Promise<void>(resolve => { switchStarted = resolve })
  const switchGate = new Promise<void>(resolve => { releaseSwitch = resolve })
  await page.route('**/api/library/songs/*/corrections', async route => { correctionStarted(); await correctionGate; await route.continue() })
  await page.route('**/api/workspaces', async route => {
    if (route.request().method() === 'PUT') { switchStarted(); await switchGate }
    await route.continue()
  })
  try {
    await page.locator('details.library-song summary').filter({ hasText: 'Reference late update' }).click()
    const input = page.getByLabel('Library BPM correction for Reference late update')
    await input.fill('140'); await input.blur()
    await correction
    await page.getByLabel('Choose workspace').selectOption({ label: 'Late update target' })
    await switching
    const refreshed = page.waitForResponse(response => response.url().endsWith('/api/library') && response.request().method() === 'GET')
    releaseCorrection()
    await refreshed
    releaseSwitch()
    await expect(page.getByLabel('Choose workspace').locator('option:checked')).toHaveText('Late update target')
    await page.getByLabel('Choose workspace').selectOption({ label: 'Untitled workspace' })
    await expect(page.getByLabel('Tempo match Passage late update')).toContainText('×1.250')
    await expect(page.getByLabel('Detected BPM Reference late update')).toHaveText('100.0 BPM')
    await expect(page.getByRole('alert').filter({ hasText: 'Library analysis has changed' })).toBeVisible()
  } finally { releaseCorrection(); releaseSwitch() }
})

test('closing during restoration cannot overwrite the saved workspace', async ({ page }) => {
  await mockAudio(page)
  await prepareMatched(page, 'closing')
  await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Workspace' })).toContainText('Saved')
  let started!: () => void, release!: () => void
  const requested = new Promise<void>(resolve => { started = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/transform/**', async route => { started(); await gate; await route.fallback() })
  try {
    await page.reload()
    await requested
    await expect(page.getByRole('region', { name: 'Workspace', includeHidden: true })).toContainText('Restoring matched audio')
    const canClose = await page.evaluate(() => (window as unknown as Window & { saveWorkspaceBeforeClose: () => Promise<boolean> }).saveWorkspaceBeforeClose())
    expect(canClose).toBe(false)
    release()
    await expect(page.getByLabel('Tempo match Passage closing')).toContainText('×1.250')
  } finally { release() }
})
