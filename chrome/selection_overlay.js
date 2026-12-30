(function () {
  const ACTIONS = [
    { id: "translate-selection", label: L10n.get("translate_a52a08") },
    { id: "summarize-selection", label: L10n.get("summarize_048301") },
    { id: "analyze-selection", label: L10n.get("analyze_2af437") }
  ];
  const MIN_SELECTION_LENGTH = 1;
  const MAX_PAGE_TEXT_LENGTH = 20000;
  const MAX_STRUCTURED_HTML_LENGTH = 60000;
  const MAX_TABLE_MARKDOWN_LENGTH = 35000;
  const MAX_TABLE_COUNT = 20;
  const MAX_TABLE_ROWS = 80;
  const MAX_TABLE_COLUMNS = 20;

  let selectedText = "";
  let host = null;
  let hideTimer = null;
  const pageControls = new Map();
  const controlSelector = 'button, a[href], input[type="button"], input[type="submit"], [role="button"], [role="link"]';

  function describePageControl(element) {
    if (!(element instanceof HTMLElement) || !element.isConnected || !element.matches(controlSelector) ||
        element.closest('[inert], [aria-hidden="true"], [aria-disabled="true"]') || element.matches(":disabled") ||
        !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
        getComputedStyle(element).pointerEvents === "none") return null;
    const labelledBy = element.getAttribute("aria-labelledby")?.trim().split(/\s+/)
      .map(id => document.getElementById(id)?.textContent || "").join(" ");
    const label = [labelledBy, element.getAttribute("aria-label"), element.innerText,
      element.getAttribute("title"), element.querySelector("img[alt]")?.alt,
      element.querySelector("svg title")?.textContent,
      element instanceof HTMLInputElement ? element.value : ""]
      .find(value => value?.trim());
    if (!label) return null;
    const href = element instanceof HTMLAnchorElement ? element.href : "";
    if (href && !/^https?:\/\//i.test(href)) return null;
    return { label: label.replace(/\s+/g, " ").trim().slice(0, 160), href };
  }

  function listPageControls() {
    pageControls.clear();
    const controls = [];
    for (const element of document.querySelectorAll(controlSelector)) {
      const details = describePageControl(element);
      if (!details) continue;
      const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16).padStart(8, "0")).join("");
      pageControls.set(id, { element, ...details });
      controls.push({ id, label: details.label, ...(details.href ? { href: details.href } : {}) });
      if (controls.length === 80) break;
    }
    return { ok: true, controls };
  }

  function clickPageControl(id) {
    const target = pageControls.get(id);
    pageControls.delete(id);
    if (!target || document.hidden) return { ok: false };
    const current = describePageControl(target.element);
    if (!current || current.label !== target.label || current.href !== target.href) return { ok: false };
    target.element.click();
    return { ok: true };
  }

  function ensureToolbar() {
    if (host) {
      return host;
    }

    host = document.createElement("div");
    host.style.position = "fixed";
    host.style.left = "0";
    host.style.top = "0";
    host.style.zIndex = "2147483647";
    host.style.display = "none";
    host.style.transform = "translate(-50%, -100%)";

    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      .toolbar {
        display: flex;
        gap: 6px;
        align-items: center;
        padding: 6px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 999px;
        background: rgba(28, 28, 30, 0.96);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.24);
        color: #fff;
        font: 12px/1.2 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        user-select: none;
        white-space: nowrap;
      }

      button {
        border: 0;
        border-radius: 999px;
        padding: 5px 10px;
        background: transparent;
        color: inherit;
        cursor: pointer;
        font: inherit;
      }

      button:hover {
        background: rgba(255, 255, 255, 0.14);
      }
    `;

    const toolbar = document.createElement("div");
    toolbar.className = "toolbar";
    toolbar.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    toolbar.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });

    for (const action of ACTIONS) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = action.label;
      button.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        sendSelectionAction(action.id);
      });
      toolbar.appendChild(button);
    }
    shadow.append(style, toolbar);
    document.documentElement.appendChild(host);
    return host;
  }

  function getSelectionRect(selection) {
    if (!selection || selection.rangeCount === 0) {
      return null;
    }

    const range = selection.getRangeAt(0);
    const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
    return rects[0] || range.getBoundingClientRect();
  }

  function getCurrentSelection() {
    const selection = window.getSelection();
    const text = selection ? selection.toString().trim() : "";
    if (text.length < MIN_SELECTION_LENGTH) {
      return null;
    }

    const rect = getSelectionRect(selection);
    if (!rect || rect.width === 0 || rect.height === 0) {
      return null;
    }

    return { text, rect };
  }

  function showToolbar(selectionInfo) {
    const toolbarHost = ensureToolbar();
    selectedText = selectionInfo.text;

    const viewportPadding = 8;
    const centerX = selectionInfo.rect.left + selectionInfo.rect.width / 2;
    const aboveY = selectionInfo.rect.top - 8;
    const belowY = selectionInfo.rect.bottom + 8;
    const showBelow = aboveY < 48;

    toolbarHost.style.left = `${Math.min(Math.max(centerX, viewportPadding), window.innerWidth - viewportPadding)}px`;
    toolbarHost.style.top = `${showBelow ? belowY : aboveY}px`;
    toolbarHost.style.transform = showBelow ? "translate(-50%, 0)" : "translate(-50%, -100%)";
    toolbarHost.style.display = "block";
  }

  function hideToolbar() {
    selectedText = "";
    if (host) {
      host.style.display = "none";
    }
  }

  function scheduleUpdate() {
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      const selectionInfo = getCurrentSelection();
      if (selectionInfo) {
        showToolbar(selectionInfo);
      } else {
        hideToolbar();
      }
    }, 20);
  }

  function handleSelectionActionError(error) {
    console.warn("[kylin-genai] selection action failed", error);
    hideToolbar();
  }

  function sendSelectionAction(action) {
    const text = selectedText.trim();
    if (!text) {
      hideToolbar();
      return;
    }

    const runtime = globalThis.chrome?.runtime || globalThis.browser?.runtime;
    if (!runtime || typeof runtime.sendMessage !== "function") {
      console.warn("[kylin-genai] extension runtime is unavailable. Refresh the page and try again.");
      hideToolbar();
      return;
    }

    try {
      runtime.sendMessage(
        {
          type: "selection-action",
          action,
          text
        },
        (response) => {
          const error = runtime.lastError;
          if (error) {
            handleSelectionActionError(error.message);
            return;
          }
          if (!response?.ok) {
            console.warn("[kylin-genai] selection action was not handled", response?.error || "");
            hideToolbar();
            return;
          }
          if (response.needsManualOpen) {
            console.warn("[kylin-genai] side panel needs to be opened manually", response.error || "");
            hideToolbar();
            return;
          }
          hideToolbar();
        }
      );
    } catch (error) {
      handleSelectionActionError(error);
    }
  }

  function extractPageContent() {
    const title = document.title.trim();
    const text = (document.body?.innerText || "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, MAX_PAGE_TEXT_LENGTH);

    if (!text) {
      return { ok: false, error: L10n.get("this_page_has_no_readable_459ac7") };
    }

    return {
      ok: true,
      title,
      url: location.href,
      text,
      truncated: (document.body?.innerText || "").length > MAX_PAGE_TEXT_LENGTH
    };
  }

  function extractKnowledgePage() {
    const root = document.querySelector("main, [role='main']") || document.body;
    if (!root) return { ok: false };
    const excluded = "script, style, template, noscript, form, input, select, textarea, button, [contenteditable], [role='textbox'], [hidden], [inert], [aria-hidden='true']";
    function skip(element) {
      if (element.matches(excluded)) return true;
      const style = window.getComputedStyle(element);
      return style.display === "none" || style.visibility === "hidden" ||
        style.visibility === "collapse" || style.opacity === "0";
    }
    for (let ancestor = root; ancestor; ancestor = ancestor.parentElement) {
      if (skip(ancestor)) return { ok: false };
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, node => {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
      return skip(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    });
    let text = "";
    let truncated = false;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const line = (text ? "\n" : "") + node.nodeValue.trim().replace(/\s+/g, " ");
      const remaining = MAX_PAGE_TEXT_LENGTH - text.length;
      if (line.length > remaining) {
        text += line.slice(0, remaining).replace(/[\uD800-\uDBFF]$/, "");
        truncated = true;
        break;
      }
      text += line;
    }
    text = text.trim();
    if (!text) return { ok: false };
    return {
      ok: true, title: document.title.trim().slice(0, 250).replace(/[\uD800-\uDBFF]$/, ""), url: location.href,
      text, truncated
    };
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escapeMarkdownCell(value) {
    return normalizeSearchText(value).replace(/\|/g, "\\|").slice(0, 240);
  }

  function getAllowedAttributes(element, tagName) {
    const attributes = [];
    const attrNames = ["aria-label", "title", "placeholder", "alt", "name", "type", "role", "colspan", "rowspan"];
    for (const name of attrNames) {
      const value = element.getAttribute(name);
      if (value) {
        attributes.push(`${name}="${escapeHtml(normalizeSearchText(value).slice(0, 200))}"`);
      }
    }

    if (tagName === "a" && element.href) {
      attributes.push(`href="${escapeHtml(element.href.slice(0, 300))}"`);
    }
    if ((tagName === "input" || tagName === "textarea") && element.value) {
      attributes.push(`value="${escapeHtml(normalizeSearchText(element.value).slice(0, 200))}"`);
    }
    return attributes.length ? ` ${attributes.join(" ")}` : "";
  }

  function serializeSemanticHtml(root) {
    const skipTags = new Set(["script", "style", "noscript", "template", "svg", "canvas", "iframe"]);
    const allowedTags = new Set([
      "main",
      "article",
      "section",
      "header",
      "footer",
      "nav",
      "aside",
      "div",
      "span",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "p",
      "br",
      "ul",
      "ol",
      "li",
      "dl",
      "dt",
      "dd",
      "table",
      "caption",
      "thead",
      "tbody",
      "tfoot",
      "tr",
      "th",
      "td",
      "a",
      "button",
      "form",
      "fieldset",
      "legend",
      "label",
      "input",
      "textarea",
      "select",
      "option",
      "strong",
      "em",
      "b",
      "i",
      "small",
      "img"
    ]);
    const voidTags = new Set(["br", "img", "input"]);
    const state = { html: "", truncated: false };

    function append(value) {
      if (!value || state.truncated) {
        return;
      }
      if (state.html.length + value.length > MAX_STRUCTURED_HTML_LENGTH) {
        state.html += value.slice(0, MAX_STRUCTURED_HTML_LENGTH - state.html.length);
        state.truncated = true;
        return;
      }
      state.html += value;
    }

    function walk(node, depth = 0) {
      if (!node || state.truncated || depth > 24) {
        return;
      }
      if (node.nodeType === Node.TEXT_NODE) {
        const text = normalizeSearchText(node.textContent);
        if (text) {
          append(`${escapeHtml(text)} `);
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) {
        return;
      }

      const element = node;
      const tagName = element.tagName.toLowerCase();
      if (skipTags.has(tagName)) {
        return;
      }
      if (element !== root && !isVisibleElement(element)) {
        return;
      }

      if (!allowedTags.has(tagName)) {
        for (const child of element.childNodes) {
          walk(child, depth + 1);
        }
        return;
      }

      append(`<${tagName}${getAllowedAttributes(element, tagName)}>`);
      if (!voidTags.has(tagName)) {
        for (const child of element.childNodes) {
          walk(child, depth + 1);
        }
        append(`</${tagName}>`);
      }
    }

    walk(root);
    return {
      html: state.html.trim(),
      truncated: state.truncated
    };
  }

  function tableToMarkdown(table, index) {
    const rows = Array.from(table.rows).slice(0, MAX_TABLE_ROWS);
    if (rows.length === 0) {
      return "";
    }

    const caption = normalizeSearchText(table.caption?.innerText || "");
    const lines = [L10n.get("table_d472e2", [index + 1, caption ? `：${caption}` : ""])];
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const cells = Array.from(rows[rowIndex].cells)
        .slice(0, MAX_TABLE_COLUMNS)
        .map((cell) => escapeMarkdownCell(cell.innerText || cell.textContent || ""));
      if (cells.length === 0) {
        continue;
      }
      lines.push(`| ${cells.join(" | ")} |`);
      if (rowIndex === 0) {
        lines.push(`| ${cells.map(() => "---").join(" | ")} |`);
      }
    }
    if (table.rows.length > MAX_TABLE_ROWS) {
      lines.push(L10n.get("table_truncated_only_the_first_926c67", [MAX_TABLE_ROWS]));
    }
    return lines.join("\n");
  }

  function extractTablesMarkdown() {
    const chunks = [];
    let truncated = false;
    const tables = Array.from(document.body?.querySelectorAll("table") || []).filter(isVisibleElement);
    for (const table of tables.slice(0, MAX_TABLE_COUNT)) {
      const markdown = tableToMarkdown(table, chunks.length);
      if (!markdown) {
        continue;
      }
      const next = chunks.length ? `\n\n${markdown}` : markdown;
      const currentLength = chunks.join("\n\n").length;
      if (currentLength + next.length > MAX_TABLE_MARKDOWN_LENGTH) {
        truncated = true;
        break;
      }
      chunks.push(markdown);
    }
    if (tables.length > MAX_TABLE_COUNT) {
      truncated = true;
    }
    return {
      markdown: chunks.join("\n\n"),
      count: tables.length,
      truncated
    };
  }

  function extractStructuredPageContent() {
    const page = extractPageContent();
    if (!page.ok) {
      return page;
    }

    const semanticHtml = serializeSemanticHtml(document.body);
    const tables = extractTablesMarkdown();
    return {
      ...page,
      semanticHtml: semanticHtml.html,
      semanticHtmlTruncated: semanticHtml.truncated,
      tablesMarkdown: tables.markdown,
      tableCount: tables.count,
      tablesTruncated: tables.truncated
    };
  }

  function normalizeSearchText(value) {
    return String(value || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isVisibleElement(element) {
    if (!element) {
      return false;
    }

    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  document.addEventListener("mouseup", scheduleUpdate);
  document.addEventListener("keyup", scheduleUpdate);
  document.addEventListener("selectionchange", scheduleUpdate);
  document.addEventListener("mousedown", (event) => {
    if (host && event.composedPath().includes(host)) {
      return;
    }
    hideToolbar();
  });
  window.addEventListener("scroll", hideToolbar, true);
  window.addEventListener("resize", hideToolbar);

  const runtime = globalThis.chrome?.runtime || globalThis.browser?.runtime;
  if (!runtime?.onMessage) {
    return;
  }

  runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "list-page-controls" || message?.type === "click-page-control") {
      if (sender.id !== runtime.id || window !== window.top || message.url !== location.href) {
        sendResponse({ ok: false });
      } else {
        sendResponse(message.type === "list-page-controls" ? listPageControls() : clickPageControl(message.id));
      }
      return false;
    }
    if (message?.type === "extract-knowledge-page" && sender.id === runtime.id && window === window.top) {
      sendResponse(extractKnowledgePage());
      return false;
    }

    if (message?.type === "extract-page-content") {
      sendResponse(extractPageContent());
      return false;
    }

    if (message?.type === "extract-page-structured-content") {
      sendResponse(extractStructuredPageContent());
      return false;
    }

    return false;
  });
})();
