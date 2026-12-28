// PROTOTYPE #02 · node .scratch/git-workflow-integration/prototype/links-v1/serve.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
const files = new Map(['index.html', 'frame.html', 'links.js', 'links.css']
  .map(name => ['/' + name, new URL(name, import.meta.url)]));
// v2：直接服务真实面板样式，而不是旧的快照，frame.html 里的相对路径与 file:// 打开时一致。
const panelCss = '../../../../.github/extensions/matt-local-panel/styles.css';
files.set(new URL(panelCss, 'http://127.0.0.1/frame.html').pathname, new URL(panelCss, import.meta.url));
const port = Number(process.env.PORT || 4182);
createServer(async (req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  const file = files.get(path === '/' ? '/index.html' : path);
  if (!file) return res.writeHead(404).end();
  const type = file.pathname.endsWith('.css') ? 'css' : file.pathname.endsWith('.js') ? 'javascript' : 'html';
  res.writeHead(200, {'Content-Type': 'text/' + type + '; charset=utf-8', 'Cache-Control':'no-store'});
  res.end(await readFile(file));
}).listen(port, '127.0.0.1', () => console.log('PROTOTYPE 02 · http://127.0.0.1:' + port + '/?variant=A&width=1100&from=git&scenario=multi'));
