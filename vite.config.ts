import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  base: './',
  plugins: [svelte()],
  server: { port: 1421, strictPort: true },
  build: {
    target: 'chrome110',
    rollupOptions: {
      output: {
        manualChunks: {
          pdf: ['pdfjs-dist']
        }
      }
    }
  }
});
