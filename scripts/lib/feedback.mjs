// What the reviewer said, kept beside the list in <list's folder>/.video-review/. Each file has ONE writer, so no two
// processes ever write over each other:
//   feedback.json   the review page's server: every comment, reply, verdict and withdrawal, and when each was sent
//   delivered.json  `wait`: the ids it has handed to an agent
//   replies.jsonl   `reply`: the agent's answers, one a line, only ever appended to
//   server.json     the server: its port while it runs
import { readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { writeAtomic } from "./atomic.mjs";

export const dirOf = (list) => join(dirname(resolve(list)), ".video-review");
export const newId = () => `c${randomBytes(4).toString("hex")}`;
export const VERDICT = { works: "Works", "not-right": "Doesn't work" };

/** A file's JSON, or `none` only when there is no file. Any other failure throws: this is the only copy of the reviewer's words. */
function readJson(path, none) {
  try { return JSON.parse(readFileSync(path, "utf8")); }
  catch (e) { if (e.code === "ENOENT") return none; throw new Error(`${path} could not be read: ${e.message}`); }
}
export const readRecords = (list) => readJson(join(dirOf(list), "feedback.json"), []);
export function writeRecords(list, records) {
  mkdirSync(dirOf(list), { recursive: true });
  writeAtomic(join(dirOf(list), "feedback.json"), JSON.stringify(records, null, 1));
}
export const readServer = (list) => { try { return readJson(join(dirOf(list), "server.json"), null); } catch { return null; } };

const deliveredOf = (list) => new Set(readJson(join(dirOf(list), "delivered.json"), []));
/** What was sent and no `wait` has handed over yet, oldest first. */
export function undelivered(list) { const had = deliveredOf(list); return readRecords(list).filter((r) => r.sentAt && !had.has(r.id)); }
export function markDelivered(list, ids) { writeAtomic(join(dirOf(list), "delivered.json"), JSON.stringify([...deliveredOf(list), ...ids])); }

/** The agent's answers: { to, words, at }. */
export function readReplies(list) {
  let text;
  try { text = readFileSync(join(dirOf(list), "replies.jsonl"), "utf8"); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
  return text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
}
export function addReply(list, to, words) {
  if (!readRecords(list).some((r) => r.id === to && r.kind === "comment")) throw new Error(`there is no comment ${to} (a comment's id is in the brackets that wait and feedback print)`);
  appendFileSync(join(dirOf(list), "replies.jsonl"), JSON.stringify({ to, words, at: new Date().toISOString() }) + "\n");
}

/** Every video of a list by its address, with the chapters it plays (a cut plays its recording's). */
export function videosOf(list) {
  const all = new Map(list.stages.flatMap((s) => s.rounds.flatMap((r) => (r.videos ?? []).map((v) => [v.address, v]))));
  return new Map([...all].map(([a, v]) => {
    const from = v.cutOf === undefined ? v : all.get(v.cutOf);
    return [a, { src: from.src, chapters: v.cutOf === undefined ? v.chapters : from.chapters.filter((c) => v.chapterIds.includes(c.id)) }];
  }));
}

const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
/** One record as the agent reads it. */
export function lineOf(r, videos, records) {
  const title = videos.get(r.address)?.chapters.find((c) => c.id === r.chapter)?.title;
  const chapter = `chapter ${r.chapter}${title ? ` · ${title}` : ""}`;
  if (r.kind === "verdict") return `[${r.id}] Verdict on ${r.address}, ${chapter}: ${VERDICT[r.value] ?? "taken back"}${VERDICT[r.was] ? ` (was ${VERDICT[r.was]})` : ""}`;
  if (r.kind === "withdrawal") return `[${r.to}] Withdrawn: comment ${r.n} on ${r.address} at ${mmss(r.second)} ("${r.words}"). Do not act on it.`;
  if (r.kind === "reply") { const c = records.find((x) => x.id === r.to); return `[${r.to}] Reply to comment ${c?.n} on ${r.address} ("${(c?.words ?? "").slice(0, 60)}"): ${r.words}`; }
  return `[${r.id}] Comment ${r.n} on ${r.address} at ${mmss(r.second)} (${chapter}; ${r.x}% across, ${r.y}% down): ${r.words || "(pictures only)"}`;
}
