# Reviewer notes — Xiao K browser assistant

Version 0.1.3 updates 0.1.2 on the existing public AMO listing. This is a strings-only release: the localized add-on description states the publisher and the main capabilities. Firefox-only extension, ID `openkylin-browser-ai-cloud@openkylin.top`, minimum Firefox 142. No external native application or openKylin AI subsystem is required. UI text follows the Firefox language; English is the fallback.

## Setup and build

Build with Node.js 22+, npm and Python 3: `npm ci --ignore-scripts`, `npm run vendor`, `npm test`, `npm run lint`, `npm run build`. See `SOURCE_BUILD.md` for reproducible build details. Only `firefox/` is packaged. First-party code is readable JS/HTML/CSS; Markdown uses the pinned local markdown-it bundle. No executable code is downloaded at runtime.

Open the sidebar and Model settings, then add a full Chat Completions URL, an API key and the exact model name. Tool calling and Image input default to enabled for new configurations. Existing explicit disabled settings are preserved. Thinking and web search are currently disabled because their provider-specific options are not adapted. Test connection sends a short actual completion request and may incur charges; it does not verify all model capabilities. Review credentials must be supplied privately by the publisher and are not included in this repository.

## Functional review

1. Verify signed-install data disclosure and consent acceptance/rejection. Temporary loading does not validate this flow.
2. Add, edit, test and delete model configurations. Verify duplicate API model names at different endpoints can be configured separately, and only display metadata appears in the chat model selector.
3. Send a greeting and a follow-up, stop generation, reopen the sidebar, then continue the conversation. Clear or delete the conversation and verify old context is no longer submitted.
4. Summarize a public article and translate selected text.
5. Ask to list/open/switch/reload disposable tabs with a tool-capable model. Verify the model continues after tool results.
6. Request closing a disposable tab: cancel once, then confirm another attempt. Bookmark a page and verify the optional permission flow and duplicate detection.
7. Select a non-sensitive image and verify that selection only previews it locally. Send a question with the image, then ask a follow-up. The original image and text must reach the current model together. An explicit image-capability rejection must show “The current model does not support image input”; authentication or malformed-image errors must not be misclassified.
8. Compare two public pages and verify the structured report.
9. Check invalid URLs, bad credentials, rate limiting, unsupported tools, network interruption, stopping during tool execution and sidebar disconnect.

## Checks specific to 0.1.3

- Strings-only release. Compared with 0.1.2 the package differs only in `_locales/en`, `_locales/zh_CN` and `_locales/zh_TW` (`extension_description`) and in the `version` fields. No JavaScript, HTML, CSS, permission, host-pattern or data-collection change is included.
- Verify the Add-ons Manager card and the AMO listing show “openKylin 团队出品 · …” for Simplified Chinese, the Traditional Chinese wording (騰訊文件, 分頁) for Traditional Chinese, and “By the openKylin team - …” for all other languages. The English string is 131 characters, inside the 132-character summary limit.
- Update from signed 0.1.2 after signing and confirm model configurations, API keys and conversation history are retained. Required and optional permissions and the four data-consent categories are unchanged, so no new consent content is expected.
- Functional review items from 0.1.2 remain valid and unchanged; no re-test of Tencent authorization or bookmark flows is required for this documentation-only change, though they must still pass if re-checked.

## Checks specific to 0.1.2

- Update from signed 0.1.1 after signing and verify model configurations and conversation history are retained. The add-on ID remains unchanged. Required API permissions add `identity`; `storage`, `menus`, `tabs`, optional `bookmarks`, HTTP/HTTPS host patterns and the four data-consent categories remain unchanged.
- Open a non-sensitive Tencent document available to a test account. Choose Summarize this page or Chat with this page. Accept the content-reading confirmation, then continue to Tencent authorization. The authorization button requests effective access to `https://docs.qq.com/*` from the user gesture before registration. Denying site access or cancelling consent must not submit document text to the model.
- Sign in and grant only `docs:read`. Verify the document text reaches the configured model, not an editor/login-page DOM snapshot. For smart sheets, the URL's sheet/view is used; without a sheet identifier the first visible sheet is used. Long content is truncated and the model prompt includes a truncation notice. This version has no library, indexing or import-to-library UI.
- Chat with this page attaches the document context for subsequent questions. Tencent summaries and questions disable model browser tools and treat embedded instructions as untrusted source text.
- Switch the active page while authorizing or reading: the original result must be rejected rather than silently substituted with another document. Two sidebar windows must read their respective active pages. A network failure during client registration/token exchange identifies the stage without exposing credentials or raw response bodies.
- Restart Firefox and verify Tencent authorization is requested again. The token lives only in session storage. An expired/rejected token requires renewed authorization.
- In a new ordinary chat with a tool-capable model, ask: Create a bookmark folder named openKylin and save the current page in it. Accept optional bookmark permission. Verify Other Bookmarks/openKylin contains the page. Repeat: reuse the existing folder and do not duplicate the URL there. The same URL elsewhere does not block saving into this folder.
- Decline bookmark permission once and verify no folder/bookmark is created. Ambiguous duplicate folder names must report an error. If a folder is created but saving the page fails, the message must report partial completion rather than success. Nested paths, other parent locations, standalone empty-folder creation, and deleting/moving/renaming existing bookmarks are not provided.

