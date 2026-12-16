import { wave } from './wave'
import { expect, test } from '@playwright/test'

test('zoom and horizontal scrolling preserve the playhead and passage timing', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(wave('vocals.wav', 8))
  const naming = page.getByRole('dialog', { name: 'Name source song' })
  await naming.getByLabel('Song name').fill('Zoom song')
  await naming.getByRole('button', { name: 'Add stems' }).click()
  await page.getByLabel('Seek').fill('3')
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  const viewport = page.getByLabel('Timeline viewport')
  expect(await viewport.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
  await viewport.evaluate(element => { element.scrollLeft = element.scrollWidth })
  await expect(page.getByLabel('Seek')).toHaveValue('3')
  await page.getByRole('button', { name: 'Full arrangement' }).click()
  await expect(page.getByLabel('Seek')).toHaveValue('3')
  expect(await viewport.evaluate(element => element.scrollLeft)).toBe(0)
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await expect(editor.getByLabel('Clip timeline start')).toHaveValue('0')
  await expect(editor.getByLabel('Clip source end')).toHaveValue('8')
})

test('clicking a passage selects it and seeks to the clicked timeline position', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(wave('vocals.wav', 8))
  const naming = page.getByRole('dialog', { name: 'Name source song' })
  await naming.getByLabel('Song name').fill('Seeking song')
  await naming.getByRole('button', { name: 'Add stems' }).click()
  const selector = page.getByRole('button', { name: 'Select passage 1 vocals.wav' })
  const box = (await selector.boundingBox())!
  await selector.click({ position: { x: box.width * 0.75, y: box.height / 2 } })
  await expect.poll(async () => Number(await page.getByLabel('Seek', { exact: true }).inputValue())).toBeCloseTo(6, 1)
})

test('clip trim snaps to the reference beat in a scrolled viewport and can be turned off', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: async () => (await navigator.storage.getDirectory()).getFileHandle('scrolled.wav', { create: true }) }))
  await page.route('**/api/analyze/**', route => route.fulfill({ json: route.request().url().includes('/tempo')
    ? { bpm: 120, confidence: 0.9, alternatives: [], firstBeat: 0, downbeat: 0, beats: [0, 0.5], beatConfidence: 0.9, fallback: false }
    : { key: null, confidence: 0, alternatives: [] } }))
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(wave('vocals.wav', 8))
  const naming = page.getByRole('dialog', { name: 'Name source song' })
  await naming.getByLabel('Song name').fill('Beat song')
  await naming.getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByRole('button', { name: 'Snap offsets to beat grid' })).toBeEnabled()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  let editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Clip timeline start').fill('2')
  await editor.getByLabel('Clip source end').fill('6')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  const viewport = page.getByLabel('Timeline viewport')
  await viewport.evaluate(element => { element.scrollLeft = element.clientWidth / 3 })
  const row = page.locator('.row').first()
  const width = (await row.boundingBox())!.width
  const handle = page.getByRole('button', { name: 'Trim start vocals.wav' })
  const box = (await handle.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + width * 0.7 / 8, box.y + box.height / 2)
  await page.mouse.up()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await expect(editor.getByLabel('Clip timeline start')).toHaveValue('2.5')
  await expect(editor.getByLabel('Clip source start')).toHaveValue('0.5')
  await editor.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Snap offsets to beat grid' }).click()
  await handle.scrollIntoViewIfNeeded()
  const nextBox = (await handle.boundingBox())!
  await page.mouse.move(nextBox.x + nextBox.width / 2, nextBox.y + nextBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(nextBox.x + nextBox.width / 2 + width * 0.2 / 8, nextBox.y + nextBox.height / 2)
  await page.mouse.up()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect.poll(async () => Number(await editor.getByLabel('Clip timeline start').inputValue())).toBeCloseTo(2.7, 2)
  const clip = { start: Number(await editor.getByLabel('Clip timeline start').inputValue()), sourceStart: Number(await editor.getByLabel('Clip source start').inputValue()), sourceEnd: Number(await editor.getByLabel('Clip source end').inputValue()) }
  await editor.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Saved scrolled.wav.')).toBeAttached()
  const samples = await page.evaluate(async ({ clip, encoded }) => {
    const file = await (await (await navigator.storage.getDirectory()).getFileHandle('scrolled.wav')).getFile()
    const bytes = new DataView(await file.arrayBuffer())
    const rate = bytes.getUint32(24, true)
    const peakAt = (time: number) => Math.max(...Array.from({ length: 100 }, (_, n) => Math.abs(bytes.getFloat32(44 + (Math.round(time * rate) + n) * 8, true))))
    const url = '/transport.ts'
    const { Transport }: typeof import('../app/transport') = await import(url)
    const frames = (bytes.byteLength - 44) / 8
    const context = new OfflineAudioContext(2, frames, rate)
    const source = Uint8Array.from(atob(encoded), character => character.charCodeAt(0))
    const buffer = await context.decodeAudioData(source.buffer)
    const player = new Transport(context, [buffer], [0], context.destination, [clip])
    player.play()
    const rendered = (await context.startRendering()).getChannelData(0)
    let maxDifference = 0
    for (let i = 0; i < frames; i++) maxDifference = Math.max(maxDifference, Math.abs(rendered[i] - bytes.getFloat32(44 + i * 8, true)))
    return { silent: peakAt(1), audible: peakAt(3), maxDifference }
  }, { clip, encoded: wave('vocals.wav', 8).buffer.toString('base64') })
  expect(samples.silent).toBe(0)
  expect(samples.audible).toBeGreaterThan(0.1)
  expect(samples.maxDifference).toBeLessThan(0.00001)
})

