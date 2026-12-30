import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, renameSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PassThrough } from 'node:stream';
import { createIssueTools } from '../tools.mjs';
import { dispatchMessage, handleMessage, startStdioServer } from '../mcp-server.mjs';
import { fieldListBlock, parseMattMarkdown, valueOfFieldLine } from '../markdown.mjs';

async function createWorkspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'matt-markdown-tools-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
function makeTools(options = {}) {
  return createIssueTools({ now: options.now || (() => new Date('2026-11-22T04:00:00.000Z')) });
}
async function call(tools, name, args = {}, root) {
  const payload = root ? { root, ...args } : args;
  return tools.find((tool) => tool.name === `issue_${name}`).handler(payload);
}
function hash(markdown) { return createHash('sha256').update(markdown, 'utf8').digest('hex'); }
async function put(root, feature, fileName, markdown) {
  const directory = path.join(root, '.scratch', feature, path.dirname(fileName));
  await mkdir(directory, { recursive: true });
  const filePath = path.join(root, '.scratch', feature, fileName);
  await writeFile(filePath, markdown, 'utf8');
  return filePath;
}
async function fileNames(directory) {
  try { return (await readdir(directory)).sort(); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
function validTask(title, blocked = '—') {
  return `# ${title}\n\nType: task\nStatus: needs-triage\nBlocked by: ${blocked}\n\nA complete task description.\n`;
}

test('an unusable root rejects all five tools without touching the workspace', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const missing = path.join(root, 'no-such-directory');
  const before = await fileNames(root);
  const results = await Promise.all([
    call(tools, 'create', {}, missing), call(tools, 'get', {}, missing),
    call(tools, 'list', {}, missing), call(tools, 'patch', {}, missing), call(tools, 'get_many', {}, missing),
  ]);
  assert.ok(results.every((r) => r.status === 'rejected'));
  assert.ok(results.every((r) => r.data.reason === 'workspace_unavailable'));
  assert.deepEqual(await fileNames(root), before);
});

test('patch applies multiple unique body edits from issue_get fingerprint and merges a field change', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'demo', 'spec.md', '# Parent\n\nStatus: open\n\nParent body.\n');
  const original = '\uFEFF# 1: Edit\r\n\r\nType: task\r\nStatus: needs-triage\r\nLabel: enhancement, needs-triage\r\nBlocked by: —\r\nUpdated: 2020-01-01 00:00:00\r\n\r\nAlpha one\r\n\r\nBeta two\n\nGamma three';
  const file = await put(root, 'demo', 'issues/01-edit.md', original);
  const fetched = await call(tools, 'get', { feature: 'demo', kind: 'ticket', number: 1 }, root);
  const result = await call(tools, 'patch', { feature: 'demo', kind: 'ticket', number: 1, expectedDigest: fetched.data.digest, bodyDigest: fetched.data.digest, status: 'in-progress',
    edits: [{ oldText: 'Alpha one', newText: 'Alpha updated' }, { oldText: 'Beta two', newText: '' }, { oldText: 'Gamma three', newText: 'Gamma updated' }] }, root);
  assert.equal(result.status, 'saved');
  assert.equal(await readFile(file, 'utf8'), original.replace('Status: needs-triage', 'Status: in-progress').replace('Label: enhancement, needs-triage', 'Label: enhancement').replace('Alpha one', 'Alpha updated').replace('Beta two', '').replace('Gamma three', 'Gamma updated').replace('Updated: 2020-01-01 00:00:00', 'Updated: 2026-11-22 12:00:00'));
  const reread = await call(tools, 'get', { feature: 'demo', kind: 'ticket', number: 1 }, root);
  assert.equal(reread.data.markdown, (await readFile(file, 'utf8')).slice(1));
});

test('incremental edits reject unsafe requests without changing file bytes', async (t) => {
  const cases = [
    ['ambiguous', [{ oldText: 'repeat', newText: 'x' }]],
    ['overlap', [{ oldText: 'Alpha one', newText: 'x' }, { oldText: 'one', newText: 'y' }]],
    ['empty', [{ oldText: '', newText: 'x' }]],
    ['missing', [{ oldText: 'absent', newText: 'x' }]],
    ['case-sensitive', [{ oldText: 'alpha one', newText: 'x' }]],
    ['header', [{ oldText: 'Status: needs-triage', newText: 'Status: open' }]],
    ['header-injection', [{ oldText: 'Alpha one', newText: 'Status: done' }]],
  ];
  for (const [name, edits] of cases) {
    const root = await createWorkspace(t);
    const tools = makeTools();
    const original = '# 1: Guard\n\nType: task\nStatus: needs-triage\nUpdated: 2020-01-01 00:00:00\n\nAlpha one\nrepeat\nrepeat\n';
    const file = await put(root, 'guard', 'issues/01-guard.md', original);
    const got = await call(tools, 'get', { feature: 'guard', kind: 'ticket', number: 1 }, root);
    const args = { feature: 'guard', kind: 'ticket', number: 1, expectedDigest: got.data.digest, bodyDigest: got.data.digest, edits };
    const result = await call(tools, 'patch', args, root);
    assert.equal(result.status, 'rejected', name);
    if (name === 'empty') assert.equal(result.data.editIndex, 0);
    assert.equal(await readFile(file, 'utf8'), original, name);
  }
});

test('incremental edits reject stale and mismatched fingerprints and body conflicts without writes', async (t) => {
  for (const mode of ['stale', 'mismatch', 'body-conflict']) {
    const root = await createWorkspace(t); const tools = makeTools();
    const original = '# 1: Guard\n\nType: task\nStatus: needs-triage\nUpdated: 2020-01-01 00:00:00\n\nAlpha one\n';
    const file = await put(root, 'guard', 'issues/01-guard.md', original);
    const got = await call(tools, 'get', { feature: 'guard', kind: 'ticket', number: 1 }, root);
    const args = { feature: 'guard', kind: 'ticket', number: 1, expectedDigest: got.data.digest, bodyDigest: got.data.digest, edits: [{ oldText: 'Alpha one', newText: 'Alpha two' }] };
    if (mode === 'stale') { await writeFile(file, original + 'changed\n'); }
    if (mode === 'mismatch') args.bodyDigest = '0'.repeat(64);
    if (mode === 'body-conflict') args.body = 'Replacement';
    const before = await readFile(file, 'utf8');
    const result = await call(tools, 'patch', args, root);
    assert.equal(result.status, 'rejected', mode);
    assert.equal(await readFile(file, 'utf8'), before, mode);
  }
});

test('no-op incremental edits do not write; request diagnostics show small patch payload', async (t) => {
  const root = await createWorkspace(t); const tools = makeTools();
  const original = '# 1: Guard\n\nType: task\nStatus: needs-triage\nUpdated: 2020-01-01 00:00:00\n\nAlpha one\n';
  const file = await put(root, 'guard', 'issues/01-guard.md', original);
  const got = await call(tools, 'get', { feature: 'guard', kind: 'ticket', number: 1 }, root);
  const args = { root, feature: 'guard', kind: 'ticket', number: 1, expectedDigest: got.data.digest, bodyDigest: got.data.digest, edits: [{ oldText: 'Alpha one', newText: 'Alpha one' }] };
  const before = await readFile(file);
  const result = await call(tools, 'patch', args, root);
  assert.equal(result.data.reason, 'no_change');
  assert.deepEqual(await readFile(file), before);
  assert.equal(Object.hasOwn(args, 'body'), false);
  assert.equal(Object.hasOwn(result.data, 'markdown'), false);
});

test('equivalent edits preserve mixed line endings alone and alongside real changes', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const target = { feature: 'mixed', kind: 'spec' };
  const original = '# Mixed\r\n\r\nStatus: open\r\nUpdated: 2020-01-01 00:00:00\r\n\r\nAlpha\nBeta\r\nGamma\nTail';
  const file = await put(root, target.feature, 'spec.md', original);
  const { data } = await call(tools, 'get', target, root);
  const args = { ...target, expectedDigest: data.digest, bodyDigest: data.digest };
  const same = { oldText: 'Alpha\nBeta\r\nGamma', newText: 'Alpha\nBeta\r\nGamma' };
  const equivalent = { ...same, newText: 'Alpha\r\nBeta\nGamma' };
  for (const edit of [same, equivalent]) {
    const result = await call(tools, 'patch', { ...args, edits: [edit] }, root);
    assert.equal(result.data.reason, 'no_change');
    assert.deepEqual(await readFile(file), Buffer.from(original));
  }
  const overlap = await call(tools, 'patch', { ...args, edits: [same, { oldText: 'Beta', newText: 'B' }] }, root);
  assert.equal(overlap.data.reason, 'overlap');
  assert.deepEqual(await readFile(file), Buffer.from(original));

  const changed = await call(tools, 'patch', {
    ...args, status: 'closed', edits: [equivalent, { oldText: 'Tail', newText: 'New\nTail' }],
  }, root);
  assert.equal(changed.status, 'saved');
  const expected = original.replace('Status: open', 'Status: closed')
    .replace('2020-01-01 00:00:00', '2026-11-22 12:00:00').replace('Tail', 'New\r\nTail');
  assert.deepEqual(await readFile(file), Buffer.from(expected));
  assert.equal((await call(tools, 'get', target, root)).data.markdown, expected);
});

test('long body status and incremental edits expose compact requests and receipts', async (t) => {
  const root = await createWorkspace(t); const tools = makeTools();
  await put(root, 'long', 'spec.md', '# Parent\n\nStatus: open\n\nParent.\n');
  const original = `# 1: Long\n\nType: task\nStatus: needs-triage\nUpdated: 2020-01-01 00:00:00\n\nAlpha one\n${'x'.repeat(4096)}\n`;
  const file = await put(root, 'long', 'issues/01-long.md', original);
  let calls = 0;
  const statusGet = await call(tools, 'get', { feature: 'long', kind: 'ticket', number: 1 }, root); calls += 1;
  const statusArgs = { root, feature: 'long', kind: 'ticket', number: 1, expectedDigest: statusGet.data.digest, status: 'in-progress' };
  const statusReceipt = await call(tools, 'patch', statusArgs, root); calls += 1;
  const statusReadback = await call(tools, 'get', { feature: 'long', kind: 'ticket', number: 1 }, root); calls += 1;
  const editGet = await call(tools, 'get', { feature: 'long', kind: 'ticket', number: 1 }, root); calls += 1;
  const editArgs = { root, feature: 'long', kind: 'ticket', number: 1, expectedDigest: editGet.data.digest, bodyDigest: editGet.data.digest, edits: [{ oldText: 'Alpha one', newText: 'Alpha two' }] };
  const editReceipt = await call(tools, 'patch', editArgs, root); calls += 1;
  const editReadback = await call(tools, 'get', { feature: 'long', kind: 'ticket', number: 1 }, root); calls += 1;
  const statusBytes = Buffer.byteLength(JSON.stringify(statusArgs));
  const editBytes = Buffer.byteLength(JSON.stringify(editArgs));
  t.diagnostic(`status: ${statusBytes} request bytes, receipt ${Buffer.byteLength(JSON.stringify(statusReceipt))} bytes, readback ${Buffer.byteLength(JSON.stringify(statusReadback))} bytes; edits: ${editBytes} request bytes, receipt ${Buffer.byteLength(JSON.stringify(editReceipt))} bytes, readback ${Buffer.byteLength(JSON.stringify(editReadback))} bytes; ${calls} tool calls`);
  assert.equal(statusReceipt.status, 'saved'); assert.equal(editReceipt.status, 'saved');
  assert.equal(statusReadback.data.status, 'in-progress');
  assert.equal(editReadback.data.markdown.includes('Alpha two'), true);
  assert.equal(Object.hasOwn(editArgs, 'body'), false);
  assert.equal(Object.hasOwn(editReceipt.data, 'markdown'), false);
});

test('incremental body edit preserves interleaved metadata, dependency list, and later body list bytes', async (t) => {
  const root = await createWorkspace(t); const tools = makeTools();
  const original = '# 01: Ticket\n\nType: task\n**Status：** ready-for-agent\n<!-- DSH-STATUS: ready-for-agent -->\n**Blocked by:**\nUpdated: 2026-11-29 12:05:00\n<!-- keep -->\n- `dep-a/spec.md`\n- `dep-b/spec.md`\nAssignees: Alice\n\n- Body list item that must not be annexed\n- Second body item\n';
  const file = await put(root, 'sliced', 'issues/01-ticket.md', original);
  const got = await call(tools, 'get', { feature: 'sliced', kind: 'ticket', number: 1 }, root);
  const result = await call(tools, 'patch', { feature: 'sliced', kind: 'ticket', number: 1, expectedDigest: got.data.digest, bodyDigest: got.data.digest, edits: [{ oldText: '- Second body item', newText: '- Revised body item' }] }, root);
  assert.equal(result.status, 'saved');
  const after = await readFile(file, 'utf8');
  const expected = original.replace('Updated: 2026-11-29 12:05:00', 'Updated: 2026-11-22 12:00:00').replace('- Second body item', '- Revised body item');
  assert.equal(after, expected);
  const reread = await call(tools, 'get', { feature: 'sliced', kind: 'ticket', number: 1 }, root);
  assert.equal(reread.data.markdown, after);
});

test('incremental edits match LF anchors in CRLF text and preserve fenced examples', async (t) => {
  const root = await createWorkspace(t); const tools = makeTools();
  const original = '# 1: Lines\r\n\r\nType: task\r\nStatus: needs-triage\r\nUpdated: 2020-01-01 00:00:00\r\n\r\n```md\r\nStatus: fake\r\n```\r\n\r\nAlpha one\r\n';
  const file = await put(root, 'lines', 'issues/01-lines.md', original);
  const got = await call(tools, 'get', { feature: 'lines', kind: 'ticket', number: 1 }, root);
  const result = await call(tools, 'patch', { feature: 'lines', kind: 'ticket', number: 1, expectedDigest: got.data.digest, bodyDigest: got.data.digest, edits: [{ oldText: 'Alpha one\n', newText: 'Alpha two\n' }] }, root);
  assert.equal(result.status, 'saved');
  assert.equal((await readFile(file, 'utf8')).includes('```md\r\nStatus: fake\r\n```'), true);
});

test('create writes spec, map, task, and exploration tickets with minimal numbering and confirmed Type ownership', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const issues = path.join(root, '.scratch', 'demo', 'issues');
  await mkdir(issues, { recursive: true });
  for (const number of [...Array(9)].map((_, index) => index + 1).concat([...Array(11)].map((_, index) => index + 11))) {
    const padded = String(number).padStart(2, '0');
    await writeFile(path.join(issues, `${padded}-occupied.md`), validTask(`Existing ${padded}`), 'utf8');
  }
  const existingNames = await fileNames(issues);
  const spec = await call(tools, 'create', { feature: 'demo', kind: 'spec', title: 'Implementation spec', body: 'Spec body.' }, root);
  const map = await call(tools, 'create', { feature: 'demo', kind: 'map', title: 'Exploration map', body: 'Map body.' }, root);
  const task = await call(tools, 'create', { feature: 'demo', kind: 'ticket', ticketType: 'task', title: '新建任务票', body: 'Task body.' }, root);
  const research = await call(tools, 'create', { feature: 'demo', kind: 'ticket', ticketType: 'research', title: '探索决策', body: 'Research body.' }, root);

  assert.equal(spec.status, 'saved');
  assert.equal(spec.data.relativePath, '.scratch/demo/spec.md');
  assert.equal(map.data.relativePath, '.scratch/demo/map.md');
  assert.equal(task.data.number, 10);
  assert.equal(task.data.relativePath, '.scratch/demo/issues/10-新建任务票.md');
  assert.equal(research.data.number, 22);
  assert.match(research.data.relativePath, /22-探索决策\.md$/);
  assert.deepEqual(await fileNames(issues), [...existingNames, '10-新建任务票.md', '22-探索决策.md'].sort());

  // 两阶段口径里归属只看目录：父容器落盘后，创建出来的票能被读回同一个父级。
  const taskDoc = await call(tools, 'get', { feature: 'demo', kind: 'ticket', number: 10 }, root);
  const researchDoc = await call(tools, 'get', { feature: 'demo', kind: 'ticket', number: 22 }, root);
  assert.equal(taskDoc.data.ownershipConfirmed, true);
  assert.equal(researchDoc.data.ownershipConfirmed, true);
  assert.equal(taskDoc.data.status, 'needs-triage');
  assert.equal(researchDoc.data.status, 'open');
  for (const file of [spec.data.relativePath, map.data.relativePath, task.data.relativePath, research.data.relativePath]) {
    const bytes = await readFile(path.join(root, ...file.split('/')));
    assert.equal(bytes.toString('utf8').includes('DSH-'), false);
    assert.equal(bytes.at(-1), 0x0a);
    assert.equal(bytes.toString('utf8').includes('\n'), true);
    assert.equal(bytes.toString('utf8').replace(/\r\n/g, '').includes('\n'), false);
  }
});

test('create requires explicit reuse authorization for a same-title ticket', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const original = validTask('Same title');
  const file = await put(root, 'demo', 'issues/01-same-title.md', original);
  const rejected = await call(tools, 'create', {
    feature: 'demo', kind: 'ticket', ticketType: 'task', title: 'Same title', body: 'Different constraints',
  }, root);
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.data.execution, 'conflict');
  assert.equal(await readFile(file, 'utf8'), original);
});

test('create rejects multiple same-title candidates even when one reuse target is named', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'ambiguous', 'spec.md', '# Parent\n\nStatus: open\n\nParent spec.\n');
  const first = validTask('Ambiguous');
  const second = validTask('Ambiguous');
  const firstPath = await put(root, 'ambiguous', 'issues/01-first.md', first);
  const secondPath = await put(root, 'ambiguous', 'issues/02-second.md', second);
  const ambiguous = await call(tools, 'create', {
    feature: 'ambiguous', kind: 'ticket', ticketType: 'task', title: 'Ambiguous',
  }, root);
  assert.equal(ambiguous.data.reason, 'multiple_candidates');
  assert.deepEqual(ambiguous.data.relativePaths, [
    '.scratch/ambiguous/issues/01-first.md', '.scratch/ambiguous/issues/02-second.md',
  ]);
  assert.equal(await readFile(firstPath, 'utf8'), first);
  assert.equal(await readFile(secondPath, 'utf8'), second);
  const selected = await call(tools, 'get', { feature: 'ambiguous', kind: 'ticket', number: 2 }, root);
  const reused = await call(tools, 'create', {
    feature: 'ambiguous', kind: 'ticket', ticketType: 'task', title: 'Ambiguous',
    reuse: { relativePath: selected.data.relativePath, expectedDigest: selected.data.digest },
  }, root);
  assert.equal(reused.status, 'rejected');
  assert.equal(reused.data.reason, 'multiple_candidates');
  assert.equal(await readFile(firstPath, 'utf8'), first);
  assert.equal(await readFile(secondPath, 'utf8'), second);
});

