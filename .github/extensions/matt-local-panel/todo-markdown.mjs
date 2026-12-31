import { randomBytes } from 'node:crypto';
import { splitTodoSourceLines } from './todo-source-lines.mjs';

const END = '<!-- todo:end -->';
const ID = /^[a-f0-9]{12}$/;
export function validRef(value) {
  return typeof value === 'string' && value === value.trim() && value.startsWith('.scratch/')
    && !/[\\:\x00-\x1f]/.test(value) && value.split('/').every(p => p && p !== '.' && p !== '..');
}
const utc = value => /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 19) === value.slice(0, 19);

function titleValue(title) {
  if (typeof title !== 'string' || !title.trim() || /[\r\n]/.test(title)) throw new Error('标题须为非空单行。');
  return title.trim();
}

function notesValue(notes, eol) {
  if (typeof notes !== 'string') throw new Error('备注须为字符串。');
  return notes.replace(/\r\n?|\n/g, eol);
}

function* visibleLines(text) {
  let fence;
  for (const row of splitTodoSourceLines(text)) {
    const { start, end, number, text: raw } = row;
    if (fence) {
      if (fence.test(raw)) fence = null;
      continue;
    }
    const opener = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(raw);
    if (opener && !(opener[1][0] === '`' && opener[2].includes('`'))) {
      fence = new RegExp('^ {0,3}' + opener[1][0] + '{' + opener[1].length + ',}[ \\t]*$');
      continue;
    }
    yield { start, end, raw, line: number };
  }
}

// Keep source offsets separate from the item returned to callers.
export function parseTodos(text) {
  const diagnostics = [];
  const records = [];
  const ids = new Map();
  let current;
  let heading;
  const outsideFields = new Set();
  let line = 0;
  function report(message, at = line, record = current) {
    diagnostics.push({ line: at, message });
    if (record) record.invalid = true;
  }
  for (const row of visibleLines(text)) {
    const { raw, start, end } = row;
    line = row.line;
    if (!current && /^##[ \t]+/.test(raw)) {
      heading = line;
      outsideFields.clear();
    }
    if (!current && heading) {
      const key = /^(Source|Created|Updated)[ \t]*:/.exec(raw)?.[1];
      if (key) outsideFields.add(key);
      if (outsideFields.size === 3) {
        report('条目缺少 ID', heading);
        heading = null;
      }
    }
    if (/^##[ \t]+\[/.test(raw)) {
      heading = null;
      if (current) report('缺少结束标记', current.line);
      const [, id, title] = /^##[ \t]+\[([^\]]*)\][ \t]+(.*)$/.exec(raw) ?? [];
      current = { start, line, fields: {}, refs: [], item: { id, title: title?.trim(), refs: [] } };
      if (!ID.test(id) || !title?.trim()) report('缺少或非法的 ID / 标题');
      else if (ids.has(id)) {
        const first = ids.get(id);
        report('重复 ID', first.line, first);
        report('重复 ID');
      } else ids.set(id, current);
      current.titleStart = start + raw.indexOf(title?.trim() ?? '', raw.indexOf(']') + 1);
      current.titleEnd = start + raw.trimEnd().length;
      continue;
    }
    if (raw.trim() === END) {
      if (!current) { report('缺少条目标题或 ID'); continue; }
      const { item, fields, notesHeader } = current;
      for (const key of ['Source', 'Created', 'Updated']) {
        if (!fields[key]) report('缺少 ' + key, current.line);
      }
      item.source = fields.Source?.value;
      item.createdAt = fields.Created?.value;
      item.updatedAt = fields.Updated?.value;
      item.status = item.refs.length ? 'linked' : 'pending';
      item.notes = '';
      if (notesHeader) {
        const block = text.slice(notesHeader.end, start);
        const leading = /^(?:\r\n|\r|\n)/.exec(block)?.[0] ?? '';
        item.notes = block.slice(leading.length).replace(/(?:\r\n|\r|\n){1,2}$/, '');
        current.notesStart = notesHeader.end + leading.length;
      }
      current.marker = start;
      current.end = end;
      records.push(current);
      current = null;
      continue;
    }
    if (!current || current.notesHeader) continue;
    if (/^###[ \t]+备注[ \t]*$/.test(raw)) {
      current.notesHeader = { start, end };
      continue;
    }
    const field = /^(Source|Created|Updated|Ref)[ \t]*:[ \t]*(.*)$/.exec(raw);
    if (!field) continue;
    const key = field[1];
    const value = field[2].trim();
    if (key === 'Ref') {
      if (!validRef(value)) report('非法引用路径');
      current.refs.push({ start, end, value });
      if (!current.item.refs.includes(value)) current.item.refs.push(value);
    } else {
      if (current.fields[key]) report('重复 ' + key);
      if (key === 'Source' ? !['manual', 'agent'].includes(value) : !utc(value)) report('非法 ' + key);
      current.fields[key] = { start: start + raw.indexOf(value, raw.indexOf(':') + 1), end, value };
    }
  }
  if (current) report('缺少结束标记', current.line);
  return { diagnostics, records: records.filter(record => !record.invalid) };
}

