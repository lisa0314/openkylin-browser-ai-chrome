// Adapts the openKylin Native Host to the Chrome sidebar's chat protocol.
class SystemAiBackend {
  constructor(panel, tabTools, executeTool, openHost = () => openSystemAiHost(panel)) {
    this.panel = panel;
    this.tabTools = tabTools;
    this.executeTool = executeTool;
    this.openHost = openHost;
    this.models = new Map();
  }

  static complete(modelName, text, { signal, onDelta }, tabTools, openHost) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const id = crypto.randomUUID();
      let content = "";
      let settled = false;

      // A separate, worker-owned connection keeps report generation independent
      // of sidebar lifetime, chat history and the sidebar's active request.
      const backend = new SystemAiBackend({ postMessage }, tabTools, undefined, openHost);
      signal.addEventListener("abort", abort, { once: true });
      backend.enable();

      function finish(error) {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", abort);
        backend.disconnect();
        if (error) reject(error);
        else resolve({ content });
      }

      function abort() {
        finish(signal.reason);
      }

      function postMessage(message) {
        if (settled) return;
        switch (message.type) {
          case "system-ai-models":
            if (!backend.models.has(modelName)) {
              finish(new Error(L10n.get("research_model_changed")));
              return;
            }
            backend.chat({ id, conversationId: id, modelName, text, toolsEnabled: false });
            break;
          case "delta":
            if (typeof message.text !== "string") break;
            if (message.kind !== "reasoning") {
              content += message.text;
              if (content.length > 1000000) {
                finish(new Error(L10n.get("research_invalid_report")));
                return;
              }
            }
            onDelta(message.text, message.kind);
            break;
          case "done":
            finish();
            break;
          case "error":
          case "system-ai-error":
          case "stopped":
            finish(message.interrupted
              ? new DOMException(message.message, SYSTEM_AI_BRIDGE_CLOSED)
              : new Error(message.message || L10n.get("system_ai_disconnected")));
            break;
        }
      }
    });
  }

  enable() {
    this.disconnect();
    try {
      const host = this.openHost();
      this.host = host;
      host.onMessage.addListener(message => {
        if (this.host === host) this.receive(message);
      });
      host.onDisconnect.addListener((_, bridgeError) => {
        const error = chrome.runtime.lastError;
        if (this.host !== host) return;
        const message = bridgeError?.interrupted ? L10n.get("system_ai_bridge_closed")
          : L10n.get("system_ai_unavailable", [bridgeError?.message || error?.message || ""]);
        this.fail(message, bridgeError?.interrupted);
      });
      this.discoveryTimer = setTimeout(() => this.fail(L10n.get("system_ai_timeout")), 10000);
      host.postMessage({ type: "list-models" });
    } catch (error) {
      const interrupted = error.name === SYSTEM_AI_BRIDGE_CLOSED;
      this.fail(interrupted ? L10n.get("system_ai_bridge_closed")
        : L10n.get("system_ai_unavailable", [error.message]), interrupted);
    }
  }

  ocr({ id, image }) {
    if (typeof id !== "string" || !id) return;
    if (!this.host || !this.models.size) {
      this.panel.postMessage({ type: "ocr-error", id, message: L10n.get("system_ai_disconnected") });
      return;
    }
    const maxEncodedSize = 4 * Math.ceil(5 * 1024 * 1024 / 3);
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(image?.mimeType) ||
        typeof image?.base64 !== "string" || !image.base64 || image.base64.length > maxEncodedSize) {
      this.panel.postMessage({ type: "ocr-error", id, message: L10n.get("cloud_image_invalid") });
      return;
    }

    this.cancelOcr();
    // OCR gets its own host connection so removing an image can stop recognition
    // without disconnecting the selected system model or interrupting chat.
    return new Promise(resolve => {
      const request = { id, resolve };
      this.ocrRequest = request;
      const finish = message => {
        if (this.ocrRequest !== request) return;
        this.cancelOcr();
        this.panel.postMessage(message);
      };
      const fail = message => finish({ type: "ocr-error", id, message });
      try {
        const host = request.host = this.openHost();
        host.onMessage.addListener(message => {
          if (message?.id === id && ["ocr-result", "ocr-error"].includes(message.type)) finish(message);
        });
        host.onDisconnect.addListener((_, bridgeError) => {
          const error = chrome.runtime.lastError;
          fail(L10n.get("system_ai_unavailable", [bridgeError?.message || error?.message || ""]));
        });
        request.timer = setTimeout(() => fail(L10n.get("system_ai_ocr_timeout")), 60000);
        host.postMessage({ type: "ocr", id, imageMimeType: image.mimeType, imageBase64: image.base64 });
      } catch (error) {
        fail(L10n.get("system_ai_unavailable", [error.message]));
      }
    });
  }

  cancelOcr(id) {
    const request = this.ocrRequest;
    if (!request || (id && id !== request.id)) return;
    this.ocrRequest = null;
    clearTimeout(request.timer);
    request.host?.disconnect();
    request.resolve();
  }

  receive(message) {
    if (!message || typeof message.type !== "string") return;
    if (this.discoveryTimer) {
      if (message.type === "models") {
        clearTimeout(this.discoveryTimer);
        this.discoveryTimer = null;
        for (const model of Array.isArray(message.models) ? message.models : []) {
          if (typeof model?.name !== "string" || !model.name.trim() || typeof model.deployType !== "string") continue;
          const key = `system-ai:${JSON.stringify([model.deployType, model.name])}`;
          this.models.set(key, model);
        }
        if (!this.models.size) return this.fail(L10n.get("system_ai_no_models"));
        this.panel.postMessage({
          type: "system-ai-models",
          models: Array.from(this.models, ([name, model]) => ({
            name, deployType: model.deployType, displayName: model.displayName || model.name,
            supportsToolChoice: model.supportsToolChoice === true,
            supportsThinking: model.supportsThinking, supportsThinkingToggle: model.supportsThinkingToggle
          }))
        });
      } else if (message.type === "error" ||
        (message.type === "status" && /^(读取模型列表失败|Could not load model list)/.test(message.text || ""))) {
        this.fail(L10n.get("system_ai_no_models"));
      }
      return;
    }

    const request = this.request;
    if (!request || message.conversationId !== request.conversationId) return;
    const terminal = ["done", "error", "stopped"].includes(message.type);
    // The host's stop acknowledgement identifies the conversation only.
    if (message.type !== "stopped" && message.id !== request.id) return;
    if (message.type === "stopped" && !request.stopping) return;
    if (terminal) {
      clearTimeout(this.stopTimer);
      this.tabTools.finish(request);
      this.request = null;
    }
    if (message.type === "tool-call" && !request.stopping && !request.processingTools) {
      void this.handleToolCalls(request, message.calls);
    } else if (terminal || (["delta", "tool-result-accepted"].includes(message.type) && !request.stopping)) {
      this.panel.postMessage({ ...message, id: request.id, backend: "system-ai" });
    }
  }

  chat(message) {
    const model = this.models.get(message.modelName);
    if (!model || !this.host || this.request || !message.id || !message.conversationId || message.image) {
      this.panel.postMessage({
        type: "error", id: message.id, conversationId: message.conversationId, backend: "system-ai",
        message: L10n.get(this.request ? "cloud_busy" : message.image ? "system_ai_image_unsupported" : "system_ai_disconnected")
      });
      return;
    }
    const toolsEnabled = model.supportsToolChoice === true && message.toolsEnabled === true;
    this.request = {
      id: message.id, conversationId: message.conversationId, stopping: false,
      toolsEnabled, actionsAllowed: message.browserActionsAllowed === true, seenCalls: new Set(), toolRounds: 0
    };
    if (toolsEnabled) this.tabTools.begin(message, this.panel);
    try {
      this.host.postMessage({
        type: "chat", id: message.id, conversationId: message.conversationId, text: message.text,
        modelName: model.name, deployType: model.deployType, thinkingEnabled: message.thinkingEnabled === true,
        toolsEnabled, toolChoiceMode: toolsEnabled ? "auto" : "none"
      });
    } catch (error) {
      this.fail(L10n.get("system_ai_unavailable", [error.message]));
    }
  }

  parseToolCall(call, request) {
    const name = call?.function?.name ?? call?.tool_name ?? call?.name;
    const id = call?.call_id ?? call?.id;
    const rawArgs = call?.function?.arguments ?? call?.arguments_json ?? call?.arguments ?? {};
    const args = typeof rawArgs === "string" ? JSON.parse(rawArgs) : rawArgs;
    const readOnly = ["list_open_tabs", "read_tab"].includes(name);
    const allowed = readOnly || (request.actionsAllowed && this.tabTools.handles(name));
    if (typeof id !== "string" || !id || request.seenCalls.has(id) || typeof name !== "string" ||
      !allowed || !args || typeof args !== "object" || Array.isArray(args)) {
      throw new Error(L10n.get("cloud_invalid_response"));
    }
    request.seenCalls.add(id);
    return { id, name, args };
  }

  async handleToolCalls(request, calls) {
    request.processingTools = true;
    const active = () => this.request === request && !request.stopping;
    const { id, conversationId } = request;
    try {
      if (!request.toolsEnabled || !Array.isArray(calls) || !calls.length) {
        throw new Error(L10n.get("cloud_invalid_response"));
      }
      if (++request.toolRounds > 12) throw new Error(L10n.get("cloud_tool_limit"));
      const tools = calls.map(call => this.parseToolCall(call, request));
      this.panel.postMessage({ type: "tool-call", id, conversationId, backend: "system-ai", calls: tools });
      const results = [];
      for (const tool of tools) {
        if (!active()) return;
        let result;
        try {
          result = await this.executeTool(tool, id);
        } catch (error) {
          result = { error: { code: "tool_execution_failed", message: error.message } };
        }
        results.push({ id: tool.id, content: JSON.stringify(result) });
      }
      if (!active()) return;
      const toolCalls = tools.map(({ id, name, args }) => ({
        id, type: "function", function: { name, arguments: JSON.stringify(args) }
      }));
      this.send({
        type: "tool-result", id, conversationId,
        toolCallsJson: JSON.stringify(toolCalls), resultJson: JSON.stringify(results)
      });
      if (active()) this.panel.postMessage({ type: "tool-result-submitted", id, conversationId, backend: "system-ai" });
    } catch (error) {
      if (active()) {
        this.tabTools.finish(request);
        this.send({ type: "tool-failure", id, conversationId, text: error.message });
      }
    } finally {
      request.processingTools = false;
    }
  }

  stop(message) {
    if (!this.request || this.request.id !== message.id) return false;
    if (this.request.stopping) return true;
    this.request.stopping = true;
    this.tabTools.finish(this.request);
    this.stopTimer = setTimeout(() => this.fail(L10n.get("system_ai_disconnected")), 5000);
    this.send({ type: "stop", id: this.request.id, conversationId: this.request.conversationId });
    return true;
  }

  clear(message) {
    if (this.host) this.send({ type: message.type, conversationId: message.conversationId });
  }

  send(message) {
    try {
      this.host.postMessage(message);
    } catch (error) {
      this.fail(L10n.get("system_ai_unavailable", [error.message]));
    }
  }

  fail(message, interrupted = false) {
    const request = this.request;
    this.disconnect();
    if (request) this.panel.postMessage({
      type: "error", id: request.id, conversationId: request.conversationId, backend: "system-ai", message, interrupted
    });
    this.panel.postMessage({ type: "system-ai-error", message, interrupted });
  }

  disconnect() {
    this.cancelOcr();
    clearTimeout(this.discoveryTimer);
    clearTimeout(this.stopTimer);
    this.discoveryTimer = null;
    this.models.clear();
    if (this.request) this.tabTools.finish(this.request);
    this.request = null;
    const host = this.host;
    this.host = null;
    host?.disconnect();
  }
}
