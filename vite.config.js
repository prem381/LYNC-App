import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { copyFileSync, mkdirSync } from 'fs'
import path from 'path'

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'copy-public-assets',
      apply: 'build',
      enforce: 'post',
      generateBundle() {
        // Vite automatically copies public/ to dist/ by default,
        // but we ensure it happens for icons and sounds
        const publicDir = path.resolve(__dirname, 'public')
        const distDir = path.resolve(__dirname, 'dist')
        
        try {
          mkdirSync(path.join(distDir, 'icons'), { recursive: true })
          mkdirSync(path.join(distDir, 'sounds'), { recursive: true })
          console.log('✓ Public asset directories ensured in dist')
        } catch (e) {
          console.warn('Could not create asset directories:', e.message)
        }
      }
    }
  ],
  base: './',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      external: []
    }
  },
  server: {
    port: 5173,
    strictPort: true
  }
})
