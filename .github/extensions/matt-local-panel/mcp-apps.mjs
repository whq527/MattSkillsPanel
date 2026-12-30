import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RequestError } from './workspace.mjs';

const extensionDirectory = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_APP_HTML_PATH = path.join(extensionDirectory, 'app.html');
const PARENT_APP_HTML_PATH = path.resolve(extensionDirectory, '..', 'app.html');
export const BUILT_APP_HTML_PATH = path.resolve(
  extensionDirectory,
  '..',
  '..',
  '..',
  'dist',
  'antigravity-plugin',
  'app.html',
);

export const APP_RESOURCE_URI = 'ui://matt-panel/app.html';
export const APP_RESOURCE_MIME_TYPE = 'text/html;profile=mcp-app';
export const APP_HTML_ENV_VAR = 'MATT_PANEL_APP_HTML';
export const PANEL_ENTRY_TITLE = 'Matt Panel';
export const MAX_APP_HTML_BYTES = 10 * 1024 * 1024;

const DEFAULT_PLACEHOLDER_HTML = [
  '<!DOCTYPE html>',
  '<html lang="zh-CN">',
  '<head>',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  `<title>${PANEL_ENTRY_TITLE}</title>`,
  '<style>',
  'body { margin: 0; padding: 24px; font-family: var(--font-sans, system-ui, sans-serif); background: var(--color-background-primary, #fff); color: var(--color-text-primary, #1f1f1f); }',
  'main { max-width: 560px; margin: 0 auto; line-height: 1.6; }',
  'h1 { font-size: 18px; margin: 0 0 8px; }',
  'p { margin: 0; color: var(--color-text-secondary, #555); }',
  '</style>',
  '</head>',
  '<body>',
  '<main>',
  `<h1>${PANEL_ENTRY_TITLE}</h1>`,
  '<p>MCP App 单文件前端尚未构建；请运行构建脚本生成 app.html，或设置 MATT_PANEL_APP_HTML 环境变量指向本地 HTML 文件。</p>',
  '</main>',
  '</body>',
  '</html>',
  '',
].join('\n');

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export class McpRpcError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function cloneResourceMeta() {
  return {
    ui: {
      prefersBorder: false,
      permissions: {
        clipboardWrite: {},
      },
    },
  };
}

function supportsMcpAppMimeType(extensionConfig) {
  if (!isRecord(extensionConfig)) return false;
  if (extensionConfig.mimeTypes === undefined) return true;
  if (!Array.isArray(extensionConfig.mimeTypes)) return false;
  return extensionConfig.mimeTypes.some(
    (item) => typeof item === 'string' && item.trim().toLowerCase() === APP_RESOURCE_MIME_TYPE,
  );
}

export function clientSupportsMcpApps(initializeParams) {
  if (!isRecord(initializeParams) || !isRecord(initializeParams.capabilities)) return false;
  const { capabilities } = initializeParams;

  if (isRecord(capabilities.extensions)) {
    if (supportsMcpAppMimeType(capabilities.extensions['io.modelcontextprotocol/ui'])) {
      return true;
    }
    if (isRecord(capabilities.extensions['com.google.antigravity/ui'])) {
      return true;
    }
  }

  if (isRecord(capabilities.experimental)) {
    if (supportsMcpAppMimeType(capabilities.experimental['io.modelcontextprotocol/ui'])) {
      return true;
    }
  }

  return false;
}

export function clientSupportsCodexMcpApps(initializeParams) {
  const extensions = initializeParams?.capabilities?.extensions;
  const extension = isRecord(extensions) ? extensions['io.modelcontextprotocol/ui'] : undefined;
  return supportsMcpAppMimeType(extension);
}

export function getPanelUiResourceDescriptor() {
  return {
    uri: APP_RESOURCE_URI,
    name: PANEL_ENTRY_TITLE,
    description: 'Matt 本地任务面板（MCP App 单文件界面）',
    mimeType: APP_RESOURCE_MIME_TYPE,
    _meta: cloneResourceMeta(),
  };
}

