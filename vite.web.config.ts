import { defineConfig, loadEnv, mergeConfig } from 'vite';
import { nimiAppVitePlugin } from '@nimiplatform/app-tools/vite';
import { baseConfig } from './vite.config.ts';

export default defineConfig(({ command, mode }) => {
  const release = mode === 'web-release';
  if (release && command !== 'build') {
    throw new Error('Hosted Web release configuration requires a build.');
  }
  return mergeConfig(baseConfig, {
    cacheDir: 'node_modules/.vite-nextchat-web',
    optimizeDeps: { entries: ['app/nimi/main.web.tsx'] },
    plugins: [
      nimiAppVitePlugin({
        root: import.meta.dirname,
        env: { ...loadEnv(mode, import.meta.dirname, ''), ...process.env },
        ...(release ? { release: true, credentialMode: 'same-origin-cookie' as const } : {}),
      }),
      {
        name: 'nextchat-web-entry',
        transformIndexHtml: {
          order: 'pre' as const,
          handler: (html: string) => html.replace('/app/nimi/main.tsx', '/app/nimi/main.web.tsx'),
        },
      },
    ],
    build: { outDir: 'dist-web' },
  });
});
