import { test, expect } from '@playwright/test'
import { wave } from './wave'

const tonics: Record<string, { tonic: string, mode: string, camelot: string }> = {
  'C major': { tonic: 'C', mode: 'major', camelot: '8B' },
  'C minor': { tonic: 'C', mode: 'minor', camelot: '5A' },
  'C# minor': { tonic: 'C#', mode: 'minor', camelot: '12A' },
  'D major': { tonic: 'D', mode: 'major', camelot: '10B' },
}

const tempoReply = (bpm = 100) => ({
  bpm, confidence: 0.9, alternatives: [], firstBeat: 0, downbeat: 0,
  beats: [0], beatConfidence: 0.8, fallback: false,
})

const keyReply = (label: string) => {
  const key = tonics[label]
  return {
    key: { ...key, label, confidence: 0.9 }, confidence: 0.9,
    alternatives: [],
  }
}

function wav(frames: number, sampleRate: number, channels: number, constant?: number) {
  const dataSize = frames * channels * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF'); buffer.writeUInt32LE(36 + dataSize, 4); buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(channels, 22)
  buffer.writeUInt32LE(sampleRate, 24); buffer.writeUInt32LE(sampleRate * channels * 2, 28)
  buffer.writeUInt16LE(channels * 2, 32); buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36); buffer.writeUInt32LE(dataSize, 40)
  for (let frame = 0; frame < frames; frame++) {
    const sample = constant === undefined
      ? Math.round(5000 * Math.sin(frame / 20))
      : Math.round(constant * 32767)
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

async function mockAnalysis(page: import('@playwright/test').Page, keys: string[], bpms = [100, 100]) {
  let keyIndex = 0
  let tempoIndex = 0
  await page.route('**/api/analyze/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/tempo')) {
      const bpm = bpms[Math.min(tempoIndex++, bpms.length - 1)]
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(tempoReply(bpm)) })
    } else {
      const key = keys[Math.min(keyIndex++, keys.length - 1)]
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(keyReply(key)) })
    }
  })
}

async function mockTransform(page: import('@playwright/test').Page, options: {
  gate?: () => Promise<void>
  failAttempt?: (attempt: number) => boolean
  constant?: number
} = {}) {
  let attempts = 0
  const calls: string[] = []
  await page.route('**/api/transform/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const body = request.postDataBuffer()!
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
    const target = url.searchParams.get('target_frames')
    const frames = target === null ? body.readUInt32LE(40) / (channels * 4) : Number(target)
    await route.fulfill({ contentType: 'audio/wav',
      body: wav(frames, sampleRate, channels, options.constant) })
  })
  return calls
}

async function addTwoFullSongs(page: import('@playwright/test').Page) {
  await addStems(page, [wave('drums.wav', 4), wave('vocals.wav', 4), wave('guitar.wav', 4)], 'Song 1')
  await expect(page.getByLabel('Detected key Song 1')).toHaveText('C major · 8B')
  await addStems(page, [wave('vocals.wav', 4), wave('bass.wav', 4), wave('drums.wav', 4)], 'Song 2')
  await expect(page.getByLabel('Detected key Song 2')).toHaveText('C minor · 5A')
}

