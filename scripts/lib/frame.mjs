// The picture a comment is about: the video's frame at that second with a ring on the spot that was clicked, so an agent,
// which cannot watch a video, sees what the reviewer pointed at. It is taken the way the page shows it: a browser opens the
// file, seeks and takes a picture of the video at its own size, so nothing but Playwright is needed (no ffmpeg).
import { pathToFileURL } from "node:url";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

/** The frame of `video` at `sec` (clamped to the video), written to `out`; x and y (per-mille) draw a ring there.
 *  Returns { out, sec, duration, width, height }. Throws with why when the video does not open. */
export async function grabFrame({ playwright, video, sec, x = null, y = null, out }) {
  const file = resolve(video);
  if (!existsSync(file)) throw new Error(`the video ${file} is not there`);
  const { chromium } = await import(pathToFileURL(playwright).href);
  const browser = await chromium.launch({ channel: process.env.VIDEO_REVIEW_CHANNEL || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(pathToFileURL(file).href);   // the browser's own page for a media file: one <video>
    const meta = await page.evaluate(() => new Promise((done, fail) => {
      const v = document.querySelector("video");
      if (!v) return fail(new Error("the browser opened no video for this file"));
      const ok = () => done({ w: v.videoWidth, h: v.videoHeight, d: v.duration });
      const bad = () => fail(new Error("the browser could not read this file as a video"));
      v.pause(); v.muted = true;
      if (v.readyState >= 1) return ok();
      if (v.error) return bad();
      // the browser's page for a media file holds the address in a <source>, and a file it cannot read fails there, not on the video
      v.addEventListener("loadedmetadata", ok, { once: true }); v.addEventListener("error", bad, { once: true });
      for (const src of v.querySelectorAll("source")) src.addEventListener("error", bad, { once: true });
      // a failure that came before these listeners leaves only the state: no source the browser can play
      const gaveUp = () => v.error || v.networkState === HTMLMediaElement.NETWORK_NO_SOURCE;
      if (gaveUp()) return bad();
      const look = setInterval(() => { if (gaveUp()) { clearInterval(look); bad(); } }, 200);
      setTimeout(() => { clearInterval(look); fail(new Error("the video did not open in 20 seconds")); }, 20000);
    }));
    if (!meta.w || !meta.h) throw new Error("the video has no picture");
    await page.setViewportSize({ width: meta.w, height: meta.h });
    const at = Math.max(0, Math.min(sec, Number.isFinite(meta.d) ? Math.max(0, meta.d - 0.05) : sec));
    await page.evaluate(({ at, x, y, w, h }) => new Promise((done, fail) => {
      const v = document.querySelector("video");
      v.pause(); v.removeAttribute("controls");
      v.style.cssText = `position:fixed;left:0;top:0;width:${w}px;height:${h}px;margin:0;max-width:none;max-height:none;background:#000`;
      if (x != null) {
        const ring = document.createElement("div");   // red inside white: it reads on a light or a dark screen
        ring.style.cssText = `position:fixed;left:${x / 1000 * w - 22}px;top:${y / 1000 * h - 22}px;width:44px;height:44px;box-sizing:border-box;border-radius:50%;border:3px solid #e5342b;box-shadow:0 0 0 2px #fff,inset 0 0 0 2px #fff;z-index:9`;
        const dot = document.createElement("div");
        dot.style.cssText = `position:fixed;left:${x / 1000 * w - 3}px;top:${y / 1000 * h - 3}px;width:6px;height:6px;border-radius:50%;background:#e5342b;box-shadow:0 0 0 2px #fff;z-index:9`;
        document.body.append(ring, dot);
      }
      // the frame is on screen once the seek has ended and the browser has painted twice
      const painted = () => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 150)));
      if (Math.abs(v.currentTime - at) < 0.001 && v.readyState >= 2) painted();
      else {
        v.addEventListener("seeked", painted, { once: true }); v.addEventListener("error", () => fail(new Error("the video stopped being readable at that second")), { once: true });
        setTimeout(() => fail(new Error("the video did not reach that second in 20 seconds")), 20000);
        v.currentTime = at;
      }
    }), { at, x, y, w: meta.w, h: meta.h });
    mkdirSync(dirname(out), { recursive: true });
    await page.screenshot({ path: out });
    return { out, sec: at, duration: meta.d, width: meta.w, height: meta.h };
  } finally {
    await browser.close();
  }
}
