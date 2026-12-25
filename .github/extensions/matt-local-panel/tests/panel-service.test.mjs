import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { createPanelService, openWorkspaceDirectory, scanWorkspace } from '../panel-service.mjs';
import {
  DATA_DIRECTORY_ENV_VAR,
  resolvePanelDataDirectory,
} from '../data-directory.mjs';
import {
  DEFAULT_UI_PREFERENCES,
  UI_PREFERENCES_FILENAME,
  loadUiPreferences,
  saveUiPreferences,
} from '../ui-preferences.mjs';

async function createTempDir(t, prefix) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('resolvePanelDataDirectory follows env override > explicit option > fallback directory', async (t) => {
  const fallback = await createTempDir(t, 'matt-data-fallback-');
  const explicit = await createTempDir(t, 'matt-data-explicit-');
  const envDir = await createTempDir(t, 'matt-data-env-');

  assert.equal(
    resolvePanelDataDirectory({ fallbackDirectory: fallback, env: {} }),
    path.resolve(fallback),
  );
  assert.equal(
    resolvePanelDataDirectory({ dataDirectory: explicit, fallbackDirectory: fallback, env: {} }),
    path.resolve(explicit),
  );
  assert.equal(
    resolvePanelDataDirectory({
      dataDirectory: explicit,
      fallbackDirectory: fallback,
      env: { [DATA_DIRECTORY_ENV_VAR]: `  ${envDir}  ` },
    }),
    path.resolve(envDir),
  );
  assert.equal(
    resolvePanelDataDirectory({
      dataDirectory: explicit,
      fallbackDirectory: fallback,
      env: { [DATA_DIRECTORY_ENV_VAR]: '   ' },
    }),
    path.resolve(explicit),
  );
  assert.throws(
    () => resolvePanelDataDirectory({ dataDirectory: '   ', fallbackDirectory: fallback, env: {} }),
    TypeError,
  );
  assert.throws(
    () => resolvePanelDataDirectory({ dataDirectory: 123, fallbackDirectory: fallback, env: {} }),
    TypeError,
  );
});

test('Codex data validation rejects a not-yet-created path through a junction into its install cache', async (t) => {
  if (process.platform !== 'win32') return t.skip('junction containment is Windows-specific');
  const base = await createTempDir(t, 'matt-codex-junction-');
  const cache = path.join(base, 'cache');
  const junction = path.join(base, 'outside-link');
  await mkdir(cache);
  try { await symlink(cache, junction, 'junction'); }
  catch (error) {
    if (error?.code === 'EPERM' || error?.code === 'EACCES') return t.skip('junction creation is not permitted in this environment');
    throw error;
  }
  const requestedData = path.join(junction, 'new-data');
  await assert.rejects(createPanelService({ dataDirectory: requestedData, codexInstallDirectory: cache, env: {} }), /independent|安装目录/);
  await assert.rejects(stat(path.join(cache, 'new-data')), { code: 'ENOENT' });
});

test('Codex stores panel state outside other cache versions and the selected project', async (t) => {
  const base = await createTempDir(t, 'matt-codex-data-boundary-');
  const plugin = path.join(base, 'plugins', 'cache', 'market', 'matt-panel');
  const install = path.join(plugin, '0.7.1');
  const sibling = path.join(plugin, '0.7.0', 'panel-data');
  const workspace = path.join(base, 'project');
  await Promise.all([mkdir(install, { recursive: true }), mkdir(workspace, { recursive: true })]);
  await assert.rejects(createPanelService({ dataDirectory: sibling, codexInstallDirectory: install, env: {} }), /安装目录/);
  await assert.rejects(stat(sibling), { code: 'ENOENT' });

  const service = await createPanelService({
    dataDirectory: path.join(workspace, 'state'),
    codexInstallDirectory: install,
    env: {},
  });
  t.after(() => service.dispose());
  await assert.rejects(service.selectRoot(workspace, 'view'), /独立于当前项目/);
  await assert.rejects(stat(path.join(workspace, 'state', 'recent-workspaces.json')), { code: 'ENOENT' });
});