test('moving a passage in a scrolled viewport preserves its source range', async ({ page }) => {
  await page.route('**/api/analyze/**', route => route.fulfill({ json: route.request().url().includes('/tempo')
    ? { bpm: 120, confidence: 0.9, alternatives: [], firstBeat: 0, downbeat: 0, beats: [0, 0.5], beatConfidence: 0.9, fallback: false }
    : { key: null, confidence: 0, alternatives: [] } }))
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(wave('vocals.wav', 8))
  const naming = page.getByRole('dialog', { name: 'Name source song' })
  await naming.getByLabel('Song name').fill('Scrolled move')
  await naming.getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByRole('button', { name: 'Snap offsets to beat grid' })).toBeEnabled()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await editor.getByLabel('Clip timeline start').fill('2')
  await editor.getByLabel('Clip source start').fill('1')
  await editor.getByLabel('Clip source end').fill('5')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  const viewport = page.getByLabel('Timeline viewport')
  await viewport.evaluate(element => { element.scrollLeft = element.clientWidth / 3 })
  expect(await viewport.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
  const row = page.locator('.row').first()
  const width = (await row.boundingBox())!.width
  const duration = Number(await page.getByLabel('Seek', { exact: true }).getAttribute('max'))
  const handle = page.getByRole('button', { name: 'Move vocals.wav', exact: true })
  const box = (await handle.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + width * 0.7 / duration, box.y + box.height / 2)
  await page.mouse.up()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(editor.getByLabel('Clip timeline start')).toHaveValue('2.5')
  await expect(editor.getByLabel('Clip source start')).toHaveValue('1')
  await expect(editor.getByLabel('Clip source end')).toHaveValue('5')
})

