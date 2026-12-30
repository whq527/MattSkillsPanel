// 仅服务可丢弃原型
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const assets = new Map([['index.html','html'],['prototype.css','css'],['samples.js','javascript'],['prototype.js','javascript']]);
createServer(async (req,res) => {
  const file = new URL(req.url,'http://localhost').pathname.slice(1) || 'index.html';
  if (!assets.has(file)) return res.writeHead(404).end();
  const data = await readFile(new URL(file,import.meta.url));
  res.writeHead(200,{'Content-Type':'text/'+assets.get(file)+'; charset=utf-8','Cache-Control':'no-store'}).end(data);
}).listen(4186,'127.0.0.1',()=>console.log('http://127.0.0.1:4186/?variant=C&width=1100&scenario=mixed'));
