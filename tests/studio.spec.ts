import { expect, test, type Page } from '@playwright/test'
import { mkdir, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nameParts } from '../server/parts'

const root = () => process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!
const made: string[] = []

// 16-bit mono WAV at 44.1 kHz from a function of time.
function audio(seconds: number, at: (time: number) => number) {
  const count = Math.round(seconds * 44100), buffer = Buffer.alloc(44 + count * 2)
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(44100, 24)
  buffer.writeUInt32LE(88200, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(count * 2, 40)
  for (let i = 0; i < count; i++) buffer.writeInt16LE(Math.round(at(i / 44100) * 32000), 44 + i * 2)
  return buffer
}
const tone = (hertz: number, size = 0.3) => (time: number) => Math.sin(2 * Math.PI * hertz * time) * size

async function makeSong(name: string, seconds = 32, silentPiano = true) {
  const folder = join(root(), name)
  made.push(folder)
  await mkdir(folder, { recursive: true })
  for (const [stem, hertz] of Object.entries({ vocals: 440, drums: 100, bass: 60, guitar: 700, other: 900 }))
    await writeFile(join(folder, stem + '.wav'), audio(seconds, tone(hertz)))
  if (silentPiano) await writeFile(join(folder, 'piano.wav'), audio(seconds, () => 0))
}
const tempos: Record<string, { bpm: number, downbeat: number }> = {}
async function open(page: Page, screen: 'Editor' | 'Quick mashup' | '' = 'Editor') {
  // Finding the parts of a song takes a while, so only the tests about parts do it.
  await page.route('**/api/studio/parts/*', route => route.fulfill({ json: { parts: [] } }))
  await page.route('**/api/studio/analyze/*', async route => {
    const id = route.request().url().split('/').pop()!
    const { songs } = await (await page.request.get('/api/library', { headers: { 'X-Stem-Request': '1' } })).json()
    const { bpm, downbeat } = tempos[songs.find((song: { id: string }) => song.id === id).name] ?? { bpm: 120, downbeat: 0.5 }
    await route.fulfill({ json: { bpm, bpmConfidence: 0.9, bpmAlternatives: [], key: { tonic: 'D', mode: 'minor', label: 'D minor', camelot: '7A', confidence: 0.8 }, keyConfidence: 0.8,
      keyAlternatives: [], firstBeat: downbeat, downbeat, beats: [], beatConfidence: 0.9, tempoFallback: false, keyVersion: 2 } })
  })
  await page.goto('/studio.html')
  await page.keyboard.press('Escape')   // past the two buttons of the start screen
  if (screen) await page.locator('#screen button', { hasText: screen }).click()
}
async function reload(page: Page) { await page.reload(); await page.keyboard.press('Escape') }
async function ready(page: Page, ...names: string[]) {
  await open(page)
  for (const name of names) await expect(card(page, name)).toContainText(/BPM.*0:\d\d/)
}
const card = (page: Page, name: string) => page.locator('.song').filter({ hasText: name })
const saved = async () => { const store = JSON.parse(await readFile(join(root(), '.studio', 'projects.json'), 'utf8')); return store.projects.find((item: { id: string }) => item.id === store.active) }
const sections = async () => [...(await saved()).tracks[0].sections].sort((a: { start: number }, b: { start: number }) => a.start - b.start)
const settled = (page: Page) => expect(page.locator('#saved')).toHaveText('Saved')
// Width of one beat on screen, measured on the first section.
async function beatWidth(page: Page) {
  await settled(page)
  const [first] = await sections()
  return ((await page.locator('.songrow .clip').first().boundingBox())!.width + 1) / ((first.b - first.a) * (await saved()).bpm / 60)
}
async function seekBar(page: Page, bar: number) {
  const ruler = (await page.locator('#rule').boundingBox())!
  await page.mouse.click(ruler.x + (bar - 1) * 4 * await beatWidth(page) + 0.5, ruler.y + 10)
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })   // a test can end while the page still asks for something
  for (const folder of made.splice(0)) await rm(folder, { recursive: true, force: true })
  await rm(join(root(), '.studio'), { recursive: true, force: true })
  await rm(join(root(), 'library.json'), { force: true })
})

test('adds a song on a bar line, cuts it, changes what plays and keeps everything after a reload', async ({ page }) => {
  await makeSong('Studio one')
  await ready(page, 'Studio one')
  await card(page, 'Studio one').getByRole('button', { name: 'Add to mix' }).click()
  await expect(page.locator('#bpm')).toHaveText('120.0')
  await settled(page)
  // The downbeat is 0.5 s in, one beat at 120 BPM, so the song starts one beat before bar 2.
  expect((await sections())[0].start).toBeCloseTo(3, 6)
  await seekBar(page, 5)
  await expect(page.locator('#pos b')).toHaveText('5.1')
  await page.keyboard.press('s')
  await settled(page)
  let parts = await sections()
  expect(parts).toHaveLength(2)
  expect(parts[1].start).toBeCloseTo(16, 6)
  expect(parts[1].a).toBeCloseTo(6.5, 6)
  expect(parts[0].b).toBeCloseTo(6.5, 6)
  // Only the selected part changes.
  await page.locator('#mix .chips button', { hasText: 'Drums' }).click()
  await expect(page.locator('.songrow .clip .cap').last()).toHaveText('Vocals + Bass + Guitar + Other')
  await expect(page.locator('#mix .chips button', { hasText: 'Piano' })).toHaveCount(0)
  await page.locator('.songrow .seg button', { hasText: 'Vocals' }).click()
  await expect(page.locator('.songrow .clip .cap')).toHaveText(['Vocals', 'Vocals'])
  await page.keyboard.press('Meta+z')
  await page.keyboard.press('Meta+z')
  await expect(page.locator('.songrow .clip .cap')).toHaveText(['All', 'All'])
  await page.keyboard.press('Meta+Shift+z')
  await settled(page)
  await reload(page)
  await expect(page.locator('.songrow .clip .cap')).toHaveText(['All', 'Vocals + Bass + Guitar + Other'])
  parts = await sections()
  expect(parts[1].on.drums).toBe(false)
})

test('moves by whole bars, trims, duplicates and deletes sections', async ({ page }) => {
  await makeSong('Studio moves')
  await ready(page, 'Studio moves')
  await card(page, 'Studio moves').getByRole('button', { name: 'Add to mix' }).click()
  await page.locator('#snap button', { hasText: 'Bar' }).click()
  await seekBar(page, 5)
  await page.keyboard.press('s')
  await settled(page)
  const right = page.locator('.songrow .clip').last(), box = (await right.boundingBox())!, beat = await beatWidth(page)
  await page.mouse.move(box.x + 40, box.y + 30)
  await page.mouse.down()
  await page.mouse.move(box.x + 40 + beat * 4.2, box.y + 30, { steps: 6 })
  await page.mouse.up()
  await settled(page)
  expect((await sections())[1].start).toBeCloseTo(20, 6)
  // Left edge back by one bar: the same music, only more of it.
  const moved = (await page.locator('.songrow .clip').last().boundingBox())!, zoom = moved.width / ((await sections())[1].b - (await sections())[1].a) / 2
  await page.mouse.move(moved.x + 3, moved.y + 30)
  await page.mouse.down()
  await page.mouse.move(moved.x + 3 - zoom * 4, moved.y + 30, { steps: 6 })
  await page.mouse.up()
  await settled(page)
  const trimmed = (await sections())[1]
  expect(trimmed.start).toBeCloseTo(16, 6)
  expect(trimmed.a).toBeCloseTo(4.5, 6)
  await page.keyboard.press('d')
  await settled(page)
  const three = await sections()
  expect(three).toHaveLength(3)
  expect(three[2].start % 4).toBeCloseTo(0, 6)
  expect(three[2].start).toBeGreaterThanOrEqual(three[1].start + (three[1].b - three[1].a) * 2 - 1e-6)
  await page.keyboard.press('Delete')
  await settled(page)
  expect(await sections()).toHaveLength(2)
})

test('moves smoothly, sticks near beats, moves freely with Cmd and in small steps', async ({ page }) => {
  await makeSong('Studio fine')
  await ready(page, 'Studio fine')
  await card(page, 'Studio fine').getByRole('button', { name: 'Add to mix' }).click()
  await expect(page.locator('#snap button.on')).toHaveText('Beat')
  await page.keyboard.press('Meta+z')
  await page.keyboard.press('Meta+Shift+z')
  const start = async () => { await settled(page); return (await sections())[0].start }
  const drag = async (beats: number, key?: string) => {
    const beat = await beatWidth(page), box = (await page.locator('.songrow .clip').first().boundingBox())!
    await page.mouse.move(box.x + 60, box.y + 40)
    if (key) await page.keyboard.down(key)
    await page.mouse.down()
    await page.mouse.move(box.x + 60 + beats * beat, box.y + 40, { steps: 5 })
    await page.mouse.up()
    if (key) await page.keyboard.up(key)
  }
  expect(await start()).toBeCloseTo(3, 6)
  await drag(5.2)
  expect(await start()).toBeCloseTo(8, 6)
  await drag(2.3, 'Meta')
  const free = await start()
  expect(Math.abs(free - 10.3)).toBeLessThan(0.1)
  // Close to a beat again: the song's own beat lands exactly on the line.
  await drag(0.75)
  expect(await start()).toBeCloseTo(11, 6)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  expect(await start()).toBeCloseTo(11.04, 6)
  // An offset set by ear survives a bigger move.
  await drag(3.1)
  expect(await start()).toBeCloseTo(14.04, 6)
  await page.keyboard.press('Shift+ArrowLeft')
  expect(await start()).toBeCloseTo(13.04, 6)
  await page.getByRole('button', { name: 'A bit earlier' }).click()
  expect(await start()).toBeCloseTo(13.02, 6)
  await page.keyboard.press('Meta+z')
  expect(await start()).toBeCloseTo(13.04, 6)
  // Holding the key is one undo step.
  for (let i = 0; i < 10; i++) await page.keyboard.down('ArrowRight')
  await page.keyboard.up('ArrowRight')
  expect(await start()).toBeCloseTo(13.24, 6)
  await page.keyboard.press('Meta+z')
  expect(await start()).toBeCloseTo(13.04, 6)
  // With no section selected the whole track moves together.
  await seekBar(page, 7)
  await page.keyboard.press('s')
  await page.locator('.songrow .h b').click()
  await page.keyboard.press('Shift+ArrowRight')
  await settled(page)
  const parts = await sections()
  expect(parts[0].start).toBeCloseTo(14.04, 6)
  expect(parts[1].start).toBeCloseTo(25, 6)
  // The chosen snap is remembered.
  await page.locator('#snap button', { hasText: 'Off' }).click()
  await settled(page)
  await reload(page)
  await expect(page.locator('#snap button.on')).toHaveText('Off')
})

