// Full check of the studio in the packaged app, on a Mac or on Windows.
//   node scripts/studio-smoke.cjs --made [screenshot folder]                         with songs made by the script
//   node scripts/studio-smoke.cjs <library copy> <song file> [screenshot folder]     with your own song
const { _electron } = require('playwright')
const path = require('node:path')
const fs = require('node:fs/promises')
const os = require('node:os')

async function main() {
  const made = process.argv[2] === '--made', windows = process.platform === 'win32', release = process.env.SHENANIGANZ_RELEASE ?? 'media/desktop-release'
  let [library, song, shots] = process.argv.slice(2)
  if (!library || (!made && !song)) throw new Error('Give a copy of a library and a song file.')
  if (made) {
    shots = song
    // One song to separate, and two that are already separated, because a made voice is not a voice for the separation.
    const maker = await import('../tests/song.ts')
    library = await fs.mkdtemp(path.join(os.tmpdir(), 'shenaniganz-library-'))
    song = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'shenaniganz-songs-')), 'Made whole.wav')
    await fs.writeFile(song, maker.songFile(maker.song(60, 120)))
    for (const [name, bpm] of [['Made singer', 120], ['Made band', 126]]) {
      const sound = maker.song(128, bpm)
      await fs.mkdir(path.join(library, name))
      for (const [channel, stem] of ['bass', 'drums', 'other', 'vocals'].entries()) await fs.writeFile(path.join(library, name, stem + '.wav'), maker.songFile(sound, channel))
    }
  }
  if (shots) await fs.mkdir(shots, { recursive: true })
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'shenaniganz-studio-profile-'))
  const env = { ...process.env, SHENANIGANZ_DESKTOP_TEST: '1', SHENANIGANZ_LIBRARY_TEST_ROOT: path.resolve(library), PATH: windows ? path.join(process.env.SystemRoot, 'System32') : '/usr/bin:/bin:/usr/sbin:/sbin' }
  if (windows) delete env.Path
  const launch = async () => {
    const app = await _electron.launch({ executablePath: path.resolve(release, windows ? 'win-unpacked/Sound Shenaniganz.exe' : 'mac-arm64/Sound Shenaniganz.app/Contents/MacOS/Sound Shenaniganz'), args: ['--user-data-dir=' + profile], env, timeout: 30000 })
    const page = await app.firstWindow()
    page.on('pageerror', error => { console.error('PAGE ERROR', error); process.exitCode = 1 })
    await page.locator('#start [data-v=edit]:enabled').click()
    await page.locator('#tl').waitFor()
    return { app, page }
  }
  const step = (name, since) => console.log(name + ' (' + ((Date.now() - since) / 1000).toFixed(1) + ' s)')
  let { app, page } = await launch()
  try {
    const read = async () => JSON.parse(await fs.readFile(path.join(library, 'library.json'), 'utf8').catch(() => '{"songs":[]}')).songs
    const add = async file => {
      const before = await page.locator('.song').count(), known = new Set((await read()).map(item => item.id)), since = Date.now(), name = path.parse(file).name
      await page.locator('#file').setInputFiles(path.resolve(file))
      const seen = new Set()
      for (;;) {
        const error = await page.locator('.song.err .why').first().textContent({ timeout: 100 }).catch(() => '')
        if (error) throw new Error('The song was not added: ' + error)
        const status = await page.locator('.song').first().locator('.nm span').textContent().catch(() => '')
        if (status && !seen.has(status.replace(/\d+%/, ''))) { seen.add(status.replace(/\d+%/, '')); console.log('  ' + status) }
        if (await page.locator('#toast').textContent().then(text => text.includes(name) && text.includes('is ready'))) break
        if (Date.now() - since > 1200000) throw new Error('Separation took too long.')
        await page.waitForTimeout(300)
      }
      step('Song separated, saved and analyzed', since)
      const added = (await read()).find(item => !known.has(item.id))
      console.log('  ' + added.name + ': ' + added.stems.length + ' stems, ' + added.duration.toFixed(1) + ' s, ' + added.analysis?.result?.bpm?.toFixed(2) + ' BPM, ' + added.analysis?.result?.key?.label)
      if (await page.locator('.song').count() !== before + 1) throw new Error('The song list is wrong.')
      return added
    }
    const added = await add(song)
    let since = Date.now()
    await page.locator('.song').filter({ hasText: added.name }).getByRole('button', { name: 'Add to mix' }).click()
    await page.keyboard.press('Space')
    await page.getByRole('button', { name: 'Pause', exact: true }).waitFor({ timeout: 60000 })
    step('Playing', since)
    await page.waitForTimeout(2500)
    if (shots) await page.screenshot({ path: path.join(shots, 'packaged.png') })
    const beat = await page.locator('#pos b').textContent()
    if (beat === '1.1') throw new Error('The position does not move.')
    const memory = await app.evaluate(({ app }) => app.getAppMetrics().map(item => item.type + ' ' + Math.round(item.memory.workingSetSize / 1024) + ' MB').join(', '))
    console.log('Memory: ' + memory)
    await page.keyboard.press('Space')
    // Change and close at once: the last change must not be lost.
    await page.locator('.songrow .seg button', { hasText: 'Instr.' }).first().click()
    since = Date.now()
    const closed = app.waitForEvent('close')
    await app.evaluate(({ app }) => { setTimeout(() => app.quit(), 20) })
    await closed
    step('Closed', since)
    ;({ app, page } = await launch())
    await page.locator('.songrow .seg button.on', { hasText: 'Instr.' }).first().waitFor({ timeout: 10000 })
    console.log('Reopened with the last change saved.')
    if (made) {
      // Both songs together: every helper has to work for this.
      await page.locator('#screen [data-v=mash]').click()
      await page.locator('.song').filter({ hasText: 'Made singer' }).getByRole('button', { name: 'Use vocals' }).click()
      await page.locator('.song').filter({ hasText: 'Made band' }).getByRole('button', { name: 'Use music' }).click()
      since = Date.now()
      await page.locator('.go').click()
      for (;;) {
        if (await page.locator('.version').count() === 3) break
        const problem = await page.locator('#mash .notes p').first().textContent({ timeout: 100 }).catch(() => '')
        if (problem || Date.now() - since > 1200000) throw new Error('The mashup was not made. ' + (problem || (await page.locator('#mash').innerText()).slice(0, 600)))
        await page.waitForTimeout(500)
      }
      step('Mashup made', since)
      console.log('  ' + (await page.locator('.facts').textContent()).trim())
      since = Date.now()
      await page.locator('.version').first().getByRole('button', { name: 'Play' }).click()
      await page.locator('.listen.playing').waitFor({ timeout: 600000 })
      await page.waitForFunction(() => !document.querySelector('#pos span').textContent.startsWith('0:00'), null, { timeout: 600000 })
      step('Mashup playing in the new tempo', since)
      if (shots) await page.screenshot({ path: path.join(shots, 'mashup.png') })
    }
  } finally { await app.close().catch(() => {}); await fs.rm(profile, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
