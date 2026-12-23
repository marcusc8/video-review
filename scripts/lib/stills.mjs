// One small still for every chapter of every recording the list names, and one sheet
// per recording (its stills in a row, in chapter order, which the player shows a tile of so a page fetches one file). Each is
// written at the path the list names, under the plan's folder and nowhere else. The browser the skill already drives through
// Playwright opens the recording the way the page does, seeks, and takes a picture of the video, so cutting adds no dependency.
import { pathToFileURL } from "node:url";
import { existsSync, mkdirSync, openSync, closeSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { readHub, missingFiles, writeFault } from "./hub.mjs";

export const STILL_WIDTH = 320;
/** The seconds a chapter's still is taken at: inside the chapter, a little after its start, where its page has drawn. */
export const stillAt = (c) => c.startSec + (c.endSec === undefined ? 0 : Math.min(4, (c.endSec - c.startSec) * 0.6));
const typeOf = (rel) => (/\.png$/i.test(rel) ? { type: "png" } : { type: "jpeg", quality: 85 });

/** Opens the recording in a page of its own and returns its size and length; throws with why when it does not open. */
async function open(page, file) {
  await page.goto(pathToFileURL(file).href);   // the browser's own page for a media file: one <video>
  return page.evaluate(() => new Promise((done, fail) => {
    const v = document.querySelector("video");
    if (!v) return fail(new Error("the browser opened no video for this file"));
    const ok = () => done({ w: v.videoWidth, h: v.videoHeight, d: v.duration });
    const bad = () => fail(new Error("the browser could not read this file as a video"));
    v.pause(); v.muted = true;
    if (v.readyState >= 1) return ok();
    v.addEventListener("loadedmetadata", ok, { once: true }); v.addEventListener("error", bad, { once: true });
    for (const s of v.querySelectorAll("source")) s.addEventListener("error", bad, { once: true });
    const look = setInterval(() => { if (v.error || v.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) { clearInterval(look); bad(); } }, 200);
    setTimeout(() => { clearInterval(look); fail(new Error("the video did not open in 20 seconds")); }, 20000);
  }));
}

/** Seeks the open video to `at` and waits until the browser has painted that frame, scaled to `w` by `h`. */
const seek = (page, at, w, h) => page.evaluate(({ at, w, h }) => new Promise((done, fail) => {
  const v = document.querySelector("video");
  v.removeAttribute("controls");
  v.style.cssText = `position:fixed;left:0;top:0;width:${w}px;height:${h}px;margin:0;max-width:none;max-height:none;background:#000`;
  const painted = () => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 100)));
  if (Math.abs(v.currentTime - at) < 0.001 && v.readyState >= 2) return painted();
  v.addEventListener("seeked", painted, { once: true });
  v.addEventListener("error", () => fail(new Error("the video stopped being readable at that second")), { once: true });
  setTimeout(() => fail(new Error("the video did not reach that second in 20 seconds")), 20000);
  v.currentTime = at;
}), { at, w, h });

/** Cuts every still and sheet the list at `file` names (`only`: those of the recording at that address, and no other).
 *  Returns { problems, stills, sheets }; nothing is written when the list is refused (by the one reader), a recording is not
 *  there, or a path would leave the plan's folder. `wrote` gets each file's path as soon as it is made, before its bytes
 *  are written, so a caller can take back what a failed or stopped run made. With `taken` no file is written over: each is made only where none is, and
 *  a file already at a path refuses that recording with `<path> <taken>`. */
export async function cutStills({ playwright, file, only, wrote = [], taken }) {
  const read = readHub(file);
  if (read.problems.length) return { problems: read.problems, stills: 0, sheets: 0 };
  // What check refuses, except the stills and sheets this is about to write: one function decides which files must be there.
  const problems = missingFiles(read, { except: true }), jobs = [];
  for (const s of read.list.stages) for (const r of s.rounds) for (const v of r.videos ?? []) if (v.cutOf === undefined && (only === undefined || v.address === only)) jobs.push(v);
  if (only !== undefined && !jobs.length) problems.push(`${only} is not a recording of this list, so it has no stills to cut`);
  const mine = new Set(jobs.flatMap((v) => [v.sheet, ...v.chapters.map((c) => c.still)]));
  for (const f of read.files) if (f.write && mine.has(f.rel)) { const why = writeFault(read.root, f.rel); if (why) problems.push(`${f.label}: the ${f.what} ${f.rel} ${why}`); }
  if (problems.length) return { problems, stills: 0, sheets: 0 };
  if (!existsSync(playwright)) return { problems: [`Playwright is not at ${playwright} (set VIDEO_REVIEW_PLAYWRIGHT to its index.mjs)`], stills: 0, sheets: 0 };

  const put = (rel, bytes) => {
    const to = resolve(read.root, rel);
    mkdirSync(dirname(to), { recursive: true });
    let fd;
    try { fd = openSync(to, taken ? "wx" : "w"); } catch (e) { throw e.code === "EEXIST" ? new Error(`${rel} ${taken}`) : e; }
    wrote.push(to);   // before the write: a write that fails (a full disk) leaves a file this run made
    try { writeFileSync(fd, bytes); } finally { closeSync(fd); }
  };
  const { chromium } = await import(pathToFileURL(playwright).href);
  let browser;
  try { browser = await chromium.launch({ channel: process.env.VIDEO_REVIEW_CHANNEL || undefined }); } catch (e) { return { problems: [`the browser did not start: ${String(e.message).split("\n")[0]}`], stills: 0, sheets: 0 }; }
  let stills = 0, sheets = 0;
  try {
    for (const v of jobs) {
      try {
        const page = await browser.newPage();
        const m = await open(page, resolve(read.root, v.src));
        if (!m.w || !m.h) throw new Error("the video has no picture");
        const w = STILL_WIDTH, h = Math.round(w * m.h / m.w);
        await page.setViewportSize({ width: w, height: h });
        const tiles = [];
        for (const c of v.chapters) {
          const at = Math.max(0, Math.min(stillAt(c), Number.isFinite(m.d) ? Math.max(0, m.d - 0.05) : Infinity));
          await seek(page, at, w, h);
          const bytes = await page.screenshot(typeOf(c.still));
          put(c.still, bytes); stills++;
          tiles.push(bytes);
        }
        await page.close();
        // The sheet: the stills as they were written, side by side at their own size, so a PNG sheet holds each still exactly.
        // ponytail: one screenshot as wide as every chapter together; a recording of some fifty chapters passes the browser's width limit, then cut it in rows.
        const sheet = await browser.newPage({ viewport: { width: w * tiles.length, height: h } });
        const mime = (rel) => (/\.png$/i.test(rel) ? "image/png" : "image/jpeg");
        await sheet.setContent(`<body style="margin:0;display:flex;background:#000">${v.chapters.map((c, i) => `<img style="display:block;flex:none;width:${w}px;height:${h}px" src="data:${mime(c.still)};base64,${tiles[i].toString("base64")}">`).join("")}`);
        await sheet.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
        put(v.sheet, await sheet.screenshot(typeOf(v.sheet))); sheets++;
        await sheet.close();
      } catch (e) { problems.push(`${v.address}: ${e.message}`); }
    }
  } finally { await browser.close(); }
  return { problems, stills, sheets };
}
