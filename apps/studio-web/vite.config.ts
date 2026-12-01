import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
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
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules[\\/](react-dom|react|scheduler)[\\/]/.test(id)) {
            return 'react-vendor';
          }
          if (/node_modules[\\/]lightweight-charts[\\/]/.test(id)) {
            return 'market-canvas';
          }
          if (
            /node_modules[\\/](react-markdown|remark-gfm|remark-|rehype-|unified|micromark|mdast-|unist-|hast-|vfile|property-information|space-separated-tokens|comma-separated-tokens|decode-named-character-reference|character-entities|ccount|escape-string-regexp|markdown-table|longest-streak|zwitch|trough|bail|is-plain-obj|devlop|html-url-attributes|trim-lines|estree-util-)/.test(
              id,
            )
          ) {
            return 'markdown-prose';
          }
          if (/node_modules[\\/](d3-scale|d3-shape|d3-path|d3-format|d3-interpolate|d3-color|d3-time|internmap)[\\/]/.test(id)) {
            return 'd3-viz';
          }
          if (/node_modules[\\/](react-aria|@react-aria|@react-stately|@react-types|@internationalized|motion|framer-motion|motion-dom|motion-utils|@remixicon|tailwind-merge)[\\/]/.test(id)) {
            return 'ui-primitives';
          }
          return undefined;
        },
      },
    },
  },
});