test('ui-preferences loads defaults, persists partial and concurrent updates, rejects invalid input, and recovers from corrupt JSON', async (t) => {
  const baseDir = await createTempDir(t, 'matt-ui-prefs-');
  const nestedDir = path.join(baseDir, 'nested', 'plugin-data');

  // Missing file returns defaults without creating files.
  assert.deepEqual(await loadUiPreferences(nestedDir), DEFAULT_UI_PREFERENCES);

  // Partial update creates directory and retains untouched defaults.
  const afterTheme = await saveUiPreferences(nestedDir, { theme: 'dark' });
  assert.deepEqual(afterTheme, { ...DEFAULT_UI_PREFERENCES, theme: 'dark' });

  // Concurrent updates preserve both fields.
  await Promise.all([
    saveUiPreferences(nestedDir, { baseFontSize: 16 }),
    saveUiPreferences(nestedDir, { cardTitleFontSize: 15, cardLabelFontSize: 12 }),
  ]);
  const loaded = await loadUiPreferences(nestedDir);
  assert.deepEqual(loaded, {
    theme: 'dark',
    baseFontSize: 16,
    cardTitleFontSize: 15,
    cardLabelFontSize: 12,
  });

  // Invalid values are rejected and do not clobber existing persisted preferences.
  const prefsPath = path.join(nestedDir, UI_PREFERENCES_FILENAME);
  const beforeInvalid = await readFile(prefsPath, 'utf8');
  await assert.rejects(() => saveUiPreferences(nestedDir, { theme: 'sepia' }), /外观风格/);
  await assert.rejects(() => saveUiPreferences(nestedDir, { baseFontSize: 99 }), /整体文字/);
  await assert.rejects(() => saveUiPreferences(nestedDir, { cardTitleFontSize: 13.5 }), /卡片标题/);
  await assert.rejects(() => saveUiPreferences(nestedDir, { cardLabelFontSize: 4 }), /卡片标签/);
  await assert.rejects(() => saveUiPreferences(nestedDir, { unknownKey: 1 }), /不支持的界面偏好/);
  assert.equal(await readFile(prefsPath, 'utf8'), beforeInvalid);

  // Corrupt JSON on disk safely falls back to defaults.
  await writeFile(prefsPath, '{corrupt json', 'utf8');
  assert.deepEqual(await loadUiPreferences(nestedDir), DEFAULT_UI_PREFERENCES);
});

import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PROMPT_CONFIGURATION_FILENAME, PROMPT_DEFAULTS_FILENAME } from '../prompt-templates.mjs';

// 测试数据目录固定在系统临时目录（os.tmpdir() 读取 TEMP）下，
// 套件结束即删除，绝不写进扩展安装目录。
const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));
import { RECENT_WORKSPACES_FILENAME } from '../recent-workspaces.mjs';

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));

async function createSampleWorkspace(t, prefix, { feature = 'demo', title = 'Sample', body = 'default body', handoff } = {}) {
  const root = await createTempDir(t, prefix);
  await mkdir(path.join(root, '.scratch', feature, 'issues'), { recursive: true });
  await writeFile(path.join(root, '.scratch', feature, 'spec.md'), `# ${feature}\n\nStatus: open\n\nSpec text.\n`, 'utf8');
  await writeFile(
    path.join(root, '.scratch', feature, 'issues', '01-task.md'),
    `# 1: ${title}\n\nType: task\nStatus: ready-for-agent\n\n${body}\n`,
    'utf8',
  );
  if (handoff) {
    await mkdir(path.join(root, '.scratch', 'handoff'), { recursive: true });
    await writeFile(path.join(root, '.scratch', 'handoff', `20261202-120000-001-${feature}.md`), handoff, 'utf8');
  }
  return root;
}

async function fileExists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

