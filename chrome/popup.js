const browserActionDialogEl = document.getElementById("browserActionDialog");
const browserActionTitleEl = document.getElementById("browserActionTitle");
const browserActionDescriptionEl = document.getElementById("browserActionDescription");
const confirmBrowserActionButton = document.getElementById("confirmBrowserActionButton");
const browserActionListEl = document.getElementById("browserActionList");
let browserActionConfirmation = null;
let browserWindowId = null;

const messagesEl = document.getElementById("messages");
const statusEl = document.getElementById("status");
const formEl = document.getElementById("chatForm");
const inputEl = document.getElementById("messageInput");
const sendButton = document.getElementById("sendButton");
const stopButton = document.getElementById("stopButton");
const historyButton = document.getElementById("historyButton");
const aboutButton = document.getElementById("aboutButton");
const aboutDialogEl = document.getElementById("aboutDialog");
const closeAboutButton = document.getElementById("closeAboutButton");
const modelSettingsButton = document.getElementById("modelSettingsButton");
const openAiSettingsButton = document.getElementById("openAiSettingsButton");
const sidebarOptions = document.getElementById("sidebarOptions");
const sidebarOptionsButton = document.getElementById("sidebarOptionsButton");
const sidebarOptionsPanel = document.getElementById("sidebarOptionsPanel");
const promptSuggestionsEl = document.getElementById("promptSuggestions");
const promptSuggestionListEl = document.getElementById("promptSuggestionList");
const dismissPromptSuggestionsButton = document.getElementById("dismissPromptSuggestionsButton");
const PROMPT_SUGGESTIONS = [
  L10n.get("open_the_openkylin_website_d3b81d"),
  L10n.get("summarize_and_categorize_my_open_9a547b"),
  L10n.get("bookmark_the_current_page_a432ea")
];

function openAiSettings() {
  closeSidebarOptions(true);
  ModelSettings.open();
}

const newConversationButton = document.getElementById("newConversationButton");
const webToolsButton = document.getElementById("webToolsButton");
const webToolsMenu = document.getElementById("webToolsMenu");
const summarizePageButton = document.getElementById("summarizePageButton");
const chatPageButton = document.getElementById("chatPageButton");
const modelSelectEl = document.getElementById("modelSelect");
const modelListNoticeEl = document.getElementById("modelListNotice");
const modelListNoticeTextEl = document.getElementById("modelListNoticeText");
const retryModelListButton = document.getElementById("retryModelListButton");
const imageUploadInput = document.getElementById("imageUploadInput");
const imageUploadButton = document.getElementById("imageUploadButton");
const imageAttachmentEl = document.getElementById("imageAttachment");
const imageAttachmentTextEl = document.getElementById("imageAttachmentText");
const imageAttachmentPreviewEl = document.getElementById("imageAttachmentPreview");
const openImagePreviewButton = document.getElementById("openImagePreviewButton");
const imagePreviewDialog = document.getElementById("imagePreviewDialog");
const fullImagePreviewEl = document.getElementById("fullImagePreview");
const removeImageAttachmentButton = document.getElementById("removeImageAttachmentButton");
const pageContextStatusEl = document.getElementById("pageContextStatus");
const pageContextAttachmentEl = document.getElementById("pageContextAttachment");
const pageContextAttachmentTextEl = document.getElementById("pageContextAttachmentText");
const clearPageContextButton = document.getElementById("clearPageContextButton");
const pageContextClearActionEl = document.getElementById("pageContextClearAction");
const clearPageContextActionButton = document.getElementById("clearPageContextActionButton");
const historyDialogEl = document.getElementById("historyDialog");
const closeHistoryButton = document.getElementById("closeHistoryButton");
const conversationListEl = document.getElementById("conversationList");
const webResearchButton = document.getElementById("webResearchButton");
const STORAGE_KEYS = {
  conversations: "kylin-genai.conversations.v1",
  activeConversationId: "kylin-genai.activeConversationId.v1",
  modelPreferences: "kylin-genai.modelPreferences.v3",
  promptSuggestionsDismissed: "kylin-genai.promptSuggestionsDismissed.v1",
  systemAiEnabled: "kylin-genai.systemAiEnabled.v1"
};

let promptSuggestionsDismissed = false;

function loadPromptSuggestionsPreference() {
  try {
    promptSuggestionsDismissed = localStorage.getItem(STORAGE_KEYS.promptSuggestionsDismissed) === "true";
  } catch (error) {
    promptSuggestionsDismissed = false;
  }
}

function renderPromptSuggestions(conversation = getActiveConversation()) {
  const shouldShow = !promptSuggestionsDismissed && conversation &&
    conversation.messages.length === 0 && conversation.mode !== "page" && !conversation.pageContext;
  promptSuggestionsEl.hidden = !shouldShow;
  if (!shouldShow) return;

  promptSuggestionListEl.textContent = "";
  for (const prompt of PROMPT_SUGGESTIONS) {
    const button = document.createElement("button");
    button.className = "prompt-suggestion";
    button.type = "button";
    button.textContent = prompt;
    button.addEventListener("click", () => {
      startChat(prompt, { conversation, browserActionsAllowed: true });
    });
    promptSuggestionListEl.appendChild(button);
  }
}

function dismissPromptSuggestions() {
  promptSuggestionsDismissed = true;
  try {
    localStorage.setItem(STORAGE_KEYS.promptSuggestionsDismissed, "true");
  } catch (error) {
    console.warn("Failed to save prompt suggestions preference", error);
  }
  renderPromptSuggestions();
}

const LOCAL_QWEN_MODEL = {
  name: "Qwen-2.5-3b_1.0",
  displayName: "Qwen-2.5-3b_1.0",
  deployType: "ondevice",
  supportsWebSearch: false,
  supportsToolChoice: false,
  supportsThinking: false,
  supportsThinkingToggle: false
};
const DEFAULT_MODEL = LOCAL_QWEN_MODEL;
const MODEL_GROUPS = [
  { key: "system", label: L10n.get("system_ai_models") },
  { key: "local", label: L10n.get("local_models_44ac53") },
  { key: "cloud", label: L10n.get("cloud_models_9c1ec7") },
  { key: "custom", label: L10n.get("custom_models_e36bf8") }
];

const assistantMessages = new Map();
const requestConversations = new Map();
const CHAT_RESPONSE_TIMEOUT_MS = 120000;
const MODEL_LIST_REFRESH_INTERVAL_MS = 5000;
let conversations = [];
let activeConversationId = "";
let backgroundPort = null;
let currentRequest = null;
let responseTimeoutId = 0;
let lastNativeSendError = "";
let lastModelListRequestedAt = 0;
let isComposing = false;
let compositionEndedAt = 0;
let pendingImageContext = null;
let pendingOcrImage = null;
let contextClearPending = false;
const startupConversationIds = new Set();
let configuredModels = [];
let systemModels = [];
let systemAiPending = false;
const systemAiBridges = new Map();
const systemAiButton = document.getElementById("systemAiButton");
const systemAiStatus = document.getElementById("systemAiStatus");
let pendingKnowledgeRequest = null;
const knowledgePanel = createKnowledgePanel({
  sendRequest: (message, mode) => requestWithTencentAccess(message, request => sendKnowledgeRequest(request, mode)),
  getModelId: () => getSelectedModel()?.name,
  closeWebToolsMenu
});
const manifest = chrome.runtime.getManifest();
const systemAiPermissionDeclared = manifest.optional_permissions?.includes("nativeMessaging") ||
  manifest.permissions?.includes("nativeMessaging");
let modelListState = "loading";
let modelListError = "";
let modelListTimeoutId = 0;
let modelPreferences = {
  selectedModelName: DEFAULT_MODEL.name,
  configuredModelName: DEFAULT_MODEL.name,
  systemModelName: "",
  thinkingEnabled: false,
  webSearchEnabled: false
};

function focusMessageInput() {
  requestAnimationFrame(() => {
    inputEl.focus({ preventScroll: true });
  });
}

function setStatus(text) {
  statusEl.textContent = text;
}

function scrollToBottom() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function scrollMessagesToBottomSoon() {
  requestAnimationFrame(scrollToBottom);
}

function now() {
  return Date.now();
}

function sanitizeComparisonResult(value) {
  if (!value || typeof value !== "object") {
    return null;
  }

  // Older saved reports used products for the source pages.
  const sourcePages = Array.isArray(value.pages) ? value.pages : value.products;
  const pages = (Array.isArray(sourcePages) ? sourcePages : [])
    .filter((page) => page && typeof page === "object")
    .map((page) => ({
      name: typeof page.name === "string" && page.name.trim() ? page.name.trim().slice(0, 120) : L10n.get("untitled_page_8efeaa"),
      url: typeof page.url === "string" ? page.url : ""
    }));
  const rows = (Array.isArray(value.rows) ? value.rows : [])
    .filter((row) => row && typeof row.field === "string" && row.field.trim())
    .map((row) => ({
      field: row.field.trim().slice(0, 120),
      values: pages.map((page, index) => {
        const item = Array.isArray(row.values) ? row.values[index] : null;
        return {
          value: typeof item?.value === "string" && item.value.trim() ? item.value.trim() : L10n.get("not_found_12129b"),
          evidence: typeof item?.evidence === "string" ? item.evidence.trim().slice(0, 2000) : ""
        };
      })
    }));
  if (pages.length === 0 || rows.length === 0) {
    return null;
  }

  const sanitizeList = (items) =>
    (Array.isArray(items) ? items : [])
      .filter((item) => typeof item === "string" && item.trim())
      .map((item) => item.trim().slice(0, 1000));

  return {
    title: typeof value.title === "string" && value.title.trim() ? value.title.trim().slice(0, 160) : L10n.get("page_comparison_results_65ffc4"),
    pages,
    rows,
    differences: sanitizeList(value.differences),
    recommendations: sanitizeList(value.recommendations),
    risks: sanitizeList(value.risks)
  };
}

function isDefaultConversationTitle(title) {
  // Historical titles are persisted as text; recognize both locales.
  return ["新对话", "New conversation"].includes(title);
}

function createConversationData(options = {}) {
  const timestamp = now();
  return {
    id: options.id || crypto.randomUUID(),
    title: options.title || L10n.get("new_conversation_ea4b29"),
    mode: options.mode || "normal",
    pageContext: options.pageContext || null,
    messages: Array.isArray(options.messages) ? options.messages : [],
    sdkPrimed: Boolean(options.sdkPrimed),
    contextClearedAfterMessageId: options.contextClearedAfterMessageId || "",
    createdAt: options.createdAt || timestamp,
    updatedAt: options.updatedAt || timestamp
  };
}

