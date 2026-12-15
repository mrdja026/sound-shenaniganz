import { defineConfig } from 'vite'
import { analysis } from './server/analysis'
import { separation } from './server/separation'
import { transform } from './server/transform'
import { createLibrary } from './server/library'
import { resolve } from 'node:path'

const library = createLibrary(resolve(process.env.SHENANIGANZ_LIBRARY_TEST_ROOT || 'library'))

export default defineConfig({
  root: 'app',
  plugins: [{
    name: 'local-stem-processing',
    configureServer(server) {
      server.middlewares.use('/api/separate', separation)
      server.middlewares.use('/api/analyze', analysis)
      server.middlewares.use('/api/transform', transform)
      server.middlewares.use('/api/library', library)
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/separate', separation)
      server.middlewares.use('/api/analyze', analysis)
      server.middlewares.use('/api/transform', transform)
      server.middlewares.use('/api/library', library)
    },
  }],
  server: { fs: { allow: ['.', '../node_modules'] } },
})
