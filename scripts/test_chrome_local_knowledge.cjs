const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

function loadLocalKnowledge(context = {}) {
  return runInNewContext(
    readFileSync(join(__dirname, "../chrome/web_knowledge.js"), "utf8") +
      readFileSync(join(__dirname, "../chrome/local_knowledge.js"), "utf8") +
      "\n({ localKnowledgeEntries, answerLocalKnowledge })",
    context
  );
}

test("local retrieval finds Chinese keywords beyond the start of a page", () => {
  const { localKnowledgeEntries } = loadLocalKnowledge();
  const pages = [
    { id: "rail", title: "河岸列车", text: "行程介绍。".repeat(300) + "列车从四号站台出发。", savedAt: 1 },
    { id: "plant", title: "园艺指南", text: "春天播种番茄。", savedAt: 2 }
  ];
  const entries = localKnowledgeEntries(pages, "河岸列车从哪个站台出发？", 5, true);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, "rail");
  assert.match(entries[0].text, /四号站台/);
  assert.ok(entries[0].text.length <= 700);
  assert.equal(localKnowledgeEntries(pages, "航空母舰", 5, true).length, 0);
});

test("local knowledge answers use the requested model and send only source excerpts", async () => {
  const models = [{ id: "first" }, { id: "second" }];
  let calls = 0;
  const { answerLocalKnowledge } = loadLocalKnowledge({
    L10n: { get: key => key },
    modelStore: { list: async () => models },
    cloudClient: {
      async complete(model, body) {
        calls += 1;
        assert.equal(model, models[1]);
        assert.equal(body.tools, undefined);
        assert.deepEqual(JSON.parse(body.messages[1].content), {
          question: "Where is the departure?",
          sources: [{ number: 1, title: "Train schedule", excerpt: "Platform four." }]
        });
        return { content: "Platform four. [1]" };
      }
    }
  });
  const entries = [{ title: "Train schedule", url: "https://example.test/train", text: "Platform four." }];
  assert.equal((await answerLocalKnowledge("missing", "Where is the departure?", entries)).errorCode, "cloud_no_model");
  const result = await answerLocalKnowledge("second", "Where is the departure?", entries);
  assert.equal(calls, 1);
  assert.equal(result.answer, "Platform four. [1]");
  assert.equal(result.sources[0].url, entries[0].url);
});
