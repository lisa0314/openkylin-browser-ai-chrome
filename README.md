# 小K网页助手 for Chrome

小K网页助手是 openKylin 社区的开源浏览器扩展。在 Chrome 侧边栏里，你可以总结当前网页、翻译选中的文字、调研多个页面，或根据页面内容继续提问。扩展使用你配置的 OpenAI 兼容模型接口。

## 功能

- **网页总结与问答** — 提炼当前网页的要点，并围绕网页内容追问。
- **划词翻译与分析** — 通过划词工具栏或右键菜单翻译、总结或分析选中的文字。
- **网页调研** — 选择当前窗口的 2–5 个网页，按目标生成带原文引用和来源链接的总结或对比报告。侧边栏显示逐页读取和模型输出进度，关闭后可恢复任务。已完成的报告可从「历史 → 调研报告」回看，当前和历史报告都支持导出为 Markdown。
- **图片问答** — 上传或粘贴图片，预览后与问题一起发送。
- **腾讯文档** — 完成腾讯的只读授权后，总结已打开的文档或智能表格，或围绕内容提问。
- **标签页与书签** — 通过对话查找或操作当前窗口的标签页，将网页收藏到指定文件夹。关闭标签页和点击网页控件前需要确认，书签权限在首次使用时按需申请。

## 本地安装与使用

需要 Chrome 116 或更新版本，以及可用的 OpenAI 兼容 Chat Completions 接口。扩展可独立运行，无需安装 openKylin AI 子系统或本地宿主。

1. 克隆或下载本仓库。在 Chrome 打开 `chrome://extensions`，开启「开发者模式」，点「加载已解压的扩展程序」，选择包含 `manifest.json` 的 [`chrome/`](chrome/) 目录。
2. 点浏览器工具栏中的「小K网页助手」，在侧边栏打开「模型设置 → 添加模型」。
3. 填写完整的请求地址（例如 `https://example.com/v1/chat/completions`）、模型名称和服务商要求的 API Key。远程接口使用 HTTPS，本机回环接口支持 HTTP。
4. 「测试连接」成功后保存配置，在侧边栏选择该模型。打开普通网页，选择「网页工具 → 总结此网页」试用。扩展加载前已打开的网页请先刷新。

图片问答和浏览器工具需要所选模型支持相应能力。测试连接或发送请求可能产生模型服务费用。

## 开发与打包

需要 Node.js 22 或更新版本及 npm。在仓库根目录执行：

```sh
npm ci --ignore-scripts
npm run build:chrome
```

Chrome 安装包生成在 `dist/openkylin-browser-ai-chrome-<版本>.zip`，版本号来自 [`chrome/manifest.json`](chrome/manifest.json)。

## 隐私与反馈

发起模型请求时，所需的对话、网页内容或图片会发送至你配置的模型接口。模型配置和对话记录保存在扩展本地。腾讯文档授权凭据只保存在当前 Chrome 会话，并发送给腾讯文档服务。详见 [Chrome 版隐私政策](https://github.com/lisa0314/openkylin-browser-ai-chrome/wiki/Privacy-Policy)。

欢迎在 [GitHub Issues](https://github.com/lisa0314/openkylin-browser-ai-chrome/issues) 提交问题。请勿附带 API Key、授权凭据或私人文档。

上游项目见 [openKylin Gitee 仓库](https://gitee.com/openkylin/openkylin-browser-ai)。本项目采用 [Apache License 2.0](LICENSE)。
