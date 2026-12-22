// Copy the pinned upstream browser bundle verbatim for offline extension use.
const { copyFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');
const root = join(__dirname, '..');
const vendor = join(root, 'firefox/vendor');
mkdirSync(vendor, { recursive: true });
copyFileSync(join(root, 'node_modules/markdown-it/dist/browser/markdown-it.umd.min.js'), join(vendor, 'markdown-it.js'));
copyFileSync(join(root, 'node_modules/markdown-it/LICENSE'), join(vendor, 'markdown-it.LICENSE'));
