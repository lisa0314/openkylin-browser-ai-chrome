function createKnowledgePanel({ sendRequest, getModelId, closeWebToolsMenu }) {
  const element = id => document.getElementById(id);
  const dialog = element("knowledgeDialog");
  const library = element("knowledgeLibrary");
  const preview = element("knowledgePreview");
  const list = element("knowledgeEntries");
  const form = element("knowledgeSearch");
  const queryInput = element("knowledgeQuery");
  const askButton = element("knowledgeAsk");
  const searchNotice = element("knowledgeSearchNotice");
  const sheetForm = element("knowledgeTencentSheet");
  const sheetSelect = element("knowledgeTencentSelect");
  const status = element("knowledgeStatus");
  const openButton = element("openKnowledgeButton");
  const answerSection = element("knowledgeAnswer");
  let mode;
  let composingQuery = false;
  let snapshot = null;
  let sheetTarget = null;
  let busy = false;
  let poll = 0;
  // null: only the latest saved page, if any; empty string: all pages; otherwise: search results.
  let listingQuery = null;
  let savedEntryId = "";

  function setAskMode(selected) {
    askButton.setAttribute("aria-pressed", String(selected));
    const queryLabel = L10n.get(selected ? "kb_question_input" : "kb_query");
    queryInput.placeholder = queryLabel;
    queryInput.setAttribute("aria-label", queryLabel);
    const notice = selected
      ? (mode === "local" ? "kb_local_question_notice" : "kb_system_question_notice")
      : (mode === "local" ? "kb_local_notice" : "kb_search_notice");
    searchNotice.textContent = L10n.get(notice);
  }

  function showLibrary() {
    snapshot = null;
    sheetTarget = null;
    element("knowledgePageText").textContent = "";
    preview.hidden = true;
    sheetForm.hidden = true;
    sheetSelect.replaceChildren();
    library.hidden = false;
    answerSection.hidden = true;
    element("knowledgeAnswerText").replaceChildren();
    element("knowledgeAnswerSources").replaceChildren();
  }

  function showPreview(page, pendingSave) {
    snapshot = pendingSave ? page : null;
    library.hidden = true;
    sheetForm.hidden = true;
    preview.hidden = false;
    element("knowledgePageTitle").textContent = page.title;
    element("knowledgePageUrl").textContent = page.url;
    element("knowledgePageText").textContent = page.text;
    const rows = element("knowledgePageRows");
    rows.hidden = !Number.isInteger(page.rowCount);
    rows.textContent = rows.hidden ? "" : Number.isInteger(page.totalRows)
      ? L10n.get("tencent_preview_rows_total", [page.rowCount, page.totalRows])
      : L10n.get("tencent_preview_rows", [page.rowCount]);
    element("knowledgePreviewNotice").hidden = !pendingSave;
    element("knowledgeTruncated").hidden = !pendingSave || !page.truncated;
    element("knowledgeSave").hidden = !pendingSave;
    element(pendingSave ? "knowledgeSave" : "knowledgeBack").focus();
  }

  function button(label, iconPaths, action) {
    const control = document.createElement("button");
    control.type = "button";
    control.className = "secondary knowledge-entry-button";
    control.title = L10n.get(label);
    control.setAttribute("aria-label", control.title);
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    for (const data of iconPaths) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", data);
      icon.append(path);
    }
    control.append(icon);
    control.addEventListener("click", action);
    return control;
  }

  function groupSearchEntries(entries) {
    const documents = new Map();
    for (const entry of entries) {
      if (!documents.has(entry.id)) documents.set(entry.id, { ...entry, snippets: [] });
      const page = documents.get(entry.id);
      const text = typeof entry.text === "string" ? entry.text.trim() : "";
      if (text && !page.snippets.includes(text)) page.snippets.push(text);
    }
    return [...documents.values()];
  }

  function render(entries, search = false) {
    list.replaceChildren();
    if (!entries.length) status.textContent = L10n.get(search ? "kb_no_results" : "kb_empty");
    for (const page of search ? groupSearchEntries(entries) : entries) {
      const item = document.createElement("li");
      const title = document.createElement("strong");
      const source = document.createElement("p");
      const controls = document.createElement("div");
      controls.className = "knowledge-entry-actions";
      title.textContent = page.title;
      if (/^https?:\/\//i.test(page.url)) {
        const link = document.createElement("a");
        link.href = page.url;
        link.textContent = page.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        source.append(link);
      } else {
        source.textContent = page.url;
      }
      item.append(title, source);
      if (search && page.snippets.length) {
        const snippets = document.createElement("ol");
        snippets.className = "knowledge-matches";
        for (const text of page.snippets) {
          const snippet = document.createElement("li");
          snippet.textContent = text;
          snippets.append(snippet);
        }
        item.append(snippets);
      } else if (!search && page.status !== "ready") {
        const detail = document.createElement("p");
        detail.textContent = L10n.get(page.status === "failed"
          ? errorKeys[page.error] || "kb_index_failed" : "kb_indexing");
        item.append(detail);
      }
      controls.append(button("kb_view", [
        "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z",
        "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0"
      ], () => { void view(page.id); }));
      if (page.status !== "indexing") {
        controls.append(button("kb_delete", [
          "M5 7h14", "M10 11v6", "M14 11v6", "M7 7l1 13h8l1-13", "M9 7V4h6v3"
        ], () => { void remove(page); }));
      }
      item.append(controls);
      list.append(item);
    }
  }

  const errorKeys = {
    private: "kb_private", page_changed: "kb_page_changed", page_unreadable: "kb_page_unreadable",
    unsupported: "kb_unsupported", service: "kb_service", busy: "kb_busy",
    storage: "kb_storage", full: "kb_full", indexing: "kb_indexing", index_failed: "kb_index_failed",
    document_format: "kb_document_format", document_too_large: "kb_document_too_large",
    document_access_denied: "kb_document_access_denied", document_corrupted: "kb_document_corrupted",
    document_empty: "kb_document_empty", document_missing: "kb_document_missing",
    document_parse_failed: "kb_document_parse_failed",
    missing: "kb_missing", invalid: "kb_invalid", search_failed: "kb_search_failed", delete_failed: "kb_delete_failed",
    timeout: "kb_timeout", disconnected: "system_ai_disconnected", host_disconnected: "kb_host_disconnected",
    no_results: "kb_no_results", answer_failed: "kb_answer_failed", answer_timeout: "cloud_timeout"
  };

  async function request(type, fields = {}) {
    const result = await sendRequest({ type, ...fields }, mode);
    if (!result?.ok) {
      throw new Error(result?.errorCode ? result.error : L10n.get(errorKeys[result?.error] || "kb_service"));
    }
    return result;
  }

  async function perform(action) {
    if (busy || !dialog.open) return;
    clearTimeout(poll);
    busy = true;
    openButton.disabled = true;
    status.textContent = L10n.get("kb_working");
    dialog.setAttribute("aria-busy", "true");
    for (const control of dialog.querySelectorAll("button:not(#knowledgeClose)")) control.disabled = true;
    try {
      await action();
      if (status.textContent === L10n.get("kb_working")) status.textContent = "";
    } catch (error) {
      if (dialog.open) status.textContent = error.message;
    } finally {
      busy = false;
      openButton.disabled = false;
      dialog.removeAttribute("aria-busy");
      for (const control of dialog.querySelectorAll("button")) control.disabled = false;
    }
  }

  function showEntries(entries) {
    showLibrary();
    if (listingQuery === null && !entries.length) list.replaceChildren();
    else render(entries, Boolean(listingQuery));
    if (!listingQuery && entries.some(page => page.status === "indexing")) {
      poll = setTimeout(() => { if (dialog.open && !library.hidden) void perform(browse); }, 1800);
    }
  }

  async function browse(query = listingQuery) {
    if (!dialog.open) return;
    if (query === null && !savedEntryId) {
      showEntries([]);
      return;
    }
    const { entries } = await request(query ? "kb-search" : "kb-list", query ? { text: query } : {});
    if (!dialog.open) return;
    listingQuery = query;
    showEntries(query === null ? entries.filter(page => page.id === savedEntryId) : entries);
  }

  function showAnswer({ answer, sources }) {
    showLibrary();
    listingQuery = null;
    list.replaceChildren();
    const answerText = element("knowledgeAnswerText");
    const sourcesList = element("knowledgeAnswerSources");
    const sourceLinks = new Map();
    for (const source of sources) {
      if (!/^https?:\/\//i.test(source.url)) continue;
      const link = document.createElement("a");
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = source.title;
      const item = document.createElement("li");
      item.value = source.number;
      item.append(link);
      sourcesList.append(item);
      sourceLinks.set(String(source.number), link);
    }
    for (const part of answer.split(/(\[\d+\])/)) {
      const sourceLink = /^\[(\d+)\]$/.test(part) && sourceLinks.get(part.slice(1, -1));
      if (sourceLink) {
        const link = sourceLink.cloneNode();
        link.textContent = part;
        link.title = sourceLink.textContent;
        answerText.append(link);
      } else {
        answerText.append(part);
      }
    }
    answerSection.hidden = false;
  }

  async function view(documentId) {
    await perform(async () => {
      const { entries } = await request("kb-view", { documentId });
      if (!entries[0]) throw new Error(L10n.get("kb_missing"));
      if (dialog.open) showPreview(entries[0], false);
    });
  }

  async function remove(page) {
    await perform(async () => {
      if (!await SidebarDialogs.confirm(L10n.get("kb_delete_confirm", [page.title]))) {
        await browse();
        return;
      }
      if (!dialog.open) return;
      await request("kb-delete", { documentId: page.id });
      if (page.id === savedEntryId) savedEntryId = "";
      await browse();
    });
  }

  function resetLibrary() {
    clearTimeout(poll);
    showLibrary();
    list.replaceChildren();
    listingQuery = null;
    savedEntryId = "";
    status.textContent = "";
    queryInput.value = "";
    composingQuery = false;
    setAskMode(false);
  }

  openButton.addEventListener("click", () => {
    if (openButton.hidden || dialog.open) return;
    closeWebToolsMenu();
    resetLibrary();
    dialog.showModal();
  });
  element("knowledgeClose").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    if (!dialog.open) resetLibrary();
  });
  element("knowledgeCapture").addEventListener("click", () => {
    void perform(async () => {
      const result = await request("kb-capture");
      if (!dialog.open) return;
      if (result.snapshot) {
        showPreview(result.snapshot, true);
        return;
      }
      sheetTarget = result.target;
      sheetSelect.replaceChildren();
      for (const table of result.tables) {
        const option = document.createElement("option");
        option.value = table.id;
        option.textContent = table.title;
        sheetSelect.add(option);
      }
      if (result.tables.some(table => table.id === result.currentSheetId)) {
        sheetSelect.value = result.currentSheetId;
      }
      library.hidden = true;
      sheetForm.hidden = false;
      sheetSelect.focus();
    });
  });
  element("knowledgeTencentBack").addEventListener("click", () => { void perform(browse); });
  sheetForm.addEventListener("submit", event => {
    event.preventDefault();
    if (!sheetTarget || !sheetSelect.value) return;
    void perform(async () => {
      const result = await request("kb-tencent-capture", { tencentTarget: sheetTarget, sheetId: sheetSelect.value });
      if (dialog.open) showPreview(result.snapshot, true);
    });
  });
  element("knowledgeBack").addEventListener("click", () => { void perform(browse); });
  element("knowledgeBrowse").addEventListener("click", () => {
    queryInput.value = "";
    void perform(() => browse(""));
  });
  element("knowledgeSave").addEventListener("click", () => {
    if (!snapshot) return;
    void perform(async () => {
      const { entries } = await request("kb-add", { snapshot });
      if (!dialog.open) return;
      savedEntryId = entries[0]?.id || "";
      listingQuery = null;
      queryInput.value = "";
      showEntries(entries);
    });
  });
  askButton.addEventListener("click", () => {
    setAskMode(askButton.getAttribute("aria-pressed") !== "true");
  });
  queryInput.addEventListener("compositionstart", () => { composingQuery = true; });
  queryInput.addEventListener("compositionend", () => { composingQuery = false; });
  form.addEventListener("submit", event => {
    event.preventDefault();
    const text = queryInput.value.trim();
    if (!text || composingQuery) return;
    if (askButton.getAttribute("aria-pressed") !== "true") {
      void perform(() => browse(text));
      return;
    }
    void perform(async () => {
      answerSection.hidden = true;
      const result = await request("kb-ask", { text, modelId: getModelId() });
      if (dialog.open) showAnswer(result);
    });
  });
  return {
    setMode(nextMode) {
      if (mode === nextMode) return;
      if (dialog.open) dialog.close();
      mode = nextMode;
      const local = mode === "local";
      openButton.hidden = false;
      element("knowledgeTitle").textContent = L10n.get(local ? "kb_local_title" : "kb_title");
      setAskMode(false);
      element("knowledgePreviewNotice").textContent = L10n.get(local ? "kb_local_preview" : "kb_preview_notice");
    }
  };
}
