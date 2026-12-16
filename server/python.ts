import { resolve } from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'

// Use the same environment for separation, analysis and audio transforms.
const python = resolve(process.platform === 'win32'
  ? 'media/bench-env/Scripts/python.exe' : 'media/bench-env/bin/python')

export function processor(action: 'separation' | 'analysis' | 'transform', script: string, args: string[]) {
  const packaged = process.env.SHENANIGANZ_PROCESSOR
  return packaged
    ? { command: packaged, args: [action, ...args] }
    : { command: python, args: ['-u', script, ...args] }
}

const children = new Set<ChildProcess>()

export function startProcessor(action: 'separation' | 'analysis' | 'transform', script: string, args: string[]) {
  const task = processor(action, script, args)
  const child = spawn(task.command, task.args, {
    windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' },
  })
  children.add(child)
  child.once('close', () => children.delete(child))
  return child
}

// Helpers that are not the Python processor, but must also stop together with the app.
export function watch(child: ChildProcess) {
  children.add(child)
  child.once('close', () => children.delete(child))
  return child
}

export function stopProcessors() {
  for (const child of children) child.kill()
}
