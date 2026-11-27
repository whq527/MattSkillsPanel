import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPanelServer } from '../server.mjs';
import { parseMattMarkdown } from '../markdown.mjs';
import { buildCopyPrompt } from '../prompts.mjs';
import { loadPromptConfiguration } from '../prompt-templates.mjs';

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));
const defaultPromptConfiguration = (await loadPromptConfiguration(extensionDirectory)).config;

async function createWorkspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'matt-local-panel-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function createPanel(t, options) {
  const panel = await createPanelServer(options);
  t.after(() => panel.close());
  return panel;
}

async function selectRoot(panel, root) {
  const origin = new URL(panel.url).origin;
  return fetch(`${origin}/api/select-root`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ root }),
  });
}

async function readObject(panel, id) {
  const origin = new URL(panel.url).origin;
  return fetch(`${origin}/api/read`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  });
}

async function postPanelApi(panel, endpoint, body = {}) {
  const origin = new URL(panel.url).origin;
  return fetch(`${origin}${endpoint}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function parseTicket(markdown, overrides = {}) {
  return parseMattMarkdown({
    markdown,
    kind: 'ticket',
    relativePath: '.scratch/demo/issues/18-example.md',
    featureName: 'demo',
    ticketNumber: '18',
    parentKind: 'spec',
    ticketNumbers: ['16', '17', '18'],
    ...overrides,
  });
}

test('scan assigns tickets by Type when spec and map coexist and keeps both parents normal', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'ambiguous');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Ambiguous spec\n');
  await writeFile(path.join(feature, 'map.md'), '# Ambiguous map\n');
  const taskMarkdown = '# Readable task\n\nType: task\nStatus: ready-for-agent\n\nTask body.\n';
  const decisionMarkdown = '# Readable research\n\nType: research\nStatus: open\n\nResearch body.\n';
  await writeFile(path.join(issues, 'unexpected-name.md'), taskMarkdown);
  await writeFile(path.join(issues, '19-research.md'), decisionMarkdown);

  const panel = await createPanel(t);
  const response = await selectRoot(panel, root);
  assert.equal(response.status, 200);
  const snapshot = await response.json();
  assert.equal(snapshot.parents.length, 2);
  for (const parent of snapshot.parents) {
    assert.notEqual(parent.recognition, '格式冲突');
    assert.doesNotMatch(parent.findings.join(' '), /同时存在 spec\.md 与 map\.md/);
  }
  const spec = snapshot.parents.find((item) => item.kind === 'spec');
  const map = snapshot.parents.find((item) => item.kind === 'map');
  assert.ok(spec);
  assert.ok(map);
  assert.equal(spec.ticketNumber, undefined);

  const task = snapshot.tickets.find((item) => item.ticketType === 'task');
  const decision = snapshot.tickets.find((item) => item.ticketType === 'research');
  assert.ok(task);
  assert.ok(decision);
  assert.equal(task.ticketNumber, null);
  assert.equal(decision.ticketNumber, '19');
  assert.match(task.findings.join(' '), /不符合 NN-slug\.md/);
  assert.equal(task.parentKind, 'spec');
  assert.equal(task.parentId, spec.id);
  assert.equal(task.featureName, 'ambiguous');
  assert.equal(task.ownershipConfirmed, true);
  assert.equal(decision.parentKind, 'map');
  assert.equal(decision.parentId, map.id);
  assert.equal(decision.ownershipConfirmed, true);
  assert.deepEqual(spec.childIds, [task.id]);
  assert.deepEqual(map.childIds, [decision.id]);
  assert.equal(snapshot.unowned.length, 0);

  const previewResponse = await readObject(panel, task.id);
  assert.equal(previewResponse.status, 200);
  const preview = await previewResponse.json();
  assert.equal(preview.markdown, taskMarkdown);
  assert.equal(preview.object.relativePath, task.relativePath);
  assert.deepEqual(preview.object.findings, task.findings);
  assert.equal(preview.object.recognition, task.recognition);

  const decisionPreviewResponse = await readObject(panel, decision.id);
  assert.equal(decisionPreviewResponse.status, 200);
  const decisionPreview = await decisionPreviewResponse.json();
  assert.equal(decisionPreview.object.ticketNumber, '19');
});

test('parent without an explicit title uses its feature name without a warning', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'title-fallback');
  await mkdir(feature, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), 'Status: done\n\nSpec body.\n');
  await writeFile(path.join(feature, 'map.md'), 'Status: open\n\nMap body.\n');

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();

  for (const kind of ['spec', 'map']) {
    const parent = snapshot.parents.find((item) => item.kind === kind);
    assert.equal(parent.title, 'title-fallback');
    assert.equal(parent.recognition, '已识别');
    assert.doesNotMatch(parent.findings.join(' '), /缺少可识别的一级标题或 DSH-TITLE/);
  }
});

test('tickets from the current to-tickets template infer task Type and preserve Category', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'skill-format');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Skill format spec\n');
  await writeFile(path.join(feature, 'map.md'), '# Skill format map\n');
  await writeFile(path.join(issues, '01-standard-ticket.md'),
    '# 01: Standard ticket\n\n'
      + '**What to build:** Support a skill-generated ticket without a Type field.\n\n'
      + '**Blocked by:** None (can start immediately)\n\n'
      + '**Category:** enhancement\n'
      + '**Label:** enhancement\n'
      + '**Status:** ready-for-agent\n\n'
      + '- [ ] The ticket is recognized.\n');

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const ticket = snapshot.tickets[0];
  const spec = snapshot.parents.find((item) => item.kind === 'spec');
  const map = snapshot.parents.find((item) => item.kind === 'map');

  assert.equal(ticket.ticketType, 'task');
  assert.equal(ticket.ticketTypeSource, 'inferred');
  assert.equal(ticket.category, 'enhancement');
  assert.deepEqual(ticket.labels, ['enhancement']);
  assert.equal(ticket.parentKind, 'spec');
  assert.equal(ticket.parentId, spec.id);
  assert.equal(ticket.recognition, '已识别');
  assert.deepEqual(spec.childIds, [ticket.id]);
  assert.deepEqual(map.childIds, []);

  const preview = await (await readObject(panel, ticket.id)).json();
  assert.equal(preview.object.category, 'enhancement');
  assert.equal(preview.object.ticketTypeSource, 'inferred');
});

test('Blocked by accepts safe .scratch-relative paths and resolves cross-feature state', async (t) => {
  const root = await createWorkspace(t);
  const makeFeature = async (name, tickets) => {
    const feature = path.join(root, '.scratch', name);
    const issues = path.join(feature, 'issues');
    await mkdir(issues, { recursive: true });
    await writeFile(path.join(feature, 'spec.md'), `# ${name}\n`);
    for (const [fileName, body] of tickets) await writeFile(path.join(issues, fileName), body);
  };
  await makeFeature('consumer', [
    ['01-ready.md', '# 01: Ready\n\nType: task\nStatus: ready-for-agent\nBlocked by: prerequisite/issues/02-done.md\n'],
    ['02-ready.md', '# 02: Ready\n\nType: task\nStatus: ready-for-agent\nBlocked by: prerequisite/issues/03-pending.md\n'],
  ]);
  await makeFeature('prerequisite', [
    ['02-done.md', '# 02: Done\n\nType: task\nStatus: done\n'],
    ['03-pending.md', '# 03: Pending\n\nType: task\nStatus: ready-for-agent\n'],
  ]);

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const readyTickets = snapshot.tickets.filter((item) => item.featureName === 'consumer');

  assert.deepEqual(readyTickets[0].blockedBy, ['prerequisite/issues/02-done.md']);
  assert.equal(readyTickets[0].blocked, false);
  assert.deepEqual(readyTickets[1].blockedBy, ['prerequisite/issues/03-pending.md']);
  assert.equal(readyTickets[1].blocked, true);
});

test('ticket with a missing Type-specific parent is grouped under one synthetic unknown parent', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'missing-map');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Existing spec\n');
  await writeFile(path.join(issues, '21-research.md'), '# Research\n\nType: research\n');
  await writeFile(path.join(issues, '22-research.md'), '# More research\n\nType: research\n');

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const unknownParents = snapshot.parents.filter((parent) => parent.virtual);
  assert.equal(unknownParents.length, 1);
  const unknownParent = unknownParents[0];
  const ticket = snapshot.tickets[0];
  assert.equal(unknownParent.id, 'virtual:missing-map');
  assert.match(unknownParent.virtualReason, /目录缺少 map\.md/);
  assert.equal((unknownParent.virtualReason.match(/目录缺少 map\.md；无法归属到决策票父对象。/g) || []).length, 1);
  assert.equal(ticket.parentId, unknownParent.id);
  assert.equal(ticket.ownershipConfirmed, false);
  assert.match(ticket.findings.join(' '), /目录缺少 map\.md；无法归属到决策票父对象/);
  const secondTicket = snapshot.tickets[1];
  assert.ok(secondTicket);
  assert.deepEqual(unknownParent.childIds, [ticket.id, secondTicket.id]);
  assert.equal(snapshot.unowned.length, 0);

  const ticketPreviewResponse = await readObject(panel, ticket.id);
  assert.equal(ticketPreviewResponse.status, 200);
  const ticketPreview = await ticketPreviewResponse.json();
  assert.deepEqual(ticketPreview.object.findings, ticket.findings);
  assert.equal(ticketPreview.object.recognition, ticket.recognition);

  const previewResponse = await readObject(panel, unknownParent.id);
  assert.equal(previewResponse.status, 200);
  const preview = await previewResponse.json();
  assert.equal(preview.unavailable, true);
  assert.match(preview.message, /由面板合成，无对应文件/);
  assert.equal(preview.markdown, undefined);
});

