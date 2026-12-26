import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  SKILLS_DIRECTORY_ENV_VAR,
  headingsFrom,
  isSkillLanguage,
  loadSkillBody,
  loadSkillCatalog,
  probeSkillEnvironment,
  resolveSkillProbeDirectory,
  resolveInstalledSkillReference,
  stripFrontmatter,
} from '../skills.mjs';

test('Codex reference prefers the user agent skill then resolves Codex skill paths', async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'matt-codex-home '));
  t.after(() => rm(home, { recursive: true, force: true }));
  const agents = path.join(home, '.agents', 'skills', 'demo-skill');
  const codex = path.join(home, '.codex', 'skills', 'demo-skill');
  await mkdir(agents, { recursive: true });
  await mkdir(codex, { recursive: true });
  await writeFile(path.join(agents, 'SKILL.md'), 'agent');
  await writeFile(path.join(codex, 'SKILL.md'), 'codex');
  assert.equal(await resolveInstalledSkillReference('demo-skill', { homeDirectory: home, env: {} }),
    `[$demo-skill](<${path.join(agents, 'SKILL.md').replaceAll('\\', '/')}>)`);
  await rm(path.join(agents, 'SKILL.md'));
  assert.equal(await resolveInstalledSkillReference('demo-skill', { homeDirectory: home, env: {} }),
    `[$demo-skill](<${path.join(codex, 'SKILL.md').replaceAll('\\', '/')}>)`);
  assert.equal(await resolveInstalledSkillReference('missing', { homeDirectory: home, env: {} }), '$missing');
  const custom = path.join(home, 'custom');
  const mapped = path.join(custom, 'skills', 'demo-skill');
  const options = { homeDirectory: home, env: { CODEX_HOME: custom } };
  assert.equal(await resolveInstalledSkillReference('demo-skill', options), '$demo-skill');
  await mkdir(path.dirname(mapped), { recursive: true });
  await symlink(codex, mapped, 'junction');
  assert.equal(await resolveInstalledSkillReference('demo-skill', options),
    `[$demo-skill](<${path.join(mapped, 'SKILL.md').replaceAll('\\', '/')}>)`);
  await assert.rejects(resolveInstalledSkillReference('../other', options), /技能名无效/);
});

async function makeCatalog(t, skills, invocation = 'auto') {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'matt-skill-body-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(path.join(directory, 'skills', 'en'), { recursive: true });
  await mkdir(path.join(directory, 'skills', 'zh'), { recursive: true });
  await writeFile(path.join(directory, 'skills', 'index.json'), JSON.stringify({
    skills: skills.map((name) => ({ name, summary: '测试用短说明', invocation })),
  }));
  return directory;
}

test('passes each declared invocation through the skill catalog', async (t) => {
  const manualDirectory = await makeCatalog(t, ['manual-demo'], 'manual');
  const autoDirectory = await makeCatalog(t, ['auto-demo'], 'auto');

  assert.deepEqual(await loadSkillCatalog(manualDirectory), [
    {
      name: 'manual-demo',
      command: '/manual-demo',
      summary: '测试用短说明',
      invocation: 'manual',
    },
  ]);
  assert.deepEqual(await loadSkillCatalog(autoDirectory), [
    {
      name: 'auto-demo',
      command: '/auto-demo',
      summary: '测试用短说明',
      invocation: 'auto',
    },
  ]);
});

test('rejects a skill entry with no invocation instead of choosing a default', async (t) => {
  const directory = await makeCatalog(t, ['missing-invocation']);
  const catalogPath = path.join(directory, 'skills', 'index.json');
  const catalog = JSON.parse(await readFile(catalogPath, 'utf8'));
  delete catalog.skills[0].invocation;
  await writeFile(catalogPath, JSON.stringify(catalog));

  await assert.rejects(loadSkillCatalog(directory), (error) => {
    assert.match(error.message, /missing-invocation/, '错误信息指出是哪一项');
    assert.match(error.message, /缺少 invocation/, '明确说明缺少 invocation');
    assert.match(error.message, /manual/, '给出允许的取值');
    assert.match(error.message, /auto/, '给出允许的取值');
    return true;
  });
});

