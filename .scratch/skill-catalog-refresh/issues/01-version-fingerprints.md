# 快照与目录之间现有哪些可用的版本指纹锚点

Type: research
Status: resolved

## Question

要给每篇中文译文记录"它对齐的是哪一版英文快照"，先得知道现有结构允许把指纹放在哪、以及什么位置会被现有代码吃掉或无视。

具体要查清：

- `skills.mjs` 的 `stripFrontmatter` 对 `zh/<name>.md` 与 `en/<name>.md` 各做了什么；在 zh 文件 frontmatter 里加自定义字段，展示与章节导航是否会受影响。
- `index.json` 的校验有多严：未知字段是被忽略还是报错（`loadSkillCatalog` 只取 `name`/`summary`，但要看有没有"多余键报错"的路径）。
- 现有测试（`tests/skills.test.mjs`、`tests/skill-detail-render.test.mjs`、`tests/docs-endpoint.test.mjs`）是否对文件数量、frontmatter 形态、正文首行做了硬断言——加字段会不会直接红。
- 构建脚本（`scripts/build-antigravity-plugin.mjs`、`scripts/build-mcp-app.mjs`）是否整体复制 `skills/`，加一个 `manifest.json` 会不会改变发布产物结构。

产出：几种技术上可行的指纹方案（每篇 frontmatter 字段 / 独立 manifest / 目录级单一 revision），逐个写清"放在哪、谁消费、会不会破测试"。**不给结论**，结论另票。

## Answer

研究笔记：[research/01-version-fingerprints.md](../research/01-version-fingerprints.md)

事实（带路径与行号，详见笔记）：

1. **frontmatter 加字段对展示零影响**。`skills.mjs:9` 的 `FRONTMATTER` 正则整体吞掉 `---…---`，`stripFrontmatter` 之后正文与 `headingsFrom` 的结果逐字不变；项目里**没有 YAML 解析器**，所以新增字段加了也没人读，必须另配一个消费者。
2. **若把版本信息写进正文可见块**（而非 frontmatter），会红 `tests/skills.test.mjs:158` 与 `tests/markdown-server.test.mjs:1438`——这两条断言把正文内容当基准。
3. **`index.json` 对未知键是忽略，不报错**（`skills.mjs:28-45` 只读 `name`/`summary`）。`panel-service.mjs:1229` 也不会把它透出到客户端。也就是说：往 `index.json` 顶层写 `upstreamRevision` 等于写进黑洞，除非同时改加载器与透传。
4. **独立 `skills/manifest.json` 会被构建脚本静默吞掉**：`scripts/build-antigravity-plugin.mjs:350-367` 是白名单式拷贝，`:239-252` 的校验也不检查缺失——新文件不会报错，只是不进发布产物。
5. **只有"新增技能条目"才会红测试**：`skill-detail-render.test.mjs:90`、`markdown-server.test.mjs:1298/1300/1418/1426`。加字段、加文件本身不触发任何断言。
6. 可行方案三种（每篇 frontmatter 字段 / 独立 manifest / 目录级 revision），各自代价已在笔记第 5 节列清；另有一条零改动方案：复用 `plugin.json` 的 version，粒度是整包。

结论留给票 06。**关键约束已被证实**：任何"记在哪"的方案都必须同时补一个消费者，否则是写给自己看的注释。
