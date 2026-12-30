import { createInterface } from 'node:readline';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import process from 'node:process';
import { createIssueTools } from './tools.mjs';
import { createTodoTools } from './todo-tools.mjs';
import { createPanelService } from './panel-service.mjs';
import {
  McpRpcError,
  clientSupportsCodexMcpApps,
  clientSupportsMcpApps,
  createPanelMcpTools,
  getPanelUiResourceDescriptor,
  readPanelUiResource,
} from './mcp-apps.mjs';

const DEFAULT_PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'matt-local-markdown', version: '1.0.0' };
const CODEX_ISSUE_INSTRUCTIONS = 'Use only Matt issue tools for local Markdown tickets in the namespace exposed by the host. For direct relations use issue_context with root and issue identity. Check scanComplete, errors and truncated. If unavailable, list all features and batch read relevant records. For read-only inventories use issue_list with compact pagination and issue_get_many. Fall back to issue_get per item if batching is unavailable, or legacy issue_list without compact if needed. Report scan and change verification gaps. Use issue_create, issue_create_many, issue_patch and issue_patch_many only for authorized writes. Submit create items in dependency order with unique requestId values. In blockedBy, reference earlier same-feature tickets by requestId object. Verify the returned numbers before using them across batches. Batch patches must be independent, with one item per target and unique requestId values. Verify the target before submitting any source synchronization separately. Include the user\'s confirmed, absolute workspace root on every call. Ask when the root is unclear. Do not infer it from the server cwd, MCP roots, or panel history. For field-only updates a complete, error-free compact list with unambiguous fields can supply expectedDigest. Relist to verify. Otherwise, including body changes, comments and conflicts, call issue_get and pass its latest digest as expectedDigest. Use view working for routine reads, summary for progress, human for notes or full for verification. Follow nextCursor, check reason and readView. Only change the appendix with explicitly authorized humanNotes (complete marked block, empty string deletes). For body or humanNotes pass the same digest as bodyDigest. For localized body changes, issue_patch accepts edits: [{oldText, newText}, ...]; each oldText must occur exactly once in the body and ranges must not overlap. Pass the same bodyDigest for edits. Check examples and fenced code, extending anchors as needed. Preserve surrounding text and line endings. Do not replay edits after changing only a digest: reread and reconcile against the current body first. On conflict, reread and compare before retrying. The tools maintain Updated. Read back every saved change and report rejected or partially saved writes. Keep the original requests, intent and pre-write evidence in the conversation. Missing receipts do not establish non-execution. Verify each target, preserve subsequent edits and retry only confirmed missing, still authorized work. For comments prove prior entries survived and exactly one matching entry was added. Pause on ambiguity.';
const CODEX_TODO_INSTRUCTIONS = [
  'Project todos capture ideas without committing to implementation. Read on demand for inquiries, duplicate checks or discussion. Never routinely scan for implementation, debugging or commits.',
  'When users ask to record an idea, express a future wish or select a suggestion for transfer, first page through todo_list summaries across all statuses at one version until the scan is complete. Restart on change. For possible duplicates the user chooses reuse, amendment or creation. Ask before recording inferred ideas. Use todo_create to append new ideas. Direct deletion requests to the panel only.',
  'Use todo_patch only for authorized changes with the latest whole-file digest. For title edits a summary digest suffices given an unambiguous ID and original title. Before replacing notes read complete notes from the same version via todo_get. Use todo_get to check current refs before any ref change. Require explicit permission to clear notes, unlink or link other existing objects.',
  'After authorized ticket creation from selected todos, independently verify the new tickets by reading them back, then append relative paths only to todos they cover. Preserve original text and refs.',
  'Verify every write by independent readback. On conflict reread and reconcile. For unknown outcomes compare against the pre-write baseline, retry only confirmed missing and still authorized changes, and pause if evidence is insufficient.',
].join(' ');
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

function rawToolResult(id, value) {
  return {
    jsonrpc: '2.0',
    id,
    result: {
      content: Array.isArray(value?.content) ? value.content : [{ type: 'text', text: '' }],
      ...(value && Object.hasOwn(value, 'structuredContent') ? { structuredContent: value.structuredContent } : {}),
      isError: Boolean(value?.isError),
    },
  };
}

function serializeToolDescriptor(tool) {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.parameters,
    ...(tool.annotations ? { annotations: tool.annotations } : {}),
    ...(tool._meta ? { _meta: tool._meta } : {}),
  };
}

const VALUE_FLAG_SPECS = new Map([
  ['--data-dir', { key: 'dataDirectory', label: '非空目录路径' }],
  ['--app-html', { key: 'appHtmlPath', label: '非空 HTML 文件路径' }],
  ['--root', { key: 'root', label: '非空工作区目录路径' }],
]);

