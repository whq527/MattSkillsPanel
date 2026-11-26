import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const SKILL_CATALOG_FILENAME = 'skills/index.json';
const SKILL_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

// 技能目录只描述随扩展发布的 Matt Pocock 技能集，不读取用户级技能目录。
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
    return { name, command: `/${name}`, summary: summary.trim() };
  });
  return skills;
}
