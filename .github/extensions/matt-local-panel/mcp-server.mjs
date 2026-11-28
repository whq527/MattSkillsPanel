import { createInterface } from 'node:readline';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createIssueTools } from './tools.mjs';

const DEFAULT_PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'matt-local-markdown', version: '1.0.0' };
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function toolResult(id, value) {
  const isError = !value || value.status !== 'saved';
  return {
    jsonrpc: '2.0',
    id,
    result: {
      content: [{ type: 'text', text: JSON.stringify(value) }],
      isError,
    },
  };
}

// Protocol dispatch is isolated from transport: callers supply the registered handlers.
export function handleMessage(message, tools) {
  if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return rpcError(isRecord(message) && Object.hasOwn(message, 'id') ? message.id : null, -32600, 'Invalid Request');
  }

  const hasId = Object.hasOwn(message, 'id');
  const id = hasId ? message.id : null;
  const respond = (response) => hasId ? response : null;
  const params = isRecord(message.params) ? message.params : {};

  if (message.method === 'notifications/initialized') return null;
  if (message.method === 'initialize') {
    return respond({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: typeof params.protocolVersion === 'string' && params.protocolVersion
          ? params.protocolVersion : DEFAULT_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    });
  }
  if (message.method === 'ping') return respond({ jsonrpc: '2.0', id, result: {} });
  if (message.method === 'tools/list') {
    return respond({
      jsonrpc: '2.0',
      id,
      result: {
        tools: (Array.isArray(tools) ? tools : []).map((tool) => ({
          name: tool.name,
          title: tool.title,
          description: tool.description,
          inputSchema: tool.parameters,
        })),
      },
    });
  }
  if (message.method === 'tools/call') {
    const name = params.name;
    if (typeof name !== 'string' || !name) return respond(rpcError(id, -32602, 'tools/call requires a tool name.'));
    const tool = (Array.isArray(tools) ? tools : []).find((candidate) => candidate.name === name);
    if (!tool) return respond(rpcError(id, -32602, `Unknown tool: ${name}`));
    const args = isRecord(params.arguments) ? params.arguments : {};
    return { type: 'tool-call', hasId, id, tool, args };
  }
  return respond(rpcError(id, -32601, `Method not found: ${message.method}`));
}

export async function dispatchMessage(message, tools) {
  const action = handleMessage(message, tools);
  if (!action || action.type !== 'tool-call') return action;
  try {
    const value = await action.tool.handler(action.args);
    return action.hasId ? toolResult(action.id, value) : null;
  } catch {
    return action.hasId
      ? toolResult(action.id, { status: 'rejected', message: '工具调用失败。', data: {} })
      : null;
  }
}

export async function startStdioServer({ input = process.stdin, output = process.stdout, errorOutput = process.stderr, root = process.cwd() } = {}) {
  const tools = createIssueTools();
  const lines = createInterface({ input, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      output.write(`${JSON.stringify(rpcError(null, -32700, 'Parse error'))}\n`);
      continue;
    }
    try {
      const response = await dispatchMessage(message, tools);
      if (response !== null) output.write(`${JSON.stringify(response)}\n`);
    } catch (error) {
      errorOutput.write(`MCP request failed: ${error instanceof Error ? error.message : String(error)}\n`);
      if (message && Object.hasOwn(message, 'id')) {
        output.write(`${JSON.stringify(rpcError(message.id, -32603, 'Internal error'))}\n`);
      }
    }
  }
}

// import.meta.url is already realpath-resolved, so the entry must be resolved the same way.
// Resolving argv[1] alone breaks when the extension lives behind a junction (e.g. ~/.copilot).
function entryUrl(argv) {
  if (!argv) return null;
  try {
    return pathToFileURL(realpathSync(argv)).href;
  } catch {
    return pathToFileURL(path.resolve(argv)).href;
  }
}

const entryPath = entryUrl(process.argv[1]);
if (entryPath && import.meta.url === entryPath) {
  startStdioServer().catch((error) => {
    process.stderr.write(`MCP server stopped: ${error instanceof Error ? error.message : String(error)}\n`);
  });
}
