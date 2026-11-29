import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import { headerLines, withoutFencedCode } from './markdown.mjs';
import { UPDATED_FIELD_PATTERN } from './markdown.mjs';

const splitLines = (text) => String(text).split(/(?<=\n)/);
const lineText = (line) => line.endsWith('\n')
  ? line.slice(0, -1).replace(/\r$/, '')
  : line;
const lineEnding = (line) => line.endsWith('\r\n') ? '\r\n' : line.endsWith('\n') ? '\n' : '';

export function readDocument(buffer) {
  const decoded = Buffer.from(buffer).toString('utf8');
  const bom = decoded.startsWith('\uFEFF');
  const text = bom ? decoded.slice(1) : decoded;
  const eol = text.match(/\r\n|\n/)?.[0] || '\n';
  return { text, bom, eol };
}

export function writeDocument({ text, bom = false }) {
  return Buffer.from(`${bom ? '\uFEFF' : ''}${String(text)}`, 'utf8');
}

function lineViews(lines) {
  const markdown = lines.join('');
  const visible = withoutFencedCode(markdown).slice(0, lines.length);
  return { markdown, visible, header: headerLines(markdown) };
}

export function locateLine(lines, predicate, { withinHeaderOnly = false } = {}) {
  const { visible, header } = lineViews(lines);
  for (let index = 0; index < lines.length; index += 1) {
    if (withinHeaderOnly && index >= header.length) break;
    const match = predicate(visible[index] ?? '', index, lineText(lines[index]));
    if (match) return { index, match };
  }
  return null;
}

export function replaceVisibleField(lines, namePattern, value) {
  const pattern = new RegExp(String.raw`^([ \t]*(?:\*\*)?${namePattern}(?:\*\*)?[ \t]*[:：][ \t]*(?:\*\*)?[ \t]*)(.*?)(\s*)$`, 'i');
  const found = locateLine(lines, (line) => pattern.exec(line));
  if (!found) return null;
  const line = lineText(lines[found.index]);
  const match = pattern.exec(line);
  const prefix = match[1];
  const suffix = /[:：][ \t]*\*\*[ \t]*$/.test(prefix) && match[2].endsWith('**') ? '**' : '';
  const ending = lineEnding(lines[found.index]);
  lines[found.index] = `${prefix}${String(value)}${suffix}${match[3]}${ending}`;
  return found.index;
}

export function replaceMetadataField(lines, name, value) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(String.raw`^([ \t]*<!--[ \t]*${escaped}[ \t]*:[ \t]*)(.*?)([ \t]*-->[ \t]*)$`, 'i');
  const found = locateLine(lines, (line) => pattern.exec(line), { withinHeaderOnly: true });
  if (!found) return null;
  const line = lineText(lines[found.index]);
  const match = pattern.exec(line);
  const ending = lineEnding(lines[found.index]);
  lines[found.index] = `${match[1]}${String(value)}${match[3]}${ending}`;
  return found.index;
}