test('the rendered sound matches the sections, and a cut alone changes nothing', async ({ page }) => {
  await makeSong('Studio sound', 8, false)
  await ready(page, 'Studio sound')
  const result = await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path)
    const { renderProject } = await load('/studio/engine.ts'), model = await load('/studio/model.ts')
    const { songs } = await (await fetch('/api/library', { headers: { 'X-Stem-Request': '1' } })).json()
    const song = songs.find((item: { name: string }) => item.name === 'Studio sound'), context = new OfflineAudioContext(2, 1, 44100)
    const buffers = new Map<string, AudioBuffer>()
    for (const stem of song.stems) buffers.set(stem.id, await context.decodeAudioData(await (await fetch('/api/library/stems/' + stem.id, { headers: { 'X-Stem-Request': '1' } })).arrayBuffer()))
    const build = () => { const project = model.newProject('x'); model.addSong(project, { ...song, analysis: undefined }, 8, 0); project.bpm = 120; return project }
    const render = async (project: unknown) => (await renderProject(project, () => song, (want: { id: string }) => ({ ratio: 1, buffer: buffers.get(want.id) }))).getChannelData(0)
    const power = (data: Float32Array, hertz: number, from: number, to: number) => {
      let re = 0, im = 0
      const a = Math.round(from * 44100), b = Math.round(to * 44100)
      for (let i = a; i < b; i++) { re += data[i] * Math.cos(2 * Math.PI * hertz * i / 44100); im += data[i] * Math.sin(2 * Math.PI * hertz * i / 44100) }
      return 2 * Math.hypot(re, im) / (b - a)
    }
    const whole = await render(build())
    const cutOnly = build(); model.splitAt(cutOnly, cutOnly.tracks[0], 8)
    const cut = await render(cutOnly)
    let difference = 0
    for (let i = 0; i < whole.length; i++) difference = Math.max(difference, Math.abs(whole[i] - cut[i]))
    const parts = build(), second = model.splitAt(parts, parts.tracks[0], 8)
    parts.tracks[0].sections[0].on = { ...model.VOCALS }; second.on = { ...model.INSTRUMENTAL }
    const mixed = await render(parts)
    parts.tracks[0].muted = true
    const muted = await render(parts)
    const solo = build(); solo.tracks[0].stems.bass.solo = true; solo.tracks[0].stems.bass.volume = 0.5
    const bass = await render(solo)
    const late = build(); late.tracks[0].sections[0].start = 4
    const shifted = await render(late)
    // The first second of the vocals, pasted over 4 to 5 s.
    const pasted = build(), track = pasted.tracks[0], board = model.copyTargets(pasted, [{ track, stem: 'vocals', from: 0, to: 2 }], true)
    model.pasteClips(pasted, board, 8, () => track)
    const overlay = await render(pasted)
    track.sections[0].on = { ...model.INSTRUMENTAL }
    const partOnly = await render(pasted)
    let outside = 0
    for (let i = 0; i < whole.length; i++) if (i < 4 * 44100 - 500 || i > 5 * 44100 + 500) outside = Math.max(outside, Math.abs(whole[i] - overlay[i]))
    let offset = 0
    for (let i = 0; i < whole.length - 1000; i += 7) if (i > 1000) offset = Math.max(offset, Math.abs(whole[i] - shifted[i + 88200]))
    return { difference, seconds: whole.length / 44100, vocalsFirst: power(mixed, 440, 1, 3), drumsFirst: power(mixed, 100, 1, 3), vocalsSecond: power(mixed, 440, 5, 7), drumsSecond: power(mixed, 100, 5, 7),
      muted: muted.reduce((a: number, b: number) => Math.max(a, Math.abs(b)), 0), bass: power(bass, 60, 1, 3), vocalsInSolo: power(bass, 440, 1, 3), offset,
      outside, vocalsThere: power(overlay, 440, 4.1, 4.9), drumsThere: power(overlay, 100, 4.1, 4.9), partAlone: power(partOnly, 440, 4.1, 4.9), vocalsElsewhere: power(partOnly, 440, 1, 3) }
  })
  expect(result.seconds).toBeCloseTo(8, 3)
  expect(result.difference).toBeLessThan(1e-4)
  expect(result.vocalsFirst).toBeCloseTo(0.293, 2)
  expect(result.drumsFirst).toBeLessThan(0.001)
  expect(result.vocalsSecond).toBeLessThan(0.001)
  expect(result.drumsSecond).toBeCloseTo(0.293, 2)
  expect(result.muted).toBe(0)
  expect(result.bass).toBeCloseTo(0.1465, 2)
  expect(result.vocalsInSolo).toBeLessThan(0.001)
  expect(result.offset).toBeLessThan(1e-4)
  // A pasted stem replaces the original, it is not added to it, and nothing else changes.
  expect(result.outside).toBeLessThan(1e-4)
  expect(result.vocalsThere).toBeCloseTo(0.293, 2)
  expect(result.drumsThere).toBeCloseTo(0.293, 2)
  expect(result.partAlone).toBeCloseTo(0.293, 2)
  expect(result.vocalsElsewhere).toBeLessThan(0.001)
})

test('plays, follows the position, reacts while playing and pauses', async ({ page }) => {
  await makeSong('Studio play')
  await ready(page, 'Studio play')
  const errors: string[] = []
  page.on('pageerror', error => errors.push(String(error)))
  await card(page, 'Studio play').getByRole('button', { name: 'Add to mix' }).click()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 10000 })
  await page.waitForTimeout(2600)
  const level = () => page.locator('#meter u').first().evaluate(element => 100 - parseFloat((element as HTMLElement).style.clipPath.split(' ')[1]))
  expect(await level()).toBeGreaterThan(30)
  await page.getByRole('button', { name: 'Mute Studio play' }).click()
  await expect.poll(level, { timeout: 4000 }).toBeLessThan(5)
  await page.getByRole('button', { name: 'Mute Studio play' }).click()
  await page.locator('.songrow .seg button', { hasText: 'Instr.' }).click()
  await expect.poll(level, { timeout: 4000 }).toBeGreaterThan(30)
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  const stopped = await page.locator('#pos b').textContent()
  expect(Number(stopped!.split('.')[0])).toBeGreaterThan(1)
  await page.waitForTimeout(400)
  expect(await page.locator('#pos b').textContent()).toBe(stopped)
  expect(errors).toEqual([])
})

test('shows what happens to each tempo and fixes a wrong one separately', async ({ page }) => {
  tempos['Studio fast'] = { bpm: 124, downbeat: 0 }
  await makeSong('Studio base')
  await makeSong('Studio fast')
  await ready(page, 'Studio base', 'Studio fast')
  await card(page, 'Studio base').getByRole('button', { name: 'Add to mix' }).click()
  await card(page, 'Studio fast').getByRole('button', { name: 'Add to mix' }).click()
  await expect(page.locator('.songrow').nth(1)).toContainText('124.0 → 120.0')
  await card(page, 'Studio fast').getByRole('button', { name: /More options/ }).click()
  await page.locator('#pop').getByLabel('Real song BPM').fill('118')
  await page.locator('#pop').getByRole('button', { name: 'Save BPM' }).click()
  await expect(page.locator('.songrow').nth(1)).toContainText('118 BPM typed in, measured 124.0')
  await expect(page.locator('#bpm')).toHaveText('120.0')
  await card(page, 'Studio fast').getByRole('button', { name: /More options/ }).click()
  await page.locator('#pop').getByRole('button', { name: /Use the measured tempo/ }).click()
  await expect(page.locator('.songrow').nth(1)).toContainText('124.0 → 120.0')
  await page.getByRole('button', { name: 'Sync Studio fast' }).click()
  await expect(page.locator('.songrow').nth(1)).toContainText('124.0, not synced')
})

// A song with a click on every beat in the drums and a steady tone in the vocals.
async function makeBeatSong(name: string, bpm: number, downbeat: number, hertz: number, seconds = 40) {
  const folder = join(root(), name), period = 60 / bpm
  made.push(folder)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'drums.wav'), audio(seconds, time => {
    const since = ((time - downbeat) % period + period) % period, index = Math.round((time - downbeat - since) / period)
    return since < 0.03 ? Math.sin(2 * Math.PI * 1500 * since) * Math.exp(-since * 250) * (index % 4 ? 0.5 : 0.9) : 0
  }))
  await writeFile(join(folder, 'vocals.wav'), audio(seconds, tone(hertz)))
  tempos[name] = { bpm, downbeat }
}

