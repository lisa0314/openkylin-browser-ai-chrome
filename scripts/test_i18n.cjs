const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { createI18n } = require('./i18n_test_helpers.cjs');
const root = join(__dirname, '..', 'firefox');
const catalog = locale => JSON.parse(readFileSync(join(root, '_locales', locale, 'messages.json'), 'utf8'));

test('English and Chinese catalogs cover all UI keys and preserve substitutions', () => {
  const en = catalog('en');
  for (const locale of ['zh_CN', 'zh_TW']) {
    const zh = catalog(locale);
    assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
    for (const key of Object.keys(en)) {
      assert.deepEqual(en[key].placeholders || {}, zh[key].placeholders || {}, key);
      assert.ok(en[key].message.trim(), key);
      assert.ok(!/\p{Script=Han}/u.test(en[key].message), key);
    }
  }
  for (const file of ['popup.js', 'model_settings.js', 'model_store.js', 'openai_client.js', 'cloud_backend.js', 'background.js', 'browser_tab_tools.js', 'selection_overlay.js', 'popup.html', 'privacy.html']) {
    const text = readFileSync(join(root, file), 'utf8');
    for (const match of text.matchAll(/L10n\.get\("([^"]+)"|data-i18n(?:-[a-z-]+)?="([^"]+)"/g)) {
      assert.ok(en[match[1] || match[2]], `${file}: ${match[1] || match[2]}`);
    }
  }
});

test('UI language switches labels and dynamic substitutions without rewriting model data', () => {
  const en = createI18n('en-US');
  const zh = createI18n('zh-CN');
  assert.equal(en.get('new_conversation_ea4b29'), 'New conversation');
  assert.equal(zh.get('new_conversation_ea4b29'), '新对话');
  assert.equal(en.get('page_chat_04906a', ['中文标题 $1 <script>']), 'Page chat: 中文标题 $1 <script>');
  assert.equal(en.nativeMessage('读取模型列表失败：创建 GenAiTextSession 失败'), 'Could not load model list: could not create GenAiTextSession');
  assert.equal(en.nativeMessage('初始化 GenAI 会话失败，错误码：42'), 'Could not initialize GenAI session. Error code: 42');
  assert.equal(zh.nativeMessage('图片数据为空'), '图片数据为空');
  assert.equal(en.nativeMessage('Unexpected SDK detail'), 'Unexpected SDK detail');
});

test('Conversation titles saved in either language retain default-title behavior', () => {
  const source = readFileSync(join(root, 'popup.js'), 'utf8');
  const names = ['isDefaultConversationTitle', 'isUnusedStartupConversation'];
  const code = names.map(name => source.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0]).join('\n');
  const ctx = vm.createContext({ L10n: createI18n('en-US'), startupConversationIds: new Set(['new']) });
  vm.runInContext(code, ctx);
  for (const title of ['新对话', 'New conversation']) {
    assert.ok(ctx.isUnusedStartupConversation({ id: 'new', title, mode: 'normal', messages: [] }));
  }
  assert.equal(ctx.isUnusedStartupConversation({ id: 'new', title: '用户标题', mode: 'normal', messages: [] }), false);
});

test('Manifest localizes the Firefox sidebar title and loads i18n before every entry point', () => {
  const m = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  assert.equal(m.default_locale, 'en');
  assert.match(m.name, /^__MSG_/);
  assert.equal(m.sidebar_action.default_title, m.name);
  assert.equal(m.background.scripts[0], 'i18n.js');
  assert.equal(m.content_scripts[0].js[0], 'i18n.js');
  assert.equal(m.browser_specific_settings.gecko.id, 'openkylin-browser-ai-cloud@openkylin.top');
});
