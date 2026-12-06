export const BASE_DOCUMENT_TITLE = 'Matt 本地任务面板';
export const INSTANCE_HEADER_NAME = 'X-Panel-Instance';
export const INSTANCE_EXPIRED_CODE = 'INSTANCE_EXPIRED';

export function createTabInstanceId(cryptoObj = globalThis.crypto) {
  if (typeof cryptoObj?.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function readUrlRootParam(search) {
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  if (!params.has('root')) return { present: false, value: '' };
  return { present: true, value: params.get('root') ?? '' };
}

export function buildRootUrl(currentHref, root) {
  const url = new URL(currentHref || 'http://127.0.0.1/');
  url.pathname = '/';
  url.search = '';
  url.hash = '';
  if (typeof root === 'string' && root.trim()) {
    url.searchParams.set('root', root);
  }
  return `${url.pathname}${url.search}`;
}

export function formatDocumentTitle(root) {
  if (typeof root !== 'string' || !root.trim()) return BASE_DOCUMENT_TITLE;
  const parts = root.split(/[\\/]/).filter(Boolean);
  const label = parts.at(-1) || root;
  return `${label} - ${BASE_DOCUMENT_TITLE}`;
}

export function isInstanceExpiredResponse(status, payload) {
  return status === 409 && payload?.code === INSTANCE_EXPIRED_CODE;
}
