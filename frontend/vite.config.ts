import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Dev:   Vite on :5173 proxies /api and /admin to Django on :8000 (same origin → session cookies + CSRF just work).
// Build: assets are served by Django/WhiteNoise under /static/, so the base is /static/.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/static/' : '/',
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:8000',
      '/admin': 'http://127.0.0.1:8000',
      '/static/admin': 'http://127.0.0.1:8000',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
}))