test('key compatibility, shift limits and recommendation scopes follow the matching rules', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const url = '/matching.ts'
    const matching: typeof import('../app/matching') = await import(url)
    const key = (tonic: string, mode: string) => ({
      tonic, mode, label: tonic + ' ' + mode, camelot: '', confidence: 1,
    })
    const cMajor = key('C', 'major')
    const cMinor = key('C', 'minor')
    const aMinor = key('A', 'minor')
    const cSharpMinor = key('C#', 'minor')
    const song = (id: string, name: string, analysisKey: ReturnType<typeof key>) => ({
      id, name, color: '#fff', offset: 0,
      analysis: {
        status: 'ready' as const, fingerprint: '',
        result: {
          bpm: 100, bpmConfidence: 1, bpmAlternatives: [], key: analysisKey,
          keyConfidence: 1, keyAlternatives: [], firstBeat: null, downbeat: null,
          beats: [], beatConfidence: 0, tempoFallback: false,
        },
      },
    })
    const stem = (id: string, owner: ReturnType<typeof song>, sound: string,
      extra: Record<string, unknown> = {}) => ({
      id, name: sound.toLowerCase() + '.wav', sound, song: owner,
      buffer: {} as AudioBuffer, originalBuffer: {} as AudioBuffer,
      volume: 1, muted: false, solo: false, ...extra,
    })
    const ref = song('s1', 'Song 1', cMajor)
    const src = song('s2', 'Song 2', cMinor)
    const compatible = matching.keysCompatible(cMajor, aMinor) &&
      matching.keysCompatible(cMajor, key('G', 'major')) &&
      matching.keysCompatible(cMajor, key('F', 'major')) &&
      !matching.keysCompatible(cMajor, cMinor) &&
      !matching.keysCompatible(cMajor, key('D', 'minor'))
    const shifts = {
      same: matching.findKeyShift(cMajor, cMajor),
      majorToMinor: matching.findKeyShift(cMajor, cMinor),
      minorToMajor: matching.findKeyShift(cMinor, cMajor),
      beyond: matching.findKeyShift(cMajor, cSharpMinor),
      nearest: matching.nearestKeyShift(cMajor, cSharpMinor),
    }
    const drums = stem('d', src, 'Drums')
    const vocals = stem('v', src, 'Vocals')
    const bass = stem('b', src, 'Bass')
    const strings = stem('x', src, 'Strings')
    const scopeRules = {
      drumsWhole: matching.stemAffectedByKeyScope(drums, 'whole-song-except-drums'),
      drumsVocals: matching.stemAffectedByKeyScope(drums, 'vocals-only'),
      vocalsOnly: matching.stemAffectedByKeyScope(vocals, 'vocals-only'),
      bassOnly: matching.stemAffectedByKeyScope(bass, 'vocals-only'),
      wholeBass: matching.stemAffectedByKeyScope(bass, 'whole-song-except-drums'),
      wholeCustom: matching.stemAffectedByKeyScope(strings, 'whole-song-except-drums'),
    }
    const refGuitar = stem('rg', ref, 'Guitar')
    const refDrums = stem('rd', ref, 'Drums')
    const refVocals = stem('rv', ref, 'Vocals')
    const vocalOverInstrumental = matching.recommendKeyMatch(
      [refDrums, refGuitar, drums, vocals, stem('sb', src, 'Bass', { muted: true })],
      ref, src)
    const instrumentalOnly = song('s2', 'Song 2', cMinor)
    const instGuitar = stem('ig', instrumentalOnly, 'Guitar')
    const sourceVocalStems = [stem('iv', instrumentalOnly, 'Vocals'), instGuitar]
    const refVocalOnly = matching.recommendKeyMatch(
      [refDrums, refVocals, instGuitar, sourceVocalStems[0]], ref, instrumentalOnly)
    const fullSourceStems = [drums, vocals, bass]
    const fullReferenceStems = [refDrums, refGuitar, refVocals]
    const fullBoth = matching.recommendKeyMatch(
      [...fullReferenceStems, ...fullSourceStems], ref, src)
    const beyond = matching.recommendKeyMatch(
      [refDrums, refGuitar, drums, vocals], ref, song('s3', 'Song 3', cSharpMinor))
    return {
      compatible, shifts, scopeRules,
      vocalRec: {
        kind: vocalOverInstrumental.kind,
        owner: vocalOverInstrumental.recommended?.ownerSongId,
        scope: vocalOverInstrumental.recommended?.scope,
        semitones: vocalOverInstrumental.recommended?.semitones,
        warnings: vocalOverInstrumental.recommended?.warnings,
      },
      refRec: {
        kind: refVocalOnly.kind,
        owner: refVocalOnly.recommended?.ownerSongId,
        scope: refVocalOnly.recommended?.scope,
        semitones: refVocalOnly.recommended?.semitones,
        warnings: refVocalOnly.recommended?.warnings,
      },
      fullOptions: fullBoth.options.map(option => ({
        owner: option.ownerSongId, scope: option.scope,
        semitones: option.semitones, recommended: option.recommended,
        warnings: option.warnings.length,
      })),
      beyond: { kind: beyond.kind, nearest: beyond.nearestSemitones },
      drumsWhole: matching.stemAffectedByKeyScope(drums, 'whole-song-except-drums'),
    }
  })
  expect(result.compatible).toBe(true)
  expect(result.shifts).toEqual({ same: 0, majorToMinor: 3, minorToMajor: -3, beyond: null, nearest: 4 })
  expect(result.scopeRules).toEqual({
    drumsWhole: false, drumsVocals: false, vocalsOnly: true, bassOnly: false,
    wholeBass: true, wholeCustom: true,
  })
  expect(result.vocalRec).toMatchObject({ kind: 'options', owner: 's2', scope: 'vocals-only', semitones: -3, warnings: [] })
  expect(result.refRec).toMatchObject({ kind: 'options', owner: 's1', scope: 'vocals-only', semitones: 3, warnings: [] })
  expect(result.fullOptions).toHaveLength(4)
  expect(result.fullOptions.find(option => option.recommended)).toMatchObject({
    owner: 's2', scope: 'whole-song-except-drums', semitones: -3,
  })
  expect(result.fullOptions.find(option => option.owner === 's2' && option.scope === 'vocals-only')?.warnings).toBe(1)
  expect(result.fullOptions.find(option => option.owner === 's1' && option.scope === 'vocals-only')?.warnings).toBe(1)
  expect(result.beyond).toEqual({ kind: 'beyond-limit', nearest: -4 })
})