export function appendTodo(text, records, { title, notes = '' }, source, time) {
  const eol = /\r\n?|\n/.exec(text)?.[0] ?? '\r\n';
  let id;
  do { id = randomBytes(6).toString('hex'); } while (records.some(r => r.item.id === id));
  const prefix = text.replace(/^\uFEFF/, '') ? text : text + '# 待办清单' + eol;
  const item = { id, title: titleValue(title), source, createdAt: time, updatedAt: time,
    notes: notesValue(notes, eol), refs: [], status: 'pending' };
  const lines = [`## [${id}] ${item.title}`, '', 'Source: ' + source, 'Created: ' + time, 'Updated: ' + time, ''];
  if (item.notes) lines.push('### 备注', '', item.notes, '');
  lines.push(END, '');
  return { item, text: prefix + (prefix.endsWith(eol) ? eol : eol + eol) + lines.join(eol) };
}

export function editTodo(text, record, args, now) {
  const eol = /\r\n?|\n/.exec(text)?.[0] ?? '\r\n';
  const item = { ...record.item };
  const edits = [];
  const removed = new Set(args.removeRefs);
  const additions = [...new Set(args.addRefs)].filter(ref => !item.refs.includes(ref));
  const kept = item.refs.filter(ref => !removed.has(ref));
  for (const ref of record.refs) {
    if (removed.has(ref.value)) edits.push([ref.start, ref.end, '']);
  }
  if (additions.length) {
    const at = Math.max(...Object.values(record.fields).map(f => f.end), record.refs.at(-1)?.end ?? 0);
    edits.push([at, at, additions.map(ref => 'Ref: ' + ref + eol).join('')]);
  }
  item.refs = [...kept, ...additions];
  item.status = item.refs.length ? 'linked' : 'pending';
  if (args.title !== undefined && titleValue(args.title) !== item.title) {
    item.title = titleValue(args.title);
    edits.push([record.titleStart, record.titleEnd, item.title]);
  }
  if (args.notes !== undefined && notesValue(args.notes, eol) !== item.notes) {
    item.notes = notesValue(args.notes, eol);
    if (!record.notesHeader) {
      edits.unshift([record.marker, record.marker, ['### 备注', '', item.notes, '', ''].join(eol)]);
    } else {
      // 紧凑手写格式可能缺少分隔空行。仅补足解析器会消费的换行，保留备注自身的首尾换行。
      const start = record.notesStart;
      const end = start + record.item.notes.length;
      const prefix = start === record.notesHeader.end && item.notes.startsWith(eol) ? eol : '';
      const trailing = text.slice(end, record.marker).match(/\r\n|\r|\n/g)?.length ?? 0;
      const required = !item.notes ? 0 : item.notes.endsWith(eol) ? 2 : 1;
      const suffix = eol.repeat(Math.max(0, required - trailing));
      edits.push([start, end, prefix + item.notes + suffix]);
    }
  }
  if (!edits.length) return { item, text };
  item.updatedAt = now().toISOString();
  const updated = record.fields.Updated;
  edits.push([updated.start, updated.start + updated.value.length, item.updatedAt]);
  for (const [start, end, replacement] of edits.sort(([a], [b]) => b - a)) {
    text = text.slice(0, start) + replacement + text.slice(end);
  }
  return { item, text };
}
