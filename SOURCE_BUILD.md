# Source submission — 小K网页助手 0.1.3

This archive corresponds to `openkylin-browser-ai-0.1.3.zip` (Firefox add-on ID `openkylin-browser-ai-cloud@openkylin.top`).

This is the `openai` branch update to the existing public AMO listing, where 0.1.2 is already published. It is separate from the Native Host edition maintained on `openkylin/huanghe`.

## Build environment and commands

Verified on openKylin 3.0 amd64 with Node.js **22.22.1**, npm **9.2.0**, Python **3.12.2**, and a POSIX shell. Use Node.js 22 or newer. npm dependencies and integrity hashes are pinned in `package-lock.json`: web-ext **10.8.0**, markdown-it **15.0.3**. Internet access to the npm registry is needed for the initial dependency install.

Extract this archive into an empty directory, enter that directory, and run:

```sh
sh scripts/build_for_review.sh
```

The script runs these steps, stopping on any error:

```sh
npm ci --ignore-scripts
npm run vendor
npm test
npm run lint
npm run build
```

Output: `dist/openkylin-browser-ai-0.1.3.zip`. Only `firefox/` is packaged into the extension. Docs, tests and node_modules are excluded. Compare the extracted file paths and contents with the submitted extension; ZIP timestamps may differ.

## Third-party Markdown parser

`firefox/vendor/markdown-it.js` is an unchanged copy of `dist/browser/markdown-it.umd.min.js` from the npm package **markdown-it@15.0.3**, with its MIT license in `firefox/vendor/markdown-it.LICENSE`. This is upstream third-party bundled/minified code; our own source code is not minified or obfuscated. `npm run vendor` reproduces both files from the locked npm dependency.

Upstream project: https://github.com/markdown-it/markdown-it
Exact npm artifact: https://registry.npmjs.org/markdown-it/-/markdown-it-15.0.3.tgz

The parser is loaded locally from the extension; there is no CDN or runtime code download. `firefox/markdown.js` constructs DOM elements from parsed Markdown tokens, does not insert raw model HTML, restricts clickable URLs to HTTP/HTTPS/mailto and does not automatically load model-provided remote images.

## Runtime and model setup

Firefox 142 or newer and an OpenAI-compatible Chat Completions endpoint are required. No native host, system AI SDK, C++ compiler or DEB package is used. Open Model settings in the sidebar, add the full endpoint URL, API key and exact model name, then test and save. Credentials are not included in the source archive or extension ZIP.

## Cloud migration

The sidebar message protocol and browser tools are retained. `cloud_backend.js` replaces the native process, `openai_client.js` handles SSE/JSON completions, and `model_store.js` stores configurations locally. Tool schemas and the assistant system prompt are readable JavaScript in `cloud_tools.js`. Settings, errors and privacy information are localized in the existing catalogs.

Run `python3 scripts/package_source.py` to create the matching source archive and SHA256. The native host source, packaging and installers are no longer part of the current release. Previously built or installed native packages are not used or removed by this extension.

## Changes in 0.1.3

- Update the localized add-on description in `firefox/_locales/en`, `firefox/_locales/zh_CN` and `firefox/_locales/zh_TW` (`extension_description`): state that the extension is published by the openKylin team and name the main capabilities, including page-context chat, translation of selected text and Tencent Docs.
- Use Traditional Chinese wording for the Traditional Chinese description.
- Strings-only change; no JavaScript, permission, data-collection or storage change. Version bumped in `firefox/manifest.json`, `package.json` and `package-lock.json`.

Release artifacts and submission documents are collected in `dist/amo-cloud-0.1.3/`. Rebuilt ZIP file paths and contents must match the submitted package; ZIP timestamps may differ.
