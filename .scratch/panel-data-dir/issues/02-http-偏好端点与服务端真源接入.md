# 02: HTTP 偏好端点与服务端真源接入

Type: task
Status: ready-for-agent
Label: enhancement, ready-for-agent
Blocked by: 01
Assignee: agent
Updated: 2026-12-13 01:06:38
## 目标

让 VS Code Copilot Canvas 与 `launch-server.cmd` 浏览器端口的主题与字号真正落盘持久化，与 Antigravity 端共用同一份 `ui-preferences.json`，并停止把 `localStorage` 当作任何真源。

## 变更范围

### 1. 新增偏好端点（`server.mjs`）

- `GET /api/preferences` → `service.getUiPreferences()`。
- `POST /api/preferences` → `service.saveUiPreferences(body)`，沿用既有的字段校验与中文错误文案，非法值返回 400 且不落盘。
- 与其他 `/api/*` 路由保持一致的 JSON 响应与错误包装，不需要实例标识头参与。

### 2. HTTP 适配器改走服务端（`http-host-adapter.mjs`）

- `preferences.load()` 改为请求 `GET /api/preferences`，返回对象形状与 `panel-host.mjs` 的 `unwrapLoadedPreferences` 期望一致。
- `preferences.save(patch)` 改为 `POST /api/preferences`，把服务端返回值透传给偏好协调器。
- `preferences.reset()` 提交全量默认值（`DEFAULT_UI_PREFERENCES`）。
- 删除 `HTTP_PREFERENCE_STORAGE_KEYS` 与 `resolveStorage` 在偏好路径上的使用；`localStorage` 不再参与主题/字号读写。
- `getHostTheme` / `subscribeHostTheme` 保留，仍用于 `system` 模式跟随宿主明暗。
- 失败时抛出可读错误，由 `panel-host.mjs` 的 `domHooks.setError` 呈现，不静默回退默认值。

### 3. 测试

- 新增端点契约测试：合法部分更新、非法值拒绝、读取结果与磁盘文件一致。
- 适配器测试：断言 `load/save/reset` 打到对应端点；断言 `client.js` 与 `http-host-adapter.mjs` 不再通过 `localStorage` 读写主题与字号。
- 保留并更新 `tests/host-adapter.test.mjs` 中既有的偏好契约用例。

## 验收标准

- [ ] `GET /api/preferences` 返回四字段对象，内容与 `ui-preferences.json` 一致。
- [ ] `POST /api/preferences` 接受部分字段、拒绝非法值（400 + 现有中文文案），合法时原子写盘。
- [ ] 通过 HTTP 面板修改主题或字号后重启服务（换端口），再次打开仍为新值。
- [ ] `http-host-adapter.mjs` 中不再存在读写主题/字号的 `localStorage` 代码路径。
- [ ] `system` 模式仍跟随宿主明暗切换，不因改用服务端而失效。
- [ ] 相关单测与全量面板测试通过。
