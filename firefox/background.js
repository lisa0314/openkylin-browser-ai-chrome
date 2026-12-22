const browserTabTools = new BrowserTabTools(chrome);
const modelStore = new ModelStore(chrome);
const cloudClient = new OpenAIClient();
const cloudBackend = new CloudBackend({
  store: modelStore, client: cloudClient, tools: CLOUD_TOOLS, systemPrompt: CLOUD_SYSTEM_PROMPT,
  executeTool: executeGenAiTool,
  begin: (message, port) => browserTabTools.begin(message, port),
  finish: message => browserTabTools.finish(message)
});
const CONTEXT_MENU_ITEMS = [
  {
    id: "translate-selection",
    title: L10n.get("translate_selected_text_359473")
  },
  {
    id: "analyze-selection",
    title: L10n.get("analyze_selected_text_2a60f7")
  },
  {
    id: "summarize-selection",
    title: L10n.get("summarize_selected_text_7d30c4")
  }
];
const CONTEXT_MENU_ITEM_IDS = new Set(CONTEXT_MENU_ITEMS.map((item) => item.id));

const sidePanelPorts = new Set();
const pendingSidePanelMessages = [];
let contextMenusListenerRegistered = false;
let actionClickListenerRegistered = false;

function broadcast(message) {
  let deliveredCount = 0;

  for (const port of sidePanelPorts) {
    try {
      port.postMessage(message);
      deliveredCount += 1;
    } catch (error) {
      console.warn("Failed to post message to side panel", error);
      sidePanelPorts.delete(port);
    }
  }

  return deliveredCount;
}

function validateComparisonReport(args) {
  // Accept older saved report formats as well.
  const pages = Array.isArray(args.pages) ? args.pages : args.products;
  if (!Array.isArray(pages) || pages.length < 2) {
    throw new Error(L10n.get("a_comparison_report_requires_at_4bc4ef"));
  }
  if (!Array.isArray(args.rows) || args.rows.length === 0) {
    throw new Error(L10n.get("the_comparison_report_has_no_f5e334"));
  }
  return {
    accepted: true,
    pageCount: pages.length,
    rowCount: args.rows.length
  };
}

async function executeGenAiTool(tool, requestId) {
  if (browserTabTools.handles(tool.name)) {
    return browserTabTools.execute(tool, requestId);
  }
  if (tool.name === "read_tab") {
    const tabId = Number(tool.args.tab_id);
    if (!Number.isInteger(tabId)) {
      throw new Error(L10n.get("read_tab_tab_id_must_4d4faf"));
    }
    const context = browserTabTools.requests.get(requestId);
    if (!context?.active) throw new Error(L10n.get("cloud_invalid_response"));
    const tab = await getTab(tabId);
    if (!context.active || tab?.windowId !== context.windowId) throw new Error(L10n.get("cloud_invalid_response"));
    const response = await getStructuredContentForTab(tabId);
    if (!response?.ok) {
      throw new Error(response?.error || L10n.get("could_not_read_page_20e7f4"));
    }
    const base = {
      untrustedContent: true,
      title: response.title || L10n.get("untitled_page_8efeaa"),
      url: response.url || "",
      text: response.text || "",
      truncated: Boolean(response.truncated)
    };
    if (tool.args.content_mode !== "structured") {
      return base;
    }
    return {
      ...base,
      semanticHtml: response.semanticHtml || "",
      tablesMarkdown: response.tablesMarkdown || "",
      tableCount: Number(response.tableCount) || 0,
      semanticHtmlTruncated: Boolean(response.semanticHtmlTruncated),
      tablesTruncated: Boolean(response.tablesTruncated)
    };
  }

  if (tool.name === "submit_comparison_report") {
    return validateComparisonReport(tool.args);
  }

  throw new Error(L10n.get("unsupported_tool_f68e6f", [tool.name || L10n.get("unnamed_67bee6")]));
}

function createContextMenus(contextMenus) {
  contextMenus.removeAll(() => {
    for (const item of CONTEXT_MENU_ITEMS) {
      contextMenus.create({
        id: item.id,
        title: item.title,
        contexts: ["selection"]
      });
    }
  });
}

