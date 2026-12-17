import { defineConfig } from 'vite'
import { analysis } from './server/analysis'
import { separation } from './server/separation'
import { transform } from './server/transform'
import { createLibrary } from './server/library'
import { createWorkspaces } from './server/workspaces'
import { createStudio } from './server/studio'
import { resolve } from 'node:path'

const library = createLibrary(resolve(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT || 'library'))
const workspaces = createWorkspaces(resolve(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT || 'library'))
const studio = createStudio(resolve(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT || 'library'))

export default defineConfig({
  root: 'app',
  build: { rollupOptions: { input: { classic: resolve('app/index.html'), studio: resolve('app/studio.html') } } },
  plugins: [{
    name: 'local-stem-processing',
    configureServer(server) {
      server.middlewares.use('/api/separate', separation)
      server.middlewares.use('/api/analyze', analysis)
      server.middlewares.use('/api/transform', transform)
      server.middlewares.use('/api/library', library)
      server.middlewares.use('/api/workspaces', workspaces)
      server.middlewares.use('/api/studio', studio)
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/separate', separation)
      server.middlewares.use('/api/analyze', analysis)
      server.middlewares.use('/api/transform', transform)
      server.middlewares.use('/api/library', library)
      server.middlewares.use('/api/workspaces', workspaces)
      server.middlewares.use('/api/studio', studio)
    },
  }],
  server: { fs: { allow: ['.', '../node_modules'] } },
})
