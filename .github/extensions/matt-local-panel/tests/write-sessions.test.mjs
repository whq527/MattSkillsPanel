import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const server = fileURLToPath(new URL('../mcp-server.mjs', import.meta.url));
const feature = 'sessions';
const ticket = number => ({ feature, kind: 'ticket', number });

async function workspace(t, count) {
  const root = await mkdtemp(path.join(tmpdir(), 'matt-session-'));
  const dir = path.join(root, '.scratch', feature);
  const clients = [];
  const log = [];
  t.after(async () => {
    await Promise.all(clients.map(stop => stop()));
    await rm(root, { recursive: true, force: true });
    t.diagnostic(log.map(e => e.actor + '/' + e.name + '[' + e.targets + ']' +
      (e.lost ? '(lost)' : '')).join(' '));
    t.diagnostic(JSON.stringify({ calls: log.length, bytes: log.reduce((n, e) => n + e.bytes, 0) }));
  });
  await mkdir(path.join(dir, 'issues'), { recursive: true });
  await writeFile(path.join(dir, 'spec.md'), '# Sessions\n\nStatus: open\n\nParent.\n');
  for (let n = 1; n <= count; n++) {
    await writeFile(path.join(dir, 'issues', '0' + n + '-task.md'),
      '# 0' + n + ': Task ' + n + '\n\nType: task\nStatus: ready-for-agent\nBlocked by: —\n\nPrivate body ' + n + '.\n');
  }

  // Each client owns a real stdio server. Requests on one connection are sequential.
  async function connect(actor) {
    const child = spawn(process.execPath, [server], { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
    const closed = once(child, 'close');
    const stop = async () => {
      if (child.exitCode == null && !child.killed) child.kill();
      await closed;
    };
    clients.push(stop);
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let id = 0;
    async function rpc(method, params, event) {
      const request = JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n';
      child.stdin.write(request);
      const { value, done } = await lines.next();
      assert.ok(!done, actor + ' disconnected unexpectedly');
      if (event) {
        event.bytes = Buffer.byteLength(request) + Buffer.byteLength(value) + 1;
        if (event.lost) {
          // Drop the complete frame before decoding it. No receipt reaches the caller.
          await stop();
          return;
        }
      }
      const response = JSON.parse(value);
      assert.equal(response.id, id);
      assert.ok(!response.error, value);
      return response.result;
    }
    await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: actor, version: '1' } });
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    return async (name, args, { lost = false, status = 'saved' } = {}) => {
      const targets = (args.items ?? [args]).map(item => item.number ?? item.requestId ?? '*');
      const event = { actor, name, targets, lost, bytes: 0 };
      log.push(event);
      const result = await rpc('tools/call', { name: 'issue_' + name, arguments: { root, ...args } }, event);
      if (lost) return;
      const raw = result.content[0].text;
      const receipt = JSON.parse(raw);
      assert.equal(receipt.status, status, raw);
      if (name === 'list' && args.compact) {
        assert.doesNotMatch(raw, /"body":|"markdown":|Private body/);
        assert.equal(receipt.data.scanComplete, true);
        assert.equal(receipt.data.nextCursor, null);
        assert.deepEqual(receipt.data.errors, []);
      }
      return receipt.data;
    };
  }
  return { connect, log, disk: row => readFile(path.join(root, row.relativePath), 'utf8') };
}

const list = client => client('list', { feature, kind: 'ticket', compact: true }).then(page => page.items);
const claim = row => ({
  ...ticket(row.number), expectedDigest: row.digest, requestId: 'claim-' + row.number,
  assignee: 'agent-' + row.number, status: 'in-progress',
});

// Test-only dispatch policy. The server supplies evidence, not a scheduler.
function verified(items, receipt, rows) {
  return items.filter(item => {
    const result = receipt?.items.find(r => r.requestId === item.requestId);
    const row = rows.find(r => r.number === item.number);
    return result?.execution === 'success' && row?.relativePath === result.relativePath &&
      row.digest === result.digestAfter && row.status === item.status && row.assignee === item.assignee &&
      row.recognition === '已识别' && !row.blocked;
  });
}

