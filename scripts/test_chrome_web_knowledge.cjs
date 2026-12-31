const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

function fixture() {
  const opened = [];
  const panel = { windowId: 7, systemAi: { models: new Map([["system-model", {}]]) } };
  const page = { id: 13, windowId: 7, url: "https://example.test/article?key=private#section" };
  let current = page;
  let privateWindow = false;
  let extraction;
  const context = {
    URL, AbortController, setTimeout, clearTimeout,
    browserTabTools: {},
    keepWorkerAlive: task => task(),
    L10n: { get: key => key },
    chrome: {
      runtime: {},
      windows: { get: async id => ({ id, incognito: privateWindow }) },
      tabs: { sendMessage: async (id, { type }, { frameId }) => {
        assert.equal(id, page.id);
        assert.equal(type, "extract-knowledge-page");
        assert.equal(frameId, 0);
        return extraction ? extraction() : { ok: true, title: "Article", url: page.url, text: "Article body" };
      } }
    },
    queryActiveTab: async id => {
      assert.equal(id, panel.windowId);
      return current;
    },
    TencentDocs: { parsePage: () => null },
    openSystemAiHost: () => {
      const connection = {
        onMessage: { addListener(listener) { connection.receive = listener; } },
        onDisconnect: { addListener(listener) { connection.interrupt = listener; } },
        postMessage(message) { connection.command = message; },
        disconnect() { connection.closed = true; }
      };
      opened.push(connection);
      return connection;
    }
  };
  const background = readFileSync(join(__dirname, "../chrome/background.js"), "utf8");
  const targetHelpers = background.slice(background.indexOf("function pageTarget("), background.indexOf("function pageReadFailure("));
  const { handleWebKnowledge, dispatchKnowledgeRequest } = runInNewContext(targetHelpers +
    readFileSync(join(__dirname, "../chrome/web_knowledge.js"), "utf8") +
    "\n({ handleWebKnowledge, dispatchKnowledgeRequest })", context);
  return {
    panel, opened, page, context,
    request: (type, fields) => handleWebKnowledge({ type, ...fields },
      { onDisconnect: { addListener() {}, removeListener() {} } }, panel),
    dispatch: (message, port) => dispatchKnowledgeRequest(message, port, panel),
    setActive(tab) { current = tab; },
    setPrivate() { privateWindow = true; },
    readPage(read) { extraction = read; }
  };
}

test("a real sidebar port can receive a knowledge reply without document metadata", async () => {
  const state = fixture();
  const messages = [];
  const sidebar = { sender: { documentId: null }, postMessage: message => messages.push(message) };
  await state.dispatch({ id: "preview", request: { type: "kb-capture" } }, sidebar);
  assert.equal(messages[0]?.type, "knowledge-response");
  assert.equal(messages[0]?.id, "preview");
  assert.equal(messages[0]?.result.snapshot.text, "Article body");
  await state.dispatch({ id: "unknown", request: { type: "chat" } }, sidebar);
  assert.equal(messages.length, 1);
  assert.equal(state.opened.length, 0);
});

test("system knowledge answers search first and cite the retrieved pages through the selected system model", async () => {
  const state = fixture();
  let calls = 0;
  state.context.SystemAiBackend = {
    async complete(modelId, prompt) {
      calls += 1;
      assert.equal(modelId, "system-model");
      const userMessage = JSON.parse(prompt.split("\n\n").at(-1));
      assert.equal(userMessage.question, "Where does the train leave from?");
      assert.equal(userMessage.sources.length, 5);
      assert.match(userMessage.sources[0].excerpt, /Platform four/);
      assert.equal(userMessage.sources[0].excerpt.length, 700);
      assert.equal(userMessage.sources[0].url, undefined);
      return { content: "Platform four. [1]" };
    }
  };
  const payload = { modelId: "system-model", text: "Where does the train leave from?" };
  const noMatch = state.request("kb-ask", payload);
  await new Promise(setImmediate);
  state.opened[0].receive({ type: "kb-result", ok: true, entries: [] });
  assert.equal((await noMatch).error, "no_results");
  assert.equal(calls, 0);

  const answered = state.request("kb-ask", payload);
  await new Promise(setImmediate);
  assert.deepEqual({ ...state.opened[1].command }, { type: "kb-search", text: payload.text });
  const entries = Array.from({ length: 6 }, (_, index) => ({
    title: `Schedule ${index}`, url: `https://example.test/schedule/${index}`, text: "Platform four. ".repeat(80)
  }));
  state.opened[1].receive({ type: "kb-result", ok: true, entries });
  const response = await answered;
  assert.equal(response.answer, "Platform four. [1]");
  assert.deepEqual({ ...response.sources[0] }, { number: 1, title: entries[0].title, url: entries[0].url });
  assert.equal(calls, 1);
});

