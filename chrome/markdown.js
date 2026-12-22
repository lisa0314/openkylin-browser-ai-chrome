/* Render untrusted model Markdown as DOM nodes, never as raw HTML. */
(() => {
  "use strict";
  const parser = globalThis.markdownit({ html: false, breaks: true, linkify: false });
  const tags = new Set([
    "p", "strong", "em", "s", "h1", "h2", "h3", "h4", "h5", "h6",
    "ul", "ol", "li", "blockquote", "table", "thead", "tbody", "tr", "th", "td"
  ]);

  function safeLink(value) {
    try {
      const url = new URL(value);
      return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  }

  function appendTokens(parent, tokens, document) {
    const stack = [parent];
    for (const token of tokens) {
      if (token.hidden) continue;
      const current = stack[stack.length - 1];
      if (token.type === "inline") {
        appendTokens(current, token.children || [], document);
      } else if (token.nesting === -1) {
        if (stack.length > 1) stack.pop();
      } else if (token.nesting === 1) {
        let element;
        if (token.type === "link_open") {
          const href = safeLink(token.attrGet("href"));
          element = document.createElement(href ? "a" : "span");
          if (href) {
            element.setAttribute("href", href);
            element.setAttribute("target", "_blank");
            element.setAttribute("rel", "noopener noreferrer");
          }
        } else {
          element = document.createElement(tags.has(token.tag) ? token.tag : "span");
          if (token.tag === "ol" && /^\d+$/.test(token.attrGet("start") || "")) {
            element.setAttribute("start", token.attrGet("start"));
          }
          if (["th", "td"].includes(token.tag)) {
            const alignment = /^text-align:(left|center|right)$/.exec(token.attrGet("style") || "");
            if (alignment) element.style.textAlign = alignment[1];
          }
        }
        current.appendChild(element);
        stack.push(element);
      } else if (token.type === "fence" || token.type === "code_block") {
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.textContent = token.content;
        pre.appendChild(code);
        current.appendChild(pre);
      } else if (token.type === "code_inline") {
        const code = document.createElement("code");
        code.textContent = token.content;
        current.appendChild(code);
      } else if (token.type === "softbreak" || token.type === "hardbreak") {
        current.appendChild(document.createElement("br"));
      } else if (token.type === "hr") {
        current.appendChild(document.createElement("hr"));
      } else if (token.type === "image") {
        // Do not fetch model-supplied remote images automatically.
        current.appendChild(document.createTextNode(parser.renderer.renderInlineAsText(token.children || [], parser.options, {})));
      } else {
        current.appendChild(document.createTextNode(token.content || ""));
      }
    }
  }

  function renderInto(element, source) {
    const document = element.ownerDocument;
    const fragment = document.createDocumentFragment();
    appendTokens(fragment, parser.parse(String(source || ""), {}), document);
    element.replaceChildren(fragment);
  }

  globalThis.AssistantMarkdown = Object.freeze({ renderInto });
})();
