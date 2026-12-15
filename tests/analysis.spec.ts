import { test, expect } from '@playwright/test'
import { wave } from './wave'

const tempoReply = (bpm = 100, confidence = 0.82, fallback = false) => ({
  bpm,
  confidence,
  alternatives: [
    { bpm: bpm / 2, label: 'half', confidence: 0.4 },
    { bpm: bpm * 2, label: 'double', confidence: 0.2 },
  ],
  firstBeat: 0.5,
  downbeat: 0.5,
  beats: [0.5, 1.1],
  beatConfidence: 0.8,
  fallback,
})

const keyReply = (label = 'C major', tonic = 'C', mode = 'major', camelot = '8B') => ({
  key: { tonic, mode, label, camelot, confidence: 0.9 },
  confidence: 0.9,
  alternatives: [
    { tonic: 'A', mode: 'minor', label: 'A minor', camelot: '8A', confidence: 0.6 },
  ],
})

async function addStems(page: import('@playwright/test').Page, files: ReturnType<typeof wave>[],
  song = 'Song 1') {
  await page.getByLabel('Add timeline stem files').setInputFiles(files)
  const dialog = page.getByRole('dialog', { name: 'Name source song' })
  await dialog.getByLabel('Song name').fill(song)
  await dialog.getByRole('button', { name: 'Add stems' }).click()
}

test('adding stems analyzes each source song and shows BPM, key, beat grid and alternatives', async ({ page }) => {
  const requests: string[] = []
  const bodies: string[] = []
  await page.route('**/api/analyze/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    requests.push(url.pathname + url.search)
    bodies.push(request.postDataBuffer()?.subarray(0, 4).toString() ?? '')
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(url.pathname.endsWith('/tempo') ? tempoReply() : keyReply()),
    })
  })
  await page.goto('/')
  await addStems(page, [wave('vocals.wav', 4)])
  const card = page.getByLabel('Analysis Song 1')
  await expect(page.getByLabel('Detected BPM Song 1')).toHaveText('100.0 BPM')
  await expect(page.getByLabel('Detected key Song 1')).toHaveText('C major · 8B')
  await expect(card).toContainText('Confidence 82%')
  await expect(card).toContainText('Beat 0.50 s · Downbeat 0.50 s')
  await expect(page.getByRole('button', { name: 'Use half tempo 50.0 BPM for Song 1' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use double tempo 200.0 BPM for Song 1' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use key A minor for Song 1' })).toBeVisible()
  expect(requests).toContain('/api/analyze/tempo?fallback=1')
  expect(requests).toContain('/api/analyze/key')
  expect(bodies).toEqual(['RIFF', 'RIFF'])
})

test('manual BPM and key corrections override detected values and alternatives reset them', async ({ page }) => {
  await page.route('**/api/analyze/**', async route => {
    const url = new URL(route.request().url())
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(url.pathname.endsWith('/tempo') ? tempoReply() : keyReply()),
    })
  })
  await page.goto('/')
  await addStems(page, [wave('vocals.wav', 4)])
  await expect(page.getByLabel('Detected BPM Song 1')).toHaveText('100.0 BPM')
  await page.getByLabel('BPM override for Song 1').fill('96')
  await expect(page.getByLabel('Detected BPM Song 1')).toHaveText('96.0 BPM')
  await page.getByLabel('Key override for Song 1').selectOption('D minor')
  await expect(page.getByLabel('Detected key Song 1')).toHaveText('D minor · 7A')
  await page.getByRole('button', { name: 'Use half tempo 50.0 BPM for Song 1' }).click()
  await expect(page.getByLabel('Detected BPM Song 1')).toHaveText('50.0 BPM')
  await page.getByRole('button', { name: 'Use key A minor for Song 1' }).click()
  await expect(page.getByLabel('Detected key Song 1')).toHaveText('A minor · 8A')
  await page.getByRole('button', { name: 'Use detected analysis for Song 1' }).click()
  await expect(page.getByLabel('Detected BPM Song 1')).toHaveText('100.0 BPM')
  await expect(page.getByLabel('Detected key Song 1')).toHaveText('C major · 8B')
  await expect(page.getByRole('button', { name: 'Use detected analysis for Song 1' })).toHaveCount(0)
})

test('analysis failure is reported, logged, retryable and leaves playback working', async ({ page }) => {
  let fail = true
  await page.route('**/api/analyze/**', async route => {
    const url = new URL(route.request().url())
    if (fail && url.pathname.endsWith('/tempo')) {
      await route.fulfill({ status: 500, contentType: 'application/json',
        body: JSON.stringify({ error: 'Analyzer offline' }) })
      return
    }
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(url.pathname.endsWith('/tempo') ? tempoReply() : keyReply()),
    })
  })
  await page.goto('/')
  await addStems(page, [wave('vocals.wav', 4)])
  const card = page.getByLabel('Analysis Song 1')
  await expect(card.getByRole('alert')).toContainText('Analysis failed: Analyzer offline')
  await expect(page.getByText('Analysis failed for Song 1: Analyzer offline')).toBeVisible()
  await expect(page.getByRole('img')).toHaveCount(1)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await page.getByRole('button', { name: 'Pause' }).click()
  fail = false
  await page.getByRole('button', { name: 'Retry analysis Song 1' }).click()
  await expect(page.getByLabel('Detected BPM Song 1')).toHaveText('100.0 BPM')
  await expect(card.getByRole('alert')).toHaveCount(0)
})

