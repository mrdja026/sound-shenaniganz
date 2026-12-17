// Builds the native helpers: changing the tempo, finding the parts of a song, its key, and its notes.
//   node scripts/build-native.mjs             for the computer it runs on (Mac or Windows)
//   node scripts/build-native.mjs --windows   the Windows helpers, also from a Mac
// A Mac needs the Xcode command line tools. Windows needs only Python with the Zig compiler: python -m pip install ziglang==0.17.1
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(join(dirname(fileURLToPath(import.meta.url)), '..'))
const ZIG = '0.17.1', forWindows = process.platform === 'win32' || process.argv.includes('--windows')
const out = forWindows && process.platform !== 'win32' ? 'media/desktop-build/stretch-windows' : 'media/desktop-build/stretch'

function compiler() {
  if (!forWindows) {
    if (process.platform !== 'darwin') throw new Error('The helpers can be built on a Mac or on Windows.')
    return { run: ['clang++', '-std=c++17', '-O3', '-Wall', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=12.0'], apple: ['-framework', 'Accelerate'], end: '' }
  }
  const places = [process.env.PYTHON, 'media/desktop-env/Scripts/python.exe', 'media/bench-env/Scripts/python.exe', 'python', 'python3'].filter(place => place && (!place.startsWith('media/') || existsSync(place)))
  const python = places.find(place => spawnSync(place, ['-m', 'ziglang', 'version'], { stdio: 'ignore' }).status === 0)
  if (!python) throw new Error(`The Zig compiler is missing. Install it with: python -m pip install ziglang==${ZIG}`)
  return { run: [python, '-m', 'ziglang', 'c++', '-target', 'x86_64-windows-gnu', '-std=c++17', '-O3', '-Wall', '-D_USE_MATH_DEFINES', '-s'], apple: [], end: '.exe' }
}

try {
  const { run: [command, ...rules], apple, end } = compiler()
  mkdirSync(out, { recursive: true })
  const build = (name, ...more) => {
    const done = spawnSync(command, [...rules, ...more, `native/${name}.cpp`, '-o', join(out, 'shenaniganz-' + name + end)], { stdio: 'inherit' })
    if (done.status !== 0) throw new Error(`Could not build shenaniganz-${name}. ${done.error?.message ?? ''}`)
  }
  build('stretch', '-Inative/lib', ...(apple.length ? ['-DSIGNALSMITH_USE_ACCELERATE'] : []), ...apple)
  build('parts', '-ffast-math', ...apple)
  build('key', '-ffast-math', ...apple)
  build('notes', ...apple)
  for (const model of ['parts-model.bin', 'key-model.bin']) copyFileSync('native/' + model, join(out, model))
  console.log('Built in ' + resolve(out))
} catch (error) { console.error(error.message); process.exit(1) }
