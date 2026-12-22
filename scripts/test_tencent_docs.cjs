const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const read = (name, browser = "firefox") => readFileSync(join(__dirname, "..", browser, name), "utf8");
const base = "https://docs.qq.com";
const endpoint = base + "/openapi/mcp";
const source = base + "/smartsheet/SampleDoc?tab=ss_active&viewId=publicView&token=shareSecret#ignored";
const sessionKey = "tencentDocsOAuthAccess";
const redirectHash = "a".repeat(40);
const firefoxRedirect = "http://127.0.0.1/mozoauth2/" + redirectHash + "/tencent-docs";
const loopbackPattern = /^http:\/\/127\.0\.0\.1\/openkylin-tencent-docs\/[a-f0-9-]{36}$/;
const tools = ["smartsheet_list_tables", "smartsheet.list_records", "get_content", "search_space_file",
  "smartsheet.delete_records"];

function connectionDialog(browserName = "firefox") {
  const { createI18n } = require("./i18n_test_helpers.cjs");
  const dialog = new EventTarget();
  dialog.open = false;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = value => {
    dialog.returnValue = value;
    dialog.open = false;
    dialog.dispatchEvent(new Event("close"));
  };
  const button = { value: "authorize", disabled: false };
  const permissions = [], messages = [];
  let grant, reject;
  const context = vm.createContext({
    document: { getElementById: () => dialog }, L10n: createI18n("zh-CN"),
    browserWindowId: 1, setStatus() {},
    [browserName === "chrome" ? "chrome" : "browser"]: { permissions: { request(value) {
      permissions.push(value);
      return new Promise((resolve, fail) => { grant = resolve; reject = fail; });
    } } },
    async sendRuntimeMessage(value) { messages.push(value); return { ok: true }; }
  });
  const code = read("popup.js", browserName).match(/^async function confirmTencentConnection\([^]*?^}/m)[0];
  vm.runInContext(code, context);
  return {
    dialog, button, permissions, messages, start: () => context.confirmTencentConnection(),
    grant: value => grant(value), reject: () => reject(new Error("Permission request failed")),
    submit() {
      const event = new Event("submit", { cancelable: true });
      event.submitter = button;
      dialog.dispatchEvent(event);
      assert.equal(event.defaultPrevented, true);
    }
  };
}

test("Tencent permission is requested in the submit event before starting OAuth", async () => {
  const t = connectionDialog();
  const result = t.start();
  assert.equal(t.permissions.length, 0);
  t.submit();
  assert.equal(t.permissions.length, 1);
  assert.deepEqual(Array.from(t.permissions[0].origins), [base + "/*"]);
  assert.equal(t.messages.length, 0);
  assert.equal(t.button.disabled, true);
  t.submit();
  assert.equal(t.permissions.length, 1);
  t.grant(true);
  assert.equal(await result, true);
  assert.equal(t.messages.length, 1);
  assert.equal(t.messages[0].type, "tencent-connect");
  assert.equal(t.button.disabled, false);
});

test("Denied or failed Tencent site permission never starts OAuth", async () => {
  for (const reject of [false, true]) {
    const t = connectionDialog();
    const result = t.start();
    const rejected = assert.rejects(result, /docs\.qq\.com/);
    t.submit();
    if (reject) t.reject(); else t.grant(false);
    await rejected;
    assert.equal(t.messages.length, 0);
    assert.equal(t.button.disabled, false);
  }
});

test("Chrome requests access to the Tencent site and loopback before starting OAuth", async () => {
  const t = connectionDialog("chrome");
  const result = t.start();
  t.submit();
  assert.deepEqual(Array.from(t.permissions[0].origins), [base + "/*", "http://127.0.0.1/*"]);
  assert.equal(t.messages.length, 0);
  t.grant(true);
  assert.equal(await result, true);
  assert.equal(t.messages[0].type, "tencent-connect");
});

