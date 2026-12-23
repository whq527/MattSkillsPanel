import http from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PROJECT_ORDER_FILENAME } from '../project-order.mjs';
import { RECENT_WORKSPACES_FILENAME } from '../recent-workspaces.mjs';

export async function makeTempDir(t, prefix) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

export async function makeWorkspace(t, prefix, feature = 'demo') {
  const raw = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(raw, { recursive: true, force: true }));
  const root = await realpath(raw);
  await mkdir(path.join(root, '.scratch', feature, 'issues'), { recursive: true });
  await writeFile(path.join(root, '.scratch', feature, 'spec.md'), `# ${feature}\n\nStatus: open\n`, 'utf8');
  await writeFile(
    path.join(root, '.scratch', feature, 'issues', '01-sample.md'),
    '# 1: Sample\n\nType: task\nStatus: ready-for-agent\n\nbody\n',
    'utf8',
  );
  return root;
}

export function apiHeaders(origin, instanceId) {
  const headers = {
    'Content-Type': 'application/json',
    Origin: origin,
    'Sec-Fetch-Site': 'same-origin',
  };
  if (instanceId !== undefined) headers['X-Panel-Instance'] = instanceId;
  return headers;
}

export async function postApi(url, pathname, body, instanceId) {
  const origin = new URL(url).origin;
  const response = await fetch(new URL(pathname, url), {
    method: 'POST',
    headers: apiHeaders(origin, instanceId),
    body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}

export async function getApi(url, pathname, instanceId) {
  const headers = {};
  if (instanceId !== undefined) headers['X-Panel-Instance'] = instanceId;
  const response = await fetch(new URL(pathname, url), { headers });
  return { status: response.status, json: await response.json() };
}

export async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

export async function orderOnDisk(dir) {
  return readJson(path.join(dir, PROJECT_ORDER_FILENAME));
}

export async function recentOnDisk(dir) {
  return readJson(path.join(dir, RECENT_WORKSPACES_FILENAME));
}

export async function leftoverTemps(dir) {
  return (await readdir(dir)).filter((name) => name.startsWith('.project-order-') && name.endsWith('.tmp'));
}

export function rawRequest(url, { method = 'POST', pathname, headers = {}, body = '' }) {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: target.hostname,
      port: target.port,
      method,
      path: pathname,
      headers,
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* 保留原始文本 */ }
        resolve({ status: response.statusCode, text, json });
      });
    });
    request.on('error', reject);
    request.end(body);
  });
}
