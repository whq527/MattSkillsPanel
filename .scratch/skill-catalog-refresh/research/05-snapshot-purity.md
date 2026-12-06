# 研究：快照纯度与 13 篇差异归属

针对票据 `05-snapshot-purity.md`：`skills/en/` 的 27 篇英文快照里，哪些差异是本地编辑、哪些只是上游漂移；能不能整批覆盖。

（路径简写：`REPO` = `.github/extensions/matt-local-panel/skills/en/<name>.md`；`SRC` = `C:/Users/whq52/com.ai-toolbox/skills/<name>/SKILL.md`；`UP` = `D:/git/github/skills/skills`。）

## 结论先说

- **27 篇里 14 篇与源逐字节相同、13 篇不同、0 缺失**，与分诊复核一致；13 篇的差异**全部是上游漂移**，没有第二处本地编辑。
- **本地编辑只有一处**：`to-tickets` 第 79-80 行 `**Updated:** <written by the structured tools as …>` + 空行，`git blame` 精确指到 `ed758a8`，其余全部行都归 `a1b92ca`。
- **纯度判据只能用 git，不能用"与源相同"**：内容判据会把上游漂移误判成本地编辑（13 篇里 12 篇就是这种情况）；反过来，`to-tickets` 也有上游漂移，删两行仍不等于源。
- **安装副本就是真上游**：27 篇 `SRC` 与 `UP` **逐字节相同**（0 差异），所以"与安装目录不同"等价于"上游在我们导入之后改过"。
- **可安全覆盖的白名单 = 27 篇全部**，判据是「该文件在 git 里除 `a1b92ca` 外无其它提交」——`to-tickets` 的 `ed758a8` 已由本次覆盖抹平，之后整批覆盖不需要人工逐篇看差异。
- **一个必须写进刷新 skill 的坑**：仓库工作区文件与源都是 **CRLF**，而 git blob 存的是 LF（`core.autocrlf=true`）。拿 `git show` 的输出（LF）直接跟源（CRLF）比，会误报 27 篇全部不同；「逐字相同」要按**工作区字节**比，或者两边都做 LF 归一化。

## 方法

1. 逐篇 `cmp` 工作区字节：`REPO` vs `SRC`。
2. 对每篇 `git log --format=%h -- REPO` 取提交归属。
3. 对差异篇目出 `difflib.unified_diff`（LF 归一化，仅用于可读，不用于判定相等）。
4. 用 `SRC` vs `UP` 的 27 篇字节比对，反证「安装副本 = 上游原文」。
5. 覆盖 `to-tickets` 后按同样口径复测。

## 27 篇清单与状态

| # | 篇目 | 覆盖前 vs SRC | git 提交 | 差异归属 |
|---|------|---------------|----------|----------|
| 1 | ask-matt | 不同（2 hunk） | a1b92ca | 上游漂移 |
| 2 | code-review | 不同（4 hunk） | a1b92ca | 上游漂移 |
| 3 | codebase-design | 逐字节相同 | a1b92ca | — |
| 4 | diagnosing-bugs | 逐字节相同 | a1b92ca | — |
| 5 | domain-modeling | 不同（1 hunk） | a1b92ca | 上游漂移 |
| 6 | grill-me | 逐字节相同 | a1b92ca | — |
| 7 | grill-with-docs | 逐字节相同 | a1b92ca | — |
| 8 | grilling | 不同（1 hunk） | a1b92ca | 上游漂移 |
| 9 | handoff | 不同（+2 行） | a1b92ca | 上游漂移 |
| 10 | implement-spec | 不同（2 hunk） | a1b92ca | 上游漂移 |
| 11 | implement | 不同（2 hunk / 3 行） | a1b92ca | 上游漂移 |
| 12 | improve-codebase-architecture | 不同（2 hunk） | a1b92ca | 上游漂移 |
| 13 | pr | 逐字节相同 | a1b92ca | — |
| 14 | prototype | 不同（1 hunk / 2 行） | a1b92ca | 上游漂移 |
| 15 | research | 逐字节相同 | a1b92ca | — |
| 16 | retro | 不同（1 hunk） | a1b92ca | 上游漂移 |
| 17 | setup-matt-pocock-skills | 不同（4 hunk） | a1b92ca | 上游漂移 |
| 18 | tdd | 逐字节相同 | a1b92ca | — |
| 19 | teach | 逐字节相同 | a1b92ca | — |
| 20 | to-questionnaire | 逐字节相同 | a1b92ca | — |
| 21 | to-spec | 逐字节相同 | a1b92ca | — |
| 22 | to-tickets | 不同（2 hunk） | **ed758a8** + a1b92ca | **本地编辑 1 处 + 上游漂移 1 处** |
| 23 | triage | 逐字节相同 | a1b92ca | — |
| 24 | wait-what | 逐字节相同 | a1b92ca | — |
| 25 | wayfinder | 不同（1 hunk） | a1b92ca | 上游漂移 |
| 26 | wizard | 逐字节相同 | a1b92ca | — |
| 27 | writing-for-agents | 逐字节相同 | a1b92ca | — |

