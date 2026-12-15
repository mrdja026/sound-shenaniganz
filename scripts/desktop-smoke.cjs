const { _electron } = require('playwright')
const path = require('node:path')
const fs = require('node:fs/promises')
const os = require('node:os')

async function main() {
  const packaged = process.argv.includes('--packaged')
  const gpu = process.argv.includes('--gpu')
  const env = { ...process.env, SHENANIGANZ_DESKTOP_TEST: '1', SHENANIGANZ_DEVICE: gpu ? 'gpu' : 'cpu' }
  const library = await fs.mkdtemp(path.join(os.tmpdir(), 'shenaniganz-desktop-test-'))
  env.SHENANIGANZ_LIBRARY_TEST_ROOT = library
  await fs.mkdir(path.join(library, 'Test song'))
  await fs.writeFile(path.join(library, 'Test song', 'vocals.wav'), 'test audio')
  if (packaged) {
    delete env.PYTHONHOME
    delete env.PYTHONPATH
    if (process.platform === 'win32') env.PATH = path.join(process.env.SystemRoot, 'System32')
  }
  const desktop = await _electron.launch({
    ...(packaged ? { executablePath: path.resolve('media/desktop-release/win-unpacked/Sound Shenaniganz.exe') } : {}),
    args: [...(packaged ? [] : ['.']), '--user-data-dir=' + path.resolve('media/electron-test-profile')],
    env, timeout: 30000 })
  try {
    const page = await desktop.firstWindow()
    await page.getByRole('button', { name: 'Separate song' }).waitFor()
    await page.getByRole('region', { name: 'Library' }).getByText('Test song').waitFor()
    const index = JSON.parse(await fs.readFile(path.join(library, 'library.json'), 'utf8'))
    if (index.songs.length !== 1) throw new Error('Desktop library was not persisted')
    const pickers = await page.evaluate(() => [typeof window.showDirectoryPicker, typeof window.showSaveFilePicker])
    if (pickers.some(value => value !== 'function')) throw new Error('Desktop file pickers are unavailable: ' + pickers.join(', '))
    console.log('Desktop window opened; file picker APIs are available.')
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
  } finally { await desktop.close(); await fs.rm(library, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
