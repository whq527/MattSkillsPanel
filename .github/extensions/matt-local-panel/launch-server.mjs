// 浏览器版面板入口：不开 Copilot 会话，直接在本机起一条前端 + 接口都齐全的只读面板。
// 双击 launch-server.cmd 即可；默认尝试识别扩展所在仓库，未能自动识别时也照常启动并允许在面板里手动选择目录。
import { spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createPanelServer } from './server.mjs';
import { validateWorkspaceRoot } from './workspace.mjs';

const extensionDirectory = path.dirname(fileURLToPath(import.meta.url));

const USAGE = [
  '用法：launch-server.cmd [工作区根目录] [--root 目录] [--port 端口] [--data-dir 目录] [--no-open]',
  '',
  '  工作区根目录      本地工作区目录；省略时默认尝试本扩展所在仓库，无法识别时仍会启动并在页面中手动选择。',
  '  --root 目录       同上，供需要显式指明时使用。',
  '  --port 端口       指定监听端口（0-65535 的整数；0 或省略时使用随机端口），也支持 --port=端口。',
  '  --data-dir 目录   指定持久化数据目录（提示词覆盖、最近工作区与界面偏好），也支持 --data-dir=目录。',
  '  --no-open         只起服务并打印地址，不自动打开浏览器。',
].join('\n');

function fail(message) {
  process.stderr.write(`${message}\n\n${USAGE}\n`);
  process.exit(1);
}

function parsePortValue(raw) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    fail(`端口无效（${raw ?? ''}）：端口必须是 0 到 65535 之间的整数。`);
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    fail(`端口超出范围（${raw}）：端口必须是 0 到 65535 之间的整数。`);
  }
  return value;
}

function parseArguments(argv) {
  const options = { root: '', dataDirectory: '', open: true, port: 0, portSpecified: false };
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
    } else if (argument === '--data-dir') {
      const value = argv[index + 1];
      if (!value || !value.trim() || value.startsWith('-')) fail('--data-dir 后面必须紧跟一个目录。');
      if (options.dataDirectory) fail('只接受一个 --data-dir 参数。');
      options.dataDirectory = value.trim();
      index += 1;
    } else if (argument.startsWith('--data-dir=')) {
      const value = argument.slice('--data-dir='.length).trim();
      if (!value) fail('--data-dir= 后面必须紧跟一个目录。');
      if (options.dataDirectory) fail('只接受一个 --data-dir 参数。');
      options.dataDirectory = value;
    } else if (argument === '--port') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('-')) fail('--port 后面必须紧跟 0 到 65535 之间的整数端口。');
      if (options.portSpecified) fail('只接受一个 --port 参数。');
      options.port = parsePortValue(value);
      options.portSpecified = true;
      index += 1;
    } else if (argument.startsWith('--port=')) {
      const value = argument.slice('--port='.length);
      if (!value) fail('--port= 后面必须紧跟 0 到 65535 之间的整数端口。');
      if (options.portSpecified) fail('只接受一个 --port 参数。');
      options.port = parsePortValue(value);
      options.portSpecified = true;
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
const explicitRoot = options.root ? path.resolve(options.root) : null;
if (explicitRoot) {
  try {
    await validateWorkspaceRoot(explicitRoot);
  } catch (error) {
    fail(`无法把 ${explicitRoot} 作为工作区根：${error instanceof Error ? error.message : String(error)}`);
  }
}
// 双击启动时没有会话目录，默认尝试扩展所在仓库（.github/extensions/matt-local-panel 往上三级）；
// 无法自动识别（如用户区安装或目录尚无 .scratch）时仍照常启动，由用户在浏览器面板里手动选择目录。
const candidateRoot = explicitRoot ?? path.resolve(path.join(extensionDirectory, '..', '..', '..'));

let panel;
try {
  panel = await createPanelServer({
    port: options.port,
    ...(options.dataDirectory ? { dataDirectory: path.resolve(options.dataDirectory) } : {}),
  });
} catch (error) {
  if (error?.code === 'EADDRINUSE') {
    fail(`端口 ${options.port} 已被占用，请更换 --port 参数或省略 --port 使用随机端口。`);
  }
  fail(`面板启动失败：${error instanceof Error ? error.message : String(error)}`);
}

const session = await panel.setSessionWorkspace(candidateRoot);
const workspaceSummary = session.root
  ? `工作区根：${session.root}`
  : `工作区根：未自动识别（请在浏览器面板中手动选择目录）${session.workspaceMessage ? `\n提示：${session.workspaceMessage}` : ''}`;

process.stdout.write(`Matt Local Markdown 已启动：${panel.url}\n${workspaceSummary}\n按 Ctrl+C 结束。\n`);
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