test('a verified satisfied candidate can be skipped without refreshing its timestamp', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'skip', 'spec.md', '# Parent\n\nStatus: open\n\nParent spec.\n');
  const original = validTask('Already satisfied');
  const file = await put(root, 'skip', 'issues/01-satisfied.md', original);
  const verified = await call(tools, 'get', { feature: 'skip', kind: 'ticket', number: 1 }, root);
  assert.equal(verified.data.title, 'Already satisfied');
  assert.equal(verified.data.digest, hash(original));
  assert.equal(await readFile(file, 'utf8'), original);
});

test('create rejects same-title tickets of another type, ambiguous candidates, stale reuse, and missing authorized targets', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const one = validTask('Collision');
  const onePath = await put(root, 'collision', 'issues/01-collision.md', one);
  const mismatch = await call(tools, 'create', { feature: 'collision', kind: 'ticket', ticketType: 'research', title: 'Collision' }, root);
  assert.equal(mismatch.status, 'rejected');
  assert.equal((await fileNames(path.join(root, '.scratch', 'collision', 'issues'))).length, 1);
  const before = await readFile(onePath, 'utf8');
  const stale = await call(tools, 'create', { feature: 'collision', kind: 'ticket', ticketType: 'task', title: 'Collision', reuse: { relativePath: '.scratch/collision/issues/01-collision.md', expectedDigest: '0'.repeat(64) } }, root);
  assert.equal(stale.data.reason, 'digest_changed');
  assert.equal(await readFile(onePath, 'utf8'), before);
  const missing = await call(tools, 'create', { feature: 'collision', kind: 'ticket', ticketType: 'task', title: 'New title', reuse: { relativePath: '.scratch/collision/issues/99-missing.md', expectedDigest: '0'.repeat(64) } }, root);
  assert.equal(missing.data.reason, 'reuse_target_missing');
  assert.equal((await fileNames(path.join(root, '.scratch', 'collision', 'issues'))).length, 1);
});

test('create rejects an authorized reuse when explicit creation constraints differ', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const file = await put(root, 'constraints', 'spec.md', '# Existing\n\nStatus: open\n\nBody.\n');
  const original = await readFile(file, 'utf8');
  const result = await call(tools, 'create', { feature: 'constraints', kind: 'spec', title: 'Existing', status: 'closed', body: 'Other body', reuse: { relativePath: '.scratch/constraints/spec.md', expectedDigest: hash(original) } }, root);
  assert.equal(result.status, 'rejected');
  assert.equal(await readFile(file, 'utf8'), original);
});

test('schemas expose non-destructive tools and require root for batches', () => {
  const tools = makeTools();
  assert.deepEqual(tools.map((tool) => tool.name), ['issue_context', 'issue_create', 'issue_create_many', 'issue_get', 'issue_get_many', 'issue_list', 'issue_patch', 'issue_patch_many']);
  for (const tool of tools) {
    assert.equal(tool.parameters.type, 'object');
    assert.equal(Object.hasOwn(tool.parameters.properties, 'root'), true);
    assert.equal(tool.parameters.properties.root.type, 'string');
    assert.equal(tool.parameters.required?.includes('root') ?? false, ['issue_context', 'issue_create_many', 'issue_patch_many'].includes(tool.name));
    for (const forbidden of ['parent', 'progress']) assert.equal(Object.hasOwn(tool.parameters.properties, forbidden), false);
  }
  for (const name of ['issue_create', 'issue_patch']) {
    const itemTypes = tools.find((tool) => tool.name === name).parameters.properties.blockedBy.items.anyOf.map((item) => item.type);
    assert.deepEqual(itemTypes, ['integer', 'string']);
  }
  const reuse = tools.find((tool) => tool.name === 'issue_create').parameters.properties.reuse;
  assert.deepEqual(reuse.required, ['relativePath', 'expectedDigest']);
  assert.equal(reuse.properties.expectedDigest.pattern, '^[a-f0-9]{64}$');
  assert.equal(reuse.additionalProperties, false);
});

test('patch updates only existing visible or DSH syntax and synchronizes dual title representations', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'visible', 'spec.md', '# Visible title\r\n\r\nStatus: open\r\n\r\nVisible description.\r\n');
  const visibleBefore = await readFile(path.join(root, '.scratch', 'visible', 'spec.md'));
  const visibleText = visibleBefore.toString('utf8');
  const visibleResult = await call(tools, 'patch', { feature: 'visible', kind: 'spec', expectedDigest: hash(visibleText), status: 'closed' }, root);
  assert.equal(visibleResult.status, 'saved', JSON.stringify(visibleResult));
  const visibleAfter = await readFile(path.join(root, '.scratch', 'visible', 'spec.md'));
  // 票面时间由工具时钟写入，所以这里只核对被改动的行与其余字节不变。
  assert.equal(visibleAfter.toString('utf8').replace(/\r\nUpdated: [^\r\n]*/, ''), '# Visible title\r\n\r\nStatus: closed\r\n\r\nVisible description.\r\n');
  assert.doesNotMatch(visibleAfter.toString('utf8'), /<!--\s*DSH-/);

  await put(root, 'metadata', 'spec.md', '<!-- DSH-TITLE: Metadata title -->\r\n<!-- DSH-STATUS: open -->\r\n\r\nA metadata description.\r\n');
  const metadataPath = path.join(root, '.scratch', 'metadata', 'spec.md');
  const metadataBefore = await readFile(metadataPath);
  const metadataText = metadataBefore.toString('utf8');
  const metadataResult = await call(tools, 'patch', { feature: 'metadata', kind: 'spec', expectedDigest: hash(metadataText), status: 'closed' }, root);
  assert.equal(metadataResult.status, 'saved');
  const metadataAfter = (await readFile(metadataPath)).toString('utf8');
  assert.match(metadataAfter, /<!-- DSH-STATUS: closed -->/);
  assert.doesNotMatch(metadataAfter, /^Status:/m);
  assert.match(metadataAfter, /<!-- DSH-TITLE: Metadata title -->/);

  await put(root, 'dual', 'spec.md', '<!-- DSH-TITLE: Original -->\r\n<!-- DSH-STATUS: open -->\r\n# 18: Original\r\n\r\nStatus: open\r\n\r\nDual representation description.\r\n');
  const dualPath = path.join(root, '.scratch', 'dual', 'spec.md');
  const dualText = (await readFile(dualPath)).toString('utf8');
  const dualResult = await call(tools, 'patch', { feature: 'dual', kind: 'spec', expectedDigest: hash(dualText), title: 'Updated', status: 'closed' }, root);
  assert.equal(dualResult.status, 'saved');
  const dualAfter = (await readFile(dualPath)).toString('utf8');
  assert.match(dualAfter, /<!-- DSH-TITLE: Updated -->/);
  assert.match(dualAfter, /^# 18: Updated\r?$/m);
  assert.match(dualAfter, /<!-- DSH-STATUS: closed -->/);
  assert.match(dualAfter, /Status: closed/);
});

test('issue_create stamps Updated on every object kind and issue_patch refreshes it', async (t) => {
  const root = await createWorkspace(t);
  const clock = { value: new Date('2026-11-29T04:05:00.000Z') };
  const tools = createIssueTools({ now: () => clock.value });

  const created = await call(tools, 'create', { feature: 'stamped', kind: 'spec', title: 'Stamped spec' }, root);
  const specPath = path.join(root, '.scratch', 'stamped', 'spec.md');
  const first = await readFile(specPath, 'utf8');
  assert.match(first, /^Updated: 2026-11-29 12:05:00$/m);

  const readBack = await call(tools, 'get', { feature: 'stamped', kind: 'spec' }, root);
  assert.match(String(readBack.data.markdown), /^Updated: 2026-11-29 12:05:00$/m);
  assert.equal(readBack.data.updatedAt, Date.parse('2026-11-29T04:05:00.000Z'));

  clock.value = new Date('2026-11-30T01:02:03.000Z');
  const patched = await call(tools, 'patch', { feature: 'stamped', kind: 'spec', expectedDigest: readBack.data.digest, status: 'ready-for-agent' }, root);
  assert.equal(patched.status, 'saved', JSON.stringify(patched));
  assert.match(String(patched.data.updatedAt), /^\d+$/);
  const second = await readFile(specPath, 'utf8');
  assert.match(second, /^Updated: 2026-11-30 09:02:03$/m);
  assert.equal((second.match(/^Updated:/gm) || []).length, 1, 'refreshes in place instead of appending a second line');

  const tickets = await call(tools, 'create', { feature: 'stamped', kind: 'ticket', ticketType: 'task', title: 'Stamped task' }, root);
  const ticketText = await readFile(path.join(root, '.scratch', 'stamped', 'issues', String(tickets.data.relativePath).split('/').at(-1)), 'utf8');
  assert.match(ticketText, /^Updated: 2026-11-30 09:02:03$/m);

  await call(tools, 'create', { feature: 'mapped', kind: 'map', title: 'Stamped map' }, root);
  const mapText = await readFile(path.join(root, '.scratch', 'mapped', 'map.md'), 'utf8');
  assert.match(mapText, /^Updated: 2026-11-30 09:02:03$/m);
});

test('issue_get can omit duplicate body and issue_patch returns a compact receipt with identity and verification state', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const filePath = await put(root, 'compact-receipt', 'spec.md', '# Compact receipt\n\nStatus: open\n\nLong body stays on disk.\n');
  const read = await call(tools, 'get', { feature: 'compact-receipt', kind: 'spec', includeBody: false }, root);
  assert.equal(read.status, 'saved');
  assert.equal(Object.hasOwn(read.data, 'markdown'), true);
  assert.equal(Object.hasOwn(read.data, 'body'), false);
  assert.equal(Object.hasOwn(read.data, 'execution'), false);
  assert.equal(Object.hasOwn(read.data, 'verification'), false);
  const result = await call(tools, 'patch', { feature: 'compact-receipt', kind: 'spec', expectedDigest: read.data.digest, status: 'closed', requestId: 'req-1' }, root);
  assert.equal(result.status, 'saved');
  assert.equal(result.data.requestId, 'req-1');
  assert.equal(result.data.kind, 'spec');
  assert.equal(result.data.feature, 'compact-receipt');
  assert.equal(result.data.relativePath, '.scratch/compact-receipt/spec.md');
  assert.equal(result.data.operation, 'patch');
  assert.equal(result.data.execution, 'success');
  assert.equal(result.data.verification, 'pending');
  assert.equal(Object.hasOwn(result.data, 'fields'), true);
  assert.equal(Object.hasOwn(result.data.fields, 'body'), false);
  assert.equal((await readFile(filePath, 'utf8')).includes('Long body stays on disk.'), true);
});

test('public issue tools return compact create and conflict receipts and expose a transport-size comparison', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const create = await call(tools, 'create', { feature: 'receipt-create', kind: 'spec', title: 'Receipt create', body: 'A'.repeat(2048) }, root);
  assert.equal(create.status, 'saved');
  assert.equal(create.data.execution, 'success');
  assert.equal(create.data.verification, 'pending');
  assert.equal(create.data.kind, 'spec');
  assert.equal(create.data.relativePath, '.scratch/receipt-create/spec.md');
  assert.equal(create.data.number, null);
  assert.equal(create.data.digest, hash(await readFile(path.join(root, ...create.data.relativePath.split('/')), 'utf8')));

  const full = await call(tools, 'get', { feature: 'receipt-create', kind: 'spec' }, root);
  const compact = await call(tools, 'get', { feature: 'receipt-create', kind: 'spec', includeBody: false }, root);
  const statusPatch = await call(tools, 'patch', { feature: 'receipt-create', kind: 'spec', expectedDigest: compact.data.digest, status: 'closed', requestId: 'write-status' }, root);
  const statusRead = await call(tools, 'get', { feature: 'receipt-create', kind: 'spec', includeBody: false }, root);
  const conflict = await call(tools, 'patch', { feature: 'receipt-create', kind: 'spec', expectedDigest: compact.data.digest, status: 'open', requestId: 'stale' }, root);
  assert.equal(conflict.status, 'rejected');
  assert.equal(conflict.data.execution, 'conflict');
  assert.equal(conflict.data.verification, 'not_required');
  assert.equal(statusPatch.status, 'saved');
  assert.equal(statusPatch.data.verification, 'pending');

  const fieldOnlyWrite = await call(tools, 'patch', { feature: 'receipt-create', kind: 'spec', expectedDigest: statusPatch.data.digestAfter, body: 'B'.repeat(2048), bodyDigest: statusPatch.data.digestAfter, requestId: 'write-body' }, root);
  const bodyRead = await call(tools, 'get', { feature: 'receipt-create', kind: 'spec' }, root);
  assert.equal(fieldOnlyWrite.status, 'saved');
  const bodyWriteReceiptChars = JSON.stringify(fieldOnlyWrite).length;
  const fieldWriteReceiptChars = JSON.stringify(statusPatch).length;
  const fullReadChars = JSON.stringify(full).length;
  const compactReadChars = JSON.stringify(compact).length;
  assert.ok(bodyWriteReceiptChars < fullReadChars, `write receipt ${bodyWriteReceiptChars} should be smaller than full read ${fullReadChars}`);
  assert.ok(compactReadChars < fullReadChars, `compact read ${compactReadChars} should be smaller than full read ${fullReadChars}`);
  assert.ok(fieldWriteReceiptChars > 0 && fieldOnlyWrite.data.changedCount === 1);
  const statusRequestBytes = Buffer.byteLength(JSON.stringify({ root, feature: 'receipt-create', kind: 'spec', expectedDigest: compact.data.digest, status: 'closed', requestId: 'write-status' }));
  const statusReadBytes = Buffer.byteLength(JSON.stringify({ root, feature: 'receipt-create', kind: 'spec', includeBody: false }));
  const bodyRequestBytes = Buffer.byteLength(JSON.stringify({ root, feature: 'receipt-create', kind: 'spec', expectedDigest: statusPatch.data.digestAfter, bodyDigest: statusPatch.data.digestAfter, body: 'B'.repeat(2048), requestId: 'write-body' }));
  const bodyReadBytes = Buffer.byteLength(JSON.stringify({ root, feature: 'receipt-create', kind: 'spec' }));
  t.diagnostic(`public issue_* calls: 8; status flow bytes (request + receipt + readback): ${statusRequestBytes + Buffer.byteLength(JSON.stringify(statusPatch)) + Buffer.byteLength(JSON.stringify(statusRead))}; body flow bytes (request + receipt + readback): ${bodyRequestBytes + bodyWriteReceiptChars + Buffer.byteLength(JSON.stringify(bodyRead))}; read request bytes: ${statusReadBytes + bodyReadBytes}`);
});

test('issue_create reuse stamps a missing Updated row and refreshes an expired one across spec, map, and ticket', async (t) => {
  const root = await createWorkspace(t);
  const clock = { value: new Date('2026-11-29T04:05:00.000Z') };
  const tools = createIssueTools({ now: () => clock.value });

  const specPath = await put(root, 'reuse-stamp', 'spec.md', '# Reuse spec\r\n\r\nStatus: open\r\n\r\nSpec body.\r\n');
  const mapPath = await put(root, 'reuse-stamp', 'map.md', '# Reuse map\r\n\r\nStatus: open\r\n\r\nMap body.\r\n');
  const ticketPath = await put(
    root,
    'reuse-stamp',
    'issues/01-reuse-task.md',
    '# 01: Reuse task\r\n\r\nType: task\r\nStatus: needs-triage\r\nBlocked by: —\r\n\r\nTask body.\r\n',
  );

  const stages = [
    ['2026-11-29T04:05:00.000Z', '2026-11-29 12:05:00', 'Reuse task'],
    ['2026-11-30T01:02:03.000Z', '2026-11-30 09:02:03', ' reuse   task '],
  ];
  for (const [isoTime, localText, ticketTitle] of stages) {
    clock.value = new Date(isoTime);
    const expectedAt = Date.parse(isoTime);
    const specDoc = await call(tools, 'get', { feature: 'reuse-stamp', kind: 'spec' }, root);
    const mapDoc = await call(tools, 'get', { feature: 'reuse-stamp', kind: 'map' }, root);
    const ticketDoc = await call(tools, 'get', { feature: 'reuse-stamp', kind: 'ticket', number: 1 }, root);
    const reusedSpec = await call(tools, 'create', { feature: 'reuse-stamp', kind: 'spec', title: 'Reuse spec', reuse: { relativePath: specDoc.data.relativePath, expectedDigest: specDoc.data.digest } }, root);
    const reusedMap = await call(tools, 'create', { feature: 'reuse-stamp', kind: 'map', title: 'Reuse map', reuse: { relativePath: mapDoc.data.relativePath, expectedDigest: mapDoc.data.digest } }, root);
    const reusedTicket = await call(tools, 'create', {
      feature: 'reuse-stamp', kind: 'ticket', ticketType: 'task', title: ticketTitle, reuse: { relativePath: ticketDoc.data.relativePath, expectedDigest: ticketDoc.data.digest },
    }, root);

    for (const [result, filePath] of [[reusedSpec, specPath], [reusedMap, mapPath], [reusedTicket, ticketPath]]) {
      assert.equal(result.status, 'saved', JSON.stringify(result));
      assert.equal(result.data.reused, true);
      assert.equal(result.data.updatedAt, expectedAt);
      const text = await readFile(filePath, 'utf8');
      assert.match(text, new RegExp(`^Updated: ${localText}\\r?$`, 'm'));
      assert.equal((text.match(/^Updated:/gm) || []).length, 1);
      assert.equal(result.data.digest, hash(text));
    }
  }
});

test('issue_create rejects duplicate Updated fields before reuse and preserves every byte', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools({ now: () => new Date('2026-11-29T04:05:00.000Z') });
  const mismatch = '# Mismatch spec\r\n\r\nStatus: open\r\n\r\nSpec body.\r\n';
  await put(root, 'reuse-mismatch', 'spec.md', mismatch);
  const file = await put(
    root,
    'reuse-mismatch',
    'issues/01-dup-updated.md',
    '# 01: Duplicate Updated\r\n\r\nType: task\r\nStatus: needs-triage\r\nUpdated: 2026-11-20 08:00:00\r\nUpdated: 2026-11-21 09:00:00\r\n\r\nTask body.\r\n',
  );

  const before = await readFile(file);
  const mismatchDoc = await call(tools, 'get', { feature: 'reuse-mismatch', kind: 'ticket', number: 1 }, root);
  const result = await call(tools, 'create', {
    feature: 'reuse-mismatch', kind: 'ticket', ticketType: 'task', title: 'Duplicate Updated',
    reuse: { relativePath: mismatchDoc.data.relativePath, expectedDigest: mismatchDoc.data.digest },
  }, root);
  assert.equal(result.status, 'rejected', JSON.stringify(result));
  assert.equal(result.data.reason, 'format_conflict');
  assert.ok(result.data.findings.some((finding) => finding.includes('Updated')));
  assert.deepEqual(await readFile(file), before);
});

