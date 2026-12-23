/* favor-connect-ai 1.1.0 sha256:6ec100bf0c493d7e19b07ada6cdb3aa0150559dd1269a6772f82dc297d366933. Generated: do not edit. */
var HOSTS = [
  ["claude", "Claude"],
  ["chatgpt", "ChatGPT"],
  ["codex", "Codex"]
];
var NAMES = Object.fromEntries(HOSTS);
var ICONS = {
  plug: ["M9 3v4", "M15 3v4", "M6.5 7h11v4.5a5.5 5.5 0 0 1-11 0z", "M12 17v4"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  down: ["M6 9l6 6 6-6"],
  right: ["M9 6l6 6-6 6"],
  alert: ["M12 4.5l8.5 15h-17z", "M12 10.5v4", "M12 17.2v.1"]
};
var SVG = "http://www.w3.org/2000/svg";
var HANDOFF_MS = 1200;
var APP_OPEN_MS = 2e3;
function h(tag, attributes = {}, children = []) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === void 0 || value === false) continue;
    if (name === "text") el.textContent = String(value);
    else el.setAttribute(name, value === true ? "" : value);
  }
  el.append(...children.filter((child) => child !== null));
  return el;
}
function icon(name, className) {
  const svg = document.createElementNS(SVG, "svg");
  for (const [key, value] of [["viewBox", "0 0 24 24"], ["aria-hidden", "true"], ["focusable", "false"]]) svg.setAttribute(key, value);
  if (className) svg.setAttribute("class", className);
  for (const d of ICONS[name]) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
var listed = (names) => names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
var count = 0;
function defineConnectAi(builtIn, css, defaultLabel = "Connect AI") {
  if (typeof window === "undefined" || customElements.get("favor-connect-ai")) return;
  let sheet;
  const styles = () => {
    if (!sheet) (sheet = new CSSStyleSheet()).replaceSync(css);
    return sheet;
  };
  class FavorConnectAi extends HTMLElement {
    static observedAttributes = ["variant", "label"];
    #config = builtIn;
    #status = { kind: "idle" };
    #waysOpen = false;
    #left = false;
    #timer;
    #line = "";
    #ways = "";
    #parts;
    #uid = `cai${++count}`;
    constructor() {
      super();
      this.attachShadow({ mode: "open" }).adoptedStyleSheets = [styles()];
    }
    get config() {
      return this.#config;
    }
    /** Only what differs from the app's own config: who is signed in, and what the server verified. */
    set config(value) {
      const before = this.#config.hosts;
      this.#config = { ...builtIn, ...value, hosts: { ...builtIn.hosts, ...value?.hosts } };
      const status = this.#status;
      if ((status.kind === "handed" || status.kind === "pending") && this.#config.hosts[status.host].state === "connected" && before[status.host].state !== "connected") {
        this.#status = { kind: "verified", host: status.host };
      }
      this.render();
    }
    connectedCallback() {
      if (Object.hasOwn(this, "config")) {
        const early = this.config;
        delete this.config;
        this.config = early;
      } else if (this.#config === builtIn) {
        const inline = this.querySelector('script[type="application/json"]')?.textContent;
        try {
          if (inline) this.config = JSON.parse(inline);
        } catch {
        }
      }
      this.#parts ??= this.build();
      this.render();
      for (const type of ["online", "offline", "focus", "blur"]) window.addEventListener(type, this.onWindow);
      document.addEventListener("visibilitychange", this.onWindow);
    }
    disconnectedCallback() {
      for (const type of ["online", "offline", "focus", "blur"]) window.removeEventListener(type, this.onWindow);
      document.removeEventListener("visibilitychange", this.onWindow);
      this.follow(false);
      clearTimeout(this.#timer);
    }
    attributeChangedCallback() {
      this.render();
    }
    open() {
      const { panel, trigger, hosts: hosts2 } = this.#parts ?? {};
      if (!(panel instanceof HTMLDialogElement) || panel.open) return;
      panel.showModal();
      trigger.setAttribute("aria-expanded", "true");
      this.place();
      this.follow(true);
      (hosts2.querySelector('[data-state="connected"]') ?? hosts2.firstElementChild)?.focus();
      this.emit("cai-open");
    }
    close() {
      const panel = this.#parts?.panel;
      if (panel instanceof HTMLDialogElement && panel.open) panel.close();
    }
    get isPage() {
      return this.getAttribute("variant") === "page";
    }
    emit(name, detail = {}) {
      this.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, detail }));
    }
    build() {
      const id = this.#uid;
      const label = h("span", { class: "trigger__label" });
      const dot = h("span", { class: "trigger__dot", hidden: true });
      const trigger = h(
        "button",
        { class: "trigger", part: "trigger", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-controls": `${id}-panel` },
        [h("span", { class: "trigger__icon" }, [icon("plug"), dot]), label, icon("right", "trigger__chev")]
      );
      const title = h(this.isPage ? "h1" : "h2", { class: "title", part: "title", id: `${id}-title`, text: "Choose your assistant" });
      const close = h("button", { class: "close", type: "button", "aria-label": "Close" }, [icon("close")]);
      const hosts2 = h("div", { class: "hosts", role: "group", "aria-labelledby": `${id}-title` });
      const lineText = h("p", { class: "line__text", role: "status", "aria-live": "polite", "aria-atomic": "true" });
      const lineAction = h("button", { class: "line__act", type: "button", hidden: true });
      const line = h("div", { class: "line", part: "line" }, [lineText, lineAction]);
      const more = h("button", { class: "more", part: "more", type: "button", "aria-expanded": "false", "aria-controls": `${id}-ways` }, [
        h("span", { text: "Other ways to connect" }),
        icon("down")
      ]);
      const ways = h("div", { class: "ways", id: `${id}-ways`, hidden: true });
      const panel = h(this.isPage ? "section" : "dialog", { class: "panel", part: "panel", id: `${id}-panel`, "aria-labelledby": `${id}-title` }, [
        h("div", { class: "panel__in" }, [h("div", { class: "head" }, [title, this.isPage ? null : close]), hosts2, line, more, ways])
      ]);
      this.shadowRoot.append(trigger, panel);
      trigger.addEventListener("click", () => panel.hasAttribute("open") ? this.close() : this.open());
      close.addEventListener("click", () => this.close());
      more.addEventListener("click", () => {
        this.#waysOpen = !this.#waysOpen;
        this.render();
        this.place();
      });
      lineAction.addEventListener("click", () => this.act());
      if (panel instanceof HTMLDialogElement) {
        panel.addEventListener("click", (event) => event.target === panel && this.close());
        panel.addEventListener("close", () => this.closed());
        panel.addEventListener("keydown", (event) => event.key === "Escape" && event.stopPropagation());
      }
      hosts2.addEventListener("click", (event) => {
        const host = event.target.closest(".host");
        if (host) this.activate(host.dataset.host, event);
      });
      hosts2.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
        const all = [...hosts2.children];
        const at = all.indexOf(this.shadowRoot.activeElement);
        if (at < 0) return;
        const forward = event.key === "ArrowRight" !== (getComputedStyle(this).direction === "rtl");
        all[(at + (forward ? 1 : -1) + all.length) % all.length].focus();
        event.preventDefault();
      });
      ways.addEventListener("click", (event) => {
        const what = event.target.closest("[data-copy]")?.dataset.copy;
        if (what) void this.copy(what);
      });
      return { trigger, label, dot, hosts: hosts2, line, lineText, lineAction, more, ways, panel };
    }
    closed() {
      this.#parts.trigger.setAttribute("aria-expanded", "false");
      this.follow(false);
      clearTimeout(this.#timer);
      if (this.#status.kind !== "handed" && this.#status.kind !== "pending") this.#status = { kind: "idle" };
      this.#waysOpen = false;
      this.render();
      this.emit("cai-close");
    }
    follow(on) {
      if (on) {
        window.addEventListener("resize", this.place);
        window.addEventListener("scroll", this.place, true);
      } else {
        window.removeEventListener("resize", this.place);
        window.removeEventListener("scroll", this.place, true);
      }
    }
    /** Anchors the popover to the trigger. At 640px and under the stylesheet makes it a sheet instead. */
    place = () => {
      const { panel, trigger } = this.#parts;
      if (!(panel instanceof HTMLDialogElement) || !panel.open) return;
      if (window.matchMedia("(max-width: 640px)").matches) {
        panel.style.removeProperty("--_x");
        panel.style.removeProperty("--_y");
        return;
      }
      const anchor = trigger.getBoundingClientRect();
      const [gap, margin, width, height] = [6, 8, panel.offsetWidth, panel.offsetHeight];
      const side = this.getAttribute("placement") ?? "bottom-start";
      let x = side === "bottom-end" ? anchor.right - width : anchor.left;
      let y = anchor.bottom + gap;
      if (side.startsWith("right") && anchor.right + gap + width + margin <= window.innerWidth) {
        x = anchor.right + gap;
        y = anchor.top;
      } else if (y + height + margin > window.innerHeight && anchor.top - gap - height >= margin) {
        y = anchor.top - gap - height;
      }
      const clamp = (value, room) => `${Math.round(Math.max(margin, Math.min(value, room - margin)))}px`;
      panel.style.setProperty("--_x", clamp(x, window.innerWidth - width));
      panel.style.setProperty("--_y", clamp(y, window.innerHeight - height));
    };
    blocked() {
      if (this.#config.signedIn === false) return "signed-out";
      return navigator.onLine === false ? "offline" : null;
    }
    isLive(host) {
      return !this.blocked() && !!host.href && (host.state === "available" || host.state === "connected");
    }
    activate(id, event) {
      const host = this.#config.hosts[id];
      if (!this.isLive(host)) {
        event.preventDefault();
        const blocked = this.blocked();
        this.#status = blocked ? { kind: blocked } : { kind: host.state, host: id };
        this.render();
        return;
      }
      this.#status = { kind: "launching", host: id };
      this.#left = false;
      this.render();
      this.emit("cai-launch", { host: id });
      clearTimeout(this.#timer);
      this.#timer = setTimeout(
        () => {
          if (this.#status.kind !== "launching") return;
          this.#status = { kind: host.kind === "app" && !this.#left ? "not-opened" : "handed", host: id };
          this.render();
        },
        host.kind === "app" ? APP_OPEN_MS : HANDOFF_MS
      );
    }
    onWindow = (event) => {
      if (event.type === "online" || event.type === "offline") {
        if (this.#status.kind === "offline" && navigator.onLine) this.#status = { kind: "idle" };
        this.render();
        return;
      }
      if (event.type === "blur" || document.visibilityState === "hidden") {
        this.#left = true;
        return;
      }
      const status = this.#status;
      if (!this.#left || status.kind !== "launching" && status.kind !== "handed") return;
      clearTimeout(this.#timer);
      this.#left = false;
      this.#status = this.#config.canVerify ? { kind: "pending", host: status.host } : { kind: "idle" };
      this.render();
      this.emit("cai-return", { host: status.host });
    };
    textFor(what) {
      const { setupText, serverUrl, cli, hosts: hosts2 } = this.#config;
      if (what === "setup") return setupText;
      if (what === "url") return serverUrl;
      if (what === "request") return "host" in this.#status && hosts2[this.#status.host].requestText || "";
      return cli[Number(what.slice("cli:".length))]?.command ?? "";
    }
    async copy(what) {
      const text = this.textFor(what);
      const host = "host" in this.#status ? this.#status.host : void 0;
      const ok = await Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => true, () => false);
      this.#status = ok ? { kind: "copied", what } : { kind: "copy-failed", text };
      if (!ok) this.#waysOpen = true;
      this.render();
      this.place();
      const manual = ok ? null : this.#parts.ways.querySelector("textarea");
      manual?.focus();
      manual?.select();
      this.emit("cai-copy", { what, ok, host });
    }
    act() {
      const { action } = this.message();
      if (action === "Sign in") window.location.assign(this.#config.signInHref);
      else if (action) void this.copy(action === "Copy request" ? "request" : "setup");
    }
    /** The one line: the first task, or whatever just happened with at most one next step. */
    message() {
      const { product, firstTask, covers, hosts: hosts2, signInHref } = this.#config;
      const status = this.#status;
      const blocked = this.blocked();
      if (blocked === "signed-out") return { tone: "warn", text: "Sign in to connect your assistant.", action: signInHref ? "Sign in" : void 0 };
      if (blocked === "offline") return { tone: "warn", text: "You're offline. Reconnect to continue." };
      const name = "host" in status ? NAMES[status.host] : "";
      switch (status.kind) {
        case "launching":
          return { text: `Opening ${name}…` };
        case "handed":
          return { text: `Finish in ${name}, then come back here.` };
        case "pending":
          return { text: `Not connected yet. Open ${name} again to finish.` };
        case "verified":
          return { tone: "ok", text: `Connected. Ask ${name} to ${firstTask}.` };
        case "unavailable": {
          const open = HOSTS.filter(([id]) => this.isLive(hosts2[id])).map(([, one]) => one);
          const where = hosts2[status.host].scope === "account" ? "your account" : product;
          return { tone: "warn", text: `${name} isn't available for ${where}${open.length ? `. Use ${listed(open)}.` : " yet."}` };
        }
        case "needs-admin":
          return { tone: "warn", text: `${name} needs an admin to turn on ${product}.`, action: "Copy request" };
        case "not-opened":
          return { tone: "warn", text: `${name} didn't open. Paste the setup into ${name} instead.`, action: "Copy setup" };
        case "copied": {
          const next = status.what === "request" ? " Send it to your workspace admin." : status.what === "setup" ? " Paste it into your assistant." : status.what === "url" ? "" : " Run it in your terminal.";
          return { tone: "ok", text: `Copied.${next}` };
        }
        case "copy-failed":
          return { tone: "warn", text: "Couldn't copy. Select the text below and copy it." };
        default:
          return { text: HOSTS.some(([id]) => hosts2[id].state === "connected") ? `Connected. Ask it to ${firstTask}.` : `Then ask it to ${firstTask}.${covers ? ` ${covers}` : ""}` };
      }
    }
    render() {
      const parts = this.#parts;
      if (!parts) return;
      const { hosts: hosts2, serverUrl, cli, helpHref } = this.#config;
      const label = this.getAttribute("label") ?? defaultLabel;
      const connected = HOSTS.filter(([id]) => hosts2[id].state === "connected").map(([, name]) => name);
      parts.label.textContent = label;
      parts.dot.hidden = connected.length === 0;
      parts.trigger.setAttribute("aria-label", connected.length ? `${label}, ${connected.join(" and ")} connected` : label);
      if (this.getAttribute("variant") === "icon") parts.trigger.title = label;
      else parts.trigger.removeAttribute("title");
      HOSTS.forEach(([id, name], index) => this.renderHost(id, name, index));
      const message = this.message();
      parts.line.dataset.tone = message.tone ?? "info";
      if (this.#line !== message.text) {
        const glyph = message.tone === "ok" ? icon("check") : message.tone === "warn" ? icon("alert") : null;
        parts.lineText.replaceChildren(...glyph ? [glyph] : [], h("span", { text: message.text }));
        this.#line = message.text;
      }
      parts.lineAction.hidden = !message.action;
      parts.lineAction.textContent = message.action ?? "";
      parts.more.setAttribute("aria-expanded", String(this.#waysOpen));
      parts.ways.hidden = !this.#waysOpen;
      const uncopied = this.#status.kind === "copy-failed" ? this.#status.text : null;
      const signature = JSON.stringify([serverUrl, cli, helpHref, uncopied]);
      if (this.#ways === signature) return;
      this.#ways = signature;
      const manual = uncopied === null ? null : h("textarea", { class: "manual", readonly: true, rows: "4", "aria-label": "Text to copy" });
      if (manual) manual.value = uncopied;
      const rows = [["Server URL", serverUrl, "url"], ...cli.map((item, index) => [item.label, item.command, `cli:${index}`])];
      parts.ways.replaceChildren(
        h("button", { class: "setup", type: "button", "data-copy": "setup", text: "Copy setup" }),
        ...manual ? [manual] : [],
        h("dl", { class: "rows" }, rows.map(
          ([term, value, what]) => h("div", { class: "row" }, [
            h("dt", { text: term }),
            h("dd", {}, [h("code", { text: value }), h("button", { class: "copy", type: "button", "data-copy": what, "aria-label": `Copy ${term}`, text: "Copy" })])
          ])
        )),
        ...helpHref ? [h("a", { class: "help", href: helpHref, target: "_blank", rel: "noopener noreferrer", text: "Get help" })] : []
      );
    }
    /** A live host is a real link; a blocked one is a button that stays focusable and says why when pressed. */
    renderHost(id, name, index) {
      const row = this.#parts.hosts;
      const host = this.#config.hosts[id];
      const live = this.isLive(host);
      const blocked = this.blocked();
      let el = row.children[index];
      if (el?.localName !== (live ? "a" : "button")) {
        const next = h(live ? "a" : "button", { class: "host", part: "host", "data-host": id });
        const focused = !!el && this.shadowRoot.activeElement === el;
        if (el) el.replaceWith(next);
        else row.append(next);
        if (focused) next.focus();
        el = next;
      }
      const busy = this.#status.kind === "launching" && this.#status.host === id;
      const newTab = live && host.kind !== "app";
      const attributes = {
        "data-state": host.state,
        href: live ? host.href : void 0,
        target: newTab && "_blank",
        rel: newTab && "noopener noreferrer",
        type: !live && "button",
        "aria-disabled": !live && "true",
        "aria-busy": busy && "true"
      };
      for (const [key, value] of Object.entries(attributes)) {
        if (value) el.setAttribute(key, String(value));
        else el.removeAttribute(key);
      }
      const reasons = { available: "", connected: ", connected", "needs-admin": ", needs an admin", unavailable: ", not available" };
      const reason = blocked === "signed-out" ? ", sign in first" : blocked === "offline" ? ", offline" : reasons[host.state];
      const lead = busy ? h("span", { class: "spin", "aria-hidden": "true" }) : host.state === "connected" ? icon("check") : null;
      el.replaceChildren(...lead ? [lead] : [], h("span", { class: "host__name", text: name }), h("span", { class: "sr", text: reason + (newTab ? ", opens in a new tab" : "") }));
    }
  }
  customElements.define("favor-connect-ai", FavorConnectAi);
}

var config = { "product": "idk", "firstTask": "search the knowledge base", "serverUrl": "https://idk.favor.church/v1/reader/mcp", "setupText": "Connect idk to this assistant: add the MCP server https://idk.favor.church/v1/reader/mcp with the name idk, sign in when asked, then help me search the knowledge base.", "cli": [{ "label": "Claude Code", "command": "claude mcp add --transport http idk https://idk.favor.church/v1/reader/mcp" }, { "label": "Codex CLI", "command": "codex mcp add idk --url https://idk.favor.church/v1/reader/mcp" }], "hosts": { "claude": { "state": "available", "href": "https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=idk&connectorUrl=https%3A%2F%2Fidk.favor.church%2Fv1%2Freader%2Fmcp" }, "chatgpt": { "state": "needs-admin", "requestText": "Please add idk to our ChatGPT workspace as a private plugin. Its MCP server is https://idk.favor.church/v1/reader/mcp and people sign in with their own account. Then share its install link with staff." }, "codex": { "state": "available", "kind": "app", "href": "codex://new?prompt=Connect%20idk%20to%20this%20assistant%3A%20add%20the%20MCP%20server%20https%3A%2F%2Fidk.favor.church%2Fv1%2Freader%2Fmcp%20with%20the%20name%20idk%2C%20sign%20in%20when%20asked%2C%20then%20help%20me%20search%20the%20knowledge%20base.%20To%20add%20it%2C%20run%3A%20codex%20mcp%20add%20idk%20--url%20https%3A%2F%2Fidk.favor.church%2Fv1%2Freader%2Fmcp" } } };
var hosts = config.hosts;
defineConnectAi(config, ":host {\n--_surface: var(--cai-surface, #ffffff);\n--_ink: var(--cai-ink, #121411);\n--_muted: var(--cai-muted, #625f59);\n--_rule: var(--cai-rule, #ded8d1);\n--_control: var(--cai-control, #8b8781);\n--_accent: var(--cai-accent, #121411);\n--_on-accent: var(--cai-on-accent, #ffffff);\n--_focus: var(--cai-focus, #005eb8);\n--_hover: var(--cai-hover, color-mix(in srgb, var(--_ink) 7%, transparent));\n--_scrim: var(--cai-scrim, rgb(18 20 17 / 0.45));\n--_shadow: var(--cai-shadow, 0 8px 24px rgb(18 20 17 / 0.12), 0 1px 2px rgb(18 20 17 / 0.08));\n--_r: var(--cai-radius, 8px);\n--_r-panel: var(--cai-radius-panel, 12px);\n--_bw: var(--cai-border-width, 1px);\n--_ring: var(--cai-ring-width, 2px);\n--_ease: var(--cai-ease, cubic-bezier(0.16, 1, 0.3, 1));\ndisplay: inline-block;\nfont-family: var(--cai-font, inherit);\nfont-size: var(--cai-font-size, inherit);\nline-height: 1.4;\n-webkit-text-size-adjust: 100%;\n}\n@supports (color: light-dark(#fff, #000)) {\n:host {\n--_surface: var(--cai-surface, light-dark(#ffffff, #23262b));\n--_ink: var(--cai-ink, light-dark(#121411, #f3f0eb));\n--_muted: var(--cai-muted, light-dark(#625f59, #c5c3bf));\n--_rule: var(--cai-rule, light-dark(#ded8d1, #4a4f57));\n--_control: var(--cai-control, light-dark(#8b8781, #8a9099));\n--_accent: var(--cai-accent, light-dark(#121411, #f3f0eb));\n--_on-accent: var(--cai-on-accent, light-dark(#ffffff, #121411));\n--_focus: var(--cai-focus, light-dark(#005eb8, #9edaff));\n}\n}\n:host([variant='row']),\n:host([variant='page']) {\ndisplay: block;\n}\n:host([hidden]) {\ndisplay: none;\n}\n*,\n*::before,\n*::after {\nbox-sizing: border-box;\n}\n[hidden] {\ndisplay: none !important;\n}\nsvg {\nflex: none;\nwidth: 1.25em;\nheight: 1.25em;\nfill: none;\nstroke: currentColor;\nstroke-width: 1.75;\nstroke-linecap: round;\nstroke-linejoin: round;\n}\n.sr {\nposition: absolute;\nwidth: 1px;\nheight: 1px;\noverflow: hidden;\nclip-path: inset(50%);\nwhite-space: nowrap;\n}\nbutton,\na {\nfont: inherit;\nletter-spacing: inherit;\n-webkit-tap-highlight-color: transparent;\n}\n:focus {\noutline: none;\n}\n:focus-visible {\noutline: var(--_ring) solid var(--_focus);\noutline-offset: 2px;\n}\n.trigger {\nposition: relative;\ndisplay: inline-flex;\nalign-items: center;\ngap: var(--cai-trigger-gap, 0.5em);\nmin-height: var(--cai-trigger-height, 44px);\nmargin: 0;\npadding: var(--cai-trigger-padding, 0 0.75em);\nborder: var(--cai-trigger-border, 0 solid transparent);\nborder-radius: var(--cai-trigger-radius, var(--_r));\nbackground: var(--cai-trigger-bg, transparent);\ncolor: var(--cai-trigger-ink, inherit);\nfont-size: var(--cai-trigger-size, inherit);\nfont-weight: var(--cai-trigger-weight, 600);\nwhite-space: nowrap;\ncursor: pointer;\ntransition: background-color 140ms var(--_ease);\n}\n.trigger:focus-visible {\noutline-color: var(--cai-trigger-focus, currentColor);\noutline-offset: var(--cai-trigger-focus-offset, 2px);\n}\n.trigger[aria-expanded='true'] {\nbackground: var(--cai-trigger-active, color-mix(in srgb, currentColor 12%, transparent));\n}\n@media (hover: hover) {\n.trigger:hover {\nbackground: var(--cai-trigger-hover, color-mix(in srgb, currentColor 10%, transparent));\n}\n}\n.trigger__icon {\nposition: relative;\ndisplay: inline-flex;\n}\n.trigger__dot {\nposition: absolute;\ntop: -0.2em;\nright: -0.25em;\nwidth: 0.5em;\nheight: 0.5em;\nborder-radius: 50%;\nbackground: var(--cai-dot, currentColor);\n}\n.trigger__chev {\ndisplay: none;\nwidth: 1em;\nheight: 1em;\nmargin-inline-start: auto;\nopacity: 0.7;\n}\n:host([variant='icon']) .trigger {\njustify-content: center;\nwidth: var(--cai-trigger-height, 44px);\npadding: 0;\n}\n:host([variant='icon']) .trigger__label {\nposition: absolute;\nwidth: 1px;\nheight: 1px;\noverflow: hidden;\nclip-path: inset(50%);\n}\n:host([variant='row']) .trigger {\nwidth: 100%;\nmin-height: max(44px, var(--cai-trigger-height, 44px));\njustify-content: flex-start;\ntext-align: start;\n}\n:host([variant='row']) .trigger__chev {\ndisplay: block;\n}\n:host([variant='page']) .trigger {\ndisplay: none;\n}\n.panel {\nposition: fixed;\ninset: auto;\nleft: var(--_x, 8px);\ntop: var(--_y, 8px);\nwidth: min(var(--cai-panel-width, 22em), calc(100vw - 16px));\nmax-width: none;\nmax-height: calc(100dvh - 16px);\nmargin: 0;\npadding: 0;\noverflow: auto;\noverscroll-behavior: contain;\nborder: var(--_bw) solid var(--cai-panel-border, var(--_rule));\nborder-radius: var(--_r-panel);\nbackground: var(--_surface);\ncolor: var(--_ink);\nbox-shadow: var(--_shadow);\ntext-align: start;\ntext-transform: none;\nfont-weight: 400;\nopacity: 1;\ntransition: opacity 140ms var(--_ease), translate 200ms var(--_ease);\n}\n.panel:not([open]) {\ndisplay: none;\n}\n.panel::backdrop {\nbackground: transparent;\n}\n@starting-style {\n.panel[open] {\nopacity: 0;\n}\n}\n.panel::selection,\n.panel *::selection {\nbackground: color-mix(in srgb, var(--_accent) 22%, transparent);\n}\n.panel__in {\npadding: 1em;\n}\n@media (max-width: 640px) {\n.panel {\nleft: 0;\nright: 0;\ntop: auto;\nbottom: 0;\nwidth: 100%;\nmax-height: 88dvh;\nborder-width: var(--_bw) 0 0;\nborder-radius: var(--_r-panel) var(--_r-panel) 0 0;\n}\n.panel::backdrop {\nbackground: var(--_scrim);\noverscroll-behavior: contain;\ntouch-action: none;\n}\n.panel__in {\npadding: 1em 1em calc(1em + env(safe-area-inset-bottom, 0px));\n}\n@starting-style {\n.panel[open] {\nopacity: 1;\ntranslate: 0 24px;\n}\n}\n}\n:host([variant='page']) .panel {\nposition: static;\ndisplay: block;\nwidth: 100%;\nmax-width: var(--cai-page-width, 26em);\nmax-height: none;\nmargin-inline: auto;\nborder-width: var(--_bw);\nborder-radius: var(--_r-panel);\nbox-shadow: var(--cai-page-shadow, none);\ntranslate: none;\n}\n:host([variant='page']) .panel__in {\npadding: 1.25em;\n}\n:host([variant='page']) .close {\ndisplay: none;\n}\n.head {\ndisplay: flex;\nalign-items: center;\njustify-content: space-between;\ngap: 0.5em;\nmin-height: 2em;\nmargin-bottom: 0.75em;\n}\n.title {\nmargin: 0;\nfont-family: var(--cai-title-font, inherit);\nfont-size: var(--cai-title-size, 1.0625em);\nfont-weight: var(--cai-title-weight, 700);\nline-height: 1.2;\nletter-spacing: var(--cai-title-tracking, normal);\ntext-transform: var(--cai-title-transform, none);\ntext-wrap: balance;\n}\n.title::after {\ncontent: var(--cai-title-suffix, '');\n}\n.close {\ndisplay: inline-flex;\nalign-items: center;\njustify-content: center;\nflex: none;\nwidth: 2em;\nheight: 2em;\nmargin: -0.25em -0.375em -0.25em 0;\npadding: 0;\nborder: 0;\nborder-radius: var(--_r);\nbackground: transparent;\ncolor: var(--_muted);\ncursor: pointer;\n}\n.close svg {\nwidth: 1.125em;\nheight: 1.125em;\n}\n@media (hover: hover) {\n.close:hover {\nbackground: var(--_hover);\ncolor: var(--_ink);\n}\n}\n@media (pointer: coarse) {\n.close {\nwidth: 44px;\nheight: 44px;\nmargin: -8px -10px -8px 0;\n}\n}\n.hosts {\ndisplay: flex;\nflex-wrap: wrap;\ngap: 0.5em;\nmargin: 0;\npadding: 0;\n}\n.host {\nposition: relative;\ndisplay: inline-flex;\nflex: 1 1 4.5em;\nalign-items: center;\njustify-content: center;\ngap: 0.375em;\nmin-width: 0;\nmin-height: 44px;\nmargin: 0;\npadding: 0.25em 0.375em;\nborder: var(--_bw) solid var(--_control);\nborder-radius: var(--_r);\nbackground: var(--_surface);\ncolor: var(--_ink);\nfont-weight: 700;\nline-height: 1.15;\ntext-align: center;\ntext-decoration: none;\ncursor: pointer;\ntransition: background-color 140ms var(--_ease), border-color 140ms var(--_ease);\n}\n.host svg {\nwidth: 1.05em;\nheight: 1.05em;\nstroke-width: 2.25;\n}\n@media (hover: hover) {\n.host:hover {\nborder-color: var(--_ink);\nbackground: var(--_hover);\n}\n}\n.host:active {\nbackground: color-mix(in srgb, var(--_ink) 12%, transparent);\n}\n.host[data-state='connected'] {\nborder-color: var(--_accent);\nbackground: var(--_accent);\ncolor: var(--_on-accent);\n}\n@media (hover: hover) {\n.host[data-state='connected']:hover {\nbackground: color-mix(in srgb, var(--_accent) 88%, var(--_surface));\n}\n}\n.host[aria-disabled='true'] {\nborder-style: dashed;\ncolor: var(--_muted);\ncursor: default;\n}\n@media (hover: hover) {\n.host[aria-disabled='true']:hover {\nborder-color: var(--_control);\nbackground: var(--_surface);\n}\n}\n.host[aria-busy='true'] {\ncursor: progress;\n}\n.spin {\nwidth: 1em;\nheight: 1em;\nborder: 2px solid color-mix(in srgb, currentColor 28%, transparent);\nborder-top-color: currentColor;\nborder-radius: 50%;\nanimation: cai-spin 700ms linear infinite;\n}\n@keyframes cai-spin {\nto {\nrotate: 1turn;\n}\n}\n.line {\ndisplay: flex;\nflex-wrap: wrap;\nalign-items: center;\ngap: 0.375em 0.75em;\nmin-height: 2em;\nmargin-top: 0.75em;\n}\n.line__text {\ndisplay: flex;\nflex: 1 1 12em;\ngap: 0.4em;\nmin-width: 0;\nmargin: 0;\ncolor: var(--_muted);\nfont-size: var(--cai-line-size, 0.9375em);\noverflow-wrap: anywhere;\n}\n.line__text svg {\nwidth: 1.1em;\nheight: 1.1em;\nmargin-top: 0.15em;\n}\n.line[data-tone='ok'] .line__text,\n.line[data-tone='warn'] .line__text {\ncolor: var(--_ink);\n}\n.line__act,\n.copy {\ndisplay: inline-flex;\nalign-items: center;\njustify-content: center;\nflex: none;\nmin-height: 2em;\nmargin: 0;\npadding: 0 0.75em;\nborder: var(--_bw) solid var(--_control);\nborder-radius: var(--_r);\nbackground: var(--_surface);\ncolor: var(--_ink);\nfont-size: 0.875em;\nfont-weight: 700;\ntext-decoration: none;\ntext-transform: var(--cai-action-transform, none);\nwhite-space: nowrap;\ncursor: pointer;\n}\n@media (hover: hover) {\n.line__act:hover,\n.copy:hover {\nborder-color: var(--_ink);\nbackground: var(--_hover);\n}\n}\n@media (pointer: coarse) {\n.line__act,\n.copy {\nmin-height: 44px;\n}\n}\n.more {\ndisplay: flex;\nalign-items: center;\njustify-content: space-between;\ngap: 0.5em;\nwidth: 100%;\nmin-height: 44px;\nmargin: 0.75em 0 -0.5em;\npadding: 0;\nborder: 0;\nborder-top: 1px solid var(--_rule);\nborder-radius: 0;\nbackground: transparent;\ncolor: var(--_muted);\nfont-size: 0.9375em;\ntext-align: start;\ntext-transform: var(--cai-action-transform, none);\ncursor: pointer;\n}\n.more svg {\nwidth: 1em;\nheight: 1em;\ntransition: rotate 160ms var(--_ease);\n}\n.more[aria-expanded='true'] {\ncolor: var(--_ink);\n}\n.more[aria-expanded='true'] svg {\nrotate: 180deg;\n}\n@media (hover: hover) {\n.more:hover {\ncolor: var(--_ink);\n}\n}\n.more:focus-visible {\noutline-offset: -2px;\nborder-radius: var(--_r);\n}\n.ways {\ndisplay: grid;\ngap: 0.75em;\npadding-top: 0.75em;\n}\n.setup {\ndisplay: inline-flex;\nalign-items: center;\njustify-content: center;\nwidth: 100%;\nmin-height: 44px;\nmargin: 0;\npadding: 0 1em;\nborder: var(--_bw) solid var(--_control);\nborder-radius: var(--_r);\nbackground: var(--_surface);\ncolor: var(--_ink);\nfont-weight: 700;\ntext-transform: var(--cai-action-transform, none);\ncursor: pointer;\n}\n@media (hover: hover) {\n.setup:hover {\nborder-color: var(--_ink);\nbackground: var(--_hover);\n}\n}\n.rows {\ndisplay: grid;\ngap: 0.625em;\nmargin: 0;\n}\n.row {\ndisplay: grid;\ngrid-template-columns: minmax(0, 1fr) auto;\nalign-items: center;\ngap: 0.125em 0.5em;\n}\n.row dt {\ngrid-column: 1 / -1;\ncolor: var(--_muted);\nfont-size: 0.8125em;\n}\n.row dd {\ndisplay: contents;\n}\n.row code,\n.manual {\nmin-width: 0;\npadding: 0.5em 0.625em;\nborder: 1px solid var(--_rule);\nborder-radius: var(--_r);\nbackground: color-mix(in srgb, var(--_ink) 4%, var(--_surface));\ncolor: var(--_ink);\nfont-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;\nfont-size: 0.8125em;\nline-height: 1.45;\noverflow-wrap: anywhere;\n}\n.manual {\ndisplay: block;\nwidth: 100%;\nmin-height: 6.5em;\nmargin: 0;\nresize: vertical;\n}\n.help {\njustify-self: start;\ndisplay: inline-flex;\nalign-items: center;\nmin-height: 2em;\ncolor: var(--_ink);\nfont-size: 0.9375em;\ntext-transform: var(--cai-action-transform, none);\ntext-decoration: underline;\ntext-underline-offset: 0.2em;\n}\n@media (pointer: coarse) {\n.help {\nmin-height: 44px;\n}\n}\n@media (prefers-reduced-motion: reduce) {\n.panel,\n.trigger,\n.host,\n.more svg {\ntransition: none;\n}\n.spin {\nanimation: cai-pulse 1.6s ease-in-out infinite;\nborder-top-color: color-mix(in srgb, currentColor 28%, transparent);\nbackground: currentColor;\n}\n}\n@keyframes cai-pulse {\n50% {\nopacity: 0.35;\n}\n}\n@media (forced-colors: active) {\n.host[data-state='connected'] {\nborder-color: Highlight;\nbackground: Highlight;\ncolor: HighlightText;\nforced-color-adjust: none;\n}\n.trigger__dot {\nbackground: Highlight;\n}\n}\n:host {\n--cai-font-size: 1rem;\n--cai-surface: var(--surface, #ffffff);\n--cai-ink: var(--ink, #121411);\n--cai-muted: var(--ink-2, #625f59);\n--cai-rule: var(--rule, #ded8d1);\n--cai-control: var(--ink, #121411);\n--cai-accent: var(--ink, #121411);\n--cai-on-accent: var(--paper, #fef1e8);\n--cai-focus: var(--focus, #005eb8);\n--cai-hover: var(--hover, rgb(18 20 17 / 0.06));\n--cai-border-width: 2px;\n--cai-panel-border: var(--ink, #121411);\n--cai-radius: var(--r-m, 10px);\n--cai-radius-panel: var(--r-l, 18px);\n--cai-shadow: var(--shadow, 0 2px 4px rgb(18 20 17 / 0.08), 0 14px 32px -12px rgb(18 20 17 / 0.28));\n--cai-ease: var(--ease, cubic-bezier(0.2, 0.7, 0.2, 1));\n--cai-title-font: var(--display, 'Favorvetica', 'Helvetica Neue', Arial, sans-serif);\n--cai-title-size: 1.375em;\n--cai-title-tracking: -0.01em;\n--cai-title-transform: lowercase;\n--cai-title-suffix: '.';\n--cai-action-transform: lowercase;\n--cai-trigger-weight: 700;\n--cai-trigger-height: 40px;\n--cai-trigger-padding: 0 14px;\n--cai-trigger-gap: 12px;\n--cai-trigger-radius: var(--r-m, 10px);\n--cai-trigger-hover: var(--hover, rgb(18 20 17 / 0.06));\n--cai-trigger-focus: var(--focus, #005eb8);\n}", "connect AI");
export {
  hosts
};
