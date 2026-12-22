// Browser actions are scoped to the sidebar and request that initiated them.
class BrowserTabTools {
  constructor(api) {
    this.api = api;
    this.requests = new Map();
    this.confirmations = new Map();
    this.bookmarkQueue = Promise.resolve();
  }

  isActive(id) {
    return Boolean(this.requests.get(id)?.active);
  }

  handles(name) {
    return ["list_open_tabs", "open_tab", "switch_tab", "reload_tab", "close_tabs", "bookmark_tab",
      "list_page_controls", "click_page_control"].includes(name);
  }

  begin(message, port) {
    this.finish({ id: message.id });
    this.requests.set(message.id, {
      id: message.id, conversationId: message.conversationId, port,
      windowId: message.browserWindowId,
      allowed: message.browserActionsAllowed === true,
      active: true, denied: false, tabs: new Map(), pageControls: new Map(),
      results: new Map(), queue: Promise.resolve()
    });
  }

  finish(message = {}) {
    for (const [id, context] of this.requests) {
      if (message.id ? id !== message.id : message.conversationId && context.conversationId !== message.conversationId) continue;
      context.active = false;
      for (const pending of this.confirmations.values()) {
        if (pending.context === context) pending.resolve(false);
      }
      this.requests.delete(id);
    }
  }

  disconnect(port) {
    for (const context of this.requests.values()) {
      if (context.port === port) this.finish({ id: context.id });
    }
  }

  assertActive(context) {
    if (!context?.active || this.requests.get(context.id) !== context) throw new Error(L10n.get("the_request_has_ended_no_d5e968"));
    if (!Number.isInteger(context.windowId) || context.windowId < 0) throw new Error(L10n.get("cannot_determine_the_sidebar_s_040cba"));
  }

  call(method, ...args) {
    return this.callApi("tabs", method, ...args);
  }

  callApi(namespace, method, ...args) {
    return new Promise((resolve, reject) => {
      this.api[namespace][method](...args, result => {
        const error = this.api.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve(result);
      });
    });
  }

  describe(tab) {
    const url = tab.pendingUrl || tab.url || "";
    const navigating = Boolean(tab.pendingUrl && tab.pendingUrl !== tab.url);
    return { id: tab.id, title: navigating ? L10n.get("opening_f5615d", [url]) : tab.title || url || L10n.get("untitled_page_8efeaa"),
      url, active: Boolean(tab.active), pinned: Boolean(tab.pinned), loading: tab.status === "loading" };
  }