test('synced songs stay on the same beat to the end, and a key change leaves the drums alone', async ({ page }) => {
  await makeBeatSong('Studio slow', 118, 0.4, 440)
  await makeBeatSong('Studio quick', 124.07, 0.9, 440)
  await ready(page, 'Studio slow', 'Studio quick')
  const result = await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path)
    const engine = await load('/studio/engine.ts'), model = await load('/studio/model.ts'), api = await load('/studio/api.ts')
    const songs = await api.loadLibrary(), find = (id: string) => songs.find((item: { id: string }) => item.id === id)
    const slow = songs.find((item: { name: string }) => item.name === 'Studio slow'), quick = songs.find((item: { name: string }) => item.name === 'Studio quick')
    const context = new OfflineAudioContext(2, 1, 44100), takes = new Map<string, { ratio: number, buffer: AudioBuffer }>()
    const render = async (project: { tracks: { songId: string }[] }) => {
      for (const track of project.tracks) for (const stem of ['vocals', 'drums']) {
        const want = engine.wanted(project, track, find(track.songId), stem), key = JSON.stringify(want)
        if (takes.has(key)) continue
        const { bytes, gain } = await api.loadTake(want, new AbortController().signal, false), buffer = await context.decodeAudioData(bytes)
        for (let c = 0; c < buffer.numberOfChannels; c++) { const data = buffer.getChannelData(c); for (let i = 0; i < data.length; i++) data[i] *= gain }
        takes.set(key, { ratio: want.ratio, buffer })
      }
      return (await engine.renderProject(project, find, (want: unknown) => takes.get(JSON.stringify(want)))).getChannelData(0) as Float32Array
    }
    const clicks = (data: Float32Array) => {
      const found: number[] = []
      for (let i = 0; i < data.length; i++) if (Math.abs(data[i]) > 0.12) { found.push(i / 44.1); i += 8000 }
      return found
    }
    const pitch = (data: Float32Array, from: number, to: number) => {
      let best = 0, top = 0
      for (let hertz = 300; hertz < 700; hertz += 0.5) {
        let re = 0, im = 0
        for (let i = from * 44100; i < to * 44100; i += 4) { re += data[i] * Math.cos(2 * Math.PI * hertz * i / 44100); im += data[i] * Math.sin(2 * Math.PI * hertz * i / 44100) }
        if (Math.hypot(re, im) > top) { top = Math.hypot(re, im); best = hertz }
      }
      return best
    }
    const project = model.newProject('sync')
    model.addSong(project, slow, slow.duration, 0)
    const second = model.addSong(project, quick, quick.duration, 8)
    const only = (index: number, stem: string) => { const copy = structuredClone(project); copy.tracks = [copy.tracks[index]]; for (const key of Object.keys(copy.tracks[0].stems)) copy.tracks[0].stems[key].muted = key !== stem; return render(copy) }
    const a = clicks(await only(0, 'drums')), b = clicks(await only(1, 'drums'))
    const errors = b.filter(time => time < a.at(-1)! + 5).map(time => Math.min(...a.map(other => Math.abs(other - time))))
    const grid = b.map(time => { const beat = time / 1000 * 118 / 60; return Math.abs(beat - Math.round(beat)) * 60000 / 118 })
    second.auto = false; second.semitones = 3
    const shifted = pitch(await only(1, 'vocals'), 12, 14), drums = clicks(await only(1, 'drums'))
    second.semitones = 0
    const plain = pitch(await only(1, 'vocals'), 12, 14)
    model.setMixTempo(project, 130)
    const c = clicks(await only(0, 'drums')), gaps = c.slice(1).map((time, i) => time - c[i])
    return { count: errors.length, all: errors.map(value => value.toFixed(2)).join(' '), worst: Math.max(...errors), grid: Math.max(...grid), shifted, plain, sameDrums: drums.length === b.length && drums.every((time, i) => Math.abs(time - b[i]) < 0.1), gap: gaps.reduce((x, y) => x + y, 0) / gaps.length }
  })
  expect(result.count, result.all).toBeGreaterThan(60)
  expect(result.worst, result.all).toBeLessThan(2)
  expect(result.grid).toBeLessThan(2)
  expect(result.plain).toBeCloseTo(440, 0)
  expect(Math.abs(result.shifted / 440 - 2 ** (3 / 12))).toBeLessThan(0.004)
  expect(result.sameDrums).toBe(true)
  expect(result.gap).toBeCloseTo(60000 / 130, 1)
})

test('the measured tempo ignores a lost beat and a break', async ({ page }) => {
  await open(page)
  const result = await page.evaluate(async () => {
    const path = '/studio/model.ts', model = await import(/* @vite-ignore */ path)
    const jitter = (i: number) => ((i * 7919) % 23 - 11) / 1000
    const song = (id: string, beats: number[], bpm: number) => ({ id, name: id, stems: [], analysis: { status: 'ready', fingerprint: 'x', result: { bpm, beats, downbeat: beats[0], firstBeat: beats[0] } } })
    const all = Array.from({ length: 370 }, (_, i) => 0.7 + i * 60 / 93.593 + jitter(i))
    // The detector squeezed seven beats into six around the break, like in a real song.
    const lost = all.filter((_, i) => i !== 265).map((beat, i) => i > 261 && i < 268 ? beat + (i - 264) * 0.02 : beat)
    const broken = Array.from({ length: 300 }, (_, i) => 0.7 + i * 60 / 124 + jitter(i) + (i > 120 ? 0.21 : 0) + (i > 210 ? 0.19 : 0))
    const uneven = song('uneven', broken, 124.3)
    return { lost: model.songGrid(song('lost', lost, 93.29)), broken: model.songGrid(uneven), late: model.firstDownbeat(uneven, 80) }
  })
  expect(result.lost.bpm).toBeCloseTo(93.593, 1)
  expect(result.lost.steady).toBe(true)
  expect(result.broken.bpm).toBeCloseTo(124, 0)
  expect(result.broken.steady).toBe(false)
  const local = (result.late - 0.7 - 0.21) / (60 / 124)
  expect(Math.abs(local - Math.round(local)) * 60 / 124).toBeLessThan(0.02)
})

test('SYNC, TEMPO, KEY and AUTO work from the screen and can be undone', async ({ page }) => {
  await makeBeatSong('Studio slow', 118, 0.4, 440)
  await makeBeatSong('Studio quick', 124, 0.9, 440)
  await ready(page, 'Studio slow', 'Studio quick')
  const errors: string[] = []
  page.on('pageerror', error => errors.push(String(error)))
  await expect(page.locator('#faster')).toBeDisabled()
  await card(page, 'Studio slow').getByRole('button', { name: 'Add to mix' }).click()
  await expect(page.locator('#key')).toHaveText('D min')
  await expect(card(page, 'Studio quick')).toContainText('Fits')
  await expect(card(page, 'Studio quick').locator('.fit')).toHaveAttribute('title', /Tempo −4.8 %, same key/)
  await card(page, 'Studio quick').getByRole('button', { name: 'Add to mix' }).click()
  const second = page.locator('.songrow').nth(1), sync = page.getByRole('button', { name: 'Sync Studio quick' })
  await expect(second).toContainText('124.0 → 118.0')
  const track = async (index: number) => { await settled(page); return (await saved()).tracks[index] }
  expect(((await track(1)).sections[0].start + 0.9 * 124 / 60) % 4).toBeCloseTo(0, 3)
  // The playhead stays on its beat when the tempo changes.
  await seekBar(page, 5)
  await page.locator('#faster').click()
  await expect(page.locator('#bpm')).toHaveText('119.0')
  await expect(page.locator('#pos b')).toHaveText('5.1')
  expect(((await track(1)).sections[0].start + 0.9 * 124 / 60) % 4).toBeCloseTo(0, 3)
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10000 })
  await page.waitForTimeout(500)
  await page.locator('#faster').click()
  await page.waitForTimeout(1500)
  const beat = async () => { const [bar, part] = (await page.locator('#pos b').textContent())!.split('.').map(Number); return (bar - 5) * 4 + part - 1 }
  const before = await beat(), at = Date.now()
  await page.waitForTimeout(2000)
  expect(Math.abs((await beat() - before) / ((Date.now() - at) / 1000) * 60 - 120)).toBeLessThan(32)
  await page.keyboard.press('Space')
  await page.locator('#bpm').click()
  await page.locator('#pop').getByRole('button', { name: /Same as Studio quick/ }).click()
  await expect(page.locator('#bpm')).toHaveText('124.0')
  await expect(second).toContainText('124.0 BPM')
  for (let i = 0; i < 3; i++) await page.keyboard.press('Meta+z')
  await expect(page.locator('#bpm')).toHaveText('118.0')
  // Match key takes the smallest shift that fits, and choosing by hand turns it off.
  await page.locator('#key').click()
  await page.locator('#pop .keys button', { hasText: 'C# min' }).click()
  await expect(page.locator('#key')).toHaveText('C# min')
  await expect(page.locator('#mix .note')).toHaveText('−1 from D min, drums unchanged')
  await expect(page.locator('#mix .tone b')).toHaveText('C# min')
  await expect(second).toContainText('key −1')
  await page.getByRole('button', { name: 'Higher key' }).click()
  await expect(page.locator('#mix .note')).toHaveText('Original key')
  await expect(page.locator('#mix .tone b')).toHaveText('D min')
  await expect(page.getByRole('button', { name: 'Match key' })).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: 'Match key' }).click()
  await expect(second).toContainText('key −1')
  await sync.click()
  await expect(second).toContainText('not synced')
  expect((await track(1)).sync).toBe(false)
  await sync.click()
  expect(((await track(1)).sections[0].start + 0.9 * 124 / 60) % 4).toBeCloseTo(0, 3)
  await expect(second.locator('.tempo')).toHaveText('124.0 → 118.0, key −1', { timeout: 15000 })
  // The name of a track selects it, so Delete removes it with all its sections.
  await second.locator('.h b').click()
  await page.keyboard.press('Delete')
  await expect(page.locator('.songrow')).toHaveCount(1)
  expect(errors).toEqual([])
})

