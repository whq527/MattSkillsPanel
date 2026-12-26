# 02: Codex 提示词中的多技能引用转换与去重

Type: task
Status: done
Label: enhancement
Blocked by: 01
Assignees: Codex
Updated: 2026-12-26 21:03:53

## 实施目标

在 Codex 两个入口复制完整提示词时，复用单技能定位与缺失降级规则，按展开后的出现顺序独立处理每个技能。仅改 Matt Panel。

## 验收标准

- [x] 会话侧栏和全局入口复制规格执行提示词时，首行 implement-spec 和共享片段中的 tdd 在已安装时各有一个有效链接，后续同名引用分别为 `$implement-spec` 和 `$tdd`。
- [x] 覆盖首行、正文、自定义模板和展开后的共享片段。每次复制重新计算首次出现位置，缺失技能输出 `$name`，不影响其他技能生成链接。
- [x] 混排时仅转换明确技能引用，保留普通路径、网址、普通斜杠文本、已有链接及票据标题等动态内容。
- [x] 仅在最终复制时转换，模板存储、编辑、预览与共享片段原文不变，无配置回写。自动复制失败时手动复制得到同一份转换结果。
- [x] 独立浏览器、VS Code / Copilot、Antigravity 保持原样。文件路径、Git 信息等普通复制不受影响。

## 实施记录

已集成至 codex/codex-skill-references。复制时在共享片段展开后、填入动态值前识别独立斜杠命令，按首次出现顺序复用 01 定位。快捷操作、对象操作和独立入口沿用同一剪贴板及手动复制框。未改模板配置和普通复制。

已补规格执行、共享覆盖、重复复制、缺失、链接路径混排、动态标题和交接测试。git diff --check 通过，未提交。用户运行 actions.test.mjs、prompt-templates.test.mjs、mcp-app-adapter.test.mjs 和 mcp-apps-server.test.mjs，137 项全部通过，0 失败、0 跳过。勾选依据为实现核对和自动化测试。单独的 /name 与同形根目录有歧义，按命令处理。两个入口、手动复制和客户端注入仍待实测。

## 集成评审

Standards 未发现问题。Spec 提到解析调用抛错会中断复制。已核对 skills.mjs 的 stat/access 失败会继续检查下一处，均不可用时返回 `$name`，符合缺失降级要求。MCP 通信异常仍由复制入口显式报错，未将宿主故障当作技能缺失。全量测试待用户运行。