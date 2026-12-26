import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const EXTENSION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const clientSource = await readFile(path.join(EXTENSION_DIR, 'client.js'), 'utf8');

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.className = '';
    this.textContent = '';
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
}

globalThis.document = { createElement: (tagName) => new FakeElement(tagName) };

function sliceFunction(source, name, nextName) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `client.js 缺少 function ${name}`);
  const end = source.indexOf(`function ${nextName}(`, start + 1);
  assert.ok(end > start, `client.js 中 function ${name} 之后缺少 function ${nextName}`);
  return source.slice(start, end);
}

const { makeGitDirLabel, makeGitOldPathLabel } = new Function(
  `${sliceFunction(clientSource, 'makeElement', 'promptTemplateIsDirty')}\n`
  + `${sliceFunction(clientSource, 'makeGitDirLabel', 'makeGitOldPathLabel')}\n`
  + `${sliceFunction(clientSource, 'makeGitOldPathLabel', 'renderGitUncommittedListBody')}\n`
  + 'return { makeGitDirLabel, makeGitOldPathLabel };',
)();

test('Git directory prefix is an isolated LTR label inside the RTL left-truncation container', () => {
  const dir = '.scratch/panel-compact-navigation/issues/';
  const label = makeGitDirLabel(dir);

  assert.equal(label.tagName, 'BDI');
  assert.equal(label.className, 'gx-dir');
  assert.equal(label.textContent, '', '外层容器不能直接承载路径文本，否则 RTL 会把首尾的中性字符换位');
  assert.equal(label.children.length, 1);

  const text = label.children[0];
  assert.equal(text.tagName, 'BDI');
  assert.equal(text.attributes.dir, 'ltr');
  assert.equal(text.textContent, dir);
});

test('Git oldPath label is isolated LTR so leading dots and slashes keep their positions', () => {
  const oldPath = '.scratch/panel-compact-navigation/issues/03-old.md';
  const label = makeGitOldPathLabel(oldPath);

  assert.equal(label.tagName, 'SPAN');
  assert.equal(label.className, 'gx-orig');
  assert.equal(label.textContent, '');
  assert.equal(label.children.length, 1);

  const text = label.children[0];
  assert.equal(text.tagName, 'BDI');
  assert.equal(text.attributes.dir, 'ltr');
  assert.equal(text.textContent, `← ${oldPath}`);
});

test('all Git directory and old-path render sites go through the isolated LTR label helpers', () => {
  assert.doesNotMatch(clientSource, /makeElement\(\s*'bdi'\s*,\s*'gx-dir'\s*,/);
  assert.doesNotMatch(clientSource, /makeElement\(\s*'span'\s*,\s*'gx-orig'\s*,/);
  assert.equal((clientSource.match(/(?<!function )makeGitDirLabel\(dir\)/g) || []).length, 4);
  assert.match(clientSource, /makeGitOldPathLabel\(entry\.oldPath\)/);
  assert.match(clientSource, /makeGitOldPathLabel\(file\.oldPath\)/);
});