test('changing a source song stem membership reanalyzes affected songs', async ({ page }) => {
  let bpm = 100
  const calls: string[] = []
  await page.route('**/api/analyze/**', async route => {
    const url = new URL(route.request().url())
    calls.push(url.pathname + url.search)
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(url.pathname.endsWith('/tempo')
        ? tempoReply(bpm) : keyReply()),
    })
  })
  await page.goto('/')
  await addStems(page, [wave('bass.wav', 4), wave('drums.wav', 4)], 'Blue')
  await expect(page.getByLabel('Detected BPM Blue')).toHaveText('100.0 BPM')
  await expect(page.getByLabel('Detected key Blue')).toHaveText('C major · 8B')
  const before = calls.length
  bpm = 120
  await page.getByRole('button', { name: 'Assign Blue bass.wav' }).click()
  await page.getByLabel('Song name', { exact: true }).fill('Other')
  await page.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByLabel('Analysis Other')).toBeVisible()
  await expect(page.getByLabel('Detected BPM Other')).toHaveText('120.0 BPM')
  await expect(page.getByLabel('Detected key Other')).toHaveText('C major · 8B')
  await expect(page.getByLabel('Detected BPM Blue')).toHaveText('120.0 BPM')
  await expect(page.getByLabel('Detected key Blue')).toHaveText('Unknown')
  await expect.poll(() => calls.length).toBeGreaterThan(before)
  expect(calls.filter(call => call.startsWith('/api/analyze/tempo'))).toHaveLength(3)
})

test('analysis panel and song cards are collapsible, open by default, with working indicators', async ({ page }) => {
  let openGate!: () => void
  const gate = new Promise<void>(resolve => { openGate = resolve })
  await page.route('**/api/analyze/**', async route => {
    await gate
    const url = new URL(route.request().url())
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(url.pathname.endsWith('/tempo') ? tempoReply() : keyReply()),
    })
  })
  await page.goto('/')
  await addStems(page, [wave('vocals.wav', 4)])
  const panel = page.getByLabel('Song analysis')
  const card = page.getByLabel('Analysis Song 1')
  await expect(panel.locator('summary').first().locator('.analysis-working')).toContainText('Working')
  await expect(card.locator('.analysis-working')).toContainText('Analyzing')
  openGate()
  await expect(page.getByLabel('Detected BPM Song 1')).toHaveText('100.0 BPM')
  await expect(panel.locator('summary').first().locator('.analysis-working')).toHaveCount(0)
  await expect(card.locator('.analysis-working')).toHaveCount(0)
  await panel.locator('summary').first().click()
  await expect(page.getByLabel('Detected BPM Song 1')).toBeHidden()
  await panel.locator('summary').first().click()
  await expect(page.getByLabel('Detected BPM Song 1')).toBeVisible()
  await card.locator('summary').click()
  await expect(page.getByLabel('Detected BPM Song 1')).toBeHidden()
  await card.locator('summary').click()
  await expect(page.getByLabel('Detected BPM Song 1')).toBeVisible()
})

test('tempo analysis from full mix without Drums is flagged as a lower-confidence estimate', async ({ page }) => {
  const calls: string[] = []
  await page.route('**/api/analyze/**', async route => {
    const url = new URL(route.request().url())
    calls.push(url.pathname + url.search)
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(url.pathname.endsWith('/tempo')
        ? tempoReply(96, 0.3, true) : keyReply()),
    })
  })
  await page.goto('/')
  await addStems(page, [wave('vocals.wav', 4)])
  const card = page.getByLabel('Analysis Song 1')
  await expect(page.getByLabel('Detected BPM Song 1')).toHaveText('96.0 BPM')
  await expect(card).toContainText('Full-mix tempo estimate')
  await expect(card).toContainText('Low tempo confidence')
  expect(calls).toContain('/api/analyze/tempo?fallback=1')
})

test('unknown analysis results are shown explicitly instead of as guessed values', async ({ page }) => {
  await page.route('**/api/analyze/**', async route => {
    const url = new URL(route.request().url())
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(url.pathname.endsWith('/tempo')
        ? { bpm: null, confidence: 0, alternatives: [], firstBeat: null, downbeat: null,
            beats: [], beatConfidence: 0, fallback: false }
        : { key: null, confidence: 0, alternatives: [] }),
    })
  })
  await page.goto('/')
  await addStems(page, [wave('vocals.wav', 4)])
  const card = page.getByLabel('Analysis Song 1')
  await expect(page.getByLabel('Detected BPM Song 1')).toHaveText('Unknown')
  await expect(page.getByLabel('Detected key Song 1')).toHaveText('Unknown')
  await expect(card).toContainText('Unavailable')
  await expect(card).toContainText('Confidence 0%')
})
