> 历史演示：此目录包含旧版 0.1.0 及其系统依赖说明，不用于当前云端版本。当前安装与构建请参阅根目录 README.md。

# 未签名扩展持久安装演示

这个目录是 openKylin Firefox 定制方案的隔离演示。它把 Firefox 扩展打成未签名的 `.xpi`，放进一个单独的 Firefox profile，并在该 profile 的 `user.js` 中写入：

```js
user_pref("xpinstall.signatures.required", false);
```

演示 profile 不会复用当前 Firefox 的 profile，也不会修改 `/opt/apps/net.mozilla.firefox` 下的文件。关闭签名校验会降低扩展安装安全性，只应当用于发行版开发和验证环境。

## 运行演示

在项目根目录执行：

```bash
demo/unsigned-firefox/setup.sh
demo/unsigned-firefox/run.sh
```

`setup.sh` 会完成以下工作：

1. 从 `firefox/` 目录重新生成 `openkylin-browser-ai-0.1.0-unsigned.xpi`；
2. 创建 `demo/unsigned-firefox/profile/`；
3. 将 XPI 放到 profile 的 `extensions/` 目录，使它随该 profile 启动；
4. 写入只对该 profile 生效的 `user.js`；
5. 仅当用户目录中还没有 `org.openkylin.browser_ai.json` 时，才注册本地宿主。

启动后可以打开 `about:addons`，确认“小K网页助手”已安装；再打开任意网页，点击工具栏扩展图标即可查看侧栏。扩展 ID 与本地宿主授权保持为 `openkylin-browser-ai@openkylin.top`。

`run.sh` 会优先使用 `~/.local/opt/firefox-devedition/firefox`（如果存在），否则要求通过 `FIREFOX_BIN` 指定 Developer Edition、Nightly 或 openKylin 定制 Firefox。它会拒绝直接启动本机的 Mozilla Release 版，避免 Firefox 启动时删除未签名 XPI：

```bash
FIREFOX_BIN=/path/to/custom/firefox demo/unsigned-firefox/run.sh
```

## 验证结果的含义

普通 Mozilla Release 版通常在编译时强制要求扩展签名，单独写 `xpinstall.signatures.required=false` 可能仍会被忽略。脚本会把 profile 配置写好，但如果 `about:addons` 没有显示扩展，这说明当前 `/opt/apps/net.mozilla.firefox` 是强制验签构建，不是脚本失败。

这种情况下需要使用 Firefox Developer Edition/Nightly 或 openKylin 自己编译的 unbranded/custom Firefox。定制 Firefox 的构建配置应包含：

```mozconfig
ac_add_options MOZ_REQUIRE_SIGNING=0
```

然后用定制构建运行同一个 profile；扩展、宿主和 profile 无需改变。正式发行版建议把该配置放进专用 openKylin Firefox 构建，而不要通过修改用户现有 profile 绕过安全策略。

## 清理演示

先关闭由 `run.sh` 启动的 Firefox，再执行：

```bash
demo/unsigned-firefox/reset.sh
```

它只删除本演示 profile 和生成的未签名 XPI，不删除系统 Firefox、不修改当前 Firefox 的 profile，也不删除已有的 native host 注册。若 `setup.sh` 新建了宿主注册文件，`reset.sh` 会一并删除该文件；如果原来已有文件，则会保留。