test('clip actions are shown for the selected passage and selection works from the keyboard', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(wave('vocals.wav', 8))
  const naming = page.getByRole('dialog', { name: 'Name source song' })
  await naming.getByLabel('Song name').fill('Select song')
  await naming.getByRole('button', { name: 'Add stems' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await page.getByRole('dialog', { name: 'Edit clip vocals.wav' }).getByRole('button', { name: 'Split', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Edit passage vocals.wav' })).toHaveCount(1)
  const second = page.getByRole('button', { name: 'Select passage 2 vocals.wav' })
  await second.focus()
  await page.keyboard.press('Enter')
  await expect(second).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Edit passage vocals.wav' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(page.getByLabel('Clip source start')).toHaveValue('4')
})

test('selected passage can be moved and trimmed with the keyboard', async ({ page }) => {
  await page.route('**/api/analyze/**', route => route.fulfill({ json: route.request().url().includes('/tempo')
    ? { bpm: 120, confidence: 0.9, alternatives: [], firstBeat: 0, downbeat: 0, beats: [0, 0.5], beatConfidence: 0.9, fallback: false }
    : { key: null, confidence: 0, alternatives: [] } }))
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(wave('vocals.wav', 8))
  const naming = page.getByRole('dialog', { name: 'Name source song' })
  await naming.getByLabel('Song name').fill('Keyboard song')
  await naming.getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByRole('button', { name: 'Snap offsets to beat grid' })).toBeEnabled()
  await page.getByRole('button', { name: 'Move vocals.wav' }).focus()
  await page.keyboard.press('ArrowRight')
  await page.getByRole('button', { name: 'Trim start vocals.wav' }).focus()
  await page.keyboard.press('ArrowRight')
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(page.getByLabel('Clip timeline start')).toHaveValue('1')
  await expect(page.getByLabel('Clip source start')).toHaveValue('0.5')
})

test('numeric passage edits follow beat snapping and retain exact values when it is off', async ({ page }) => {
  await page.route('**/api/analyze/**', route => route.fulfill({ json: route.request().url().includes('/tempo')
    ? { bpm: 120, confidence: 0.9, alternatives: [], firstBeat: 0, downbeat: 0, beats: [0, 0.5], beatConfidence: 0.9, fallback: false }
    : { key: null, confidence: 0, alternatives: [] } }))
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(wave('vocals.wav', 8))
  const naming = page.getByRole('dialog', { name: 'Name source song' })
  await naming.getByLabel('Song name').fill('Precise edits')
  await naming.getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByRole('button', { name: 'Snap offsets to beat grid' })).toBeEnabled()
  const edit = page.getByRole('button', { name: 'Edit passage vocals.wav' })
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await edit.click()
  await editor.getByLabel('Clip source start').fill('0.24')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await edit.click()
  await expect(editor.getByLabel('Clip source start')).toHaveValue('0')
  await editor.getByLabel('Clip timeline start').fill('0.74')
  await editor.getByLabel('Clip source end').fill('6.23')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await edit.click()
  await expect(editor.getByLabel('Clip timeline start')).toHaveValue('0.5')
  await expect(editor.getByLabel('Clip source end')).toHaveValue('6')
  await editor.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Snap offsets to beat grid' }).click()
  await edit.click()
  await editor.getByLabel('Clip timeline start').fill('0.74')
  await editor.getByLabel('Clip source end').fill('6.23')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await edit.click()
  await expect(editor.getByLabel('Clip timeline start')).toHaveValue('0.74')
  await expect(editor.getByLabel('Clip source end')).toHaveValue('6.23')
})

test('playback, snap and saving stay available while scrolling a narrow timeline', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 650 })
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(Array.from({ length: 8 }, (_, i) => wave('stem-' + i + '.wav', 3)))
  const naming = page.getByRole('dialog', { name: 'Name source song' })
  await naming.getByLabel('Song name').fill('Long timeline')
  await naming.getByRole('button', { name: 'Add stems' }).click()
  await page.locator('.row').last().scrollIntoViewIfNeeded()
  for (const control of [page.getByRole('button', { name: 'Play', exact: true }), page.getByRole('button', { name: 'Snap offsets to beat grid' }), page.getByRole('button', { name: 'Save arrangement' })]) {
    const box = await control.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.y + box!.height).toBeLessThanOrEqual(650)
  }
  await page.getByRole('button', { name: 'Save arrangement' }).click()
  await expect(page.getByLabel('Timeline zoom')).toContainText('Use Import stem files in the library before saving direct WAV files.')
})

test('trim, split, duplicate and delete passages without overlapping', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Add timeline stem files').setInputFiles(wave('vocals.wav', 8))
  const naming = page.getByRole('dialog', { name: 'Name source song' })
  await naming.getByLabel('Song name').fill('Clip song')
  await naming.getByRole('button', { name: 'Add stems' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  let editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Clip source start').fill('2')
  await editor.getByLabel('Clip source end').fill('6')
  await editor.getByLabel('Clip timeline start').fill('1')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Split source time').fill('4')
  await editor.getByRole('button', { name: 'Split', exact: true }).click()
  await expect(page.getByRole('button', { name: /Select passage \d vocals.wav/ })).toHaveCount(2)
  const handle = page.getByRole('button', { name: 'Move vocals.wav' }).first()
  const rect = await handle.boundingBox()
  if (!rect) throw new Error('Move handle missing')
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
  await page.mouse.down()
  await page.mouse.move(rect.x + rect.width / 2 + 150, rect.y + rect.height / 2)
  await page.mouse.up()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).first().click()
  editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await expect(editor.getByLabel('Clip timeline start')).toHaveValue('1')
  await editor.getByLabel('Clip timeline start').fill('2')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await expect(editor.getByRole('alert')).toContainText('does not overlap')
  await editor.getByRole('button', { name: 'Duplicate' }).click()
  await expect(page.getByRole('button', { name: /Select passage \d vocals.wav/ })).toHaveCount(3)
  await page.getByRole('button', { name: 'Select passage 3 vocals.wav' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await page.getByRole('dialog', { name: 'Edit clip vocals.wav' }).getByRole('button', { name: 'Delete clip' }).click()
  await expect(page.getByRole('button', { name: /Select passage \d vocals.wav/ })).toHaveCount(2)
})

test('plays only a selected passage at its timeline position', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const url = '/transport.ts'
    const { Transport }: typeof import('../app/transport') = await import(url)
    const context = new OfflineAudioContext(1, 4000, 8000)
    const buffer = context.createBuffer(1, 4000, 8000)
    buffer.getChannelData(0).fill(0.5, 800, 2400)
    const transport = new Transport(context, [buffer], [0], context.destination,
      [{ sourceStart: 0.1, sourceEnd: 0.3, start: 0.2 }])
    transport.play()
    const audio = await context.startRendering()
    return { before: audio.getChannelData(0)[800], during: audio.getChannelData(0)[2400], after: audio.getChannelData(0)[3600] }
  })
  expect(result.before).toBe(0)
  expect(result.during).toBeCloseTo(0.5)
  expect(result.after).toBe(0)
})

