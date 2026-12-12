import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPanelServer } from '../server.mjs';
import { DEFAULT_UI_PREFERENCES, UI_PREFERENCES_FILENAME } from '../ui-preferences.mjs';

async function createDataDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'matt-prefs-endpoint-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function getPreferences(panel) {
  return fetch(`${new URL(panel.url).origin}/api/preferences`);
}

async function postPreferences(panel, body) {
  const origin = new URL(panel.url).origin;
  return fetch(`${origin}/api/preferences`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('preferences endpoints read and persist partial updates through ui-preferences.json', async (t) => {
  const dataDirectory = await createDataDir(t);
  const panel = await createPanelServer({ dataDirectory });
  t.after(() => panel.close());

  const initial = await getPreferences(panel);
  assert.equal(initial.status, 200);
  assert.deepEqual(await initial.json(), DEFAULT_UI_PREFERENCES);

  const saved = await postPreferences(panel, { theme: 'dark', baseFontSize: 16 });
  assert.equal(saved.status, 200);
  const expected = { ...DEFAULT_UI_PREFERENCES, theme: 'dark', baseFontSize: 16 };
  assert.deepEqual(await saved.json(), expected);

  const preferencesPath = path.join(dataDirectory, UI_PREFERENCES_FILENAME);
  assert.deepEqual(JSON.parse(await readFile(preferencesPath, 'utf8')), expected);
  assert.deepEqual(await (await getPreferences(panel)).json(), expected);
  // 原子写盘后不留临时文件。
  const leftovers = (await readdir(dataDirectory)).filter((name) => name.endsWith('.tmp'));
  assert.deepEqual(leftovers, []);

  const partial = await postPreferences(panel, { cardLabelFontSize: 12 });
  assert.deepEqual(await partial.json(), { ...expected, cardLabelFontSize: 12 });
});

test('preferences POST rejects invalid patches with the existing Chinese messages and leaves the file untouched', async (t) => {
  const dataDirectory = await createDataDir(t);
  const panel = await createPanelServer({ dataDirectory });
  t.after(() => panel.close());
  await postPreferences(panel, { theme: 'light' });

  const preferencesPath = path.join(dataDirectory, UI_PREFERENCES_FILENAME);
  const before = await readFile(preferencesPath, 'utf8');

  const cases = [
    [{ theme: 'sepia' }, /外观风格只支持跟随系统（system）、亮色（light）或暗色（dark）/],
    [{ baseFontSize: 99 }, /整体文字字号必须是 12–20 px 的整数/],
    [{ cardTitleFontSize: 13.5 }, /卡片标题字号必须是 11–20 px 的整数/],
    [{ cardLabelFontSize: 4 }, /卡片标签字号必须是 9–16 px 的整数/],
    [{ unknownKey: 1 }, /包含不支持的界面偏好字段：unknownKey/],
  ];
  for (const [patch, pattern] of cases) {
    const response = await postPreferences(panel, patch);
    assert.equal(response.status, 400, JSON.stringify(patch));
    assert.match((await response.json()).error, pattern);
  }
  assert.equal(await readFile(preferencesPath, 'utf8'), before);

  const foreign = await fetch(`${new URL(panel.url).origin}/api/preferences`, {
    method: 'POST',
    headers: { origin: 'http://evil.example', 'content-type': 'application/json' },
    body: JSON.stringify({ theme: 'dark' }),
  });
  assert.equal(foreign.status, 403);
});

test('preferences survive a server restart on a different port', async (t) => {
  const dataDirectory = await createDataDir(t);
  const first = await createPanelServer({ dataDirectory });
  const firstPort = new URL(first.url).port;
  await postPreferences(first, { theme: 'dark', cardTitleFontSize: 16 });
  await first.close();

  const second = await createPanelServer({ dataDirectory });
  t.after(() => second.close());
  assert.notEqual(new URL(second.url).port, firstPort);
  assert.deepEqual(await (await getPreferences(second)).json(), {
    ...DEFAULT_UI_PREFERENCES,
    theme: 'dark',
    cardTitleFontSize: 16,
  });
});
