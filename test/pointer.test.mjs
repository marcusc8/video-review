// The mouse drawn in a recording (scripts/lib/pointer.mjs), read from a real browser.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { press, showPointer } from "../scripts/lib/pointer.mjs";

const { chromium } = await import(process.env.VIDEO_REVIEW_PLAYWRIGHT ? pathToFileURL(process.env.VIDEO_REVIEW_PLAYWRIGHT).href : "playwright");
let browser, page;
/** What the pointer draws now. It is in a closed shadow root, so the test keeps the root when it is made. */
const drawn = () => page.evaluate(() => { const at = (n) => window.pointerRoot.querySelector(`[data-part=${n}]`), r = (n) => { const b = at(n).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  return { says: at("tag").textContent, tag: at("tag").style.opacity, outlined: at("box").style.opacity, halo: r("halo"), box: r("box") }; });
const near = (a, b) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 3, `${a} is not at ${b}`);
const middle = async (s) => { const b = await page.locator(s).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };

before(async () => {
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 800, height: 500 } });
  await context.addInitScript(() => { const make = Element.prototype.attachShadow; Element.prototype.attachShadow = function (o) { const root = make.call(this, o); if (o.mode === "closed") window.pointerRoot = root; return root; }; });
  await showPointer(context);
  // Styles the page's policy would refuse in markup: the pointer must not depend on them.
  await context.route("http://app.test/**", (r) => r.fulfill({ contentType: "text/html", headers: { "content-security-policy": "style-src 'self'" }, body: r.request().url().endsWith("/two") ? "<!doctype html><h1>Two</h1>" : `<!doctype html>
    <p>Words</p><label>Code <input id="code" value="s3cret"></label> <button id="save" aria-label="Save the order">Save</button> <a id="next" href="/two">Next</a>
    <button id="ask" onclick="document.querySelector('dialog').showModal()">Ask</button><dialog><button id="yes" onclick="window.sent=1">Yes, send</button></dialog>` }));
  page = await context.newPage();
});
after(() => browser?.close());

test("the mouse is named as it moves, names what it is on, and says what it clicked", async () => {
  await page.goto("http://app.test/one");
  await page.mouse.move(500, 400); await page.mouse.move(520, 420);
  await page.waitForTimeout(100);
  let d = await drawn();
  assert.deepEqual([d.says, d.tag, d.outlined], ["Mouse", "1", "0"]);
  near(d.halo, [520, 420]);
  await page.hover("#save"); await page.waitForTimeout(100);
  d = await drawn();
  assert.deepEqual([d.says, d.outlined], ["Save the order", "1"]);
  near(d.box, await middle("#save"));
  await press(page, "#save", { after: 100 });
  assert.equal((await drawn()).says, "Click · Save the order");
  assert.equal(await page.getByText("Click ·").count(), 0, "a walk's own search never finds the tag");
  await page.waitForTimeout(2200);
  d = await drawn();
  assert.deepEqual([d.tag, d.outlined], ["0", "0"], "left still, it no longer covers the page");
});

test("a field is called by its label, never by what it holds", async () => {
  await press(page, "#code", { after: 100 });
  assert.equal((await drawn()).says, "Click · Code");
});

test("it is drawn over a dialog, the press reaches the page, and it is there after a new page loads", async () => {
  await press(page, "#ask", { after: 100 });
  await press(page, "#yes", { after: 100 });
  assert.equal(await page.evaluate(() => window.sent), 1);
  assert.equal((await drawn()).says, "Click · Yes, send");
  const last = await page.evaluate(() => { const h = [...document.querySelectorAll(":popover-open")]; return h.length; });
  assert.equal(last, 1);
  await page.keyboard.press("Escape");
  const at = await middle("#next");
  await press(page, "#next");
  await page.waitForURL("**/two"); await page.waitForFunction(() => window.pointerRoot); await page.waitForTimeout(100);
  near((await drawn()).halo, at);
});
