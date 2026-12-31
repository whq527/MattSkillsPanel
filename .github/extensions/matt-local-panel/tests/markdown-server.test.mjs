import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPanelServer } from '../server.mjs';
import { deriveCardFilterView } from '../card-filter.mjs';
import { parseMattMarkdown } from '../markdown.mjs';
import { buildCopyPrompt, buildForClipboard, buildTemplateDiscussionPrompt } from '../prompts.mjs';
import { loadPromptConfiguration } from '../prompt-templates.mjs';
import { SKILLS_DIRECTORY_ENV_VAR } from '../skills.mjs';

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));
const defaultPromptConfiguration = (await loadPromptConfiguration(extensionDirectory)).config;

// 测试数据目录固定在系统临时目录（os.tmpdir() 读取 TEMP）下，
// 套件结束即删除，绝不写进扩展安装目录。
const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

async function createWorkspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'matt-local-panel-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function createPanel(t, options = {}) {
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory, ...options });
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
  const normalParents = snapshot.parents.filter((item) => !item.virtual);
  assert.equal(normalParents.length, 2);
  for (const parent of normalParents) {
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

// to-tickets 模板不写 Type。状态本身分不出实施票还是决策票，归属要靠目录：
// 目录只剩 spec.md 一种容器时按目录定归属。
test('tickets from the current to-tickets template infer task Type and preserve Category', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'skill-format');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Skill format spec\n');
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

  assert.equal(ticket.ticketType, 'task');
  assert.equal(ticket.ticketTypeSource, 'inferred');
  assert.equal(ticket.category, 'enhancement');
  assert.deepEqual(ticket.labels, ['enhancement']);
  assert.equal(ticket.parentKind, 'spec');
  assert.equal(ticket.parentId, spec.id);
  assert.equal(ticket.recognition, '已识别');
  assert.deepEqual(spec.childIds, [ticket.id]);
  // 目录里没有 map.md，就没有决策票容器可分走这张票。
  assert.equal(snapshot.parents.filter((item) => item.kind === 'map').length, 0);

  const preview = await (await readObject(panel, ticket.id)).json();
  assert.equal(preview.object.category, 'enhancement');
  assert.equal(preview.object.ticketTypeSource, 'inferred');
});

// 两阶段扫描：先收集显式 Type 与状态线索，再按已知目录归属统一重算 Type / 父级。
// 缺 Type 的票据在目录只剩一种容器时按目录定，双容器时没有目录可依；扫描与 /api/read 必须一致。
test('missing Type tickets resolve the same way in scan and read, with or without a sibling container', async (t) => {
  const root = await createWorkspace(t);
  const containers = {
    both: ['spec.md', 'map.md'],
    'spec-only': ['spec.md'],
    'map-only': ['map.md'],
  };
  const statuses = ['open', 'ready-for-agent', 'claimed'];
  for (const [name, files] of Object.entries(containers)) {
    const feature = path.join(root, '.scratch', name);
    const issues = path.join(feature, 'issues');
    await mkdir(issues, { recursive: true });
    for (const file of files) await writeFile(path.join(feature, file), `# ${name} ${file}\n`);
    await Promise.all(statuses.map((status, index) => writeFile(
      path.join(issues, `0${index + 1}-no-type.md`),
      `# 0${index + 1}: No Type\n\nStatus: ${status}\n\nBody.\n`,
    )));
  }

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const byPath = (suffix) => snapshot.tickets.find((item) => item.relativePath.endsWith(suffix));
  // 跨特性比较去掉特性名，只比归属结论形状。
  const scanShape = (ticket) => ({
    ticketType: ticket.ticketType,
    ticketTypeSource: ticket.ticketTypeSource,
    parentKind: ticket.parentKind,
    parentFile: ticket.parentId ? path.posix.basename(ticket.parentId.split(':').at(-1)) : ticket.parentId,
    ownershipConfirmed: ticket.ownershipConfirmed,
  });

  // 目录里只剩一种容器时，缺 Type 的票据按该容器定归属，与状态无关。
  // 推断规则本身不改（25 的口径）：Status: open 仍会给出 task 线索，因此 map-only 目录里
  // 这张票按显式 Type 归 spec 并报「Type 与所在目录不一致」——这是留待推断规则调整的已知结果，
  // 不在本票扩大范围。
  for (const [index, status] of [['02-no-type.md', 'ready-for-agent'], ['03-no-type.md', 'claimed']]) {
    const ticket = byPath(`spec-only/issues/${index}`);
    assert.equal(ticket.status, status);
    assert.equal(ticket.parentKind, 'spec', `spec-only ${status}`);
    assert.equal(ticket.parentId, 'parent:.scratch/spec-only/spec.md');
    assert.equal(ticket.ownershipConfirmed, true, `spec-only ${status}`);
    assert.equal(ticket.ticketType, 'task', `spec-only ${status}`);
  }
  assert.equal(byPath('map-only/issues/02-no-type.md').parentKind, 'map');
  assert.equal(byPath('map-only/issues/02-no-type.md').ticketType, 'grilling');

  // spec.md 与 map.md 并存时首遍没有 parentKind：状态不能替目录猜归属。
  // 除 Status: open 这条推断线索外，结论与「目录只剩 spec」完全一致。
  for (const [index, status] of statuses.entries()) {
    const both = byPath(`both/issues/0${index + 1}-no-type.md`);
    const single = byPath(`spec-only/issues/0${index + 1}-no-type.md`);
    assert.equal(both.status, status);
    // 双容器下归属只能来自显式 Type；缺 Type 就落「未知父级」，状态不再参与归属。
    assert.equal(both.parentKind, null, `both ${status}`);
    assert.equal(both.ownershipConfirmed, false, `both ${status}`);
    assert.match(both.virtualReason, /缺少可识别的 Type，无法确定归属父对象。/);
    assert.equal(scanShape(single).parentKind, 'spec', `spec-only ${status}`);
    if (status !== 'open') {
      // 没有状态线索时 Type 也定不下来，两处都停在「未分类」。
      assert.equal(both.ticketType, null, `both ${status}`);
    }
  }

  // 读接口拿到的上下文与扫描一致，不能因为重新解析回退到另一种结论。
  for (const suffix of ['both/issues/01-no-type.md', 'both/issues/03-no-type.md', 'spec-only/issues/03-no-type.md', 'map-only/issues/02-no-type.md']) {
    const scanned = byPath(suffix);
    const preview = await (await readObject(panel, scanned.id)).json();
    assert.deepEqual(scanShape(preview.object), scanShape(scanned), suffix);
    assert.equal(preview.object.parentId, scanned.parentId, suffix);
    assert.equal(preview.object.ownershipConfirmed, scanned.ownershipConfirmed, suffix);
  }
});

// `/to-spec` 的票据模板写 `**状态：**`（中文键 + 加粗，中文全角冒号），`/to-tickets` 的本地票据模板
// 同样用中文状态键且不写 Type。解析器的字段名必须覆盖这些写法，否则状态退化成 triage 标签、识别降级。
// 缺 Type 时的归属与推断走 25/26 的口径：目录只剩 spec.md 一种容器时按目录定。
test('templates from to-spec and to-tickets parse status from the field and infer the Type', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'skill-format');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Skill format spec\n');

  const toSpecTicket = '# 01: Spec ticket\n\n'
    + '**状态：** ready-for-agent\n\n'
    + '**Category：** enhancement\n\n'
    + 'Implement the change.\n';
  const toTicketsTicket = '# 02: Tickets ticket\n\n'
    + '**要构建什么：** A ticket from the to-tickets template.\n\n'
    + '**被谁阻塞：** 无（可以立刻开始）。\n\n'
    + '**状态：** ready-for-agent\n\n'
    + '- [ ] The ticket is recognized.\n';
  await writeFile(path.join(issues, '01-spec-ticket.md'), toSpecTicket);
  await writeFile(path.join(issues, '02-tickets-ticket.md'), toTicketsTicket);

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const specTicket = snapshot.tickets.find((item) => item.relativePath.endsWith('01-spec-ticket.md'));
  const ticketsTicket = snapshot.tickets.find((item) => item.relativePath.endsWith('02-tickets-ticket.md'));

  for (const [label, ticket] of [['to-spec', specTicket], ['to-tickets', ticketsTicket]]) {
    assert.equal(ticket.status, 'ready-for-agent', label);
    assert.equal(ticket.statusSource, 'Status 字段', label);
    assert.equal(ticket.recognition, '已识别', label);
    assert.equal(ticket.ticketType, 'task', label);
    assert.equal(ticket.ticketTypeSource, 'inferred', label);
    assert.equal(ticket.parentKind, 'spec', label);
  }

  for (const ticket of [specTicket, ticketsTicket]) {
    const preview = await (await readObject(panel, ticket.id)).json();
    assert.equal(preview.object.status, 'ready-for-agent');
    assert.equal(preview.object.statusSource, 'Status 字段');
    assert.deepEqual(preview.object.findings, ticket.findings);
  }
});

