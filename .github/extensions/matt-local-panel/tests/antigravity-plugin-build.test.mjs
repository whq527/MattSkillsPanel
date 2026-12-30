import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { promisify } from 'node:util';
import {
  DEFAULT_PLUGIN_SOURCE_DIR,
  EXTENSION_SOURCE_DIR,
  FORBIDDEN_PLUGIN_FILES,
  MAX_APP_HTML_BYTES,
  REPO_ROOT,
  buildAntigravityPlugin,
  verifyBuiltPluginDirectory,
} from '../../../../scripts/build-antigravity-plugin.mjs';
import { buildSingleFileHtml } from '../../../../scripts/build-mcp-app.mjs';
import { syncAntigravityPlugin } from '../../../../scripts/sync-antigravity-plugin.mjs';
import { DATA_DIRECTORY_ENV_VAR } from '../data-directory.mjs';
import { APP_HTML_ENV_VAR, APP_RESOURCE_MIME_TYPE, APP_RESOURCE_URI } from '../mcp-apps.mjs';
import { PROMPT_CONFIGURATION_FILENAME } from '../prompt-templates.mjs';
import { RECENT_WORKSPACES_FILENAME } from '../recent-workspaces.mjs';
import { SKILLS_DIRECTORY_ENV_VAR } from '../skills.mjs';
import { UI_PREFERENCES_FILENAME } from '../ui-preferences.mjs';

const execFileAsync = promisify(execFile);

