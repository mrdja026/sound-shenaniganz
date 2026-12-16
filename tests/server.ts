import { createServer } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { realpathSync } from 'node:fs'

export default async function setup() {
  process.env.SHENANIGANZ_ANALYSIS_STUB = '1'
  const library = await mkdtemp(join(tmpdir(), 'shenaniganz-tests-'))
  process.env.SHENANIGANZ_LIBRARY_TEST_ROOT = library
  const server = await createServer({ cacheDir: join(library, '.vite'), server: { host: '127.0.0.1', port: Number(process.env.SHENANIGANZ_TEST_PORT || 5174), strictPort: true,
    fs: { allow: [join(process.cwd(), 'app'), join(process.cwd(), 'node_modules'), realpathSync('node_modules')] } } })
  await server.listen()
  return async () => { await server.close(); await rm(library, { recursive: true, force: true }) }
}
