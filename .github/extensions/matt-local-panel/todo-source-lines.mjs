// 待办清单物理行：解析器与异常原文视图共用，保证诊断行号、高亮行与源行编号一致。
// 无 Node 依赖，浏览器与测试共用。start/end 与解析器切片使用同一源文本偏移，BOM 不计入正文。
export function splitTodoSourceLines(text) {
  const source = typeof text === 'string' ? text : '';
  const lines = [];
  let number = 0;
  for (const match of source.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)) {
    if (!match[0]) break;
    number += 1;
    const raw = match[0];
    const content = raw.replace(/[\r\n]+$/, '');
    const bom = number === 1 && content.startsWith('\uFEFF');
    lines.push({
      number,
      start: match.index + (bom ? 1 : 0),
      end: match.index + raw.length,
      text: bom ? content.slice(1) : content,
    });
  }
  return lines;
}
