import { test, expect } from '@playwright/test'
import { wave } from './wave'

const keyReply = {
  key: { tonic: 'C', mode: 'major', label: 'C major', camelot: '8B', confidence: 0.9 },
  confidence: 0.9, alternatives: [],
}

const tempoReply = (bpm: number, firstBeat: number) => ({
  bpm, confidence: 0.9, alternatives: [], firstBeat, downbeat: firstBeat,
  beats: [firstBeat, firstBeat + 60 / bpm], beatConfidence: 0.9, fallback: false,
})

async function mockAnalysis(page: import('@playwright/test').Page,
  tempos: Array<[number, number]>, unknown = false) {
  let index = 0
  await page.route('**/api/analyze/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/tempo')) {
      if (unknown) {
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify({
          bpm: null, confidence: 0, alternatives: [], firstBeat: null, downbeat: null,
          beats: [], beatConfidence: 0, fallback: false,
        }) })
        return
      }
      const [bpm, firstBeat] = tempos[Math.min(index++, tempos.length - 1)]
      await route.fulfill({ contentType: 'application/json',
        body: JSON.stringify(tempoReply(bpm, firstBeat)) })
    } else {
      await route.fulfill({ contentType: 'application/json',
        body: JSON.stringify(unknown ? { key: null, confidence: 0, alternatives: [] } : keyReply) })
    }
  })
}

function wav(frames: number, sampleRate: number, channels: number) {
  const dataSize = frames * channels * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF'); buffer.writeUInt32LE(36 + dataSize, 4); buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(channels, 22)
  buffer.writeUInt32LE(sampleRate, 24); buffer.writeUInt32LE(sampleRate * channels * 2, 28)
  buffer.writeUInt16LE(channels * 2, 32); buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36); buffer.writeUInt32LE(dataSize, 40)
  return buffer
}

async function mockTransform(page: import('@playwright/test').Page) {
  const calls: string[] = []
  await page.route('**/api/transform/**', async route => {
    const body = route.request().postDataBuffer()!
    const url = new URL(route.request().url())
    calls.push(url.search)
    const sampleRate = body.readUInt32LE(24)
    const channels = body.readUInt16LE(22)
    const target = url.searchParams.get('target_frames')
    const frames = target === null ? body.readUInt32LE(40) / (channels * 4) : Number(target)
    await route.fulfill({ contentType: 'audio/wav', body: wav(frames, sampleRate, channels) })
  })
  return calls
}

async function addStems(page: import('@playwright/test').Page,
  files: ReturnType<typeof wave>[], song: string) {
  await page.getByLabel('Add timeline stem files').setInputFiles(files)
  const dialog = page.getByRole('dialog', { name: 'Name source song' })
  await dialog.getByLabel('Song name').fill(song)
  await dialog.getByRole('button', { name: 'Add stems' }).click()
}

