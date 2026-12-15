import { mkdir, copyFile, realpath } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { basename, join, resolve } from 'node:path'

const windows = process.platform === 'win32'
const python = resolve(windows ? 'media/desktop-env/Scripts/python.exe' : 'media/desktop-env/bin/python')
const args = ['-m', 'PyInstaller', '--noconfirm', '--clean', '--onedir', '--name', 'processor',
  '--distpath', 'media/desktop-build', '--workpath', 'media/desktop-work', '--specpath', 'media/desktop-work',
  '--paths', '.', '--hidden-import', 'validate_gpu', '--hidden-import', 'analyze_audio',
  '--hidden-import', 'transform_audio', '--collect-all', 'demucs', '--collect-all', 'librosa',
  '--collect-all', 'pedalboard', 'desktop/processor.py']
const result = spawnSync(python, args, { stdio: 'inherit', env: { ...process.env,
  PYINSTALLER_CONFIG_DIR: resolve('media/pyinstaller-cache') } })
if (result.status !== 0) process.exit(result.status ?? 1)
const target = resolve('media/desktop-ffmpeg')
await mkdir(target, { recursive: true })
const copied = new Map()
async function copyMacBinary(source, name) {
  source = await realpath(source)
  const destination = join(target, name)
  const previous = copied.get(name)
  if (previous) {
    if (previous !== source) throw new Error(`Conflicting library name: ${name}`)
    return
  }
  copied.set(name, source)
  await copyFile(source, destination)
  const listing = spawnSync('otool', ['-L', source], { encoding: 'utf8' })
  if (listing.status !== 0) throw new Error(`Cannot inspect ${source}: ${listing.stderr}`)
  for (const line of listing.stdout.split('\n').slice(1)) {
    const dependency = line.trim().split(' (')[0]
    if (!dependency.startsWith('/opt/homebrew/') && !dependency.startsWith('/usr/local/')) continue
    const library = basename(dependency)
    if (dependency === source) continue
    await copyMacBinary(dependency, library)
    const changed = spawnSync('install_name_tool', ['-change', dependency, `@loader_path/${library}`, destination], { encoding: 'utf8' })
    if (changed.status !== 0) throw new Error(changed.stderr)
  }
  const signed = spawnSync('codesign', ['--force', '--sign', '-', destination], { encoding: 'utf8' })
  if (signed.status !== 0) throw new Error(signed.stderr)
}
for (const tool of ['ffmpeg', 'ffprobe']) {
  const executable = tool + (windows ? '.exe' : '')
  const located = spawnSync(windows ? 'where.exe' : 'which', [executable], { encoding: 'utf8' })
  if (located.status !== 0) throw new Error(`${executable} must be available on PATH`)
  const source = located.stdout.trim().split(/\r?\n/)[0]
  if (process.platform === 'darwin') await copyMacBinary(source, executable)
  else await copyFile(source, join(target, executable))
}
