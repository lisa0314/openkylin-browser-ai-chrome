const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createI18n } = require('./i18n_test_helpers.cjs');
global.L10n = createI18n('en');
const { CloudBackend } = require('../firefox/cloud_backend.js');
const { CLOUD_TOOLS } = require('../firefox/cloud_tools.js');
const clone = value => structuredClone(value);
const tick = () => new Promise(resolve => setImmediate(resolve));
const toolCall = (name, args = {}, id = 'call-1') => ({ role: 'assistant', content: null,
  tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
function setup(responses = []) {
  const data = {};
  const models = [{ id: 'config-1', endpoint: 'https://one.example/v1/chat/completions', model: 'one', tools: true, vision: false }];
  const sent = [], requests = [], executed = [], finished = [];
  const store = { async list() { return clone(models); }, async publicModels() { return []; },
    async storage(method, value) {
      if (method === 'get') return { [value]: clone(data[value]) };
      if (method === 'set') Object.assign(data, clone(value));
      if (method === 'remove') delete data[value];
    } };
  const client = { async complete(config, body, options) {
    requests.push(clone({ config, body }));
    const next = responses.shift();
    if (typeof next === 'function') return next(options);
    if (next instanceof Error) throw next;
    return next || { role: 'assistant', content: 'OK' };
  } };
  const dependencies = { store, client, tools: CLOUD_TOOLS, systemPrompt: 'System',
    async executeTool(tool) { executed.push(tool); return { ok: true }; },
    begin() {}, finish(message) { finished.push(message.id); } };
  const backend = new CloudBackend(dependencies);
  const port = { postMessage(message) { sent.push(message); } };
  const message = { type: 'chat', id: 'req-1', conversationId: 'chat-1', modelName: 'config-1', text: 'Hello', toolsEnabled: true, browserActionsAllowed: true };
  return { backend, data, models, sent, requests, executed, finished, port, message, dependencies };
}

test('multi-turn history survives a backend restart and clear/delete removes it', async () => {
  const t = setup();
  await t.backend.dispatch(t.message, t.port);
  t.backend = new CloudBackend(t.dependencies);
  await t.backend.dispatch({ ...t.message, id: 'req-2', text: 'Continue' }, t.port);
  assert.deepEqual(t.requests[1].body.messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
  for (const type of ['clear', 'delete-conversation']) {
    await t.backend.dispatch({ type, conversationId: 'chat-1' }, t.port);
    assert.equal(t.data['cloudHistory:chat-1'], undefined);
    await t.backend.dispatch(t.message, t.port);
    assert.equal(t.requests.at(-1).body.messages.length, 2);
  }
});

test('changing endpoint or model does not send the previous provider history', async () => {
  const t = setup();
  await t.backend.dispatch(t.message, t.port);
  t.models[0].endpoint = 'https://two.example/v1/chat/completions';
  await t.backend.dispatch({ ...t.message, id: 'req-2' }, t.port);
  assert.equal(t.requests[1].body.messages.length, 2);
});

test('tool results match call IDs and model continues with tools in history', async () => {
  const t = setup([toolCall('list_open_tabs')]);
  await t.backend.dispatch(t.message, t.port);
  assert.equal(t.executed[0].name, 'list_open_tabs');
  assert.equal(t.requests[1].body.messages.at(-1).tool_call_id, 'call-1');
  assert.deepEqual(t.sent.map(m => m.type), ['tool-call', 'tool-result-submitted', 'tool-result-accepted', 'done']);
});

test('disabled tools are omitted; unadvertised operations are never executed', async () => {
  const t = setup([toolCall('close_tabs', { tab_ids: [1] })]);
  t.models[0].tools = false;
  await t.backend.dispatch(t.message, t.port);
  assert.equal(t.requests[0].body.tools, undefined);
  assert.equal(t.executed.length, 0);
  assert.equal(t.sent.at(-1).type, 'error');
});

test('read-only workflows do not advertise browser mutations', async () => {
  const t = setup([toolCall('open_tab', { url: 'https://example.com' })]);
  await t.backend.dispatch({ ...t.message, browserActionsAllowed: false }, t.port);
  assert.deepEqual(t.requests[0].body.tools.map(t => t.function.name), ['list_open_tabs', 'read_tab', 'submit_comparison_report']);
  assert.equal(t.executed.length, 0);
});

test('only ordinary chat falls back after an explicit tools-unsupported response', async () => {
  for (const allowed of [true, false]) {
    const error = Object.assign(new Error('Unsupported tools'), { toolsUnsupported: true });
    const t = setup([error]);
    await t.backend.dispatch({ ...t.message, browserActionsAllowed: allowed }, t.port);
    assert.equal(t.requests.length, allowed ? 2 : 1);
    assert.equal(t.sent.at(-1).type, allowed ? 'done' : 'error');
    if (allowed) assert.equal(t.requests[1].body.tools, undefined);
  }
});

test('tool fallback revokes the original tool whitelist', async () => {
  const t = setup([Object.assign(new Error('Unsupported tools'), { toolsUnsupported: true }),
    toolCall('open_tab', { url: 'https://example.com' })]);
  await t.backend.dispatch(t.message, t.port);
  assert.equal(t.requests.length, 2);
  assert.equal(t.executed.length, 0);
  assert.equal(t.sent.at(-1).type, 'error');
  assert.equal(t.data['cloudHistory:chat-1'], undefined);
});

test('failed request initialization releases the conversation for retry', async () => {
  const t = setup();
  t.backend.begin = () => { throw new Error('Window unavailable'); };
  await t.backend.dispatch(t.message, t.port);
  assert.equal(t.backend.requests.size, 0);
  assert.equal(t.sent.at(-1).type, 'error');
  t.backend.begin = () => {};
  await t.backend.dispatch(t.message, t.port);
  assert.equal(t.sent.at(-1).type, 'done');
});

test('stop prevents late deltas/completions and cannot cancel another sidebar', async () => {
  let release;
  const t = setup([options => new Promise(resolve => { release = () => {
    options.onDelta('late', 'assistant'); resolve({ role: 'assistant', content: 'late' });
  }; })]);
  const pending = t.backend.dispatch(t.message, t.port);
  await tick();
  t.backend.stop(t.message, {});
  assert.equal(t.backend.requests.size, 1);
  t.backend.stop(t.message, t.port);
  release(); await pending;
  assert.deepEqual(t.sent.map(m => m.type), ['stopped']);
  assert.equal(t.data['cloudHistory:chat-1'], undefined);
});

test('stopping during tool execution prevents further tools and model continuation', async () => {
  let release;
  const response = toolCall('list_open_tabs');
  response.tool_calls.push(...toolCall('read_tab', { tab_id: 1 }, 'call-2').tool_calls);
  const t = setup([response]);
  t.backend.executeTool = () => new Promise(resolve => { release = resolve; });
  const pending = t.backend.dispatch(t.message, t.port);
  await tick();
  t.backend.stop(t.message, t.port);
  release({ ok: true }); await pending;
  assert.equal(t.requests.length, 1);
  assert.ok(!t.sent.some(m => m.type === 'tool-result-accepted'));
});

test('disconnect cancels owned requests; concurrent conversation requests are rejected', async () => {
  let release;
  const t = setup([() => new Promise(resolve => { release = resolve; })]);
  const pending = t.backend.dispatch(t.message, t.port);
  await tick();
  await assert.rejects(t.backend.dispatch({ ...t.message, id: 'req-2' }, t.port), /already running/);
  t.backend.disconnect(t.port);
  release({ role: 'assistant', content: 'late' }); await pending;
  assert.equal(t.sent.length, 0);
  assert.equal(t.backend.requests.size, 0);
});

test('tool loops stop at a bound and failed tools return structured errors', async () => {
  const t = setup(Array.from({ length: 13 }, (_, i) => toolCall('read_tab', { tab_id: 1 }, `call-${i}`)));
  t.backend.executeTool = async () => { throw new Error('Page unavailable'); };
  await t.backend.dispatch(t.message, t.port);
  assert.equal(t.requests.length, 12);
  assert.equal(JSON.parse(t.requests[1].body.messages.at(-1).content).error.code, 'tool_execution_failed');
  assert.equal(t.sent.at(-1).type, 'error');
});

const image = { mimeType: 'image/png', base64: 'aGVsbG8=' };

test('original image and question go to the selected model in one user message and survive follow-up/restart', async () => {
  const t = setup();
  t.models[0].vision = true;
  t.models.push({ ...t.models[0], id: 'another-vision-model' });
  await t.backend.dispatch({ ...t.message, text: 'What is in this picture?', image }, t.port);
  assert.equal(t.requests.length, 1);
  assert.equal(t.requests[0].config.id, 'config-1');
  assert.deepEqual(t.requests[0].body.messages.at(-1).content, [
    { type: 'text', text: 'What is in this picture?' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } }
  ]);
  t.backend = new CloudBackend(t.dependencies);
  await t.backend.dispatch({ ...t.message, id: 'req-2', text: 'Describe its colors.' }, t.port);
  assert.deepEqual(t.requests[1].body.messages[1].content, t.requests[0].body.messages[1].content);
  assert.equal(t.requests[1].body.messages.at(-1).content, 'Describe its colors.');
});

test('image input disabled reports unsupported without switching to another vision model', async () => {
  const t = setup();
  t.models.push({ ...t.models[0], id: 'other', vision: true });
  await t.backend.dispatch({ ...t.message, image }, t.port);
  assert.equal(t.requests.length, 0);
  assert.equal(t.sent.at(-1).type, 'error');
  assert.match(t.sent.at(-1).message, /current model does not support image input/);
});

test('missing vision setting defaults to allowed and tool continuation retains the image', async () => {
  const t = setup([toolCall('list_open_tabs')]);
  delete t.models[0].vision;
  await t.backend.dispatch({ ...t.message, image }, t.port);
  assert.equal(t.requests.length, 2);
  assert.deepEqual(t.requests[1].body.messages[1].content, t.requests[0].body.messages[1].content);
  assert.equal(t.sent.at(-1).type, 'done');
});

test('explicit endpoint image rejection produces the requested message without retry or text fallback', async () => {
  const t = setup([Object.assign(new Error('Internal provider error'), { imageUnsupported: true, toolsUnsupported: true })]);
  t.models[0].vision = true;
  await t.backend.dispatch({ ...t.message, image }, t.port);
  assert.equal(t.requests.length, 1);
  assert.equal(t.sent.at(-1).message, 'The current model does not support image input');
  assert.equal(t.data['cloudHistory:chat-1'], undefined);
});

test('bad image MIME, data and size are rejected before calling the model', async () => {
  for (const invalid of [
    { ...image, mimeType: 'image/svg+xml' }, { ...image, base64: 'invalid!' },
    { ...image, base64: 'A'.repeat(7 * 1024 * 1024) }
  ]) {
    const t = setup();
    t.models[0].vision = true;
    await t.backend.dispatch({ ...t.message, image: invalid }, t.port);
    assert.equal(t.requests.length, 0);
    assert.equal(t.sent.at(-1).type, 'error');
  }
});

test('retired OCR messages do not trigger a network request', async () => {
  const t = setup();
  await t.backend.dispatch({ ...t.message, type: 'ocr' }, t.port);
  assert.equal(t.requests.length, 0);
});
