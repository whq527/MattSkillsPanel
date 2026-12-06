import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isWithin } from './workspace.mjs';

// 独立浏览器「在新标签页打开」.html 项目文档的专用静态服务。
// 安全模型：
// - 独立监听端口 = 与主面板不同源；页面再被 CSP sandbox（不含 allow-same-origin）降为不透明源，
//   页面脚本既读不到主面板 API，也无法以主面板 Origin 发起 POST，主面板 CSP 与路由白名单原样不动。
// - 只认 POST /api/docs/open-html 签发的随机令牌；令牌绑定「HTML 所在目录」，只提供该目录子树内的受控静态资源。
// - 资源逐段 lstat 拒绝符号链接、拒绝隐藏段与 `..`，真实路径必须仍在该目录内，扩展名走白名单并限制大小。

export const HTML_DOC_TOKEN_TTL_MS = 60 * 60 * 1000;
export const HTML_DOC_MAX_TOKENS = 64;
export const HTML_DOC_MAX_RESOURCE_BYTES = 20 * 1024 * 1024;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const CONTENT_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.htm', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.otf', 'font/otf'],
]);

export function isHtmlDocPath(filePath) {
  return path.extname(String(filePath)).toLowerCase() === '.html';
}

function plain(response, status, message) {
  const body = message;
  response.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  });
  response.end(body);
}

// 把 URL 里令牌后的路径还原为目录内相对段；任何可疑段一律拒绝。
function safeSegments(rawRest) {
  const segments = [];
  for (const raw of rawRest.split('/')) {
    let segment;
    try {
      segment = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (!segment || segment === '.' || segment === '..' || segment.startsWith('.')
      || /[\\/:\x00-\x1f]/.test(segment)) return null;
    segments.push(segment);
  }
  return segments.length ? segments : null;
}

async function resolveResource(directory, segments) {
  let current = directory;
  for (let index = 0; index < segments.length; index += 1) {
    current = path.join(current, segments[index]);
    const info = await fs.lstat(current);
    if (info.isSymbolicLink()) return null;
    const last = index === segments.length - 1;
    if (last ? !info.isFile() : !info.isDirectory()) return null;
    if (last) {
      if (!CONTENT_TYPES.has(path.extname(current).toLowerCase())) return null;
      if (info.size > HTML_DOC_MAX_RESOURCE_BYTES) return null;
    }
  }
  const real = await fs.realpath(current);
  return isWithin(directory, real) ? { filePath: real, extension: path.extname(real).toLowerCase() } : null;
}

export function createHtmlDocServer({ now = () => Date.now() } = {}) {
  const grants = new Map();
  let server = null;
  let starting = null;
  let origin = null;

  function pruneGrants() {
    const current = now();
    for (const [token, grant] of grants) {
      if (grant.expiresAt <= current) grants.delete(token);
    }
    while (grants.size >= HTML_DOC_MAX_TOKENS) grants.delete(grants.keys().next().value);
  }

  async function handle(request, response) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return plain(response, 405, '该请求方法不可用。');
    if (!origin || request.headers.host !== new URL(origin).host
      || !['127.0.0.1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress)) {
      return plain(response, 403, '拒绝非本地请求。');
    }
    let url;
    try {
      url = new URL(request.url, origin);
    } catch {
      return plain(response, 400, '请求路径无效。');
    }
    if (url.origin !== origin || url.search) return plain(response, 400, '请求来源或路径无效。');
    const match = /^\/d\/([^/]+)\/(.+)$/.exec(url.pathname);
    if (!match || !TOKEN_PATTERN.test(match[1])) return plain(response, 404, '资源不存在。');
    const grant = grants.get(match[1]);
    if (!grant || grant.expiresAt <= now()) {
      grants.delete(match[1]);
      return plain(response, 404, '链接已失效，请回到面板重新打开。');
    }
    const segments = safeSegments(match[2]);
    if (!segments) return plain(response, 404, '资源不存在。');
    let resource;
    try {
      resource = await resolveResource(grant.directory, segments);
    } catch {
      resource = null;
    }
    if (!resource) return plain(response, 404, '资源不存在或不允许访问。');
    let body;
    try {
      body = await fs.readFile(resource.filePath);
    } catch {
      return plain(response, 404, '资源不存在或不允许访问。');
    }
    grant.expiresAt = now() + HTML_DOC_TOKEN_TTL_MS;
    response.writeHead(200, {
      'Content-Type': CONTENT_TYPES.get(resource.extension),
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      // 不透明源页面加载同目录资源需要跨源可读；令牌本身即访问凭据。
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      // 沙箱：允许脚本，但不给 allow-same-origin，页面无法触达主面板源。
      'Content-Security-Policy': 'sandbox allow-scripts allow-popups',
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  }

  async function ensureListening() {
    if (server?.listening) return;
    if (!starting) {
      starting = new Promise((resolve, reject) => {
        const candidate = createServer((request, response) => {
          handle(request, response).catch(() => {
            if (response.headersSent) response.destroy();
            else plain(response, 500, '资源读取失败。');
          });
        });
        candidate.once('error', reject);
        candidate.listen(0, '127.0.0.1', () => {
          candidate.removeListener('error', reject);
          const address = candidate.address();
          if (!address || typeof address === 'string') {
            candidate.close();
            reject(new Error('无法取得 HTML 文档服务监听地址。'));
            return;
          }
          server = candidate;
          origin = `http://127.0.0.1:${address.port}`;
          resolve();
        });
      }).finally(() => {
        starting = null;
      });
    }
    await starting;
  }

  return {
    // filePath 必须是已通过 resolveProjectDocFile 校验的真实 .html 路径。
    async register(filePath) {
      if (!isHtmlDocPath(filePath)) throw new TypeError('只能为 .html 文档签发新标签页链接。');
      await ensureListening();
      pruneGrants();
      const directory = path.dirname(filePath);
      const token = randomBytes(24).toString('base64url');
      grants.set(token, { directory, expiresAt: now() + HTML_DOC_TOKEN_TTL_MS });
      return `${origin}/d/${token}/${encodeURIComponent(path.basename(filePath))}`;
    },
    async close() {
      grants.clear();
      const current = server;
      server = null;
      origin = null;
      if (!current?.listening) return;
      await new Promise((resolve) => {
        current.close(() => resolve());
        current.closeAllConnections?.();
      });
    },
  };
}
