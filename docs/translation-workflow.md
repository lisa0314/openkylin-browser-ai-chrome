# 翻译文件导出与导入

`scripts/translate_messages.py` 将扩展的 `messages.json` 与第三方翻译工具需要的 Qt Linguist `.ts`（XML，不是 TypeScript）或 gettext `.po` 双向转换。仅依赖 Python 3.9 或更新版本，无需安装 Python 包、Qt 或 gettext。

翻译范围是 `firefox/_locales/` 中的界面文案，包括菜单、按钮、提示、隐私说明和已收录的本地宿主诊断消息，不包括 AI 生成内容、用户聊天记录或项目文档。当前有 375 条，脚本每次都会读取当前源语言文件，不写死数量。

以下命令从项目根目录运行。Linux 使用 `python3`；Windows 可将其替换为 `py -3` 或 `python`。

## 1. 导出给第三方翻译

例如，从简体中文翻译为阿拉伯语，同时导出两种格式：

```sh
python3 scripts/translate_messages.py export --source-locale zh_CN --locale ar
```

生成文件：

- `dist/translations/ar.ts`
- `dist/translations/ar.po`

**两种格式任选一种交给第三方即可，无需重复翻译或重复导入。** 导出的译文为空，TS 标记为 `unfinished`，即使目标语言已有 `messages.json` 也不会预填旧译文。

如第三方要求英文原文或只收一种格式：

```sh
python3 scripts/translate_messages.py export --source-locale en --locale ar --format po
python3 scripts/translate_messages.py export --source-locale en --locale de --format ts
```

`--source-locale` 默认 `en`，也可以使用已有的 `zh_CN` 或 `zh_TW`。`--locale` 是目标语言，使用 Firefox 支持的语言代码，例如 `ar`、`de`、`fr`、`ja`、`pt-BR`；脚本会把 `pt-BR` 转为目录名 `pt_BR`。

默认导出到 `dist/translations/`；用 `--output-dir 路径` 可指定交付目录。已有同名文件时默认报错，以免覆盖已翻译的文件；确认重新导出时加 `--force`。

第三方需要遵守：

- 只翻译 TS 的 `<translation>` 或 PO 的 `msgstr`；保留原文和语言元数据。
- 保留 TS 的消息 `id` 和 context `<name>`，以及 PO 的 `msgctxt`。这些是 `messages.json` 的键，同样的原文也可能对应不同的键。
- 原样保留 `$arg1$`、`$arg2$` 等占位符及其出现次数，可按目标语言语序调整顺序。
- 保留有意义的首尾空格、换行、链接及 HTML 标记；使用 UTF-8 编码。
- 完成审校后取消 TS 的 `type="unfinished"` 或 PO 的 `fuzzy` 标记。

格式参考：[Qt TS 格式](https://doc.qt.io/qt-6/linguist-ts-file-format.html)、[gettext PO 格式](https://www.gnu.org/software/gettext/manual/html_node/PO-File-Entries.html)。

## 2. 导入翻译结果

假设第三方返回 `dist/translations/ar.po`：

```sh
python3 scripts/translate_messages.py import --input dist/translations/ar.po
```

若返回 TS，则运行：

```sh
python3 scripts/translate_messages.py import --input dist/translations/ar.ts
```

脚本从文件元数据读取源语言、目标语言，生成或更新 `firefox/_locales/ar/messages.json`。只替换文案，`placeholders`、`description` 等字段从当前源语言 JSON 保留。全部验证成功后才原子替换输出文件，失败不会留下半写入的 JSON。

如果第三方移除了语言元数据，需补充参数（源语言必须与导出时一致）：

```sh
python3 scripts/translate_messages.py import --input dist/translations/ar.po --source-locale zh_CN --locale ar
```

显式参数与文件中的语言信息冲突时会报错，不会静默写入另一种语言目录。脚本也拒绝覆盖本次导入的源语言文件。

先输出到其他位置检查，可以使用：

```sh
python3 scripts/translate_messages.py import --input dist/translations/ar.po --output dist/translations/ar.messages.json
```

默认要求所有源文案都有非空、已完成的译文。缺失条目、未知或重复的键、原文已变更、占位符缺失或多出都会报错；应更新翻译后重新导入。TS 的复数/长度变体和 PO 的复数条目不支持，因为当前 JSON 文案结构没有这些形式。

有两种显式放宽选项：

- `--include-unfinished`：第三方已经翻译并审校，但保留了 TS `unfinished` 或 PO `fuzzy` 标记时，允许接收其中的非空译文。占位符和原文检查仍然执行。
- `--allow-incomplete`：分批导入。对本次没有可用译文的键，保留目标语言中现有的有效译文；没有旧译文的键不写入，让 Firefox 使用语言回退。不会把空字符串写入界面。即使用了 `--output`，旧译文仍读取项目的目标语言目录。

## 3. 验证并使用

```sh
python3 scripts/test_translate_messages.py
npm test
npm run lint
npm run build
```

重新加载扩展或安装新构建后，用目标语言的 Firefox 验证界面。导入只负责文案转换；阿拉伯语等语言的从右向左布局、排版与显示效果仍需单独检查。
