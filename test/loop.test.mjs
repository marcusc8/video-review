// node --test test/  The whole loop with real clicks: record, add, serve, comment, send, wait, reply, a second round; and what
// the server refuses. VIDEO_REVIEW_PLAYWRIGHT names another Playwright's index.mjs.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "../.."), CLI = join(root, "scripts/video-review.mjs"), DEMO = join(root, "examples/demo");
const T = mkdtempSync(join(tmpdir(), "video-review-test-")), LIST = join(T, "plan/hub.json");
const cli = (...args) => new Promise((ok) => execFile(process.execPath, [CLI, ...args], { timeout: 120000 }, (e, out, err) => ok({ code: e ? e.code : 0, out, err })));
const good = async (...args) => { const r = await cli(...args); assert.equal(r.code, 0, r.err); return r.out; };
let server, url, browser, page;

function startServer() {
  return new Promise((ok, no) => {
    server = spawn(process.execPath, [CLI, "serve", LIST], { stdio: ["ignore", "pipe", "inherit"] });
    server.stdout.once("data", (d) => ok(/http:\S+/.exec(String(d))[0]));
    server.once("exit", () => no(new Error("the server stopped")));
  });
}
const add = (address, ...more) => good("add", LIST, address, "--video", join(T, "take/walk.webm"), "--chapters", join(T, "take/chapters.json"), ...more);
const open = async () => { await page.goto(url); await page.waitForFunction(() => document.querySelector("[data-hp=video]")?.readyState >= 1); };
async function comment(words, at) {
  await page.evaluate((t) => { const v = document.querySelector("[data-hp=video]"); v.pause(); v.currentTime = t === "end" ? v.duration : t; }, at);
  await page.waitForFunction(() => !document.querySelector("[data-hp=video]").seeking);
  const b = await page.locator("[data-hp=layer]").boundingBox();
  await page.mouse.click(b.x + b.width * 0.3, b.y + b.height * 0.6);
  await page.fill("[data-hp=box-field]", words);
  await page.press("[data-hp=box-field]", "Enter");
  await page.waitForFunction((n) => JSON.stringify(document.querySelector("#app").innerText).includes("Send " + n), await waitingCount(words));
}
/** Waits for the server to have kept the words; how many things then wait. */
async function waitingCount(words) {
  for (let i = 0; i < 100; i++) { const rs = kept(); if (rs.some((r) => r.words === words)) return rs.filter((r) => !r.sentAt).length; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error(`the server never kept "${words}"`);
}
const kept = () => { const f = join(T, "plan/.video-review/feedback.json"); return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : []; };
const send = async () => { await page.getByRole("button", { name: /^Send \d+/ }).first().click(); await page.waitForFunction(() => !/Send \d/.test(document.querySelector("#app").innerText)); };

before(async () => {
  await good("record", join(DEMO, "walk.mjs"), "--url", pathToFileURL(join(DEMO, "index.html")).href, "--size", "1280x800", "--out", join(T, "take"));
  await add("proof/r01/walk", "--title", "Task </script> list", "--label", "Round 1");
  url = await startServer();
  const { chromium } = await import(process.env.VIDEO_REVIEW_PLAYWRIGHT ? pathToFileURL(process.env.VIDEO_REVIEW_PLAYWRIGHT).href : "playwright");
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
});
after(async () => { await browser?.close(); server?.removeAllListeners("exit"); server?.kill(); rmSync(T, { recursive: true, force: true }); });

test("the recording's chapters are measured, in order, with a still each", async () => {
  assert.match(await good("check", LIST), /1 video, 2 chapters/);
  const [a, b] = JSON.parse(readFileSync(LIST, "utf8")).stages[0].rounds[0].videos[0].chapters;
  assert.equal(a.startSec, 0);
  assert.equal(a.endSec, b.startSec);
  assert.ok(b.endSec - b.startSec > 2);
});

test("a comment and a verdict reach the agent once, with a picture of the spot; its reply reaches the reviewer", async () => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open();
  await comment("The count should be <b>bold</b>", 2);
  await comment("Said on the last frame", "end");
  await page.getByRole("button", { name: "Works", exact: true }).first().click();
  await page.waitForFunction(() => /Send 3/.test(document.querySelector("#app").innerText));

  const early = await cli("wait", LIST, "--timeout", "1");
  assert.equal(early.code, 124, "nothing is handed over before Send");
  const waiting = cli("wait", LIST, "--timeout", "60");
  await send();
  const got = await waiting;
  assert.equal(got.code, 0, got.err);
  assert.match(got.out, /3 from the reviewer/);
  assert.match(got.out, /Comment 1 on proof\/r01\/walk at 0:02 \(chapter C1 · Add a task; 30% across, 60% down\): The count should be <b>bold<\/b>/);
  assert.match(got.out, /Comment 2 .*chapter C2.*Said on the last frame/);
  assert.match(got.out, /Verdict on proof\/r01\/walk, chapter C2 · Finish a task: Works/);
  const spot = /the spot: (.*\.png)/.exec(got.out)[1];
  assert.equal(readFileSync(spot).subarray(1, 4).toString(), "PNG");
  assert.equal((await cli("wait", LIST, "--timeout", "1")).code, 124, "it is not handed over twice");
  assert.match(await good("feedback", LIST), /The count should be/);

  const id = /\[(c[0-9a-f]{8})\] Comment 1/.exec(got.out)[1];
  await good("reply", LIST, id, "Made it bold.");
  assert.equal((await cli("reply", LIST, "c00000000", "x")).code, 1);
  await page.getByRole("button", { name: /New from the agent/ }).click();
  await page.waitForFunction(() => document.querySelector("[data-hp=video]")?.readyState >= 1);
  await page.locator("[data-hp=lane-mark]").first().hover();
  await page.getByText("Agent: Made it bold.").filter({ visible: true }).first().waitFor();
  assert.deepEqual(errors, []);
});