function sanitizeConversation(value) {
  if (!value || typeof value !== "object" || typeof value.id !== "string") {
    return null;
  }

  return createConversationData({
    id: value.id,
    title: typeof value.title === "string" && value.title.trim() && !isDefaultConversationTitle(value.title) ? value.title.trim() : L10n.get("new_conversation_ea4b29"),
    mode: value.mode === "page" ? "page" : "normal",
    pageContext: value.pageContext || null,
    messages: Array.isArray(value.messages)
      ? value.messages
          .filter((message) => message && typeof message.role === "string")
          .map((message) => ({
            id: typeof message.id === "string" && message.id ? message.id : crypto.randomUUID(),
            role: message.role,
            text: typeof message.text === "string" ? message.text : "",
            pageUrl: typeof message.pageUrl === "string" ? message.pageUrl : "",
            pageTitle: typeof message.pageTitle === "string" ? message.pageTitle : "",
            reasoning: typeof message.reasoning === "string" ? message.reasoning : "",
            comparisonResult: sanitizeComparisonResult(message.comparisonResult),
            isComplete: message.role === "assistant" ? message.isComplete !== false : true,
            createdAt: Number(message.createdAt) || now()
          }))
      : [],
    sdkPrimed: false,
    contextClearedAfterMessageId:
      typeof value.contextClearedAfterMessageId === "string" ? value.contextClearedAfterMessageId : "",
    createdAt: Number(value.createdAt) || now(),
    updatedAt: Number(value.updatedAt) || now()
  });
}

function isUnusedStartupConversation(conversation) {
  return (
    startupConversationIds.has(conversation.id) &&
    isDefaultConversationTitle(conversation.title) &&
    conversation.mode === "normal" &&
    !conversation.pageContext &&
    conversation.messages.length === 0
  );
}

function getPersistableConversations() {
  return conversations.filter((conversation) => !isUnusedStartupConversation(conversation));
}

function saveConversations() {
  const persistableConversations = getPersistableConversations();
  const persistableActiveConversationId = persistableConversations.some(
    (conversation) => conversation.id === activeConversationId
  )
    ? activeConversationId
    : "";

  localStorage.setItem(STORAGE_KEYS.conversations, JSON.stringify(persistableConversations));
  localStorage.setItem(STORAGE_KEYS.activeConversationId, persistableActiveConversationId);
}

function createStartupConversation() {
  const conversation = createConversation({ title: L10n.get("new_conversation_ea4b29"), activate: true, save: false });
  startupConversationIds.add(conversation.id);
  return conversation;
}

function loadConversations() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.conversations) || "[]");
    conversations = Array.isArray(parsed) ? parsed.map(sanitizeConversation).filter(Boolean) : [];
  } catch (error) {
    console.warn("Failed to load conversations", error);
    conversations = [];
  }

  activeConversationId = "";
  createStartupConversation();
}

function loadModelPreferences() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.modelPreferences) || "{}");
    if (parsed && typeof parsed === "object") {
      const previous = typeof parsed.selectedModelName === "string" ? parsed.selectedModelName : "";
      const wasSystemModel = previous.startsWith("system-ai:");
      const configuredModelName = (typeof parsed.configuredModelName === "string" && parsed.configuredModelName) ||
        (!wasSystemModel && previous) || DEFAULT_MODEL.name;
      modelPreferences = {
        selectedModelName: configuredModelName,
        configuredModelName,
        systemModelName: typeof parsed.systemModelName === "string" ? parsed.systemModelName : wasSystemModel ? previous : "",
        thinkingEnabled: Boolean(parsed.thinkingEnabled),
        webSearchEnabled: Boolean(parsed.webSearchEnabled)
      };
    }
  } catch (error) {
    console.warn("Failed to load model preferences", error);
  }
}

function saveModelPreferences() {
  localStorage.setItem(STORAGE_KEYS.modelPreferences, JSON.stringify(modelPreferences));
}

function normalizeDeployType(value) {
  const deployType = typeof value === "string" ? value.toLowerCase() : "";
  if (deployType === "ondevice" || deployType === "on-device") {
    return "ondevice";
  }
  if (deployType === "publiccloud" || deployType === "public") {
    return "public";
  }
  if (deployType === "privatecloud" || deployType === "private" || deployType === "custom") {
    return "private";
  }
  return "public";
}

function normalizeModel(model) {
  const name = typeof model.name === "string" ? model.name : "";
  return {
    name,
    systemAi: model.systemAi === true,
    displayName: typeof model.displayName === "string" && model.displayName ? model.displayName : name,
    deployType: name === LOCAL_QWEN_MODEL.name ? "ondevice" : normalizeDeployType(model.deployType),
    supportsWebSearch: Boolean(model.supportsWebSearch),
    supportsToolChoice: Boolean(model.supportsToolChoice),
    supportsThinking: Boolean(model.supportsThinking),
    supportsThinkingToggle: Boolean(model.supportsThinkingToggle)
  };
}

function normalizeModels(models) {
  const seenNames = new Set();
  const normalizedModels = [];
  for (const model of models.map(normalizeModel)) {
    if (!model.name || seenNames.has(model.name)) {
      continue;
    }
    seenNames.add(model.name);
    normalizedModels.push(model);
  }
  return normalizedModels;
}

function getAvailableModels() {
  return systemModels.length ? systemModels : configuredModels;
}

function getSelectedModel() {
  const models = getAvailableModels();
  return (
    models.find((model) => model.name === modelPreferences.selectedModelName) ||
    models.find((model) => model.name === DEFAULT_MODEL.name) ||
    models[0]
  );
}

function isLocalQwenModel(model) {
  return Boolean(model && model.name === LOCAL_QWEN_MODEL.name);
}

function isLocalModel(model) {
  return Boolean(model && (model.deployType === "ondevice" || isLocalQwenModel(model)));
}

function getFirstCloudModel() {
  return (
    configuredModels.find((model) => model.deployType === "public") ||
    configuredModels.find((model) => model.deployType === "private") ||
    null
  );
}

function canUseTools(model) {
  return Boolean(model?.supportsToolChoice);
}

function getModelGroupKey(model) {
  if (model.systemAi) return "system";
  if (isLocalModel(model)) {
    return "local";
  }
  if (model.deployType === "private") {
    return "custom";
  }
  return "cloud";
}

function getGroupedModels() {
  const groups = new Map(MODEL_GROUPS.map((group) => [group.key, []]));
  for (const model of getAvailableModels()) {
    groups.get(getModelGroupKey(model))?.push(model);
  }
  return MODEL_GROUPS.map((group) => ({
    ...group,
    models: groups.get(group.key) || []
  }));
}

function isPageModeActive() {
  const conversation = getActiveConversation();
  return Boolean(conversation && conversation.mode === "page" && conversation.pageContext);
}

async function ensureCloudModelForPageFeature(actionLabel) {
  if (!ensureModelAvailable()) return false;
  const currentModel = getSelectedModel();
  if (currentModel.systemAi || !isLocalModel(currentModel)) {
    return true;
  }
  const cloudModel = getFirstCloudModel();
  if (!cloudModel) {
    await SidebarDialogs.alert(L10n.get("local_models_have_limited_context_a06c44", [actionLabel]));
    focusMessageInput();
    return false;
  }
  const confirmed = await SidebarDialogs.confirm(
    L10n.get("local_models_have_limited_context_9f1bf3", [actionLabel, cloudModel.displayName || cloudModel.name])
  );
  if (!confirmed) {
    setStatus(L10n.get("cancelled_a37778"));
    focusMessageInput();
    return false;
  }
  modelPreferences.selectedModelName = cloudModel.name;
  resetFeaturePreferencesForModel(cloudModel);
  renderModelControls();
  return true;
}

function getDefaultThinkingEnabled(model) {
  return Boolean(model?.supportsThinking && !model.supportsThinkingToggle);
}

function resetFeaturePreferencesForModel(model) {
  modelPreferences.thinkingEnabled = getDefaultThinkingEnabled(model);
  modelPreferences.webSearchEnabled = false;
}

function normalizeModelPreferencesForSelection() {
  const model = getSelectedModel();
  if (!model) {
    return;
  }

  modelPreferences.selectedModelName = model.name;
  if (model.systemAi) modelPreferences.systemModelName = model.name;
  else modelPreferences.configuredModelName = model.name;
  if (!model.supportsThinking) {
    modelPreferences.thinkingEnabled = false;
  } else if (!model.supportsThinkingToggle) {
    modelPreferences.thinkingEnabled = true;
  }
  if (!model.supportsWebSearch) {
    modelPreferences.webSearchEnabled = false;
  }
}

function renderModelControls() {
  const currentModel = getSelectedModel();
  if (isPageModeActive() && !currentModel?.systemAi && isLocalModel(currentModel)) {
    const cloudModel = getFirstCloudModel();
    if (cloudModel) {
      modelPreferences.selectedModelName = cloudModel.name;
      setStatus(L10n.get("page_chat_requires_a_cloud_9eaca6", [cloudModel.displayName || cloudModel.name]));
    }
  }

  normalizeModelPreferencesForSelection();
  modelSelectEl.textContent = "";
  const pageMode = isPageModeActive();
  if (getAvailableModels().length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = modelListState === "loading" ? L10n.get("loading_system_models_57f135")
      : modelListState === "error" ? L10n.get("could_not_load_models_034c2d") : L10n.get("no_models_available_f82650");
    modelSelectEl.appendChild(option);
  }
  for (const group of getGroupedModels()) {
    if (group.models.length === 0) continue;
    const optgroup = document.createElement("optgroup");
    optgroup.label = group.label;
    for (const model of group.models) {
      const option = document.createElement("option");
      option.value = model.name;
      if (pageMode && !model.systemAi && isLocalModel(model)) {
        option.disabled = true;
        option.textContent = L10n.get("page_chat_unavailable_89bde1", [model.displayName || model.name]);
      } else if (model.systemAi && !model.supportsToolChoice) {
        option.textContent = L10n.get("system_ai_model_no_tools", [model.displayName]);
      } else {
        option.textContent = model.displayName || model.name;
      }
      optgroup.appendChild(option);
    }
    modelSelectEl.appendChild(optgroup);
  }
  const selectedModel = getSelectedModel();
  modelSelectEl.value = selectedModel?.name || "";
  modelSelectEl.disabled = Boolean(currentRequest) || systemAiPending || !selectedModel;
  sendButton.disabled = modelSelectEl.disabled;
  modelListNoticeEl.hidden = systemAiPending || systemModels.length > 0 ||
    modelListState === "ready" || (modelListState === "loading" && configuredModels.length > 0);
  modelListNoticeTextEl.textContent = modelListState === "loading" ? L10n.get("loading_models_from_the_ai_14e7d3")
    : modelListState === "error" ? (configuredModels.length ? L10n.get("refresh_failed_showing_the_last_e9e0eb") : modelListError)
    : L10n.get("no_models_found_check_ai_280008");
  retryModelListButton.hidden = modelListState === "loading";
  retryModelListButton.disabled = Boolean(currentRequest);
  renderCloudOnlyControls(Boolean(currentRequest));
  if (selectedModel) saveModelPreferences();
}

