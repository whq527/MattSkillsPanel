# Matt Panel 插件规则

本插件通过内置 MCP 服务 `matt-panel_matt` 提供本地 Markdown 票据、项目待办读写与任务面板控制能力。

## 可用工具（`matt-panel_matt` 命名空间）

1. **本地 Markdown 票据结构化读写（8 个）**：
   - `issue_list`：按特性、类型、状态或阻塞关系列出 `.scratch/` 下的规格（`spec`）、探索地图（`map`）与任务票（`ticket`）。
   - `issue_get`：读取单张票据或规格的字段、正文与内容指纹 `digest`。
   - `issue_context` 查询直接关系与已有摘要，传 root、feature、kind 和票据 number。核对 scanComplete、errors、cycle、truncated 和 readView。缺工具时跨目录翻完精简列表，核对父级、正反向依赖，再批读相关事项。仍须读当前验收及评论。
   - `issue_get_many`：按事项身份批读，核对每项的指纹、失败原因、续读游标和批次剩余位置。
   - 支持时单读或批读每项传 view，日常用 working（含评论），进展用 summary，追溯用 human，全文用 full。按返回视图续读 nextCursor，核对 reason 与 readView。旧工具读取全文。
   - `issue_create_many` 按依赖顺序批建，items 各项 requestId 唯一，blockedBy 可用带 requestId 的对象引用同目录前序票。批读核实真实票号后再跨批引用。
   - `issue_create`：在指定工作区 `.scratch/<feature>/` 下创建规格、探索地图或编号任务票。
   - `issue_patch_many` 每项用唯一 requestId，按单改要求传入指纹。只批改独立目标，同一目标合成一项，核实后另批同步来源。
   - `issue_patch`：基于 `expectedDigest` 安全更新字段、替换正文或追加评论，并由工具时钟自动刷新 `Updated`。
2. **项目待办（4 个）**：
   - `todo_list` 分页列出摘要，`todo_get` 单读详情和引用。
   - `todo_create` 追加待办，`todo_patch` 按授权修改标题、备注或引用。
3. **任务面板控制（1 个）**：
   - `open_panel`：在右侧辅助栏打开或更新 Matt Panel；传入本地工作区绝对路径 `root` 时直接切换到目标项目，省略时按「有效工作目录 → 最近工作区 → 空引导态」定位。

## 项目待办

- 待办用于随手记，不承诺实施。询问、查重或讨论时按需读取，实施、排错、提交不例行扫描。每次显式传用户确认的工作区绝对路径 `root`，不从工作目录、MCP roots 或面板历史推断。
- 用户明确要求记录、表达以后想做或在建议盘点中选择转入时，先用 `todo_list` 翻完同一版本的全部状态并确认扫描完整，版本变化重新扫描。查重发现疑似重复时由用户选择复用、补充或新增。模型推测的想法先征询。删除请求仅引导用户到面板操作。
- 只按已确认意图修改，使用最新整文件指纹。改标题时能唯一确定 ID 和原标题即可用精简列表指纹。替换备注前用 `todo_get` 读完同版完整备注，增减引用前单读核对现有引用。清空备注、解除引用、关联其他已有对象均须明确授权。
- 用户选定待办并授权据此建票后，独立读回核实新票，再按实际承接关系追加相对路径，保留原文和原引用。
- 每次写后独立读回。冲突时重读并核对意图。结果未知时逐项对照写前基线，仅补确定未写且仍获授权的项，证据不足就暂停。

## 票据读写纪律

- 只读盘点仅允许 `issue_list`、`issue_get`、`issue_get_many`。先核对工具清单，缺少批读时逐项读取，列表不支持 `compact` 时用旧列表，并标明无法核实的扫描缺口和期间变化。
- **写入前确认工作区根 `root`**：由于插件 MCP 子进程工作目录不可预测，每次调用 `issue_context`、`issue_list`、`issue_get`、`issue_get_many`、`issue_create`、`issue_create_many`、`issue_patch`、`issue_patch_many` 时都应显式传入本地工作区绝对路径 `root`；在首次向某个项目执行写入前，先向用户确认票据所在的工作区根目录。
- **禁止手写 `.scratch/` 票据文件**：不要用普通文件写入工具直接修改 `.scratch/` 下的规格或票据，统一通过 `matt-panel_matt` 的结构化工具操作，以保持格式保真、依赖检查与并发锁语义。
- **乐观并发校验**：纯字段修改可用范围完整、无错误且所需字段明确的精简列表指纹，修改后复列核实。信息不足、冲突、涉及正文或评论时，必须先调用 `issue_get` 获取最新 `digest`，并在 `issue_patch` 中传入 `expectedDigest`；传入 body、edits 或 humanNotes 时同时传相同值的 `bodyDigest`。替换正式区正文时保留评论。只有明确授权才传 humanNotes（含分隔线和标记的完整附录，空字符串删除），用 human 或 full 核实。
- 保留原请求、意图、授权和写前基线。中断后逐项读回身份、约束、依赖及内容，缺回执不能证明未执行。正文和评论仅统一换行，确认原评论保留且恰好新增一条匹配记录。有歧义或可能已撤销时暂停。只对确定未写项复核授权、指纹和依赖后补写，目标核实后逐个授权、同步并核实来源。
- **不手写 `Updated`**：`Updated` 字段由 `issue_create` / `issue_patch` 按工具时钟自动写入，不要自行计算时间或手动补写。
