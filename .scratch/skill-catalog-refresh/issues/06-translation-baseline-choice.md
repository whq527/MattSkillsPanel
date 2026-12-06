# 译文基线记在哪一层

Type: grilling
Status: resolved
Blocked by: 01

## Question

票 01 会把技术上可行的几种指纹位置摊开。这一票负责选一个，并说清它怎么用：

- 每篇 `skills/zh/<name>.md` 的 frontmatter 里加 `aligned-en-sha`（或内容 hash）——最贴身，但会碰到"两份快照的 frontmatter 必须与源一致"的既有说法。
- 目录级单一 `upstreamRevision`（写在 `index.json` 或独立 manifest）——最省事，但一篇过期会连累全部显示为过期。
- 两者并用：目录级记"这次刷新对齐到哪次"，每篇记"我这篇是否被动过"。

要顺带定的：谁消费这个标记（测试断言？面板上"本页译文基于 <sha>"一行？还是只给人看）、过期时是报错还是只在 UI 提示。

## Answer

**决定：每篇 `skills/zh/<name>.md` 的 frontmatter 顶层记 `aligned-en-sha`，值为它所对齐的那一版英文快照全文的 sha256；消费者只有一条测试断言——不做 UI、不改 `index.json`、不改构建脚本。**

### 1. 记在哪、写成什么样

- **位置**：`skills/zh/<name>.md` 的 frontmatter，紧接 `description` 之后、`disable-model-invocation` 之前；`pr.md` 的 `metadata:` 嵌套块仍留在末尾。27 篇一律。
- **值**：`aligned-en-sha: <64 位小写 hex>`，等于 `sha256( LF 归一化后的 skills/en/<name>.md 全文 )`。
- **必须含 frontmatter**：`description` 是译文的一部分，源改了它译文就该重译；只算正文会漏掉这种漂移。
- **必须 LF 归一化**：工作区 `core.autocrlf=true`（ADR-0002 记录的前提），不归一化会让换行差异伪造出"全篇过期"。
- **`en/*.md` 不加字段**：英文快照本身就是基线，不需要自指。
- **为什么不是 `index.json` 每项一个键**：`index.json` 虽会被构建脚本复制，但 `skills.mjs:44` 只留 `{name, command, summary}`，要消费必须动加载器并连带改 `markdown-server.test.mjs:1300` 的键集断言；而 frontmatter 字段随 `*.md` 自动进发布产物，**零构建脚本改动**。这是本方案相对"独立 manifest"的决定性优势——票 01 实测 `manifest.json` 会被 `build-antigravity-plugin.mjs:350-367` 的白名单静默吞掉，连构建校验都不报错。
- **为什么否掉"目录级 revision"与"两者并用"**：目录级那个值在 27 篇全对齐时是每篇的冗余派生，在部分对齐时是谎；它永远比每篇的信号弱，还要维护两套。票面"每篇记我这篇是否被动过"是个布尔脏标记，两个弱信号合成不出一个强信号。

### 2. 谁消费：一条测试，没有白名单

新断言落在 `tests/skills.test.mjs`，与 `:136`「代码块逐字一致」并列，同样遍历 27 篇：

1. 每篇 `zh/<name>.md` 的 frontmatter 里 `aligned-en-sha` 存在，且是 64 位小写 hex；
2. 该值等于 `sha256(LF 归一化后的 en/<name>.md 全文)`。

直接读原始文件，**不走 `loadSkillBody`**（它会剥掉 frontmatter）。

票面问的「过期时是报错还是 UI 提示」：**报错，走测试。** 不做 UI——票 04 算过详情页要动 4 处（`loadSkillBody` 返回键集、`panel-service` 透传、`client.js` 渲染、`markdown-server.test.mjs:1426` 的键集断言），为一行「本页译文基于 abc1234」的小字付这个价不成立。

### 3. 自我修正：白名单被砍掉了

上一轮我判断「13 篇 en 落后于源 ⇒ 13 篇译文今天就是过期的 ⇒ 硬断言今天就是红的 ⇒ 需要存量白名单 ratchet」。**前两步错了。**

实测 `git log -1` 逐篇对比：**27 篇的 en 与 zh 全部落在同一次提交里**，没有任何「en 先换、zh 后补」的历史。即 zh↔en 这一层今天是一致的；「13 篇落后」是 **en↔源** 那一层的事（票 05 的地盘），不是本票的关系。

所以：**27 篇一律回填当前 en 的 sha，测试当天就绿；白名单与 `unknown` 哨兵全部不需要。** 断言只会在「en 换了、zh 没重译」时红——那正是它该管的。

留这条记录是因为：票 05 的结论容易让人误以为译文有存量债。两笔债分属两层，别混。

### 4. 这条断言管什么、不管什么

- **管**：漏记——en 换了却忘了更新 zh 的基线（或忘了重译）。
- **不管：假译**——把 en 和 `aligned-en-sha` 一起改了、译文却没动，测试照样绿。基线是译者/agent 的**声明**，不是译文质量的证明；这一层只能靠人审。
- 因此**人不手写 hash**：回填与刷新都由脚本写（`scripts/` 下新增一个 mark 脚本，或在刷新 skill 里固定一步），避免手抄 64 位 hex。

### 5. 连带要改的一句话

`docs/adr/0005-bundled-skill-catalog.md:9` 现在说「两份都保留原始 `SKILL.md` 的 frontmatter … 原文能被逐字核对」——**这句话对 zh 早就不成立**：实测 27/27 篇 zh 的 `description` 都是中文译文，逐字等于源的 **0/27**；但键集 27/27 与源一致（`pr.md` 多一个 `metadata` 块）。加字段动的是「字段集一致」这条隐含不变量，不是「逐字」。

建议改为：英文快照逐字保留源 frontmatter；中文快照保留同一组字段（`description` 为译文），并额外记 `aligned-en-sha`。`:11` 的「源说明更新时需同步更新中文」补一句「并更新 `aligned-en-sha`」。这条与图里「ADR 归属」那半条合并处理，不单独开票。

### 6. 交给票 03（刷新 skill 文档）

刷新流程必须写死这四步，顺序不能反：按新源覆盖 `skills/en/<name>.md` → 重译 `skills/zh/<name>.md` → 跑 mark 脚本写入新基线 → 跑 `tests/skills.test.mjs`。跳过第三步测试必红；把第三步提前，等于给旧译文盖新章。

### 7. 本票不做什么

只定机制：不动 27 篇文件、不写测试、不改 ADR、不写脚本。这些是实施切片，已记进 map 的「尚未明确」。
