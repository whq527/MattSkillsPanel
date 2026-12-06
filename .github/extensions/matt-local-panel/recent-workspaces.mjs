import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const RECENT_WORKSPACES_FILENAME = 'recent-workspaces.json';
export const MAX_RECENT_WORKSPACES = 20;

const writeQueues = new Map();

function recentWorkspacesPath(directory) {
  return path.join(directory, RECENT_WORKSPACES_FILENAME);
}

function normalizeEntry(value) {
  if (typeof value !== 'string') return '';
  return value.trim();
}

function comparisonKey(value, platform = process.platform) {
  const normalized = normalizeEntry(value);
  if (!normalized) return '';
  if (platform === 'win32' || /^[a-zA-Z]:[\\/]/.test(normalized)) {
    return normalized.toLowerCase();
  }
  return normalized;
}

function sanitizeWorkspaceList(rawList, platform = process.platform) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const result = [];
  for (const item of rawList) {
    const normalized = normalizeEntry(item);
    if (!normalized) continue;
    const key = comparisonKey(normalized, platform);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
    if (result.length >= MAX_RECENT_WORKSPACES) break;
  }
  return result;
}

function enqueueWrite(directory, task) {
  const key = path.resolve(directory);
  const previous = writeQueues.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(task);
  writeQueues.set(key, current);
  return current.finally(() => {
    if (writeQueues.get(key) === current) writeQueues.delete(key);
  });
}

async function writeRecentWorkspaces(directory, entries) {
  await mkdir(directory, { recursive: true });
  const target = recentWorkspacesPath(directory);
  const temporary = path.join(directory, `.recent-workspaces-${process.pid}-${randomUUID()}.tmp`);
  const contents = `${JSON.stringify(entries, null, 2)}\n`;
  try {
    await writeFile(temporary, contents, { flag: 'wx' });
    await rename(temporary, target);
  } catch (error) {
    try {
      await rm(temporary, { force: true });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], `保存最近工作区历史失败，且无法清理临时文件：${temporary}`);
    }
    throw new Error(`保存最近工作区历史失败：${error.message}`, { cause: error });
  }
}

export async function loadRecentWorkspaces(directory) {
  try {
    const raw = await readFile(recentWorkspacesPath(directory), 'utf8');
    const parsed = JSON.parse(raw);
    return sanitizeWorkspaceList(parsed);
  } catch {
    return [];
  }
}

export function recordRecentWorkspace(directory, workspaceRoot) {
  const entry = normalizeEntry(workspaceRoot);
  if (!entry) return loadRecentWorkspaces(directory);
  return enqueueWrite(directory, async () => {
    const existing = await loadRecentWorkspaces(directory);
    const targetKey = comparisonKey(entry);
    const next = [
      entry,
      ...existing.filter((item) => comparisonKey(item) !== targetKey),
    ].slice(0, MAX_RECENT_WORKSPACES);
    await writeRecentWorkspaces(directory, next);
    return next;
  });
}

export function removeRecentWorkspace(directory, workspaceRoot) {
  const entry = normalizeEntry(workspaceRoot);
  if (!entry) return loadRecentWorkspaces(directory);
  return enqueueWrite(directory, async () => {
    const existing = await loadRecentWorkspaces(directory);
    const targetKey = comparisonKey(entry);
    const next = existing.filter((item) => comparisonKey(item) !== targetKey);
    if (next.length !== existing.length) {
      await writeRecentWorkspaces(directory, next);
    }
    return next;
  });
}
