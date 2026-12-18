import { defineConfig, type Plugin } from 'vitest/config';
import pkg from './package.json' with { type: 'json' };

/**
 * `vite build --mode artifact` produces a build whose files are only this project's own code:
 * three.js loads from jsDelivr through an import map (pinned to the installed version) and the
 * fonts from Google Fonts. The default build bundles everything for self-hosting.
 */
const THREE_VERSION = pkg.dependencies.three.replace(/^[^\d]*/, '');

function artifactMode(): Plugin {
  return {
    name: 'fleet-wars-artifact',
    enforce: 'pre',
    load(id) {
      if (id.endsWith('/src/fonts.ts')) return 'export {};';
      return null;
    },
    transformIndexHtml(html) {
      const importMap = {
        imports: {
          three: `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/build/three.module.js`,
          'three/examples/jsm/': `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/examples/jsm/`,
        },
      };
      const head = [
        `<script type="importmap">${JSON.stringify(importMap)}</script>`,
        '<link rel="preconnect" href="https://fonts.googleapis.com" />',
        '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />',
        '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;600&family=Rajdhani:wght@400;500;600;700&display=swap" />',
      ].join('\n    ');
      return html.replace('</head>', `  ${head}\n  </head>`);
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: mode === 'artifact' ? [artifactMode()] : [],
  build:
    mode === 'artifact'
      ? {
          target: 'es2022',
          outDir: 'dist-artifact',
          minify: false,
          rollupOptions: { external: [/^three($|\/)/] },
        }
      : { target: 'es2022', chunkSizeWarningLimit: 1200 },
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 120000 },
}));
