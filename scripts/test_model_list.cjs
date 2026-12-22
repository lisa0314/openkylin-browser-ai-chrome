const { createI18n } = require('./i18n_test_helpers.cjs');
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

function load(browser, runtime) {
  const source = readFileSync(join(__dirname, "..", browser, "popup.js"), "utf8");
  const names = ["normalizeDeployType", "normalizeModel", "normalizeModels", "getSelectedModel",
    "normalizeModelPreferencesForSelection", "canUseTools", "getModelRequestOptions",
    "setSupportedModels", "failModelList", "refreshSupportedModels", "ensureModelAvailable"];
  if (runtime) names.push("sendToNative", "connectBackground");
  const functions = names.map(name => source.match(new RegExp(`^function ${name}\\([^]*?^}`, "m"))[0]).join("\n");
  const timers = new Map();
  let timerId = 0;
  const ctx = vm.createContext({ L10n: createI18n(),
    supportedModels: [], modelListState: "loading", modelListError: "", modelListTimeoutId: 0,
    currentRequest: null, backgroundPort: null, lastNativeSendError: "", lastModelListRequestedAt: 0, MODEL_LIST_REFRESH_INTERVAL_MS: 5000,
    modelPreferences: { selectedModelName: "kimi", thinkingEnabled: false, webSearchEnabled: false },
    LOCAL_QWEN_MODEL: { name: "Qwen-2.5-3b_1.0" }, DEFAULT_MODEL: { name: "Qwen-2.5-3b_1.0" },
    renderModelControls() { ctx.normalizeModelPreferencesForSelection(); },
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    sendToNative(message) { ctx.sent.push(message); return ctx.connected; },
    focusMessageInput() {}, sent: [], connected: true
  });
  if (runtime) Object.assign(ctx, {
    chrome: { runtime }, setStatus() {},
    handleNativeMessage(message) { ctx.setSupportedModels(message.models); }
  });
  vm.runInContext(functions, ctx);
  return { ctx, timers };
}

test("a disconnected sidebar reconnects and reads models; failed startup waits for Retry", () => {
  const ports = [];
  const { ctx, timers } = load("firefox", {
    connect() {
      const port = {
        onMessage: { addListener(fn) { port.receive = fn; } },
        onDisconnect: { addListener(fn) { port.loseConnection = fn; } },
        postMessage(message) { port.sent = message; }
      };
      ports.push(port);
      return port;
    }
  });
  ctx.refreshSupportedModels({ force: true });
  ports[0].receive({ models });
  ports[0].loseConnection();
  assert.equal(ctx.modelListState, "error");
  assert.equal(timers.size, 1);
  const [timer, reconnect] = [...timers.entries()][0];
  timers.delete(timer);
  reconnect();
  assert.equal(ports[1].sent.type, "list-models");
  ports[1].loseConnection();
  assert.equal(timers.size, 0);

  ctx.refreshSupportedModels({ force: true });
  ports[0].loseConnection();
  ports[2].receive({ models });
  assert.equal(ctx.modelListState, "ready");
  assert.equal(ctx.getSelectedModel().name, "kimi");
  assert.equal(timers.size, 0);
});

const models = [
  { name: "flash", displayName: "DeepSeek V4 Flash", deployType: "PublicCloud", supportsToolChoice: true },
  { name: "kimi", deployType: "PrivateCloud" }
];

for (const browser of ["firefox"]) {
  test(`${browser}: startup never sends chat using an unverified fallback model`, () => {
    const { ctx } = load(browser);
    assert.equal(ctx.ensureModelAvailable(), false);
    assert.equal(ctx.getSelectedModel(), undefined);
    assert.throws(() => ctx.getModelRequestOptions(), /尚未读取到可用模型/);
    assert.equal(ctx.sent.length, 1);
    assert.equal(ctx.sent[0].type, "list-models");
    assert.equal(ctx.modelPreferences.selectedModelName, "kimi");
  });

  test(`${browser}: SDK results preserve selection and empty results remove deleted models`, () => {
    const { ctx, timers } = load(browser);
    ctx.refreshSupportedModels({ force: true });
    ctx.setSupportedModels(models);
    assert.equal(ctx.getSelectedModel().name, "kimi");
    assert.equal(timers.size, 0);
    ctx.setSupportedModels([models[0]]);
    assert.equal(ctx.getSelectedModel().name, "flash");
    ctx.setSupportedModels([]);
    assert.equal(ctx.modelListState, "empty");
    assert.equal(ctx.supportedModels.length, 0);
    assert.equal(ctx.getSelectedModel(), undefined);
  });

  test(`${browser}: a timed out first query shows failure and retry can recover`, () => {
    const { ctx, timers } = load(browser);
    ctx.refreshSupportedModels({ force: true });
    [...timers.values()][0]();
    assert.equal(ctx.modelListState, "error");
    assert.match(ctx.modelListError, /超时/);
    assert.equal(ctx.supportedModels.length, 0);
    ctx.refreshSupportedModels({ force: true });
    assert.equal(ctx.sent.length, 2);
    ctx.setSupportedModels(models);
    assert.equal(ctx.modelListState, "ready");
    assert.equal(ctx.getModelRequestOptions().modelName, "kimi");
  });

  test(`${browser}: refresh failures retain only previously returned SDK models`, () => {
    const { ctx, timers } = load(browser);
    ctx.setSupportedModels(models);
    ctx.refreshSupportedModels({ force: true });
    [...timers.values()][0]();
    assert.equal(ctx.modelListState, "error");
    assert.deepEqual(Array.from(ctx.supportedModels, model => model.name), ["flash", "kimi"]);
    for (const invalid of [null, {}, [{ name: "" }]]) {
      ctx.setSupportedModels(invalid);
      assert.equal(ctx.modelListState, "error");
      assert.equal(ctx.getSelectedModel().name, "kimi");
    }
  });

  test(`${browser}: list refresh does not queue during generation or duplicate pending queries`, () => {
    const { ctx } = load(browser);
    ctx.currentRequest = { id: "chat-1" };
    ctx.refreshSupportedModels({ force: true });
    assert.equal(ctx.sent.length, 0);
    ctx.currentRequest = null;
    ctx.refreshSupportedModels({ force: true });
    ctx.refreshSupportedModels({ force: true });
    assert.equal(ctx.sent.length, 1);
  });

  test(`${browser}: native connection failure clears the query timer`, () => {
    const { ctx, timers } = load(browser);
    ctx.connected = false;
    ctx.refreshSupportedModels({ force: true });
    assert.equal(ctx.modelListState, "error");
    assert.equal(timers.size, 0);
    assert.equal(ctx.supportedModels.length, 0);
  });
}
