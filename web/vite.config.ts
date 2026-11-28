import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // Local dev mirrors CloudFront: the browser only talks to one origin
    // (localhost:5173), and /api/* is forwarded to the Go API. No CORS needed.
    proxy: { '/api': 'http://localhost:8080' },
  },
})