test('ticket with an unrecognized Type is grouped under the feature synthetic unknown parent', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'unknown-type');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Existing spec\n');
  await writeFile(path.join(feature, 'map.md'), '# Existing map\n');
  await writeFile(path.join(issues, '22-unknown.md'), '# Unknown\n\nType: incident\n');

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const unknownParents = snapshot.parents.filter((parent) => parent.virtual);
  assert.equal(unknownParents.length, 1);
  const ticket = snapshot.tickets[0];
  assert.equal(ticket.parentId, unknownParents[0].id);
  assert.equal(ticket.ownershipConfirmed, false);
  assert.match(ticket.findings.join(' '), /无法识别的 Type 值：incident/);
  assert.match(ticket.findings.join(' '), /无法识别 Type，无法确定归属父对象/);
  assert.deepEqual(unknownParents[0].childIds, [ticket.id]);
  assert.equal(snapshot.unowned.length, 0);
});

test('conflicting Type fields place a ticket under an unknown parent without confirming ownership', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'conflicting-type');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Existing spec\n');
  await writeFile(path.join(feature, 'map.md'), '# Existing map\n');
  await writeFile(path.join(issues, '23-conflict.md'), '# Conflicting ticket\n\nType: task\nType: research\n');

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const ticket = snapshot.tickets[0];
  const unknownParent = snapshot.parents.find((parent) => parent.virtual);
  assert.ok(unknownParent);
  assert.equal(ticket.parentId, unknownParent.id);
  assert.equal(ticket.ownershipConfirmed, false);
  assert.match(ticket.findings.join(' '), /票据含有重复的 Type 字段/);
  assert.match(ticket.findings.join(' '), /Type 字段互相冲突，无法确定归属父对象/);
  assert.deepEqual(snapshot.parents.find((parent) => parent.kind === 'spec').childIds, []);
});

test('automatically loads a safely accessible .scratch from the supplied session working directory', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'demo');
  await mkdir(feature, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Demo\n');

  const panel = await createPanel(t, { sessionWorkingDirectory: root });
  const response = await fetch(`${new URL(panel.url).origin}/api/session`);
  const snapshot = await response.json();

  assert.equal(response.status, 200);
  assert.equal(snapshot.root, root);
  assert.equal(snapshot.workspaceSource, 'automatic');
  assert.equal(snapshot.scratchPresent, true);
  assert.equal(snapshot.parents.length, 1);
});

test('refresh stays available and detects .scratch created after the session starts', async (t) => {
  const root = await createWorkspace(t);
  const panel = await createPanel(t, { sessionWorkingDirectory: root });
  const origin = new URL(panel.url).origin;
  const html = await (await fetch(`${origin}/`)).text();
  const refreshButton = /<button\b(?=[^>]*id="refresh-workspace")[^>]*>/.exec(html)?.[0];
  assert.ok(refreshButton);
  assert.doesNotMatch(refreshButton, /\sdisabled(?:\s|>)/);
  const initial = await (await fetch(`${origin}/api/session`)).json();

  assert.equal(initial.root, null);
  assert.equal(initial.refreshAvailable, true);

  const feature = path.join(root, '.scratch', 'initialized');
  await mkdir(feature, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Initialized spec\n');
  const response = await postPanelApi(panel, '/api/refresh');
  assert.equal(response.status, 200);
  const refreshed = await response.json();

  assert.equal(refreshed.root, root);
  assert.equal(refreshed.workspaceSource, 'automatic');
  assert.equal(refreshed.scratchPresent, true);
  assert.equal(refreshed.parents[0].title, 'Initialized spec');
});

test('refresh rescans only the selected root and rereads its selected file', async (t) => {
  const root = await createWorkspace(t);
  const otherRoot = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'demo');
  await mkdir(feature, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Before refresh\n');
  await mkdir(path.join(otherRoot, '.scratch', 'other'), { recursive: true });
  await writeFile(path.join(otherRoot, '.scratch', 'other', 'spec.md'), '# Wrong project\n');

  const panel = await createPanel(t);
  const selected = await (await selectRoot(panel, root)).json();
  const id = selected.parents[0].id;
  const selectedRoot = selected.root;
  await writeFile(path.join(feature, 'spec.md'), '# After refresh\n');

  const response = await postPanelApi(panel, '/api/refresh', { root: otherRoot });
  assert.equal(response.status, 200);
  const refreshed = await response.json();
  assert.equal(refreshed.root, selectedRoot);
  assert.equal(refreshed.parents.length, 1);
  assert.doesNotMatch(refreshed.parents[0].title, /Wrong project/);

  const previewResponse = await readObject(panel, id);
  assert.equal(previewResponse.status, 200);
  assert.equal((await previewResponse.json()).markdown, '# After refresh\n');
});

test('refresh removes deleted objects from the active scan and invalidates their read IDs', async (t) => {
  const root = await createWorkspace(t);
  const spec = path.join(root, '.scratch', 'demo', 'spec.md');
  await mkdir(path.dirname(spec), { recursive: true });
  await writeFile(spec, '# Demo\n');

  const panel = await createPanel(t);
  const selected = await (await selectRoot(panel, root)).json();
  const id = selected.parents[0].id;
  await rm(spec);

  const response = await postPanelApi(panel, '/api/refresh');
  assert.equal(response.status, 200);
  const refreshed = await response.json();
  assert.equal(refreshed.parents.length, 0);
  assert.equal((await readObject(panel, id)).status, 404);
});

test('refresh reports filesystem failure and disables reads from the invalidated snapshot', async (t) => {
  const root = await createWorkspace(t);
  const spec = path.join(root, '.scratch', 'demo', 'spec.md');
  await mkdir(path.dirname(spec), { recursive: true });
  await writeFile(spec, '# Demo\n');

  const panel = await createPanel(t);
  const selected = await (await selectRoot(panel, root)).json();
  await rm(root, { recursive: true, force: true });

  const response = await postPanelApi(panel, '/api/refresh');
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /刷新失败.*目录不可访问/);
  const restored = await (await fetch(`${new URL(panel.url).origin}/api/session`)).json();
  assert.equal(restored.root, selected.root);
  assert.match(restored.errors[0].reason, /刷新失败.*目录不可访问/);
  assert.equal((await readObject(panel, selected.parents[0].id)).status, 409);
});

test('open-workspace uses only the validated server-recorded root, never a request path', async (t) => {
  const root = await createWorkspace(t);
  const otherRoot = await createWorkspace(t);
  await mkdir(path.join(root, '.scratch'), { recursive: true });
  await mkdir(path.join(otherRoot, '.scratch'), { recursive: true });
  const opened = [];
  const panel = await createPanel(t, { openDirectory: async (folder) => opened.push(folder) });
  const selected = await (await selectRoot(panel, root)).json();

  const response = await postPanelApi(panel, '/api/open-workspace', { root: otherRoot });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.root, selected.root);
  assert.deepEqual(opened, [selected.root]);

  await panel.setSessionWorkspace(undefined);
  const unavailable = await postPanelApi(panel, '/api/open-workspace', { root: otherRoot });
  assert.equal(unavailable.status, 409);
  assert.deepEqual(opened, [selected.root]);
});

test('open-file resolves only a scanned safe Markdown object identifier', async (t) => {
  const root = await createWorkspace(t);
  const spec = path.join(root, '.scratch', 'demo', 'spec.md');
  await mkdir(path.dirname(spec), { recursive: true });
  await writeFile(spec, '# Demo\n');
  const opened = [];
  const panel = await createPanel(t, { openFile: async (filePath) => opened.push(filePath) });
  const snapshot = await (await selectRoot(panel, root)).json();
  const object = snapshot.parents[0];

  const response = await postPanelApi(panel, '/api/open-file', {
    id: object.id,
    relativePath: '..\\outside.md',
  });
  assert.equal(response.status, 200);
  assert.deepEqual(opened, [spec]);
  assert.equal((await response.json()).relativePath, object.relativePath);

  const invalid = await postPanelApi(panel, '/api/open-file', {
    id: 'parent:../../outside.md',
    relativePath: spec,
  });
  assert.equal(invalid.status, 404);
  assert.deepEqual(opened, [spec]);
});

