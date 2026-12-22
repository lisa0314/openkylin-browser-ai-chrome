const { createI18n } = require('./i18n_test_helpers.cjs');
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

function loadProgress(browser) {
  const source = readFileSync(join(__dirname, "..", browser, "popup.js"), "utf8");
  const names = ["startResponseTimeout", "handleNativeMessage", "parseToolCallForUi", "buildComparisonAgentPrompt", "parseComparisonAgentResult", "completeComparisonAgentReport", "sanitizeComparisonResult"];
  const functions = names.map(name => {
    if (name === "buildComparisonAgentPrompt") {
      return source.slice(source.indexOf(`function ${name}(`), source.indexOf("function parseComparisonAgentResult("));
    }
    const match = source.match(new RegExp(`^function ${name}\\([^]*?^}`, "m"));
    assert.ok(match, name);
    return match[0];
  }).join("\n");
  let timer;
  const ctx = vm.createContext({ L10n: createI18n(),
    console: { log() {}, warn() {} },
    completedComparisonRequests: new Set(),
    aiSettingsRequestId: "",
    CHAT_RESPONSE_TIMEOUT_MS: 120000, MAX_COMPARISON_PROMPT_CONTENT: 80000,
    currentRequest: { id: "request-1", conversationId: "chat-1", purpose: "comparison-agent", agentRunId: "run-1" },
    comparisonAgentRun: { id: "run-1", reportText: "", reasoningText: "" },
    setTimeout(fn) { timer = fn; return 1; },
    clearResponseTimeout() { timer = null; },
    sendToNative(message) { ctx.sent = message; },
    failCurrentRequest(message) { ctx.failure = message; },
    setStatus() {}, updateComparisonAgentStep() {},
    renderComparisonAgentResult() {},
    buildComparisonResultText(result) { return result.title; },
    addMessageToConversation(...args) { ctx.saved = args; ctx.saveCount = (ctx.saveCount || 0) + 1; },
    finishRequest() { ctx.finished = true; ctx.currentRequest = null; }
  });
  vm.runInContext(functions, ctx);
  return { ctx, fireTimeout() { assert.ok(timer, "A response timer must be active"); timer(); } };
}

