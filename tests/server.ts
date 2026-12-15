import { createServer } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export default async function setup() {
  process.env.SHENANIGANZ_ANALYSIS_STUB = '1'
  const library = await mkdtemp(join(tmpdir(), 'shenaniganz-tests-'))
  process.env.SHENANIGANZ_LIBRARY_TEST_ROOT = library
  const server = await createServer({ server: { host: '127.0.0.1', port: 5174, strictPort: true } })
  await server.listen()
  return async () => { await server.close(); await rm(library, { recursive: true, force: true }) }
}
