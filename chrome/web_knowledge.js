const WEB_KNOWLEDGE_ACTIONS = new Set([
  "kb-capture", "kb-tencent-capture", "kb-add", "kb-list", "kb-view", "kb-delete", "kb-search"
]);

function knowledgeError(error) {
  return { ok: false, error };
}

async function dispatchKnowledgeRequest({ id, request }, port, panel) {
  if (typeof id !== "string" || !id || !WEB_KNOWLEDGE_ACTIONS.has(request?.type)) return;
  const result = await keepWorkerAlive(() => handleWebKnowledge(request, port, panel));
  try {
    port.postMessage({ type: "knowledge-response", id, result });
  } catch { /* The sidebar may close while a knowledge request is running. */ }
}

async function getKnowledgeTab(windowId) {
  const tab = await queryActiveTab(windowId);
  if (tab?.incognito) throw new Error("private");
  if (!tab || !Number.isInteger(tab.id) || !/^https?:\/\//i.test(tab.url || "")) throw new Error("page_unreadable");
  return tab;
}

function knowledgeSourceUrl(source) {
  const url = new URL(source);
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  return url.href;
}

async function captureKnowledgePage(message, tab) {
  const target = pageTarget(tab);
  assertPageTarget(tab, message.tencentTarget || target);
  const tencentPage = TencentDocs.parsePage(tab.url);
  if (tencentPage) {
    try {
      if (message.type === "kb-capture" && tencentPage.kind === "smartsheet") {
        const tables = await TencentDocs.listTables(tencentPage, tab.title);
        assertPageTarget(await getKnowledgeTab(tab.windowId), target);
        return { ok: true, target, tables, currentSheetId: tencentPage.sheetId };
      }
      const page = await readTencentPage(tab, tencentPage, message.sheetId);
      return { ok: true, snapshot: { ...target, ...page, url: knowledgeSourceUrl(page.url) } };
    } catch (error) {
      if (["private", "page_changed", "page_unreadable"].includes(error.message)) throw error;
      return pageReadFailure(error, target);
    }
  }
  if (message.type !== "kb-capture") return knowledgeError("page_changed");
  const page = await chrome.tabs.sendMessage(tab.id, { type: "extract-knowledge-page" }, { frameId: 0 })
    .catch(() => null);
  if (!page?.ok) return knowledgeError("page_unreadable");
  assertPageTarget(await getKnowledgeTab(tab.windowId), target);
  if (page.url !== target.sourceUrl) return knowledgeError("page_changed");
  return {
    ok: true,
    snapshot: { ...target, title: page.title || L10n.get("untitled_page_8efeaa"),
      url: knowledgeSourceUrl(tab.url), text: page.text, truncated: page.truncated }
  };
}

async function handleWebKnowledge(message, port, panel) {
  if (!panel.systemAi.models.size) return knowledgeError("disconnected");
  try {
    const window = await chrome.windows.get(panel.windowId).catch(() => null);
    if (!window || window.incognito) return knowledgeError(window ? "private" : "page_changed");
    if (message.type === "kb-capture" || message.type === "kb-tencent-capture") {
      return await captureKnowledgePage(message, await getKnowledgeTab(window.id));
    }

    const command = { type: message.type };
    if (message.type === "kb-add") {
      const tab = await getKnowledgeTab(window.id);
      const snapshot = message.snapshot;
      if (tab.id !== snapshot?.tabId || tab.url !== snapshot.sourceUrl) return knowledgeError("page_changed");
      assertPageTarget(tab, snapshot);
      command.title = snapshot.title;
      command.url = knowledgeSourceUrl(tab.url);
      command.text = snapshot.text;
    } else if (message.type === "kb-search") {
      command.text = message.text;
    } else if (message.type === "kb-view" || message.type === "kb-delete") {
      command.documentId = message.documentId;
    }
    if (!panel.systemAi.models.size) return knowledgeError("disconnected");
    return await requestKnowledgeHost(port, command);
  } catch (error) {
    return knowledgeError(["private", "page_changed", "page_unreadable"].includes(error.message)
      ? error.message : "service");
  }
}

function requestKnowledgeHost(port, command) {
  // One request per host process, separate from the chat and OCR sessions.
  return new Promise(resolve => {
    let host;
    let finished = false;
    const timer = setTimeout(() => finish(knowledgeError("timeout")), 60000);
    function finish(result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(result);
      host?.disconnect();
    }
    try {
      host = openSystemAiHost(port);
      host.onMessage.addListener(message => {
        if (message?.type === "kb-result") {
          finish(message.ok === true && Array.isArray(message.entries)
            ? { ok: true, entries: message.entries } : knowledgeError(message.error || "service"));
        } else if (message?.type === "error") {
          finish(knowledgeError("unsupported"));
        }
      });
      host.onDisconnect.addListener((_, bridgeError) => {
        const error = chrome.runtime.lastError;
        finish(knowledgeError(bridgeError?.interrupted || error ? "host_disconnected" : "service"));
      });
      host.postMessage(command);
    } catch {
      finish(knowledgeError("host_disconnected"));
    }
  });
}
