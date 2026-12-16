import { test, expect } from '@playwright/test'
import { wave } from './wave'

const tempoReply = (bpm: number) => ({
  bpm,
  confidence: 0.9,
  alternatives: [],
  firstBeat: 0,
  downbeat: 0,
  beats: [0],
  beatConfidence: 0.8,
  fallback: false,
})

const keyReply = {
  key: { tonic: 'C', mode: 'major', label: 'C major', camelot: '8B', confidence: 0.9 },
  confidence: 0.9,
  alternatives: [],
}

function wav(frames: number, sampleRate: number, channels: number) {
  const dataSize = frames * channels * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF'); buffer.writeUInt32LE(36 + dataSize, 4); buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(channels, 22)
  buffer.writeUInt32LE(sampleRate, 24); buffer.writeUInt32LE(sampleRate * channels * 2, 28)
  buffer.writeUInt16LE(channels * 2, 32); buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36); buffer.writeUInt32LE(dataSize, 40)
  for (let frame = 0; frame < frames; frame++) {
    const sample = Math.round(5000 * Math.sin(frame / 20))
    for (let channel = 0; channel < channels; channel++) {
      buffer.writeInt16LE(sample, 44 + (frame * channels + channel) * 2)
    }
  }
  return buffer
}

async function addStems(page: import('@playwright/test').Page,
  files: ReturnType<typeof wave>[], song: string) {
  await page.getByLabel('Add timeline stem files').setInputFiles(files)
  const dialog = page.getByRole('dialog', { name: 'Name source song' })
  await dialog.getByLabel('Song name').fill(song)
  await dialog.getByRole('button', { name: 'Add stems' }).click()
}

async function mockAnalysis(page: import('@playwright/test').Page, bpms: number[]) {
  let index = 0
  await page.route('**/api/analyze/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/tempo')) {
      const bpm = bpms[Math.min(index++, bpms.length - 1)]
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(tempoReply(bpm)) })
    } else {
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(keyReply) })
    }
  })
}

async function mockTransform(page: import('@playwright/test').Page, options: {
  gate?: () => Promise<void>
  failAttempt?: (attempt: number) => boolean
} = {}) {
  let attempts = 0
  const calls: string[] = []
  await page.route('**/api/transform/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const body = request.postDataBuffer()!
    expect(body.subarray(0, 4).toString()).toBe('RIFF')
    calls.push(url.search)
    const attempt = ++attempts
    if (options.gate) await options.gate()
    if (options.failAttempt?.(attempt)) {
      await route.fulfill({ status: 500, contentType: 'application/json',
        body: JSON.stringify({ error: 'Engine offline' }) })
      return
    }
    const sampleRate = body.readUInt32LE(24)
    const channels = body.readUInt16LE(22)
    const targetFrames = Number(url.searchParams.get('target_frames'))
    await route.fulfill({ contentType: 'audio/wav', body: wav(targetFrames, sampleRate, channels) })
  })
  return calls
}

test('tempo matching preserves an arranged source passage and its timeline position', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Snap offsets to beat grid' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Clip source start').fill('2')
  await editor.getByLabel('Clip source end').fill('6')
  await editor.getByLabel('Clip timeline start').fill('1')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toContainText('×1.250')
  expect(Number(await page.getByRole('slider', { name: 'Seek' }).getAttribute('max'))).toBeCloseTo(4.2)
  await page.getByRole('button', { name: 'Revert tempo match for Passage' }).click()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '5')
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(editor.getByLabel('Clip timeline start')).toHaveValue('1')
  await expect(editor.getByLabel('Clip source start')).toHaveValue('2')
  await expect(editor.getByLabel('Clip source end')).toHaveValue('6')
})

test('zoomed matched passages snap numeric and keyboard trims in timeline time', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Clip source end').fill('7.2')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await page.getByRole('button', { name: 'Trim start vocals.wav' }).press('ArrowRight')
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(editor.getByLabel('Clip timeline start')).toHaveValue('0.6')
  await expect(editor.getByLabel('Clip source start')).toHaveValue('0.75')
  await expect(editor.getByLabel('Clip source end')).toHaveValue('7.5')
})

