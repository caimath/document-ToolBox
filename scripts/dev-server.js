import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const build = spawnSync(process.execPath, [join(root, 'scripts/build.js')], { stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);
const dist = join(root, 'dist');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, '');
    path = path.replace(/^document-ToolBox[/\\]/i, '');
    let file = join(dist, path || 'index.html');
    if (!(await stat(file)).isFile()) file = join(dist, 'index.html');
    res.writeHead(200, { 'Content-Type': mime[file.slice(file.lastIndexOf('.'))] || 'application/octet-stream' });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
});
const firstPort = Number(process.env.PORT) || 4173;
const listen = (port) => {
  server.once('error', (error) => {
    if (error.code === 'EADDRINUSE' && port < firstPort + 20) {
      listen(port + 1);
      return;
    }
    console.error(`Impossible de démarrer le serveur local : ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => console.log(`Site local : http://127.0.0.1:${port}/`));
};
listen(firstPort);
