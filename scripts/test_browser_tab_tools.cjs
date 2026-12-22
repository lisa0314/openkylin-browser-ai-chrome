const { createI18n } = require('./i18n_test_helpers.cjs');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

function setup(browser, allowed = true) {
  const tabs = new Map([
    [1, { id: 1, windowId: 10, title: '商品甲', url: 'https://example.com/a', active: true }],
    [2, { id: 2, windowId: 10, title: '商品乙', url: 'https://example.com/b', active: false }],
    [3, { id: 3, windowId: 10, title: '保留页', url: 'https://example.com/c' }],
    [4, { id: 4, windowId: 20, title: '其他窗口', url: 'https://example.com/d' }],
    [5, { id: 5, windowId: 10, title: '设置', url: 'about:preferences' }]
  ]);
  const messages = [], mutations = [], timers = new Map();
  let nextTab = 100, nextTimer = 0;
  const api = { runtime: {}, tabs: {} };
  const fail = (callback, message) => {
    api.runtime.lastError = { message }; callback(); delete api.runtime.lastError;
  };
  api.tabs.query = (query, cb) => cb([...tabs.values()].filter(t => t.windowId === query.windowId).map(t => ({ ...t })));
  api.tabs.get = (id, cb) => tabs.has(id) ? cb({ ...tabs.get(id) }) : fail(cb, 'No tab with id');
  api.tabs.create = (props, cb) => {
    const tab = { id: nextTab++, title: '新网页', ...props };
    tabs.set(tab.id, tab); mutations.push(['create', props]); cb({ ...tab });
  };
  api.tabs.update = (id, props, cb) => {
    mutations.push(['update', id]); Object.assign(tabs.get(id), props); cb({ ...tabs.get(id) });
  };
  api.tabs.reload = (id, cb) => { mutations.push(['reload', id]); cb(); };
  api.tabs.remove = (id, cb) => { mutations.push(['remove', id]); tabs.delete(id); cb(); };
  const defaultParent = browser === 'chrome' ? 'other-local' : 'unfiled_____';
  const bookmarkState = {
    granted: false, items: [], searches: [], folderReads: [],
    roots: [{ id: defaultParent, folderType: 'other', syncing: false }]
  };
  let nextBookmark = 1000;
  api.permissions = { contains: (request, cb) => cb(bookmarkState.granted) };
  api.bookmarks = {
    getChildren(parentId, cb) {
      if (!bookmarkState.granted) return fail(cb, 'Missing bookmarks permission');
      bookmarkState.folderReads.push(parentId);
      if (parentId === '0') return cb(bookmarkState.roots);
      if (!bookmarkState.roots.some(root => root.id === parentId) &&
          !bookmarkState.items.some(item => item.id === parentId && !item.url)) {
        return fail(cb, 'Folder not found');
      }
      cb(bookmarkState.items.filter(item => item.parentId === parentId));
    },
    search(query, cb) {
      if (!bookmarkState.granted) return fail(cb, 'Missing bookmarks permission');
      bookmarkState.searches.push(query);
      cb(bookmarkState.items.filter(item => item.url === query.url));
    },
    create(details, cb) {
      if (!bookmarkState.granted) return fail(cb, 'Missing bookmarks permission');
      const item = { id: String(++nextBookmark), parentId: defaultParent, type: details.url ? 'bookmark' : 'folder', ...details };
      bookmarkState.items.push(item); mutations.push(['bookmark', details]); cb(item);
    }
  };
  const ctx = vm.createContext({ L10n: createI18n(), URL, crypto: webcrypto,
    setTimeout(fn) { timers.set(++nextTimer, fn); return nextTimer; },
    clearTimeout(id) { timers.delete(id); }
  });
  const Class = vm.runInContext(readFileSync(join(__dirname, '..', browser, 'browser_tab_tools.js'), 'utf8') + '\nBrowserTabTools;', ctx);
  const tools = new Class(api);
  const port = { postMessage(message) { messages.push(message); } };
  tools.begin({ id: 'req', conversationId: 'chat', browserWindowId: 10, browserActionsAllowed: allowed }, port);
  let sequence = 0;
  const run = (name, args = {}, id = `call-${++sequence}`) => tools.execute({ name, args, id }, 'req');
  const confirm = async (approved, beforeDecision) => {
    for (let n = 0; n < 30 && !tools.confirmations.size; n++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(tools.confirmations.size, 1, 'Expected confirmation');
    const [confirmationId] = tools.confirmations.keys();
    beforeDecision?.();
    tools.decide(port, { id: 'req', confirmationId, approved });
  };
  return { tools, api, tabs, messages, mutations, timers, port, run, confirm, bookmarkState, defaultParent };
}

test('page controls use the active tab, require approval and recheck the target', async () => {
  const t = setup('firefox');
  const calls = [];
  const control = { id: 'control-1', label: 'Open menu' };
  t.api.tabs.sendMessage = (id, message, options, callback) => {
    assert.equal(id, 1);
    assert.equal(options.frameId, 0);
    calls.push(message.type);
    callback({ ok: true, controls: [control] });
  };
  await t.run('list_open_tabs');
  await assert.rejects(t.run('list_page_controls', { tab_id: 2 }), /切换/);
  const target = { tab_id: 1, control_id: control.id };
  await assert.rejects(t.run('click_page_control', target), /不可用/);
  await t.run('list_page_controls', { tab_id: 1 });

  const click = t.run('click_page_control', target);
  await t.confirm(true);
  assert.equal((await click).action, 'clicked');
  assert.equal(t.messages.find(message => message.action === 'click_page_control').control.label, control.label);
  assert.deepEqual(calls, ['list-page-controls', 'click-page-control']);

  const moved = t.run('click_page_control', target);
  const rejected = assert.rejects(moved, /切换/);
  await t.confirm(true, () => { t.tabs.get(1).active = false; });
  await rejected;
  assert.equal(calls.length, 2);
});

for (const browser of ['firefox', 'chrome']) {
  test(`${browser}: bookmark tool waits for permission and reports existing URLs without exposing bookmarks`, async () => {
    const t = setup(browser);
    assert.equal(t.tools.handles('bookmark_tab'), true);
    await t.run('list_open_tabs');
    const pending = t.run('bookmark_tab', { tab_id: 1 }, 'bookmark-1');
    assert.equal(t.run('bookmark_tab', { tab_id: 1 }, 'bookmark-1'), pending);
    for (let i = 0; i < 30 && !t.tools.confirmations.size; i++) await new Promise(resolve => setImmediate(resolve));
    const prompt = t.messages.find(message => message.type === 'browser-action-confirmation');
    assert.equal(prompt.action, 'bookmark_tab');
    assert.equal(prompt.tabs[0].url, 'https://example.com/a');
    t.tools.decide({}, { id: 'req', confirmationId: prompt.confirmationId, approved: true });
    assert.equal(t.tools.confirmations.size, 1);
    assert.equal(t.bookmarkState.searches.length, 0);
    t.bookmarkState.granted = true;
    await t.confirm(true);
    assert.equal((await pending).action, 'bookmarked');
    assert.equal(t.bookmarkState.items[0].title, t.tabs.get(1).title);
    const repeated = await t.run('bookmark_tab', { tab_id: 1 });
    assert.equal(repeated.action, 'already_bookmarked');
    assert.deepEqual(Object.keys(repeated).sort(), ['action', 'tab']);
    assert.equal(t.bookmarkState.items.length, 1);
    assert.equal(t.tools.confirmations.size, 0);
    assert.equal(t.timers.size, 0);
    assert.ok(t.bookmarkState.searches.every(query => query.url === 'https://example.com/a'));
  });

  test(`${browser}: bookmark cancellation, timeout and missing permission do not write`, async () => {
    for (const folderName of [undefined, '学习资料']) {
      for (const outcome of ['cancel', 'timeout', 'ungranted', 'stop', 'disconnect']) {
        const t = setup(browser);
        await t.run('list_open_tabs');
        const pending = t.run('bookmark_tab', { tab_id: 1, folder_name: folderName });
        const checked = outcome === 'ungranted' ? assert.rejects(pending, /未获得书签权限/) : pending;
        for (let i = 0; i < 30 && !t.tools.confirmations.size; i++) await new Promise(resolve => setImmediate(resolve));
        if (outcome === 'timeout') [...t.timers.values()][0]();
        else if (outcome === 'stop') t.tools.finish({ id: 'req' });
        else if (outcome === 'disconnect') t.tools.disconnect(t.port);
        else await t.confirm(outcome === 'ungranted');
        const result = await checked;
        if (outcome !== 'ungranted') assert.equal(result.cancelled, true);
        assert.equal(t.bookmarkState.items.length, 0);
        assert.equal(t.bookmarkState.searches.length, 0);
        assert.equal(t.bookmarkState.folderReads.length, 0);
        assert.equal(t.timers.size, 0);
        if (outcome === 'cancel' || outcome === 'timeout') {
          assert.equal((await t.run('bookmark_tab', { tab_id: 1 })).cancelled, true);
          assert.equal(t.tools.confirmations.size, 0);
        }
      }
    }
  });

  test(`${browser}: named bookmark creates a folder after permission and replays without duplicate writes`, async () => {
    const t = setup(browser);
    await t.run('list_open_tabs');
    const args = { tab_id: 1, folder_name: '  学习资料  ' };
    const pending = t.run('bookmark_tab', args, 'folder-call');
    for (let i = 0; i < 30 && !t.tools.confirmations.size; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(t.bookmarkState.folderReads.length, 0);
    assert.equal(t.messages.find(message => message.type === 'browser-action-confirmation').folderName, '学习资料');
    t.bookmarkState.granted = true;
    await t.confirm(true);
    const result = await pending;
    assert.equal(result.action, 'bookmarked');
    assert.equal(result.folder.title, '学习资料');
    assert.equal(result.folder.parentId, t.defaultParent);
    assert.equal(result.folder.created, true);
    const bookmark = t.bookmarkState.items.find(item => item.url);
    assert.equal(bookmark.parentId, result.folder.id);
    assert.equal(bookmark.url, 'https://example.com/a');
    assert.equal(t.run('bookmark_tab', args, 'folder-call'), pending);
    const repeated = await t.run('bookmark_tab', args);
    assert.equal(repeated.action, 'already_bookmarked');
    assert.equal(repeated.folder.created, false);
    assert.equal(t.bookmarkState.items.length, 2);
  });

  test(`${browser}: named destinations reuse exact direct children and deduplicate only within that folder`, async () => {
    const t = setup(browser);
    t.bookmarkState.granted = true;
    t.bookmarkState.items.push(
      { id: 'wanted', parentId: t.defaultParent, title: '学习资料', type: 'folder' },
      { id: 'elsewhere', parentId: 'toolbar_____', title: '学习资料', type: 'folder' },
      { id: 'partial', parentId: t.defaultParent, title: '学习资料备份', type: 'folder' },
      { id: 'same-title-page', parentId: t.defaultParent, title: '学习资料', url: 'https://example.com/a' },
      { id: 'private-page', parentId: 'elsewhere', title: 'Private bookmark', url: 'https://example.com/private' }
    );
    await t.run('list_open_tabs');
    const result = await t.run('bookmark_tab', { tab_id: 1, folder_name: '学习资料' });
    assert.equal(result.action, 'bookmarked');
    assert.equal(result.folder.id, 'wanted');
    assert.equal(result.folder.created, false);
    assert.equal(t.bookmarkState.items.at(-1).parentId, 'wanted');
    assert.equal(t.bookmarkState.items.length, 6);
    assert.equal(t.bookmarkState.searches.length, 0);
    assert.ok(!JSON.stringify(result).includes('private'));
    assert.equal((await t.run('bookmark_tab', { tab_id: 1, folder_name: '学习资料' })).action, 'already_bookmarked');
    // Legacy calls and explicit null keep the original global duplicate behavior.
    assert.equal((await t.run('bookmark_tab', { tab_id: 1, folder_name: null })).action, 'already_bookmarked');
    assert.equal(t.bookmarkState.items.length, 6);
  });

  test(`${browser}: ambiguous and read-only folders never receive bookmarks`, async () => {
    for (const kind of ['ambiguous', 'readonly']) {
      const t = setup(browser);
      t.bookmarkState.granted = true;
      t.bookmarkState.items.push({ id: 'one', parentId: t.defaultParent, title: '学习资料', type: 'folder',
        ...(kind === 'readonly' ? { unmodifiable: 'managed' } : {}) });
      if (kind === 'ambiguous') t.bookmarkState.items.push({ id: 'two', parentId: t.defaultParent, title: '学习资料', type: 'folder' });
      await t.run('list_open_tabs');
      await assert.rejects(t.run('bookmark_tab', { tab_id: 1, folder_name: '学习资料' }), /多个|只读/);
      assert.equal(t.mutations.length, 0);
    }
  });

  test(`${browser}: invalid folder names are rejected before permission or bookmark access`, async () => {
    const t = setup(browser);
    await t.run('list_open_tabs');
    for (const name of ['', '  ', 123, {}, 'a\nb', 'a\u0000b', '字'.repeat(121)]) {
      await assert.rejects(t.run('bookmark_tab', { tab_id: 1, folder_name: name }), /名称/);
    }
    assert.equal(t.tools.confirmations.size, 0);
    assert.equal(t.bookmarkState.folderReads.length, 0);
    assert.equal(t.mutations.length, 0);
  });

  test(`${browser}: concurrent requests create only one folder and one bookmark`, async () => {
    const t = setup(browser);
    t.bookmarkState.granted = true;
    t.tools.begin({ id: 'other', conversationId: 'other-chat', browserWindowId: 10, browserActionsAllowed: true }, t.port);
    await t.run('list_open_tabs');
    await t.tools.execute({ id: 'list-other', name: 'list_open_tabs', args: {} }, 'other');
    const args = { tab_id: 1, folder_name: '学习资料' };
    const results = await Promise.all([
      t.run('bookmark_tab', args),
      t.tools.execute({ id: 'bookmark-other', name: 'bookmark_tab', args }, 'other')
    ]);
    assert.deepEqual(results.map(result => result.action).sort(), ['already_bookmarked', 'bookmarked']);
    assert.equal(t.bookmarkState.items.length, 2);
    assert.equal(results.filter(result => result.folder.created).length, 1);
  });

  test(`${browser}: folder lookup and creation failures never fall back to saving elsewhere`, async () => {
    for (const phase of ['lookup', 'create', 'stop-before-create', 'navigate-before-create']) {
      const t = setup(browser);
      t.bookmarkState.granted = true;
      await t.run('list_open_tabs');
      if (phase === 'stop-before-create' || phase === 'navigate-before-create') {
        const getChildren = t.api.bookmarks.getChildren;
        t.api.bookmarks.getChildren = (parentId, cb) => {
          if (parentId === '0') return getChildren(parentId, cb);
          if (phase === 'stop-before-create') t.tools.finish({ id: 'req' });
          else t.tabs.get(1).url = 'https://example.com/changed';
          cb([]);
        };
      } else {
        t.api.bookmarks[phase === 'lookup' ? 'getChildren' : 'create'] = (args, cb) => {
          t.api.runtime.lastError = { message: 'Folder API failed' }; cb(); delete t.api.runtime.lastError;
        };
      }
      await assert.rejects(t.run('bookmark_tab', { tab_id: 1, folder_name: '学习资料' }), /Folder API failed|已结束|已跳转/);
      assert.equal(t.mutations.length, 0);
      assert.equal(t.bookmarkState.items.length, 0);
    }
  });

  test(`${browser}: a failed save reports the newly created folder without claiming the page was saved`, async () => {
    for (const failure of ['save', 'stop', 'navigate']) {
      const t = setup(browser);
      t.bookmarkState.granted = true;
      await t.run('list_open_tabs');
      const create = t.api.bookmarks.create;
      t.api.bookmarks.create = (details, cb) => {
        if (details.url) {
          t.api.runtime.lastError = { message: 'Disk full' }; cb(); delete t.api.runtime.lastError;
        } else create(details, folder => {
          if (failure === 'stop') t.tools.finish({ id: 'req' });
          if (failure === 'navigate') t.tabs.get(1).url = 'https://example.com/changed';
          cb(folder);
        });
      };
      await assert.rejects(t.run('bookmark_tab', { tab_id: 1, folder_name: '学习资料' }), /已.*创建收藏夹.*但网页未收藏/);
      assert.equal(t.bookmarkState.items.length, 1);
      assert.equal(t.bookmarkState.items[0].type, 'folder');
      assert.ok(!t.messages.some(message => message.result?.action === 'bookmarked'));
    }
  });

  test(`${browser}: bookmark targets must be authorized and remain in the same window and document`, async () => {
    const denied = setup(browser, false);
    await denied.run('list_open_tabs');
    await assert.rejects(denied.run('bookmark_tab', { tab_id: 1 }), /不允许修改/);
    const t = setup(browser);
    await assert.rejects(t.run('bookmark_tab', { tab_id: 1 }), /先列出网页/);
    await t.run('list_open_tabs');
    for (const id of [4, 5, '1']) await assert.rejects(t.run('bookmark_tab', { tab_id: id }), /ID/);
    for (const patch of [{ url: 'https://example.com/changed' }, { windowId: 20 }, { pendingUrl: 'https://example.com/next' }]) {
      const moved = setup(browser);
      await moved.run('list_open_tabs');
      const checked = assert.rejects(moved.run('bookmark_tab', { tab_id: 1 }), /已跳转或移至其他窗口/);
      for (let i = 0; i < 30 && !moved.tools.confirmations.size; i++) await new Promise(resolve => setImmediate(resolve));
      Object.assign(moved.tabs.get(1), patch);
      moved.bookmarkState.granted = true;
      await moved.confirm(true);
      await checked;
      assert.equal(moved.bookmarkState.items.length, 0);
    }
  });

  test(`${browser}: bookmark search/create is serialized across requests`, async () => {
    const t = setup(browser);
    t.bookmarkState.granted = true;
    t.tools.begin({ id: 'other', conversationId: 'other-chat', browserWindowId: 10, browserActionsAllowed: true }, t.port);
    await t.run('list_open_tabs');
    await t.tools.execute({ id: 'list-other', name: 'list_open_tabs', args: {} }, 'other');
    const results = await Promise.all([
      t.run('bookmark_tab', { tab_id: 1 }),
      t.tools.execute({ id: 'bookmark-other', name: 'bookmark_tab', args: { tab_id: 1 } }, 'other')
    ]);
    assert.deepEqual(results.map(result => result.action).sort(), ['already_bookmarked', 'bookmarked']);
    assert.equal(t.bookmarkState.items.length, 1);
  });

  test(`${browser}: bookmark errors and stopping during search never claim success`, async () => {
    for (const failure of ['search', 'create', 'stop']) {
      const t = setup(browser);
      t.bookmarkState.granted = true;
      await t.run('list_open_tabs');
      if (failure === 'stop') t.api.bookmarks.search = (query, cb) => { t.tools.finish({ id: 'req' }); cb([]); };
      else t.api.bookmarks[failure] = (args, cb) => {
        t.api.runtime.lastError = { message: 'Bookmark API failed' }; cb(); delete t.api.runtime.lastError;
      };
      await assert.rejects(t.run('bookmark_tab', { tab_id: 1 }), /已结束|Bookmark API failed/);
      assert.equal(t.bookmarkState.items.length, 0);
      assert.ok(!t.messages.some(message => message.result?.action === 'bookmarked'));
    }
  });

  test(`${browser}: loading tabs with only pendingUrl can be listed and switched`, async () => {
    const t = setup(browser);
    Object.assign(t.tabs.get(1), { url: '', pendingUrl: 'https://example.com/loading', status: 'loading' });
    const result = await t.run('list_open_tabs');
    const tab = result.tabs.find(tab => tab.id === 1);
    assert.equal(tab.url, 'https://example.com/loading');
    assert.equal(tab.loading, true);
    assert.match(tab.title, /正在打开/);
    await t.run('switch_tab', { tab_id: 1 });
    assert.equal(t.mutations[0][0], 'update');
  });

  test(`${browser}: tab inventory and actions remain in the originating window`, async () => {
    const t = setup(browser);
    const result = await t.run('list_open_tabs');
    assert.deepEqual(Array.from(result.tabs, tab => tab.id), [1, 2, 3]);
    await t.run('switch_tab', { tab_id: 2 });
    assert.equal(t.tabs.get(2).active, true);
    assert.equal((await t.run('reload_tab', { tab_id: 1 })).action, 'reload_requested');
    await assert.rejects(t.run('switch_tab', { tab_id: 4 }), /list_open_tabs/);
    await assert.rejects(t.run('switch_tab', { tab_id: '2' }), /ID/);
    await assert.rejects(t.run('switch_tab', { tab_id: 5 }), /ID/);
    assert.equal(t.messages.filter(m => m.type === 'browser-action-result').length, 5);
  });

  test(`${browser}: open accepts only HTTP(S) URLs and repeated call IDs do not duplicate tabs`, async () => {
    const t = setup(browser);
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'about:preferences', 'data:text/html,test', 'https://user:secret@example.com/']) {
      await assert.rejects(t.run('open_tab', { url }));
    }
    const call = t.run('open_tab', { url: 'https://example.com/new' }, 'same-call');
    const replay = t.run('open_tab', { url: 'https://example.com/new' }, 'same-call');
    assert.equal(call, replay);
    const result = await call;
    assert.equal(result.action, 'opened');
    assert.equal(t.mutations.length, 1);
    assert.equal(t.mutations[0][1].windowId, 10);
  });

  test(`${browser}: page analysis requests cannot mutate tabs`, async () => {
    const t = setup(browser, false);
    await t.run('list_open_tabs');
    for (const [name, args] of [['open_tab', { url: 'https://example.com' }], ['switch_tab', { tab_id: 1 }], ['reload_tab', { tab_id: 1 }], ['close_tabs', { tab_ids: [1] }]]) {
      await assert.rejects(t.run(name, args), /不允许修改标签页/);
    }
    assert.equal(t.mutations.length, 0);
  });

  test(`${browser}: batch close waits for the owning sidebar's confirmation`, async () => {
    const t = setup(browser);
    await t.run('list_open_tabs');
    const result = t.run('close_tabs', { tab_ids: [1, 2] });
    for (let i = 0; i < 20 && !t.tools.confirmations.size; i++) await new Promise(resolve => setImmediate(resolve));
    const [confirmationId] = t.tools.confirmations.keys();
    t.tools.decide({}, { id: 'req', confirmationId, approved: true });
    t.tools.decide(t.port, { id: 'wrong-request', confirmationId, approved: true });
    assert.equal(t.mutations.length, 0);
    assert.equal(t.tools.confirmations.size, 1);
    await t.confirm(true);
    assert.deepEqual(Array.from((await result).closed, tab => tab.id), [1, 2]);
    assert.equal(t.tabs.has(3), true);
    assert.equal(t.tabs.has(4), true);
    assert.equal(t.timers.size, 0);
  });

  test(`${browser}: cancel and confirmation timeout block further mutations in the request`, async () => {
    for (const mode of ['cancel', 'timeout']) {
      const t = setup(browser);
      await t.run('list_open_tabs');
      const result = t.run('close_tabs', { tab_ids: [1] });
      if (mode === 'cancel') await t.confirm(false);
      else {
        for (let i = 0; i < 20 && !t.timers.size; i++) await new Promise(resolve => setImmediate(resolve));
        [...t.timers.values()][0]();
      }
      assert.equal((await result).cancelled, true);
      assert.equal((await t.run('open_tab', { url: 'https://example.com' })).cancelled, true);
      assert.equal(t.mutations.length, 0);
      assert.equal(t.timers.size, 0);
    }
  });

  test(`${browser}: stopped or disconnected requests cannot execute pending confirmations`, async () => {
    for (const mode of ['stop', 'disconnect']) {
      const t = setup(browser);
      await t.run('list_open_tabs');
      const pending = t.run('close_tabs', { tab_ids: [1] });
      for (let i = 0; i < 20 && !t.tools.confirmations.size; i++) await new Promise(resolve => setImmediate(resolve));
      if (mode === 'stop') t.tools.finish({ id: 'req' });
      else t.tools.disconnect(t.port);
      assert.equal((await pending).cancelled, true);
      assert.equal(t.mutations.length, 0);
      assert.equal(t.timers.size, 0);
      await assert.rejects(t.run('open_tab', { url: 'https://example.com' }), /找不到/);
    }
  });

  test(`${browser}: navigation or moving a target after confirmation invalidates the operation`, async () => {
    for (const patch of [{ url: 'https://example.com/changed' }, { windowId: 20 }, { pendingUrl: 'https://example.com/next' }]) {
      const t = setup(browser);
      await t.run('list_open_tabs');
      const pending = t.run('close_tabs', { tab_ids: [1] });
      const rejected = assert.rejects(pending, /已跳转或移至其他窗口/);
      for (let i = 0; i < 20 && !t.tools.confirmations.size; i++) await new Promise(resolve => setImmediate(resolve));
      Object.assign(t.tabs.get(1), patch);
      await t.confirm(true);
      await rejected;
      assert.equal(t.mutations.length, 0);
    }
  });

  test(`${browser}: closing a whole window is refused and partial failures report actual closed tabs`, async () => {
    const t = setup(browser);
    t.tabs.delete(5);
    await t.run('list_open_tabs');
    const all = t.run('close_tabs', { tab_ids: [1, 2, 3] });
    const rejected = assert.rejects(all, /至少保留一个/);
    await t.confirm(true); await rejected;
    const remove = t.api.tabs.remove;
    t.api.tabs.remove = (id, cb) => {
      if (id === 2) {
        t.api.runtime.lastError = { message: 'Cannot close tab' }; cb(); delete t.api.runtime.lastError;
      } else remove(id, cb);
    };
    const partial = t.run('close_tabs', { tab_ids: [1, 2] });
    await t.confirm(true);
    const result = await partial;
    assert.deepEqual(Array.from(result.closed, tab => tab.id), [1]);
    assert.equal(result.failed.id, 2);
    assert.equal(t.tabs.has(2), true);
  });

  test(`${browser}: missing window, stale IDs and invalid close arguments cause no mutation`, async () => {
    const t = setup(browser);
    await assert.rejects(t.run('reload_tab', { tab_id: 1 }), /先列出网页/);
    await t.run('list_open_tabs');
    for (const tab_ids of [[], [1, 1], ['1'], Array.from({ length: 21 }, (_, i) => i)]) {
      await assert.rejects(t.run('close_tabs', { tab_ids }), /1 至 20/);
    }
    t.tabs.delete(1);
    await assert.rejects(t.run('reload_tab', { tab_id: 1 }), /No tab/);
    t.tools.begin({ id: 'req', conversationId: 'chat', browserWindowId: null, browserActionsAllowed: true }, t.port);
    await assert.rejects(t.run('open_tab', { url: 'https://example.com' }), /所属窗口/);
    assert.equal(t.mutations.length, 0);
  });
}

