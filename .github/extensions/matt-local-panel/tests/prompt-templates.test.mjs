import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  PROMPT_TEMPLATE_SET_VERSION,
  listPromptTemplates,
  loadPromptConfiguration,
  previewPromptTemplate,
  savePromptTemplate,
  validatePromptTemplate,
} from '../prompt-templates.mjs';
import { createPanelServer } from '../server.mjs';

async function createDirectory(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'matt-prompt-templates-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function postPanel(panel, endpoint, body = {}) {
  const origin = new URL(panel.url).origin;
  return fetch(`${origin}${endpoint}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('the template catalog covers each existing prompt entry and shared section', () => {
  const templates = listPromptTemplates();
  const ids = new Set(templates.map(({ id }) => id));
  for (const id of [
    'newWayfinder', 'newSpec', 'newBugWayfinder', 'setupRun',
    'tpl.diagnose', 'tpl.takeover', 'tpl.supplement', 'tpl.fix',
    'tpl.discuss', 'tpl.research', 'tpl.prototype', 'tpl.execute', 'tpl.implement',
    'specSplit', 'specExecute', 'specComplete', 'mapInspect', 'mapExecute', 'complete',
    'tpl.handoff1', 'tpl.handoff2', 'fixate',
    'shared.firstPrinciples', 'shared.investigation', 'shared.sharedTools',
    'shared.mapTicketAdvance', 'shared.mapTicketAdvanceOpening', 'shared.mapTicketAdvanceWrapUp',
  ]) assert.ok(ids.has(id), `missing prompt template ${id}`);
  assert.ok(templates.find(({ id }) => id === 'shared.firstPrinciples').usedBy.includes('新增需求 · 探索地图'));
});

test('template validation retains required markers and rejects unknown ones', () => {
  const template = listPromptTemplates().find(({ id }) => id === 'newWayfinder');
  assert.throws(
    () => validatePromptTemplate('newWayfinder', template.text.replace('{repo}', '')),
    /缺少必需占位符.*repo/,
  );
  assert.throws(
    () => validatePromptTemplate('newWayfinder', `${template.text}\n{unknown}`),
    /未知占位符.*unknown/,
  );
  assert.throws(
    () => validatePromptTemplate('newWayfinder', template.text.replace('{{shared:investigation}}', '')),
    /缺少必需共享片段.*investigation/,
  );
  const shared = listPromptTemplates().find(({ id }) => id === 'shared.firstPrinciples');
  assert.throws(
    () => validatePromptTemplate('shared.firstPrinciples', `${shared.text}\n{repo}`),
    /不适用于所有引用入口.*repo/,
  );
});

test('preview expands sample values and the current shared-section override', () => {
  const template = listPromptTemplates().find(({ id }) => id === 'newWayfinder');
  const text = previewPromptTemplate('newWayfinder', template.text, {
    overrides: { 'shared.firstPrinciples': '从自定义原则出发。' },
  });
  assert.match(text, /从自定义原则出发。/);
  assert.match(text, /C:\\example\\project/);
  assert.doesNotMatch(text, /\{\{shared:|\{repo\}/);
});

test('every bundled template and shared section previews without unresolved markers', () => {
  for (const template of listPromptTemplates()) {
    const text = previewPromptTemplate(template.id, template.text);
    assert.doesNotMatch(text, /\{\{shared:|\{[A-Za-z][A-Za-z0-9]*\}/, template.id);
  }
});

test('saving persists a validated override and reloading returns it', async (t) => {
  const directory = await createDirectory(t);
  const initial = await loadPromptConfiguration(directory);
  const template = listPromptTemplates(initial.config).find(({ id }) => id === 'newWayfinder');
  const customized = `${template.text}\n用户补充`;
  const saved = await savePromptTemplate(directory, template.id, customized);
  const loaded = await loadPromptConfiguration(directory);

  assert.equal(saved.overrides[template.id], customized);
  assert.equal(loaded.config.overrides[template.id], customized);
  assert.equal(loaded.config.templateSetVersion, PROMPT_TEMPLATE_SET_VERSION);
  assert.equal(await readFile(path.join(directory, 'prompt-templates.json'), 'utf8'), `${JSON.stringify(saved, null, 2)}\n`);
  assert.equal(loaded.notice, null);
});

test('concurrent saves to the extension store retain both template overrides', async (t) => {
  const directory = await createDirectory(t);
  const templates = listPromptTemplates();
  const entry = templates.find(({ id }) => id === 'newWayfinder');
  const setup = templates.find(({ id }) => id === 'setupRun');

  await Promise.all([
    savePromptTemplate(directory, entry.id, `${entry.text}\ncustom entry`),
    savePromptTemplate(directory, setup.id, `${setup.text}\ncustom setup`),
  ]);
  const loaded = await loadPromptConfiguration(directory);

  assert.match(loaded.config.overrides[entry.id], /custom entry$/);
  assert.match(loaded.config.overrides[setup.id], /custom setup$/);
});

test('changing the template-set version backs up the old config and resets overrides', async (t) => {
  const directory = await createDirectory(t);
  const template = listPromptTemplates().find(({ id }) => id === 'newWayfinder');
  const oldConfig = {
    templateSetVersion: PROMPT_TEMPLATE_SET_VERSION - 1,
    overrides: { [template.id]: template.text },
  };
  await writeFile(path.join(directory, 'prompt-templates.json'), `${JSON.stringify(oldConfig, null, 2)}\n`);

  const result = await loadPromptConfiguration(directory);
  const backupPath = result.notice.match(/备份：(.+)$/)?.[1];

  assert.ok(backupPath, result.notice);
  assert.equal(result.config.templateSetVersion, PROMPT_TEMPLATE_SET_VERSION);
  assert.deepEqual(result.config.overrides, {});
  assert.equal(await readFile(backupPath, 'utf8'), `${JSON.stringify(oldConfig, null, 2)}\n`);
});

test('a malformed saved config fails explicitly instead of falling back to defaults', async (t) => {
  const directory = await createDirectory(t);
  await writeFile(path.join(directory, 'prompt-templates.json'), '{not json');

  await assert.rejects(loadPromptConfiguration(directory), /不是有效 JSON/);
});

test('a rejected save leaves the last valid configuration untouched', async (t) => {
  const directory = await createDirectory(t);
  const initial = await loadPromptConfiguration(directory);
  const template = listPromptTemplates(initial.config).find(({ id }) => id === 'newWayfinder');
  await savePromptTemplate(directory, template.id, template.text);
  const filePath = path.join(directory, 'prompt-templates.json');
  const before = await readFile(filePath, 'utf8');

  await assert.rejects(
    savePromptTemplate(directory, template.id, template.text.replace('{repo}', '{missing}')),
    /未知占位符.*missing/,
  );

  assert.equal(await readFile(filePath, 'utf8'), before);
});

test('the HTTP editor previews without side effects and saves only under the extension directory', async (t) => {
  const extensionDirectory = await createDirectory(t);
  const workspaceDirectory = await createDirectory(t);
  const panel = await createPanelServer({ promptConfigDirectory: extensionDirectory });
  t.after(() => panel.close());
  const stalePanel = await createPanelServer({ promptConfigDirectory: extensionDirectory });
  t.after(() => stalePanel.close());

  const catalog = await (await fetch(new URL('/api/prompt-templates', panel.url))).json();
  assert.equal(catalog.filePath, path.resolve(extensionDirectory, 'prompt-templates.json'));
  const template = catalog.items.find(({ id }) => id === 'newWayfinder');
  const customized = template.text.replace('/wayfinder', '/custom-wayfinder');
  const previewResponse = await postPanel(panel, '/api/prompt-templates/preview', {
    id: template.id,
    text: customized,
  });
  const preview = await previewResponse.json();

  assert.equal(previewResponse.status, 200);
  assert.match(preview.text, /^\/custom-wayfinder/);
  await assert.rejects(readFile(path.join(extensionDirectory, 'prompt-templates.json')), { code: 'ENOENT' });

  const selected = await postPanel(panel, '/api/select-root', { root: workspaceDirectory });
  assert.equal(selected.status, 200);
  const saveResponse = await postPanel(panel, '/api/prompt-templates/save', {
    id: template.id,
    text: customized,
  });
  const saved = await saveResponse.json();

  assert.equal(saveResponse.status, 200);
  assert.equal(saved.config.overrides[template.id], customized);
  const refreshedConfig = await (await fetch(new URL('/api/prompt-template-config', stalePanel.url))).json();
  assert.equal(refreshedConfig.config.overrides[template.id], customized);
  const snapshot = await (await fetch(new URL('/api/session', panel.url))).json();
  assert.equal(snapshot.promptTemplates.overrides[template.id], customized);
  assert.equal(await readFile(path.join(extensionDirectory, 'prompt-templates.json'), 'utf8'), `${JSON.stringify(saved.config, null, 2)}\n`);
  await assert.rejects(readFile(path.join(workspaceDirectory, 'prompt-templates.json')), { code: 'ENOENT' });

  const beforeRejectedSave = await readFile(path.join(extensionDirectory, 'prompt-templates.json'), 'utf8');
  const rejectedSave = await postPanel(panel, '/api/prompt-templates/save', {
    id: template.id,
    text: `${customized}\n{unknown}`,
  });
  assert.equal(rejectedSave.status, 400);
  assert.equal(await readFile(path.join(extensionDirectory, 'prompt-templates.json'), 'utf8'), beforeRejectedSave);

  await panel.close();
  const reloadedPanel = await createPanelServer({ promptConfigDirectory: extensionDirectory });
  t.after(() => reloadedPanel.close());
  const reloaded = await (await fetch(new URL('/api/prompt-templates', reloadedPanel.url))).json();
  assert.equal(reloaded.config.overrides[template.id], customized);
});

test('the bundled template snapshot is documented as an initial source, not a sync-only mirror', async () => {
  const directory = fileURLToPath(new URL('..', import.meta.url));
  const header = (await readFile(path.join(directory, 'action-templates.mjs'), 'utf8'))
    .split('export const')[0];

  assert.match(header, /初始|初次|起初|一开始/, 'the header must say the snapshot is the initial state');
  assert.match(header, /按需|实际需要|需要时/, 'the header must allow changing defaults on demand');
  assert.match(header, /PROMPT_TEMPLATE_SET_VERSION/, 'the header must name the constant that gates saved configs');
  assert.doesNotMatch(header, /不要手改正文/, 'the header must not forbid editing the bundled defaults');

  // 只有 version 是无害的来源标注；template 是覆盖项的键，注释必须把两者分开说。
  assert.match(header, /template[^\n]{0,80}不能改名|不能改名[^\n]{0,80}template/,
    'the header must warn that template ids cannot be renamed');
});

// 这条断言的是行为而不是注释：模板标识一旦改名，已保存的覆盖项就再也认不回来。
test('a saved override cannot survive a renamed template id', async (t) => {
  const directory = await createDirectory(t);
  const stableId = 'tpl.diagnose';
  const text = listPromptTemplates().find(({ id }) => id === stableId).text;
  await writeFile(
    path.join(directory, 'prompt-templates.json'),
    `${JSON.stringify({ templateSetVersion: PROMPT_TEMPLATE_SET_VERSION, overrides: { [stableId]: text } }, null, 2)}\n`,
  );
  assert.equal((await loadPromptConfiguration(directory)).config.overrides[stableId], text);

  await writeFile(
    path.join(directory, 'prompt-templates.json'),
    `${JSON.stringify({ templateSetVersion: PROMPT_TEMPLATE_SET_VERSION, overrides: { 'tpl.renamed': text } }, null, 2)}\n`,
  );
  await assert.rejects(() => loadPromptConfiguration(directory), /未知提示词模板：tpl\.renamed/);
});
