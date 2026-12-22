const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
function createI18n(language = 'zh-CN') {
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'firefox/_locales', language.startsWith('zh') ? 'zh_CN' : 'en', 'messages.json'), 'utf8'));
  const ctx = vm.createContext({ chrome: { i18n: {
    getUILanguage: () => language,
    getMessage: (key, values = []) => (catalog[key]?.message || '').replace(/\$([a-z0-9_]+)\$/gi, (_, name) => (catalog[key].placeholders?.[name]?.content || '').replace(/\$(\d+)/g, (_, index) => values[Number(index) - 1] ?? ''))
  } } });
  vm.runInContext(fs.readFileSync(path.join(root, 'firefox/i18n.js'), 'utf8'), ctx);
  return ctx.L10n;
}
module.exports = { createI18n };
