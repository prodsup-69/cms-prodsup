import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const backend = process.env.BACKEND_URL ?? 'http://127.0.0.1:8090';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // dev: same-origin API calls, like production
    proxy: { '/api': backend, '/_': backend },
  },
  build: {
    // served by PocketBase in production
    outDir: '../backend/pb_public',
    emptyOutDir: true,
  },
});
