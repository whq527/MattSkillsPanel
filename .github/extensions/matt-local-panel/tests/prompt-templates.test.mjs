import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildActionPrompt } from '../actions.mjs';
import { buildCopyPrompt } from '../prompts.mjs';
import {
  PROMPT_DEFAULTS_FILENAME,
  listPromptTemplates as getPromptTemplates,
  loadPromptConfiguration,
  previewPromptTemplate as previewWithConfiguration,
  savePromptTemplate,
  validatePromptTemplate as validateWithConfiguration,
} from '../prompt-templates.mjs';
import { createPanelServer } from '../server.mjs';

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));
const defaultPromptConfiguration = (await loadPromptConfiguration(extensionDirectory)).config;

// 测试数据目录固定在系统临时目录（os.tmpdir() 读取 TEMP）下，
// 套件结束即删除，绝不写进扩展安装目录。
const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

function listPromptTemplates(configuration = defaultPromptConfiguration) {
  return getPromptTemplates(configuration);
}

function validatePromptTemplate(id, text, configuration = defaultPromptConfiguration) {
  return validateWithConfiguration(id, text, configuration);
}

function previewPromptTemplate(id, text, configuration = defaultPromptConfiguration) {
  return previewWithConfiguration(id, text, configuration);
}

async function createDirectory(t, includeDefaults = true) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'matt-prompt-templates-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  if (includeDefaults) {
    await copyFile(
      path.join(extensionDirectory, PROMPT_DEFAULTS_FILENAME),
      path.join(directory, PROMPT_DEFAULTS_FILENAME),
    );
  }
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
    'tpl.grill', 'tpl.research', 'tpl.prototype', 'tpl.execute', 'tpl.implement', 'tpl.review', 'tpl.route',
    'specSupplement', 'specSplit', 'specExecute', 'mapInspect', 'mapExecute', 'complete',
    'tpl.handoff1', 'tpl.handoff2', 'fixate', 'checkup',
    'shared.firstPrinciples', 'shared.investigation', 'shared.sharedTools',
    'shared.mapTicketAdvance', 'shared.mapTicketAdvanceOpening', 'shared.mapTicketAdvanceWrapUp',
  ]) assert.ok(ids.has(id), `missing prompt template ${id}`);
  assert.ok(templates.find(({ id }) => id === 'shared.firstPrinciples').usedBy.includes('新增需求 · 探索地图'));
});

test('issue prompts use the local Matt MCP tool names and supported operations', () => {
  const templates = new Map(listPromptTemplates().map(({ id, text }) => [id, text]));
  const allText = [...templates.values()].join('\n');

  assert.doesNotMatch(allText, /deck_|\bdeck\b/i);
  for (const name of ['matt-issue_create', 'matt-issue_get', 'matt-issue_list', 'matt-issue_patch']) {
    assert.ok(allText.includes(name), `missing local MCP tool ${name}`);
  }
  for (const name of ['matt-panel_matt', 'issue_create', 'issue_get', 'issue_list', 'issue_patch']) {
    assert.ok(templates.get('shared.sharedTools').includes(name), `missing Antigravity MCP tool ${name} in sharedTools`);
    assert.ok(templates.get('setupRun').includes(name), `missing Antigravity MCP tool ${name} in setupRun`);
  }
  assert.match(templates.get('specSplit'), /kind="ticket".*ticketType="task"/);
  assert.match(templates.get('complete'), /status="closed".*工具没有 `close` 参数/);
  assert.equal(templates.get('complete').startsWith('/'), false);
  assert.match(templates.get('shared.sharedTools'), /没有 issue_report 工具/);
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
    ...defaultPromptConfiguration,
    overrides: { ...defaultPromptConfiguration.overrides, 'shared.firstPrinciples': '从自定义原则出发。' },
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
  assert.equal(loaded.config.templateSetVersion, defaultPromptConfiguration.templateSetVersion);
  assert.equal(await readFile(path.join(directory, 'prompt-templates.json'), 'utf8'), `${JSON.stringify({
    templateSetVersion: saved.templateSetVersion,
    overrides: saved.overrides,
  }, null, 2)}\n`);
  assert.equal(loaded.notice, null);
});

