import { defineConfig } from 'vite'
import { analysis } from './server/analysis'
import { separation } from './server/separation'

export default defineConfig({
  root: 'app',
  plugins: [{
    name: 'local-stem-processing',
    configureServer(server) {
      server.middlewares.use('/api/separate', separation)
      server.middlewares.use('/api/analyze', analysis)
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/separate', separation)
      server.middlewares.use('/api/analyze', analysis)
    },
  }],
  server: { fs: { allow: ['.', '../node_modules'] } },
})
