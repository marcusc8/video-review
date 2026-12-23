// npm run demo: records the small task page beside this file, adds the recording to a list and serves it.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), cli = join(here, "../../scripts/video-review.mjs"), out = join(here, "out"), list = join(out, "hub.json");
const run = (...args) => execFileSync(process.execPath, [cli, ...args], { stdio: "inherit" });
if (!existsSync(list)) {
  run("record", join(here, "walk.mjs"), "--url", pathToFileURL(join(here, "index.html")).href, "--size", "1280x800", "--out", join(out, "take"));
  run("add", list, "proof/r01/walk", "--video", join(out, "take/walk.webm"), "--chapters", join(out, "take/chapters.json"), "--title", "Task list", "--label", "Round 1");
}
console.log(`\nPress on the video to comment, then Send. In another terminal: node scripts/video-review.mjs wait ${list}\n`);
spawnSync(process.execPath, [cli, "serve", list, "--open"], { stdio: "inherit" });