test('issue_create reuse preserves every other byte, BOM state, and line-ending style', async (t) => {
  const root = await createWorkspace(t);
  const clock = { value: new Date('2026-11-22T04:00:00.000Z') };
  const tools = createIssueTools({ now: () => clock.value });
  const cases = [
    ['reuse-crlf', 'CRLF', '# CRLF\r\n\r\nStatus: open\r\n\r\nCRLF body.\r\n', false],
    ['reuse-lf', 'LF', '# LF\n\nStatus: open\n\nLF body.\n', false],
    ['reuse-bom', 'BOM', '\uFEFF# BOM\r\n\r\nStatus: open\r\n\r\nBOM body.\r\n', true],
    ['reuse-no-final-newline', 'No final', '# No final\n\nStatus: open\n\nBody without final newline.', false],
  ];
  const stages = [
    ['2026-11-22T04:00:00.000Z', '2026-11-22 12:00:00'],
    ['2026-11-23T05:06:07.000Z', '2026-11-23 13:06:07'],
  ];
  for (const [feature, title, original, hasBom] of cases) {
    const filePath = await put(root, feature, 'spec.md', original);
    let previousBytes = await readFile(filePath);
    for (const [isoTime, localText] of stages) {
      clock.value = new Date(isoTime);
      const currentDoc = await call(tools, 'get', { feature, kind: 'spec' }, root);
      const result = await call(tools, 'create', { feature, kind: 'spec', title, reuse: { relativePath: currentDoc.data.relativePath, expectedDigest: currentDoc.data.digest } }, root);
      assert.equal(result.status, 'saved', `${feature}: ${JSON.stringify(result)}`);
      assert.equal(result.data.reused, true);
      assert.equal(result.data.updatedAt, Date.parse(isoTime));

      const currentBytes = await readFile(filePath);
      const currentText = currentBytes.toString('utf8');
      assert.equal(currentText.replace(/(?:\r\n|\n)Updated: [^\r\n]*/, ''), original, `${feature}: bytes outside Updated must not change`);
      assert.equal(currentText.includes(`Updated: ${localText}`), true, `${feature}: writes the injected clock time`);
      assert.equal((currentText.match(/^Updated:/gm) || []).length, 1, `${feature}: keeps a single Updated row`);
      assert.equal(currentBytes.subarray(0, 3).toString('hex') === 'efbbbf', hasBom, `${feature}: keeps BOM state`);
      assert.notDeepEqual(previousBytes, currentBytes);
      previousBytes = currentBytes;
    }
  }
});

test('issue_patch keeps the Updated line outside a Blocked by list', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'blocked', 'spec.md', '# Blocked spec\n\n**Blocked by:**\n- `dep-a/spec.md`\n- `dep-b/spec.md`\n\nDescription.\n');
  await put(root, 'dep-a', 'spec.md', '# Dep A\n');
  await put(root, 'dep-b', 'spec.md', '# Dep B\n');

  const before = await call(tools, 'get', { feature: 'blocked', kind: 'spec' }, root);
  const result = await call(tools, 'patch', { feature: 'blocked', kind: 'spec', expectedDigest: before.data.digest, status: 'ready-for-agent' }, root);
  assert.equal(result.status, 'saved', JSON.stringify(result));
  const text = await readFile(path.join(root, '.scratch', 'blocked', 'spec.md'), 'utf8');
  assert.match(text, /^Updated: 2026-11-22 12:00:00$/m);
  const after = await call(tools, 'get', { feature: 'blocked', kind: 'spec' }, root);
  assert.deepEqual(after.data.blockedBy, ['dep-a/spec.md', 'dep-b/spec.md'], text);
});

test('shared field-line and list-block judgements handle bold, colons, empty or inline values, sandwiched fields, and fenced code', async (t) => {
  assert.equal(valueOfFieldLine('Status: open'), 'open');
  assert.equal(valueOfFieldLine('**Status:** ready-for-agent'), 'ready-for-agent');
  assert.equal(valueOfFieldLine('**Status**: ready-for-agent'), 'ready-for-agent');
  assert.equal(valueOfFieldLine('状态：open'), 'open');
  assert.equal(valueOfFieldLine('**状态：** ready-for-agent'), 'ready-for-agent');
  assert.equal(valueOfFieldLine('更新时间：2026-11-29 12:05:00'), '2026-11-29 12:05:00');
  assert.equal(valueOfFieldLine('Blocked by:'), '');
  assert.equal(valueOfFieldLine('**Blocked by:**   '), '');
  assert.equal(valueOfFieldLine('Status: '), '');
  assert.equal(valueOfFieldLine('**要构建什么：** 这是正文段落，不是字段行'), null);
  assert.equal(valueOfFieldLine('<!-- DSH-STATUS: open -->'), null);

  const inlineLines = ['Blocked by: 02', '- `dep-a/spec.md`'];
  assert.deepEqual(fieldListBlock(inlineLines, 0), {
    value: '02',
    inline: true,
    startIndex: 0,
    endIndex: 0,
    items: [],
    gapIndices: [],
  });

  const placeholderLines = ['Blocked by: —', '- `dep-a/spec.md`'];
  assert.deepEqual(fieldListBlock(placeholderLines, 0), {
    value: '—',
    inline: false,
    startIndex: 0,
    endIndex: 1,
    items: ['dep-a/spec.md'],
    gapIndices: [],
  });

  const sandwichedLines = [
    '**Blocked by:**',
    'Updated: 2026-11-29 12:05:00',
    '**状态：** ready-for-agent',
    '- `dep-a/spec.md`',
    '- `dep-b/spec.md`',
    'Updated: 2026-11-30 00:00:00',
    '- Body list item that must not be annexed',
  ];
  assert.deepEqual(fieldListBlock(sandwichedLines, 0), {
    value: '',
    inline: false,
    startIndex: 0,
    endIndex: 4,
    items: ['dep-a/spec.md', 'dep-b/spec.md'],
    gapIndices: [1, 2],
  });

  const fencedLines = [
    '# 01: Ticket',
    '```markdown',
    'Status: open',
    'Blocked by:',
    '- `fake/spec.md`',
    '```',
  ];
  assert.equal(fieldListBlock(fencedLines, 2), null);
  assert.equal(fieldListBlock(fencedLines, 3), null);

  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'dep-a', 'spec.md', '# Dep A\n\nStatus: open\n\nBody.\n');
  await put(root, 'dep-b', 'spec.md', '# Dep B\n\nStatus: open\n\nBody.\n');
  const specPath = await put(
    root,
    'sandwiched-patch',
    'spec.md',
    '# Sandwiched spec\n\n**Blocked by:**\n**状态：** open\n- `dep-a/spec.md`\n\nDescription.\n',
  );
  const before = await call(tools, 'get', { feature: 'sandwiched-patch', kind: 'spec' }, root);
  const patched = await call(tools, 'patch', {
    feature: 'sandwiched-patch',
    kind: 'spec',
    expectedDigest: before.data.digest,
    blockedBy: ['dep-b/spec.md'],
  }, root);
  assert.equal(patched.status, 'saved', JSON.stringify(patched));
  const afterText = await readFile(specPath, 'utf8');
  assert.match(afterText, /^\*\*状态：\*\* open$/m);
  assert.match(afterText, /- `dep-b\/spec\.md`/);
});

test('patch preserves every unspecified byte for CRLF, LF, BOM, and missing-final-newline documents', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const cases = [
    ['crlf', '# CRLF\r\n\r\nStatus: open\r\n\r\nCRLF body.\r\n', false],
    ['lf', '# LF\n\nStatus: open\n\nLF body.\n', false],
    ['bom', '\uFEFF# BOM\r\n\r\nStatus: open\r\n\r\nBOM body.\r\n', true],
    ['no-final-newline', '# No final\n\nStatus: open\n\nBody without final newline.', false],
  ];
  for (const [feature, original, hasBom] of cases) {
    await put(root, feature, 'spec.md', original);
    const filePath = path.join(root, '.scratch', feature, 'spec.md');
    const before = await readFile(filePath);
    const digestText = hasBom ? original.slice(1) : original;
    const result = await call(tools, 'patch', { feature, kind: 'spec', expectedDigest: hash(digestText), status: 'closed' }, root);
    assert.equal(result.status, 'saved', `${feature}: ${JSON.stringify(result)}`);
    const text = (await readFile(filePath)).toString('utf8');
    const expected = (hasBom ? '\uFEFF' : '') + Buffer.from(digestText.replace('Status: open', 'Status: closed'), 'utf8').toString('utf8');
    // 时间行是这次写入新增的，比较前先摘掉，其余字节必须原样保留。
    assert.equal(text.replace(/(?:\r\n|\n)Updated: [^\r\n]*/, ''), expected, `${feature}: bytes outside the selected field must not change`);
    assert.equal(text.includes(`Updated: ${'2026-11-22 12:00:00'}`), true, `${feature}: writes the injected clock time`);
    assert.equal(text.startsWith(hasBom ? '\uFEFF' : ''), true, `${feature}: keeps BOM state`);
    assert.notDeepEqual(before, await readFile(filePath));
  }
});

test('exploration tickets accept the five triage statuses and reject implementation-only statuses', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'research', 'map.md', '# Map\n\nMap description.\n');
  const filePath = await put(root, 'research', 'issues/01-question.md', '# Question\n\nType: research\nStatus: claimed\nBlocked by: —\n\nA research description.\n');
  const before = await readFile(filePath);
  const triage = await call(tools, 'patch', { feature: 'research', kind: 'ticket', number: 1, expectedDigest: hash(before.toString('utf8')), status: 'ready-for-human' }, root);
  assert.equal(triage.status, 'saved', JSON.stringify(triage));
  const saved = (await readFile(filePath)).toString('utf8');
  assert.match(saved, /Status: ready-for-human/);
  assert.match(saved, /Label: ready-for-human/);

  const closed = await call(tools, 'patch', { feature: 'research', kind: 'ticket', number: 1, expectedDigest: hash(saved), status: 'closed' }, root);
  assert.equal(closed.status, 'rejected');
  assert.match(closed.message, /允许值为 needs-triage、needs-info、ready-for-agent、ready-for-human、wontfix/);
  assert.equal((await readFile(filePath)).toString('utf8'), saved);
});
test('blockedBy rejects self, missing, and cycles, then writes a parseable sorted dependency', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'cycle', 'spec.md', '# Spec\n\nSpec description.\n');
  const a = await put(root, 'cycle', 'issues/01-a.md', validTask('A'));
  const b = await put(root, 'cycle', 'issues/02-b.md', validTask('B'));
  const aText = (await readFile(a)).toString('utf8');
  const self = await call(tools, 'patch', { feature: 'cycle', kind: 'ticket', number: 1, expectedDigest: hash(aText), blockedBy: [1] }, root);
  assert.equal(self.status, 'rejected');
  assert.equal(self.data.number, 1);
  const missing = await call(tools, 'patch', { feature: 'cycle', kind: 'ticket', number: 1, expectedDigest: hash(aText), blockedBy: [9] }, root);
  assert.equal(missing.status, 'rejected');
  assert.equal(missing.data.number, 9);

  const bText = (await readFile(b)).toString('utf8');
  const bUpdate = await call(tools, 'patch', { feature: 'cycle', kind: 'ticket', number: 2, expectedDigest: hash(bText), blockedBy: [1] }, root);
  assert.equal(bUpdate.status, 'saved');
  const cycle = await call(tools, 'patch', { feature: 'cycle', kind: 'ticket', number: 1, expectedDigest: hash(aText), blockedBy: [2] }, root);
  assert.equal(cycle.status, 'rejected');
  assert.deepEqual(cycle.data.cycle, ['01', '02', '01']);
  assert.deepEqual(await readFile(a), Buffer.from(aText));

  await put(root, 'success', 'spec.md', '# Spec\n\nSpec description.\n');
  const successA = await put(root, 'success', 'issues/01-a.md', validTask('A'));
  await put(root, 'success', 'issues/02-b.md', validTask('B'));
  const successText = (await readFile(successA)).toString('utf8');
  const success = await call(tools, 'patch', { feature: 'success', kind: 'ticket', number: 1, expectedDigest: hash(successText), blockedBy: [2] }, root);
  assert.equal(success.status, 'saved');
  const saved = (await readFile(successA)).toString('utf8');
  assert.match(saved, /Blocked by: 02/);
  const parsed = parseMattMarkdown({ markdown: saved, kind: 'ticket', relativePath: '.scratch/success/issues/01-a.md', featureName: 'success', ticketNumber: '01', parentKind: 'spec', ticketNumbers: ['01', '02'] });
  assert.deepEqual(parsed.blockedBy, ['02']);
});

test('issue_list recognizes hand-edited multiline Blocked by paths to specs and task tickets', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const references = [
    '02-plugin-task-protocol/issues/01-sync-task-events.md',
    '02-plugin-task-protocol/issues/02-instance-task-lock.md',
    '02-plugin-task-protocol/issues/06-plugin-task-lock-integration.md',
    '07-plugin-mcp-integration/spec.md',
    '03-mcp-connection-management/spec.md',
  ];

  await put(root, '02-plugin-task-protocol', 'spec.md', '# Protocol\n\nStatus: open\n\nProtocol spec.\n');
  for (const [index, reference] of references.slice(0, 3).entries()) {
    const fileName = reference.split('/').at(-1);
    await put(root, '02-plugin-task-protocol', `issues/${fileName}`, `# Task ${index + 1}\n\nType: task\nStatus: in-progress\nBlocked by: —\n\nTask description.\n`);
  }
  await put(root, '07-plugin-mcp-integration', 'spec.md', '# MCP integration\n\nStatus: open\n\nMCP spec.\n');
  await put(root, '03-mcp-connection-management', 'spec.md', '# Connection management\n\nStatus: open\n\nConnection spec.\n');
  await put(root, 'consumer', 'spec.md', '# Consumer\n\nStatus: open\n\nConsumer spec.\n');
  const manualTicket = [
    '# 01: Lease recovery',
    '',
    'Type: task',
    'Status: ready-for-agent',
    '',
    '**Blocked by:**',
    ...references.map((reference) => `- \`${reference}\``),
    '',
    '**Category:** enhancement',
    '**Label:** enhancement',
    '',
    'Recover task leases after plugin disconnects.',
    '',
  ].join('\n');
  await put(root, 'consumer', 'issues/01-lease-recovery.md', manualTicket);

  const result = await call(tools, 'list', { feature: 'consumer', kind: 'ticket' }, root);
  assert.equal(result.status, 'saved');
  assert.deepEqual(result.data.items[0].blockedBy, references);
  assert.equal(result.data.items[0].recognition, '已识别');
  const blocked = await call(tools, 'list', { feature: 'consumer', kind: 'ticket', blocked: true }, root);
  assert.equal(blocked.data.items.length, 1);

  const manualRead = await call(tools, 'get', { feature: 'consumer', kind: 'ticket', number: 1 }, root);
  assert.equal(manualRead.status, 'saved', JSON.stringify(manualRead));
  const terminal = await call(tools, 'patch', {
    feature: 'consumer', kind: 'ticket', number: 1, expectedDigest: manualRead.data.digest, status: 'done',
  }, root);
  assert.equal(terminal.status, 'saved', JSON.stringify(terminal));
  const terminalText = (await readFile(path.join(root, '.scratch', 'consumer', 'issues', '01-lease-recovery.md'))).toString('utf8');
  assert.match(terminalText, /Status: done/);

  const patched = await call(tools, 'patch', {
    feature: 'consumer',
    kind: 'ticket',
    number: 1,
    expectedDigest: hash(terminalText),
    blockedBy: references.slice(0, 2),
  }, root);
  assert.equal(patched.status, 'saved', JSON.stringify(patched));
  const updated = await readFile(path.join(root, '.scratch', 'consumer', 'issues', '01-lease-recovery.md'), 'utf8');
  assert.match(updated, /\*\*Blocked by:\*\*\r?\n- `02-plugin-task-protocol\/issues\/01-sync-task-events\.md`\r?\n- `02-plugin-task-protocol\/issues\/02-instance-task-lock\.md`/);
  assert.doesNotMatch(updated, /06-plugin-task-lock-integration/);
});

test('create and patch add multiple path dependencies to specs and implementation tickets', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'closed-spec', 'spec.md', '# Closed spec\n\nStatus: closed\n\nComplete spec.\n');
  await put(root, 'open-spec', 'spec.md', '# Open spec\n\nStatus: open\n\nOpen spec.\n');
  await put(root, 'active-task', 'spec.md', '# Active task parent\n\nStatus: open\n\nTask parent.\n');
  await put(root, 'active-task', 'issues/01-active.md', '# Active\n\nType: task\nStatus: in-progress\nBlocked by: —\n\nActive task.\n');
  await put(root, 'done-task', 'spec.md', '# Done task parent\n\nStatus: open\n\nTask parent.\n');
  await put(root, 'done-task', 'issues/01-done.md', '# Done\n\nType: task\nStatus: done\nBlocked by: —\n\nDone task.\n');

  const spec = await call(tools, 'create', {
    feature: 'spec-target',
    kind: 'spec',
    title: 'Spec target',
    body: 'Spec target description.',
    blockedBy: ['active-task/issues/01-active.md', 'closed-spec/spec.md'],
  }, root);
  assert.equal(spec.status, 'saved', JSON.stringify(spec));
  const specText = await readFile(path.join(root, '.scratch', 'spec-target', 'spec.md'), 'utf8');
  assert.match(specText, /Blocked by:\r?\n- `active-task\/issues\/01-active\.md`\r?\n- `closed-spec\/spec\.md`/);
  const specRead = await call(tools, 'get', { feature: 'spec-target', kind: 'spec' }, root);
  assert.deepEqual(specRead.data.blockedBy, ['active-task/issues/01-active.md', 'closed-spec/spec.md']);
  const specBlocked = await call(tools, 'list', { feature: 'spec-target', kind: 'spec', blocked: true }, root);
  assert.equal(specBlocked.status, 'saved', JSON.stringify(specBlocked));
  assert.equal(specBlocked.data.items.length, 1);

  const specPatch = await call(tools, 'patch', {
    feature: 'spec-target',
    kind: 'spec',
    expectedDigest: specRead.data.digest,
    blockedBy: ['closed-spec/spec.md', 'done-task/issues/01-done.md'],
  }, root);
  assert.equal(specPatch.status, 'saved', JSON.stringify(specPatch));
  const updatedSpec = await call(tools, 'get', { feature: 'spec-target', kind: 'spec' }, root);
  assert.deepEqual(updatedSpec.data.blockedBy, ['closed-spec/spec.md', 'done-task/issues/01-done.md']);
  const unblockedSpec = await call(tools, 'list', { feature: 'spec-target', kind: 'spec', blocked: false }, root);
  assert.equal(unblockedSpec.status, 'saved', JSON.stringify(unblockedSpec));
  assert.equal(unblockedSpec.data.items.length, 1);

  await call(tools, 'create', { feature: 'ticket-target', kind: 'spec', title: 'Ticket parent', body: 'Parent description.' }, root);
  const task = await call(tools, 'create', {
    feature: 'ticket-target',
    kind: 'ticket',
    ticketType: 'task',
    title: 'Task target',
    blockedBy: ['open-spec/spec.md', 'done-task/issues/01-done.md'],
  }, root);
  assert.equal(task.status, 'saved', JSON.stringify(task));
  const taskRead = await call(tools, 'get', { feature: 'ticket-target', kind: 'ticket', number: task.data.number }, root);
  assert.deepEqual(taskRead.data.blockedBy, ['done-task/issues/01-done.md', 'open-spec/spec.md']);
  const taskBlocked = await call(tools, 'list', { feature: 'ticket-target', kind: 'ticket', blocked: true }, root);
  assert.equal(taskBlocked.data.items.length, 1);

  const taskPatch = await call(tools, 'patch', {
    feature: 'ticket-target',
    kind: 'ticket',
    number: task.data.number,
    expectedDigest: taskRead.data.digest,
    blockedBy: ['active-task/issues/01-active.md', 'closed-spec/spec.md'],
  }, root);
  assert.equal(taskPatch.status, 'saved', JSON.stringify(taskPatch));
  const updatedTask = await call(tools, 'get', { feature: 'ticket-target', kind: 'ticket', number: task.data.number }, root);
  assert.deepEqual(updatedTask.data.blockedBy, ['active-task/issues/01-active.md', 'closed-spec/spec.md']);
  const stillBlockedTask = await call(tools, 'list', { feature: 'ticket-target', kind: 'ticket', blocked: true }, root);
  assert.equal(stillBlockedTask.data.items.length, 1);
});

