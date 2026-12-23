import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { enqueueDirectoryWrite, writeJsonListFile } from './json-list-store.mjs';
import { normalizeProjectRoot, projectRootKey, sanitizeProjectOrder } from './project-tabs.mjs';

export const RECENT_WORKSPACES_FILENAME = 'recent-workspaces.json';
export const MAX_RECENT_WORKSPACES = 20;

function recentWorkspacesPath(directory) {
  return path.join(directory, RECENT_WORKSPACES_FILENAME);
}

function sanitizeWorkspaceList(rawList, platform = process.platform) {
  return sanitizeProjectOrder(rawList, platform).slice(0, MAX_RECENT_WORKSPACES);
}

function comparisonKey(value, platform = process.platform) {
  return projectRootKey(value, platform);
}

function writeRecentWorkspaces(directory, entries) {
  return writeJsonListFile(directory, entries, {
    filename: RECENT_WORKSPACES_FILENAME,
    tempPrefix: 'recent-workspaces',
    errorLabel: '保存最近工作区历史',
  });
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
  const entry = normalizeProjectRoot(workspaceRoot);
  if (!entry) return loadRecentWorkspaces(directory);
  return enqueueDirectoryWrite(directory, async () => {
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
  const entry = normalizeProjectRoot(workspaceRoot);
  if (!entry) return loadRecentWorkspaces(directory);
  return enqueueDirectoryWrite(directory, async () => {
    const existing = await loadRecentWorkspaces(directory);
    const targetKey = comparisonKey(entry);
    const next = existing.filter((item) => comparisonKey(item) !== targetKey);
    if (next.length !== existing.length) {
      await writeRecentWorkspaces(directory, next);
    }
    return next;
  });
}
