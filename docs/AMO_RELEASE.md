# 小K网页助手 · AMO 0.1.3 更新提交指南

`openai` 分支的 **0.1.2 已提交到 Mozilla 官方附加组件商店的公开条目**。本次将 0.1.3 上传到该现有公开条目，保持 ID `openkylin-browser-ai-cloud@openkylin.top`，支持 Firefox 桌面版 142 及以上。

## 分支与发布渠道

| 分支 | 维护渠道 | 扩展 ID |
| --- | --- | --- |
| `openai` | AMO 官方商店公开上架；本次从 0.1.2 更新至 0.1.3 | `openkylin-browser-ai-cloud@openkylin.top` |
| `openkylin/huanghe` | Mozilla 插件个人仓库维护/分发的 Native Host 版 | `openkylin-browser-ai@openkylin.top` |

两个分支的条目、版本和产物分别维护。本次不要新建附加组件条目，也不要上传到 Native Host 版条目或改为个人分发渠道。

## 本版范围

只改附加组件简介：`firefox/_locales/{en,zh_CN,zh_TW}/messages.json` 中的 `extension_description`，由 `manifest.json` 的 `description` 引用。新版简介为：

- 简中：`openKylin 团队出品 · 接入你的 OpenAI 兼容模型：网页上下文对话、划词翻译、图片问答、标签页管理、腾讯文档问答。`（65 字符）
- 繁中：`openKylin 團隊出品 · 接入你的 OpenAI 相容模型：網頁上下文對話、劃詞翻譯、圖片問答、分頁管理、騰訊文件問答。`
- 英文：`By the openKylin team - page-context chat, selection translation, image Q&A, tabs and Tencent Docs, on any OpenAI-compatible model.`（131 字符，控制在 132 字符内以免列表页截断）

功能、权限、HTTP/HTTPS 访问模式、四类数据声明、本地存储结构和模型接口均无变更；线上隐私政策无需修改。版本号同步在 `firefox/manifest.json`、`package.json`、`package-lock.json` 中更新为 0.1.3。

## 提交材料

材料集中在 `dist/amo-cloud-0.1.3/`，沿用上一版 `dist/amo-cloud-0.1.2/` 的目录组织。

| 文件 | 用途 |
| --- | --- |
| `openkylin-browser-ai-0.1.3.zip` | 未签名扩展上传包 |
| `openkylin-browser-ai-0.1.3-source.zip` | 配套源码、锁文件、许可证和构建说明 |
| `RELEASE_NOTES.md` | 中英文版本更新说明 |
| `REVIEWER_NOTES.md` | 英文私密审核备注，测试凭据由维护者私下补充 |
| `PRIVACY_POLICY.md` | 现行中英文隐私政策（本版未改动） |
| `STORE_LISTING.md` | 商店文案和权限说明（摘要已同步新版简介） |
| `AMO_RELEASE.md` | 本提交指南 |
| `VALIDATION.txt`、`BUILD.log` | 本地验证结论及构建日志 |
| `SHA256SUMS`、`*.zip.sha256` | 文件校验值 |

提交时只需上传两个文件：`openkylin-browser-ai-0.1.3.zip`（扩展包）和 `openkylin-browser-ai-0.1.3-source.zip`（源码包）。其余文件用于填写表单和留档，不上传。

## 操作步骤

1. 登录 [AMO 开发者中心](https://addons.mozilla.org/developers/)，打开已上架、ID 带 `-cloud` 的现有条目，选择上传新版本，保持公开上架渠道。
2. 上传扩展 ZIP，核对版本为 0.1.3、ID 正确，按已有条目的平台范围填写并处理服务端校验结果。
3. 在源码环节上传配套源码 ZIP；重建步骤见归档中的 `SOURCE_BUILD.md`。
4. 将 `RELEASE_NOTES.md` 的中英文内容填入对应语言字段；商店“摘要”按 `STORE_LISTING.md` 更新为带 openKylin 归属的新文案。隐私政策沿用现有公开版本，无需重新提交。
5. 将 `REVIEWER_NOTES.md` 填入私密审核备注。本版无功能变更，审核可复用仍有效的模型接口与腾讯测试文档，仍不得把凭据放入上传包或公开文案。
6. 检查附件与字段后提交，跟踪审核进度。此准备过程只生成材料，不会自动上传或发布。
7. Mozilla 提供签名 XPI 后，在独立 Firefox 配置中验证从 0.1.2 升级、模型配置与历史保留、权限和数据声明不变，并确认附加组件卡片显示新版简介。

## 源码复现

```sh
sh scripts/build_for_review.sh
python3 scripts/package_source.py --output-dir dist/amo-cloud-0.1.3
```

扩展 ZIP 仅包含 `firefox/` 的文件。解压源码到新目录后执行构建脚本，重建包的文件路径和内容应与上传包完全一致，ZIP 时间戳可不同。

Mozilla 参考：[提交与更新扩展](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/) · [源码提交](https://extensionworkshop.com/documentation/publish/source-code-submission/)