test('decision tickets take path dependencies while the map container refuses them', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'decision-dep', 'spec.md', '# Source spec\n\nStatus: open\n\nSource spec.\n');
  await put(root, 'decision-dep', 'issues/01-source-question.md', '# 01: Source question\n\nType: research\nStatus: resolved\nBlocked by: —\n\nAnswered.\n');
  // 先落盘 map.md：目录归属按两阶段规则从目录读出，不再靠「票据 Type 写出后父目录才存在」的时序。
  await mkdir(path.join(root, '.scratch', 'explore'), { recursive: true });
  await put(root, 'explore', 'map.md', '# Exploration map\n\nStatus: needs-triage\n\nMap body.\n');

  const research = await call(tools, 'create', {
    feature: 'explore',
    kind: 'ticket',
    ticketType: 'research',
    title: 'Follow-up question',
    body: 'Follow-up.',
    blockedBy: ['decision-dep/issues/01-source-question.md'],
  }, root);
  assert.equal(research.status, 'saved', JSON.stringify(research));
  const researchRead = await call(tools, 'get', { feature: 'explore', kind: 'ticket', number: research.data.number }, root);
  assert.equal(researchRead.data.ticketType, 'research');
  assert.deepEqual(researchRead.data.blockedBy, ['decision-dep/issues/01-source-question.md']);

  const grilling = await call(tools, 'create', {
    feature: 'explore',
    kind: 'ticket',
    ticketType: 'grilling',
    title: 'Grilled follow-up',
    body: 'Grilling.',
  }, root);
  const grillingRead = await call(tools, 'get', { feature: 'explore', kind: 'ticket', number: grilling.data.number }, root);
  const grillingPatch = await call(tools, 'patch', {
    feature: 'explore',
    kind: 'ticket',
    number: grilling.data.number,
    expectedDigest: grillingRead.data.digest,
    blockedBy: ['.scratch/decision-dep/issues/01-source-question.md'],
  }, root);
  assert.equal(grillingPatch.status, 'saved', JSON.stringify(grillingPatch));

  const mapPath = path.join(root, '.scratch', 'explore', 'map.md');
  const mapBefore = (await readFile(mapPath)).toString('utf8');
  const mapPatch = await call(tools, 'patch', {
    feature: 'explore',
    kind: 'map',
    expectedDigest: hash(mapBefore),
    blockedBy: ['decision-dep/spec.md'],
  }, root);
  assert.equal(mapPatch.status, 'rejected');
  assert.match(mapPatch.message, /探索地图本身不支持 blockedBy/);
  assert.equal((await readFile(mapPath)).toString('utf8'), mapBefore);

  const mapCreate = await call(tools, 'create', {
    feature: 'second-explore',
    kind: 'map',
    title: 'Second map',
    body: 'Map body.',
    blockedBy: ['decision-dep/spec.md'],
  }, root);
  assert.equal(mapCreate.status, 'rejected');
  assert.match(mapCreate.message, /探索地图本身不支持 blockedBy/);
});

test('path dependencies reject missing targets and cycles without changing the spec', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const specPath = await put(root, 'cycle-spec', 'spec.md', '# Cycle spec\n\nStatus: open\n\nCycle spec.\n');
  await put(root, 'cycle-source', 'spec.md', '# Cycle source\n\nStatus: open\n\nCycle source.\n');
  await put(root, 'cycle-source', 'issues/01-blocker.md', [
    '# 01: Blocker',
    '',
    'Type: task',
    'Status: in-progress',
    '**Blocked by:**',
    '- `cycle-spec/spec.md`',
    '',
    'A blocker that already depends on the target spec.',
    '',
  ].join('\n'));
  const before = await readFile(specPath);
  const digest = hash(before.toString('utf8'));

  const missing = await call(tools, 'patch', {
    feature: 'cycle-spec',
    kind: 'spec',
    expectedDigest: digest,
    blockedBy: ['missing-feature/spec.md'],
  }, root);
  assert.equal(missing.status, 'rejected');
  assert.match(missing.message, /路径 .* 不存在/);

  const cycle = await call(tools, 'patch', {
    feature: 'cycle-spec',
    kind: 'spec',
    expectedDigest: digest,
    blockedBy: ['cycle-source/issues/01-blocker.md'],
  }, root);
  assert.equal(cycle.status, 'rejected');
  assert.deepEqual(cycle.data.cycle, [
    '.scratch/cycle-spec/spec.md',
    '.scratch/cycle-source/issues/01-blocker.md',
    '.scratch/cycle-spec/spec.md',
  ]);
  assert.deepEqual(await readFile(specPath), before);
});

test('body replacement requires matching digests and preserves other fields', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const filePath = await put(root, 'body', 'spec.md', '# Body spec\r\n\r\nStatus: open\r\n\r\nOld body.\r\n');
  const before = (await readFile(filePath)).toString('utf8');
  const missing = await call(tools, 'patch', { feature: 'body', kind: 'spec', body: 'New body.' }, root);
  assert.equal(missing.status, 'rejected');
  const mismatch = await call(tools, 'patch', { feature: 'body', kind: 'spec', expectedDigest: hash(before), bodyDigest: 'different', body: 'New body.' }, root);
  assert.equal(mismatch.status, 'rejected');
  assert.deepEqual(await readFile(filePath), Buffer.from(before));
  const saved = await call(tools, 'patch', { feature: 'body', kind: 'spec', expectedDigest: hash(before), bodyDigest: hash(before), body: 'New body.' }, root);
  assert.equal(saved.status, 'saved');
  const after = (await readFile(filePath)).toString('utf8');
  // 正文替换会新增一行 Updated 时间；除它以外，其余部分必须与替换前一致。
  assert.equal(after.replace(/\r?\nUpdated: [^\r\n]*/, ''), `${before.slice(0, before.indexOf('Old body.'))}New body.`);
  const independentlyRead = await call(tools, 'get', { feature: 'body', kind: 'spec' }, root);
  assert.equal(independentlyRead.data.body, 'New body.');
  assert.equal(saved.data.digest, hash(after));
});

test('formatted conflicts are rejected with findings; unrelated partial objects allow field-local updates', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const conflictPath = await put(root, 'conflict', 'spec.md', '<!-- DSH-TITLE: Different -->\n# Original\n\nStatus: open\n\nDescription.\n');
  const conflictBefore = (await readFile(conflictPath)).toString('utf8');
  const conflict = await call(tools, 'patch', { feature: 'conflict', kind: 'spec', expectedDigest: hash(conflictBefore), status: 'closed' }, root);
  assert.equal(conflict.status, 'rejected');
  assert.ok(conflict.data.findings.length > 0);
  assert.deepEqual(await readFile(conflictPath), Buffer.from(conflictBefore));

  const partialPath = await put(root, 'partial', 'spec.md', '# Partial\n\nStatus: open\n');
  const partialBefore = (await readFile(partialPath)).toString('utf8');
  const partial = await call(tools, 'patch', { feature: 'partial', kind: 'spec', expectedDigest: hash(partialBefore), status: 'closed' }, root);
  assert.equal(partial.status, 'saved', JSON.stringify(partial));
  assert.equal((await readFile(partialPath)).toString('utf8').replace(/\r?\nUpdated: [^\r\n]*/, ''), partialBefore.replace('Status: open', 'Status: closed'));
});
test('create is idempotent by ticket type and normalized title; list returns summaries only', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'repeat', 'spec.md', '# Spec\n\nSpec body.\n');
  const first = await call(tools, 'create', { feature: 'repeat', kind: 'ticket', ticketType: 'task', title: 'Same Title', body: 'First description.' }, root);
  const filesBefore = await fileNames(path.join(root, '.scratch', 'repeat', 'issues'));
  const firstDoc = await call(tools, 'get', { feature: 'repeat', kind: 'ticket', number: first.data.number }, root);
  const second = await call(tools, 'create', { feature: 'repeat', kind: 'ticket', ticketType: 'task', title: ' same   title ', reuse: { relativePath: firstDoc.data.relativePath, expectedDigest: firstDoc.data.digest } }, root);
  assert.equal(first.status, 'saved');
  assert.equal(second.status, 'saved');
  assert.equal(second.data.reused, true);
  assert.equal(second.data.number, first.data.number);
  assert.equal(second.data.relativePath, first.data.relativePath);
  assert.deepEqual(await fileNames(path.join(root, '.scratch', 'repeat', 'issues')), filesBefore);
  const listed = await call(tools, 'list', { feature: 'repeat', kind: 'ticket' }, root);
  assert.equal(listed.status, 'saved');
  assert.equal(listed.data.items.length, 1);
  assert.equal(listed.data.items[0].title, 'Same Title');
  assert.equal(Object.hasOwn(listed.data.items[0], 'markdown'), false);
});

test('compact issue_list pages stable scan results and reports scan completeness', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'page', 'spec.md', '\uFEFF# Page spec\n\nStatus: open\n');
  await put(root, 'page', 'map.md', '# Page map\n\nStatus: closed\n');
  await put(root, 'page', 'issues/01-one.md', '# 01: One\n\nType: task\nStatus: open\n');
  await put(root, 'page', 'issues/02-two.md', '# 02: Two\n\nType: task\nStatus: done\n');
  const first = await call(tools, 'list', { compact: true, pageSize: 2 }, root);
  assert.equal(first.status, 'saved');
  assert.equal(first.data.items.length, 2);
  assert.equal(first.data.scanComplete, true);
  assert.ok(first.data.nextCursor);
  const second = await call(tools, 'list', { compact: true, pageSize: 2, cursor: first.data.nextCursor }, root);
  assert.equal(second.data.items.length, 2);
  assert.equal(second.data.nextCursor, null);
  const legacy = await call(tools, 'list', {}, root);
  assert.deepEqual([...first.data.items, ...second.data.items].map((item) => item.relativePath),
    legacy.data.items.map((item) => item.relativePath));
  assert.deepEqual(first.data.totals, { spec: 1, map: 1, ticket: 2, total: 4 });
  const done = await call(tools, 'list', { compact: true, status: 'done', kind: 'ticket' }, root);
  assert.deepEqual(done.data.items.map((item) => item.number), [2]);
  assert.deepEqual(Object.keys(first.data.items[0]).sort(), ['assignee', 'blocked', 'blockedBy', 'digest', 'feature', 'kind', 'recognition', 'relativePath', 'status', 'ticketType', 'title']);
});

test('issue_get_many reads ordered mixed documents, resumes Unicode chunks, and enforces receipt budget', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const docs = [
    ['spec', 'mix', undefined, '# 规格\n\n说明🌱'.repeat(500)],
    ['map', 'mix', undefined, '# 地图\n\n关联图🗺️'.repeat(500)],
    ['ticket', 'solo', 1, '# 01: 独立票\n\nType: task\nStatus: open\n' + '中文😀'.repeat(900)],
    ['ticket', 'mix', 2, '# 02: 关联票\n\nType: task\nStatus: open\n' + '关联🧩'.repeat(900)],
  ];
  for (const [kind, feature, number, markdown] of docs) {
    await put(root, feature, kind === 'spec' ? 'spec.md' : kind === 'map' ? 'map.md' : `issues/${String(number).padStart(2, '0')}-x.md`, markdown);
  }
  const items = docs.map(([kind, feature, number]) => ({ feature, kind, ...(number ? { number } : {}) }));
  const whole = await call(tools, 'get_many', { items }, root);
  assert.equal(whole.status, 'saved');
  assert.equal(whole.data.items.length, 4);
  assert.deepEqual(whole.data.items.map(({ index }) => index), [0, 1, 2, 3]);
  assert.ok(whole.data.items.every(({ digest, markdown, nextCursor }) => digest === hash(markdown) && nextCursor === null));
  assert.equal(whole.data.nextIndex, null);
  for (const item of whole.data.items) {
    const single = await call(tools, 'get', items[item.index], root);
    assert.equal(item.relativePath, single.data.relativePath);
    assert.equal(item.markdown, single.data.markdown);
    assert.equal(item.digest, single.data.digest);
    assert.ok(!Object.hasOwn(item, 'body'));
  }

  const first = await call(tools, 'get_many', { items: [items[0]], maxChars: 1024 }, root);
  assert.equal(first.status, 'saved');
  assert.ok(first.data.items[0].nextCursor);
  let combined = first.data.items[0].markdown;
  let cursor = first.data.items[0].nextCursor;
  while (cursor) {
    const page = await call(tools, 'get_many', { items: [{ ...items[0], cursor }], maxChars: 1024 }, root);
    assert.equal(page.status, 'saved');
    assert.ok(JSON.stringify(page).length <= 1024);
    assert.ok(page.data.items[0].markdown.length > 0);
    assert.doesNotMatch(page.data.items[0].markdown, /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
    combined += page.data.items[0].markdown;
    assert.ok(combined.length <= docs[0][3].length);
    cursor = page.data.items[0].nextCursor;
  }
  assert.equal(combined, whole.data.items[0].markdown);
  const maxChars = JSON.stringify(whole).length;
  const exact = await call(tools, 'get_many', { items, maxChars }, root);
  assert.deepEqual(exact, whole);
  const short = await call(tools, 'get_many', { items, maxChars: maxChars - 1 }, root);
  assert.equal(short.data.nextIndex, 3);
  assert.ok(JSON.stringify(short).length < maxChars);
  for (const invalid of [1023, 256001, 1024.5]) {
    assert.equal((await call(tools, 'get_many', { items, maxChars: invalid }, root)).status, 'rejected');
  }
  await put(root, 'small', 'map.md', '# 小地图');
  const many = await call(tools, 'get_many', { items: Array(26).fill({ feature: 'small', kind: 'map' }) }, root);
  assert.equal(many.data.items.length, 25);
  assert.equal(many.data.nextIndex, 25);
});

test('issue_get_many isolates failed items, binds cursors to versions, and safely retries paths', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const markdown = '# 长文\n\n正文🌲'.repeat(1200);
  await put(root, 'safe', 'spec.md', markdown);
  const input = [{ feature: 'safe', kind: 'spec' }, { feature: '../escape', kind: 'spec' }, { feature: 'safe', kind: 'map' }];
  const result = await call(tools, 'get_many', { items: input }, root);
  assert.equal(result.data.items.length, 3);
  assert.ok(result.data.items[1].reason);
  assert.ok(result.data.items[2].reason);
  assert.equal(result.data.nextIndex, null);
  assert.equal(result.data.items[0].markdown, markdown);
  assert.ok(!Object.hasOwn(result.data.items[1], 'markdown'));
  await put(root, 'safe', 'map.md', markdown);
  const retry = await call(tools, 'get_many', { items: [input[2]] }, root);
  assert.equal(retry.data.items[0].markdown, markdown);
  const partial = await call(tools, 'get_many', { items: input, maxChars: 1024 }, root);
  assert.equal(partial.data.nextIndex, 1);
  const cursor = partial.data.items[0].nextCursor;
  assert.ok(cursor);
  const wrong = await call(tools, 'get_many', { items: [{ ...input[2], cursor }] }, root);
  assert.ok(wrong.data.items[0].reason);
  await put(root, 'safe', 'spec.md', markdown + 'changed');
  const stale = await call(tools, 'get_many', { items: [{ ...input[0], cursor }], maxChars: 1024 }, root);
  assert.match(stale.data.items[0].reason, /版本已变化/);
});

test('compact issue_list rejects stale and malformed cursors and distinguishes an empty result', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'cursor', 'spec.md', '# Cursor spec\n\nStatus: open\n');
  await put(root, 'cursor', 'issues/01-task.md', validTask('Task'));
  const empty = await call(tools, 'list', { compact: true, feature: 'missing' }, root);
  assert.deepEqual(empty.data.items, []);
  assert.equal(empty.data.nextCursor, null);
  assert.equal(empty.data.scanComplete, true);
  const first = await call(tools, 'list', { compact: true, pageSize: 1 }, root);
  assert.ok(first.data.nextCursor);
  assert.equal((await call(tools, 'list', { compact: true, cursor: 'not-a-cursor' }, root)).status, 'rejected');
  await put(root, 'cursor', 'map.md', '# Changed map\n\nStatus: open\n');
  const stale = await call(tools, 'list', { compact: true, pageSize: 1, cursor: first.data.nextCursor }, root);
  assert.equal(stale.status, 'rejected');
  assert.match(stale.message, /重新列出/);
});

test('compact issue_list includes independent tickets and binds BOM digests to issue_get', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const text = '\uFEFF# 01: Independent\n\nType: task\nStatus: open\n';
  await put(root, 'solo', 'issues/01-independent.md', text);
  const listed = await call(tools, 'list', { compact: true }, root);
  assert.equal(listed.data.items.length, 1);
  assert.equal(listed.data.items[0].feature, 'solo');
  assert.equal(listed.data.items[0].number, 1);
  const read = await call(tools, 'get', { feature: 'solo', kind: 'ticket', number: 1 }, root);
  assert.equal(listed.data.items[0].digest, read.data.digest);
});

