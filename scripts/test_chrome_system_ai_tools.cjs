const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

function startBackend(executeTool, browserActionsAllowed = true, supportsToolChoice = true) {
  const sent = [];
  const panel = [];
  const nativePort = {
    onMessage: { addListener(listener) { nativePort.emit = listener; } },
    onDisconnect: { addListener() {} },
    postMessage(message) { sent.push(message); },
    disconnect() {}
  };
  const Backend = runInNewContext(
    readFileSync(join(__dirname, "../chrome/system_ai_backend.js"), "utf8") + "\nSystemAiBackend",
    {
      chrome: { runtime: { connectNative: () => nativePort } },
      L10n: { get: key => key },
      setTimeout,
      clearTimeout
    }
  );
  const tabs = { handles: name => ["open_tab", "bookmark_tab"].includes(name), begin() {}, finish() {} };
  const backend = new Backend({ postMessage: message => panel.push(message) }, tabs, executeTool, () => nativePort);
  backend.enable();
  nativePort.emit({ type: "models", models: [{ name: "fixture", deployType: "PublicCloud", supportsToolChoice }] });
  const request = { id: "request", conversationId: "chat", browserWindowId: 42 };
  backend.chat({
    ...request, modelName: panel[0].models[0].name, text: "Open a page", toolsEnabled: true, browserActionsAllowed
  });
  function call(name = "open_tab", args = { url: "https://example.com/" }) {
    nativePort.emit({
      type: "tool-call", ...request,
      calls: [{ call_id: "call-1", tool_name: name, arguments_json: JSON.stringify(args) }]
    });
  }
  return { backend, nativePort, request, call, sent, panel };
}

test("system AI isolates OCR and ignores replies after the image is removed", async () => {
  const state = startBackend(() => assert.fail("OCR must not call browser tools"));
  const sent = [];
  let disconnected = 0;
  const host = {
    onMessage: { addListener(listener) { host.emit = listener; } },
    onDisconnect: { addListener() {} },
    postMessage(message) { sent.push(message); },
    disconnect() { disconnected++; }
  };
  state.backend.openHost = () => host;
  const image = { mimeType: "image/png", base64: "aGVsbG8=" };
  try {
    const removed = state.backend.ocr({ id: "removed", image });
    state.backend.cancelOcr("removed");
    await removed;
    host.emit({ type: "ocr-result", id: "removed", text: "Ignored" });
    assert.equal(state.panel.at(-1).type, "system-ai-models");

    const current = state.backend.ocr({ id: "current", image });
    assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))), {
      type: "ocr", id: "current", imageMimeType: "image/png", imageBase64: "aGVsbG8="
    });
    const result = { type: "ocr-result", id: "current", text: "Recognized text" };
    host.emit(result);
    await current;
    assert.equal(state.panel.at(-1), result);
    assert.equal(disconnected, 2);
    assert.equal(state.backend.request.id, state.request.id);
  } finally {
    state.backend.disconnect();
  }
});

test("system AI returns browser tool results using the Native Host protocol", async () => {
  const state = startBackend(async (tool, requestId) => {
    assert.equal(requestId, "request");
    assert.equal(tool.name, "open_tab");
    assert.equal(tool.args.url, "https://example.com/");
    return { action: "opened" };
  });
  try {
    assert.equal(state.sent.at(-1).toolsEnabled, true);
    state.call();
    await new Promise(setImmediate);
    const result = state.sent.at(-1);
    assert.equal(result.type, "tool-result");
    assert.deepEqual(JSON.parse(result.resultJson), [{ id: "call-1", content: '{"action":"opened"}' }]);
    assert.equal(JSON.parse(result.toolCallsJson)[0].function.name, "open_tab");
    state.call();
    assert.equal(state.sent.at(-1).type, "tool-failure");
  } finally {
    state.backend.disconnect();
  }
});

test("system AI forwards the user's message and bookmark result without adding browser narration", async () => {
  const bookmark = { action: "bookmarked", folder: { title: "openKylin", created: false } };
  const state = startBackend(async tool => {
    assert.equal(tool.name, "bookmark_tab");
    return bookmark;
  });
  try {
    assert.equal(state.sent.at(-1).text, "Open a page");
    state.call("bookmark_tab", { tab_id: 1, folder_name: "openKylin" });
    await new Promise(setImmediate);
    const [result] = JSON.parse(state.sent.at(-1).resultJson);
    assert.deepEqual(JSON.parse(result.content), bookmark);
  } finally {
    state.backend.disconnect();
  }
});

test("system AI rejects mutations on read-only requests and drops results after stop", async () => {
  const readOnly = startBackend(() => assert.fail("A read-only request must not open a tab"), false);
  try {
    readOnly.call();
    assert.equal(readOnly.sent.at(-1).type, "tool-failure");
  } finally {
    readOnly.backend.disconnect();
  }

  const unsupported = startBackend(() => assert.fail("An unsupported model must not invoke tools"), true, false);
  try {
    assert.equal(unsupported.sent.at(-1).toolsEnabled, false);
    unsupported.call();
    assert.equal(unsupported.sent.at(-1).type, "tool-failure");
  } finally {
    unsupported.backend.disconnect();
  }

  let finish;
  const pending = startBackend(() => new Promise(resolve => { finish = resolve; }));
  try {
    pending.call();
    pending.backend.stop(pending.request);
    finish({ action: "opened" });
    await new Promise(setImmediate);
    assert.equal(pending.sent.at(-1).type, "stop");
    assert.equal(pending.sent.some(message => message.type === "tool-result"), false);
  } finally {
    pending.backend.disconnect();
  }
});
