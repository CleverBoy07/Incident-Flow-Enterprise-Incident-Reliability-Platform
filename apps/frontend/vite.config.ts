import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // Charting is only needed on the dashboard; keep it out of the entry chunk.
        manualChunks: {
          charts: ['recharts'],
          react: ['react', 'react-dom', 'react-router-dom'],
          realtime: ['socket.io-client']
        }
      }
    }
  },
  server: {
    // Local dev against the Compose edge: `pnpm dev` then open :3000.
    proxy: Object.fromEntries(
      ['/auth', '/incidents', '/services', '/analytics', '/notifications', '/audit', '/files', '/ai'].map((p) => [p, 'http://localhost'])
        .concat([['/socket.io', { target: 'ws://localhost', ws: true }] as never])
    )
  }
});
