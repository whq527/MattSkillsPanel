import { App } from '@modelcontextprotocol/ext-apps';
import { createMcpAppHostAdapter } from './mcp-app-host-adapter.mjs';
import { startPanel } from '../../../../.github/extensions/matt-local-panel/client.js';

async function bootMcpApp() {
  const app = new App({ name: 'matt-panel', version: '1.0.0' }, {});
  const adapter = createMcpAppHostAdapter({ app });

  try {
    await app.connect();
    const report=()=>{const c=app.getHostContext()||{};document.title='Matt Panel 06-A';
      const el=document.querySelector('header')||document.body;
      el.title=JSON.stringify({size:[innerWidth,innerHeight],mode:c.displayMode,theme:c.theme,vars:Object.keys(c.styles?.variables||{}).length,files:!!app.getHostCapabilities()?.experimental?.['openai/files']});};
    report();window.addEventListener('resize',report);app.addEventListener('hostcontextchanged',report);
  } catch (error) {
    const notice = document.getElementById('notice');
    if (notice) {
      notice.textContent = `无法连接到 MCP App 宿主：${error instanceof Error ? error.message : String(error)}`;
      notice.classList.add('error');
    }
    return;
  }

  startPanel(adapter);
}

void bootMcpApp();
