const knowledgeSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });
const knowledgeQuestionWords = new Set([
  "what", "when", "where", "which", "who", "why", "how", "the", "a", "an", "is", "are", "do", "does",
  "can", "i", "you", "me", "of", "to", "in", "and", "about", "please",
  "请问", "请", "什么", "怎么", "如何", "哪些", "哪个", "多少", "为什么", "哪里", "什么时候",
  "的", "是", "有", "吗", "呢", "我", "能", "可以"
]);

async function localKnowledgeTransaction(mode, operation) {
  const db = await new Promise((resolve, reject) => {
    const opening = indexedDB.open("web-knowledge-local", 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("pages", { keyPath: "id" });
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("pages", mode);
      const request = operation(transaction.objectStore("pages"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

function localKnowledgeEntries(pages, query, limit, question = false) {
  const phrase = query.toLowerCase();
  const terms = new Set([...knowledgeSegmenter.segment(phrase)]
    .filter(item => item.isWordLike && (!question || !knowledgeQuestionWords.has(item.segment)))
    .map(item => item.segment));
  const score = text => {
    const lower = text.toLowerCase();
    return (lower.includes(phrase) ? 5 : 0) + [...terms].filter(term => lower.includes(term)).length;
  };

  return pages.map(page => {
    let bestScore = 0;
    let excerpt = page.text.slice(0, 700);
    // Overlap windows so a match across a boundary still has surrounding context.
    for (let offset = 0; offset < page.text.length; offset += 600) {
      const candidate = page.text.slice(offset, offset + 700);
      const value = score(candidate);
      if (value > bestScore) {
        bestScore = value;
        excerpt = candidate;
      }
    }
    const { id, url, title, savedAt } = page;
    return { id, url, title, savedAt, status: "ready", text: excerpt, score: 2 * score(title) + bestScore };
  }).filter(page => page.score > 0)
    .sort((a, b) => b.score - a.score || b.savedAt - a.savedAt)
    .slice(0, limit);
}

async function answerLocalKnowledge(modelId, question, entries) {
  const model = (await modelStore.list()).find(item => item.id === modelId);
  if (!model) return { ok: false, errorCode: "cloud_no_model", error: L10n.get("cloud_no_model") };
  const { messages, sources } = knowledgeAnswerRequest(question, entries);
  const { content } = await cloudClient.complete(model, { stream: false, messages });
  if (!content?.trim()) throw new CloudApiError(L10n.get("cloud_invalid_response"));
  return { ok: true, answer: content, sources };
}

async function handleLocalKnowledge(message, windowId) {
  try {
    const window = await chrome.windows.get(windowId).catch(() => null);
    if (!window || window.incognito) return knowledgeError(window ? "private" : "page_changed");
    if (message.type === "kb-capture" || message.type === "kb-tencent-capture") {
      return await captureKnowledgePage(message, await getKnowledgeTab(window.id));
    }
    if (message.type === "kb-add") {
      const tab = await getKnowledgeTab(window.id);
      const snapshot = message.snapshot;
      if (tab.id !== snapshot?.tabId || tab.url !== snapshot.sourceUrl) return knowledgeError("page_changed");
      assertPageTarget(tab, snapshot);
      if (typeof snapshot.text !== "string" || !snapshot.text.trim() || snapshot.text.length > 20000 ||
          typeof snapshot.title !== "string" || !snapshot.title.trim() || snapshot.title.length > 250) {
        return knowledgeError("invalid");
      }
      const page = { id: crypto.randomUUID(), title: snapshot.title, url: knowledgeSourceUrl(tab.url),
        text: snapshot.text, savedAt: Date.now(), status: "ready" };
      await localKnowledgeTransaction("readwrite", store => store.add(page));
      return { ok: true, entries: [{ id: page.id, title: page.title, url: page.url, status: page.status }] };
    }
    if (message.type === "kb-view" || message.type === "kb-delete") {
      if (typeof message.documentId !== "string" || !message.documentId) return knowledgeError("invalid");
      if (message.type === "kb-delete") {
        await localKnowledgeTransaction("readwrite", store => store.delete(message.documentId));
        return { ok: true };
      }
      const page = await localKnowledgeTransaction("readonly", store => store.get(message.documentId));
      return page ? { ok: true, entries: [page] } : knowledgeError("missing");
    }

    const query = typeof message.text === "string" ? message.text.trim() : "";
    if (message.type !== "kb-list" && (!query || query.length > 300)) return knowledgeError("invalid");
    const pages = await localKnowledgeTransaction("readonly", store => store.getAll());
    if (message.type === "kb-list") {
      return { ok: true, entries: pages.sort((a, b) => b.savedAt - a.savedAt)
        .map(({ id, title, url, status }) => ({ id, title, url, status })) };
    }
    const question = message.type === "kb-ask";
    const entries = localKnowledgeEntries(pages, query, question ? 5 : 20, question);
    if (!question) return { ok: true, entries };
    return entries.length ? await answerLocalKnowledge(message.modelId, query, entries) : knowledgeError("no_results");
  } catch (error) {
    if (error instanceof CloudApiError) return { ok: false, errorCode: "cloud", error: error.message };
    return knowledgeError(["private", "page_changed", "page_unreadable"].includes(error.message)
      ? error.message : "storage");
  }
}

async function dispatchLocalKnowledgeRequest({ id, request }, port, panel) {
  if (typeof id !== "string" || !id || !WEB_KNOWLEDGE_ACTIONS.has(request?.type)) return;
  const result = await keepWorkerAlive(() => handleLocalKnowledge(request, panel.windowId));
  try {
    port.postMessage({ type: "knowledge-response", id, result });
  } catch { /* The sidebar may have closed. */ }
}
