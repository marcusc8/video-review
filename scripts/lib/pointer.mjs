// The mouse of a recorded walkthrough (a headless browser shows none): an arrow in an orange halo with a short trail, a tag
// with its name, and an outline round what it is on. A press rings, fills the outline and says "Click" and what was pressed. Left still it
// fades to its ring, so it never hides the result.
//
//   const context = await browser.newContext({ viewport, recordVideo });
//   await showPointer(context);                                 // before the first page
//   await press(page, page.getByRole("button", { name: "Save" }));   // glides there, rests on it, presses it

const last = new WeakMap();   // page -> where the mouse was last sent

/** Draws the mouse in every page of the context. `name` is what its tag says while it is on nothing to press. */
export async function showPointer(context, { name = "Mouse" } = {}) {
  await context.addInitScript(drawPointer, name);
  context.on("page", (page) => {
    const move = page.mouse.move.bind(page.mouse);
    page.mouse.move = (x, y, options) => { last.set(page, [x, y]); return move(x, y, options); };   // a walk's own moves count too
    // A new document draws no mouse until it moves: put it back where it was.
    page.on("domcontentloaded", () => { const at = last.get(page); if (at) move(...at).catch(() => {}); });
  });
}

/** Moves to the middle of the target slowly enough to follow, rests on it so its name can be read, then presses it. */
export async function press(page, target, { rest = 500, after = 800 } = {}) {
  const el = typeof target === "string" ? page.locator(target) : target;
  await el.scrollIntoViewIfNeeded();
  const b = await el.boundingBox(), to = [b.x + b.width / 2, b.y + b.height / 2];
  const size = page.viewportSize() ?? { width: 0, height: 0 }, from = last.get(page) ?? [size.width / 2, size.height / 2];
  const steps = Math.round(Math.min(45, Math.max(12, Math.hypot(to[0] - from[0], to[1] - from[1]) / 16)));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, ease = t * t * (3 - 2 * t);
    await page.mouse.move(from[0] + (to[0] - from[0]) * ease, from[1] + (to[1] - from[1]) * ease);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(rest);
  await el.click();
  await page.waitForTimeout(after);
}

