"use strict";

const TencentDocs = (() => {
  const origin = "https://docs.qq.com";
  const endpoint = origin + "/openapi/mcp";
  const loopbackOrigin = "http://127.0.0.1";
  const oauthRedirectRuleId = 1;
  const readScope = "docs:read";
  const sessionKey = "tencentDocsOAuthAccess";
  const documentPath = /^\/(smartsheet|doc|aio|smartcanvas|sheet|slide)\/([A-Za-z0-9_-]{1,200})\/?$/;
  const sourceId = /^[A-Za-z0-9_-]{1,200}$/;
  const maxText = 20000;
  const maxResponse = 2 * 1024 * 1024;
  const names = {
    tables: "smartsheet.list_tables",
    records: "smartsheet.list_records",
    content: "get_content",
    search: "search_space_file"
  };
  let connecting;

  class TencentDocsError extends Error {
    constructor(key, protocolError = false) {
      super(key);
      this.protocolError = protocolError;
    }
  }

  function fail(key, protocolError) {
    throw new TencentDocsError(key, protocolError);
  }

  function failFormat(stage) {
    const error = new TencentDocsError("tencent_format");
    error.stage = stage;
    throw error;
  }

  function failConnection(reason) {
    const error = new TencentDocsError("tencent_unavailable");
    error.reason = reason;
    throw error;
  }

  function parsePage(address) {
    let url;
    try {
      url = new URL(address);
    } catch {
      return null;
    }
    if (url.origin !== origin || url.username || url.password) return null;
    const match = url.pathname.match(documentPath);
    if (!match) return null;
    const sheetId = url.searchParams.get("tab");
    const viewId = url.searchParams.get("viewId");
    return {
      kind: match[1], fileId: match[2],
      sheetId: sourceId.test(sheetId || "") ? sheetId : "",
      viewId: sourceId.test(viewId || "") ? viewId : "",
      url: origin + "/" + match[1] + "/" + match[2]
    };
  }

  async function request(url, options, signal = AbortSignal.timeout(15000)) {
    if (!await chrome.permissions.contains({ origins: [origin + "/*"] })) fail("tencent_site_permission");
    try {
      return await fetch(url, { ...options, signal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" });
    } catch (error) {
      failConnection(signal.aborted || error?.name === "TimeoutError" ? "tencent_timeout" : "tencent_network");
    }
  }

  async function readResponse(response, matchId) {
    const eventStream = response.headers.get("Content-Type")?.includes("text/event-stream");
    const reader = response.body?.getReader();
    if (!reader) failConnection("tencent_invalid_response");
    const decoder = new TextDecoder();
    let buffer = "";
    let size = 0;
    let event = [];
    function consumeEvents() {
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (line.startsWith("data:")) {
          event.push(line.slice(5).replace(/^ /, ""));
        } else if (line === "" && event.length) {
          const data = event.join("\n");
          event = [];
          if (!data.trim()) continue;
          const value = JSON.parse(data);
          if (value?.id === matchId) return value;
        }
      }
      return null;
    }
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxResponse) fail("tencent_response_large");
        buffer += decoder.decode(value, { stream: true });
        if (eventStream) {
          const result = consumeEvents();
          if (result) return result;
        }
      }
      buffer += decoder.decode();
      if (eventStream) {
        buffer += "\n\n";
        const result = consumeEvents();
        if (result) return result;
        failConnection("tencent_invalid_response");
      }
      return JSON.parse(buffer);
    } catch (error) {
      if (error instanceof TencentDocsError) throw error;
      failConnection(error?.name === "SyntaxError" ? "tencent_invalid_response" :
        ["TimeoutError", "AbortError"].includes(error?.name) ? "tencent_timeout" : "tencent_network");
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  async function access() {
    const { [sessionKey]: value } = await chrome.storage.session.get(sessionKey);
    return typeof value?.token === "string" && (!value.expiresAt || value.expiresAt > Date.now()) ? value : null;
  }

  function base64Url(bytes) {
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  async function authorizationResponse(stage, url, options) {
    try {
      const response = await request(url, options);
      if (!response.ok) {
        const error = new TencentDocsError("tencent_auth_failed");
        error.reason = "tencent_http_error";
        error.httpStatus = response.status;
        void response.body?.cancel().catch(() => {});
        throw error;
      }
      return await readResponse(response);
    } catch (error) {
      if (error instanceof TencentDocsError) error.stage = stage;
      throw error;
    }
  }

  async function launchAuthorization(authorizationUrl, redirectPath, callbackUrl) {
    const removeRuleIds = [oauthRedirectRuleId];
    try {
      // Tencent accepts a loopback URI, while Chrome completes the flow at its
      // extension callback. Route only this authorization's main-frame URL.
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds,
        addRules: [{
          id: oauthRedirectRuleId,
          action: {
            type: "redirect",
            redirect: { transform: { scheme: "https", host: callbackUrl.hostname, path: callbackUrl.pathname } }
          },
          condition: {
            regexFilter: `^http://127\\.0\\.0\\.1${redirectPath}(\\?|$)`,
            isUrlFilterCaseSensitive: true,
            resourceTypes: ["main_frame"],
            requestMethods: ["get"]
          }
        }]
      });
      return await chrome.identity.launchWebAuthFlow({ url: authorizationUrl, interactive: true });
    } catch (error) {
      fail(error?.message === "The user did not approve access." ? "tencent_auth_cancelled" : "tencent_auth_failed");
    } finally {
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds }).catch(() => {});
    }
  }

  async function authorize() {
    if (!await chrome.permissions.contains({ origins: [loopbackOrigin + "/*"] })) fail("tencent_site_permission");
    const redirectPath = "/openkylin-tencent-docs/" + crypto.randomUUID();
    const redirectUri = loopbackOrigin + redirectPath;
    const callbackUrl = new URL(chrome.identity.getRedirectURL("tencent-docs"));
    const app = await authorizationResponse("tencent_stage_register", endpoint + "/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Xiao K Browser Assistant",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: readScope
      })
    });
    if (typeof app?.client_id !== "string" || !app.client_id ||
        !Array.isArray(app.redirect_uris) || !app.redirect_uris.includes(redirectUri)) fail("tencent_auth_failed");

    const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const state = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const authorization = new URL(origin + "/scenario/open-claw.html?authType=2");
    for (const [key, value] of Object.entries({
      client_id: app.client_id, response_type: "code", redirect_uri: redirectUri, scope: readScope,
      state, code_challenge: base64Url(new Uint8Array(digest)), code_challenge_method: "S256", resource: endpoint
    })) authorization.searchParams.set(key, value);

    const result = await launchAuthorization(authorization.href, redirectPath, callbackUrl);
    let callback;
    try {
      callback = new URL(result);
    } catch {
      fail("tencent_auth_failed");
    }
    if (callback.origin + callback.pathname !== callbackUrl.href || callback.username || callback.password ||
        callback.searchParams.getAll("state").length !== 1 ||
        callback.searchParams.get("state") !== state) fail("tencent_auth_failed");
    if (callback.searchParams.get("error") === "access_denied") fail("tencent_auth_cancelled");
    const code = callback.searchParams.get("code");
    if (!code || callback.searchParams.getAll("code").length !== 1 || callback.searchParams.has("error")) {
      fail("tencent_auth_failed");
    }
    const reply = await authorizationResponse("tencent_stage_token", endpoint + "/oauth/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code", code, client_id: app.client_id,
        redirect_uri: redirectUri, code_verifier: verifier, resource: endpoint
      })
    });
    const scope = reply?.scope;
    if (scope !== undefined && (typeof scope !== "string" || scope.trim() !== readScope)) fail("tencent_auth_failed");
    if (typeof reply?.access_token !== "string" ||
        !/^[A-Za-z0-9._~+\/=-]{1,4096}$/.test(reply.access_token) ||
        (reply.token_type !== undefined && !/^bearer$/i.test(reply.token_type))) fail("tencent_auth_failed");
    const seconds = Number(reply.expires_in);
    return {
      token: "Bearer " + reply.access_token,
      ...(Number.isFinite(seconds) && seconds > 0 ? { expiresAt: Date.now() + seconds * 1000 } : {})
    };
  }

  async function connect() {
    if (!connecting) {
      connecting = (async () => {
        const credential = await authorize();
        await withClient(client => {
          if (!client.has(names.content) && !client.has(names.records)) fail("tencent_unsupported");
          return chrome.storage.session.set({ [sessionKey]: credential });
        }, credential);
      })().catch(error => {
        if (error.message === "tencent_auth_required") fail("tencent_auth_failed");
        throw error;
      }).finally(() => { connecting = null; });
    }
    return connecting;
  }

  function normalized(name) {
    return (typeof name === "string" ? name : "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function toolOutput(result, name) {
    let output = result?.structuredContent;
    if (!output || !Object.keys(output).length) {
      const text = result?.content?.find?.(part => part.type === "text")?.text;
      if (typeof text === "string") {
        try {
          output = JSON.parse(text);
        } catch {
          if (name === names.content && !result.isError) output = { content: text };
        }
      }
    }
    const code = Number(output?.errcode ?? output?.ret ?? output?.code ?? output?.error?.code ?? 0);
    if (code === 400006) fail("tencent_auth_required");
    if (code === 400007) fail("tencent_account_limit");
    if (result?.isError || output?.error || code !== 0) fail("tencent_read_failed");
    if (typeof output === "string" && name === names.content) return { content: output };
    if (!output || typeof output !== "object" || Array.isArray(output)) failFormat(name + " / result");
    return output;
  }

  async function withClient(action, credential) {
    credential ||= await access();
    if (!credential) fail("tencent_auth_required");
    const signal = AbortSignal.timeout(45000);
    let id = 0;
    let version = "";
    let sessionId = "";
    async function rpc(method, params, notification = false) {
      const requestId = notification ? undefined : ++id;
      const headers = {
        "Content-Type": "application/json", Accept: "application/json, text/event-stream",
        Authorization: credential.token, "Mcp-Method": method
      };
      if (method === "tools/call") headers["Mcp-Name"] = params.name;
      if (version) headers["MCP-Protocol-Version"] = version;
      if (sessionId) headers["Mcp-Session-Id"] = sessionId;
      const response = await request(endpoint, {
        method: "POST", headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params })
      }, signal);
      if (response.status === 401) fail("tencent_auth_required");
      if (response.status === 403) fail("tencent_read_failed");
      if (!response.ok) fail("tencent_unavailable", [400, 404, 405, 406].includes(response.status));
      if (notification) {
        void response.body?.cancel().catch(() => {});
        return;
      }
      const message = await readResponse(response, requestId);
      if (message?.error) fail("tencent_unavailable", Number(message.error.code) === -32601);
      if (message?.id !== requestId || !message.result) fail("tencent_unavailable");
      if (method === "initialize") sessionId = response.headers.get("Mcp-Session-Id") || "";
      return message.result;
    }
    try {
      try {
        const initialized = await rpc("initialize", {
          protocolVersion: "2025-11-25", capabilities: {},
          clientInfo: { name: "Xiao K Browser Assistant", version: "1.0" }
        });
        if (!/^\d{4}-\d{2}-\d{2}$/.test(initialized.protocolVersion || "")) fail("tencent_unavailable");
        version = initialized.protocolVersion;
        await rpc("notifications/initialized", undefined, true);
      } catch (error) {
        // Some deployments expose the tools without the legacy initialization exchange.
        if (!error.protocolError || sessionId) throw error;
      }

      const tools = new Map();
      let cursor;
      for (let page = 0; page < 8; page += 1) {
        const result = await rpc("tools/list", cursor ? { cursor } : {});
        if (!Array.isArray(result.tools)) fail("tencent_unavailable");
        for (const tool of result.tools) {
          const key = normalized(tool.name);
          if (key && !tools.has(key)) tools.set(key, tool.name);
        }
        if (!result.nextCursor || result.nextCursor === cursor) break;
        cursor = result.nextCursor;
      }

      return await action({
        has: name => tools.has(normalized(name)),
        async call(name, args) {
          const actualName = tools.get(normalized(name));
          if (!actualName) fail("tencent_unsupported");
          return toolOutput(await rpc("tools/call", { name: actualName, arguments: args }), name);
        }
      });
    } catch (error) {
      if (error.message === "tencent_auth_required" && (await access())?.token === credential.token) {
        await chrome.storage.session.remove(sessionKey);
      }
      throw error;
    }
  }

  function clean(value) {
    return String(value).replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
  }

  function documentText(value) {
    // Office exports can include control separators that make libmagic classify
    // an otherwise valid UTF-8 snapshot as binary. Preserve text boundaries.
    return value.replace(/[\u000b\u000c\u0085]/g, "\n")
      .replace(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g, " ").trim();
  }

  function asText(value) {
    if (value == null) return "";
    if (Array.isArray(value)) return value.map(asText).filter(Boolean).join("、");
    if (typeof value === "object") {
      const display = value.text ?? value.name ?? value.title ?? value.label ?? value.value ?? value.url;
      return display == null ? clean(JSON.stringify(value)) : asText(display);
    }
    return clean(value);
  }

  function readRecordCells(record) {
    const values = record?.field_values ?? record?.fieldValues ?? record?.values;
    if (!values || typeof values !== "object") failFormat(names.records + " / field_values");
    if (!Array.isArray(values)) return Object.entries(values).map(([field, value]) => [field, asText(value)]);
    return values.map(cell => {
      const field = cell?.field ?? cell?.field_title;
      if (typeof field !== "string") failFormat(names.records + " / field_values");
      const typedValue = Object.entries(cell).find(([key, value]) => key.endsWith("_value") && value != null);
      const [kind, value] = typedValue ?? ["value", cell.value];
      if (!Array.isArray(value?.items)) return [field, asText(value)];
      if (kind === "text_value") {
        const text = value.items.map(item => typeof item?.text === "string" ? item.text : asText(item)).join("");
        return [field, clean(text)];
      }
      return [field, asText(value.items)];
    });
  }

  function clip(text, limit) {
    return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");
  }

  async function useFile(client, page, title, action) {
    try {
      return await action(page.fileId);
    } catch (error) {
      // A share URL identifier can differ from the internal API file ID.
      if (error.message !== "tencent_read_failed" || !title || !client.has(names.search)) throw error;
      const result = await client.call(names.search, { keyword: clip(title, 200), num: 0 });
      const entries = result.children || result.nodes || result.list || result.files || [];
      const entry = Array.isArray(entries) && entries.find(item =>
        parsePage(item.url || item.file_url)?.url === page.url && sourceId.test(item.node_id || item.file_id || ""));
      const id = entry && (entry.node_id || entry.file_id);
      if (!id || id === page.fileId) throw error;
      return action(id);
    }
  }

  async function getTables(client, page, title) {
    return useFile(client, page, title, async fileId => {
      const result = await client.call(names.tables, { file_id: fileId });
      const sheets = result.sheets ?? result.data?.sheets ?? result.data?.getSheet;
      if (!Array.isArray(sheets)) failFormat(names.tables + " / sheets");
      const tables = [];
      for (const sheet of sheets) {
        if ((sheet?.is_visible ?? sheet?.isVisible ?? sheet?.isVibile) === false) continue;
        const id = sheet?.sheet_id ?? sheet?.sheetId ?? sheet?.sheetID;
        if (typeof id === "string" && sourceId.test(id)) {
          tables.push({ id, title: clip(clean(sheet.title || id), 200) });
        }
      }
      if (!tables.length) fail("tencent_sheet_missing");
      return { tables, fileId };
    });
  }

  async function listTables(page, title) {
    return withClient(async client => {
      const { tables } = await getTables(client, page, title);
      return tables;
    });
  }

  async function readTable(client, page, title, sheetId) {
    const { tables, fileId } = await getTables(client, page, title);
    const expected = sheetId || page.sheetId;
    const table = expected ? tables.find(item => item.id === expected) : tables[0];
    if (!table) fail("tencent_sheet_missing");
    const args = { file_id: fileId, sheet_id: table.id };
    if (page.viewId && (table.id === page.sheetId || !page.sheetId && !sheetId)) args.view_id = page.viewId;

    const lines = [];
    let offset = 0;
    let length = 0;
    let rowCount = 0;
    let totalRows = null;
    let truncated = false;
    for (let i = 0; i < 10; i += 1) {
      const response = await client.call(names.records, { ...args, offset, limit: 50 });
      const result = response.records ? response : response.data?.getRecords ?? response.data ?? response;
      if (!Array.isArray(result.records)) failFormat(names.records + " / records");
      if (Number.isInteger(result.total) && result.total >= 0) totalRows = result.total;
      for (const record of result.records) {
        const line = readRecordCells(record)
          .filter(([, value]) => value)
          .map(([key, value]) => clean(key) + " | " + value).join("\n");
        if (!line) continue;
        if (length + line.length > maxText) {
          if (!lines.length) {
            lines.push(clip(line, maxText));
            rowCount += 1;
          }
          return { title: table.title, text: lines.join("\n\n"), rowCount, totalRows, truncated: true };
        }
        lines.push(line);
        rowCount += 1;
        length += line.length + 2;
      }
      truncated = (result.has_more ?? result.hasMore) === true ||
        (totalRows !== null && offset + result.records.length < totalRows);
      if (!truncated) break;
      const next = Number.isInteger(result.next) ? result.next : offset + result.records.length;
      if (next <= offset) fail("tencent_unavailable");
      offset = next;
    }
    if (!lines.length) fail("tencent_table_empty");
    return { title: table.title, text: lines.join("\n\n"), rowCount, totalRows, truncated };
  }

  async function readPage(page, title, sheetId) {
    return withClient(async client => {
      if (page.kind === "smartsheet") return readTable(client, page, title, sheetId);
      const result = await useFile(client, page, title, fileId => client.call(names.content, { file_id: fileId }));
      const bodies = [
        result.content, result.markdown, result.mdx,
        result.data?.content, result.data?.markdown, result.data?.mdx
      ].filter(value => typeof value === "string");
      if (!bodies.length) failFormat(names.content + " / content");
      const body = bodies.find(value => value.trim());
      const text = body ? documentText(body) : "";
      if (!text) fail("tencent_empty");
      return { text: clip(text, maxText), truncated: text.length > maxText };
    });
  }

  return { parsePage, connect, listTables, readPage };
})();
