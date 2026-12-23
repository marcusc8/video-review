// Records a walkthrough: runs a walk script in headless Chromium, with a pointer drawn on the page (a headless browser shows
// none), and writes the video and its chapters. The chapters are measured while recording, so they are never guessed.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { grabFrame } from "./frame.mjs";

/** Runs in every page of the recording: a dot that follows the mouse and rings when it is pressed. */
function pointer() {
  addEventListener("DOMContentLoaded", () => {
    const dot = document.createElement("div");
    dot.setAttribute("aria-hidden", "true");
    dot.style.cssText = "position:fixed;left:-40px;top:-40px;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(230,50,90,.5);border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.35);z-index:2147483647;pointer-events:none;box-sizing:border-box;transition:transform .12s";
    document.documentElement.appendChild(dot);
    addEventListener("mousemove", (e) => { dot.style.left = e.clientX + "px"; dot.style.top = e.clientY + "px"; }, true);
    addEventListener("mousedown", () => { dot.style.transform = "scale(1.7)"; }, true);
    addEventListener("mouseup", () => { dot.style.transform = ""; }, true);
  });
}

/** Resolves to { video, chapters, notes }. Throws when the walk does: a walk that broke leaves no recording to mistake for a good one. */
export async function record({ playwright, walk, url, out, width = 1440, height = 900 }) {
  const { default: run, signIn } = await import(pathToFileURL(resolve(walk)).href);
  if (typeof run !== "function") throw new Error(`${walk} has no default export: write \`export default async ({ page, url, chapter, click, type, pause }) => { ... }\``);
  const { chromium } = await import(pathToFileURL(playwright).href);
  const browser = await chromium.launch({ channel: process.env.VIDEO_REVIEW_CHANNEL || undefined }), tmp = mkdtempSync(join(tmpdir(), "video-review-")), viewport = { width, height };
  try {
    let storageState;
    if (signIn) {   // off camera, in a context of its own: a password is never in the video
      const ctx = await browser.newContext({ viewport });
      await signIn({ page: await ctx.newPage(), url });
      storageState = await ctx.storageState({ indexedDB: true });
      await ctx.close();
    }
    const ctx = await browser.newContext({ viewport, storageState, recordVideo: { dir: tmp, size: viewport } });
    await ctx.addInitScript(pointer);
    const page = await ctx.newPage(), t0 = Date.now(), now = () => Math.round((Date.now() - t0) / 100) / 10, chapters = [], notes = [];
    page.on("pageerror", (e) => notes.push(`${now()} s: page error: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error") notes.push(`${now()} s: console error: ${m.text()}`); });
    let at = [width / 2, height / 2];
    const pause = (ms = 1000) => page.waitForTimeout(ms);
    const tools = {
      page, url, pause,
      /** Starts a chapter; the one before ends here. `more`: desc, facts, card, pr, kind (references/list-format.md). */
      chapter(id, title, more = {}) { if (!/^[A-Za-z0-9_-]+$/.test(id) || chapters.some((c) => c.id === id)) throw new Error(`chapter id '${id}' must be letters, digits, - and _, and used once`); const t = now(); if (chapters.length) chapters.at(-1).endSec = t; chapters.push({ id, title, startSec: chapters.length ? t : 0, ...more }); },
      /** Moves the pointer to the element slowly enough to follow, then presses it. */
      async click(target) {
        const el = typeof target === "string" ? page.locator(target) : target;
        await el.scrollIntoViewIfNeeded();
        const b = await el.boundingBox(), to = [b.x + b.width / 2, b.y + b.height / 2];
        for (let i = 1; i <= 24; i++) { await page.mouse.move(at[0] + ((to[0] - at[0]) * i) / 24, at[1] + ((to[1] - at[1]) * i) / 24); await pause(18); }
        at = to;
        await pause(250);
        await el.click();
        await pause(700);
      },
      /** Types into a field in place of what it holds. */
      async type(target, words) { await tools.click(target); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.type(words, { delay: 45 }); await pause(500); },
    };
    await run(tools);
    if (!chapters.length) throw new Error("the walk named no chapter: call chapter(id, title) before each thing it shows");
    await pause(600);   // the last thing shown stays on screen a moment
    chapters.at(-1).endSec = now();
    const made = page.video();
    await ctx.close();
    for (const c of chapters) if (c.endSec - c.startSec < 2) notes.push(`chapter ${c.id} lasts ${(c.endSec - c.startSec).toFixed(1)} s: too short to follow`);
    out = resolve(out);
    mkdirSync(out, { recursive: true });
    const files = { video: join(out, "walk.webm"), chapters: join(out, "chapters.json") };
    copyFileSync(await made.path(), files.video);
    writeFileSync(files.chapters, JSON.stringify(chapters, null, 1));
    const pictures = [];   // how each chapter ends, at the video's own size: what whoever recorded it looks at before anyone else does
    for (const c of chapters) { const to = join(out, `${c.id}.png`); await grabFrame({ playwright, video: files.video, sec: Math.max(c.startSec, c.endSec - 0.3), out: to }); pictures.push(to); }
    return { ...files, pictures, seconds: chapters.at(-1).endSec, notes };
  } finally { await browser.close(); rmSync(tmp, { recursive: true, force: true }); }
}