test('compact issue_list reports duplicate and unlocatable ticket identities as incomplete scans', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'dupes', 'issues/01-first.md', '# 01: First\n\nType: task\n');
  await put(root, 'dupes', 'issues/01-second.md', '# 1: Second\n\nType: task\n');
  await put(root, 'dupes', 'issues/un-numbered.md', '# Unnumbered\n\nType: task\n');
  await put(root, 'dupes', 'spec.md', '# Spec');
  await put(root, 'dupes', 'map.md', '# Map');
  await put(root, 'dupes', 'issues/03-big.md', 'x'.repeat(1024 * 1024 + 1));
  const first = await call(tools, 'list', { compact: true, pageSize: 1 }, root);
  assert.ok(first.data.nextCursor);
  assert.equal(first.data.scanComplete, false);
  const last = await call(tools, 'list', { compact: true, pageSize: 1, cursor: first.data.nextCursor }, root);
  assert.equal(last.data.nextCursor, null);
  assert.equal(last.data.scanComplete, false);
  assert.deepEqual(last.data.errors, first.data.errors);
  assert.equal(last.data.errors.filter(({ reason }) => /重复/.test(reason)).length, 2);
  assert.ok(last.data.errors.some(({ relativePath, reason }) => relativePath.endsWith('03-big.md') && reason.includes('1 MiB')));
  assert.ok(last.data.errors.some(({ relativePath }) => relativePath.endsWith('un-numbered.md')));
  assert.equal(last.data.totals.ticket, 0);
});

test('patching a Chinese-keyed status rewrites that same row instead of inserting a second Status', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'zh-status', 'spec.md', '# Chinese status spec\n\nStatus: open\n\nSpec body.\n');
  const original = '# 01: Chinese status ticket\n\nType: task\n\n**状态：** ready-for-agent\n\nBody.\n';
  const filePath = await put(root, 'zh-status', 'issues/01-chinese-status.md', original);
  const read = await call(tools, 'get', { feature: 'zh-status', kind: 'ticket', number: 1 }, root);
  assert.equal(read.data.status, 'ready-for-agent');
  assert.equal(read.data.statusSource, 'Status 字段');

  const result = await call(tools, 'patch', {
    feature: 'zh-status', kind: 'ticket', number: 1, expectedDigest: hash(original), status: 'review',
  }, root);
  assert.equal(result.status, 'saved', JSON.stringify(result));
  const updated = await readFile(filePath, 'utf8');
  assert.match(updated, /^\*\*状态：\*\* review$/m);
  assert.equal((updated.match(/Status/i) || []).length, 1, updated);
});

test('patch can write the ticket Type and the ownership follows the new Type', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'retype', 'spec.md', '# Re-type spec\n\nStatus: open\n\nSpec body.\n');
  await put(root, 'retype', 'map.md', '# Re-type map\n\nStatus: open\n\nMap body.\n');
  const original = '# 01: Re-type me\n\nStatus: ready-for-agent\n\nBody.\n';
  const filePath = await put(root, 'retype', 'issues/01-retype.md', original);

  const before = await call(tools, 'get', { feature: 'retype', kind: 'ticket', number: 1 }, root);
  assert.equal(before.data.ticketType, null);
  assert.equal(before.data.ownershipConfirmed, false);

  const saved = await call(tools, 'patch', {
    feature: 'retype', kind: 'ticket', number: 1, expectedDigest: hash(original), type: 'research',
  }, root);
  assert.equal(saved.status, 'saved', JSON.stringify(saved));
  const updated = await readFile(filePath, 'utf8');
  assert.match(updated, /^Type: research$/m);
  assert.equal((updated.match(/^Type[:：]/gm) || []).length, 1, updated);

  const after = await call(tools, 'get', { feature: 'retype', kind: 'ticket', number: 1 }, root);
  assert.equal(after.data.ticketType, 'research');
  assert.equal(after.data.ticketTypeSource, 'visible');
  assert.equal(after.data.ownershipConfirmed, true);
  assert.deepEqual(after.data.findings, []);
});

test('patch rewrites an existing Type row, keeping its bold and full-width colon style', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'retype-style', 'spec.md', '# Style spec\n\nStatus: open\n\nSpec body.\n');
  const original = '# 01: Style\n\n**类型：** task\n\nBody.\n';
  const filePath = await put(root, 'retype-style', 'issues/01-style.md', original);
  const saved = await call(tools, 'patch', {
    feature: 'retype-style', kind: 'ticket', number: 1, expectedDigest: hash(original), type: 'grilling',
  }, root);
  assert.equal(saved.status, 'saved', JSON.stringify(saved));
  const updated = await readFile(filePath, 'utf8');
  assert.match(updated, /^\*\*类型：\*\* grilling$/m);
  assert.equal((updated.match(/Type|类型/gi) || []).length, 1, updated);
});

test('patch rejects an invalid or non-ticket Type without touching the file', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'retype-bad', 'spec.md', '# Bad spec\n\nStatus: open\n\nSpec body.\n');
  const original = '# 01: Bad\n\nType: task\n\nBody.\n';
  const filePath = await put(root, 'retype-bad', 'issues/01-bad.md', original);
  for (const type of ['incident', 'Task', '', 3]) {
    const rejected = await call(tools, 'patch', { feature: 'retype-bad', kind: 'ticket', number: 1, expectedDigest: hash(original), type }, root);
    assert.equal(rejected.status, 'rejected', JSON.stringify(type));
    assert.match(rejected.message, /type/);
    assert.equal((await readFile(filePath)).toString('utf8'), original);
  }
  const specBefore = '# Bad spec\n\nStatus: open\n\nSpec body.\n';
  const specPath = path.join(root, '.scratch', 'retype-bad', 'spec.md');
  assert.equal((await readFile(specPath)).toString('utf8'), specBefore);
  const specRejected = await call(tools, 'patch', { feature: 'retype-bad', kind: 'spec', expectedDigest: hash(specBefore), type: 'task' }, root);
  assert.equal(specRejected.status, 'rejected');
  assert.match(specRejected.message, /type/);
  assert.equal((await readFile(specPath)).toString('utf8'), specBefore);
});

test('patching type and blockedBy together checks dependencies against the new Type', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'owner-type', 'spec.md', '# Owner spec\n\nStatus: open\n\nSpec body.\n');
  await put(root, 'owner-type', 'map.md', '# Owner map\n\nStatus: open\n\nMap body.\n');
  await put(root, 'owner-type', 'issues/01-source.md', '# 01: Source\n\nType: research\nStatus: claimed\n\nAnswered.\n');
  const original = '# 02: Mover\n\nType: task\nStatus: ready-for-agent\n\nBody.\n';
  const filePath = await put(root, 'owner-type', 'issues/02-mover.md', original);

  // 路径依赖对 task 与决策票都合法；关键是不能因为「旧 Type 是 task」而在这两处得出不同结论。
  const saved = await call(tools, 'patch', {
    feature: 'owner-type',
    kind: 'ticket',
    number: 2,
    expectedDigest: hash(original),
    type: 'grilling',
    blockedBy: ['owner-type/issues/01-source.md'],
  }, root);
  assert.equal(saved.status, 'saved', JSON.stringify(saved));
  const updated = await readFile(filePath, 'utf8');
  assert.match(updated, /^Type: grilling$/m);
  assert.deepEqual(saved.data.fields.blockedBy, ['owner-type/issues/01-source.md']);

  // 同一件事反向再做一遍：只靠旧 Type 判 owner 的实现会在这里给出另一种结论。
  const taskFirst = '# 03: Task\n\nType: grilling\nStatus: claimed\n\nBody.\n';
  await put(root, 'owner-type', 'issues/03-task.md', taskFirst);
  const rejected = await call(tools, 'patch', {
    feature: 'owner-type',
    kind: 'ticket',
    number: 3,
    expectedDigest: hash(taskFirst),
    type: 'task',
    blockedBy: ['owner-type/issues/01-source.md'],
  }, root);
  assert.equal(rejected.status, 'saved', JSON.stringify(rejected));
  assert.deepEqual(rejected.data.fields.blockedBy, ['owner-type/issues/01-source.md']);
});

test('patch refuses to write a Type over conflicting Type rows', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'retype-conflict', 'spec.md', '# Conflict spec\n\nStatus: open\n\nSpec body.\n');
  const original = '# 01: Conflict\n\nType: task\nType: research\n\nBody.\n';
  const filePath = await put(root, 'retype-conflict', 'issues/01-conflict.md', original);
  const result = await call(tools, 'patch', {
    feature: 'retype-conflict', kind: 'ticket', number: 1, expectedDigest: hash(original), type: 'task',
  }, root);
  assert.equal(result.status, 'rejected');
  assert.equal((await readFile(filePath)).toString('utf8'), original);
});

test('comments append under Comments without changing existing discussion and use the exact heading format', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const original = '# Comment target\n\nStatus: open\n\nDescription.\n\n## Comments\n\n### Previous — 2026-01-01T00:00:00.000Z\n\nExisting comment.\n';
  const filePath = await put(root, 'comments', 'spec.md', original);
  const result = await call(tools, 'patch', {
    feature: 'comments', kind: 'spec', expectedDigest: hash(original),
    comment: { author: 'Ada', text: 'New comment.' },
  }, root);
  assert.equal(result.status, 'saved');
  const updated = (await readFile(filePath)).toString('utf8');
  // 写入会新增一行 Updated 时间，摘掉它之后原有讨论必须逐字不变。
  assert.ok(updated.replace(/\nUpdated: [^\n]*/, '').startsWith(original));
  assert.match(updated, /### Ada — 2026-11-22T04:00:00\.000Z\r?\n\r?\nNew comment\./);
  assert.match(updated, /## Comments[\s\S]*### Previous[\s\S]*### Ada/);
});

test('status/triage disagreement is partial and does not block unrelated title edits', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'triage-title', 'spec.md', '# Parent\n\nParent description.\n');
  const filePath = await put(root, 'triage-title', 'issues/01-ticket.md',
    '# 01: Original\n\nType: task\nStatus: done\nLabel: ready-for-agent, enhancement\nBlocked by: —\n\nTicket body.\n');
  const before = (await readFile(filePath)).toString('utf8');
  const read = await call(tools, 'get', { feature: 'triage-title', kind: 'ticket', number: 1 }, root);
  assert.equal(read.data.recognition, '部分识别');
  assert.ok(read.data.findings.includes('Status 与 triage 标签冲突。'));
  const result = await call(tools, 'patch', {
    feature: 'triage-title', kind: 'ticket', number: 1, expectedDigest: hash(before), title: 'Updated title',
  }, root);
  assert.equal(result.status, 'saved', JSON.stringify(result));
  assert.match((await readFile(filePath, 'utf8')), /^# 01: Updated title/m);
});

test('status patch replaces a mismatched triage label and synchronizes both label forms', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'triage-update', 'spec.md', '# Parent\n\nParent description.\n');
  const filePath = await put(root, 'triage-update', 'issues/01-ticket.md',
    '<!-- DSH-LABELS: ready-for-agent, enhancement -->\n# 01: Ticket\n\nType: task\nStatus: done\nLabel: ready-for-agent, enhancement\nBlocked by: —\n\nTicket body.\n');
  const before = (await readFile(filePath)).toString('utf8');
  const result = await call(tools, 'patch', {
    feature: 'triage-update', kind: 'ticket', number: 1, expectedDigest: hash(before), status: 'in-progress',
  }, root);
  assert.equal(result.status, 'saved', JSON.stringify(result));
  assert.deepEqual(result.data.labelChanges, { added: [], removed: ['ready-for-agent'] });
  const after = await readFile(filePath, 'utf8');
  assert.match(after, /^Label: enhancement$/m);
  assert.match(after, /<!-- DSH-LABELS: enhancement -->/);
  const read = await call(tools, 'get', { feature: 'triage-update', kind: 'ticket', number: 1 }, root);
  assert.equal(read.data.recognition, '已识别');
});

test('terminal status removes the triage label while preserving other labels', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'triage-terminal', 'spec.md', '# Parent\n\nParent description.\n');
  const filePath = await put(root, 'triage-terminal', 'issues/01-ticket.md',
    '# 01: Ticket\n\nType: task\nStatus: ready-for-agent\nLabel: ready-for-agent, enhancement\nBlocked by: —\n\nTicket body.\n');
  const before = (await readFile(filePath)).toString('utf8');
  const result = await call(tools, 'patch', {
    feature: 'triage-terminal', kind: 'ticket', number: 1, expectedDigest: hash(before), status: 'done',
  }, root);
  assert.equal(result.status, 'saved', JSON.stringify(result));
  assert.deepEqual(result.data.labelChanges, { added: [], removed: ['ready-for-agent'] });
  const after = await readFile(filePath, 'utf8');
  assert.match(after, /^Label: enhancement$/m);
  assert.doesNotMatch(after, /ready-for-agent/);
  const read = await call(tools, 'get', { feature: 'triage-terminal', kind: 'ticket', number: 1 }, root);
  assert.equal(read.data.recognition, '已识别');
});

test('terminal status preserves an emptied Label row when removing its only triage label', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'triage-empty', 'spec.md', '# Parent\n\nParent description.\n');
  const filePath = await put(root, 'triage-empty', 'issues/01-ticket.md',
    '# 01: Ticket\n\nType: task\nStatus: ready-for-agent\nLabel: ready-for-agent\nBlocked by: —\n\nTicket body.\n');
  const before = (await readFile(filePath)).toString('utf8');
  const result = await call(tools, 'patch', {
    feature: 'triage-empty', kind: 'ticket', number: 1, expectedDigest: hash(before), status: 'done',
  }, root);
  assert.equal(result.status, 'saved', JSON.stringify(result));
  const after = await readFile(filePath, 'utf8');
  assert.match(after, /^Label: $/m);
  const read = await call(tools, 'get', { feature: 'triage-empty', kind: 'ticket', number: 1 }, root);
  assert.equal(read.data.recognition, '已识别');
  assert.deepEqual(read.data.labels, []);
});

test('labels patch inserts a missing visible row after the last header field and normalizes triage', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'labels-insert', 'spec.md', '# Parent\n\nParent description.\n');
  const filePath = await put(root, 'labels-insert', 'issues/01-ticket.md',
    '# 01: Ticket\n\nType: task\nStatus: done\nBlocked by: —\n\nTicket body.\n');
  let before = (await readFile(filePath)).toString('utf8');
  const result = await call(tools, 'patch', {
    feature: 'labels-insert', kind: 'ticket', number: 1, expectedDigest: hash(before), labels: ['bug'],
  }, root);
  assert.equal(result.status, 'saved', JSON.stringify(result));
  let after = await readFile(filePath, 'utf8');
  assert.ok(after.indexOf('Label: bug') > after.indexOf('Blocked by: —'));
  assert.ok(after.indexOf('Label: bug') < after.indexOf('Ticket body.'));

  before = after;
  const normalized = await call(tools, 'patch', {
    feature: 'labels-insert', kind: 'ticket', number: 1, expectedDigest: hash(before), labels: ['bug', 'enhancement'],
  }, root);
  assert.equal(normalized.status, 'saved', JSON.stringify(normalized));
  after = await readFile(filePath, 'utf8');
  assert.match(after, /^Label: bug, enhancement$/m);
  assert.doesNotMatch(after, /ready-for-agent/);
});

test('explicit labels with multiple triage labels are rejected without changing the file', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const filePath = await put(root, 'labels-multiple-triage', 'issues/01-ticket.md',
    '# 01: Ticket\n\nType: task\nStatus: done\nLabel: bug\nBlocked by: —\n\nTicket body.\n');
  const before = await readFile(filePath);
  const result = await call(tools, 'patch', {
    feature: 'labels-multiple-triage', kind: 'ticket', number: 1, expectedDigest: hash(before.toString('utf8')),
    labels: ['ready-for-agent', 'wontfix'],
  }, root);
  assert.equal(result.status, 'rejected', JSON.stringify(result));
  assert.match(result.message, /一次只能有一枚 triage 状态标签/);
  assert.match(result.message, /ready-for-agent/);
  assert.match(result.message, /wontfix/);
  assert.deepEqual({ field: result.data.field, triageLabels: result.data.triageLabels }, { field: 'labels', triageLabels: ['ready-for-agent', 'wontfix'] });
  assert.deepEqual(await readFile(filePath), before);
});

test('explicit mismatched triage label is rejected without changing the file', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const filePath = await put(root, 'labels-mismatched-triage', 'issues/01-ticket.md',
    '# 01: Ticket\n\nType: task\nStatus: done\nLabel: bug\nBlocked by: —\n\nTicket body.\n');
  const before = await readFile(filePath);
  const result = await call(tools, 'patch', {
    feature: 'labels-mismatched-triage', kind: 'ticket', number: 1, expectedDigest: hash(before.toString('utf8')),
    labels: ['ready-for-agent', 'bug'],
  }, root);
  assert.equal(result.status, 'rejected', JSON.stringify(result));
  assert.match(result.message, /ready-for-agent/);
  assert.match(result.message, /done/);
  assert.match(result.message, /要改状态用 status 参数/);
  assert.deepEqual({ field: result.data.field, triageLabel: result.data.triageLabel, effectiveStatus: result.data.effectiveStatus }, { field: 'labels', triageLabel: 'ready-for-agent', effectiveStatus: 'done' });
  assert.deepEqual(await readFile(filePath), before);
});

test('explicit triage label matching the effective status is accepted', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const filePath = await put(root, 'labels-matching-triage', 'issues/01-ticket.md',
    '# 01: Ticket\n\nType: task\nStatus: done\nLabel: bug\nBlocked by: —\n\nTicket body.\n');
  const before = (await readFile(filePath)).toString('utf8');
  const result = await call(tools, 'patch', {
    feature: 'labels-matching-triage', kind: 'ticket', number: 1, expectedDigest: hash(before),
    status: 'done', labels: ['done', 'bug'],
  }, root);
  assert.equal(result.status, 'saved', JSON.stringify(result));
  assert.match(await readFile(filePath, 'utf8'), /^Label: done, bug$/m);
});