test('rejects invocation values outside the manual and auto domain', async (t) => {
  const directory = await makeCatalog(t, ['invalid-invocation']);
  const catalogPath = path.join(directory, 'skills', 'index.json');
  const catalog = JSON.parse(await readFile(catalogPath, 'utf8'));

  for (const invocation of ['active', 'passive', 'true', true, '']) {
    const invalidCatalog = {
      ...catalog,
      skills: [{ ...catalog.skills[0], invocation }],
    };
    await writeFile(catalogPath, JSON.stringify(invalidCatalog));

    await assert.rejects(loadSkillCatalog(directory), (error) => {
      assert.match(error.message, /invalid-invocation/, `错误信息指出是哪一项：${JSON.stringify(invocation)}`);
      assert.match(error.message, /invocation 无效/, `明确说明取值无效：${JSON.stringify(invocation)}`);
      assert.match(error.message, /manual/, '给出允许的取值');
      assert.match(error.message, /auto/, '给出允许的取值');
      return true;
    });
  }
});

test('bundled skills derive invocation from their source frontmatter', async () => {
  const directory = fileURLToPath(new URL('..', import.meta.url));
  const catalog = JSON.parse(await readFile(path.join(directory, 'skills', 'index.json'), 'utf8'));
  assert.equal(catalog.skills.length, 27);

  for (const entry of catalog.skills) {
    assert.deepEqual(Object.keys(entry), ['name', 'summary', 'invocation'], `${entry.name} 的目录键序固定`);
    assert.ok(['manual', 'auto'].includes(entry.invocation), `${entry.name} 的 invocation 只有 manual 与 auto 两值`);
    const source = await readFile(path.join(directory, 'skills', 'en', `${entry.name}.md`), 'utf8');
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(source)?.[1] ?? '';
    const modelInvocationDisabled = /^disable-model-invocation:[ \t]*true[ \t]*$/m.test(frontmatter.replace(/\r/g, ''));
    assert.equal(
      entry.invocation,
      modelInvocationDisabled ? 'manual' : 'auto',
      `${entry.name} 的 invocation 必须由源 frontmatter 的 disable-model-invocation 派生`,
    );
  }
});

test('strips only a leading frontmatter block', () => {
  const markdown = '---\nname: demo\n---\n\n# Title\n\n---\n\nBody\n';
  const body = stripFrontmatter(markdown);
  assert.ok(!body.startsWith('---'));
  assert.doesNotMatch(body, /name: demo/);
  assert.match(body, /# Title/);
  assert.match(body, /^---$/m, '正文里的分隔线保留');
});

test('leaves markdown without frontmatter untouched', () => {
  assert.equal(stripFrontmatter('# Title\n'), '# Title\n');
});

test('collects headings with unique anchors and ignores fenced code', () => {
  const markdown = [
    '---',
    'name: demo',
    '---',
    '# Top',
    '',
    '```',
    '## not a heading',
    '```',
    '## Rules',
    '## **Bold** heading',
    '## Rules',
    '#### Deep',
  ].join('\n');

  const headings = headingsFrom(markdown);
  assert.deepEqual(headings.map((item) => item.text), ['Top', 'Rules', '**Bold** heading', 'Rules', 'Deep']);
  assert.deepEqual(headings.map((item) => item.level), [1, 2, 2, 2, 4]);
  const ids = headings.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length, '重复标题也得到唯一锚点');
  assert.equal(ids[1], 'rules');
  assert.equal(ids[2], 'bold-heading');
  assert.equal(ids[3], 'rules-2');
  assert.doesNotMatch(ids.join(' '), /\*\*/, '锚点不保留行内标记');
});

