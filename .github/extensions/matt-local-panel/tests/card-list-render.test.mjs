import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.className = '';
    this.textContent = '';
    this.hidden = false;
    this.classList = { add: (name) => { this.className = `${this.className} ${name}`.trim(); } };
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

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));
const clientSource = await readFile(path.join(extensionDirectory, 'client.js'), 'utf8');
const slice = (name, nextName) => clientSource.slice(
  clientSource.indexOf(`function ${name}`),
  clientSource.indexOf(`function ${nextName}`),
);
const { appendObjectGroups } = new Function(
  'makeIcon',
  `${slice('makeElement', 'promptTemplateIsDirty')}\n`
  + `${slice('appendObjectGroups', 'renderList')}\n`
  + 'return { appendObjectGroups };',
)((name) => {
  const icon = new FakeElement('span');
  icon.attributes.icon = name;
  return icon;
});

function collect(node, predicate, found = []) {
  if (predicate(node)) found.push(node);
  for (const child of node.children) collect(child, predicate, found);
  return found;
}

test('renders a dual-parent folder with tiered children and one collapse key', () => {
  const key = 'feature:deploy';
  const parentStack = [
    { parent: { id: 'spec', title: '部署规格' }, matched: true },
    { parent: { id: 'map', title: '部署地图' }, matched: false },
  ];
  const implementation = [{ id: 'task-2' }, { id: 'task-10' }];
  const decision = [{ id: 'research-1' }];
  const group = {
    key,
    featureName: 'deploy',
    virtual: false,
    parents: parentStack,
    childTiers: [
      { key: 'implementation', label: '实施票', children: implementation },
      { key: 'decision', label: '决策票', children: decision },
    ],
    children: [...implementation, ...decision],
    totalChildCount: 3,
  };
  const createCard = (item, child = false) => {
    const card = new FakeElement('article');
    card.dataset.objectId = item.id;
    card.dataset.child = String(child);
    card.dataset.parent = String(!child);
    return card;
  };

  for (const collapsed of [false, true]) {
    const host = new FakeElement('div');
    appendObjectGroups(host, [group], createCard, (candidate) => collapsed && candidate === key);

    const section = host.children[0];
    assert.equal(section.dataset.groupKey, key);
    const collapseButton = collect(section, (node) => node.className === 'collapse-button')[0];
    assert.equal(collapseButton.dataset.collapseParent, key);
    assert.equal(collapseButton.attributes['aria-controls'], `children-${key}`);
    assert.equal(collapseButton.attributes['aria-expanded'], String(!collapsed));

    const renderedParents = collect(section, (node) => node.dataset.parent === 'true')
      .map((node) => node.dataset.objectId);
    assert.deepEqual(renderedParents, ['spec', 'map']);

    const childList = collect(section, (node) => node.className === 'child-list')[0];
    assert.equal(childList.id, `children-${key}`);
    assert.equal(childList.hidden, collapsed);
    assert.deepEqual(
      collect(childList, (node) => node.dataset.child === 'true').map((node) => node.dataset.objectId),
      ['task-2', 'task-10', 'research-1'],
    );
    assert.deepEqual(
      collect(childList, (node) => typeof node.dataset.childTier === 'string').map((node) => node.dataset.childTier),
      ['implementation', 'decision'],
    );
  }
});
