import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = join(root, 'dist');
const require = createRequire(import.meta.url);
const qpdfWasm = require.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm');
const pdfWorker = require.resolve('pdfjs-dist/build/pdf.worker.min.mjs');

await rm(output, { recursive: true, force: true });
await mkdir(join(output, 'assets'), { recursive: true });
await cp(qpdfWasm, join(output, 'assets/qpdf.wasm'));
await cp(pdfWorker, join(output, 'assets/pdf.worker.min.mjs'));
await build({
  absWorkingDir: root,
  entryPoints: { app: 'src/main.js', 'compress-worker': 'src/compress-worker.js' },
  bundle: true,
  splitting: true,
  format: 'esm',
  external: ['fs', 'path'],
  target: 'es2022',
  minify: true,
  outdir: join(output, 'assets'),
  entryNames: '[name]',
  chunkNames: 'chunk-[hash]',
  assetNames: 'asset-[hash]',
  plugins: [{
    name: 'pdf-worker-url',
    setup(api) {
      api.onResolve({ filter: /pdf\.worker\.min\.mjs\?url$/ }, () => ({ path: 'pdf-worker-url', namespace: 'pdf-worker-url' }));
      api.onLoad({ filter: /.*/, namespace: 'pdf-worker-url' }, () => ({ contents: "export default './pdf.worker.min.mjs';", loader: 'js' }));
    },
  }],
});
const html = (await readFile(join(root, 'index.html'), 'utf8'))
  .replace('</head>', '    <link rel="stylesheet" href="/document-ToolBox/assets/app.css" />\n  </head>')
  .replace('    <script type="module" src="/src/main.js"></script>', '    <script type="module" src="/document-ToolBox/assets/app.js"></script>');
await writeFile(join(output, 'index.html'), html);
await cp(join(root, 'mentions-legales.html'), join(output, 'mentions-legales.html'));
await cp(join(root, 'confidentialite.html'), join(output, 'confidentialite.html'));
await cp(join(root, 'favicon.svg'), join(output, 'favicon.svg'));
console.log('Static site built in dist/.');
