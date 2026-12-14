import { defineConfig } from 'vite'
import { analysis } from './server/analysis'
import { separation } from './server/separation'
import { transform } from './server/transform'

export default defineConfig({
  root: 'app',
  plugins: [{
    name: 'local-stem-processing',
    configureServer(server) {
      server.middlewares.use('/api/separate', separation)
      server.middlewares.use('/api/analyze', analysis)
      server.middlewares.use('/api/transform', transform)
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/separate', separation)
      server.middlewares.use('/api/analyze', analysis)
      server.middlewares.use('/api/transform', transform)
    },
  }],
  server: { fs: { allow: ['.', '../node_modules'] } },
})
