import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { separation } from '../server/separation'
import { analysis } from '../server/analysis'
import { transform } from '../server/transform'
import { createLibrary } from '../server/library'
import { createWorkspaces } from '../server/workspaces'
import { createStudio } from '../server/studio'
export { stopProcessors } from '../server/python'

const routes = new Map([
  ['/api/separate', separation], ['/api/analyze', analysis], ['/api/transform', transform],
])
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
}

export function startServer(root: string, libraryRoot: string, trash?: (path: string) => Promise<void>) {
  const base = resolve(root)
  routes.set('/api/library', createLibrary(libraryRoot))
  routes.set('/api/workspaces', createWorkspaces(libraryRoot))
  routes.set('/api/studio', createStudio(libraryRoot, { trash }))
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname
    for (const [prefix, handler] of routes) {
      if (pathname === prefix || pathname.startsWith(prefix + '/')) {
        req.url = req.url!.slice(prefix.length) || '/'
        handler(req, res, () => { if (!res.writableEnded) res.writeHead(404).end() })
        return
      }
    }
    if (req.method !== 'GET') return void res.writeHead(405).end()
    let path: string
    try { path = resolve(base, '.' + decodeURIComponent(pathname === '/' ? '/index.html' : pathname)) }
    catch { return void res.writeHead(400).end() }
    if (!path.startsWith(base + sep)) return void res.writeHead(403).end()
    try {
      const data = await readFile(path)
      res.setHeader('Content-Type', types[extname(path)] || 'application/octet-stream')
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self' blob:")
      res.end(data)
    } catch { res.writeHead(404).end() }
  })
  return new Promise<{ server: typeof server, url: string }>((done, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') return fail(new Error('No local port'))
      done({ server, url: `http://127.0.0.1:${address.port}` })
    })
  })
}
