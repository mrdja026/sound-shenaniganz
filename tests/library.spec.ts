import { expect, test } from '@playwright/test'
import { wave } from './wave'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

test.afterEach(async () => {
  const root = process.env.SHENANIGANZ_LIBRARY_TEST_ROOT
  if (!root) return
  for (const name of ['My imported song', 'Partial import', 'Folder song']) {
    await rm(join(root, name), { recursive: true, force: true })
  }
})

test('analyzes every library stem before adding just the vocal to the mix', async ({ page }) => {
  const root = process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!
  const folder = join(root, 'Whole song analysis')
  await mkdir(folder)
  await writeFile(join(folder, 'vocals.wav'), wave('vocals.wav', 1).buffer)
  await writeFile(join(folder, 'drums.wav'), wave('drums.wav', 1).buffer)
  await writeFile(join(folder, 'lead.wav'), wave('lead.wav', 1).buffer)
  const stemRequests: string[] = []
  let tempoUrl = ''
  page.on('request', request => { if (request.url().includes('/api/library/stems/')) stemRequests.push(request.url()) })
  await page.route('**/api/analyze/tempo*', route => { tempoUrl = route.request().url(); return route.fulfill({ json: {
    bpm: 120, confidence: 0.9, alternatives: [], firstBeat: 0.1, downbeat: 0.1, beats: [0.1], beatConfidence: 0.9, fallback: false,
  } }) })
  await page.route('**/api/analyze/key', route => route.fulfill({ json: {
    key: { tonic: 'C', mode: 'major', label: 'C major', camelot: '8B', confidence: 0.9 }, confidence: 0.9, alternatives: [],
  } }))
  try {
    await page.goto('/')
    await page.getByText('Whole song analysis').click()
    const librarySong = page.locator('details.library-song').filter({ hasText: 'Whole song analysis' })
    await expect(librarySong).toContainText('120 BPM')
    await expect(librarySong).toContainText('C major')
    await expect(librarySong).toContainText('Unidentified stems were included')
    expect(stemRequests).toHaveLength(3)
    expect(tempoUrl).not.toContain('fallback=1')
    await page.getByLabel('Library BPM correction for Whole song analysis').fill('126')
    await page.getByLabel('Library BPM correction for Whole song analysis').blur()
    await expect(librarySong).toContainText('126 BPM')
    await page.getByLabel('Library key correction for Whole song analysis').selectOption('D minor')
    await expect(librarySong).toContainText('D minor')
    await page.getByLabel('Select vocals.wav').check()
    await page.getByRole('button', { name: 'Add selected stems from Whole song analysis' }).click()
    await expect(page.getByLabel('Analysis Whole song analysis')).toContainText('126')
    await expect(page.getByLabel('Analysis Whole song analysis')).toContainText('D minor')
    await page.getByLabel('BPM override for Whole song analysis').fill('128')
    await expect(page.getByLabel('Detected BPM Whole song analysis')).toContainText('128')
    await expect(librarySong).toContainText('128 BPM')
    await expect(page.getByLabel('Library BPM correction for Whole song analysis')).toHaveValue('128')
    await page.reload()
    await page.getByText('Whole song analysis').click()
    await expect(librarySong).toContainText('128 BPM')
    await expect(librarySong).toContainText('D minor')
    await writeFile(join(folder, 'guitar.wav'), wave('guitar.wav', 1).buffer)
    await page.reload()
    await page.getByText('Whole song analysis').click()
    await expect(librarySong).toContainText('128 BPM')
    await expect(librarySong).toContainText('D minor')
  } finally { await rm(folder, { recursive: true, force: true }) }
})

test('a failed library analysis remains available for retry', async ({ page }) => {
  const root = process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!
  const folder = join(root, 'Retry library song')
  await mkdir(folder)
  await writeFile(join(folder, 'vocals.wav'), wave('vocals.wav', 1).buffer)
  let failing = true
  await page.route('**/api/analyze/**', async route => {
    if (failing) return route.fulfill({ status: 500, json: { error: 'Analyzer unavailable' } })
    return route.fulfill({ json: route.request().url().includes('/tempo')
      ? { bpm: 100, confidence: 0.9, alternatives: [], beats: [], beatConfidence: 0, fallback: true }
      : { key: null, confidence: 0, alternatives: [] } })
  })
  try {
    await page.goto('/')
    await page.getByText('Retry library song').click()
    const card = page.locator('details.library-song').filter({ hasText: 'Retry library song' })
    await expect(card).toContainText('Analyzer unavailable')
    await page.reload()
    await page.getByText('Retry library song').click()
    await expect(card).toContainText('Analyzer unavailable')
    failing = false
    await card.getByRole('button', { name: 'Retry analysis' }).click()
    await expect(card).toContainText('100 BPM')
    await expect(card).toContainText('Key unknown')
  } finally { await rm(folder, { recursive: true, force: true }) }
})

test('adding a vocal while its library analysis finishes uses the completed result', async ({ page }) => {
  const folder = join(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!, 'Analysis race')
  await mkdir(folder)
  await writeFile(join(folder, 'vocals.wav'), wave('vocals.wav', 1).buffer)
  let releaseTempo!: () => void
  let releaseStem!: () => void
  const tempoGate = new Promise<void>(resolve => { releaseTempo = resolve })
  const stemGate = new Promise<void>(resolve => { releaseStem = resolve })
  let stemRequests = 0
  let addingRequest!: () => void
  const addingStarted = new Promise<void>(resolve => { addingRequest = resolve })
  await page.route('**/api/library/stems/*', async route => {
    if (++stemRequests === 2) { addingRequest(); await stemGate }
    await route.continue()
  })
  await page.route('**/api/analyze/tempo*', async route => {
    await tempoGate
    await route.fulfill({ json: { bpm: 105, confidence: 0.9, alternatives: [], beats: [], beatConfidence: 0, fallback: true } })
  })
  await page.route('**/api/analyze/key', route => route.fulfill({ json: { key: null, confidence: 0, alternatives: [] } }))
  try {
    await page.goto('/')
    await page.getByText('Analysis race').click()
    await page.getByRole('button', { name: 'Add all stems from Analysis race' }).click()
    await addingStarted
    releaseTempo()
    await expect(page.locator('details.library-song').filter({ hasText: 'Analysis race' })).toContainText('105 BPM')
    releaseStem()
    await expect(page.getByLabel('Detected BPM Analysis race')).toContainText('105.0 BPM')
  } finally {
    releaseTempo(); releaseStem()
    await rm(folder, { recursive: true, force: true })
  }
})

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
