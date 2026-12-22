import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import svgr from 'vite-plugin-svgr';
import { nimiAppVitePlugin } from '@nimiplatform/app-tools/vite';

const appPackageVersion = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
).version as string;

export const baseConfig = {
  base: './',
  plugins: [
    {
      name: 'nextchat-client-package-version',
      enforce: 'pre' as const,
      transform(code: string, id: string) {
        if (id.replace(/\\/g, '/').endsWith('/app/config/client.ts')) {
          return code.replace(
            /import\s+pkg\s+from\s+["']\.\.\/\.\.\/package\.json["'];?/u,
            `const pkg = { version: ${JSON.stringify(appPackageVersion)} };`,
          );
        }
        return null;
      },
    },
    svgr({ include: '**/icons/*.svg' }),
    react(),
    tailwind(),
  ],
  resolve: { alias: { '@': import.meta.dirname }, dedupe: ['react','react-dom'] },
  build: { outDir: 'dist' },
  server: { watch: { ignored: ['**/.nimi/**','**/dist*/**'] } },
};

export default defineConfig({
  ...baseConfig,
  define: {
    __NEXTCHAT_DESKTOP_HOST__: 'true',
  },
  optimizeDeps: { entries: ['app/nimi/main.tsx'] },
  plugins: [
    nimiAppVitePlugin({ root: import.meta.dirname }),
    ...baseConfig.plugins,
  ],
});