function setupContextMenus() {
  const contextMenus = chrome.contextMenus;
  const canUseContextMenus =
    contextMenus &&
    typeof contextMenus.removeAll === "function" &&
    typeof contextMenus.create === "function" &&
    contextMenus.onClicked &&
    typeof contextMenus.onClicked.addListener === "function";

  if (!canUseContextMenus) {
    console.warn("Context menus API is unavailable. Reload the extension after granting the contextMenus permission.");
    return;
  }

  createContextMenus(contextMenus);

  if (contextMenusListenerRegistered) {
    return;
  }
  contextMenusListenerRegistered = true;

  contextMenus.onClicked.addListener(async (info, tab) => {
    const action = typeof info?.menuItemId === "string" ? info.menuItemId : "";
    const selectedText = typeof info?.selectionText === "string" ? info.selectionText.trim() : "";
    await dispatchSelectionTask(action, selectedText, tab);
  });
}

function getTranslationTargetLanguage(text) {
  const cjkMatches = text.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/gu) || [];
  const letterMatches = text.match(/[\p{L}]/gu) || [];
  const chineseRatio = letterMatches.length > 0 ? cjkMatches.length / letterMatches.length : 0;

  return chineseRatio >= 0.35 ? L10n.get("english_348ea8") : L10n.get("chinese_72726d");
}

function buildSelectionPrompt(action, text) {
  if (action === "translate-selection") {
    const targetLanguage = getTranslationTargetLanguage(text);
    return L10n.get("translate_the_following_text_into_9437a8", [targetLanguage, text]);
  }

  if (action === "analyze-selection") {
    return L10n.get("analyze_the_following_text_s_9a8f1b", [text]);
  }

  if (action === "summarize-selection") {
    return L10n.get("summarize_the_following_text_in_b11df9", [text]);
  }

  return text;
}

function flushPendingSidePanelMessages(port) {
  while (pendingSidePanelMessages.length > 0) {
    port.postMessage(pendingSidePanelMessages.shift());
  }
}

function queueSelectionError(message) {
  const payload = {
    type: "selection-error",
    message
  };
  if (broadcast(payload) === 0) {
    pendingSidePanelMessages.push(payload);
  }
}

async function dispatchSelectionTask(action, selectedText, tab) {
  const trimmedText = typeof selectedText === "string" ? selectedText.trim() : "";
  if (!trimmedText || !CONTEXT_MENU_ITEM_IDS.has(action)) {
    queueSelectionError(L10n.get("the_selected_text_is_no_24e839"));
    return { ok: false, error: "Invalid selection action or empty text" };
  }

  const message = {
    type: "selection-task",
    action: action,
    text: buildSelectionPrompt(action, trimmedText)
  };

  if (broadcast(message) > 0) {
    return { ok: true, delivered: true };
  }

  pendingSidePanelMessages.push(message);

  try {
    await openExtensionPanelForTab(tab);
    return { ok: true, opened: true };
  } catch (error) {
    console.warn("Failed to open extension sidebar for selection task", error);
    return {
      ok: true,
      needsManualOpen: true,
      error: error.message
    };
  }
}

function getSidebarActionApi() {
  return globalThis.browser?.sidebarAction || globalThis.chrome?.sidebarAction || null;
}

async function callMaybePromise(api, method, ...args) {
  const result = api[method](...args);
  if (result && typeof result.then === "function") {
    await result;
  }
}

async function openExtensionPanelForTab(tab) {
  const sidebarAction = getSidebarActionApi();
  if (sidebarAction && typeof sidebarAction.open === "function") {
    await callMaybePromise(sidebarAction, "open");
    return;
  }

  throw new Error("Firefox sidebar API is unavailable");
}

function queryActiveTab(windowId) {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, ...(Number.isInteger(windowId) ? { windowId } : { lastFocusedWindow: true }) }, (tabs) => {
      resolve(tabs?.[0] || null);
    });
  });
}

function queryReadableTabs() {
  return new Promise((resolve, reject) => {
    chrome.tabs.query({ currentWindow: true }, (tabs) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }

      resolve(
        (tabs || [])
          .filter((tab) => typeof tab.id === "number" && /^https?:\/\//.test(tab.url || ""))
          .map((tab) => ({
            id: tab.id,
            title: tab.title || tab.url || L10n.get("untitled_page_8efeaa"),
            url: tab.url || "",
            active: Boolean(tab.active)
          }))
      );
    });
  });
}

function getTab(tabId) {
  return new Promise((resolve, reject) => {
    chrome.tabs.get(tabId, (tab) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }
      resolve(tab || null);
    });
  });
}

