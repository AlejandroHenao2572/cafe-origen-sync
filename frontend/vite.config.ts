import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// En desarrollo, Vite reenvía las llamadas a la API local: mismo origen para el navegador, sin CORS.
const api = process.env.API_URL ?? 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/v1': api, '/health': api, '/docs': api, '/openapi.json': api } },
})
