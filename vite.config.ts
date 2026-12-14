import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
// @ts-expect-error type error without @types/node package
import process from "node:process";

// @ts-expect-error node types are not part of the frontend dependency set
import fs from "node:fs";
// @ts-expect-error node types are not part of the frontend dependency set
import path from "node:path";
// @ts-expect-error node types are not part of the frontend dependency set
import { fileURLToPath } from "node:url";
import { netdiskDevProxy } from './vite.netdisk.ts';

function pdfjsResources(): Plugin {
  const root = fileURLToPath(new URL('./node_modules/pdfjs-dist/', import.meta.url));
  const directories = ['cmaps', 'iccs', 'standard_fonts', 'wasm'];
  return {
    name: 'pdfjs-offline-resources',
    generateBundle() {
      for (const directory of directories) {
        for (const file of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
          if (file.isFile()) this.emitFile({ type: 'asset', fileName: `pdfjs/${directory}/${file.name}`,
            source: fs.readFileSync(path.join(root, directory, file.name)) });
        }
      }
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = new URL(request.url || '/', 'http://localhost').pathname;
        const match = /^\/pdfjs\/(cmaps|iccs|standard_fonts|wasm)\/([^/]+)$/.exec(pathname);
        if (!match) return next();
        let filename: string;
        try { filename = decodeURIComponent(match[2]); } catch { response.statusCode = 400; response.end(); return; }
        if (filename.includes('/') || filename.includes('\\') || filename === '..') { response.statusCode = 400; response.end(); return; }
        const target = path.join(root, match[1], filename);
        if (!fs.existsSync(target) || !fs.statSync(target).isFile()) { response.statusCode = 404; response.end(); return; }
        const contentType = /\.m?js$/.test(filename) ? 'text/javascript'
          : filename.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
        response.setHeader('Content-Type', contentType);
        const stream = fs.createReadStream(target);
        stream.on('error', () => { response.statusCode = 500; response.end(); });
        stream.pipe(response);
      });
    },
  };
}

const host = process.env.TAURI_DEV_HOST;

// Keep this order aligned with src/plugins/catalog.ts.
const PLUGIN_IDS = ['docs', 'cleaner', 'netdisk', 'typing', 'paper', 'media'] as const;

function enabledPluginIds(target: string): string[] {
  if (!target || target === 'all') return [...PLUGIN_IDS];
  const known = new Set<string>(PLUGIN_IDS);
  const enabled = target.split(',').map((part) => part.trim()).filter((id) => known.has(id));
  return enabled.length > 0 ? enabled : ['docs'];
}

function suiteRegistry(enabled: string[]): Plugin {
  const virtualId = 'virtual:suites';
  const resolved = '\0virtual:suites';
  return {
    name: 'suite-registry',
    resolveId(id) {
      if (id === virtualId) return resolved;
    },
    load(id) {
      if (id !== resolved) return;
      const imports = enabled.map((pluginId, index) => {
        const file = path.resolve('src/plugins', pluginId, 'manifest.ts');
        return `import { plugin as plugin${index} } from ${JSON.stringify(file)};`;
      });
      return `${imports.join('\n')}\nexport const plugins = [${enabled.map((_, index) => `plugin${index}`).join(', ')}];\n`;
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const suiteModes = new Set<string>(PLUGIN_IDS);
  const requested = process.env.SUITES;
  const suiteTarget = suiteModes.has(mode) ? mode : (requested || 'all');
  const enabled = enabledPluginIds(suiteTarget);
  process.env.VITE_SUITE_TARGET = enabled.length === PLUGIN_IDS.length ? 'all' : enabled.join(',');

  return {
    define: {
      'import.meta.env.VITE_SUITE_TARGET': JSON.stringify(process.env.VITE_SUITE_TARGET),
    },
    plugins: [
      react(),
      tailwindcss(),
      suiteRegistry(enabled),
      ...(enabled.some((id) => id === 'docs' || id === 'paper') ? [pdfjsResources()] : []),
      ...(enabled.includes('netdisk') ? [netdiskDevProxy()] : []),
    ],

    // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
    //
    // 1. prevent Vite from obscuring rust errors
    clearScreen: false,
    // 2. bind to 0.0.0.0:3000 for web preview; Tauri dev can override via TAURI_DEV_HOST
    server: {
      port: 3000,
      strictPort: true,
      host: host || '0.0.0.0',
      allowedHosts: true,
      watch: {
        // 3. tell Vite to ignore watching `src-tauri`
        ignored: ["**/src-tauri/**"],
      },
    },
  };
});
