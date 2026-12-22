const { createI18n } = require('./i18n_test_helpers.cjs');
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

// Exercise the sidebar's actual functions without requiring browser APIs or an SDK.
function loadModelFunctions(browser, rawModel) {
  const source = readFileSync(join(__dirname, "..", browser, "popup.js"), "utf8");
  const names = [
    "normalizeDeployType", "normalizeModel", "canUseTools", "getFirstToolChoiceModel",
    "ensureToolChoiceModelForFeature", "getModelRequestOptions", "startComparisonAgentModelRequest"
  ];
  const functions = names.map((name) => {
    const match = source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, "m"));
    assert.ok(match, `Missing function ${name}`);
    return match[0];
  }).join("\n");
  const context = vm.createContext({ L10n: createI18n(),
    LOCAL_QWEN_MODEL: { name: "Qwen-2.5-3b_1.0" },
    modelPreferences: { thinkingEnabled: false, webSearchEnabled: false },
    comparisonAgentRun: { id: "run-1", conversationId: "chat-1" },
    crypto: { randomUUID: () => "request-1" },
    setSending() {}, setStatus() {}, startResponseTimeout() {},
    sendToNative(message) { context.sent = message; return true; },
    getSelectedModel() { return context.selectedModel; },
    SidebarDialogs: {
      confirm() { assert.fail("Should not ask a custom model to switch"); },
      alert() { assert.fail("Should not reject a custom model"); }
    }
  });
  vm.runInContext(functions, context);
  context.selectedModel = context.normalizeModel(rawModel);
  context.supportedModels = [context.selectedModel];
  return context;
}

for (const browser of ["firefox"]) {
  test(`${browser}: custom model tool capability follows the saved setting`, () => {
    for (const enabled of [false, true]) {
      const ctx = loadModelFunctions(browser, { name: "config-1", deployType: "public", supportsToolChoice: enabled });
      assert.equal(ctx.canUseTools(ctx.selectedModel), enabled);
      assert.equal(ctx.getModelRequestOptions().toolsEnabled, enabled);
      assert.equal(ctx.getModelRequestOptions().toolChoiceMode, enabled ? "auto" : "none");
    }
  });

  test(`${browser}: non-custom capability checks are preserved and comparison uses auto`, () => {
    for (const deployType of ["OnDevice", "PublicCloud"]) {
      const ctx = loadModelFunctions(browser, { name: "other", deployType, supportsToolChoice: false });
      assert.equal(ctx.canUseTools(ctx.selectedModel), false);
      assert.equal(ctx.canUseTools(null), false);
      assert.equal(ctx.getModelRequestOptions().toolsEnabled, false);
      assert.equal(ctx.getModelRequestOptions().toolChoiceMode, "none");
    }
    const ctx = loadModelFunctions(browser, {
      name: "supported-cloud", deployType: "PublicCloud", supportsToolChoice: true
    });
    ctx.startComparisonAgentModelRequest("Summarize and compare two webpages");
    assert.equal(ctx.sent.toolsEnabled, true);
    assert.equal(ctx.sent.toolChoiceMode, "auto");
    assert.equal(ctx.sent.specificTool, "");
  });
}
