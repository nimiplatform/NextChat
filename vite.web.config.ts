import { defineConfig, loadEnv, mergeConfig } from 'vite';
import { nimiWebViteConfig } from '@nimiplatform/app-tools/web';
import base from './vite.config';

export default defineConfig(({ command, mode }) => mergeConfig(mergeConfig(base, {
  cacheDir: 'node_modules/.vite-nextchat-web',
  optimizeDeps: { entries: ['app/nimi/main.web.tsx'] },
  plugins: [{ name: 'nextchat-web-entry', transformIndexHtml: { order: 'pre', handler: (html: string) => html.replace('/app/nimi/main.tsx','/app/nimi/main.web.tsx') } }],
  build: { outDir: 'dist-web' },
}), nimiWebViteConfig({ credentialMode: 'same-origin-cookie', root: import.meta.dirname, env: { ...loadEnv(mode,import.meta.dirname,''), ...process.env }, serve: command === 'serve', release: mode === 'web-release' })));