test('copy prompt assembly expands shared sections and inserts the selected root literally', () => {
  const root = path.join(os.tmpdir(), 'repo-$&');
  const prompts = [
    buildCopyPrompt('newWayfinder', root, defaultPromptConfiguration),
    buildCopyPrompt('newSpec', root, defaultPromptConfiguration),
    buildCopyPrompt('newBugWayfinder', root, defaultPromptConfiguration),
  ];

  for (const prompt of prompts) {
    assert.doesNotMatch(prompt, /\{\{shared:|\{repo\}/);
    assert.match(prompt, /从第一性原理出发。/);
    assert.match(prompt, /## 调查（建议先查后问）/);
    assert.match(prompt, /matt-issue_list/);
    assert.doesNotMatch(prompt, /deck_/);
    assert.match(prompt, /suggest_next_steps/);
    assert.ok(prompt.includes(root));
  }
  assert.ok(prompts[0].endsWith('\n\n需求描述：'));
  assert.ok(prompts[1].endsWith('\n\n需求描述：'));
  for (const field of ['实际（', '期望（', '复现步骤（', '环境信息（']) {
    assert.ok(prompts[2].includes(field));
  }
});

test('setup prompt exactly matches the user-provided text regardless of root', async (t) => {
  const expected = `/setup-matt-pocock-skills

初始化本仓库配置（技能套件已安装；本命令仅记录 issue tracker / 标签词汇 / 文档路径，不安装、不克隆任何技能）：
1. 按技能流程选择 issue tracker：本仓库为本地文件 → 提议 Local markdown，由用户确认；
2. 初始化时按 setup-matt-pocock-skills 技能自身流程执行（issue tracker 选择 Local markdown；triage 标签保留默认五角色）；后续打标签严格遵循技能规则，不额外强制任何标签；
3. 完成后核对技能真实产物：docs/agents/issue-tracker.md + triage-labels.md + domain.md 及 AGENTS.md 的 ## Agent skills 块；再复查环境检查（setup 变绿）。本仓库的域文档布局已在初始化时与用户确认为 single-context（一个仓库共用一份根目录的 GLOSSARY.md，架构决定放 docs/adr/）：请把 single-context 这一句结论写进 docs/agents/domain.md，并让 AGENTS.md 的 ## Agent skills 块里 Domain docs 那一行也用这同一个词（技能要求的写法是「一行布局摘要 ＋ See docs/agents/domain.md」）；本次初始化不创建 GLOSSARY-MAP.md 与各子项目的 GLOSSARY.md，留到第一次真正写下词条时再建。如果这个仓库里已经有旧名的 CONTEXT.md 或 CONTEXT-MAP.md（新版技能只认 GLOSSARY.md 与 GLOSSARY-MAP.md），请把它们改名为 GLOSSARY.md 与 GLOSSARY-MAP.md，并把 docs/agents/domain.md 里写着旧名的地方一起改过来。

本次已选后端：Markdown — 生成 docs/agents/issue-tracker.md 时，把技能自带的本地模板（issue-tracker-local.md）逐字复制过去，模板里每一句做法说明都保持原样，不改写、不省略、不追加；仓库里票与规格的文件格式和位置，一律以这份模板为唯一依据。创建、读取和更新票据统一通过 matt-issue_create、matt-issue_get、matt-issue_list、matt-issue_patch 完成；遵循本项目工具参数和冲突检查，不手工改写票据文件。生成完读回这份文档，逐句核对与模板逐字相同。`;
  const root = await createWorkspace(t);
  for (const selectedRoot of [undefined, '', root]) {
    assert.equal(buildCopyPrompt('setupRun', selectedRoot, defaultPromptConfiguration), expected);
  }

  for (const kind of ['newWayfinder', 'newSpec', 'newBugWayfinder']) {
    assert.throws(() => buildCopyPrompt(kind, undefined, defaultPromptConfiguration), /请先选择或手动输入项目目录/);
    assert.throws(() => buildCopyPrompt(kind, '', defaultPromptConfiguration), /请先选择或手动输入项目目录/);
  }
});

test('explains missing or unusable automatic paths and leaves manual selection available', async (t) => {
  const root = await createWorkspace(t);
  const missingScratchPanel = await createPanel(t, { sessionWorkingDirectory: root });
  const missingScratch = await (await fetch(`${new URL(missingScratchPanel.url).origin}/api/session`)).json();
  assert.equal(missingScratch.root, null);
  assert.match(missingScratch.workspaceMessage, /\.scratch/);

  const missingDirectoryPanel = await createPanel(t, {
    sessionWorkingDirectory: path.join(root, 'not-present'),
  });
  const missingDirectory = await (await fetch(`${new URL(missingDirectoryPanel.url).origin}/api/session`)).json();
  assert.equal(missingDirectory.root, null);
  assert.match(missingDirectory.workspaceMessage, /不可用/);

  const unsafeRoot = path.join(root, 'not-a-directory');
  await writeFile(unsafeRoot, 'not a directory');
  const unsafePanel = await createPanel(t, { sessionWorkingDirectory: unsafeRoot });
  const unsafe = await (await fetch(`${new URL(unsafePanel.url).origin}/api/session`)).json();
  assert.equal(unsafe.root, null);
  assert.match(unsafe.workspaceMessage, /不能是符号链接|不可访问/);

  const unreadableScratchRoot = await createWorkspace(t);
  await writeFile(path.join(unreadableScratchRoot, '.scratch'), 'not a directory');
  const unreadableScratchPanel = await createPanel(t, {
    sessionWorkingDirectory: unreadableScratchRoot,
  });
  const unreadableScratch = await (await fetch(`${new URL(unreadableScratchPanel.url).origin}/api/session`)).json();
  assert.equal(unreadableScratch.root, null);
  assert.match(unreadableScratch.workspaceMessage, /不是目录/);

  const manual = await selectRoot(missingScratchPanel, root);
  const manuallySelected = await manual.json();
  assert.equal(manual.status, 200);
  assert.equal(manuallySelected.root, root);
  assert.equal(manuallySelected.workspaceSource, 'manual');
});

test('reports an unreadable .scratch directory when filesystem permissions enforce it', async (t) => {
  if (process.platform === 'win32') {
    t.skip('Windows ACL behavior is not represented by POSIX mode bits.');
    return;
  }

  const root = await createWorkspace(t);
  const scratch = path.join(root, '.scratch');
  await mkdir(scratch);
  await chmod(scratch, 0);
  t.after(() => chmod(scratch, 0o700).catch(() => {}));

  try {
    await readdir(scratch);
    await chmod(scratch, 0o700);
    t.skip('The current process can bypass directory mode bits.');
    return;
  } catch {
    // Permission denial is the condition this test verifies.
  }

  const panel = await createPanel(t, { sessionWorkingDirectory: root });
  const snapshot = await (await fetch(`${new URL(panel.url).origin}/api/session`)).json();
  assert.equal(snapshot.root, null);
  assert.match(snapshot.workspaceMessage, /无法安全使用|无法读取/);
});

test('switches session workspaces without retaining the prior root or manual selection', async (t) => {
  const firstRoot = await createWorkspace(t);
  const secondRoot = await createWorkspace(t);
  await mkdir(path.join(firstRoot, '.scratch'), { recursive: true });
  await mkdir(path.join(secondRoot, '.scratch'), { recursive: true });

  const panel = await createPanel(t, { sessionWorkingDirectory: firstRoot });
  const manualRoot = await createWorkspace(t);
  const manual = await selectRoot(panel, manualRoot);
  assert.equal((await manual.json()).workspaceSource, 'manual');

  await panel.setSessionWorkspace(secondRoot);
  const switched = await (await fetch(`${new URL(panel.url).origin}/api/session`)).json();
  assert.equal(switched.root, secondRoot);
  assert.equal(switched.workspaceSource, 'automatic');

  await panel.setSessionWorkspace(undefined);
  const unavailable = await (await fetch(`${new URL(panel.url).origin}/api/session`)).json();
  assert.equal(unavailable.root, null);
  assert.match(unavailable.workspaceMessage, /未提供/);
});

test('recognizes explanatory dependency rows and leaves directory-confirmed numeric parent keys alone', () => {
  const parsed = parseTicket(`<!-- parentKey: 00 -->
# 18: Example task
Type: task
Status: ready-for-agent
Blocked by: 16
**Blocked by:** 16: Establish the local Markdown panel

This prose mentions being blocked by 99 without declaring another dependency.
`);

  assert.deepEqual(parsed.blockedBy, ['16']);
  assert.equal(parsed.ownershipConfirmed, true);
  assert.notEqual(parsed.recognition, '格式冲突');
  assert.doesNotMatch(parsed.findings.join(' '), /Blocked by 字段|显式父级元数据/);
});

test('accepts explanatory None state without deriving dependencies from prose', () => {
  const parsed = parseTicket(`# 18: Example task
Type: task
Status: ready-for-agent
**Blocked by:** None (can start immediately)

The description says this work is blocked by waiting for review, as ordinary prose.
`);

  assert.deepEqual(parsed.blockedBy, []);
  assert.doesNotMatch(parsed.findings.join(' '), /Blocked by 含有无法识别的票号/);
  assert.notEqual(parsed.recognition, '格式冲突');
});

test('marks contradictory dependency rows and explicit parent keys as conflicts without guessing', () => {
  const parsed = parseTicket(`<!-- parentKey: 00 -->
<!-- DSH-PARENT: 01 -->
# 18: Example task
Type: task
Status: ready-for-agent
Blocked by: 16
**Blocked by:** 17: A different dependency
`);

  assert.equal(parsed.recognition, '格式冲突');
  assert.deepEqual(parsed.blockedBy, []);
  assert.equal(parsed.ownershipConfirmed, false);
  assert.match(parsed.findings.join(' '), /互相矛盾的 Blocked by 字段/);
  assert.match(parsed.findings.join(' '), /显式父级元数据重复且互相冲突/);
});


test('scan and read expose stable content hashes that change with Markdown', async (t) => {
  const root = await createWorkspace(t);
  const spec = path.join(root, '.scratch', 'demo', 'spec.md');
  await mkdir(path.dirname(spec), { recursive: true });
  await writeFile(spec, '# Initial content\n');

  const panel = await createPanel(t);
  const selected = await (await selectRoot(panel, root)).json();
  const id = selected.parents[0].id;
  const initialHash = selected.parents[0].contentHash;
  assert.match(initialHash, /^[a-f0-9]{64}$/);
  const session = await (await fetch(new URL('/api/session', panel.url))).json();
  assert.equal(session.parents.find((item) => item.id === id).contentHash, initialHash);

  const firstRefresh = await (await postPanelApi(panel, '/api/refresh')).json();
  const firstRefreshHash = firstRefresh.parents.find((item) => item.id === id).contentHash;
  const secondRefresh = await (await postPanelApi(panel, '/api/refresh')).json();
  const secondRefreshHash = secondRefresh.parents.find((item) => item.id === id).contentHash;
  assert.equal(firstRefreshHash, initialHash);
  assert.equal(secondRefreshHash, initialHash);

  await writeFile(spec, '# Updated by refresh\n');
  const changedScan = await (await postPanelApi(panel, '/api/refresh')).json();
  const changedHash = changedScan.parents.find((item) => item.id === id).contentHash;
  assert.notEqual(changedHash, initialHash);

  const scannedRead = await (await readObject(panel, id)).json();
  assert.equal(scannedRead.contentHash, changedHash);
  assert.equal(scannedRead.object.contentHash, changedHash);

  await writeFile(spec, '# Updated after scan\n');
  const directRead = await (await readObject(panel, id)).json();
  assert.match(directRead.contentHash, /^[a-f0-9]{64}$/);
  assert.notEqual(directRead.contentHash, changedHash);
  assert.equal(directRead.object.contentHash, directRead.contentHash);
});


test('deleted scan fingerprints do not remain on surviving objects', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'demo');
  await mkdir(feature, { recursive: true });
  const spec = path.join(feature, 'spec.md');
  const map = path.join(feature, 'map.md');
  await writeFile(spec, '# Removable specification\n');
  await writeFile(map, '# Surviving map\n');

  const panel = await createPanel(t);
  const selected = await (await selectRoot(panel, root)).json();
  const deleted = selected.parents.find((item) => item.kind === 'spec');
  const surviving = selected.parents.find((item) => item.kind === 'map');
  assert.notEqual(deleted.contentHash, surviving.contentHash);

  await rm(spec);
  const refreshed = await (await postPanelApi(panel, '/api/refresh')).json();
  assert.equal(refreshed.parents.some((item) => item.id === deleted.id), false);
  assert.equal(refreshed.parents.some((item) => item.id === surviving.id), true);
  assert.equal(refreshed.parents.find((item) => item.id === surviving.id).contentHash, surviving.contentHash);
  assert.equal([...refreshed.parents, ...refreshed.tickets]
    .some((item) => item.contentHash === deleted.contentHash), false);
});

test('parent progress counts only each ticket kind completion state', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'progress');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Progress spec\n');
  await writeFile(path.join(feature, 'map.md'), '# Progress map\n');
  await writeFile(path.join(issues, '01-done-task.md'), '# Done task\n\nType: task\nStatus: done\n');
  await writeFile(path.join(issues, '02-done-task.md'), '# Second done task\n\nType: task\nStatus: done\n');
  await writeFile(path.join(issues, '03-open-task.md'), '# Open task\n\nType: task\nStatus: ready-for-agent\n');
  await writeFile(path.join(issues, '04-resolved.md'), '# Resolved research\n\nType: research\nStatus: resolved\n');
  await writeFile(path.join(issues, '05-resolved.md'), '# Second resolved research\n\nType: research\nStatus: resolved\n');
  await writeFile(path.join(issues, '06-claimed.md'), '# Claimed research\n\nType: research\nStatus: claimed\n');

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const spec = snapshot.parents.find((item) => item.kind === 'spec');
  const map = snapshot.parents.find((item) => item.kind === 'map');

  assert.deepEqual(spec.progress, { done: 2, total: 3, percent: 67 });
  assert.deepEqual(map.progress, { done: 2, total: 3, percent: 67 });

  const task = snapshot.tickets.find((item) => item.relativePath.endsWith('03-open-task.md'));
  assert.equal(Object.hasOwn(task, 'progress'), false);
});