test("Closing Tencent confirmation ignores a late site permission grant", async () => {
  const t = connectionDialog();
  const result = t.start();
  t.submit();
  t.dialog.close("cancel");
  assert.equal(await result, false);
  t.grant(true);
  await Promise.resolve();
  assert.equal(t.messages.length, 0);
  assert.equal(t.dialog.returnValue, "cancel");
});

function mock({ credential = true, tables, records, document, legacy = false, rejectToken = false,
  oauth = {}, sitePermission = true, loopbackPermission = true } = {}, browserName = "firefox") {
  const isChrome = browserName === "chrome";
  const chromeOrigin = "https://" + "a".repeat(32) + ".chromiumapp.org";
  const chromeCallback = chromeOrigin + "/tencent-docs";
  let redirect = isChrome ? "" : firefoxRedirect;
  const token = "Bearer mock-token";
  const session = new Map(credential ? [[sessionKey, { token }]] : []);
  const rules = new Map();
  const calls = [];
  const browser = {
    permissions: {
      async contains(permission) {
        if (isChrome && permission.origins[0] === "http://127.0.0.1/*") return loopbackPermission;
        assert.deepEqual(Array.from(permission.origins), [base + "/*"]);
        return sitePermission;
      }
    },
    declarativeNetRequest: {
      async updateSessionRules({ removeRuleIds, addRules = [] }) {
        for (const id of removeRuleIds) rules.delete(id);
        for (const rule of addRules) rules.set(rule.id, rule);
      }
    },
    storage: { session: {
      async get(key) { return { [key]: session.get(key) }; },
      async set(entries) { for (const [key, value] of Object.entries(entries)) session.set(key, value); },
      async remove(key) { session.delete(key); }
    } },
    identity: {
      getRedirectURL(path) {
        if (isChrome) {
          assert.equal(path, "tencent-docs");
          return chromeOrigin + "/" + path;
        }
        return "https://" + redirectHash + ".extensions.allizom.org/";
      },
      async launchWebAuthFlow({ url, interactive }) {
        assert.equal(interactive, true);
        const page = new URL(url);
        assert.equal(page.origin, base);
        assert.equal(page.searchParams.get("redirect_uri"), redirect);
        assert.equal(page.searchParams.get("scope"), "docs:read");
        assert.equal(page.searchParams.get("code_challenge_method"), "S256");
        oauth.challenge = page.searchParams.get("code_challenge");
        const state = oauth.badState ? "unexpected" : page.searchParams.get("state");
        if (isChrome) {
          assert.equal(rules.size, 1);
          const [rule] = rules.values();
          assert.equal(rule.action.type, "redirect");
          assert.deepEqual(JSON.parse(JSON.stringify(rule.action.redirect.transform)), {
            scheme: "https", host: new URL(chromeOrigin).hostname, path: "/tencent-docs"
          });
          assert.deepEqual(Array.from(rule.condition.resourceTypes), ["main_frame"]);
          assert.deepEqual(Array.from(rule.condition.requestMethods), ["get"]);
          const route = new RegExp(rule.condition.regexFilter);
          assert.ok(route.test(redirect + "?code=sample-code"));
          assert.ok(!route.test(redirect + "-different?code=sample-code"));
          assert.ok(!route.test(redirect + "/another-path"));
        }
        if (oauth.cancelled) throw new Error("The user did not approve access.");
        return (oauth.callback || (isChrome ? chromeCallback : redirect)) + "?code=sample-code&state=" + state;
      }
    }
  };
  const env = vm.createContext({
    URL, URLSearchParams, TextDecoder, TextEncoder, AbortSignal, [isChrome ? "chrome" : "browser"]: browser, btoa, crypto,
    async fetch(url, options) {
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      assert.equal(options.referrerPolicy, "no-referrer");
      if (url === endpoint + "/oauth/register") {
        if (oauth.registration) return oauth.registration();
        const request = JSON.parse(options.body);
        if (isChrome) {
          assert.match(request.redirect_uris[0], loopbackPattern);
          redirect = request.redirect_uris[0];
        }
        assert.deepEqual(request.redirect_uris, [redirect]);
        assert.equal(request.scope, "docs:read");
        return Response.json({ client_id: "test-client", redirect_uris: [redirect] }, { status: 201 });
      }
      if (url === endpoint + "/oauth/token") {
        assert.equal(rules.size, 0);
        const body = options.body;
        assert.equal(body.get("code"), "sample-code");
        assert.equal(body.get("redirect_uri"), redirect);
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body.get("code_verifier")));
        assert.equal(Buffer.from(digest).toString("base64url"), oauth.challenge);
        return Response.json({ access_token: "mock-token", scope: oauth.scope || "docs:read", expires_in: 3600 });
      }
      assert.equal(url, endpoint);
      assert.equal(options.headers.Authorization, token);
      if (rejectToken) return new Response(null, { status: 401 });
      const { method, params, id } = JSON.parse(options.body);
      calls.push({ method, params });
      const envelope = result => ({ jsonrpc: "2.0", id, result });
      if (method === "initialize") {
        if (legacy) return Response.json({ jsonrpc: "2.0", id, error: { code: -32601 } });
        return Response.json(envelope({ protocolVersion: "2025-11-25" }), { headers: { "Mcp-Session-Id": "sample-session" } });
      }
      if (!legacy) assert.equal(options.headers["Mcp-Session-Id"], "sample-session");
      if (method === "notifications/initialized") {
        assert.equal(id, undefined);
        return new Response(null, { status: 202 });
      }
      if (method === "tools/list") return Response.json(envelope({ tools: tools.map(name => ({ name })) }));
      assert.equal(method, "tools/call");
      const args = params.arguments;
      if (params.name === "smartsheet_list_tables") {
        return Response.json(envelope({ structuredContent: tables || { sheets: [
          { sheet_id: "ss_first", title: "Other sheet" },
          { sheet_id: "ss_active", title: "Active sheet" },
          { sheet_id: "ss_hidden", title: "Hidden", is_visible: false }
        ] } }));
      }
      if (params.name === "smartsheet.list_records") {
        const result = records?.(args) || { records: [], has_more: false };
        if (result instanceof Response) return result;
        const body = envelope({ content: [{ type: "text", text: JSON.stringify(result) }] });
        const event = 'data: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\n' +
          "data: " + JSON.stringify(body) + "\r\n\r\n";
        return new Response(event, { headers: { "Content-Type": "text/event-stream" } });
      }
      if (params.name === "get_content") {
        const result = document?.(args) ?? { content: "Actual document text." };
        return Response.json(envelope(typeof result === "string"
          ? { content: [{ type: "text", text: result }] }
          : { structuredContent: result }));
      }
      if (params.name === "search_space_file") {
        return Response.json(envelope({ structuredContent: { list: [
          { url: base + "/doc/DifferentDoc", node_id: "differentInternalId" },
          { url: base + "/doc/ExactDoc", node_id: "correctInternalId" }
        ] } }));
      }
      assert.fail("Unexpected tool: " + params.name);
    }
  });
  const api = vm.runInContext(read("tencent_docs.js", browserName) + "\nTencentDocs;", env);
  return { api, calls, session, rules };
}

