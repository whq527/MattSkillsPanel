import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RequestError } from './workspace.mjs';
import { createHtmlDocServer, isHtmlDocPath } from './html-doc-server.mjs';
import {
  INSTANCE_ID_PATTERN,
  createPanelService,
  scanWorkspace,
} from './panel-service.mjs';

export { scanWorkspace };

const extensionDirectory = path.dirname(fileURLToPath(import.meta.url));
const MAX_REQUEST_BYTES = 16 * 1024;

function jsonResponse(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  });
  response.end(body);
}

function sendFile(response, body, contentType) {
  response.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  });
  response.end(body);
}

async function readJsonBody(request) {
  const contentType = String(request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') throw new RequestError(415, '只接受 application/json 请求。');
  const declaredLength = Number(request.headers['content-length'] || 0);
  if (declaredLength > MAX_REQUEST_BYTES) {
    request.resume();
    throw new RequestError(413, '请求内容过大。');
  }

  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_REQUEST_BYTES) throw new RequestError(413, '请求内容过大。');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('请求必须是 JSON 对象。');
    }
    return value;
  } catch (error) {
    throw new RequestError(400, `请求 JSON 无效：${error.message}`);
  }
}

function readInstanceIdHeader(request) {
  const raw = request.headers['x-panel-instance'];
  if (raw === undefined) return null;
  if (Array.isArray(raw)) throw new RequestError(400, '标签页实例标识无效。');
  const value = String(raw).trim();
  if (!value) return null;
  if (!INSTANCE_ID_PATTERN.test(value)) {
    throw new RequestError(400, '标签页实例标识无效。');
  }
  return value;
}

// 移除/保存/恢复默认必须以发起视图实例为上下文：缺失或非法实例头一律 400，不落到默认实例。
function readRequiredInstanceIdHeader(request) {
  const value = readInstanceIdHeader(request);
  if (!value) throw new RequestError(400, '缺少标签页实例标识。');
  return value;
}

function isAllowedQuery(request, url) {
  if (!url.search) return true;
  if (request.method !== 'GET' || url.pathname !== '/') return false;
  const keys = [...url.searchParams.keys()];
  return keys.length === 1 && keys[0] === 'root';
}

const STATIC_ASSETS = [
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/client.js', 'client.js', 'text/javascript; charset=utf-8'],
  ['/http-entry.mjs', 'http-entry.mjs', 'text/javascript; charset=utf-8'],
  ['/panel-host.mjs', 'panel-host.mjs', 'text/javascript; charset=utf-8'],
  ['/http-host-adapter.mjs', 'http-host-adapter.mjs', 'text/javascript; charset=utf-8'],
  ['/styles.css', 'styles.css', 'text/css; charset=utf-8'],
  ['/prompts.mjs', 'prompts.mjs', 'text/javascript; charset=utf-8'],
  ['/prompt-overrides.mjs', 'prompt-overrides.mjs', 'text/javascript; charset=utf-8'],
  ['/actions.mjs', 'actions.mjs', 'text/javascript; charset=utf-8'],
  ['/action-templates.mjs', 'action-templates.mjs', 'text/javascript; charset=utf-8'],
  ['/markdown.mjs', 'markdown.mjs', 'text/javascript; charset=utf-8'],
  ['/refresh-change.mjs', 'refresh-change.mjs', 'text/javascript; charset=utf-8'],
  ['/card-filter.mjs', 'card-filter.mjs', 'text/javascript; charset=utf-8'],
  ['/type-visual.mjs', 'type-visual.mjs', 'text/javascript; charset=utf-8'],
  ['/group-order.mjs', 'group-order.mjs', 'text/javascript; charset=utf-8'],
  ['/card-search.mjs', 'card-search.mjs', 'text/javascript; charset=utf-8'],
  ['/card-search-state.mjs', 'card-search-state.mjs', 'text/javascript; charset=utf-8'],
  ['/card-search-debounce.mjs', 'card-search-debounce.mjs', 'text/javascript; charset=utf-8'],
  ['/markdown-highlight.mjs', 'markdown-highlight.mjs', 'text/javascript; charset=utf-8'],
  ['/card-search-keyboard.mjs', 'card-search-keyboard.mjs', 'text/javascript; charset=utf-8'],
  ['/scrollbar-metrics.mjs', 'scrollbar-metrics.mjs', 'text/javascript; charset=utf-8'],
  ['/tick-rail-state.mjs', 'tick-rail-state.mjs', 'text/javascript; charset=utf-8'],
  ['/tab-instance.mjs', 'tab-instance.mjs', 'text/javascript; charset=utf-8'],
  ['/back-to-parent.mjs', 'back-to-parent.mjs', 'text/javascript; charset=utf-8'],
  ['/docs-view-state.mjs', 'docs-view-state.mjs', 'text/javascript; charset=utf-8'],
  ['/todo-source-lines.mjs', 'todo-source-lines.mjs', 'text/javascript; charset=utf-8'],
  ['/todo-view-state.mjs', 'todo-view-state.mjs', 'text/javascript; charset=utf-8'],
  ['/git-view-state.mjs', 'git-view-state.mjs', 'text/javascript; charset=utf-8'],
  ['/git-link-view-state.mjs', 'git-link-view-state.mjs', 'text/javascript; charset=utf-8'],
  ['/git-prompt-model.mjs', 'git-prompt-model.mjs', 'text/javascript; charset=utf-8'],
  ['/directory-control.mjs', 'directory-control.mjs', 'text/javascript; charset=utf-8'],
  ['/project-tabs.mjs', 'project-tabs.mjs', 'text/javascript; charset=utf-8'],
  ['/notice-state.mjs', 'notice-state.mjs', 'text/javascript; charset=utf-8'],
  ['/filter-menu-position.mjs', 'filter-menu-position.mjs', 'text/javascript; charset=utf-8'],
  ['/list-scroll-anchor.mjs', 'list-scroll-anchor.mjs', 'text/javascript; charset=utf-8'],
  ['/module-preflight.mjs', 'module-preflight.mjs', 'text/javascript; charset=utf-8'],
];