test('long song names and key options fit inside the collapsible cards without page overflow', async ({ page }) => {
  await mockAnalysis(page, ['C major', 'C minor'])
  await page.goto('/')
  const longA = '[HQ - FLAC] Dr. Dre - Still Dre ft. Snoop Dogg'
  const longB = 'Eve - Let Me Blow Ya Mind (Remastered) [Audio HQ]'
  await addStems(page, [wave('drums.wav', 4), wave('guitar.wav', 4)], longA)
  await expect(page.getByLabel('Detected key ' + longA)).toHaveText('C major · 8B')
  await addStems(page, [wave('vocals.wav', 4), wave('bass.wav', 4), wave('drums.wav', 4)], longB)
  await expect(page.getByLabel('Detected key ' + longB)).toHaveText('C minor · 5A')
  await expect(page.getByRole('button', { name:
    `Shift ${longB} Vocals only -3 st to C major` })).toBeVisible()
  const layout = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.analysis-card')]
    const panel = document.querySelector('.analysis-cards')!.getBoundingClientRect()
    return {
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      cardOverflow: cards.map(card => card.getBoundingClientRect().right - panel.right),
      buttons: [...document.querySelectorAll('.analysis-action')].map(button =>
        button.scrollWidth - button.clientWidth),
    }
  })
  expect(layout.pageOverflow).toBeLessThanOrEqual(0)
  expect(layout.cardOverflow.every(value => value <= 1)).toBe(true)
  expect(layout.buttons.every(value => value <= 1)).toBe(true)
})

test('recommended key match shifts whole song except Drums, applies effective audio and reverts', async ({ page }) => {
  await mockAnalysis(page, ['C major', 'C minor'])
  let openGate!: () => void
  const gate = new Promise<void>(resolve => { openGate = resolve })
  const transformCalls = await mockTransform(page, { gate: () => gate })
  await page.goto('/')
  await addTwoFullSongs(page)
  const card = page.getByLabel('Analysis Song 2')
  const recommended = 'Shift Song 2 whole song except Drums -3 st to C major'
  await expect(page.getByRole('button', { name: recommended })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Shift Song 2 Vocals only -3 st to C major' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Shift Song 1 whole song except Drums +3 st to C minor' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Shift Song 1 Vocals only +3 st to C minor' })).toBeVisible()
  await expect(card).toContainText('Pitched instrumentals from Song 2 remain in the original key and may clash.')
  await expect(card).toContainText('Affects: vocals.wav, bass.wav (Drums unchanged)')
  await page.getByRole('button', { name: recommended }).click()
  await expect(page.getByLabel('Key match status Song 2')).toContainText('Matching key for Song 2')
  openGate()
  await expect(page.getByLabel('Key match Song 2')).toHaveText(
    'Shifted whole song except Drums -3 st to C major')
  await expect(page.getByRole('button', { name: 'Revert key match for Song 2' })).toBeVisible()
  expect(transformCalls).toHaveLength(2)
  for (const query of transformCalls) {
    const params = new URLSearchParams(query)
    expect(params.get('stretch_ratio')).toBe('1')
    expect(params.get('semitones')).toBe('-3')
    expect(params.get('target_frames')).toBeNull()
  }
  await expect(page.getByRole('img')).toHaveCount(6)
  await page.getByRole('button', { name: 'Revert key match for Song 2' }).click()
  await expect(page.getByRole('button', { name: recommended })).toBeVisible()
  await expect(page.getByLabel('Key match Song 2')).toHaveCount(0)
  expect(transformCalls).toHaveLength(2)
})

test('shifting the reference side changes the reference key context and can be reverted', async ({ page }) => {
  await mockAnalysis(page, ['C major', 'C minor'])
  const transformCalls = await mockTransform(page)
  await page.goto('/')
  await addTwoFullSongs(page)
  await page.getByRole('button', { name: 'Shift Song 1 whole song except Drums +3 st to C minor' }).click()
  await expect(page.getByLabel('Key match Song 1')).toHaveText(
    'Shifted whole song except Drums +3 st to C minor')
  expect(transformCalls).toHaveLength(2)
  await expect(page.getByLabel('Analysis Song 2')).toContainText(
    'Keys are compatible (C minor ↔ Eb major) — no shift needed.')
  await page.getByRole('button', { name: 'Revert key match for Song 1' }).click()
  await expect(page.getByRole('button', { name: 'Shift Song 1 whole song except Drums +3 st to C minor' })).toBeVisible()
})

test('manual key shift beyond three semitones requires a warning and still applies', async ({ page }) => {
  await mockAnalysis(page, ['C major', 'C# minor'])
  const transformCalls = await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4), wave('guitar.wav', 4)], 'Song 1')
  await expect(page.getByLabel('Detected key Song 1')).toHaveText('C major · 8B')
  await addStems(page, [wave('vocals.wav', 4), wave('bass.wav', 4), wave('drums.wav', 4)], 'Song 2')
  await expect(page.getByLabel('Detected key Song 2')).toHaveText('C# minor · 12A')
  const card = page.getByLabel('Analysis Song 2')
  await expect(card).toContainText('No automatic key match within ±3 semitones; nearest compatible shift is -4 st — manual override required.')
  await expect(card).toContainText('Outside recommended ±3 semitones — artifacts possible')
  await expect(page.getByRole('button', { name: 'Apply manual key match for Song 2' })).toBeEnabled()
  await page.getByRole('button', { name: 'Apply manual key match for Song 2' }).click()
  await expect(page.getByLabel('Key match Song 2')).toHaveText(
    'Shifted whole song except Drums -4 st to C major')
  expect(transformCalls).toHaveLength(2)
  for (const query of transformCalls) {
    expect(new URLSearchParams(query).get('semitones')).toBe('-4')
  }
})