test('bundled JSON supplies the default prompt used by action generation', async (t) => {
  const directory = await createDirectory(t);
  const defaultsPath = path.join(extensionDirectory, PROMPT_DEFAULTS_FILENAME);
  const defaults = JSON.parse(await readFile(defaultsPath, 'utf8'));
  defaults.templates['tpl.implement'] = defaults.templates['tpl.implement'].replace('/implement', '/json-implement');
  defaults.shared.firstPrinciples = '来自默认 JSON 的共享片段。';
  await writeFile(path.join(directory, PROMPT_DEFAULTS_FILENAME), `${JSON.stringify(defaults, null, 2)}\n`);

  const panel = await createPanelServer({ dataDirectory: directory, promptConfigDirectory: directory });
  t.after(() => panel.close());
  const session = await (await fetch(new URL('/api/session', panel.url))).json();
  const catalog = await (await fetch(new URL('/api/prompt-templates', panel.url))).json();
  const action = buildActionPrompt({
    relativePath: '.scratch/demo/issues/01-example.md',
    kind: 'ticket',
    ticketType: 'task',
    status: 'ready-for-agent',
    labels: ['ready-for-agent'],
  }, session.promptTemplates);

  assert.ok(action.text.startsWith('/json-implement\n.scratch/demo/issues/01-example.md'));
  assert.match(action.text, /来自默认 JSON 的共享片段。/);
  assert.doesNotMatch(action.text, /\{\{shared:|\{[A-Za-z][A-Za-z0-9]*\}/);
  assert.equal(catalog.items.find(({ id }) => id === 'tpl.implement').text, defaults.templates['tpl.implement']);

  const customized = defaults.templates['tpl.implement'].replace('/json-implement', '/saved-json-override');
  const saveResponse = await postPanel(panel, '/api/prompt-templates/save', {
    id: 'tpl.implement',
    text: customized,
  });
  assert.equal(saveResponse.status, 200);
  const savedSession = await (await fetch(new URL('/api/session', panel.url))).json();
  const savedAction = buildActionPrompt({
    relativePath: '.scratch/demo/issues/01-example.md',
    kind: 'ticket',
    ticketType: 'task',
    status: 'ready-for-agent',
    labels: ['ready-for-agent'],
  }, savedSession.promptTemplates);
  assert.ok(savedAction.text.startsWith('/saved-json-override\n.scratch/demo/issues/01-example.md'));
});

test('panel startup fails explicitly when bundled default prompt data is missing', async (t) => {
  const directory = await createDirectory(t, false);
  let panel;
  let startupError;
  try {
    panel = await createPanelServer({ dataDirectory: directory, promptConfigDirectory: directory });
  } catch (error) {
    startupError = error;
  }
  await panel?.close();
  assert.match(startupError?.message ?? 'panel unexpectedly started', /读取默认提示词数据失败/);
});

test('malformed bundled default prompt data fails explicitly', async (t) => {
  const directory = await createDirectory(t, false);
  await writeFile(path.join(directory, PROMPT_DEFAULTS_FILENAME), '{not json');
  await assert.rejects(loadPromptConfiguration(directory), /默认提示词数据不是有效 JSON/);
});

test('incomplete bundled default prompt data fails explicitly', async (t) => {
  const directory = await createDirectory(t, false);
  const defaults = JSON.parse(await readFile(path.join(extensionDirectory, PROMPT_DEFAULTS_FILENAME), 'utf8'));
  delete defaults.templates['tpl.implement'];
  await writeFile(path.join(directory, PROMPT_DEFAULTS_FILENAME), `${JSON.stringify(defaults, null, 2)}\n`);
  await assert.rejects(loadPromptConfiguration(directory), /默认提示词数据标识不匹配/);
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
  const defaultsPath = path.join(directory, PROMPT_DEFAULTS_FILENAME);
  const defaults = JSON.parse(await readFile(defaultsPath, 'utf8'));
  const oldConfig = {
    templateSetVersion: defaults.templateSetVersion,
    overrides: { [template.id]: template.text },
  };
  defaults.templateSetVersion += 1;
  await writeFile(defaultsPath, `${JSON.stringify(defaults, null, 2)}\n`);
  await writeFile(path.join(directory, 'prompt-templates.json'), `${JSON.stringify(oldConfig, null, 2)}\n`);

  const result = await loadPromptConfiguration(directory);
  const backupPath = result.notice.match(/备份：(.+)$/)?.[1];

  assert.ok(backupPath, result.notice);
  assert.equal(result.config.templateSetVersion, defaults.templateSetVersion);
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
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory, promptConfigDirectory: extensionDirectory });
  t.after(() => panel.close());
  const stalePanel = await createPanelServer({ dataDirectory: suiteDataDirectory, promptConfigDirectory: extensionDirectory });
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
  assert.equal(await readFile(path.join(extensionDirectory, 'prompt-templates.json'), 'utf8'), `${JSON.stringify({
    templateSetVersion: saved.config.templateSetVersion,
    overrides: saved.config.overrides,
  }, null, 2)}\n`);
  await assert.rejects(readFile(path.join(workspaceDirectory, 'prompt-templates.json')), { code: 'ENOENT' });

  const beforeRejectedSave = await readFile(path.join(extensionDirectory, 'prompt-templates.json'), 'utf8');
  const rejectedSave = await postPanel(panel, '/api/prompt-templates/save', {
    id: template.id,
    text: `${customized}\n{unknown}`,
  });
  assert.equal(rejectedSave.status, 400);
  assert.equal(await readFile(path.join(extensionDirectory, 'prompt-templates.json'), 'utf8'), beforeRejectedSave);

  await panel.close();
  const reloadedPanel = await createPanelServer({ dataDirectory: suiteDataDirectory, promptConfigDirectory: extensionDirectory });
  t.after(() => reloadedPanel.close());
  const reloaded = await (await fetch(new URL('/api/prompt-templates', reloadedPanel.url))).json();
  assert.equal(reloaded.config.overrides[template.id], customized);
  assert.match(buildCopyPrompt('newWayfinder', 'E:\\demo', reloaded.config), /^\/custom-wayfinder/);
});