function renderCloudOnlyControls(isSending) {
  const unavailable = systemAiPending || systemModels.length > 0;
  modelSettingsButton.disabled = unavailable;
  openAiSettingsButton.disabled = unavailable;
  webResearchButton.disabled = systemAiPending || isSending;
  imageUploadButton.disabled = systemAiPending || isSending;
  imageUploadInput.disabled = imageUploadButton.disabled;
  const imageLabel = L10n.get(systemModels.length ? "choose_an_image_to_extract_4a2f65" : "image_upload");
  imageUploadButton.title = imageLabel;
  imageUploadButton.setAttribute("aria-label", imageLabel);
  for (const button of [modelSettingsButton, openAiSettingsButton]) {
    const titleKey = button.dataset.i18nTitle;
    button.title = unavailable ? L10n.get("system_ai_cloud_only") : titleKey ? L10n.get(titleKey) : "";
  }
}

function failModelList(message) {
  clearTimeout(modelListTimeoutId);
  modelListTimeoutId = 0;
  modelListState = "error";
  modelListError = message;
  renderModelControls();
}

function ensureModelAvailable() {
  if (systemAiPending) return false;
  if (getSelectedModel()) return true;
  renderModelControls();
  refreshSupportedModels();
  focusMessageInput();
  return false;
}

function setSupportedModels(models) {
  if (!Array.isArray(models)) {
    failModelList(L10n.get("invalid_model_list_format_please_08b198"));
    return;
  }
  const validModels = models.filter((model) => model && typeof model.name === "string" && model.name.trim());
  if (validModels.length !== models.length) {
    failModelList(L10n.get("invalid_model_list_format_please_08b198"));
    return;
  }
  clearTimeout(modelListTimeoutId);
  modelListTimeoutId = 0;
  configuredModels = normalizeModels(validModels);
  modelListState = configuredModels.length ? "ready" : "empty";
  modelListError = "";
  renderModelControls();
}

function renderSystemAiState(message = "") {
  systemAiButton.disabled = systemAiPending || Boolean(currentRequest);
  systemAiButton.setAttribute("aria-checked", String(systemModels.length > 0));
  systemAiStatus.textContent = message;
  systemAiStatus.hidden = !message;
  knowledgePanel.setMode(systemModels.length ? "system" : "local");
  renderImageAttachment();
}

function clearSystemAi(message) {
  const wasEnabled = systemModels.length > 0;
  clearOcrAttachment();
  systemModels = [];
  systemAiPending = false;
  if (wasEnabled) {
    modelPreferences.selectedModelName = modelPreferences.configuredModelName;
    resetFeaturePreferencesForModel(getSelectedModel());
  }
  localStorage.removeItem(STORAGE_KEYS.systemAiEnabled);
  renderSystemAiState(message);
  renderModelControls();
}

function connectSystemAi() {
  if (!systemAiPermissionDeclared) return clearSystemAi(L10n.get("system_ai_reload"));
  systemAiPending = true;
  renderSystemAiState(L10n.get("system_ai_connecting"));
  renderModelControls();
  if (!sendToNative({ type: "system-ai-enable" })) clearSystemAi(lastNativeSendError);
}

function setSystemModels(models) {
  systemModels = normalizeModels(models.map(model => ({ ...model, systemAi: true })));
  systemAiPending = false;
  modelPreferences.selectedModelName = modelPreferences.systemModelName;
  resetFeaturePreferencesForModel(getSelectedModel());
  localStorage.setItem(STORAGE_KEYS.systemAiEnabled, "true");
  renderSystemAiState();
  renderModelControls();
  document.dispatchEvent(new Event("system-ai-models-ready"));
}

function getModelRequestOptions() {
  const model = getSelectedModel();
  if (!model) throw new Error(L10n.get("no_models_loaded_yet_retry_eef5f6"));
  return {
    modelName: model.name,
    ...(model.systemAi ? { backend: "system-ai" } : {}),
    deployType: model.deployType,
    thinkingEnabled: Boolean(model?.supportsThinking && modelPreferences.thinkingEnabled),
    webSearchEnabled: Boolean(model?.supportsWebSearch && modelPreferences.webSearchEnabled),
    toolsEnabled: canUseTools(model),
    toolChoiceMode: canUseTools(model) ? "auto" : "none"
  };
}

function parseImageDataUrl(dataUrl) {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) {
    throw new Error(L10n.get("invalid_image_data_7992a6"));
  }
  return {
    mimeType: match[1],
    base64: match[2]
  };
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", () => reject(new Error(L10n.get("could_not_read_image_c72ad3"))));
    reader.readAsDataURL(file);
  });
}

function renderImageAttachment() {
  const attachment = getImageAttachment();
  const statusKeys = {
    loading: "image_loading",
    recognizing: "extracting_text_99471e",
    ready: attachment?.systemAi ? "text_extracted_it_will_be_8b5fba" : "image_ready_to_send",
    error: "image_text_extraction_failed_d551a9"
  };
  imageAttachmentEl.hidden = !attachment;
  imageAttachmentEl.classList.toggle("ready", attachment?.status === "ready");
  imageAttachmentEl.classList.toggle("error", attachment?.status === "error");
  imageAttachmentTextEl.textContent = attachment
    ? `${attachment.sourceLabel} · ${attachment.error || L10n.get(statusKeys[attachment.status])}`
    : "";
  openImagePreviewButton.hidden = !attachment?.dataUrl;
  if (attachment?.dataUrl) imageAttachmentPreviewEl.src = attachment.dataUrl;
  else imageAttachmentPreviewEl.removeAttribute("src");
}

function getImageAttachment() {
  return systemModels.length ? pendingOcrImage : pendingImageContext;
}

function clearOcrAttachment() {
  const id = pendingOcrImage?.id;
  pendingOcrImage = null;
  if (id && backgroundPort) sendToNative({ type: "system-ai-ocr-cancel", id });
}

function clearImageAttachment() {
  if (systemModels.length) clearOcrAttachment();
  else pendingImageContext = null;
  renderImageAttachment();
}

async function attachImageFile(file) {
  if (currentRequest || systemAiPending) return;
  const systemAi = systemModels.length > 0;
  clearImageAttachment();
  const attachment = { systemAi, sourceLabel: file.name || L10n.get("local_image_47d994"), status: "loading" };
  if (systemAi) pendingOcrImage = attachment;
  else pendingImageContext = attachment;
  const isCurrent = () => (systemAi ? pendingOcrImage : pendingImageContext) === attachment;
  try {
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type) || file.size > 5 * 1024 * 1024 || !file.size) {
      throw new Error(L10n.get("cloud_image_invalid"));
    }
    renderImageAttachment();
    const dataUrl = await readFileAsDataUrl(file);
    if (!isCurrent()) return;
    const image = parseImageDataUrl(dataUrl);
    attachment.dataUrl = dataUrl;
    if (systemAi) {
      attachment.id = crypto.randomUUID();
      attachment.status = "recognizing";
      if (!sendToNative({ type: "system-ai-ocr", id: attachment.id, image })) {
        setOcrResult({ type: "ocr-error", id: attachment.id, message: lastNativeSendError });
      }
    } else {
      attachment.status = "ready";
      attachment.image = image;
    }
    renderImageAttachment();
    if (getImageAttachment() === attachment) focusMessageInput();
  } catch (error) {
    if (!isCurrent()) return;
    if (systemAi) pendingOcrImage = null;
    else pendingImageContext = null;
    renderImageAttachment();
    appendError(error.message);
    setStatus(error.message);
  }
}

function setOcrResult(message) {
  const attachment = pendingOcrImage;
  if (!attachment || attachment.status !== "recognizing" || !message.id || message.id !== attachment.id) return;
  const text = typeof message.text === "string" ? message.text.trim() : "";
  attachment.id = undefined;
  if (message.type === "ocr-result" && text) {
    attachment.text = text;
    attachment.status = "ready";
  } else {
    attachment.status = "error";
    attachment.error = message.type === "ocr-result" ? L10n.get("no_text_detected_9f30c9")
      : L10n.nativeMessage(message.message) || L10n.get("ocr_failed_error_code_af97ee", [message.code ?? "unknown"]);
  }
  renderImageAttachment();
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();

  try {
    if (!document.execCommand("copy")) {
      throw new Error("Copy command failed");
    }
  } finally {
    textarea.remove();
  }
}

function createMessageActionIcon(name) {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");

  const pathsByName = {
    copy: [
      "M8 8h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z",
      "M4 14H3a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1"
    ],
    check: ["M5 12.5l4.2 4.2L19 7"],
    delete: [
      "M5 7h14",
      "M10 11v6",
      "M14 11v6",
      "M7 7l1 13h8l1-13",
      "M9 7V4h6v3"
    ]
  };

  for (const data of pathsByName[name] || []) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", data);
    icon.appendChild(path);
  }

  return icon;
}

function getActiveConversation() {
  return conversations.find((conversation) => conversation.id === activeConversationId) || null;
}

function getConversation(id) {
  return conversations.find((conversation) => conversation.id === id) || null;
}

function createConversation(options = {}) {
  const conversation = createConversationData(options);
  conversations.unshift(conversation);
  if (options.activate !== false) {
    activeConversationId = conversation.id;
  }
  if (options.save !== false) {
    saveConversations();
  }
  renderAll();
  return conversation;
}

function updateConversationTitle(conversation, fallbackText) {
  if (!conversation || !isDefaultConversationTitle(conversation.title)) {
    return;
  }

  const title = fallbackText.trim().replace(/\s+/g, " ").slice(0, 32);
  if (title) {
    conversation.title = title;
  }
}

function setActiveConversation(id) {
  if (!conversations.some((conversation) => conversation.id === id)) {
    return;
  }

  activeConversationId = id;
  saveConversations();
  renderAll();
  closeHistoryDialog();
  focusMessageInput();
}