test('the start screen leads to both halves of the program, and Esc goes to where the user was', async ({ page }) => {
  await makeSong('Studio start')
  await ready(page, 'Studio start')
  await card(page, 'Studio start').getByRole('button', { name: 'Add to mix' }).click()
  await settled(page)
  await page.reload()
  const start = page.locator('#start'), editor = start.getByRole('button', { name: 'Open editor' }), mashup = start.getByRole('button', { name: 'Make a quick mashup' })
  await expect(editor).toContainText('Continue: My first mix')
  // Nothing behind it reacts.
  await page.keyboard.press('Delete')
  await page.keyboard.press('Space')
  await expect(page.locator('.songrow')).toHaveCount(1)
  await expect(page.locator('#play')).not.toHaveClass(/on|wait/)
  await mashup.click()
  await expect(start).toHaveCount(0)
  await expect(page.locator('#mash')).toBeVisible()
  await expect(page.locator('#screen button.on')).toHaveText('Quick mashup')
  await settled(page)
  // Now the mashup is where the user was.
  await page.reload()
  await expect(editor).toBeEnabled()
  await page.mouse.click(40, 700)
  await expect(start).toHaveCount(0)
  await expect(page.locator('#mash')).toBeVisible()
  await page.reload()
  await editor.click()
  await expect(page.locator('#tl')).toBeVisible()
  await expect(page.locator('.songrow')).toHaveCount(1)
})

test('a right-click on a section splits, copies, pastes and deletes at the mouse', async ({ page }) => {
  await makeSong('Studio menu')
  await ready(page, 'Studio menu')
  await card(page, 'Studio menu').getByRole('button', { name: 'Add to mix' }).click()
  const beat = await beatWidth(page), lane = (await page.locator('.songrow .lane').boundingBox())!, menu = page.locator('#pop'), item = (name: string) => menu.getByRole('button', { name })
  const at = (bar: number) => page.mouse.click(lane.x + (bar - 1) * 4 * beat + 1, lane.y + 60, { button: 'right' })
  // A song that is not cut offers everything about the song in one place, and its volume stands next to its name only.
  await expect(page.locator('#mix')).toContainText('Timing of the whole song')
  await expect(page.locator('#mix .tone b')).toHaveText('D min')
  await expect(page.locator('#mix .chips button')).toHaveCount(5)
  await expect(page.locator('.songrow .vol')).toHaveText('0 dB')
  await page.locator('.songrow input[type=range]').fill('40')
  await expect(page.locator('.songrow .vol')).toHaveText('−6.0 dB')
  // All plays everywhere, so the sections do not repeat it.
  await expect(page.locator('.songrow .cap')).toBeHidden()
  await at(5)
  await expect(item('Paste here')).toBeDisabled()
  await item('Split here').click()
  await settled(page)
  let list = await sections()
  expect(list.map(section => section.start)).toEqual([3, 16])
  await page.locator('#mix .chips button', { hasText: 'Drums' }).click()
  await expect(page.locator('.songrow .cap').last()).toBeVisible()
  await expect(page.locator('#mix')).toContainText('What plays in bars 5 to')
  await expect(page.locator('#mix .tone')).toHaveCount(0)
  await page.getByRole('button', { name: 'Adjust the whole song' }).click()
  await expect(page.locator('#mix .tone')).toHaveCount(1)
  // The section under the mouse is copied, and the copy lands at the mouse.
  await at(3)
  await item('Copy').click()
  await page.mouse.click(lane.x + lane.width - 30, lane.y + 60, { button: 'right' })
  await expect(item('Delete')).toBeDisabled()
  await item('Paste here').click()
  await settled(page)
  list = await sections()
  expect(list).toHaveLength(3)
  expect(list[2].b - list[2].a).toBeCloseTo(list[0].b - list[0].a, 6)
  await at(3)
  await item('Delete').click()
  await settled(page)
  expect((await sections()).map(section => section.start)[0]).toBe(16)
  // A range stays selected when it is clicked.
  const now = await beatWidth(page)
  await page.keyboard.down('Shift')
  await drag(page, [lane.x + 20 * now + 2, lane.y + 60], [lane.x + 28 * now - 2, lane.y + 60])
  await page.keyboard.up('Shift')
  await page.mouse.click(lane.x + 24 * now, lane.y + 60, { button: 'right' })
  await item('Cut').click()
  await settled(page)
  expect((await sections()).slice(0, 2).map(section => section.start)).toEqual([16, 28])
})

test('every key has the right name and fits its neighbours', async ({ page }) => {
  await open(page)
  const result = await page.evaluate(async () => {
    const path = '/studio/model.ts', model = await import(/* @vite-ignore */ path)
    const named = (name: string) => model.KEYS.find((item: { name: string }) => item.name === name).key
    const camelot = { 'C maj': '8B', 'C# maj': '3B', 'D maj': '10B', 'D# maj': '5B', 'E maj': '12B', 'F maj': '7B', 'F# maj': '2B', 'G maj': '9B', 'G# maj': '4B', 'A maj': '11B', 'A# maj': '6B', 'B maj': '1B',
      'A min': '8A', 'A# min': '3A', 'B min': '10A', 'C min': '5A', 'C# min': '12A', 'D min': '7A', 'D# min': '2A', 'E min': '9A', 'F min': '4A', 'F# min': '11A', 'G min': '6A', 'G# min': '1A' }
    const wrong = Object.entries(camelot).filter(([name, code]) => model.keyName(model.songKey({ id: name, stems: [], analysis: { result: { key: { camelot: code, mode: code.endsWith('B') ? 'major' : 'minor', label: name } } } })) !== name)
    return { wrong, count: new Set(model.KEYS.map((item: { key: string }) => item.key)).size, up: model.keyName(model.shiftKey(named('F min'), 1)), relative: model.keysFit(named('A maj'), named('F# min')), far: model.keysFit(named('C maj'), named('C# maj')) }
  })
  expect(result).toEqual({ wrong: [], count: 24, up: 'F# min', relative: true, far: false })
})

test('a wrong song key is fixed in its menu and the mix follows it', async ({ page }) => {
  await makeBeatSong('Studio riff', 94, 0, 440, 12)
  await makeBeatSong('Studio voice', 104, 0, 440, 12)
  await ready(page, 'Studio riff', 'Studio voice')
  await card(page, 'Studio riff').getByRole('button', { name: 'Add to mix' }).click()
  await card(page, 'Studio voice').getByRole('button', { name: 'Add to mix' }).click()
  await expect(page.locator('#key')).toHaveText('D min')
  const fix = async (song: string, choice: string) => {
    await card(page, song).getByRole('button', { name: /More options/ }).click()
    await page.getByRole('button', { name: /Fix the song key/ }).click()
    await page.locator('#pop').getByRole('button', { name: choice }).click()
  }
  await fix('Studio riff', 'E min')
  await expect(card(page, 'Studio riff')).toContainText('E min')
  await expect(page.locator('#key')).toHaveText('E min')
  await expect(page.locator('.songrow').nth(0).locator('.tempo')).toHaveText('94.0 BPM', { timeout: 15000 })
  // D min is two steps from E min, and one semitone down (C# min) or up is not a neighbour, so two semitones up is the smallest fit.
  await expect(page.locator('.songrow').nth(1).locator('.tempo')).toContainText('key +2', { timeout: 15000 })
  // The second song did not set the key of the mix, so fixing it changes only its own shift.
  await fix('Studio voice', 'F min')
  await expect(page.locator('#key')).toHaveText('E min')
  await expect(page.locator('.songrow').nth(1).locator('.tempo')).toContainText('key −1', { timeout: 15000 })
  await reload(page)
  await expect(card(page, 'Studio riff')).toContainText('E min')
  await expect(page.locator('#key')).toHaveText('E min')
  await fix('Studio riff', 'Use the measured key')
  await expect(card(page, 'Studio riff')).toContainText('D min')
})

test('a section stays under the mouse while it is dragged past the end of the mix', async ({ page }) => {
  await makeSong('Studio far')
  await ready(page, 'Studio far')
  await card(page, 'Studio far').getByRole('button', { name: 'Add to mix' }).click()
  await settled(page)
  const clip = page.locator('.songrow .clip').first(), box = (await clip.boundingBox())!
  await page.mouse.move(box.x + 30, box.y + 40)
  await page.mouse.down()
  for (const distance of [120, 260, 60]) {
    await page.mouse.move(box.x + 30 + distance, box.y + 40, { steps: 5 })
    const now = (await clip.boundingBox())!
    expect(Math.abs(now.x - box.x - distance)).toBeLessThan(7)
    expect(now.width).toBeCloseTo(box.width, 0)
  }
  await page.mouse.up()
})

const clipOf = (page: Page, row: string, index: number) => page.locator(row + ' .clip').nth(index)
async function drag(page: Page, from: [number, number], to: [number, number], keys: string[] = []) {
  for (const key of keys) await page.keyboard.down(key)
  await page.mouse.move(...from)
  await page.mouse.down()
  await page.mouse.move(...to, { steps: 8 })
  await page.mouse.up()
  for (const key of keys) await page.keyboard.up(key)
}
const tracks = async () => (await saved()).tracks as { songId: string, sections: { start: number, a: number, b: number, part?: string, on: Record<string, boolean> }[] }[]
const inOrder = <T extends { start: number }>(list: T[]) => [...list].sort((a, b) => a.start - b.start)

