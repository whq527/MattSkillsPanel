import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadSkillBody } from '../skills.mjs';
import { splitTextByTerms as splitSearchSegments } from '../markdown-highlight.mjs';

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));

// 只实现 renderMarkdown 用到的那几个 DOM API：够核对结构与文本，不为测试引入浏览器引擎。
class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.className = '';
    this.textContent = '';
    this.listeners = {};
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }

  append(...children) {
    for (const child of children) this.appendChild(child);
  }

  replaceChildren(...children) {
    this.children = [];
    for (const child of children) this.appendChild(child);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name.startsWith('data-')) {
      this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = String(value);
    }
  }

  addEventListener(type, listener) {
    this.listeners[type] = listener;
  }

  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
}

globalThis.document = {
  createElement: (tagName) => new FakeElement(tagName),
  createTextNode: (text) => {
    const node = new FakeElement('#text');
    node.textContent = text;
    return node;
  },
};

const clientSource = await readFile(path.join(extensionDirectory, 'client.js'), 'utf8');
const slice = (name, nextName) => clientSource.slice(
  clientSource.indexOf(`function ${name}`),
  clientSource.indexOf(`function ${nextName}`),
);
// client.js 是给浏览器用的脚本，不能直接 import；只抽取渲染用到的函数来验证行为。
// 行内文本的切分来自独立模块，这里以同名参数注入，避免把整个模块图拖进测试。
const { renderMarkdown } = new Function(
  'splitSearchSegments',
  `${slice('makeElement', 'promptTemplateIsDirty')}\n`
  + `${slice('appendTokenText', 'renderInline')}\n`
  + `${slice('renderInline', 'renderPreviewSearchHighlight')}\n`
  + 'return { renderMarkdown };',
)(splitSearchSegments);

function render(markdown, headings = null) {
  const host = new FakeElement('div');
  renderMarkdown(host, markdown, headings);
  return host;
}

function skillListRenderer(target) {
  return new Function(
    'skillList',
    'openSkillDetail',
    'copySkillCommand',
    `${slice('makeElement', 'renderPromptTemplateList')}\nreturn { renderSkillList };`,
  )(target, () => {}, () => {}).renderSkillList;
}

function collect(node, predicate, found = []) {
  if (predicate(node)) found.push(node);
  for (const child of node.children ?? []) collect(child, predicate, found);
  return found;
}

function text(node) {
  return node.textContent + (node.children ?? []).map((child) => text(child)).join('');
}

test('renders every bundled skill body with anchors matching the served headings', async () => {
  const catalog = JSON.parse(await readFile(path.join(extensionDirectory, 'skills', 'index.json'), 'utf8'));
  assert.equal(catalog.skills.length, 27);

  for (const { name } of catalog.skills) {
    for (const lang of ['zh', 'en']) {
      const detail = await loadSkillBody(extensionDirectory, name, lang);
      const host = render(detail.body, detail.headings);

      assert.ok(host.children.length > 0, `${name}/${lang} 渲染出内容`);
      const anchors = collect(host, (node) => typeof node.dataset?.skillHeading === 'string')
        .map((node) => node.dataset.skillHeading);
      assert.deepEqual(anchors, detail.headings.map((heading) => heading.id),
        `${name}/${lang} 每个章节标题都带上了服务端派生的锚点`);

      const headingNodes = collect(host, (node) => /^H[1-6]$/.test(node.tagName));
      assert.equal(headingNodes.length, detail.headings.length,
        `${name}/${lang} 标题层级数量与章节一致`);
      for (const [index, node] of headingNodes.entries()) {
        const heading = detail.headings[index];
        assert.equal(Number(node.tagName.slice(1)), heading.level, `${name}/${lang} 第 ${index + 1} 个标题层级`);
        assert.equal(node.id, heading.id);
      }
    }
  }
});

test('keeps raw HTML inert and preserves list and code structure', () => {
  const markdown = [
    '## Section',
    '',
    'Text with <script>alert(1)</script> and <img src=x onerror=alert(1)> inline.',
    '',
    '1. first',
    '   - nested a',
    '   - nested b',
    '2. second',
    '',
    '```js',
    'const value = "<b>not markup</b>";',
    '```',
    '',
    '| a | b |',
    '| --- | --- |',
    '| 1 | 2 |',
  ].join('\n');

  const host = render(markdown);

  // 原始 HTML 只能作为文本出现，绝不会变成元素。
  assert.equal(collect(host, (node) => node.tagName === 'SCRIPT').length, 0);
  assert.equal(collect(host, (node) => node.tagName === 'IMG').length, 0);
  assert.match(text(host), /<script>alert\(1\)<\/script>/, '原始 HTML 按字面文本呈现');

  const ordered = collect(host, (node) => node.tagName === 'OL');
  assert.equal(ordered.length, 1);
  assert.equal(ordered[0].children.length, 2, '有序列表保留两项');
  const nested = collect(ordered[0], (node) => node.tagName === 'UL');
  assert.equal(nested.length, 1, '缩进项成为子列表');
  assert.equal(nested[0].children.length, 2, '子列表保留两项');

  const code = collect(host, (node) => node.tagName === 'CODE');
  assert.ok(code.some((node) => text(node).includes('<b>not markup</b>')), '代码块内容按文本保留');
  assert.equal(collect(host, (node) => node.tagName === 'TABLE').length, 1, '表格渲染为表格节点');
});