## 逐篇差异（repo → src，`-` 是本仓库、`+` 是安装目录）

### to-tickets（唯一含本地编辑）

1. 第 79-80 行，**本地编辑**（`ed758a8`）——源里没有这两行：

   ```
   -**Updated:** <written by the structured tools as 2026-11-29 12:05:00; use that format when writing by hand>
   -
   ```

2. 第 87-91 行附近，**上游漂移**——`## Parent` 段整体改写：

   ```
   -## Parent
   +## Parent (optional)

   -A reference to the parent issue on the tracker (if the source was an existing issue, otherwise omit this section).
   +The parent issue's title followed by its reference on the tracker.
   ```

→ 删两行做不到「与源逐字相同」，只能整篇覆盖。已在本次执行（见「落地」）。

### ask-matt（2 hunk，上游漂移）

- 分支说明：`Each ticket is self-contained, so the last one's context is disposable.` → `Each run needs only its ticket and the spec, so the last one's context is disposable.`
- Context hygiene：`Each /implement then starts fresh, working from the ticket.` → `… working from the ticket and its spec.`
- 归属：上游把"每张票自足"换成"每次运行只需要票 + 规格"。

### code-review（4 hunk，上游漂移）

- 开篇：`Two-axis review of the diff between HEAD and a fixed point…` → `Two-axis review of the changes since a fixed point…`
- 取 diff 的命令整段换掉：`git diff <fixed-point>...HEAD`（三点，对 merge-base）→ `git diff --merge-base <fixed-point>` **再加未跟踪文件**（`git ls-files --others --exclude-standard`）。
- 两处子代理 prompt 清单：`The (full) diff command and commit list.` → `Both diff commands and the commit list.`
- 归属：上游把范围从"已提交改动"扩到"含未跟踪文件"。

### domain-modeling（1 hunk，上游漂移）

- `Most repos have a single context:` → `Most repos have a single [bounded context](https://martinfowler.com/bliki/BoundedContext.html), in the DDD sense:`

### grilling（1 hunk，上游漂移）

- 删掉一句：`Don't block on it: a running exploration is an unsettled prerequisite, so only the questions downstream of it wait for the sub-agent to report; ask the rest of the frontier now.`

### handoff（+2 行，上游漂移）

- 新增一段：`Start the document with the date and time you wrote it, and tell the next agent that every claim was true then but may have moved on: check any state (branches, PRs, issues) before acting on it.`

### implement-spec（2 hunk，上游漂移）

- `Start every subagent with a fresh context window.` → `Delegate all hands-on work, including debugging, to subagents, each started with a fresh context window.`
- 第 8 步：`If a draft PR exists, mark it ready for review.` → `… rewrite its body (keeping the closing references), comment the code review's reports on it and mark it ready for review.`

### implement（2 hunk / 3 行，上游漂移）

- `fetch it from the issue tracker` → `fetch it (and its spec, if any) from the issue tracker`。
- 顺序调换：`Once done, call … "code-review"` + `Commit your work` → 先 `commit your work`，再 `call … "code-review" … Commit any fixes on top.`