test('copies a section and pastes it several times in a row at the red line', async ({ page }) => {
  await makeSong('Studio copy')
  await ready(page, 'Studio copy')
  await card(page, 'Studio copy').getByRole('button', { name: 'Add to mix' }).click()
  await expect(page.locator('#paste')).toBeDisabled()
  await seekBar(page, 3)
  await page.keyboard.press('s')
  await seekBar(page, 5)
  await page.keyboard.press('s')
  await settled(page)
  // Bars 3 and 4 of the mix, pasted from bar 9 on: the part that was there is replaced.
  await clipOf(page, '.songrow', 1).click()
  await page.keyboard.press('Meta+c')
  await expect(page.locator('#paste')).toBeEnabled()
  await seekBar(page, 9)
  await page.keyboard.press('Meta+v')
  await expect(page.locator('#pos b')).toHaveText('11.1')
  await page.keyboard.press('Meta+v')
  await expect(page.locator('#pos b')).toHaveText('13.1')
  await settled(page)
  const list = inOrder((await tracks())[0].sections)
  expect(list.map(item => Math.round(item.start * 1000) / 1000)).toEqual([3, 8, 16, 32, 40, 48])
  expect(list[3].a).toBeCloseTo(list[1].a, 6)
  expect(list[4].b).toBeCloseTo(list[1].b, 6)
  // The song goes on after the pasted parts exactly where it would have been.
  expect(list[5].a).toBeCloseTo(0.5 + (48 - 4) / 2, 6)
  // One undo per paste.
  await page.keyboard.press('Meta+z')
  await page.keyboard.press('Meta+z')
  await settled(page)
  expect((await tracks())[0].sections).toHaveLength(3)
  // Cut takes it out, and paste brings it back.
  await clipOf(page, '.songrow', 1).click()
  await page.keyboard.press('Meta+x')
  await settled(page)
  expect((await tracks())[0].sections).toHaveLength(2)
  await seekBar(page, 3)
  await page.locator('#paste').click()
  await settled(page)
  expect(inOrder((await tracks())[0].sections)[1]).toMatchObject({ start: 8 })
})

test('copies only one stem, which plays instead of the original until it is moved or deleted', async ({ page }) => {
  await makeSong('Studio stems')
  await ready(page, 'Studio stems')
  await card(page, 'Studio stems').getByRole('button', { name: 'Add to mix' }).click()
  await page.locator('.songrow .chev').click()
  await settled(page)
  const beat = await beatWidth(page), drums = (await page.locator('.stem[data-stem=drums] .lane').boundingBox())!
  // Shift + drag over bars 3 and 4 of the drums.
  await drag(page, [drums.x + 8 * beat + 3, drums.y + 15], [drums.x + 16 * beat - 3, drums.y + 15], ['Shift'])
  await expect(page.locator('.range')).toHaveCount(1)
  await expect(page.locator('#mix')).toContainText('Selected: bars 3 to 4, Drums')
  await page.keyboard.press('Meta+c')
  await seekBar(page, 9)
  await page.keyboard.press('Meta+v')
  await settled(page)
  let list = (await tracks())[0].sections
  expect(list).toHaveLength(2)
  const part = list.find(item => item.part)!
  expect(part).toMatchObject({ part: 'drums', start: 32 })
  expect(part.a).toBeCloseTo(0.5 + (8 - 4) / 2, 6)
  expect(part.b - part.a).toBeCloseTo(4, 6)
  // Only the drums are different there; the bass row still has one section.
  await expect(page.locator('.stem[data-stem=drums] .clip')).toHaveCount(2)
  await expect(page.locator('.stem[data-stem=bass] .clip')).toHaveCount(1)
  // It moves on its own, and the song stays where it is.
  const box = (await page.locator('.stem[data-stem=drums] .clip.part').boundingBox())!
  await drag(page, [box.x + 30, box.y + 15], [box.x + 30 + 4 * beat, box.y + 15])
  await settled(page)
  list = (await tracks())[0].sections
  expect(list.find(item => item.part)!.start).toBeCloseTo(36, 6)
  expect(list.find(item => !item.part)!.start).toBeCloseTo(3, 6)
  // Delete removes only the pasted drums.
  await page.keyboard.press('Delete')
  await settled(page)
  list = (await tracks())[0].sections
  expect(list).toHaveLength(1)
  expect(list[0].on.drums).toBe(true)
  // Delete on an ordinary section in a stem row turns off that stem only.
  await clipOf(page, '.stem[data-stem=bass]', 0).click()
  await page.keyboard.press('Delete')
  await settled(page)
  list = (await tracks())[0].sections
  expect(list).toHaveLength(1)
  expect(list[0].on).toMatchObject({ bass: false, drums: true, vocals: true })
})

test('copies several sections across tracks with the same distance, and Option + drag makes a copy', async ({ page }) => {
  await makeSong('Studio low')
  await makeSong('Studio high')
  await ready(page, 'Studio low', 'Studio high')
  await card(page, 'Studio low').getByRole('button', { name: 'Add to mix' }).click()
  await card(page, 'Studio high').getByRole('button', { name: 'Add to mix' }).click()
  await settled(page)
  const beat = await beatWidth(page), lanes = page.locator('.songrow .lane')
  const low = (await lanes.nth(0).boundingBox())!, high = (await lanes.nth(1).boundingBox())!
  // A range over both songs, bars 2 and 3.
  await drag(page, [low.x + 4 * beat + 3, low.y + 40], [high.x + 12 * beat - 3, high.y + 40], ['Shift'])
  await expect(page.locator('.range')).toHaveCount(2)
  await page.keyboard.press('Meta+c')
  await seekBar(page, 17)
  await page.keyboard.press('Meta+v')
  await settled(page)
  for (const track of await tracks()) {
    const added = inOrder(track.sections).at(-1)!
    expect(added.start).toBeCloseTo(64, 6)
    expect(added.b - added.a).toBeCloseTo(4, 6)
  }
  // Both pasted sections are selected and move together.
  await expect(page.locator('#mix')).toContainText('2 sections selected')
  await page.keyboard.press('Shift+ArrowRight')
  await settled(page)
  for (const track of await tracks()) expect(inOrder(track.sections).at(-1)!.start).toBeCloseTo(65, 6)
  // Shift + click takes one of them out of the selection.
  await page.keyboard.down('Shift')
  await page.locator('.songrow').nth(1).locator('.clip').last().click()
  await page.keyboard.up('Shift')
  await page.keyboard.press('Delete')
  await settled(page)
  expect((await tracks()).map(track => track.sections.length)).toEqual([1, 2])
  // Option + drag leaves the original in place.
  const last = (await page.locator('.songrow').nth(1).locator('.clip').last().boundingBox())!, wide = await beatWidth(page)
  await drag(page, [last.x + 20, last.y + 40], [last.x + 20 + 8 * wide, last.y + 40], ['Alt'])
  await settled(page)
  const copies = inOrder((await tracks())[1].sections)
  expect(copies).toHaveLength(3)
  expect(copies[1].start).toBeCloseTo(65, 6)
  expect(copies[2].start).toBeCloseTo(73, 6)
  expect(copies[2].a).toBeCloseTo(copies[1].a, 6)
})

const chance = (kind: string, value: number, other = 'chorus') => ({ start: 0, end: 0, intro: 0, outro: 0, break: 0, bridge: 0, inst: 0, solo: 0, verse: 0, chorus: 0, [other]: 1 - value, [kind]: value })
test('names of song parts are corrected by the singing, and a drop is found', () => {
  const part = (start: number, sung: number, lift: number, kind: ReturnType<typeof chance>, like: number[]) => ({ start, end: start + 20, sung, lift, chance: kind, like })
  const names = (parts: Parameters<typeof nameParts>[0]) => nameParts(parts).map(item => item.kind)
  // The second verse was called a chorus, but its singing repeats the first verse. An unsung chorus is an instrumental.
  expect(names([part(0, 0, 0, chance('intro', 0.9), []), part(20, 0.9, 0, chance('verse', 0.7), [0]), part(40, 0.9, 0, chance('chorus', 0.8, 'verse'), [0, 0.1]),
    part(60, 0.8, 0, chance('chorus', 0.6, 'verse'), [0, 0.5, 0.1]), part(80, 0, 0, chance('chorus', 0.6, 'inst'), [0, 0, 0, 0])])).toEqual(['intro', 'verse', 'chorus', 'verse', 'inst'])
  // Two steps up in a row: the last one is the drop. A loud verse after a quiet one is still a verse.
  expect(names([part(0, 0.9, 0, chance('verse', 0.9), []), part(20, 0.9, 30, chance('verse', 0.9), [0.2]), part(40, 0, 20, chance('inst', 0.8), [0, 0]), part(60, 0.1, 15, chance('inst', 0.7), [0, 0, 0])])).toEqual(['verse', 'verse', 'inst', 'drop'])
  // Silence and slivers are not parts.
  expect(nameParts([{ ...part(0, 0, 0, chance('start', 1), []), end: 1 }, part(1, 0.9, 0, chance('verse', 1), [0]), { ...part(21, 0, 0, chance('verse', 1), [0, 0]), end: 21.4 }, part(21.4, 0, 0, chance('end', 1), [0, 0, 0])])).toEqual([{ start: 1, end: 21.4, kind: 'verse' }])
})

test('the helper finds parts on the server, and a name chosen by hand is kept', async ({ page, request }) => {
  await makeSong('Studio helper', 40)
  await ready(page, 'Studio helper')
  const headers = { 'X-Stem-Request': '1', 'Content-Type': 'application/json' }, { songs } = await (await request.get('/api/library', { headers })).json()
  const url = '/api/studio/parts/' + songs.find((item: { name: string }) => item.name === 'Studio helper').id
  const { parts } = await (await request.post(url, { headers })).json()
  expect(parts.length).toBeGreaterThan(0)
  expect(parts.at(-1).end).toBeLessThanOrEqual(40.02)
  const kind = parts[0].kind === 'bridge' ? 'solo' : 'bridge'
  expect((await request.patch(url, { headers, data: { start: parts[0].start, kind: 'song' } })).status()).toBe(400)
  expect((await request.patch(url, { headers, data: { start: -5, kind } })).status()).toBe(404)
  expect((await request.patch(url, { headers, data: { start: parts[0].start, kind } })).ok()).toBe(true)
  // Asking again returns the saved parts at once.
  expect((await (await request.post(url, { headers })).json()).parts[0]).toMatchObject({ kind, found: parts[0].kind, fixed: true })
  expect(Object.values(await (await request.get('/api/studio/parts', { headers })).json() as Record<string, { parts: unknown[] }>).flatMap(item => item.parts)[0]).toMatchObject({ kind })
  await request.patch(url, { headers, data: { start: parts[0].start, kind: null } })
  expect((await (await request.post(url, { headers })).json()).parts[0]).toEqual(parts[0])
})