test('#13 verify before parallel dispatch, isolate writes and serialize dependency updates', async t => {
  const { connect, log, disk } = await workspace(t, 5);
  const main = await connect('main');
  const rows = await list(main);
  const items = rows.filter(r => r.number <= 3 && r.ticketType === 'task' && r.status === 'ready-for-agent' &&
    r.assignee === '未记录' && !r.blocked && r.recognition === '已识别').map(claim);
  const receipt = await main('patch_many', { items });
  const dispatched = verified(items, receipt, await list(main));
  assert.deepEqual(dispatched.map(i => i.number).sort(), [1, 2, 3]);
  t.diagnostic('claim and verify: ' + log.reduce((n, e) => n + e.bytes, 0) + ' JSON-RPC bytes');
  const workers = await Promise.all(dispatched.map(item => connect(item.assignee)));
  const reports = await Promise.all(dispatched.map(async ({ number }, i) => {
    const agent = workers[i];
    const before = await agent('get', ticket(number));
    await agent('patch', { ...ticket(number), expectedDigest: before.digest, status: 'done',
      comment: { author: dispatched[i].assignee, text: 'Finished ' + number } });
    const after = await agent('get', ticket(number));
    assert.ok(after.markdown.includes('Status: done') && after.markdown.includes('Finished ' + number));
    assert.equal(await disk(after), after.markdown);
    return number;
  }));
  for (const item of dispatched) {
    const events = log.filter(e => e.actor === item.assignee);
    assert.deepEqual(events.map(e => e.name), ['get', 'patch', 'get']);
    assert.ok(events.every(e => e.targets.length === 1 && e.targets[0] === item.number));
  }
  for (const n of [4, 5]) {
    const dependency = reports[n - 4];
    const related = await main('get', ticket(dependency));
    assert.match(related.markdown, /^Status: done$/m);
    const before = await main('get', ticket(n));
    await main('patch', { ...ticket(n), expectedDigest: before.digest, blockedBy: [dependency] });
    const after = await main('get', ticket(n));
    assert.ok(after.markdown.includes('Blocked by: 0' + dependency));
    assert.equal(await disk(after), after.markdown);
  }
  assert.deepEqual(log.slice(12).map(e => e.name), ['get', 'get', 'patch', 'get', 'get', 'get', 'patch', 'get']);
});

test('#13 withhold dispatch on competing claim, status drift and lost receipt', async t => {
  const { connect } = await workspace(t, 4);
  const main = await connect('main');
  const other = await connect('other');
  const rows = await list(main);
  const items = rows.filter(r => r.number <= 3).map(claim);
  async function change(number, fields) {
    const current = await other('get', ticket(number));
    await other('patch', { ...ticket(number), expectedDigest: current.digest, ...fields });
    const after = await other('get', ticket(number));
    assert.notEqual(after.digest, current.digest);
  }
  await change(1, { assignee: 'Other', status: 'in-progress' });
  const receipt = await main('patch_many', { items }, { status: 'partial' });
  await change(2, { status: 'done' });
  const current = await list(main);
  assert.equal(current.find(r => r.number === 1).assignee, 'Other');
  assert.equal(current.find(r => r.number === 2).status, 'done');
  assert.deepEqual(verified(items, receipt, current).map(i => i.number), [3]);
  const last = [claim(current.find(r => r.number === 4))];
  const lost = await main('patch_many', { items: last }, { lost: true });
  const fresh = await list(await connect('resume'));
  assert.equal(fresh.find(r => r.number === 4).assignee, last[0].assignee);
  assert.deepEqual(verified(last, lost, fresh), []);
});

