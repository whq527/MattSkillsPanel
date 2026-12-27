# PROTOTYPE 04 · Git 提示词 v1

本版用于选择入口和反馈方式，所有项目、文件和 SHA 都是演示数据。页面只在内存中生成文本，不连接 Git、面板服务或真实宿主。模板改动在切换场景、重置演示或重载页面时清空。

从仓库根目录运行 `node .scratch/git-workflow-integration/prototype/prompts-v1/serve.mjs`，打开 [A · 双状态 / 1100px](http://127.0.0.1:4184/?variant=A&width=1100&scenario=mixed)。也可双击 [index.html](index.html)。建议用本地服务体验浏览器实拷。

- 底部选择 A 就地、B 统一菜单、C 预览确认。左右键循环切换，输入、选择或操作分隔条时保留原有按键。地址保存变体、宽度、初始场景、模拟宿主和剪贴板模式。手动改选文件、提交、工作树和草稿不写入地址。
- 顶栏「提示词模板」编辑四份任务正文，审查和总结各自共用全局与文件级模板。点「预览示例」后可临时保存。默认正文及示例在 [prompts.js](prompts.js)。候选方案由面板追加定位信息和只读限制，不在正文内放可删的路径参数。
- 默认模拟成功，不写系统剪贴板。「核对全文」展示生成结果及模拟通道。选择「浏览器实拷」并点击复制才会尝试写入真实剪贴板，可自行粘贴到核对框逐字比较。文件路径、分支等宿主原有快捷操作只模拟。四端模拟不能代替真实宿主复核。

## 建议对照

| 场景 | 操作与观察点 |
| --- | --- |
| [双状态](http://127.0.0.1:4184/?variant=A&width=1100&scenario=mixed) | 选中未暂存组的 styles.css，分别审查、总结全部和此文件。全局覆盖两部分，文件级只取所选分组，提交信息只取已暂存。 |
| [窄栏](http://127.0.0.1:4184/?variant=B&width=360&scenario=linked) | 对照当前项目与执行目录，查看长路径和动作位置。再切 800 / 801px，观察历史和 Diff 的显隐。 |
| [历史](http://127.0.0.1:4184/?variant=C&width=1100&scenario=history) | 选择提交审查后切换详情文件，仍保留整次提交的完整 SHA。改选提交后旧预览失效。第 12 条为空提交。 |
| 无暂存、首次提交前、合并冲突、无改动 | 比较生成提交信息的范围和禁用原因。冲突时仍可审查与总结。 |
| 子目录缺失、Git 不可用、展示截断 | 前两种阻止生成。截断仅影响展示，不缩小范围。 |
| 外部取消暂存、刷新后选择消失、工作树失效 | 用 C 先预览提交信息、文件审查或全局审查，再点面板顶栏「刷新」。核对空范围、清空选择和回退后的提示。也可从「刷新后选择消失」切到历史，再刷新。 |
| [复制失败](http://127.0.0.1:4184/?variant=B&width=360&scenario=mixed&host=codex&clip=fail) | 切换模拟宿主，核对浏览器和 VS Code 的失败、Antigravity 的两次失败与 Codex 弹窗手动复制。 |

## 复用依据

- [前置决策 #03](../../issues/03-敲定工作树上下文-变更范围与失效处理规则.md) 确定工作树、范围与手动刷新的规则。
- [首版 Git 原型](../../../git-status-view/prototype/README.md) 提供 D 布局，外壳与脚本适配为 frame.html 和 git-frame.js，直接引用原目录的两份样式与 mock-data.js。
- [ADR 0004](../../../../docs/adr/0004-workspace-prompt-template-config.md) 规定内置模板和用户覆盖的归属，本演示不写配置文件。
- [HTTP 适配器](../../../../.github/extensions/matt-local-panel/http-host-adapter.mjs) 和 [MCP App 适配器](../../../../.github/extensions/matt-local-panel/mcp-app-host-adapter.mjs) 提供复制通道与失败行为依据。
