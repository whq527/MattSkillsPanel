import path from 'node:path';
import { availableRefs, createTodo, patchTodo, readTodos } from './todo-store.mjs';

const root = { type: 'string', description: '用户确认的本地绝对工作区路径。' };
const id = { type: 'string', pattern: '^[a-f0-9]{12}$' };
const title = { type: 'string', minLength: 1, description: '非空单行标题。' };
const notes = { type: 'string', description: '多行 Markdown，空字符串清空备注。' };
const refs = { type: 'array', items: { type: 'string' }, description: '项目内以 / 分隔的 .scratch 相对路径。' };
const expectedDigest = { type: 'string', pattern: '^[a-f0-9]{64}$', description: '整份清单的原始字节 SHA-256。' };
const changes = { title, notes, addRefs: refs, removeRefs: refs };

const pagination = {
  cursor: { type: 'string', description: '同版本同查询的 nextCursor，版本变化须重新读取。' },
  maxChars: { type: 'integer', minimum: 1, maximum: 64000, default: 16000 },
};

function pageOffset(cursor, version, length) {
  if (cursor === undefined) return 0;
  if (typeof cursor !== 'string' || !cursor.startsWith(version + ':')) {
    throw new Error('版本或查询已变化，请重新读取。');
  }
  const offset = Number(cursor.slice(version.length + 1));
  if (!Number.isSafeInteger(offset) || offset <= 0 || offset >= length || cursor !== version + ':' + offset) {
    throw new Error('游标无效。');
  }
  return offset;
}

// Count the serialized payload, including escaping and the continuation token.
function fitPage(start, end, maxChars, render) {
  let low = start;
  let high = end;
  let page = render(end);
  if (JSON.stringify(page).length <= maxChars) return page;
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = render(mid);
    if (JSON.stringify(candidate).length <= maxChars) {
      page = candidate;
      low = mid;
    } else high = mid;
  }
  if (low === start) throw new Error('字符预算无法容纳本页，请增加 maxChars。');
  return page;
}

async function listTodos(root, { status = 'all', pageSize = 50, maxChars = 16000, cursor }) {
  if (!['all', 'linked', 'pending'].includes(status)) throw new Error('无效的待办筛选。');
  const { items, exists, digest, diagnostics } = await readTodos(root);
  const linked = items.filter(i => i.status === 'linked').length;
  const totals = { all: items.length, pending: items.length - linked, linked };
  const matches = status === 'all' ? items : items.filter(i => i.status === status);
  const version = digest + ':' + status;
  const start = pageOffset(cursor, version, matches.length);
  return fitPage(start, Math.min(matches.length, start + pageSize), maxChars, end => ({
    exists, digest, diagnostics, totals,
    items: matches.slice(start, end).map(({ id, title, status, source, updatedAt, notes, refs }) =>
      ({ id, title, status, source, updatedAt, hasNotes: !!notes, refCount: refs.length })),
    nextCursor: end < matches.length ? version + ':' + end : null,
    scanComplete: end === matches.length && !diagnostics.length,
  }));
}

async function getTodo(root, { id, cursor, maxChars = 16000 }) {
  const { items, digest } = await readTodos(root);
  const item = items.find(i => i.id === id);
  if (!item) throw new Error('未找到该待办。');
  const version = digest + ':' + id;
  const start = pageOffset(cursor, version, item.notes.length);
  const available = await availableRefs(root.trim(), item.refs);
  const refs = item.refs.map(path => ({ path, available: available.has(path) }));
  const page = fitPage(start, Math.min(item.notes.length, start + maxChars), maxChars, end => {
    if (/[\uDC00-\uDFFF]/.test(item.notes[end])) end--;
    const complete = end === item.notes.length;
    return { ...item, digest, refs, notes: item.notes.slice(start, end), complete,
      nextCursor: complete ? null : version + ':' + end };
  });
  if (!page.complete && !page.notes) throw new Error('请增加 maxChars。');
  return page;
}

function tool(name, description, fields, required, run, readOnly = false) {
  const properties = { root, ...fields };
  const parameters = { type: 'object', properties, required: ['root', ...required], additionalProperties: false };
  return {
    name, title: description, description, parameters,
    ...(readOnly ? { annotations: { readOnlyHint: true } } : {}),
    async handler(args = {}) {
      try {
        for (const key of Object.keys(args)) {
          if (!Object.hasOwn(properties, key)) throw new Error('不接受参数：' + key);
        }
        for (const key of parameters.required) {
          if (!Object.hasOwn(args, key)) throw new Error('缺少参数：' + key);
        }
        const { root, ...rest } = args;
        for (const key of ['maxChars', 'pageSize']) {
          if (Object.hasOwn(rest, key) && (!Number.isInteger(rest[key]) || rest[key] < 1
            || rest[key] > properties[key].maximum)) throw new Error(key + ' 超出范围。');
        }
        if (typeof root !== 'string' || !path.isAbsolute(root)
          || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(root))) {
          throw new Error('每次调用须显式提供绝对工作区路径 root。');
        }
        if (fields.id && (typeof rest.id !== 'string' || !new RegExp(id.pattern).test(rest.id))) {
          throw new Error('无效的待办 ID。');
        }
        if (name === 'todo_patch' && !Object.keys(changes).some(key => Object.hasOwn(rest, key))) {
          throw new Error('至少提供一项修改。');
        }
        if (!readOnly) return await run(root, rest);
        return { status: 'saved', message: '已读取待办。', data: await run(root, rest) };
      } catch (error) {
        const data = readOnly ? {} : {
          id: args?.id ?? null, operation: name.slice(5), digestBefore: args?.expectedDigest ?? null,
          digestAfter: null, execution: 'not_executed', verification: 'not_required',
        };
        return { status: 'rejected', message: error.message, data };
      }
    },
  };
}

export function createTodoTools({ now } = {}) {
  return [
    tool('todo_list', '按原序分页列出待办摘要，核对 nextCursor、scanComplete 和诊断。', {
      status: { type: 'string', enum: ['all', 'pending', 'linked'], default: 'all' },
      pageSize: { type: 'integer', minimum: 1, maximum: 200, default: 50 }, ...pagination,
    }, [], listTodos, true),
    tool('todo_get', '读取待办详情及引用可用性，按 nextCursor 续读备注至 complete。',
      { id, ...pagination }, ['id'], getTodo, true),
    tool('todo_create', '追加待办，首次新增使用 absent，不接收引用。', {
      title, notes, expectedDigest: { ...expectedDigest, pattern: '^(?:absent|[a-f0-9]{64})$' },
    }, ['expectedDigest', 'title'], (root, args) => createTodo(root, args, 'agent', now)),
    tool('todo_patch', '仅更新传入的标题、备注或引用，不能删除条目。', {
      id, expectedDigest, ...changes,
    }, ['id', 'expectedDigest'], (root, args) => patchTodo(root, args, now)),
  ];
}