test('chrome: modern Other Bookmarks roots reuse account folders and detect duplicate names across devices', async () => {
  const t = setup('chrome');
  t.bookmarkState.granted = true;
  t.bookmarkState.roots.unshift({ id: 'other-account', folderType: 'other', syncing: true });
  t.bookmarkState.items.push({ id: 'cloud-folder', parentId: 'other-account', title: '资料' });
  await t.run('list_open_tabs');
  const args = { tab_id: 1, folder_name: '资料' };

  const saved = await t.run('bookmark_tab', args);
  assert.equal(saved.folder.parentId, 'other-account');
  assert.equal(saved.folder.created, false);

  const local = await t.run('bookmark_tab', { ...args, folder_name: '新资料' });
  assert.equal(local.folder.parentId, t.defaultParent);
  assert.equal(local.folder.created, true);

  t.bookmarkState.items.push({ id: 'local-folder', parentId: t.defaultParent, title: '资料' });
  const writes = t.mutations.length;
  await assert.rejects(t.run('bookmark_tab', args), /多个/);
  assert.equal(t.mutations.length, writes);
});

test('chrome: older versions find Other Bookmarks by its permanent ID', async () => {
  const t = setup('chrome');
  t.bookmarkState.granted = true;
  t.bookmarkState.roots = [{ id: '1' }, { id: '2' }];
  await t.run('list_open_tabs');
  const result = await t.run('bookmark_tab', { tab_id: 1, folder_name: '资料' });
  assert.equal(result.folder.parentId, '2');
  assert.equal(result.folder.created, true);
});