test('keeps non-latin headings addressable', () => {
  const [heading] = headingsFrom('## 先规划，不要动手\n');
  assert.equal(heading.text, '先规划，不要动手');
  assert.match(heading.id, /^[\p{L}\p{N}-]+$/u);
  assert.ok(heading.id.includes('先规划'));
});

test('reports a missing language file without falling back to the other language', async (t) => {
  const directory = await makeCatalog(t, ['demo']);
  await writeFile(path.join(directory, 'skills', 'en', 'demo.md'), '# Demo\n\nEnglish body.\n');

  await assert.rejects(loadSkillBody(directory, 'demo', 'zh'), (error) => {
    assert.match(error.message, /中文/);
    assert.match(error.message, /读取失败/);
    assert.match(error.message, /另一种语言代替/);
    return true;
  });

  const english = await loadSkillBody(directory, 'demo', 'en');
  assert.equal(english.body, '# Demo\n\nEnglish body.');
  assert.equal(english.command, '/demo');
});

test('reports an empty body instead of rendering nothing', async (t) => {
  const directory = await makeCatalog(t, ['demo']);
  await writeFile(path.join(directory, 'skills', 'zh', 'demo.md'), '---\nname: demo\n---\n\n   \n');
  await assert.rejects(loadSkillBody(directory, 'demo', 'zh'), /内容为空/);
});

test('refuses names outside the catalog and unsupported languages', async (t) => {
  const directory = await makeCatalog(t, ['demo']);
  await writeFile(path.join(directory, 'skills', 'zh', 'demo.md'), '# 演示\n');
  await writeFile(path.join(directory, 'skills', 'zh', 'extra.md'), '# 未登记\n');

  await assert.rejects(loadSkillBody(directory, 'extra', 'zh'), /技能目录里没有 extra/);
  await assert.rejects(loadSkillBody(directory, '../server', 'zh'), /技能名无效/);
  await assert.rejects(loadSkillBody(directory, 'demo', 'fr'), /不支持的语言/);

  assert.equal(isSkillLanguage('zh'), true);
  assert.equal(isSkillLanguage('en'), true);
  assert.equal(isSkillLanguage('fr'), false);
});

