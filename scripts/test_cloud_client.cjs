const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createI18n } = require('./i18n_test_helpers.cjs');
global.L10n = createI18n('en');
const { OpenAIClient } = require('../firefox/openai_client.js');
const config = { endpoint: 'https://example.com/v1/chat/completions', apiKey: 'secret', model: 'test-model' };

test('the transport blocks an existing plaintext remote endpoint before sending credentials', async () => {
  const client = new OpenAIClient(() => assert.fail('Plaintext remote endpoint must never receive a request'));
  await assert.rejects(client.complete({ ...config, endpoint: 'http://example.com/v1/chat/completions' }, {}), /HTTPS endpoint/);
});

function streamResponse(text, chunkSize = 1) {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({ start(controller) {
    for (let i = 0; i < bytes.length; i += chunkSize) controller.enqueue(bytes.slice(i, i + chunkSize));
    controller.close();
  } }), { headers: { 'content-type': 'text/event-stream' } });
}
const event = data => `data: ${JSON.stringify(data)}\r\n\r\n`;
const delta = (value, finish_reason = null) => ({ choices: [{ delta: value, finish_reason }] });

test('fetch retains its browser global receiver', async () => {
  const client = new OpenAIClient(async function () {
    assert.equal(this, globalThis);
    return Response.json({ choices: [{ message: { content: 'OK' } }] });
  });
  assert.equal((await client.complete(config, {})).content, 'OK');
});

test('SSE handles split UTF-8, CRLF, comments, usage chunks and final marker', async () => {
  const text = ': keepalive\r\n\r\n' + event(delta({ content: '你好🌍' })) +
    event(delta({ reasoning_content: '思考' })) + event(delta({}, 'stop')) +
    event({ choices: [], usage: { total_tokens: 2 } }) + 'data: [DONE]\r\n\r\n';
  const received = [];
  const client = new OpenAIClient(async (url, init) => {
    assert.equal(url, config.endpoint);
    assert.equal(init.headers.Authorization, 'Bearer secret');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.equal(JSON.parse(init.body).model, 'test-model');
    return streamResponse(text);
  });
  const result = await client.complete(config, { stream: true, messages: [] }, { onDelta: (...args) => received.push(args) });
  assert.equal(result.content, '你好🌍');
  assert.deepEqual(received, [['你好🌍', 'assistant'], ['思考', 'reasoning']]);
});

test('interleaved tool call fragments retain matching IDs and arguments', async () => {
  const parts = [
    delta({ tool_calls: [{ index: 0, id: 'call-a', function: { name: 'read_tab', arguments: '{"tab_' } }] }),
    delta({ tool_calls: [{ index: 1, id: 'call-b', function: { name: 'list_open_tabs', arguments: '{}' } }] }),
    delta({ tool_calls: [{ index: 0, function: { arguments: 'id":42}' } }] }),
    delta({}, 'tool_calls')
  ];
  const client = new OpenAIClient(async () => streamResponse(parts.map(event).join('')));
  const result = await client.complete(config, { stream: true });
  assert.equal(result.tool_calls[0].id, 'call-a');
  assert.deepEqual(JSON.parse(result.tool_calls[0].function.arguments), { tab_id: 42 });
  assert.equal(result.tool_calls[1].id, 'call-b');
});

test('JSON completion fallback works with a server that ignores stream', async () => {
  const client = new OpenAIClient(async () => Response.json({ choices: [{ message: { role: 'assistant', content: 'OK' } }] }));
  assert.equal((await client.complete(config, {})).content, 'OK');
});

test('truncated and filtered completions cannot produce successful text or executable tools', async () => {
  for (const finish_reason of ['length', 'content_filter']) {
    for (const value of [{ content: 'Partial answer' }, { tool_calls: [{ index: 0, id: 'call-a',
      type: 'function', function: { name: 'close_tabs', arguments: '{"tab_ids":[1]}' } }] }]) {
      for (const streaming of [false, true]) {
        const client = new OpenAIClient(async () => streaming
          ? streamResponse(event(delta(value)) + event(delta({}, finish_reason)) + 'data: [DONE]\n\n')
          : Response.json({ choices: [{ message: value, finish_reason }] }));
        await assert.rejects(client.complete(config, {}), /invalid or incomplete/);
      }
    }
  }
});

