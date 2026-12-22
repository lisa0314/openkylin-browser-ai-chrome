(() => {
  const byId = id => document.getElementById(id);
  const dialog = byId("modelSettingsDialog");
  const editor = byId("modelEditorDialog");
  const form = byId("modelEditorForm");
  const status = byId("modelSettingsStatus");
  const editorStatus = byId("modelEditorStatus");
  let models = [];
  let editingId = "";
  let revision = 0;
  let busy = false;
  const actionIcons = {
    edit: "M14 6l4 4M4 20l4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11L4 20z",
    delete: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"
  };

  async function request(type, data = {}) {
    const result = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type, ...data }, response => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message)); else resolve(response);
      });
    });
    if (!result?.ok) throw new Error(result?.error || L10n.get("settings_failed"));
    return result;
  }

  function showStatus(element, text, error = false) {
    element.textContent = text;
    element.dataset.error = String(error);
  }

  function edit(model = {}) {
    revision++;
    editingId = model.id || "";
    byId("modelEditorTitle").textContent = L10n.get(editingId ? "settings_edit" : "settings_add");
    byId("modelDisplayName").value = model.displayName || "";
    byId("modelEndpoint").value = model.endpoint || "";
    byId("modelApiKey").value = model.apiKey || "";
    byId("modelApiKey").type = "password";
    byId("toggleApiKey").setAttribute("aria-pressed", "false");
    byId("modelApiName").value = model.model || "";
    byId("modelTools").checked = model.tools !== false;
    byId("modelVision").checked = model.vision !== false;
    showStatus(editorStatus, "");
    editor.showModal();
  }

  function draft() {
    return {
      id: editingId, displayName: byId("modelDisplayName").value,
      endpoint: byId("modelEndpoint").value, apiKey: byId("modelApiKey").value,
      model: byId("modelApiName").value,
      tools: byId("modelTools").checked, vision: byId("modelVision").checked
    };
  }

  function render() {
    const list = byId("configuredModels");
    list.replaceChildren();
    byId("noConfiguredModels").hidden = models.length > 0;
    for (const model of models) {
      const row = document.createElement("li");
      row.className = "configured-model";
      const title = document.createElement("strong");
      title.textContent = model.displayName;
      title.title = model.displayName;
      const actions = document.createElement("div");
      actions.className = "model-row-actions";
      for (const [action, iconPath] of Object.entries(actionIcons)) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `secondary model-row-action model-row-action-${action}`;
        const label = L10n.get(`settings_${action}`);
        button.title = label;
        button.setAttribute("aria-label", label);
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("class", "button-icon");
        svg.setAttribute("aria-hidden", "true");
        const path = document.createElementNS(svg.namespaceURI, "path");
        path.setAttribute("d", iconPath);
        svg.append(path);
        button.append(svg);
        button.addEventListener("click", async () => {
          if (action === "edit") return edit(model);
          if (!await SidebarDialogs.confirm(L10n.get("settings_delete_confirm", [model.displayName]))) return;
          try { await request("model-settings-delete", { id: model.id }); await refresh(); }
          catch (error) { showStatus(status, error.message, true); }
        });
        actions.append(button);
      }
      row.append(title, actions);
      list.append(row);
    }
  }

  async function refresh() {
    models = (await request("model-settings-list")).models;
    render();
  }

  async function open() {
    if (byId("aboutDialog").open) byId("aboutDialog").close();
    if (!dialog.open) dialog.showModal();
    showStatus(status, "");
    try { await refresh(); } catch (error) { showStatus(status, error.message, true); }
  }

  byId("modelSettingsButton").addEventListener("click", open);
  byId("closeModelSettings").addEventListener("click", () => dialog.close());
  byId("addModelButton").addEventListener("click", () => edit());
  byId("cancelModelEdit").addEventListener("click", () => editor.close());
  byId("toggleApiKey").addEventListener("click", () => {
    const field = byId("modelApiKey");
    field.type = field.type === "password" ? "text" : "password";
    byId("toggleApiKey").setAttribute("aria-pressed", String(field.type === "text"));
  });
  editor.addEventListener("close", () => {
    revision++;
    byId("modelApiKey").value = "";
  });
  dialog.addEventListener("close", () => { models = []; });
  form.addEventListener("input", () => { revision++; showStatus(editorStatus, ""); });

  async function submit(test) {
    if (busy || !form.reportValidity()) return;
    busy = true;
    const currentRevision = revision;
    byId("testModelConnection").disabled = true;
    byId("saveModelButton").disabled = true;
    showStatus(editorStatus, L10n.get(test ? "settings_testing" : "settings_saving"));
    try {
      await request(test ? "model-settings-test" : "model-settings-save", { model: draft() });
      if (currentRevision !== revision || !editor.open) return;
      if (test) showStatus(editorStatus, L10n.get("settings_test_success"));
      else { editor.close(); await refresh(); }
    } catch (error) {
      if (currentRevision === revision && editor.open) showStatus(editorStatus, error.message, true);
    } finally {
      busy = false;
      byId("testModelConnection").disabled = false;
      byId("saveModelButton").disabled = false;
    }
  }
  form.addEventListener("submit", event => { event.preventDefault(); submit(false); });
  byId("testModelConnection").addEventListener("click", () => submit(true));
  globalThis.ModelSettings = { open };
})();
