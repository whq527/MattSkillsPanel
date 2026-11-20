# Current SDK draft safe-append paths beyond existing investigations

## Conclusion

The investigated VS Code MCP Apps path can fill a chat composer without automatically sending, but it does not satisfy the required safe-append behavior. The inspected VS Code implementation rejects non-whitespace existing input; for whitespace-only input, it calls `setInput`, replacing the input rather than appending while preserving it. It also locates a widget using the app's session resource, but the inspected handler does not establish that this is the user's currently selected session or guard against stale selection. This evidence does not prove that no other suitable path exists.

## Evidence

- The [VS Code MCP Apps guide](https://code.visualstudio.com/api/extension-guides/ai/mcp#mcp-apps) describes MCP Apps as experimental and documents filling the chat input without automatically sending.
- In the pinned [VS Code MCP Apps handler](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/workbench/contrib/chat/browser/widget/chatContentParts/toolInvocationParts/chatMcpAppModel.ts#L831-L855), a missing widget and non-whitespace input produce errors; otherwise the handler calls `setInput` with the new input and attachment context. The [whitespace check](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/base/common/strings.ts#L11-L16) shows whitespace-only text passes that guard. This is not preservation-and-append semantics.
- The app's [session resource](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/workbench/contrib/chat/browser/widget/chatContentParts/toolInvocationParts/chatMcpAppSubPart.ts#L31-L43) participates in targeting. The [widget lookup](https://github.com/microsoft/vscode/blob/69047191fc427f2f92828279aae1d90d8eeda7ab/src/vs/workbench/contrib/chat/browser/widget/chatWidgetService.ts#L77-L86) matches a resource, but the inspected path does not prove binding to the user's currently selected session or fail-closed behavior after switching.
- The [MCP Apps specification](https://github.com/modelcontextprotocol/ext-apps/blob/ea3e9d0e624a20bc1c51310292f09d9b8ed17161/specification/2026-01-26/apps.mdx#L959-L998) defines host messaging; VS Code's no-auto-send behavior is host-specific and should not be generalized to other hosts.
- ACP's [session-list](https://agentclientprotocol.com/protocol/v1/session-list) can discover sessions when negotiated, while [`session/prompt`](https://agentclientprotocol.com/protocol/v1/prompt-turn#1-user-message) submits a message. These interfaces do not establish access to or safe editing of the VS Code composer. The [VS Code MCP prompts guide](https://code.visualstudio.com/api/extension-guides/ai/mcp#prompts) also says its prompt picker is not exposed in Copilot sessions.

## Evidence limits

The investigation did not access running sessions, execute commands, or perform runtime integration tests. It does not establish current-selection binding, preservation under concurrent user edits, fail-closed behavior when a session switches or closes, ACP applicability to this host, or local runtime behavior. The result is limited to the documented and pinned source paths above; it is not proof that no other supported path exists.
