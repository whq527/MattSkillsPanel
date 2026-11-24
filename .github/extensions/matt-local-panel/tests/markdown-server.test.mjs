import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPanelServer } from '../server.mjs';
import { parseMattMarkdown } from '../markdown.mjs';
import { buildCopyPrompt } from '../prompts.mjs';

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

test('copy prompt assembly expands shared sections and inserts the selected root literally', () => {
  const root = path.join(os.tmpdir(), 'repo-$&');
  const prompts = [
    buildCopyPrompt('newWayfinder', root),
    buildCopyPrompt('newSpec', root),
    buildCopyPrompt('newBugWayfinder', root),
  ];

  for (const prompt of prompts) {
    assert.doesNotMatch(prompt, /\{\{shared:|\{repo\}/);
    assert.match(prompt, /从第一性原理出发。/);
    assert.match(prompt, /## 调查（建议先查后问）/);
    assert.match(prompt, /deck_issue_report/);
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

本次已选后端：Markdown — 生成 docs/agents/issue-tracker.md 时，把技能自带的本地模板（issue-tracker-local.md）逐字复制过去，模板里每一句做法说明都保持原样，不改写、不省略、不追加；仓库里票与规格的文件格式和位置，一律以这份模板为唯一依据。建票、认领、改状态这些动作仍然用 deck 工具执行，但它们写出来的文件要与模板完全一致。生成完读回这份文档，逐句核对与模板逐字相同。`;
  const root = await createWorkspace(t);
  for (const selectedRoot of [undefined, '', root]) {
    assert.equal(buildCopyPrompt('setupRun', selectedRoot), expected);
  }

  for (const kind of ['newWayfinder', 'newSpec', 'newBugWayfinder']) {
    assert.throws(() => buildCopyPrompt(kind), /请先选择或手动输入项目目录/);
    assert.throws(() => buildCopyPrompt(kind, ''), /请先选择或手动输入项目目录/);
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
  assert.doesNotMatch(html, /恢复默认/);
  assert.match(client, /\/api\/prompt-templates\/preview/);
  assert.match(client, /promptTemplateFilePath\.textContent = result\.filePath/);
  assert.match(client, /放弃草稿并切换条目/);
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
  const copyCalls = [...client.matchAll(/navigator\.clipboard\.writeText\(/g)];
  assert.equal(copyCalls.length, 2, 'only copyPreparedPrompt and the legacy entry copy write to the clipboard');
  // 任何路径都不得触碰会话草稿、创建或切换会话。
  assert.doesNotMatch(client, /joinSession|createSession|switchSession|sessionDraft|insertText/);
});
