const { _electron } = require('playwright')
const path = require('node:path')
const fs = require('node:fs/promises')
const os = require('node:os')

async function main() {
  const packaged = process.argv.includes('--packaged')
  const release = process.env.SHENANIGANZ_RELEASE ?? 'media/desktop-release'
  const gpu = process.argv.includes('--gpu')
  const env = { ...process.env, SHENANIGANZ_DESKTOP_TEST: '1', SHENANIGANZ_CLASSIC: '1', SHENANIGANZ_DEVICE: gpu ? 'gpu' : 'cpu' }
  const library = await fs.mkdtemp(path.join(os.tmpdir(), 'shenaniganz-desktop-test-'))
  env.SHENANIGANZ_LIBRARY_TEST_ROOT = library
  await fs.mkdir(path.join(library, 'Test song'))
  const wav = Buffer.alloc(44 + 16000)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(16000, 40)
  await fs.writeFile(path.join(library, 'Test song', 'vocals.wav'), wav)
  if (packaged) {
    delete env.PYTHONHOME
    delete env.PYTHONPATH
    if (process.platform === 'win32') env.PATH = path.join(process.env.SystemRoot, 'System32')
    if (process.platform === 'darwin') env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin'
  }
  const launch = () => _electron.launch({
    ...(packaged ? { executablePath: path.resolve(process.platform === 'darwin'
      ? release + '/mac-arm64/Sound Shenaniganz.app/Contents/MacOS/Sound Shenaniganz'
      : release + '/win-unpacked/Sound Shenaniganz.exe') } : {}),
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + path.resolve('media/electron-test-profile')],
    env, timeout: 30000 })
  let desktop = await launch()
  try {
    const page = await desktop.firstWindow()
    await page.getByRole('button', { name: 'Separate song' }).waitFor()
    await page.getByRole('region', { name: 'Library' }).getByText('Test song').waitFor()
    const index = JSON.parse(await fs.readFile(path.join(library, 'library.json'), 'utf8'))
    if (index.songs.length !== 1) throw new Error('Desktop library was not persisted')
    const pickers = await page.evaluate(() => [typeof window.showDirectoryPicker, typeof window.showSaveFilePicker])
    if (pickers.some(value => value !== 'function')) throw new Error('Desktop file pickers are unavailable: ' + pickers.join(', '))
    console.log('Desktop window opened; file picker APIs are available.')
    // A dropped file needs the same permission as one chosen in the save window, and it needs no click in a system window.
    // Chromium never lets a page write into the Windows temporary folder, so this one is in the project.
    const target = path.resolve('media/saved-by-the-check.mp3'), devtools = await page.context().newCDPSession(page)
    await fs.writeFile(target, '')
    await page.evaluate(() => {
      addEventListener('dragover', event => event.preventDefault(), true)
      addEventListener('drop', event => {
        event.preventDefault(); event.stopImmediatePropagation()
        window.savedFile = event.dataTransfer.items[0].getAsFileSystemHandle().then(async file => {
          const out = await file.createWritable()
          await out.write('sound'); await out.close()
          return 'saved'
        }).catch(error => String(error))
      }, { capture: true, once: true })
    })
    for (const type of ['dragEnter', 'dragOver', 'drop'])
      await devtools.send('Input.dispatchDragEvent', { type, x: 400, y: 300, data: { items: [], files: [target], dragOperationsMask: 1 } })
    const written = await page.evaluate(() => window.savedFile)
    if (written !== 'saved' || await fs.readFile(target, 'utf8') !== 'sound') throw new Error('Desktop file saving is not allowed: ' + written)
    await fs.rm(target)
    console.log('A chosen file can be written.')
    await page.getByRole('region', { name: 'Library' }).getByText('Test song').click()
    await page.getByRole('button', { name: 'Add all stems from Test song' }).click()
    await page.getByText('1 stem', { exact: true }).waitFor({ timeout: 10000 })
    await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
    const editor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
    await editor.getByLabel('Clip source start').fill('0.1')
    await editor.getByLabel('Clip source end').fill('0.8')
    await editor.getByRole('button', { name: 'Apply' }).click()
    await page.getByRole('button', { name: 'Save workspace', exact: true }).click()
    await page.getByRole('region', { name: 'Workspace' }).getByText('Saved', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await page.getByRole('button', { name: 'Pause', exact: true }).waitFor({ timeout: 10000 })
    console.log('Library stem loaded and playback started.')
    if (process.argv.includes('--processor') || packaged) {
      const result = await page.evaluate(async () => {
        const samples = 44100
        const wav = new ArrayBuffer(44 + samples * 2)
        const view = new DataView(wav)
        function write(offset, text) { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)) }
        write(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); write(8, 'WAVEfmt ')
        view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
        view.setUint32(24, 44100, true); view.setUint32(28, 88200, true); view.setUint16(32, 2, true)
        view.setUint16(34, 16, true); write(36, 'data'); view.setUint32(40, samples * 2, true)
        for (let i = 0; i < samples; i++) view.setInt16(44 + 2 * i, Math.round(Math.sin(i * 0.03) * 3000), true)
        const headers = { 'X-Stem-Request': '1' }
        const separated = await fetch('/api/separate/wav', { method: 'POST', headers, body: wav })
        const events = (await separated.text()).trim().split('\n').map(JSON.parse)
        const finished = events.find(event => event.token)
        if (finished) await fetch('/api/separate/' + finished.token, { method: 'DELETE', headers })
        const analysis = await fetch('/api/analyze/key', { method: 'POST', headers, body: wav })
        const transformed = await fetch('/api/transform/run?stretch_ratio=1&semitones=0', { method: 'POST', headers, body: wav })
        return { events, analysis: analysis.status, transform: transformed.status }
      })
      if (!result.events.some(event => event.status === `Using device: ${gpu ? 'CUDA' : 'CPU'}`) ||
          result.events.find(event => event.token)?.files.length !== 6 || result.analysis !== 200 || result.transform !== 200) {
        throw new Error('Desktop processor check failed: ' + JSON.stringify(result))
      }
      console.log(`Packaged processor separated six stems on ${gpu ? 'CUDA' : 'CPU'} and handled analysis and transform requests.`)
    }
    await page.getByRole('button', { name: 'Edit passage vocals.wav' }).click()
    const closeEditor = page.getByRole('dialog', { name: 'Edit clip vocals.wav' })
    await closeEditor.getByLabel('Clip source start').fill('0.2')
    await closeEditor.getByRole('button', { name: 'Apply' }).click()
    await page.getByRole('region', { name: 'Workspace' }).getByText('Unsaved changes', { exact: true }).waitFor()
    await desktop.close()
    desktop = await launch()
    const reopened = await desktop.firstWindow()
    await reopened.getByRole('button', { name: 'Edit passage vocals.wav' }).click({ timeout: 15000 })
    const restored = reopened.getByRole('dialog', { name: 'Edit clip vocals.wav' })
    const start = await restored.getByLabel('Clip source start').inputValue()
    if (Number(start) !== 0.2) throw new Error('Close-time workspace save was not restored')
    await restored.getByRole('button', { name: 'Cancel' }).click()
    console.log('Close-time save reopened with the edited passage.')
  } finally { await desktop.close(); await fs.rm(library, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