test('key match failure is atomic, logged, retryable and revoked on reference key change', async ({ page }) => {
  await mockAnalysis(page, ['C major', 'C minor'])
  const transformCalls = await mockTransform(page, { failAttempt: attempt => attempt === 2 })
  await page.goto('/')
  await addTwoFullSongs(page)
  const recommended = 'Shift Song 2 whole song except Drums -3 st to C major'
  await page.getByRole('button', { name: recommended }).click()
  const card = page.getByLabel('Analysis Song 2')
  await expect(card).toContainText('Key match failed: Engine offline')
  await expect(page.getByText('Key match failed for Song 2: Engine offline')).toBeVisible()
  await expect(page.getByLabel('Key match Song 2')).toHaveCount(0)
  expect(transformCalls).toHaveLength(2)
  await page.getByRole('button', { name: 'Retry key match for Song 2' }).click()
  await expect(page.getByLabel('Key match Song 2')).toHaveText(
    'Shifted whole song except Drums -3 st to C major')
  expect(transformCalls).toHaveLength(4)
  await page.getByLabel('Key override for Song 1').selectOption('D major')
  await expect(card).toContainText('Key match stale — apply again.')
  await expect(page.getByLabel('Key match Song 2')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Revert key match for Song 2' })).toHaveCount(0)
})

test('tempo and key matches compose on effective audio and each reverts independently', async ({ page }) => {
  await mockAnalysis(page, ['C major', 'C minor'], [100, 80])
  const transformCalls = await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4), wave('vocals.wav', 4), wave('guitar.wav', 4)], 'Song 1')
  await expect(page.getByLabel('Detected key Song 1')).toHaveText('C major · 8B')
  await addStems(page, [wave('vocals.wav', 10), wave('bass.wav', 10), wave('drums.wav', 10)], 'Song 2')
  await expect(page.getByLabel('Detected key Song 2')).toHaveText('C minor · 5A')
  await expect(page.getByLabel('Detected BPM Song 2')).toHaveText('80.0 BPM')
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await expect(page.getByLabel('Tempo match Song 2')).toHaveText('Matched to 100.0 BPM (×1.250)')
  expect(transformCalls).toHaveLength(3)
  await page.getByRole('button', { name: 'Shift Song 2 whole song except Drums -3 st to C major' }).click()
  await expect(page.getByLabel('Key match Song 2')).toHaveText(
    'Shifted whole song except Drums -3 st to C major')
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '8')
  expect(transformCalls).toHaveLength(5)
  const sampleRate = await page.evaluate(async () => { const context = new AudioContext(); const rate = context.sampleRate; await context.close(); return rate })
  for (const query of transformCalls.slice(3)) {
    const params = new URLSearchParams(query)
    expect(params.get('stretch_ratio')).toBe('1.25')
    expect(params.get('semitones')).toBe('-3')
    expect(params.get('target_frames')).toBe(String(8 * sampleRate))
  }
  await page.getByRole('button', { name: 'Revert tempo match for Song 2' }).click()
  await expect(page.getByRole('button', { name: 'Match tempo for Song 2' })).toBeVisible()
  await expect(page.getByLabel('Key match Song 2')).toHaveText(
    'Shifted whole song except Drums -3 st to C major')
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
  expect(transformCalls).toHaveLength(7)
  for (const query of transformCalls.slice(5)) {
    const params = new URLSearchParams(query)
    expect(params.get('stretch_ratio')).toBe('1')
    expect(params.get('semitones')).toBe('-3')
    expect(params.get('target_frames')).toBeNull()
  }
  await page.getByRole('button', { name: 'Revert key match for Song 2' }).click()
  await expect(page.getByRole('button', { name: 'Shift Song 2 whole song except Drums -3 st to C major' })).toBeVisible()
})