test('createPanelService exposes all core panel operations without HTTP transport', async (t) => {
  const root = await createSampleWorkspace(t, 'matt-svc-ws-', {
    feature: 'core',
    title: 'Core Ticket',
    body: 'initial-needle',
    handoff: '# Latest handoff\n',
  });
  const dataDir = await createTempDir(t, 'matt-svc-data-');
  const openedDirs = [];
  const openedFiles = [];

  const service = await createPanelService({
    sessionWorkingDirectory: root,
    dataDirectory: dataDir,
    env: {},
    openDirectory: async (dir) => { openedDirs.push(dir); },
    openFile: async (filePath) => { openedFiles.push(filePath); },
  });
  t.after(() => service.dispose());

  // Session & scan
  const session = await service.getSession();
  assert.equal(session.root, root);
  assert.equal(session.workspaceSource, 'automatic');
  assert.equal(session.tickets.length, 1);
  const ticketId = session.tickets[0].id;

  // Read updates body cache and search observes updated body
  const beforeSearch = await service.search('updated-needle');
  assert.equal(beforeSearch.totalHits, 0);

  await writeFile(
    path.join(root, '.scratch', 'core', 'issues', '01-task.md'),
    '# 1: Core Ticket\n\nType: task\nStatus: ready-for-agent\n\nupdated-needle\n',
    'utf8',
  );
  const readResult = await service.readObject(ticketId);
  assert.match(readResult.markdown, /updated-needle/);
  const afterSearch = await service.search('updated-needle');
  assert.equal(afterSearch.totalHits, 1);
  assert.equal(afterSearch.hits[ticketId], 1);

  // Directories, handoff, openWorkspace, openFile, resolveSafeFilePath
  const listing = await service.listDirectories(root);
  assert.equal(listing.path, root);
  const handoff = await service.getHandoff();
  assert.equal(handoff.file, '20261202-120000-001-core.md');
  const openDirResult = await service.openWorkspace();
  assert.equal(openDirResult.requested, true);
  assert.deepEqual(openedDirs, [root]);
  const safePath = await service.resolveSafeFilePath(ticketId);
  assert.ok(safePath.filePath.startsWith(root));
  const openFileResult = await service.openFile(ticketId);
  assert.equal(openFileResult.requested, true);
  assert.equal(openedFiles.length, 1);

  // Skills catalog & bilingual detail
  const skills = await service.listSkills();
  assert.ok(skills.skills.length > 0);
  assert.deepEqual(
    skills.environment,
    { skillsDirectory: null, provenance: 'unknown', installed: null },
    '未配置探测目录且宿主不是插件入口时，技能列表带未知环境信封',
  );
  const detail = await service.getSkillDetail(skills.skills[0].name, 'zh');
  assert.ok(detail.body.length > 0);

  // Prompt templates preview & save into dataDirectory (not extension or workspace)
  const templates = await service.getPromptTemplates();
  assert.equal(templates.filePath, path.resolve(dataDir, PROMPT_CONFIGURATION_FILENAME));
  const targetTemplate = templates.items.find(({ id }) => id === 'newWayfinder');
  const customized = `${targetTemplate.text}\n服务层自定义`;
  const preview = await service.previewPromptTemplate(targetTemplate.id, customized);
  assert.match(preview.text, /服务层自定义/);
  const savedTemplate = await service.savePromptTemplate(targetTemplate.id, customized);
  assert.equal(savedTemplate.config.overrides[targetTemplate.id], customized);

  // Recent workspaces record & remove
  const selected = await service.selectRoot(root, 'tab-core');
  assert.ok(selected.recentWorkspaces.includes(root));
  const recentAfterSelect = await service.listRecentWorkspaces();
  assert.ok(recentAfterSelect.workspaces.includes(root));
  // 移除/保存/恢复默认在服务层同样必须带视图实例标识，缺失或空白是 400 且不改状态。
  for (const [label, call] of [
    ['removeRecentWorkspace', () => service.removeRecentWorkspace(root)],
    ['saveProjectOrder', () => service.saveProjectOrder([root])],
    ['resetProjectOrder', () => service.resetProjectOrder()],
  ]) {
    await assert.rejects(call, (error) => error.status === 400, `${label} 缺少实例标识为 400`);
  }
  const recentAfterRemove = await service.removeRecentWorkspace(root, 'tab-core');
  assert.equal(recentAfterRemove.workspaces.includes(root), false);
  assert.deepEqual(recentAfterRemove.projectOrder, [selected.root], '默认实例的当前项目被移除后仍留在候选与原位');

  // UI preferences read & write
  assert.deepEqual(await service.getUiPreferences(), DEFAULT_UI_PREFERENCES);
  const savedPrefs = await service.saveUiPreferences({ theme: 'light', baseFontSize: 16 });
  assert.deepEqual(savedPrefs, { ...DEFAULT_UI_PREFERENCES, theme: 'light', baseFontSize: 16 });
  assert.deepEqual(await service.getUiPreferences(), savedPrefs);
});