async function readHtmlFileStrict(filePath, label) {
  let info;
  try {
    info = await fs.stat(filePath);
  } catch (error) {
    throw new McpRpcError(-32603, `无法读取${label}（${filePath}）：${error.message}`);
  }
  if (!info.isFile()) {
    throw new McpRpcError(-32603, `${label}不是普通文件：${filePath}`);
  }
  if (info.size > MAX_APP_HTML_BYTES) {
    throw new McpRpcError(-32603, `${label}超过 10 MiB 上限：${filePath}`);
  }

  let text;
  try {
    text = await fs.readFile(filePath, 'utf8');
  } catch (error) {
    throw new McpRpcError(-32603, `无法读取${label}（${filePath}）：${error.message}`);
  }
  if (!text.trim()) {
    throw new McpRpcError(-32603, `${label}内容为空：${filePath}`);
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_APP_HTML_BYTES) {
    throw new McpRpcError(-32603, `${label}超过 10 MiB 上限：${filePath}`);
  }
  return text;
}

export async function readPanelUiResource({
  uri,
  appHtmlPath,
  env = process.env,
  defaultHtmlPath,
} = {}) {
  if (typeof uri !== 'string' || !uri) {
    throw new McpRpcError(-32602, 'resources/read requires a resource uri.');
  }
  if (uri !== APP_RESOURCE_URI) {
    throw new McpRpcError(-32002, `Unknown resource: ${uri}`);
  }

  const rawEnv = isRecord(env) ? env[APP_HTML_ENV_VAR] : undefined;
  const fromEnv = typeof rawEnv === 'string' && rawEnv.trim() ? rawEnv.trim() : null;
  const fromOption = typeof appHtmlPath === 'string' && appHtmlPath.trim() ? appHtmlPath.trim() : null;
  const overridePath = fromEnv ?? fromOption;

  let text;
  if (overridePath) {
    const label = fromEnv ? `开发期覆盖 HTML（${APP_HTML_ENV_VAR}）` : '指定面板 HTML';
    text = await readHtmlFileStrict(path.resolve(overridePath), label);
  } else {
    const candidates = defaultHtmlPath !== undefined
      ? [defaultHtmlPath]
      : [DEFAULT_APP_HTML_PATH, PARENT_APP_HTML_PATH, BUILT_APP_HTML_PATH];
    text = null;
    for (const candidatePath of candidates) {
      try {
        await fs.access(candidatePath);
        text = await readHtmlFileStrict(candidatePath, '内置面板 HTML');
        break;
      } catch (error) {
        if (error instanceof McpRpcError) throw error;
        if (error?.code !== 'ENOENT') {
          throw new McpRpcError(-32603, `无法读取内置面板 HTML（${candidatePath}）：${error.message}`);
        }
      }
    }
    if (text === null) {
      text = DEFAULT_PLACEHOLDER_HTML;
    }
  }

  return {
    contents: [
      {
        uri: APP_RESOURCE_URI,
        mimeType: APP_RESOURCE_MIME_TYPE,
        text,
        _meta: cloneResourceMeta(),
      },
    ],
  };
}

function requireInstanceId(args) {
  const raw = args?.instanceId;
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new RequestError(400, '视图实例标识（instanceId）不能为空。');
  }
  return raw.trim();
}

function assertCodexAbsoluteRoot(root, codexPlugin) {
  if (codexPlugin && process.platform === 'win32' && typeof root === 'string' && !/^[a-z]:[\\/]/i.test(root.trim())) {
    throw new RequestError(400, 'Codex 工作区路径必须是带盘符根的绝对路径。');
  }
}

function appSuccess(data) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }],
    structuredContent: data,
    isError: false,
  };
}

function appFailure(error) {
  const message = error instanceof Error ? error.message : String(error);
  const status = error instanceof RequestError ? error.status : 500;
  const code = error && typeof error === 'object' && typeof error.code === 'string' ? error.code : undefined;
  const structuredContent = {
    error: message,
    status,
    ...(code ? { code } : {}),
  };
  return {
    content: [{ type: 'text', text: message }],
    structuredContent,
    isError: true,
  };
}

function withViewMeta(snapshot, instanceId) {
  return {
    ...snapshot,
    instanceId,
    needsWorkspaceSelection: !snapshot.root,
  };
}

function wrapAppTool(handler) {
  return async (args) => {
    try {
      const data = await handler(isRecord(args) ? args : {});
      return appSuccess(data);
    } catch (error) {
      return appFailure(error);
    }
  };
}

