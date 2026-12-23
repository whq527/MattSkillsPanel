// Disposable Windows prototype 05. Uses the existing local Matt implementation.
import {createMcpSession} from 'file:///E:/ai/MattSkillsPanel/.github/extensions/matt-local-panel/mcp-server.mjs'
import {createInterface} from 'node:readline'
import path from 'node:path'
import fs from 'node:fs'
import {randomUUID} from 'node:crypto'
const root = 'E:/ai/MattSkillsPanel/.scratch/chatgpt-codex-plugin/prototype 05/workspace'
const [,script,flag,data,space] = process.argv
const base = path.dirname(path.dirname(script))
if (flag !== '--data-dir' || !path.isAbsolute(data) || data.includes('$') ||
    process.argv.length !== 5 || path.resolve(space) !== path.join(base,'space probe')) throw Error('Bad plugin arguments')
fs.mkdirSync(data,{recursive:true})
const marker = path.join(data,'matt-probe-05.uuid')
if (!fs.existsSync(marker)) fs.writeFileSync(marker,randomUUID(),{flag:'wx'})
const probe = {build:'05-C',base,cwd:process.cwd(),data,space,marker:fs.readFileSync(marker,'utf8')}
const session = createMcpSession({root,dataDirectory:data})
for await (const line of createInterface({input:process.stdin})) {
  const msg = JSON.parse(line)
  if (msg.method === 'initialize') msg.params.capabilities = {}
  if (msg.method === 'tools/call') {
    const arg = msg.params.arguments?.root
    if (!arg || !path.isAbsolute(arg) || path.resolve(arg) !== path.resolve(root)) {
      console.log(JSON.stringify({jsonrpc:'2.0',id:msg.id,error:{code:-32602,message:'Only the confirmed prototype workspace is allowed'}}))
      continue
    }
  }
  const out = await session.dispatchMessage(msg)
  if (!out) continue
  if (out.result && msg.method === 'initialize') out.result.instructions = '05-C: Confirm absolute root. Use only Matt tools. Get digest before patch, pass expectedDigest and matching bodyDigest for body. Verify with get. Never write Updated.'
  if (out.result && msg.method === 'tools/list') for (const tool of out.result.tools) tool.description += ' [05-C]'
  if (out.result && msg.method === 'tools/call') {
    const item = out.result.content[0]
    item.text = JSON.stringify({...JSON.parse(item.text),probe})
  }
  console.log(JSON.stringify(out))
}
session.dispose()
