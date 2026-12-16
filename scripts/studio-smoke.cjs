// Full check of the studio in the packaged Mac app with a real song:
//   node scripts/studio-smoke.cjs <library copy> <song file> [screenshot folder]
const { _electron } = require('playwright')
const path = require('node:path')
const fs = require('node:fs/promises')
const os = require('node:os')

async function main() {
  const [library, song, shots] = process.argv.slice(2)
  if (!library || !song) throw new Error('Give a copy of a library and a song file.')
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'shenaniganz-studio-profile-'))
  const env = { ...process.env, SHENANIGANZ_DESKTOP_TEST: '1', SHENANIGANZ_LIBRARY_TEST_ROOT: path.resolve(library), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }
  const launch = async () => {
    const app = await _electron.launch({ executablePath: path.resolve('media/desktop-release/mac-arm64/Sound Shenaniganz.app/Contents/MacOS/Sound Shenaniganz'), args: ['--user-data-dir=' + profile], env, timeout: 30000 })
    const page = await app.firstWindow()
    page.on('pageerror', error => { console.error('PAGE ERROR', error); process.exitCode = 1 })
    await page.locator('.song').first().waitFor()
    return { app, page }
  }
  const step = (name, since) => console.log(name + ' (' + ((Date.now() - since) / 1000).toFixed(1) + ' s)')
  let { app, page } = await launch()
  try {
    const read = async () => JSON.parse(await fs.readFile(path.join(library, 'library.json'), 'utf8')).songs
    const before = await page.locator('.song').count(), known = new Set((await read()).map(item => item.id))
    let since = Date.now()
    await page.locator('#file').setInputFiles(path.resolve(song))
    const seen = new Set()
    for (;;) {
      const error = await page.locator('.song.err .why').first().textContent({ timeout: 100 }).catch(() => '')
      if (error) throw new Error('The song was not added: ' + error)
      const status = await page.locator('.song').first().locator('.nm span').textContent().catch(() => '')
      if (status && !seen.has(status.replace(/\d+%/, ''))) { seen.add(status.replace(/\d+%/, '')); console.log('  ' + status) }
      if (await page.locator('#toast').textContent().then(text => text.includes('is ready'))) break
      if (Date.now() - since > 900000) throw new Error('Separation took too long.')
      await page.waitForTimeout(300)
    }
    step('Song separated, saved and analyzed', since)
    const added = (await read()).find(item => !known.has(item.id))
    console.log('  ' + added.name + ': ' + added.stems.length + ' stems, ' + added.duration.toFixed(1) + ' s, ' + added.analysis?.result?.bpm?.toFixed(2) + ' BPM, ' + added.analysis?.result?.key?.label)
    if (await page.locator('.song').count() !== before + 1) throw new Error('The song list is wrong.')
    since = Date.now()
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
  } finally { await app.close().catch(() => {}); await fs.rm(profile, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
