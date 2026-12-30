const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { WebResearchTask, RESEARCH_STORAGE_KEY, RESEARCH_HISTORY_KEY } = require("../chrome/research_task.js");

const locale = JSON.parse(readFileSync(join(__dirname, "../chrome/_locales/en/messages.json")));
globalThis.L10n = { get: key => locale[key]?.message || key, language: () => "en" };

test("Markdown exports preserve report structure, quotes and safe source links", () => {
  const { researchReportMarkdown } = runInNewContext(
    readFileSync(join(__dirname, "../chrome/research_panel.js"), "utf8") + "\n({ researchReportMarkdown })",
    {
      URL,
      L10n: { get: (key, [argument] = []) => locale[key].message.replace("$arg1$", () => argument) }
    }
  );
  const markdown = require("../chrome/vendor/markdown-it.js")({ html: true });
  const source = "https://example.org/plans/(monthly)?view=all&currency=CNY#pricing";
  const evidence = "费用 19 元 | [每月] <含税>";
  const item = { value: "19 元", evidence, sourceUrl: source };
  const report = { title: "笔记方案", pages: [{ name: "星轨 | 个人版", url: source }] };
  const comparison = markdown.render(researchReportMarkdown({
    ...report, rows: [{ field: "月费", values: [item] }], differences: ["价格不同"]
  }, "比较月费"));
  assert.match(comparison, /<table>/);
  assert.match(comparison, /<th>星轨 \| 个人版<\/th>/);
  assert.match(comparison, /Evidence: 费用 19 元 \| \[每月\] &lt;含税&gt;/);
  assert.equal(comparison.split('href="https://example.org/plans/(monthly)?view=all&amp;currency=CNY#pricing"').length, 3);
  assert.match(comparison, /价格不同/);

  const summary = markdown.render(researchReportMarkdown({
    ...report, kind: "summary", sections: [{
      heading: "价格",
      items: [item, { value: "其他", evidence: "仅供参考", sourceUrl: "javascript:alert(1)" }]
    }]
  }, "总结方案"));
  assert.match(summary, /<h2>价格<\/h2>/);
  assert.match(summary, /<blockquote>/);
  assert.match(summary, /Evidence: 仅供参考/);
  assert.doesNotMatch(summary, /javascript:/);
});

function setup(tabCount = 3) {
  const tabs = Array.from({ length: tabCount }, (_, i) => ({
    id: i + 1, title: `Page ${i + 1}`, url: `https://example.com/page-${i + 1}`
  }));
  const data = {};
  const model = { id: "selected", endpoint: "https://example.org/v1/chat/completions", model: "example-chat", apiKey: "fixture-key" };
  const store = {
    list: async () => [model],
    storage: async (method, value) => {
      if (method === "get") return structuredClone(data);
      if (method === "set") Object.assign(data, structuredClone(value));
      if (method === "remove") delete data[value];
    }
  };
  const read = async id => ({ ok: true, text: `Page ${id} costs ${id}0 dollars.` });
  const complete = async (config, body) => {
    assert.equal(config, model);
    assert.equal(body.tools, undefined);
    const { sources } = JSON.parse(body.messages[1].content);
    return { content: JSON.stringify({ title: "Prices", rows: [{
      field: "Price", values: sources.map(({ pageId }) => ({
        pageId, value: `${pageId}0 dollars`, evidence: `costs ${pageId}0 dollars`, url: "https://untrusted.example"
      }))
    }] }) };
  };
  const executions = [];
  function worker(readTab = read, modelRequest = complete, systemAi = {}) {
    return new WebResearchTask({
      store, client: { complete: modelRequest }, listTabs: async () => tabs, readTab,
      keepAlive: run => {
        const done = run();
        executions.push(done);
        return done;
      },
      ...systemAi
    });
  }
  const start = { type: "research-start", browserWindowId: 7, pages: tabs, modelId: "selected", goal: "Compare prices" };
  return { data, model, read, complete, worker, executions, start };
}

