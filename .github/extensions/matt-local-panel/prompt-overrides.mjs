export function promptTemplateText(configuration, id) {
  const overrides = configuration?.overrides;
  const isOverride = overrides && Object.hasOwn(overrides, id);
  const sectionName = id.startsWith('shared.') ? id.slice('shared.'.length) : null;
  const fallback = sectionName
    ? configuration?.shared?.[sectionName]
    : configuration?.templates?.[id];
  const text = isOverride ? overrides[id] : fallback;
  if (typeof text !== 'string') {
    throw new Error(`默认提示词数据缺少有效正文：${id}`);
  }
  return text;
}

export function promptSharedSections(configuration) {
  const sections = configuration?.shared;
  if (!sections || typeof sections !== 'object' || Array.isArray(sections)) {
    throw new Error('默认提示词数据缺少共享片段。');
  }
  return Object.fromEntries(
    Object.entries(sections).map(([name, text]) => [
      name,
      promptTemplateText(configuration, `shared.${name}`),
    ]),
  );
}
