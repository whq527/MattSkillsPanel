# 待办视图 #04 · v1 可丢弃原型

待维护者体验。默认 A，尚未定版。双击 [index.html](index.html) 或从仓库根目录运行以下命令。

```powershell
node .scratch/project-todo-list/prototype/v1/serve.mjs
```

- A 轻量清单 [宽栏](http://127.0.0.1:4185/?variant=A&width=1100&scenario=mixed) · [窄栏](http://127.0.0.1:4185/?variant=A&width=360&scenario=mixed)。顶部快速录入，行内展开，固定底栏。
- B [主从工作区](http://127.0.0.1:4185/?variant=B&width=1100&scenario=mixed)。点击标题编辑，窄栏转抽屉，批量操作在上方。
- C [随手记](http://127.0.0.1:4185/?variant=C&width=360&scenario=mixed)。状态分组卡片，底部录入，多选时切换到浮动操作栏。

底部箭头或左右键切换变体。焦点在一级标签时左右键切换标签，输入和选择控件保留原有键位。Esc 关闭弹窗或收起编辑。地址记录变体、初始场景和目标宽度（受窗口实际宽度限制）。切换场景、重置和浏览器重新加载均清除内存数据。面板内刷新另按 ID 处理。

## 建议体验顺序

1. 在 A 用回车连续添加两条，点标题展开备注，编辑多行备注、增加或移除最后一个引用，观察状态筛选。查看不可用引用。分别取消和确认删除。
2. 逆序勾选几条，切换筛选并全选当前。核对隐藏计数与复制全文顺序。保存编辑、面板刷新后核对选择，换项目后检查清空。B、C 重复操作，比较 1100、360、320 下的按钮、移动距离与焦点顺序。
3. 切到 missing 与 empty，体验第一次添加。partial 与 broken 下检查只读提示，模拟修复并刷新。conflict 下保存编辑，比较外部版本与草稿，关闭继续改或确认重试。fail 下全选文本手动复制。
4. A/B/C 可混选局部设计。请指出保留的布局、选择与异常处理，未点头部分不进入下游要求。

## 边界与复用

只模拟面板、项目、刷新、票据跳转和复制，提示词使用简化 newSpec 示例。无真实文件、宿主调用、系统剪贴板写入或并发检测。场景仅作用于首个示例项目。正式宿主适配和模板渲染留给后续实施。

- [ADR 0020](../../../../docs/adr/0020-project-todo-markdown-storage.md) 规定引用派生状态、结构异常只读与并发复核。
- [ADR 0021](../../../../docs/adr/0021-project-todo-mcp-boundary.md) 将删除限定在面板手动操作。
- [顶栏原型](../../../topbar-project-tabs/prototype/README.md) 提供宽窄栏项目标签的对照方法。
- [Git 提示词原型](../../../git-workflow-integration/prototype/prompts-v1/README.md) 提供模拟复制与失败反馈的演示方式。