test("a fresh worker resumes at the next unfinished page using saved excerpts", async () => {
  const fixture = setup();
  const readIds = [];
  let markReading;
  const reading = new Promise(resolve => { markReading = resolve; });
  const oldWorker = fixture.worker(async id => {
    readIds.push(id);
    if (id === 2) {
      markReading();
      return new Promise(() => {});
    }
    return fixture.read(id);
  });
  await oldWorker.dispatch(fixture.start);
  await reading;
  const state = fixture.data[RESEARCH_STORAGE_KEY];
  assert.deepEqual(state.pages.map(page => page.status), ["complete", "pending", "pending"]);
  assert.equal(state.currentPage, 2);

  const replacement = fixture.worker(async (id, windowId, url) => {
    assert.equal(windowId, 7);
    assert.equal(url, `https://example.com/page-${id}`);
    readIds.push(id);
    return fixture.read(id);
  });
  const resumed = await replacement.dispatch({ type: "research-get" });
  assert.equal(resumed.task.pages[0].status, "complete");
  assert.equal(resumed.task.pages[0].excerpt, undefined);
  assert.equal(resumed.task.endpoint, undefined);
  await fixture.executions.at(-1);
  const { task } = await replacement.dispatch({ type: "research-get" });
  assert.deepEqual(readIds, [1, 2, 2, 3]);
  assert.equal(task.status, "complete");
  assert.equal(task.report.rows[0].values[0].sourceUrl, "https://example.com/page-1");
  assert.equal(task.report.rows[0].values[0].evidence, "costs 10 dollars");
  assert.equal(JSON.stringify(fixture.data).includes("fixture-key"), false);
});

test("system research resumes with its original system model without using the configured API", async () => {
  const fixture = setup(2);
  const modelId = 'system-ai:["PublicCloud","research-model"]';
  const start = { ...fixture.start, backend: "system-ai", modelId };
  const ignoreCloud = () => assert.fail("System research must not send excerpts to the configured API");
  let enteredReport;
  const generating = new Promise(resolve => { enteredReport = resolve; });
  const firstWorker = fixture.worker(fixture.read, ignoreCloud, {
    hasSystemModel: (windowId, selected) => windowId === 7 && selected === modelId,
    completeWithSystemAi: (_model, _body, { signal }) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      enteredReport();
    })
  });
  await assert.rejects(firstWorker.dispatch({ ...start, modelId: "unknown" }), /disconnected/);
  const { task } = await firstWorker.dispatch(start);
  await generating;
  await firstWorker.dispatch({ type: "research-pause", taskId: task.id });
  await fixture.executions[0];
  const paused = await firstWorker.dispatch({ type: "research-dismiss", taskId: task.id });
  assert.equal(paused.task.status, "paused");

  const replacement = fixture.worker(() => assert.fail("Saved excerpts should be reused"), ignoreCloud, {
    async completeWithSystemAi(selected, body) {
      assert.equal(selected, modelId);
      return fixture.complete(fixture.model, body);
    }
  });
  await replacement.dispatch({ type: "research-resume", taskId: task.id });
  await fixture.executions.at(-1);
  const { reports } = await replacement.dispatch({ type: "research-history" });
  assert.equal(reports[0].id, task.id);
  assert.equal(reports[0].report.rows[0].values[0].evidence, "costs 10 dollars");
  assert.equal(fixture.data[RESEARCH_STORAGE_KEY].endpoint, undefined);
});

test("system research resumes automatically after its sidebar connection returns", async () => {
  const fixture = setup(2);
  let available = true;
  const modelId = 'system-ai:["PublicCloud","research-model"]';
  const worker = fixture.worker(fixture.read, () => assert.fail("Must use system AI"), {
    hasSystemModel: () => available,
    async completeWithSystemAi(_modelId, body) {
      if (fixture.executions.length === 1) {
        available = false;
        throw new DOMException("Sidebar closed", "SystemAiBridgeClosed");
      }
      return fixture.complete(fixture.model, body);
    }
  });
  const { task: started } = await worker.dispatch({ ...fixture.start, backend: "system-ai", modelId });
  await fixture.executions[0];
  const { task: interrupted } = await worker.dispatch({ type: "research-get" });
  assert.equal(interrupted.status, "paused");
  assert.ok(interrupted.pages.every(page => page.status === "complete"));

  available = true;
  await worker.dispatch({ type: "research-get" });
  await fixture.executions[1];
  const { task: completed } = await worker.dispatch({ type: "research-get" });
  assert.equal(completed.id, started.id);
  assert.equal(completed.status, "complete");
});