export function parseMcpServerArgs(argv = []) {
  const options = {
    enableUi: false,
    pluginUi: false,
    dataDirectory: undefined,
    appHtmlPath: undefined,
    root: undefined,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--codex-plugin') {
      options.codexPlugin = true;
      continue;
    }
    if (arg === '--ui' || arg === '--plugin-ui') {
      options.enableUi = true;
      if (arg === '--plugin-ui') options.pluginUi = true;
      continue;
    }

    const eqIndex = arg.indexOf('=');
    const flag = eqIndex === -1 ? arg : arg.slice(0, eqIndex);
    const spec = VALUE_FLAG_SPECS.get(flag);
    if (!spec) {
      throw new Error(`未知参数：${arg}`);
    }

    const absentCodexData = flag === '--data-dir' && argv.includes('--codex-plugin')
      && (eqIndex === -1
        ? !argv[index + 1]?.trim() || argv[index + 1].startsWith('-')
        : !arg.slice(eqIndex + 1).trim());
    if (absentCodexData) {
      if (eqIndex === -1 && argv[index + 1] !== undefined && !argv[index + 1].startsWith('-')) index += 1;
      continue;
    }

    let value;
    if (eqIndex === -1) {
      const next = argv[index + 1];
      if (!next || !next.trim() || next.startsWith('-')) {
        throw new Error(`${flag} 后面必须紧跟一个${spec.label}。`);
      }
      value = next.trim();
      index += 1;
    } else {
      value = arg.slice(eqIndex + 1).trim();
      if (!value) {
        throw new Error(`${flag}= 后面必须紧跟一个${spec.label}。`);
      }
    }

    if (options[spec.key] !== undefined) {
      throw new Error(`只接受一个 ${flag} 参数。`);
    }
    options[spec.key] = value;
  }

  return options;
}

