const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createI18n } = require('./i18n_test_helpers.cjs');
global.L10n = createI18n('en');
const { ModelStore } = require('../firefox/model_store.js');
function setup() {
  const data = {};
  const api = { runtime: {}, storage: { local: {
    get(key, cb) { setImmediate(() => cb(structuredClone(data))); },
    set(value, cb) { Object.assign(data, structuredClone(value)); setImmediate(cb); }
  } } };
  return { store: new ModelStore(api), data, api };
}
const model = { endpoint: 'https://example.com/v1/chat/completions', apiKey: 'secret', model: 'test-model' };

test('model settings persist across instances, default tools and images on and keep keys out of model lists', async () => {
  const { store, data, api } = setup();
  await store.save(model);
  const second = new ModelStore(api);
  const saved = (await second.list())[0];
  assert.equal(saved.displayName, model.model);
  assert.equal(saved.apiKey, 'secret');
  assert.equal(saved.tools, true);
  assert.equal(saved.vision, true);
  const visible = await second.publicModels();
  assert.equal(visible[0].name, saved.id);
  assert.ok(!JSON.stringify(visible).includes('secret'));
  assert.equal(visible[0].supportsToolChoice, true);
  await second.save({ ...saved, apiKey: '', tools: false, vision: false });
  assert.equal((await second.publicModels())[0].supportsToolChoice, false);
  assert.equal(data.cloudModels[0].apiKey, '');
  assert.equal((await second.publicModels())[0].supportsVision, false);
  await second.remove(saved.id);
  assert.deepEqual(await second.list(), []);
});

test('same API model can have separate configurations and concurrent saves are serialized', async () => {
  const { store } = setup();
  await Promise.all([store.save(model), store.save({ ...model, endpoint: 'https://other.example/v1/chat/completions' })]);
  const saved = await store.list();
  assert.equal(saved.length, 2);
  assert.notEqual(saved[0].id, saved[1].id);
});

test('configuration validates URLs, keeps custom endpoint paths and requires a model', () => {
  const { store } = setup();
  for (const endpoint of ['file:///tmp/key', 'javascript:alert(1)', 'not-a-url', 'https://user:pass@example.com', 'https://example.com/#fragment', 'http://example.com/v1/chat/completions', 'http://localhost.example.com/']) {
    assert.throws(() => store.validate({ ...model, endpoint }));
  }
  assert.throws(() => store.validate({ ...model, model: '  ' }));
  assert.equal(store.validate({ ...model, endpoint: 'https://example.com/custom/chat?version=1' }).endpoint, 'https://example.com/custom/chat?version=1');
  assert.equal(store.validate({ ...model, endpoint: 'http://127.0.0.1:8080/v1/chat/completions' }).endpoint, 'http://127.0.0.1:8080/v1/chat/completions');
});

test('storage errors reject saving instead of reporting success', async () => {
  const { store, api } = setup();
  api.storage.local.set = (value, cb) => { api.runtime.lastError = { message: 'Quota exceeded' }; cb(); delete api.runtime.lastError; };
  await assert.rejects(store.save(model), /Quota exceeded/);
});