test("failed pages appear in progress and retry reuses completed pages", async () => {
  const fixture = setup();
  const reads = [];
  let fail = true;
  const worker = fixture.worker(async id => {
    reads.push(id);
    return id === 2 && fail ? { ok: false, error: "Tab changed" } : fixture.read(id);
  });
  const started = await worker.dispatch(fixture.start);
  await fixture.executions.at(-1);
  const { task: partial } = await worker.dispatch({ type: "research-get" });
  assert.equal(partial.status, "complete");
  assert.equal(partial.pages[1].error, "Tab changed");
  assert.equal(partial.report.pages.length, 2);

  fail = false;
  await worker.dispatch({ type: "research-retry", taskId: started.task.id });
  await fixture.executions.at(-1);
  const { task } = await worker.dispatch({ type: "research-get" });
  assert.deepEqual(reads, [1, 2, 3, 2]);
  assert.equal(task.report.pages.length, 3);
  assert.equal(fixture.data[RESEARCH_HISTORY_KEY].length, 1);
  assert.equal(fixture.data[RESEARCH_HISTORY_KEY][0].report.pages.length, 3);
});

test("pausing invalidates an in-flight result and a changed model endpoint receives no content", async () => {
  const fixture = setup(2);
  let finishRead, markReading;
  const reading = new Promise(resolve => { markReading = resolve; });
  const slowRead = new Promise(resolve => { finishRead = resolve; });
  let hold = true;
  const worker = fixture.worker(async id => {
    if (hold) {
      markReading();
      return slowRead;
    }
    return fixture.read(id);
  }, async () => assert.fail("Must not send excerpts to a changed endpoint"));
  const started = await worker.dispatch(fixture.start);
  await reading;
  const originalRun = fixture.executions[0];
  await worker.dispatch({ type: "research-pause", taskId: started.task.id });
  finishRead({ ok: true, text: "A late response" });
  await originalRun;
  assert.equal(fixture.data[RESEARCH_STORAGE_KEY].pages[0].status, "pending");

  fixture.model.endpoint = "https://different.example/v1/chat/completions";
  hold = false;
  await worker.dispatch({ type: "research-resume", taskId: started.task.id });
  await fixture.executions.at(-1);
  assert.equal(fixture.data[RESEARCH_STORAGE_KEY].status, "failed");
  assert.equal(fixture.data[RESEARCH_STORAGE_KEY].error, L10n.get("research_model_changed"));
  await worker.dispatch({ type: "research-delete", taskId: started.task.id });
  assert.equal(fixture.data[RESEARCH_STORAGE_KEY], undefined);
});

test("report rejects fabricated evidence and keeps links from the actual tab metadata", async () => {
  const fixture = setup(2);
  const worker = fixture.worker(fixture.read, async () => ({ content: JSON.stringify({
    title: "Prices", rows: [{ field: "Cost", values: [
      { pageId: 1, value: "10 dollars", evidence: "costs 10 dollars", url: "javascript:void(0)" },
      { pageId: 2, value: "free", evidence: "No payment needed." }
    ] }]
  }) }));
  await worker.dispatch(fixture.start);
  await fixture.executions.at(-1);
  const { task } = await worker.dispatch({ type: "research-get" });
  assert.deepEqual(task.report.rows[0].values, [
    { value: "10 dollars", evidence: "costs 10 dollars", sourceUrl: "https://example.com/page-1" },
    { value: L10n.get("research_no_evidence") }
  ]);
});

test("a synthesis goal can produce a cited summary that survives clearing the task", async () => {
  const fixture = setup(2);
  const worker = fixture.worker(fixture.read, async (_model, body) => {
    assert.match(body.messages[0].content, /Choose a summary for synthesis/);
    assert.equal(JSON.parse(body.messages[1].content).goal, "Summarize these pages");
    return { content: JSON.stringify({
      kind: "summary", title: "Key points", sections: [{
        heading: "Pricing", items: [
          { pageId: 1, value: "The first plan is cheaper", evidence: "costs 10 dollars" },
          { pageId: 2, value: "The second plan is free", evidence: "free forever" }
        ]
      }]
    }) };
  });
  const { task } = await worker.dispatch({ ...fixture.start, goal: "Summarize these pages" });
  await fixture.executions.at(-1);
  const archived = fixture.data[RESEARCH_HISTORY_KEY][0];
  assert.equal(archived.id, task.id);
  assert.equal(archived.report.kind, "summary");
  assert.deepEqual(archived.report.sections[0].items, [
    { value: "The first plan is cheaper", evidence: "costs 10 dollars", sourceUrl: "https://example.com/page-1" }
  ]);
  assert.ok(!JSON.stringify(archived).includes('"excerpt":'));

  await worker.dispatch({ type: "research-delete", taskId: task.id });
  const reopened = fixture.worker();
  assert.equal((await reopened.dispatch({ type: "research-get" })).task, null);
  assert.deepEqual((await reopened.dispatch({ type: "research-history" })).reports, [archived]);
});