test('dragging a matched passage snaps its timeline edge while preserving source timing', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  const handle = page.getByRole('button', { name: 'Trim start vocals.wav' })
  const row = page.locator('.row').filter({ has: handle })
  const width = (await row.boundingBox())!.width
  const duration = Number(await page.getByRole('slider', { name: 'Seek' }).getAttribute('max'))
  await handle.dispatchEvent('pointerdown', { clientX: 100, button: 0, bubbles: true })
  await page.waitForTimeout(50)
  await page.evaluate((x: number) => window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, bubbles: true })), 100 + width * 0.7 / duration)
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })))
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await expect(editor.getByLabel('Clip timeline start')).toHaveValue('0.6')
  await expect(editor.getByLabel('Clip source start')).toHaveValue('0.75')
})

test('export uses the transformed audio range for an arranged passage', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: async () => {
      const root = await navigator.storage.getDirectory()
      return root.getFileHandle('matched-passage.wav', { create: true })
    } })
  })
  await mockAnalysis(page, [100, 80])
  await page.route('**/api/transform/**', async route => {
    const body = route.request().postDataBuffer()!
    const rate = body.readUInt32LE(24), channels = body.readUInt16LE(22)
    const frames = Number(new URL(route.request().url()).searchParams.get('target_frames'))
    const output = wav(frames, rate, channels)
    for (let frame = 0; frame < frames; frame++) {
      const sample = frame < 1.8 * rate ? 8192 : 24576
      for (let channel = 0; channel < channels; channel++) output.writeInt16LE(sample, 44 + (frame * channels + channel) * 2)
    }
    await route.fulfill({ contentType: 'audio/wav', body: output })
  })
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Snap offsets to beat grid' }).click()
  await page.getByRole('button', { name: 'Mute Reference drums.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Clip source start').fill('2')
  await editor.getByLabel('Clip source end').fill('6')
  await editor.getByLabel('Clip timeline start').fill('1')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Saved matched-passage.wav.')).toBeAttached()
  const samples = await page.evaluate(async () => {
    const file = await (await (await navigator.storage.getDirectory()).getFileHandle('matched-passage.wav')).getFile()
    const bytes = new DataView(await file.arrayBuffer()), rate = bytes.getUint32(24, true)
    return { before: bytes.getFloat32(44 + Math.round(0.5 * rate) * 8, true),
      first: bytes.getFloat32(44 + Math.round(1.05 * rate) * 8, true),
      later: bytes.getFloat32(44 + Math.round(1.3 * rate) * 8, true),
      duration: (file.size - 44) / 8 / rate }
  })
  expect(samples.before).toBe(0)
  expect(samples.first).toBeCloseTo(0.25, 2)
  expect(samples.later).toBeCloseTo(0.75, 2)
  expect(samples.duration).toBeCloseTo(4.2, 3)
})

test('refuses a tempo match when stretching would overlap passages on a stem', async ({ page }) => {
  await mockAnalysis(page, [80, 160])
  const calls = await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await addStems(page, [wave('vocals.wav', 8)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('160.0 BPM')
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('4')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByText('Tempo matching would make passages on the same stem overlap. Move or trim a passage and try again.')).toBeVisible()
  expect(calls).toHaveLength(0)
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '8')
})

test('matched passages can be split and prevent an overlapping tempo revert', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('5')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await expect(page.getByRole('button', { name: /Select passage \d vocals\.wav/ })).toHaveCount(2)
  await page.getByRole('button', { name: 'Revert tempo match for Passage' }).click()
  await expect(page.getByText('Reverting this match would make passages on the same stem overlap. Move or trim a passage first.')).toBeVisible()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
})

test('undo and redo retain matched passage audio and timing', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('5')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await expect(page.getByRole('button', { name: /Select passage \d vocals.wav/ })).toHaveCount(2)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByRole('button', { name: /Select passage \d vocals.wav/ })).toHaveCount(1)
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '8')
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(page.getByRole('button', { name: /Select passage \d vocals.wav/ })).toHaveCount(2)
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
})

test('undo restores the final deleted matched track without misrepresenting audio', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await page.getByRole('dialog', { name: 'Edit clip vocals.wav' }).getByRole('button', { name: 'Delete clip' }).click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '8')
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(page.getByLabel('Analysis Passage')).toHaveCount(0)
})

test('undo of one deleted matched stem restores all song stems coherently', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await addStems(page, [wave('vocals.wav', 10), wave('bass.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Select passage 1 bass.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage bass.wav' }).click()
  await page.getByRole('dialog', { name: 'Edit clip bass.wav' }).getByRole('button', { name: 'Delete clip' }).click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '8')
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Select passage 1 bass.wav' })).toHaveCount(0)
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
})

