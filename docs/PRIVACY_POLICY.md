# 小K网页助手隐私政策

适用于扩展 `openkylin-browser-ai-cloud@openkylin.top`。

你在侧边栏发送消息、发起网页总结、翻译或其他模型任务时，扩展会将完成请求所需的消息和相关上下文直接发送到你配置的模型服务。根据操作，数据可能包括你选中的文本、网页内容、标签页标题和网址、工具结果，以及你附加的图片。图片在发送前仅在本地预览。测试模型连接会向填写的接口发送一条简短测试消息。填写 API Key 后，扩展会在请求的 Authorization 头中将它发送给该接口用于认证。

远程模型接口使用 HTTPS。本机回环地址可使用 HTTP。扩展不配置广告或分析服务，不随请求发送浏览器 Cookie，不在隐私浏览窗口运行。模型服务处理和保留请求数据的方式由该服务的政策决定。

模型配置、API Key、可见对话记录和用于追问的近期请求上下文保存在扩展本地，不同步到 Firefox 账户。请求上下文最多保留最近 20 轮，可能包括已发送的图片、网页资料和工具结果。清除对话上下文或删除对话可清理相应的后台上下文；删除模型配置会删除其 API Key。卸载扩展可移除扩展的本地数据。已发送给模型服务的数据应通过该服务提供的方式管理。

使用腾讯文档总结或问答时，扩展申请只读授权，向腾讯文档发送授权凭据及必要的文档标识，通过其 API 读取你选择的文档或智能表格。腾讯授权凭据仅保存在当前 Firefox 会话中，不发送给模型；读取的正文会按你的操作直接发送至当前选择的模型接口，并可能随对话上下文保存在本地。登录与授权页面由腾讯提供，其数据处理受腾讯的政策约束。扩展不提供知识库保存或索引功能。

书签权限在首次使用收藏功能时按需申请。插件可在 Firefox“其他书签”下创建或复用你指定名称的文件夹并添加网页，按目标位置检查重复网址；不会把完整书签树发送给模型，不提供删除、移动或重命名已有书签的工具。书签和文件夹由 Firefox 管理，卸载扩展不会删除它们。用户可以在 Firefox 附加组件管理器中撤销可选权限、禁用或卸载扩展。有关扩展的数据处理问题，请通过此附加组件商店页面列出的支持渠道联系发布者。

# Xiao K browser assistant privacy policy

This policy covers the add-on with ID `openkylin-browser-ai-cloud@openkylin.top`.

When you send a message or request a page summary, translation, or another model task, the extension sends the messages and relevant context needed for that request directly to the model endpoint you configured. Depending on the task, this may include selected text, page content, tab titles and URLs, tool results, and images you attach. Images are previewed locally until you send them. Testing a connection sends a short test message. If you enter an API key, the extension sends it to the configured endpoint in the Authorization header for authentication.

Remote model endpoints use HTTPS. Local loopback endpoints may use HTTP. The extension has no configured advertising or analytics service. Requests omit browser cookies. The extension is unavailable in private browsing windows. Your model provider's policies govern how it processes and retains the data it receives.

Model settings, API keys, visible conversation records, and recent request context used for follow-up questions stay in extension-local storage and are not synced to your Firefox account. Request context retains up to 20 turns and may include images, page content, and tool results already sent. Clearing context or deleting a conversation clears its corresponding background context. Deleting a model configuration removes its API key. Uninstalling removes extension-local data. To manage data the model provider has already received, use the provider's own controls.

When you summarize or chat with a Tencent document, the extension requests read-only authorization and sends the credential and necessary document identifiers to Tencent Docs to read the selected document or smart sheet through its API. Tencent credentials are stored only in the current Firefox session and are not sent to the model. Retrieved text is sent directly to your selected model for the requested task and may be retained in local conversation context. Tencent provides the sign-in and consent page, subject to its own data policies. This extension does not provide knowledge-library storage or indexing.

The extension requests bookmark permission when you first use the bookmarking feature. It can create or reuse a named folder directly under Firefox Other Bookmarks and add the requested page, checking for duplicate URLs at the destination. It does not send the full bookmark tree to the model or offer tools to delete, move or rename existing bookmarks. Firefox manages the bookmarks and folders; uninstalling the extension does not delete them. You can revoke optional permissions, disable the extension, or uninstall it in Firefox's Add-ons Manager. For questions about the extension's data handling, contact the publisher through the support channel on its AMO listing.
