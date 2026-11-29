// 浏览器版面板入口：不开 Copilot 会话，直接在本机起一条前端 + 接口都齐全的只读面板。
// 双击 launch-server.cmd 即可；没有绑定会话时工作区根默认取扩展所在仓库，可用参数换成别的仓库。
import { spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createPanelServer } from './server.mjs';

const extensionDirectory = path.dirname(fileURLToPath(import.meta.url));

const USAGE = [
  '用法：launch-server.cmd [工作区根目录] [--root 目录] [--no-open]',
  '',
  '  工作区根目录   含 .scratch 的本地目录；省略时使用本扩展所在仓库的根目录。',
  '  --root 目录    同上，供需要显式指明时使用。',
  '  --no-open      只起服务并打印地址，不自动打开浏览器。',
].join('\n');

function fail(message) {
  process.stderr.write(`${message}\n\n${USAGE}\n`);
  process.exit(1);
}

function parseArguments(argv) {
  const options = { root: '', open: true };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--no-open') options.open = false;
    else if (argument === '--help' || argument === '-h') {
      process.stdout.write(`${USAGE}\n`);
      process.exit(0);
    } else if (argument === '--root') {
      const value = argv[index + 1];
      if (!value || value.startsWith('-')) fail('--root 后面必须紧跟一个目录。');
      if (options.root) fail('只接受一个工作区根目录。');
      options.root = value;
      index += 1;
    } else if (argument.startsWith('-')) fail(`未知参数：${argument}`);
    else if (options.root) fail(`只接受一个工作区根目录，多余的是：${argument}`);
    else options.root = argument;
  }
  return options;
}

function openInBrowser(url) {
  const [command, args] = process.platform === 'win32'
    ? ['cmd.exe', ['/c', 'start', '', url]]
    : process.platform === 'darwin'
      ? ['open', [url]]
      : ['xdg-open', [url]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', (error) => process.stderr.write(`无法自动打开浏览器：${error.message}；请手动访问 ${url}\n`));
  child.unref();
}

const options = parseArguments(process.argv.slice(2));
// 双击启动时没有会话目录，默认落在扩展所在仓库（.github/extensions/matt-local-panel 往上三级）。
const root = path.resolve(options.root || path.join(extensionDirectory, '..', '..', '..'));

let panel;
try {
  panel = await createPanelServer({ sessionWorkingDirectory: root });
} catch (error) {
  fail(`面板启动失败：${error instanceof Error ? error.message : String(error)}`);
}

const session = await panel.setSessionWorkspace(root ?? null);
if (!session.root) {
  await panel.close();
  fail(`无法把 ${root ?? '(未指定目录)'} 作为工作区根：${session.workspaceMessage ?? '目录未确认。'}`);
}

process.stdout.write(`Matt Local Markdown 已启动：${panel.url}\n工作区根：${session.root}\n按 Ctrl+C 结束。\n`);
if (options.open) openInBrowser(panel.url);

const shutdown = async (signal) => {
  process.stdout.write(`\n收到 ${signal}，正在关闭面板…\n`);
  try {
    await panel.close();
  } finally {
    process.exit(0);
  }
};
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