test('the helper hears major and minor, and silence has no key', async ({ page, request }) => {
  const root = process.env.SHENANIGANZ_LIBRARY_TEST_ROOT!, rate = 44100, headers = { 'X-Stem-Request': '1' }
  // Four chords with overtones, two seconds each, twice.
  const songs: [string, number[][]][] = [['Studio A minor', [[45, 57, 60, 64], [50, 57, 62, 65], [52, 56, 59, 64], [45, 57, 60, 64]]], ['Studio E major', [[40, 56, 59, 64], [45, 57, 61, 64], [47, 54, 59, 63], [40, 56, 59, 64]]], ['Studio silence', [[], [], [], []]]]
  for (const [name, chords] of songs) {
    const data = new Float32Array(rate * 16)
    for (let i = 0; i < data.length; i++) { const t = i / rate, at = t % 2; for (const note of chords[Math.floor(t / 2) % 4]) for (let h = 1; h < 6; h++) data[i] += 0.08 / h * Math.exp(-at) * Math.sin(2 * Math.PI * 440 * 2 ** ((note - 69) / 12) * h * t) }
    await mkdir(join(root, name), { recursive: true })
    const wav = Buffer.alloc(44 + data.length * 2)
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(data.length * 2, 40)
    data.forEach((value, i) => wav.writeInt16LE(Math.round(value * 20000), 44 + i * 2))
    await writeFile(join(root, name, 'other.wav'), wav)
  }
  await ready(page, ...songs.map(([name]) => name))
  const library = (await (await request.get('/api/library', { headers })).json()).songs, keys: Record<string, unknown> = {}
  for (const [name] of songs) keys[name] = (await (await request.post('/api/studio/key/' + library.find((item: { name: string }) => item.name === name).id, { headers })).json()).key?.label ?? null
  expect(keys).toEqual({ 'Studio A minor': 'A minor', 'Studio E major': 'E major', 'Studio silence': null })
})

test('keys measured the old way are measured again once, and keys chosen by hand stay', async ({ page, request }) => {
  await makeSong('Studio old key')
  await makeSong('Studio own key')
  const headers = { 'X-Stem-Request': '1', 'Content-Type': 'application/json' }, key = (tonic: string, mode: string, camelot: string, confidence: number) => ({ tonic, mode, label: tonic + ' ' + mode, camelot, confidence })
  let asked = 0
  await page.route('**/api/studio/key/*', route => { asked++; return route.fulfill({ json: { key: key('F#', 'minor', '11A', 0.42), keyConfidence: 0.42, keyAlternatives: [key('A', 'major', '11B', 0.3)], keyVersion: 2 } }) })
  await ready(page, 'Studio old key', 'Studio own key')
  expect(asked).toBe(0)
  await card(page, 'Studio old key').getByRole('button', { name: 'Add to mix' }).click()
  await settled(page)
  // The results as the earlier version stored them.
  const all = (await (await request.get('/api/library', { headers })).json()).songs
  for (const name of ['Studio old key', 'Studio own key']) {
    const { id, analysis } = all.find((item: { name: string }) => item.name === name)
    delete analysis.result.keyVersion
    expect((await request.put(`/api/library/songs/${id}/analysis`, { headers, data: { ...analysis, ...(name.includes('own') ? { manualKey: key('E', 'minor', '9A', 1) } : {}) } })).ok()).toBe(true)
  }
  await reload(page)
  const old = card(page, 'Studio old key').locator('.pill'), own = card(page, 'Studio own key').locator('.pill')
  await expect(old).toHaveText('F# mincheck')
  await expect(old).toHaveClass(/unsure/)
  await expect(old).toHaveAttribute('title', /Maybe F# min, or A maj/)
  await expect(own).toHaveText('E min')
  await expect(own).not.toHaveClass(/unsure/)
  // The mix took its key from this song, so it follows, and the song is not shifted.
  await expect(page.locator('#key')).toContainText('F# min')
  await expect.poll(() => asked).toBe(2)
  await settled(page)
  await reload(page)
  await expect(old).toHaveText('F# mincheck')
  await page.waitForTimeout(500)
  expect(asked).toBe(2)
  // A click on the key opens the list, and a key chosen by hand is no longer marked.
  await old.click()
  await expect(page.locator('#pop')).toContainText('The program is not sure. It heard F# min, then A maj.')
  await page.locator('#pop').getByRole('button', { name: 'A maj', exact: true }).click()
  await expect(old).toHaveText('A maj')
  await expect(old).not.toHaveClass(/unsure/)
})

test('song parts are shown on the bars, selected with a click, copied and renamed', async ({ page }) => {
  await makeSong('Studio named')
  const parts: Record<string, unknown>[] = [['intro', 0, 4.6], ['verse', 4.6, 12.4], ['chorus', 12.4, 20.6], ['solo', 20.6, 28.4], ['outro', 28.4, 32]].map(([kind, start, end]) => ({ kind, start, end }))
  await open(page, '')
  let id = ''
  await page.route('**/api/studio/parts', async route => route.fulfill({ json: id ? { [id]: { parts } } : {} }))
  await page.route('**/api/studio/parts/*', async route => {
    id = route.request().url().split('/').pop()!
    if (route.request().method() === 'PATCH') { const { start, kind } = route.request().postDataJSON(), part = parts.find(item => item.start === start)!; Object.assign(part, { found: part.kind, kind, fixed: true }) }
    await route.fulfill({ json: { parts } })
  })
  await page.locator('#screen button', { hasText: 'Editor' }).click()
  await expect(card(page, 'Studio named')).toContainText(/BPM/)
  await expect(card(page, 'Studio named').locator('.mini i')).toHaveCount(5)
  await card(page, 'Studio named').getByRole('button', { name: 'Add to mix' }).click()
  const names = page.locator('.songrow .names button')
  await expect(names).toHaveText(['Intro', 'Verse', 'Chorus', 'Solo', 'Outro'])
  await settled(page)
  // The chorus was found at 12.4 s; its bar starts at 12.5 s, which is bar 8 of the mix.
  await names.nth(2).click()
  await expect(page.locator('.range')).toHaveCount(1)
  await expect(page.locator('#mix')).toContainText('Selected: bars 8 to 11, Studio named')
  await page.keyboard.press('Meta+c')
  await seekBar(page, 18)
  await page.keyboard.press('Meta+v')
  await settled(page)
  const added = (await sections()).at(-1)
  expect(added.start).toBeCloseTo(68, 6)
  expect(added.a).toBeCloseTo(12.5, 6)
  expect(added.b).toBeCloseTo(20.5, 6)
  // The copy carries its name, and Shift + click selects several parts in a row.
  await expect(names).toHaveText(['Intro', 'Verse', 'Chorus', 'Solo', 'Outro', 'Chorus'])
  await names.nth(1).click()
  await names.nth(3).click({ modifiers: ['Shift'] })
  await expect(page.locator('#mix')).toContainText('Selected: bars 4 to 15')
  // A drag on a name moves the section as before.
  const box = (await names.nth(5).boundingBox())!, beat = box.width / 16
  await drag(page, [box.x + 8, box.y + 7], [box.x + 8 + beat * 4, box.y + 7])
  await settled(page)
  expect((await sections()).at(-1).start).toBeCloseTo(72, 6)
  // Renamed once, changed everywhere.
  await names.nth(2).click({ button: 'right' })
  await page.locator('#pop').getByRole('button', { name: 'Rename “Chorus”' }).click()
  await page.locator('#pop').getByRole('button', { name: 'Bridge' }).click()
  await expect(names).toHaveText(['Intro', 'Verse', 'Bridge', 'Solo', 'Outro', 'Bridge'])
})

test('song parts correct the start of the bar when they agree', async ({ page }) => {
  await open(page)
  const result = await page.evaluate(async () => {
    const path = '/studio/model.ts', { measureGrid, songParts } = await import(/* @vite-ignore */ path)
    const beats = Array.from({ length: 300 }, (_, i) => 0.2 + i * 0.5)
    const make = (id: string, offset: number, count = 7) => ({ id, stems: [], analysis: { result: { bpm: 120, downbeat: 0.2, firstBeat: 0.2, beats } }, parts: Array.from({ length: count }, (_, i) => ({ start: i ? offset + i * 16 + 0.04 : 0, end: offset + (i + 1) * 16, kind: 'verse' })) })
    return { half: measureGrid(make('a', 1.2)).downbeat, right: measureGrid(make('b', 0.2)).downbeat, few: measureGrid(make('c', 1.2, 3)).downbeat, start: songParts(make('a', 1.2))[1].start }
  })
  expect(result.half).toBeCloseTo(1.2, 2)
  expect(result.right).toBeCloseTo(0.2, 2)
  expect(result.few).toBeCloseTo(0.2, 2)
  expect(result.start).toBeCloseTo(17.2, 2)
})

// Notes as the helper sends them: a header, then 40 numbers for every 50 ms. The same four chords all the time, with singing after the first eight bars.
function notesFile(seconds: number, up: number) {
  const rows = seconds * 20, data = new Float32Array(4 + rows * 40), chords = [[0, 4, 7], [9, 0, 4], [5, 9, 0], [7, 11, 2]]
  data.set([1, 20, 0, 0])
  for (let r = 0; r < rows; r++) {
    const bars = Math.max(0, ((r + 0.5) / 20 - 0.5) / 2), chord = chords[Math.floor(bars) % 4].map(note => (note + up) % 12), row = data.subarray(4 + r * 40, 44 + r * 40), sung = bars >= 8 && bars < 40
    row.set([-18, -16, -20, sung ? -17 : -90])
    if (sung) row[4 + chord[Math.floor(bars * 4) % 3]] = 1
    row[16 + chord[0]] = 1
    for (const note of chord) row[28 + note] = 1
  }
  return Buffer.from(data.buffer)
}
test('Make mashup: two songs, three versions, simple changes, and Edit makes a separate mix', async ({ page }) => {
  await choosePlaces(page)
  await makeSong('Studio singer', 100)
  await makeSong('Studio band', 100)
  // Everybody in these songs sings from the ninth bar to the fortieth.
  const parts = [['intro', 0, 16.5], ['verse', 16.5, 48.5], ['chorus', 48.5, 80.5], ['outro', 80.5, 100]].map(([kind, start, end]) => ({ kind, start, end }))
  await open(page, '')
  await page.route('**/api/studio/parts/*', route => route.fulfill({ json: { parts } }))
  await page.route('**/api/studio/notes/*', async route => {
    const { songs } = await (await page.request.get('/api/library', { headers: { 'X-Stem-Request': '1' } })).json(), id = route.request().url().split('/').pop()
    await route.fulfill({ contentType: 'application/octet-stream', body: notesFile(100, songs.find((song: { id: string }) => song.id === id).name === 'Studio band' ? 2 : 0) })
  })
  // Somebody who has no mix yet starts here.
  await expect(page.locator('#mash')).toBeVisible()
  await expect(page.locator('#tl')).toBeHidden()
  for (const name of ['Studio singer', 'Studio band']) await expect(card(page, name)).toContainText(/BPM/)
  const go = page.locator('.go'), slots = page.locator('.slot .name b'), versions = page.locator('.version')
  await expect(go).toBeDisabled()
  await card(page, 'Studio singer').getByRole('button', { name: 'Use vocals' }).click()
  await page.locator('.slot.music .name').click()
  await page.locator('#pop').getByRole('button', { name: 'Studio band' }).click()
  await expect(slots).toHaveText(['Studio singer', 'Studio band'])
  await expect(card(page, 'Studio band').getByRole('button', { name: 'Use music' })).toHaveClass(/on/)
  await go.click()
  await expect(versions).toHaveCount(3)
  await expect(page.locator('.facts')).toContainText('120 BPM')
  await expect(go).toHaveCount(0)
  const store = async () => JSON.parse(await readFile(join(root(), '.studio', 'projects.json'), 'utf8'))
  await settled(page)
  const first = await store(), voice = (item: { mashup: { versions: { project: { tracks: { volume: number, sections: { start: number }[] }[] } }[] } }) => item.mashup.versions.map(version => version.project.tracks[1])
  expect(first).toMatchObject({ screen: 'mash', mashup: { level: 0, timing: 0 } })
  // The mix in the editor was not touched.
  expect(first.projects.map((item: { tracks: unknown[] }) => item.tracks.length)).toEqual([0])
  // Listening: one version at a time, with the same button and the space bar.
  await versions.nth(0).getByRole('button', { name: 'Play' }).click()
  await expect(versions.nth(0).locator('.listen')).toHaveClass(/playing/)
  await expect(page.locator('#pos span')).not.toHaveText(/^0:00/)
  await versions.nth(2).getByRole('button', { name: 'Play' }).click()
  await expect(versions.nth(2).locator('.listen')).toHaveClass(/playing/)
  await expect(page.locator('.listen.playing')).toHaveCount(1)
  await page.keyboard.press('Space')
  await expect(page.locator('.listen.playing')).toHaveCount(0)
  // The voice: softer, and a little later. Both count for all three versions.
  await page.getByRole('slider', { name: 'Vocal volume' }).fill('-6')
  await page.getByRole('button', { name: 'A bit later' }).click()
  await page.getByRole('button', { name: '1 beat later' }).click()
  await expect(page.locator('.tune')).toContainText('−6 dB')
  await expect(page.locator('.tune')).toContainText('+510 ms')
  await settled(page)
  voice(await store()).forEach((track, i) => {
    expect(track.volume).toBeCloseTo(voice(first)[i].volume * 10 ** (-6 / 20), 4)
    track.sections.forEach((section, k) => expect(section.start - voice(first)[i].sections[k].start).toBeCloseTo(1.02, 4))
  })
  // One version as a file, named after both songs.
  await versions.nth(2).getByRole('button', { name: 'Export' }).click()
  await page.locator('#pop').getByRole('button', { name: 'MP3' }).click()
  await expect(page.locator('#toast')).toHaveText('Saved: Studio singer × Studio band (Short).mp3', { timeout: 30000 })
  expect((await savedFile(page, 'Studio singer × Studio band (Short).mp3'))!.length / 40000).toBeGreaterThan(40)
  // Edit opens a copy. Changes there do not reach the mashup.
  await versions.nth(2).getByRole('button', { name: 'Open in editor' }).click()
  await expect(page.locator('#tl')).toBeVisible()
  await expect(page.locator('#proj')).toContainText('Studio singer × Studio band')
  await expect(page.locator('.songrow')).toHaveCount(2)
  await page.locator('.songrow .clip').first().click()
  await page.keyboard.press('Delete')
  await settled(page)
  const after = await store()
  expect(after.projects).toHaveLength(2)
  expect(after.projects[0].tracks[0].sections.length).toBeLessThan(after.mashup.versions[2].project.tracks[0].sections.length + after.mashup.versions[2].project.tracks[1].sections.length)
  expect(after.mashup.versions[2].project.tracks.map((track: { sections: unknown[] }) => track.sections.length)).toEqual(first.mashup.versions[2].project.tracks.map((track: { sections: unknown[] }) => track.sections.length))
  // Keys for editing do nothing on the simple screen, and everything is there after a reload.
  await page.locator('#screen button', { hasText: 'Quick mashup' }).click()
  await page.keyboard.press('Delete')
  await settled(page)
  await reload(page)
  await expect(versions).toHaveCount(3)
  await expect(page.locator('.tune')).toContainText('+510 ms')
  expect((await store()).projects[0].tracks.map((track: { sections: unknown[] }) => track.sections.length)).toEqual(after.projects[0].tracks.map((track: { sections: unknown[] }) => track.sections.length))
  await page.getByRole('button', { name: 'Swap the two songs' }).click()
  await expect(slots).toHaveText(['Studio band', 'Studio singer'])
  await expect(versions).toHaveCount(0)
  await expect(go).toBeEnabled()
})
test('the helper hears the notes of the voice, the bass and the chords, and damaged mashups are refused', async ({ page, request }) => {
  await makeSong('Studio notes', 20)
  await ready(page, 'Studio notes')
  const headers = { 'X-Stem-Request': '1', 'Content-Type': 'application/json' }, { songs } = await (await request.get('/api/library', { headers })).json()
  const response = await request.get('/api/studio/notes/' + songs.find((item: { name: string }) => item.name === 'Studio notes').id, { headers }), bytes = await response.body()
  const all = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), row = all.slice(4 + 40 * 200, 44 + 40 * 200), top = (from: number) => row.slice(from, from + 12).indexOf(Math.max(...row.slice(from, from + 12)))
  expect([...all.slice(0, 2)]).toEqual([1, 20])
  expect((all.length - 4) / 40 / 20).toBeCloseTo(20, 0)
  // The voice is an A at 440 Hz, the bass is between A# and B at 60 Hz, and the rest is F (700 Hz) and A (900 Hz).
  expect(top(4)).toBe(9)
  expect([10, 11]).toContain(top(16))
  expect([5, 9]).toContain(top(28))
  const store = await (await request.get('/api/studio/projects', { headers })).json() ?? { version: 1, active: '', projects: [] }, project = { id: crypto.randomUUID(), name: 'Mix', bpm: 120, key: null, tracks: [] }
  for (const mashup of [null, {}, { vocals: 'a', music: 'b', versions: [] }, { vocals: 'a', music: 'b', versions: [{ project: { ...project, bpm: -3 } }] }])
    expect((await request.put('/api/studio/projects', { headers, data: { ...store, projects: [project], active: project.id, mashup } })).status()).toBe(400)
})

