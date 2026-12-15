import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const args = process.argv.slice(2)
let mode = 'auto'
if (args.length) {
  const match = args.length === 1 && args[0].match(/^--device=(auto|cpu|gpu)$/)
  if (!match) {
    console.error('Usage: npm run dev -- --device=auto|cpu|gpu')
    process.exit(1)
  }
  mode = match[1]
}
const require = createRequire(import.meta.url)
const vite = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js')
const child = spawn(process.execPath, [vite], {
  stdio: 'inherit', env: { ...process.env, SHENANIGANZ_DEVICE: mode },
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('error', error => { console.error(error); process.exitCode = 1 })
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0) })
