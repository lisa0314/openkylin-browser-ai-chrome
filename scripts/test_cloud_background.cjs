const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createI18n } = require('./i18n_test_helpers.cjs');

function background(options = {}) {
  let onMessage, onConnect;
  const data = {};
  const api = {
    runtime: { id: 'extension-id', getURL: name => `moz-extension://test/${name}`,
      onMessage: { addListener(fn) { onMessage = fn; } },
      onConnect: { addListener(fn) { onConnect = fn; } },
      onInstalled: { addListener() {} } },
    storage: { local: {
      get(key, cb) { cb(structuredClone(data)); },
      set(value, cb) { Object.assign(data, structuredClone(value)); cb(); },
      remove(key, cb) { delete data[key]; cb(); }
    } }
  };
  const queries = [], reads = [];
  let activeTab = options.tab || { id: 3, windowId: 7, url: 'https://docs.qq.com/doc/Test', title: 'Test document' };
  let connected = false;
  api.windows = { get(id, cb) { cb(id === 7 ? { id, incognito: Boolean(options.private) } : null); } };
  api.tabs = {
    query(query, cb) { queries.push(query); cb([activeTab]); },
    sendMessage(id, message, opts, cb) { reads.push(message); cb({ ok: true, title: 'Article', text: 'Ordinary body', url: activeTab.url }); }
  };
  const TencentDocs = {
    parsePage(url) { return url.startsWith('https://docs.qq.com/doc/') ? { url: url.split('?')[0] } : null; },
    async connect() { connected = true; },
    async readPage(page) {
      reads.push(page);
      if (options.read) return options.read();
      if (options.requiresAuth && !connected) throw new Error('tencent_auth_required');
      return { text: 'Tencent document body', truncated: false };
    }
  };
  const context = vm.createContext({ TencentDocs, chrome: api, L10n: createI18n('en'), console: { warn() {} },
    URL, crypto, AbortController, DOMException, TextDecoder, setTimeout, clearTimeout,
    fetch: async () => Response.json({ choices: [{ message: { role: 'assistant', content: 'OK' } }] }) });
  for (const name of ['browser_tab_tools.js', 'model_store.js', 'openai_client.js', 'cloud_tools.js', 'cloud_backend.js', 'background.js']) {
    vm.runInContext(readFileSync(join(__dirname, '../firefox', name), 'utf8'), context);
  }
  return { onMessage, onConnect, api, data, queries, reads, setTab(tab) { activeTab = tab; } };
}

test('credential settings API rejects content scripts and unrelated extension pages', () => {
  const t = background();
  for (const sender of [
    { id: t.api.runtime.id, url: 'https://example.com', tab: { id: 1 } },
    { id: 'other-extension', url: t.api.runtime.getURL('popup.html') },
    { id: t.api.runtime.id, url: t.api.runtime.getURL('privacy.html') }
  ]) {
    for (const type of ['model-settings-list', 'model-settings-save', 'model-settings-test', 'model-settings-delete']) {
      assert.equal(t.onMessage({ type }, sender, () => assert.fail('Must not respond with credentials')), false);
    }
  }
});

test('trusted settings save broadcasts only public metadata and handles connection tests', async () => {
  const t = background();
  const messages = [];
  t.onConnect({ name: 'sidepanel', sender: { url: t.api.runtime.getURL('popup.html') },
    postMessage(message) { messages.push(message); }, onMessage: { addListener() {} }, onDisconnect: { addListener() {} } });
  const sender = { id: t.api.runtime.id, url: t.api.runtime.getURL('popup.html') };
  const request = message => new Promise(resolve => assert.equal(t.onMessage(message, sender, resolve), true));
  const model = { model: 'test-model', endpoint: 'https://example.com/v1/chat/completions', apiKey: 'secret' };
  assert.equal((await request({ type: 'model-settings-save', model })).ok, true);
  assert.equal(messages.at(-1).type, 'models');
  assert.ok(!JSON.stringify(messages).includes('secret'));
  assert.equal((await request({ type: 'model-settings-test', model })).ok, true);
  const result = await request({ type: 'model-settings-list' });
  assert.equal(result.models[0].apiKey, 'secret');
});


