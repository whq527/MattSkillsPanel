# 「本机是否启用」标记与 ADR-0005 的冲突

Type: grilling
Status: resolved
Updated: 2026-12-06 22:50:12

## Question

用户要两个标记：`invocation`（主动/被动，可从上游 frontmatter `disable-model-invocation` 派生，属于源文件事实）和 `effective`（本机是否启用，属于**这台机器的事实**）。第二个撞上了 ADR-0005 的三条明文：目录随扩展发布、运行时不读用户级技能目录、不联网、不自动同步。

候选走向：

- **A**：只做 `invocation`，`effective` 彻底不做。代价：看板 27 条里有 10 条在本机其实没启用，用户点开会困惑。
- **B**：运行时读 `C:/Users/whq52/.gemini/config/skills` 探测。代价：改 ADR-0005，且把"我这台机器的路径"写进随扩展发布的代码——别人装了就是错的状态。
- **C**：构建期注入一次性快照（`effective` 作为构建时的静态字段）。代价：承认它会过期，而且过期不可见。
- **D**：`effective` 不进仓库，做成面板本地偏好（`ui-preferences.mjs` 一类），由用户在本机标一次。

要拍的是：`effective` 到底存不存在、存在哪一层、以及为它要不要动 ADR-0005。

## Answer

**结论：做运行时探测 + 未知态（原候选 E）。事实不落盘、不进任何随发布产物；ADR-0005 收窄一句，并由新 ADR 补充。**

### 1. 先修前提

票面「看板 27 条里有 10 条在本机其实没启用」在 2026-12-06 22:41 实测**不成立**：

| 目录 | 项数 | 27 篇缺几条 |
|---|---|---|
| `~/.gemini/config/skills` | 29 | 0 |
| `~/.copilot/skills` | 30 | 0（只多 `code-dev-routing`） |
| `~/com.ai-toolbox/skills` | 57 | 0 |

`~/.gemini/config/skills` 的 mtime 是当日 22:36，本次会话 22:40 开始。map 的 Notes 记的「31 项 / 39 个 Matt 技能」同样已过期。三处数字三个样、其中一处几小时前还在动——`effective` 是**易腐的环境事实**，取值在小时级尺度上会变。这一条直接否掉 C 与 D：任何「存一次、长期展示」的方案都会以确定的口吻说错话。

### 2. 拍板：把这个量一分为二

- **内容事实**（`invocation`）——来自上游 `SKILL.md` 的 frontmatter，属于 27 篇本身，进 `skills/index.json`，随发布走。ADR-0005 管的是这一类。
- **环境事实**（`effective`）——属于「这台机器的此刻」，一次请求算一次，**不落盘、不进产物、不缓存**。

### 3. 实现契约

1. **不写 `skills/index.json`**，不加本地偏好文件，不加构建期字段。
2. **探测目录解析**（三级，沿用 `data-directory.mjs` 的注入风格）：
   - 显式：环境变量 `MATT_PANEL_SKILLS_DIR`，或 `createPanelService({ skillProbeDirectory })`；
   - 宿主默认：仅 `--plugin-ui`（Antigravity 插件入口）→ `path.join(os.homedir(), '.gemini/config/skills')`；
   - 其余宿主：**不猜，一律未知**。VS Code/Copilot 侧真正加载哪个目录尚未核实，猜就只是把 B 的老毛病换个马甲。
3. **判据只是「装没装」**：目录名存在即已安装。面板不复刻宿主的加载规则，所以**徽章文案用「本机已装 / 未装」，不用「启用」**——「启用」是宿主行为，面板断言不了。若坚持「启用」二字，改文案即可，逻辑不变。
4. **响应走信封，per-row 三键不动**：

```json
{
  "skills": [ { "name": "...", "command": "/...", "summary": "..." } ],
  "environment": {
    "skillsDirectory": "<绝对路径>" ,
    "provenance": "explicit" ,
    "installed": { "to-tickets": true }
  }
}
```

   - `installed === null` → 未知（探测失败或未配置），前端**不渲染任何徽章**；
   - `installed` 有值但缺某个 name → 未装；
   - `Object.keys(skill)` 仍是三键，`tests/markdown-server.test.mjs:1300` 不红；「`find-skills` 不得进 `skills` 数组」的断言天然成立。
5. **渲染**：只改列表页 `renderSkillList`（`client.js:866` 附近），复用 `.status-chip` + `.tone-*`；已装绿、未装灰、未知不渲染。详情页不动（口径已定：徽章只做列表页）。
6. **读法**：每次 `GET /api/skills` 做一次 `readdir` 建 `Set`，再逐项比对，不缓存；`ENOENT`/`EACCES` → `installed: null`。

### 4. ADR 动法

- 新增 `docs/adr/0007-environment-facts-vs-content-facts.md`，标题后缀「（补充 ADR 0005）」，沿用 ADR-0006 第 5 条「（补充 ADR 0004）」的既有写法。
- ADR-0005 里「不在运行时读取用户级技能目录」收窄为：**不读取其内容；仅允许读取目录名清单以回答「本机是否安装」，读取失败即未知；该事实不得进入发布产物、不得缓存落盘**。
- 另两条（不联网、不自动同步）不动：本地 `readdir` 不构成同步，也不出网。

### 5. 影响与未决

- `invocation` 仍按票 04 的「必改 5 处」走；`effective` 不新增 per-row 字段，票 04 的清单不变。
- 新增断言（3 条）：探测目录缺失 → `environment.installed === null`；`MATT_PANEL_SKILLS_DIR` 指向临时目录 → 装/未装区分正确；per-row 三键保持。
- **未核实**：VS Code/Copilot 侧的真实技能加载目录（`.copilot/skills` 只是存在 30 项，是否被该宿主加载未验）。正因为不确定，默认取值是「未知」而非猜测。