// The window for choosing a place cannot be used in a test, so files go to a private folder of the browser.
const choosePlaces = (page: Page) => page.addInitScript(() => {
  const asked: string[] = []
  Object.assign(window, { asked, cancel: false, showSaveFilePicker: async (options: { suggestedName: string }) => {
    asked.push(options.suggestedName)
    if ((window as unknown as { cancel: boolean }).cancel) throw new DOMException('Closed', 'AbortError')
    return (await navigator.storage.getDirectory()).getFileHandle(options.suggestedName, { create: true })
  } })
})
const savedFile = async (page: Page, name: string) => {
  const bytes = await page.evaluate(async name => { const file = await (await navigator.storage.getDirectory()).getFileHandle(name).then(handle => handle.getFile()).catch(() => null); return file && [...new Uint8Array(await file.arrayBuffer())] }, name)
  return bytes && Buffer.from(bytes)
}
// How loud one tone is in a 16-bit stereo WAV between two moments.
function toneIn(wav: Buffer, hertz: number, from: number, to: number) {
  const start = wav.indexOf('data') + 8
  let x = 0, y = 0
  for (let i = Math.round(from * 44100); i < Math.round(to * 44100); i++) { const value = wav.readInt16LE(start + i * 4) / 32768, angle = 2 * Math.PI * hertz * i / 44100; x += value * Math.cos(angle); y += value * Math.sin(angle) }
  return 2 * Math.hypot(x, y) / Math.round((to - from) * 44100)
}
test('Export saves the mix as a file, as it sounds, and a failed save leaves nothing behind', async ({ page }) => {
  await choosePlaces(page)
  await makeSong('Studio file')
  await ready(page, 'Studio file')
  const save = page.locator('#export'), format = (name: string) => page.locator('#pop').getByRole('button', { name })
  await expect(save).toBeDisabled()
  await card(page, 'Studio file').getByRole('button', { name: 'Add to mix' }).click()
  await page.locator('.songrow').getByRole('button', { name: 'Vocals' }).click()
  await save.click()
  await format('WAV').click()
  await expect(page.locator('#toast')).toHaveText('Saved: My first mix.wav')
  await expect(save).toHaveText('Export')
  const wav = (await savedFile(page, 'My first mix.wav'))!, length = (wav.length - wav.indexOf('data') - 8) / 4 / 44100
  expect([wav.toString('latin1', 0, 4), wav.readUInt16LE(20), wav.readUInt16LE(22), wav.readUInt32LE(24), wav.readUInt16LE(34)]).toEqual(['RIFF', 1, 2, 44100, 16])
  expect(length).toBeCloseTo(33.5, 1)   // the song is moved by 1.5 s, so its first bar starts on a bar of the mix
  // Only the vocals (440 Hz) are in the file, and no drums (100 Hz).
  expect(toneIn(wav, 440, 10, 12)).toBeGreaterThan(0.2)
  expect(toneIn(wav, 100, 10, 12)).toBeLessThan(0.001)
  await save.click()
  await format('MP3').click()
  await expect(page.locator('#toast')).toHaveText('Saved: My first mix.mp3')
  const mp3 = (await savedFile(page, 'My first mix.mp3'))!
  expect(mp3.toString('latin1', 0, 3)).toBe('ID3')
  expect(mp3.length / 40000).toBeCloseTo(length, 0)   // 320 kbit/s
  // Closing the window for choosing a place is not an error.
  await page.evaluate(() => { (window as unknown as { cancel: boolean }).cancel = true })
  await save.click()
  await format('MP3').click()
  await expect(save).toBeEnabled()
  // When something goes wrong, a new file is removed and an older one stays as it was.
  await page.evaluate(() => { (window as unknown as { cancel: boolean }).cancel = false })
  await page.route('**/api/studio/export?*', route => route.fulfill({ status: 500, body: 'The disk is full.' }))
  await save.click()
  await format('MP3').click()
  await expect(page.locator('#toast')).toHaveText('The disk is full.')
  expect((await savedFile(page, 'My first mix.mp3'))!.length).toBe(mp3.length)
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('My first mix.mp3'))
  await save.click()
  await format('MP3').click()
  await expect(save).toBeEnabled()
  expect(await savedFile(page, 'My first mix.mp3')).toBeNull()
})
test('saved files are equally loud, never too loud, and carry the tempo and the key', async ({ request }) => {
  const headers = { 'X-Stem-Request': '1', 'Content-Type': 'application/octet-stream' }, rate = 44100
  // A soft chord with a loud hit every half second, at two very different levels.
  const song = (size: number) => { const data = new Float32Array(rate * 12 * 2); for (let i = 0; i < data.length / 2; i++) { const t = i / rate, hit = t % 0.5; data[2 * i] = data[2 * i + 1] = size * (0.25 * Math.sin(2 * Math.PI * 220 * t) + 0.2 * Math.sin(2 * Math.PI * 331 * t) + 0.55 * Math.exp(-hit * 40) * Math.sin(2 * Math.PI * 90 * hit)) } return Buffer.from(data.buffer) }
  const post = (data: Buffer, query = 'format=wav') => request.post('/api/studio/export?title=A%20%C3%97%20B&bpm=98.5&key=F%23m&' + query, { headers, data, timeout: 30000 })
  const work = async () => (await readdir(tmpdir())).filter(name => name.startsWith('shenaniganz-export-') && !others.includes(name)), others: string[] = [], old = join(tmpdir(), 'shenaniganz-export-test'), day = new Date(Date.now() - 86400_000)
  others.push(...await work())
  await mkdir(old)
  await utimes(old, day, day)
  const levels = []
  for (const size of [0.1, 1.5]) {
    const wav = await (await post(song(size))).body(), from = wav.indexOf('data') + 8
    let top = 0, sum = 0
    for (let i = from; i + 1 < wav.length; i += 2) { const value = wav.readInt16LE(i) / 32768; top = Math.max(top, Math.abs(value)); sum += value * value }
    expect(top).toBeLessThan(0.875)   // -1.2 dB
    expect((wav.length - from) / 4).toBe(rate * 12)
    levels.push(10 * Math.log10(sum / ((wav.length - from) / 2)))
  }
  expect(Math.abs(levels[0] - levels[1])).toBeLessThan(0.1)
  const mp3 = (await (await post(song(0.5), 'format=mp3')).body()).toString('latin1', 0, 600)
  for (const text of ['TIT2', 'TBPM', '98.5', 'TKEY', 'F#m']) expect(mp3).toContain(text)
  const silent = await post(Buffer.alloc(rate * 8))
  expect([silent.status(), await silent.text()]).toEqual([500, 'The mix is silent.'])
  expect((await post(Buffer.alloc(10))).status()).toBe(400)
  expect((await post(song(0.5), 'format=exe')).status()).toBe(400)
  expect((await request.post('/api/studio/export?format=mp3', { data: song(0.5) })).status()).toBe(403)
  // Nothing stays in the folder for temporary files, not even from an app that was closed while saving.
  expect(await work()).toEqual([])
})

