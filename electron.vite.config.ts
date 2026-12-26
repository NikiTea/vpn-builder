import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

function productionCspPlugin(): Plugin {
  let isProductionBuild = false;
  return {
    name: 'vpn-builder-production-csp',
    configResolved(config) {
      isProductionBuild = config.command === 'build' || config.mode === 'production';
    },
    transformIndexHtml(html) {
      if (!isProductionBuild) return html;
      return html.replace(
        /(connect-src\s+[^;"]+?)(?=;|")/i,
        (directive) =>
          directive
            .replace(/\s+(?:ws:\/\/localhost:\*|ws:\/\/127\.0\.0\.1:\*|http:\/\/localhost:\*)/gi, '')
            .replace(/\s+/g, ' ')
            .trim()
      );
    },
  };
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
      },
    },
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared'),
      },
    },
    plugins: [react(), productionCspPlugin()],
  },
});
