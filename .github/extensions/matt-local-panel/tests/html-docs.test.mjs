import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { createPanelServer } from '../server.mjs';
import { discoverProjectDocs, extractHtmlTitle, readProjectDoc } from '../project-docs.mjs';

const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

async function createWorkspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'matt-local-panel-html-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'docs', 'architecture', 'assets'), { recursive: true });
  await mkdir(path.join(root, 'teach', 'lessons'), { recursive: true });
  await writeFile(path.join(root, 'AGENTS.md'), '# Agents\n');
  await writeFile(
    path.join(root, 'docs', 'architecture', 'overview.html'),
    '<!doctype html><title> 架构 &amp; 总览 </title><script>window.x=1</script><link rel="stylesheet" href="assets/a.css">',
  );
  await writeFile(path.join(root, 'docs', 'architecture', 'assets', 'a.css'), 'body{color:red}');
  await writeFile(path.join(root, 'docs', 'architecture', 'assets', 'secret.exe'), 'x');
  await writeFile(path.join(root, 'docs', 'architecture', '.hidden.css'), 'x');
  await writeFile(path.join(root, 'docs', 'secret.css'), 'outside-dir');
  await writeFile(path.join(root, 'teach', 'lessons', 'one.html'), '<h1>no title</h1>');
  return root;
}

async function post(panel, endpoint, body = {}) {
  const origin = new URL(panel.url).origin;
  return fetch(`${origin}${endpoint}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('extractHtmlTitle decodes minimal entities and ignores markup', () => {
  assert.equal(extractHtmlTitle('<TITLE>A &lt;b&gt; &#65;<i>x</i></TITLE>'), 'A <b> Ax');
  assert.equal(extractHtmlTitle('<p>none</p>'), '');
});

test('html docs are discovered per group and previewed as metadata only', async (t) => {
  const root = await createWorkspace(t);
  const { groups } = await discoverProjectDocs(root);
  const research = groups.find((group) => group.id === 'research').docs.map((doc) => doc.path);
  assert.ok(research.includes('docs/architecture/overview.html'));
  const learning = groups.find((group) => group.id === 'learning').docs;
  assert.deepEqual(learning.map((doc) => [doc.path, doc.kind]), [['teach/lessons/one.html', 'html']]);

  const meta = await readProjectDoc(root, 'docs/architecture/overview.html');
  assert.equal(meta.metaOnly, true);
  assert.equal(meta.title, '架构 & 总览');
  assert.equal(meta.content, undefined);
  assert.equal(meta.doc.kind, 'html');
  assert.ok(meta.doc.size > 0 && meta.doc.mtimeMs > 0);
  assert.equal((await readProjectDoc(root, 'teach/lessons/one.html')).title, 'one.html');
});

test('open-html serves the html and same-directory assets from an isolated sandboxed origin', async (t) => {
  const root = await createWorkspace(t);
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root });

  const rejected = await post(panel, '/api/docs/open-html', { path: 'AGENTS.md' });
  assert.equal(rejected.status, 400);
  const missing = await post(panel, '/api/docs/open-html', { path: 'docs/nope.html' });
  assert.equal(missing.status, 404);
  const escaped = await post(panel, '/api/docs/open-html', { path: '../x.html' });
  assert.ok([400, 404].includes(escaped.status));

  const opened = await (await post(panel, '/api/docs/open-html', { path: 'docs/architecture/overview.html' })).json();
  const docUrl = new URL(opened.url);
  assert.notEqual(docUrl.origin, new URL(panel.url).origin, '必须与主面板不同源');

  const page = await fetch(opened.url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.match(page.headers.get('content-security-policy'), /^sandbox allow-scripts/);
  assert.doesNotMatch(page.headers.get('content-security-policy'), /allow-same-origin/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.match(await page.text(), /window\.x=1/);

  const base = `${docUrl.origin}${docUrl.pathname.replace(/[^/]+$/, '')}`;
  const css = await fetch(`${base}assets/a.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /^text\/css/);

  for (const bad of ['assets/secret.exe', '.hidden.css', 'assets/missing.css', '..%2Fsecret.css', '%2e%2e/secret.css', 'assets%5Ca.css']) {
    const response = await fetch(`${base}${bad}`);
    assert.equal(response.status, 404, `${bad} -> ${response.status}`);
  }
  const badToken = await fetch(`${docUrl.origin}/d/${'a'.repeat(32)}/overview.html`);
  assert.equal(badToken.status, 404);
  assert.equal((await fetch(`${docUrl.origin}/`)).status, 404);
  assert.equal((await fetch(opened.url, { method: 'POST' })).status, 405);

  // 主面板：不提供 HTML 文档路径，CSP 保持不变。
  const panelOrigin = new URL(panel.url).origin;
  const main = await fetch(`${panelOrigin}/`);
  assert.match(main.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal((await fetch(`${panelOrigin}/d/x/y`)).status, 404);
});

test('symlinked assets and files are not served', async (t) => {
  const root = await createWorkspace(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), 'matt-html-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'leak.css'), 'leak');
  try {
    await symlink(path.join(outside, 'leak.css'), path.join(root, 'docs', 'architecture', 'link.css'));
  } catch {
    t.skip('当前环境无法创建符号链接');
    return;
  }
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root });
  const opened = await (await post(panel, '/api/docs/open-html', { path: 'docs/architecture/overview.html' })).json();
  const docUrl = new URL(opened.url);
  const base = `${docUrl.origin}${docUrl.pathname.replace(/[^/]+$/, '')}`;
  assert.equal((await fetch(`${base}link.css`)).status, 404);
});

test('http adapter opens html docs in a new tab only after a valid sandbox url', async () => {
  const { createHttpHostAdapter } = await import('../http-host-adapter.mjs');
  const { createHostSession } = await import('../panel-host.mjs');
  const tab = { location: { href: '' }, closed: false, close() { this.closed = true; } };
  let response = { relativePath: 'a.html', url: 'http://127.0.0.1:5000/d/tok/a.html' };
  const adapter = createHttpHostAdapter({
    window: { open: () => tab, addEventListener() {} },
    location: { search: '', href: 'http://127.0.0.1:1/', pathname: '/' },
    fetch: async () => ({ ok: true, status: 200, json: async () => response }),
  });
  const host = createHostSession(adapter);
  assert.equal(host.canOpenDocInBrowser, true);
  const ok = await host.openDocInBrowser({ path: 'a.html' });
  assert.equal(ok.requested, true);
  assert.equal(tab.location.href, response.url);

  response = { url: 'https://evil.example/' };
  tab.location.href = '';
  await assert.rejects(host.openDocInBrowser({ path: 'a.html' }));
  assert.equal(tab.closed, true);
  assert.equal(tab.location.href, '');
});
