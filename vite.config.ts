import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist',
    target: 'es2022',
    sourcemap: false,
    cssMinify: true,
  },
  server: {
    port: 4100,
    strictPort: false,
  },
  preview: {
    port: 4173,
  },
});
