import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  // Older Android TV boxes ship old System WebViews: transpile for Chrome 88+ (aspect-ratio, ??=, optional chaining).
  build: { outDir: '../dist', emptyOutDir: true, target: ['chrome88', 'edge88', 'firefox78', 'safari14'], chunkSizeWarningLimit: 1500 },
});
