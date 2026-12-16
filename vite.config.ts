import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  publicDir: 'assets',
  server: { port: 5173, strictPort: false },
  build: { outDir: 'dist', target: 'es2022', chunkSizeWarningLimit: 1500 },
});