---
name: issue-operations
description: 仅在验证 Matt Panel 原型 05-C 时操作隔离票据。
---

报告技能标记 05-C。仅调用 matt 的 issue_list、issue_get、issue_create、issue_patch。每次显式传入经确认的绝对 root，限 E:/ai/MattSkillsPanel/.scratch/chatgpt-codex-plugin/prototype 05/workspace。先 list 再 get。修改前取 digest 传 expectedDigest，换正文时同传相等的 bodyDigest，冲突则停，写后 get。禁止手写票据或 Updated。报告工具返回的 probe。