test('every bundled heading is findable in its own body once stripped', async () => {
  const directory = fileURLToPath(new URL('..', import.meta.url));
  const catalog = JSON.parse(await readFile(path.join(directory, 'skills', 'index.json'), 'utf8'));

  for (const { name } of catalog.skills) {
    for (const lang of ['zh', 'en']) {
      const detail = await loadSkillBody(directory, name, lang);
      const bodyLines = detail.body.split(/\r?\n/).map((line) => line.trim());
      let cursor = 0;
      let inFence = false;
      let outsideFenceHeadings = 0;
      for (const line of bodyLines) {
        if (/^(```|~~~)/.test(line)) {
          inFence = !inFence;
          continue;
        }
        if (!inFence && /^#{1,6}\s/.test(line)) outsideFenceHeadings += 1;
      }
      assert.equal(detail.headings.length, outsideFenceHeadings,
        `${name}/${lang} 的章节数量与正文（代码块之外）标题数量一致`);
      for (const heading of detail.headings) {
        const marker = `${'#'.repeat(heading.level)} ${heading.text}`;
        const found = bodyLines.findIndex((line, position) => position >= cursor && line === marker);
        assert.ok(found >= 0, `${name}/${lang} 的标题 ${marker} 能在正文里按顺序找到`);
        cursor = found + 1;
      }
      assert.ok(detail.headings.length > 0 || !/^#{1,6}\s/m.test(detail.body),
        `${name}/${lang} 有正文标题时章节导航不为空`);
    }
  }
});

// 英文原文里的代码块与命令是可直接照抄的，中文版必须原样保留，不能被翻译。
test('keeps every code block identical between the Chinese and English bodies', async () => {
  const directory = fileURLToPath(new URL('..', import.meta.url));
  const catalog = JSON.parse(await readFile(path.join(directory, 'skills', 'index.json'), 'utf8'));

  const blocks = (body) => {
    const found = [];
    let buffer = null;
    for (const line of body.split(/\r?\n/)) {
      if (/^\s*(```|~~~)/.test(line)) {
        if (buffer) { found.push(buffer.join('\n')); buffer = null; } else buffer = [];
        continue;
      }
      if (buffer) buffer.push(line);
    }
    return found;
  };

  for (const { name } of catalog.skills) {
    const [zh, en] = await Promise.all([
      loadSkillBody(directory, name, 'zh'),
      loadSkillBody(directory, name, 'en'),
    ]);
    assert.deepEqual(blocks(zh.body), blocks(en.body), `${name} 的代码块与英文原文逐字一致`);
  }
});

// 章节锚点由服务端派生、渲染时按顺序对齐；两侧正则必须从同一行取到同样的层级与文本。
test('server and renderer agree on every bundled heading line', async () => {
  const directory = fileURLToPath(new URL('..', import.meta.url));
  const catalog = JSON.parse(await readFile(path.join(directory, 'skills', 'index.json'), 'utf8'));
  const serverHeading = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
  const rendererHeading = /^(#{1,6})[ \t]+(.+)$/;

  for (const { name } of catalog.skills) {
    for (const lang of ['zh', 'en']) {
      const detail = await loadSkillBody(directory, name, lang);
      const lines = detail.body.split(/\r?\n/).map((line) => line.trim());
      for (const heading of detail.headings) {
        const line = lines.find((candidate) => {
          const parsed = serverHeading.exec(candidate);
          return parsed && parsed[1].length === heading.level && parsed[2].trim() === heading.text;
        });
        assert.ok(line, `${name}/${lang} 的标题 ${heading.text} 能在正文里找到`);
        const parsed = rendererHeading.exec(line);
        assert.ok(parsed, `${name}/${lang} 的标题行能被渲染器识别`);
        assert.equal(parsed[1].length, heading.level, `${name}/${lang} 层级一致`);
        assert.equal(parsed[2].trim().replace(/[ \t]*#*[ \t]*$/, ''), heading.text, `${name}/${lang} 文本一致`);
      }
    }
  }
});

// 译文基线：每篇 zh 快照记录它对齐的英文版本指纹（en 全文 LF 归一化后的 sha256）。
async function readBundledPairs() {
  const directory = fileURLToPath(new URL('..', import.meta.url));
  const catalog = JSON.parse(await readFile(path.join(directory, 'skills', 'index.json'), 'utf8'));
  const pairs = [];
  for (const { name } of catalog.skills) {
    const [en, zh] = await Promise.all([
      readFile(path.join(directory, 'skills', 'en', `${name}.md`), 'utf8'),
      readFile(path.join(directory, 'skills', 'zh', `${name}.md`), 'utf8'),
    ]);
    pairs.push({ name, en, zh });
  }
  return pairs;
}

test('every Chinese snapshot records the sha256 of the English snapshot it aligns to', async () => {
  for (const { name, en, zh } of await readBundledPairs()) {
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(zh)?.[1] ?? '';
    const match = /^aligned-en-sha:[ \t]*(\S*)[ \t]*$/m.exec(frontmatter.replace(/\r/g, ''));
    assert.ok(match, `${name} (zh) 缺少 aligned-en-sha 基线`);
    assert.match(match[1], /^[0-9a-f]{64}$/, `${name} (zh) 的 aligned-en-sha 必须是 64 位小写 hex`);
    const expected = createHash('sha256').update(en.replace(/\r\n/g, '\n')).digest('hex');
    assert.equal(match[1], expected, `${name} (zh) 的基线与当前 en 快照不符：en 已变更，需重译并更新基线`);
    assert.ok(!/^aligned-en-sha:/m.test(en), `${name} (en) 快照不应带基线字段`);
  }
});

test('heading level sequence is identical between the Chinese and English snapshots', async () => {
  for (const { name, en, zh } of await readBundledPairs()) {
    const levels = (text) => headingsFrom(text).map((item) => item.level);
    assert.deepEqual(levels(zh), levels(en), `${name} (zh vs en) 标题层级序列必须逐位一致`);
  }
});

test('resolves the skill probe directory explicitly, then only for the plugin host, otherwise unknown', () => {
  const home = path.join(os.tmpdir(), 'matt-skill-probe-home');
  const explicitDirectory = path.join(os.tmpdir(), 'matt-skill-probe-explicit');
  const envDirectory = path.join(os.tmpdir(), 'matt-skill-probe-env');

  assert.deepEqual(
    resolveSkillProbeDirectory({ env: {}, pluginHost: false, homeDirectory: home }),
    { directory: null, provenance: 'unknown' },
    '没有显式目录且不是插件宿主时不猜目录',
  );
  assert.deepEqual(
    resolveSkillProbeDirectory({ env: {}, pluginHost: true, homeDirectory: home }),
    { directory: path.join(home, '.gemini', 'config', 'skills'), provenance: 'host-default' },
    '只有插件宿主采用宿主默认目录',
  );
  assert.deepEqual(
    resolveSkillProbeDirectory({
      env: {}, explicitDirectory, pluginHost: true, homeDirectory: home,
    }),
    { directory: path.resolve(explicitDirectory), provenance: 'explicit' },
    '调用方注入的探测目录压过宿主默认',
  );
  assert.deepEqual(
    resolveSkillProbeDirectory({
      env: { [SKILLS_DIRECTORY_ENV_VAR]: `  ${envDirectory}  ` },
      explicitDirectory,
      pluginHost: true,
      homeDirectory: home,
    }),
    { directory: path.resolve(envDirectory), provenance: 'explicit' },
    '环境变量是最高优先级的显式目录',
  );
  assert.deepEqual(
    resolveSkillProbeDirectory({
      env: { [SKILLS_DIRECTORY_ENV_VAR]: '   ' },
      pluginHost: false,
      homeDirectory: home,
    }),
    { directory: null, provenance: 'unknown' },
    '空白环境变量视为未配置',
  );
});

test('probes installed skills from directory names only and reports unreadable or unknown as null', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'matt-skill-probe-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(path.join(directory, 'to-tickets'));
  await mkdir(path.join(directory, 'find-skills'));
  await writeFile(path.join(directory, 'ask-matt'), '同名普通文件不算已装');

  const names = ['to-tickets', 'ask-matt', 'implement'];
  assert.deepEqual(
    await probeSkillEnvironment({ env: {}, explicitDirectory: directory, names }),
    {
      skillsDirectory: path.resolve(directory),
      provenance: 'explicit',
      installed: { 'to-tickets': true, 'ask-matt': false, implement: false },
    },
    '只按目录名判定，且 installed 只包含传入的 27 个名字',
  );

  const unreadable = await probeSkillEnvironment({
    env: {}, explicitDirectory: path.join(directory, 'missing'), names,
  });
  assert.equal(unreadable.provenance, 'explicit');
  assert.equal(unreadable.skillsDirectory, path.resolve(directory, 'missing'));
  assert.equal(unreadable.installed, null, '读不到的目录是未知，而不是全未装');

  assert.deepEqual(
    await probeSkillEnvironment({ env: {}, pluginHost: false, names }),
    { skillsDirectory: null, provenance: 'unknown', installed: null },
    '未配置且非插件宿主时整体未知',
  );

  const fromEnv = await probeSkillEnvironment({
    env: { [SKILLS_DIRECTORY_ENV_VAR]: ` ${directory} ` },
    pluginHost: true,
    names,
  });
  assert.equal(fromEnv.provenance, 'explicit');
  assert.equal(fromEnv.installed['to-tickets'], true);
});