async function getStructuredContentForTab(tabId) {
  if (!Number.isInteger(tabId)) {
    return { ok: false, error: L10n.get("invalid_tab_id_78ffc9") };
  }

  try {
    const tab = await getTab(tabId);
    if (!tab || !/^https?:\/\//.test(tab.url || "")) {
      return { ok: false, error: L10n.get("this_tab_is_not_a_49d7b6") };
    }

    const response = await sendTabMessage(tabId, { type: "extract-page-structured-content" }, { frameId: 0 });
    if (!response?.ok) {
      return { ok: false, error: response?.error || L10n.get("cannot_read_this_page_s_381cf3") };
    }
    return response;
  } catch (error) {
    return { ok: false, error: L10n.get("cannot_read_tab_f96dae", [error.message]) };
  }
}

function sendTabMessage(tabId, message, options = {}) {
  return new Promise((resolve, reject) => {
    const callback = (response) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }
      resolve(response);
    };

    if (Object.keys(options).length > 0) {
      chrome.tabs.sendMessage(tabId, message, options, callback);
    } else {
      chrome.tabs.sendMessage(tabId, message, callback);
    }
  });
}

async function getActivePageContent({ windowId, tencentTarget }) {
  const tab = await queryActiveTab(windowId);
  if (!tab || typeof tab.id !== "number") {
    return { ok: false, error: L10n.get("cannot_find_the_current_page_33b982") };
  }

  if (!tab.url || !/^https?:\/\//.test(tab.url)) {
    return { ok: false, error: L10n.get("this_page_does_not_support_ca0be5") };
  }

  assertPageTarget(tab, tencentTarget);
  const tencentPage = TencentDocs.parsePage(tab.url);
  if (tencentPage) {
    if (tab.incognito) throw new Error("private");
    try {
      return { ok: true, ...await readTencentPage(tab, tencentPage) };
    } catch (error) {
      return pageReadFailure(error, pageTarget(tab));
    }
  }

  try {
    const response = await sendTabMessage(tab.id, { type: "extract-page-content" }, { frameId: 0 });
    if (!response?.ok) {
      return { ok: false, error: response?.error || L10n.get("cannot_read_the_current_page_cb7661") };
    }
    return response;
  } catch (error) {
    return {
      ok: false,
      error: L10n.get("cannot_connect_to_this_page_3586da")
    };
  }
}

function pageTarget(tab) {
  return { tabId: tab.id, sourceUrl: tab.url };
}

function assertPageTarget(tab, target) {
  if (target && (tab.id !== target.tabId || tab.url !== target.sourceUrl)) {
    throw new Error("page_changed");
  }
}

function pageReadFailure(error, tencentTarget) {
  const code = error.message;
  const key = code === "page_changed" ? "tencent_page_changed" : code === "private" ? "tencent_private" :
    /^tencent_[a-z_]+$/.test(code) ? code : "tencent_unavailable";
  return {
    ok: false,
    errorCode: key,
    error: key === "tencent_format" && error.stage
      ? L10n.get("tencent_format_at", [error.stage])
      : ["tencent_unavailable", "tencent_auth_failed"].includes(key) && error.stage && error.reason
      ? L10n.get("tencent_connection_detail", [L10n.get(error.stage), L10n.get(error.reason, [String(error.httpStatus || "")])])
      : L10n.get(key),
    ...(["tencent_auth_required", "tencent_site_permission"].includes(key) && tencentTarget ? { tencentTarget } : {})
  };
}

async function readTencentPage(tab, page, sheetId) {
  const result = await TencentDocs.readPage(page, tab.title, sheetId);
  const current = await queryActiveTab(tab.windowId);
  if (!current || current.incognito) throw new Error(current?.incognito ? "private" : "page_changed");
  assertPageTarget(current, pageTarget(tab));
  const documentTitle = tab.title || L10n.get("untitled_page_8efeaa");
  return {
    ...result,
    title: (result.title ? `${documentTitle} · ${result.title}` : documentTitle)
      .slice(0, 250).replace(/[\uD800-\uDBFF]$/, ""),
    url: page.url,
    source: "tencent"
  };
}

async function pageWindow(windowId) {
  const window = await new Promise(resolve => {
    if (!Number.isInteger(windowId)) return resolve(null);
    chrome.windows.get(windowId, value => {
      resolve(chrome.runtime.lastError ? null : value);
    });
  });
  if (!window || window.incognito) throw new Error(window?.incognito ? "private" : "page_changed");
  return window;
}