test('multi-instance isolation and idle eviction reclaim stale instances without affecting active or default instances', async (t) => {
  const rootA = await createSampleWorkspace(t, 'matt-iso-a-', { feature: 'fa', body: 'alpha-only' });
  const rootB = await createSampleWorkspace(t, 'matt-iso-b-', { feature: 'fb', body: 'beta-only' });
  const dataDir = await createTempDir(t, 'matt-iso-data-');

  let currentTime = 1_000_000;
  const service = await createPanelService({
    sessionWorkingDirectory: rootA,
    dataDirectory: dataDir,
    env: {},
    idleInstanceTtlMs: 60_000,
    idleSweepIntervalMs: 0,
    now: () => currentTime,
  });
  t.after(() => service.dispose());

  await service.selectRoot(rootA, 'view-active');
  await service.selectRoot(rootB, 'view-idle');

  // Both instances hold isolated caches.
  assert.equal((await service.search('alpha-only', undefined, 'view-active')).totalHits, 1);
  assert.equal((await service.search('alpha-only', undefined, 'view-idle')).totalHits, 0);
  assert.equal((await service.search('beta-only', undefined, 'view-idle')).totalHits, 1);

  // Advance 40s and touch view-active only.
  currentTime += 40_000;
  assert.equal((await service.refresh('view-active')).root, rootA);

  // Advance another 30s (view-idle idle 70s > 60s TTL; view-active idle 30s < 60s TTL).
  currentTime += 30_000;
  assert.equal((await service.refresh('view-active')).root, rootA);

  await assert.rejects(
    () => service.refresh('view-idle'),
    (error) => error && error.status === 409 && error.code === 'INSTANCE_EXPIRED',
  );

  // Default instance is never evicted by idle timeout.
  currentTime += 500_000;
  assert.equal((await service.refresh()).root, rootA);

  // Explicit release still works and reports false on repeat.
  await service.selectRoot(rootB, 'view-manual');
  assert.deepEqual(service.releaseInstance('view-manual'), { released: true });
  assert.deepEqual(service.releaseInstance('view-manual'), { released: false });
  await assert.rejects(
    () => service.search('beta-only', undefined, 'view-manual'),
    (error) => error && error.status === 409 && error.code === 'INSTANCE_EXPIRED',
  );
});