test('renders without anchors when no headings are supplied', () => {
  const host = render('# Title\n\nBody\n');
  assert.equal(collect(host, (node) => typeof node.dataset?.skillHeading === 'string').length, 0);
  assert.equal(collect(host, (node) => node.tagName === 'H1').length, 1);
});

test('renders the invocation and installed badges in the command column immediately after each skill command', () => {
  const skillList = new FakeElement('ul');
  const renderSkillList = skillListRenderer(skillList);
  const skills = [
    {
      name: 'manual-demo',
      command: '/manual-demo',
      summary: '只能由人调用',
      invocation: 'manual',
    },
    {
      name: 'auto-demo',
      command: '/auto-demo',
      summary: '模型可自行触发',
      invocation: 'auto',
    },
  ];
  const expectedLabels = ['主动', '被动'];
  const environment = {
    skillsDirectory: '/tmp/skills',
    provenance: 'explicit',
    installed: { 'manual-demo': true, 'auto-demo': false },
  };

  renderSkillList(skills, environment);

  assert.equal(skillList.children.length, skills.length);
  for (const [index, skill] of skills.entries()) {
    const row = skillList.children[index];
    assert.deepEqual(
      row.children.map((child) => child.className),
      ['skill-command-group', 'skill-summary', 'skill-actions'],
      `${skill.name} 仍按命令、短说明、操作的顺序排列`,
    );

    const [command, invocationBadge, installedBadge] = row.children[0].children;
    assert.equal(command.className, 'skill-command');
    assert.equal(command.textContent, skill.command);
    assert.equal(invocationBadge.textContent, expectedLabels[index], `${skill.name} 的调用方式文案`);
    assert.deepEqual(
      invocationBadge.className.split(/\s+/),
      ['status-chip', skill.invocation === 'manual' ? 'tone-active' : 'tone-neutral'],
      `${skill.name} 复用既有状态簇与色阶`,
    );
    assert.equal(
      installedBadge.textContent,
      index === 0 ? '已装' : '未装',
      `${skill.name} 的环境徽章文案只说装没装，不说启用`,
    );
    assert.deepEqual(
      installedBadge.className.split(/\s+/),
      ['status-chip', index === 0 ? 'tone-complete' : 'tone-neutral'],
      `${skill.name} 的环境徽章也复用既有状态簇与色阶`,
    );
    assert.equal(row.children[1].textContent, skill.summary);
    assert.deepEqual(
      row.children[2].children.map((button) => button.textContent),
      ['详情', '加载'],
      `${skill.name} 的操作顺序不变`,
    );
  }
});

test('renders no environment badge when installed is null, while invocation badges and actions stay unchanged', () => {
  const skillList = new FakeElement('ul');
  const renderSkillList = skillListRenderer(skillList);
  const skills = [
    { name: 'manual-demo', command: '/manual-demo', summary: '只能由人调用', invocation: 'manual' },
    { name: 'auto-demo', command: '/auto-demo', summary: '模型可自行触发', invocation: 'auto' },
  ];

  renderSkillList(skills, { skillsDirectory: null, provenance: 'unknown', installed: null });

  assert.equal(skillList.children.length, skills.length);
  for (const [index, skill] of skills.entries()) {
    const row = skillList.children[index];
    assert.deepEqual(
      row.children.map((child) => child.className),
      ['skill-command-group', 'skill-summary', 'skill-actions'],
      `${skill.name} 的行结构不变`,
    );
    assert.deepEqual(
      row.children[0].children.map((child) => child.textContent),
      [skill.command, index === 0 ? '主动' : '被动'],
      `${skill.name} 未知时仍显示命令与主动/被动徽章，但不渲染任何环境徽章`,
    );
    assert.equal(
      collect(row, (node) => ['已装', '未装', '本机已装', '本机未装'].includes(node.textContent)).length,
      0,
      `${skill.name} 未知时不渲染环境徽章，也不把未知说成未装`,
    );
    assert.doesNotMatch(text(row), /启用/, `${skill.name} 不使用宿主行为的「启用」措辞`);
    assert.deepEqual(
      row.children[2].children.map((button) => button.textContent),
      ['详情', '加载'],
      `${skill.name} 的操作顺序不变`,
    );
  }
});