test('key matching preserves an edited vocal passage and leaves drums unshifted', async ({ page }) => {
  await mockAnalysis(page, ['C major', 'C minor'])
  const calls = await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('guitar.wav', 4)], 'Reference')
  await expect(page.getByLabel('Detected key Reference')).toHaveText('C major · 8B')
  await addStems(page, [wave('vocals.wav', 10), wave('drums.wav', 10)], 'Passage')
  await expect(page.getByLabel('Detected key Passage')).toHaveText('C minor · 5A')
  await page.getByRole('button', { name: 'Snap offsets to beat grid' }).click()
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
  await editor.getByLabel('Clip source start').fill('2')
  await editor.getByLabel('Clip source end').fill('6')
  await editor.getByLabel('Clip timeline start').fill('1')
  await editor.getByRole('button', { name: 'Apply' }).click()
  await page.getByRole('button', { name: 'Shift Passage whole song except Drums -3 st to C major' }).click()
  await expect(page.getByLabel('Key match Passage')).toContainText('Drums')
  expect(calls).toHaveLength(1)
  expect(new URLSearchParams(calls[0]).get('semitones')).toBe('-3')
  await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
  await expect(editor.getByLabel('Clip source start')).toHaveValue('2')
  await expect(editor.getByLabel('Clip source end')).toHaveValue('6')
  await expect(editor.getByLabel('Clip timeline start')).toHaveValue('1')
})

test('changing a matched stem to Drums clears its pitch shift', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: async () => {
      const root = await navigator.storage.getDirectory()
      return root.getFileHandle('drum-scope.wav', { create: true })
    } })
  })
  await mockAnalysis(page, ['C major', 'C minor'])
  await mockTransform(page, { constant: 0.5 })
  await page.goto('/')
  await addStems(page, [wave('guitar.wav', 4)], 'Reference')
  await expect(page.getByLabel('Detected key Reference')).toHaveText('C major · 8B')
  await addStems(page, [wave('vocals.wav', 4)], 'Passage')
  await expect(page.getByLabel('Detected key Passage')).toHaveText('C minor · 5A')
  await page.getByRole('button', { name: 'Mute Reference guitar.wav' }).click()
  await page.getByRole('button', { name: 'Shift Passage whole song except Drums -3 st to C major' }).click()
  await expect(page.getByLabel('Key match Passage')).toBeVisible()
  await page.getByRole('button', { name: 'Assign Passage vocals.wav' }).click()
  const assignment = page.getByRole('dialog', { name: 'Assign stem' })
  await assignment.getByLabel('Sound group').fill('Drums')
  await assignment.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByLabel('Key match Passage')).toHaveCount(0)
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Saved drum-scope.wav.')).toBeAttached()
  const sample = await page.evaluate(async () => {
    const file = await (await (await navigator.storage.getDirectory()).getFileHandle('drum-scope.wav')).getFile()
    const bytes = new DataView(await file.arrayBuffer()), rate = bytes.getUint32(24, true)
    return bytes.getFloat32(44 + Math.round(0.5 * rate) * 8, true)
  })
  expect(Math.abs(sample)).toBeLessThan(0.3)
})