test('missing Assignees row is inserted after the last header field and can be cleared', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'assignee-insert', 'spec.md', '# Parent\n\nParent description.\n');
  const filePath = await put(root, 'assignee-insert', 'issues/01-ticket.md',
    '# 01: Ticket\n\nType: task\nStatus: done\nBlocked by: —\n\nTicket body.\n');
  let before = (await readFile(filePath)).toString('utf8');
  const result = await call(tools, 'patch', {
    feature: 'assignee-insert', kind: 'ticket', number: 1, expectedDigest: hash(before), assignee: 'Ada',
  }, root);
  assert.equal(result.status, 'saved', JSON.stringify(result));
  let after = await readFile(filePath, 'utf8');
  assert.ok(after.indexOf('Assignees: Ada') > after.indexOf('Blocked by: —'));
  assert.ok(after.indexOf('Assignees: Ada') < after.indexOf('Ticket body.'));
  before = after;
  const cleared = await call(tools, 'patch', {
    feature: 'assignee-insert', kind: 'ticket', number: 1, expectedDigest: hash(before), assignee: '',
  }, root);
  assert.equal(cleared.status, 'saved', JSON.stringify(cleared));
  after = await readFile(filePath, 'utf8');
  assert.match(after, /^Assignees: $/m);
});

test('spec patch inserts labels and assignee after Status without changing the body', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const original = '# Spec\n\nStatus: open\n\nBody remains byte-for-byte unchanged.\n';
  const filePath = await put(root, 'spec-insert', 'spec.md', original);
  const result = await call(tools, 'patch', {
    feature: 'spec-insert', kind: 'spec', expectedDigest: hash(original), labels: ['bug'], assignee: 'Ada',
  }, root);
  assert.equal(result.status, 'saved', JSON.stringify(result));
  const after = await readFile(filePath, 'utf8');
  assert.ok(after.indexOf('Label: bug') > after.indexOf('Status: open'));
  assert.ok(after.indexOf('Assignees: Ada') > after.indexOf('Status: open'));
  assert.ok(after.indexOf('Label: bug') < after.indexOf('Body remains'));
  assert.ok(after.indexOf('Assignees: Ada') < after.indexOf('Body remains'));
  assert.equal(Object.hasOwn(result.data.fields, 'body'), false);
  assert.equal(after.slice(after.indexOf('Body remains')), original.slice(original.indexOf('Body remains')));
});

test('status repair inserts missing Status and accepts empty Status findings', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'status-insert', 'spec.md', '# Parent\n\nParent description.\n');
  const missingPath = await put(root, 'status-insert', 'issues/01-missing.md',
    '# 01: Missing status\n\nType: task\nBlocked by: —\n\nTicket body.\n');
  const missingBefore = (await readFile(missingPath)).toString('utf8');
  const missingGet = await call(tools, 'get', { feature: 'status-insert', kind: 'ticket', number: 1 }, root);
  assert.ok(missingGet.data.findings.includes('未记录可识别的 Status。'));
  const inserted = await call(tools, 'patch', {
    feature: 'status-insert', kind: 'ticket', number: 1, expectedDigest: hash(missingBefore), status: 'needs-info',
  }, root);
  assert.equal(inserted.status, 'saved', JSON.stringify(inserted));
  assert.match(await readFile(missingPath, 'utf8'), /^Status: needs-info$/m);

  const emptyPath = await put(root, 'status-insert', 'issues/02-empty.md',
    '# 02: Empty status\n\nType: task\nStatus: \nBlocked by: —\n\nTicket body.\n');
  const emptyBefore = (await readFile(emptyPath)).toString('utf8');
  const emptyGet = await call(tools, 'get', { feature: 'status-insert', kind: 'ticket', number: 2 }, root);
  assert.ok(emptyGet.data.findings.includes('Status 字段为空。'));
  assert.ok(emptyGet.data.findings.includes('未记录可识别的 Status。'));
  const repaired = await call(tools, 'patch', {
    feature: 'status-insert', kind: 'ticket', number: 2, expectedDigest: hash(emptyBefore), status: 'needs-info',
  }, root);
  assert.equal(repaired.status, 'saved', JSON.stringify(repaired));
  assert.match(await readFile(emptyPath, 'utf8'), /^Status: needs-info$/m);
});

test('a ticket without Type stays ambiguous when a spec and a map are both present', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'ambiguous', 'spec.md', '# Parent\n\nParent description.\n');
  await put(root, 'ambiguous', 'map.md', '# Parent map\n\nMap description.\n');
  const filePath = await put(root, 'ambiguous', 'issues/01-ticket.md',
    '# 01: Ticket\n\nStatus: ready-for-agent\n\nTicket body.\n');
  const saved = (await readFile(filePath)).toString('utf8');
  const result = await call(tools, 'patch', { feature: 'ambiguous', kind: 'ticket', number: 1, expectedDigest: hash(saved), status: 'ready-for-human' }, root);
  assert.equal(result.status, 'rejected');
  assert.equal(result.data.typeIssue, 'missing');
  assert.equal((await readFile(filePath)).toString('utf8'), saved);

  // 与扫描同一两阶段口径：目录只剩一种容器时，同一张票按目录定归属。
  await put(root, 'single', 'spec.md', '# Parent\n\nParent description.\n');
  await put(root, 'single', 'issues/01-ticket.md', '# 01: Ticket\n\nStatus: ready-for-agent\n\nTicket body.\n');
  const single = await call(tools, 'get', { feature: 'single', kind: 'ticket', number: 1 }, root);
  assert.equal(single.data.ticketType, 'task');
  assert.equal(single.data.ticketTypeSource, 'inferred');
  assert.equal(single.data.ownershipConfirmed, true);
});

test('ordinary tickets can be patched to the local review Status', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'review-status', 'spec.md', '# Parent\n\nParent description.\n');
  const filePath = await put(root, 'review-status', 'issues/01-ticket.md',
    '# 01: Ticket\n\nType: task\n\n**Category:** enhancement\n**Status:** ready-for-agent\n**Label:** enhancement\n\nTicket body.\n');
  const before = (await readFile(filePath, 'utf8')).toString('utf8');
  const result = await call(tools, 'patch', {
    feature: 'review-status', kind: 'ticket', number: 1, expectedDigest: hash(before), status: 'review',
  }, root);

  assert.equal(result.status, 'saved', JSON.stringify(result));
  assert.match(await readFile(filePath, 'utf8'), /^\*\*Status:\*\* review$/m);
});

test('insertions preserve BOM, CRLF, and the original final-newline state', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'eol', 'spec.md', '# Parent\r\n\r\nParent description.\r\n');
  const withFinalNewline = '\uFEFF# 01: Ticket\r\n\r\nType: task\r\nStatus: done\r\nBlocked by: —\r\n\r\nTicket body.\r\n';
  const finalPath = await put(root, 'eol', 'issues/01-final.md', withFinalNewline);
  const finalResult = await call(tools, 'patch', {
    feature: 'eol', kind: 'ticket', number: 1, expectedDigest: hash(withFinalNewline.slice(1)), assignee: 'Ada',
  }, root);
  assert.equal(finalResult.status, 'saved', JSON.stringify(finalResult));
  const finalBytes = await readFile(finalPath);
  const finalText = finalBytes.toString('utf8');
  assert.equal(finalBytes.subarray(0, 3).toString('hex'), 'efbbbf');
  assert.equal(/(?<!\r)\n/.test(finalText.slice(1)), false);
  assert.equal(finalText.endsWith('\r\n'), true);

  const withoutFinalNewline = '# 02: Ticket\r\n\r\nType: task\r\nStatus: done\r\nBlocked by: —\r\nTicket body.';
  const noFinalPath = await put(root, 'eol', 'issues/02-no-final.md', withoutFinalNewline);
  const noFinalResult = await call(tools, 'patch', {
    feature: 'eol', kind: 'ticket', number: 2, expectedDigest: hash(withoutFinalNewline), assignee: 'Ada',
  }, root);
  assert.equal(noFinalResult.status, 'saved', JSON.stringify(noFinalResult));
  const noFinalText = await readFile(noFinalPath, 'utf8');
  assert.equal(/(?<!\r)\n/.test(noFinalText), false);
  assert.equal(noFinalText.endsWith('\r\n'), false);
});

test('create normalizes triage labels to the selected status', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const result = await call(tools, 'create', {
    feature: 'create-triage', kind: 'ticket', ticketType: 'task', title: 'Created ticket',
    status: 'done', labels: ['ready-for-agent', 'enhancement'],
  }, root);
  assert.equal(result.status, 'saved', JSON.stringify(result));
  const markdown = await readFile(path.join(root, '.scratch', 'create-triage', 'issues', '01-created-ticket.md'), 'utf8');
  assert.match(markdown, /^Label: enhancement$/m);
  assert.doesNotMatch(markdown, /ready-for-agent/);
});
test('patch inserts a missing status row after the last header field', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'missing-status', 'spec.md', '# Parent\n\nParent description.\n');
  const filePath = await put(root, 'missing-status', 'issues/01-missing.md', '# 01: Missing status\n\nType: task\nBlocked by: —\n\nDescription.\n');
  const before = await readFile(filePath, 'utf8');
  const result = await call(tools, 'patch', { feature: 'missing-status', kind: 'ticket', number: 1, expectedDigest: hash(before), status: 'needs-info' }, root);
  assert.equal(result.status, 'saved', JSON.stringify(result));
  const after = await readFile(filePath, 'utf8');
  assert.ok(after.indexOf('Status: needs-info') > after.indexOf('Blocked by: —'));
  assert.ok(after.indexOf('Status: needs-info') < after.indexOf('Description.'));
});

function parseTimeTicket(fields) {
  return parseMattMarkdown({
    markdown: `# 01: Time\n\nType: task\nStatus: open\n${fields}\n\nBody.\n`,
    kind: 'ticket',
    relativePath: '.scratch/time/issues/01-time.md',
    featureName: 'time',
    ticketNumber: '01',
    parentKind: 'spec',
    ticketNumbers: ['01'],
  });
}

test('the Updated field is the object update time and accepts both key spellings', () => {
  const local = new Date(2026, 10, 29, 12, 5, 0).getTime();
  const parsed = parseTimeTicket('**Updated**: 2026-11-29 12:05:00');
  assert.equal(parsed.fieldUpdatedAt, local);
  assert.doesNotMatch(parsed.findings.join(' '), /Updated/);

  const chinese = parseTimeTicket('更新时间：2026-11-29 12:05:00');
  assert.equal(chinese.fieldUpdatedAt, local);
});

test('an ISO Updated value is readable while an unparseable one falls back with a finding', () => {
  const iso = parseTimeTicket('Updated: 2026-11-29T04:05:00Z');
  assert.equal(iso.fieldUpdatedAt, Date.parse('2026-11-29T04:05:00Z'));

  const offset = parseTimeTicket('Updated: 2026-11-29T12:05:00+08:00');
  assert.equal(offset.fieldUpdatedAt, Date.parse('2026-11-29T12:05:00+08:00'));

  const invalid = parseTimeTicket('Updated: 昨天下午');
  assert.equal(invalid.fieldUpdatedAt, null);
  assert.match(invalid.findings.join(' '), /Updated/);
  assert.notEqual(invalid.recognition, '格式冲突');
});

test('a repeated Updated field is a conflict instead of taking the last value', () => {
  const parsed = parseTimeTicket('Updated: 2026-11-29 12:05:00\nUpdated: 2026-11-30 12:05:00');
  assert.equal(parsed.recognition, '格式冲突');
  assert.equal(parsed.fieldUpdatedAt, null);
});

test('an explicit absolute root selects the write target', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const result = await call(tools, 'create', {
    feature: 'explicit', kind: 'ticket', ticketType: 'task', title: 'Explicit Root',
  }, root);
  assert.equal(result.status, 'saved');
  assert.match(await readFile(path.join(root, '.scratch', 'explicit', 'issues', '01-explicit-root.md'), 'utf8'), /Explicit Root/);
});

test('an omitted root falls back to the server process working directory', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const previous = process.cwd();
  process.chdir(root);
  try {
    const result = await call(tools, 'create', {
      feature: 'cwd', kind: 'ticket', ticketType: 'task', title: 'From Cwd',
    });
    assert.equal(result.status, 'saved');
  } finally {
    process.chdir(previous);
  }
  assert.match(await readFile(path.join(root, '.scratch', 'cwd', 'issues', '01-from-cwd.md'), 'utf8'), /From Cwd/);
});

test('MCP initialize negotiates a protocol version and falls back when omitted', async () => {
  const initialize = (protocolVersion) => handleMessage({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: protocolVersion === undefined ? {} : { protocolVersion },
  }, []);
  assert.equal((await initialize()).result.protocolVersion, '2024-11-05');
  assert.equal((await initialize('2025-03-26')).result.protocolVersion, '2025-03-26');
});

test('MCP tools/list exposes exactly the Markdown tools and their schemas', async () => {
  const tools = makeTools();
  const response = await handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, tools);
  assert.deepEqual(response.result.tools.map((tool) => tool.name), [
    'issue_context', 'issue_create', 'issue_create_many', 'issue_get', 'issue_get_many', 'issue_list', 'issue_patch', 'issue_patch_many',
  ]);
  assert.ok(response.result.tools.every((tool) => tool.inputSchema?.type === 'object'));
  const schema = Object.fromEntries(response.result.tools.map(tool => [tool.name, tool.inputSchema.properties]));
  for (const fields of [schema.issue_get, schema.issue_get_many.items.items.properties]) {
    assert.deepEqual(fields.view.enum, ['working', 'human', 'full', 'summary']);
    assert.equal(fields.cursor.type, 'string');
  }
  for (const fields of [schema.issue_patch, schema.issue_patch_many.items.items.properties]) {
    assert.equal(fields.humanNotes.type, 'string');
  }
});

test('MCP tools/call converts null, string, and array arguments to empty objects', async () => {
  for (const [index, argumentsValue] of [null, 'not-an-object', []].entries()) {
    let received;
    const tools = [{
      name: 'probe', description: 'Probe', parameters: { type: 'object', properties: {} },
      handler: async (args) => { received = args; return { status: 'saved', message: 'ok', data: {} }; },
    }];
    const message = {
      jsonrpc: '2.0', id: index + 10, method: 'tools/call',
      params: { name: 'probe', arguments: argumentsValue },
    };
    const action = handleMessage(message, tools);
    assert.equal(action.type, 'tool-call');
    assert.equal(received, undefined, 'pure message handling must not invoke tool handlers');
    assert.deepEqual(action.args, {});
    const response = await dispatchMessage(message, tools);
    assert.deepEqual(received, {});
    assert.equal(response.result.isError, false);
  }
});

test('MCP notifications return no JSON-RPC response and unknown methods return method-not-found', async () => {
  assert.equal(await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, []), null);
  const response = await handleMessage({ jsonrpc: '2.0', id: 3, method: 'not/a-method' }, []);
  assert.equal(response.error.code, -32601);
});

test('standalone MCP stdio server uses its configured root and keeps stdout protocol-only', async (t) => {
  const root = await createWorkspace(t);
  const input = new PassThrough();
  const output = new PassThrough();
  const errorOutput = new PassThrough();
  let stdout = '';
  let stderr = '';
  output.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
  errorOutput.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  const running = startStdioServer({ input, output, errorOutput, root });
  input.end([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: {
      name: 'issue_create', arguments: {
        root, feature: 'mcp', kind: 'ticket', ticketType: 'task', title: 'Via MCP',
      },
    } },
  ].map((message) => JSON.stringify(message)).join('\n') + '\n');
  await running;
  const responses = stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.equal(responses[0].result.protocolVersion, '2024-11-05');
  assert.equal(responses[1].result.isError, false);
  assert.match(responses[1].result.content[0].text, /"relativePath":".scratch\/mcp\/issues\/01-via-mcp.md"/);
  assert.match(await readFile(path.join(root, '.scratch', 'mcp', 'issues', '01-via-mcp.md'), 'utf8'), /Via MCP/);
  assert.equal(stderr, '');
});

test('issue_create rejects body content that introduces format conflicts without writing files', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();

  const ticketResult = await call(tools, 'create', {
    feature: 'conflict-create',
    kind: 'ticket',
    ticketType: 'task',
    title: 'Duplicate label in body',
    status: 'needs-triage',
    labels: ['enhancement'],
    body: '**Label:** enhancement\n\nBody.\n',
  }, root);
  assert.equal(ticketResult.status, 'rejected', JSON.stringify(ticketResult));
  assert.match(ticketResult.message, /格式冲突/);
  assert.ok(ticketResult.data.findings.some((finding) => /Label/.test(finding)));
  assert.deepEqual(await fileNames(path.join(root, '.scratch', 'conflict-create', 'issues')), []);

  const specResult = await call(tools, 'create', {
    feature: 'conflict-create',
    kind: 'spec',
    title: 'Duplicate status in body',
    status: 'needs-triage',
    body: '**Status:** open\n\nSpec body.\n',
  }, root);
  assert.equal(specResult.status, 'rejected', JSON.stringify(specResult));
  assert.match(specResult.message, /格式冲突/);
  assert.ok(specResult.data.findings.some((finding) => /Status/.test(finding)));
  assert.deepEqual(await fileNames(path.join(root, '.scratch', 'conflict-create')), ['issues']);
});

test('issue_create defaults spec/map to open, keeps ticket at needs-triage, adds blank line before body, and surfaces findings', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();

  const spec = await call(tools, 'create', {
    feature: 'defaults-check',
    kind: 'spec',
    title: 'Default Open Spec',
    body: '## Scope\n\n- Item A\n',
  }, root);
  const map = await call(tools, 'create', {
    feature: 'defaults-check',
    kind: 'map',
    title: 'Default Open Map',
    body: '## Destination\n\n- Goal B\n',
  }, root);
  const task = await call(tools, 'create', {
    feature: 'defaults-check',
    kind: 'ticket',
    ticketType: 'task',
    title: 'Default Triage Task',
    body: '## Steps\n\n- Step 1\n',
  }, root);

  assert.equal(spec.status, 'saved');
  assert.equal(map.status, 'saved');
  assert.equal(task.status, 'saved');
  assert.equal(spec.data.findings, undefined);
  assert.equal(map.data.findings, undefined);
  assert.equal(task.data.findings, undefined);

  const specDoc = await call(tools, 'get', { feature: 'defaults-check', kind: 'spec' }, root);
  const mapDoc = await call(tools, 'get', { feature: 'defaults-check', kind: 'map' }, root);
  const taskDoc = await call(tools, 'get', { feature: 'defaults-check', kind: 'ticket', number: 1 }, root);

  assert.equal(specDoc.data.status, 'open');
  assert.equal(mapDoc.data.status, 'open');
  assert.equal(taskDoc.data.status, 'needs-triage');
  assert.equal(specDoc.data.recognition, '已识别');
  assert.equal(mapDoc.data.recognition, '已识别');
  assert.equal(taskDoc.data.recognition, '已识别');
  assert.deepEqual(specDoc.data.findings, []);
  assert.deepEqual(mapDoc.data.findings, []);
  assert.deepEqual(taskDoc.data.findings, []);

  for (const doc of [specDoc, mapDoc, taskDoc]) {
    assert.match(doc.data.markdown, /Updated: \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\r\n\r\n## /);
  }

  // Creating a ticket in a feature with no parent file succeeds but surfaces ownership findings in receipt.
  const orphan = await call(tools, 'create', {
    feature: 'no-parent-yet',
    kind: 'ticket',
    ticketType: 'task',
    title: 'Orphan Task',
    body: '## Notes\n\n- Pending parent\n',
  }, root);
  assert.equal(orphan.status, 'saved');
  assert.ok(Array.isArray(orphan.data.findings) && orphan.data.findings.length > 0);
  assert.ok(orphan.data.findings.some((finding) => /目录缺少 spec\.md/.test(finding)));

  // Creating a Type: task ticket under a map-only feature confirms ownership with zero findings.
  const mapOnly = await call(tools, 'create', {
    feature: 'map-only-tools',
    kind: 'map',
    title: 'Map Only',
    body: '## Destination\n\n- Explore\n',
  }, root);
  assert.equal(mapOnly.status, 'saved');
  const mapTask = await call(tools, 'create', {
    feature: 'map-only-tools',
    kind: 'ticket',
    ticketType: 'task',
    title: 'Task Under Map',
    body: '## Steps\n\n- Do thing\n',
  }, root);
  assert.equal(mapTask.status, 'saved');
  assert.equal(mapTask.data.findings, undefined);
  const mapTaskDoc = await call(tools, 'get', { feature: 'map-only-tools', kind: 'ticket', number: 1 }, root);
  assert.equal(mapTaskDoc.data.ownershipConfirmed, true);
  assert.equal(mapTaskDoc.data.recognition, '已识别');
});