test('wontfix counts as terminal progress but does not satisfy a dependency', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'wontfix-progress');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Wontfix progress spec\n');
  await writeFile(path.join(issues, '01-done.md'), '# Done\n\nType: task\nStatus: done\n');
  await writeFile(path.join(issues, '02-wontfix.md'), '# Wontfix\n\nType: task\nStatus: wontfix\n');
  await writeFile(path.join(issues, '03-dependent.md'),
    '# Dependent\n\nType: task\nStatus: ready-for-agent\nBlocked by: 02\n');

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const spec = snapshot.parents.find((item) => item.kind === 'spec');
  const dependent = snapshot.tickets.find((item) => item.relativePath.endsWith('03-dependent.md'));

  assert.deepEqual(spec.progress, { done: 2, total: 3, percent: 67 });
  assert.equal(dependent.blocked, true);
});

test('parent without children reports zero percent and an unknown children set reports null', async (t) => {
  const root = await createWorkspace(t);
  const emptyFeature = path.join(root, '.scratch', 'empty');
  await mkdir(emptyFeature, { recursive: true });
  await writeFile(path.join(emptyFeature, 'spec.md'), '# Empty spec\n');
  await writeFile(path.join(emptyFeature, 'map.md'), '# Empty map\n');

  const blockedFeature = path.join(root, '.scratch', 'blocked');
  await mkdir(blockedFeature, { recursive: true });
  await writeFile(path.join(blockedFeature, 'spec.md'), '# Blocked spec\n');
  await writeFile(path.join(blockedFeature, 'map.md'), '# Blocked map\n');
  await writeFile(path.join(blockedFeature, 'issues'), 'not a directory\n');

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const emptySpec = snapshot.parents.find((item) => item.relativePath.startsWith('.scratch/empty/'));
  const blockedSpec = snapshot.parents.find((item) => item.relativePath.startsWith('.scratch/blocked/'));

  assert.deepEqual(emptySpec.progress, { done: 0, total: 0, percent: 0 });
  assert.equal(blockedSpec.progress, null);
  const readBlocked = await (await readObject(panel, blockedSpec.id)).json();
  assert.equal(readBlocked.object.progress, null);
});

test('unreadable children count toward a denominator but never toward completion', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'broken-child');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Broken child spec\n');
  await writeFile(path.join(issues, '01-done.md'), '# Done\n\nType: task\nStatus: done\n');
  await writeFile(
    path.join(issues, '02-oversized.md'),
    `# Oversized\n\nType: task\nStatus: done\n\n${'x'.repeat(1024 * 1024 + 16)}`,
  );

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const broken = snapshot.tickets.find((item) => item.relativePath.endsWith('02-oversized.md'));
  const spec = snapshot.parents.find((item) => item.kind === 'spec');
  const unknownParent = snapshot.parents.find((item) => item.kind === 'virtual-parent');

  assert.ok(broken.readError, 'the oversized ticket must be reported as unreadable');
  assert.equal(broken.ticketNumber, '02');
  assert.deepEqual(spec.progress, { done: 1, total: 1, percent: 100 });
  assert.deepEqual(unknownParent.progress, { done: 0, total: 1, percent: 0 });
});

test('duplicate and self-referencing dependencies do not derive a blocked conclusion', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'ambiguous-dependency');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Ambiguous spec\n');
  await writeFile(path.join(issues, '01-first.md'), '# First\n\nType: task\nStatus: done\n');
  await writeFile(path.join(issues, '01-second.md'), '# Second\n\nType: task\nStatus: needs-triage\n');
  await writeFile(path.join(issues, '02-self.md'), '# Self\n\nType: task\nStatus: needs-triage\nBlocked by: 02\n');
  await writeFile(path.join(issues, '03-duplicate.md'), '# Duplicate\n\nType: task\nStatus: needs-triage\nBlocked by: 01\n');

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const blocked = (name) => snapshot.tickets.find((item) => item.relativePath.endsWith(name)).blocked;

  assert.equal(blocked('02-self.md'), false);
  assert.equal(blocked('03-duplicate.md'), false);
});

test('parent status never overrides the child-derived progress', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'closed-parent');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Finished spec\n\nStatus: done\n');
  await writeFile(path.join(issues, '01-open.md'), '# Still open\n\nType: task\nStatus: needs-triage\n');

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const spec = snapshot.parents.find((item) => item.kind === 'spec');
  assert.equal(spec.status, 'done');
  assert.deepEqual(spec.progress, { done: 0, total: 1, percent: 0 });
});