/** Runs in the page, so it holds everything it needs. Styles are set from script, which a strict content policy allows. */
function drawPointer(name) {
  const ORANGE = "#ff6a00", EDGE = "0 0 0 2px #fff, 0 0 0 3px rgba(0,0,0,.45)";
  const PRESSABLE = "a[href],button,input,select,textarea,summary,label,[onclick],[contenteditable=''],[contenteditable=true],"
    + ["button", "link", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "checkbox", "radio", "switch", "treeitem", "combobox", "slider"].map((r) => `[role=${r}]`).join();
  let host, halo, tag, box, x = -99, y = -99, shown = false, target = null, held = null, saidUntil = 0, stirred = 0, modal = null, ghost = [x, y];

  const div = (css) => { const d = document.createElement("div"); d.style.cssText = "position:fixed;left:0;top:0;box-sizing:border-box;pointer-events:none;" + css; return d; };
  function build() {
    host = div("inset:0;width:auto;height:auto;margin:0;padding:0;border:0;background:none;overflow:visible;z-index:2147483647");
    host.setAttribute("aria-hidden", "true");
    host.popover = "manual";
    const root = host.attachShadow({ mode: "closed" });   // closed: a walk's own getByText never finds the tag
    box = div(`border:3px solid ${ORANGE};border-radius:9px;box-shadow:${EDGE};opacity:0;transition:opacity .12s`);
    halo = div(`width:52px;height:52px;margin:-26px 0 0 -26px;border-radius:50%;border:3px solid ${ORANGE};background:rgba(255,106,0,.28);box-shadow:${EDGE};transition:background .25s;opacity:0`);
    halo.dataset.part = "halo"; box.dataset.part = "box";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), arrow = document.createElementNS("http://www.w3.org/2000/svg", "path");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.style.cssText = "position:absolute;left:21px;top:21px;width:28px;height:28px;overflow:visible";
    arrow.setAttribute("d", "M2 2 L2 19 L6.6 14.8 L9.6 21.6 L12.6 20.3 L9.7 13.7 L15.8 13.7 Z"); arrow.setAttribute("fill", "#111"); arrow.setAttribute("stroke", "#fff"); arrow.setAttribute("stroke-width", "1.8");
    svg.append(arrow); halo.append(svg);
    tag = div(`max-width:340px;padding:4px 10px;border-radius:8px;transition:opacity .25s;background:${ORANGE};color:#111;font:700 16px/22px system-ui,sans-serif;letter-spacing:normal;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:${EDGE};opacity:0`);
    tag.dataset.part = "tag";
    root.append(box, halo, tag);
  }
  /** Over everything, a dialog opened later too: the top layer draws what came last on top. */
  function raise() {
    if (!host) build();
    const open = [...document.querySelectorAll(":modal")].at(-1) ?? null;
    if (host.isConnected && open === modal && host.matches(":popover-open")) return;
    if (!host.isConnected) document.documentElement.append(host);
    modal = open;
    if (host.matches(":popover-open")) host.hidePopover();
    host.showPopover();
  }
  /** What a press here would press: the control round the spot, else the outermost element that shows the hand. */
  function under(e) {
    const el = e.composedPath()[0];
    if (!(el instanceof Element)) return null;
    const control = el.closest(PRESSABLE);
    if (control) return control;
    let hand = null;
    for (let n = el; n && n !== document.body && n !== document.documentElement && getComputedStyle(n).cursor === "pointer"; n = n.parentElement) hand = n;
    return hand;
  }
  /** Its name as the page gives it. Never what a field holds. */
  function nameOf(el) {
    const field = el.matches("input,select,textarea,[contenteditable]");
    const words = [el.getAttribute("aria-label"), ...(el.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => id && document.getElementById(id)?.innerText),
      field ? el.labels?.[0]?.innerText : el.innerText, el.getAttribute("placeholder"), el.getAttribute("title"), el.querySelector("img[alt]")?.alt, el.querySelector("svg title")?.textContent,
      field && /^(submit|button|reset)$/.test(el.type) ? el.value : ""].map((s) => (s ?? "").trim().split("\n")[0].trim()).find(Boolean) ?? "";
    return words.length > 40 ? words.slice(0, 39) + "…" : words || (field ? "field" : el.matches("a,[role=link]") ? "link" : "button");
  }
  const say = (words, ms = 0) => { tag.textContent = words; saidUntil = performance.now() + ms; };
  const place = (d, r) => { const p = 5; Object.assign(d.style, { left: r.left - p + "px", top: r.top - p + "px", width: r.width + 2 * p + "px", height: r.height + 2 * p + "px" }); };
  /** A mark that fades by itself. */
  function fade(css, frames, ms) { const d = div(css); halo.before(d); d.animate(frames, { duration: ms, easing: "ease-out", fill: "forwards" }).finished.then(() => d.remove(), () => d.remove()); return d; }

  function frame() {
    if (shown) {
      raise();
      halo.style.left = x + "px"; halo.style.top = y + "px"; halo.style.opacity = 1;
      const awake = held || performance.now() - stirred < 1800;
      tag.style.opacity = awake ? 1 : 0; halo.style.background = awake ? "rgba(255,106,0,.28)" : "none";
      const r = target?.isConnected ? target.getBoundingClientRect() : null, on = r && r.width > 0 && r.width * r.height < innerWidth * innerHeight * 0.5;
      box.style.opacity = on && awake ? 1 : 0;
      if (on) place(box, r);
      if (performance.now() > saidUntil) tag.textContent = held?.moved ? "Drag" : on ? nameOf(target) : name;
      // Beside the arrow; clear of what it is on, so the tag never covers the words about to be pressed.
      const near = on && r.height < 140, w = tag.offsetWidth, h = tag.offsetHeight;
      let top = near ? Math.max(r.bottom + 12, y + 32) : y + 32;
      if (top + h > innerHeight - 6) top = (near ? Math.min(r.top - 12, y - 32) : y - 32) - h;
      tag.style.left = Math.max(6, Math.min(x + 14, innerWidth - w - 6)) + "px"; tag.style.top = Math.max(6, top) + "px";
    } else if (host) halo.style.opacity = tag.style.opacity = box.style.opacity = 0;
    requestAnimationFrame(frame);
  }
  const on = (type, f) => addEventListener(type, f, { capture: true, passive: true });
  on("mousemove", (e) => {
    x = e.clientX; y = e.clientY; stirred = performance.now();
    if (!shown) { shown = true; ghost = [x, y]; raise(); }
    target = under(e);
    if (held && Math.hypot(x - held.x, y - held.y) > 6) held.moved = true;
    if (Math.hypot(x - ghost[0], y - ghost[1]) > 14) {
      ghost = [x, y];
      fade(`left:${x}px;top:${y}px;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;background:${ORANGE}`, [{ opacity: .55, transform: "scale(1)" }, { opacity: 0, transform: "scale(.3)" }], 600);
    }
  });
  on("mousedown", (e) => {
    if (!shown) return;
    raise();
    stirred = performance.now();
    held = { x, y, moved: false };
    target = under(e);
    say((e.button === 2 ? "Right click" : e.detail > 1 ? "Double click" : "Click") + (target ? " · " + nameOf(target) : ""), 1300);
    for (const delay of [0, 180]) fade(`left:${x}px;top:${y}px;width:52px;height:52px;margin:-26px 0 0 -26px;border-radius:50%;border:5px solid ${ORANGE};opacity:0`, [{ opacity: 1, transform: "scale(.6)" }, { opacity: 0, transform: "scale(2.8)" }], 750 + delay);
    halo.animate([{ background: ORANGE, transform: "scale(.8)" }, { background: "rgba(255,106,0,.28)", transform: "scale(1)" }], { duration: 600, easing: "ease-out" });
    // Where it was pressed stays marked for a moment, also when the press closes it.
    if (target) { const r = target.getBoundingClientRect(); if (r.width * r.height < innerWidth * innerHeight * 0.5) place(fade(`border-radius:9px;border:4px solid ${ORANGE};background:rgba(255,106,0,.38)`, [{ opacity: 1 }, { opacity: 1, offset: .5 }, { opacity: 0 }], 1100), r); }
  });
  on("mouseup", () => { held = null; });
  // In a frame of the page the frame draws it, so here it goes.
  on("mouseover", (e) => { if (e.target instanceof HTMLIFrameElement) { shown = false; target = null; } });
  document.addEventListener("mouseleave", () => { shown = false; target = null; });
  requestAnimationFrame(frame);
}