// Protocol dispatch is isolated from transport: callers supply the registered handlers.
export function handleMessage(message, tools, options = {}) {
  if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return rpcError(isRecord(message) && Object.hasOwn(message, 'id') ? message.id : null, -32600, 'Invalid Request');
  }

  const hasId = Object.hasOwn(message, 'id');
  const id = hasId ? message.id : null;
  const respond = (response) => hasId ? response : null;
  const params = isRecord(message.params) ? message.params : {};
  const resourcesEnabled = Boolean(options.resourcesEnabled);
  const resourceDiscoveryEnabled = Boolean(options.resourceDiscoveryEnabled ?? resourcesEnabled);

  if (message.method === 'notifications/initialized') return null;
  if (message.method === 'initialize') {
    const capabilities = resourceDiscoveryEnabled ? { tools: {}, resources: {} } : { tools: {} };
    return respond({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: typeof params.protocolVersion === 'string' && params.protocolVersion
          ? params.protocolVersion : DEFAULT_PROTOCOL_VERSION,
        capabilities,
        serverInfo: options.serverInfo ?? SERVER_INFO,
        ...(options.instructions ? { instructions: options.instructions } : {}),
      },
    });
  }
  if (message.method === 'ping') return respond({ jsonrpc: '2.0', id, result: {} });
  if (message.method === 'tools/list') {
    return respond({
      jsonrpc: '2.0',
      id,
      result: {
        tools: (Array.isArray(tools) ? tools : []).map(serializeToolDescriptor),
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
  if (resourceDiscoveryEnabled && message.method === 'resources/list') {
    const resources = typeof options.listResources === 'function' ? options.listResources() : [];
    return respond({
      jsonrpc: '2.0',
      id,
      result: { resources },
    });
  }
  if (resourcesEnabled && message.method === 'resources/read') {
    const uri = params.uri;
    if (typeof uri !== 'string' || !uri) {
      return respond(rpcError(id, -32602, 'resources/read requires a resource uri.'));
    }
    return { type: 'resource-read', hasId, id, uri };
  }
  return respond(rpcError(id, -32601, `Method not found: ${message.method}`));
}

export async function dispatchMessage(message, tools, options = {}) {
  const action = handleMessage(message, tools, options);
  if (!action) return null;
  if (action.type === 'tool-call') {
    try {
      const value = await action.tool.handler(action.args);
      if (!action.hasId) return null;
      return action.tool.rawResult ? rawToolResult(action.id, value) : toolResult(action.id, value);
    } catch {
      if (!action.hasId) return null;
      return action.tool.rawResult
        ? rawToolResult(action.id, {
          content: [{ type: 'text', text: '工具调用失败。' }],
          structuredContent: { error: '工具调用失败。', status: 500 },
          isError: true,
        })
        : toolResult(action.id, { status: 'rejected', message: '工具调用失败。', data: {} });
    }
  }
  if (action.type === 'resource-read') {
    if (typeof options.readResource !== 'function') {
      return action.hasId ? rpcError(action.id, -32601, 'Method not found: resources/read') : null;
    }
    try {
      const result = await options.readResource(action.uri);
      return action.hasId ? { jsonrpc: '2.0', id: action.id, result } : null;
    } catch (error) {
      if (!action.hasId) return null;
      const code = error instanceof McpRpcError ? error.code : -32603;
      const messageText = error instanceof Error ? error.message : String(error);
      return rpcError(action.id, code, messageText);
    }
  }
  return action;
}

function readCodexPluginVersion() {
  try {
    const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
    return manifest.name === 'matt-panel' && /^\d+\.\d+\.\d+$/.test(manifest.version)
      ? manifest.version : null;
  } catch {
    return null;
  }
}

export function createMcpSession({
  root = process.cwd(),
  enableUi = false,
  pluginUi = false,
  codexPlugin = false,
  dataDirectory,
  appHtmlPath,
  defaultHtmlPath,
  env = process.env,
  now,
  panelService: providedPanelService,
  panelServiceOptions = {},
} = {}) {
  const pluginVersion = codexPlugin ? readCodexPluginVersion() : null;
  const serverInfo = pluginVersion ? { ...SERVER_INFO, version: pluginVersion } : SERVER_INFO;
  const publicTools = [
    ...createIssueTools({ now, requireRoot: codexPlugin, pluginVersion }),
    ...createTodoTools({ now }),
  ];
  let uiEnabled = Boolean(enableUi);
  let ownedPanelServicePromise = null;
  let ownedPanelService = null;
  let disposed = false;

  const getPanelService = async () => {
    if (providedPanelService) return providedPanelService;
    if (!ownedPanelServicePromise) {
      ownedPanelServicePromise = createPanelService({
        ...(codexPlugin ? {} : { sessionWorkingDirectory: root }),
        pluginUi,
        ...(dataDirectory !== undefined ? { dataDirectory } : {}),
        ...(codexPlugin ? { codexInstallDirectory: path.dirname(path.dirname(fileURLToPath(import.meta.url))) } : {}),
        env,
        ...panelServiceOptions,
      }).then((service) => {
        if (disposed) {
          service.dispose();
        } else {
          ownedPanelService = service;
        }
        return service;
      }, (error) => {
        ownedPanelServicePromise = null;
        throw error;
      });
    }
    return ownedPanelServicePromise;
  };

  let panelTools = null;
  const activeTools = () => {
    if (!uiEnabled && !codexPlugin) return publicTools;
    if (!panelTools) {
      panelTools = createPanelMcpTools({ getPanelService, codexPlugin });
    }
    return uiEnabled ? [...publicTools, ...panelTools] : [...publicTools, panelTools[0]];
  };

  const readResource = (uri) => readPanelUiResource({
    uri,
    appHtmlPath,
    env,
    ...(defaultHtmlPath !== undefined ? { defaultHtmlPath } : {}),
  });

  const dispatch = async (message) => {
    if (isRecord(message) && message.jsonrpc === '2.0' && message.method === 'initialize') {
      if (!uiEnabled && (codexPlugin
        ? clientSupportsCodexMcpApps(message.params)
        : clientSupportsMcpApps(message.params))) {
        uiEnabled = true;
      }
    }
    return dispatchMessage(message, activeTools(), {
      instructions: codexPlugin ? `${CODEX_ISSUE_INSTRUCTIONS}\n\n${CODEX_TODO_INSTRUCTIONS}` : undefined,
      serverInfo,
      resourcesEnabled: uiEnabled,
      resourceDiscoveryEnabled: uiEnabled || codexPlugin,
      listResources: () => (uiEnabled || codexPlugin ? [getPanelUiResourceDescriptor()] : []),
      readResource,
    });
  };

  const dispose = () => {
    disposed = true;
    if (ownedPanelService) {
      ownedPanelService.dispose();
      ownedPanelService = null;
    }
  };

  return {
    get uiEnabled() {
      return uiEnabled;
    },
    dispatchMessage: dispatch,
    dispose,
  };
}

export async function startStdioServer({
  input = process.stdin,
  output = process.stdout,
  errorOutput = process.stderr,
  root = process.cwd(),
  enableUi = false,
  pluginUi = false,
  codexPlugin = false,
  dataDirectory,
  appHtmlPath,
  defaultHtmlPath,
  env = process.env,
  now,
  panelService,
  panelServiceOptions,
} = {}) {
  const session = createMcpSession({
    root,
    enableUi,
    pluginUi,
    codexPlugin,
    dataDirectory,
    appHtmlPath,
    defaultHtmlPath,
    env,
    now,
    panelService,
    panelServiceOptions,
  });
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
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
        const response = await session.dispatchMessage(message);
        if (response !== null) output.write(`${JSON.stringify(response)}\n`);
      } catch (error) {
        errorOutput.write(`MCP request failed: ${error instanceof Error ? error.message : String(error)}\n`);
        if (message && Object.hasOwn(message, 'id')) {
          output.write(`${JSON.stringify(rpcError(message.id, -32603, 'Internal error'))}\n`);
        }
      }
    }
  } finally {
    session.dispose();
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
  let cliOptions;
  try {
    cliOptions = parseMcpServerArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`MCP server argument error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
  startStdioServer(cliOptions).catch((error) => {
    process.stderr.write(`MCP server stopped: ${error instanceof Error ? error.message : String(error)}\n`);
  });
}
