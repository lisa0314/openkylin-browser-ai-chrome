// Owns request lifetimes and model history; the sidebar protocol is unchanged.
class CloudBackend {
  constructor({ store, client, tools, systemPrompt, executeTool, begin, finish }) {
    Object.assign(this, { store, client, tools, systemPrompt, executeTool, begin, finish });
    this.requests = new Map();
    this.historyQueue = Promise.resolve();
  }

  historyTask(task) {
    const result = this.historyQueue.then(task);
    this.historyQueue = result.catch(() => {});
    return result;
  }

  historyKey(id) { return `cloudHistory:${id}`; }
  assertActive(context) {
    if (context.controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
  }

  emit(context, type, fields = {}) {
    if (context.controller.signal.aborted) return;
    try { context.port.postMessage({ type, id: context.message.id, conversationId: context.message.conversationId, ...fields }); }
    catch { this.cancel(context); }
  }

  cancel(context, notify = false) {
    if (context.controller.signal.aborted) return;
    if (notify) this.emit(context, "stopped");
    context.controller.abort();
    this.finish(context.message);
    if (this.requests.get(context.message.id) === context) this.requests.delete(context.message.id);
  }

  disconnect(port) {
    for (const context of this.requests.values()) if (context.port === port) this.cancel(context);
  }

  stop(message, port) {
    for (const context of this.requests.values()) {
      if (context.port === port && (message.id ? context.message.id === message.id : context.message.conversationId === message.conversationId)) {
        this.cancel(context, true);
      }
    }
  }

  async dispatch(message, port) {
    if (message.type === "ping") return port.postMessage({ type: "status", text: L10n.get("cloud_ready") });
    if (message.type === "list-models") return port.postMessage({ type: "models", models: await this.store.publicModels() });
    if (message.type === "stop") return this.stop(message, port);
    if (["clear", "delete-conversation"].includes(message.type)) {
      // Conversation removal invalidates all requests using its history.
      for (const context of this.requests.values()) {
        if (context.message.conversationId === message.conversationId) this.cancel(context, true);
      }
      await this.historyTask(() => this.store.storage("remove", this.historyKey(message.conversationId)));
      return port.postMessage({ type: message.type === "clear" ? "cleared" : "deleted", conversationId: message.conversationId });
    }
    if (message.type !== "chat") return;
    if (!message.id || !message.conversationId || this.requests.has(message.id) ||
        [...this.requests.values()].some(ctx => ctx.message.conversationId === message.conversationId)) {
      throw new Error(L10n.get("cloud_busy"));
    }
    const context = { message, port, controller: new AbortController() };
    this.requests.set(message.id, context);
    try {
      this.begin(message, port);
      const models = await this.store.list();
      this.assertActive(context);
      const config = models.find(model => model.id === message.modelName);
      if (!config) throw new Error(L10n.get("cloud_no_model"));
      await this.chat(context, config);
    } catch (error) {
      if (!context.controller.signal.aborted) this.emit(context, "error", { message: error.message });
    } finally {
      if (this.requests.get(message.id) === context) {
        this.requests.delete(message.id);
        this.finish(message);
      }
    }
  }

  async persist(context, history) {
    await this.historyTask(async () => {
      this.assertActive(context);
      await this.store.storage("set", { [this.historyKey(context.message.conversationId)]: history });
    });
    this.assertActive(context);
  }

  async chat(context, config) {
    const { message } = context;
    const key = this.historyKey(message.conversationId);
    const saved = await this.historyTask(() => this.store.storage("get", key));
    this.assertActive(context);
    const identity = JSON.stringify([config.id, config.endpoint, config.model]);
    // A changed endpoint/model starts a fresh context instead of silently
    // forwarding an earlier provider's conversation to another provider.
    const turns = saved[key]?.identity === identity ? saved[key].turns.slice(-19) : [];
    if (typeof message.text !== "string" || !message.text.trim()) throw new Error(L10n.get("cloud_invalid_response"));
    const turn = [{ role: "user", content: this.userContent(message) }];
    if (config.vision === false && [...turns.flat(), ...turn].some(item =>
      Array.isArray(item.content) && item.content.some(part => part.type === "image_url"))) {
      throw new Error(L10n.get("cloud_image_unsupported"));
    }
    let tools = config.tools !== false && message.toolsEnabled !== false ? this.tools.filter(tool =>
      message.browserActionsAllowed === true || ["list_open_tabs", "read_tab", "submit_comparison_report"].includes(tool.function.name)) : [];
    const allowedNames = new Set(tools.map(tool => tool.function.name));
    const seenCalls = new Set();
    for (let round = 0; round < 12; round++) {
      this.assertActive(context);
      const body = {
        messages: [{ role: "system", content: this.systemPrompt }, ...turns.flat(), ...turn],
        stream: true, ...(tools.length ? { tools, tool_choice: "auto" } : {})
      };
      let response;
      try {
        response = await this.client.complete(config, body, {
          signal: context.controller.signal,
          onDelta: (text, kind) => this.emit(context, "delta", { text, kind })
        });
      } catch (error) {
        if (error.imageUnsupported) throw new Error(L10n.get("cloud_image_unsupported"));
        if (round === 0 && tools.length && error.toolsUnsupported) {
          // Read-only workflows (including comparison) need tools; ordinary
          // user chat may continue without them, with an explicit notice.
          if (message.browserActionsAllowed !== true) throw new Error(L10n.get("cloud_tools_unsupported"));
          tools = [];
          allowedNames.clear();
          this.emit(context, "status", { text: L10n.get("cloud_tool_fallback") });
          continue;
        }
        throw error;
      }
      this.assertActive(context);
      turn.push(response);
      const calls = response.tool_calls || [];
      if (!calls.length) {
        await this.persist(context, { identity, turns: [...turns, turn] });
        this.emit(context, "done");
        return;
      }
      // Parse the whole batch before executing or showing structured reports.
      const parsed = calls.map(call => {
        if (!allowedNames.has(call.function.name) || seenCalls.has(call.id)) throw new Error(L10n.get("cloud_invalid_response"));
        seenCalls.add(call.id);
        let args;
        try { args = JSON.parse(call.function.arguments || "{}"); } catch { throw new Error(L10n.get("cloud_invalid_response")); }
        if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error(L10n.get("cloud_invalid_response"));
        return { id: call.id, name: call.function.name, args };
      });
      this.emit(context, "tool-call", { calls });
      for (const tool of parsed) {
        this.assertActive(context);
        let result;
        try { result = await this.executeTool(tool, message.id); }
        catch (error) { result = { error: { code: "tool_execution_failed", message: error.message } }; }
        this.assertActive(context);
        turn.push({ role: "tool", tool_call_id: tool.id, content: JSON.stringify(result) });
      }
      await this.persist(context, { identity, turns: [...turns, turn] });
      this.emit(context, "tool-result-submitted", { tools: parsed.map(tool => tool.name) });
      this.emit(context, "tool-result-accepted");
    }
    throw new Error(L10n.get("cloud_tool_limit"));
  }

  userContent(message) {
    if (!message.image) return message.text;
    const { mimeType, base64 } = message.image;
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mimeType) ||
        typeof base64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length > 4 * Math.ceil(5 * 1024 * 1024 / 3)) {
      throw new Error(L10n.get("cloud_image_invalid"));
    }
    return [
      { type: "text", text: message.text },
      { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}` } }
    ];
  }
}

if (typeof module !== "undefined") module.exports = { CloudBackend };
