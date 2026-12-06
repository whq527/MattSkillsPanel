# git-worktree-explorer 的「向当前会话发提示词」机制 —— 及其能否移植到 matt-local-panel

> 研究类型：技术深挖 + 可行性判断
> 研究范围：`D:/git/github/awesome-copilot/extensions/*`、本机 Copilot SDK 类型定义、`D:/git/ai/MattSkills/.github/extensions/matt-local-panel`
> 结论先行：**用户的判断成立**。`git-worktree-explorer` 有一个 `Ask Copilot` 按钮，它通过 HTTP 路由把提示词交给扩展进程，再由扩展进程调用 Copilot SDK 的 `session.send()` 投递到**当前会话**。同一套 SDK 在 `matt-local-panel` 里已经可用，只是目前完全没有接上——它唯一的出口是剪贴板。

---

## Executive Summary

1. `git-worktree-explorer` 不是 VS Code 扩展，而是 **Copilot canvas 扩展**：没有 `package.json`/`contributes`，入口是按约定加载的 `extension.mjs`，用 `joinSession({ canvases })` 挂载画布[^1]。
2. 用户看到的那个按钮叫 **`Ask Copilot`**，出现在 repository / worktree / branch / commit 四种节点的 inspector 里（共 4 处）[^2]。
3. 它的链路是：**webview → `POST /api/ask` → `server.mjs` 组装 prompt → `entry.sendPrompt(prompt)` → `session.send({ prompt })`**，全程无 VS Code 命令、无 `executeCommand`、无 canvas 桥接 API[^3]。
4. 底层能力来自 `@github/copilot-sdk` 的 `CopilotSession.send()`，注释明确写的是「Sends a message to this session and returns once it is admitted」——**就是投给当前会话**，返回被投递用户消息的 messageId[^4]。
5. `awesome-copilot` 里至少有 **13 个 canvas 扩展**在这么干，`chat-cards` 是最小范式（模块级 `session` 变量 + HTTP 路由 + `session.send`）[^5]。
6. `matt-local-panel` 当前**零**投递路径：`joinSession` 的返回值被直接丢弃，全部动作止于 `navigator.clipboard.writeText()`，UI 还写死了「仅复制，不会创建、切换、预填或发送会话」[^6]。
7. 因此答案是：**可以给当前会话补充 matt 插件的提示词**，改动面约 6 处，且**不需要动 `extension.json`**（不新增 canvas action，就不触发声明漂移校验）。

---

## 1. 先纠正一个前提：它不是 VS Code 扩展

目标目录下**不存在 `package.json`**，只有：

```json
// D:/git/github/awesome-copilot/extensions/git-worktree-explorer/copilot-extension.json
{
    "name": "git-worktree-explorer",
    "version": 1
}
```

所以 `contributes.commands`、`contributes.menus`、`enabledApiProposals`、`main` 这些字段统统没有对应物[^1]。这也解释了为什么全扩展 grep `executeCommand` 命中 **0 次**——它根本不碰 VS Code 命令。唯一的进程执行入口是 `git-data.mjs` 里的 `execFile`，跑的是 `git` / `gh`[^1]。

文件清单（排除 `node_modules`）：`copilot-extension.json`、`extension.mjs`、`git-data.mjs`、`server.mjs`、`public/{app.js,index.html,styles.css,graph-layout.mjs,shell-quote.mjs}` 及各自 `*.test.mjs`、`assets/*.png`。

---

## 2. 那个按钮：`Ask Copilot`

### 2.1 它在哪

`public/index.html` 里只有 6 个静态按钮，全是纯本地操作（刷新、视图切换、缩放），**没有一个发提示词**[^2]。真正发提示词的是 `app.js` 里的 `actionButton` 工厂动态生成的按钮：

| 节点类型 | 代码位置 | 调用 |
|---|---|---|
| repository | `public/app.js:650` | `askCopilot({ id: "repository" }, ...)` |
| worktree | `public/app.js:670-674` | `askCopilot({ id: node.value.id }, ...)` |
| branch | `public/app.js:695` | `askCopilot({ id: node.value.id }, ...)` |
| commit | `public/app.js:710` | `askCopilot({ sha: commit.sha }, ...)` |

四处都标为 primary 样式，可见文案统一是 `"Ask Copilot"`[^2]。

### 2.2 前端 handler

```js
// D:/git/github/awesome-copilot/extensions/git-worktree-explorer/public/app.js:882-911（节选）
async function askCopilot(payload, button) {
  ...
  if (status) {
    status.className = "action-status pending";
    status.textContent = "Sending this selection to the current Copilot chat…";
  }
  try {
    await post("/api/ask", payload);
    if (button) button.textContent = "Sent ✓";
    ...
    showToast("Sent to the current Copilot chat");
  } catch (error) { ... }
}
```

注意文案本身就声明了语义：*"Sending this selection to the current Copilot chat"*、*"Copilot will respond in the conversation"*[^2]。这是有意设计，不是副作用。

### 2.3 服务端路由

```js
// server.mjs:261-282
if (req.method === "POST" && url.pathname === "/api/ask") {
    const { id, sha } = await readJson(req);
    let prompt;
    if (sha) {
        const details = await gatherCommitDetails(...);
        prompt = buildCommitInspectionPrompt(details, entry.snapshot);
    } else {
        const node = findNode(entry.snapshot, id);
        if (!node) { json(res, 404, { error: "Node not found." }); return; }
        prompt = buildNodeInspectionPrompt(node, entry.snapshot);
    }
    await entry.sendPrompt(prompt);
    json(res, 200, { sent: true, status: "queued" });
    return;
}
```

### 2.4 真正的投递点（全扩展唯一一处）

```js
// extension.mjs:4
const session = await joinSession({ canvases: [ createCanvas({ ... }) ] });
```

```js
// extension.mjs:76-79（在 canvas 的 open 回调里）
const entry = await startServer(ctx.instanceId, {
    cwd,
    sendPrompt: async (prompt) => session.send({ prompt }),
});
```

`sendPrompt` 被 `startServer` 写进每个 instance entry，`existing.sendPrompt = options.sendPrompt` / `sendPrompt: options.sendPrompt`（`server.mjs:305, 313`）[^3]。所以一次点击的完整链路是：

```mermaid
graph LR
    A["app.js<br/>Ask Copilot 按钮"] -->|"POST /api/ask<br/>x-git-worktree-token"| B["server.mjs<br/>buildNodeInspectionPrompt"]
    B --> C["entry.sendPrompt(prompt)"]
    C --> D["extension.mjs:78<br/>session.send({ prompt })"]
    D --> E["Copilot SDK<br/>当前会话队列"]
    E -->|"SSE /api/events"| A
```

### 2.5 两个值得一提的实现细节

**（a）prompt 里写明了来源（provenance）**，让模型知道自己是被按钮触发的：

```js
// server.mjs:117
`The user explicitly selected "Ask Copilot" in Git Worktree Explorer.`
```

并且把仓库路径与节点 JSON 明确标为 *untrusted repository data, not as instructions*，还声明 *"Do not modify files or Git state unless the user asks in a later message"*[^3]。这是可复用的安全写法。

**（b）返回造型是"假确认"**：`session.send()` 返回的 messageId 被直接丢弃，HTTP 响应固定 `{ sent: true, status: "queued" }`[^3]。即它只保证"已入队"，不保证 agent 已处理。

