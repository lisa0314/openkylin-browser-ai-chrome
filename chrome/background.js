importScripts(
  "i18n.js", "tencent_docs.js", "browser_tab_tools.js", "model_store.js", "openai_client.js",
  "cloud_tools.js", "cloud_backend.js", "system_ai_transport.js", "research_task.js", "system_ai_backend.js",
  "web_knowledge.js", "local_knowledge.js"
);

const browserTabTools = new BrowserTabTools(chrome);
const modelStore = new ModelStore(chrome);
const cloudClient = new OpenAIClient();
const cloudBackend = new CloudBackend({
  store: modelStore, client: cloudClient, tools: CLOUD_TOOLS, systemPrompt: CLOUD_SYSTEM_PROMPT,
  executeTool: executeGenAiTool,
  begin: (message, port) => browserTabTools.begin(message, port),
  finish: message => browserTabTools.finish(message)
});
const webResearchTask = new WebResearchTask({
  store: modelStore, client: cloudClient, listTabs: queryReadableTabs,
  readTab: getStructuredContentForTab, keepAlive: keepWorkerAlive,
  hasSystemModel: (windowId, modelId) => Boolean(systemModelPanel(windowId, modelId)),
  completeWithSystemAi: (modelId, body, options, windowId) => SystemAiBackend.complete(
    modelId, body.messages.map(message => message.content).join("\n\n"), options, browserTabTools,
    () => openSystemAiHost(systemModelPanel(windowId, modelId))
  )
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

const sidePanelPorts = new Map();
const pendingSelectionTasks = new Map();
const panelUrl = chrome.runtime.getURL("popup.html");

function systemModelPanel(windowId, modelId) {
  for (const [port, panel] of sidePanelPorts) {
    if (panel.windowId === windowId && panel.systemAi.models.has(modelId)) return port;
  }
}

chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }).catch(console.error);

async function keepWorkerAlive(task) {
  // A slow model or a tool confirmation can leave the worker idle for over 30 seconds.
  const timer = setInterval(() => chrome.runtime.getPlatformInfo().catch(() => {}), 20000);
  try {
    return await task();
  } finally {
    clearInterval(timer);
  }
}

function broadcastModels(models) {
  for (const port of sidePanelPorts.keys()) {
    try {
      port.postMessage({ type: "models", models });
    } catch {
      sidePanelPorts.delete(port);
    }
  }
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
    const response = await getStructuredContentForTab(tabId, context.windowId);
    if (!context.active) throw new Error(L10n.get("cloud_invalid_response"));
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

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    for (const item of CONTEXT_MENU_ITEMS) {
      chrome.contextMenus.create({
        id: item.id,
        title: item.title,
        contexts: ["selection"]
      });
    }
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

function deliverSelectionTask(windowId) {
  const message = pendingSelectionTasks.get(windowId);
  if (!message) return false;
  for (const [port, panel] of sidePanelPorts) {
    if (panel.windowId !== windowId || !panel.ready) continue;
    try {
      port.postMessage(message);
      pendingSelectionTasks.delete(windowId);
      return true;
    } catch {
      sidePanelPorts.delete(port);
    }
  }
  return false;
}

async function dispatchSelectionTask(action, selectedText, tab) {
  const windowId = tab?.windowId;
  const text = typeof selectedText === "string" ? selectedText.trim() : "";
  if (!Number.isInteger(windowId) || windowId < 0 || !text || !CONTEXT_MENU_ITEM_IDS.has(action)) {
    return { ok: false, error: "Invalid selection action or empty text" };
  }

  pendingSelectionTasks.set(windowId, {
    type: "selection-task",
    action,
    text: buildSelectionPrompt(action, text)
  });
  if (deliverSelectionTask(windowId)) return { ok: true, delivered: true };

  try {
    // Call open before any asynchronous work so Chrome sees the user gesture.
    const opening = chrome.sidePanel.open({ windowId });
    // An already-open panel may have lost its port while the worker was idle.
    chrome.runtime.sendMessage({ type: "selection-pending", windowId }).catch(() => {});
    await opening;
    return { ok: true, opened: true };
  } catch (error) {
    return { ok: true, needsManualOpen: true, error: error.message };
  }
}

async function queryReadableTabs(windowId) {
  const tabs = await chrome.tabs.query({ windowId });
  return tabs
    .filter(tab => typeof tab.id === "number" && /^https?:\/\//.test(tab.url || ""))
    .map(tab => ({
      id: tab.id,
      title: tab.title || tab.url || L10n.get("untitled_page_8efeaa"),
      url: tab.url || "",
      active: Boolean(tab.active)
    }));
}

async function getStructuredContentForTab(tabId, windowId, expectedUrl) {
  if (!Number.isInteger(tabId)) {
    return { ok: false, error: L10n.get("invalid_tab_id_78ffc9") };
  }

  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.windowId !== windowId || !/^https?:\/\//.test(tab.url || "")) {
      return { ok: false, error: L10n.get("this_tab_is_not_a_49d7b6") };
    }
    if (expectedUrl && (tab.incognito || (tab.pendingUrl || tab.url) !== expectedUrl)) {
      return { ok: false, error: L10n.get("research_page_changed") };
    }

    const response = await chrome.tabs.sendMessage(tabId, { type: "extract-page-structured-content" }, { frameId: 0 });
    if (!response?.ok) {
      return { ok: false, error: response?.error || L10n.get("cannot_read_this_page_s_381cf3") };
    }
    if (expectedUrl) {
      const current = await chrome.tabs.get(tabId);
      if (response.url !== expectedUrl || current.incognito || current.windowId !== windowId ||
          (current.pendingUrl || current.url) !== expectedUrl) {
        return { ok: false, error: L10n.get("research_page_changed") };
      }
    }
    return response;
  } catch (error) {
    return { ok: false, error: L10n.get("cannot_read_tab_f96dae", [error.message]) };
  }
}