async function createTempDir(t, prefix = 'matt-plugin-test-') {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function exists(targetPath) {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function listAllPaths(rootDir, currentDir = rootDir, acc = []) {
  const entries = await readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    const relative = path.relative(rootDir, fullPath).split(path.sep).join('/');
    acc.push({ relative, name: entry.name, isDir: entry.isDirectory() });
    if (entry.isDirectory()) {
      await listAllPaths(rootDir, fullPath, acc);
    }
  }
  return acc;
}

async function createScratchWorkspace(t, feature = 'plugin-smoke') {
  const root = await createTempDir(t, 'matt-plugin-ws-');
  const featureDir = path.join(root, '.scratch', feature);
  await mkdir(path.join(featureDir, 'issues'), { recursive: true });
  await writeFile(
    path.join(featureDir, 'spec.md'),
    `# ${feature}\n\nStatus: ready-for-agent\n\nSmoke spec for built plugin.\n`,
    'utf8',
  );
  await writeFile(
    path.join(featureDir, 'issues', '01-smoke.md'),
    `# 01: Smoke task\n\nType: task\nStatus: ready-for-agent\nBlocked by: —\n\nTask body.\n`,
    'utf8',
  );
  return root;
}

async function runStdioSession({ command, args, cwd, env, requests }) {
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });

  const responses = new Map();
  let buffer = '';
  const waiters = new Map();

  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let newlineIndex;
    while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      if (!line) continue;
      const parsed = JSON.parse(line);
      if (Object.hasOwn(parsed, 'id') && parsed.id !== null) {
        responses.set(parsed.id, parsed);
        const resolve = waiters.get(parsed.id);
        if (resolve) {
          waiters.delete(parsed.id);
          resolve(parsed);
        }
      }
    }
  });

  const send = (message) => {
    const hasId = Object.hasOwn(message, 'id') && message.id !== null;
    const promise = hasId
      ? new Promise((resolve, reject) => {
        if (responses.has(message.id)) {
          resolve(responses.get(message.id));
          return;
        }
        const timer = setTimeout(() => {
          waiters.delete(message.id);
          reject(new Error(`等待响应超时（id=${message.id}, method=${message.method}）；stderr=${stderr}`));
        }, 10_000);
        waiters.set(message.id, (value) => {
          clearTimeout(timer);
          resolve(value);
        });
      })
      : Promise.resolve(null);

    child.stdin.write(`${JSON.stringify(message)}\n`, 'utf8');
    return promise;
  };

  try {
    const results = [];
    for (const request of requests) {
      results.push(await send(request));
    }
    return { results, stderr };
  } finally {
    child.stdin.end();
    await new Promise((resolve) => {
      const killTimer = setTimeout(() => {
        child.kill();
        resolve();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
    });
  }
}

test('buildAntigravityPlugin outputs a clean, valid, self-contained plugin bundle without Copilot files or node_modules', async (t) => {
  const tempRoot = await createTempDir(t, 'matt-plugin-build-');
  const outDir = path.join(tempRoot, 'matt-panel');

  const built = await buildAntigravityPlugin({ outDir });
  assert.equal(built.outDir, outDir);
  assert.ok(built.appHtmlBytes > 0 && built.appHtmlBytes < MAX_APP_HTML_BYTES);
  assert.ok(built.runtimeModules.includes('mcp-server.mjs'));
  assert.ok(built.runtimeModules.includes('git-readonly.mjs'), '服务端运行时模块应自动包含 git-readonly.mjs');
  for (const sharedOrServerModule of [
    'git-prompt-model.mjs',
    'commit-ticket-links.mjs',
    'prompt-templates.mjs',
    'action-templates.mjs',
    'prompt-overrides.mjs',
    'prompts.mjs',
  ]) {
    assert.ok(built.runtimeModules.includes(sharedOrServerModule), `服务端运行时模块应自动包含 ${sharedOrServerModule}`);
    assert.equal(await exists(path.join(outDir, 'server', sharedOrServerModule)), true, `插件 server/ 应包含 ${sharedOrServerModule}`);
  }
  assert.equal(built.runtimeModules.includes('git-view-state.mjs'), false, '纯前端模块 git-view-state.mjs 不得打入 server/');
  assert.equal(built.runtimeModules.includes('git-link-view-state.mjs'), false, '纯前端模块 git-link-view-state.mjs 不得打入 server/');
  assert.equal(built.runtimeModules.includes('server.mjs'), false);
  assert.ok(FORBIDDEN_PLUGIN_FILES.includes('git-view-state.mjs'), 'FORBIDDEN_PLUGIN_FILES 应显式拦截前端专用模块 git-view-state.mjs');
  assert.ok(FORBIDDEN_PLUGIN_FILES.includes('git-link-view-state.mjs'), 'FORBIDDEN_PLUGIN_FILES 应显式拦截前端专用模块 git-link-view-state.mjs');
  assert.equal(FORBIDDEN_PLUGIN_FILES.includes('git-prompt-model.mjs'), false, '前后端共用的 git-prompt-model.mjs 不得列入禁止清单');

  const verified = await verifyBuiltPluginDirectory(outDir);
  assert.equal(verified.manifest.name, 'matt-panel');
  assert.equal(verified.manifest.displayName, 'Matt Panel');
  assert.equal(verified.manifest.logo, 'assets/logo.svg');
  assert.equal(verified.manifest.suggestedPrompts.length, 3);

  const rulesText = await readFile(path.join(outDir, 'rules', 'AGENTS.md'), 'utf8');
  assert.equal(rulesText.startsWith('---'), false, '插件 rules/AGENTS.md 不应包含 YAML frontmatter');
  assert.match(rulesText, /matt-panel_matt/);
  assert.match(rulesText, /open_panel/);
  assert.match(rulesText, /root/);
  for (const name of ['todo_list', 'todo_get', 'todo_create', 'todo_patch']) {
    assert.ok(rulesText.includes(name), name);
  }
  assert.match(rulesText, /实施、排错、提交不例行扫描/);
  assert.match(rulesText, /用户确认的工作区绝对路径.*root/);
  assert.match(rulesText, /同一版本.*全部状态.*查重.*用户选择/);
  assert.match(rulesText, /模型推测.*征询.*删除.*仅.*面板/);
  assert.match(rulesText, /ID.*原标题.*精简列表指纹/);
  assert.match(rulesText, /同版完整备注.*引用.*单读/);
  assert.match(rulesText, /清空备注、解除引用、关联其他已有对象.*明确授权/);
  assert.match(rulesText, /独立读回核实.*票.*按实际承接/);
  assert.match(rulesText, /写后独立读回.*冲突.*重读.*写前基线.*证据不足.*暂停/);

  const readmeText = await readFile(path.join(outDir, 'README.md'), 'utf8');
  assert.match(readmeText, /MATT_PANEL_DATA_DIR/);
  assert.match(readmeText, /MATT_PANEL_APP_HTML/);
  assert.match(readmeText, /sync:plugin/);
  assert.match(readmeText, /mcp_config\.json/);

  const allEntries = await listAllPaths(outDir);
  const forbiddenSet = new Set(FORBIDDEN_PLUGIN_FILES);
  assert.equal(allEntries.some((entry) => entry.relative.split('/').includes('node_modules')), false);
  assert.equal(allEntries.some((entry) => entry.relative.split('/').includes('tests')), false);
  assert.equal(allEntries.some((entry) => entry.relative === 'skills' || entry.relative.startsWith('skills/')), false);
  assert.equal(allEntries.some((entry) => !entry.isDir && entry.name.toUpperCase() === 'SKILL.MD'), false);
  assert.equal(allEntries.some((entry) => !entry.isDir && forbiddenSet.has(entry.name)), false);

  assert.equal(await exists(path.join(outDir, 'server', 'git-readonly.mjs')), true);
  assert.equal(await exists(path.join(outDir, 'server', 'git-view-state.mjs')), false);
  assert.equal(await exists(path.join(outDir, 'server', 'git-link-view-state.mjs')), false);
  assert.equal(await exists(path.join(outDir, 'server', 'prompt-templates.defaults.json')), true);
  assert.equal(await exists(path.join(outDir, 'server', 'skills', 'index.json')), true);
  assert.equal(await exists(path.join(outDir, 'server', 'skills', 'zh', 'implement.md')), true);
  assert.equal(await exists(path.join(outDir, 'server', 'skills', 'en', 'implement.md')), true);

  const builtAppHtml = await readFile(path.join(outDir, 'app.html'), 'utf8');
  const { html: sourceAppHtml } = await buildSingleFileHtml({ outFile: null });
  assert.equal(builtAppHtml, sourceAppHtml, 'app.html 应与单源码构建产物逐字一致');
  assert.match(builtAppHtml, /forced-colors:\s*active/, 'app.html 应保留 forced-colors 无障碍规则');
  assert.match(builtAppHtml, /prefers-reduced-motion:\s*reduce/, 'app.html 应保留 reduced-motion 规则');
  assert.match(builtAppHtml, /max-width:\s*800px/, 'app.html 应保留窄栏断点样式');
  assert.match(builtAppHtml, /gx-rowacts/, 'app.html 应打包窄栏选中行快捷动作样式与逻辑');
  assert.match(builtAppHtml, /窄栏仅展示未提交文件清单/, 'app.html 应打包 git-view-state.mjs 窄栏提示文案');
  for (const marker of ['提交已暂存', '审查此文件', '总结此文件', '复制审查提示词', '提交关联票据', '票据关联提交', '关联票据浏览', '关联提交浏览']) {
    assert.ok(builtAppHtml.includes(marker), `app.html 应打包 Git 提示词/关联浏览功能文案：${marker}`);
  }
  assert.doesNotMatch(builtAppHtml, /panel_git_open_file/, 'app.html 不得包含任意源码打开 MCP 工具');

  const defaultsSource = await readFile(path.join(EXTENSION_SOURCE_DIR, 'prompt-templates.defaults.json'), 'utf8');
  assert.equal(
    await readFile(path.join(outDir, 'server', 'prompt-templates.defaults.json'), 'utf8'),
    defaultsSource,
    '插件应逐字节打包当前默认提示词模板（含版本）',
  );
  const packagedDefaults = JSON.parse(defaultsSource);
  for (const templateId of ['git.review', 'git.summary', 'git.commit', 'git.reviewCommit']) {
    assert.ok(Object.hasOwn(packagedDefaults.templates, templateId), `默认模板应包含 ${templateId}`);
  }

  // verifyBuiltPluginDirectory must fail if server/git-readonly.mjs is missing
  await rm(path.join(outDir, 'server', 'git-readonly.mjs'));
  await assert.rejects(
    () => verifyBuiltPluginDirectory(outDir),
    /git-readonly\.mjs/,
    'verifyBuiltPluginDirectory 应校验 server/git-readonly.mjs 存在',
  );
});

async function createTempExtensionSource(t) {
  const tempRoot = await createTempDir(t, 'matt-plugin-catalog-');
  const extensionSourceDir = path.join(tempRoot, 'extension');
  await cp(EXTENSION_SOURCE_DIR, extensionSourceDir, { recursive: true });
  // esbuild resolves the MCP App dependency from the importer's ancestors; expose the repo's node_modules.
  await symlink(
    path.join(REPO_ROOT, 'node_modules'),
    path.join(tempRoot, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  return {
    extensionSourceDir,
    catalogPath: path.join(extensionSourceDir, 'skills', 'index.json'),
    outDir: path.join(tempRoot, 'built-plugin'),
  };
}

test('buildAntigravityPlugin rejects malformed skill catalogs with readable errors', async (t) => {
  const badCatalogs = [
    {
      label: '少一项',
      mutate(catalog) {
        catalog.skills.pop();
      },
      expectedError: /技能目录清单必须恰好包含 27 项技能，实际为 26 项/,
    },
    {
      label: '名称重复',
      mutate(catalog) {
        catalog.skills[1].name = catalog.skills[0].name;
      },
      expectedError: /重复技能名：ask-matt/,
    },
    {
      label: '名称格式无效',
      mutate(catalog) {
        catalog.skills[0].name = 'Ask Matt';
      },
      expectedError: /第 1 项的名称无效："Ask Matt"/,
    },
    {
      label: '短说明为空',
      mutate(catalog) {
        catalog.skills.find((skill) => skill.name === 'to-tickets').summary = '   ';
      },
      expectedError: /技能 to-tickets 的 summary 必须是非空字符串/,
    },
    {
      label: 'invocation 值域外',
      mutate(catalog) {
        catalog.skills.find((skill) => skill.name === 'research').invocation = 'active';
      },
      expectedError: /技能 research 的 invocation 无效："active"；只能是 manual 或 auto/,
    },
  ];

  for (const badCatalog of badCatalogs) {
    await t.test(badCatalog.label, async (t) => {
      const fixture = await createTempExtensionSource(t);
      const catalog = JSON.parse(await readFile(fixture.catalogPath, 'utf8'));
      badCatalog.mutate(catalog);
      await writeFile(fixture.catalogPath, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');

      await assert.rejects(
        () => buildAntigravityPlugin({
          extensionSourceDir: fixture.extensionSourceDir,
          outDir: fixture.outDir,
        }),
        badCatalog.expectedError,
      );
    });
  }
});

test('buildAntigravityPlugin succeeds with a valid skill catalog and copies the catalog and snapshots byte-for-byte', async (t) => {
  const fixture = await createTempExtensionSource(t);
  const rawCatalog = await readFile(fixture.catalogPath, 'utf8');
  // Use a valid but differently formatted catalog so a re-serializing build could not pass the byte check.
  const reformattedCatalog = `${rawCatalog.replace(/\r?\n/g, '\n').replace(/\n/g, '\r\n').trimEnd()}\r\n\r\n`;
  await writeFile(fixture.catalogPath, reformattedCatalog, 'utf8');

  const built = await buildAntigravityPlugin({
    extensionSourceDir: fixture.extensionSourceDir,
    outDir: fixture.outDir,
    minify: false,
  });
  assert.equal(built.outDir, fixture.outDir);

  const builtSkillsDir = path.join(fixture.outDir, 'server', 'skills');
  const sourceIndexBytes = await readFile(fixture.catalogPath);
  const builtIndexBytes = await readFile(path.join(builtSkillsDir, 'index.json'));
  assert.equal(
    builtIndexBytes.equals(sourceIndexBytes),
    true,
    '构建后的 skill 清单必须与源清单逐字节一致，不得重新序列化',
  );

  for (const lang of ['zh', 'en']) {
    for (const name of ['implement', 'to-tickets']) {
      const sourceBytes = await readFile(path.join(fixture.extensionSourceDir, 'skills', lang, `${name}.md`));
      const builtBytes = await readFile(path.join(builtSkillsDir, lang, `${name}.md`));
      assert.equal(builtBytes.equals(sourceBytes), true, `${lang}/${name}.md 必须按字节拷贝`);
    }
  }
});

test('built plugin starts standalone outside the repository and passes MCP initialize, tools/list, resources/read, and data isolation', async (t) => {
  const tempRoot = await createTempDir(t, 'matt-plugin-standalone-');
  const pluginDir = path.join(tempRoot, 'matt-panel');
  const dataDir = path.join(tempRoot, 'plugin-data');
  const emptyCwd = path.join(tempRoot, 'empty-cwd');
  await mkdir(dataDir, { recursive: true });
  await mkdir(emptyCwd, { recursive: true });

  await buildAntigravityPlugin({ outDir: pluginDir });
  const workspaceRoot = await createScratchWorkspace(t, 'standalone-e2e');

  const mcpConfig = JSON.parse(await readFile(path.join(pluginDir, 'mcp_config.json'), 'utf8'));
  const serverSpec = mcpConfig.mcpServers.matt;
  const expandedArgs = serverSpec.args.map((arg) => arg
    .replaceAll('${PLUGIN_ROOT}', pluginDir)
    .replaceAll('${PLUGIN_DATA}', dataDir));

  const { results } = await runStdioSession({
    command: process.execPath,
    args: expandedArgs,
    cwd: emptyCwd,
    env: {
      ...process.env,
      [DATA_DIRECTORY_ENV_VAR]: '',
      [APP_HTML_ENV_VAR]: '',
      [SKILLS_DIRECTORY_ENV_VAR]: '',
    },
    requests: [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {} },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'resources/list' },
      { jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: APP_RESOURCE_URI } },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'open_panel', arguments: { root: workspaceRoot } } },
      { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'issue_list', arguments: { root: workspaceRoot } } },
      { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'panel_list_skills', arguments: {} } },
      { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'panel_get_prompt_templates', arguments: {} } },
      {
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/call',
        params: { name: 'panel_save_ui_preferences', arguments: { theme: 'dark', baseFontSize: 15 } },
      },
      { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'issue_get_many', arguments: { root: workspaceRoot, items: [{ feature: 'standalone-e2e', kind: 'spec' }] } } },
    ],
  });

  const [initRes, , listRes, resListRes, resReadRes, openRes, issueListRes, skillsRes, templatesRes, prefsRes, batchRes] = results;

  assert.deepEqual(initRes.result.capabilities, { tools: {}, resources: {} });

  const allTools = listRes.result.tools;
  const modelTools = allTools.filter((tool) => !tool._meta?.ui?.visibility?.includes('app'));
  const appTools = allTools.filter((tool) => tool._meta?.ui?.visibility?.includes('app'));
  assert.deepEqual(
    modelTools.map((tool) => tool.name),
    ['issue_context', 'issue_create', 'issue_create_many', 'issue_get', 'issue_get_many', 'issue_list', 'issue_patch', 'issue_patch_many', 'todo_list', 'todo_get', 'todo_create', 'todo_patch', 'open_panel'],
  );
  assert.ok(modelTools.find(({ name }) => name === 'issue_list').inputSchema.properties.compact);
  assert.equal(modelTools.find(({ name }) => name === 'issue_get_many').annotations.readOnlyHint, true);
  assert.ok(JSON.parse(batchRes.result.content[0].text).data.items[0].markdown);
  assert.ok(appTools.length >= 15);
  for (const gitToolName of [
    'panel_git_status',
    'panel_git_diff',
    'panel_git_commits',
    'panel_git_commit',
    'panel_git_commit_diff',
  ]) {
    const matched = appTools.find((tool) => tool.name === gitToolName);
    assert.ok(matched, `Antigravity 插件应注册 app-only 工具 ${gitToolName}`);
    assert.deepEqual(matched._meta?.ui?.visibility, ['app']);
  }
  assert.equal(
    allTools.some((tool) => tool.name === 'panel_git_open_file'),
    false,
    'Antigravity 插件不得暴露 panel_git_open_file 工具',
  );
  const openPanelTool = modelTools.find((tool) => tool.name === 'open_panel');
  assert.equal(openPanelTool._meta.ui.resourceUri, APP_RESOURCE_URI);
  assert.deepEqual(
    openPanelTool._meta['com.google.antigravity/ui'].entrypoints,
    [
      { type: 'aux_pane', title: 'Matt Panel' },
      { type: 'global', title: 'Matt Panel' },
    ],
  );

  assert.equal(resListRes.result.resources.length, 1);
  assert.equal(resListRes.result.resources[0].uri, APP_RESOURCE_URI);

  const htmlContent = resReadRes.result.contents[0];
  assert.equal(htmlContent.mimeType, APP_RESOURCE_MIME_TYPE);
  assert.ok(htmlContent._meta?.ui?.permissions?.clipboardWrite);
  assert.equal(htmlContent.text.includes('单文件前端尚未构建'), false, '应加载真实构建的单文件 HTML 而非占位页');

  assert.equal(openRes.result.isError, false);
  assert.equal(openRes.result.structuredContent.status, 'ready');
  assert.equal(openRes.result.structuredContent.counts.parents, 1);
  assert.equal(openRes.result.structuredContent.counts.tickets, 1);

  const issuePayload = JSON.parse(issueListRes.result.content[0].text);
  assert.equal(issuePayload.status, 'saved');
  assert.equal(issuePayload.data.items.length, 2);

  assert.equal(skillsRes.result.isError, false);
  assert.ok(skillsRes.result.structuredContent.skills.length > 0);
  const builtSkills = skillsRes.result.structuredContent;
  assert.equal(
    builtSkills.environment.provenance,
    'host-default',
    '以 --plugin-ui 启动的构建产物采用宿主默认探测目录',
  );
  assert.equal(
    path.resolve(builtSkills.environment.skillsDirectory),
    path.join(os.homedir(), '.gemini', 'config', 'skills'),
    '宿主默认目录是用户主目录下的 .gemini/config/skills',
  );
  if (builtSkills.environment.installed !== null) {
    const bundledNames = new Set(builtSkills.skills.map((skill) => skill.name));
    assert.equal(Object.keys(builtSkills.environment.installed).length, bundledNames.size);
    for (const name of Object.keys(builtSkills.environment.installed)) {
      assert.ok(bundledNames.has(name), `installed 只含面板的 27 个技能名：${name}`);
    }
  }

  assert.equal(templatesRes.result.isError, false);
  assert.ok(templatesRes.result.structuredContent.items.length > 0);
  assert.equal(
    path.resolve(templatesRes.result.structuredContent.filePath),
    path.resolve(dataDir, PROMPT_CONFIGURATION_FILENAME),
  );

  assert.equal(prefsRes.result.isError, false);
  assert.equal(prefsRes.result.structuredContent.theme, 'dark');
  assert.equal(prefsRes.result.structuredContent.baseFontSize, 15);

  // Persistent files must live ONLY inside dataDir, never inside pluginDir or pluginDir/server
  assert.equal(await exists(path.join(dataDir, RECENT_WORKSPACES_FILENAME)), true);
  assert.equal(await exists(path.join(dataDir, UI_PREFERENCES_FILENAME)), true);
  assert.equal(await exists(path.join(pluginDir, RECENT_WORKSPACES_FILENAME)), false);
  assert.equal(await exists(path.join(pluginDir, UI_PREFERENCES_FILENAME)), false);
  assert.equal(await exists(path.join(pluginDir, 'server', RECENT_WORKSPACES_FILENAME)), false);
  assert.equal(await exists(path.join(pluginDir, 'server', UI_PREFERENCES_FILENAME)), false);

  // Launching without --app-html must still auto-discover ../app.html inside the plugin bundle,
  // while MATT_PANEL_APP_HTML & MATT_PANEL_DATA_DIR env vars override defaults cleanly.
  const overrideHtmlPath = path.join(tempRoot, 'hot-reload.html');
  const overrideDataDir = path.join(tempRoot, 'override-data');
  await mkdir(overrideDataDir, { recursive: true });
  await writeFile(overrideHtmlPath, '<!DOCTYPE html><html><body>hot-reload-marker</body></html>', 'utf8');

  const withoutAppHtml = await runStdioSession({
    command: process.execPath,
    args: [path.join(pluginDir, 'server', 'mcp-server.mjs'), '--plugin-ui', '--data-dir', dataDir],
    cwd: emptyCwd,
    env: { ...process.env, [DATA_DIRECTORY_ENV_VAR]: '', [APP_HTML_ENV_VAR]: '' },
    requests: [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {} } },
      { jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: APP_RESOURCE_URI } },
    ],
  });
  assert.equal(withoutAppHtml.results[1].result.contents[0].text.includes('单文件前端尚未构建'), false);

  const withEnvOverride = await runStdioSession({
    command: process.execPath,
    args: expandedArgs,
    cwd: emptyCwd,
    env: {
      ...process.env,
      [APP_HTML_ENV_VAR]: overrideHtmlPath,
      [DATA_DIRECTORY_ENV_VAR]: overrideDataDir,
    },
    requests: [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {} } },
      { jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: APP_RESOURCE_URI } },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'panel_save_ui_preferences', arguments: { theme: 'light' } },
      },
    ],
  });
  assert.match(withEnvOverride.results[1].result.contents[0].text, /hot-reload-marker/);
  assert.equal(await exists(path.join(overrideDataDir, UI_PREFERENCES_FILENAME)), true);
});