test("Tencent Docs only scopes a supported https page, stripping share parameters", () => {
  const { api } = mock();
  const info = api.parsePage(source);
  assert.equal(info.url, base + "/smartsheet/SampleDoc");
  assert.equal(info.sheetId, "ss_active");
  assert.equal(info.viewId, "publicView");
  for (const address of ["https://docs.qq.com.evil.test/doc/Abc", "http://docs.qq.com/doc/Abc",
    "https://someone@docs.qq.com/doc/Abc", base + "/desktop"]) assert.equal(api.parsePage(address), null);
});

test("Tencent sign-in validates and saves a read-only OAuth authorization", async () => {
  const { api, session, calls } = mock({ credential: false });
  await assert.rejects(api.readPage(api.parsePage(source)), /tencent_auth_required/);
  await api.connect();
  assert.equal(session.get(sessionKey).token, "Bearer mock-token");
  assert.ok(session.get(sessionKey).expiresAt > Date.now());
  assert.ok(calls.some(call => call.method === "tools/list"));
  assert.ok(calls.every(call => call.method !== "tools/call"));
});

test("Tencent requests stop before network access when Firefox has not granted the site permission", async () => {
  const oauth = { registration() { assert.fail("Registration must not run without the site permission"); } };
  const { api, session, calls } = mock({ credential: false, sitePermission: false, oauth });
  await assert.rejects(api.connect(), { message: "tencent_site_permission" });
  assert.equal(session.size, 0);
  assert.equal(oauth.challenge, undefined);
  const cached = mock({ sitePermission: false });
  await assert.rejects(cached.api.readPage(cached.api.parsePage(source)), { message: "tencent_site_permission" });
  assert.equal(calls.length, 0);
  assert.equal(cached.calls.length, 0);
});

