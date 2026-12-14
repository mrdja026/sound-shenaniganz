import { mkdir, copyFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'

const windows = process.platform === 'win32'
const python = resolve(windows ? 'media/desktop-env/Scripts/python.exe' : 'media/desktop-env/bin/python')
const args = ['-m', 'PyInstaller', '--noconfirm', '--clean', '--onedir', '--name', 'processor',
  '--distpath', 'media/desktop-build', '--workpath', 'media/desktop-work', '--specpath', 'media/desktop-work',
  '--paths', '.', '--hidden-import', 'validate_gpu', '--hidden-import', 'analyze_audio',
  '--hidden-import', 'transform_audio', '--collect-all', 'demucs', '--collect-all', 'librosa',
  '--collect-all', 'pedalboard', 'desktop/processor.py']
const result = spawnSync(python, args, { stdio: 'inherit' })
if (result.status !== 0) process.exit(result.status ?? 1)
const target = resolve('media/desktop-ffmpeg')
await mkdir(target, { recursive: true })
for (const tool of ['ffmpeg', 'ffprobe']) {
  const executable = tool + (windows ? '.exe' : '')
  const located = spawnSync(windows ? 'where.exe' : 'which', [executable], { encoding: 'utf8' })
  if (located.status !== 0) throw new Error(`${executable} must be available on PATH`)
  await copyFile(located.stdout.trim().split(/\r?\n/)[0], join(target, executable))
}