const APP_ONLY_META = Object.freeze({
  ui: Object.freeze({
    visibility: Object.freeze(['app']),
  }),
});

export function createPanelMcpTools({ getPanelService, codexPlugin = false }) {
  if (typeof getPanelService !== 'function') {
    throw new TypeError('getPanelService 必须是函数。');
  }

  return [
    {
      name: 'open_panel',
      title: PANEL_ENTRY_TITLE,
      description: '打开或更新 Matt Panel（Matt 本地任务面板）。可传入本地工作区绝对目录 root；省略时按「有效工作目录 → 最近可访问工作区 → 空引导态」自动定位。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root: {
            type: 'string',
            description: '可选：要打开的本地工作区绝对目录路径；省略时按工作区三级回退链自动定位。',
          },
        },
      },
      _meta: {
        ui: {
          resourceUri: APP_RESOURCE_URI,
          ...(codexPlugin ? { visibility: ['app'] } : {}),
        },
        ...(codexPlugin ? {
          'openai/ui': {
            resourceUri: APP_RESOURCE_URI,
            entrypoints: [
              { type: 'thread', title: PANEL_ENTRY_TITLE },
              { type: 'global', title: PANEL_ENTRY_TITLE },
            ],
          },
        } : {}),
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: PANEL_ENTRY_TITLE },
            { type: 'global', title: PANEL_ENTRY_TITLE },
          ],
        },
      },
      rawResult: true,
      handler: async (rawArgs) => {
        const args = isRecord(rawArgs) ? rawArgs : {};
        const hasExplicitRoot = Object.hasOwn(args, 'root') && args.root !== undefined;
        try {
          assertCodexAbsoluteRoot(args.root, codexPlugin);
          const service = await getPanelService();
          const resolved = await service.resolveStartupWorkspace({
            root: args.root,
            hasExplicitRoot,
            recordExplicit: hasExplicitRoot,
          });
          if (!resolved.root || !resolved.scanned) {
            return {
              content: [{
                type: 'text',
                text: `已打开 ${PANEL_ENTRY_TITLE}，当前未检测到可用默认工作区；请在面板中选择本地项目目录。`,
              }],
              structuredContent: {
                status: 'empty',
                root: null,
                workspaceSource: 'empty',
                ...(codexPlugin ? { hostMode: 'codex-plugin' } : {}),
                workspaceMessage: resolved.workspaceMessage,
                scratchPresent: false,
                counts: { parents: 0, tickets: 0, unowned: 0, errors: 0 },
                needsWorkspaceSelection: true,
              },
              isError: false,
            };
          }

          const { result } = resolved.scanned;
          const counts = {
            parents: result.parents.length,
            tickets: result.tickets.length,
            unowned: result.unowned.length,
            errors: result.errors.length,
          };
          const summary = result.scratchPresent
            ? `已打开 ${PANEL_ENTRY_TITLE}（工作区：${resolved.root}，共 ${counts.parents} 个父对象、${counts.tickets} 张票据）。`
            : `已打开 ${PANEL_ENTRY_TITLE}（工作区：${resolved.root}，当前目录下尚未存在 .scratch 目录）。`;

          return {
            content: [{ type: 'text', text: summary }],
            structuredContent: {
              status: 'ready',
              root: resolved.root,
              workspaceSource: resolved.workspaceSource,
              ...(codexPlugin ? { hostMode: 'codex-plugin' } : {}),
              workspaceMessage: null,
              scratchPresent: result.scratchPresent,
              counts,
              needsWorkspaceSelection: false,
              ...(Array.isArray(resolved.recentWorkspaces) ? { recentWorkspaces: resolved.recentWorkspaces } : {}),
              ...(Array.isArray(resolved.projectOrder) ? { projectOrder: resolved.projectOrder } : {}),
              ...(resolved.projectOrderError ? { projectOrderError: resolved.projectOrderError } : {}),
            },
            isError: false,
          };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            content: [{ type: 'text', text: `无法打开指定工作区：${message}` }],
            structuredContent: {
              status: 'error',
              error: message,
              root: null,
              workspaceSource: hasExplicitRoot ? 'invalid-explicit-root' : 'error',
              ...(codexPlugin ? { hostMode: 'codex-plugin' } : {}),
              workspaceMessage: message,
              scratchPresent: false,
              counts: { parents: 0, tickets: 0, unowned: 0, errors: 0 },
              needsWorkspaceSelection: true,
            },
            isError: true,
          };
        }
      },
    },
    {
      name: 'panel_get_session',
      title: '初始化或获取面板视图快照',
      description: '仅应用内部调用：按视图实例标识初始化（含工作区三级回退）或获取当前面板快照。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识，用于隔离侧边栏与全页入口状态。' },
          root: { type: 'string', description: '可选：显式指定初始或目标工作区绝对目录。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const hasExplicitRoot = Object.hasOwn(args, 'root') && args.root !== undefined;
        assertCodexAbsoluteRoot(args.root, codexPlugin);
        const service = await getPanelService();
        const snapshot = await service.openViewSession({
          instanceId,
          root: args.root,
          hasExplicitRoot,
        });
        return codexPlugin ? { ...snapshot, hostMode: 'codex-plugin' } : snapshot;
      }),
    },
    {
      name: 'panel_select_root',
      title: '切换面板工作区目录',
      description: '仅应用内部调用：为指定视图实例校验并切换当前工作区目录。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'root'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          root: { type: 'string', description: '要切换的本地工作区绝对目录路径。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        assertCodexAbsoluteRoot(args.root, codexPlugin);
        const service = await getPanelService();
        const snapshot = await service.selectRoot(args.root, instanceId);
        return withViewMeta(snapshot, instanceId);
      }),
    },
    {
      name: 'panel_refresh',
      title: '手动刷新面板视图快照',
      description: '仅应用内部调用：为指定视图实例重新扫描当前工作区。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        const snapshot = await service.refresh(instanceId);
        return withViewMeta(snapshot, instanceId);
      }),
    },
    {
      name: 'panel_list_directories',
      title: '浏览本地工作区目录',
      description: '仅应用内部调用：列出本地指定目录或当前视图默认目录的子目录，供工作区选择器使用。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          instanceId: { type: 'string', description: '可选：视图实例标识，用于确定默认起始浏览目录。' },
          path: { type: 'string', description: '可选：要浏览的本地绝对目录路径。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const service = await getPanelService();
        const instanceId = Object.hasOwn(args, 'instanceId') && args.instanceId !== undefined
          ? requireInstanceId(args)
          : undefined;
        return service.listDirectories(args.path, instanceId);
      }),
    },
    {
      name: 'panel_read_object',
      title: '读取单个本地 Markdown 对象全文',
      description: '仅应用内部调用：按视图实例与对象标识安全读取单个本地 Markdown 文件正文。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'id'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          id: { type: 'string', description: '扫描快照中的 Markdown 对象标识。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.readObject(args.id, instanceId);
      }),
    },
    {
      name: 'panel_search',
      title: '正文搜索',
      description: '仅应用内部调用：在指定视图实例的正文缓存中检索词条命中计数与不可读计数，不下发正文文本。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'text'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          text: { type: 'string', description: '检索关键词文本（支持空格分词）。' },
          ids: {
            type: 'array',
            items: { type: 'string' },
            description: '可选：限定逐卡片命中计数的对象标识集合；全库命中与不可读计数仍按完整快照统计。',
          },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.search(args.text, args.ids, instanceId);
      }),
    },
    {
      name: 'panel_list_docs',
      title: '发现项目文档',
      description: '仅应用内部调用：按 Matt 工程约定只读发现指定视图实例当前工作区的项目文档分组。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.listDocs(instanceId);
      }),
    },
    {
      name: 'panel_read_doc',
      title: '读取单个项目文档',
      description: '仅应用内部调用：只读读取已发现的单个项目文档正文，保持工作区根边界校验。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'path'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          path: { type: 'string', description: '项目文档相对工作区根的路径（来自发现结果）。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.readDoc(args.path, instanceId);
      }),
    },
    {
      name: 'panel_list_todos',
      title: '读取待办清单',
      description: '仅应用内部调用：读取当前视图实例工作区的待办清单、结构诊断与只读引用可用性。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.listTodos(instanceId);
      }),
    },
    {
      name: 'panel_create_todo',
      title: '新增待办',
      description: '仅应用内部调用：以面板手动来源追加一条待办；首次新增使用 absent，不接收引用。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'title', 'expectedDigest'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          title: { type: 'string', minLength: 1, description: '非空单行标题。' },
          notes: { type: 'string', description: '多行 Markdown 备注；快记省略时为空。' },
          expectedDigest: {
            type: 'string',
            pattern: '^(?:absent|[a-f0-9]{64})$',
            description: '整份清单的原始字节 SHA-256；文件不存在时为 absent。',
          },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.createTodo({
          title: args.title,
          ...(args.notes !== undefined ? { notes: args.notes } : {}),
          expectedDigest: args.expectedDigest,
        }, instanceId);
      }),
    },
    {
      name: 'panel_patch_todo',
      title: '编辑待办',
      description: '仅应用内部调用：更新面板待办的标题和/或备注，保持条目身份与引用；必须携带最新清单指纹。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'id', 'expectedDigest'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          id: { type: 'string', pattern: '^[a-f0-9]{12}$', description: '待办条目 ID。' },
          expectedDigest: {
            type: 'string',
            pattern: '^[a-f0-9]{64}$',
            description: '整份清单的原始字节 SHA-256。',
          },
          title: { type: 'string', minLength: 1, description: '非空单行标题。' },
          notes: { type: 'string', description: '多行 Markdown，空字符串清空备注。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.patchTodo({
          id: args.id,
          expectedDigest: args.expectedDigest,
          ...(args.title !== undefined ? { title: args.title } : {}),
          ...(args.notes !== undefined ? { notes: args.notes } : {}),
        }, instanceId);
      }),
    },
    {
      name: 'panel_delete_todo',
      title: '删除待办',
      description: '仅应用内部调用：在面板用户二次确认后物理删除整条待办，保留关联对象与清单文件。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'id', 'expectedDigest'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          id: { type: 'string', pattern: '^[a-f0-9]{12}$', description: '待办条目 ID。' },
          expectedDigest: {
            type: 'string',
            pattern: '^[a-f0-9]{64}$',
            description: '整份清单的原始字节 SHA-256。',
          },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.deleteTodo({ id: args.id, expectedDigest: args.expectedDigest }, instanceId);
      }),
    },
    {
      name: 'panel_get_handoff',
      title: '获取最新交接文档',
      description: '仅应用内部调用：查询指定视图实例当前工作区下最新的交接文档路径。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.getHandoff(instanceId);
      }),
    },
    {
      name: 'panel_open_workspace',
      title: '打开当前工作区目录',
      description: '仅应用内部调用：调起系统文件管理器打开指定视图实例当前确认的工作区目录。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.openWorkspace(instanceId);
      }),
    },
    {
      name: 'panel_list_recent_workspaces',
      title: '读取最近工作区列表',
      description: '仅应用内部调用：从插件数据目录读取最近工作区历史记录。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async () => {
        const service = await getPanelService();
        return service.listRecentWorkspaces();
      }),
    },
    {
      name: 'panel_remove_recent_workspace',
      title: '移除最近工作区记录',
      description: '仅应用内部调用：从插件数据目录移除指定的最近工作区历史记录并返回最新列表。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['root', 'instanceId'],
        properties: {
          root: { type: 'string', description: '要移除的工作区目录路径。' },
          instanceId: { type: 'string', description: '发起移除的视图实例标识；用于判断被删项是否该视图的当前项目。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.removeRecentWorkspace(args.root, instanceId);
      }),
    },
    {
      name: 'panel_save_project_order',
      title: '保存项目标签顺序',
      description: '仅应用内部调用：提交完整项目根目录顺序，按发起视图的候选集清洗、去重并规范化后整表覆盖写入插件数据目录的 project-order.json。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'projectOrder'],
        properties: {
          instanceId: { type: 'string', description: '发起重排的视图实例标识；用于确定当前项目与候选集。' },
          projectOrder: {
            type: 'array',
            items: { type: 'string' },
            description: '完整项目标签顺序：根目录路径字符串数组，按从左到右排列。',
          },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.saveProjectOrder(args.projectOrder, instanceId);
      }),
    },
    {
      name: 'panel_reset_project_order',
      title: '恢复默认项目标签顺序',
      description: '仅应用内部调用：按请求时磁盘上的最新最近工作区历史重算默认项目顺序（当前项目不在历史里时补最前），并整表覆盖写入 project-order.json；不改变当前项目、扫描快照或最近历史。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId'],
        properties: {
          instanceId: { type: 'string', description: '发起恢复的视图实例标识；用于确定该视图的当前项目。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.resetProjectOrder(instanceId);
      }),
    },
    {
      name: 'panel_get_prompt_template_config',
      title: '读取提示词模板生效配置',
      description: '仅应用内部调用：重新加载并返回当前生效的提示词模板配置与版本重置提示。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async () => {
        const service = await getPanelService();
        return service.getPromptTemplateConfig();
      }),
    },
    {
      name: 'panel_get_prompt_templates',
      title: '读取提示词模板目录与配置',
      description: '仅应用内部调用：读取全部内置默认与用户覆盖提示词模板、配置路径及版本重置提示。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async () => {
        const service = await getPanelService();
        return service.getPromptTemplates();
      }),
    },
    {
      name: 'panel_preview_prompt_template',
      title: '预览提示词模板渲染结果',
      description: '仅应用内部调用：使用示例上下文校验并渲染单条提示词模板草稿，不落盘也不复制。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'text'],
        properties: {
          id: { type: 'string', description: '提示词模板或共享片段标识。' },
          text: { type: 'string', description: '待预览的模板正文草稿。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const service = await getPanelService();
        return service.previewPromptTemplate(args.id, args.text);
      }),
    },
    {
      name: 'panel_save_prompt_template',
      title: '保存提示词模板自定义覆盖',
      description: '仅应用内部调用：校验并将单条提示词模板覆盖保存至插件数据目录（不写入任务工作区或只读安装目录）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'text'],
        properties: {
          id: { type: 'string', description: '提示词模板或共享片段标识。' },
          text: { type: 'string', description: '已校验通过的新模板正文。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const service = await getPanelService();
        return service.savePromptTemplate(args.id, args.text);
      }),
    },
    {
      name: 'panel_list_skills',
      title: '读取内置技能目录索引',
      description: '仅应用内部调用：读取随插件提供的只读 Matt 技能目录索引，并在请求时列举本机技能目录的目录名以回答「本机是否安装」（不读取其正文，不修改用户目录）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async () => {
        const service = await getPanelService();
        return service.listSkills();
      }),
    },
    ...(codexPlugin ? [{
      name: 'panel_get_skill_reference',
      title: '解析已安装技能引用',
      description: '仅应用内部调用：按固定用户技能目录定位 Codex 可加载的单技能引用。',
      parameters: {
        type: 'object', additionalProperties: false, required: ['name'],
        properties: { name: { type: 'string', description: '小写短横线形式的技能名称。' } },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const service = await getPanelService();
        return { reference: await service.getSkillReference(args.name) };
      }),
    }] : []),
    {
      name: 'panel_get_skill_detail',
      title: '读取单条技能双语详情',
      description: '仅应用内部调用：按技能名与语言（zh/en）读取内置只读技能完整说明正文与章节锚点。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'lang'],
        properties: {
          name: { type: 'string', description: '小写短横线形式的技能名称。' },
          lang: { type: 'string', enum: ['zh', 'en'], description: '语言代码：zh（中文）或 en（英文原文）。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const service = await getPanelService();
        return service.getSkillDetail(args.name, args.lang);
      }),
    },
    {
      name: 'panel_write_clipboard',
      title: '写入本地系统剪贴板',
      description: '仅应用内部调用：在浏览器剪贴板写入受限时，通过本地系统剪贴板命令以 UTF-8 安全写入文本。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['text'],
        properties: {
          text: { type: 'string', description: '要写入系统剪贴板的纯文本内容。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const service = await getPanelService();
        return service.writeClipboard(args.text);
      }),
    },
    {
      name: 'panel_resolve_file',
      title: '解析安全本地文件 URI',
      description: '仅应用内部调用：校验扫描快照中的本地 Markdown 文件位于已确认工作区的 .scratch 内，并返回可供侧边栏预览的 file:// URI。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'id'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          id: { type: 'string', description: '扫描快照中的 Markdown 对象标识。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        const { relativePath, filePath } = await service.resolveSafeFilePath(args.id, instanceId);
        return {
          relativePath,
          filePath,
          uri: pathToFileURL(filePath).href,
        };
      }),
    },
    {
      name: 'panel_resolve_doc',
      title: '解析项目文档本地文件 URI',
      description: '仅应用内部调用：校验已发现的项目文档位于已确认工作区根内，并返回可供侧边栏预览的 file:// URI。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'path'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          path: { type: 'string', description: '项目文档相对工作区根的路径（来自发现结果）。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        const { relativePath, filePath } = await service.resolveDocFilePath(args.path, instanceId);
        return {
          relativePath,
          filePath,
          uri: pathToFileURL(filePath).href,
        };
      }),
    },
    {
      name: 'panel_resolve_git_file',
      title: '解析 Git 未提交原文件本地 URI',
      description: '仅应用内部调用：校验目标为白名单工作树（含关联工作树与子目录限定）中当前未提交、未删除且逐段无符号链接越界的真实常规文件，并返回可供宿主打开原文件的 file:// URI；不解析任意源码路径。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'path'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          worktreeId: { type: 'string', description: '可选：不透明观测工作树标识（wt_<16hex>）。' },
          path: { type: 'string', description: '未提交变更清单中相对当前工作区根的文件路径（以 / 分隔）。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        const { worktreeId, relativePath, filePath } = await service.resolveGitFilePath({
          worktreeId: args.worktreeId,
          path: args.path,
        }, instanceId);
        return {
          worktreeId,
          relativePath,
          filePath,
          uri: pathToFileURL(filePath).href,
        };
      }),
    },
    {
      name: 'panel_get_ui_preferences',
      title: '读取界面偏好设置',
      description: '仅应用内部调用：从插件数据目录读取已持久化的主题与字号界面偏好。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async () => {
        const service = await getPanelService();
        return service.getUiPreferences();
      }),
    },
    {
      name: 'panel_save_ui_preferences',
      title: '保存界面偏好设置',
      description: '仅应用内部调用：校验并将主题或字号界面偏好即时持久化至插件数据目录。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          theme: {
            type: 'string',
            enum: ['system', 'light', 'dark'],
            description: '可选：外观风格偏好（system 跟随宿主、light 亮色、dark 暗色）。',
          },
          baseFontSize: { type: 'integer', minimum: 12, maximum: 20, description: '可选：整体文字字号（px）。' },
          cardTitleFontSize: { type: 'integer', minimum: 11, maximum: 20, description: '可选：卡片标题字号（px）。' },
          cardLabelFontSize: { type: 'integer', minimum: 9, maximum: 16, description: '可选：卡片标签字号（px）。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const service = await getPanelService();
        return service.saveUiPreferences(args);
      }),
    },
    {
      name: 'panel_project_badges',
      title: '读取项目标签数量',
      description: '仅应用内部调用：读取当前或最近项目的未处理父子票数量与未提交文件数。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'root'],
        properties: {
          instanceId: { type: 'string' },
          root: { type: 'string' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.getProjectBadges(args.root, instanceId);
      }),
    },
    {
      name: 'panel_git_status',
      title: '读取 Git 只读状态与未提交变更清单',
      description: '仅应用内部调用：只读采集当前工作区（或白名单内关联工作树）的仓库状态、分支、进行中操作与未提交变更清单。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          worktreeId: { type: 'string', description: '可选：不透明观测工作树标识（wt_<16hex>）。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.getGitStatus({ worktreeId: args.worktreeId }, instanceId);
      }),
    },
    {
      name: 'panel_git_diff',
      title: '读取未提交变更单文件只读 Diff 预览',
      description: '仅应用内部调用：只读采集当前工作区（或白名单内关联工作树）中单个未提交文件的 Unified Diff 或受限只读预览；不暴露任意源码打开能力。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'scope', 'path'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          worktreeId: { type: 'string', description: '可选：不透明观测工作树标识（wt_<16hex>）。' },
          scope: {
            type: 'string',
            enum: ['staged', 'unstaged', 'untracked', 'conflict'],
            description: '未提交变更所属范围。',
          },
          path: { type: 'string', description: '相对当前工作区根的文件路径（以 / 分隔）。' },
          oldPath: { type: 'string', description: '可选：重命名或复制时的原相对路径。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.getGitDiff({
          worktreeId: args.worktreeId,
          scope: args.scope,
          path: args.path,
          oldPath: args.oldPath,
        }, instanceId);
      }),
    },
    {
      name: 'panel_git_commits',
      title: '分页查询当前 HEAD 的 Git 提交历史',
      description: '仅应用内部调用：只读分页查询当前工作区（或白名单内关联工作树）当前 HEAD 的提交历史，支持服务端流式关键词 OR 过滤。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          worktreeId: { type: 'string', description: '可选：不透明观测工作树标识（wt_<16hex>）。' },
          limit: { type: 'integer', minimum: 1, maximum: 100, description: '可选：每页条数，默认 50，上限 100。' },
          skip: { type: 'integer', minimum: 0, description: '可选：跳过条数，默认 0。' },
          query: { type: 'string', description: '可选：关键词（对提交说明 / 作者名与邮箱 / hash 前缀执行大小写不敏感 OR 匹配）。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.listGitCommits({
          worktreeId: args.worktreeId,
          limit: args.limit,
          skip: args.skip,
          query: args.query,
        }, instanceId);
      }),
    },
    {
      name: 'panel_git_commit',
      title: '读取单条 Git 提交元信息与变更文件清单',
      description: '仅应用内部调用：只读获取单条提交的完整元信息与扁平变更文件清单（含单文件 +/- 行数统计，不含 diff 正文）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'hash'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          worktreeId: { type: 'string', description: '可选：不透明观测工作树标识（wt_<16hex>）。' },
          hash: { type: 'string', description: '7–40 位提交十六进制哈希。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.getGitCommitDetail({
          worktreeId: args.worktreeId,
          hash: args.hash,
        }, instanceId);
      }),
    },
    {
      name: 'panel_git_commit_diff',
      title: '读取历史提交单文件只读 Unified Diff',
      description: '仅应用内部调用：只读获取单条提交中单个变更文件的 Unified Diff（相对第一父提交，受体积与行数截断保护）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'hash', 'path'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          worktreeId: { type: 'string', description: '可选：不透明观测工作树标识（wt_<16hex>）。' },
          hash: { type: 'string', description: '7–40 位提交十六进制哈希。' },
          path: { type: 'string', description: '相对当前工作区根的文件路径（以 / 分隔）。' },
          oldPath: { type: 'string', description: '可选：重命名或复制时的原相对路径。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.getGitCommitFileDiff({
          worktreeId: args.worktreeId,
          hash: args.hash,
          path: args.path,
          oldPath: args.oldPath,
        }, instanceId);
      }),
    },
    {
      name: 'panel_git_commit_links',
      title: '只读查询提交关联的票据',
      description: '仅应用内部调用：只读解析提交说明中的票据引用，并反查当前项目全部票据缓存正文/评论中指向该提交的 SHA 引用。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'hash'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          worktreeId: { type: 'string', description: '可选：不透明观测工作树标识（wt_<16hex>）。' },
          hash: { type: 'string', description: '7–40 位提交十六进制哈希。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.getCommitLinks({
          worktreeId: args.worktreeId,
          hash: args.hash,
        }, instanceId);
      }),
    },
    {
      name: 'panel_git_ticket_links',
      title: '只读查询票据关联的提交',
      description: '仅应用内部调用：只读解析票据正文/评论中的提交 SHA，并反查观测工作树 HEAD 可达、项目目录范围内的历史提交。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['instanceId', 'id'],
        properties: {
          instanceId: { type: 'string', description: '视图实例标识。' },
          worktreeId: { type: 'string', description: '可选：不透明观测工作树标识（wt_<16hex>）。' },
          id: { type: 'string', description: '当前项目票据快照中的对象身份（ticket:<relativePath>）。' },
        },
      },
      _meta: APP_ONLY_META,
      rawResult: true,
      handler: wrapAppTool(async (args) => {
        const instanceId = requireInstanceId(args);
        const service = await getPanelService();
        return service.getTicketLinks({
          worktreeId: args.worktreeId,
          id: args.id,
        }, instanceId);
      }),
    },
  ];
}
