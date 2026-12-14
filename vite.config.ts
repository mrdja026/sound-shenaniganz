import { defineConfig } from 'vite'
import { separation } from './server/separation'

export default defineConfig({
  root: 'app',
  plugins: [{
    name: 'local-stem-separation',
    configureServer(server) { server.middlewares.use('/api/separate', separation) },
    configurePreviewServer(server) { server.middlewares.use('/api/separate', separation) },
  }],
  server: { fs: { allow: ['.', '../node_modules'] } },
})
