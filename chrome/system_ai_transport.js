const systemAiBridgeUrl = chrome.runtime.getURL("system_ai_bridge.html");
const pendingSystemAiBridges = new Map();

function openSystemAiHost(panel) {
  if (typeof chrome.runtime.connectNative === "function") {
    return chrome.runtime.connectNative("org.openkylin.browser_ai");
  }
  if (!panel) throw new DOMException(L10n.get("system_ai_bridge_closed"), SYSTEM_AI_BRIDGE_CLOSED);

  const id = crypto.randomUUID();
  let bridge;
  let closed = false;
  let onMessage;
  let onDisconnect;
  const queue = [];

  function disconnect() {
    if (closed) return;
    closed = true;
    pendingSystemAiBridges.delete(id);
    panel.onDisconnect.removeListener(onPanelDisconnect);
    bridge?.disconnect();
    try {
      panel.postMessage({ type: "system-ai-bridge-close", id });
    } catch { /* The sidebar may already be closed. */ }
  }

  function onPanelDisconnect() {
    disconnect();
    onDisconnect?.(null, { message: L10n.get("system_ai_bridge_closed"), interrupted: true });
  }

  pendingSystemAiBridges.set(id, port => {
    bridge = port;
    bridge.onDisconnect.addListener(() => {
      const error = chrome.runtime.lastError;
      if (!closed) {
        disconnect();
        onDisconnect?.(null, { message: error?.message, interrupted: true });
      }
    });
    bridge.onMessage.addListener(packet => {
      if (closed || !packet || typeof packet !== "object") return;
      if (Object.hasOwn(packet, "error")) {
        disconnect();
        onDisconnect?.(null, { message: packet.error });
      } else {
        onMessage?.(packet.message);
      }
    });
    for (const message of queue.splice(0)) bridge.postMessage(message);
  });

  panel.onDisconnect.addListener(onPanelDisconnect);
  try {
    panel.postMessage({ type: "system-ai-bridge-open", id });
  } catch (error) {
    disconnect();
    throw new DOMException(error.message, SYSTEM_AI_BRIDGE_CLOSED);
  }

  return {
    onMessage: { addListener: listener => { onMessage = listener; } },
    onDisconnect: { addListener: listener => { onDisconnect = listener; } },
    postMessage: message => bridge ? bridge.postMessage(message) : queue.push(message),
    disconnect
  };
}

chrome.runtime.onConnect.addListener(port => {
  const id = port.name.match(/^system-ai-bridge:([\da-f-]{36})$/)?.[1];
  if (!id || port.sender?.id !== chrome.runtime.id || port.sender.url !== `${systemAiBridgeUrl}#${id}`) return;
  const connect = pendingSystemAiBridges.get(id);
  if (!connect) return port.disconnect();
  pendingSystemAiBridges.delete(id);
  connect(port);
});
