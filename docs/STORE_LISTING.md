# 商店文案 · 0.1.3 更新

名称：小K网页助手 / Xiao K browser assistant

建议分类：Productivity（生产力），以 AMO 表单实际提供的类别为准。

摘要：openKylin 团队出品，接入你自己的 OpenAI 兼容模型：网页上下文对话与总结、划词翻译、图片问答、标签页管理，并支持腾讯文档只读总结与问答。

支持对话历史、网页问答、选中文字翻译与分析、图片问答、多网页对比，以及按用户指令打开、切换、刷新、关闭和收藏网页。腾讯文档和智能表格可在只读授权后用于“总结此网页”和“和此网页对话”。可将网页收藏到“其他书签”下指定名称的文件夹，不存在时创建，存在时复用。支持在用户确认后点击当前网页中可识别的按钮或链接。关闭网页前需确认，书签权限按需申请。

使用要求：Firefox 桌面版 142 或更新版本、可用的模型服务地址、模型名称，以及服务商要求的 API Key。不需要 Native Host 或系统 AI 子系统。模型服务可能需要账号并产生费用；新增模型默认开启工具调用和图片输入，实际能力取决于模型及接口支持。支持粘贴或上传图片，预览后可与文字一起发送给当前模型。远程接口使用 HTTPS。思考和联网搜索暂未适配。

数据使用：相关对话、网页资料、图片和工具结果由扩展后台直接发送到用户配置的模型服务。模型配置、密钥和历史在扩展本地保存，不同步。腾讯授权凭据仅保存在当前 Firefox 会话中，并只发给腾讯；读取的正文按请求发给所选模型。本版本不提供知识库。删除本地信息不等于删除服务商已经接收的数据。隐私政策全文见 [PRIVACY_POLICY.md](PRIVACY_POLICY.md)。

| 权限 | 用途 |
| --- | --- |
| identity | 通过 Firefox 授权流程取得腾讯文档只读访问权限 |
| storage | 本地保存模型配置、密钥和请求上下文；会话内保存腾讯授权凭据 |
| tabs | 按请求查询标题、网址和管理标签页 |
| menus | 提供选中文字的右键操作 |
| HTTP/HTTPS 页面访问 | 读取用户请求的网页内容、连接模型接口和腾讯文档 API |
| bookmarks（可选） | 按用户请求检查重复收藏、创建或复用指定收藏夹并添加书签 |

沿用已上架 0.1.1 条目的发布主体和支持渠道，许可证为 Apache License 2.0。平台支持范围应以实际验证结果为准。

## English listing

**Summary** — Use your OpenAI-compatible model in the Firefox sidebar for chat, page summaries, translation, image questions, and tab management.

**Description** — Add a Chat Completions endpoint and model in the sidebar settings. Summarize and ask questions about pages, translate selected text, compare tabs, and attach or paste an image. With a tool-capable model, ask the assistant to manage tabs or click a named control on the active page. Page clicks and tab closing require confirmation. Read-only Tencent authorization enables summaries and questions about Tencent Docs and smart sheets. Save a page into a named folder under Other Bookmarks; the extension creates or reuses the folder and avoids duplicate URLs there. No knowledge library is included.

Requires Firefox desktop 142 or later and a compatible model endpoint. Remote endpoints use HTTPS. Some providers require an account, an API key, or payment for usage. Tencent credentials stay in Firefox session storage and are sent only to Tencent; document text for summaries or questions goes to your selected model. Review the privacy policy for the full data flow.
