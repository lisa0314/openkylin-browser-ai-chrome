// Plain HTTP is limited to servers on this machine.
function validateModelEndpoint(endpoint) {
  let url;
  try { url = new URL(endpoint); } catch { throw new Error(L10n.get("settings_invalid_url")); }
  const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !localHttp) || url.username || url.password || url.hash) {
    throw new Error(L10n.get("settings_invalid_url"));
  }
  return url;
}

// Credentials stay in extension-local storage, never in model-list messages.
class ModelStore {
  constructor(api) { this.api = api; this.queue = Promise.resolve(); }

  storage(method, value) {
    return new Promise((resolve, reject) => {
      this.api.storage.local[method](value, result => {
        const error = this.api.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve(result);
      });
    });
  }

  async list() { return (await this.storage("get", "cloudModels")).cloudModels || []; }

  validate(input) {
    const url = validateModelEndpoint(String(input.endpoint || "").trim());
    const model = String(input.model || "").trim();
    if (!model) throw new Error(L10n.get("settings_model_required"));
    return {
      id: typeof input.id === "string" && input.id ? input.id : crypto.randomUUID(),
      displayName: String(input.displayName || "").trim() || model,
      endpoint: url.href, model, apiKey: String(input.apiKey || "").trim(),
      tools: input.tools !== false, vision: input.vision !== false
    };
  }

  mutate(fn) {
    const result = this.queue.then(async () => {
      const models = await this.list();
      const updated = fn(models);
      await this.storage("set", { cloudModels: updated });
      return updated;
    });
    this.queue = result.catch(() => {});
    return result;
  }

  save(input) {
    const model = this.validate(input);
    return this.mutate(models => models.some(item => item.id === model.id)
      ? models.map(item => item.id === model.id ? model : item)
      : [...models, model]);
  }

  remove(id) { return this.mutate(models => models.filter(item => item.id !== id)); }

  async publicModels() {
    return (await this.list()).map(model => ({
      name: model.id, displayName: model.displayName, deployType: "public",
      supportsToolChoice: model.tools !== false, supportsVision: model.vision !== false,
      supportsThinking: false, supportsThinkingToggle: false, supportsWebSearch: false
    }));
  }
}

if (typeof module !== "undefined") module.exports = { ModelStore, validateModelEndpoint };