test('undo restores a deleted reference and its dependent tempo match', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Reference')
  await expect(page.getByLabel('Detected BPM Reference')).toHaveText('100.0 BPM')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Select passage 1 drums.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage drums.wav' }).click()
  await page.getByRole('dialog', { name: 'Edit clip drums.wav' }).getByRole('button', { name: 'Delete clip' }).click()
  await expect(page.getByLabel('Analysis Reference')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '8')
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(page.getByLabel('Analysis Reference')).toHaveCount(0)
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
})

test('a correction to an unrelated song preserves arrangement history', async ({ page }) => {
  await mockAnalysis(page, [100, 80, 120])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await expect(page.getByLabel('Detected BPM Reference')).toHaveText('100.0 BPM')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await addStems(page, [wave('guitar.wav', 4)], 'Independent')
  await expect(page.getByLabel('Detected BPM Independent')).toHaveText('120.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Select passage 1 vocals.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Clip source end').fill('5')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  await page.getByLabel('BPM override for Independent').fill('122')
  await expect(page.getByLabel('Detected BPM Independent')).toHaveText('122.0 BPM')
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(editor.getByLabel('Clip source end')).toHaveValue('10')
})

test('song membership cannot change while a matched arrangement cannot be safely restored', async ({ page }) => {
  await mockAnalysis(page, [100, 80, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await expect(page.getByLabel('Detected BPM Reference')).toHaveText('100.0 BPM')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('5')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await addStems(page, [wave('guitar.wav', 4)], 'Other song')
  await page.getByRole('button', { name: 'Assign Other song guitar.wav' }).click()
  const assignment = page.getByRole('dialog', { name: 'Assign stem' })
  await assignment.getByLabel('Song name', { exact: true }).fill('Passage')
  await assignment.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByText('Move or trim overlapping passages before changing the stems in this matched song.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Assign Other song guitar.wav' })).toBeVisible()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Assign Passage vocals.wav' }).click()
  await assignment.getByLabel('Song name', { exact: true }).fill('Other song')
  await assignment.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByRole('button', { name: 'Assign Passage vocals.wav' })).toBeVisible()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
})

test('reference changes cannot invalidate a match while reverting would overlap passages', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await expect(page.getByLabel('Detected BPM Reference')).toHaveText('100.0 BPM')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('5')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await page.getByLabel('BPM override for Reference').fill('120')
  await expect(page.getByText('Move or trim overlapping passages before changing the analysis or reference song.')).toBeVisible()
  await expect(page.getByLabel('Detected BPM Reference')).toHaveText('100.0 BPM')
  await page.getByRole('button', { name: 'Manage Reference' }).click()
  await page.getByRole('button', { name: 'Remove song', exact: true }).click()
  await expect(page.getByLabel('Reference song Reference')).toBeVisible()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
})

test('reference stem membership cannot change while a match cannot be safely restored', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1), wave('guitar.wav', 1)], 'Reference')
  await expect(page.getByLabel('Detected BPM Reference')).toHaveText('100.0 BPM')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('5')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await page.getByRole('button', { name: 'Select passage 1 guitar.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage guitar.wav' }).click()
  await page.getByRole('dialog', { name: 'Edit clip guitar.wav' }).getByRole('button', { name: 'Delete clip' }).click()
  await expect(page.getByText('Move or trim overlapping passages before changing the analysis or reference song.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Assign Reference guitar.wav' })).toBeVisible()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
})

test('an unrelated song can still be analyzed while another matched song has split passages', async ({ page }) => {
  await mockAnalysis(page, [100, 80, 120])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await expect(page.getByLabel('Detected BPM Reference')).toHaveText('100.0 BPM')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('5')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await addStems(page, [wave('guitar.wav', 4)], 'Independent')
  await expect(page.getByLabel('Detected BPM Independent')).toHaveText('120.0 BPM')
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
})

