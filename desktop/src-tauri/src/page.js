// What the agent sees of a page and touches in it. It runs apart from the page's own code, which can't change it.
(what, given) => {
  const kept = (globalThis.__len ??= { next: 1, of: new WeakMap(), by: new Map() });
  const refOf = (el) => {
    let ref = kept.of.get(el);
    if (!ref) {
      ref = `ref_${kept.next++}`;
      kept.of.set(el, ref);
      kept.by.set(ref, new WeakRef(el));
    }
    return ref;
  };
  const elOf = (ref) => {
    const el = kept.by.get(ref)?.deref();
    return el?.isConnected ? el : null;
  };
  const short = (text, long = 160) => {
    const plain = (text ?? "").replace(/\s+/g, " ").trim();
    return plain.length > long ? `${plain.slice(0, long)}…` : plain;
  };
  const inside = (frame) => {
    try { return frame.contentDocument; } catch { return null; }
  };
  const isFrame = (el) => el?.localName === "iframe" || el?.localName === "frame";
  const labelOf = (el) => [...(el.labels ?? [])].map((l) => l.textContent).join(" ");
  // A password or a card's: only the person writes there, and what it holds is never told.
  const isGuarded = (el) => {
    if (!el || !["input", "textarea", "select"].includes(el.localName) && !el.isContentEditable) return false;
    if (el.type === "password") return true;
    const auto = el.getAttribute("autocomplete") ?? "";
    if (/(^|\s)cc-|password|one-time-code/i.test(auto)) return true;
    const names = [el.name, el.id, el.getAttribute("aria-label"), el.getAttribute("placeholder"), labelOf(el)].join(" ");
    return /passw|contrase|card.?(number|num|no)\b|cardnumber|credit.?card|\bcvc|\bcvv|security.?code|n[uú]mero de (la )?tarjeta|c[oó]digo de seguridad/i.test(names);
  };
  const roleOf = (el) => {
    const said = el.getAttribute("role");
    if (said && said !== "presentation" && said !== "none") return said.split(/\s+/)[0];
    const tag = el.localName;
    if (tag === "input") return { button: "button", submit: "button", reset: "button", image: "button", checkbox: "checkbox", radio: "radio", range: "slider", hidden: null }[el.type] ?? (el.type === "hidden" ? null : "textbox");
    if (tag === "a") return el.hasAttribute("href") ? "link" : null;
    if (/^h[1-6]$/.test(tag)) return "heading";
    return { button: "button", select: "combobox", textarea: "textbox", summary: "button", img: "img", nav: "navigation", main: "main", header: "banner", footer: "contentinfo", form: "form", dialog: "dialog", table: "table", tr: "row", td: "cell", th: "columnheader", ul: "list", ol: "list", li: "listitem", iframe: "iframe", video: "video", audio: "audio", canvas: "canvas" }[tag] ?? null;
  };
  const ACTS = new Set(["button", "link", "textbox", "combobox", "checkbox", "radio", "slider", "switch", "tab", "menuitem", "option", "searchbox", "spinbutton"]);
  const NAMED = new Set(["button", "link", "heading", "tab", "menuitem", "option", "switch", "checkbox", "radio"]);
  const INNER = "a[href],button,input,select,textarea,summary,[role=button],[role=link],[contenteditable]";
  const nameOf = (el, role) => {
    const by = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => el.getRootNode().getElementById?.(id)?.textContent).join(" ");
    const alt = [...el.querySelectorAll?.("img[alt]") ?? []].map((i) => i.alt).join(" ");
    const button = el.localName === "input" && role === "button" ? el.value : "";
    return short(by) || short(el.getAttribute("aria-label")) || short(labelOf(el)) || short(el.getAttribute("alt")) || short(button) || (NAMED.has(role) ? short(el.innerText ?? el.textContent) || short(alt) : "") || short(el.getAttribute("placeholder")) || short(el.getAttribute("title"));
  };
  const childrenOf = (el) => (el.shadowRoot ? el.shadowRoot.childNodes : el.localName === "slot" && el.assignedNodes().length ? el.assignedNodes() : el.childNodes);
  const statesOf = (el, role) => {
    const says = [];
    if (role === "heading") says.push(`level=${el.getAttribute("aria-level") ?? el.localName[1]}`);
    if (role === "link" && el.href) says.push(`href="${short(el.getAttribute("href"), 200)}"`);
    if (el.type === "checkbox" || el.type === "radio" ? el.checked : el.getAttribute("aria-checked") === "true") says.push("checked");
    if (el.disabled || el.getAttribute("aria-disabled") === "true") says.push("disabled");
    if (el.getAttribute("aria-expanded")) says.push(`expanded=${el.getAttribute("aria-expanded")}`);
    if (el.getAttribute("aria-selected") === "true") says.push("selected");
    if (role === "textbox" || role === "combobox" || role === "slider") {
      const value = el.localName === "select" ? el.selectedOptions[0]?.textContent : el.value;
      if (isGuarded(el)) says.push(el.value ? "filled in, hidden" : "only your user fills it in");
      else if (value) says.push(`value="${short(value)}"`);
      if (el.localName === "select") says.push(`options=${JSON.stringify([...el.options].slice(0, 30).map((o) => short(o.textContent, 60)))}`);
    }
    return says.length ? ` (${says.join(", ")})` : "";
  };
  const read = ({ filter, ref, max }) => {
    const from = ref ? elOf(ref) : document.body ?? document.documentElement;
    if (!from) return { gone: true };
    const only = filter === "interactive";
    const lines = [];
    let size = 0;
    let cut = false;
    const say = (depth, line) => {
      if (size > max) return void (cut = true);
      const whole = "  ".repeat(Math.min(depth, 12)) + line;
      size += whole.length + 1;
      lines.push(whole);
    };
    const walk = (node, depth, pointed) => {
      if (cut) return;
      if (node.nodeType === 3) {
        const text = short(node.data, 2000);
        if (text && !only) say(depth, text);
        return;
      }
      if (node.nodeType !== 1 || ["script", "style", "noscript", "template", "head"].includes(node.localName)) return;
      const style = node.ownerDocument.defaultView?.getComputedStyle(node);
      if (!style || style.display === "none") return;
      const role = roleOf(node);
      const seen = style.visibility === "visible";
      const points = style.cursor === "pointer";
      const loose = !role && seen && ((points && !pointed) || node.isContentEditable && !node.parentElement?.isContentEditable);
      let next = depth;
      if (seen && (loose || (role && (!only || ACTS.has(role))))) {
        const name = loose ? short(node.innerText) : nameOf(node, role);
        const kind = loose ? (node.isContentEditable ? "textbox" : "clickable") : role;
        say(depth, `- ${kind}${name ? ` ${JSON.stringify(name)}` : ""}${statesOf(node, role)} [${refOf(node)}]`);
        next += 1;
        if ((loose || NAMED.has(role) || role === "combobox" || role === "textbox") && !node.querySelector(INNER)) return;
      }
      if (node.localName === "svg") return;
      if (isFrame(node)) {
        const page = inside(node);
        if (page?.body) walk(page.body, next, false);
        else if (node.src) say(next, `another site's page: ${new URL(node.src, node.baseURI).host}`);
        return;
      }
      for (const child of childrenOf(node)) walk(child, next, pointed || points);
    };
    walk(from, 0, false);
    return { text: lines.join("\n"), cut };
  };
  /** Where that is in the window, whichever frame it is in. */
  const middle = (el) => {
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const box = el.getBoundingClientRect();
    let [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    for (let view = el.ownerDocument.defaultView; view?.frameElement; view = view.parent) {
      const frame = view.frameElement;
      const at = frame.getBoundingClientRect();
      x += at.left + frame.clientLeft;
      y += at.top + frame.clientTop;
    }
    return { x, y, empty: box.width === 0 || box.height === 0 };
  };
  const about = (el) => ({
    guarded: isGuarded(el),
    ...(isFrame(el) && !inside(el) ? { frame: el.src ? new URL(el.src, el.baseURI).href : "about:blank" } : {}),
    select: el?.localName === "select",
    file: el?.localName === "input" && el.type === "file",
  });
  const at = ({ x, y }) => {
    let root = document;
    let el = null;
    for (;;) {
      const next = root.elementFromPoint(x, y);
      if (!next || next === el) break;
      el = next;
      const page = isFrame(el) ? inside(el) : null;
      if (page) {
        const box = el.getBoundingClientRect();
        x -= box.left + el.clientLeft;
        y -= box.top + el.clientTop;
        root = page;
      } else if (el.shadowRoot) root = el.shadowRoot;
      else break;
    }
    // Its label is as good as the field.
    return about(el?.closest?.("label")?.control ?? el);
  };
  const focused = () => {
    let el = document.activeElement;
    for (;;) {
      const next = isFrame(el) ? inside(el)?.activeElement : el?.shadowRoot?.activeElement;
      if (!next) return { ...about(el), any: Boolean(el) && el !== document.body };
      el = next;
    }
  };
  const fill = ({ ref, value, guarded }) => {
    const el = elOf(ref);
    if (!el) return { gone: true };
    if (guarded && isGuarded(el)) return { guarded: true };
    if (el.disabled || el.readOnly) return { wrong: "It can't be changed: it is disabled or read-only." };
    middle(el);
    const view = el.ownerDocument.defaultView;
    const tell = () => { for (const kind of ["input", "change"]) el.dispatchEvent(new view.Event(kind, { bubbles: true })); };
    if (el.localName === "select") {
      const options = [...el.options];
      const one = options.find((o) => o.value === String(value)) ?? options.find((o) => short(o.textContent) === short(String(value)));
      if (!one) return { wrong: `It has no such option. It has: ${options.map((o) => short(o.textContent, 60)).join(", ")}` };
      el.value = one.value;
      tell();
      return { now: short(one.textContent) };
    }
    if (el.type === "checkbox" || el.type === "radio") {
      const on = value === true || value === "true";
      if (el.checked !== on) el.click();
      return { now: el.checked ? "checked" : "not checked" };
    }
    if (el.isContentEditable) {
      el.focus();
      el.textContent = String(value);
      tell();
      return { now: short(el.textContent) };
    }
    if (el.type === "file" || !["input", "textarea"].includes(el.localName)) return { wrong: "It isn't a field that can be filled in." };
    el.focus();
    const of = el.localName === "input" ? view.HTMLInputElement : view.HTMLTextAreaElement;
    // As a person's writing: frameworks watch the property of the element itself.
    Object.getOwnPropertyDescriptor(of.prototype, "value").set.call(el, String(value));
    tell();
    return { now: short(el.value) };
  };
  const find = ({ ref }) => {
    const el = elOf(ref);
    if (!el) return { gone: true };
    return { ...middle(el), ...about(el) };
  };
  return { url: location.href, ...{ read, at, focused, fill, find }[what](given) };
}