test('custom dataDirectory and MATT_PANEL_DATA_DIR isolate all writable files from workspace and install directory', async (t) => {
  const workspaceRoot = await createSampleWorkspace(t, 'matt-bound-ws-', { feature: 'bound' });
  const installDir = await createTempDir(t, 'matt-bound-install-');
  const configuredDataDir = path.join(await createTempDir(t, 'matt-bound-cfg-'), 'plugin-data');
  const envOverrideDir = path.join(await createTempDir(t, 'matt-bound-env-'), 'shared-data');

  // Seed only read-only defaults into simulated installDir.
  const defaultsContent = await readFile(path.join(extensionDirectory, PROMPT_DEFAULTS_FILENAME), 'utf8');
  await writeFile(path.join(installDir, PROMPT_DEFAULTS_FILENAME), defaultsContent, 'utf8');

  // 1) Explicit dataDirectory (without env override) writes only to configuredDataDir.
  const serviceA = await createPanelService({
    dataDirectory: configuredDataDir,
    promptDefaultsDirectory: installDir,
    env: {},
  });
  t.after(() => serviceA.dispose());

  await serviceA.selectRoot(workspaceRoot);
  const templatesA = await serviceA.getPromptTemplates();
  const tplA = templatesA.items.find(({ id }) => id === 'setupRun');
  await serviceA.savePromptTemplate(tplA.id, `${tplA.text}\n自定义数据目录`);
  await serviceA.saveUiPreferences({ theme: 'dark', cardLabelFontSize: 13 });

  for (const filename of [PROMPT_CONFIGURATION_FILENAME, RECENT_WORKSPACES_FILENAME, UI_PREFERENCES_FILENAME]) {
    assert.equal(await fileExists(path.join(configuredDataDir, filename)), true, `expected ${filename} in dataDirectory`);
    assert.equal(await fileExists(path.join(workspaceRoot, filename)), false, `unexpected ${filename} in workspace`);
    assert.equal(await fileExists(path.join(installDir, filename)), false, `unexpected ${filename} in installDir`);
  }

  // 2) MATT_PANEL_DATA_DIR overrides dataDirectory and writes only to envOverrideDir.
  const serviceB = await createPanelService({
    dataDirectory: configuredDataDir,
    promptDefaultsDirectory: installDir,
    env: { [DATA_DIRECTORY_ENV_VAR]: envOverrideDir },
  });
  t.after(() => serviceB.dispose());

  await serviceB.selectRoot(workspaceRoot);
  const templatesB = await serviceB.getPromptTemplates();
  assert.equal(templatesB.filePath, path.resolve(envOverrideDir, PROMPT_CONFIGURATION_FILENAME));
  const tplB = templatesB.items.find(({ id }) => id === 'setupRun');
  await serviceB.savePromptTemplate(tplB.id, `${tplB.text}\n环境变量覆盖目录`);
  await serviceB.saveUiPreferences({ theme: 'light', baseFontSize: 18 });

  for (const filename of [PROMPT_CONFIGURATION_FILENAME, RECENT_WORKSPACES_FILENAME, UI_PREFERENCES_FILENAME]) {
    assert.equal(await fileExists(path.join(envOverrideDir, filename)), true, `expected ${filename} in envOverrideDir`);
    assert.equal(await fileExists(path.join(workspaceRoot, filename)), false, `unexpected ${filename} in workspace`);
    assert.equal(await fileExists(path.join(installDir, filename)), false, `unexpected ${filename} in installDir`);
  }

  // Confirm configuredDataDir kept its own independent theme rather than being overwritten by serviceB.
  assert.equal((await loadUiPreferences(configuredDataDir)).theme, 'dark');
  assert.equal((await loadUiPreferences(envOverrideDir)).theme, 'light');
});

import { spawn } from 'node:child_process';
import { createPanelServer } from '../server.mjs';
import { loadPromptConfiguration } from '../prompt-templates.mjs';

const launcherPath = fileURLToPath(new URL('../launch-server.mjs', import.meta.url));

test('prompt template version upgrade writes backup into dataDirectory rather than install directory', async (t) => {
  const installDir = await createTempDir(t, 'matt-upg-install-');
  const dataDir = await createTempDir(t, 'matt-upg-data-');
  const defaults = JSON.parse(await readFile(path.join(extensionDirectory, PROMPT_DEFAULTS_FILENAME), 'utf8'));

  await writeFile(
    path.join(dataDir, PROMPT_CONFIGURATION_FILENAME),
    `${JSON.stringify({ templateSetVersion: defaults.templateSetVersion, overrides: {} }, null, 2)}\n`,
    'utf8',
  );
  defaults.templateSetVersion += 1;
  await writeFile(
    path.join(installDir, PROMPT_DEFAULTS_FILENAME),
    `${JSON.stringify(defaults, null, 2)}\n`,
    'utf8',
  );

  const loaded = await loadPromptConfiguration(dataDir, { defaultsDirectory: installDir });
  const backupPath = loaded.notice?.match(/备份：(.+)$/)?.[1];
  assert.ok(backupPath, loaded.notice);
  assert.equal(path.dirname(backupPath), dataDir);
  assert.equal(await fileExists(path.join(installDir, PROMPT_CONFIGURATION_FILENAME)), false);
});

test('resolvePanelDataDirectory falls back to the .data subdirectory of the extension directory', () => {
  const expected = path.resolve(extensionDirectory, '.data');

  assert.equal(resolvePanelDataDirectory({ env: {} }), expected);
  assert.equal(resolvePanelDataDirectory({ env: { [DATA_DIRECTORY_ENV_VAR]: '   ' } }), expected);
  assert.notEqual(resolvePanelDataDirectory({ env: {} }), path.resolve(extensionDirectory));

  // 显式目录与环境变量依旧优先于 .data 回退
  assert.equal(resolvePanelDataDirectory({ dataDirectory: 'D:\\explicit', env: {} }), path.resolve('D:\\explicit'));
  assert.equal(
    resolvePanelDataDirectory({ dataDirectory: 'D:\\explicit', env: { [DATA_DIRECTORY_ENV_VAR]: 'D:\\from-env' } }),
    path.resolve('D:\\from-env'),
  );
});

