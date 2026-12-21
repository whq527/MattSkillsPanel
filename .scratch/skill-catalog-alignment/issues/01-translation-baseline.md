# 01: 译文基线落地：27 篇记对齐指纹，标题序列与基线两条断言生效

Type: task
Status: done
Label: enhancement
Blocked by: —
Updated: 2026-12-21 10:23:01
## What to build

每篇中文快照都能自己回答「我对齐的是哪一版英文」，而且这件事由测试把关：任何人换了英文却不重译，或把译文结构改歪了，跑一次 `npm run test:panel` 就红。读者依旧不需要看到这行元数据（展示时仍剥掉 frontmatter）。

## Acceptance criteria

- [ ] 27 篇中文快照的 frontmatter 各多一行基线字段，值为同篇英文快照**全文（含 frontmatter）先 LF 归一化**后的 sha256，64 位小写 hex
- [ ] 英文快照自身不加任何字段；中文快照其余字段与源一致（`description` 仍是译文）；带嵌套 `metadata` 块的那篇，`metadata` 仍在末尾
- [ ] 新断言一：每篇基线存在、格式合法（64 位小写 hex）、等于同篇英文的 sha
- [ ] 新断言二：中文的标题层级序列**逐位等于**英文（只比层级数字，不比文本；代码块里的井号不算）
- [ ] 新断言只遍历真实的 27 篇（走临时目录的旧测试不动），读基线直接读原始文件，不走会剥 frontmatter 的正文读取函数
- [ ] 每条失败信息带技能名与语言，能直接定位到哪篇哪侧
- [ ] 不引入 YAML 解析器：基线按行级正则读
- [ ] 基线回填后 `npm run test:panel` 全绿（现有 27 对英文与中文同批提交，故当天不需要存量白名单）

## Comments

### agent — 2026-12-21T02:23:01.478Z

已完成：27 篇 zh 快照在 description 之后加 aligned-en-sha（en 全文 LF 归一化 sha256，保留各文件原换行）；en 未动。tests/skills.test.mjs 新增两条断言（基线存在/格式/等于 en sha；标题层级序列逐位一致），直读原始文件、失败信息带技能名与语言，无 YAML 解析器。npm run test:panel 全绿（453 pass / 0 fail）。未提交 git。

