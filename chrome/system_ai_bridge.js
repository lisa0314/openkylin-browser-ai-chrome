// A newly loaded extension frame sees Chrome's updated optional permissions.
(() => {
  const id = location.hash.slice(1);
  if (window.parent === window || !/^[\da-f-]{36}$/.test(id)) return;

  const bridge = chrome.runtime.connect({ name: `system-ai-bridge:${id}` });
  try {
    const host = chrome.runtime.connectNative("org.openkylin.browser_ai");
    bridge.onDisconnect.addListener(() => host.disconnect());
    host.onDisconnect.addListener(() => {
      bridge.postMessage({ error: chrome.runtime.lastError?.message || "" });
      bridge.disconnect();
    });
    bridge.onMessage.addListener(message => host.postMessage(message));
    host.onMessage.addListener(message => bridge.postMessage({ message }));
  } catch (error) {
    bridge.postMessage({ error: error.message });
    bridge.disconnect();
  }
})();
