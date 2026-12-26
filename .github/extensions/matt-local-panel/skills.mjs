import { access, constants, readdir, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

export const SKILL_CATALOG_FILENAME = 'skills/index.json';
// 双语正文与目录分开存放：目录只给列表用的短说明，正文按语言各存一份原文快照。
export const SKILL_LANGUAGES = Object.freeze(['zh', 'en']);
export const SKILL_LANGUAGE_LABELS = Object.freeze({ zh: '中文', en: '英文原文' });
export const SKILLS_DIRECTORY_ENV_VAR = 'MATT_PANEL_SKILLS_DIR';
const SKILL_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SKILL_INVOCATION_VALUES = new Set(['manual', 'auto']);
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;
const HOST_DEFAULT_SKILLS_SEGMENTS = Object.freeze(['.gemini', 'config', 'skills']);

export async function resolveInstalledSkillReference(name, { env = process.env, homeDirectory = os.homedir() } = {}) {
  if (typeof name !== 'string' || !SKILL_NAME_PATTERN.test(name)) throw new TypeError('技能名无效。');
  const codexHome = typeof env?.CODEX_HOME === 'string' && env.CODEX_HOME.trim()
    ? path.resolve(env.CODEX_HOME.trim()) : path.join(homeDirectory, '.codex');
  const candidates = [
    path.join(homeDirectory, '.agents', 'skills', name, 'SKILL.md'),
    path.join(codexHome, 'skills', name, 'SKILL.md'),
  ];
  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (info.isFile()) {
        await access(candidate, constants.R_OK);
        const referencePath = candidate.replaceAll('\\', '/');
        const target = /[\s()]/.test(referencePath) ? `<${referencePath}>` : referencePath;
        return `[$${name}](${target})`;
      }
    } catch { /* 不可用时检查下一个固定目录。 */ }
  }
  return `$${name}`;
}

// 技能目录只描述随扩展发布的 Matt Pocock 技能集：不读取用户级技能目录的正文，
// 仅在请求时读取目录名清单，以回答「本机是否安装」（ADR 0005 的收窄口径，见 ADR 0007）。
export async function loadSkillCatalog(directory) {
  const filePath = path.join(directory, SKILL_CATALOG_FILENAME);
  let contents;
  try {
    contents = await readFile(filePath, 'utf8');
  } catch (error) {
    const detail = error.code === 'ENOENT' ? '文件不存在' : error.message;
    throw new Error(`技能目录 ${SKILL_CATALOG_FILENAME} 读取失败：${detail}`, { cause: error });
  }

  let parsed;
  try {
    parsed = JSON.parse(contents);
  } catch (error) {
    throw new Error(`技能目录 ${SKILL_CATALOG_FILENAME} 不是有效 JSON：${error.message}`, { cause: error });
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.skills) || !parsed.skills.length) {
    throw new Error(`技能目录 ${SKILL_CATALOG_FILENAME} 格式无效：缺少非空 skills 数组。`);
  }

  const seen = new Set();
  const skills = parsed.skills.map((entry, index) => {
    const name = entry?.name;
    if (typeof name !== 'string' || !SKILL_NAME_PATTERN.test(name)) {
      throw new Error(`技能目录第 ${index + 1} 项的名称无效；期望小写短横线形式的技能名。`);
    }
    if (seen.has(name)) throw new Error(`技能目录存在重复技能名：${name}`);
    seen.add(name);
    const summary = entry?.summary;
    if (typeof summary !== 'string' || !summary.trim()) {
      throw new Error(`技能目录 ${name} 缺少中文短说明。`);
    }
    const invocation = entry.invocation;
    if (invocation === undefined) {
      throw new Error(`技能目录 ${name} 缺少 invocation；只能是 manual 或 auto。`);
    }
    if (!SKILL_INVOCATION_VALUES.has(invocation)) {
      throw new Error(`技能目录 ${name} 的 invocation 无效：${JSON.stringify(invocation)}；只能是 manual 或 auto。`);
    }
    return { name, command: `/${name}`, summary: summary.trim(), invocation };
  });
  return skills;
}

function normalizeExplicitProbeDirectory(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError('skillProbeDirectory 必须是非空路径字符串。');
  }
  return value.trim();
}

