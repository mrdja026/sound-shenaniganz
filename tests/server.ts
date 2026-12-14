import { createServer } from 'vite'

export default async function setup() {
  process.env.SHENANIGANZ_ANALYSIS_STUB = '1'
  const server = await createServer({ server: { host: '127.0.0.1', port: 5174, strictPort: true } })
  await server.listen()
  return () => server.close()
}
