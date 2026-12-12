import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import svgr from 'vite-plugin-svgr';
import { nimiAppVitePlugin } from '@nimiplatform/app-tools/vite';

export const baseConfig = {
  base: './',
  plugins: [svgr({ include: '**/icons/*.svg' }), react(), tailwind()],
  resolve: { alias: { '@': import.meta.dirname }, dedupe: ['react','react-dom'] },
  build: { outDir: 'dist' },
  server: { watch: { ignored: ['**/.nimi/**','**/dist*/**'] } },
};

export default defineConfig({
  ...baseConfig,
  optimizeDeps: { entries: ['app/nimi/main.tsx'] },
  plugins: [
    nimiAppVitePlugin({ root: import.meta.dirname }),
    ...baseConfig.plugins,
  ],
});