test("knowledge requests require system AI and stay out of private windows", async () => {
  const disabled = fixture();
  disabled.panel.systemAi.models.clear();
  assert.equal((await disabled.request("kb-list")).error, "disconnected");
  assert.equal(disabled.opened.length, 0);
  const privateWindow = fixture();
  privateWindow.setPrivate();
  assert.equal((await privateWindow.request("kb-capture")).error, "private");
  assert.equal((await privateWindow.request("kb-list")).error, "private");
  assert.equal(privateWindow.opened.length, 0);
});

test("capturing previews a sanitized source and saving rechecks the page", async () => {
  const state = fixture();
  const { snapshot } = await state.request("kb-capture");
  assert.equal(snapshot.url, "https://example.test/article");
  assert.equal(snapshot.text, "Article body");
  assert.equal(state.opened.length, 0);

  state.setActive({ ...state.page, pendingUrl: "https://example.test/other" });
  assert.equal((await state.request("kb-add", { snapshot })).error, "page_changed");
  assert.equal(state.opened.length, 0);
  state.setActive(state.page);
  const save = state.request("kb-add", { snapshot });
  await new Promise(setImmediate);
  const [host] = state.opened;
  assert.deepEqual({ ...host.command }, {
    type: "kb-add", title: "Article", url: "https://example.test/article", text: "Article body"
  });
  const entries = [{ id: "saved", status: "indexing" }];
  host.receive({ type: "kb-result", ok: true, entries });
  assert.equal((await save).entries, entries);
  assert.equal(host.closed, true);
});

test("navigating during extraction invalidates the preview", async () => {
  const state = fixture();
  state.readPage(() => {
    state.setActive({ ...state.page, id: 22 });
    return { ok: true, title: "Article", url: state.page.url, text: "Stale article body" };
  });
  assert.equal((await state.request("kb-capture")).error, "page_changed");
  assert.equal(state.opened.length, 0);
});

test("smart sheet capture offers a table choice and previews only the selected sheet", async () => {
  const state = fixture();
  const url = "https://docs.qq.com/smartsheet/test?tab=summary";
  const tab = { ...state.page, url, title: "Timetable" };
  state.setActive(tab);
  state.context.TencentDocs = {
    parsePage: () => ({ kind: "smartsheet", url, sheetId: "summary" }),
    listTables: async () => [{ id: "summary", title: "Summary" }, { id: "weekday", title: "Weekdays" }],
    readPage: async (_, title, sheetId) => {
      assert.equal(title, "Timetable");
      assert.equal(sheetId, "weekday");
      return { title: "Weekdays", text: "First train: 08:20", rowCount: 1 };
    }
  };
  const selection = await state.request("kb-capture");
  assert.equal(selection.currentSheetId, "summary");
  assert.equal(selection.tables[1].title, "Weekdays");
  const preview = await state.request("kb-tencent-capture", { tencentTarget: selection.target, sheetId: "weekday" });
  assert.equal(preview.snapshot.title, "Timetable · Weekdays");
  assert.equal(preview.snapshot.text, "First train: 08:20");
  assert.equal(preview.snapshot.rowCount, 1);
  assert.equal(preview.snapshot.url, "https://docs.qq.com/smartsheet/test");
  assert.equal(state.opened.length, 0);
});

test("knowledge searches return Native Host excerpts and report unsupported hosts", async () => {
  const state = fixture();
  const search = state.request("kb-search", { text: "railway timetable" });
  await new Promise(setImmediate);
  const [host] = state.opened;
  assert.deepEqual({ ...host.command }, { type: "kb-search", text: "railway timetable" });
  const entries = [{ id: "saved", title: "Schedule", text: "The train leaves at 10:15." }];
  host.receive({ type: "kb-result", ok: true, entries });
  assert.equal((await search).entries, entries);
  const list = state.request("kb-list");
  await new Promise(setImmediate);
  state.opened[1].receive({ type: "error" });
  assert.equal((await list).error, "unsupported");
  const disconnected = state.request("kb-list");
  await new Promise(setImmediate);
  state.opened[2].interrupt(null, { interrupted: true });
  assert.equal((await disconnected).error, "host_disconnected");
  assert.equal(state.panel.systemAi.models.size, 1);
});
