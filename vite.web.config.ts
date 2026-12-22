import { readdirSync, readFileSync } from 'node:fs';
import { posix, relative, resolve } from 'node:path';
import { defineConfig, loadEnv, mergeConfig, normalizePath, type Plugin } from 'vite';
import { nimiAppVitePlugin } from '@nimiplatform/app-tools/vite';
import { baseConfig } from './vite.config.ts';

function hostedPublicAssets(): Plugin {
  let publicDir: string;
  let releasePath: string;
  return {
    name: 'hosted-public-assets',
    config(config) {
      // App Tools sets the versioned assets directory in its pre-config hook.
      releasePath = posix.dirname(config.build!.assetsDir!);
      return {
        build: { copyPublicDir: false },
        define: { 'import.meta.env.NIMI_WEB_RELEASE_PATH': JSON.stringify('/' + releasePath) },
      };
    },
    configResolved(config) {
      publicDir = config.publicDir;
    },
    generateBundle() {
      for (const entry of readdirSync(publicDir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const file = resolve(entry.parentPath, entry.name);
        const name = normalizePath(relative(publicDir, file));
        const fileName = /\.(?:[cm]?js|css|wasm)$/iu.test(name) ? releasePath + '/' + name : name;
        this.emitFile({ type: 'asset', fileName, source: readFileSync(file) });
      }
    },
  };
}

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
      release && hostedPublicAssets(),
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
