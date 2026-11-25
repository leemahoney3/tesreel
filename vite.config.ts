import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Builds the React renderer. The main process is compiled separately by tsc (see tsconfig.node.json).
export default defineConfig({
    plugins: [react(), tailwindcss()],
    base: './', // relative asset paths, so the built app can load from disk (file://)
    build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
    server: { port: 5173, strictPort: true },
});