function deleteConversation(id) {
  const index = conversations.findIndex((conversation) => conversation.id === id);
  if (index === -1) {
    return;
  }

  conversations.splice(index, 1);
  if (activeConversationId === id) {
    activeConversationId = conversations[0]?.id || "";
  }
  if (!activeConversationId) {
    createConversation({ activate: true, save: false });
  }
  saveConversations();
  sendToNative({ type: "delete-conversation", conversationId: id });
  renderAll();
}

function deleteMessage(conversationId, messageId) {
  const conversation = getConversation(conversationId);
  if (!conversation) {
    return;
  }

  const index = conversation.messages.findIndex(
    (message) => message.id === messageId && message.role === "assistant"
  );
  if (index === -1) {
    return;
  }

  conversation.messages.splice(index, 1);
  conversation.updatedAt = now();
  saveConversations();

  if (conversation.id === activeConversationId) {
    assistantMessages.delete(messageId);
    renderMessages();
  }
}

function setPageContextStatus(conversation) {
  pageContextStatusEl.hidden = true;
  pageContextStatusEl.textContent = "";
}

function renderPageContextAttachment(conversation) {
  const context = conversation?.mode === "page" ? conversation.pageContext : null;
  if (!context) {
    pageContextAttachmentEl.hidden = true;
    pageContextAttachmentTextEl.textContent = "";
    inputEl.placeholder = L10n.get("type_a_message_shift_enter_1731b3");
    return;
  }

  const title = context.title || L10n.get("untitled_page_8efeaa");
  const url = context.url ? ` · ${context.url}` : "";
  pageContextAttachmentEl.hidden = false;
  pageContextAttachmentTextEl.textContent = L10n.get("page_9de479", [title, url]);
  pageContextAttachmentTextEl.title = `${title}${url}`;
  inputEl.placeholder = L10n.get("ask_about_this_page_shift_4d7b9f");
}

function getLatestCompletedAssistantMessageId(conversation) {
  if (!conversation?.messages?.length) {
    return "";
  }

  for (let index = conversation.messages.length - 1; index >= 0; index -= 1) {
    const message = conversation.messages[index];
    if (message.role === "assistant" && message.isComplete !== false) {
      return message.id;
    }
  }
  return "";
}

function renderContextClearAction(conversation) {
  const latestAssistantId = getLatestCompletedAssistantMessageId(conversation);
  const isActiveRequest = currentRequest?.conversationId === conversation?.id;
  pageContextClearActionEl.hidden =
    !latestAssistantId || isActiveRequest || conversation.contextClearedAfterMessageId === latestAssistantId;
}

function clearPageContext() {
  const conversation = getActiveConversation();
  if (!conversation?.pageContext) {
    return;
  }

  conversation.mode = "normal";
  conversation.pageContext = null;
  conversation.sdkPrimed = false;
  if (conversation.messages.length === 0 && /^(网页对话：|Page chat: )/.test(conversation.title)) {
    conversation.title = L10n.get("new_conversation_ea4b29");
  }
  conversation.updatedAt = now();
  saveConversations();
  renderAll();
  setStatus(L10n.get("page_context_removed_5d4c1c"));
  focusMessageInput();
}

function clearConversationContext() {
  const conversation = getActiveConversation();
  const latestAssistantId = getLatestCompletedAssistantMessageId(conversation);
  if (!conversation || !latestAssistantId) {
    return;
  }

  conversation.contextClearedAfterMessageId = latestAssistantId;
  conversation.updatedAt = now();
  saveConversations();
  renderAll();
  contextClearPending = true;
  sendToNative({ type: "clear", conversationId: conversation.id });
  setStatus(L10n.get("context_cleared_7c9950"));
  focusMessageInput();
}

function appendMessageElement(message) {
  if (message.role === "assistant") {
    const group = document.createElement("div");
    group.className = "assistant-message";
    if (message.comparisonResult) {
      group.classList.add("comparison-message");
    }

    const bubble = document.createElement("div");
    bubble.className = "message assistant";
    bubble.dataset.id = message.id;

    group.appendChild(bubble);
    renderAssistantMessageContent(bubble, message);
    messagesEl.appendChild(group);
    assistantMessages.set(message.id, bubble);
    return bubble;
  }

  const el = document.createElement("div");
  el.className = `message ${message.role}`;
  el.dataset.id = message.id;
  if (message.role === "user" && message.pageUrl) {
    renderUserMessageContent(el, message);
  } else {
    el.textContent = message.text || "";
  }
  messagesEl.appendChild(el);
  return el;
}

function renderUserMessageContent(el, message) {
  el.textContent = "";

  const link = document.createElement("a");
  link.className = "message-page-link";
  link.href = message.pageUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = message.pageTitle || message.pageUrl;
  link.title = message.pageUrl;

  const text = document.createElement("div");
  text.className = "message-user-text";
  text.textContent = message.text || "";

  el.append(link, text);
}

function renderAssistantMessageContent(el, message) {
  el.textContent = "";

  if (message.reasoning) {
    const reasoningBox = document.createElement("div");
    reasoningBox.className = "message-reasoning";

    const title = document.createElement("div");
    title.className = "message-reasoning-title";
    title.textContent = L10n.get("reasoning_a62acb");

    const content = document.createElement("div");
    content.className = "message-reasoning-content";
    content.textContent = message.reasoning;

    reasoningBox.append(title, content);
    el.appendChild(reasoningBox);
  }

  if (message.comparisonResult) {
    const resultContent = document.createElement("div");
    resultContent.className = "workflow-result-content comparison-message-content";
    renderComparisonResultContent(resultContent, message.comparisonResult);
    el.appendChild(resultContent);
  } else if (message.text) {
    const answer = document.createElement("div");
    answer.className = "message-answer";
    AssistantMarkdown.renderInto(answer, message.text);
    el.appendChild(answer);
  }

  renderAssistantMessageActions(el, message);
}

function renderAssistantMessageActions(el, message) {
  const group = el.parentElement;
  if (!group?.classList.contains("assistant-message")) {
    return;
  }

  group.querySelector(".message-actions")?.remove();
  if (message.isComplete === false) {
    return;
  }

  const actions = document.createElement("div");
  actions.className = "message-actions";

  const copyButton = document.createElement("button");
  copyButton.className = "message-action";
  copyButton.type = "button";
  copyButton.setAttribute("aria-label", L10n.get("copy_message_5d7fd2"));
  copyButton.appendChild(createMessageActionIcon("copy"));
  copyButton.title = L10n.get("copy_message_5d7fd2");
  copyButton.addEventListener("click", async () => {
    const text = message.text || message.reasoning || "";
    if (!text) {
      return;
    }

    try {
      await copyTextToClipboard(text);
      copyButton.replaceChildren(createMessageActionIcon("check"));
      copyButton.title = L10n.get("copied_8f6f8d");
      copyButton.setAttribute("aria-label", L10n.get("copied_8f6f8d"));
      setTimeout(() => {
        copyButton.replaceChildren(createMessageActionIcon("copy"));
        copyButton.title = L10n.get("copy_message_5d7fd2");
        copyButton.setAttribute("aria-label", L10n.get("copy_message_5d7fd2"));
      }, 1200);
    } catch (error) {
      console.warn("Failed to copy message", error);
      setStatus(L10n.get("copy_failed_753d8b"));
    }
  });

  const deleteButton = document.createElement("button");
  deleteButton.className = "message-action danger";
  deleteButton.type = "button";
  deleteButton.setAttribute("aria-label", L10n.get("delete_message_053d6b"));
  deleteButton.appendChild(createMessageActionIcon("delete"));
  deleteButton.title = L10n.get("delete_message_053d6b");
  deleteButton.addEventListener("click", () => {
    deleteMessage(activeConversationId, message.id);
  });

  actions.append(copyButton, deleteButton);
  group.appendChild(actions);
}

function closeBrowserActionConfirmation() {
  browserActionConfirmation = null;
  if (browserActionDialogEl.open) browserActionDialogEl.close();
}

function decideBrowserAction(approved) {
  const pending = browserActionConfirmation;
  if (!pending) return;
  closeBrowserActionConfirmation();
  sendToNative({ type: "browser-action-decision", id: pending.id,
    confirmationId: pending.confirmationId, approved });
  renderPendingAssistant();
}

function confirmBrowserAction() {
  const pending = browserActionConfirmation;
  if (!pending || confirmBrowserActionButton.disabled) return;
  if (pending.action !== "bookmark_tab") {
    decideBrowserAction(true);
    return;
  }
  confirmBrowserActionButton.disabled = true;
  // Request directly in the click handler to retain the user gesture.
  // Never request permissions from an asynchronous model/tool callback.
  try {
    chrome.permissions.request({ permissions: ["bookmarks"] }, granted => {
      const error = chrome.runtime.lastError;
      if (browserActionConfirmation !== pending) return;
      if (error) setStatus(L10n.get("bookmark_permission_failed_fda43e", [error.message]));
      decideBrowserAction(!error && granted === true);
    });
  } catch (error) {
    if (browserActionConfirmation !== pending) return;
    setStatus(L10n.get("bookmark_permission_failed_fda43e", [error.message]));
    decideBrowserAction(false);
  }
}