test('#14 reconnect twice, recover ten dependencies and finish only the unsent source', async t => {
  const { connect, log, disk } = await workspace(t, 3);
  const start = await connect('start');
  const items = Array.from({ length: 10 }, (_, i) => ({
    feature, kind: 'ticket', requestId: 'r' + i, title: 'Target ' + i, ticketType: 'task',
    body: 'Target body ' + i + '.', ...(i ? { blockedBy: [{ requestId: 'r' + (i - 1) }] } : {}),
  }));
  await start('create_many', { items }, { lost: true });
  const verify = await connect('verify');
  const rows = await list(verify);
  assert.equal(rows.length, 13);
  const targets = items.map(item => {
    const matches = rows.filter(r => r.ticketType === item.ticketType && r.title === item.title);
    assert.equal(matches.length, 1);
    return ticket(matches[0].number);
  });
  const recovered = await verify('get_many', { items: targets });
  assert.equal(recovered.items.length, 10);
  for (const [i, row] of recovered.items.entries()) {
    const expected = i ? String(targets[i - 1].number).padStart(2, '0') : '—';
    const text = row.markdown.replaceAll('\r\n', '\n');
    assert.ok(text.includes('\nBlocked by: ' + expected + '\n'));
    assert.ok(text.endsWith('\n\n' + items[i].body + '\n'));
    assert.equal(await disk(row), row.markdown);
  }
  const authorized = new Set([1, 2, 3]);
  const sources = [];
  for (const n of authorized) {
    const before = await verify('get', ticket(n));
    sources.push({ ...ticket(n), requestId: 'source-' + n, expectedDigest: before.digest, bodyDigest: before.digest,
      edits: [{ oldText: 'Private body ' + n + '.', newText: 'Synced to ' + targets[n - 1].number + '.' }] });
  }
  const sent = sources.slice(0, 2);
  await verify('patch_many', { items: sent }, { lost: true });
  const resume = await connect('resume');
  const preserved = new Map();
  for (const source of sources) {
    const n = source.number;
    const current = await resume('get', ticket(n));
    assert.equal(await disk(current), current.markdown);
    if (current.body.includes(source.edits[0].newText)) {
      preserved.set(n, current.digest);
      continue;
    }
    // Only a known unsent request can be retried from the unchanged baseline.
    assert.ok(authorized.has(n) && !sent.includes(source));
    assert.equal(current.digest, source.expectedDigest);
    assert.deepEqual(current.blockedBy, []);
    await resume('patch', source);
  }
  assert.deepEqual([...preserved.keys()], [1, 2]);
  for (const source of sources) {
    const after = await resume('get', ticket(source.number));
    assert.equal(after.body.trim(), source.edits[0].newText);
    if (preserved.has(source.number)) assert.equal(after.digest, preserved.get(source.number));
    assert.equal(await disk(after), after.markdown);
  }
  assert.equal((await list(resume)).length, 13);
  assert.deepEqual(log.filter(e => /^(create|patch)/.test(e.name)).map(e => e.targets),
    [items.map(i => i.requestId), [1, 2], [3]]);
});

test('#14 compare comment evidence after disconnect without replay on ambiguity', async t => {
  const { connect, log, disk } = await workspace(t, 1);
  const start = await connect('start');
  const comment = { author: 'Agent', text: 'Confirmed  target.' };
  async function append(client, before, lost = false) {
    await client('patch', { ...ticket(1), expectedDigest: before.digest, comment }, { lost });
  }
  await append(start, await start('get', ticket(1)));
  const baseline = await start('get', ticket(1));
  await append(start, baseline, true);
  const resume = await connect('resume');
  const onceAdded = await resume('get', ticket(1));
  // A separate writer supplies a second match, never a recovery retry.
  const other = await connect('other');
  await append(other, await other('get', ticket(1)));
  const twiceAdded = await resume('get', ticket(1));
  const entries = row => row.markdown.replaceAll('\r\n', '\n').split('## Comments\n\n')[1].split(/^### /m).slice(1);
  function decision(before, after) {
    if (!before) return 'pause';
    const previous = entries(before);
    const current = entries(after);
    if (!previous.every((entry, i) => current[i] === entry)) return 'pause';
    const matches = current.slice(previous.length).filter(entry =>
      entry.startsWith(comment.author + ' — ') && entry.slice(entry.indexOf('\n\n') + 2) === comment.text + '\n\n');
    return matches.length === 1 ? 'verified' : 'pause';
  }
  assert.deepEqual([baseline, onceAdded, twiceAdded].map(r => entries(r).length), [1, 2, 3]);
  assert.equal(decision(baseline, baseline), 'pause');
  assert.equal(decision(undefined, onceAdded), 'pause');
  assert.equal(decision(baseline, onceAdded), 'verified');
  assert.equal(decision(baseline, twiceAdded), 'pause');
  assert.equal(await disk(twiceAdded), twiceAdded.markdown);
  assert.deepEqual(log.filter(e => e.actor === 'resume').map(e => e.name), ['get', 'get']);
});