test('a ticket is blocked when any declared dependency is not complete', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'blocking');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Blocking spec\n');
  await writeFile(path.join(feature, 'map.md'), '# Blocking map\n');
  await writeFile(path.join(issues, '01-done.md'), '# Finished\n\nType: task\nStatus: done\n');
  await writeFile(path.join(issues, '02-open.md'), '# Unfinished\n\nType: task\nStatus: in-progress\n');
  await writeFile(path.join(issues, '03-resolved.md'), '# Resolved\n\nType: research\nStatus: resolved\n');
  await writeFile(path.join(issues, '04-after-done.md'), '# After done\n\nType: task\nStatus: needs-triage\nBlocked by: 01\n');
  await writeFile(path.join(issues, '05-after-open.md'), '# After open\n\nType: task\nStatus: needs-triage\nBlocked by: 02\n');
  await writeFile(path.join(issues, '06-after-resolved.md'), '# After resolved\n\nType: research\nStatus: claimed\nBlocked by: 03\n');
  await writeFile(path.join(issues, '07-no-dependency.md'), '# No dependency\n\nType: task\nStatus: needs-triage\n');
  await writeFile(path.join(issues, '08-missing-dependency.md'), '# Missing dependency\n\nType: task\nStatus: needs-triage\nBlocked by: —\n');

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const blocked = (name) => snapshot.tickets.find((item) => item.relativePath.endsWith(name)).blocked;

  assert.equal(blocked('04-after-done.md'), false);
  assert.equal(blocked('05-after-open.md'), true);
  assert.equal(blocked('06-after-resolved.md'), false);
  assert.equal(blocked('07-no-dependency.md'), false);
  assert.equal(blocked('01-done.md'), false);
});

test('blocked and progress stay consistent when previewed', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'preview-consistency');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Preview spec\n');
  await writeFile(path.join(issues, '01-open.md'), '# Open\n\nType: task\nStatus: needs-triage\n');
  await writeFile(path.join(issues, '02-blocked.md'), '# Blocked\n\nType: task\nStatus: needs-triage\nBlocked by: 01\n');

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const spec = snapshot.parents.find((item) => item.kind === 'spec');
  const blockedTicket = snapshot.tickets.find((item) => item.relativePath.endsWith('02-blocked.md'));
  assert.equal(blockedTicket.blocked, true);

  const specPreview = await (await readObject(panel, spec.id)).json();
  assert.deepEqual(specPreview.object.progress, spec.progress);
  const ticketPreview = await (await readObject(panel, blockedTicket.id)).json();
  assert.equal(ticketPreview.object.blocked, true);
});

test('serves the refresh classifier as a same-origin JavaScript module', async (t) => {
  const panel = await createPanel(t);
  const response = await fetch(new URL('/refresh-change.mjs', panel.url));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/javascript; charset=utf-8/);
  assert.match(await response.text(), /export function classifyRefreshChange/);
});

test('serves the action modules the panel imports, and only same-origin', async (t) => {
  const panel = await createPanel(t);
  for (const [pathname, marker] of [
    ['/actions.mjs', /export function buildActionPrompt/],
    ['/action-templates.mjs', /export const TICKET_TEMPLATES/],
    ['/prompt-overrides.mjs', /export function promptTemplateText/],
    ['/markdown.mjs', /export function isCompletedStatus/],
    ['/card-filter.mjs', /export function deriveCardFilterView/],
  ]) {
    const response = await fetch(new URL(pathname, panel.url));
    assert.equal(response.status, 200, pathname);
    assert.match(response.headers.get('content-type'), /^text\/javascript; charset=utf-8/, pathname);
    assert.match(await response.text(), marker, pathname);
  }
});

test('the prompt-template editor exposes explicit save, cancel and preview controls', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const client = await (await fetch(new URL('/client.js', panel.url))).text();

  const promptTemplateView = html.slice(
    html.indexOf('<section id="prompt-template-view"'),
    html.indexOf('<dialog id="panel-settings-dialog"'),
  );
  assert.match(html, /id="prompt-templates"/);
  assert.match(html, /id="prompt-template-list"/);
  assert.match(html, /id="prompt-template-editor"/);
  assert.match(html, /id="prompt-template-file-path"/);
  assert.match(html, /<details id="prompt-placeholder-help"/);
  assert.match(html, /<summary>占位符说明<\/summary>/);
  assert.match(html, /\{repo\}.*当前项目根目录/);
  assert.match(html, /id="prompt-template-preview-button"/);
  assert.match(html, /id="prompt-template-save"/);
  assert.match(html, /id="prompt-template-cancel"/);
  assert.doesNotMatch(promptTemplateView, /恢复默认/);
  assert.match(client, /\/api\/prompt-templates\/preview/);
  assert.match(client, /promptTemplateFilePath\.textContent = result\.filePath/);
  assert.match(client, /放弃草稿并切换条目/);
});

