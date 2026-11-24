export function promptTemplateText(configuration, id, fallback) {
  const overrides = configuration?.overrides;
  return overrides && Object.hasOwn(overrides, id) ? overrides[id] : fallback;
}

export function promptSharedSections(configuration, sections) {
  return Object.fromEntries(
    Object.entries(sections).map(([name, text]) => [
      name,
      promptTemplateText(configuration, `shared.${name}`, text),
    ]),
  );
}
