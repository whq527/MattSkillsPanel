// Disposable 06-B. Only use with the two scratch roots.
import {createMcpSession} from 'file:///E:/ai/MattSkillsPanel/.github/extensions/matt-local-panel/mcp-server.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
const base='E:/ai/MattSkillsPanel/.scratch/chatgpt-codex-plugin/prototype 06';
const data=path.join(base,process.argv.includes('--control')?'control':'desktop');
fs.mkdirSync(data,{recursive:true});
const log=info=>fs.appendFileSync(path.join(data,'events.jsonl'),JSON.stringify({at:new Date(),pid:process.pid,...info})+'\n');
const session=createMcpSession({root:'',dataDirectory:data,env:{...process.env,MATT_PANEL_DATA_DIR:data,MATT_PANEL_APP_HTML:''},appHtmlPath:fileURLToPath(new URL('../app.html',import.meta.url))});
const key=p=>path.resolve(p).toLowerCase();
const roots=['A','B'].map(x=>key(path.join(base,x)));
function allowed(p){
 if(typeof p!=='string'||!path.isAbsolute(p)||!roots.includes(key(p)))return false;
 return key(fs.realpathSync(p))===key(p);
}
const ui='io.modelcontextprotocol/ui';
async function run(m){
 const p=m.params??{},a=p.arguments??{},n=p.name;
 if(m.method==='initialize'){
   const ext=p.capabilities?.extensions?.[ui];
   log({build:'06-B',client:p.clientInfo?.name,protocol:p.protocolVersion,extensions:Object.keys(p.capabilities?.extensions??{}),ui:ext??null});
   const discoverMissingUi=ext===undefined && p.clientInfo?.name==='codex-mcp-client';
   p.capabilities={extensions:{[ui]:discoverMissingUi?{}:ext}};
 }
 if(m.method==='tools/call'){
   if((n.startsWith('issue_')||Object.hasOwn(a,'root'))&&!allowed(a.root))
     return {jsonrpc:'2.0',id:m.id,result:{isError:true,content:[{type:'text',text:'06-B 仅允许隔离目录 A、B'}]}};
   if(n==='panel_list_directories'&&(!a.path||!allowed(a.path)))a.path=base;
 }
 const reply=await session.dispatchMessage(m);
 const r=reply?.result;
 if(r?.tools)for(const t of r.tools){
   if(t.name==='open_panel'){
     t._meta={'ui':t._meta.ui,'openai/ui':{entrypoints:[{type:'thread'},{type:'global'}]}};
     t.inputSchema.properties.root.description='06-B isolated A or B';
     t.description='打开 Matt Panel 06-B。空参保留当前视图或使用历史。';
   }
   if(t.name.startsWith('issue_'))t.description='[06-B] '+t.description;
 }
 for(const item of r?.contents??r?.resources??[]){
   item._meta={'openai/ui':{availableDisplayModes:['inline','fullscreen'],preferredDisplayMode:'inline'}};
 }
 log({method:m.method,name:n,view:a.instanceId,root:a.root&&path.basename(a.root),ui:session.uiEnabled,mime:r?.contents?.[0]?.mimeType,error:!!(reply?.error||r?.isError),status:r?.structuredContent?.status});
 return reply;
}
try{
 for await(const line of createInterface({input:process.stdin})){
   if(!line.trim())continue;
   const m=JSON.parse(line);
   const reply=await run(m);
   if(reply)process.stdout.write(JSON.stringify(reply)+'\n');
 }
}finally{session.dispose();log({event:'eof'});}