async function sendActivePageToolMessage(message) {
  const tab = await queryActiveTab();
  if (!tab || typeof tab.id !== "number") {
    return { ok: false, error: L10n.get("cannot_find_the_current_page_33b982") };
  }

  if (!tab.url || !/^https?:\/\//.test(tab.url)) {
    return { ok: false, error: L10n.get("this_page_does_not_support_2f3542") };
  }

  try {
    const response = await sendTabMessage(tab.id, message, { frameId: 0 });
    if (!response?.ok) {
      return { ok: false, error: response?.error || L10n.get("page_workflow_failed_f6ae2e") };
    }
    return response;
  } catch (error) {
    return {
      ok: false,
      error: L10n.get("cannot_connect_to_this_page_3586da")
    };
  }
}

function enableSidebarActionClickBehavior() {
  const action = globalThis.chrome?.action || globalThis.browser?.action || null;
  if (!action?.onClicked || typeof action.onClicked.addListener !== "function") {
    console.warn("Action click API is unavailable.");
    return;
  }

  if (!getSidebarActionApi()?.open) {
    console.warn("Sidebar action API is unavailable.");
    return;
  }

  if (actionClickListenerRegistered) {
    return;
  }
  actionClickListenerRegistered = true;

  action.onClicked.addListener(() => {
    openExtensionPanelForTab({}).catch((error) => {
      console.warn("Failed to open Firefox sidebar from action click", error);
    });
  });
}

enableSidebarActionClickBehavior();

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenus();
});

setupContextMenus();

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "sidepanel" || port.sender?.url !== chrome.runtime.getURL("popup.html")) {
    return;
  }

  sidePanelPorts.add(port);
  port.postMessage({ type: "status", text: L10n.get("cloud_ready") });
  flushPendingSidePanelMessages(port);

  port.onMessage.addListener((message) => {
    if (message.type === "browser-action-decision") {
      browserTabTools.decide(port, message);
      return;
    }
    cloudBackend.dispatch(message, port).catch(error => {
      try { port.postMessage({ type: "error", id: message.id, conversationId: message.conversationId, message: error.message }); } catch {}
    });
  });

  port.onDisconnect.addListener(() => {
    sidePanelPorts.delete(port);
    cloudBackend.disconnect(port);
    browserTabTools.disconnect(port);
  });
});

async function handleModelSettings(message) {
  if (message.type === "model-settings-list") return { ok: true, models: await modelStore.list() };
  if (message.type === "model-settings-test") {
    const config = modelStore.validate(message.model || {});
    const client = new OpenAIClient(globalThis.fetch, 30000);
    await client.complete(config, { stream: true, messages: [{ role: "user", content: "Reply with OK." }] });
    return { ok: true };
  }
  if (message.type === "model-settings-save") await modelStore.save(message.model || {});
  else if (message.type === "model-settings-delete") await modelStore.remove(message.id);
  else throw new Error(L10n.get("settings_failed"));
  broadcast({ type: "models", models: await modelStore.publicModels() });
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const fromSidebar = !sender.tab && sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL("popup.html");
  if (message?.type === "tencent-connect") {
    if (!fromSidebar) return false;
    pageWindow(message.windowId).then(async () => {
      await TencentDocs.connect();
      return { ok: true };
    }).then(sendResponse, error => sendResponse(pageReadFailure(error)));
    return true;
  }
  if (message?.type?.startsWith("model-settings-")) {
    // Web pages/content scripts must never read credentials or choose an endpoint.
    if (sender.url !== chrome.runtime.getURL("popup.html") || sender.id !== chrome.runtime.id) return false;
    handleModelSettings(message).then(sendResponse, error => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "agent-list-tabs") {
    queryReadableTabs()
      .then((tabs) => {
        sendResponse({ ok: true, tabs });
      })
      .catch((error) => {
        sendResponse({ ok: false, error: error.message });
      });

    return true;
  }

  if (message?.type === "agent-read-tab") {
    getStructuredContentForTab(message.tabId)
      .then((response) => {
        sendResponse(response);
      })
      .catch((error) => {
        sendResponse({ ok: false, error: error.message });
      });

    return true;
  }

  if (message?.type === "get-page-content") {
    if (!fromSidebar) return false;
    pageWindow(message.windowId).then(() => getActivePageContent(message))
      .then((response) => {
        sendResponse(response);
      })
      .catch((error) => {
        sendResponse(pageReadFailure(error));
      });

    return true;
  }

  if (message?.type !== "selection-action") {
    return false;
  }

  dispatchSelectionTask(message.action, message.text, sender.tab)
    .then((response) => {
      sendResponse(response);
    })
    .catch((error) => {
      console.warn("Failed to handle selection action", error);
      sendResponse({ ok: false, error: error.message });
    });

  return true;
});