test('syncAntigravityPlugin cleanly mirrors to temp target, removes stale files, and preserves repo source and existing plugin data', async (t) => {
  const tempRoot = await createTempDir(t, 'matt-plugin-sync-');
  const buildDir = path.join(tempRoot, 'dist-plugin');
  const targetDir = path.join(tempRoot, 'installed-plugin');
  const dataDir = path.join(tempRoot, 'plugin-data');
  await mkdir(path.join(targetDir, 'skills', 'legacy'), { recursive: true });
  await mkdir(path.join(targetDir, 'server'), { recursive: true });
  await mkdir(dataDir, { recursive: true });

  await writeFile(path.join(targetDir, 'stale-obsolete.txt'), 'remove me', 'utf8');
  await writeFile(path.join(targetDir, 'skills', 'legacy', 'SKILL.md'), '# stale skill', 'utf8');
  await writeFile(path.join(targetDir, 'server', 'obsolete-helper.mjs'), 'export {};', 'utf8');

  const promptData = JSON.stringify({ templateSetVersion: 1, overrides: { setupRun: 'keep me' } }, null, 2);
  const recentData = JSON.stringify({ recentWorkspaces: ['D:\\example\\repo'] }, null, 2);
  const prefsData = JSON.stringify({ theme: 'dark', baseFontSize: 16 }, null, 2);
  await writeFile(path.join(dataDir, PROMPT_CONFIGURATION_FILENAME), promptData, 'utf8');
  await writeFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), recentData, 'utf8');
  await writeFile(path.join(dataDir, UI_PREFERENCES_FILENAME), prefsData, 'utf8');

  const sourceBefore = (await listAllPaths(EXTENSION_SOURCE_DIR)).map((entry) => entry.relative).sort();
  const pluginSrcBefore = (await listAllPaths(DEFAULT_PLUGIN_SOURCE_DIR)).map((entry) => entry.relative).sort();

  const { stdout } = await execFileAsync(process.execPath, [
    path.join(REPO_ROOT, 'scripts', 'sync-antigravity-plugin.mjs'),
    '--out',
    buildDir,
    '--target',
    targetDir,
  ], { cwd: REPO_ROOT });

  assert.match(stdout, /\[OK\] Matt Panel 已安装\/更新到 Antigravity（v/);
  assert.match(stdout, /OK: antigravity/);
  assert.equal(await exists(path.join(targetDir, 'stale-obsolete.txt')), false);
  assert.equal(await exists(path.join(targetDir, 'skills')), false);
  assert.equal(await exists(path.join(targetDir, 'server', 'obsolete-helper.mjs')), false);

  const verifiedTarget = await verifyBuiltPluginDirectory(targetDir);
  assert.equal(verifiedTarget.manifest.name, 'matt-panel');
  assert.equal(await exists(path.join(targetDir, 'server', 'git-prompt-model.mjs')), true);
  assert.equal(await exists(path.join(targetDir, 'server', 'commit-ticket-links.mjs')), true);
  assert.equal(await exists(path.join(targetDir, 'server', 'git-link-view-state.mjs')), false);
  assert.equal(
    await readFile(path.join(targetDir, 'app.html'), 'utf8'),
    await readFile(path.join(buildDir, 'app.html'), 'utf8'),
    '同步目标 app.html 应与构建产物一致',
  );

  // Repository source directories remain completely unchanged
  const sourceAfter = (await listAllPaths(EXTENSION_SOURCE_DIR)).map((entry) => entry.relative).sort();
  const pluginSrcAfter = (await listAllPaths(DEFAULT_PLUGIN_SOURCE_DIR)).map((entry) => entry.relative).sort();
  assert.deepEqual(sourceAfter, sourceBefore);
  assert.deepEqual(pluginSrcAfter, pluginSrcBefore);

  // Existing plugin data files remain byte-for-byte intact
  assert.equal(await readFile(path.join(dataDir, PROMPT_CONFIGURATION_FILENAME), 'utf8'), promptData);
  assert.equal(await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8'), recentData);
  assert.equal(await readFile(path.join(dataDir, UI_PREFERENCES_FILENAME), 'utf8'), prefsData);
});