test('template bodies are bundled as JSON while code keeps stable template keys', async () => {
  const actionMetadata = await readFile(path.join(extensionDirectory, 'action-templates.mjs'), 'utf8');
  const copyMetadata = await readFile(path.join(extensionDirectory, 'prompts.mjs'), 'utf8');
  const defaults = JSON.parse(await readFile(path.join(extensionDirectory, PROMPT_DEFAULTS_FILENAME), 'utf8'));

  assert.match(actionMetadata, /Stable template keys/);
  assert.match(actionMetadata, /template: 'tpl\.implement'/);
  assert.doesNotMatch(actionMetadata, /\btext\s*:/);
  assert.ok(defaults.templates['tpl.implement']);
  assert.ok(defaults.shared.firstPrinciples);
  assert.doesNotMatch(copyMetadata, /按 \/implement 技能实施这张票/);
  assert.doesNotMatch(copyMetadata, /从第一性原理出发/);
});

// 这条断言的是行为而不是注释：模板标识一旦改名，已保存的覆盖项就再也认不回来。
test('a saved override cannot survive a renamed template id', async (t) => {
  const directory = await createDirectory(t);
  const stableId = 'tpl.diagnose';
  const text = listPromptTemplates().find(({ id }) => id === stableId).text;
  await writeFile(
    path.join(directory, 'prompt-templates.json'),
    `${JSON.stringify({ templateSetVersion: defaultPromptConfiguration.templateSetVersion, overrides: { [stableId]: text } }, null, 2)}\n`,
  );
  assert.equal((await loadPromptConfiguration(directory)).config.overrides[stableId], text);

  await writeFile(
    path.join(directory, 'prompt-templates.json'),
    `${JSON.stringify({ templateSetVersion: defaultPromptConfiguration.templateSetVersion, overrides: { 'tpl.renamed': text } }, null, 2)}\n`,
  );
  await assert.rejects(() => loadPromptConfiguration(directory), /未知提示词模板：tpl\.renamed/);
});
