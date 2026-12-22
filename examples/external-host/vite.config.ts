import { defineConfig } from 'vite';

export default defineConfig({
  define: { global: 'globalThis' },
  build: { target: 'es2023', chunkSizeWarningLimit: 24_000 }
});