test('a song goes to the Trash with a warning, and its track leaves the mix', async ({ page }) => {
  await makeBeatSong('Studio keep', 120, 0, 440, 12)
  await makeBeatSong('Studio away', 120, 0, 440, 12)
  await ready(page, 'Studio keep', 'Studio away')
  await card(page, 'Studio keep').getByRole('button', { name: 'Add to mix' }).click()
  await card(page, 'Studio away').getByRole('button', { name: 'Add to mix' }).click()
  await card(page, 'Studio away').getByRole('button', { name: /More options/ }).click()
  await page.getByRole('button', { name: /^Move to (Trash|Recycle Bin)…$/ }).click()
  await expect(page.locator('#pop')).toContainText('Its tracks are removed from this mix')
  await page.locator('#pop').getByRole('button', { name: /^Move to (Trash|Recycle Bin)$/ }).click()
  await expect(card(page, 'Studio away')).toHaveCount(0)
  await expect(page.locator('.songrow')).toHaveCount(1)
  await expect(card(page, 'Studio keep')).toBeVisible()
  expect((await readdir(join(root(), '.studio', 'trash'))).length).toBe(1)
})

test('a mix saved before SYNC existed opens unchanged', async ({ page }) => {
  await makeBeatSong('Studio slow', 93.593, 0.4, 440)
  await makeBeatSong('Studio quick', 103.565, 0.9, 440)
  await ready(page, 'Studio slow', 'Studio quick')
  await card(page, 'Studio slow').getByRole('button', { name: 'Add to mix' }).click()
  await card(page, 'Studio quick').getByRole('button', { name: 'Add to mix' }).click()
  await settled(page)
  const path = join(root(), '.studio', 'projects.json'), store = JSON.parse(await readFile(path, 'utf8'))
  store.projects[0].bpm = 93.6
  delete store.projects[0].key
  for (const track of store.projects[0].tracks) for (const key of ['sync', 'tempo', 'auto', 'semitones']) delete track[key]
  store.projects[0].tracks[1].sections[0].start = 11.506
  await writeFile(path, JSON.stringify(store))
  await reload(page)
  await expect(page.locator('.songrow').nth(1)).toContainText('103.6, not synced')
  await settled(page)
  const project = await saved()
  expect(project.bpm).toBeCloseTo(93.593, 6)
  expect(project.tracks[1].sections[0].start).toBe(11.506)
  expect(project.tracks.map((track: { sync: boolean }) => track.sync)).toEqual([true, false])
})

test('projects can be created, switched and deleted without touching songs or old workspaces', async ({ page }) => {
  await makeSong('Studio project')
  await ready(page, 'Studio project')
  await card(page, 'Studio project').getByRole('button', { name: 'Add to mix' }).click()
  await settled(page)
  await page.locator('#proj').click()
  await page.locator('#pop').getByRole('button', { name: 'New mix' }).click()
  await expect(page.locator('.songrow')).toHaveCount(0)
  await settled(page)
  await page.locator('#proj').click()
  await page.locator('#pop').getByRole('button', { name: /My first mix/ }).click()
  await expect(page.locator('.songrow')).toHaveCount(1)
  await page.locator('#proj').click()
  await page.getByRole('button', { name: 'Delete this mix' }).click()
  await page.locator('#pop').getByRole('button', { name: 'Delete mix' }).click()
  await expect(page.locator('#proj')).toContainText('New mix')
  // An empty mix is replaced by the new one, so they do not pile up.
  await page.locator('#new').click()
  await page.locator('#new').click()
  await expect(page.locator('#proj b')).toHaveText('New mix')
  await expect(page.locator('#welcome')).toContainText('This mix is empty')
  // One that was given a name stays, even when it is empty.
  await page.locator('#proj').click()
  await page.locator('#pop').getByRole('button', { name: 'Rename this mix' }).click()
  await page.locator('#pop input').fill('Summer')
  await page.keyboard.press('Enter')
  await expect(page.locator('#proj b')).toHaveText('Summer')
  await page.locator('#new').click()
  await page.locator('#proj').click()
  await page.locator('#pop').getByRole('button', { name: /Summer/ }).click()
  await expect(page.locator('#proj b')).toHaveText('Summer')
  await settled(page)
  await expect(card(page, 'Studio project')).toBeVisible()
  expect(JSON.parse(await readFile(join(root(), '.studio', 'projects.json'), 'utf8')).projects).toHaveLength(1)
})

test('rejects damaged project data and unsupported files', async ({ page, request }) => {
  await makeSong('Studio guard')
  await ready(page, 'Studio guard')
  const headers = { 'X-Stem-Request': '1' }
  expect((await request.put('/api/studio/projects', { headers, data: { version: 1, active: 'x', projects: [] } })).status()).toBe(400)
  expect((await request.get('/api/studio/projects')).status()).toBe(403)
  expect((await request.get('/api/studio/peaks/00000000-0000-4000-8000-000000000000', { headers })).status()).toBe(404)
  await page.getByLabel('Choose songs').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
  await expect(page.locator('#toast')).toContainText('not a supported song file')
})