test('playback and export agree for separated passages', async ({ page }) => {
  await page.goto('/')
  const differences = await page.evaluate(async () => {
    const transportUrl = '/transport.ts', exportUrl = '/export.ts'
    const { Transport }: typeof import('../app/transport') = await import(transportUrl)
    const { renderMix }: typeof import('../app/export') = await import(exportUrl)
    const context = new OfflineAudioContext(2, 6000, 8000)
    const buffer = context.createBuffer(1, 4000, 8000)
    buffer.getChannelData(0).fill(0.4)
    const clips = [{ start: 0.1, sourceStart: 0.05, sourceEnd: 0.15 }, { start: 0.4, sourceStart: 0.2, sourceEnd: 0.3 }]
    const mix = clips.map(clip => ({ clip, buffer, song: { offset: 0 }, volume: 0.7, muted: false, solo: false }))
    const player = new Transport(context, [buffer, buffer], [0, 0], context.destination, clips)
    player.setMix(mix)
    player.play()
    const rendered = await context.startRendering()
    const bytes = new DataView(await (await renderMix(mix, 8000)).arrayBuffer())
    let max = 0
    for (let i = 0; i < (bytes.byteLength - 44) / 8; i++) max = Math.max(max, Math.abs(rendered.getChannelData(0)[i] - bytes.getFloat32(44 + i * 8, true)))
    return max
  })
  expect(differences).toBeLessThan(0.00001)
})

test('playback and export agree for a tempo-matched source passage', async ({ page }) => {
  await page.goto('/')
  const differences = await page.evaluate(async () => {
    const transportUrl = '/transport.ts', exportUrl = '/export.ts', mappingUrl = '/clipMapping.ts'
    const { Transport }: typeof import('../app/transport') = await import(transportUrl)
    const { renderMix }: typeof import('../app/export') = await import(exportUrl)
    const { effectiveClip }: typeof import('../app/clipMapping') = await import(mappingUrl)
    const context = new OfflineAudioContext(2, 6400, 8000)
    const buffer = context.createBuffer(1, 6400, 8000)
    buffer.getChannelData(0).fill(0.4, 1600, 4800)
    const clip = effectiveClip({ start: 0.1, sourceStart: 0.25, sourceEnd: 0.75 }, 1.25)
    const mix = [{ clip, buffer, song: { offset: 0 }, volume: 0.7, muted: false, solo: false }]
    const player = new Transport(context, [buffer], [0], context.destination, [clip])
    player.setMix(mix); player.play()
    const rendered = await context.startRendering()
    const bytes = new DataView(await (await renderMix(mix, 8000)).arrayBuffer())
    let max = 0
    for (let i = 0; i < (bytes.byteLength - 44) / 8; i++) max = Math.max(max, Math.abs(rendered.getChannelData(0)[i] - bytes.getFloat32(44 + i * 8, true)))
    return { max, first: rendered.getChannelData(0)[1600], after: rendered.getChannelData(0)[5000] }
  })
  expect(differences.max).toBeLessThan(0.00001)
  expect(differences.first).toBeCloseTo(0.28)
  expect(differences.after).toBe(0)
})

test('seeking into a clip fade resumes at the correct level', async ({ page }) => {
  await page.goto('/')
  const sample = await page.evaluate(async () => {
    const url = '/transport.ts'
    const { Transport }: typeof import('../app/transport') = await import(url)
    const context = new OfflineAudioContext(1, 800, 8000)
    const buffer = context.createBuffer(1, 8000, 8000)
    buffer.getChannelData(0).fill(1)
    const transport = new Transport(context, [buffer], [0], context.destination, [{ start: 0, sourceStart: 0, sourceEnd: 0.5 }])
    transport.seek(0.0025)
    transport.play()
    return (await context.startRendering()).getChannelData(0)[0]
  })
  expect(sample).toBeCloseTo(0.5, 2)
})

