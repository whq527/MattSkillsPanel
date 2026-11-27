import { CanvasError, createCanvas, joinSession } from '@github/copilot-sdk/extension';
import declaration from './extension.json' with { type: 'json' };
import { createPanelServer } from './server.mjs';

const instances = new Map();
const instanceOperations = new Map();

/** Joined host session; the probe calls session management RPC through it. */
let joinedSession = null;

const sessionCapability = () => ({
  configure: (policy) => joinedSession.rpc.management.configure(policy),
  createSession: (prompt) => joinedSession.rpc.management.create({ prompt }),
  messageSession: (targetSessionId, message) => (
    joinedSession.rpc.management.message({ targetSessionId, message })
  ),
});

function serializeInstance(instanceId, operation) {
  const previous = instanceOperations.get(instanceId) || Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  instanceOperations.set(instanceId, current);
  return current.finally(() => {
    if (instanceOperations.get(instanceId) === current) instanceOperations.delete(instanceId);
  });
}

const canvases = declaration.canvases.map((canvas) => createCanvas({
  ...canvas,
  open: async ({ instanceId, session }) => {
    if (typeof instanceId !== 'string' || !instanceId) {
      throw new CanvasError('invalid_instance', 'Canvas instanceId 缺失，无法建立独立的本地面板。');
    }

    try {
      const result = await serializeInstance(instanceId, async () => {
        let instance = instances.get(instanceId);
        if (instance) {
          await instance.setSessionWorkspace(session?.workingDirectory);
        } else {
          instance = await createPanelServer({
            sessionWorkingDirectory: session?.workingDirectory,
            ...(joinedSession?.rpc?.management ? { sessionCapability } : {}),
          });
          instances.set(instanceId, instance);
        }
        return { url: instance.url };
      });
      return result;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new CanvasError('panel_start_failed', `无法启动本地只读面板：${detail}`);
    }
  },
  onClose: async ({ instanceId }) => {
    await serializeInstance(instanceId, async () => {
      const instance = instances.get(instanceId);
      if (!instance) return;
      await instance.close();
      if (instances.get(instanceId) === instance) instances.delete(instanceId);
    });
  },
}));

joinedSession = await joinSession({ canvases });