test("an existing preview report is archived once and is not recreated after history deletion", async () => {
  const fixture = setup(2);
  const worker = fixture.worker();
  const { task } = await worker.dispatch(fixture.start);
  await fixture.executions.at(-1);
  // Represent an older build that saved the task without a history entry.
  delete fixture.data[RESEARCH_HISTORY_KEY];
  delete fixture.data[RESEARCH_STORAGE_KEY].reportArchived;

  const reopened = fixture.worker();
  assert.equal((await reopened.dispatch({ type: "research-history" })).reports[0].id, task.id);
  await reopened.dispatch({ type: "research-history-delete", taskId: task.id });
  await reopened.dispatch({ type: "research-get" });
  assert.deepEqual((await reopened.dispatch({ type: "research-history" })).reports, []);
});

test("dismissing a finished report frees the form and keeps the archived report", async () => {
  const fixture = setup(2);
  const worker = fixture.worker();
  const { task: first } = await worker.dispatch(fixture.start);
  await fixture.executions.at(-1);
  const dismissed = await worker.dispatch({ type: "research-dismiss", taskId: first.id });
  assert.equal(dismissed.task, null);
  const { reports } = await worker.dispatch({ type: "research-history" });
  assert.deepEqual(reports.map(entry => entry.id), [first.id]);

  const { task: second } = await worker.dispatch(fixture.start);
  await fixture.executions.at(-1);
  const stale = await worker.dispatch({ type: "research-dismiss", taskId: first.id });
  assert.equal(stale.task.id, second.id);
});

test("report progress uses actual model output and an idle report can resume from saved pages", async context => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const fixture = setup(2);
  const reads = [];
  let entered;
  const requested = new Promise(resolve => { entered = resolve; });
  let calls = 0;
  const worker = fixture.worker(async id => {
    reads.push(id);
    return fixture.read(id);
  }, async (model, body, options) => {
    if (++calls > 1) return fixture.complete(model, body);
    return new Promise((_, reject) => {
      options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
      entered(options.onDelta);
    });
  });
  const { task: initial } = await worker.dispatch(fixture.start);
  const onDelta = await requested;
  const readTask = async () => (await worker.dispatch({ type: "research-get" })).task;

  assert.deepEqual((await readTask()).reportActivity,
    { startedAt: 1000, lastOutputAt: 0, outputChars: 0, hasReasoning: false });
  context.mock.timers.tick(60000);
  onDelta("Model reasoning", "reasoning");
  assert.deepEqual((await readTask()).reportActivity,
    { startedAt: 1000, lastOutputAt: 61000, outputChars: 0, hasReasoning: true });
  context.mock.timers.tick(70000);
  onDelta("draft", "assistant");
  assert.deepEqual((await readTask()).reportActivity,
    { startedAt: 1000, lastOutputAt: 131000, outputChars: 5, hasReasoning: true });
  context.mock.timers.tick(119999);
  onDelta(" ", "assistant");
  assert.equal((await readTask()).status, "running");
  context.mock.timers.tick(1);
  await fixture.executions[0];

  const failed = await readTask();
  assert.equal(failed.status, "failed");
  assert.equal(failed.error, L10n.get("research_report_idle"));
  assert.equal(failed.reportActivity, null);
  assert.deepEqual(failed.pages.map(page => page.status), ["complete", "complete"]);

  await worker.dispatch({ type: "research-resume", taskId: initial.id });
  await fixture.executions.at(-1);
  assert.equal((await readTask()).status, "complete");
  assert.deepEqual(reads, [1, 2]);
});

test("continuous reasoning cannot keep a report running past its total limit", async context => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const fixture = setup(2);
  let entered;
  const requested = new Promise(resolve => { entered = resolve; });
  const worker = fixture.worker(fixture.read, async (_model, _body, { signal, onDelta }) =>
    new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      entered(onDelta);
    })
  );
  await worker.dispatch(fixture.start);
  const onDelta = await requested;
  for (let i = 0; i < 4; i++) {
    context.mock.timers.tick(60000);
    onDelta("Still reasoning", "reasoning");
  }
  context.mock.timers.tick(60000);
  await fixture.executions.at(-1);
  assert.equal((await worker.dispatch({ type: "research-get" })).task.error, L10n.get("research_report_limit"));
});