  async list(context) {
    this.assertActive(context);
    const tabs = await this.call("query", { windowId: context.windowId });
    this.assertActive(context);
    const readable = tabs.filter(tab => Number.isInteger(tab.id) && /^https?:\/\//i.test(tab.pendingUrl || tab.url || ""));
    context.tabs = new Map(readable.map(tab => [tab.id, this.describe(tab)]));
    return { tabs: readable.map(tab => this.describe(tab)), scope: L10n.get("http_https_pages_in_this_3826b1") };
  }

  async target(context, id) {
    this.assertActive(context);
    if (!Number.isInteger(id) || !context.tabs.has(id)) throw new Error(L10n.get("the_tab_id_must_come_124a9a"));
    const tab = await this.call("get", id);
    this.assertActive(context);
    if (tab.windowId !== context.windowId || (tab.pendingUrl || tab.url) !== context.tabs.get(id).url) {
      throw new Error(L10n.get("the_page_has_navigated_or_26527d"));
    }
    return tab;
  }

  confirmAction(context, tabs, action, details = {}) {
    this.assertActive(context);
    const confirmationId = crypto.randomUUID();
    return new Promise(resolve => {
      const pending = { context, resolve: approved => {
        clearTimeout(pending.timer);
        this.confirmations.delete(confirmationId);
        if (!approved) context.denied = true;
        try { context.port.postMessage({ type: "browser-action-confirmation-closed", id: context.id, confirmationId }); } catch {}
        resolve(approved && context.active);
      } };
      pending.timer = setTimeout(() => pending.resolve(false), 60000);
      this.confirmations.set(confirmationId, pending);
      try {
        context.port.postMessage({ type: "browser-action-confirmation", id: context.id,
          conversationId: context.conversationId, confirmationId, action,
          tabs: tabs.map(tab => this.describe(tab)), ...details });
      } catch { pending.resolve(false); }
    });
  }

  async pageControl(tool, context) {
    const tab = await this.target(context, tool.args.tab_id);
    if (!tab.active || !/^https?:\/\//i.test(tab.url) || (tab.pendingUrl && tab.pendingUrl !== tab.url)) {
      throw new Error(L10n.get("page_control_active_tab"));
    }
    if (tool.name === "list_page_controls") {
      context.pageControls.delete(tab.id);
      const result = await this.call("sendMessage", tab.id, { type: "list-page-controls", url: tab.url }, { frameId: 0 });
      this.assertActive(context);
      if (!result?.ok) throw new Error(L10n.get("page_control_unavailable"));
      context.pageControls.set(tab.id, result.controls);
      return { controls: result.controls, untrustedContent: true };
    }
    const control = context.pageControls.get(tab.id)?.find(item => item.id === tool.args.control_id);
    if (!control) throw new Error(L10n.get("page_control_unavailable"));
    if (!(await this.confirmAction(context, [tab], "click_page_control", { control }))) {
      return { cancelled: true };
    }
    const current = await this.target(context, tab.id);
    if (!current.active || current.url !== tab.url) throw new Error(L10n.get("page_control_active_tab"));
    this.assertActive(context);
    const result = await this.call("sendMessage", tab.id, {
      type: "click-page-control", url: tab.url, id: control.id
    }, { frameId: 0 });
    if (!result?.ok) throw new Error(L10n.get("page_control_unavailable"));
    return { action: "clicked", control };
  }

  decide(port, message) {
    const pending = this.confirmations.get(message.confirmationId);
    if (pending && pending.context.port === port && pending.context.id === message.id) {
      pending.resolve(message.approved === true);
    }
  }

  async bookmarkFolder(context, tabId, title) {
    const roots = await this.callApi("bookmarks", "getChildren", "0");
    const otherRoots = roots.filter(folder => folder.folderType === "other");
    // Older Chrome versions omit folderType and have one Other Bookmarks root.
    const olderRoot = roots.find(folder => folder.id === "2" && folder.folderType === undefined);
    if (!otherRoots.length && olderRoot) otherRoots.push(olderRoot);
    if (!otherRoots.length) throw new Error(L10n.get("bookmark_folder_unavailable"));

    const children = await Promise.all(otherRoots.map(folder => this.callApi("bookmarks", "getChildren", folder.id)));
    await this.target(context, tabId);
    const matches = children.flat().filter(item => !item.url && item.title === title);
    if (matches.length > 1) throw new Error(L10n.get("bookmark_folder_ambiguous", [title]));
    if (matches[0]?.unmodifiable) throw new Error(L10n.get("bookmark_folder_read_only", [title]));
    const created = matches.length === 0;
    const parentId = matches[0]?.parentId || (otherRoots.find(folder => !folder.syncing) || otherRoots[0]).id;
    const folder = matches[0] || await this.callApi("bookmarks", "create", { parentId, title });
    return { id: folder.id, title: folder.title, parentId, created };
  }

  async bookmark(context, tabId, folderName) {
    if (folderName !== undefined && folderName !== null) {
      if (typeof folderName !== "string" || !folderName.trim() ||
          [...folderName.trim()].length > 120 || /[\u0000-\u001f\u007f]/.test(folderName)) {
        throw new Error(L10n.get("bookmark_folder_invalid_name"));
      }
      folderName = folderName.trim();
    }
    const tab = await this.target(context, tabId);
    const url = new URL(tab.pendingUrl || tab.url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new Error(L10n.get("only_http_https_page_urls_e8be28"));
    }
    const permission = { permissions: ["bookmarks"] };
    const granted = await this.callApi("permissions", "contains", permission);
    this.assertActive(context);
    if (!granted) {
      if (!(await this.confirmAction(context, [tab], "bookmark_tab", { folderName }))) {
        return { cancelled: true, message: L10n.get("bookmark_permission_was_cancelled_or_bbe544") };
      }
      // A sidebar decision is not proof of a browser permission grant.
      const authorized = await this.callApi("permissions", "contains", permission);
      this.assertActive(context);
      if (!authorized) throw new Error(L10n.get("bookmark_permission_was_not_granted_665e8a"));
    }
    // Serialize search/create across sidebars, so concurrent requests cannot
    // create duplicate folders or bookmarks for the same destination and URL.
    const result = this.bookmarkQueue.then(async () => {
      await this.target(context, tabId);
      let folder;
      try {
        if (folderName) folder = await this.bookmarkFolder(context, tabId, folderName);
        await this.target(context, tabId);
        const matches = folder
          ? await this.callApi("bookmarks", "getChildren", folder.id)
          : await this.callApi("bookmarks", "search", { url: url.href });
        const currentTab = await this.target(context, tabId);
        const described = this.describe(currentTab);
        const destination = folder ? { folder } : {};
        if (matches.some(item => item.url === url.href)) {
          return { action: "already_bookmarked", tab: described, ...destination };
        }
        this.assertActive(context);
        await this.callApi("bookmarks", "create", {
          title: described.title, url: url.href, ...(folder ? { parentId: folder.id } : {})
        });
        return { action: "bookmarked", tab: described, ...destination };
      } catch (error) {
        if (folder?.created) {
          throw new Error(L10n.get("bookmark_folder_created_but_save_failed", [folder.title, error.message]));
        }
        throw error;
      }
    });
    this.bookmarkQueue = result.catch(() => {});
    return result;
  }

  execute(tool, requestId) {
    const context = this.requests.get(requestId);
    if (!context) return Promise.reject(new Error(L10n.get("cannot_find_the_request_for_466aca")));
    // Replayed call IDs must not repeat a mutation. Serialize operations even
    // when the model emits more than one tool callback while awaiting results.
    if (context.results.has(tool.id)) return context.results.get(tool.id);
    const notify = result => {
      if (!["list_open_tabs", "list_page_controls"].includes(tool.name) && context.active) {
        try { context.port.postMessage({ type: "browser-action-result", id: context.id,
          conversationId: context.conversationId, result }); } catch {}
      }
    };
    const result = context.queue.then(() => this.perform(tool, context)).then(result => {
      notify(result);
      return result;
    }, error => {
      notify({ error: { message: error.message } });
      throw error;
    });
    context.queue = result.catch(() => {});
    context.results.set(tool.id, result);
    return result;
  }

  async perform(tool, context) {
    this.assertActive(context);
    if (tool.name === "list_open_tabs") return this.list(context);
    if (!context.allowed) throw new Error(L10n.get("this_task_is_read_only_260d4d"));
    if (context.denied) return { cancelled: true, message: L10n.get("the_user_cancelled_or_confirmation_c52c0d") };
    if (tool.name === "list_page_controls" || tool.name === "click_page_control") return this.pageControl(tool, context);
    if (tool.name === "bookmark_tab") return this.bookmark(context, tool.args.tab_id, tool.args.folder_name);
    if (tool.name === "open_tab") {
      if (typeof tool.args.url !== "string") throw new Error(L10n.get("provide_a_complete_http_https_5f97f9"));
      const url = new URL(tool.args.url);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
        throw new Error(L10n.get("only_http_https_page_urls_6aad78"));
      }
      this.assertActive(context);
      const tab = await this.call("create", { windowId: context.windowId, url: url.href, active: true });
      // Newly created tabs may expose only pendingUrl until navigation commits.
      const opened = this.describe({ ...tab, url: tab.pendingUrl || tab.url || url.href });
      context.tabs.set(tab.id, opened);
      return { action: "opened", tab: opened };
    }
    if (tool.name === "switch_tab" || tool.name === "reload_tab") {
      const tab = await this.target(context, tool.args.tab_id);
      this.assertActive(context);
      if (tool.name === "switch_tab") {
        await this.call("update", tab.id, { active: true });
        return { action: "switched", tab: this.describe({ ...tab, active: true }) };
      }
      await this.call("reload", tab.id);
      return { action: "reload_requested", tab: this.describe(tab), message: L10n.get("reload_requested_page_load_time_5d473c") };
    }
    if (tool.name === "close_tabs") {
      const ids = tool.args.tab_ids;
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > 20 ||
          ids.some(id => !Number.isInteger(id)) || new Set(ids).size !== ids.length) {
        throw new Error(L10n.get("tab_ids_must_contain_to_da9d64"));
      }
      const tabs = [];
      for (const id of ids) tabs.push(await this.target(context, id));
      if (!(await this.confirmAction(context, tabs, "close_tabs"))) return { cancelled: true, message: L10n.get("closing_was_cancelled_or_confirmation_6632d4") };
      // Recheck after the user has had time to navigate or move a target tab.
      for (const id of ids) await this.target(context, id);
      const remaining = await this.call("query", { windowId: context.windowId });
      this.assertActive(context);
      if (remaining.every(tab => ids.includes(tab.id))) throw new Error(L10n.get("keep_at_least_one_tab_3a7dcf"));
      const closed = [];
      for (const tab of tabs) {
        try {
          await this.target(context, tab.id);
          const currentTabs = await this.call("query", { windowId: context.windowId });
          this.assertActive(context);
          if (currentTabs.length <= 1) throw new Error(L10n.get("the_last_tab_in_the_a4b09b"));
          await this.call("remove", tab.id);
          closed.push(this.describe(tab));
        } catch (error) {
          return { action: "closed", closed, failed: { id: tab.id, message: error.message }, unprocessed: ids.slice(closed.length + 1) };
        }
      }
      return { action: "closed", closed };
    }
    throw new Error(L10n.get("unsupported_browser_action_0587fb"));
  }
}
