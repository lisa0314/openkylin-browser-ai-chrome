# 0.1.2 更新说明 / Release notes

## 中文

- “总结此网页”和“和此网页对话”支持腾讯文档、智能表格。首次使用需登录并授予只读访问权限，读取的正文直接交给当前选择的 OpenAI 兼容模型。
- 改进腾讯文档网站权限检查、授权及网络错误提示；授权或读取期间切换页面时提示重试，避免读取错误页面。
- 支持在 Firefox“其他书签”下创建或复用指定名称的收藏夹并保存当前网页，同一文件夹内避免重复收藏。
- 同步首页推荐问题，完善收藏目标、创建结果和失败提示。

新增 `identity` 权限用于腾讯文档登录授权，凭据仅保存在当前 Firefox 会话中。仍无需 Native Host 或系统 AI 子系统；本版不含知识库功能。需要 Firefox 142 或更新版本及用户配置的可用模型接口，指定收藏夹功能需要模型支持工具调用。

## English

- Summarize this page and Chat with this page now support Tencent Docs and smart sheets. Sign in and grant read-only access on first use; retrieved text is sent directly to the selected OpenAI-compatible model.
- Improve Tencent site-permission checks and authorization/network errors. Switching pages during authorization or reading prompts a retry instead of using the wrong page.
- Create or reuse a named folder under Firefox Other Bookmarks and save the current page, avoiding duplicate URLs within the folder.
- Update starter prompts and clarify bookmark destinations, folder creation and failure messages.

The new `identity` permission enables Tencent authorization; credentials stay only in the current Firefox session. No Native Host or system AI subsystem is required, and this version does not include a knowledge library. Requires Firefox 142 or newer and a configured model endpoint; named-folder bookmarking requires tool-calling support.