test('streamed tool calls require a completion reason even when DONE arrives', async () => {
  const client = new OpenAIClient(async () => streamResponse(event(delta({ tool_calls: [{
    index: 0, id: 'call-a', function: { name: 'read_tab', arguments: '{}' }
  }] })) + 'data: [DONE]\n\n'));
  await assert.rejects(client.complete(config, {}), /invalid or incomplete/);
});

test('additional choices are not merged into the selected answer', async () => {
  const client = new OpenAIClient(async () => streamResponse(
    event({ choices: [{ index: 1, delta: { content: 'Other answer' }, finish_reason: 'stop' }] }) +
    event({ choices: [{ index: 0, delta: { content: 'Selected answer' }, finish_reason: 'stop' }] }) +
    'data: [DONE]\n\n'));
  assert.equal((await client.complete(config, {})).content, 'Selected answer');
});

test('already cancelled requests never reach the endpoint', async () => {
  const controller = new AbortController();
  controller.abort();
  const client = new OpenAIClient(() => assert.fail('Cancelled request must not fetch'));
  await assert.rejects(client.complete(config, {}, { signal: controller.signal }), { name: 'AbortError' });
});

test('HTTP errors are sanitized; only explicit tool incompatibility allows fallback', async () => {
  for (const [status, text, unsupported] of [
    [400, 'tools is not supported secret', true], [401, 'secret invalid key', false],
    [429, 'secret quota exceeded', false], [400, 'tools schema invalid secret', false]
  ]) {
    const client = new OpenAIClient(async () => new Response(text, { status }));
    await assert.rejects(client.complete(config, {}), error => {
      assert.equal(error.toolsUnsupported, unsupported);
      assert.equal(error.status, status);
      assert.ok(!error.message.includes('secret'));
      return true;
    });
  }
});

test('truncated, malformed and empty completions fail instead of reporting done', async () => {
  for (const text of [event(delta({ content: 'partial' })), 'data: not-json\n\n', 'data: [DONE]\n\n']) {
    const client = new OpenAIClient(async () => streamResponse(text));
    await assert.rejects(client.complete(config, {}));
  }
});

test('cancellation and idle timeout abort the transport', async () => {
  const fetch = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
  const controller = new AbortController();
  const client = new OpenAIClient(fetch, 1000);
  const pending = client.complete(config, {}, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(new OpenAIClient(fetch, 5).complete(config, {}), /timed out/);
});

test('image capability errors are distinguished from invalid images, authentication and quota failures', async () => {
  const body = { messages: [{ role: 'user', content: [
    { type: 'text', text: 'Describe this picture.' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } }
  ] }] };
  for (const [status, message, unsupported] of [
    [400, 'This model does not support image input', true],
    [400, 'Invalid content type. image_url is only supported by certain models.', true],
    [422, 'This is a text-only model', true],
    [400, '当前模型不支持多模态输入', true],
    [400, "messages[0].content: expected a string, got an array", true],
    [400, 'Invalid image_url: malformed base64 data', false],
    [415, 'This image format is not supported', false],
    [400, 'The model does not support this image resolution', false],
    [413, 'Image too large', false],
    [401, 'Authentication failed for image model', false],
    [429, 'Image quota exceeded', false]
  ]) {
    const client = new OpenAIClient(async () => Response.json({ error: { message } }, { status }));
    await assert.rejects(client.complete(config, body), error => {
      assert.equal(error.imageUnsupported, unsupported, message);
      assert.equal(error.message.includes('does not support image input'), unsupported);
      return true;
    });
  }
});

test('streamed image capability errors use the same message; ordinary text errors are not reclassified', async () => {
  const text = event({ error: { message: 'Image input is not supported by this model' } });
  const client = new OpenAIClient(async () => streamResponse(text));
  await assert.rejects(client.complete(config, { messages: [{ role: 'user', content: [{ type: 'image_url' }] }] }),
    error => error.imageUnsupported && error.message === 'The current model does not support image input');
  await assert.rejects(client.complete(config, { messages: [{ role: 'user', content: 'Tell me about images' }] }),
    error => !error.imageUnsupported);
});
