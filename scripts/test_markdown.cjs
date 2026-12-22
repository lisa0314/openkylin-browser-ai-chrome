const { createI18n } = require('./i18n_test_helpers.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const root = join(__dirname, '..');
class Node {
  constructor(tag, document, text = '') { this.tag = tag; this.ownerDocument = document; this.children = []; this.attributes = {}; this.style = {}; this.text = text; }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...children) { this.children = children; this.text = ''; }
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text + this.children.map(x => x.textContent).join(''); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
}
const document = {
  createElement: tag => new Node(tag, document),
  createTextNode: text => new Node('#text', document, text),
  createDocumentFragment: () => new Node('#fragment', document)
};
const ctx = vm.createContext({ L10n: createI18n(), URL });
vm.runInContext(readFileSync(join(root, 'firefox/vendor/markdown-it.js'), 'utf8'), ctx);
vm.runInContext(readFileSync(join(root, 'firefox/markdown.js'), 'utf8'), ctx);
function render(source) { const el = document.createElement('div'); ctx.AssistantMarkdown.renderInto(el, source); return el; }
function nodes(el, tag) { return [...(el.tag === tag ? [el] : []), ...el.children.flatMap(c => nodes(c, tag))]; }

test('Markdown formats paragraphs, emphasis, nested lists, quotes, code, and tables', () => {
  const el = render('# 标题\n\n第一段 **加粗** 和 *斜体*\n\n第二段\n\n- 条目\n  - 子项\n\n3. 序号\n\n> 引用\n\n`内联`\n\n```js\nconst a = "<b>";\n```\n\n| 项目 | 值 |\n| --- | ---: |\n| A | 1 |');
  assert.equal(nodes(el, 'strong')[0].textContent, '加粗');
  assert.equal(nodes(el, 'em')[0].textContent, '斜体');
  assert.equal(nodes(el, 'h1')[0].textContent, '标题');
  assert.equal(nodes(el, 'ul').length, 2);
  assert.equal(nodes(el, 'ol')[0].attributes.start, '3');
  assert.equal(nodes(el, 'blockquote').length, 1);
  assert.equal(nodes(el, 'pre')[0].textContent, 'const a = "<b>";\n');
  assert.equal(nodes(el, 'table').length, 1);
  assert.equal(nodes(el, 'td')[1].style.textAlign, 'right');
  assert.ok(nodes(el, 'p').length >= 3);
});

test('Untrusted HTML and URLs cannot create executable or remotely loaded elements', () => {
  const el = render('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[bad](javascript:alert%281%29) [file](file:///etc/passwd) [data](data:text/html,hello) [relative](/settings) [good](https://openkylin.top)\n\n![图片](https://example.com/tracker.png)');
  assert.equal(nodes(el, 'script').length, 0);
  assert.equal(nodes(el, 'img').length, 0);
  const links = nodes(el, 'a');
  assert.equal(links.length, 1);
  assert.equal(links[0].attributes.href, 'https://openkylin.top/');
  assert.equal(links[0].attributes.rel, 'noopener noreferrer');
  assert.ok(el.textContent.includes('<script>'));
});

test('Streaming partial syntax can finish and history renders identically without duplicates', () => {
  const el = render('开头 **尚未');
  const complete = '开头 **完整加粗**\n\n```\n代码\n```';
  ctx.AssistantMarkdown.renderInto(el, complete);
  assert.equal(nodes(el, 'strong').length, 1);
  assert.equal(nodes(el, 'strong')[0].textContent, '完整加粗');
  assert.equal(el.textContent, render(complete).textContent);
  assert.equal(nodes(el, 'pre').length, 1);
  assert.doesNotThrow(() => render('```js\n未完成代码'));
});

test('Sidebar assistant rendering uses Markdown while user text remains plain', () => {
  const popup = readFileSync(join(root, 'firefox/popup.js'), 'utf8');
  const source = popup.match(/^function renderAssistantMessageContent\([^]*?^}/m)[0];
  const local = vm.createContext({ L10n: createI18n(), document, AssistantMarkdown: ctx.AssistantMarkdown, renderAssistantMessageActions() {} });
  vm.runInContext(source, local);
  const el = document.createElement('div');
  local.renderAssistantMessageContent(el, { text: '**回复**' });
  assert.equal(nodes(el, 'strong')[0].textContent, '回复');
  assert.ok(popup.includes('text.textContent = message.text || "";'));
});