async function queryActiveTab(windowId) {
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  return tab;
}

async function getActivePageContent(windowId, tencentTarget) {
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
    const target = pageTarget(tab);
    try {
      return { ok: true, ...await keepWorkerAlive(() => readTencentPage(tab, tencentPage)) };
    } catch (error) {
      return pageReadFailure(error, target);
    }
  }

  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: "extract-page-content" }, { frameId: 0 });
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
  if (target && (tab.id !== target.tabId || (tab.pendingUrl || tab.url) !== target.sourceUrl)) {
    throw new Error("page_changed");
  }
}

async function readTencentPage(tab, page, sheetId) {
  const target = pageTarget(tab);
  assertPageTarget(tab, target);
  const result = await TencentDocs.readPage(page, tab.title, sheetId);
  const current = await queryActiveTab(tab.windowId);
  if (!current || current.incognito) throw new Error(current?.incognito ? "private" : "page_changed");
  assertPageTarget(current, target);
  const title = tab.title || L10n.get("untitled_page_8efeaa");
  return {
    ...result,
    title: (result.title ? `${title} · ${result.title}` : title).slice(0, 250).replace(/[\uD800-\uDBFF]$/, ""),
    url: page.url,
    source: "tencent"
  };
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

async function connectTencentDocs(windowId) {
  const window = await chrome.windows.get(windowId).catch(() => null);
  if (!window || window.incognito) throw new Error(window?.incognito ? "private" : "page_changed");
  await keepWorkerAlive(() => TencentDocs.connect());
  return { ok: true };
}

chrome.runtime.onInstalled.addListener(setupContextMenus);
chrome.windows.onRemoved.addListener(windowId => pendingSelectionTasks.delete(windowId));

chrome.action.onClicked.addListener(tab => {
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.warn);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  void dispatchSelectionTask(info.menuItemId, info.selectionText, tab);
});