test('toolbar keeps shortcuts on row two and uses labelled icons in narrow view', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();
  const primaryStart = html.indexOf('<div class="toolbar-row toolbar-primary-row">');
  const shortcutsStart = html.indexOf('<div class="toolbar-row toolbar-shortcuts-row"');
  const toolbarEnd = html.indexOf('</header>', shortcutsStart);
  assert.ok(primaryStart >= 0 && shortcutsStart > primaryStart && toolbarEnd > shortcutsStart);

  const primaryRow = html.slice(primaryStart, shortcutsStart);
  const shortcutsRow = html.slice(shortcutsStart, toolbarEnd);
  for (const id of ['refresh-workspace', 'prompt-templates', 'panel-settings']) {
    assert.ok(primaryRow.includes(`id="${id}"`), `${id} belongs to the primary row`);
  }
  const shortcutIds = ['new-requirement', 'new-bug', 'handoff', 'fixate'];
  let previous = -1;
  for (const id of shortcutIds) {
    const position = shortcutsRow.indexOf(`id="${id}"`);
    assert.ok(position > previous, `${id} follows the requested shortcut order`);
    previous = position;
  }
  assert.match(primaryRow, /id="prompt-templates"[^>]*aria-label="提示词模板"/);
  assert.match(primaryRow, /id="panel-settings"[^>]*aria-label="设置"/);
  assert.match(styles, /@media \(max-width: 800px\)[\s\S]*?\.toolbar-primary-row \.toolbar-button-label \{\s*display: none;/);
  assert.match(styles, /@media \(max-width: 800px\)[\s\S]*?\.toolbar-primary-row \.toolbar-button-icon \{\s*display: inline-block;/);
  const narrowStyles = styles.slice(styles.indexOf('@media (max-width: 520px)'));
  const narrowResponsiveStyles = styles.slice(styles.indexOf('@media (max-width: 800px)'), styles.indexOf('@media (max-width: 520px)'));
  assert.match(narrowResponsiveStyles, /\.toolbar-primary-row \{\s*flex-wrap:\s*nowrap;[^}]*\}/);
  assert.match(narrowStyles, /\.toolbar-primary-row \.directory-control \{\s*flex:\s*1 1 150px;/);
  assert.match(narrowStyles, /\.toolbar-primary-row \.toolbar-button \{\s*flex:\s*none;/);
});

test('session probe warns before use and exposes a named, read-only result flow', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();
  const probeButton = /<button\b(?=[^>]*id="session-probe")(?=[^>]*aria-describedby="session-probe-warning")(?=[^>]*title="[^"]*真实新建一次性会话[^"]*")[^>]*>/.exec(html)?.[0];

  assert.ok(probeButton);
  assert.match(probeButton, /aria-label="[^"]*实验性/);
  assert.match(html, /id="session-probe-warning"[^>]*>[^<]*可能真实新建一次性会话/);
  assert.match(html, /<pre id="session-probe-text"[^>]*>[^<]*<\/pre>/);
  assert.match(html, /<pre id="session-probe-initial-text"[^>]*>[^<]*<\/pre>/);
  assert.match(html, /id="session-probe-warning"[^>]*>[^<]*都会作为消息投递/);
  assert.doesNotMatch(html, /MattSkills 会话探测测试文本/);
  assert.match(html, /id="session-probe-result"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-labelledby="session-probe-result-label"/);
  assert.doesNotMatch(html, /只读面板：不会创建、切换/);
  assert.match(client, /getJson\('\/api\/session-probe'\)/);
  assert.match(client, /sessionProbeText\.textContent = .*probeText/);
  assert.match(client, /postJson\('\/api\/session-probe', \{\}\)/);
  assert.match(client, /sessionProbeButton\.disabled = true/);
  assert.match(client, /sessionProbeButton\.disabled = false/);
  assert.match(client, /sessionProbeResult\.textContent = '正在探测…'/);
  assert.match(client, /sessionProbeResult\.setAttribute\('aria-busy', 'true'\)/);
  assert.match(client, /sessionProbeResult\.setAttribute\('aria-busy', 'false'\)/);
  assert.match(client, /describeProbeReport/);
  assert.match(client, /新会话标识：/);
  assert.match(client, /error\.status === 409/);
  assert.match(client, /页面展示的固定文本与服务端报告不一致/);
  assert.doesNotMatch(client, /已预填|已填入|已插入输入框|已发送/);
  assert.match(styles, /@media \(max-width: 520px\)[\s\S]*?\.toolbar-primary-row \{\s*flex-wrap:\s*wrap;/);
});

test('settings expose persistent overall, card-title and card-label font sizes', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();

  assert.match(html, /id="panel-settings"[^>]*aria-haspopup="dialog"/);
  assert.match(html, /<dialog id="panel-settings-dialog"/);
  assert.match(html, /id="panel-font-size" type="range" min="12" max="20" step="1" value="14"/);
  assert.match(html, /id="card-title-font-size" type="range" min="11" max="20" step="1" value="13"/);
  assert.match(html, /id="card-label-font-size" type="range" min="9" max="16" step="1" value="10"/);
  assert.match(html, /id="panel-font-size-value"[^>]*>14 px<\/output>/);
  assert.match(client, /localStorage\.getItem\(preference\.key\)/);
  assert.match(client, /localStorage\.setItem\(preference\.key/);
  assert.match(client, /matt-local-panel\.font-size/);
  assert.match(client, /matt-local-panel\.card-title-font-size/);
  assert.match(client, /matt-local-panel\.card-label-font-size/);
  assert.match(client, /--base-font-size/);
  assert.match(styles, /--card-title-font-size:\s*13px/);
  assert.match(styles, /--card-label-font-size:\s*10px/);
  assert.match(styles, /font-size:\s*var\(--card-title-font-size\)/);
  assert.match(styles, /font-size:\s*var\(--card-label-font-size\)/);
  assert.match(styles, /--base-font-size:\s*14px/);
  assert.match(styles, /font:\s*var\(--base-font-size\)\/1\.6/);
});

test('the page wires a copy-only action control for cards and shortcuts', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  assert.match(html, /id="handoff"/);
  assert.match(html, /id="fixate"/);

  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  assert.match(client, /buildActionPrompt/);
  assert.match(client, /buildShortcutPrompt/);
  assert.match(client, /createCardAction/);
  const cardMarkup = client.slice(client.indexOf('function createCard('), client.indexOf('function createCardTools('));
  assert.ok(cardMarkup.indexOf('card-top-row') < cardMarkup.indexOf('card-main'));
  assert.ok(cardMarkup.indexOf('card-main') < cardMarkup.indexOf('card-facts'));
  assert.ok(cardMarkup.indexOf('for (const label of (item.labels') < cardMarkup.indexOf('Blocked by:'));
  assert.match(client, /groupIndex % 2 \? ' object-group--alternate'/);
  assert.match(client, /function createCardTools/);
  assert.match(client, /function absoluteMarkdownPath/);
  assert.match(client, /\/api\/open-file/);
  assert.match(client, /复制「\$\{item\.title \|\| '当前对象'\}」Markdown 文件的绝对路径/);
  assert.match(client, /在 VS Code 中打开「\$\{item\.title \|\| '当前对象'\}」Markdown 文件/);
  const toolStart = client.indexOf('function createCardTools');
  const progressIndex = client.indexOf('tools.appendChild(progressMeter(item.progress))', toolStart);
  const copyIndex = client.indexOf("makeIcon('copy')", toolStart);
  const openIndex = client.indexOf("makeIcon('openFile')", toolStart);
  assert.ok(progressIndex < copyIndex && copyIndex < openIndex, 'card tools are ordered progress, copy path, open file');
  const copyCalls = [...client.matchAll(/navigator\.clipboard\.writeText\(/g)];
  assert.equal(copyCalls.length, 1, 'clipboard writes are centralised in one guarded helper');
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();
  assert.match(styles, /\.card-tools\s*\{[^}]*position:\s*absolute/);
  assert.doesNotMatch(styles, /\.object-card-layout/);
  assert.match(styles, /\.object-group\s*\{[^}]*background:\s*var\(--surface-muted\)/);
  assert.match(styles, /\.object-group--alternate\s*\{\s*background:\s*var\(--paper-deep\)/);
  // 任何路径都不得触碰会话草稿、创建或切换会话。
  assert.doesNotMatch(client, /joinSession|createSession|switchSession|sessionDraft|insertText/);
});

const MATT_SKILL_NAMES = [
  'ask-matt', 'setup-matt-pocock-skills', 'wayfinder', 'grill-me', 'grill-with-docs',
  'to-spec', 'to-tickets', 'implement', 'handoff', 'research', 'prototype', 'triage',
  'wizard', 'code-review', 'diagnosing-bugs', 'retro', 'grilling', 'domain-modeling',
  'to-questionnaire', 'implement-spec', 'tdd', 'codebase-design',
  'improve-codebase-architecture', 'pr', 'teach', 'wait-what', 'writing-for-agents',
];

test('serves the bundled Matt skill catalog without a selected workspace', async (t) => {
  const panel = await createPanel(t);
  const response = await fetch(new URL('/api/skills', panel.url));
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.deepEqual(body.skills.map((skill) => skill.name).sort(), [...MATT_SKILL_NAMES].sort());
  for (const skill of body.skills) {
    assert.deepEqual(Object.keys(skill).sort(), ['command', 'name', 'summary'], skill.name);
    assert.equal(skill.command, `/${skill.name}`);
    assert.match(skill.summary, /[\u4e00-\u9fff]/, `${skill.name} carries a Chinese summary`);
    assert.ok(skill.summary.length <= 60, `${skill.name} has a short summary`);
  }
  assert.ok(!body.skills.some((skill) => skill.name === 'find-skills'), 'user-installed skills stay out');
});

test('session probe reports an unsupported capability without requiring a workspace', async (t) => {
  const panel = await createPanel(t);
  const before = await (await fetch(new URL('/api/session', panel.url))).json();
  assert.equal(before.root, null);

  const textResponse = await fetch(new URL('/api/session-probe', panel.url));
  assert.equal(textResponse.status, 200);
  const { probeText } = await textResponse.json();
  assert.equal(typeof probeText, 'string');
  assert.match(probeText, /^MattSkills 会话探测/);

  const response = await postPanelApi(panel, '/api/session-probe');
  assert.equal(response.status, 200);
  const report = await response.json();
  assert.equal(report.capability, 'unsupported');
  assert.equal(report.probeText, probeText);
  assert.deepEqual(report.stages, [
    { name: '创建一次性会话', status: '不支持' },
    { name: '投递探测文本', status: '未执行' },
  ]);
  assert.match(report.conclusion, /宿主不支持/);
  assert.doesNotMatch(report.conclusion, /已预填|已填入|已插入输入框|已发送/);

  const after = await (await fetch(new URL('/api/session', panel.url))).json();
  assert.deepEqual(after, before);
});

test('session probe POST retains origin, JSON content-type and body-size checks', async (t) => {
  const panel = await createPanel(t);
  const origin = new URL(panel.url).origin;
  const wrongOrigin = await fetch(new URL('/api/session-probe', panel.url), {
    method: 'POST',
    headers: { origin: 'http://example.test', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(wrongOrigin.status, 403);

  const wrongContentType = await fetch(new URL('/api/session-probe', panel.url), {
    method: 'POST',
    headers: { origin, 'content-type': 'text/plain' },
    body: '{}',
  });
  assert.equal(wrongContentType.status, 415);

  const oversized = await fetch(new URL('/api/session-probe', panel.url), {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ payload: 'x'.repeat(16 * 1024) }),
  });
  assert.equal(oversized.status, 413);
});

test('session probe creates one session then delivers only the fixed probe text', async (t) => {
  const calls = { configure: [], create: [], message: [] };
  let releaseCreate;
  const capability = () => ({
    configure: async (options) => { calls.configure.push(options); },
    createSession: async (prompt) => {
      calls.create.push(prompt);
      return { sessionId: 'probe-session-1' };
    },
    messageSession: async (targetSessionId, message) => {
      calls.message.push({ targetSessionId, message });
      return { accepted: true };
    },
  });
  const panel = await createPanel(t, { sessionCapability: capability });
  const before = await (await fetch(new URL('/api/session', panel.url))).json();

  const texts = await (await fetch(new URL('/api/session-probe', panel.url))).json();
  assert.equal(typeof texts.initialTaskText, 'string');
  assert.ok(texts.initialTaskText.length > 0);

  const response = await postPanelApi(panel, '/api/session-probe');
  assert.equal(response.status, 200);
  const report = await response.json();

  assert.equal(report.capability, 'available');
  assert.equal(report.newSessionId, 'probe-session-1');
  assert.deepEqual(report.stages, [
    { name: '创建一次性会话', status: '已创建会话' },
    { name: '投递探测文本', status: '已作为消息投递' },
  ]);
  assert.equal(calls.create.length, 1);
  assert.equal(calls.create[0], texts.initialTaskText);
  assert.deepEqual(calls.message, [{ targetSessionId: 'probe-session-1', message: texts.probeText }]);
  assert.equal(report.probeText, texts.probeText);
  assert.match(report.conclusion, /一次性实验会话/);
  assert.match(report.conclusion, /自行关闭/);
  assert.doesNotMatch(JSON.stringify(report), /已预填|已填入|已插入输入框|已发送/);

  const after = await (await fetch(new URL('/api/session', panel.url))).json();
  assert.deepEqual(after, before);
});

test('session probe reports create failure as failed and skips delivery', async (t) => {
  const sent = [];
  const panel = await createPanel(t, {
    sessionCapability: () => ({
      configure: async () => {},
      createSession: async () => { throw new Error('宿主未注册创建处理器：sessionManagement.create missing'); },
      messageSession: async (...args) => { sent.push(args); return { accepted: true }; },
    }),
  });

  const report = await (await postPanelApi(panel, '/api/session-probe')).json();
  assert.equal(report.capability, 'available');
  assert.equal(report.newSessionId, undefined);
  assert.equal(report.stages[0].status, '失败');
  assert.match(report.stages[0].errorSummary, /sessionManagement\.create missing/);
  assert.equal(report.stages[1].status, '未执行');
  assert.equal(sent.length, 0);
  assert.match(report.conclusion, /未向任何会话投递/);
});

test('session probe keeps the new session id when delivery is rejected', async (t) => {
  const panel = await createPanel(t, {
    sessionCapability: () => ({
      configure: async () => {},
      createSession: async () => ({ sessionId: 'probe-session-2' }),
      messageSession: async () => { throw new Error('目标会话不在同一进程内'); },
    }),
  });

  const report = await (await postPanelApi(panel, '/api/session-probe')).json();
  assert.equal(report.newSessionId, 'probe-session-2');
  assert.equal(report.stages[0].status, '已创建会话');
  assert.equal(report.stages[1].status, '失败');
  assert.match(report.stages[1].errorSummary, /同一进程/);
  assert.match(report.conclusion, /自行关闭/);
});

test('session probe reports "正在探测" for a concurrent request without a second create', async (t) => {
  let creates = 0;
  let releaseCreate;
  let signalStarted;
  const started = new Promise((resolve) => { signalStarted = resolve; });
  const gate = new Promise((resolve) => { releaseCreate = resolve; });
  const panel = await createPanel(t, {
    sessionCapability: () => ({
      configure: async () => {},
      createSession: async () => {
        creates += 1;
        signalStarted();
        await gate;
        return { sessionId: 'probe-session-3' };
      },
      messageSession: async () => ({ accepted: true }),
    }),
  });

  const first = postPanelApi(panel, '/api/session-probe');
  await started;
  const second = await postPanelApi(panel, '/api/session-probe');
  assert.equal(second.status, 409);
  assert.match((await second.json()).error, /正在探测/);

  releaseCreate();
  assert.equal((await first).status, 200);
  assert.equal(creates, 1);
});

test('session probe degrades to "unsupported" when the capability cannot be built', async (t) => {
  const panel = await createPanel(t, {
    sessionCapability: () => { throw new Error('扩展尚未加入宿主会话。'); },
  });

  const report = await (await postPanelApi(panel, '/api/session-probe')).json();
  assert.equal(report.capability, 'unsupported');
  assert.deepEqual(report.stages, [
    { name: '创建一次性会话', status: '不支持' },
    { name: '投递探测文本', status: '未执行' },
  ]);
});

test('session probe leaves the selected workspace snapshot and Markdown untouched', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'probe-check');
  await mkdir(path.join(feature, 'issues'), { recursive: true });
  const spec = path.join(feature, 'spec.md');
  await writeFile(spec, '# Probe check\nStatus: ready-for-agent\n');
  const panel = await createPanel(t, { sessionWorkingDirectory: root });
  const before = await (await fetch(new URL('/api/session', panel.url))).json();
  const beforeContent = await readFile(spec, 'utf8');

  await fetch(new URL('/api/session-probe', panel.url));
  const response = await postPanelApi(panel, '/api/session-probe');
  assert.equal(response.status, 200);

  const after = await (await fetch(new URL('/api/session', panel.url))).json();
  assert.deepEqual(after, before);
  assert.equal(await readFile(spec, 'utf8'), beforeContent);
  assert.deepEqual((await readdir(feature)).sort(), ['issues', 'spec.md']);
});

test('the session probe follows the skills entry at the end of the toolbar row', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();

  const primaryStart = html.indexOf('<div class="toolbar-row toolbar-primary-row">');
  const shortcutsStart = html.indexOf('<div class="toolbar-row toolbar-shortcuts-row"');
  const primaryRow = html.slice(primaryStart, shortcutsStart);
  const skillsPosition = primaryRow.indexOf('id="skills"');
  assert.ok(skillsPosition > primaryRow.indexOf('id="refresh-workspace"'), '技能入口在刷新之后');
  assert.ok(skillsPosition > primaryRow.indexOf('id="panel-settings"'), '技能入口是刷新行末尾');
  assert.match(primaryRow, /id="skills"[^>]*aria-label="技能"/);
  const probePosition = primaryRow.indexOf('id="session-probe"');
  assert.ok(probePosition > skillsPosition, '会话探测位于工具栏行末尾');
  assert.ok(!primaryRow.slice(probePosition + 'id="session-probe"'.length).includes('<button'), '探测入口是工具栏行末尾按钮');

  assert.match(html, /<section id="skill-view"[^>]*hidden[^>]*aria-labelledby="skill-heading"/);
  assert.match(html, /id="skill-list"/);
  assert.match(html, /id="close-skill-view"/);
  assert.match(html, /id="manual-root"/);
  assert.ok(html.indexOf('id="skill-view"') > html.indexOf('id="prompt-template-view"'), '技能视图与任务视图分离');

  const copyStart = client.indexOf('async function copySkillCommand');
  assert.ok(copyStart > 0, 'client 提供复制技能命令的实现');
  const copyBlock = client.slice(copyStart, client.indexOf('\nasync function', copyStart + 10));
  assert.match(copyBlock, /writeClipboard\(skill\.command\)/);
  assert.doesNotMatch(copyBlock, /summary|detail|markdown/);
  const writeStart = client.indexOf('async function writeClipboard');
  const writeBlock = client.slice(writeStart, client.indexOf('\nasync function', writeStart + 10));
  assert.match(writeBlock, /navigator\.clipboard\.writeText\(text\)/, '只允许写入传入文本');
  assert.equal((client.match(/navigator\.clipboard\.writeText\(/g) || []).length, 1,
    '剪贴板写入收敛到一处，避免各路径重复守卫');
  assert.match(client, /\/api\/skills/);
  assert.doesNotMatch(client, /joinSession|createSession|switchSession|sessionDraft|insertText/, '技能浏览不触碰会话');

  assert.match(styles, /\.skill-view\s*\{/);
  assert.match(styles, /\.skill-command\s*\{/);
  assert.match(styles, /\.skill-load\s*\{/);
});

test('reports a missing skill catalog instead of an empty or invented list', async (t) => {
  const emptyDirectory = await createWorkspace(t);
  const panel = await createPanel(t, { skillDirectory: emptyDirectory });

  const response = await fetch(new URL('/api/skills', panel.url));
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.match(body.error, /技能目录/);
  assert.match(body.error, /读取失败/);
  assert.equal(body.skills, undefined, '失败时不返回空目录');

  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const html = await (await fetch(new URL('/', panel.url))).text();
  assert.match(client, /skillError\.textContent = `无法读取技能目录：\$\{error\.message\}`/, '客户端写入明确错误');
  assert.match(client, /skillList\.replaceChildren\(\)/, '加载失败时清空而不保留旧列表');
  // 错误区必须在技能视图内且可见：视图先显示再加载，否则错误提示被 hidden 吞掉。
  const viewStart = html.indexOf('<section id="skill-view"');
  const viewEnd = html.indexOf('</section>', viewStart);
  assert.ok(html.slice(viewStart, viewEnd).includes('id="skill-error"'), '错误区位于技能视图内');
  const openBlock = client.slice(client.indexOf('async function openSkillView'),
    client.indexOf('\nfunction ', client.indexOf('async function openSkillView') + 10));
  assert.ok(openBlock.indexOf('skillView.hidden = false') < openBlock.indexOf("getJson('/api/skills')"),
    '先显示视图再加载技能目录');
  assert.doesNotMatch(openBlock, /skillView\.hidden = true/, '加载失败不隐藏承载错误提示的视图');
});

test('browsing the skill catalog leaves the workspace scan and .scratch untouched', async (t) => {
  const root = await createWorkspace(t);
  const issues = path.join(root, '.scratch', 'demo', 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(root, '.scratch', 'demo', 'spec.md'), '# Demo spec\n');
  await writeFile(path.join(issues, '01-first.md'), '# First\n\nType: task\nStatus: open\n');

  const panel = await createPanel(t, { sessionWorkingDirectory: root });
  const before = await (await fetch(new URL('/api/session', panel.url))).json();
  await (await fetch(new URL('/api/skills', panel.url))).json();
  const after = await (await fetch(new URL('/api/session', panel.url))).json();

  assert.equal(after.root, before.root);
  assert.deepEqual(after.tickets, before.tickets);
  assert.deepEqual(after.parents, before.parents);
  assert.deepEqual((await readdir(path.join(root, '.scratch', 'demo'))).sort(), ['issues', 'spec.md']);
  assert.deepEqual(await readdir(issues), ['01-first.md']);
});

test('serves a complete bilingual body for all 27 skills', async (t) => {
  const panel = await createPanel(t);
  const catalog = await (await fetch(new URL('/api/skills', panel.url))).json();
  assert.equal(catalog.skills.length, 27);

  for (const skill of catalog.skills) {
    const bodies = {};
    for (const lang of ['zh', 'en']) {
      const response = await fetch(new URL(`/api/skills/${skill.name}/${lang}`, panel.url));
      assert.equal(response.status, 200, `${skill.name}/${lang} 可读取`);
      const detail = await response.json();
      assert.deepEqual(Object.keys(detail).sort(), ['body', 'command', 'headings', 'lang', 'name']);
      assert.equal(detail.name, skill.name, '详情仍指向同一技能');
      assert.equal(detail.lang, lang);
      assert.equal(detail.command, skill.command);
      assert.ok(detail.body.trim().length > 0, `${skill.name}/${lang} 正文非空`);
      assert.doesNotMatch(detail.body.trimStart(), /^---/, `${skill.name}/${lang} 正文已剥离 frontmatter`);
      assert.doesNotMatch(detail.body, /^name:\s/m, `${skill.name}/${lang} 正文不含 frontmatter 字段`);
      bodies[lang] = detail;
    }

    assert.doesNotMatch(bodies.en.body, /[\u4e00-\u9fff]/, `${skill.name} 英文原文不含中文冒充`);
    assert.match(bodies.zh.body, /[\u4e00-\u9fff]/, `${skill.name} 中文正文是真实译文`);
    assert.equal(bodies.zh.headings.length, bodies.en.headings.length,
      `${skill.name} 中文与英文的章节数量逐项对应`);

    for (const heading of [...bodies.en.headings, ...bodies.zh.headings]) {
      assert.deepEqual(Object.keys(heading).sort(), ['id', 'level', 'text']);
      assert.ok(heading.text.trim());
      assert.ok(heading.level >= 1 && heading.level <= 6);
    }
    for (const lang of ['zh', 'en']) {
      const ids = bodies[lang].headings.map((heading) => heading.id);
      assert.equal(new Set(ids).size, ids.length, `${skill.name}/${lang} 章节锚点唯一`);
    }
  }
});

test('reports a missing language body instead of substituting the other language', async (t) => {
  const directory = await createWorkspace(t);
  await mkdir(path.join(directory, 'skills', 'en'), { recursive: true });
  await mkdir(path.join(directory, 'skills', 'zh'), { recursive: true });
  const catalog = JSON.parse(await readFile(path.join(extensionDirectory, 'skills', 'index.json'), 'utf8'));
  await writeFile(path.join(directory, 'skills', 'index.json'), JSON.stringify(catalog));
  const [first] = catalog.skills;
  await writeFile(path.join(directory, 'skills', 'en', `${first.name}.md`),
    await readFile(path.join(extensionDirectory, 'skills', 'en', `${first.name}.md`), 'utf8'));

  const panel = await createPanel(t, { skillDirectory: directory });

  const missing = await fetch(new URL(`/api/skills/${first.name}/zh`, panel.url));
  assert.equal(missing.status, 404, '缺失的中文正文是明确失败，不是空正文');
  const missingBody = await missing.json();
  assert.match(missingBody.error, new RegExp(first.name));
  assert.match(missingBody.error, /中文/);
  assert.match(missingBody.error, /缺失|读取失败/);
  assert.equal(missingBody.body, undefined, '缺失时不回退成另一种语言');

  const present = await fetch(new URL(`/api/skills/${first.name}/en`, panel.url));
  assert.equal(present.status, 200, '另一种语言仍可独立读取');
});

test('rejects unknown skill names and unsupported languages', async (t) => {
  const panel = await createPanel(t);

  const unknown = await fetch(new URL('/api/skills/not-a-matt-skill/zh', panel.url));
  assert.equal(unknown.status, 404);
  assert.match((await unknown.json()).error, /not-a-matt-skill/);

  const unsupported = await fetch(new URL('/api/skills/implement/fr', panel.url));
  assert.equal(unsupported.status, 404);
  assert.match((await unsupported.json()).error, /不支持的语言/);

  const traversal = await fetch(new URL('/api/skills/..%2F..%2Fserver/zh', panel.url));
  assert.equal(traversal.status, 404, '拒绝越出技能正文目录的名称');
});

test('the skill detail exposes close, language toggle and section navigation', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();

  assert.match(html, /<section id="skill-detail"[^>]*hidden[^>]*aria-labelledby="skill-detail-heading"/);
  assert.match(html, /id="skill-detail-heading"[^>]*tabindex="-1"/);
  assert.match(html, /id="close-skill-detail"[^>]*aria-label="[^"]*关闭技能详情/);
  assert.match(html, /id="skill-detail-lang"[^>]*role="group"[^>]*aria-label="[^"]*语言/);
  assert.match(html, /data-skill-lang="zh"[^>]*aria-pressed="true"/, '默认语言是中文');
  assert.match(html, /data-skill-lang="en"[^>]*aria-pressed="false"/);
  assert.match(html, /id="skill-detail-toc"[^>]*aria-label="[^"]*章节/);
  assert.match(html, /id="skill-detail-body"[^>]*tabindex="0"/, '正文可独立聚焦并滚动');
  assert.match(html, /id="skill-detail-error"[^>]*role="alert"/);
  assert.ok(html.indexOf('id="skill-detail"') > html.indexOf('id="skill-view"'), '详情与目录是两个视图');

  // 列表每项都有可发现的“详情”操作，且打开详情不复制命令。
  assert.match(client, /makeElement\('button', 'skill-detail-open', '详情'\)/, '每项都有“详情”按钮');
  assert.match(client, /detail\.setAttribute\('aria-label', `[^`]*\$\{skill\.command\}[^`]*`\)/,
    '“详情”按钮有可读名称并指明技能');
  assert.match(client, /detail\.addEventListener\('click', \(\) => void openSkillDetail\(skill, detail\)\)/,
    '“详情”只打开说明');
  assert.match(client, /load\.addEventListener\('click', \(\) => void copySkillCommand\(skill\)\)/,
    '只有“加载”触发复制');
  assert.match(client, /\/api\/skills\/\$\{[^}]+\}\/\$\{[^}]+\}/, '详情按技能名与语言请求正文');
  assert.match(client, /skillList\.scrollTop/, '打开详情时记录目录滚动位置');
  assert.match(client, /skillList\.scrollTop = skillListScrollTop/, '关闭详情后恢复原列表位置');
  assert.match(client, /skillDetailTrigger\?\.isConnected\) skillDetailTrigger\.focus\(\{ preventScroll: true \}\)/,
    '关闭详情后焦点回到触发处');
  assert.match(client, /activeSkillDetail = \{ \.\.\.activeSkillDetail, lang, command: result\.command \}/,
    '切换语言仍停留在同一技能');
  assert.doesNotMatch(client.slice(client.indexOf('async function loadSkillDetailLanguage'),
    client.indexOf('async function openSkillDetail')), /name:/,
    '切换语言不会换成另一个技能');
  assert.match(client, /skillDetailToc\.replaceChildren\(\)/, '章节导航每次重建');
  assert.match(client, /skillHeadingElements\.get\(heading\.id\)/, '章节按钮跳到正文里对应的标题节点');
  assert.match(client, /data-skill-lang/, '语言切换按钮可被识别');

  assert.match(styles, /\.skill-detail-body\s*\{[^}]*overflow:\s*auto/);
  assert.match(styles, /\.skill-detail-toc\s*\{/);
});