for (const browser of ["firefox"]) {
  test(`${browser}: current and legacy reports preserve source order, evidence, and history`, () => {
    const { ctx } = loadProgress(browser);
    const background = readFileSync(join(__dirname, "..", browser, "background.js"), "utf8");
    vm.runInContext(background.match(/^function validateComparisonReport\([^]*?^}/m)[0], ctx);
    const observations = [
      { title: "交通", url: "https://example.com/transit" },
      { title: "绿化", url: "https://example.com/parks" }
    ];
    for (const sourceKey of ["pages", "products"]) {
      const report = {
        [sourceKey]: [{ name: "交通网页", url: "https://wrong.example/" }, { name: "绿化网页" }],
        rows: [{ field: "主题", values: [{ value: "公共交通", evidence: "建设公交网络" }] }],
        differences: ["关注点不同"], recommendations: ["均涉及城市建设"], risks: []
      };
      assert.equal(ctx.validateComparisonReport(report).pageCount, 2);
      const parsed = ctx.parseComparisonAgentResult(JSON.stringify(report), observations);
      assert.deepEqual(Array.from(parsed.pages, page => page.url), observations.map(page => page.url));
      assert.equal(parsed.pages[0].name, "交通网页");
      assert.equal(parsed.rows[0].values[0].evidence, "建设公交网络");
      assert.equal(parsed.rows[0].values[1].value, "未找到");
      const restored = ctx.sanitizeComparisonResult(JSON.parse(JSON.stringify(report)));
      assert.equal(restored.pages.length, 2);
      assert.equal(restored.pages[1].name, "绿化网页");
      assert.equal(restored.recommendations[0], "均涉及城市建设");
    }
    assert.throws(() => ctx.validateComparisonReport({ pages: [{}], rows: [{}] }), /至少需要两个网页来源/);
    assert.throws(() => ctx.validateComparisonReport({ pages: [{}, {}], rows: [] }), /没有有效字段行/);
  });

  test(`${browser}: a report tool call is parsed, accepted, stopped, and saved`, () => {
    const { ctx } = loadProgress(browser);
    ctx.comparisonAgentRun.observations = [
      { title: "甲", url: "https://example.com/a" },
      { title: "乙", url: "https://example.com/b" }
    ];
    const report = {
      title: "网页主题对比", pages: [{ name: "甲" }, { name: "乙" }],
      rows: [{ field: "主题", values: [{ value: "公共交通" }, { value: "城市绿化" }] }],
      differences: ["分别关注交通效率和生态环境"], recommendations: [], risks: []
    };
    ctx.handleNativeMessage({ type: "tool-call", id: "request-1", calls: [
      { tool_name: "submit_comparison_report", call_id: "report-1", arguments_json: JSON.stringify(report) }
    ] });
    assert.equal(ctx.comparisonAgentRun.result.rows.length, 1);
    ctx.handleNativeMessage({ type: "tool-result-submitted", id: "request-1" });
    ctx.handleNativeMessage({ type: "tool-result-accepted", id: "request-1" });
    assert.equal(ctx.sent.type, "stop");
    ctx.handleNativeMessage({ type: "stopped", conversationId: "chat-1" });
    assert.equal(ctx.finished, true);
    assert.equal(ctx.saved[3].meta.comparisonResult.pages[1].url, "https://example.com/b");
    assert.equal(ctx.saveCount, 1);
  });

  test(`${browser}: an accepted report completes on stop without waiting for another model answer`, () => {
    const { ctx } = loadProgress(browser);
    ctx.comparisonAgentRun.result = { title: "多网页对比报告" };
    ctx.handleNativeMessage({ type: "tool-result-accepted", id: "old-request" });
    assert.equal(ctx.sent, undefined);
    ctx.handleNativeMessage({ type: "tool-result-accepted", id: "request-1" });
    assert.equal(ctx.sent.type, "stop");
    assert.equal(ctx.currentRequest.reportAccepted, true);
    // A completion/error racing with stop must not discard the valid report.
    ctx.handleNativeMessage({ type: "done", id: "request-1" });
    ctx.handleNativeMessage({ type: "error", id: "request-1", message: "Continuation failed" });
    assert.equal(ctx.finished, undefined);
    assert.equal(ctx.failure, undefined);
    ctx.handleNativeMessage({ type: "stopped", conversationId: "chat-1" });
    assert.equal(ctx.finished, true);
    assert.equal(ctx.saved[2], "多网页对比报告");
    assert.equal(ctx.saveCount, 1);
    for (const type of ["done", "error", "delta", "tool-call", "tool-result-accepted"]) {
      ctx.handleNativeMessage({ type, id: "request-1" });
    }
    assert.equal(ctx.saveCount, 1);
    assert.equal(ctx.failure, undefined);
  });

  test(`${browser}: an acknowledgement without a valid report cannot finish comparison`, () => {
    const { ctx, fireTimeout } = loadProgress(browser);
    ctx.handleNativeMessage({ type: "tool-result-accepted", id: "request-1" });
    assert.equal(ctx.sent, undefined);
    assert.equal(ctx.finished, undefined);
    fireTimeout();
    assert.match(ctx.failure, /等待模型继续响应/);
  });

  test(`${browser}: comparison timeout distinguishes initial wait, tool execution, and continuation`, () => {
    const { ctx, fireTimeout } = loadProgress(browser);
    ctx.startResponseTimeout("request-1", "chat-1");
    fireTimeout();
    assert.match(ctx.failure, /等待模型首次响应/);
    ctx.handleNativeMessage({ type: "tool-call", id: "request-1", calls: [{ tool_name: "read_tab", arguments_json: '{"tab_id":101}' }] });
    fireTimeout();
    assert.match(ctx.failure, /已收到网页工具调用/);
    ctx.handleNativeMessage({ type: "tool-result-submitted", id: "request-1" });
    fireTimeout();
    assert.match(ctx.failure, /等待模型接口继续响应/);
    ctx.comparisonAgentRun.result = { title: "已生成的报告" };
    ctx.handleNativeMessage({ type: "tool-result-accepted", id: "request-1" });
    fireTimeout();
    assert.match(ctx.failure, /对比报告已接收，等待结束生成/);
    assert.doesNotMatch(ctx.failure, /没有收到.*任何输出/);
    assert.equal(ctx.sent.type, "stop");
  });

  test(`${browser}: partial comparison output still times out if the stream stalls`, () => {
    const { ctx, fireTimeout } = loadProgress(browser);
    ctx.handleNativeMessage({ type: "delta", id: "request-1", kind: "reasoning", text: "分析中" });
    assert.equal(ctx.comparisonAgentRun.reasoningText, "分析中");
    fireTimeout();
    assert.match(ctx.failure, /模型已开始思考/);
    ctx.handleNativeMessage({ type: "delta", id: "request-1", text: "部分报告" });
    assert.equal(ctx.comparisonAgentRun.reportText, "部分报告");
    fireTimeout();
    assert.match(ctx.failure, /模型已开始输出/);
  });

  test(`${browser}: unrelated acknowledgements cannot change the current timeout stage`, () => {
    const { ctx, fireTimeout } = loadProgress(browser);
    ctx.startResponseTimeout("request-1", "chat-1");
    ctx.handleNativeMessage({ type: "tool-result-accepted", id: "old-request" });
    fireTimeout();
    assert.match(ctx.failure, /等待模型首次响应/);
    ctx.failure = "";
    ctx.currentRequest.id = "new-request";
    fireTimeout();
    assert.equal(ctx.failure, "");
  });

  test(`${browser}: report prompt includes all required page fields from the registered tool`, () => {
    const { ctx } = loadProgress(browser);
    const prompt = ctx.buildComparisonAgentPrompt([
      { title: "网页甲", url: "https://example.com/a", text: "公共交通", tablesMarkdown: "", semanticHtml: "" },
      { title: "网页乙", url: "https://example.com/b", text: "城市绿化", tablesMarkdown: "", semanticHtml: "" }
    ], "请分别总结这几个网页的主题，分析它们的差异", true);
    const example = JSON.parse(prompt.slice(prompt.indexOf("{"), prompt.indexOf("\n\n约束：")));
    const { CLOUD_TOOLS } = require('../firefox/cloud_tools.js');
    const schema = CLOUD_TOOLS.find(tool => tool.function.name === 'submit_comparison_report').function;
    for (const field of schema.parameters.properties.pages.items.required) {
      assert.equal(typeof example.pages[0][field], "string", `Missing required page field ${field}`);
    }
  });
}
