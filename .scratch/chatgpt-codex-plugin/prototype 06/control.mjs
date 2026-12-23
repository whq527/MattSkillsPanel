import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
process.chdir(import.meta.dirname);
const A=process.cwd()+'\\A',B=process.cwd()+'\\B';
const tool=(name,args)=>['tools/call',{name,arguments:args}];
const uri='ui://matt-panel/app.html';
function run(ui,actions){
 const items=[['initialize',{protocolVersion:'2025-06-18',clientInfo:{name:'control',version:'1'},capabilities:{extensions:{'io.modelcontextprotocol/ui':ui}}}],['tools/list',{}],...actions];
 const input=items.map(([method,params],id)=>JSON.stringify({jsonrpc:'2.0',id,method,params})).join('\n')+'\n';
 const r=spawnSync(process.execPath,['matt-panel/dist/mcp-server.mjs','--control'],{input,encoding:'utf8',maxBuffer:8e6,timeout:15000});
 if(r.status!==0)throw Error(r.stderr||String(r.error));
 return r.stdout.trim().split('\n').map(x=>JSON.parse(x).result);
}
for(const root of [A,B]){
 const a={root,feature:'demo06',kind:'map'};
 const [,list,get]=run(undefined,[tool('issue_get',a)]);
 assert.equal(list.tools.length,4);
 if(get.isError){
 const [,,created]=run(undefined,[tool('issue_create',{...a,title:'06-A 项目 '+root.at(-1),body:'## Destination\n\n隔离样本 '+root.at(-1)})]);
 console.log(created.content[0].text.slice(0,200));assert(!created.isError);
 }
 const [,,read]=run(undefined,[tool('issue_get',a)]);assert(!read.isError);
}
console.log('incompatible',run({mimeTypes:['text/plain']},[])[1].tools.map(t=>t.name));
const view=(instanceId,root)=>tool('panel_get_session',{instanceId,root});
const [init,list,res,...rs]=run({mimeTypes:['text/html;profile=mcp-app']},[['resources/read',{uri}],tool('open_panel',{}),view('thread-A',A),view('thread-B',B),view('global'),view('thread-A'),tool('open_panel',{root:A}),tool('open_panel',{root:A+'-missing'})]);
console.log(list.tools.length,list.tools.filter(t=>!t._meta?.ui?.visibility?.includes('app')).map(t=>t.name),list.tools.find(t=>t.name==='open_panel')?._meta);
assert.equal(res.contents[0]._meta['openai/ui'].preferredDisplayMode,'inline');
console.log(res.contents[0].mimeType,res.contents[0].text===fs.readFileSync('matt-panel/app.html','utf8'));
for(const r of rs)console.log(r.isError,JSON.stringify(r.structuredContent??r.content).slice(0,175));