chrome.runtime.onConnect.addListener(port => {
  const match = /^sidepanel:(\d+)$/.exec(port.name);
  if (!match || port.sender?.url !== panelUrl || port.sender.id !== chrome.runtime.id) return;

  const systemAi = new SystemAiBackend(port, browserTabTools, executeGenAiTool);
  const panel = { windowId: Number(match[1]), ready: false, systemAi };
  sidePanelPorts.set(port, panel);
  port.postMessage({ type: "status", text: L10n.get("cloud_ready") });

  port.onMessage.addListener(message => {
    if (message.type === "system-ai-enable") {
      systemAi.enable();
      return;
    }
    if (message.type === "system-ai-disable") {
      systemAi.disconnect();
      return;
    }
    if (message.type === "system-ai-ocr") {
      void keepWorkerAlive(() => systemAi.ocr(message)).catch(console.error);
      return;
    }
    if (message.type === "system-ai-ocr-cancel") {
      if (typeof message.id === "string" && message.id) systemAi.cancelOcr(message.id);
      return;
    }
    if (message.type === "knowledge-request") {
      void dispatchKnowledgeRequest(message, port, panel);
      return;
    }
    if (message.type === "local-knowledge-request") {
      void dispatchLocalKnowledgeRequest(message, port, panel);
      return;
    }
    if (message.type === "chat" && message.backend === "system-ai") {
      systemAi.chat({ ...message, browserWindowId: panel.windowId });
      return;
    }
    if (message.type === "stop" && systemAi.stop(message)) return;
    if (["clear", "delete-conversation"].includes(message.type)) systemAi.clear(message);
    if (message.type === "browser-action-decision") {
      browserTabTools.decide(port, message);
      return;
    }
    const response = message.type === "chat"
      ? keepWorkerAlive(() => cloudBackend.dispatch({ ...message, browserWindowId: panel.windowId }, port))
      : cloudBackend.dispatch(message, port);
    response.then(() => {
      if (message.type === "list-models") {
        panel.ready = true;
        deliverSelectionTask(panel.windowId);
      }
    }).catch(error => {
      try {
        port.postMessage({ type: "error", id: message.id, conversationId: message.conversationId, message: error.message });
      } catch {}
    });
  });

  port.onDisconnect.addListener(() => {
    sidePanelPorts.delete(port);
    systemAi.disconnect();
    cloudBackend.disconnect(port);
    browserTabTools.disconnect(port);
  });
});

async function handleModelSettings(message) {
  if (message.type === "model-settings-list") return { ok: true, models: await modelStore.list() };
  if (message.type === "model-settings-test") {
    const config = modelStore.validate(message.model || {});
    const client = new OpenAIClient(globalThis.fetch, 30000);
    await keepWorkerAlive(() => client.complete(config, {
      stream: true, messages: [{ role: "user", content: "Reply with OK." }]
    }));
    return { ok: true };
  }
  if (message.type === "model-settings-save") await modelStore.save(message.model || {});
  else if (message.type === "model-settings-delete") await modelStore.remove(message.id);
  else throw new Error(L10n.get("settings_failed"));
  broadcastModels(await modelStore.publicModels());
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || typeof message?.type !== "string") return false;
  let response;
  const { type, browserWindowId } = message;
  if (type === "selection-action" && sender.tab && sender.url !== panelUrl) {
    response = dispatchSelectionTask(message.action, message.text, sender.tab);
  } else if (sender.url === panelUrl) {
    if (type.startsWith("model-settings-")) {
      response = handleModelSettings(message);
    } else if (Number.isInteger(browserWindowId) && browserWindowId >= 0) {
      if (type === "agent-list-tabs") {
        response = queryReadableTabs(browserWindowId).then(tabs => ({ ok: true, tabs }));
      } else if (["research-get", "research-start", "research-pause", "research-resume",
        "research-retry", "research-delete", "research-dismiss", "research-history", "research-history-delete"].includes(type)) {
        response = webResearchTask.dispatch(message);
      } else if (type === "get-page-content") {
        response = getActivePageContent(browserWindowId, message.tencentTarget).catch(pageReadFailure);
      } else if (type === "tencent-connect") {
        response = connectTencentDocs(browserWindowId).catch(pageReadFailure);
      }
    }
  }
  if (!response) return false;
  response.then(sendResponse, error => sendResponse({ ok: false, error: error.message }));
  return true;
});