test("Tencent registration failures identify the cause before opening authorization", async () => {
  const failures = [
    [() => { throw new TypeError("NetworkError with private details"); }, "tencent_network"],
    [() => { throw new DOMException("Timed out", "TimeoutError"); }, "tencent_timeout"],
    [() => new Response("<html>private gateway response</html>"), "tencent_invalid_response"],
    [() => new Response(""), "tencent_invalid_response"],
    [() => new Response(null, { status: 204 }), "tencent_invalid_response"],
    [() => new Response(null, { status: 503 }), "tencent_http_error"]
  ];
  for (const [registration, reason] of failures) {
    const oauth = { registration };
    const { api, session, calls } = mock({ credential: false, oauth });
    await assert.rejects(api.connect(), error => {
      assert.equal(error.stage, "tencent_stage_register");
      assert.equal(error.reason, reason);
      assert.equal(error.message, reason === "tencent_http_error" ? "tencent_auth_failed" : "tencent_unavailable");
      if (reason === "tencent_http_error") assert.equal(error.httpStatus, 503);
      assert.ok(!JSON.stringify(error).includes("private"));
      return true;
    });
    assert.equal(oauth.challenge, undefined);
    assert.equal(session.size, 0);
    assert.equal(calls.length, 0);
  }
});

test("Tencent connection diagnostics display the localized stage and safe HTTP status", () => {
  const { createI18n } = require("./i18n_test_helpers.cjs");
  const code = read("background.js").match(/^function pageReadFailure\([^]*?^}/m)[0];
  const context = vm.createContext({ L10n: createI18n("zh-CN") });
  vm.runInContext(code, context);
  const response = context.pageReadFailure({
    message: "tencent_auth_failed", stage: "tencent_stage_register", reason: "tencent_http_error", httpStatus: 503
  });
  assert.equal(response.errorCode, "tencent_auth_failed");
  assert.equal(response.error, "连接腾讯文档失败（注册授权客户端）：服务器返回 HTTP 503。");
  assert.equal(context.pageReadFailure({ message: "tencent_unavailable" }).error,
    "腾讯文档未返回可用内容，请检查网络后重试。");
});

test("Tencent sign-in rejects an unmatched state or a wider scope", async () => {
  for (const oauth of [{ badState: true }, { scope: "docs:read docs:write" }]) {
    const { api, session, calls } = mock({ credential: false, oauth });
    await assert.rejects(api.connect(), /tencent_auth_failed/);
    assert.equal(session.size, 0);
    assert.equal(calls.length, 0);
  }
});

test("Tencent sign-in does not save credentials that the MCP endpoint rejects", async () => {
  const { api, session } = mock({ credential: false, rejectToken: true });
  await assert.rejects(api.connect(), /tencent_auth_failed/);
  assert.equal(session.size, 0);
});