test('beat-grid math covers auto alignment, snapping, nudging and non-negative offsets', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const url = '/beats.ts'
    const beats: typeof import('../app/beats') = await import(url)
    const analysis = (bpm: number, firstBeat: number) => ({
      status: 'ready' as const, fingerprint: '',
      result: {
        bpm, bpmConfidence: 1, bpmAlternatives: [], key: null, keyConfidence: 0,
        keyAlternatives: [], firstBeat, downbeat: firstBeat, beats: [firstBeat],
        beatConfidence: 1, tempoFallback: false,
      },
    })
    const song = (id: string, bpm: number, firstBeat: number, extra = {}) => ({
      id, name: id, color: '#fff', offset: 0, analysis: analysis(bpm, firstBeat), ...extra,
    })
    const reference = song('ref', 100, 0.5)
    const source = song('src', 80, 0.5)
    const matched = {
      ...source,
      tempoMatch: {
        status: 'applied' as const, targetBpm: 100, sourceBpm: 80, ratio: 1.25,
        fingerprint: '', referenceId: 'ref', referenceFingerprint: '',
      },
    }
    return {
      refGrid: beats.referenceBeatGrid(reference),
      srcGrid: beats.sourceBeatGrid(matched),
      alignFromEarlierBeat: beats.alignOffsetForTempo(source, reference, 1.25),
      alignToNextDownbeat: beats.alignOffsetForTempo(song('late', 100, 0.7), reference, 1),
      snapToFirstBeat: beats.snapOffsetToGrid(0.74, source, reference),
      snapToSecondBeat: beats.snapOffsetToGrid(0.9, source, reference),
      nudgeBeatForward: beats.nudgeOffset(0.6, reference, 'beat', 1),
      nudgeBarForward: beats.nudgeOffset(0.6, reference, 'bar', 1),
      nudgeBackClamped: beats.nudgeOffset(0, reference, 'bar', -1),
      missingGrid: beats.referenceBeatGrid(song('none', 100, 0.5)),
    }
  })
  expect(result.refGrid).toMatchObject({ bpm: 100, beat: 0.6, bar: 2.4, anchor: 0.5 })
  expect(result.srcGrid).toMatchObject({ bpm: 100, beat: 0.6, bar: 2.4 })
  expect(result.srcGrid?.anchor).toBeCloseTo(0.4, 5)
  expect(result.alignFromEarlierBeat).toBeCloseTo(0.1, 5)
  expect(result.alignToNextDownbeat).toBeCloseTo(2.2, 5)
  expect(result.snapToFirstBeat).toBeCloseTo(0.6, 5)
  expect(result.snapToSecondBeat).toBeCloseTo(1.2, 5)
  expect(result.nudgeBeatForward).toBeCloseTo(1.2, 5)
  expect(result.nudgeBarForward).toBeCloseTo(3, 5)
  expect(result.nudgeBackClamped).toBe(0)
  expect(result.missingGrid).not.toBeNull()
})

test('tempo matching preserves placement until proposed beat alignment is explicitly applied', async ({ page }) => {
  await mockAnalysis(page, [[100, 0.5], [80, 0.5]])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Song 1')
  await addStems(page, [wave('bass.wav', 10)], 'Song 2')
  await expect(page.getByLabel('Detected BPM Song 2')).toHaveText('80.0 BPM')
  await expect(page.getByLabel('Offset Song 2')).toHaveText('0.00 s')
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await expect(page.getByLabel('Tempo match Song 2')).toHaveText('Matched to 100.0 BPM (×1.250)')
  await expect(page.getByLabel('Offset Song 2')).toHaveText('0.00 s')
  await expect(page.getByLabel('Analysis Song 2')).toContainText('Proposed movement: +0.100 s')
  await page.getByRole('button', { name: 'Apply beat alignment for Song 2' }).click()
  await expect(page.getByLabel('Offset Song 2')).toHaveText('0.10 s')
  await page.getByRole('button', { name: 'Revert tempo match for Song 2' }).click()
  await expect(page.getByLabel('Offset Song 2')).toHaveText('0.10 s')
})

test('beat alignment chooses a later bar rather than moving a passage before zero', async ({ page }) => {
  await mockAnalysis(page, [[100, 0.1], [80, 0.5]])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Reference')
  await addStems(page, [wave('vocals.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected BPM Passage')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Snap offsets to beat grid' }).click()
  await page.getByRole('button', { name: 'Manage Passage' }).click()
  await page.getByLabel('Offset in seconds').fill('3')
  await page.getByRole('button', { name: 'Apply offset' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Clip timeline start').fill('0')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await page.getByRole('button', { name: 'Match tempo for Passage' }).click()
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await expect(page.getByLabel('Analysis Passage')).toContainText('Proposed movement: +2.100 s')
  await page.getByRole('button', { name: 'Apply beat alignment for Passage' }).click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByLabel('Offset Passage')).toHaveText('3.00 s')
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(page.getByLabel('Offset Passage')).toHaveText('5.10 s')
})

test('beat alignment accounts for a passage trimmed and placed independently', async ({ page }) => {
  await mockAnalysis(page, [[100, 0.5], [80, 0.5]])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Reference')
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
  await expect(page.getByLabel('Tempo match Passage')).toBeVisible()
  await expect(page.getByLabel('Analysis Passage')).toContainText('Proposed movement: +0.700 s')
  await page.getByRole('button', { name: 'Apply beat alignment for Passage' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(editor.getByLabel('Clip timeline start')).toHaveValue('1.7')
})

test('WAV export includes the beat-aligned offset of a matched song', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: async () => {
      const root = await navigator.storage.getDirectory()
      return root.getFileHandle('mix.wav', { create: true })
    } })
  })
  await mockAnalysis(page, [[100, 0.5], [80, 0.5]])
  const calls = await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Song 1')
  await addStems(page, [wave('bass.wav', 10)], 'Song 2')
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await page.getByRole('button', { name: 'Apply beat alignment for Song 2' }).click()
  await expect(page.getByLabel('Offset Song 2')).toHaveText('0.10 s')
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Saved mix.wav.')).toBeAttached({ timeout: 10000 })
  const exported = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const file = await (await root.getFileHandle('mix.wav')).getFile()
    const header = new DataView(await file.slice(0, 44).arrayBuffer())
    return { frames: (file.size - 44) / 8, sampleRate: header.getUint32(24, true) }
  })
  const target = Number(new URLSearchParams(calls[0]).get('target_frames'))
  expect(exported.frames).toBe(target + Math.round(0.1 * exported.sampleRate))
})

