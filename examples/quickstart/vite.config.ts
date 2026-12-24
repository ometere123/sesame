import { defineConfig } from 'vite';

export default defineConfig({
  define: { global: 'globalThis' },
  // Nothing is inlined as a data: address, which the security policy would refuse for fonts.
  build: { target: 'es2023', chunkSizeWarningLimit: 24_000, assetsInlineLimit: 0 }
});
