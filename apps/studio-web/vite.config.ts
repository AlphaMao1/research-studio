import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5175,
    proxy: {
      '/api': {
        target: process.env.VITE_API_ORIGIN || 'http://127.0.0.1:8765',
        changeOrigin: true,
      },
    },
  },
  build: {
    target: 'esnext',
    rollupOptions: {
      output: {
        manualChunks: {
          'ui-primitives': ['react-aria-components'],
          'market-canvas': ['lightweight-charts'],
          'markdown-prose': ['react-markdown', 'remark-gfm'],
          'd3-viz': ['d3-scale', 'd3-shape', 'd3-array', 'html-to-image'],
        },
      },
    },
  },
});