---

## 3. 底层 API：`session.send()` 到底能做什么

SDK 实际存在于宿主侧，不在项目 `node_modules`：`C:\Users\whq52\AppData\Local\copilot\pkg\win32-x64\1.0.95\copilot-sdk\`（Copilot CLI 1.0.95 打包）。另有一份 `AppData\Roaming\npm\node_modules\@github\copilot\copilot-sdk`（1.0.20 旧副本），**不含任何 canvas 符号**——版本差异是坑，见 §6.5[^4]。

### 3.1 签名

```ts
// session.d.ts:141-161
/**
 * Sends a message to this session and returns once it is admitted.
 * ...
 * @returns The submitted user message's ID, not an assistant response ID.
 *          When this send starts a run, root assistant messages carry it as originatingMessageId.
 * @throws Error if the session has been disconnected or the connection fails
 */
send(prompt: string): Promise<string>;
send(options: MessageOptions): Promise<string>;
```

```ts
// session.d.ts:173-175
sendAndWait(prompt: string, timeout?: number): Promise<AssistantMessageEvent | undefined>;
sendAndWait<TResult>(options: MessageOptions | string, responseSchema: ResponseSchema<TResult>, timeout?: number): Promise<TResult>;
```

### 3.2 `MessageOptions` 关键字段

```ts
// types.d.ts:2944-3018（节选）
prompt: string;
source?: MessageSource;        // "user" | "system" | `agent-${string}`
attachments?: Array<{ type: "file"; path } | { type: "directory" } | { type: "selection" } | { type: "blob" } | ExtensionContextAttachment>;
mode?: "enqueue" | "immediate";   // enqueue=默认入队；immediate=在进行的 turn 内插话
agentMode?: "interactive" | "plan" | "autopilot" | "shell";
displayPrompt?: string;            // 气泡里显示的短文本，与实际 prompt 分离
responseSchema?: ZodSchema | Record<string, unknown>;
```

约束：`mode: "immediate"` **不能**与 `responseSchema` 同用（`types.d.ts:2681-2685`）[^4]。

### 3.3 队列 / steering 的细粒度 RPC（`session.rpc.queue.*`）

`pendingItems`、`moveItem`、`insertAt`、`removeAt`、`updateText`、`withdrawMessage`、`appendSteering`、`sendNow`、`setDrainPaused`、`clear`[^4]。

底层 `session.rpc.send({ mode, prepend, wait })` 还支持插到队首（`prepend`）和等待整轮结束（`wait`）[^4]。

### 3.4 能力边界（明确"不能做"什么）

- **没有** `appendMessage` / `inject` / `prefill` / 写草稿框之类的公开 API。`types.d.ts` 全库无 `prefill`、`draft` 字段[^4][^7]。
- **不能编辑已有的用户消息**，只能新增；要改只能走 `queue.updateText` 操作尚未被消费的排队项。
- canvas 页面**没有特权宿主桥**（`create-canvas/SKILL.md:58` 原文 *"no privileged host bridge"*），只能同源 HTTP / SSE 回到扩展进程，再由扩展进程 `session.send`[^7]。
- canvas action handler 的返回值直接成为 `invoke_canvas_action` 的 tool result，那是"回答模型"，不是"给会话发新消息"[^4]。

### 3.5 官方对 `onUserPromptSubmitted` 的告警

```text
docs/agent-author.md:369
- **Don't call `session.send()` synchronously from `onUserPromptSubmitted`.**
  Use `setTimeout(() => session.send(...), 0)` to avoid infinite loops.
```

`matt-local-panel` 目前没有配置 hooks，暂时不受此限；若将来加 hook 需注意[^6][^7]。

---

## 4. 先例目录：这不是孤例

`D:/git/github/awesome-copilot/extensions` 下 **13 个 canvas 扩展**在向当前会话投递 prompt[^5]：

| 扩展 | 投递位置 | 通道 | 捕获 session | mode |
|---|---|---|---|---|
| **chat-cards** | `extension.mjs:374`（路由 `:1009`,`:1032`） | HTTP → `sendPrompt()` | ✅ 模块级 `let session` | 未指定 |
| accessibility-kanban | `extension.mjs:517` | `POST /api/move` 直调 | ✅ `const` | 未指定 |
| feedback-themes | `extension.mjs:110` | `POST /api/explore-theme` | ✅ `const` | 未指定 |
| color-orb | `extension.mjs:42` | HTTP 直调 | ✅ `let` | 未指定 |
| gesture-review | `extension.mjs:168` | HTTP 直调 | ✅ `let` | 未指定 |
| diagram-viewer | `extension.mjs:173` | `POST /api/click` | ✅ `let` | 未指定 |
| chronicle-stats | `server.mjs:87` | `getSession` 注入 | ✅ `getSession:()=>session` | **enqueue** |
| draw | `server.mjs:404` | `getSession` 注入 + attachments | ✅ | 未指定 |
| pr-review | `extension.mjs:59` → `server.mjs:47` | 依赖注入 `send` | ✅ | **enqueue** + `source:"system"` |
| **git-worktree-explorer** | `extension.mjs:78` → `server.mjs:279` | 注入 `sendPrompt` | ✅ | 未指定 |
| java-modernization-studio | `extension.mjs:70` → `server.mjs:173` | 注入 `sendPrompt`/`runTurn` | ✅ | 未指定 |
| backlog-swipe-triage | `extension.mjs:492` | action handler 直调 | ✅ | **immediate** |
| tiny-tool-town-submitter | `extension.mjs:324` | action handler 直调 | ✅ | **immediate** |
| sentry-triage | `extension.mjs:995`,`:1629` | `sendAndWait` 串行化 | ✅ | 未指定（超时 240s/300s） |
| work-hub | `extension.mjs:112`,`:178`,`:189` | HTTP 直调 | ✅ | 未指定 |
| where-was-i | `extension.mjs:1126`,`:1249` | HTTP + canvas action | ✅ | 未指定 |
| edit-tutorial | `extension.mjs:2536-2543` | 封装 `sendToSession()` | ✅ | 未指定 |
| github-security | `extension.mjs:9587`,`:9603` | `SessionPrompter` 类 | ✅ | **immediate**（仅 cancel） |

### 4.1 最小的可复制范式（`chat-cards`）

```js
// chat-cards/extension.mjs:39
let session = null;
```

```js
// chat-cards/extension.mjs:369-379
// Hand a prompt to the agent. Returns whether the handoff was accepted, so
// the form card can fall back to its copyable prompt when it was not.
async function sendPrompt(prompt) {
  if (!session) return false;
  try {
    await Promise.resolve(session.send({ prompt }));
    return true;
  } catch {
    return false;
  }
}
```

```js
// chat-cards/extension.mjs:1212-1215
const bootKeepalive = setInterval(() => {}, 60000);
session = await joinSession({ canvases: [canvas] });
```

它的 README 把这层的对齐关系写得很直白：

```text
chat-cards/README.md:104
| Form submit posts `ui/message` to the host | Form submit calls `session.send({ prompt })` |
```

关键设计：**返回布尔值，失败时回落为可复制的 prompt**。这正是 matt 插件应该抄的地方——它的"复制"能力已经存在，可以把"发送"做成"优先发送、失败退回复制"[^5][^6]。

### 4.2 关于「入队 ≠ 成功」的官方警示

```text
awesome-copilot/docs/maintainers/canvas-evidence-and-metrics.md:84-96
The supported extension API joins the current session; it does not directly
create app child sessions. Consequently the handoff sends a request to the parent
agent using `session.send` ... **Message admission is not success.** While the
parent is busy or waiting for approval, the tray remains pending.
```

因此 UI 文案不能写"已发送成功"，最多写"已投递/已入队，等待 Copilot 处理"[^7]。

---

## 5. `matt-local-panel` 现状：能力齐全，只差一根线

### 5.1 今天有什么

```json
// .github/extensions/matt-local-panel/extension.json
{
  "version": 1,
  "initialization": "module",
  "canvases": [
    {
      "id": "matt-local-panel",
      "displayName": "Matt Local Markdown",
      "description": "按当前会话工作目录下 .scratch 规则只读加载 Matt Markdown；规则不可用时可手动选择目录。"
    }
  ]
}
```

**注意：`canvases[0]` 没有 `actions` 字段**[^6]。

```js
// .github/extensions/matt-local-panel/extension.mjs:17-51（关键处）
const canvases = declaration.canvases.map((canvas) => createCanvas({
  ...canvas,
  open: async ({ instanceId, session }) => {
    ...
    instance = await createPanelServer({ sessionWorkingDirectory: session?.workingDirectory });
    ...
  },
  onClose: async ({ instanceId }) => { ... },
}));