test('a library correction waits until a matched arrangement can safely revert', async ({ page }) => {
  let saved: number | undefined
  await mockAnalysis(page, [80])
  await mockTransform(page)
  await page.route('**/api/library', route => route.fulfill({ json: { songs: [{
    id: 'library-reference', name: 'Library reference', fingerprint: 'whole-song',
    analysis: { status: 'ready', fingerprint: 'whole-song', manualBpm: saved, result: { bpm: 100, bpmConfidence: 0.9,
      bpmAlternatives: [], key: null, keyConfidence: 0, keyAlternatives: [], firstBeat: 0, downbeat: 0,
      beats: [0], beatConfidence: 0.9, tempoFallback: false } },
    stems: [{ id: 'reference-drums', name: 'drums.wav', kind: 'Drums' }],
  }] } }))
  await page.route('**/api/library/stems/*', route => route.fulfill({ contentType: 'audio/wav', body: wave('drums.wav', 1).buffer }))
  await page.route('**/api/library/songs/*/corrections', route => {
    saved = (route.request().postDataJSON() as { manualBpm: number }).manualBpm
    return route.fulfill({ status: 204 })
  })
  await page.goto('/')
  await page.getByText('Library reference').click()
  await page.getByRole('button', { name: 'Add all stems from Library reference' }).click()
  await expect(page.getByLabel('Detected BPM Library reference')).toHaveText('100.0 BPM')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('5')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await page.getByLabel('Library BPM correction for Library reference').fill('120')
  await page.getByLabel('Library BPM correction for Library reference').blur()
  await expect(page.getByText('Move or trim overlapping passages before changing the analysis or reference song.')).toBeVisible()
  await expect(page.getByLabel('Detected BPM Library reference')).toHaveText('100.0 BPM')
  await page.getByRole('button', { name: 'Select passage 2 vocals.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await editor.getByLabel('Clip timeline start').fill('6')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByLabel('Detected BPM Library reference')).toHaveText('120.0 BPM')
  await expect(page.getByLabel('Analysis Passage')).toContainText('Tempo match stale')
})

test('a failed library correction remains visible and can be retried', async ({ page }) => {
  let release!: () => void, started!: () => void, saved: number | undefined, fail = true
  const gate = new Promise<void>(resolve => { release = resolve })
  const saving = new Promise<void>(resolve => { started = resolve })
  await page.route('**/api/library', route => route.fulfill({ json: { songs: [{
    id: 'library-song', name: 'Library song', fingerprint: 'whole-song',
    analysis: { status: 'ready', fingerprint: 'whole-song', manualBpm: saved, result: { bpm: 100, bpmConfidence: 0.9,
      bpmAlternatives: [], key: null, keyConfidence: 0, keyAlternatives: [], firstBeat: 0, downbeat: 0,
      beats: [0], beatConfidence: 0.9, tempoFallback: false } },
    stems: [{ id: 'library-drums', name: 'drums.wav', kind: 'Drums' }],
  }] } }))
  await page.route('**/api/library/stems/*', route => route.fulfill({ contentType: 'audio/wav', body: wave('drums.wav', 1).buffer }))
  await page.route('**/api/library/songs/*/corrections', async route => {
    started(); await gate
    if (fail) return route.fulfill({ status: 500 })
    saved = (route.request().postDataJSON() as { manualBpm: number }).manualBpm
    return route.fulfill({ status: 204 })
  })
  try {
    await page.goto('/')
    await page.getByText('Library song').click()
    await page.getByRole('button', { name: 'Add all stems from Library song' }).click()
    await expect(page.getByLabel('Detected BPM Library song')).toHaveText('100.0 BPM')
    await page.getByLabel('BPM override for Library song').fill('115')
    await saving
    await expect(page.getByLabel('Detected BPM Library song')).toHaveText('115.0 BPM')
    release()
    await expect(page.getByText('Error: Could not save analysis correction')).toBeVisible()
    await expect(page.getByLabel('Detected BPM Library song')).toHaveText('115.0 BPM')
    await expect(page.getByRole('alert')).toContainText('Unsaved library correction')
    fail = false
    await page.getByRole('button', { name: 'Retry correction save' }).click()
    await expect(page.getByLabel('Library BPM correction for Library song')).toHaveValue('115')
    await expect(page.getByRole('button', { name: 'Retry correction save' })).toHaveCount(0)
    await page.reload()
    await page.getByText('Library song').click()
    await expect(page.getByLabel('Library BPM correction for Library song')).toHaveValue('115')
  } finally { release() }
})

test('a pending library correction stays visible until its save is acknowledged', async ({ page }) => {
  let release!: () => void, started!: () => void, manualBpm: number | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  const saving = new Promise<void>(resolve => { started = resolve })
  await page.route('**/api/library', route => route.fulfill({ json: { songs: [{
    id: 'library-song', name: 'Library song', fingerprint: 'whole-song',
    analysis: { status: 'ready', fingerprint: 'whole-song', manualBpm, result: { bpm: 100, bpmConfidence: 0.9,
      bpmAlternatives: [], key: null, keyConfidence: 0, keyAlternatives: [], firstBeat: 0, downbeat: 0,
      beats: [0], beatConfidence: 0.9, tempoFallback: false } },
    stems: [{ id: 'library-drums', name: 'drums.wav', kind: 'Drums' }],
  }] } }))
  await page.route('**/api/library/stems/*', route => route.fulfill({ contentType: 'audio/wav', body: wave('drums.wav', 1).buffer }))
  await page.route('**/api/library/songs/*/corrections', async route => {
    const body = route.request().postDataJSON() as { manualBpm: number }
    started(); await gate; manualBpm = body.manualBpm; await route.fulfill({ status: 204 })
  })
  try {
    await page.goto('/')
    await page.getByText('Library song').click()
    await page.getByRole('button', { name: 'Add all stems from Library song' }).click()
    await expect(page.getByLabel('Detected BPM Library song')).toHaveText('100.0 BPM')
    await page.getByLabel('BPM override for Library song').fill('115')
    await saving
    await expect(page.getByLabel('Detected BPM Library song')).toHaveText('115.0 BPM')
    release()
    await expect(page.getByLabel('Library BPM correction for Library song')).toHaveValue('115')
    await expect(page.getByLabel('Detected BPM Library song')).toHaveText('115.0 BPM')
  } finally { release() }
})

test('a later library correction wins over a pending timeline correction', async ({ page }) => {
  let release!: () => void, started!: () => void, saved: number | undefined, calls = 0
  const gate = new Promise<void>(resolve => { release = resolve })
  const saving = new Promise<void>(resolve => { started = resolve })
  await page.route('**/api/library', route => route.fulfill({ json: { songs: [{
    id: 'library-song', name: 'Library song', fingerprint: 'whole-song',
    analysis: { status: 'ready', fingerprint: 'whole-song', manualBpm: saved, result: { bpm: 100, bpmConfidence: 0.9,
      bpmAlternatives: [], key: null, keyConfidence: 0, keyAlternatives: [], firstBeat: 0, downbeat: 0,
      beats: [0], beatConfidence: 0.9, tempoFallback: false } },
    stems: [{ id: 'library-drums', name: 'drums.wav', kind: 'Drums' }],
  }] } }))
  await page.route('**/api/library/stems/*', route => route.fulfill({ contentType: 'audio/wav', body: wave('drums.wav', 1).buffer }))
  await page.route('**/api/library/songs/*/corrections', async route => {
    const body = route.request().postDataJSON() as { manualBpm: number }
    if (++calls === 1) { started(); await gate }
    saved = body.manualBpm
    await route.fulfill({ status: 204 })
  })
  try {
    await page.goto('/')
    await page.getByText('Library song').click()
    await page.getByRole('button', { name: 'Add all stems from Library song' }).click()
    await expect(page.getByLabel('Detected BPM Library song')).toHaveText('100.0 BPM')
    await page.getByLabel('BPM override for Library song').fill('115')
    await saving
    await page.getByLabel('Library BPM correction for Library song').fill('120')
    await page.getByLabel('Library BPM correction for Library song').blur()
    release()
    await expect.poll(() => saved).toBe(120)
    await expect(page.getByLabel('Detected BPM Library song')).toHaveText('120.0 BPM')
    await expect(page.getByLabel('Library BPM correction for Library song')).toHaveValue('120')
    await page.reload()
    await page.getByText('Library song').click()
    await expect(page.getByLabel('Library BPM correction for Library song')).toHaveValue('120')
  } finally { release() }
})

test('a later correction retries all values from a failed library save', async ({ page }) => {
  let calls = 0
  const requests: Array<{ manualBpm?: number, manualKey?: string }> = []
  await page.route('**/api/library', route => route.fulfill({ json: { songs: [{
    id: 'library-song', name: 'Library song', fingerprint: 'whole-song',
    analysis: { status: 'ready', fingerprint: 'whole-song', result: { bpm: 100, bpmConfidence: 0.9,
      bpmAlternatives: [], key: null, keyConfidence: 0, keyAlternatives: [], firstBeat: 0, downbeat: 0,
      beats: [0], beatConfidence: 0.9, tempoFallback: false } },
    stems: [{ id: 'library-drums', name: 'drums.wav', kind: 'Drums' }],
  }] } }))
  await page.route('**/api/library/stems/*', route => route.fulfill({ contentType: 'audio/wav', body: wave('drums.wav', 1).buffer }))
  await page.route('**/api/library/songs/*/corrections', async route => {
    requests.push(route.request().postDataJSON())
    await route.fulfill({ status: ++calls === 1 ? 500 : 204 })
  })
  await page.goto('/')
  await page.getByText('Library song').click()
  await page.getByRole('button', { name: 'Add all stems from Library song' }).click()
  await page.getByLabel('BPM override for Library song').fill('115')
  await expect(page.getByRole('button', { name: 'Retry correction save' })).toBeVisible()
  await page.getByLabel('Key override for Library song').selectOption('C major')
  await expect.poll(() => requests.length).toBe(2)
  expect(requests[1]).toEqual({ manualBpm: 115, manualKey: 'C major' })
})

test('an old matching snapshot cannot acknowledge a later failed correction', async ({ page }) => {
  let saved = 120, calls = 0, release!: () => void, started!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const saving = new Promise<void>(resolve => { started = resolve })
  await page.route('**/api/library', route => route.fulfill({ json: { songs: [{
    id: 'library-song', name: 'Library song', fingerprint: 'whole-song',
    analysis: { status: 'ready', fingerprint: 'whole-song', manualBpm: saved, result: { bpm: 100, bpmConfidence: 0.9,
      bpmAlternatives: [], key: null, keyConfidence: 0, keyAlternatives: [], firstBeat: 0, downbeat: 0,
      beats: [0], beatConfidence: 0.9, tempoFallback: false } },
    stems: [{ id: 'library-drums', name: 'drums.wav', kind: 'Drums' }],
  }] } }))
  await page.route('**/api/library/stems/*', route => route.fulfill({ contentType: 'audio/wav', body: wave('drums.wav', 1).buffer }))
  await page.route('**/api/library/songs/library-song', route => route.fulfill({ status: 204 }))
  await page.route('**/api/library/songs/*/corrections', async route => {
    const body = route.request().postDataJSON() as { manualBpm: number }
    const call = ++calls
    if (call === 1) { started(); await gate }
    if (call === 2) return route.fulfill({ status: 500 })
    saved = body.manualBpm
    return route.fulfill({ status: 204 })
  })
  try {
    await page.goto('/')
    await page.getByText('Library song').click()
    await page.getByRole('button', { name: 'Add all stems from Library song' }).click()
    await expect(page.getByLabel('Detected BPM Library song')).toHaveText('120.0 BPM')
    await page.getByLabel('BPM override for Library song').fill('115')
    await saving
    await page.getByLabel('BPM override for Library song').fill('120')
    const card = page.locator('details.library-song').filter({ hasText: 'Library song' })
    await card.getByRole('button', { name: 'Edit details' }).click()
    await card.getByLabel('Artist').fill('New artist')
    await card.getByRole('button', { name: 'Save details' }).click()
    await expect(card).toContainText('New artist')
    release()
    await expect(page.getByRole('button', { name: 'Retry correction save' })).toBeVisible()
    expect(saved).toBe(115)
    await expect(page.getByLabel('Detected BPM Library song')).toHaveText('120.0 BPM')
    await page.getByRole('button', { name: 'Retry correction save' }).click()
    await expect.poll(() => saved).toBe(120)
    await expect(page.getByRole('button', { name: 'Retry correction save' })).toHaveCount(0)
    await page.reload()
    await page.getByText('Library song').click()
    await expect(page.getByLabel('Library BPM correction for Library song')).toHaveValue('120')
  } finally { release() }
})

test('adding a library stem cannot leave it unprocessed in an overlapping matched song', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: async () => {
      const root = await navigator.storage.getDirectory()
      return root.getFileHandle('library-match.wav', { create: true })
    } })
  })
  await mockAnalysis(page, [100])
  await mockTransform(page)
  await page.route('**/api/library', route => route.fulfill({ json: { songs: [{
    id: 'library-song', name: 'Library passage', fingerprint: 'whole-song',
    analysis: { status: 'ready', fingerprint: 'whole-song', result: { bpm: 80, bpmConfidence: 0.9,
      bpmAlternatives: [], key: null, keyConfidence: 0, keyAlternatives: [], firstBeat: 0, downbeat: 0,
      beats: [0], beatConfidence: 0.9, tempoFallback: false } },
    stems: [{ id: 'library-vocals', name: 'vocals.wav', kind: 'Vocals' }, { id: 'library-drums', name: 'drums.wav', kind: 'Drums' }],
  }] } }))
  await page.route('**/api/library/stems/*', route => route.fulfill({ contentType: 'audio/wav', body: wave('stem.wav', 10).buffer }))
  await page.goto('/')
  await addStems(page, [wave('reference.wav', 1)], 'Reference')
  await expect(page.getByLabel('Detected BPM Reference')).toHaveText('100.0 BPM')
  await page.getByText('Library passage').click()
  await page.getByLabel('Select vocals.wav').check()
  await page.getByRole('button', { name: 'Add selected stems from Library passage' }).click()
  await expect(page.getByLabel('Detected BPM Library passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Library passage' }).click()
  await expect(page.getByLabel('Tempo match Library passage')).toBeVisible()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('5')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await page.getByLabel('Select vocals.wav').uncheck()
  await page.getByLabel('Select drums.wav').check()
  await page.getByRole('button', { name: 'Add selected stems from Library passage' }).click()
  await expect(page.getByText('Move or trim overlapping passages before changing the stems in this matched song.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Assign Library passage drums.wav' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Saved library-match.wav.')).toBeAttached()
  const duration = await page.evaluate(async () => {
    const file = await (await (await navigator.storage.getDirectory()).getFileHandle('library-match.wav')).getFile()
    const header = new DataView(await file.slice(0, 44).arrayBuffer())
    return (file.size - 44) / 8 / header.getUint32(24, true)
  })
  expect(duration).toBeCloseTo(8, 3)
})