// WHATWG fetch 规范禁止请求这些「不安全端口」，node:fetch 会直接抛 "bad port" 而不发包。
// 面板把端口 0 交给内核随机分配时可能拿到其中之一，测试与服务都会在 fetch 阶段莫名其妙失败，因此监听后要避开。
const FETCH_BLOCKED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104,
  109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515,
  526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049,
  3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

export function isFetchBlockedPort(port) {
  return FETCH_BLOCKED_PORTS.has(port);
}

const MAX_EPHEMERAL_LISTEN_ATTEMPTS = 12;

export async function createPanelServer({
  port = 0,
  ...serviceOptions
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new TypeError('port 必须是 0 到 65535 之间的整数。');
  }

  const service = await createPanelService(serviceOptions);

  const staticFiles = new Map();
  try {
    await Promise.all(STATIC_ASSETS.map(async ([routePath, fileName, contentType]) => {
      const content = await fs.readFile(path.join(extensionDirectory, fileName));
      staticFiles.set(routePath, { content, contentType });
    }));
  } catch (error) {
    service.dispose();
    throw error;
  }

  let origin;
  // .html 文档的「新标签页打开」走独立源的专用服务，主面板源与 CSP 不承载任何项目 HTML。
  const htmlDocs = createHtmlDocServer();

  const handle = async (request, response) => {
    const host = request.headers.host;
    const remote = request.socket.remoteAddress;
    if (host !== new URL(origin).host
      || !['127.0.0.1', '::ffff:127.0.0.1'].includes(remote)) {
      throw new RequestError(403, '拒绝非本地面板请求。');
    }

    let url;
    try {
      url = new URL(request.url, origin);
    } catch {
      throw new RequestError(400, '请求路径无效。');
    }
    if (url.origin !== origin || url.hash || !isAllowedQuery(request, url)) {
      throw new RequestError(400, '请求来源或路径无效。');
    }

    if (request.method === 'GET') {
      const asset = staticFiles.get(url.pathname);
      if (asset) return sendFile(response, asset.content, asset.contentType);

      if (url.pathname === '/api/skills') {
        return jsonResponse(response, 200, await service.listSkills());
      }
      const skillDetail = /^\/api\/skills\/([^/]+)\/([^/]+)$/.exec(url.pathname);
      if (skillDetail) {
        const [, rawName, rawLang] = skillDetail;
        let name;
        let lang;
        try {
          name = decodeURIComponent(rawName);
          lang = decodeURIComponent(rawLang);
        } catch (error) {
          throw new RequestError(404, error instanceof Error ? error.message : String(error));
        }
        return jsonResponse(response, 200, await service.getSkillDetail(name, lang));
      }
      if (url.pathname === '/api/session') {
        const instanceId = readInstanceIdHeader(request);
        return jsonResponse(response, 200, await service.getSession(instanceId));
      }
      if (url.pathname === '/api/prompt-template-config') {
        return jsonResponse(response, 200, await service.getPromptTemplateConfig());
      }
      if (url.pathname === '/api/prompt-templates') {
        return jsonResponse(response, 200, await service.getPromptTemplates());
      }
      if (url.pathname === '/api/recent-workspaces') {
        return jsonResponse(response, 200, await service.listRecentWorkspaces());
      }
      if (url.pathname === '/api/preferences') {
        return jsonResponse(response, 200, await service.getUiPreferences());
      }
      throw new RequestError(404, '请求资源不存在。');
    }

    if (request.method !== 'POST') throw new RequestError(405, '该请求方法不可用。');
    if (request.headers.origin !== origin) {
      throw new RequestError(403, '拒绝跨来源读取本地文件。');
    }
    const fetchSite = request.headers['sec-fetch-site'];
    if (fetchSite && fetchSite !== 'same-origin') {
      throw new RequestError(403, '拒绝非同源页面读取本地文件。');
    }
    const body = await readJsonBody(request);

    if (url.pathname === '/api/instance/release') {
      const headerId = readInstanceIdHeader(request);
      let bodyId = null;
      if (body.instanceId !== undefined) {
        const trimmed = typeof body.instanceId === 'string' ? body.instanceId.trim() : '';
        if (!trimmed || !INSTANCE_ID_PATTERN.test(trimmed)) {
          throw new RequestError(400, '标签页实例标识无效。');
        }
        bodyId = trimmed;
      }
      return jsonResponse(response, 200, service.releaseInstance(bodyId || headerId));
    }

    if (url.pathname === '/api/prompt-templates/preview') {
      return jsonResponse(response, 200, await service.previewPromptTemplate(body.id, body.text));
    }

    if (url.pathname === '/api/prompt-templates/save') {
      return jsonResponse(response, 200, await service.savePromptTemplate(body.id, body.text));
    }

    if (url.pathname === '/api/refresh') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.refresh(instanceId));
    }

    if (url.pathname === '/api/open-workspace') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.openWorkspace(instanceId));
    }

    if (url.pathname === '/api/open-file') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.openFile(body.id, instanceId));
    }

    if (url.pathname === '/api/handoff') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.getHandoff(instanceId));
    }

    if (url.pathname === '/api/list-directories') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.listDirectories(body.path, instanceId));
    }

    // 界面偏好是全局状态，与标签页实例无关，因此这里不读 x-panel-instance；
    // 并发写入由 panel-service 的写队列串行化，这里只做 HTTP 层转换。
    if (url.pathname === '/api/preferences') {
      return jsonResponse(response, 200, await service.saveUiPreferences(body));
    }

    if (url.pathname === '/api/recent-workspaces/remove') {
      const instanceId = readRequiredInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.removeRecentWorkspace(body.root, instanceId));
    }

    if (url.pathname === '/api/project-order') {
      const instanceId = readRequiredInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.saveProjectOrder(body.projectOrder, instanceId));
    }

    if (url.pathname === '/api/project-order/reset') {
      const instanceId = readRequiredInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.resetProjectOrder(instanceId));
    }

    if (url.pathname === '/api/select-root') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.selectRoot(body.root, instanceId));
    }

    if (url.pathname === '/api/read') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.readObject(body.id, instanceId));
    }

    if (url.pathname === '/api/docs/list') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.listDocs(instanceId));
    }

    if (url.pathname === '/api/docs/read') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.readDoc(body.path, instanceId));
    }

    if (url.pathname === '/api/docs/open') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.openDoc(body.path, instanceId));
    }

    if (url.pathname === '/api/docs/open-html') {
      const instanceId = readInstanceIdHeader(request);
      const { relativePath, filePath } = await service.resolveDocFilePath(body.path, instanceId);
      if (!isHtmlDocPath(filePath)) throw new RequestError(400, '只有 .html 文档支持在新标签页打开。');
      let docUrl;
      try {
        docUrl = await htmlDocs.register(filePath);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new RequestError(500, `无法启动 HTML 文档服务：${detail}`);
      }
      return jsonResponse(response, 200, { relativePath, url: docUrl });
    }

    if (url.pathname === '/api/todos/list') {
      return jsonResponse(response, 200, await service.listTodos(readInstanceIdHeader(request)));
    }

    if (url.pathname === '/api/todos/create') {
      return jsonResponse(response, 200, await service.createTodo(body, readInstanceIdHeader(request)));
    }

    if (url.pathname === '/api/todos/patch') {
      return jsonResponse(response, 200, await service.patchTodo(body, readInstanceIdHeader(request)));
    }

    if (url.pathname === '/api/todos/delete') {
      return jsonResponse(response, 200, await service.deleteTodo(body, readInstanceIdHeader(request)));
    }

    if (url.pathname === '/api/project-badges') {
      return jsonResponse(response, 200, await service.getProjectBadges(body.root, readInstanceIdHeader(request)));
    }

    if (url.pathname === '/api/git/status') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.getGitStatus({ worktreeId: body.worktreeId }, instanceId));
    }

    if (url.pathname === '/api/git/diff') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.getGitDiff({
        worktreeId: body.worktreeId,
        scope: body.scope,
        path: body.path,
        oldPath: body.oldPath,
      }, instanceId));
    }

    if (url.pathname === '/api/git/commits') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.listGitCommits({
        worktreeId: body.worktreeId,
        limit: body.limit,
        skip: body.skip,
        query: body.query,
      }, instanceId));
    }

    if (url.pathname === '/api/git/commit') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.getGitCommitDetail({
        worktreeId: body.worktreeId,
        hash: body.hash,
      }, instanceId));
    }

    if (url.pathname === '/api/git/commit-diff') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.getGitCommitFileDiff({
        worktreeId: body.worktreeId,
        hash: body.hash,
        path: body.path,
        oldPath: body.oldPath,
      }, instanceId));
    }

    if (url.pathname === '/api/git/commit-links') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.getCommitLinks({
        worktreeId: body.worktreeId,
        hash: body.hash,
      }, instanceId));
    }

    if (url.pathname === '/api/git/ticket-links') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.getTicketLinks({
        worktreeId: body.worktreeId,
        id: body.id,
      }, instanceId));
    }

    if (url.pathname === '/api/git/open-file') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.openGitFile({
        worktreeId: body.worktreeId,
        path: body.path,
      }, instanceId));
    }

    // 检索端点只回数值：不把正文、片段或偏移下发给浏览器。
    if (url.pathname === '/api/search') {
      const instanceId = readInstanceIdHeader(request);
      return jsonResponse(response, 200, await service.search(body.text, body.ids, instanceId));
    }

    throw new RequestError(404, '请求接口不存在。');
  };

  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const status = error instanceof RequestError ? error.status : 500;
      const payload = {
        error: error instanceof RequestError ? error.message : '面板请求失败；未将读取失败显示为空项目。',
      };
      if (error instanceof RequestError && error.code) payload.code = error.code;
      jsonResponse(response, status, payload);
    });
  });

  // 端口 0 由内核分配，可能落在 fetch 禁用端口上；重试直到拿到可访问的端口。
  // 显式指定端口时不做静默改写：宁可明确报错，也不让「固定端口」的意图被悄悄违背。
  const listenOnce = (listenPort) => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  try {
    if (port === 0) {
      let attempt = 0;
      for (;;) {
        attempt += 1;
        await listenOnce(0);
        const boundPort = server.address()?.port;
        if (!isFetchBlockedPort(boundPort)) break;
        await new Promise((resolve) => server.close(resolve));
        if (attempt >= MAX_EPHEMERAL_LISTEN_ATTEMPTS) {
          throw new Error('无法取得可访问的本地面板端口。');
        }
      }
    } else {
      if (isFetchBlockedPort(port)) {
        throw new TypeError(`端口 ${port} 被 fetch 规范列为禁用端口，浏览器将无法访问面板；请换一个端口。`);
      }
      await listenOnce(port);
    }
  } catch (error) {
    service.dispose();
    throw error;
  }

  const address = server.address();
  if (!address || typeof address === 'string') {
    service.dispose();
    await new Promise((resolve) => server.close(resolve));
    throw new Error('无法取得本地面板监听地址。');
  }
  origin = `http://127.0.0.1:${address.port}`;

  return {
    url: `${origin}/`,
    getRoot: service.getDefaultRoot,
    setSessionWorkspace: service.setSessionWorkspace,
    close: async () => {
      service.dispose();
      await htmlDocs.close();
      if (!server.listening) return;
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    },
  };
}