test("a second round opens in place of the first, whose comments stay", async () => {
  await add("proof/r02/walk", "--label", "Round 2");
  await open();
  await page.getByText("Round 2").filter({ visible: true }).first().waitFor();
  assert.equal(await page.locator("[data-hp=lane-mark]").count(), 0);
  await page.goto("about:blank");
  await page.goto(`${url}#v=proof/r01/walk`);
  await page.locator("[data-hp=lane-mark]").first().waitFor();
  assert.equal(await page.locator("[data-hp=lane-mark]").count(), 2);
});

test("a sent comment that is deleted is taken back", async () => {
  await page.locator("[data-hp=lane-mark]").first().click();
  await page.locator("[data-hp=pin]").first().click();
  await page.locator("[data-hp=thread]").getByRole("button", { name: /Delete/ }).click();
  await page.waitForFunction(() => /Send 1/.test(document.querySelector("#app").innerText));
  await send();
  assert.match(await good("wait", LIST, "--timeout", "30"), /Withdrawn: comment 1 .*Do not act on it/);
});

test("the server keeps to its own page and the list's files, and goes on after a restart on the same port", async () => {
  const ask = (path, o = {}) => new Promise((ok, no) => { const r = request(url + path, { method: o.method, headers: o.headers }, (res) => { res.resume(); ok(res.statusCode); }); r.on("error", no); r.end(o.body); });
  const own = url.slice(0, -1), form = { "content-type": "multipart/form-data; boundary=x" };
  assert.equal(await ask("api/send", { method: "POST", headers: { ...form, origin: "https://evil.example" } }), 403);
  assert.equal(await ask("api/send", { method: "POST", headers: form }), 403);
  assert.equal(await ask("api/send"), 405);
  assert.equal(await ask("", { headers: { host: "evil.example" } }), 403);
  assert.equal(await ask("api/comment", { method: "POST", headers: { ...form, origin: own }, body: "nonsense" }), 400);
  writeFileSync(join(T, "plan/secret.txt"), "x");
  for (const p of ["file/secret.txt", "file/..%2Ftake%2Fchapters.json", "file/.video-review/feedback.json", "kept/feedback.json", "player/../server.mjs"]) assert.equal(await ask(p), 404, p);
  assert.equal(await ask("file/videos/proof/r01/walk.webm", { headers: { range: "bytes=0-9" } }), 206);

  const before = readFileSync(join(T, "plan/.video-review/feedback.json"), "utf8");
  assert.match(await good("serve", LIST), /already serving/);
  server.removeAllListeners("exit");
  await new Promise((ok) => { server.once("exit", ok); server.kill(); });
  assert.equal((await cli("wait", LIST)).code, 3, "a wait with no page says so instead of waiting for ever");
  assert.equal(await startServer(), url);
  assert.equal(readFileSync(join(T, "plan/.video-review/feedback.json"), "utf8"), before);
});

test("type replaces what a field holds, and each chapter's end is pictured", async () => {
  writeFileSync(join(T, "type.mjs"), `export default async ({ page, chapter, type }) => {
    await page.setContent('<input value="15">'); chapter("A", "Type"); await type("input", "3");
    if (await page.inputValue("input") !== "3") throw new Error("it holds " + await page.inputValue("input"));
  };`);
  await good("record", join(T, "type.mjs"), "--size", "640x400", "--out", join(T, "typed"));
  assert.ok(existsSync(join(T, "typed/A.png")));
});

test("a walk that breaks leaves no recording", async () => {
  writeFileSync(join(T, "bad.mjs"), "export default async ({ chapter }) => { chapter('A', 'A'); throw new Error('no such button'); };");
  const r = await cli("record", join(T, "bad.mjs"), "--out", join(T, "bad"));
  assert.equal(r.code, 1);
  assert.match(r.err, /no such button/);
  assert.ok(!existsSync(join(T, "bad")));
});
