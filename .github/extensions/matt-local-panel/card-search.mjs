// 检索的规范化与命中判定两端共用：浏览器与服务端都直接 import 这一份，不各自再抄一次。
// 模块里没有 IO、没有 DOM，因此可以在 node:test 中用纯数据结构断言。

// 「票号 / 状态 / 类型 / 归属」这类结构化头部字段行不是正文：预览把它渲染成表格，用户读到的不是句子。
const STRUCTURED_HEADER_FIELD = /^[ \t]*(?:\*\*)?(?:Type|Category|Status|Assignee|Blocked by|Label|Status 来源|类型|识别状态|进度|阻塞)(?:\*\*)?[ \t]*[:：]/i;
const HEADING = /^(#{1,6})[ \t]+/;
const FENCE = /^[ \t]*(```|~~~)/;
const BLOCKQUOTE = /^[ \t]*>/;
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/;
const TABLE_ROW = /^[ \t]*\|/;
const TABLE_DIVIDER = /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/;
const THEMATIC_BREAK = /^[ \t]*(?:[-*_][ \t]*){3,}$/;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;
// 链接只有可见文字算正文；href 与标题属性不参与命中。图片整体不是文字。
const LINK_TARGET = /!?\[([^\]]*)\]\([^)]*\)/g;

export function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// 输入按「逗号或空白」切词；空词条与全角逗号已由规范化处理，不另开分支。
export function splitSearchTerms(value) {
  return normalizeSearchText(value).split(/[\s,]+/).filter(Boolean);
}

// 纯数字词条是票号：按数值等价比较（01 ≡ 1），并且不再参与标题匹配。
export function isTicketNumberTerm(term) {
  return /^\d+$/.test(term);
}

export function ticketNumberValue(term) {
  return isTicketNumberTerm(term) ? Number(term) : null;
}

// 正文可见范围 = 预览里读得到的内容；目的是可搜性，不是字节级检索。
export function searchableMarkdownText(markdown) {
  const source = String(markdown ?? '')
    .replace(HTML_COMMENT, '')
    .replace(LINK_TARGET, '$1');
  const kept = [];
  let fence = null;
  for (const line of source.split(/\r?\n/)) {
    const fenceMatch = FENCE.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1] === fence) fence = null;
      else kept.push(line);
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      continue;
    }
    if (THEMATIC_BREAK.test(line) || TABLE_DIVIDER.test(line)) continue;
    if (STRUCTURED_HEADER_FIELD.test(line)) continue;
    kept.push(line
      .replace(HEADING, '')
      .replace(BLOCKQUOTE, '')
      .replace(LIST_ITEM, '')
      .replace(TABLE_ROW, '')
      .replace(/\|/g, ' '));
  }
  return normalizeSearchText(kept.join('\n'));
}

function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

// 一张卡片的命中数 = 每个词条在正文里的出现次数之和；数值之外不下发片段与偏移。
export function countBodyHits(text, terms) {
  const haystack = normalizeSearchText(text);
  return terms.reduce((total, term) => total + countOccurrences(haystack, term), 0);
}

// 文本筛选只匹配票号与标题：纯数字词条只比票号，其余词条按标题子串。
export function countHeaderHits(card, terms) {
  const ticketNumber = Number(card?.ticketNumber);
  const hasNumber = card?.ticketNumber !== null
    && card?.ticketNumber !== undefined
    && card?.ticketNumber !== ''
    && Number.isFinite(ticketNumber);
  const title = normalizeSearchText(card?.title);
  let hits = 0;
  for (const term of terms) {
    if (isTicketNumberTerm(term)) {
      if (hasNumber && Number(term) === ticketNumber) hits += 1;
      continue;
    }
    hits += countOccurrences(title, term);
  }
  return hits;
}

export function hasSearchTerms(terms) {
  return Array.isArray(terms) && terms.length > 0;
}