test('Chinese and ASCII status keys share one duplicate-field rule', () => {
  const markdown = '# 18: Example task\n\nType: task\n\nStatus: ready-for-agent\n状态: open\n';
  const parsed = parseTicket(markdown);
  assert.match(parsed.findings.join(' '), /文件含有重复的 Status 字段。/);
  assert.equal(parsed.recognition, '格式冲突');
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
  // 读接口用同一两阶段口径：带进解析的归属与扫描一次定下的完全一致。
  for (const object of [ticket, ticketPreview.object]) {
    assert.equal(object.parentKind, null);
    assert.equal(object.ownershipConfirmed, false);
    assert.match(object.findings.join(' '), /目录缺少 map\.md；无法归属到决策票父对象/);
  }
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

test('list-directories returns local subdirectories with .scratch markers and rejects unsafe paths', async (t) => {
  const root = await createWorkspace(t);
  const projectA = path.join(root, 'alpha-project');
  const projectB = path.join(root, 'beta-empty');
  await mkdir(path.join(projectA, '.scratch'), { recursive: true });
  await mkdir(projectB, { recursive: true });
  await writeFile(path.join(root, 'README.md'), '# ignore file\n');

  const panel = await createPanel(t);
  const listed = await postPanelApi(panel, '/api/list-directories', { path: root });
  assert.equal(listed.status, 200);
  const body = await listed.json();
  assert.equal(body.path, root);
  assert.equal(body.parent, path.dirname(root));
  assert.equal(body.hasScratch, false);
  assert.ok(Array.isArray(body.roots) && body.roots.length >= 1);
  assert.deepEqual(body.entries, [
    { name: 'alpha-project', path: projectA, hasScratch: true },
    { name: 'beta-empty', path: projectB, hasScratch: false },
  ]);

  const insideProject = await postPanelApi(panel, '/api/list-directories', { path: projectA });
  assert.equal(insideProject.status, 200);
  assert.equal((await insideProject.json()).hasScratch, true);

  const relative = await postPanelApi(panel, '/api/list-directories', { path: '../outside' });
  assert.equal(relative.status, 400);

  const unc = await postPanelApi(panel, '/api/list-directories', { path: '\\\\server\\share' });
  assert.equal(unc.status, 400);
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
    assert.match(prompt, /issue_list/);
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

本次已选后端：Markdown — 生成 docs/agents/issue-tracker.md 时，把技能自带的本地模板（issue-tracker-local.md）逐字复制过去，模板里每一句做法说明都保持原样，不改写、不省略、不追加；仓库里票与规格的文件格式和位置，一律以这份模板为唯一依据。生成完读回这份文档，逐句核对与模板逐字相同。`;
  const root = await createWorkspace(t);
  for (const selectedRoot of [undefined, '', root]) {
    const prompt = buildCopyPrompt('setupRun', selectedRoot, defaultPromptConfiguration);
    assert.equal(prompt.split('\n\n## 工具')[0], expected);
    assert.doesNotMatch(prompt, /matt-issue_|\{\{shared:/);
    for (const name of ['issue_create', 'issue_get', 'issue_list', 'issue_patch', 'matt-panel_matt', 'mcp__matt', 'expectedDigest', 'bodyDigest']) {
      assert.ok(prompt.includes(name), name);
    }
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

test('wontfix counts as terminal progress and satisfies a dependency like any other terminal status', async (t) => {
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
  assert.equal(dependent.blocked, false);
});

test('path dependencies treat every terminal status as complete regardless of ticket kind', async (t) => {
  const root = await createWorkspace(t);
  const feature = path.join(root, '.scratch', 'value-terminal');
  const issues = path.join(feature, 'issues');
  await mkdir(issues, { recursive: true });
  await writeFile(path.join(feature, 'map.md'), '# Value terminal map\n\nStatus: needs-triage\n');
  await writeFile(path.join(feature, 'spec.md'), '# Value terminal spec\n\nStatus: open\n');
  await writeFile(path.join(issues, '01-answered.md'), '# Answered\n\nType: research\nStatus: resolved\nBlocked by: —\n');
  await writeFile(path.join(issues, '02-pending.md'), '# Pending\n\nType: grilling\nStatus: ready-for-human\nBlocked by: —\n');
  await writeFile(path.join(issues, '03-done-task.md'), '# Done task\n\nType: task\nStatus: done\nBlocked by: —\n');
  await writeFile(path.join(issues, '04-after-answered.md'),
    '# After answered\n\nType: grilling\nStatus: claimed\nBlocked by:\n- `value-terminal/issues/01-answered.md`\n');
  await writeFile(path.join(issues, '05-after-pending.md'),
    '# After pending\n\nType: research\nStatus: claimed\nBlocked by:\n- `value-terminal/issues/02-pending.md`\n');
  await writeFile(path.join(issues, '06-implementation.md'),
    '# Implementation\n\nType: task\nStatus: ready-for-agent\nBlocked by:\n- `value-terminal/issues/03-done-task.md`\n');
  await writeFile(path.join(issues, '07-after-wontfix.md'),
    '# After wontfix\n\nType: task\nStatus: ready-for-agent\nBlocked by: 08\n');
  await writeFile(path.join(issues, '08-closed.md'), '# Closed\n\nType: task\nStatus: closed\nBlocked by: —\n');
  await writeFile(path.join(issues, '09-after-spec.md'),
    '# After spec\n\nType: task\nStatus: ready-for-agent\nBlocked by:\n- `value-terminal/spec.md`\n');
  await writeFile(path.join(feature, 'spec.md'), '# Value terminal spec\n\nStatus: closed\n');

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const blockedOf = (file) => snapshot.tickets.find((item) => item.relativePath.endsWith(file)).blocked;

  assert.equal(blockedOf('04-after-answered.md'), false);
  assert.equal(blockedOf('05-after-pending.md'), true);
  assert.equal(blockedOf('06-implementation.md'), false);
  assert.equal(blockedOf('07-after-wontfix.md'), false);
  assert.equal(blockedOf('09-after-spec.md'), false);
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
    // type-visual 是 markdown.mjs / card-filter.mjs / client.js 与 back-to-parent.mjs 的静态依赖：
    // 漏挂它整份模块图不执行，卡片类型图标与短名都不会出现。
    ['/type-visual.mjs', /export function typeVisualOf/],
    // 排序模块是 card-filter 的静态依赖：漏挂整份模块图不执行，卡片区会一片空白。
    ['/group-order.mjs', /export function orderGroups/],
    ['/card-search.mjs', /export function countBodyHits/],
    ['/card-search-state.mjs', /export function beginBodySearch/],
    ['/card-search-debounce.mjs', /export function createDebounce/],
    ['/markdown-highlight.mjs', /export function splitTextByTerms/],
    ['/card-search-keyboard.mjs', /export function primarySearchHitId/],
    ['/scrollbar-metrics.mjs', /export function resolveScrollbarRail/],
    // 刻度浮层读的是这一份共享宽度：漏挂它整份 client.js 不执行，刻度也不会出现。
    ['/tick-rail-state.mjs', /export const tickRailWidth/],
    ['/filter-menu-position.mjs', /export function placeCardFilterMenu/],
    ['/list-scroll-anchor.mjs', /export function captureListAnchor/],
  ]) {
    const response = await fetch(new URL(pathname, panel.url));
    assert.equal(response.status, 200, pathname);
    assert.match(response.headers.get('content-type'), /^text\/javascript; charset=utf-8/, pathname);
    assert.match(await response.text(), marker, pathname);
  }
});

test('the sort chips split parent and child controls under the Label group and use the filter chip contract', async (t) => {
  const panel = await createPanel(t);
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();

  // 排序渲染必须排在 Label 分组之后，并在清空容器前先捕获排序胶囊焦点以便重绘后恢复。
  const filterStart = client.indexOf('function renderCardFilterControls(view)');
  const filterBlock = client.slice(filterStart, client.indexOf('\nfunction syncSearchResetButton', filterStart));
  const labelsIndex = filterBlock.indexOf("appendMultiChipGroup(extraSection, 'labels'");
  const sortCallIndex = filterBlock.indexOf('renderCardSortControls(sortSection, sortFocus)');
  assert.ok(labelsIndex >= 0 && labelsIndex < sortCallIndex,
    '排序胶囊渲染在 Label 分组之后');
  assert.ok(
    filterBlock.indexOf("button[data-sort-group]") >= 0
      && filterBlock.indexOf("button[data-sort-group]") < filterBlock.indexOf('cardFilterControls.replaceChildren()'),
    '重绘前先捕获当前聚焦的排序胶囊',
  );
  // 默认折叠除状态外的筛选与排序，排序内部再独立折叠一层。
  assert.match(client, /let cardFilterSections = \{ extra: false, sort: false \};/);
  assert.match(filterBlock, /extraSection\.hidden = !cardFilterSections\.extra;/);
  assert.match(filterBlock, /sortSection\.hidden = !cardFilterSections\.sort;/);
  assert.match(styles, /\.card-filter-extra\[hidden\], \.card-sort-controls\[hidden\] \{ display: none; \}/);

  const sortStart = client.indexOf('function renderCardSortControls(container = cardFilterControls, focus = {})');
  const sortBlock = client.slice(sortStart, client.indexOf('\nfunction renderCardFilterControls(view)', sortStart));
  // 复用筛选胶囊的类与 aria-pressed 语义，键盘可达（原生 button）；label 既可以是文本也可以是节点。
  assert.match(client, /const cardChip = \(keyPrefix, key, value, label, selected, \{ title = '', ariaLabel = '' \} = \{\}\) => \{/);
  assert.match(client, /makeElement\('button', `filter-chip\$\{keyPrefix === 'sort' \? ' sort-chip' : ''\}`\)/);
  assert.match(client, /button\.setAttribute\('aria-pressed', String\(selected\)\)/);
  // 父票只提供方向切换（固定按更新），子票提供依据与方向两组切换，标签与 aria-label 清晰区分。
  assert.match(sortBlock, /key: CARD_SORT_GROUP_KEYS\.parentDirection, label: '父票排序', roleLabel: '父票排序（按更新）'/);
  assert.match(sortBlock, /key: CARD_SORT_GROUP_KEYS\.childBy, label: '子票排序', roleLabel: '子票排序依据'/);
  assert.match(sortBlock, /key: CARD_SORT_GROUP_KEYS\.childDirection, label: '子票方向', roleLabel: '子票排序方向'/);
  assert.match(sortBlock, /CARD_SORT_BY_OPTIONS/);
  assert.match(sortBlock, /CARD_SORT_DIRECTION_OPTIONS/);
  const sortModule = await (await fetch(new URL('/group-order.mjs', panel.url))).text();
  assert.match(sortModule, /\{ value: 'updated', label: '按更新' \}/);
  assert.match(sortModule, /\{ value: 'number', label: '按编号' \}/);
  assert.match(sortModule, /\{ value: 'desc', label: '倒序' \}/);
  assert.match(sortModule, /\{ value: 'asc', label: '正序' \}/);
  // 前端只按选项表画胶囊，不再自己维护一份取值字面量。
  assert.doesNotMatch(client, /label: '按更新'/);
  assert.doesNotMatch(client, /label: '倒序'/);

  // 排序单独占行：分组带独立类名，样式上给它自己的行距。
  assert.match(sortBlock, /rowClass: 'card-sort-group'/);
  assert.match(styles, /\.card-sort-group \{[^}]*margin-top/);

  // 点击与重置：切换走 updateCardSort，重新确认目录回到默认排序。
  assert.match(client, /cardSort = updateCardSort\(cardSort, sortGroup, sortValue\);/);
  assert.match(client, /cardSort = cardSortOf\(\);/);
});

test('discussion copies the displayed preview only while it remains current', async () => {
  const client = await readFile(path.join(extensionDirectory, 'client.js'), 'utf8');
  const slice = (start, end) => client.slice(client.indexOf(start), client.indexOf(end));
  const button = { disabled: true };
  const preview = { textContent: '/commit\n仅作为示例\n' };
  const writes = [];
  const host = {
    transport: { getSkillReference: async name => ({ reference: '$' + name }) },
    writeClipboard: async text => writes.push(text),
  };
  const editor = new Function(
    'host', 'promptConfiguration', 'promptTemplateDiscussButton', 'promptTemplatePreview',
    'buildForClipboard', 'buildTemplateDiscussionPrompt', 'setNotice',
    `let selectedPromptTemplate = 'git.commit', promptPreviewRequest = 1;
     ${slice('async function discussPromptTemplate', 'async function savePromptDraft')}
     ${slice('async function writeClipboard', 'async function copySkillCommand')}
     ${slice('async function copyPreparedPrompt', 'async function copyObjectAction')}
     return { discuss: discussPromptTemplate, invalidate() { promptPreviewRequest++; } };`,
  )(host, defaultPromptConfiguration, button, preview, buildForClipboard, buildTemplateDiscussionPrompt,
    (message, error) => { if (error) assert.fail(message); });
  await editor.discuss();
  button.disabled = false;
  const pending = editor.discuss();
  editor.invalidate();
  await pending;
  assert.deepEqual(writes, []);
  await editor.discuss();
  assert.equal(writes.length, 1);
  assert.ok(writes[0].startsWith('$grilling'));
  assert.ok(writes[0].endsWith('\n\n' + preview.textContent));
});

test('the prompt-template editor exposes explicit save, cancel and preview controls', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const httpAdapter = await (await fetch(new URL('/http-host-adapter.mjs', panel.url))).text();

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
  assert.match(promptTemplateView, /id="prompt-template-discuss"[^>]*disabled>讨论此模板<\/button>/);
  assert.match(client, /promptTemplateDiscussButton\.addEventListener\('click', discussPromptTemplate\)/);
  assert.match(client, /promptTemplateDiscussButton\.disabled = promptEditorBusy \|\| previewedDraft !== promptDraft/);
  assert.match(client, /promptTemplateDiscussButton\.hidden = id\.startsWith\('shared\.'\)/);
  assert.match(html, /id="prompt-template-save"/);
  assert.match(html, /id="prompt-template-cancel"/);
  assert.doesNotMatch(promptTemplateView, /恢复默认/);
  assert.match(client, /previewPromptTemplate/);
  assert.match(httpAdapter, /\/api\/prompt-templates\/preview/);
  assert.match(client, /promptTemplateFilePath\.textContent = result\.filePath/);
  assert.match(client, /放弃草稿并切换条目/);
});

test('compact two-row toolbar: row one keeps the directory, tabs and right-end trio; row two orders refresh, primary views, actions and more overflow', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const primaryStart = html.indexOf('<div class="toolbar-row toolbar-primary-row">');
  const shortcutsStart = html.indexOf('<div class="toolbar-row toolbar-shortcuts-row"');
  const toolbarEnd = html.indexOf('</header>', shortcutsStart);
  assert.ok(primaryStart >= 0 && shortcutsStart > primaryStart && toolbarEnd > shortcutsStart);

  const primaryRow = html.slice(primaryStart, shortcutsStart);
  const shortcutsRow = html.slice(shortcutsStart, toolbarEnd);
  for (const id of ['directory-actions-toggle', 'project-strip', 'prompt-templates', 'panel-settings', 'skills']) {
    assert.ok(primaryRow.includes(`id="${id}"`), `${id} belongs to the primary row`);
  }
  assert.ok(primaryRow.indexOf('id="directory-actions-toggle"') < primaryRow.indexOf('id="project-strip"'), '菜单开关在项目标签条之前');
  assert.ok(primaryRow.indexOf('id="project-strip"') < primaryRow.indexOf('class="toolbar-end"'), '项目标签条在右侧三枚按钮之前');
  assert.ok(primaryRow.indexOf('id="prompt-templates"') < primaryRow.indexOf('id="panel-settings"'));
  assert.ok(primaryRow.indexOf('id="panel-settings"') < primaryRow.indexOf('id="skills"'), '技能入口是第一行最后一枚按钮');
  assert.ok(!primaryRow.slice(primaryRow.indexOf('id="skills"') + 'id="skills"'.length).includes('<button'), '技能入口之后没有其他第一行按钮');
  for (const oldId of ['directory-switch', 'directory-name', 'directory-open', 'recent-workspaces-menu']) {
    assert.doesNotMatch(html, new RegExp(`id="${oldId}"`), `旧顶栏控件 ${oldId} 已移除`);
  }
  assert.doesNotMatch(primaryRow, /id="refresh-workspace"/, '刷新已移入第二行');
  assert.doesNotMatch(primaryRow, /id="primary-tabs"/, '一级视图标签已移入第二行');

  // 第二行：刷新始终在首位，随后是任务/文档/Git、新增需求、新增 Bug；快捷操作由「更多操作」收放同一批按钮。
  const shortcutIds = [
    'refresh-workspace', 'primary-tabs', 'tab-tasks', 'tab-docs', 'tab-git', 'tab-todos',
    'new-requirement', 'new-bug', 'toolbar-more-toggle',
    'plainReply', 'reply-toggle', 'explainAndRecord', 'recordReplies', 'handoff', 'fixate', 'suggestionReview', 'checkup',
  ];
  assert.match(shortcutsRow, /id="reply-toggle"[^>]*aria-expanded="false"[^>]*aria-controls="explainAndRecord"/);
  assert.match(shortcutsRow, /id="explainAndRecord" hidden[^>]*>大白话解释并记录到票面/);
  assert.match(client, /for \(const kind of \['plainReply', 'explainAndRecord', 'recordReplies'\]\)[^]*?void copyShortcut\(kind\)/);
  assert.match(client, /!explainAndRecord.hidden\) \{\s*event.preventDefault\(\);\s*setReplyExpanded\(false\);\s*replyToggle.focus/);
  assert.match(styles, /#explainAndRecord \{ position: static; grid-column: 1 \/ -1;/);

  assert.match(shortcutsRow, /id="suggestionReview"[^>]*aria-label="建议盘点"/);
  assert.match(client, /suggestionReviewButton\.addEventListener\('click', \(\) => void copyShortcut\('suggestionReview'\)\)/);
  let previous = -1;
  for (const id of shortcutIds) {
    const position = shortcutsRow.indexOf(`id="${id}"`);
    assert.ok(position > previous, `${id} follows the requested shortcut order`);
    previous = position;
  }
  assert.ok(!shortcutsRow.includes('id="prompt-templates"'));
  assert.ok(!shortcutsRow.includes('id="project-strip"'));
  assert.equal((html.match(/id="primary-tabs"/g) ?? []).length, 1, '一级视图标签只在第二行出现一次');
  assert.match(shortcutsRow, /id="toolbar-more-toggle"[^>]*aria-label="更多操作"[^>]*title="更多操作：[^"]*"/s);
  assert.match(shortcutsRow, /id="toolbar-more-toggle"[^>]*aria-expanded="false"[^>]*aria-controls="toolbar-more-menu"/s);
  assert.match(shortcutsRow, /id="new-requirement"[^>]*aria-label="新增需求"[^>]*title="[^"]+"/s);
  assert.match(shortcutsRow, /id="new-bug"[^>]*aria-label="新增 Bug"[^>]*title="新增 Bug"/);
  assert.match(primaryRow, /id="prompt-templates"[^>]*aria-label="提示词模板"/);
  assert.match(primaryRow, /id="panel-settings"[^>]*aria-label="设置"/);
  const narrowResponsiveStyles = styles.slice(styles.indexOf('@media (max-width: 800px)'), styles.indexOf('@media (max-width: 520px)'));
  assert.match(narrowResponsiveStyles, /\.toolbar-end \.toolbar-button-label \{\s*display: none;/);
  assert.match(narrowResponsiveStyles, /\.toolbar-end \.toolbar-button-icon \{\s*display: inline-block;/);
  assert.match(narrowResponsiveStyles, /\.toolbar-end \.toolbar-button \{\s*width: 36px;\s*min-width: 36px;\s*min-height: 34px;\s*padding: 7px;\s*gap: 0;\s*\}/, '窄屏右侧三枚为 36×34 纯图标按钮');
  assert.match(narrowResponsiveStyles, /\.project-tab \{ max-width: var\(--tab-max-narrow\); \}/, '窄屏标签上限 124px');
  assert.match(styles, /\.toolbar-primary-row \{ flex-wrap: nowrap; gap: 6px; min-width: 0; \}/, '第一行不换行且间距更紧凑');
  assert.match(styles, /\.toolbar \{[^}]*container-type: inline-size;[^}]*container-name: toolbar-compact;/s, '第二行按顶栏自身宽度收拢');
  assert.match(styles, /\.toolbar-more \{ display: contents; \}/, '宽栏时更多操作不占额外节点');
  assert.match(styles, /\.toolbar-overflow-menu \{ display: contents; \}/, '宽栏时快捷操作直接在第二行内联显示');
  const collapseStyles = styles.slice(
    styles.indexOf('@container toolbar-compact (max-width: 1100px)'),
    styles.indexOf('@container toolbar-compact (max-width: 620px)'),
  );
  assert.match(collapseStyles, /\.toolbar-more \{ position: relative; display: flex; flex: none; \}/, '先收拢为更多操作按钮');
  assert.match(collapseStyles, /\.toolbar-more-toggle \{ display: inline-flex; \}/);
  assert.match(collapseStyles, /\.toolbar-more\.is-open \.toolbar-overflow-menu \{ display: grid; \}/, '菜单展开时才显示快捷操作');
  const iconStyles = styles.slice(
    styles.indexOf('@container toolbar-compact (max-width: 620px)'),
    styles.indexOf('@container toolbar-compact (max-width: 440px)'),
  );
  assert.match(iconStyles, /\.toolbar-shortcuts-row #refresh-workspace \.toolbar-button-label,\s+\.toolbar-shortcuts-row #new-bug \.toolbar-button-label \{ display: none; \}/s, '再窄时刷新与新增 Bug 只留图标');
  const denserStyles = styles.slice(
    styles.indexOf('@container toolbar-compact (max-width: 440px)'),
    styles.indexOf('@container toolbar-compact (max-width: 380px)'),
  );
  assert.match(denserStyles, /#new-requirement \.toolbar-button-label,\s+\.toolbar-shortcuts-row #toolbar-more-toggle \.toolbar-button-label \{ display: none; \}/s);
  assert.match(denserStyles, /#new-requirement \.toolbar-button-icon,\s+\.toolbar-shortcuts-row #toolbar-more-toggle \.toolbar-button-icon \{ display: inline-block; \}/s);
  const narrowestStyles = styles.slice(styles.indexOf('@container toolbar-compact (max-width: 380px)'));
  assert.match(narrowestStyles, /\.toolbar-shortcuts-row \.primary-tab \{ padding-inline: 6px; font-size: \.78rem; \}/);
  assert.match(styles, /button:where\(:not\(\.project-tab-name\):not\(\.project-tab-remove\):not\(\.strip-arrow\)\) \{/, '标签名按钮、移除按钮与溢出箭头不继承全局绿色按钮外观');
  assert.match(client, /function renderProjectTabs\(/);
  assert.match(client, /function selectProjectTab\(/);
  assert.doesNotMatch(client, /renderRecentWorkspacesMenu|toggleRecentWorkspacesMenu|directorySwitchButton|directoryOpenButton/);
  assert.match(client, /toolbarMoreToggle\.addEventListener\('click', toggleToolbarMoreMenu\);/);
  assert.match(client, /function closeToolbarMoreMenu\(restoreFocus = false\)/);
  assert.match(client, /toolbarMoreMenu\.addEventListener\('click', \(event\) => \{\s*if \(event\.target !== replyToggle && event\.target\.closest\?\.\('\.toolbar-button'\)\) closeToolbarMoreMenu\(false\);\s*\}\);/);
  assert.match(client, /if \(\(toolbarMoreOpen \|\| !explainAndRecord\.hidden\) && !toolbarMore\.contains\(target\)\) closeToolbarMoreMenu\(false\);/);
  assert.match(client, /toolbarResizeObserver\.observe\(toolbarMore\.closest\('\.toolbar'\)\);/);
});

test('settings expose persistent overall, card-title and card-label font sizes', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const panelHost = await (await fetch(new URL('/panel-host.mjs', panel.url))).text();
  const httpAdapter = await (await fetch(new URL('/http-host-adapter.mjs', panel.url))).text();
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();

  assert.match(html, /id="panel-settings"[^>]*aria-haspopup="dialog"/);
  assert.match(html, /<dialog id="panel-settings-dialog"/);
  assert.match(html, /id="panel-font-size" type="range" min="12" max="20" step="1" value="14"/);
  assert.match(html, /id="card-title-font-size" type="range" min="11" max="20" step="1" value="13"/);
  assert.match(html, /id="card-label-font-size" type="range" min="9" max="16" step="1" value="10"/);
  assert.match(html, /id="panel-font-size-value"[^>]*>14 px<\/output>/);
  assert.match(httpAdapter, /\/api\/preferences/);
  assert.doesNotMatch(httpAdapter, /localStorage/);
  assert.doesNotMatch(httpAdapter, /matt-local-panel\.font-size/);
  assert.doesNotMatch(httpAdapter, /matt-local-panel\.card-title-font-size/);
  assert.doesNotMatch(httpAdapter, /matt-local-panel\.card-label-font-size/);
  assert.match(panelHost, /--base-font-size/);
  assert.match(client, /FONT_SIZE_SPECS/);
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
  assert.match(html, /id="checkup"/);

  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const httpAdapter = await (await fetch(new URL('/http-host-adapter.mjs', panel.url))).text();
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
  assert.match(client, /openMarkdownFile/);
  assert.match(httpAdapter, /\/api\/open-file/);
  assert.match(client, /复制「\$\{item\.title \|\| '当前对象'\}」Markdown 文件的绝对路径/);
  assert.match(client, /在 VS Code 中打开「\$\{item\.title \|\| '当前对象'\}」Markdown 文件/);
  const toolStart = client.indexOf('function createCardTools');
  const progressIndex = client.indexOf('tools.appendChild(progressMeter(item.progress))', toolStart);
  const copyIndex = client.indexOf("makeIcon('copy')", toolStart);
  const openIndex = client.indexOf("makeIcon('openFile')", toolStart);
  assert.ok(progressIndex < copyIndex && copyIndex < openIndex, 'card tools are ordered progress, copy path, open file');
  assert.equal([...client.matchAll(/\.writeText\(/g)].length, 0, 'core controller delegates clipboard to host adapter');
  const copyCalls = [...httpAdapter.matchAll(/clipboard\.writeText\(/g)];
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
  const panel = await createPanel(t, { env: {} });
  const response = await fetch(new URL('/api/skills', panel.url));
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.deepEqual(Object.keys(body).sort(), ['environment', 'skills'], '列表响应是 skills 加 environment 的信封');
  assert.deepEqual(body.skills.map((skill) => skill.name).sort(), [...MATT_SKILL_NAMES].sort());
  for (const skill of body.skills) {
    assert.deepEqual(Object.keys(skill).sort(), ['command', 'invocation', 'name', 'summary'], skill.name);
    assert.equal(skill.command, `/${skill.name}`);
    assert.ok(['manual', 'auto'].includes(skill.invocation), `${skill.name} declares a valid invocation`);
    assert.match(skill.summary, /[\u4e00-\u9fff]/, `${skill.name} carries a Chinese summary`);
    assert.ok(skill.summary.length <= 60, `${skill.name} has a short summary`);
  }
  assert.ok(!body.skills.some((skill) => skill.name === 'find-skills'), 'user-installed skills stay out');
  assert.deepEqual(
    body.environment,
    { skillsDirectory: null, provenance: 'unknown', installed: null },
    '未配置探测目录且宿主不是插件入口时，环境事实整体未知',
  );
});

test('reports machine-installed skills from an injected probe directory on every request', async (t) => {
  const probeDirectory = await createWorkspace(t);
  await mkdir(path.join(probeDirectory, 'to-tickets'), { recursive: true });
  await mkdir(path.join(probeDirectory, 'find-skills'), { recursive: true });
  await writeFile(path.join(probeDirectory, 'ask-matt'), '同名普通文件不算已装');
  const panel = await createPanel(t, { env: {}, skillProbeDirectory: probeDirectory });
  const readCatalog = async () => {
    const response = await fetch(new URL('/api/skills', panel.url));
    assert.equal(response.status, 200);
    return response.json();
  };

  const first = await readCatalog();
  assert.equal(first.environment.provenance, 'explicit');
  assert.equal(path.resolve(first.environment.skillsDirectory), path.resolve(probeDirectory));
  assert.deepEqual(
    Object.keys(first.environment.installed).sort(),
    [...MATT_SKILL_NAMES].sort(),
    'installed 恰好只列出这 27 个技能名',
  );
  assert.equal(first.environment.installed['to-tickets'], true, '目录名存在即已装，即使目录里没有 SKILL.md');
  assert.equal(first.environment.installed['ask-matt'], false, '同名普通文件不算已装，只有技能目录算');
  assert.equal(first.environment.installed.implement, false);
  assert.equal('find-skills' in first.environment.installed, false, '不把本机其他第三方技能写进结果');
  for (const skill of first.skills) {
    assert.deepEqual(
      Object.keys(skill).sort(),
      ['command', 'invocation', 'name', 'summary'],
      `${skill.name} 行内不加任何环境字段`,
    );
  }

  await mkdir(path.join(probeDirectory, 'implement'), { recursive: true });
  const second = await readCatalog();
  assert.equal(second.environment.installed.implement, true, '下一次请求重新列举目录，不沿用上一次结果');

  await rm(path.join(probeDirectory, 'to-tickets'), { recursive: true, force: true });
  const third = await readCatalog();
  assert.equal(third.environment.installed['to-tickets'], false, '目录移除后的下一次请求即报告未装');
  assert.deepEqual(
    (await readdir(probeDirectory)).sort(),
    ['ask-matt', 'find-skills', 'implement'],
    '探测只读取目录，不向探测目录写入任何内容',
  );
});

test('reports an unreadable MATT_PANEL_SKILLS_DIR probe path as unknown while still serving the catalog', async (t) => {
  const probeParent = await createWorkspace(t);
  const missingDirectory = path.join(probeParent, 'missing-skills');
  const panel = await createPanel(t, {
    env: { [SKILLS_DIRECTORY_ENV_VAR]: missingDirectory },
  });
  const response = await fetch(new URL('/api/skills', panel.url));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.skills.length, 27);
  assert.equal(body.environment.provenance, 'explicit');
  assert.equal(path.resolve(body.environment.skillsDirectory), path.resolve(missingDirectory));
  assert.equal(body.environment.installed, null, '读不到目录是未知，不是 27 条全未装');
  for (const skill of body.skills) {
    assert.deepEqual(
      Object.keys(skill).sort(),
      ['command', 'invocation', 'name', 'summary'],
      `${skill.name} 的行对象不受环境读取失败影响`,
    );
  }
});

test('the skills entry ends the first-row right group and project tabs replace the old history dropdown', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const httpAdapter = await (await fetch(new URL('/http-host-adapter.mjs', panel.url))).text();
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();

  const primaryStart = html.indexOf('<div class="toolbar-row toolbar-primary-row">');
  // 第一行的范围到紧随其后的快捷操作行为止。
  const shortcutsStart = html.indexOf('<div class="toolbar-row toolbar-shortcuts-row"');
  const primaryRow = html.slice(primaryStart, shortcutsStart);
  const skillsPosition = primaryRow.indexOf('id="skills"');
  assert.ok(skillsPosition > primaryRow.indexOf('id="prompt-templates"'), '技能入口在提示词模板之后');
  assert.ok(skillsPosition > primaryRow.indexOf('id="panel-settings"'), '技能入口是刷新行末尾');
  assert.ok(!primaryRow.slice(skillsPosition + 'id="skills"'.length).includes('<button'), '技能入口之后没有其他工具栏按钮');
  assert.match(primaryRow, /id="skills"[^>]*aria-label="技能"/);

  // 检索入口在列表面板头部内、「本地对象」标题与计数行之下、筛选药丸之上；工具栏不再承载它。
  assert.ok(html.indexOf('id="list-heading"') < html.indexOf('id="card-search"'), '检索入口在本地对象标题之后');
  assert.ok(html.indexOf('id="list-summary"') < html.indexOf('id="card-search"'), '检索入口在计数行之后');
  assert.ok(html.indexOf('id="card-search"') < html.indexOf('id="card-filter-controls"'), '检索入口在筛选药丸之前');
  assert.ok(!primaryRow.includes('id="card-search"'), '检索入口不在刷新行内');

  assert.match(html, /<section id="skill-view"[^>]*hidden[^>]*aria-labelledby="skill-heading"/);
  assert.match(html, /id="skill-list"/);
  assert.match(html, /id="close-skill-view"/);
  assert.match(html, /id="manual-root"/);
  assert.match(html, /id="directory-actions-toggle"[\s\S]*?aria-controls="directory-menu"/);
  // 项目标签条取代旧的「项目名 + 历史下拉 + 独立打开文件夹按钮」三件套。
  for (const oldId of ['directory-switch', 'directory-name', 'directory-open', 'recent-workspaces-menu']) {
    assert.doesNotMatch(html, new RegExp(`id="${oldId}"`), `旧顶栏控件 ${oldId} 已移除`);
  }
  assert.match(html, /id="project-strip" class="project-strip"/);
  assert.match(html, /id="project-tabs-viewport" class="project-tabs-viewport"/);
  const trackMarkup = /<div id="project-tabs-track"[^>]*>[\s\S]*?<\/div>/.exec(html)?.[0] ?? '';
  assert.ok(trackMarkup, '项目标签轨道存在');
  assert.match(trackMarkup, /role="list"/);
  assert.match(trackMarkup, /class="project-strip-empty"/);
  assert.match(trackMarkup, /未选择项目/);
  // 「打开当前项目目录」只作为首个菜单的第三项出现；未选目录时用 aria-disabled 并提供说明。
  const menuMarkup = /<div id="directory-menu"[\s\S]*?<\/div>/.exec(html)?.[0] ?? '';
  assert.ok(menuMarkup, '目录菜单存在');
  assert.match(menuMarkup, /id="open-project-directory"[^>]*role="menuitem"/);
  assert.match(menuMarkup, /id="open-project-directory"[^>]*aria-disabled="true"/);
  assert.match(menuMarkup, /id="open-project-directory"[^>]*title="尚未选择项目目录，暂不可打开"/);
  assert.ok(menuMarkup.indexOf('id="manual-root"') < menuMarkup.indexOf('id="open-project-directory"'));
  assert.ok(menuMarkup.indexOf('id="initialize-project"') < menuMarkup.indexOf('id="open-project-directory"'));
  // 交互接线：第一个菜单的打开项调用 openSelectedDirectory；标签渲染只读公开的纯模型与 projectOrder 状态。
  assert.match(client, /function renderProjectTabs\(/);
  assert.match(client, /visibleProjectTabs\(tabOrderContext\(\)\)/);
  assert.match(client, /projectOrder/);
  assert.match(client, /function setProjectOrder\(/);
  assert.match(client, /function switchWorkspaceRoot\(/);
  assert.match(client, /openProjectDirectoryButton\?\.addEventListener\('click', \(\) => void openSelectedDirectory\(\)\)/);
  assert.doesNotMatch(client, /renderRecentWorkspacesMenu|toggleRecentWorkspacesMenu|directorySwitchButton|directoryOpenButton/);
  assert.match(client, /selectProjectTab\(tab\.root\)/);
  // 按钮可用性由 directoryControlState 决定（见 tests/directory-control.test.mjs）；
  // 这里只核对 client.js 确实把这份状态写到了 DOM，且不再用原生 disabled。
  assert.match(client, /directoryControlState\(/);
  assert.match(client, /openProjectDirectoryButton\?\.toggleAttribute\('aria-disabled', !state\.openAvailable\)/);
  assert.doesNotMatch(client, /openProjectDirectoryButton\.disabled/, '不用原生 disabled，保证仍可聚焦并给出提示');
  // 标签名按钮自带纸面外观，全局绿色按钮样式必须排除它。
  assert.match(styles, /button:where\(:not\(\.project-tab-name\)/);
  assert.ok(html.indexOf('id="skill-view"') > html.indexOf('id="prompt-template-view"'), '技能视图与任务视图分离');

  assert.equal((httpAdapter.match(/clipboard\.writeText\(/g) || []).length, 1,
    '剪贴板写入收敛到一处，避免各路径重复守卫');
  assert.match(client, /listSkills\(\)/);
  assert.match(httpAdapter, /\/api\/skills/);
  assert.doesNotMatch(client, /joinSession|createSession|switchSession|sessionDraft|insertText/, '技能浏览不触碰会话');

  assert.match(styles, /\.skill-view\s*\{/);
  assert.match(styles, /\.skill-command\s*\{/);
  // 仓内没有浏览器布局引擎，只能对样式表做最小契约断言：
  // 徽章与命令同在第一列的 flex 容器里，允许换行且可收缩到 0，
  // 这样窄屏下徽章换行，不撑破三列网格、不挤占短说明列（票 03 的布局验收）。
  const commandGroupStyle = /\.skill-command-group\s*\{([^}]*)\}/.exec(styles)?.[1] ?? '';
  assert.match(commandGroupStyle, /display:\s*flex/, '徽章与命令同属第一列的同一行容器');
  assert.match(commandGroupStyle, /flex-wrap:\s*wrap/, '窄屏下徽章可换行，不挤占短说明列');
  assert.match(commandGroupStyle, /min-width:\s*0/, '命令列可收缩，不撑破三列网格');
  assert.match(styles, /\.skill-load\s*\{/);
});

test('skill copy writes only the browser slash command or the reference resolved by Codex', async (t) => {
  const panel = await createPanel(t);
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const writeStart = client.indexOf('async function writeClipboard');
  const copyStart = client.indexOf('async function copySkillCommand');
  const copyEnd = client.indexOf('\nasync function', copyStart + 10);
  assert.ok(writeStart >= 0 && copyStart > writeStart && copyEnd > copyStart);
  const clipboardWrites = [];
  const host = {
    transport: {},
    writeClipboard: async (text) => { clipboardWrites.push(text); },
  };
  const copySkillCommand = new Function(
    'host', 'setNotice',
    `${client.slice(writeStart, copyEnd)}\nreturn copySkillCommand;`,
  )(host, (message, isError) => { if (isError) assert.fail(message); });

  const skill = { name: 'tdd', command: '/tdd', summary: '技能说明', detail: '技能正文' };
  await copySkillCommand(skill);
  assert.deepEqual(clipboardWrites, ['/tdd']);

  const requests = [];
  const reference = '[$tdd](C:/tdd/SKILL.md)';
  host.transport.getSkillReference = async (name) => {
    requests.push(name);
    return { reference };
  };
  await copySkillCommand(skill);
  assert.deepEqual(requests, ['tdd']);
  assert.deepEqual(clipboardWrites, ['/tdd', reference]);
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
  assert.ok(openBlock.indexOf('skillView.hidden = false') < openBlock.indexOf('host.transport.listSkills()'),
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
  const httpAdapter = await (await fetch(new URL('/http-host-adapter.mjs', panel.url))).text();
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
  assert.match(client, /getSkillDetail\(detail\.name, lang\)/, '详情按技能名与语言请求正文');
  assert.match(httpAdapter, /\/api\/skills\/\$\{[^}]+\}\/\$\{[^}]+\}/, '详情按技能名与语言请求正文');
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
  assert.match(renderBlock, /appendTokenText|textContent/, 'Markdown 内容按文本写入');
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

test('forced-colors pairs the search highlight instead of inheriting inverted paper ink', async (t) => {
  const panel = await createPanel(t);
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();
  const forcedStart = styles.indexOf('@media (forced-colors: active) {');
  assert.ok(forcedStart >= 0, '强制色模式有一层显式覆盖');

  const forcedLayer = styles.slice(forcedStart);
  const hitRule = forcedLayer.match(/\.markdown-body mark\.search-hit \{[\s\S]*?\}/)?.[0] ?? '';
  // 底与字必须成对取自系统 Highlight 组，不能只换底再继承被翻转的正文色。
  assert.match(hitRule, /color:\s*HighlightText/);
  assert.match(hitRule, /background:\s*Highlight;/);
  assert.match(forcedLayer, /\.markdown-body mark\.search-hit--first \{ animation: none; \}/,
    '强制色下不再脉冲');

  // 覆盖层必须排在链接规则之后，否则命中词作为链接文字时会拿到 LinkText。
  assert.ok(styles.lastIndexOf('.markdown-body a {') < forcedStart, '显式规则压过链接色');

  // 正文底色由系统强制，面板不再自造一套纸墨色，避免与系统背景相反。
  assert.doesNotMatch(forcedLayer, /--page:|--surface:|--ink:/);
});

test('hovering an entry card keeps its own paper colours instead of the global button green', async (t) => {
  const panel = await createPanel(t);
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();

  // .entry-card 是 <button>，会吃到全局 button:hover 的 --accent-hover 实心底；
  // 卡片正文是 --ink / --muted，绿底上就成了一片看不清的浅色字。
  const hoverRule = styles.match(/\.entry-card:hover[^{]*\{[^}]*\}/g)?.join('\n') ?? '';
  assert.ok(hoverRule, '卡片有自己的悬停规则');
  assert.doesNotMatch(hoverRule, /--accent/, '悬停不换成强调色实心底');
  assert.match(hoverRule, /background:\s*var\(--entry-surface\)/, '悬停保持深色纸面，不刷实心底');
  assert.match(hoverRule, /color:\s*var\(--entry-text\)/, '悬停时正文仍是浅色字');
  // 选择器要压过 button:hover:not(:disabled)。
  assert.match(styles, /button\.entry-card:hover:not\(:disabled\)/, '用更高优先级覆盖全局按钮悬停');
});

test('the entry chooser opens under the 新增需求 button on the left side', async (t) => {
  const panel = await createPanel(t);
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();

  // 「新增需求」在工具栏最左侧，弹层曾固定在右上角，鼠标要横穿整个面板。
  // 现在按按钮的矩形定位：左边缘对齐按钮左侧，顶边落在按钮下方。
  assert.match(client, /function positionEntryChooser\(\)/);
  assert.match(client, /getBoundingClientRect\(\)/);
  assert.match(client, /entryChooser\.style\.left = /);
  assert.match(client, /entryChooser\.style\.top = /);
  // 打开、窗口尺寸变化、滚动都要重新贴合，否则按钮移动后弹层会飘走。
  assert.match(client, /positionEntryChooser\(\);[\s\S]{0,200}entryChooser\.querySelector\('\[data-copy-prompt\]'\)\.focus\(\)/);
  assert.match(client, /window\.addEventListener\('resize', positionEntryChooser/);

  const chooserRule = styles.match(/\.entry-chooser \{[^}]*\}/)?.[0] ?? '';
  assert.doesNotMatch(chooserRule, /right:\s*max\(/, '不再用右对齐定位');
  assert.match(chooserRule, /left:\s*0;/, '默认位置有兜底');
  assert.match(chooserRule, /top:\s*0;/);
});

test('the entry card copy sync never targets a missing node', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const client = await (await fetch(new URL('/client.js', panel.url))).text();

  // 客户端启动时会用 ENTRY_CARD_COPY 逐块写回卡片文案：选择器必须和 HTML 里的类名一致，
  // 否则会对 null 赋值，整个脚本在会话恢复之前就中断，面板看起来永远空白。
  const syncBlock = client.slice(client.indexOf('for (const [kind, copy] of Object.entries({'));
  const selectors = [...syncBlock.slice(0, 600).matchAll(/card\.querySelector\('([^']+)'\)/g)]
    .map((match) => match[1]);
  assert.ok(selectors.length >= 3, '三块文案都从 HTML 里取');

  const cardHtml = html.slice(html.indexOf('class="entry-card explore-card"'));
  const cardMarkup = cardHtml.slice(0, cardHtml.indexOf('</button>'));
  for (const selector of selectors) {
    if (selector.startsWith('[data-')) {
      assert.ok(cardMarkup.includes(selector.slice(1, -1)), `${selector} 在卡片里存在`);
      continue;
    }
    const className = selector.replace(/^\./, '');
    assert.ok(cardMarkup.includes(`class="${className}"`), `${selector} 在卡片里存在`);
  }
  // 标题不再是 <strong>，任何 querySelector('strong') 都会拿到 null。
  assert.doesNotMatch(client, /\.entry-card[^;\n]*querySelector\('strong'\)/);
});

test('the entry chooser line height survives the panel base font setting', async (t) => {
  const panel = await createPanel(t);
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();

  // :root 的 font 简写把行高设成 1.6；.entry-chooser 只写 font: inherit 会连行高一起吞掉，
  // 弹层里的标题和卡片文案就挤成一行。必须显式给回行高。
  const chooser = styles.match(/\.entry-chooser \{[^}]*\}/)?.[0] ?? '';
  assert.ok(chooser, '弹层自身有规则');
  assert.match(chooser, /line-height:\s*1\./, '弹层显式给回行高');
});

test('entry cards use the dark panel layout with the diagram above the copy and a separate chain strip', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();

  const chooser = html.slice(html.indexOf('id="entry-chooser"'), html.indexOf('id="path-dialog"'));

  // 图形与文案并排成一整块深色面板，技能链单独成一横条，不再挤在说明下面。
  const body = chooser.match(/<span class="entry-card-body">[\s\S]*?<\/span>\s*<span class="entry-skill-chain"/);
  assert.ok(body, '卡片正文与技能链是两块');
  assert.ok(body[0].indexOf('entry-card-art') < body[0].indexOf('entry-card-copy'), '图形在文案之前');
  assert.ok(body[0].indexOf('entry-card-copy') < body[0].indexOf('entry-card-action'), '执行标记留在文案块里');

  // 视觉：卡片用深色底与彩色描边，强调色按卡片区分（探索紫、实施蓝）。
  assert.match(styles, /\.entry-card \{[\s\S]*?background:\s*var\(--entry-surface\)/);
  assert.match(styles, /\.explore-card \{[\s\S]*?--entry-accent:\s*var\(--entry-violet\)/);
  assert.match(styles, /\.implementation-card \{[\s\S]*?--entry-accent:\s*var\(--entry-blue\)/);
  assert.match(styles, /\.entry-card-headline \{[\s\S]*?color:\s*var\(--entry-accent\)/);
  assert.match(styles, /\.entry-card-art \{[\s\S]*?background:\s*var\(--entry-art\)/);
  assert.match(styles, /\.entry-skill-chain \{[\s\S]*?background:\s*var\(--entry-strip\)/);
  // 深色卡片里的小字要用浅色，不能再沿用浅色主题的 --muted。
  assert.match(styles, /\.entry-card-description \{[\s\S]*?color:\s*var\(--entry-text-soft\)/);
  // SVG 里的 <text> 默认是黑色填充，深色卡片上等于看不见，必须显式取色。
  const artText = chooser.match(/<text[^>]*>/g) ?? [];
  assert.ok(artText.length > 0, '示意图确实有文字');
  for (const tag of artText) {
    assert.match(tag, /fill="var\(--entry-[a-z-]+\)"/, `示意图文字要显式取色：${tag}`);
  }
});

test('feature directories need no number prefix and card groups follow the newest card update time', async (t) => {
  const root = await createWorkspace(t);
  const older = path.join(root, '.scratch', '2-older-work');
  const newer = path.join(root, '.scratch', 'zeta-recent');
  await mkdir(older, { recursive: true });
  await mkdir(newer, { recursive: true });
  const olderSpec = path.join(older, 'spec.md');
  const newerSpec = path.join(newer, 'spec.md');
  await writeFile(olderSpec, '# Older work\n\nUpdated: 2026-01-01 00:00:00\n');
  await writeFile(newerSpec, '# Recent work\n\nUpdated: 2026-02-01 00:00:00\n');
  // 目录时间反过来：分组顺序不该再随目录条目变化。
  await utimes(older, new Date(), new Date());
  const past = new Date(Date.now() - 86400000);
  await utimes(newer, past, past);

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const groups = deriveCardFilterView(snapshot, {}).groups.map(({ featureName }) => featureName);
  // 名字顺序与时间顺序相反：按名字会把 2- 排前，结果应当按票面更新时间倒序。
  assert.deepEqual(groups, ['zeta-recent', '2-older-work']);
});

async function writeFeature(root, feature, { ticketMarkdown, ticketName = '01-time.md' } = {}) {
  const directory = path.join(root, '.scratch', feature);
  await mkdir(path.join(directory, 'issues'), { recursive: true });
  const specPath = path.join(directory, 'spec.md');
  await writeFile(specPath, `# ${feature} spec\n\nSpec body.\n`);
  const ticketPath = path.join(directory, 'issues', ticketName);
  if (ticketMarkdown) await writeFile(ticketPath, ticketMarkdown);
  return { specPath, ticketPath, directory };
}

test('updatedAt prefers the ticket header time and ignores the file time', async (t) => {
  const root = await createWorkspace(t);
  const header = new Date(2020, 0, 2, 3, 4, 5);
  const { ticketPath } = await writeFeature(root, 'demo', {
    ticketMarkdown: '# 01: Timed\n\nType: task\nStatus: open\nUpdated: 2020-01-02 03:04:05\n\nBody.\n',
  });
  const touched = new Date();
  await utimes(ticketPath, touched, touched);

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const ticket = snapshot.tickets[0];
  assert.equal(ticket.updatedAt, header.getTime());
});

test('updatedAt falls back to the file modification time without a header value', async (t) => {
  const root = await createWorkspace(t);
  const { ticketPath } = await writeFeature(root, 'demo', {
    ticketMarkdown: '# 01: Plain\n\nType: task\nStatus: open\n\nBody.\n',
  });
  const touched = new Date(Date.now() - 3600_000);
  await utimes(ticketPath, touched, touched);

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  assert.equal(snapshot.tickets[0].updatedAt, Math.round(touched.getTime()));
});

test('an unparseable header time falls back to the file time without a format conflict', async (t) => {
  const root = await createWorkspace(t);
  const { ticketPath } = await writeFeature(root, 'demo', {
    ticketMarkdown: '# 01: Broken\n\nType: task\nStatus: open\nUpdated: 昨天下午\n\nBody.\n',
  });
  const touched = new Date(Date.now() - 7200_000);
  await utimes(ticketPath, touched, touched);

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const ticket = snapshot.tickets[0];
  assert.equal(ticket.updatedAt, Math.round(touched.getTime()));
  assert.match(ticket.findings.join(' '), /Updated/);
  assert.notEqual(ticket.recognition, '格式冲突');
});

test('a parent takes the newest child time and keeps its own file time when that is newer', async (t) => {
  const root = await createWorkspace(t);
  const { specPath, ticketPath } = await writeFeature(root, 'demo', {
    ticketMarkdown: '# 01: Child\n\nType: task\nStatus: open\nUpdated: 2030-05-06 07:08:09\n\nBody.\n',
  });
  const specTime = new Date(2021, 5, 6, 7, 8, 9);
  await utimes(specPath, specTime, specTime);
  const ticketTime = new Date(2022, 5, 6, 7, 8, 9);
  await utimes(ticketPath, ticketTime, ticketTime);

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  const childTime = new Date(2030, 4, 6, 7, 8, 9).getTime();
  assert.equal(snapshot.tickets[0].updatedAt, childTime);
  assert.equal(snapshot.parents[0].updatedAt, childTime);

  const newerSpec = new Date(2040, 0, 1);
  await utimes(specPath, newerSpec, newerSpec);
  const refreshed = await (await postPanelApi(panel, '/api/refresh')).json();
  assert.equal(refreshed.parents[0].updatedAt, newerSpec.getTime());
});

test('refresh follows a rewritten child time back and directory mtime no longer moves times', async (t) => {
  const root = await createWorkspace(t);
  const { specPath, ticketPath, directory } = await writeFeature(root, 'demo', {
    ticketMarkdown: '# 01: Child\n\nType: task\nStatus: open\nUpdated: 2030-05-06 07:08:09\n\nBody.\n',
  });
  const specTime = new Date(2021, 5, 6, 7, 8, 9);
  // 文件时间刻意比票面时间早，证明优先取票面；父级取 max，两者都不该把目录时间算进来。
  const ticketTime = new Date(2031, 5, 6, 7, 8, 9);
  await utimes(specPath, specTime, specTime);
  await utimes(ticketPath, ticketTime, ticketTime);

  const panel = await createPanel(t);
  const first = await (await selectRoot(panel, root)).json();
  assert.equal(first.parents[0].updatedAt, new Date(2030, 4, 6, 7, 8, 9).getTime());

  // 目录 mtime 前进、文件都没变：时间必须原地不动。
  const future = new Date(2050, 0, 1);
  await utimes(directory, future, future);
  const touched = await (await postPanelApi(panel, '/api/refresh')).json();
  assert.equal(touched.tickets[0].updatedAt, new Date(2030, 4, 6, 7, 8, 9).getTime());
  assert.equal(touched.parents[0].updatedAt, new Date(2030, 4, 6, 7, 8, 9).getTime());

  // 人工把票面时间改小，刷新后父子时间都随它回落。
  const smaller = new Date(2001, 0, 1, 0, 0, 1);
  await writeFile(ticketPath, '# 01: Child\n\nType: task\nStatus: open\nUpdated: 2001-01-01 00:00:01\n\nBody.\n');
  await utimes(ticketPath, ticketTime, ticketTime);
  const shrunk = await (await postPanelApi(panel, '/api/refresh')).json();
  assert.equal(shrunk.tickets[0].updatedAt, smaller.getTime());
  assert.equal(shrunk.parents[0].updatedAt, specTime.getTime());

  // 子票回到文件时间口径（没有票面时间）时，子票取文件时间，父级仍取两者最新的那个。
  await writeFile(ticketPath, '# 01: Child\n\nType: task\nStatus: open\n\nBody.\n');
  const latest = new Date(2022, 0, 1, 0, 0, 0);
  await utimes(ticketPath, latest, latest);
  const plain = await (await postPanelApi(panel, '/api/refresh')).json();
  assert.equal(plain.tickets[0].updatedAt, latest.getTime());
  assert.equal(plain.parents[0].updatedAt, latest.getTime());
});

test('the header time wins over a file time in the same second, down to the millisecond', async (t) => {
  const root = await createWorkspace(t);
  const { ticketPath } = await writeFeature(root, 'demo', {
    ticketMarkdown: '# 01: Child\n\nType: task\nStatus: open\nUpdated: 2022-06-06 07:08:09\n\nBody.\n',
  });
  // 同一秒内、比票面时间晚 700ms：秒级口径会把它和票面时间判成相等，毫秒口径才不会混淆先后。
  const fieldTime = new Date(2022, 5, 6, 7, 8, 9, 0);
  const later = new Date(fieldTime.getTime() + 700);
  await utimes(ticketPath, later, later);

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  assert.equal(snapshot.tickets[0].updatedAt, fieldTime.getTime());
});

test('the parent falls back through its own header time, its file time and then its children', async (t) => {
  const root = await createWorkspace(t);
  const { specPath, ticketPath } = await writeFeature(root, 'demo', {
    ticketMarkdown: '# 01: Child\n\nType: task\nStatus: open\n\nBody.\n',
  });

  // 子票固定在最旧，避免它盖住要验证的父级候选。
  const earliest = new Date(2020, 0, 1);
  await utimes(ticketPath, earliest, earliest);

  // 父票没有票面时间 → 自身时间回退到文件时间；子票更旧，所以父级取文件时间。
  const fileTime = new Date(2035, 0, 1);
  await writeFile(specPath, '# demo spec\n\nSpec body.\n');
  await utimes(specPath, fileTime, fileTime);
  let panel = await createPanel(t);
  let snapshot = await (await selectRoot(panel, root)).json();
  assert.equal(snapshot.parents[0].updatedAt, fileTime.getTime(), '没有票面时间时父级自身取文件时间');
  await panel.close();

  // 父票票面时间最新 → 取票面值；此时文件时间再新也不参与（票面优先）。
  const lateFile = new Date(2060, 0, 1);
  await writeFile(specPath, '# demo spec\n\nUpdated: 2040-01-01 00:00:00\n\nSpec body.\n');
  await utimes(specPath, lateFile, lateFile);
  panel = await createPanel(t);
  snapshot = await (await selectRoot(panel, root)).json();
  assert.equal(snapshot.parents[0].updatedAt, new Date(2040, 0, 1).getTime(), '票面存在时文件时间不参与');
  await panel.close();

  // 子票最新 → 父级被子票带动，即使父票票面与文件时间都落后。
  const newerChild = new Date(2070, 0, 1);
  await writeFile(ticketPath, '# 01: Child\n\nType: task\nStatus: open\nUpdated: 2070-01-01 00:00:00\n\nBody.\n');
  await utimes(ticketPath, earliest, earliest);
  panel = await createPanel(t);
  snapshot = await (await selectRoot(panel, root)).json();
  assert.equal(snapshot.tickets[0].updatedAt, newerChild.getTime());
  assert.equal(snapshot.parents[0].updatedAt, newerChild.getTime(), '子票最新时父级被子票带动');
});

test('a parent header time that was hand-reduced still wins over its own file time', async (t) => {
  const root = await createWorkspace(t);
  const { specPath, ticketPath } = await writeFeature(root, 'demo', {
    ticketMarkdown: '# 01: Child\n\nType: task\nStatus: open\n\nBody.\n',
  });
  const childFile = new Date(2030, 0, 1);
  await utimes(ticketPath, childFile, childFile);
  // 父票文件时间远在票面之后，但票面优先：父级自身时间取票面值，不被文件时间顶上去。
  await writeFile(specPath, '# demo spec\n\nUpdated: 2050-01-01 00:00:00\n\nSpec body.\n');
  const lateFile = new Date(2060, 0, 1);
  await utimes(specPath, lateFile, lateFile);

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  assert.equal(snapshot.parents[0].updatedAt, new Date(2050, 0, 1).getTime());
});

test('the snapshot no longer publishes the retired directory time', async (t) => {
  const root = await createWorkspace(t);
  await writeFeature(root, 'demo', {
    ticketMarkdown: '# 01: Plain\n\nType: task\nStatus: open\n\nBody.\n',
  });

  const panel = await createPanel(t);
  const snapshot = await (await selectRoot(panel, root)).json();
  for (const item of [...snapshot.parents, ...snapshot.tickets, ...snapshot.unowned]) {
    assert.equal('groupUpdatedAt' in item, false);
    assert.equal(typeof item.updatedAt, 'number');
  }
  const spec = snapshot.parents.find((item) => item.kind === 'spec');
  const ticket = snapshot.tickets[0];
  assert.ok(spec.updatedAt >= ticket.updatedAt);
});

test('filter and sort chips use compact vertical height and spacing with clear focus rings', async (t) => {
  const panel = await createPanel(t);
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();

  const chipMatch = styles.match(/^\.filter-chip \{([^}]*)\}/m);
  assert.ok(chipMatch, "styles.css 应定义 .filter-chip 规则");
  const minHeightMatch = chipMatch[1].match(/min-height:\s*(\d+)px/);
  assert.ok(minHeightMatch, ".filter-chip 应声明像素级 min-height");
  assert.ok(Number(minHeightMatch[1]) <= 24, `胶囊最小高度应明显低于 32px，当前为 ${minHeightMatch[1]}px`);
  assert.match(chipMatch[1], /display:\s*inline-flex/);
  assert.match(chipMatch[1], /align-items:\s*center/);
  assert.match(chipMatch[1], /line-height:\s*1\.25/);
  assert.match(styles, /\.filter-chip:focus-visible \{[^}]*outline:/);
});

test('panel settings expose light/dark/system theme switching backed by the server preference endpoint', async (t) => {
  const panel = await createPanel(t);
  const html = await (await fetch(new URL('/', panel.url))).text();
  const client = await (await fetch(new URL('/client.js', panel.url))).text();
  const httpAdapter = await (await fetch(new URL('/http-host-adapter.mjs', panel.url))).text();
  const styles = await (await fetch(new URL('/styles.css', panel.url))).text();

  assert.match(html, /id="panel-theme-options"/);
  assert.match(html, /data-theme-option="system"/);
  assert.match(html, /data-theme-option="light"/);
  assert.match(html, /data-theme-option="dark"/);
  assert.match(httpAdapter, /'\/api\/preferences'/);
  assert.doesNotMatch(httpAdapter, /matt-local-panel\.theme/);
  assert.match(client, /restoreThemePreference\(\)/);
  assert.match(styles, /:root\[data-theme="dark"\]/);
  assert.match(styles, /:root\[data-theme="light"\]/);
  assert.match(styles, /:root:not\(\[data-theme="light"\]\)/);
});