### improve-codebase-architecture（2 hunk，上游漂移）

- `call the Skill tool with "grilling" to walk the decision tree` → `call the Skill tool twice, for "grilling" and "domain-modeling". Walk the decision tree`
- 删掉 `Side effects … call the Skill tool with "domain-modeling" to keep the domain model current as you go:` 的从句（合并进上一条）。

### prototype（1 hunk / 2 行，上游漂移）

- 两条分支从句被压缩：`Build a single shareable HTML file (free-play buttons plus tabbed guided walkthroughs) …` → `read [LOGIC.md](LOGIC.md).`；`Generate several radically different UI variations …` → `read [UI.md](UI.md).`（施工细节搬进了子文件）

### retro（1 hunk，上游漂移）

- `for the writing style guide` → `for the style guide to steering files`

### setup-matt-pocock-skills（4 hunk，上游漂移）

- 探索项：`Monorepo signals: a pnpm-workspace.yaml, a workspaces field…` → `[Bounded contexts](https://martinfowler.com/bliki/BoundedContext.html), in the DDD sense. Almost every repo has just one.`
- 跳过条件：`Section C when there's no monorepo` → `Section C when there's only one bounded context`。
- Section C：`only when exploration found monorepo signals` → `only when exploration found several bounded contexts`。
- 新增一行：`On GitLab, end the ### Issue tracker summary with: "Write merge request (MR) descriptions with the pr skill."`
- 第 5 步收尾：删掉 `and which engineering skills will now read from these files`。

### wayfinder（1 hunk，上游漂移）

- Prototype 条目：删掉 `Raise the fidelity of the discussion by making a cheap, rough, concrete artifact to react to (an outline, a rough take, a stub, or UI/logic code) by`。

## 白名单（可直接覆盖，无人工复核）

27 篇全部，依据「git 里除 `a1b92ca` 外无本地提交」。名单：`ask-matt`、`code-review`、`codebase-design`、`diagnosing-bugs`、`domain-modeling`、`grill-me`、`grill-with-docs`、`grilling`、`handoff`、`implement-spec`、`implement`、`improve-codebase-architecture`、`pr`、`prototype`、`research`、`retro`、`setup-matt-pocock-skills`、`tdd`、`teach`、`to-questionnaire`、`to-spec`、`to-tickets`（覆盖后）、`triage`、`wait-what`、`wayfinder`、`wizard`、`writing-for-agents`。

判据可机器化：`git log --format=%h -- <file> | grep -v a1b92ca` 为空 ⇒ 可覆盖。刷新 skill 只需在新会话里跑这一条判定，不必读 diff 内容。

## 落地（本次已执行）

- `to-tickets` 整篇覆盖：覆盖前 `sha256 = 688cb905…f134`，覆盖后 `63661ca4…658c`，与 `SRC` 逐字节相同；`git diff` 只有 2 增 4 删。
- 覆盖后复测 27 篇：**15 篇逐字节相同**，12 篇仍为上游漂移（`ask-matt`、`code-review`、`domain-modeling`、`grilling`、`handoff`、`implement-spec`、`implement`、`improve-codebase-architecture`、`prototype`、`retro`、`setup-matt-pocock-skills`、`wayfinder`），留待刷新阶段整批覆盖。
- 提交 `287d8f5`（`fix(技能快照): to-tickets 整篇用安装目录原文覆盖`），只动这一个文件。
- `skills/en/` 目录的提交史：`a1b92ca`（首次导入）、`ed758a8`（注入污染行）、`287d8f5`（本次覆盖）。**`ed758a8` 仍留在历史里**——它是已发生的提交，内容层面的"本地编辑"已被覆盖抹平，但历史条目本身要清掉只能改写历史，本票不做。

## 未决 / 交给后续

- `zh/to-tickets.md` 相对新英文已过期（`## Parent` 段与"Updated 由工具写入"说明都变了）——按票面属翻译阶段。
- 刷新 skill 里要写明两条口径：①纯度判据是「无本地提交」而非「与源相同」；②「逐字相同」按工作区字节判，别拿 `git show`（LF）比源（CRLF）。