test('issue_create defaults wayfinder decision tickets to open but keeps plain tasks at needs-triage', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const make = (ticketType, labels) => call(tools, 'create', {
    feature: 'wf', kind: 'ticket', ticketType, title: `T ${ticketType} ${(labels || []).join('')}`, labels, body: 'Q\n',
  }, root);
  const results = [await make('grilling'), await make('research'), await make('prototype'), await make('task', ['wayfinder:task']), await make('task')];
  results.forEach((result) => assert.equal(result.status, 'saved'));
  const statuses = [];
  for (let number = 1; number <= 5; number += 1) {
    statuses.push((await call(tools, 'get', { feature: 'wf', kind: 'ticket', number }, root)).data.status);
  }
  assert.deepEqual(statuses, ['open', 'open', 'open', 'open', 'needs-triage']);
});

test('patch batch keeps prior success and stops only when the workspace becomes unavailable', async (t) => {
  for (const loseWorkspace of [false, true]) {
    const root = await createWorkspace(t);
    const original = '# Parent\n\nStatus: open\n\nParent description.\n';
    const items = [];
    const files = [];
    for (const feature of ['first', 'second', 'third']) {
      files.push(await put(root, feature, 'spec.md', original));
      items.push({ feature, kind: 'spec', requestId: feature, expectedDigest: hash(original), status: 'closed' });
    }
    const moved = loseWorkspace ? root : files[1];
    let calls = 0;
    const tools = makeTools({ now: () => {
      if (++calls === 2) renameSync(moved, moved + '-moved');
      return new Date('2026-11-22T04:00:00.000Z');
    } });
    let result;
    try {
      result = await call(tools, 'patch_many', { items }, root);
    } finally {
      if (existsSync(moved + '-moved')) renameSync(moved + '-moved', moved);
    }
    assert.equal(result.status, 'partial', JSON.stringify(result));
    const [first, failed, last] = result.data.items;
    assert.equal(first.execution, 'success');
    assert.equal(failed.execution, 'failed');
    assert.equal(failed.verification, 'pending');
    assert.equal(last.execution, loseWorkspace ? 'not_executed' : 'success');
    if (loseWorkspace) assert.equal(last.blockedBy, 'workspace');
    assert.match(await readFile(files[0], 'utf8'), /Status: closed/);
    assert.equal(await readFile(files[1], 'utf8'), original);
    assert.equal((await readFile(files[2], 'utf8')) === original, loseWorkspace);
  }
});

test('compact list, batch patch and relist verify five eligible claims without bodies', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const feature = 'claims';
  await put(root, feature, 'spec.md', '# Dispatch\n\nStatus: open\n\nSpecification.\n');
  for (let i = 1; i <= 9; i++) {
    const id = String(i).padStart(2, '0');
    const status = i === 9 ? 'review' : 'ready-for-agent';
    const extra = i === 7 ? 'Assignees: Existing\n' : i === 8 ? 'Status: open\n' : '';
    await put(root, feature, 'issues/' + id + '-task.md',
      '# ' + id + ': Task ' + i + '\n\nType: task\nStatus: ' + status + '\nLabel: enhancement, ready-for-agent\n' +
      extra + 'Blocked by: ' + (i === 6 ? '01' : '—') + '\n\nPrivate body.\n');
  }
  const log = [];
  async function invoke(name, args) {
    const result = await call(tools, name, args, root);
    const request = JSON.stringify({ name, root, ...args });
    const response = JSON.stringify(result);
    assert.doesNotMatch(request + response, /"(?:body|markdown)":|Private body/);
    log.push({ name, requestBytes: Buffer.byteLength(request), responseBytes: Buffer.byteLength(response) });
    assert.equal(result.status, 'saved', response);
    return result.data;
  }
  async function list() {
    const page = await invoke('list', { feature, kind: 'ticket', compact: true });
    assert.equal(page.scanComplete, true);
    assert.equal(page.nextCursor, null);
    assert.deepEqual(page.errors, []);
    return page.items;
  }
  const initial = await list();
  const eligible = initial.filter(row => row.ticketType === 'task' && row.status === 'ready-for-agent'
    && row.assignee === '未记录' && row.blocked === false && row.recognition === '已识别');
  assert.deepEqual(eligible.map(row => row.number).sort(), [1, 2, 3, 4, 5]);
  assert.deepEqual(initial.find(row => row.number === 6).blockedBy, ['01']);
  const items = eligible.map(({ number, digest }) => ({
    feature, kind: 'ticket', number, requestId: 'claim-' + number, expectedDigest: digest,
    status: 'in-progress', assignee: 'Agent-' + number,
  }));
  const receipt = await invoke('patch_many', { items });
  const after = await list();
  const verified = (item, result, row) => result?.execution === 'success' && result.requestId === item.requestId
    && row.relativePath === result.relativePath && row.digest === result.digestAfter && !row.blocked
    && row.recognition === '已识别' && row.status === item.status && row.assignee === item.assignee;
  for (const [index, item] of items.entries()) {
    const row = after.find(entry => entry.number === item.number);
    assert.ok(verified(item, receipt.items[index], row), JSON.stringify(row));
    assert.equal(verified(item, undefined, row), false);
    assert.equal(verified(item, receipt.items[index], { ...row, status: 'review' }), false);
  }
  assert.deepEqual(log.map(entry => entry.name), ['list', 'patch_many', 'list']);
  t.diagnostic(JSON.stringify({ claims: items.length, calls: log.length, log }));
});

test('patch batch preflights duplicate targets, malformed requests and combined cycles before writing', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const feature = 'patch-set';
  await put(root, feature, 'spec.md', '# Parent\n\nStatus: open\n\nParent description.\n');
  const originals = [1, 2, 3].map(n => validTask('0' + n + ': Task ' + n));
  const files = await Promise.all(originals.map((text, i) => put(root, feature, 'issues/0' + (i + 1) + '-task.md', text)));
  const items = originals.map((text, i) => ({
    feature, kind: 'ticket', number: i + 1, requestId: 'p' + i, expectedDigest: hash(text), status: 'in-progress',
  }));
  for (const batch of [
    [items[0], { ...items[0], requestId: 'duplicate' }],
    [items[0], { ...items[1], edits: [] }],
    [items[0], { ...items[1], blockedBy: [42] }],
    items.map((item, i) => ({ ...item, blockedBy: [(i + 1) % 3 + 1] })),
  ]) {
    const result = await call(tools, 'patch_many', { items: batch }, root);
    assert.equal(result.status, 'rejected', JSON.stringify(result));
    assert.ok(result.data.items.every(item => item.execution === 'not_executed'));
    assert.deepEqual(await Promise.all(files.map(file => readFile(file, 'utf8'))), originals);
  }
});

test('independent batch patches preserve successful writes around stale and unlocatable items', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const feature = 'mixed';
  await put(root, feature, 'spec.md', '# Parent\n\nStatus: open\n\nParent description.\n');
  const items = [];
  const before = [];
  for (let number = 1; number <= 5; number++) {
    const target = { feature, kind: 'ticket', number };
    await put(root, feature, 'issues/0' + number + '-task.md', validTask('0' + number + ': Task ' + number));
    const { data } = await call(tools, 'get', target, root);
    before.push(data);
    items.push({ ...target, requestId: 'r' + number, expectedDigest: data.digest });
  }
  Object.assign(items[0], { status: 'in-progress', bodyDigest: before[0].digest, edits: [{ oldText: 'complete', newText: 'revised' }] });
  Object.assign(items[1], { expectedDigest: '0'.repeat(64), status: 'done' });
  Object.assign(items[2], { bodyDigest: before[2].digest, edits: [{ oldText: 'missing', newText: 'unsafe' }] });
  Object.assign(items[3], { bodyDigest: before[3].digest, body: 'Replaced body.' });
  items[4].comment = { author: 'Reviewer', text: 'Checked once.' };
  const result = await call(tools, 'patch_many', { items }, root);
  assert.equal(result.status, 'partial', JSON.stringify(result));
  assert.deepEqual(result.data.items.map(item => item.execution), ['success', 'conflict', 'conflict', 'success', 'success']);
  for (const [i, item] of result.data.items.entries()) {
    assert.equal(item.requestId, items[i].requestId);
    assert.equal(item.relativePath, before[i].relativePath);
    assert.equal(Object.hasOwn(item, 'fields'), false);
    const after = await readFile(path.join(root, item.relativePath), 'utf8');
    const read = await call(tools, 'get', { feature, kind: 'ticket', number: i + 1 }, root);
    assert.equal(read.data.markdown, after);
    if (i === 1 || i === 2) assert.equal(after, before[i].markdown);
    else assert.equal(item.digestAfter, read.data.digest);
    if (!i) assert.equal(after.replace(/^Updated: .*\n/m, ''), before[i].markdown.replace('needs-triage', 'in-progress').replace('complete', 'revised'));
    if (i === 3) assert.equal(read.data.body.trim(), 'Replaced body.');
    if (i === 4) assert.equal(after.split('Checked once.').length, 2);
  }
});

test('issue_create_many resolves earlier requestId dependencies in order', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'batch-demo', 'spec.md', '# Demo\n\nStatus: open\n\nDemo spec.\n');
  const batch = tools.find((tool) => tool.name === 'issue_create_many');
  assert.ok(batch);
  const result = await batch.handler({ root, items: [
    { requestId: 'base', feature: 'batch-demo', kind: 'ticket', ticketType: 'task', title: 'Base ticket' },
    { requestId: 'child', feature: 'batch-demo', kind: 'ticket', ticketType: 'task', title: 'Child ticket', blockedBy: [{ requestId: 'base' }] },
  ].map(item => ({ ...item, body: 'Complete task description.' })) });
  assert.equal(result.status, 'saved', JSON.stringify(result));
  assert.deepEqual(result.data.items.map((item) => item.number), [1, 2]);
  const child = await call(tools, 'get', { feature: 'batch-demo', kind: 'ticket', number: 2 }, root);
  assert.deepEqual(child.data.blockedBy, ['01']);
});

test('batch creation rejects cycles through new and reused tickets before any write', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const feature = 'mixed-cycle';
  await put(root, feature, 'spec.md', '# Parent\n\nStatus: open\n\nParent.\n');
  const task = (requestId, blockedBy = []) => ({
    feature, kind: 'ticket', ticketType: 'task', title: 'Task ' + requestId, requestId, blockedBy,
  });
  for (const item of [task('base'), task('child', [1])]) {
    const result = await call(tools, 'create', { ...item, body: 'Implementation details.' }, root);
    assert.equal(result.status, 'saved', JSON.stringify(result));
  }
  const read = async number => (await call(tools, 'get', { feature, kind: 'ticket', number }, root)).data;
  const base = await read(1);
  const child = await read(2);
  const reuse = { relativePath: base.relativePath, expectedDigest: base.digest };
  const directory = path.join(root, '.scratch', feature, 'issues');
  const files = await fileNames(directory);
  for (const chain of [
    [task('new', [1])],
    [task('first', [child.relativePath]), task('new', [{ requestId: 'first' }])],
  ]) {
    const items = [task('unrelated'), ...chain, { ...task('base', [{ requestId: 'new' }]), reuse }];
    const result = await call(tools, 'create_many', { items }, root);
    assert.equal(result.status, 'rejected', JSON.stringify(result));
    assert.match(result.message, /依赖环/);
    assert.ok(result.data.items.every(item => item.execution === 'not_executed'));
    assert.deepEqual(await fileNames(directory), files);
    for (const row of [base, child]) assert.equal(await readFile(path.join(root, row.relativePath), 'utf8'), row.markdown);
  }
  const valid = await call(tools, 'create_many', { items: [
    { ...task('base'), reuse }, task('new', [{ requestId: 'base' }]),
  ] }, root);
  assert.equal(valid.status, 'saved', JSON.stringify(valid));
  assert.deepEqual((await read(3)).blockedBy, ['01']);
});

test('batch creation verifies ten actual mappings and isolates blocked descendants', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const feature = 'ordered';
  await put(root, feature, 'spec.md', '# Ordered\n\nStatus: open\n\nParent description.\n');
  const ticket = (requestId, parent) => ({
    feature, kind: 'ticket', ticketType: 'task', requestId, title: 'Task ' + requestId, body: 'Full implementation details.',
    ...(parent ? { blockedBy: [{ requestId: parent }] } : {}),
  });
  for (const items of [
    [ticket('a'), ticket('a')], [ticket('a', 'b'), ticket('b', 'a')], [ticket('a'), ticket('b', 'missing')],
    [ticket('a'), { ...ticket('b'), blockedBy: [999] }], [ticket('a'), { ...ticket('b'), title: '' }],
  ]) {
    const rejected = await call(tools, 'create_many', { items }, root);
    assert.equal(rejected.status, 'rejected');
    assert.ok(rejected.data.items.every(item => item.execution === 'not_executed'));
    assert.deepEqual(await fileNames(path.join(root, '.scratch', feature, 'issues')), []);
  }
  await call(tools, 'create', ticket('existing'), root);
  const items = Array.from({ length: 10 }, (_, i) => ticket('id' + i, i ? 'id' + (i - 1) : null));
  const created = await call(tools, 'create_many', { items }, root);
  assert.equal(created.status, 'saved', JSON.stringify(created));
  const targets = created.data.items.map(({ number }) => ({ feature, kind: 'ticket', number }));
  const read = await call(tools, 'get_many', { items: targets }, root);
  assert.equal(read.data.items.length, 10);
  for (const [i, actual] of read.data.items.entries()) {
    const result = created.data.items[i];
    assert.equal(result.requestId, items[i].requestId);
    assert.equal(result.number, i + 2);
    assert.equal(result.relativePath, actual.relativePath);
    assert.equal(result.digestAfter, actual.digest);
    if (i) assert.ok(actual.markdown.includes('Blocked by: ' + String(i + 1).padStart(2, '0')), actual.markdown);
  }
  const { relativePath, digest } = read.data.items[0];
  const partial = await call(tools, 'create_many', { items: [
    ticket('existing'), ticket('blocked', 'existing'), ticket('indirect', 'blocked'),
    { feature, kind: 'ticket', ticketType: 'task', requestId: 'id0', title: 'Task id0', reuse: { relativePath, expectedDigest: digest } },
    ticket('independent', 'id0'),
  ] }, root);
  assert.equal(partial.status, 'partial');
  assert.deepEqual(partial.data.items.map(item => item.execution), ['conflict', 'not_executed', 'not_executed', 'success', 'success']);
  assert.equal(partial.data.items[2].blockedBy, 'blocked');
  assert.equal(partial.data.items[3].reused, true);
  assert.equal(partial.data.items[3].number, 2);
});

test('lost create receipt is reconciled by public reads without replaying ten dependent creates', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const feature = 'lost-receipt';
  await put(root, feature, 'spec.md', '# Parent\n\nStatus: open\n\nParent.\n');
  const items = Array.from({ length: 10 }, (_, index) => ({
    requestId: 'req-' + index, feature, kind: 'ticket', ticketType: 'task', title: 'Task ' + index,
    body: 'Description for task ' + index,
    ...(index ? { blockedBy: [{ requestId: 'req-' + (index - 1) }] } : {}),
  }));
  // Discard the write receipt and recover actual numbers from the complete listing.
  await call(tools, 'create_many', { items }, root);
  const listed = await call(tools, 'list', { feature, kind: 'ticket', compact: true }, root);
  assert.ok(listed.data.scanComplete && !listed.data.nextCursor && !listed.data.errors.length);
  assert.equal(listed.data.items.length, items.length);
  const targets = items.map(item => {
    const candidates = listed.data.items.filter(row => row.title === item.title && row.ticketType === item.ticketType);
    assert.equal(candidates.length, 1);
    return { feature, kind: 'ticket', number: candidates[0].number };
  });
  const recovered = await call(tools, 'get_many', { items: targets }, root);
  assert.equal(recovered.data.items.length, items.length);
  for (const [index, row] of recovered.data.items.entries()) {
    const expected = index ? String(targets[index - 1].number).padStart(2, '0') : '—';
    const markdown = row.markdown.replace(/\r\n/g, '\n');
    assert.ok(markdown.includes('\nBlocked by: ' + expected + '\n'));
    assert.ok(markdown.endsWith('\n\n' + items[index].body + '\n'));
    assert.equal(row.digest, hash(row.markdown));
  }
});