test('the panel data directory carries its own git ignore rule', async (t) => {
  const dataDirectory = path.join(extensionDirectory, '.data');
  assert.equal((await readFile(path.join(dataDirectory, '.gitignore'), 'utf8')).trim(), '*');

  // 只读探测，不落任何探针文件；非 git 安装目录（分发出去的安装包）整段跳过。
  const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: extensionDirectory });
  if (inside.error || inside.status !== 0) return;
  if (String(inside.stdout).trim() !== 'true') return;

  // --no-index 让 git 只按忽略规则判断，不要求该路径真实存在于索引或磁盘。
  const probe = path.join(dataDirectory, 'ignore-rule-probe.json');
  const checked = spawnSync('git', ['check-ignore', '-q', '--no-index', '--', probe], { cwd: extensionDirectory });
  t.diagnostic(`git check-ignore exit=${checked.status}`);
  assert.equal(checked.status, 0, `.data 下的状态文件应被目录自带规则忽略：${checked.stderr || ''}`);
});

test('createPanelServer defaults to the .data subdirectory and forwards custom dataDirectory', async (t) => {
  const defaultPanel = await createPanelServer({ env: {} });
  t.after(() => defaultPanel.close());
  const defaultTemplates = await (await fetch(new URL('/api/prompt-templates', defaultPanel.url))).json();
  assert.equal(defaultTemplates.filePath, path.resolve(extensionDirectory, '.data', PROMPT_CONFIGURATION_FILENAME));

  const customDataDir = path.join(await createTempDir(t, 'matt-srv-data-'), 'custom');
  const workspaceRoot = await createSampleWorkspace(t, 'matt-srv-ws-');
  const customPanel = await createPanelServer({ dataDirectory: customDataDir, env: {} });
  t.after(() => customPanel.close());

  const customTemplates = await (await fetch(new URL('/api/prompt-templates', customPanel.url))).json();
  assert.equal(customTemplates.filePath, path.resolve(customDataDir, PROMPT_CONFIGURATION_FILENAME));

  const origin = new URL(customPanel.url).origin;
  const selectRes = await fetch(new URL('/api/select-root', customPanel.url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
    body: JSON.stringify({ root: workspaceRoot }),
  });
  assert.equal(selectRes.status, 200);
  assert.equal(await fileExists(path.join(customDataDir, RECENT_WORKSPACES_FILENAME)), true);
  assert.equal(await fileExists(path.join(workspaceRoot, RECENT_WORKSPACES_FILENAME)), false);
});