test('both channels land on the same frames across a pause, resume and live seek', async ({ page }) => {
  await page.goto('/')
  const frames = await page.evaluate(async () => {
    const url = '/transport.ts'
    const { Transport }: typeof import('../app/transport') = await import(url)
    const context = new OfflineAudioContext(2, 32768, 16384)
    const stems = [0, 1].map(channel => {
      const buffer = context.createBuffer(2, 32768, 16384)
      for (const frame of [4096, 8192, 12288, 24576]) buffer.getChannelData(channel)[frame] = 0.5
      return buffer
    })
    const transport = new Transport(context, stems)
    const paused = context.suspend(0.375)
    const resumed = context.suspend(0.625)
    const seek = context.suspend(1)
    transport.play()
    const rendered = context.startRendering()
    await paused
    transport.pause()
    await context.resume()
    await resumed
    transport.play()
    await context.resume()
    await seek
    transport.seek(1.25)
    await context.resume()
    const result = await rendered
    return [0, 1].map(c => Array.from(result.getChannelData(c))
      .flatMap((value, index) => value ? [index] : []))
  })
  expect(frames).toEqual([[4096, 12288, 20480], [4096, 12288, 20480]])
})

test('select labeled WAVs and control the shared playhead past the shorter stem', async ({ page }) => {
  await page.goto('/')
  const input = page.getByLabel('Add timeline stem files')
  await expect(input).toHaveCount(1, { timeout: 2000 })
  await input.setInputFiles([wave('guitar.wav', 8), wave('bass.wav', 2)])
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 1')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  for (const name of ['guitar.wav', 'bass.wav']) {
    await expect(page.getByTitle(name, { exact: true })).toBeVisible()
    const canvas = page.getByRole('img', { name: name + ' waveform' })
    await expect(canvas).toBeVisible()
    await expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) =>
      el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data.some(v => v > 0)
    )).toBe(true)
  }
  const seek = page.getByRole('slider', { name: 'Seek' })
  const position = async () => Number(await seek.inputValue())
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(position).toBeGreaterThan(0.1)
  await page.getByRole('button', { name: 'Pause' }).click()
  const paused = await position()
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 120)))
  expect(await position()).toEqual(paused)
  await seek.click()
  expect(await position()).toBeCloseTo(4, 1)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(position).toBeGreaterThan(4.1)
  await seek.press('End')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(position).toBeLessThan(2)
})

test('finishes at the longest stem and resets when new material is added', async ({ page }) => {
  await page.goto('/')
  const input = page.getByLabel('Add timeline stem files')
  await input.setInputFiles([wave('short.wav', 1), wave('second.wav', 2)])
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 1')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  const seek = page.getByRole('slider', { name: 'Seek' })
  const play = page.getByRole('button', { name: 'Play', exact: true })
  await play.click()
  await expect(seek).toHaveValue('2')
  await expect(play).toBeVisible()
  await play.click()
  await input.setInputFiles([wave('third.wav', 3), { name: 'broken.wav', mimeType: 'audio/wav', buffer: Buffer.from('broken') }])
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 2')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByRole('alert')).toContainText('broken.wav')
  await expect(page.getByRole('img')).toHaveCount(3)
  await expect(seek).toHaveValue('0')
  await expect(play).toBeVisible()
})

test('adding a stem cancels playback waiting for the audio device', async ({ page }) => {
  await page.addInitScript(() => {
    const resume = AudioContext.prototype.resume
    AudioContext.prototype.resume = async function () {
      const pending = new Promise<void>(resolve =>
        window.addEventListener('release-device', () => resolve(), { once: true }))
      await resume.call(this)
      await pending
    }
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      document.body.dataset.started = 'yes'
      start.apply(this, args)
    }
  })
  await page.goto('/')
  const input = page.getByLabel('Add timeline stem files')
  await input.setInputFiles(wave('one.wav', 5))
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 1')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await input.setInputFiles(wave('two.wav', 5))
  await page.getByRole('dialog', { name: 'Name source song' }).getByLabel('Song name').fill('Song 2')
  await page.getByRole('dialog', { name: 'Name source song' }).getByRole('button', { name: 'Add stems' }).click()
  await expect(page.getByText('two.wav')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('release-device')))
  expect(await page.locator('body').getAttribute('data-started')).toBeNull()
})