test('source sync interruption preserves verified source and resumes only missing source; comment is not duplicated', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const feature = 'source-resume';
  await put(root, feature, 'spec.md', '# Parent\n\nStatus: open\n\nParent.\n');
  const target = await put(root, feature, 'issues/01-target.md', '# 01: Target\n\nType: task\nStatus: in-progress\nBlocked by: —\n\nTarget.\n\n## Comments\n\n### Agent — 2025-01-01T00:00:00.000Z\n\nVerified target before source sync.\n\n');
  const sources = [];
  for (let i = 1; i <= 3; i++) sources.push(await put(root, feature, `issues/0${i + 1}-source.md`, `# 0${i + 1}: Source ${i}\n\nType: task\nStatus: needs-triage\nBlocked by: —\n\nSource ${i}.\n`));
  const sourceItems = [];
  for (let i = 0; i < sources.length; i++) {
    const got = await call(tools, 'get', { feature, kind: 'ticket', number: i + 2 }, root);
    sourceItems.push({ requestId: 'source-' + i, feature, kind: 'ticket', number: i + 2, expectedDigest: got.data.digest,
      bodyDigest: got.data.digest, edits: [{ oldText: `Source ${i + 1}.`, newText: `Synced to target 01.` }] });
  }
  const commentBefore = await call(tools, 'get', { feature, kind: 'ticket', number: 1 }, root);
  const commentArgs = { feature, kind: 'ticket', number: 1, expectedDigest: commentBefore.data.digest,
    comment: { author: 'Agent', text: 'Verified target before source sync.' } };
  await call(tools, 'patch', commentArgs, root);
  const verified = await call(tools, 'get', { feature, kind: 'ticket', number: 1 }, root);
  const baseline = commentBefore.data.markdown.split('## Comments')[1];
  assert.ok(baseline.includes(commentArgs.comment.text));
  assert.equal(verified.data.markdown.split('## Comments')[1],
    baseline + '### Agent — 2026-11-22T04:00:00.000Z\n\n' + commentArgs.comment.text + '\n\n');
  const firstSync = await call(tools, 'patch_many', { items: sourceItems.slice(0, 2) }, root);
  assert.equal(firstSync.status, 'saved');
  // A second interruption occurs before the third independent source is attempted.
  const reads = await call(tools, 'get_many', { items: [1, 2, 3].map(number => ({ feature, kind: 'ticket', number: number + 1 })) }, root);
  assert.deepEqual(reads.data.items.map(row => row.markdown.includes('Synced to target 01.')), [true, true, false]);
  const missing = await call(tools, 'get', { feature, kind: 'ticket', number: 4 }, root);
  assert.equal(missing.data.digest, sourceItems[2].expectedDigest);
  const resumed = await call(tools, 'patch_many', { items: [{ ...sourceItems[2], expectedDigest: missing.data.digest, bodyDigest: missing.data.digest }] }, root);
  assert.equal(resumed.status, 'saved');
  const final = await call(tools, 'get_many', { items: [1, 2, 3].map(number => ({ feature, kind: 'ticket', number: number + 1 })) }, root);
  assert.ok(final.data.items.every(row => row.markdown.includes('Synced to target 01.')));
  const targetAfter = await call(tools, 'get', { feature, kind: 'ticket', number: 1 }, root);
  assert.equal(targetAfter.data.digest, verified.data.digest);
  assert.equal(await readFile(target, 'utf8'), verified.data.markdown);
  for (const [i, file] of sources.entries()) {
    assert.equal(await readFile(file, 'utf8'), final.data.items[i].markdown);
    if (i < 2) assert.equal(final.data.items[i].digest, reads.data.items[i].digest);
  }
});

const viewTarget = { feature: 'views', kind: 'spec' };
const notes = '---\n<!-- matt:human-notes:start -->\nStatus: closed\nWhy.\n<!-- matt:human-notes:end -->';
const formal = '# Views\n\nStatus: open\n\n~~~~markdown\n~~~\n## 执行摘要\n## Comments\n~~~~\n\n## 执行摘要\n\nKeep.\n- Limit.\n\n### Details\nMore.\n\n## Comments\n\n## 执行摘要\nIgnored.\n\n';

test('views isolate summary, discussion and human notes without duplicating markdown', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'views', 'spec.md', formal + notes);
  for (const [view, expected] of Object.entries({ full: formal + notes, working: formal, human: notes, summary: 'Keep.\n- Limit.' })) {
    const { data } = await call(tools, 'get', { ...viewTarget, view }, root);
    assert.equal(data.markdown, expected);
    assert.equal(data.status, 'open');
    assert.equal(data.digest, hash(formal + notes));
    assert.equal('body' in data, false);
  }
  const legacy = await call(tools, 'get', viewTarget, root);
  assert.equal(legacy.data.markdown, formal + notes);
  assert.ok(legacy.data.body.endsWith(notes));
  const list = await call(tools, 'list', { compact: true }, root);
  assert.equal(list.data.items[0].digest, legacy.data.digest);
  assert.equal(list.data.items[0].status, 'open');
  assert.ok(!JSON.stringify(list).includes('Why.'));
});

test('single and batch pages share a view-bound cursor and whole-record version', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const long = '😃"\\'.repeat(1000);
  const raw = formal.replace('Keep.', long) + notes;
  await put(root, 'views', 'spec.md', raw);
  const target = { ...viewTarget, view: 'summary' };
  const first = await call(tools, 'get', { ...target, maxChars: 1200 }, root);
  assert.ok(JSON.stringify(first).length <= 1200);
  assert.ok(first.data.nextCursor);
  const cursor = first.data.nextCursor;
  assert.equal((await call(tools, 'get', { ...target, cursor, view: 'full' }, root)).status, 'rejected');
  let part = first.data, result = part.markdown;
  while (part.nextCursor) {
    const page = await call(tools, 'get_many', { items: [{ ...target, cursor: part.nextCursor }], maxChars: 1200 }, root);
    assert.ok(JSON.stringify(page).length <= 1200);
    part = page.data.items[0];
    assert.equal(part.view, 'summary');
    result += part.markdown;
  }
  assert.equal(result, long + '\n- Limit.');
  await put(root, 'views', 'spec.md', raw.replace('Why.', 'Changed.'));
  assert.equal((await call(tools, 'get', { ...target, cursor }, root)).status, 'rejected');
});

test('old tickets and ambiguous summaries give actionable hints in both read paths', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  for (const [body, reason] of [['---\n## 方案与决策说明', 'missing_summary'], ['## 执行摘要\n\n### Detail', 'empty_summary'], ['## 执行摘要\nA\n## 执行摘要\nB', 'duplicate_summary']]) {
    const raw = '# Old\n\nStatus: open\n\n' + body;
    await put(root, 'views', 'spec.md', raw);
    const { data } = await call(tools, 'get_many', { items: ['summary', 'working', 'human'].map(view => ({ ...viewTarget, view })) }, root);
    assert.equal(data.items[0].reason, reason);
    assert.equal(data.items[0].readView, 'working');
    assert.equal(data.items[1].markdown, raw);
    assert.equal(data.items[2].reason, 'missing_human');
    assert.equal((await call(tools, 'get', { ...viewTarget, view: 'summary' }, root)).data.reason, reason);
  }
});

test('body replacement protects existing discussion before appending a new comment', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const discussion = '## Comments\r\n\n### Lee — 2026-01-01T00:00:00.000Z\n\nKeep this.  \r\n\n';
  const raw = '# Views\n\nStatus: open\n\nOld.\n\n' + discussion + notes;
  const file = await put(root, 'views', 'spec.md', raw);
  const request = { ...viewTarget, expectedDigest: hash(raw), bodyDigest: hash(raw), comment: { author: 'Ada', text: 'Reply.' } };
  for (const suffix of ['', discussion.replace('Keep this.', 'Changed.'), discussion + discussion,
    '~~~\n' + discussion + '~~~\n', discussion.replace('  \r\n', '\r\n')]) {
    const result = await call(tools, 'patch', { ...request, body: 'New.\n\n' + suffix }, root);
    assert.equal(result.status, 'rejected');
    assert.equal(result.data.reason, 'protected_comments');
    assert.equal(await readFile(file, 'utf8'), raw);
  }
  const body = 'New.\n\n' + discussion.replaceAll('\r\n', '\n');
  const saved = await call(tools, 'patch', { ...request, body }, root);
  assert.equal(saved.status, 'saved', JSON.stringify(saved));
  const { data } = await call(tools, 'get', { ...viewTarget, view: 'full' }, root);
  assert.ok(data.markdown.endsWith('New.\n\n' + discussion + '### Ada — 2026-11-22T04:00:00.000Z\n\nReply.\n\n' + notes));
});

test('batch body replacement rejects lost discussion without blocking independent writes', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const file = await put(root, 'views', 'spec.md', formal);
  const other = await put(root, 'other', 'spec.md', '# Other\n\nStatus: open\n\nOld.');
  const version = hash(await readFile(other, 'utf8'));
  const result = await call(tools, 'patch_many', { items: [
    { ...viewTarget, requestId: 'lost', expectedDigest: hash(formal), bodyDigest: hash(formal), body: 'New.' },
    { feature: 'other', kind: 'spec', requestId: 'ok', expectedDigest: version, bodyDigest: version, body: 'New.' },
  ] }, root);
  assert.equal(result.status, 'partial', JSON.stringify(result));
  assert.equal(result.data.items[0].reason, 'protected_comments');
  assert.equal(result.data.items[1].execution, 'success');
  assert.equal(await readFile(file, 'utf8'), formal);
  assert.ok((await readFile(other, 'utf8')).endsWith('New.'));
});

test('ordinary batch writes keep original notes and place new discussion before them', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const raw = formal.replaceAll('\n', '\r\n') + notes;
  const patches = [
    { status: 'closed' },
    { edits: [{ oldText: 'Keep.', newText: 'Revised.' }] },
    { body: 'Replacement.\n\n## Comments\n\n## 执行摘要\nIgnored.\n\n' },
    { comment: { author: 'Ada', text: 'Reply.' } },
  ];
  const items = [];
  for (const [i, patch] of patches.entries()) {
    const feature = 'view-' + i;
    await put(root, feature, 'spec.md', '\uFEFF' + raw);
    items.push({ feature, kind: 'spec', requestId: feature, expectedDigest: hash(raw), bodyDigest: hash(raw), ...patch });
  }
  const batch = await call(tools, 'patch_many', { items }, root);
  assert.equal(batch.status, 'saved', JSON.stringify(batch));
  for (const [i, { feature, kind }] of items.entries()) {
    const { data } = await call(tools, 'get', { feature, kind, view: 'full' }, root);
    assert.equal(data.digest, batch.data.items[i].digestAfter);
    assert.equal(await readFile(path.join(root, data.relativePath), 'utf8'), '\uFEFF' + data.markdown);
    assert.ok(data.markdown.endsWith('\r\n\r\n' + notes));
    if (!i) assert.equal(data.status, 'closed');
    if (i === 1) assert.ok(data.markdown.includes('Revised.'));
    if (i === 2) assert.ok(data.markdown.endsWith('Replacement.\r\n\r\n## Comments\r\n\r\n## 执行摘要\r\nIgnored.\r\n\r\n' + notes));
    if (i === 3) assert.ok(data.markdown.includes('Ignored.\r\n\r\n### Ada — 2026-11-22T04:00:00.000Z\r\n\r\nReply.\r\n\r\n---'));
  }
});

test('broken boundaries preserve full source and stop unsafe writes', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  for (const suffix of [notes + '\n' + notes, notes.split('Why.')[0], notes.slice(4), notes + '\nTail', '~~~~\n' + notes]) {
    const raw = formal + suffix;
    const file = await put(root, 'views', 'spec.md', raw);
    const { data } = await call(tools, 'get', { ...viewTarget, view: 'working' }, root);
    assert.equal(data.view, 'full');
    assert.ok(data.reason);
    assert.equal(data.markdown, raw);
    const write = await call(tools, 'patch', { ...viewTarget, expectedDigest: data.digest, bodyDigest: data.digest, body: 'Lost.' }, root);
    assert.equal(write.status, 'rejected');
    assert.equal(await readFile(file, 'utf8'), raw);
  }
});

test('only explicit, versioned maintenance can replace or remove a complete appendix', async (t) => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const file = await put(root, 'views', 'spec.md', formal + notes);
  const digest = hash(formal + notes);
  const request = { ...viewTarget, expectedDigest: digest, bodyDigest: digest };
  const replacement = notes.replace('Why.', 'Decision.');
  for (const patch of [{ edits: [{ oldText: 'Why.', newText: 'X' }] }, { body: 'Bad\n\n' + replacement },
    { humanNotes: replacement, bodyDigest: undefined }, { humanNotes: 'broken' }, { comment: { author: 'A', text: '## Comments' } }]) {
    assert.equal((await call(tools, 'patch', { ...request, ...patch }, root)).status, 'rejected');
    assert.equal(await readFile(file, 'utf8'), formal + notes);
  }
  const saved = await call(tools, 'patch', { ...request, humanNotes: replacement }, root);
  assert.equal(saved.status, 'saved', JSON.stringify(saved));
  const read = await call(tools, 'get', { ...viewTarget, view: 'full' }, root);
  assert.equal(read.data.markdown.replace(/^Updated: .*\n/m, ''), formal + replacement);
  const changed = read.data.markdown.replace('Decision.', 'External.');
  await writeFile(file, changed);
  assert.equal((await call(tools, 'patch', { ...viewTarget, expectedDigest: read.data.digest, status: 'closed' }, root)).status, 'rejected');
  assert.equal(await readFile(file, 'utf8'), changed);
  const remove = await call(tools, 'patch', { ...viewTarget, expectedDigest: hash(changed), bodyDigest: hash(changed), humanNotes: '' }, root);
  assert.equal(remove.status, 'saved');
  assert.equal((await call(tools, 'get', viewTarget, root)).data.markdown.replace(/^Updated: .*\n/m, ''), formal);
});

test('issue_context exposes direct consumers across features, parent and stored summaries only', async t => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const args = { feature: 'api', kind: 'ticket', number: 1 };
  assert.equal((await call(tools, 'context', args)).data.reason, 'root_required');
  await put(root, 'api', 'spec.md', '# API\n\nStatus: open\n');
  await put(root, 'api', 'issues/01-base.md', validTask('01: Base') +
    '\n## 执行摘要\nStable API\n\n---\n<!-- matt:human-notes:start -->\n' +
    'private'.repeat(5000) + '\n<!-- matt:human-notes:end -->\n');
  await put(root, 'api', 'issues/02-ui.md', validTask('02: UI', '01'));
  await put(root, 'api', 'issues/03-more.md', validTask('03: More', '02'));
  await put(root, 'client', 'spec.md', '# Client\n\nStatus: open\nBlocked by: .scratch/api/issues/01-base.md\n');
  const result = await call(tools, 'context', args, root);
  const { items, scanComplete, truncated } = result.data;
  assert.equal(scanComplete, true);
  assert.equal(truncated, false);
  assert.equal(items.find(i => i.relations.includes('self')).summary, 'Stable API');
  assert.equal(items.find(i => i.relations.includes('parent')).relativePath, '.scratch/api/spec.md');
  assert.deepEqual(items.filter(i => i.relations.includes('dependent')).map(i => i.relativePath).sort(),
    ['.scratch/api/issues/02-ui.md', '.scratch/client/spec.md']);
  assert.doesNotMatch(JSON.stringify(result), /private|03-more|complete task description/);
  const reverse = await call(tools, 'context', { feature: 'client', kind: 'spec' }, root);
  assert.equal(reverse.data.items.find(i => i.relations.includes('prerequisite')).summary, 'Stable API');
});

test('issue_context distinguishes an independent ticket, incomplete coverage, ambiguous references and cycles', async t => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const query = number => call(tools, 'context', { feature: 'solo', kind: 'ticket', number }, root);
  await put(root, 'solo', 'issues/01-one.md', validTask('01: One'));
  const solo = (await query(1)).data;
  assert.equal(solo.scanComplete, true);
  assert.deepEqual(solo.items.map(i => i.relations), [['self']]);
  assert.equal(solo.items[0].readView, 'working');
  await put(root, 'solo', 'issues/01-one.md', validTask('01: One', '02, 03, 04'));
  await put(root, 'solo', 'issues/02-two.md', validTask('02: Two', '05'));
  await put(root, 'solo', 'issues/05-five.md', validTask('05: Five', '01'));
  await put(root, 'solo', 'issues/03-a.md', validTask('03: A'));
  await put(root, 'solo', 'issues/03-b.md', validTask('03: B'));
  assert.equal((await query(3)).data.reason, 'ambiguous');
  const data = (await query(1)).data;
  assert.equal(data.scanComplete, false);
  assert.equal(data.cycle, true);
  assert.ok(data.errors.some(e => e.reference === '03' && e.reason === 'ambiguous'));
  assert.ok(data.errors.some(e => e.reference === '04' && e.reason === 'missing'));
  assert.deepEqual(data.items.map(i => i.number).sort(), [1, 2, 5]);
});

test('issue_context locates explicit decision links without following examples, notes or external paths', async t => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  await put(root, 'design', 'map.md', '# Design\n\nStatus: open\n');
  await put(root, 'design', 'issues/01-choice.md', '# Choice\n\nType: grilling\nStatus: resolved\n');
  await put(root, 'app', 'spec.md', '# App\n\nStatus: open\n\n[choice](../design/issues/01-choice.md)\n' +
    '[ADR](../../docs/adr/0015-local-edit-fidelity.md#why)\n[external](https://example.org/docs/adr/other.md)\n' +
    '~~~\n[example](../../docs/adr/example.md)\n~~~\n\n---\n<!-- matt:human-notes:start -->\n' +
    '[hidden](../../docs/adr/hidden.md)\n<!-- matt:human-notes:end -->\n');
  const { data } = await call(tools, 'context', { feature: 'app', kind: 'spec' }, root);
  assert.deepEqual(data.decisions.map(d => d.relativePath).sort(), ['.scratch/design/issues/01-choice.md', 'docs/adr/0015-local-edit-fidelity.md']);
  assert.equal(data.items.find(i => i.relations.includes('decision')).status, 'resolved');
  assert.ok(data.decisions.every(d => d.source === '.scratch/app/spec.md'));
});

test('issue_context keeps the JSON budget and never falls back to full text on damaged notes', async t => {
  const root = await createWorkspace(t);
  const tools = makeTools();
  const query = maxChars => call(tools, 'context', { feature: 'long', kind: 'spec', maxChars }, root);
  await put(root, 'long', 'spec.md', '# Long\n\nStatus: open\n\n## 执行摘要\n' + '😀"'.repeat(2000));
  assert.equal((await query(100)).status, 'rejected');
  const small = await query(1024);
  assert.ok(JSON.stringify(small).length <= 1024);
  assert.equal(small.data.truncated, true);
  assert.equal(small.data.scanComplete, true);
  assert.equal(small.data.items[0].readView, 'summary');
  await put(root, 'long', 'spec.md', '# Long\n\nStatus: open\n\n## 执行摘要\nUncertain\n\n---\n<!-- matt:human-notes:start -->\nSecret\nBlocked by: other/spec.md');
  await put(root, 'other', 'spec.md', '# Other\n\nStatus: open\n');
  const damaged = await query(1024);
  assert.deepEqual(damaged.data.items.map(i => i.feature), ['long']);
  const reverse = await call(tools, 'context', { feature: 'other', kind: 'spec' }, root);
  assert.equal(reverse.data.scanComplete, false);
  assert.deepEqual(reverse.data.items.map(i => i.feature), ['other']);
  assert.equal(damaged.data.items[0].readView, 'full');
  assert.equal(damaged.data.scanComplete, false);
  assert.doesNotMatch(JSON.stringify(damaged), /Uncertain|Secret/);
});