test('launch-server accepts --data-dir and forwards it without altering default behavior', async (t) => {
  const workspaceRoot = await createSampleWorkspace(t, 'matt-launch-ws-');
  const customDataDir = path.join(await createTempDir(t, 'matt-launch-data-'), 'runtime-data');

  const child = spawn(process.execPath, [launcherPath, '--root', workspaceRoot, '--data-dir', customDataDir, '--no-open'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, [DATA_DIRECTORY_ENV_VAR]: '' },
  });
  let stdout = '';
  let stderr = '';
  let exited = false;
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      exited = true;
      resolve({ code, signal });
    });
  });
  t.after(() => { if (!exited) child.kill(); });

  const deadline = Date.now() + 8000;
  let url = null;
  while (Date.now() < deadline && !exited) {
    const match = /http:\/\/127\.0\.0\.1:\d+\//.exec(stdout);
    if (match) {
      url = match[0];
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(url, `launcher did not start with --data-dir. stdout=${stdout} stderr=${stderr}`);

  const templates = await (await fetch(new URL('/api/prompt-templates', url))).json();
  assert.equal(templates.filePath, path.resolve(customDataDir, PROMPT_CONFIGURATION_FILENAME));

  child.kill('SIGTERM');
  await exitPromise;

  // Reject blank/whitespace --data-dir values instead of falling back to cwd.
  for (const badArgs of [['--data-dir', '   ', '--no-open'], ['--data-dir=', '--no-open']]) {
    const badChild = spawn(process.execPath, [launcherPath, ...badArgs], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let badStderr = '';
    badChild.stderr.setEncoding('utf8');
    badChild.stderr.on('data', (chunk) => { badStderr += chunk; });
    const badExit = await new Promise((resolve) => {
      badChild.once('exit', (code, signal) => resolve({ code, signal }));
    });
    assert.notEqual(badExit.code, 0);
    assert.match(badStderr, /--data-dir/);
  }
});

test('openWorkspaceDirectory normalizes Windows paths and spawns visible detached explorer.exe', async () => {
  const calls = [];
  let unrefCalled = false;
  const fakeSpawn = (command, args, options) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    child.unref = () => { unrefCalled = true; };
    queueMicrotask(() => child.emit('spawn'));
    return child;
  };

  await openWorkspaceDirectory('d:/git/ai/MattSkills', {
    spawnProcess: fakeSpawn,
    platform: 'win32',
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, 'explorer.exe');
  assert.deepEqual(calls[0].args, ['d:\\git\\ai\\MattSkills']);
  assert.deepEqual(calls[0].options, {
    shell: false,
    windowsHide: false,
    detached: true,
    stdio: 'ignore',
  });
  assert.equal(unrefCalled, true);

  assert.throws(
    () => openWorkspaceDirectory('d:\\git\\ai\\MattSkills', { spawnProcess: fakeSpawn, platform: 'linux' }),
    /不是 Windows/,
  );
  assert.throws(
    () => openWorkspaceDirectory('   ', { spawnProcess: fakeSpawn, platform: 'win32' }),
    /不能为空/,
  );
});

test('map-only feature assigns Type: task tickets (with or without wayfinder:task) to map.md without virtual parent', async (t) => {
  const root = await createTempDir(t, 'matt-map-only-task-');
  const feature = path.join(root, '.scratch', 'explore-only');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'map.md'), '# Explore Map\n\nStatus: open\n\n## Destination\n\n- Goal A\n');
  await writeFile(
    path.join(issues, '01-wayfinder-task.md'),
    '# 01: Wayfinder Task\n\nType: task\nStatus: done\nLabel: wayfinder:task\n\n## 目标\n\n- Item 1\n',
  );
  await writeFile(
    path.join(issues, '02-plain-task.md'),
    '# 02: Plain Task\n\nType: task\nStatus: ready-for-agent\n\n## 目标\n\n- Item 2\n',
  );

  const { result } = await scanWorkspace(root);
  assert.equal(result.errors.length, 0);
  assert.equal(result.parents.some((parent) => parent.virtual), false);

  const map = result.parents.find((parent) => parent.kind === 'map');
  assert.ok(map);
  assert.equal(map.recognition, '已识别');
  assert.deepEqual(map.findings, []);
  assert.deepEqual(map.progress, { done: 1, total: 2, percent: 50 });

  for (const suffix of ['01-wayfinder-task.md', '02-plain-task.md']) {
    const ticket = result.tickets.find((item) => item.relativePath.endsWith(suffix));
    assert.ok(ticket, suffix);
    assert.equal(ticket.parentKind, 'map');
    assert.equal(ticket.parentId, map.id);
    assert.equal(ticket.ownershipConfirmed, true);
    assert.equal(ticket.recognition, '已识别');
    assert.deepEqual(ticket.findings, []);
  }
});

