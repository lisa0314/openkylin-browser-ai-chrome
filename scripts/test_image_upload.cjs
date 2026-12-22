const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { createI18n } = require('./i18n_test_helpers.cjs');
const source = readFileSync(join(__dirname, '../firefox/popup.js'), 'utf8');
const image = { mimeType: 'image/png', base64: 'aGVsbG8=' };

function setup() {
  let submit;
  const errors = [], sent = [];
  const ctx = vm.createContext({
    L10n: createI18n('en'), currentRequest: null, pendingImageContext: null,
    imageSelectionVersion: 0, inputEl: { value: '' },
    readFileAsDataUrl: async () => 'data:image/png;base64,aGVsbG8=',
    renderImageAttachment() {}, focusMessageInput() {}, setStatus() {},
    appendError(message) { errors.push(message); },
    sendToNative() { assert.fail('Selecting an image must not send a request'); },
    formEl: { addEventListener(type, fn) { submit = fn; } },
    ensureModelAvailable: () => true,
    getActiveConversation: () => ({ id: 'chat-1', mode: 'normal' }),
    buildPageQuestionPrompt: (context, text) => `PAGE ${context.text} QUESTION ${text}`,
    startChat(text, options) { sent.push({ text, options }); return 'req-1'; }
  });
  for (const name of ['parseImageDataUrl', 'clearImageAttachment', 'attachImageFile']) {
    const code = source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
    vm.runInContext(code, ctx);
  }
  const start = source.indexOf('formEl.addEventListener("submit"');
  const end = source.indexOf('inputEl.addEventListener("compositionstart"', start);
  vm.runInContext(source.slice(start, end), ctx);
  return { ctx, sent, errors, submit: () => submit({ preventDefault() {} }) };
}

test('selecting an image only prepares it locally; submission sends the original with the question', async () => {
  const t = setup();
  await t.ctx.attachImageFile({ name: 'photo.png', type: 'image/png', size: 100 });
  assert.equal(t.ctx.pendingImageContext.status, 'ready');
  assert.equal(t.sent.length, 0);
  t.ctx.inputEl.value = 'What color is this?';
  t.submit();
  assert.equal(t.sent.length, 1);
  assert.equal(t.sent[0].options.nativeText, 'What color is this?');
  assert.deepEqual(JSON.parse(JSON.stringify(t.sent[0].options.image)), image);
  assert.match(t.sent[0].text, /photo.png/);
  assert.equal(t.ctx.pendingImageContext, null);
});

test('image-only messages get a description prompt and page-mode images keep the page context', async () => {
  const t = setup();
  await t.ctx.attachImageFile({ name: 'photo.png', type: 'image/png', size: 100 });
  t.submit();
  assert.equal(t.sent[0].options.nativeText, 'Please describe this image.');
  t.ctx.getActiveConversation = () => ({ id: 'chat-1', mode: 'page', pageContext: { text: 'article', url: 'https://example.com' } });
  await t.ctx.attachImageFile({ name: 'photo.png', type: 'image/png', size: 100 });
  t.ctx.inputEl.value = 'Compare this with the page';
  t.submit();
  assert.match(t.sent[1].options.nativeText, /PAGE article QUESTION Compare this with the page/);
  assert.equal(t.sent[1].options.messageMeta.pageUrl, 'https://example.com');
});

test('removed or superseded image reads cannot replace the active attachment', async () => {
  const t = setup();
  let release;
  t.ctx.readFileAsDataUrl = () => new Promise(resolve => { release = resolve; });
  const pending = t.ctx.attachImageFile({ name: 'old.png', type: 'image/png', size: 100 });
  t.submit();
  assert.equal(t.sent.length, 0);
  t.ctx.clearImageAttachment();
  release('data:image/png;base64,aGVsbG8=');
  await pending;
  assert.equal(t.ctx.pendingImageContext, null);
});

test('unsupported file types and oversize images fail locally without requests', async () => {
  const t = setup();
  for (const file of [{ type: 'image/svg+xml', size: 100 }, { type: 'image/png', size: 6 * 1024 * 1024 }]) {
    await t.ctx.attachImageFile(file);
    assert.equal(t.ctx.pendingImageContext, null);
  }
  assert.equal(t.errors.length, 2);
  assert.equal(t.sent.length, 0);
});
