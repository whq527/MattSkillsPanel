import fs from 'node:fs';
import {buildSingleFileHtml,EXTENSION_SOURCE_DIR as src} from '../../..//scripts/build-mcp-app.mjs';
process.chdir(import.meta.dirname);
const old='../prototype 05/05-C/matt-panel', out='matt-panel';
fs.mkdirSync('bridge',{recursive:true});
fs.mkdirSync(out+'/dist',{recursive:true});
for(const x of ['index.html','styles.css'])fs.copyFileSync(src+'/'+x,'bridge/'+x);
const read=f=>fs.readFileSync(f,'utf8').replaceAll('\r\n','\n');
const write=(f,s)=>fs.writeFileSync(f,s);
const rel='../../../../.github/extensions/matt-local-panel/';
let a=read(src+'/mcp-app-host-adapter.mjs').replaceAll("from './","from '"+rel)
.replace('if (isExplicit || normalizeRootKey(nextRoot) !== normalizeRootKey(lastKnownRoot))','if (isExplicit)')
.replace(/    const clipboard = hasExplicitClipboard[^]*?\n  }\n\n  async function openMarkdown/,`    try { await callTool('panel_write_clipboard',{text},{allowRecovery:false}); }
    catch { const box=document.createElement('dialog'), field=document.createElement('textarea'), button=document.createElement('button');
      field.value=text;field.readOnly=true;field.style='width:65vw;height:40vh';button.textContent='关闭';button.onclick=()=>box.remove();
      box.append('复制被拒绝或失败，请按 Ctrl+C',field,button);document.body.append(box);box.showModal();field.select();throw new Error('请手动复制'); }
  }

  async function openMarkdown`)
.replace("if (typeof app.request !== 'function')", "if (!app.getHostCapabilities()?.experimental?.['openai/files'] || typeof app.request !== 'function')")
.replace(/method: TOGGLE_AUX_PANE_METHOD,[^]*?tabType: 'fileView',\s*uri,/, "method:'openai/files/open', params:{ path:filePath,")
.replace('已在 Antigravity 右侧辅助栏打开 Markdown 文件预览。','已向 Codex 请求打开 Markdown。')
.replace(/throw new Error\(.无法在侧边栏打开 Markdown 文件[^\n]+/, "return {relativePath,filePath,uri,openedIn:'preview-fallback',fallback:'preview',requested:true,message:'打开失败，请预览或复制路径。'};");
if(!a.includes('path:filePath')||!a.includes('请手动复制')||!a.includes('if (isExplicit)'))throw Error('bridge mismatch');
write('bridge/mcp-app-host-adapter.mjs',a);
write('bridge/mcp-app-entry.mjs',read(src+'/mcp-app-entry.mjs').replace('./client.js',rel+'client.js').replace('await app.connect();',`await app.connect();
    const report=()=>{const c=app.getHostContext()||{};document.title='Matt Panel 06-A';
      const el=document.querySelector('header')||document.body;
      el.title=JSON.stringify({size:[innerWidth,innerHeight],mode:c.displayMode,theme:c.theme,vars:Object.keys(c.styles?.variables||{}).length,files:!!app.getHostCapabilities()?.experimental?.['openai/files']});};
    report();window.addEventListener('resize',report);app.addEventListener('hostcontextchanged',report);`));
const html=await buildSingleFileHtml({sourceDir:import.meta.dirname+'/bridge',outFile:out+'/app.html'});
console.log(html.bytes);
fs.cpSync(old+'/assets',out+'/assets',{recursive:true});
write(out+'/plugin.json',read(old+'/plugin.json').replaceAll('05-C','06-A').replace('0.5.1','0.6.0'));
const m=JSON.parse(read(old+'/mcp.json'));m.mcpServers.matt.args.length=1;
write(out+'/mcp.json',JSON.stringify(m,null,2));
write('marketplace.json',read('../prototype 05/marketplace.json').replaceAll('05','06'));
fs.mkdirSync(out+'/skills/issue-operations',{recursive:true});
write(out+'/skills/issue-operations/SKILL.md','---\nname: issue-operations\ndescription: Matt Panel 06-A 隔离验证工具操作\n---\n只用已确认的隔离目录 '+import.meta.dirname+'/A 或 B。四个 issue_* 工具显式传绝对 root，先 get 后 patch，expectedDigest 和替换正文的 bodyDigest 使用同一最新摘要。仅用户要求打开时用 open_panel，缺失时保留四工具，不启动浏览器。\n');

