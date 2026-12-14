import { defineConfig } from 'vite'

export default defineConfig({
  root: 'app',
  server: { fs: { allow: ['.', '../node_modules'] } },
})