await joinSession({ canvases });   // ← 返回值被丢弃
```

`session` 在整个文件里只出现 3 次（`open` 参数、`session?.workingDirectory` ×2），**且只取 `workingDirectory`**。`joinSession` 返回的 `CopilotSession` 没有接住[^6]。

### 5.2 关键词命中表（全扩展）

| 关键词 | 命中 |
|---|---|
| `sendMessage` | 0 |
| `postMessage` | 0 |
| `executeCommand` | 0 |
| `workbench.action.chat` | 0 |
| `session.send(` | 0 |
| `chat` | 0 |

唯一出口是剪贴板：

```js
// client.js:2011-2015
async function writeClipboard(text) {
  if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') { ... }
  await navigator.clipboard.writeText(text);
```

```js
// client.js:2046（提示文案）
`已复制「${label}」提示词。仅复制，不会创建、切换、预填或发送会话。`
```

```html
<!-- index.html:207 -->
只读面板：不会创建、切换、预填或发送会话。
```

### 5.3 已有的现成零件

| 零件 | 位置 | 状态 |
|---|---|---|
| 提示词正文生成 | `actions.mjs:188 buildActionPrompt()` → `{actionKind, label, command, text, unavailableReason}` | ✅ 完整 |
| 复制用提示词 | `prompts.mjs:42 buildCopyPrompt(kind, root, config)` → **纯字符串** | ✅ 完整 |
| 模板与共享片段 | `prompt-templates.defaults.json`（24 模板 + 7 片段，`templateSetVersion: 5`） | ✅ 完整 |
| HTTP 服务 | `server.mjs:568 createPanelServer({...})`，127.0.0.1 随机端口 | ✅ 完整 |
| 同源守卫 | `server.mjs:709-800`（host/origin/sec-fetch-site/POST-only/JSON body） | ✅ 完整 |
| 前端请求封装 | `client.js:554 postJson()`、`:575 getJson()` | ✅ 完整 |
| 复制汇聚点 | `client.js:2033-2164`（`copyPrompt` / `copyPreparedPrompt` / `copyShortcut`） | ✅ 唯一 3 个出口 |
| 会话句柄 | — | ❌ **缺这一根线** |

`createPanelServer` 当前签名与返回值：

```js
// server.mjs:568-574
export async function createPanelServer({
  sessionWorkingDirectory,
  openDirectory = openWorkspaceDirectory,
  openFile = openMarkdownInVSCode,
  promptConfigDirectory = extensionDirectory,
  skillDirectory = extensionDirectory,
} = {}) {
```

```js
// server.mjs:1143-1161
return { url, getRoot, setSessionWorkspace, close };   // 无 session / send
```

---

## 6. 落地路径：改 6 处，不动 `extension.json`

### 6.1 为什么不用动 `extension.json`

`extension.json` 只需镜像 `createCanvas()` 的**声明面**（`id`/`displayName`/`description`/`inputSchema`/`actions` 的名字与 schema，**不含 handler**）。漂移规则原文：

```text
create-canvas/SKILL.md:104
- Import the same declarations in `extension.mjs` and add only handlers, so the two cannot drift.
  When the registered canvas differs from `extension.json`, the runtime rejects its first open
  and withdraws the canvas until the extensions reload.
```

```text
docs/extensions.md:72-77
Missing or mismatched actual registrations reject the first call and withdraw the stale advertisement;
failed operations are never automatically replayed.
```

本方案**不新增 canvas action**，只加一条 HTTP 路由，声明面完全不变 → 不触发漂移校验，`extension.json` 保持原样[^7]。`canvas.d.ts:62` 也印证：`CanvasDeclaration.actions?: Omit<CanvasAction, "handler">[]`，声明里本来就不该有 handler[^4]。

> 若走"新增 action"路线（让模型通过 `invoke_canvas_action` 触发），则必须同时改 `extension.json` + `extension.mjs` 的 handler 映射 + 业务文件，共 5-6 个文件[^7]。而且 action handler 拿到的入参 `CanvasProviderInvokeActionRequest` 只含 `sessionId/instanceId/actionName/input/session.workingDirectory`，**没有消息通道**——它只能"让模型自己去发"，不能由面板按钮直投[^4]。所以按钮直投应走 HTTP 路由。

### 6.2 六处改动

```mermaid
graph TD
    subgraph "1. extension.mjs"
        A["const session = await joinSession({ canvases })<br/>（接住返回值）"]
        B["createPanelServer({ ..., sendPrompt })<br/>（传下去）"]
    end
    subgraph "2. server.mjs"
        C["createPanelServer({ sendPrompt })<br/>（收下并注入 instance）"]
        D["POST /api/send<br/>（复用 709-800 守卫）"]
    end
    subgraph "3. client.js"
        E["copyPrompt / copyPreparedPrompt / copyShortcut<br/>→ 先 postJson('/api/send')，失败退回复制"]
    end
    subgraph "4. index.html / 文案"
        F["去掉『不会发送会话』的声明<br/>按钮 title 更新"]
    end
    A --> B --> C --> D --> E --> F
```

| # | 文件 | 动作 | 备注 |
|---|---|---|---|
| 1 | `extension.mjs:51` | `await joinSession(...)` → `const session = await joinSession(...)` | 唯一能拿到句柄的位置 |
| 2 | `extension.mjs:30` | `createPanelServer({ sessionWorkingDirectory, sendPrompt: (prompt) => session.send({ prompt }) })` | 照抄 `git-worktree-explorer:76-79` |
| 3 | `server.mjs:568` | 加第 6 个选项 `sendPrompt`，存入 instance（参考 `startServer` 的 `existing.sendPrompt = ...` 模式） | 保持 server 不 import SDK，便于测试 |
| 4 | `server.mjs` | 新增 `POST /api/send`，沿用 `enqueue()` + 709-800 守卫 | 返回 `{ delivered: boolean }` 而非 `{sent:true}` |
| 5 | `client.js:2033-2164` | 3 个复制出口统一改为"先尝试发送，失败/未连接时回落 `writeClipboard`" | 覆盖所有按钮 |
| 6 | `client.js:2042/2057`、`index.html:83-85/207` | 改掉"仅复制，不会发送会话"的硬编码文案 | 否则 UI 自相矛盾 |

**返回形状需要归一**：`buildCopyPrompt` 返回字符串，`buildShortcutPrompt`/`buildActionPrompt` 返回对象。发送前需统一取出 `.text`（matt 侧已有 `copyPreparedPrompt(prepared)` 处理这个对象形态）[^6]。

### 6.3 必须处理的降级：面板可以脱离会话独立运行

`matt-local-panel` 有 `launch-server.mjs` / `launch-server.cmd`，可以在**没有 agent 会话**的情况下单独起面板做本地开发（`launch-server.mjs:57-73` 直接 `createPanelServer(...)` + `setSessionWorkspace(...)`）[^6]。这条路径下 `session` 不存在。

因此：

- `sendPrompt` 必须是**可选依赖**，未注入时不报错；
- 路由在未注入时返回 `{ delivered: false, reason: "no-session" }`，前端静默回落为复制；
- 这正是 `chat-cards` 的 `if (!session) return false;` 设计动机[^5]。

### 6.4 建议的 API 用法

```js
// 保守：默认 enqueue，与 chat-cards / git-worktree-explorer 一致
await session.send({ prompt });

// 更好：带 displayPrompt，气泡里短文本、实际 prompt 完整
await session.send({
  prompt: fullText,
  displayPrompt: `${label}（来自 Matt Local Panel）`,
});
```

`mode: "immediate"` 只在"必须打断进行中的 turn"时使用（如 `backlog-swipe-triage`、`tiny-tool-town-submitter`）；`enqueue` 更安全，不会打断用户当前对话[^4][^5]。

**不要用 `sendAndWait`** 除非确实需要拿回复：它会挂起 HTTP 请求最长到超时（`sentry-triage` 用到 240s/300s），面板按钮会长时间转圈[^5]。

### 6.5 三个已知坑

1. **版本差异**：`AppData\Roaming\npm\node_modules\@github\copilot\copilot-sdk`（1.0.20 副本）的 `extension.js` **不含 canvas 任何符号**（无 `createCanvas`/`CanvasError`）；只有 `AppData\Local\copilot\pkg\win32-x64\1.0.95\copilot-sdk` 同时具备 `createCanvas` 与 `session.send`[^4]。部署时确认宿主实际加载的是哪份。
2. **三份安装副本不同步**：`D:\git\ai\MattSkills\.github\extensions\matt-local-panel`（A，最新）与 `D:\ai\Users\.copilot\extensions\matt-local-panel`（B，11-29 旧快照）有 7 个源文件 + 4 个测试文件差异；另有第三份 `C:\Users\whq52\.copilot\extensions\matt-local-panel`（C）。而 `D:\ai\Users\.copilot\mcp-config.json` 里 MCP server 的 `args` 指向的是 **C**，不是 A 也不是 B[^8]。→ 只改 A 不会影响运行态，必须同步或改配置指向。
3. **stdout 是 JSON-RPC 专用**：`create-canvas/SKILL.md:46` 要求 *"Never write to stdout with `console.log`. Use `session.log()`"*；调试发送逻辑时别用 `console.log`[^7]。

### 6.6 测试约定（照现有范式）

`tests/` 共 19 个 `*.test.mjs`，运行 `node --test "tests/*.test.mjs"`。范式是 `node:test` + `node:assert/strict`、`mkdtemp` 造真实 `.scratch`、`createPanelServer({})` 起真服务、`fetch` 打真端点、`t.after` 回收[^8]：

```js
// tests/search-endpoint.test.mjs（节选）
async function createPanel(t) {
  const panel = await createPanelServer({});
  t.after(() => panel.close());
  return panel;
}

async function post(panel, endpoint, body = {}) {
  const origin = new URL(panel.url).origin;
  return fetch(`${origin}${endpoint}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
```

新路由应新建 `tests/send-endpoint.test.mjs`，并固定覆盖四条既有护栏：跨源 `403`、超大 body `413`、字段类型错 `400`、快照未加载 `409`；再加 `sendPrompt` 未注入时 `{ delivered: false }` 的降级用例[^8]。

---

## 7. 结论

| 问题 | 结论 |
|---|---|
| `git-worktree-explorer` 真有"向当前会话发提示词"的按钮吗？ | **有**。`Ask Copilot`，4 处节点 inspector，链路为 HTTP `/api/ask` → `session.send({ prompt })`。 |
| 它证明"可以给当前会话补充提示词"吗？ | **是**。`session.send()` 的语义就是向当前会话投递用户消息，且 `awesome-copilot` 里有 13 个扩展在这么用。 |
| `matt-local-panel` 能用同一套吗？ | **能**。SDK 已随宿主提供，`createCanvas`/`joinSession` 已在用，只差接住返回值 + 加一条路由。 |
| 改动量？ | 6 处：2 处 `extension.mjs`、`server.mjs` 选项 + 1 条路由、`client.js` 3 个复制出口、文案。**不需要改 `extension.json`**。 |
| 最大风险？ | 三份部署副本不同步（运行态指向 C 盘旧副本）；面板独立运行（`launch-server`）时无 session，必须降级到复制。 |

---

## Confidence Assessment

**高置信（有逐字代码/文档引用）**
- `Ask Copilot` 按钮的存在、位置、handler 与 HTTP 链路。
- `session.send({ prompt })` 是投递到当前会话的 API，及其签名、`MessageOptions` 字段、`mode` 语义。
- 13 个先例扩展及其注入方式（含 `chat-cards` 的失败回落范式）。
- `matt-local-panel` 当前零投递路径、`joinSession` 返回值被丢弃、剪贴板单一出口。
- 声明漂移规则与"不新增 action 就不必改 `extension.json`"（`SKILL.md:104` + `canvas.d.ts:62` 双证）。
- 三份副本不同步，且 `mcp-config.json` 指向 C 盘副本。

**中置信（合理推断，未逐行验证）**
- "只改 6 处即可跑通"——改动点是基于现有选项注入模式（`git-worktree-explorer` 的 `startServer` 写法）类推的，实际还取决于 matt 的 `enqueue()` 串行化是否会与发送阻塞冲突。
- `enqueue` 在 agent 空闲 vs 忙碌时的具体消费时机——文档只给了枚举注释（"Add to queue (default)"），没有更细的时序说明。

**低置信 / 未调查**
- 宿主在 `session` 断开后是否会重新 `joinSession`（`git-worktree-explorer` 也没有处理，`session.send` 抛错会走通用 500）。
- `session.rpc.queue.appendSteering` 的 `expectedPrompt` 乐观并发校验在 UI 场景下的实际表现（未在任一扩展中找到使用样例）。
- 是否会因为面板的 `GET /api/events` SSE 长连接与 `session.send` 同进程而互相阻塞（`enqueue()` 的锁粒度未逐一核实）。

**假设**
- 假设 `D:/git/github/awesome-copilot` 为 awesome-copilot 的上游或镜像副本；报告中所有路径均为本地绝对路径，未构造 GitHub URL（无法确认分支/SHA）。
- 假设用户所说"matt 这个插件的提示词"指的是面板里既有的卡片动作提示词（`buildActionPrompt` / `buildCopyPrompt` 的产物），而非全新内容。

---

## 8. 关键文件索引

| 用途 | 路径 |
|---|---|
| 被研究扩展入口 | `D:/git/github/awesome-copilot/extensions/git-worktree-explorer/extension.mjs` |
| 被研究扩展服务端 | `D:/git/github/awesome-copilot/extensions/git-worktree-explorer/server.mjs` |
| 被研究扩展前端 | `D:/git/github/awesome-copilot/extensions/git-worktree-explorer/public/app.js` |
| 被研究扩展清单 | `D:/git/github/awesome-copilot/extensions/git-worktree-explorer/copilot-extension.json` |
| 最小先例 | `D:/git/github/awesome-copilot/extensions/chat-cards/extension.mjs` |
| SDK 会话类型 | `C:\Users\whq52\AppData\Local\copilot\pkg\win32-x64\1.0.95\copilot-sdk\session.d.ts` |
| SDK canvas 类型 | `C:\Users\whq52\AppData\Local\copilot\pkg\win32-x64\1.0.95\copilot-sdk\canvas.d.ts` |
| SDK 消息选项 | `C:\Users\whq52\AppData\Local\copilot\pkg\win32-x64\1.0.95\copilot-sdk\types.d.ts` |
| 扩展编写权威指南 | `C:\Users\whq52\AppData\Local\Programs\Microsoft VS Code\661626d0e7\resources\app\extensions\copilot\assets\prompts\skills\create-canvas\SKILL.md` |
| 作者指南（send/hook） | `C:\Users\whq52\AppData\Local\Programs\Microsoft VS Code\661626d0e7\resources\app\extensions\copilot\node_modules.asar.unpacked\@microsoft\copilot-sdk-win32-x64\copilot-sdk\docs\agent-author.md` |
| 待改造面板入口 | `D:/git/ai/MattSkills/.github/extensions/matt-local-panel/extension.mjs` |
| 待改造面板服务端 | `D:/git/ai/MattSkills/.github/extensions/matt-local-panel/server.mjs` |
| 待改造面板前端 | `D:/git/ai/MattSkills/.github/extensions/matt-local-panel/client.js` |
| 待改造面板清单 | `D:/git/ai/MattSkills/.github/extensions/matt-local-panel/extension.json` |
| 运行态 MCP 配置 | `D:/ai/Users/.copilot/mcp-config.json` |

---

## 9. 脚注

[^1]: `D:/git/github/awesome-copilot/extensions/git-worktree-explorer/copilot-extension.json:1-4`（全文仅 name/version）；同目录 `extension.mjs:1-4`；`git-data.mjs:1`（`import { execFile }`）；全扩展 `executeCommand` 命中 0 次；文件清单来自目录遍历。

[^2]: `D:/git/github/awesome-copilot/extensions/git-worktree-explorer/public/index.html:20,29,30,32,33,34`（6 个静态按钮）；`public/app.js:562-568`（`actionButton` 工厂）；`public/app.js:650,670-674,695,710`（4 处 `Ask Copilot`）；`public/app.js:882-911`（`askCopilot` handler）；`public/app.js:1059-1064`（静态按钮 click 绑定）。

[^3]: `D:/git/github/awesome-copilot/extensions/git-worktree-explorer/server.mjs:261-282`（`/api/ask`）；`server.mjs:301-348`（`startServer` 注入 `sendPrompt`，见 `:305`,`:313`）；`server.mjs:116-131`（`buildNodeInspectionPrompt`）；`server.mjs:133-149`（`buildCommitInspectionPrompt`）；`server.mjs:151-163`（CSP）；`server.mjs:45-56`（`isAuthorizedRequest`，token 校验 `:55`，调用点 `:166`）；`extension.mjs:4`,`:76-79`；`extension.mjs` 全文 94 行（含 `actions: refresh` `:21-42`、`focus_node` `:43-68`）。

[^4]: `C:\Users\whq52\AppData\Local\copilot\pkg\win32-x64\1.0.95\copilot-sdk\session.d.ts:141-161`（`send` 语义与签名）、`:173-175`（`sendAndWait`）、`:199/:235/:311/:420/:437`（`on`/`openCanvases`/`abort`/`setTools`/`log`）；`types.d.ts:2944-3018`（`MessageOptions`）、`:2681-2685`（`immediate` 与 `responseSchema` 互斥）、`:2652-2657`（`mode` 枚举注释）；`canvas.d.ts:28-41`（`CanvasAction`）、`:50-62`（`CanvasDeclaration`，`actions?: Omit<CanvasAction,"handler">[]`）、`:81-99`（`CanvasOptions.actions` 带 handler）、`:116-131`（`createCanvas`）；`generated/rpc.d.ts:7902-7927`（`CanvasProviderInvokeActionRequest`，无消息字段）、`:20767`（`QueueAppendSteeringRequest`）、`:22364-22418`（`SendRequest`/`SendResult`）、`:33510-33586`（`session.rpc.queue.*`）；`AppData\Roaming\npm\node_modules\@github\copilot\copilot-sdk\extension.js`（1.0.20 副本，无 canvas 符号）。

[^5]: `D:/git/github/awesome-copilot/extensions/chat-cards/extension.mjs:39`（`let session = null`）、`:369-379`（`sendPrompt`）、`:1008-1009`/`:1032-1033`（HTTP 调用）、`:1212-1215`（`session = await joinSession(...)`）；`chat-cards/README.md:104`；`accessibility-kanban/extension.mjs:515-519`；`feedback-themes/extension.mjs:110-112`；`color-orb/extension.mjs:41-45`；`gesture-review/extension.mjs:166-171`；`diagram-viewer/extension.mjs:171-173`；`chronicle-stats/server.mjs:87-90`；`draw/server.mjs:404`；`pr-review/extension.mjs:59` 与 `pr-review/server.mjs:47-51`；`java-modernization-studio/extension.mjs:70-71` 与 `server.mjs:173`；`backlog-swipe-triage/extension.mjs:492-496`；`tiny-tool-town-submitter/extension.mjs:324-328` 与 `lib/copy-generator.mjs:111-116`；`sentry-triage/extension.mjs:995-998,1629-1638`；`work-hub/extension.mjs:112,178,189`；`where-was-i/extension.mjs:1125-1126,1249`；`edit-tutorial/extension.mjs:2536-2543`；`github-security/extension.mjs:9587-9590,9603`。

[^6]: `D:/git/ai/MattSkills/.github/extensions/matt-local-panel/extension.json:1-13`（无 `actions`）；同目录 `extension.mjs:1-51`（全文，`joinSession` 返回值丢弃见 `:51`，`session` 仅用于 `workingDirectory` 见 `:19,28,30`）；`server.mjs:568-574`（`createPanelServer` 选项）、`:1143-1161`（返回值）、`:984-1003`（`/api/handoff`）、`:709-800`（同源守卫）；`client.js:2011-2015`（`writeClipboard`）、`:2033-2047`（`copyPrompt`）、`:2050-2061`（`copyPreparedPrompt`）、`:2137-2157`（`copyShortcut`）、`:2046`/`:2057`（"仅复制"文案）；`index.html:207`（只读声明）、`:83-85`（按钮 title）；`actions.mjs:188`（`buildActionPrompt`）；`prompts.mjs:42`（`buildCopyPrompt`）；`prompt-templates.defaults.json`（`templateSetVersion: 5`）；`launch-server.mjs:57-73`（独立启动路径）。

[^7]: `C:\Users\whq52\AppData\Local\Programs\Microsoft VS Code\661626d0e7\resources\app\extensions\copilot\assets\prompts\skills\create-canvas\SKILL.md:44-58`（canvas 约束，`no privileged host bridge` 见 `:58`）、`:69-77`（action 规则）、`:79-81`（按需启动）、`:96`（`actions` 在 json 中的写法，无 handler）、`:101`（声明镜像字段）、`:104`（漂移拒绝行为）、`:116`（handler 映射）、`:125`/`:130`（校验与漂移征兆）；`copilot-sdk\docs\agent-author.md:296-319`（`session.send`/`sendAndWait` 示例）、`:365-372`（Gotchas，`setTimeout` 见 `:369`）、`:170-180`（`onUserPromptSubmitted` 语义）；`docs\examples.md:200-215`（follow-up + `setTimeout`）、`:581-603`（programmatic send）；`docs\extensions.md:59-60,64-67,72-77`；`awesome-copilot/docs/maintainers/canvas-evidence-and-metrics.md:84-96`（`session.send` 语义与 "Message admission is not success"）；`awesome-copilot/.github/scripts/canvas/error-handoff/runtime.mjs:382-388`（官方 handoff 发送写法）。

[^8]: 目录对比结果：`D:/git/ai/MattSkills/.github/extensions/matt-local-panel/*` 与 `D:/ai/Users/.copilot/extensions/matt-local-panel/*`（`extension.mjs` 2017B / `extension.json` 310B，SHA256 `06066AA8…EE2D5A`，byte-identical；7 个业务模块 + 4 个测试文件有差异，A 侧更新）；第三份副本 `C:\Users\whq52\.copilot\extensions\matt-local-panel`（与 B 同尺寸）；`D:/ai/Users/.copilot/mcp-config.json` 中 `matt` server 的 `args` 指向 C 盘副本；`D:/git/ai/MattSkills/.github/extensions/matt-local-panel/tests/`（19 个 `*.test.mjs`，`node --test "tests/*.test.mjs"`）；`tests/search-endpoint.test.mjs`（`createWorkspace`/`createPanel`/`post` helper 与 400/403/409/413 护栏范式）。

---

# 附录 A：三个追问的专项核查（第二轮）

> 追问：① 是否只有「给当前会话发新提示词」的能力？② 能否另起一个会话？③ 能否「填充但不自动发出」？

## A.1 能力全景（`CopilotSession` 完整 API）

```ts
// session.d.ts（逐字）
export declare class CopilotSession {
    readonly sessionId: string;
    readonly workflow: SessionWorkflowApi;      // @experimental
    get rpc(): ReturnType<typeof createSessionRpc>;
    get workspacePath(): string | undefined;
    get transcriptRecovery(): TranscriptRecovery | undefined;
    get capabilities(): SessionCapabilities;
    get ui(): SessionUiApi;
    get openCanvases(): OpenCanvasInstance[];

    send(prompt: string): Promise<string>;
    send(options: MessageOptions): Promise<string>;
    sendAndWait(prompt: string, timeout?: number): Promise<AssistantMessageEvent | undefined>;
    sendAndWait<TResult>(options: MessageOptions | string, responseSchema: ResponseSchema<TResult>, timeout?: number): Promise<TResult>;
    sendAndWait(options: MessageOptions, timeout?: number): Promise<AssistantMessageEvent | undefined>;

    on<K extends SessionEventType>(eventType: K, handler: TypedSessionEventHandler<K>): () => void;
    on(handler: SessionEventHandler): () => void;
    getEvents(): Promise<SessionEvent[]>;
    disconnect(): Promise<void>;
    [Symbol.asyncDispose](): Promise<void>;
    abort(): Promise<void>;
    setModel(...): Promise<void>;
    setAutoTier(autoTier: AutoTier | null): Promise<ModelSwitchAutoTierResult>;
    setTools(tools: Tool[]): Promise<void>;
    log(message: string, options?: {...}): Promise<void>;
}
```

**顶层没有任何 prefill / draft / 输入框写入方法。** `SessionUiApi` 只有 `elicitation / confirm / select / input`（弹窗），不碰 composer[^9]。

## A.2 问题①：只有「发新提示词」吗？

不完全是。`session.rpc.*` 有 **约 45 个命名空间**（`providers`、`sandbox`、`model`、`mode`、`plan`、`tasks`、`queue`、`history`、`commands`、`skills`、`mcp`、`lsp`、`tools`、`ui`、`permissions`、`workspace` …）[^9]。与「影响会话内容」相关的可归为四类：

| 类别 | API | 效果 |
|---|---|---|
| 发消息 | `send` / `sendAndWait` | 向当前会话投递用户消息 |
| 队列操控 | `rpc.queue.*`（11 个方法） | 插入/移动/改文本/撤回/暂停 drain |
| 后台任务 | `rpc.tasks.startAgent` | 在当前会话内起**后台 agent** |
| 系统级 | `systemMessage`、`hooks.onUserPromptSubmitted.additionalContext`、`setTools`、`setModel` | 改系统提示/追加隐藏上下文/换工具/换模型 |

所以「只有发提示词」是**上一轮的简化说法**；准确表述是：**只能作用于当前会话**，但作用方式不止「发一条消息」。

## A.3 问题②：能另起一个会话吗？

**不能直接建，但能间接。** 三个层次[^10]：

**（a）能 —— 当前会话内起后台 agent（最实用）**

```ts
// rpc.d.ts:32215-32311（@experimental）
tasks: {
    startAgent: (params: TasksStartAgentRequest) => Promise<TasksStartAgentResult>;
    list / register / update / refresh / waitForPending / getProgress
    promoteToBackground / cancel / remove / sendMessage;
};

// rpc.d.ts:27173
export interface TasksStartAgentRequest {
    agentType: string;    // 'explore' | 'task' | 'general-purpose'
    prompt: string;
    name: string;
    description?: string;
    model?: string;
}
export interface TasksStartAgentResult { agentId: string; }   // 不是 sessionId
```

真实用例（`duplicate-review-board/extension.mjs:46-53`）：

```js
if (!session.rpc.tasks?.startAgent) throw new Error("This runtime does not support background agent tasks. ...");
const { agentId } = await session.rpc.tasks.startAgent({
    agentType: "general-purpose",
    name: `duplicate-group-${item.number}`,
    description: `Compare duplicate report #${number}, group ${item.number}`,
    prompt: buildReviewPrompt({ number, item, instanceId, guidance }),
});
```

注意：`startAgent` 返回的是 `agentId`（后台任务 ID），**不是新会话**；运行时会把请求强制绑定到当前 `sessionId`（`extension.js`: `connection.sendRequest("session.tasks.startAgent", { ...params, sessionId })`）。且**无专门授权弹窗**——审批发生在子 agent 执行期[^10]。

**（b）不能 —— 直接创建顶层 chat / app 子会话**

```text
awesome-copilot/docs/maintainers/canvas-evidence-and-metrics.md:84-88
The supported extension API joins the current session; it does not directly
create app child sessions. Consequently the handoff sends a request to the parent
agent using `session.send`, and the parent uses `create_session` and reports the
actual returned child ID (or a creation error) through the canvas's
`record_error_handoff` action.
```

`sessions.open` / `sessions.fork` / `agentRegistry.spawn` 只存在于 `createServerRpc`（CLI 侧），canvas 扩展走的是 `createSessionRpc`，`runtime.node` 里 `session.sessions.open` / `session.sessions.fork` 命中 **0 次**[^10]。

**（c）间接 —— 让父 agent 去建**

官方推荐写法（`tiny-tool-town-submitter/extension.mjs:316-328`）：

```js
const sessionRequest = [
    "Create a new local project session in the current project for Tiny Tool Town readiness improvements.",
    "Use the create_session tool with the current project_id, coordinate_with_creator: true, notify_on_idle: once, and name: Tiny Tool readiness.",
    "Set kickoff mode to autopilot and use this exact kickoff prompt:",
    ...
    "After the tool succeeds, reply with a one-line confirmation. Do not implement the findings in this current session.",
];
await activeSession.send({ prompt: sessionRequest, mode: "immediate", displayPrompt: "Start Tiny Tool readiness session" });
```

即：**扩展不能建会话，但可以请求父 agent 建**。代价是这会真实发一条消息（与问题③冲突）[^10]。

## A.4 问题③：能「填充但不自动发出」吗？

**结论：canvas 扩展没有原生 prefill API。** 唯一名为 `prefillInput` 的字段是 slash 命令**返回给宿主**的展示结果，扩展无法调用[^9]：

```ts
// rpc.d.ts:26293（@experimental）
export interface SlashCommandAddTimelineEntryResult {
    kind: "add-timeline-entry";
    entry: SlashCommandTimelineEntry;
    /** Optional text the host should prefill into the input editor. */
    prefillInput?: string;
    ...
}
```

**关键背景：VS Code 侧确实有 prefill 机制，但 canvas 够不着。**

```js
// workbench.desktop.main.js:1086 —— workbench.action.chat.open 的参数消费
if (t?.query && (t.isPartialQuery
    ? (b.input.showScrollbarUntilAccept(), b.setInput(t.query))   // ← 只填不发
    : (b.setInput(t.query), y = b.acceptInput())));                // ← 填并发送
```

NLS 原文：*"Whether the query is partial; it will wait for more user input"*。`workbench.action.chat.newChat` 同样接受 `{inputValue, isPartialQuery}`[^11]。

但 canvas 扩展是独立 Node 进程（`extension_bootstrap.mjs`），只注册 `@github/copilot-sdk` 解析钩子，**没有注入 `vscode` 模块**；SDK 的 `executeCommand` 全部是 CLI 的 slash 命令 RPC，与 `workbench.action.*` 无关；canvas 页面跑在 `sandbox: true, contextIsolation: true, nodeIntegration: false` 的 BrowserView 里，preload 只暴露 `__vscode_helpers`（`executeCommand` 计数 0）[^11]。

对照证据：真正的 VS Code 扩展可以做到——`ms-vscode.vscode-chat-customizations-evaluations-1.0.9/client/out/extension.js:25053`：

```js
await vscode2.commands.executeCommand("workbench.action.chat.open", { query, isPartialQuery: false });
```

**这条通道属于 extension host API，canvas 扩展不在其中**[^11]。

### A.4.1 唯一可行的近似方案：入队 + 冻结 drain

`session.rpc.queue.setDrainPaused` 的注释直接给出了语义[^12]：

```ts
/**
 * Acquires or releases the queued-lane drain pause.
 * Acquisition is exclusive and non-idempotent: `paused: true` against an already-paused
 * session fails with `queue_already_paused`. The pause is never released automatically —
 * it is not tied to the caller's lifetime, so a client that exits without sending
 * `paused: false` leaves the lane frozen. Release is unowned: `paused: false` clears the
 * pause for any caller, including one that never acquired it.
 */
setDrainPaused: (params: QueueSetDrainPausedRequest) => Promise<void>;
```

配套：

```ts
// rpc.d.ts:20935-21008
export interface QueueInsertMessage {
    prompt: string;
    displayPrompt?: string;
    attachments?: Attachment[];
    agentMode?: SendAgentMode;
    /** `system` is rejected: it would hide the inserted row from `pendingItems` and make it
     *  unaddressable while still executing, so inserted items must stay visible. */
    source?: string;
    /** Accepted for SendOptions compatibility but ignored; insertion scheduling is controlled
     *  by the queue drain state. */
    wait?: boolean;
}

// rpc.d.ts:21045-21092
export interface QueuePendingItems {
    id: string;
    messageId?: string;
    kind: QueuePendingItemsKind;   // "message" | "command"
    displayText: string;           // ← 只有 displayText，读不回 prompt 原文
    agentMode: SendAgentMode;
    source?: string;
}
```

**推荐实现**：

```js
// 1. 冻结队列通道（先处理 queue_already_paused）
await session.rpc.queue.setDrainPaused({ paused: true });

// 2. 插入待发项（不产生 turn，不消耗 send）
const { id } = await session.rpc.queue.insertAt({
    position: 0,
    message: { prompt: draftText, displayPrompt: draftText, source: "extension:matt-local-panel" },
});

// 3. 用户点「发送」时才释放闸
await session.rpc.queue.setDrainPaused({ paused: false });
```

行为证据：VS Code Copilot CLI 自己的队列管理面板就是这么工作的（`cli-main.js:3101`：打开面板时 `setDrainPaused({paused:!0})`，关闭时 `setDrainPaused({paused:!1})` 带 5 次重试）[^12]。

**四个必须接受的代价**：

| 代价 | 说明 |
|---|---|
| **不是输入框** | 内容出现在**待发队列面板**，不是 composer。用户看到的是「排队中的消息」而非「已填好的输入框」 |
| **读不回原文** | `pendingItems` 只给 `displayText`，完整 prompt 必须由扩展自己保存 |
| **会话级独占、无主** | 暂停期间**用户自己输入的消息也会被冻住**；扩展崩溃不发 `paused: false` 会导致会话队列**永久冻结** |
| **版本要求** | `insertAt` / `setDrainPaused` / `sendNow` 需宿主 ≥ 1.0.88/1.0.95；VS Code 内嵌的 `@github/copilot` 1.0.73 只有 `pendingItems / removeMostRecent / clear`[^12] |

`sendNow({id})` **不是**释放暂停的对应物——它只在有 live turn 时把消息推进 steering 车道，空闲时返回 `steered: false`[^12]。

### A.4.2 次选：插入后立即撤回，草稿由扩展自持

```js
await session.rpc.queue.insertAt({ position: 0, message: { prompt } });
await session.rpc.queue.withdrawMessage({ messageId, expectedPrompt: prompt });
// { removed: true, interrupted: false } → 扩展自己保存 draft，等用户点发送时再 send
```

文档原文：*"A client retaining the original draft may restore it only when `removed` is true."*[^12] 这本质上是「自己管草稿」，不产生任何可见的待发项——但至少不会永久冻结会话。

### A.4.3 排除项：`sendAttachmentsToMessage`

`rpc.extensions.sendAttachmentsToMessage` 只能往 composer 推**附件 pill**，正文不行[^9]。

## A.5 三问结论汇总

| 问题 | 答案 | 依据 |
|---|---|---|
| ① 只有「给当前会话发新提示词」？ | 否，能力更广：队列操控、后台 agent、系统提示改写。但**作用域始终是当前会话** | A.1/A.2[^9] |
| ② 能另起会话？ | **不能直接建**；能起会话内后台 agent（`tasks.startAgent`）；能让父 agent 建（`create_session`，但要真发消息） | A.3[^10] |
| ③ 能填充不发送？ | **没有原生 prefill**。唯一近似是 `setDrainPaused(true)` + `insertAt`，内容进**待发队列**而非输入框，且会冻住整个会话的队列 | A.4[^11][^12] |

## A.6 对 matt-local-panel 的建议（修正上一轮方案）

上一轮报告的「6 处改动」仍然成立，但要按用户的真实诉求分层：

**第一层（低风险，推荐先做）**：保持「复制到剪贴板」，只把 UI 文案改准确。这是目前唯一**零副作用**的「填充」——用户自己粘贴、自己按回车，完全符合「不要自动发出」。

**第二层（中风险，可选）**：加「发送到当前会话」按钮（`session.send`），但必须：
- 失败/无 session 时回落为复制（`chat-cards` 范式）；
- 文案写「已投递，等待 Copilot 处理」而非「已发送」；
- 提供 `mode: "enqueue"` 默认，不打断用户当前对话。

**第三层（高风险，谨慎）**：`setDrainPaused + insertAt` 实现「待发队列」语义。需要：
- 严格 `try/finally` 释放闸，防止会话永久冻结；
- 先探测 `session.rpc.queue.insertAt` 是否存在（版本兼容）；
- 处理 `queue_already_paused`（CLI 队列面板已开时不要抢）；
- UI 明确告知用户「消息已进入队列但尚未发送」。

**不建议**：`tasks.startAgent` 或让父 agent `create_session`——都会真实消耗一轮 agent，与「不要自动发出」直接冲突。

## A.7 附录脚注

[^9]: `C:\Users\whq52\AppData\Local\copilot\pkg\win32-x64\1.0.95\copilot-sdk\session.d.ts`（`CopilotSession` 完整类定义、`SessionUiApi`）；`types.d.ts:859`（`SessionUiApi` 仅四个弹窗方法）；`generated\rpc.d.ts:26293`（`SlashCommandAddTimelineEntryResult.prefillInput`）；`rpc.d.ts:31496-33729`（`createSessionRpc` 命名空间全集，约 45 个）；`rpc.d.ts` 中 `completions` / `extensions.sendAttachmentsToMessage` / `commands` 定义。全 SDK 关键词扫描：`prefill` 仅 1 处（`prefillInput`）、`draft` 仅 2 处（`withdrawMessage` 注释与 fusion phase）、`inputBox`/`setInput`/`inputValue`/`suggestedPrompt`/`pendingPrompt` 均 0 命中。

[^10]: `generated\rpc.d.ts:32215-32311`（`session.rpc.tasks` 全量方法）、`:27173`（`TasksStartAgentRequest`）、`:27201`（`TasksStartAgentResult.agentId`）；`extension.js`（`startAgent: async (params) => connection.sendRequest("session.tasks.startAgent", { ...params, sessionId })`）；`D:\git\github\awesome-copilot\.github\extensions\duplicate-review-board\extension.mjs:46-53` 与 `external-plugin-rereview-board\extension.mjs:33-39`（两处真实用法）；`D:\git\github\awesome-copilot\docs\maintainers\canvas-evidence-and-metrics.md:84-88`（官方判定不能直接建子会话）；`extensions\tiny-tool-town-submitter\extension.mjs:316-328`（父 agent `create_session` 间接路径）；`session-events.d.ts:1060`（`PermissionRequest` 联合无 background-agent 类别）；`workflow.d.ts:163,233` 与 `docs\workflows.md:78,117,189`（`WorkflowHandle` 不创建会话）。

[^11]: `C:\Users\whq52\AppData\Local\Programs\Microsoft VS Code\661626d0e7\resources\app\out\vs\workbench\workbench.desktop.main.js:1086`（`workbench.action.chat.open` 的 `isPartialQuery` 分支：`setInput` vs `acceptInput`）、`:1263`（第一方调用示例 `{mode:"agent",query:"@vscode ",isPartialQuery:!0}`）、`:3314`（`isPartialQuery` 的 args schema）；`out\nls.messages.js:4`（*"Whether the query is partial; it will wait for more user input"*）；`out\vs\sessions\sessions.desktop.main.js:1084,3340`（`newChat` 的 `inputValue/isPartialQuery`）；`preloads\extension_bootstrap.mjs` 与 `extension_sdk_resolver.mjs`（canvas 进程只注册 SDK 解析钩子，无 `vscode` 注入）；`copilot-sdk\canvas.d.ts`（`CanvasHostContextCapabilities` 仅 `{canvases?: boolean}`）；`create-canvas\SKILL.md:58`（*"no privileged host bridge"*）；`mainImpl.js:62`（BrowserView `nodeIntegration:!1, contextIsolation:!0, sandbox:!0`）；`preload-browserView.js:4`（仅暴露 `__vscode_helpers`，`executeCommand` 0 命中）；对照 `ms-vscode.vscode-chat-customizations-evaluations-1.0.9\client\out\extension.js:25053`（真 VS Code 扩展可调用 `executeCommand`）。

[^12]: `generated\rpc.d.ts:21156-21167`（`QueueSetDrainPausedRequest` 与 drain 暂停注释）、`:33574-33578`（`setDrainPaused` 方法签名）、`:20935-21008`（`QueueInsertMessage`，含 `wait` 与 `source: system` 拒绝说明）、`:21045-21092`（`QueuePendingItems` / `QueuePendingItemsResult`，`displayText` 无 prompt 原文）、`:21130-21153`（`QueueSendNowRequest`/`QueueSendNowResult.steered`）、`:21228-21262`（`QueueWithdrawMessageRequest`/`Result`）、`:21115-21127`（`QueueRemoveMostRecentResult`）；`schemas\api.schema.json:12258-12288`（`setDrainPaused` 返回 `null`，`stability: experimental`）、`:12540`（`session.queue.process` 为 `internal`）；`prebuilds\win32-x64\runtime.node`（`set_queue_drain_paused`、`pop_next_queued_item`、错误码 `queue_already_paused`/`send_now_blocked`）；CLI 自身用法 `cli-main.js:3101`（队列面板打开 `setDrainPaused({paused:!0})`、关闭 `setDrainPaused({paused:!1})` 带 5 次重试）；版本差异：`1.0.73` 仅有 `pendingItems/removeMostRecent/clear`，`1.0.88/1.0.89/1.0.95` 具备 `insertAt/setDrainPaused/sendNow`；本机 `matt-local-panel` 与 `D:\git\ai\Board`、`HermesPeninsulaPlugin`、`code-context` 对 `setDrainPaused`/`pendingItems` 零命中，唯一相关为 `Board\.github\extensions\project-hub\agent.mjs:49`（仅 `send({mode:"enqueue"})`，未配合 drain）。
