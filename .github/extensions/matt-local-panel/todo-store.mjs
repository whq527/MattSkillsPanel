import { isUtf8 } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from './document.mjs';
import { ensureDirectoryWithin, hashMarkdown, validateWorkspaceRoot } from './workspace.mjs';
import { appendTodo, editTodo, parseTodos, validRef } from './todo-markdown.mjs';
import { scanWorkspace } from './panel-service.mjs';

async function snapshot(root) {
  const directory = path.join(root, '.scratch');
  const file = path.join(directory, 'todos.md');
  let bytes;
  try {
    if (!(await fs.lstat(directory)).isDirectory() || !(await fs.lstat(file)).isFile()) {
      throw new Error('清单必须是 .scratch 下的普通文件，不能是链接。');
    }
    bytes = await fs.readFile(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (bytes && !isUtf8(bytes)) throw new Error('待办清单不是有效 UTF-8，已停止读写。');
  const text = bytes?.toString() ?? '';
  return { directory, file, text, digest: bytes ? hashMarkdown(bytes) : 'absent', exists: !!bytes };
}

export async function readTodos(root) {
  const { text, exists, digest } = await snapshot(await validateWorkspaceRoot(root));
  const { records, diagnostics } = parseTodos(text);
  return { text, exists, digest, diagnostics, items: records.map(r => r.item) };
}

async function publishFirst(file, text, check) {
  const temporary = file + '.tmp-' + randomUUID();
  await fs.writeFile(temporary, text, { flag: 'wx' });
  try {
    await check();
    // link publishes the complete file only if the destination still does not exist.
    await fs.link(temporary, file);
  } catch (error) {
    await fs.unlink(temporary).catch(() => {});
    throw error;
  }
  return temporary;
}

async function writeTodo(root, args, operation, change) {
  const data = { id: args.id ?? null, operation, digestBefore: args.expectedDigest, digestAfter: null,
    execution: 'not_executed', verification: 'not_required' };
  try {
    root = await validateWorkspaceRoot(root);
    const before = await snapshot(root);
    function checkDigest(version) {
      if (version.digest !== args.expectedDigest || (!version.exists && operation !== 'create')) {
        data.execution = 'conflict';
        throw new Error('清单版本冲突，请重新读取。');
      }
    }
    checkDigest(before);
    const { records, diagnostics } = parseTodos(before.text);
    if (diagnostics.length) {
      data.diagnostics = diagnostics;
      throw new Error('清单结构异常，暂停整份写入。');
    }
    const index = records.findIndex(r => r.item.id === args.id);
    if (operation !== 'create' && index < 0) throw new Error('未找到该待办。');
    const candidate = await change(before.text, records, records[index], root);
    data.id = candidate.item.id;
    if (candidate.text === before.text) {
      data.execution = 'unchanged';
      data.digestAfter = before.digest;
      return { status: 'saved', message: '内容无变化。', data };
    }
    if (/[\uD800-\uDFFF]/u.test(candidate.text)) throw new Error('待办包含无效 Unicode 字符。');
    const parsed = parseTodos(candidate.text);
    const expected = records.map(r => r.item);
    if (operation === 'create') expected.push(candidate.item);
    else if (operation === 'delete') expected.splice(index, 1);
    else expected[index] = candidate.item;
    if (parsed.diagnostics.length || !isDeepStrictEqual(parsed.records.map(r => r.item), expected)) {
      throw new Error('修改会破坏清单结构或改变预期以外的内容。');
    }
    const check = async () => checkDigest(await snapshot(root));
    let temporary;
    if (before.exists) {
      await atomicWrite(before.file, candidate.text, { beforeRename: check });
    } else {
      await ensureDirectoryWithin(root, before.directory);
      temporary = await publishFirst(before.file, candidate.text, check);
    }
    data.execution = 'success';
    data.verification = 'pending';
    if (temporary) await fs.unlink(temporary);
    data.digestAfter = (await snapshot(root)).digest;
    if (data.digestAfter !== hashMarkdown(candidate.text)) throw new Error('发布后清单已变化，请独立核实。');
    data.verification = 'verified';
    return { status: 'saved', message: '已保存并读回核实。', data };
  } catch (error) {
    if (error.code === 'EEXIST') data.execution = 'conflict';
    return { status: data.verification === 'pending' ? 'partial' : 'rejected', message: error.message, data };
  }
}

export function createTodo(root, args, source, now = () => new Date()) {
  return writeTodo(root, args, 'create', (text, records) => appendTodo(text, records, args, source, now().toISOString()));
}

export async function availableRefs(root, refs) {
  if (!refs.length) return new Set();
  const { result } = await scanWorkspace(root, { countsOnly: true });
  return new Set([...result.parents, ...result.tickets]
    .filter(r => !r.virtual && r.recognition === '已识别' && (r.kind !== 'ticket' || r.ticketType === 'task'))
    .map(r => r.relativePath));
}

export function patchTodo(root, args, now = () => new Date()) {
  return writeTodo(root, args, 'patch', async (text, records, record, workspace) => {
    const { addRefs = [], removeRefs = [] } = args;
    if (![addRefs, removeRefs].every(list => Array.isArray(list) && list.every(validRef))) {
      throw new Error('引用必须为项目内 .scratch 相对路径数组。');
    }
    if (addRefs.some(ref => removeRefs.includes(ref))) throw new Error('同一路径不能同时增删。');
    const additions = addRefs.filter(ref => !record.item.refs.includes(ref));
    const available = await availableRefs(workspace, additions);
    if (additions.some(ref => !available.has(ref))) throw new Error('新增引用须为可识别的地图、规格或任务票。');
    return editTodo(text, record, args, now);
  });
}

export function deletePanelTodo(root, args) {
  return writeTodo(root, args, 'delete', (text, records, record) => ({
    item: record.item, text: text.slice(0, record.start) + text.slice(record.end),
  }));
}