test("Tencent smart sheets select the current view and paginate only read operations", async () => {
  const { api, calls } = mock({ records: args => ({
    records: [{ field_values: { "任务": [{ text: args.offset ? "第二行" : "第一行" }], "完成": false } }],
    next: 50, has_more: args.offset === 0, total: 2
  }) });
  const page = api.parsePage(source);
  const sheets = await api.listTables(page);
  assert.deepEqual(Array.from(sheets, sheet => sheet.id), ["ss_first", "ss_active"]);
  const result = await api.readPage(page);
  assert.equal(result.title, "Active sheet");
  assert.match(result.text, /任务 \| 第一行\n完成 \| false\n\n任务 \| 第二行/);
  assert.equal(result.rowCount, 2);
  assert.equal(result.truncated, false);
  const requests = calls.filter(call => call.params?.name === "smartsheet.list_records");
  assert.deepEqual(requests.map(call => call.params.arguments.offset), [0, 50]);
  for (const { params } of requests) {
    assert.equal(params.arguments.file_id, "SampleDoc");
    assert.equal(params.arguments.sheet_id, "ss_active");
    assert.equal(params.arguments.view_id, "publicView");
  }
  assert.ok(calls.every(call => call.params?.name !== "smartsheet.delete_records"));
});

test("Tencent import can select another sheet and marks text beyond the context limit", async () => {
  const { api, calls } = mock({ records: () => ({ records: [
    { field_values: { text: "中".repeat(22000) } }
  ], total: 1 }) });
  const result = await api.readPage(api.parsePage(source), "Title", "ss_first");
  assert.equal(result.title, "Other sheet");
  assert.equal(result.text.length, 20000);
  assert.equal(result.truncated, true);
  const request = calls.find(call => call.params?.name === "smartsheet.list_records");
  assert.equal(request.params.arguments.sheet_id, "ss_first");
  assert.equal(request.params.arguments.view_id, undefined);
});

test("Tencent document reading resolves an internal ID only for an exact matching link", async () => {
  const { api, calls } = mock({ legacy: true, document: args => args.file_id === "correctInternalId"
    ? { content: "Authorized document body." } : { error: "No such file" } });
  const result = await api.readPage(api.parsePage(base + "/doc/ExactDoc"), "Same title");
  assert.equal(result.text, "Authorized document body.");
  assert.deepEqual(calls.filter(call => call.params?.name === "get_content")
    .map(call => call.params.arguments.file_id), ["ExactDoc", "correctInternalId"]);
});

test("Tencent smart sheets accept returned values and the documented camel-case response", async () => {
  const { api, calls } = mock({
    tables: { ret: 0, data: { getSheet: [
      { sheetID: "ss_active", title: "Active sheet", isVibile: true },
      { sheetID: "ss_hidden", title: "Hidden sheet", isVibile: false }
    ] } },
    records: ({ offset }) => ({ ret: 0, data: { getRecords: {
      records: offset
        ? [{ fieldValues: { "已完成": false } }]
        : [{ values: { "任务": [{ text: "修复采集", type: "text" }], "数量": 0 } }],
      next: offset ? 0 : 1,
      hasMore: !offset
    } } })
  });
  const page = api.parsePage(source);
  assert.deepEqual(Array.from(await api.listTables(page), sheet => sheet.id), ["ss_active"]);
  const result = await api.readPage(page);
  assert.equal(result.text, "任务 | 修复采集\n数量 | 0\n\n已完成 | false");
  assert.equal(result.rowCount, 2);
  assert.equal(result.truncated, false);
  const args = calls.filter(call => call.params?.name === "smartsheet.list_records")
    .map(call => call.params.arguments);
  assert.deepEqual(args.map(item => item.offset), [0, 1]);
  assert.ok(args.every(item => item.view_id === "publicView"));
});

test("Tencent smart sheets distinguish an empty view from an unrecognized response", async () => {
  const empty = mock({ records: () => ({ records: [{ field_values: [] }], has_more: false }) });
  await assert.rejects(empty.api.readPage(empty.api.parsePage(source)), /tencent_table_empty/);
  const recordCalls = empty.calls.filter(call => call.params?.name === "smartsheet.list_records");
  assert.equal(recordCalls.length, 1);
  assert.equal(recordCalls[0].params.arguments.view_id, "publicView");

  const unknown = mock({ records: () => ({ records: [{ result: ["Unknown cells"] }], has_more: false }) });
  await assert.rejects(unknown.api.readPage(unknown.api.parsePage(source)), {
    message: "tencent_format", stage: "smartsheet.list_records / field_values"
  });
});

