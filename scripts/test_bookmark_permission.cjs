const { createI18n } = require('./i18n_test_helpers.cjs');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

function setup() {
  const source = readFileSync(join(__dirname, '../firefox/popup.js'), 'utf8');
  const names = ['closeBrowserActionConfirmation', 'decideBrowserAction', 'confirmBrowserAction', 'handleBrowserActionMessage'];
  const functions = names.map(name => source.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0]).join('\n');
  const element = () => ({ children: [], textContent: '',
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.children.push(child); },
    replaceChildren() { this.children = []; }
  });
  const requests = [], decisions = [], messages = [];
  let callback;
  const ctx = vm.createContext({ L10n: createI18n(),
    currentRequest: { id: 'req', conversationId: 'chat' },
    browserActionConfirmation: null,
    browserActionDialogEl: { open: false, showModal() { this.open = true; }, close() { this.open = false; } },
    browserActionTitleEl: element(), browserActionDescriptionEl: element(), browserActionListEl: element(),
    confirmBrowserActionButton: { disabled: false, textContent: '' },
    document: { createElement: element },
    clearResponseTimeout() {}, startResponseTimeout() {}, renderPendingAssistant() {}, setStatus() {},
    sendToNative(message) { decisions.push(message); },
    addMessageToConversation(...args) { messages.push(args); },
    chrome: { runtime: {}, permissions: {
      request(permission, cb) { requests.push(permission); callback = cb; }
    } }
  });
  vm.runInContext(functions, ctx);
  const show = (action = 'bookmark_tab', confirmationId = 'confirm-1') => ctx.handleBrowserActionMessage({
    type: 'browser-action-confirmation', id: 'req', confirmationId, action,
    tabs: [{ id: 1, title: '网页', url: 'https://example.com/' }]
  });
  return { ctx, show, requests, decisions, messages, respond(granted) { callback(granted); } };
}

test('bookmark permission is requested synchronously on click, never on a tool notification', () => {
  const t = setup();
  t.show();
  assert.equal(t.requests.length, 0);
  assert.equal(t.ctx.browserActionDialogEl.open, true);
  assert.equal(t.ctx.confirmBrowserActionButton.textContent, '授权并收藏');
  t.ctx.confirmBrowserAction();
  assert.equal(t.requests.length, 1);
  assert.deepEqual(Array.from(t.requests[0].permissions), ['bookmarks']);
  assert.equal(t.decisions.length, 0);
  t.ctx.confirmBrowserAction();
  assert.equal(t.requests.length, 1);
  t.respond(true);
  assert.equal(t.decisions[0].approved, true);
  assert.equal(t.ctx.browserActionDialogEl.open, false);
});

test('denied permissions and API errors decline the pending bookmark', () => {
  for (const fail of [false, true]) {
    const t = setup();
    t.show();
    t.ctx.confirmBrowserAction();
    if (fail) t.ctx.chrome.runtime.lastError = { message: 'Permission request failed' };
    t.respond(fail);
    assert.equal(t.decisions[0].approved, false);
    assert.equal(t.ctx.browserActionDialogEl.open, false);
  }
});

test('late permission grants cannot approve a cancelled or replaced request', () => {
  const t = setup();
  t.show();
  t.ctx.confirmBrowserAction();
  t.ctx.handleBrowserActionMessage({ type: 'browser-action-confirmation-closed', id: 'req', confirmationId: 'confirm-1' });
  t.show('close_tabs', 'confirm-2');
  t.respond(true);
  assert.equal(t.decisions.length, 0);
  assert.equal(t.ctx.browserActionConfirmation.confirmationId, 'confirm-2');
  assert.equal(t.ctx.confirmBrowserActionButton.disabled, false);
  assert.equal(t.ctx.confirmBrowserActionButton.textContent, '确认关闭');
  t.ctx.confirmBrowserAction();
  assert.equal(t.decisions[0].confirmationId, 'confirm-2');
  assert.equal(t.requests.length, 1);
});

test('bookmark results distinguish newly saved and already saved pages', () => {
  const t = setup();
  for (const action of ['bookmarked', 'already_bookmarked']) {
    t.ctx.handleBrowserActionMessage({ type: 'browser-action-result', id: 'req',
      result: { action, tab: { title: '网页', url: 'https://example.com/' } } });
  }
  assert.match(t.messages[0][2], /已收藏：网页/);
  assert.match(t.messages[1][2], /无需重复添加/);
});

test('bookmark tool registration matches the optional permission and tab-based API', () => {
  const manifest = JSON.parse(readFileSync(join(__dirname, '../firefox/manifest.json'), 'utf8'));
  assert.ok(manifest.optional_permissions.includes('bookmarks'));
  assert.ok(!manifest.permissions.includes('bookmarks'));
  const { CLOUD_TOOLS } = require('../firefox/cloud_tools.js');
  const schema = CLOUD_TOOLS.find(tool => tool.function.name === 'bookmark_tab').function;
  assert.equal(schema.name, 'bookmark_tab');
  assert.deepEqual(schema.parameters.required, ['tab_id', 'folder_name']);
  assert.deepEqual(Object.keys(schema.parameters.properties), ['tab_id', 'folder_name']);
  assert.deepEqual(schema.parameters.properties.folder_name.type, ['string', 'null']);
});

test('folder permission prompt and success messages show the destination and distinguish reuse', () => {
  const t = setup();
  t.ctx.handleBrowserActionMessage({
    type: 'browser-action-confirmation', id: 'req', confirmationId: 'folder-confirm', action: 'bookmark_tab',
    folderName: '学习资料', tabs: [{ id: 1, title: '网页', url: 'https://example.com/' }]
  });
  assert.match(t.ctx.browserActionDescriptionEl.textContent, /其他书签 \/ 学习资料/);
  assert.equal(t.requests.length, 0);
  for (const [action, created] of [['bookmarked', true], ['bookmarked', false], ['already_bookmarked', false]]) {
    t.ctx.handleBrowserActionMessage({ type: 'browser-action-result', id: 'req', result: {
      action, tab: { title: '网页', url: 'https://example.com/' }, folder: { title: '学习资料', created }
    } });
  }
  assert.match(t.messages[0][2], /已新建收藏夹：其他书签 \/ 学习资料/);
  assert.match(t.messages[0][2], /已收藏到/);
  assert.doesNotMatch(t.messages[1][2], /已新建/);
  assert.match(t.messages[2][2], /学习资料.*无需重复添加/);
});
