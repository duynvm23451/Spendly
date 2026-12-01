import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // The browser only talks to one origin (localhost:5173), and /api/* is
    // forwarded to the Go API, so no CORS locally. On AWS the SPA calls the
    // ALB directly and the API allows it with CORS (VITE_API_URL, ADR-016).
    proxy: { '/api': 'http://localhost:8080' },
  },
})
