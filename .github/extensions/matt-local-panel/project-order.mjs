import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  normalizeProjectRoot,
  projectRootKey,
  sanitizeProjectOrder,
} from './project-tabs.mjs';

export const PROJECT_ORDER_FILENAME = 'project-order.json';

const writeQueues = new Map();

function projectOrderPath(directory) {
  return path.join(directory, PROJECT_ORDER_FILENAME);
}

export { sanitizeProjectOrder };

function enqueueWrite(directory, task) {
  const key = path.resolve(directory);
  const previous = writeQueues.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(task);
  writeQueues.set(key, current);
  return current.finally(() => {
    if (writeQueues.get(key) === current) writeQueues.delete(key);
  });
}

function sameOrder(left, right) {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

async function readStoredProjectOrder(directory, platform) {
  try {
    const raw = await readFile(projectOrderPath(directory), 'utf8');
    return sanitizeProjectOrder(JSON.parse(raw), platform);
  } catch {
    // 缺失、空串、不可读、损坏 JSON、不是数组都只表示「还没有有效顺序」。
    return [];
  }
}

/**
 * 显式重排/恢复默认的整表覆盖写入：同目录临时文件原子替换、按数据目录串行排队。
 * 传进来的数组先清洗（trim/去重/无 20 条上限）；写失败抛出带原因的 Error。
 */
export async function writeProjectOrder(directory, entries, platform = process.platform) {
  const sanitized = sanitizeProjectOrder(entries, platform);
  return enqueueWrite(directory, async () => {
    await writeOrderFile(directory, sanitized);
    return sanitized;
  });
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
  return enqueueWrite(directory, async () => {
    await writeOrderFile(directory, order);
    return order;
  });
}

/**
 * 显式恢复默认顺序：按调用时给定的最近历史（与当前项目）重算默认列表并整表覆盖写入。
 * 不删除文件；空候选且文件不存在时不写盘；当前文件已逐项等于默认时幂等不写。
 * 写盘失败抛出，磁盘保持操作前内容（原子替换），由服务层转为请求错误。
 */
export async function resetProjectOrder(directory, {
  recent = [],
  currentRoot = null,
  platform = process.platform,
} = {}) {
  const order = defaultProjectOrder(recent, currentRoot, platform);
  return enqueueWrite(directory, async () => {
    const stored = await readStoredProjectOrder(directory, platform);
    if (sameOrder(stored, order)) return order;
    await writeOrderFile(directory, order);
    return order;
  });
}

async function writeOrderFile(directory, entries) {
  await mkdir(directory, { recursive: true });
  const target = projectOrderPath(directory);
  const temporary = path.join(directory, `.project-order-${process.pid}-${randomUUID()}.tmp`);
  const contents = `${JSON.stringify(entries, null, 2)}\n`;
  try {
    await writeFile(temporary, contents, { flag: 'wx' });
    await rename(temporary, target);
  } catch (error) {
    try {
      await rm(temporary, { force: true });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], `保存项目标签顺序失败，且无法清理临时文件：${temporary}`);
    }
    throw new Error(`保存项目标签顺序失败：${error.message}`, { cause: error });
  }
}

/** 读取磁盘上的已存顺序（已清洗，无候选过滤）；缺失或损坏返回 []。 */
export async function loadProjectOrder(directory, platform = process.platform) {
  return readStoredProjectOrder(directory, platform);
}

/**
 * 默认顺序（种子 / 恢复默认）：按最近历史最新在前；当前项目不在历史里时补在最前。
 * 最近历史本身仍由 recent-workspaces.mjs 独立维护与置顶。
 */
export function defaultProjectOrder(recentWorkspaces = [], currentRoot = null, platform = process.platform) {
  const recent = sanitizeProjectOrder(recentWorkspaces, platform);
  const current = normalizeProjectRoot(currentRoot);
  if (!current) return recent;
  const currentKey = projectRootKey(current, platform);
  if (recent.some((root) => projectRootKey(root, platform) === currentKey)) return recent;
  return sanitizeProjectOrder([current, ...recent], platform);
}

/**
 * 通用规范化（纯函数）：
 * - 没有有效顺序（清洗后与候选集没有交集）→ 返回默认种子，valid=false；
 * - 有效顺序 → 保留仍在候选集内的已存条目并保持相对顺序；候选集中尚未列入顺序的项目
 *   按最近历史从新到旧排在前面，其中「不在历史里也不在顺序里」的当前项目放最前。
 * 结果与存储列表不同时由 resolveProjectOrder 写回；这里不碰磁盘。
 */
export function normalizeProjectOrder({
  stored = [],
  recent = [],
  currentRoot = null,
  platform = process.platform,
} = {}) {
  const storedList = sanitizeProjectOrder(stored, platform);
  const recentList = sanitizeProjectOrder(recent, platform);
  const current = normalizeProjectRoot(currentRoot);
  const candidates = sanitizeProjectOrder([...recentList, ...(current ? [current] : [])], platform);
  if (!candidates.length) return { order: [], valid: false };

  const candidateKeys = new Set(candidates.map((root) => projectRootKey(root, platform)));
  const kept = storedList.filter((root) => candidateKeys.has(projectRootKey(root, platform)));
  if (!kept.length) {
    return { order: defaultProjectOrder(recentList, current, platform), valid: false };
  }

  const storedKeys = new Set(storedList.map((root) => projectRootKey(root, platform)));
  const missing = [];
  const currentKey = projectRootKey(current, platform);
  const currentInRecent = Boolean(currentKey) && recentList.some((root) => projectRootKey(root, platform) === currentKey);
  if (currentKey && !currentInRecent && !storedKeys.has(currentKey)) missing.push(current);
  for (const root of recentList) {
    if (!storedKeys.has(projectRootKey(root, platform))) missing.push(root);
  }
  return { order: sanitizeProjectOrder([...missing, ...kept], platform), valid: true };
}

/**
 * 面向一次视图上下文的读取→规范化→必要时写回。
 * 永不抛出写盘错误：返回本次可显示的规范投影，并在写盘失败时附带非阻塞 projectOrderError。
 * 所有读写都在同一数据目录的队列里执行，保证半写不可见、并发调用不会互相覆盖。
 */
export function resolveProjectOrder(directory, {
  recent = [],
  currentRoot = null,
  platform = process.platform,
} = {}) {
  return enqueueWrite(directory, async () => {
    const stored = await readStoredProjectOrder(directory, platform);
    const { order, valid } = normalizeProjectOrder({ stored, recent, currentRoot, platform });
    if (!order.length) return { order: [], projectOrderError: null };
    if (valid && sameOrder(stored, order)) return { order, projectOrderError: null };
    try {
      await writeOrderFile(directory, order);
      return { order, projectOrderError: null };
    } catch (error) {
      // 种子/候选变化写盘失败：主流程照常，投影仍按内存规范化结果显示。
      return { order, projectOrderError: error instanceof Error ? error.message : String(error) };
    }
  });
}