test('offset entry and dragging snap to the beat grid, toggle off, and beat/bar nudges work', async ({ page }) => {
  await mockAnalysis(page, [[100, 0.5], [100, 0.5]])
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4)], 'Song 1')
  await addStems(page, [wave('bass.wav', 16)], 'Song 2')
  await expect(page.getByLabel('Detected BPM Song 2')).toHaveText('100.0 BPM')
  const snap = page.getByRole('button', { name: 'Snap offsets to beat grid' })
  await expect(snap).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Manage Song 2' }).click()
  await page.getByLabel('Offset in seconds').fill('0.74')
  await page.getByRole('button', { name: 'Apply offset' }).click()
  await expect(page.getByLabel('Offset Song 2')).toHaveText('0.60 s')
  await snap.click()
  await expect(snap).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: 'Manage Song 2' }).click()
  await page.getByLabel('Offset in seconds').fill('0.74')
  await page.getByRole('button', { name: 'Apply offset' }).click()
  await expect(page.getByLabel('Offset Song 2')).toHaveText('0.74 s')
  await snap.click()
  await page.getByRole('button', { name: 'Manage Song 2' }).click()
  await page.getByLabel('Offset in seconds').fill('0.74')
  await page.getByRole('button', { name: 'Apply offset' }).click()
  await expect(page.getByLabel('Offset Song 2')).toHaveText('0.60 s')
  await page.getByRole('button', { name: 'Nudge Song 2 forward one beat' }).click()
  await expect(page.getByLabel('Offset Song 2')).toHaveText('1.20 s')
  await page.getByRole('button', { name: 'Nudge Song 2 forward one bar' }).click()
  await expect(page.getByLabel('Offset Song 2')).toHaveText('3.60 s')
  await page.getByRole('button', { name: 'Nudge Song 2 back one beat' }).click()
  await expect(page.getByLabel('Offset Song 2')).toHaveText('3.00 s')
  await page.getByRole('button', { name: 'Nudge Song 2 back one bar' }).click()
  await expect(page.getByLabel('Offset Song 2')).toHaveText('0.60 s')

  await page.getByRole('button', { name: 'Manage Song 2' }).click()
  await page.getByLabel('Offset in seconds').fill('0')
  await page.getByRole('button', { name: 'Apply offset' }).click()
  const handle = page.getByRole('button', { name: 'Drag Song 2' })
  const box = (await handle.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 5 })
  await page.mouse.up()
  const offset = Number((await page.getByLabel('Offset Song 2').textContent())!.replace(' s', ''))
  expect(offset).toBeGreaterThan(0)
  expect(Math.abs(offset / 0.6 - Math.round(offset / 0.6))).toBeLessThan(0.01)
})

test('beat snapping and nudging are disabled when no beat grid is available', async ({ page }) => {
  await mockAnalysis(page, [[100, 0]], true)
  await page.goto('/')
  await addStems(page, [wave('bass.wav', 4)], 'Song 1')
  await expect(page.getByLabel('Analysis Song 1')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Snap offsets to beat grid' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Nudge Song 1 forward one beat' })).toBeDisabled()
  await expect(page.getByText('No beat grid available')).toBeVisible()
})