function handleBrowserActionMessage(message) {
  if (message.type === "browser-action-confirmation-closed") {
    if (browserActionConfirmation?.confirmationId === message.confirmationId) {
      closeBrowserActionConfirmation();
      renderPendingAssistant();
    }
    return;
  }
  if (!currentRequest || currentRequest.id !== message.id) return;
  if (message.type === "browser-action-confirmation") {
    const isBookmark = message.action === "bookmark_tab";
    const isClick = message.action === "click_page_control";
    clearResponseTimeout();
    startResponseTimeout(currentRequest.id, currentRequest.conversationId,
      isClick ? L10n.get("page_control_confirm_title") : isBookmark
        ? L10n.get("waiting_for_bookmark_permission_d391c5") : L10n.get("waiting_for_confirmation_to_close_f083ab"));
    browserActionConfirmation = message;
    browserActionListEl.replaceChildren();
    for (const tab of message.tabs || []) {
      const item = document.createElement("li");
      const title = document.createElement("strong");
      title.textContent = tab.title || L10n.get("untitled_page_8efeaa");
      const url = document.createElement("span");
      url.textContent = tab.url;
      item.append(title, url);
      if (isClick) {
        const target = document.createElement("strong");
        target.textContent = message.control.label;
        item.prepend(target);
        if (message.control.href) {
          const destination = document.createElement("span");
          destination.textContent = message.control.href;
          item.append(destination);
        }
      }
      browserActionListEl.appendChild(item);
    }
    browserActionTitleEl.textContent = isClick ? L10n.get("page_control_confirm_title") : isBookmark
      ? L10n.get("allow_bookmarking_d54002") : L10n.get("close_these_pages_a87666", [message.tabs.length]);
    browserActionDescriptionEl.textContent = isClick ? L10n.get("page_control_confirm_description") : isBookmark
      ? L10n.get("bookmarking_requires_firefox_permission_to_a2d05d")
      : L10n.get("unsaved_changes_may_be_lost_31211b");
    if (isBookmark && message.folderName) {
      browserActionDescriptionEl.textContent += "\n" + L10n.get("bookmark_folder_destination", [message.folderName]);
    }
    confirmBrowserActionButton.textContent = isClick ? L10n.get("page_control_confirm_button") : isBookmark
      ? L10n.get("allow_and_bookmark_7b7281") : L10n.get("confirm_close_d2a806");
    confirmBrowserActionButton.disabled = false;
    renderPendingAssistant(false);
    browserActionDialogEl.showModal();
    return;
  }
  if (message.type === "browser-action-result") {
    const result = message.result;
    let text = "";
    if (result.error) text = L10n.get("browser_action_failed_c9f3c8", [result.error.message]);
    else if (result.cancelled) text = result.message || L10n.get("action_cancelled_9596d1");
    else if (result.action === "opened") text = L10n.get("opened_d0eca7", [result.tab.url]);
    else if (result.action === "switched") text = L10n.get("switched_to_f7fc12", [result.tab.title]);
    else if (result.action === "reload_requested") text = L10n.get("reload_requested_a0bcdb", [result.tab.title]);
    else if (result.action === "bookmarked") text = result.folder
      ? L10n.get("bookmarked_in_folder", [result.folder.title, result.tab.title, result.tab.url])
      : L10n.get("bookmarked_577aee", [result.tab.title, result.tab.url]);
    else if (result.action === "already_bookmarked") text = result.folder
      ? L10n.get("already_bookmarked_in_folder", [result.folder.title, result.tab.title, result.tab.url])
      : L10n.get("already_bookmarked_cfde37", [result.tab.title, result.tab.url]);
    else if (result.action === "closed") {
      text = L10n.get("closed_pages_78fc2d", [result.closed.length]);
      if (result.closed.length) text += `：\n${result.closed.map(tab => tab.title).join("\n")}`;
      if (result.failed) text += L10n.get("remaining_actions_were_not_completed_c8d400", [result.failed.message]);
    }
    if (result.folder?.created && result.action === "bookmarked") {
      text = L10n.get("bookmark_folder_created", [result.folder.title]) + "\n" + text;
    }
    if (text) addMessageToConversation(currentRequest.conversationId, "tool", text);
  }
}

// This is transient UI, never a saved assistant message.
function renderPendingAssistant(isSending = Boolean(currentRequest)) {
  const existing = messagesEl.querySelector(".assistant-pending");
  const show = isSending && currentRequest &&
    currentRequest.conversationId === activeConversationId &&
    !currentRequest.hasOutput && !currentRequest.stopRequested;
  if (!show) {
    existing?.remove();
    return;
  }
  if (existing) return;

  const group = document.createElement("div");
  group.className = "assistant-message assistant-pending";
  const bubble = document.createElement("div");
  bubble.className = "message assistant message-pending";
  bubble.setAttribute("role", "status");
  bubble.setAttribute("aria-live", "polite");
  const spinner = document.createElement("span");
  spinner.className = "message-pending-spinner";
  spinner.setAttribute("aria-hidden", "true");
  const label = document.createElement("span");
  label.textContent = L10n.get("thinking_e2ee1b");
  bubble.append(spinner, label);
  group.appendChild(bubble);
  messagesEl.appendChild(group);
  scrollToBottom();
}

function renderMessages() {
  assistantMessages.clear();
  messagesEl.textContent = "";
  const conversation = getActiveConversation();
  if (!conversation) {
    renderPromptSuggestions(null);
    return;
  }

  for (const message of conversation.messages) {
    appendMessageElement(message);
  }
  renderPendingAssistant();
  renderPromptSuggestions(conversation);
  scrollToBottom();
}

function renderConversationList() {
  conversationListEl.textContent = "";
  const historyConversations = conversations.filter(
    (conversation) => conversation.id !== activeConversationId && !isUnusedStartupConversation(conversation)
  );

  if (historyConversations.length === 0) {
    const empty = document.createElement("p");
    empty.className = "status";
    empty.textContent = L10n.get("no_conversations_yet_070cdd");
    conversationListEl.appendChild(empty);
    return;
  }

  for (const conversation of historyConversations) {
    const item = document.createElement("div");
    item.className = "conversation-item";

    const selectButton = document.createElement("button");
    selectButton.className = "conversation-select";
    selectButton.type = "button";
    selectButton.title = conversation.title;
    selectButton.textContent = conversation.title;
    selectButton.addEventListener("click", () => {
      setActiveConversation(conversation.id);
    });

    const deleteButton = document.createElement("button");
    deleteButton.className = "conversation-delete";
    deleteButton.type = "button";
    deleteButton.title = L10n.get("delete_conversation_ff852d");
    deleteButton.textContent = L10n.get("delete_2f9daa");
    deleteButton.addEventListener("click", (event) => {
      event.stopPropagation();
      deleteConversation(conversation.id);
    });

    item.append(selectButton, deleteButton);
    conversationListEl.appendChild(item);
  }
}

function openHistoryDialog() {
  renderConversationList();
  historyDialogEl.hidden = false;
}

function closeHistoryDialog() {
  historyDialogEl.hidden = true;
}

function toggleWebToolsMenu() {
  closeSidebarOptions();
  webToolsMenu.hidden = !webToolsMenu.hidden;
}

function closeWebToolsMenu() {
  webToolsMenu.hidden = true;
}

function closeSidebarOptions(restoreFocus = false) {
  if (sidebarOptionsPanel.hidden) return;
  sidebarOptionsPanel.hidden = true;
  sidebarOptionsButton.setAttribute("aria-expanded", "false");
  if (restoreFocus) sidebarOptionsButton.focus();
}

function renderAll() {
  renderConversationList();
  renderMessages();
  const conversation = getActiveConversation();
  setPageContextStatus(conversation);
  renderPageContextAttachment(conversation);
  renderContextClearAction(conversation);
  renderModelControls();
}

function addMessageToConversation(conversationId, role, text, options = {}) {
  const conversation = getConversation(conversationId);
  if (!conversation) {
    return null;
  }
  const id = typeof options === "string" ? options : options.id || crypto.randomUUID();

  const message = {
    id,
    role,
    text,
    createdAt: now()
  };
  const meta = typeof options === "object" ? options.meta : null;
  if (meta?.pageUrl) {
    message.pageUrl = meta.pageUrl;
    message.pageTitle = meta.pageTitle || "";
  }
  if (meta?.comparisonResult) {
    message.comparisonResult = sanitizeComparisonResult(meta.comparisonResult);
  }
  conversation.messages.push(message);
  conversation.updatedAt = message.createdAt;
  if (role === "user") {
    updateConversationTitle(conversation, text);
  }
  saveConversations();

  if (conversation.id === activeConversationId) {
    renderPromptSuggestions(conversation);
    appendMessageElement(message);
    scrollToBottom();
    renderConversationList();
    renderContextClearAction(conversation);
  }
  return message;
}

function appendError(text) {
  const conversation = getActiveConversation() || createConversation();
  addMessageToConversation(conversation.id, "error", text);
}

function addErrorToConversation(conversationId, text) {
  const conversation = getConversation(conversationId) || getActiveConversation() || createConversation();
  addMessageToConversation(conversation.id, "error", text);
}

function clearResponseTimeout() {
  if (responseTimeoutId) {
    clearTimeout(responseTimeoutId);
    responseTimeoutId = 0;
  }
}

function failCurrentRequest(text, options = {}) {
  const requestId = options.requestId || currentRequest?.id || "";
  const conversationId =
    options.conversationId ||
    requestConversations.get(requestId) ||
    currentRequest?.conversationId ||
    activeConversationId;

  clearResponseTimeout();
  if (requestId) {
    requestConversations.delete(requestId);
  }
  if (!requestId || currentRequest?.id === requestId) {
    currentRequest = null;
  }
  setSending(false);
  addErrorToConversation(conversationId, text);
  setStatus(L10n.get("an_error_occurred_0cb3fb"));
  focusMessageInput();
}

function startResponseTimeout(requestId, conversationId, stage = L10n.get("waiting_for_the_model_s_8169d8")) {
  clearResponseTimeout();
  responseTimeoutId = setTimeout(() => {
    if (currentRequest?.id !== requestId) {
      return;
    }
    sendToNative({
      type: "stop",
      id: requestId,
      conversationId
    });
    const timeoutSeconds = Math.round(CHAT_RESPONSE_TIMEOUT_MS / 1000);
    const label = L10n.get("request_393e12");
    console.warn("[xiaok] response timeout", {
      requestId, conversationId, stage,
      modelName: currentRequest.modelName,
      promptLength: currentRequest.promptLength
    });
    failCurrentRequest(L10n.get("timed_out_no_further_progress_b43063", [label, stage, timeoutSeconds]), {
      requestId,
      conversationId
    });
  }, CHAT_RESPONSE_TIMEOUT_MS);
}

function updateAssistantMessage(conversationId, requestId, delta, kind = "assistant") {
  const conversation = getConversation(conversationId);
  if (!conversation || !delta) {
    return;
  }

  if (currentRequest?.id === requestId) {
    clearResponseTimeout();
    currentRequest.hasOutput = true;
    renderPendingAssistant(false);
  }

  let message = conversation.messages.find((item) => item.id === requestId && item.role === "assistant");
  if (!message) {
    message = {
      id: requestId,
      role: "assistant",
      text: "",
      reasoning: "",
      isComplete: false,
      createdAt: now()
    };
    conversation.messages.push(message);
  }

  if (kind === "reasoning") {
    message.reasoning = (message.reasoning || "") + delta;
  } else {
    message.text += delta;
  }
  conversation.updatedAt = now();
  saveConversations();

  if (conversation.id === activeConversationId) {
    let el = assistantMessages.get(requestId);
    if (!el) {
      el = appendMessageElement(message);
    } else {
      renderAssistantMessageContent(el, message);
    }
    scrollToBottom();
  }
}