function sidebarRequest(t, message) {
  return new Promise(resolve => assert.equal(t.onMessage({ windowId: 7, ...message },
    { id: t.api.runtime.id, url: t.api.runtime.getURL('popup.html') }, resolve), true));
}

test('Tencent page reading is scoped to the sidebar window and resumes after authorization', async () => {
  const t = background({ requiresAuth: true });
  const first = await sidebarRequest(t, { type: 'get-page-content' });
  assert.equal(first.errorCode, 'tencent_auth_required');
  assert.equal(first.tencentTarget.tabId, 3);
  assert.equal((await sidebarRequest(t, { type: 'tencent-connect' })).ok, true);
  const result = await sidebarRequest(t, { type: 'get-page-content', tencentTarget: first.tencentTarget });
  assert.equal(result.text, 'Tencent document body');
  assert.equal(result.source, 'tencent');
  assert.ok(t.queries.every(query => query.windowId === 7 && !query.lastFocusedWindow));
  assert.ok(!t.reads.some(read => read.type === 'extract-page-content'));
});

test('Tencent OAuth and page content cannot be requested by web pages or unrelated extension pages', () => {
  const t = background();
  for (const sender of [
    { id: t.api.runtime.id, url: 'https://example.com', tab: { id: 1 } },
    { id: 'other-extension', url: t.api.runtime.getURL('popup.html') },
    { id: t.api.runtime.id, url: t.api.runtime.getURL('privacy.html') },
    { id: t.api.runtime.id, url: t.api.runtime.getURL('popup.html'), tab: { id: 1 } }
  ]) {
    for (const type of ['tencent-connect', 'get-page-content']) {
      assert.equal(t.onMessage({ type, windowId: 7 }, sender, () => assert.fail('Unauthorized response')), false);
    }
  }
  assert.equal(t.reads.length, 0);
});

test('page changes during Tencent authorization or reading never return the wrong document', async () => {
  const t = background({ requiresAuth: true });
  const first = await sidebarRequest(t, { type: 'get-page-content' });
  await sidebarRequest(t, { type: 'tencent-connect' });
  t.setTab({ id: 4, windowId: 7, url: 'https://docs.qq.com/doc/Other' });
  const retry = await sidebarRequest(t, { type: 'get-page-content', tencentTarget: first.tencentTarget });
  assert.equal(retry.errorCode, 'tencent_page_changed');
  assert.equal(t.reads.length, 1);
  let release;
  const delayed = background({ read: () => new Promise(resolve => { release = resolve; }) });
  const result = sidebarRequest(delayed, { type: 'get-page-content' });
  while (!release) await new Promise(resolve => setImmediate(resolve));
  delayed.setTab({ id: 3, windowId: 7, url: 'https://docs.qq.com/doc/Other' });
  release({ text: 'Late result' });
  assert.equal((await result).errorCode, 'tencent_page_changed');
});

test('Tencent failures remain actionable and never fall back to the editor DOM', async () => {
  const t = background({ read: async () => { throw Object.assign(new Error('tencent_unavailable'),
    { stage: 'tencent_stage_register', reason: 'tencent_network' }); } });
  const result = await sidebarRequest(t, { type: 'get-page-content' });
  assert.equal(result.ok, false);
  assert.match(result.error, /register|registration/i);
  assert.ok(!t.reads.some(read => read.type === 'extract-page-content'));
  for (const state of [{ private: true }, {}]) {
    const blocked = background(state);
    const windowId = state.private ? 7 : 99;
    assert.equal((await sidebarRequest(blocked, { type: 'tencent-connect', windowId })).ok, false);
    assert.equal((await sidebarRequest(blocked, { type: 'get-page-content', windowId })).ok, false);
    assert.equal(blocked.reads.length, 0);
  }
});

test('ordinary web pages retain DOM extraction in the sidebar window', async () => {
  const t = background({ tab: { id: 3, windowId: 7, url: 'https://example.com/article' } });
  const result = await sidebarRequest(t, { type: 'get-page-content' });
  assert.equal(result.text, 'Ordinary body');
  assert.equal(t.reads[0].type, 'extract-page-content');
});