test("Tencent smart sheets read typed MCP cell arrays alongside empty rows", async () => {
  const { api } = mock({ records: () => ({ records: [
    { record_id: "blank", field_values: [] },
    { record_id: "filled", field_values: [
      { field: "任务", text_value: { items: [{ text: "Project " }, { text: "A" }] } },
      { field: "数量", number_value: 0 },
      { field: "完成", boolean_value: false },
      { field: "状态", option_value: { items: [{ text: "进行中" }, { text: "待验收" }] } },
      { field: "日期", string_value: "2026-11-20" },
      { field: "备注", text_value: { items: [] } }
    ] }
  ], total: 2, has_more: false }) });
  const { text, rowCount, totalRows } = await api.readPage(api.parsePage(source));
  assert.equal(text, "任务 | Project A\n数量 | 0\n完成 | false\n状态 | 进行中、待验收\n日期 | 2026-11-20");
  assert.equal(rowCount, 1);
  assert.equal(totalRows, 2);
});

test("Tencent documents accept MCP text and a wrapped Markdown body", async () => {
  for (const payload of ["# Actual document", { ret: 0, data: { markdown: "# Actual document" } }]) {
    const { api } = mock({ document: () => payload });
    const result = await api.readPage(api.parsePage(base + "/doc/ExactDoc"));
    assert.equal(result.text, "# Actual document");
  }
});

test("Tencent document exports normalize binary control characters while preserving readable text", async () => {
  const { api } = mock({ document: () => ({ content: "标题\u000b正文\u001f分隔\u001f文字\r\n代码\t缩进\u000c下一页\u0085下一行\u0000结束😀" }) });
  const result = await api.readPage(api.parsePage(base + "/doc/ExactDoc"));
  assert.equal(result.text, "标题\n正文 分隔 文字\r\n代码\t缩进\n下一页\n下一行 结束😀");
  assert.equal(result.truncated, false);
  const empty = mock({ document: () => ({ content: "\u0000\u000b\u001f\u007f\u009f" }) });
  await assert.rejects(empty.api.readPage(empty.api.parsePage(base + "/doc/ExactDoc")), /tencent_empty/);
});

test("Expired Tencent authorization is cleared without retrying another view", async () => {
  const { api, session } = mock({ records: () => new Response(null, { status: 401 }) });
  await assert.rejects(api.readPage(api.parsePage(source)), /tencent_auth_required/);
  assert.equal(session.size, 0);
});

test("Chrome removes the Tencent authorization rule after cancellation or an invalid callback", async () => {
  for (const [oauth, message] of [
    [{ callback: "https://" + "a".repeat(32) + ".chromiumapp.org/unexpected" }, "tencent_auth_failed"],
    [{ badState: true }, "tencent_auth_failed"],
    [{ cancelled: true }, "tencent_auth_cancelled"]
  ]) {
    const t = mock({ credential: false, oauth }, "chrome");
    await assert.rejects(t.api.connect(), { message });
    assert.equal(t.session.size, 0);
    assert.equal(t.rules.size, 0);
  }
});

test("Chrome registers a loopback URI and reuses it for the read-only authorization exchange", async () => {
  const { api, session, rules } = mock({ credential: false }, "chrome");
  await api.connect();
  assert.equal(rules.size, 0);
  assert.equal(session.get(sessionKey).token, "Bearer mock-token");
  const page = api.parsePage(base + "/doc/Test");
  assert.equal((await api.readPage(page)).text, "Actual document text.");
});

test("Chrome does not register an OAuth client without loopback access", async () => {
  const t = mock({
    credential: false, loopbackPermission: false,
    oauth: { registration() { assert.fail("Registration must wait for loopback access"); } }
  }, "chrome");
  await assert.rejects(t.api.connect(), { message: "tencent_site_permission" });
  assert.equal(t.rules.size, 0);
});