function markAssistantMessageComplete(conversationId, requestId) {
  const conversation = getConversation(conversationId);
  if (!conversation || !requestId) {
    return;
  }

  const message = conversation.messages.find((item) => item.id === requestId && item.role === "assistant");
  if (!message) {
    return;
  }

  message.isComplete = true;
  conversation.updatedAt = now();
  saveConversations();

  if (conversation.id === activeConversationId) {
    const el = assistantMessages.get(requestId);
    if (el) {
      renderAssistantMessageContent(el, message);
    }
  }
}

function setSending(isSending) {
  if (!isSending) closeBrowserActionConfirmation();
  renderPendingAssistant(isSending);
  sendButton.disabled = isSending || !getSelectedModel();
  stopButton.disabled = !isSending;
  historyButton.disabled = isSending;
  newConversationButton.disabled = isSending;
  webToolsButton.disabled = isSending;
  summarizePageButton.disabled = isSending;
  chatPageButton.disabled = isSending;
  modelSelectEl.disabled = isSending || !getSelectedModel();
  retryModelListButton.disabled = isSending;
  systemAiButton.disabled = systemAiPending || isSending;
  renderCloudOnlyControls(isSending);
  clearPageContextButton.disabled = isSending;
  clearPageContextActionButton.disabled = isSending;
  if (!isSending) {
    renderModelControls();
  }
  conversationListEl.querySelectorAll("button").forEach((button) => {
    button.disabled = isSending;
  });
  renderContextClearAction(getActiveConversation());
  if (!isSending) {
    scrollMessagesToBottomSoon();
  }
}

function sendToNative(message) {
  lastNativeSendError = "";
  let port;
  try {
    port = backgroundPort || connectBackground();
    port.postMessage(message);
    return true;
  } catch (error) {
    if (port && backgroundPort === port) {
      backgroundPort = null;
      settleKnowledgeRequest({ ok: false, error: "host_disconnected" });
      port.disconnect();
    }
    lastNativeSendError = error.message || L10n.get("unknown_send_error_2a7245");
    setStatus(L10n.get("disconnected_2ab7d8"));
    return false;
  }
}

function connectBackground() {
  if (!Number.isInteger(browserWindowId) || browserWindowId < 0) {
    throw new Error(L10n.get("cannot_determine_the_sidebar_s_040cba"));
  }
  const port = chrome.runtime.connect({ name: `sidepanel:${browserWindowId}` });
  backgroundPort = port;
  port.onMessage.addListener(message => {
    if (backgroundPort !== port) return;
    handleNativeMessage(message);
  });
  port.onDisconnect.addListener(() => {
    const error = chrome.runtime.lastError;
    if (backgroundPort !== port) return;
    backgroundPort = null;
    settleKnowledgeRequest({ ok: false, error: "host_disconnected" });
    const restoreSystemAi = systemAiBridges.size > 0 && systemModels.length > 0 && !currentRequest;
    for (const frame of systemAiBridges.values()) frame.remove();
    systemAiBridges.clear();
    if (restoreSystemAi) {
      setOcrResult({ type: "ocr-error", id: pendingOcrImage?.id, message: L10n.get("system_ai_bridge_closed") });
      connectSystemAi();
      return;
    }
    if (systemAiPending || systemModels.length) {
      clearSystemAi(L10n.get("system_ai_unavailable", [error?.message || ""]));
    }
    // Chrome can suspend the worker while the sidebar is idle.
    if (!currentRequest && !modelListTimeoutId) return;
    const message = error ? L10n.get("disconnected_013e12", [error.message]) : L10n.get("disconnected_2ab7d8");
    if (modelListTimeoutId) failModelList(message);
    setStatus(message);
    if (currentRequest) {
      failCurrentRequest(message, {
        requestId: currentRequest.id,
        conversationId: currentRequest.conversationId
      });
    }
  });
  return port;
}

function refreshSupportedModels(options = {}) {
  // Keep the selected configuration stable during an active request.
  if (browserWindowId === null || currentRequest || modelListTimeoutId) return;
  const timestamp = Date.now();
  if (!options.force && timestamp - lastModelListRequestedAt < MODEL_LIST_REFRESH_INTERVAL_MS) {
    return;
  }
  lastModelListRequestedAt = timestamp;
  modelListState = "loading";
  modelListError = "";
  renderModelControls();
  modelListTimeoutId = setTimeout(() => {
    failModelList(L10n.get("loading_models_timed_out_check_dee0a4"));
  }, 12000);
  if (!sendToNative({ type: "list-models" })) {
    failModelList(lastNativeSendError || L10n.get("cannot_connect_to_the_native_d5811a"));
  }
}

function startChat(text, options = {}) {
  if (!ensureModelAvailable()) return "";
  if (options.image && getSelectedModel().systemAi) {
    void SidebarDialogs.alert(L10n.get("system_ai_image_unsupported"));
    return "";
  }
  const conversation = options.conversation || getActiveConversation() || createConversation();
  const messageText = text.trim();
  const nativeText = (options.nativeText || messageText).trim();
  if (!messageText || !nativeText) {
    return;
  }

  const requestId = crypto.randomUUID();
  currentRequest = {
    id: requestId,
    conversationId: conversation.id
  };
  requestConversations.set(requestId, conversation.id);
  addMessageToConversation(conversation.id, "user", messageText, {
    meta: options.messageMeta
  });
  inputEl.value = "";
  setSending(true);
  setStatus(L10n.get("generating_51d362"));
  startResponseTimeout(requestId, conversation.id);
  const sent = sendToNative({
    type: "chat",
    id: requestId,
    conversationId: conversation.id,
    text: nativeText,
    ...(options.image ? { image: options.image } : {}),
    browserActionsAllowed: options.browserActionsAllowed === true,
    ...getModelRequestOptions(),
    ...(options.toolsEnabled === false ? { toolsEnabled: false } : {})
  });
  if (!sent) {
    failCurrentRequest(L10n.get("could_not_send_message_reload_3a5517", [lastNativeSendError || L10n.get("extension_background_is_disconnected_007fc1")]), {
      requestId,
      conversationId: conversation.id
    });
  }
  focusMessageInput();
  return sent ? requestId : "";
}

function sendRuntimeMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ ...message, browserWindowId }, (response) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }
      resolve(response);
    });
  });
}

async function confirmTencentConnection() {
  const dialog = document.getElementById("tencentConnectDialog");
  if (dialog.open) return false;
  dialog.returnValue = "cancel";
  dialog.showModal();
  const confirmed = await new Promise(resolve => {
    let finished = false;
    let pending = false;
    async function authorize(event) {
      if (event.submitter?.value !== "authorize") return;
      event.preventDefault();
      if (pending) return;
      pending = true;
      const button = event.submitter;
      button.disabled = true;
      let granted = false;
      try {
        // Request directly in the submit handler to preserve the user gesture.
        granted = await chrome.permissions.request({ origins: ["https://docs.qq.com/*", "http://127.0.0.1/*"] });
      } catch {
        granted = false;
      } finally {
        button.disabled = false;
      }
      if (!finished) dialog.close(granted ? "authorize" : "permission-denied");
    }
    dialog.addEventListener("submit", authorize);
    dialog.addEventListener("close", () => {
      finished = true;
      dialog.removeEventListener("submit", authorize);
      resolve(dialog.returnValue);
    }, { once: true });
  });
  if (confirmed === "permission-denied") throw new Error(L10n.get("tencent_site_permission"));
  if (confirmed !== "authorize") return false;
  setStatus(L10n.get("tencent_connecting"));
  const response = await sendRuntimeMessage({ type: "tencent-connect" });
  if (!response?.ok) throw new Error(response?.error || L10n.get("tencent_auth_failed"));
  return true;
}

async function requestWithTencentAccess(message, send = sendRuntimeMessage) {
  const response = await send(message);
  if (!["tencent_auth_required", "tencent_site_permission"].includes(response?.errorCode) || !response.tencentTarget) return response;
  if (!await confirmTencentConnection()) throw new Error(L10n.get("tencent_auth_cancelled"));
  return send({ ...message, tencentTarget: response.tencentTarget });
}

function sendKnowledgeRequest(request, mode) {
  const local = mode === "local";
  if (!local && !systemModels.length) return Promise.resolve({ ok: false, error: "disconnected" });
  if (pendingKnowledgeRequest) return Promise.resolve({ ok: false, error: "busy" });
  const id = crypto.randomUUID();
  return new Promise(resolve => {
    pendingKnowledgeRequest = { id, resolve };
    if (!sendToNative({ type: local ? "local-knowledge-request" : "knowledge-request", id, request })) {
      settleKnowledgeRequest({ ok: false, error: "host_disconnected" });
    }
  });
}

function settleKnowledgeRequest(result) {
  const pending = pendingKnowledgeRequest;
  pendingKnowledgeRequest = null;
  pending?.resolve(result);
}

async function getPageContent() {
  setStatus(L10n.get("reading_page_aa7cba"));
  const response = await requestWithTencentAccess({ type: "get-page-content" });
  if (!response?.ok) {
    throw new Error(response?.error || L10n.get("cannot_read_the_current_page_cb7661"));
  }
  return {
    title: response.title || L10n.get("untitled_page_8efeaa"),
    url: response.url || "",
    text: response.text || "",
    truncated: Boolean(response.truncated),
    source: response.source || ""
  };
}

function confirmPageContentAccess(actionLabel) {
  return SidebarDialogs.confirm(
    L10n.get("needs_to_read_the_current_dfa40b", [actionLabel])
  );
}

function buildPageSummaryPrompt(context) {
  const prompt = L10n.get("summarize_the_following_page_in_b622d8", [context.title, context.url, context.truncated ? L10n.get("note_this_page_is_long_f40686") : "", context.text]);
  return context.source === "tencent" ? L10n.get("tencent_untrusted_content") + "\n\n" + prompt : prompt;
}

function renderWorkflowTabs(container, tabs, selectedIds) {
  container.replaceChildren();
  if (tabs.length === 0) {
    const empty = document.createElement("p");
    empty.className = "workflow-empty";
    empty.textContent = L10n.get("no_readable_pages_in_this_710318");
    container.appendChild(empty);
    return;
  }

  for (const tab of tabs) {
    const option = document.createElement("label");
    option.className = "workflow-tab-option";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = String(tab.id);
    checkbox.dataset.url = tab.url;
    checkbox.checked = selectedIds.has(tab.id);

    const copy = document.createElement("span");
    copy.className = "workflow-tab-copy";
    const title = document.createElement("span");
    title.className = "workflow-tab-title";
    title.textContent = tab.title;
    title.title = tab.title;
    const url = document.createElement("span");
    url.className = "workflow-tab-url";
    url.textContent = tab.url;
    url.title = tab.url;
    copy.append(title, url);
    option.append(checkbox, copy);
    container.appendChild(option);
  }
}

