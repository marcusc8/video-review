#!/usr/bin/env node
// video-review: record a walkthrough, put it in front of a person, and bring back what they said (SKILL.md).
import { existsSync, mkdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readHub, missingFiles, hubSummary } from "./lib/hub.mjs";
import { addToHub } from "./lib/hubadd.mjs";
import { grabFrame } from "./lib/frame.mjs";
import { record } from "./lib/record.mjs";
import { serve, runningAt } from "./lib/server.mjs";
import { dirOf, undelivered, markDelivered, readRecords, addReply, lineOf, videosOf } from "./lib/feedback.mjs";

const USAGE = `video-review <command>

  record <walk.mjs> --out <folder> [--url <address>] [--size 1440x900]
      runs the walk script in a headless browser; writes walk.webm, chapters.json and a picture of how each chapter ends
  add <hub.json> <stage>/<round>/<name> --video <file> --chapters <chapters.json> [--title words] [--label words] [--date yyyy-mm-dd]
      adds a recording to the list (made when it is not there; a new list needs --title). stage: reference, design, proof or live
  check <hub.json>
      says what is wrong with a list, or how many videos and chapters it holds
  serve <hub.json> [--port n] [--open]
      shows the list on this computer and keeps the comments; runs until it is stopped
  wait <hub.json> [--timeout seconds]
      waits until the reviewer presses Send, then prints what they said, with a picture of the spot of each comment
      exit 0: printed; 3: the page is not being served; 124: nothing was sent in time
  reply <hub.json> <comment id> <words>
      answers a comment in its thread
  feedback <hub.json>
      prints everything sent so far, again`;

const die = (code, ...lines) => { for (const l of lines) console.error(`video-review: ${l}`); process.exit(code); };
const OPTIONS = {
  record: { out: { type: "string" }, url: { type: "string" }, size: { type: "string", default: "1440x900" } },
  add: Object.fromEntries(["video", "chapters", "title", "label", "date", "kind", "cut-of"].map((k) => [k, { type: "string" }])),
  check: {}, serve: { port: { type: "string" }, open: { type: "boolean" } }, wait: { timeout: { type: "string" } }, reply: {}, feedback: {},
};
const PLACES = { record: 1, add: 2, reply: 3 };   // every other command takes the list alone

/** Playwright's own file, for the parts that drive a browser. */
function playwright() {
  const own = process.env.VIDEO_REVIEW_PLAYWRIGHT;
  if (own) return own;
  try { return fileURLToPath(import.meta.resolve("playwright")); }
  catch { return die(1, `Playwright is not installed. Run once: cd "${resolve(fileURLToPath(import.meta.url), "../..")}" && npm install && npx playwright install chromium`); }
}
/** The list, read and complete, or an exit that says what is wrong. */
function listAt(path) {
  const r = readHub(path), wrong = r.problems.length ? r.problems : missingFiles(r);
  if (wrong.length) die(1, ...wrong);
  return r;
}
function print(records, list) {
  const videos = videosOf(readHub(list).list ?? { stages: [] }), all = readRecords(list);
  for (const r of records) {
    console.log(lineOf(r, videos, all));
    for (const p of r.pictures ?? []) console.log(`    attached: ${join(dirOf(list), "pictures", p.file)}`);
    if (r.frame) console.log(`    the spot: ${r.frame}`);
  }
}

const [cmd, ...argv] = process.argv.slice(2);
if (!cmd || cmd === "help" || cmd === "--help" || argv.includes("--help")) { console.log(USAGE); process.exit(0); }
if (!Object.hasOwn(OPTIONS, cmd)) die(2, `there is no command ${cmd}`, USAGE);
let o, at;
try { ({ values: o, positionals: at } = parseArgs({ args: argv, options: OPTIONS[cmd], allowPositionals: true })); } catch (e) { die(2, e.message); }
if (at.length !== (PLACES[cmd] ?? 1)) die(2, `${cmd} takes ${PLACES[cmd] ?? 1} argument${PLACES[cmd] > 1 ? "s" : ""}, not ${at.length} (video-review help)`);
const list = resolve(at[0]);

