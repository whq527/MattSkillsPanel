# 02: 英文快照对齐安装副本：改动篇目覆盖并整篇重译对应译文

Type: task
Status: done
Label: enhancement
Blocked by: 01
Updated: 2026-12-21 13:57:57
## What to build

面板的 27 篇英文快照与用户真正在用的安装副本逐字一致；被上游改过的那批篇目连带整篇重译，译文仍与英文结构对齐、基线也跟着更新。做完这一票，「快照与源漂了」这件事就归零。

## Acceptance criteria

- [ ] 27 篇英文快照逐字等于安装副本（按**工作区字节**判，不拿 git 里的版本比）
- [ ] 被上游改过的篇目：中文**整篇重译**，代码块与命令逐字相同、标题层级序列与英文一致、术语遵循项目术语表
- [ ] 重译后该篇基线重写为新英文的指纹，两条基线断言均绿
- [ ] 覆盖前逐篇确认「git 里除首次导入外无本地提交」；撞到有本地提交的篇目就停下来交人判断，不盲覆盖
- [ ] 本次改动范围仅限快照文件与基线行；加载器、测试、脚本、目录清单一律不碰
- [ ] 短说明不代写：源改了描述的篇目在报告里列「待人工复核」
- [ ] `npm run test:panel` 全绿

## Comments

### agent — 2026-12-21T05:57:57.484Z

已完成。安装副本（C:\Users\eastwell\com.ai-toolbox\skills）与上游原仓库（e:\ai\matt\skills）仅作只读参照，二者 27 篇字节一致；未写入这两处。工程内 en 快照有 14 篇与安装副本不同（ask-matt、code-review、domain-modeling、grilling、handoff、implement-spec、implement、improve-codebase-architecture、prototype、retro、setup-matt-pocock-skills、tdd、teach、wayfinder），均仅有首次导入提交，已按字节覆盖，其余 13 篇本就一致。对应 14 篇 zh 已按新英文逐处整篇复核重译（旧译作底稿，代码块与标题序列不变），基线已重写为新 en 的 LF 归一化 sha256。仅改动快照文件与基线行。源 frontmatter 的 description 无变动，故无待人工复核的短说明。npm run test:panel 全绿（453 pass / 0 fail / 1 skip）。未提交 git。