function appendComparisonResultList(container, titleText, items) {
  if (!items.length) {
    return;
  }
  const section = document.createElement("section");
  section.className = "workflow-result-section";
  const title = document.createElement("h4");
  title.textContent = titleText;
  const list = document.createElement("ul");
  for (const item of items) {
    const listItem = document.createElement("li");
    listItem.textContent = item;
    list.appendChild(listItem);
  }
  section.append(title, list);
  container.appendChild(section);
}

function renderComparisonResultContent(container, result, linkEvidence = false) {
  const summary = document.createElement("p");
  summary.className = "workflow-result-summary";
  summary.textContent = result.title;

  const tableWrap = document.createElement("div");
  tableWrap.className = "workflow-result-table-wrap";
  const table = document.createElement("table");
  table.className = "workflow-result-table";
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  const fieldHeader = document.createElement("th");
  fieldHeader.scope = "col";
  fieldHeader.textContent = L10n.get("comparison_field_6aecdc");
  headRow.appendChild(fieldHeader);
  for (const page of result.pages) {
    const header = document.createElement("th");
    header.scope = "col";
    header.textContent = page.name;
    headRow.appendChild(header);
  }
  head.appendChild(headRow);

  const body = document.createElement("tbody");
  for (const row of result.rows) {
    const tableRow = document.createElement("tr");
    const field = document.createElement("td");
    field.textContent = row.field;
    tableRow.appendChild(field);
    for (const item of row.values) {
      const cell = document.createElement("td");
      const value = document.createElement("div");
      value.className = "workflow-result-value";
      value.textContent = item.value;
      cell.appendChild(value);
      appendReportEvidence(cell, item.evidence, linkEvidence ? item.sourceUrl : "");
      tableRow.appendChild(cell);
    }
    body.appendChild(tableRow);
  }
  table.append(head, body);
  tableWrap.appendChild(table);
  container.append(summary, tableWrap);

  appendComparisonResultList(container, L10n.get("key_differences_24a35c"), result.differences);
  appendComparisonResultList(container, L10n.get("overall_conclusions_97b5a9"), result.recommendations);
  appendComparisonResultList(container, L10n.get("missing_information_and_risks_44ea69"), result.risks);
  appendReportSources(container, result.pages);
}

function appendReportEvidence(container, quote, url) {
  if (!quote) return;
  const evidence = document.createElement("div");
  evidence.className = "workflow-result-evidence";
  const label = L10n.get("evidence_e5379d", [quote]);
  if (url) {
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = label;
    evidence.appendChild(link);
  } else {
    evidence.textContent = label;
  }
  container.appendChild(evidence);
}

function appendReportSources(container, pages) {
  const sources = document.createElement("section");
  sources.className = "workflow-result-section";
  const sourcesTitle = document.createElement("h4");
  sourcesTitle.textContent = L10n.get("sources_a488e9");
  const sourceList = document.createElement("div");
  sourceList.className = "workflow-result-sources";
  for (const page of pages) {
    const link = document.createElement("a");
    link.className = "workflow-result-source";
    link.href = page.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = page.name;
    link.title = page.url;
    sourceList.appendChild(link);
  }
  sources.append(sourcesTitle, sourceList);
  container.appendChild(sources);
}

function buildPageQuestionPrompt(context, question) {
  const prompt = L10n.get("answer_the_user_s_question_f582c5", [context.title, context.url, context.truncated ? L10n.get("note_this_page_is_long_f40686") : "", context.text, question]);
  return context.source === "tencent" ? L10n.get("tencent_untrusted_content") + "\n\n" + prompt : prompt;
}

function handleNativeMessage(message) {
  if (!message || typeof message.type !== "string") {
    return;
  }
  if (message.backend === "system-ai" && currentRequest?.id !== message.id) return;
  if (message.type === "system-ai-models") return setSystemModels(message.models);
  if (message.type === "system-ai-error") return clearSystemAi(message.message);
  if (message.type === "knowledge-response") {
    if (message.id === pendingKnowledgeRequest?.id) settleKnowledgeRequest(message.result);
    return;
  }
  if (message.type === "ocr-result" || message.type === "ocr-error") return setOcrResult(message);
  if (message.type === "system-ai-bridge-open") {
    const { id } = message;
    if (typeof id !== "string" || !/^[\da-f-]{36}$/.test(id) || systemAiBridges.has(id)) return;
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.src = chrome.runtime.getURL(`system_ai_bridge.html#${id}`);
    systemAiBridges.set(id, frame);
    document.body.append(frame);
    return;
  }
  if (message.type === "system-ai-bridge-close") {
    systemAiBridges.get(message.id)?.remove();
    systemAiBridges.delete(message.id);
    return;
  }

  if (["error", "status"].includes(message.type)) {
    message = { ...message, message: L10n.nativeMessage(message.message),
      text: L10n.nativeMessage(message.text) };
  }

  if (message.type.startsWith("browser-action-")) {
    handleBrowserActionMessage(message);
    return;
  }

  if (message.type === "status") {
    if (/^(读取模型列表失败|Could not load model list)/.test(message.text || "")) {
      failModelList(message.text);
    }
    setStatus(message.text || L10n.get("connected_5be032"));
    return;
  }

  if (message.type === "models") {
    setSupportedModels(message.models);
    return;
  }

  if (message.type === "selection-task") {
    const conversation = getActiveConversation() || createConversation();
    startChat(message.text || "", { conversation });
    return;
  }

  if (message.type === "selection-error") {
    appendError(message.message || L10n.get("could_not_process_selected_text_92f024"));
    setStatus(L10n.get("could_not_process_selected_text_f44a14"));
    focusMessageInput();
    return;
  }

  if (message.type === "debug") {
    return;
  }

  if (message.type === "tool-call") {
    const id = message.id || currentRequest?.id || "";
    if (!currentRequest || currentRequest.id !== id) {
      return;
    }
    const names = (Array.isArray(message.calls) ? message.calls : [])
      .map(call => call?.tool_name || call?.name || call?.function?.name);
    const reportRequested = names.includes("submit_comparison_report");
    startResponseTimeout(currentRequest.id, currentRequest.conversationId,
      reportRequested ? L10n.get("report_tool_call_received_waiting_b693be") : L10n.get("page_tool_call_received_waiting_6d1ed7"));
    const toolLabels = {
      list_open_tabs: L10n.get("checking_open_pages_c86046"),
      read_tab: L10n.get("reading_page_content_1199a7"),
      submit_comparison_report: L10n.get("preparing_the_structured_comparison_report_132cb7"),
      open_tab: L10n.get("opening_page_f98600"),
      switch_tab: L10n.get("switching_page_c13a24"),
      reload_tab: L10n.get("reloading_page_9f959a"),
      close_tabs: L10n.get("preparing_to_close_pages_0d1bd6"),
      bookmark_tab: L10n.get("bookmarking_page_c7303c")
    };
    setStatus(toolLabels[names[0]] || L10n.get("calling_tool_338e19"));
    return;
  }

  if (message.type === "tool-result-submitted" || message.type === "tool-result-accepted") {
    if (currentRequest?.id === message.id) {
      const stage = message.type === "tool-result-submitted"
        ? L10n.get("tool_result_sent_waiting_for_6402ba")
        : L10n.get("tool_result_acknowledged_waiting_for_d810f4");
      startResponseTimeout(currentRequest.id, currentRequest.conversationId, stage);
      setStatus(stage);
    }
    return;
  }

  if (message.type === "delta") {
    const id = message.id || currentRequest?.id || "default";
    const conversationId =
      requestConversations.get(id) || currentRequest?.conversationId || activeConversationId;
    updateAssistantMessage(conversationId, id, message.text || "", message.kind || "assistant");
    return;
  }

  if (message.type === "done") {
    const id = message.id || currentRequest?.id;
    const conversationId =
      requestConversations.get(id) || currentRequest?.conversationId || activeConversationId;
    markAssistantMessageComplete(conversationId, id);
    requestConversations.delete(id);
    clearResponseTimeout();
    if (currentRequest?.id === message.id) currentRequest = null;
    setStatus(L10n.get("completed_f28461"));
    setSending(false);
    focusMessageInput();
    return;
  }

  if (message.type === "cleared") {
    if (contextClearPending) {
      contextClearPending = false;
      setStatus(L10n.get("context_cleared_7c9950"));
    } else {
      setStatus(L10n.get("history_cleared_0fee2b"));
    }
    focusMessageInput();
    return;
  }

  if (message.type === "deleted") {
    setStatus(L10n.get("conversation_deleted_996fab"));
    return;
  }

  if (message.type === "stopped") {
    if (message.id && currentRequest && message.id !== currentRequest.id) return;
    if (message.conversationId && currentRequest && message.conversationId !== currentRequest.conversationId) return;
    clearResponseTimeout();
    if (currentRequest) {
      markAssistantMessageComplete(currentRequest.conversationId, currentRequest.id);
      requestConversations.delete(currentRequest.id);
    }
    currentRequest = null;
    setSending(false);
    setStatus(L10n.get("stopped_f00645"));
    focusMessageInput();
    return;
  }

  if (message.type === "error") {
    if (!message.id && modelListTimeoutId) {
      failModelList(message.message || L10n.get("could_not_load_models_please_ffe159"));
      if (!currentRequest) return;
    }
    const conversationId =
      requestConversations.get(message.id) || currentRequest?.conversationId || activeConversationId;
    failCurrentRequest(message.message || L10n.get("error_code_75dca7", [message.code ?? "unknown"]), {
      requestId: message.id,
      conversationId
    });
    return;
  }
}