if (cmd === "record") {
  const m = /^([0-9]{3,4})x([0-9]{3,4})$/.exec(o.size);
  if (!o.out || !m) die(2, "record needs --out <folder>, and a --size like 1440x900");
  const r = await record({ playwright: playwright(), walk: at[0], url: o.url, out: o.out, width: +m[1], height: +m[2] }).catch((e) => die(1, `the walk stopped, so nothing was recorded: ${e.message}`));
  for (const n of r.notes) console.log(`note: ${n}`);
  console.log(`recorded ${r.pictures.length} chapter${r.pictures.length === 1 ? "" : "s"}, ${r.seconds} s\n${[r.video, r.chapters].join("\n")}\nhow each chapter ends:\n${r.pictures.join("\n")}`);
} else if (cmd === "add") {
  if (Boolean(o["cut-of"]) === Boolean(o.video) || Boolean(o.video) !== Boolean(o.chapters)) die(2, "add needs --video and --chapters, or --cut-of alone");
  mkdirSync(dirname(list), { recursive: true });
  const r = await addToHub({ playwright: playwright(), file: list, address: at[1], video: o.video && resolve(o.video), chapters: o.chapters && resolve(o.chapters), kind: o.kind, label: o.label, date: o.date, title: o.title, cutOf: o["cut-of"] });
  if (r.problems.length) die(1, ...r.problems);
  const url = await runningAt(list);
  console.log(`added ${at[1]}${url ? `\n${url}#v=${at[1]}` : ""}`);
} else if (cmd === "check") {
  console.log(`ok, ${hubSummary(listAt(list))}`);
} else if (cmd === "serve") {
  listAt(list);
  if (o.port !== undefined && !(Number(o.port) > 0 && Number(o.port) < 65536)) die(2, "--port is a number from 1 to 65535");
  const already = await runningAt(list);
  const s = already ? { url: already } : await serve(list, o.port && Number(o.port)).catch((e) => die(1, e.message));
  console.log(`${already ? "already serving" : "serving"} ${s.url}`);
  if (o.open) spawn(process.platform === "darwin" ? "open" : "xdg-open", [s.url], { stdio: "ignore", detached: true }).on("error", () => console.log("open the address in a browser")).unref();
  if (!already) for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => s.close().then(() => process.exit(0)));
} else if (cmd === "wait") {
  const secs = o.timeout === undefined ? Infinity : Number(o.timeout);
  if (!(secs > 0)) die(2, "--timeout is a number of seconds");
  const end = Date.now() + secs * 1000;
  let found = undelivered(list), missed = 0;
  while (!found.length) {
    missed = (await runningAt(list)) ? 0 : missed + 1;   // twice in a row, so a restart of the page does not end the wait
    if (missed > 1) die(3, `the page is not being served, so nobody can comment: run video-review serve ${at[0]}`);
    if (Date.now() > end) die(124, "nothing was sent yet: run wait again");
    await new Promise((r) => setTimeout(r, 1000));
    found = undelivered(list);
  }
  const { list: hub, root } = listAt(list), videos = videosOf(hub), frames = join(dirOf(list), "frames");
  for (const r of found) if (r.kind === "comment") {   // an agent cannot watch the video: it gets the picture the comment is about
    const out = join(frames, `${r.id}.png`);
    try { await grabFrame({ playwright: playwright(), video: join(root, videos.get(r.address).src), sec: r.second, x: r.x * 10, y: r.y * 10, out }); r.frame = out; }
    catch (e) { r.frame = `(no picture: ${e.message.split("\n")[0]})`; }
  }
  console.log(`${found.length} from the reviewer:`);
  print(found, list);
  markDelivered(list, found.map((r) => r.id));   // after they are printed: a wait that is stopped hands them over again
} else if (cmd === "reply") {
  if (!at[2].trim()) die(2, "a reply needs words");
  try { addReply(list, at[1], at[2]); } catch (e) { die(1, e.message); }
  console.log("replied: the reviewer's page offers to reload");
} else {
  print(readRecords(list).filter((r) => r.sentAt).map((r) => ({ ...r, frame: r.kind === "comment" && existsSync(join(dirOf(list), "frames", `${r.id}.png`)) ? join(dirOf(list), "frames", `${r.id}.png`) : "" })), list);
}