test('a pending match revert does not commit after song membership changes', async ({ page }) => {
  await mockAnalysis(page, ['C major', 'C minor'], [100, 80])
  let block = false, started!: () => void, release!: () => void
  const pending = new Promise<void>(resolve => { started = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  await mockTransform(page, { gate: () => { if (!block) return Promise.resolve(); started(); return gate } })
  try {
    await page.goto('/')
    await addStems(page, [wave('vocals.wav', 4)], 'Song 1')
    await expect(page.getByLabel('Detected key Song 1')).toHaveText('C major · 8B')
    await addStems(page, [wave('vocals.wav', 10), wave('bass.wav', 10)], 'Song 2')
    await expect(page.getByLabel('Detected key Song 2')).toHaveText('C minor · 5A')
    await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
    await expect(page.getByLabel('Tempo match Song 2')).toBeVisible()
    await page.getByRole('button', { name: 'Shift Song 2 whole song except Drums -3 st to C major' }).click()
    await expect(page.getByLabel('Key match Song 2')).toBeVisible()
    block = true
    await page.getByRole('button', { name: 'Revert tempo match for Song 2' }).click()
    await pending
    await page.getByRole('button', { name: 'Select passage 1 bass.wav' }).click()
    await page.getByRole('button', { name: 'Edit passage bass.wav' }).click()
    await page.getByRole('dialog', { name: 'Edit clip bass.wav' }).getByRole('button', { name: 'Delete clip' }).click()
    await expect(page.getByLabel('Analysis Song 2')).toContainText('Tempo match stale')
    release()
    await expect(page.getByLabel('Tempo match Song 2')).toHaveCount(0)
    await expect(page.getByLabel('Key match Song 2')).toHaveCount(0)
    await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
  } finally { release() }
})

test('reference BPM change revokes combined tempo and key matches without leaving shifted audio behind', async ({ page }) => {
  await mockAnalysis(page, ['C major', 'C minor'], [100, 80])
  await mockTransform(page)
  await page.goto('/')
  await addStems(page, [wave('drums.wav', 4), wave('vocals.wav', 4), wave('guitar.wav', 4)], 'Song 1')
  await expect(page.getByLabel('Detected key Song 1')).toHaveText('C major · 8B')
  await addStems(page, [wave('vocals.wav', 10), wave('bass.wav', 10), wave('drums.wav', 10)], 'Song 2')
  await expect(page.getByLabel('Detected key Song 2')).toHaveText('C minor · 5A')
  await page.getByRole('button', { name: 'Match tempo for Song 2' }).click()
  await expect(page.getByLabel('Tempo match Song 2')).toHaveText('Matched to 100.0 BPM (×1.250)')
  await page.getByRole('button', { name: 'Shift Song 2 whole song except Drums -3 st to C major' }).click()
  await expect(page.getByLabel('Key match Song 2')).toHaveText(
    'Shifted whole song except Drums -3 st to C major')
  await page.getByLabel('BPM override for Song 1').fill('120')
  const card = page.getByLabel('Analysis Song 2')
  await expect(card).toContainText('Tempo match stale — apply again.')
  await expect(card).toContainText('Key match stale — apply again.')
  await expect(page.getByLabel('Tempo match Song 2')).toHaveCount(0)
  await expect(page.getByLabel('Key match Song 2')).toHaveCount(0)
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute('max', '10')
})

test('WAV export renders key-matched effective audio', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: async () => {
      const root = await navigator.storage.getDirectory()
      return root.getFileHandle('mix.wav', { create: true })
    } })
  })
  await mockAnalysis(page, ['C major', 'C minor'])
  await mockTransform(page, { constant: 0.25 })
  await page.goto('/')
  await addTwoFullSongs(page)
  await page.getByRole('button', { name: 'Shift Song 2 whole song except Drums -3 st to C major' }).click()
  await expect(page.getByLabel('Key match Song 2')).toHaveText(
    'Shifted whole song except Drums -3 st to C major')
  await page.getByRole('button', { name: 'Solo Song 2 vocals.wav' }).click()
  await page.getByRole('button', { name: 'Export WAV' }).click()
  await expect(page.getByText('Saved mix.wav.')).toBeAttached({ timeout: 10000 })
  const sample = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const file = await (await root.getFileHandle('mix.wav')).getFile()
    const bytes = await file.arrayBuffer()
    const view = new DataView(bytes)
    const frame = Math.ceil(view.getUint32(24, true) * 0.01)
    return view.getFloat32(44 + frame * 8, true)
  })
  expect(sample).toBeCloseTo(0.25, 3)
})