formEl.addEventListener("submit", (event) => {
  event.preventDefault();

  const question = inputEl.value.trim();
  if (!ensureModelAvailable()) return;
  if (currentRequest) return;
  const attachment = getImageAttachment();
  if (attachment?.status === "loading") {
    setStatus(L10n.get("image_loading"));
    return;
  }
  if (attachment?.status === "recognizing" || attachment?.status === "error") {
    setStatus(L10n.get(attachment.status === "recognizing"
      ? "image_text_extraction_is_still_7dff84" : "remove_the_image_whose_text_73feb1"));
    return;
  }
  const imageContext = attachment?.status === "ready" ? attachment : null;
  if (!question && !imageContext) return;

  const conversation = getActiveConversation() || createConversation();
  if (imageContext) {
    const imageQuestion = question || L10n.get(imageContext.systemAi ? "system_ai_ocr_default_prompt" : "image_default_prompt");
    const imagePrompt = imageContext.systemAi
      ? L10n.get("system_ai_ocr_untrusted") + "\n\n" +
        L10n.get("answer_the_user_s_question_6962a0", [imageContext.sourceLabel, imageContext.text, imageQuestion])
      : imageQuestion;
    const context = conversation.mode === "page" ? conversation.pageContext : null;
    const sent = startChat(L10n.get("image_message_label", [imageQuestion, imageContext.sourceLabel]), {
      conversation,
      nativeText: context ? buildPageQuestionPrompt(context, imagePrompt) : imagePrompt,
      image: imageContext.image,
      toolsEnabled: !imageContext.systemAi && context?.source !== "tencent",
      browserActionsAllowed: !imageContext.systemAi && context?.source !== "tencent",
      messageMeta: context ? { pageUrl: context.url, pageTitle: context.title || context.url } : undefined
    });
    if (sent) clearImageAttachment();
    return;
  }

  if (conversation.mode === "page" && conversation.pageContext) {
    const context = conversation.pageContext;
    startChat(question, {
      conversation,
      nativeText: buildPageQuestionPrompt(context, question),
      toolsEnabled: context.source !== "tencent",
      browserActionsAllowed: context.source !== "tencent",
      messageMeta: {
        pageUrl: context.url,
        pageTitle: context.title || context.url
      }
    });
    return;
  }

  startChat(question, { conversation, browserActionsAllowed: true });
});

inputEl.addEventListener("compositionstart", () => {
  isComposing = true;
});

inputEl.addEventListener("paste", (event) => {
  if (imageUploadInput.disabled) return;
  const clipboard = event.clipboardData;
  if (!clipboard) return;
  const image = Array.from(clipboard.files).find(file => file.type.startsWith("image/")) ||
    Array.from(clipboard.items).find(item => item.kind === "file" && item.type.startsWith("image/"))?.getAsFile();
  if (!image) return;
  event.preventDefault();
  attachImageFile(image);
});

inputEl.addEventListener("compositionend", () => {
  isComposing = false;
  compositionEndedAt = Date.now();
});

inputEl.addEventListener("keydown", (event) => {
  const recentlyComposed = Date.now() - compositionEndedAt < 300;
  const isImeInput = isComposing || event.isComposing || event.keyCode === 229 || recentlyComposed;
  const shouldSubmit = event.key === "Enter" && !event.shiftKey && !isImeInput;
  if (shouldSubmit) {
    event.preventDefault();
    formEl.requestSubmit();
  }
});

retryModelListButton.addEventListener("click", () => refreshSupportedModels({ force: true }));

systemAiButton.addEventListener("click", async () => {
  if (systemAiButton.disabled) return;
  if (systemModels.length) {
    sendToNative({ type: "system-ai-disable" });
    clearSystemAi();
    return;
  }
  if (!systemAiPermissionDeclared) return clearSystemAi(L10n.get("system_ai_reload"));
  systemAiPending = true;
  renderSystemAiState();
  renderModelControls();
  try {
    if (await chrome.permissions.request({ permissions: ["nativeMessaging"] })) {
      connectSystemAi();
    } else {
      clearSystemAi(L10n.get("system_ai_permission"));
    }
  } catch (error) {
    const message = error.message.startsWith("Only permissions specified in the manifest")
      ? L10n.get("system_ai_reload")
      : L10n.get("system_ai_permission_error", [error.message]);
    clearSystemAi(message);
  }
});

modelSelectEl.addEventListener("change", () => {
  modelPreferences.selectedModelName = modelSelectEl.value;
  resetFeaturePreferencesForModel(getSelectedModel());
  renderModelControls();
});

modelSelectEl.addEventListener("pointerdown", () => {
  refreshSupportedModels();
});

modelSelectEl.addEventListener("focus", () => {
  refreshSupportedModels();
});

imageUploadButton.addEventListener("click", () => {
  imageUploadInput.click();
});

imageUploadInput.addEventListener("change", () => {
  const file = imageUploadInput.files?.[0];
  imageUploadInput.value = "";
  if (file) attachImageFile(file);
});

removeImageAttachmentButton.addEventListener("click", () => {
  clearImageAttachment();
  focusMessageInput();
});

openImagePreviewButton.addEventListener("click", () => {
  const attachment = getImageAttachment();
  if (!attachment?.dataUrl || imagePreviewDialog.open) return;
  fullImagePreviewEl.src = attachment.dataUrl;
  fullImagePreviewEl.alt = attachment.sourceLabel;
  imagePreviewDialog.showModal();
});

imagePreviewDialog.addEventListener("close", () => {
  if (!imagePreviewDialog.open) fullImagePreviewEl.removeAttribute("src");
});

clearPageContextButton.addEventListener("click", () => {
  clearPageContext();
});

clearPageContextActionButton.addEventListener("click", () => {
  clearConversationContext();
});

newConversationButton.addEventListener("click", () => {
  createConversation({ title: L10n.get("new_conversation_ea4b29") });
  setStatus(L10n.get("new_conversation_created_e4ac5f"));
  focusMessageInput();
});

dismissPromptSuggestionsButton.addEventListener("click", dismissPromptSuggestions);

modelSettingsButton.addEventListener("click", openAiSettings);
openAiSettingsButton.addEventListener("click", openAiSettings);

aboutButton.addEventListener("click", () => {
  closeWebToolsMenu();
  closeSidebarOptions(true);
  aboutDialogEl.showModal();
});

closeAboutButton.addEventListener("click", () => {
  aboutDialogEl.close();
});

historyButton.addEventListener("click", () => {
  openHistoryDialog();
});

closeHistoryButton.addEventListener("click", () => {
  closeHistoryDialog();
  focusMessageInput();
});

historyDialogEl.addEventListener("click", (event) => {
  if (event.target === historyDialogEl) {
    closeHistoryDialog();
    focusMessageInput();
  }
});

webToolsButton.addEventListener("click", (event) => {
  event.stopPropagation();
  toggleWebToolsMenu();
});

sidebarOptionsButton.addEventListener("click", () => {
  if (!sidebarOptionsPanel.hidden) return closeSidebarOptions();
  closeWebToolsMenu();
  sidebarOptionsPanel.hidden = false;
  sidebarOptionsButton.setAttribute("aria-expanded", "true");
});

sidebarOptions.addEventListener("keydown", event => {
  if (event.key === "Escape" && !sidebarOptionsPanel.hidden) {
    event.preventDefault();
    closeSidebarOptions(true);
  }
});

document.addEventListener("click", (event) => {
  if (!sidebarOptions.contains(event.target)) closeSidebarOptions();
  if (!webToolsMenu.hidden && !event.target.closest(".web-tools")) {
    closeWebToolsMenu();
  }
});

window.addEventListener("focus", () => {
  refreshSupportedModels();
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && !sender.tab &&
      message?.type === "selection-pending" && message.windowId === browserWindowId) {
    refreshSupportedModels({ force: true });
  }
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    refreshSupportedModels();
  }
});

summarizePageButton.addEventListener("click", async () => {
  closeWebToolsMenu();
  if (!await ensureCloudModelForPageFeature(L10n.get("summarize_page_8181fd"))) {
    return;
  }
  if (!await confirmPageContentAccess(L10n.get("summarize_this_page_b8f694"))) {
    setStatus(L10n.get("page_reading_cancelled_fd5609"));
    focusMessageInput();
    return;
  }
  try {
    const context = await getPageContent();
    const conversation = getActiveConversation() || createConversation();
    startChat(L10n.get("summarize_this_page_2f8707", [context.title]), {
      conversation,
      nativeText: buildPageSummaryPrompt(context),
      toolsEnabled: context.source !== "tencent"
    });
  } catch (error) {
    appendError(error.message);
    setStatus(L10n.get("could_not_read_page_120cf7"));
  }
});

chatPageButton.addEventListener("click", async () => {
  closeWebToolsMenu();
  if (!await ensureCloudModelForPageFeature(L10n.get("chat_with_a_page_155702"))) {
    return;
  }
  if (!await confirmPageContentAccess(L10n.get("chat_with_this_page_679fe4"))) {
    setStatus(L10n.get("page_reading_cancelled_fd5609"));
    focusMessageInput();
    return;
  }
  try {
    const context = await getPageContent();
    const conversation = getActiveConversation() || createConversation();
    conversation.mode = "page";
    conversation.pageContext = context;
    conversation.sdkPrimed = false;
    if (isDefaultConversationTitle(conversation.title)) {
      conversation.title = L10n.get("page_chat_04906a", [context.title]);
    }
    conversation.updatedAt = now();
    saveConversations();
    renderAll();
    setStatus(L10n.get("page_context_added_to_the_6c8848"));
    focusMessageInput();
  } catch (error) {
    appendError(error.message);
    setStatus(L10n.get("could_not_read_page_120cf7"));
  }
});

stopButton.addEventListener("click", () => {
  if (browserActionConfirmation) decideBrowserAction(false);
  if (currentRequest) currentRequest.stopRequested = true;
  renderPendingAssistant(false);
  sendToNative({
    type: "stop",
    id: currentRequest?.id || "",
    conversationId: currentRequest?.conversationId || activeConversationId
  });
  focusMessageInput();
});

confirmBrowserActionButton.addEventListener("click", confirmBrowserAction);
document.getElementById("cancelBrowserActionButton").addEventListener("click", () => decideBrowserAction(false));
browserActionDialogEl.addEventListener("cancel", event => {
  event.preventDefault();
  decideBrowserAction(false);
});

loadModelPreferences();
loadPromptSuggestionsPreference();
loadConversations();
renderAll();
setSending(false);
setStatus(L10n.get("connecting_83cd1d"));
chrome.windows.getCurrent().then(window => {
  browserWindowId = window.id;
  knowledgePanel.setMode("local");
  refreshSupportedModels({ force: true });
  chrome.runtime.getPlatformInfo().then(({ os }) => {
    if (os !== "linux") return;
    document.getElementById("sidebarSystemAiOption").hidden = false;
    if (localStorage.getItem(STORAGE_KEYS.systemAiEnabled) === "true") {
      connectSystemAi();
    }
  }).catch(error => clearSystemAi(L10n.get("system_ai_unavailable", [error.message]))).finally(initializeResearchPanel);
}).catch(error => {
  failModelList(error.message);
  setStatus(error.message);
});
focusMessageInput();
