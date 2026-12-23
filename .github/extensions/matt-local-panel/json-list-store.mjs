import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const writeQueues = new Map();

/** 同一数据目录的写入串行排队：前一个失败不阻断后续任务。 */
export function enqueueDirectoryWrite(directory, task) {
  const key = path.resolve(directory);
  const previous = writeQueues.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(task);
  writeQueues.set(key, current);
  return current.finally(() => {
    if (writeQueues.get(key) === current) writeQueues.delete(key);
  });
}

/**
 * 原子覆盖写入字符串数组 JSON 文件：同目录临时文件写完后重命名替换；
 * 失败时清理临时文件（清理也失败则聚合抛出），不留下半写文件。
 * `errorLabel` 用于拼出 `...失败：原因` / `...失败，且无法清理临时文件：路径` 两种错误文案。
 */
export async function writeJsonListFile(directory, entries, { filename, tempPrefix, errorLabel }) {
  await mkdir(directory, { recursive: true });
  const target = path.join(directory, filename);
  const temporary = path.join(directory, `.${tempPrefix}-${process.pid}-${randomUUID()}.tmp`);
  const contents = `${JSON.stringify(entries, null, 2)}\n`;
  try {
    await writeFile(temporary, contents, { flag: 'wx' });
    await rename(temporary, target);
  } catch (error) {
    try {
      await rm(temporary, { force: true });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], `${errorLabel}失败，且无法清理临时文件：${temporary}`);
    }
    throw new Error(`${errorLabel}失败：${error.message}`, { cause: error });
  }
}
