import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      // CRITICAL: Tell Vite to stop looking at these folders
      ignored: [
        '**/Assets/**', 
        '**/RedPill_Storage/**', 
        '**/database/**', 
        '**/*.db'
      ],
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      // Ensures large files don't crash the build bundler
      external: [/Assets/], 
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