export function replaceHeading(lines, title) {
  const found = locateLine(lines, (line) => /^#[ \t]+(.+)$/.exec(line));
  if (!found) return null;
  const line = lineText(lines[found.index]);
  const match = /^(#[ \t]+)(.*)$/.exec(line);
  const numberPrefix = /^(\d{1,3}:[ \t]*)/.exec(match[2])?.[1] || '';
  const ending = lineEnding(lines[found.index]);
  lines[found.index] = `${match[1]}${numberPrefix}${String(title)}${ending}`;
  return found.index;
}

function preferredEol(lines) {
  for (const line of lines) {
    const ending = lineEnding(line);
    if (ending) return ending;
  }
  return '\n';
}

function ensureBlankSeparator(text, eol) {
  if (!text) return '';
  if (text.endsWith(`${eol}${eol}`)) return text;
  if (/(?:\r?\n)$/.test(text)) return `${text}${eol}`;
  return `${text}${eol}${eol}`;
}

export function appendComment(lines, { author, text, now = () => new Date() }) {
  const { visible } = lineViews(lines);
  const commentsHeading = visible.findLastIndex((line) => line.trim().toLowerCase() === '## comments');
  const eol = preferredEol(lines);
  const timestampValue = typeof now === 'function' ? now() : now;
  const timestamp = timestampValue instanceof Date
    ? timestampValue.toISOString()
    : new Date(timestampValue).toISOString();
  const safeText = String(text).replace(/\r\n|\r|\n/g, eol);
  const block = `### ${String(author)} — ${timestamp}${eol}${eol}${safeText}${eol}${eol}`;
  let content = lines.join('');
  if (commentsHeading < 0) {
    content = ensureBlankSeparator(content, eol);
    if (content) content += `## Comments${eol}`;
    else content = `## Comments${eol}`;
    content += eol;
  } else {
    content = ensureBlankSeparator(content, eol);
  }
  content += block;
  lines.splice(0, lines.length, ...splitLines(content));
  return { timestamp, block };
}

// 把时间字段写进文件头：已有就是原地改写（保留加粗、冒号样式、缩进与行尾）；
// 没有就插在可见字段区末尾——但列表型字段（`Blocked by:` 后跟 `- 路径`）要整块跳过，否则列表会被拆开。
export function replaceHeaderField(lines, namePattern, value, eol = '\n') {
  // 头部字段区＝标题之后、正文之前那种「一堆 key: value」的块；段落里的「注意：…」不算字段，遇到就停。
  const visible = withoutFencedCode(lines.join('')).slice(0, lines.length);
  // 行尾单独判断：结果行可能重复出现同样的文本，按内容找会找错位置。
  const locateLast = (predicate) => {
    for (let index = lines.length - 1; index >= 0; index -= 1) if (predicate(visible[index] ?? '')) return index;
    return -1;
  };
  const style = new RegExp(String.raw`^([ \t]*(?:\*\*)?${namePattern}(?:\*\*)?[ \t]*[:：][ \t]*(?:\*\*)?[ \t]*)(.*?)(\s*)$`, 'i');
  const existing = locateLast((line) => style.test(line));
  if (existing >= 0) {
    const match = style.exec(lineText(lines[existing]));
    lines[existing] = `${match[1]}${value}${match[3]}${lineEnding(lines[existing]) || eol}`;
    return existing;
  }
  let heading = -1;
  let last = -1;
  let inListBlock = false;
  let blankAfterField = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = visible[index] ?? '';
    if (/^[ \t]*(?:```|~~~)/.test(lineText(lines[index]))) break;
    if (/^#[ \t]+.+$/.test(line)) {
      if (heading >= 0) break;
      heading = index;
      inListBlock = false;
      continue;
    }
    if (heading < 0) continue;
    if (/^[ \t]*$/.test(line)) {
      if (last >= 0) blankAfterField += 1;
      if (blankAfterField >= 2) break;
      continue;
    }
    if (/^[ \t]*<!--.*-->[ \t]*$/.test(line)) continue;
    if (/^[ \t]*(?:[-*+][ \t]|\d+[.)][ \t])/.test(line)) {
      // 列表只有紧跟在空值字段后面才算字段的一部分；其余列表是正文。
      if (inListBlock) continue;
      break;
    }
    // 字段行只能有一层样式标记：`**Blocked by:**` 算字段，`**注意：** 说明` 是段落，不能当锚点。
    const fieldValue = /^[ \t]*(?:\*\*)?[^#\s:：*][^:：]*[:：][ \t]*(\*\*)?[ \t]*(.*?)\s*$/.exec(line);
    if (fieldValue && !(fieldValue[1] && fieldValue[2])) {
      last = index;
        // 空值字段后面跟的列表属于字段本身，时间要插在整块之后；`—` 只是占位符，等于空值。
        inListBlock = fieldValue[2] === '' || /^(?:—|–|-)$/.test(fieldValue[2]);
      blankAfterField = 0;
      continue;
    }
    break;
  }
  const at = last >= 0 ? last + 1 : heading + 1;
  if (at > 0 && !lines[at - 1].endsWith('\n')) lines[at - 1] += eol;
  lines.splice(at, 0, `Updated: ${value}${eol}`);
  return at;
}
export function splitHeaderAndBody(text) {
  const lines = splitLines(text);
  const visible = withoutFencedCode(String(text)).slice(0, lines.length);
  let headingCount = 0;
  let index = 0;
  for (; index < lines.length; index += 1) {
    const raw = lineText(lines[index]);
    if (/^[ \t]*(?:```|~~~)/.test(raw)) break;
    const line = visible[index] ?? '';
    if (/^[ \t]*$/.test(line)) continue;
    if (/^[ \t]*<!--.*-->[ \t]*$/.test(line)) continue;
    if (/^#[ \t]+.+$/.test(line) && headingCount === 0) {
      headingCount += 1;
      continue;
    }
    if (/^[ \t]*[^#\s:：][^:：]*[:：][ \t]*.*$/.test(line)) continue;
    break;
  }
  const headerText = lines.slice(0, index).join('');
  return { headerText, bodyText: lines.slice(index).join('') };
}

export async function atomicWrite(filePath, buffer) {
  const temporaryPath = `${filePath}.tmp-${randomBytes(4).toString('hex')}`;
  try {
    await fs.writeFile(temporaryPath, buffer, { flag: 'wx' });
    await fs.rename(temporaryPath, filePath);
  } catch (error) {
    try { await fs.rm(temporaryPath, { force: true }); } catch {}
    throw error;
  }
}
