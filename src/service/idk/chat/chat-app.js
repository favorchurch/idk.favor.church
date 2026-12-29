/* favor-chat-app 1.1.0 sha256:baf72fd89f54d7f2769a8c44a9fc7dfcf56e443195c7065b1272db2e7be361c4. Generated: do not edit. */
var SCREEN_META_KEY = "church.favor/screen";

var ChatAppError = class extends Error {
};
var VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
var MAX_BODY_BYTES = 64e3;
var VIEW_MIME = "text/html;profile=mcp-app";
var isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var respond = (status, body, headers = {}) => new Response(body === null ? null : JSON.stringify(body), {
  status,
  headers: { ...body === null ? {} : { "content-type": "application/json" }, "cache-control": "no-store", ...headers }
});
var result = (id, value) => respond(200, { jsonrpc: "2.0", id, result: value });
var failure = (status, id, code, message) => respond(status, { jsonrpc: "2.0", id, error: { code, message } });
async function readBody(request) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) throw new RangeError();
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new RangeError();
  return JSON.parse(text);
}
function createChatAppHandler(app, viewHtml) {
  const tools = new Map(app.tools.map((tool) => [tool.name, tool]));
  const challenge = app.resourceMetadata === void 0 ? "Bearer" : `Bearer resource_metadata="${app.resourceMetadata}"`;
  const view2 = { uri: app.viewUri, name: app.viewUri, title: app.title, mimeType: VIEW_MIME, _meta: { ui: {} } };
  async function call(id, params, caller) {
    const tool = typeof params["name"] === "string" ? tools.get(params["name"]) : void 0;
    if (!tool) return failure(200, id, -32602, "Unknown tool");
    const refuse = (text) => result(id, { isError: true, content: [{ type: "text", text }] });
    let args;
    try {
      const raw = params["arguments"] ?? {};
      if (!isObject(raw)) return refuse("The arguments must be an object.");
      args = tool.parse(raw);
    } catch (error) {
      return refuse(error instanceof ChatAppError ? error.message : "Those arguments are not valid for this tool.");
    }
    try {
      const { text, data, screen } = await tool.run(args, caller);
      return result(id, { content: [{ type: "text", text }], structuredContent: data, _meta: { [SCREEN_META_KEY]: screen } });
    } catch (error) {
      if (error instanceof ChatAppError) return refuse(error.message);
      app.onError?.(tool.name, error);
      return refuse(`${app.title} could not be read just now. Try again in a moment.`);
    }
  }
  return async (request) => {
    if (request.method !== "POST") return respond(405, { error: "method_not_allowed" }, { allow: "POST" });
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== new URL(request.url).origin) return respond(403, { error: "origin_not_allowed" });
    const who = await app.authenticate(request).catch((error) => {
      app.onError?.("authenticate", error);
      return { refuse: 503 };
    });
    if ("refuse" in who) {
      return who.refuse === 401 ? respond(401, { error: "unauthorized" }, { "www-authenticate": challenge }) : respond(who.refuse, { error: who.refuse === 403 ? "forbidden" : "unavailable" });
    }
    let message;
    try {
      message = await readBody(request);
    } catch (error) {
      return error instanceof RangeError ? failure(413, null, -32600, "Request too large") : failure(400, null, -32700, "Parse error");
    }
    if (!isObject(message) || message["jsonrpc"] !== "2.0" || typeof message["method"] !== "string") {
      return failure(400, null, -32600, "Invalid request");
    }
    const id = message["id"];
    if (id === void 0) return respond(202, null);
    if (typeof id !== "string" && typeof id !== "number") return failure(400, null, -32600, "Invalid request");
    const params = isObject(message["params"]) ? message["params"] : {};
    switch (message["method"]) {
      case "initialize": {
        const asked = params["protocolVersion"];
        return result(id, {
          protocolVersion: typeof asked === "string" && VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: app.name, title: app.title, version: app.version },
          instructions: app.instructions
        });
      }
      case "ping":
        return result(id, {});
      case "tools/list":
        return result(id, {
          tools: app.tools.map(({ name, title, description, inputSchema }) => ({
            name,
            title,
            description,
            inputSchema,
            annotations: { title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
            _meta: { ui: { resourceUri: app.viewUri }, "ui/resourceUri": app.viewUri }
          }))
        });
      case "tools/call":
        return call(id, params, who.caller);
      case "resources/list":
        return result(id, { resources: [view2] });
      case "resources/templates/list":
        return result(id, { resourceTemplates: [] });
      case "resources/read":
        return params["uri"] === app.viewUri ? result(id, { contents: [{ uri: app.viewUri, mimeType: VIEW_MIME, text: viewHtml, _meta: view2._meta }] }) : failure(200, id, -32002, "Resource not found");
      default:
        return failure(200, id, -32601, "Method not found");
    }
  };
}

