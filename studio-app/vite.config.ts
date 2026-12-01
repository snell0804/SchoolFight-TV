import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    build: {
      outDir: 'dist',
      assetsDir: 'editor-assets',
      emptyOutDir: true,
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'publish-to-schoolfight-root-editor',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist');
          const repoRoot = path.resolve(__dirname, '..');

          // 1. Copy compiled editor-assets/ to repo root editor-assets/
          const distEditorAssets = path.join(distDir, 'editor-assets');
          const rootEditorAssets = path.join(repoRoot, 'editor-assets');
          if (fs.existsSync(distEditorAssets)) {
            fs.rmSync(rootEditorAssets, { recursive: true, force: true });
            fs.cpSync(distEditorAssets, rootEditorAssets, { recursive: true, force: true });
          }

          // 2. Transform dist/index.html -> ../editor.html with GameCatalog & ConditionParser preloaded
          const distIndex = path.join(distDir, 'index.html');
          if (fs.existsSync(distIndex)) {
            let html = fs.readFileSync(distIndex, 'utf-8');
            const preloadScripts =
              '    <script src="./src/condition_parser.js"></script>\n    <script src="./src/game_catalog.js"></script>\n';
            if (html.includes('<script type="module"')) {
              html = html.replace('<script type="module"', `${preloadScripts}    <script type="module"`);
            } else {
              html = html.replace('</body>', `${preloadScripts}  </body>`);
            }
            fs.writeFileSync(path.join(repoRoot, 'editor.html'), html, 'utf-8');
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