test('skill detail renders markdown as inert text so raw HTML cannot execute', async (t) => {
  const panel = await createPanel(t);
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const html = await (await fetch(new URL('/', panel.url))).text();

  assert.doesNotMatch(client, /\.innerHTML\s*=/, '正文只能通过 DOM 节点写入');
  assert.doesNotMatch(client, /insertAdjacentHTML|outerHTML|document\.write/);
  const renderStart = client.indexOf('function renderMarkdown');
  const renderBlock = client.slice(renderStart, client.indexOf('\nfunction ', renderStart + 10));
  assert.match(renderBlock, /textContent/, 'Markdown 内容按文本写入');
  assert.match(renderBlock, /renderInline/, '行内格式同样走受控渲染');

  // 严格 CSP：页面自身不带内联脚本与内联样式，脚本只能来自本服务。
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, '没有内联脚本');
  assert.doesNotMatch(html, / on[a-z]+=/i, '没有内联事件处理器');
  const served = await fetch(new URL('/', panel.url));
  assert.match(served.headers.get('content-security-policy'), /script-src 'self'/);
  assert.doesNotMatch(served.headers.get('content-security-policy'), /unsafe-inline/);
});

test('skill detail never touches the workspace or the session', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'demo');
  await mkdir(path.join(feature, 'issues'), { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Demo spec\n');

  const panel = await createPanel(t, { sessionWorkingDirectory: root });
  const before = await (await fetch(new URL('/api/session', panel.url))).json();
  for (const name of ['implement', 'pr', 'teach']) {
    for (const lang of ['zh', 'en']) {
      const response = await fetch(new URL(`/api/skills/${name}/${lang}`, panel.url));
      assert.equal(response.status, 200);
      const detail = await response.json();
      assert.ok(detail.body.length > 0);
    }
  }
  const after = await (await fetch(new URL('/api/session', panel.url))).json();

  assert.deepEqual(after, before, '读取技能详情不改变工作区快照');
  assert.deepEqual((await readdir(feature)).sort(), ['issues', 'spec.md']);
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  assert.doesNotMatch(client, /joinSession|createSession|switchSession|sessionDraft|insertText/,
    '详情视图不触碰会话');
});
