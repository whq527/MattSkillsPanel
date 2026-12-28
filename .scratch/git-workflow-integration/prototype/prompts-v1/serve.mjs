// PROTOTYPE #04 v3 · 只服务原型及复用的三项静态资源。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const dir = new URL('.', import.meta.url);
const base = new URL('../../../git-status-view/prototype/', dir);
const files = new Map(['index.html','frame.html','git-frame.js','prompts.js','prompts.css'].map(name => ['/'+name, new URL(name, dir)]));
for (const name of ['host-styles.snapshot.css','prototype.css','mock-data.js']) {
  files.set('/git-status-view/prototype/'+name, new URL(name, base));
}
const types = { '.html':'text/html', '.css':'text/css', '.js':'text/javascript' };
const port = Number(process.env.PORT || 4184);
createServer(async (req,res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  const file = files.get(path==='/' ? '/index.html' : path);
  if (!file) return res.writeHead(404).end();
  const body = await readFile(file);
  res.writeHead(200,{'Content-Type':types[extname(file.pathname)]+'; charset=utf-8','Cache-Control':'no-store'}).end(body);
}).listen(port,'127.0.0.1',()=>console.log('PROTOTYPE 04 · http://127.0.0.1:'+port+'/?variant=A&width=1100&scenario=mixed'));
