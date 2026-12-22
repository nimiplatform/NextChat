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
    define: {
      __NEXTCHAT_DESKTOP_HOST__: 'false',
    },
    optimizeDeps: { entries: ['app/nimi/main.web.tsx'] },
    plugins: [
      nimiAppVitePlugin({
        root: import.meta.dirname,
        env: { ...loadEnv(mode, import.meta.dirname, ''), ...process.env },
        ...(release ? { release: true, credentialMode: 'same-origin-cookie' as const } : {}),
      }),
      {
        name: 'nextchat-web-no-desktop-mcp',
        enforce: 'pre' as const,
        resolveId(source: string) {
          if (
            source === 'electron' ||
            source === '@nimiplatform/kit/shell/renderer/bridge' ||
            source.startsWith('@nimiplatform/kit/shell/electron') ||
            source.startsWith('@modelcontextprotocol/sdk') ||
            /(?:^|\/)desktop-bridge(?:\.[cm]?[jt]s)?$/u.test(source)
          ) {
            throw new Error(
              `Desktop-only Electron/MCP module "${source}" must not be imported in the Web bundle.`,
            );
          }
          return null;
        },
      },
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
