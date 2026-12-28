# Firefox 系统集成

当前扩展已改为直接访问用户配置的 OpenAI 兼容云端接口，不再需要注册 Native Messaging Host、安装 DEB 宿主包或配置系统 AI 子系统。

系统预装时仅需部署经签名的扩展；具体 Firefox 企业策略由系统集成项目维护。独立扩展使用 ID `openkylin-browser-ai-cloud@openkylin.top`。用户首次打开侧边栏后，在模型设置中配置接口和密钥，不把真实密钥预置进扩展包或系统镜像。

旧的宿主安装与实验性策略修改脚本已移除。此次源码变更不修改本机 Firefox 策略，也不卸载已安装的宿主软件包。需要清理旧系统包时由系统维护者单独处理。

## Chrome 的可选系统 AI

在 openKylin 3.0 上，安装并配置系统 AI 子系统及 `kylin-genai-native-host`。由系统宿主包把 [Chrome 注册文件](../native-host/chrome/org.openkylin.browser_ai.json) 安装到 `/etc/opt/chrome/native-messaging-hosts/`。Chromium 使用 `/etc/chromium/native-messaging-hosts/`。注册文件授权 Chrome 商店版的扩展 ID。

本地测试未打包的扩展时，从 `chrome://extensions` 复制其 ID，替换测试注册文件中 `allowed_origins` 的扩展 ID。将测试文件保存为 `~/.config/google-chrome/NativeMessagingHosts/org.openkylin.browser_ai.json`。保留末尾的斜杠。

打开侧栏右上角的设置菜单，启用「切换到 openKylin AI 子系统」并授权。连接成功后，下拉列表显示系统模型。关闭该选项就能切回之前配置的 OpenAI 兼容接口。扩展会分别记住两种模式选过的模型。支持工具调用的系统模型也可打开、切换、刷新或关闭标签页，以及收藏网页。关闭标签页前需要确认。图片和网页调研需要切回自定义接口。
