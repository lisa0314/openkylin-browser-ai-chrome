const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const root = join(__dirname, '..');
const manifest = JSON.parse(readFileSync(join(root, 'firefox/manifest.json'), 'utf8'));

test('Firefox release is standalone with local storage and no native messaging', () => {
  assert.equal(manifest.browser_specific_settings.gecko.id, 'openkylin-browser-ai-cloud@openkylin.top');
  assert.ok(!manifest.permissions.includes('nativeMessaging'));
  assert.ok(manifest.permissions.includes('storage'));
  assert.equal(manifest.side_panel, undefined);
  for (const file of manifest.background.scripts) {
    const source = readFileSync(join(root, 'firefox', file), 'utf8');
    assert.ok(!source.includes('connectNative('));
  }
  for (const name of ['model_store.js', 'openai_client.js', 'cloud_backend.js', 'cloud_tools.js']) {
    assert.ok(manifest.background.scripts.indexOf(name) < manifest.background.scripts.indexOf('background.js'));
  }
});