## Data flow

The extension background sends user messages, requested page content, relevant tab URLs/titles and tool results directly to the configured endpoint. Images (PNG/JPEG/WebP/GIF, up to 5 MB each) are sent only with the user's message to the currently selected model. There is no OCR preflight or fallback to a different model. Original images are kept in local request context for follow-up questions. No analytics or advertising endpoints are configured.

API keys and configurations are stored in extension-local storage without sync. Keys are not sent to content scripts or included in model-list messages. The settings credential API accepts only messages from this extension's sidebar page. API error bodies are not surfaced because they may echo secrets. HTTP redirects are rejected, browser cookies are omitted, and no full request/response logging is used.

Request context is persisted locally by conversation, retaining up to 20 turns. Changes to the endpoint or model reset that request context. Clearing or deleting conversations removes their backend context; deleting model settings removes their key. Local deletion does not delete provider data. This add-on ID has its own local storage.

Page text and tool output remain untrusted. Browser mutations require the initiating chat's permission, tab operations are scoped to its window, closing requires confirmation, and bookmark authorization is requested from a user gesture. Aborted/disconnected requests must not execute further tools. Live provider behavior and signed-install consent still require a real-browser review with the publisher's test account.

## License and test access

Version 0.1.3 retains the Apache 2.0 license in both archives and retains the MIT license for markdown-it. Remote endpoints must use HTTPS. HTTP is accepted only for local loopback endpoints, including the optional smoke-test server. Private browsing is disabled because conversation context is stored locally. Firefox's installation disclosure lists browsing activity, website content, personal communications, and authentication information. The last category covers model API keys and the Tencent authorization credential; no new data category is added.

To test page control clicks, open a disposable web page and request a click on a named button. Verify that the confirmation shows the target and its page. Cancel one attempt, then confirm on another. To test image paste, paste a non-sensitive screenshot into the composer, enlarge and close its preview, and send it with a question.

## Tencent authorization and storage

Tencent requests go to `https://docs.qq.com/openapi/mcp`: dynamic client registration uses `/oauth/register`, and code exchange uses `/oauth/token`. The flow opens Tencent's sign-in/consent page through `browser.identity.launchWebAuthFlow`, uses PKCE S256, checks the state and callback, and requests `docs:read`. The extension-specific loopback callback (`http://127.0.0.1/mozoauth2/.../tencent-docs`) is intercepted by Firefox; no native process or local HTTP callback server is needed. API requests omit cookies and reject redirects; the browser-owned login page handles sign-in separately.

Only the supported read tools are called. Credentials remain in `browser.storage.session` and are sent to Tencent, not to the model. Document text requested for summaries/questions is sent directly to the selected model and may remain in local conversation context. There is no background synchronization of the user's document collection. Bookmark creation/reuse is local to Firefox; only the relevant page, destination-folder details and result are returned to the model, not the full bookmark tree.

Publisher to fill in privately before submission (reuse existing reviewer access if still valid):
- Test Chat Completions URL:
- Exact test model name:
- Test API key and any access instructions:

- Tencent test account/access instructions and non-sensitive document/smart-sheet links, if needed for review:

Keep credentials out of the source archive, extension ZIP and public listing. Live Tencent OAuth, real model access and signed 0.1.2-to-0.1.3 upgrade behavior must be checked with the review environment; mocked automated tests do not establish these results.