test('moving a matched stem to another song restores its original audio', async ({ page }) => {
  await mockAnalysis(page, [100, 80, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await expect(page.getByLabel('Detected BPM Reference')).toHaveText('100.0 BPM')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '8')
  await page.getByRole('button', { name: 'Assign Passage vocals.wav' }).click()
  const assignment = page.getByRole('dialog', { name: 'Assign stem' })
  await assignment.getByLabel('Song name', { exact: true }).fill('New song')
  await assignment.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByRole('button', { name: 'Assign New song vocals.wav' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
})

test('a drag started before matching is discarded if its audio changes', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await expect(page.getByLabel('Detected BPM Reference')).toHaveText('100.0 BPM')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  const handle = page.getByRole('button', { name: 'Move vocals.wav' })
  await handle.dispatchEvent('pointerdown', { clientX: 100, button: 0, bubbles: true })
  await page.waitForTimeout(100)
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointermove', { clientX: 140, bubbles: true })))
  await expect.poll(() => handle.locator('..').evaluate(element => (element as HTMLElement).style.left)).not.toBe('0%')
  await page.getByRole('button', { name: 'Match tempo for Passage' }).evaluate(button => (button as HTMLButtonElement).click())
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { clientX: 140, bubbles: true })))
  await expect(page.getByText('The passage changed while you were dragging. Please try again.')).toBeVisible()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(page.getByRole('dialog', { name: 'Edit clip vocals.wav' }).getByLabel('Clip timeline start')).toHaveValue('0')
})

