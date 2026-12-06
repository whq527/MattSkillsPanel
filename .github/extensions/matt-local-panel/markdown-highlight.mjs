// 预览内的高亮切分：只决定「哪几段字是命中」，DOM 由调用方写。
// 与 card-search.mjs 共用同一套规范化，保证「搜到的」与「标出来的」是同一批字。
// 本模块不读文件、不碰 DOM，因此可以在 node:test 里直接断言。
import { normalizeSearchText } from './card-search.mjs';

/**
 * 把一段正文切成命中 / 非命中片段。返回的 text 一律来自原文，空白与宽字符按原样保留，
 * 于是调用方拼回去就是同一份正文，不会因高亮而增减字符。
 *
 * 规范化会改变长度（两端裁空白、连续空白压成一个、全角折半角），直接按规范化下标切源文本会把
 * 标记落到错误的字上。因此逐字建立「规范化下标 → 原文下标」的映射，只标记映射完整且逐字等值的位置；
 * 宽度折叠这类「一个原文对应一个规范化字」的变形仍可标记，原文写的仍是原字。
 */
export function splitTextByTerms(text, terms) {
  const source = String(text ?? '');
  if (!source) return [];
  const active = Array.isArray(terms) ? terms.filter(Boolean) : [];
  if (!active.length) return [{ text: source, hit: false }];
  const chars = Array.from(source);
  let normalized = '';
  // starts[i] 是第 i 个字在规范化文本里的起点，对应不上（例如被折掉的空白）就是 -1。
  const starts = [];
  for (const char of chars) {
    const piece = normalizeSearchText(char);
    starts.push(piece ? normalized.length : -1);
    normalized += piece;
  }
  const hits = new Array(chars.length).fill(false);
  let matched = false;
  for (const term of active) {
    let at = normalized.indexOf(term);
    while (at >= 0) {
      // 词条必须落在一段连续、逐字对齐的映射上，否则宁可不标，也不标错位置。
      let from = starts.indexOf(at);
      let to = from;
      while (to >= 0 && to < chars.length && starts[to] >= 0 && starts[to] < at + term.length) to += 1;
      if (from >= 0 && to - from === term.length) {
        for (let i = from; i < to; i += 1) hits[i] = true;
        matched = true;
      }
      at = normalized.indexOf(term, at + 1);
    }
  }
  if (!matched) return [{ text: source, hit: false }];
  const segments = [];
  for (let i = 0; i < chars.length; i += 1) {
    const hit = hits[i];
    if (segments.length && segments.at(-1).hit === hit) segments.at(-1).text += chars[i];
    else segments.push({ text: chars[i], hit });
  }
  return segments;
}
