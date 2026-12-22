/* Shared by extension pages, background scripts and content scripts. */
(() => {
  if (globalThis.L10n) return;
  const api = globalThis.browser?.i18n || globalThis.chrome?.i18n;
  function get(key, substitutions = []) {
    const values = substitutions.map(value => String(value ?? ""));
    return api?.getMessage(key, values) || key;
  }
  function language() {
    return api?.getUILanguage() || "en";
  }
  function localize(root = document) {
    root.documentElement.lang = language();
    const input = root.getElementById("messageInput");
    if (input) input.lang = language();
    for (const element of root.querySelectorAll("[data-i18n]")) {
      element.textContent = get(element.dataset.i18n);
    }
    for (const element of root.querySelectorAll("[data-i18n-value]")) {
      element.value = get(element.getAttribute("data-i18n-value"));
      element.defaultValue = element.value;
    }
    for (const attribute of ["title", "aria-label", "placeholder"]) {
      for (const element of root.querySelectorAll(`[data-i18n-${attribute}]`)) {
        element.setAttribute(attribute, get(element.getAttribute(`data-i18n-${attribute}`)));
      }
    }
  }
  // Compatibility with diagnostics from the existing native host protocol.
  // Never apply this translation to model deltas, user text or OCR content.
  const nativePatterns = [
    [new RegExp("^初始化本地\\ GenAI\\ 会话失败：([\\s\\S]*?)\\ 无法连接本地\\ AI\\ 运行时，请确认\\ genai\\-nlp\\ 本地模型服务已启动且模型已安装。错误码：([\\s\\S]*?)$"), "native_diagnostic_0"],
    [new RegExp("^初始化\\ GenAI\\ 会话失败，错误码：([\\s\\S]*?)$"), "native_diagnostic_1"],
    [new RegExp("^注册\\ GenAI\\ 工具失败：([\\s\\S]*?)$"), "native_diagnostic_2"],
    [new RegExp("^创建\\ GenAI\\ 工具选择配置失败$"), "native_diagnostic_3"],
    [new RegExp("^创建文字识别会话失败$"), "native_diagnostic_4"],
    [new RegExp("^初始化文字识别会话失败$"), "native_diagnostic_5"],
    [new RegExp("^创建\\ ChatModelConfig\\ 失败$"), "native_diagnostic_6"],
    [new RegExp("^创建\\ GenAiTextSession\\ 失败$"), "native_diagnostic_7"],
    [new RegExp("^GenAI\\ 会话已初始化：([\\s\\S]*?)$"), "native_diagnostic_8"],
    [new RegExp("^读取模型列表失败：创建\\ GenAiTextSession\\ 失败$"), "native_diagnostic_9"],
    [new RegExp("^读取模型列表失败：初始化\\ GenAI\\ 会话失败$"), "native_diagnostic_10"],
    [new RegExp("^native\\ host\\ 已连接$"), "native_diagnostic_11"],
    [new RegExp("^GenAI\\ 会话已就绪$"), "native_diagnostic_12"],
    [new RegExp("^未知消息类型$"), "native_diagnostic_13"],
    [new RegExp("^图片数据为空$"), "native_diagnostic_14"],
    [new RegExp("^图片数据解码失败$"), "native_diagnostic_15"],
    [new RegExp("^正在识别图片文字\\.\\.\\.$"), "native_diagnostic_16"],
    [new RegExp("^当前\\ native\\ host\\ 未启用\\ OCR\\ SDK，请安装\\ libkysdk\\-coreai\\-vision\\-dev\\ 后重新构建。$"), "native_diagnostic_17"],
    [new RegExp("^GenAI\\ 工具调用数据不是有效的\\ JSON\\ 数组$"), "native_diagnostic_18"],
    [new RegExp("^工具结果对应的请求已经结束$"), "native_diagnostic_19"],
    [new RegExp("^找不到等待工具结果的\\ GenAI\\ 会话$"), "native_diagnostic_20"],
    [new RegExp("^工具调用信息或执行结果为空$"), "native_diagnostic_21"],
    [new RegExp("^向\\ GenAI\\ SDK\\ 回传工具结果失败$"), "native_diagnostic_22"],
    [new RegExp("^浏览器工具执行失败：([\\s\\S]*?)$"), "native_diagnostic_23"],
    [new RegExp("^问题内容为空$"), "native_diagnostic_24"],
    [new RegExp("^已有请求正在生成，请等待完成或先停止$"), "native_diagnostic_25"],
    [new RegExp("^提交\\ GenAI\\ 聊天请求失败$"), "native_diagnostic_26"],
    [new RegExp("^结束原因：([\\s\\S]*?)$"), "native_diagnostic_27"]
  ];
  function nativeMessage(text) {
    if (!text || /^zh(?:-|$)/i.test(language())) return text;
    for (const [pattern, key] of nativePatterns) {
      const match = pattern.exec(text);
      if (match) return get(key, match.slice(1));
    }
    return text;
  }
  globalThis.L10n = Object.freeze({ get, language, localize, nativeMessage });
})();