test('a matched fractional-boundary drag stops exactly at the next passage', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 1)], 'Reference')
  await expect(page.getByLabel('Detected BPM Reference')).toHaveText('100.0 BPM')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Snap offsets to beat grid' }).click()
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Clip source start').fill('0.00001')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await editor.getByLabel('Split source time').fill('5.00003')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await page.getByRole('button', { name: 'Select passage 2 vocals.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await editor.getByLabel('Clip timeline start').fill('6')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await page.getByRole('button', { name: 'Select passage 1 vocals.wav' }).click()
  const handle = page.getByRole('button', { name: 'Move vocals.wav' })
  await handle.dispatchEvent('pointerdown', { clientX: 100, button: 0, bubbles: true })
  await page.waitForTimeout(100)
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointermove', { clientX: 2100, bubbles: true })))
  await expect.poll(() => handle.locator('..').evaluate(element => (element as HTMLElement).style.left)).not.toBe('0%')
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { clientX: 2100, bubbles: true })))
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).first().click()
  const start = Number(await editor.getByLabel('Clip timeline start').inputValue())
  const rate = await page.evaluate(async () => { const context = new AudioContext(); const value = context.sampleRate; await context.close(); return value })
  const firstFrame = Math.round(0.00001 * rate / 1.25)
  const endFrame = Math.round(5.00003 * rate / 1.25)
  expect(start).toBeCloseTo(6 - (endFrame - firstFrame) / rate, 7)
})

