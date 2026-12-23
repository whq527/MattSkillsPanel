import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { enqueueDirectoryWrite, writeJsonListFile } from './json-list-store.mjs';
import {
  includesProjectRoot,
  normalizeProjectRoot,
  projectCandidates,
  projectDefaultOrder,
  projectRootKey,
  sanitizeProjectOrder,
} from './project-tabs.mjs';

export const PROJECT_ORDER_FILENAME = 'project-order.json';

function projectOrderPath(directory) {
  return path.join(directory, PROJECT_ORDER_FILENAME);
}

export { sanitizeProjectOrder };

/** 默认顺序（种子 / 恢复默认）的公开别名：与浏览器端共用 project-tabs.mjs 的同一实现。 */
export const defaultProjectOrder = projectDefaultOrder;

function sameOrder(left, right) {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

/** 文件内容（解析后的原始值）是否已经逐项等于规范目标；缺失/损坏/非数组视为不匹配。 */
function fileMatchesOrder(raw, order) {
  return Array.isArray(raw) && sameOrder(raw, order);
}

async function readProjectOrderFile(directory, platform) {
  try {
    const text = await readFile(projectOrderPath(directory), 'utf8');
    const raw = JSON.parse(text);
    if (!Array.isArray(raw)) return { stored: [], raw: null };
    return { stored: sanitizeProjectOrder(raw, platform), raw };
  } catch {
    // 缺失、空串、不可读、损坏 JSON、不是数组都只表示「还没有有效顺序」。
    return { stored: [], raw: null };
  }
}

/**
 * 显式排序命令的结构校验：必须是字符串数组，每一项都必须是非空字符串。
 * 返回清洗（trim/按身份去重）后的完整列表；结构非法抛出 TypeError，由服务层转为 400。
 */
export function validateProjectOrderSubmission(rawList, platform = process.platform) {
  if (!Array.isArray(rawList)) {
    throw new TypeError('项目标签顺序必须是根目录路径的字符串数组。');
  }
  for (const item of rawList) {
    if (typeof item !== 'string') {
      throw new TypeError('项目标签顺序的每一项都必须是字符串。');
    }
    if (!item.trim()) {
      throw new TypeError('项目标签顺序不能包含空的项目目录路径。');
    }
  }
  return sanitizeProjectOrder(rawList, platform);
}

/**
 * 显式保存完整项目顺序：先按候选集（最新最近历史 ∪ 当前项目）规范化提交的完整列表，
 * 再整表覆盖写回。结构错误抛 TypeError（不写盘）；写盘失败抛 Error，磁盘保持操作前内容。
 * 队列按数据目录串行，后提交且成功的写入覆盖先前结果（最后成功写入者生效）。
 */
export async function saveProjectOrder(directory, entries, {
  recent = [],
  currentRoot = null,
  platform = process.platform,
} = {}) {
  const submitted = validateProjectOrderSubmission(entries, platform);
  const { order } = normalizeProjectOrder({
    stored: submitted,
    recent,
    currentRoot,
    platform,
  });
  return enqueueDirectoryWrite(directory, async () => {
    await writeOrderFile(directory, order);
    return order;
  });
}

/**
 * 显式恢复默认顺序：按调用时给定的最近历史（与当前项目）重算默认列表并整表覆盖写入。
 * 不删除文件；空候选且文件不存在时不写盘；文件已是规范的默认列表时幂等不写。
 * 写盘失败抛出，磁盘保持操作前内容（原子替换），由服务层转为请求错误。
 */
export async function resetProjectOrder(directory, {
  recent = [],
  currentRoot = null,
  platform = process.platform,
} = {}) {
  const order = projectDefaultOrder(recent, currentRoot, platform);
  return enqueueDirectoryWrite(directory, async () => {
    const { raw } = await readProjectOrderFile(directory, platform);
    if (fileMatchesOrder(raw, order)) return order;
    if (!order.length && raw === null) return order;
    await writeOrderFile(directory, order);
    return order;
  });
}

function writeOrderFile(directory, entries) {
  return writeJsonListFile(directory, entries, {
    filename: PROJECT_ORDER_FILENAME,
    tempPrefix: 'project-order',
    errorLabel: '保存项目标签顺序',
  });
}

/**
 * 通用规范化（纯函数）：
 * - 没有候选 → 空顺序，usesStoredOrder=false；
 * - 没有有效顺序（清洗后与候选集没有交集）或有效项全在 enteredRoots 里 → 返回默认种子，usesStoredOrder=false；
 * - 有效顺序 → 保留仍在候选集内且非新进入（enteredRoots）的已存条目并保持相对顺序；候选集中尚未列入顺序的项目
 *   按最近历史从新到旧排在前面，其中「不在历史里也不在顺序里」的当前项目放最前。
 * enteredRoots 由服务层在候选集变化前算好：这些根目录即使陈旧存储里仍有旧位置，也一律按新加入排最前。
 * 结果与存储列表不同时由 resolveProjectOrder 写回；这里不碰磁盘。
 */
export function normalizeProjectOrder({
  stored = [],
  recent = [],
  currentRoot = null,
  platform = process.platform,
  enteredRoots = [],
} = {}) {
  const storedList = sanitizeProjectOrder(stored, platform);
  const recentList = sanitizeProjectOrder(recent, platform);
  const current = normalizeProjectRoot(currentRoot);
  const candidates = projectCandidates(recentList, current, platform);
  if (!candidates.length) return { order: [], usesStoredOrder: false };

  const enteredKeys = new Set(
    (Array.isArray(enteredRoots) ? enteredRoots : [])
      .map((root) => projectRootKey(root, platform))
      .filter(Boolean),
  );
  const candidateKeys = new Set(candidates.map((root) => projectRootKey(root, platform)));
  const kept = storedList.filter((root) => {
    const key = projectRootKey(root, platform);
    return candidateKeys.has(key) && !enteredKeys.has(key);
  });
  if (!kept.length) {
    return { order: projectDefaultOrder(recentList, current, platform), usesStoredOrder: false };
  }

  const storedKeys = new Set(
    storedList
      .map((root) => projectRootKey(root, platform))
      .filter((key) => !enteredKeys.has(key)),
  );
  const missing = [];
  const currentKey = projectRootKey(current, platform);
  const currentInRecent = Boolean(currentKey) && includesProjectRoot(recentList, current, platform);
  if (currentKey && !currentInRecent && !storedKeys.has(currentKey)) missing.push(current);
  for (const root of recentList) {
    if (!storedKeys.has(projectRootKey(root, platform))) missing.push(root);
  }
  return { order: sanitizeProjectOrder([...missing, ...kept], platform), usesStoredOrder: true };
}

/**
 * 面向一次视图上下文的读取→规范化→必要时写回。
 * 永不抛出写盘错误：返回本次可显示的规范投影，并在写盘失败时附带非阻塞 projectOrderError。
 * 所有读写都在同一数据目录的队列里执行，保证半写不可见、并发调用不会互相覆盖。
 * 是否写回按文件原始解析值与规范目标逐项比较：非规范文件（如未 trim/含重复/含非法项）会被写回，
 * 已经逐项等于规范目标的文件不会重复写。
 */
export function resolveProjectOrder(directory, {
  recent = [],
  currentRoot = null,
  platform = process.platform,
  enteredRoots = [],
} = {}) {
  return enqueueDirectoryWrite(directory, async () => {
    const { stored, raw } = await readProjectOrderFile(directory, platform);
    const { order } = normalizeProjectOrder({ stored, recent, currentRoot, platform, enteredRoots });
    if (!order.length) return { order: [], projectOrderError: null };
    if (fileMatchesOrder(raw, order)) return { order, projectOrderError: null };
    try {
      await writeOrderFile(directory, order);
      return { order, projectOrderError: null };
    } catch (error) {
      // 种子/候选变化写盘失败：主流程照常，投影仍按内存规范化结果显示。
      // staleStoredRoots 是磁盘残留、但本次有效投影已剔除的旧条目，供服务层在写盘成功前
      // 记住它们已经「离开有效顺序」，再进入时不得恢复旧位置。
      const projectedKeys = new Set(order.map((root) => projectRootKey(root, platform)));
      const staleStoredRoots = stored.filter(
        (root) => !projectedKeys.has(projectRootKey(root, platform)),
      );
      return {
        order,
        projectOrderError: error instanceof Error ? error.message : String(error),
        staleStoredRoots,
      };
    }
  });
}
