import { resolve } from 'node:path'

// Use the same environment for separation, analysis and audio transforms.
export const python = resolve(process.platform === 'win32'
  ? 'media/bench-env/Scripts/python.exe' : 'media/bench-env/bin/python')