test('tempo match previews ratio and warning, processes to effective audio, and reverts', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  let openGate!: () => void
  const gate = new Promise<void>(resolve => { openGate = resolve })
  const transformCalls = await mockTransform(page, { gate: () => gate })
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Song 1')
  await expect(page.getByLabel('Detected BPM Song 1')).toHaveText('100.0 BPM')
  await expect(page.getByLabel('Reference song Song 1')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Match tempo for Song 1' })).toHaveCount(0)
  await addStems(page, [wave('bass.wav', 10)], 'Song 2')
  await expect(page.getByLabel('Detected BPM Song 2')).toHaveText('80.0 BPM')
  const card = page.getByLabel('Analysis Song 2')
  await expect(card).toContainText('Target 100.0 BPM · ×1.250')
  await expect(card).toContainText('Large stretch')
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await expect(page.getByLabel('Tempo match status Song 2')).toContainText('Matching Song 2 to 100.0 BPM')
  openGate()
  await expect(page.getByLabel('Tempo match Song 2')).toHaveText('Matched to 100.0 BPM (×1.250)')
  await expect(page.getByRole('button', { name: 'Revert tempo match for Song 2' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '8')
  const sampleRate = await page.evaluate(async () => { const context = new AudioContext(); const rate = context.sampleRate; await context.close(); return rate })
  expect(transformCalls).toEqual(['?stretch_ratio=1.25&semitones=0&target_frames=' + 8 * sampleRate])
  await expect(page.getByRole('img')).toHaveCount(2)
  await page.getByRole('button', { name: 'Revert tempo match for Song 2' }).click()
  await expect(page.getByRole('button', { name: 'Match tempo for Song 2' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
})

test('removing the reference song promotes the next source song and restores its original audio', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Song 1')
  await addStems(page, [wave('bass.wav', 10)], 'Song 2')
  await expect(page.getByLabel('Detected BPM Song 2')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await expect(page.getByLabel('Tempo match Song 2')).toHaveText('Matched to 100.0 BPM (×1.250)')
  await page.getByRole('button', { name: 'Manage Song 1' }).click()
  await page.getByRole('button', { name: 'Remove song' }).click()
  await expect(page.getByLabel('Reference song Song 2')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Revert tempo match for Song 2' })).toHaveCount(0)
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
})

test('changing the reference BPM revokes an applied match and marks it stale', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Song 1')
  await addStems(page, [wave('bass.wav', 10)], 'Song 2')
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await expect(page.getByLabel('Tempo match Song 2')).toHaveText('Matched to 100.0 BPM (×1.250)')
  await page.getByLabel('BPM override for Song 1').fill('120')
  const card = page.getByLabel('Analysis Song 2')
  await expect(card).toContainText('Tempo match stale — apply again.')
  await expect(card).toContainText('Target 120.0 BPM · ×1.500')
  await expect(page.getByRole('button', { name: 'Match tempo for Song 2' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
})

test('WAV export renders the tempo-matched effective audio', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: async () => {
      const root = await navigator.storage.getDirectory()
      return root.getFileHandle('mix.wav', { create: true })
    } })
  })
  await mockAnalysis(page, [100, 80])
  const transformCalls = await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Song 1')
  await addStems(page, [wave('bass.wav', 10)], 'Song 2')
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await expect(page.getByLabel('Tempo match Song 2')).toHaveText('Matched to 100.0 BPM (×1.250)')
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Saved mix.wav.')).toBeAttached({ timeout: 10000 })
  const frames = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const file = await (await root.getFileHandle('mix.wav')).getFile()
    return (file.size - 44) / 8
  })
  expect(frames).toBe(Number(new URLSearchParams(transformCalls[0]).get('target_frames')))
})

test('tempo match failure is atomic, logged, retryable, and keeps the previous audio', async ({ page }) => {
  await mockAnalysis(page, [100, 80])
  const transformCalls = await mockTransform(page, {
    failAttempt: attempt => attempt === 2,
  })
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Song 1')
  await addStems(page, [wave('bass.wav', 10), wave('guitar.wav', 10)], 'Song 2')
  await expect(page.getByLabel('Detected BPM Song 2')).toHaveText('80.0 BPM')
  await expect(page.getByRole('img')).toHaveCount(3)
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  const card = page.getByLabel('Analysis Song 2')
  await expect(card).toContainText('Tempo match failed: Engine offline')
  await expect(page.getByText('Tempo match failed for Song 2: Engine offline')).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
  await expect(page.getByRole('img')).toHaveCount(3)
  expect(transformCalls).toHaveLength(2)
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await expect(page.getByLabel('Tempo match Song 2')).toHaveText('Matched to 100.0 BPM (×1.250)')
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '8')
  expect(transformCalls).toHaveLength(4)
})
