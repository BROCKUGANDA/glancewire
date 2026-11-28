import { defineConfig } from 'vite'
import { fileURLToPath, URL } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  css: { postcss: { plugins: [] } },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    rollupOptions: {
      input: {
        app: `${root}index.html`,
        setup: `${root}setup.html`,
      },
    },
  },
  server: {
    fs: { allow: [root, fileURLToPath(new URL('../..', import.meta.url))] },
  },
})