test('buildAntigravityPlugin and syncAntigravityPlugin reject unsafe target or nested source directories', async (t) => {
  const tempRoot = await createTempDir(t, 'matt-plugin-unsafe-');
  const buildDir = path.join(tempRoot, 'dist-plugin');

  await assert.rejects(
    () => buildAntigravityPlugin({ outDir: path.join(DEFAULT_PLUGIN_SOURCE_DIR, 'nested') }),
    /不能与源码目录重叠或嵌套/,
  );
  await assert.rejects(
    () => buildAntigravityPlugin({ outDir: path.join(EXTENSION_SOURCE_DIR, 'nested') }),
    /不能与源码目录重叠或嵌套/,
  );
  await assert.rejects(
    () => syncAntigravityPlugin({ targetDir: REPO_ROOT, outDir: buildDir }),
    /拒绝同步到受保护目录/,
  );
  await assert.rejects(
    () => syncAntigravityPlugin({ targetDir: EXTENSION_SOURCE_DIR, outDir: buildDir }),
    /拒绝同步到受保护目录/,
  );
  await assert.rejects(
    () => syncAntigravityPlugin({ targetDir: path.join(DEFAULT_PLUGIN_SOURCE_DIR, 'assets'), outDir: buildDir }),
    /拒绝同步到受保护目录或其子目录/,
  );
  await assert.rejects(
    () => syncAntigravityPlugin({ targetDir: path.join(EXTENSION_SOURCE_DIR, 'tmp'), outDir: buildDir }),
    /拒绝同步到受保护目录或其子目录/,
  );
  await assert.rejects(
    () => syncAntigravityPlugin({ targetDir: path.join(os.homedir(), '.gemini', 'config', 'plugins'), outDir: buildDir }),
    /拒绝同步到受保护目录/,
  );
  await assert.rejects(
    () => syncAntigravityPlugin({ targetDir: path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'matt-panel'), outDir: buildDir }),
    /不能位于插件持久化数据目录内/,
  );
});

test('sync-antigravity-plugin.bat builds and syncs cleanly to a custom target directory on Windows', { skip: process.platform !== 'win32' }, async (t) => {
  const tempRoot = await createTempDir(t, 'matt-plugin-bat-');
  const buildDir = path.join(tempRoot, 'dist-plugin');
  const targetDir = path.join(tempRoot, 'installed-plugin');
  const batPath = path.join(REPO_ROOT, 'sync-antigravity-plugin.bat');

  assert.equal(await exists(batPath), true);

  const { stdout } = await execFileAsync(
    'cmd.exe',
    ['/d', '/c', batPath, '--quiet', '--out', buildDir, '--target', targetDir],
    {
      cwd: REPO_ROOT,
    },
  );

  assert.match(stdout, /\[OK\] Matt Panel 已安装\/更新到 Antigravity（v/);
  assert.match(stdout, /\[OK\] Matt Panel sync to Antigravity completed successfully\./);
  const verifiedTarget = await verifyBuiltPluginDirectory(targetDir);
  assert.equal(verifiedTarget.manifest.name, 'matt-panel');
  assert.equal(await exists(path.join(targetDir, 'app.html')), true);
});
