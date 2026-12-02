import { App } from '@modelcontextprotocol/ext-apps';
import { createMcpAppHostAdapter } from './mcp-app-host-adapter.mjs';
import { startPanel } from './client.js';

async function bootMcpApp() {
  const app = new App({ name: 'matt-panel', version: '1.0.0' }, {});
  const adapter = createMcpAppHostAdapter({ app });

  try {
    await app.connect();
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
