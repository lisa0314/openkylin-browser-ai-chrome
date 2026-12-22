const checkModelEndpoint = typeof module === "undefined"
  ? validateModelEndpoint : require("./model_store.js").validateModelEndpoint;

class CloudApiError extends Error {
  constructor(message, status = 0, toolsUnsupported = false, imageUnsupported = false) {
    super(message);
    this.status = status;
    this.toolsUnsupported = toolsUnsupported;
    this.imageUnsupported = imageUnsupported;
  }
}

class OpenAIClient {
  constructor(fetchImpl = globalThis.fetch, timeoutMs = 120000) {
    // Keep the original receiver for the browser's fetch implementation.
    this.fetch = fetchImpl.bind(globalThis);
    this.timeoutMs = timeoutMs;
  }

  async complete(config, body, { signal, onDelta = () => {} } = {}) {
    const endpoint = checkModelEndpoint(config.endpoint).href;
    const hasImages = body.messages?.some(message => Array.isArray(message.content) &&
      message.content.some(part => part.type === "image_url"));
    const imageUnsupported = raw => {
      let text = raw;
      try {
        const parsed = JSON.parse(raw);
        const error = parsed.error || parsed;
        if (typeof error.message === "string") text = `${error.message} ${error.code || ""}`;
      } catch { /* Plain-text provider errors are also supported. */ }
      const invalidImage = /(?:image|file).{0,20}(?:format|encoding|size|resolution|dimensions)|invalid_image|corrupt|malformed|base64/i.test(text);
      return Boolean(hasImages && !invalidImage && (
      /(?:image|vision|multimodal).{0,100}(?:not.supported|unsupported|not.allowed|only.supported)|(?:not.support|doesn't.support|cannot.process|can't.process).{0,60}(?:image|vision|multimodal)|text[- ]only|only.supports?.{0,15}text|unsupported_(?:image_input|image_url|vision|multimodal)/i.test(text) ||
      /content.{0,80}(?:expected|must.be|should.be).{0,20}(?:a )?string/i.test(text) ||
      /不支持.{0,30}(?:图片|图像|视觉|多模态)|(?:图片|图像|视觉|多模态).{0,30}不支持/.test(text)
      ));
    };
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    let timeout;
    let timedOut = false;
    const resetTimeout = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => { timedOut = true; controller.abort(); }, this.timeoutMs);
    };
    resetTimeout();
    let reader;
    try {
      if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
      const headers = { "Content-Type": "application/json" };
      if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
      const response = await this.fetch(endpoint, {
        method: "POST", headers, body: JSON.stringify({ ...body, model: config.model }),
        signal: controller.signal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer"
      });
      // Bound both streamed events and error/non-streaming bodies.
      reader = response.body?.getReader();
      if (!reader) throw new CloudApiError(L10n.get("cloud_invalid_response"));
      const decoder = new TextDecoder();
      let bytes = 0;
      const read = async () => {
        const part = await reader.read();
        resetTimeout();
        bytes += part.value?.byteLength || 0;
        if (bytes > 8 * 1024 * 1024) throw new CloudApiError(L10n.get("cloud_invalid_response"));
        return { done: part.done, text: decoder.decode(part.value, { stream: !part.done }) };
      };
      const readText = async () => {
        let text = "";
        while (true) { const part = await read(); text += part.text; if (part.done) return text; }
      };
      if (!response.ok) {
        const text = await readText();
        // Never surface an endpoint's raw error body: it may echo credentials.
        const unsupported = [400, 422].includes(response.status) &&
          /tools?|tool_choice|function.call/i.test(text) &&
          /not.support|unsupported|not.allowed|unknown.parameter|unrecognized/i.test(text);
        const unsupportedImage = [400, 415, 422, 501].includes(response.status) && imageUnsupported(text);
        throw new CloudApiError(L10n.get(unsupportedImage ? "cloud_image_unsupported" : "cloud_http_error", [response.status]),
          response.status, unsupported, unsupportedImage);
      }
      let content = "";
      const calls = new Map();
      let finished = false;
      const consume = (data, streaming) => {
        if (!data || typeof data !== "object") throw new CloudApiError(L10n.get("cloud_invalid_response"));
        if (data.error) {
          const unsupportedImage = imageUnsupported(JSON.stringify(data.error));
          throw new CloudApiError(L10n.get(unsupportedImage ? "cloud_image_unsupported" : "cloud_invalid_response"), 0, false, unsupportedImage);
        }
        const choice = data.choices?.find(choice => choice.index === 0 || choice.index === undefined);
        if (!choice) return;
        // Never execute tool arguments from a truncated or filtered completion.
        if (choice.finish_reason && !["stop", "tool_calls"].includes(choice.finish_reason)) {
          throw new CloudApiError(L10n.get("cloud_invalid_response"));
        }
        const delta = streaming ? choice.delta : choice.message;
        if (typeof delta?.content === "string") {
          content += delta.content;
          onDelta(delta.content, "assistant");
        }
        const reasoning = delta?.reasoning_content ?? delta?.reasoning;
        if (typeof reasoning === "string") onDelta(reasoning, "reasoning");
        for (const [position, fragment] of (delta?.tool_calls || []).entries()) {
          if (fragment.type && fragment.type !== "function") throw new CloudApiError(L10n.get("cloud_invalid_response"));
          const index = streaming ? fragment.index : position;
          if (!Number.isInteger(index) || index < 0 || index > 63) throw new CloudApiError(L10n.get("cloud_invalid_response"));
          const call = calls.get(index) || { id: "", type: "function", function: { name: "", arguments: "" } };
          if (fragment.id) call.id = fragment.id;
          if (fragment.function?.name) call.function.name += fragment.function.name;
          if (typeof fragment.function?.arguments === "string") call.function.arguments += fragment.function.arguments;
          calls.set(index, call);
        }
        if (!streaming || choice.finish_reason) finished = true;
      };
      if (!response.headers.get("content-type")?.includes("text/event-stream")) {
        consume(JSON.parse(await readText()), false);
      } else {
        let buffer = "";
        let dataLines = [];
        let doneMarker = false;
        const dispatch = () => {
          const data = dataLines.join("\n");
          dataLines = [];
          if (!data) return;
          if (data.trim() === "[DONE]") { doneMarker = true; return; }
          consume(JSON.parse(data), true);
        };
        while (!doneMarker) {
          const part = await read();
          buffer += part.text;
          let newline;
          while ((newline = buffer.indexOf("\n")) !== -1) {
            const line = buffer.slice(0, newline).replace(/\r$/, "");
            buffer = buffer.slice(newline + 1);
            if (!line) dispatch();
            else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
            if (doneMarker) break;
          }
          if (part.done) {
            if (buffer.startsWith("data:")) dataLines.push(buffer.slice(5).trimStart());
            dispatch();
            break;
          }
        }
        // A bare EOF without a completion marker is an interrupted response.
        if (!doneMarker && !finished) throw new CloudApiError(L10n.get("cloud_invalid_response"));
        // A transport marker alone cannot prove a streamed tool call is complete.
        if (calls.size && !finished) throw new CloudApiError(L10n.get("cloud_invalid_response"));
      }
      if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
      const toolCalls = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, call]) => call);
      if ((!content && !toolCalls.length) || toolCalls.some(call => !call.id || !call.function.name)) {
        throw new CloudApiError(L10n.get("cloud_invalid_response"));
      }
      return { role: "assistant", content: content || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) };
    } catch (error) {
      if (timedOut) throw new CloudApiError(L10n.get("cloud_timeout"));
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (error instanceof CloudApiError) throw error;
      throw new CloudApiError(L10n.get(error instanceof SyntaxError ? "cloud_invalid_response" : "cloud_network_error"));
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      try { await reader?.cancel(); } catch { /* The connection may already be closed. */ }
    }
  }
}

if (typeof module !== "undefined") module.exports = { OpenAIClient, CloudApiError };
