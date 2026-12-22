const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { createI18n } = require('./i18n_test_helpers.cjs');
const root = join(__dirname, '..', 'firefox');
function load() {
  const events = {};
  const dialog = { returnValue: '', addEventListener(name, fn) { events[name] = fn; }, showModal() { this.open = true; } };
  const text = {};
  const cancel = { focus() {} }, confirm = { focus() {} };
  const elements = { messageDialog: dialog, messageDialogText: text, messageDialogCancel: cancel, messageDialogConfirm: confirm };
  const ctx = vm.createContext({ document: { getElementById: id => elements[id] } });
  vm.runInContext(readFileSync(join(root, 'dialogs.js'), 'utf8'), ctx);
  return { ctx, dialog, text, cancel, close(value) { dialog.returnValue = value; events.close(); }, escape() { events.cancel(); events.close(); } };
}

test('Confirmation only resolves true on explicit Confirm; Escape and repeat opens are safe', async () => {
  const t = load();
  const first = t.ctx.SidebarDialogs.confirm('<img src=x>');
  assert.equal(t.text.textContent, '<img src=x>');
  assert.equal(await t.ctx.SidebarDialogs.confirm('second action'), false);
  t.close('confirm');
  assert.equal(await first, true);
  const second = t.ctx.SidebarDialogs.confirm('again');
  t.escape();
  assert.equal(await second, false);
  const third = t.ctx.SidebarDialogs.confirm('cancel');
  t.close('cancel');
  assert.equal(await third, false);
  const notice = t.ctx.SidebarDialogs.alert('notice');
  assert.equal(t.cancel.hidden, true);
  t.close('confirm');
  await notice;
});

test('Page and model authorization waits for localized confirmation', async () => {
  const source = readFileSync(join(root, 'popup.js'), 'utf8');
  const selected = { name: 'local' }, cloud = { name: 'cloud' };
  let resolve, switched = 0;
  const ctx = vm.createContext({
    L10n: createI18n('en-US'),
    SidebarDialogs: { confirm: () => new Promise(r => { resolve = r; }), alert: async () => {} },
    ensureModelAvailable: () => true, isLocalModel: () => true,
    getSelectedModel: () => selected, getFirstCloudModel: () => cloud,
    modelPreferences: { selectedModelName: 'local' },
    resetFeaturePreferencesForModel() { switched++; }, renderModelControls() {}, setStatus() {}, focusMessageInput() {}
  });
  for (const name of ['ensureCloudModelForPageFeature', 'confirmPageContentAccess']) {
    vm.runInContext(source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0], ctx);
  }
  let action = ctx.ensureCloudModelForPageFeature('Summarize');
  assert.equal(ctx.modelPreferences.selectedModelName, 'local');
  resolve(false);
  assert.equal(await action, false);
  assert.equal(switched, 0);
  action = ctx.ensureCloudModelForPageFeature('Summarize');
  resolve(true);
  assert.equal(await action, true);
  assert.equal(ctx.modelPreferences.selectedModelName, 'cloud');
  const access = ctx.confirmPageContentAccess('Summarize');
  resolve(false);
  assert.equal(await access, false);
  assert.ok(!/window\.(confirm|alert)\(/.test(source));
  assert.equal((source.match(/!await confirmPageContentAccess\(/g) || []).length, 2);
});

test('Both dialog button labels and the English name are localized', () => {
  const en = createI18n('en-US'), zh = createI18n('zh-CN');
  assert.equal(en.get('k_browser_assistant_b156f1'), 'Xiao K browser assistant');
  assert.equal(en.get('cancel_2cd0f3'), 'Cancel');
  assert.equal(en.get('dialog_confirm'), 'Confirm');
  assert.equal(zh.get('dialog_confirm'), '确定');
  assert.equal(zh.get('cancel_2cd0f3'), '取消');
});