test('dual-parent feature routes wayfinder:task and decision tickets to map.md and plain task to spec.md', async (t) => {
  const root = await createTempDir(t, 'matt-dual-parent-');
  const feature = path.join(root, '.scratch', 'dual');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Dual Spec\n\nStatus: open\n\n## Scope\n\n- S1\n');
  await writeFile(path.join(feature, 'map.md'), '# Dual Map\n\nStatus: open\n\n## Destination\n\n- M1\n');
  await writeFile(
    path.join(issues, '01-map-task.md'),
    '# 01: Map Task\n\nType: task\nStatus: done\nLabel: wayfinder:task, enhancement\n\n- Bullet only\n',
  );
  await writeFile(
    path.join(issues, '02-spec-task.md'),
    '# 02: Spec Task\n\nType: task\nStatus: ready-for-agent\nLabel: enhancement\n\n- Bullet only\n',
  );
  await writeFile(
    path.join(issues, '03-grill.md'),
    '# 03: Grill Decision\n\nType: grilling\nStatus: resolved\n\n- Bullet only\n',
  );
  await writeFile(
    path.join(issues, '04-research.md'),
    '# 04: Research Decision\n\nType: research\nStatus: open\n\n- Bullet only\n',
  );
  await writeFile(
    path.join(issues, '05-prototype.md'),
    '# 05: Prototype Decision\n\nType: prototype\nStatus: open\n\n- Bullet only\n',
  );

  const { result } = await scanWorkspace(root);
  assert.equal(result.errors.length, 0);
  assert.equal(result.parents.some((parent) => parent.virtual), false);

  const spec = result.parents.find((parent) => parent.kind === 'spec');
  const map = result.parents.find((parent) => parent.kind === 'map');
  assert.ok(spec && map);
  assert.equal(spec.recognition, '已识别');
  assert.equal(map.recognition, '已识别');
  assert.deepEqual(spec.progress, { done: 0, total: 1, percent: 0 });
  assert.deepEqual(map.progress, { done: 2, total: 4, percent: 50 });

  const bySuffix = (suffix) => result.tickets.find((item) => item.relativePath.endsWith(suffix));
  assert.equal(bySuffix('01-map-task.md').parentKind, 'map');
  assert.equal(bySuffix('01-map-task.md').recognition, '已识别');
  assert.equal(bySuffix('02-spec-task.md').parentKind, 'spec');
  assert.equal(bySuffix('02-spec-task.md').recognition, '已识别');
  assert.equal(bySuffix('03-grill.md').parentKind, 'map');
  assert.equal(bySuffix('04-research.md').parentKind, 'map');
  assert.equal(bySuffix('05-prototype.md').parentKind, 'map');
});

test('readObject updates snapshot status and recomputes dependent blocked state and parent progress', async (t) => {
  const root = await createTempDir(t, 'matt-unblock-ws-');
  const dataDir = await createTempDir(t, 'matt-unblock-data-');
  const feature = path.join(root, '.scratch', 'unblock');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'map.md'), '# Unblock Map\n\nStatus: open\n\n## Destination\n\nDemo.\n', 'utf8');
  await writeFile(
    path.join(issues, '01-blocker.md'),
    '# 01: Blocker\n\nType: grilling\nStatus: open\nBlocked by: —\n\n## Question\n\nFirst?\n',
    'utf8',
  );
  await writeFile(
    path.join(issues, '02-dependent.md'),
    '# 02: Dependent\n\nType: task\nStatus: open\nLabel: wayfinder:task\nBlocked by: 01\n\n## Goal\n\nSecond.\n',
    'utf8',
  );

  const service = await createPanelService({
    sessionWorkingDirectory: root,
    dataDirectory: dataDir,
    env: {},
  });
  t.after(() => service.dispose());
  const initial = await service.getSession();
  const map = initial.parents.find((parent) => parent.kind === 'map');
  const blocker = initial.tickets.find((item) => item.relativePath.endsWith('01-blocker.md'));
  const dependent = initial.tickets.find((item) => item.relativePath.endsWith('02-dependent.md'));
  assert.equal(dependent.blocked, true);
  assert.deepEqual(map.progress, { done: 0, total: 2, percent: 0 });

  await writeFile(
    path.join(issues, '01-blocker.md'),
    '# 01: Blocker\n\nType: grilling\nStatus: resolved\nBlocked by: —\n\n## Question\n\nFirst?\n',
    'utf8',
  );
  const readBlocker = await service.readObject(blocker.id);
  assert.equal(readBlocker.object.status, 'resolved');
  assert.deepEqual(
    readBlocker.updates.find((item) => item.id === dependent.id),
    { id: dependent.id, blocked: false },
  );
  assert.deepEqual(
    readBlocker.updates.find((item) => item.id === map.id)?.progress,
    { done: 1, total: 2, percent: 50 },
  );

  // Subsequent single-object read of the unchanged dependent reflects the unblocked state too.
  const readDependent = await service.readObject(dependent.id);
  assert.equal(readDependent.object.blocked, false);
});