// 探测目录三级解析，不猜：显式（环境变量 > 调用方注入）→ 仅插件宿主的默认目录 → 未知。
export function resolveSkillProbeDirectory({
  env = process.env,
  explicitDirectory,
  pluginHost = false,
  homeDirectory = os.homedir(),
} = {}) {
  const rawEnv = env && typeof env === 'object' ? env[SKILLS_DIRECTORY_ENV_VAR] : undefined;
  const envDirectory = typeof rawEnv === 'string' && rawEnv.trim() ? rawEnv.trim() : null;
  if (envDirectory) return { directory: path.resolve(envDirectory), provenance: 'explicit' };

  const explicit = normalizeExplicitProbeDirectory(explicitDirectory);
  if (explicit) return { directory: path.resolve(explicit), provenance: 'explicit' };

  if (pluginHost) {
    return {
      directory: path.resolve(homeDirectory, ...HOST_DEFAULT_SKILLS_SEGMENTS),
      provenance: 'host-default',
    };
  }
  return { directory: null, provenance: 'unknown' };
}

// 每次请求重新列举一次目录项，仅目录条目算已装；只比对传入的技能名，失败即未知（installed: null）。
// 不读取任何正文，不落盘、不缓存，也不把目录里未登记的名字带进结果。
export async function probeSkillEnvironment({
  env = process.env,
  explicitDirectory,
  pluginHost = false,
  homeDirectory = os.homedir(),
  names = [],
} = {}) {
  const { directory, provenance } = resolveSkillProbeDirectory({
    env,
    explicitDirectory,
    pluginHost,
    homeDirectory,
  });
  if (!directory) return { skillsDirectory: null, provenance, installed: null };

  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return { skillsDirectory: directory, provenance, installed: null };
  }

  const present = new Set(entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name));
  const installed = {};
  for (const name of Array.isArray(names) ? names : []) {
    installed[name] = present.has(name);
  }
  return { skillsDirectory: directory, provenance, installed };
}

export function isSkillLanguage(value) {
  return SKILL_LANGUAGES.includes(value);
}

// 正文里的 frontmatter 只是原文快照的元数据，展示与章节导航都从正文开始。
export function stripFrontmatter(markdown) {
  return String(markdown ?? '').replace(FRONTMATTER, '');
}

function slugify(text) {
  const slug = String(text)
    .toLowerCase()
    .replace(/[`*_~[\]()#>|]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'section';
}

// 章节锚点由标题文本派生；同一篇里重复的标题追加序号，保证跳转目标唯一。
export function headingsFrom(markdown) {
  const headings = [];
  const seen = new Map();
  let inFence = false;
  for (const line of stripFrontmatter(markdown).split(/\r?\n/)) {
    if (/^[ \t]*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
    if (!match) continue;
    const text = match[2].trim();
    if (!text) continue;
    const base = slugify(text);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    headings.push({ id: count ? `${base}-${count + 1}` : base, level: match[1].length, text });
  }
  return headings;
}

// 缺失的语言必须是明确失败：不返回空正文，也不拿另一种语言顶上。
export async function loadSkillBody(directory, name, lang) {
  if (typeof name !== 'string' || !SKILL_NAME_PATTERN.test(name)) {
    throw new Error(`技能名无效：${name}；期望小写短横线形式的技能名。`);
  }
  if (!isSkillLanguage(lang)) {
    throw new Error(`不支持的语言：${lang}；可选 ${SKILL_LANGUAGES.join('、')}。`);
  }

  const catalog = await loadSkillCatalog(directory);
  const skill = catalog.find((item) => item.name === name);
  if (!skill) {
    throw new Error(`技能目录里没有 ${name}；不读取目录之外的技能正文。`);
  }

  const relativePath = `skills/${lang}/${name}.md`;
  let contents;
  try {
    contents = await readFile(path.join(directory, relativePath), 'utf8');
  } catch (error) {
    const detail = error.code === 'ENOENT' ? '文件不存在' : error.message;
    throw new Error(
      `${skill.command} 的${SKILL_LANGUAGE_LABELS[lang]}正文 ${relativePath} 读取失败：${detail}；`
      + '没有以另一种语言代替，请补齐该语言的正文。',
      { cause: error },
    );
  }

  const body = stripFrontmatter(contents).trim();
  if (!body) {
    throw new Error(`${skill.command} 的${SKILL_LANGUAGE_LABELS[lang]}正文 ${relativePath} 内容为空；无法展示。`);
  }

  return { name: skill.name, command: skill.command, lang, body, headings: headingsFrom(body) };
}