var view = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>idk</title>
<style>
:root {
--app-lead: 1.75em;
--app-surface: #fef1e8; --app-sunk: #f6e3d6; --app-ink: #121411; --app-muted: #5a5751; --app-rule: #d9cfc6; --app-mark: #ffd84d;
--app-surface-dark: #1b1c19; --app-sunk-dark: #2a2b27; --app-ink-dark: #fef1e8; --app-muted-dark: #c3bcb3; --app-rule-dark: #45443f; --app-mark-dark: #ffd84d;
}
:root {
color-scheme: light dark;
--surface: var(--color-background-primary, light-dark(var(--app-surface), var(--app-surface-dark)));
--sunk: var(--color-background-secondary, light-dark(var(--app-sunk), var(--app-sunk-dark)));
--ink: var(--color-text-primary, light-dark(var(--app-ink), var(--app-ink-dark)));
--muted: var(--color-text-secondary, light-dark(var(--app-muted), var(--app-muted-dark)));
--rule: var(--color-border-primary, light-dark(var(--app-rule), var(--app-rule-dark)));
--focus: var(--color-ring-primary, light-dark(#005eb8, #9cc8ff));
--mark: light-dark(var(--app-mark), var(--app-mark-dark));
--warn: light-dark(#7a3b00, #ffc37d);
--radius: var(--border-radius-md, 8px);
}
* { box-sizing: border-box; }
html, body { margin: 0; background: transparent; }
body {
padding: 16px;
background: var(--surface);
color: var(--ink);
font: 16px/1.45 var(--font-sans, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif);
overflow-wrap: anywhere;
}
main { display: grid; gap: 12px; }
main[aria-busy='true'] { opacity: 0.6; }
main > *, section { min-width: 0; margin: 0; }
h1 { font-size: 1.25rem; line-height: 1.25; margin: 0; text-wrap: balance; }
h2 { font-size: 0.875rem; margin: 0 0 4px; color: var(--muted); font-weight: 600; }
article h2 { font-size: 1.0625rem; color: var(--ink); margin: 20px 0 6px; }
article > :first-child { margin-top: 0; }
article p, article ul, article ol { margin: 0 0 10px; }
article { max-width: 68ch; }
.line, .empty { color: var(--muted); }
.notice { padding: 10px 12px; background: var(--sunk); border-radius: var(--radius); }
.notice.warning { color: var(--warn); }
button, select, input {
font: inherit;
color: inherit;
min-height: 44px;
border: 1px solid var(--muted);
border-radius: var(--radius);
background: var(--surface);
padding: 0 12px;
}
button { cursor: pointer; }
button:hover { background: var(--sunk); }
:focus-visible { outline: 3px solid var(--focus); outline-offset: 1px; }
h1:focus-visible { outline: none; }
a { color: inherit; text-underline-offset: 3px; }
.back { justify-self: start; border-color: transparent; margin-left: -12px; }
.form { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; }
label { display: grid; gap: 4px; font-size: 0.875rem; color: var(--muted); }
label.grow { flex: 1 1 14rem; }
input, select { width: 100%; font-size: 1rem; color: var(--ink); }
.rows { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--rule); }
.rows li { border-bottom: 1px solid var(--rule); }
.row { display: flex; gap: 12px; align-items: baseline; width: 100%; min-height: 48px; padding: 11px 8px; border: 0; border-radius: 0; background: none; text-align: start; }
.lead { flex: 0 0 auto; min-width: var(--app-lead, 5.25em); font-variant-numeric: tabular-nums; color: var(--muted); }
.words { flex: 1 1 auto; min-width: 0; display: grid; }
.title { font-weight: 600; }
.meta { font-size: 0.875rem; color: var(--muted); white-space: pre-line; }
.badge { flex: 0 0 auto; font-size: 0.8125rem; font-weight: 600; padding: 1px 8px; border-radius: 99px; background: var(--mark); color: light-dark(#121411, #121411); }
.row[aria-pressed='true'] { background: var(--sunk); box-shadow: inset 3px 0 0 var(--ink); }
.note { display: grid; gap: 8px; justify-items: start; padding: 0 8px 12px; background: var(--sunk); box-shadow: inset 3px 0 0 var(--ink); }
.note p { margin: 0; }
.scroll { overflow-x: auto; margin-bottom: 10px; }
table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
th, td { text-align: start; padding: 6px 10px 6px 0; border-bottom: 1px solid var(--rule); vertical-align: top; }
th { font-size: 0.875rem; color: var(--muted); }
pre { overflow-x: auto; margin: 0 0 10px; padding: 12px; background: var(--sunk); border-radius: var(--radius); font-size: 0.875rem; }
footer { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; }
.out { display: inline-flex; align-items: center; min-height: 44px; }
[role='status'] { margin: 0; color: var(--muted); font-size: 0.875rem; }
[role='status']:not(:empty) { margin-top: 12px; }
[role='status'].heard { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
[hidden] { display: none !important; }
@media (max-width: 420px) {
body { padding: 12px; }
.lead { min-width: min(var(--app-lead, 4.75em), 4.75em); }
}
@media (forced-colors: active) {
.row[aria-pressed='true'], .note { border-inline-start: 3px solid Highlight; }
}
</style>
</head>
<body>
<main></main>
<p role="status"></p>
<script>
(() => {
  var SCREEN_META_KEY = "church.favor/screen";

  var PROTOCOL = "2026-01-26";
  var CONTEXT_LIMIT = 6e3;
  var main = document.querySelector("main");
  var status = document.querySelector("[role=status]");
  var nextId = 1;
  var waiting = /* @__PURE__ */ new Map();
  var capabilities = {};
  var post = (message) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  var notify = (method, params = {}) => post({ method, params });
  var request = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    post({ id, method, params });
  });
  function applyContext(context) {
    if (context?.theme === "light" || context?.theme === "dark") document.documentElement.style.colorScheme = context.theme;
    if (context?.locale) document.documentElement.lang = context.locale;
    for (const [name, value] of Object.entries(context?.styles?.variables ?? {})) {
      if (value && /^--[a-z0-9-]+$/.test(name)) document.documentElement.style.setProperty(name, value);
    }
  }
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const message = event.data;
    if (!message || message["jsonrpc"] !== "2.0") return;
    const { id, method } = message;
    if (typeof method !== "string") {
      const entry = waiting.get(id);
      if (!entry) return;
      waiting.delete(id);
      if (message["error"]) entry.reject(new Error("refused"));
      else entry.resolve(message["result"]);
      return;
    }
    const params = message["params"] ?? {};
    if (id !== void 0) {
      if (method === "ping" || method === "ui/resource-teardown") post({ id, result: {} });
      else post({ id, error: { code: -32601, message: "Method not found" } });
      return;
    }
    if (method === "ui/notifications/tool-result") show(params, "told");
    else if (method === "ui/notifications/tool-cancelled") say("This was stopped before it finished.");
    else if (method === "ui/notifications/host-context-changed") applyContext(params);
  });
  function el(tag, attributes, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (value === true) node.setAttribute(name, "");
      else if (typeof value === "string") node.setAttribute(name, value);
    }
    node.append(...children.filter((child) => child !== void 0 && child !== false));
    return node;
  }
  var button = (label, press, attributes = {}) => {
    const node = el("button", { type: "button", ...attributes }, label);
    node.addEventListener("click", press);
    return node;
  };
  var say = (text, onScreen = true) => {
    status.classList.toggle("heard", !onScreen);
    status.textContent = text;
  };
  function link(label, href, attributes = {}) {
    if (!/^https:\\/\\//.test(href)) return document.createTextNode(label);
    const node = el("a", { href, target: "_blank", rel: "noopener noreferrer", ...attributes }, label);
    node.addEventListener("click", (event) => {
      if (!capabilities["openLinks"]) return;
      event.preventDefault();
      void request("ui/open-link", { url: href }).catch(() => say("The link could not be opened from here."));
    });
    return node;
  }
  var runNodes = (runs) => runs.map((run) => {
    let node = run.href ? link(run.text, run.href) : document.createTextNode(run.text);
    if (run.code) node = el("code", {}, node);
    if (run.em) node = el("em", {}, node);
    if (run.strong) node = el("strong", {}, node);
    return node;
  });
  function blockNode(block) {
    switch (block.type) {
      case "heading":
        return el("h2", {}, block.text);
      case "text":
        return el("p", {}, ...runNodes(block.runs));
      case "list":
        return el(block.ordered ? "ol" : "ul", {}, ...block.items.map((item) => el("li", {}, ...runNodes(item))));
      case "code":
        return el("pre", { tabindex: "0" }, block.text);
      case "table":
        return el(
          "div",
          { class: "scroll", tabindex: "0", role: "group", "aria-label": "Table" },
          el(
            "table",
            {},
            el("thead", {}, el("tr", {}, ...block.head.map((cell) => el("th", { scope: "col" }, cell)))),
            el("tbody", {}, ...block.rows.map((row) => el("tr", {}, ...row.map((cell) => el("td", {}, cell)))))
          )
        );
    }
  }
  var askButton = (question) => button(question, () => {
    void request("ui/message", { role: "user", content: [{ type: "text", text: question }] }).catch(
      () => say("That could not be sent. Type it in the chat instead.")
    );
  });
  var current;
  var currentText = "";
  var picked;
  var read = 0;
  function shareContext() {
    if (!capabilities["updateModelContext"]) return;
    const text = [currentText.slice(0, CONTEXT_LIMIT), picked?.pick?.says].filter(Boolean).join("\\n\\n");
    void request("ui/update-model-context", { content: [{ type: "text", text }] }).catch(() => void 0);
  }
  function rowNode(row) {
    const body = [
      row.lead !== void 0 && el("span", { class: "lead" }, row.lead),
      el("span", { class: "words" }, el("span", { class: "title" }, row.title), row.meta ? el("span", { class: "meta" }, row.meta) : void 0),
      row.badge !== void 0 && el("span", { class: "badge" }, row.badge)
    ];
    const item = el("li", { "data-row": row.id });
    if (row.open) {
      const open = row.open;
      const node = el("button", { type: "button", class: "row" }, ...body);
      node.addEventListener("click", () => void go(open));
      item.append(node);
    } else if (row.pick) {
      const node = el("button", { type: "button", class: "row", "aria-pressed": "false" }, ...body);
      node.addEventListener("click", () => pick(picked?.id === row.id ? void 0 : row));
      item.append(node);
      const { note, ask } = row.pick;
      const canAsk = ask !== void 0 && Boolean(capabilities["message"]);
      if (note || canAsk) item.append(el("div", { class: "note", hidden: true }, note && el("p", {}, note), canAsk && askButton(ask)));
    } else {
      item.append(el("div", { class: "row" }, ...body));
    }
    return item;
  }
  function markPicked(row) {
    picked = row;
    for (const item of main.querySelectorAll("[data-row]")) {
      const on = item.dataset["row"] === row?.id;
      item.querySelector("[aria-pressed]")?.setAttribute("aria-pressed", String(on));
      const note = item.querySelector(".note");
      if (note) note.hidden = !on;
    }
  }
  function pick(row) {
    markPicked(row);
    say(row ? \`\${row.title} selected. \${row.pick?.note ?? ""}\`.trim() : "Nothing selected.");
    shareContext();
  }
  function fieldNode(field, submit) {
    if (field.type === "search") {
      return el(
        "label",
        { class: "grow" },
        el("span", {}, field.label),
        el("input", { type: "search", name: field.name, value: field.value, autocomplete: "off", maxlength: String(field.maxLength ?? 200) })
      );
    }
    const select = el(
      "select",
      { name: field.name },
      ...field.options.map(({ value, label }) => el("option", { value, selected: value === (field.value ?? "") }, label))
    );
    select.addEventListener("change", submit);
    return el("label", {}, el("span", {}, field.label), select);
  }
  function formNode(form) {
    const searches = form.fields.some((field) => field.type === "search");
    const node = el("div", { class: "form", role: searches ? "search" : "group", "aria-label": "Filter" });
    const submit = () => {
      const args = { ...form.args };
      for (const input of node.querySelectorAll("[name]")) {
        if (input.value.trim()) args[input.name] = input.value.trim();
      }
      void go({ tool: form.tool, args }, "form");
    };
    node.append(...form.fields.map((field) => fieldNode(field, submit)));
    if (searches) node.append(button(form.submit ?? "Search", submit));
    node.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing && event.target instanceof HTMLInputElement) submit();
    });
    return node;
  }
  function footer(screen) {
    const items = [];
    const { refresh } = screen;
    if (refresh) items.push(button("Refresh", () => void go(refresh, "refresh"), { "data-refresh": "" }));
    if (screen.link) items.push(link(screen.link.label, screen.link.href, { class: "out" }));
    return items.length > 0 ? el("footer", {}, ...items) : void 0;
  }
  function draw(screen) {
    const { back } = screen;
    const rows = (screen.groups ?? []).flatMap((group) => group.rows);
    main.replaceChildren(
      ...[
        back && button(\`‹ \${back.label}\`, () => void go(back), { class: "back" }),
        el("h1", { tabindex: "-1" }, screen.title),
        screen.line !== void 0 && el("p", { class: "line" }, screen.line),
        ...(screen.notices ?? []).map(({ tone, text }) => el("p", { class: \`notice \${tone}\` }, text)),
        screen.form && formNode(screen.form),
        screen.blocks && el("article", {}, ...screen.blocks.map(blockNode)),
        ...(screen.groups ?? []).filter((group) => group.rows.length > 0).map((group) => {
          const list = el("ul", { class: "rows", "aria-label": group.label ?? screen.title }, ...group.rows.map(rowNode));
          return el("section", {}, group.label !== void 0 && el("h2", {}, group.label), list);
        }),
        rows.length === 0 && screen.empty !== void 0 && el("p", { class: "empty" }, screen.empty),
        footer(screen)
      ].filter((node) => node instanceof HTMLElement)
    );
    const keep = screen.selected ?? picked?.id;
    markPicked(rows.find((row) => row.id === keep && row.pick));
  }
  var textOf = (answer) => (answer.content ?? []).map((part) => part.type === "text" ? part.text ?? "" : "").filter(Boolean).join("\\n");
  function show(answer, reason) {
    const screen = answer._meta?.[SCREEN_META_KEY];
    if (answer.isError || !screen) {
      const text = textOf(answer) || "This could not be read just now. Try again in a moment.";
      if (current) say(text);
      else main.replaceChildren(el("p", { class: answer.isError ? "notice warning" : "line" }, text));
      return;
    }
    const held = document.activeElement;
    const field = reason === "form" ? held?.getAttribute("name") : null;
    if (reason === "open" || reason === "told") picked = void 0;
    current = screen;
    currentText = textOf(answer);
    draw(screen);
    if (reason === "refresh") say("Up to date.");
    else say(reason === "told" ? "" : screen.title, false);
    if (reason !== "told") shareContext();
    if (reason === "open") main.querySelector("h1")?.focus();
    else if (reason === "refresh") main.querySelector("[data-refresh]")?.focus();
    else if (reason === "form") (field ? main.querySelector(\`.form [name="\${field}"]\`) : main.querySelector(".form button"))?.focus();
  }
  async function go(call, reason = "open") {
    if (!capabilities["serverTools"]) {
      say("This assistant cannot open that from here. Ask for it in the chat.");
      return;
    }
    const mine = ++read;
    main.setAttribute("aria-busy", "true");
    const slow = setTimeout(() => say("Loading."), 400);
    try {
      const answer = await request("tools/call", { name: call.tool, arguments: call.args ?? {} });
      if (mine === read) show(answer, reason);
    } catch {
      if (mine === read) say("This could not be read just now. Try again in a moment.");
    } finally {
      clearTimeout(slow);
      if (mine === read) main.removeAttribute("aria-busy");
    }
  }
  async function start() {
    const host = await request("ui/initialize", {
      appInfo: { name: document.title, version: "1" },
      appCapabilities: { availableDisplayModes: ["inline"] },
      protocolVersion: PROTOCOL
    });
    capabilities = host.hostCapabilities ?? {};
    applyContext(host.hostContext);
    notify("ui/notifications/initialized");
    let height = 0;
    const measure = () => {
      const next = Math.ceil(document.body.getBoundingClientRect().height);
      if (next === height) return;
      height = next;
      notify("ui/notifications/size-changed", { height });
    };
    new ResizeObserver(measure).observe(document.body);
    measure();
  }
  void start();
})();
<\/script>
</body>
</html>
`;
var createChatApp = (options) => createChatAppHandler(options, view);
export {
  ChatAppError,
  SCREEN_META_KEY,
  createChatApp
};
