// The list of videos (hub.json, references/list-format.md) and the one reader of it. Every command reads
// a list here, so a list is refused by the same words whichever verb meets it. Nothing here opens a browser.
//
//   readHub(file)            -> { problems, list, root, files }: the shape, the values and the links between entries;
//                               files = every path the list names, to be looked for (or written) under the list's folder
//   missingFiles(read, ...)  -> the files of those that are not there
//   writeFault(root, rel)    -> why a still or a sheet may not be written at rel, or ""
//   hubSummary(list)         -> "1 video, 3 chapters"
import { readFileSync, statSync, lstatSync, realpathSync } from "node:fs";
import { dirname, resolve, posix, sep } from "node:path";

export const STAGES = ["reference", "design", "proof", "live"];
const IMAGE = /\.(png|jpe?g)$/i;
const NAME = /^[A-Za-z0-9_-]+$/;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

// Each entry's fields and what each holds. "!" = required. "@x" one entry x, "[x]" a list of them, "a|b" one of those words.
// A condition that depends on another field (a page's frame, a recording's file) is checked after, under "The links".
const SPEC = {
  list: { plan: "string!", title: "string!", summary: "string", figma: "@figma", updatedAt: "string", stages: "[stage]!", tasks: "[task]" },
  figma: { file: "string", page: "string", url: "link" },
  chapterFigma: { file: "string", page: "string", frame: "string", url: "link" },
  stage: { stage: `${STAGES.join("|")}!`, rounds: "[round]!" },
  round: { id: "name!", label: "string", date: "string", state: "latest|replaced!", replaces: "name", videos: "[video]" },
  video: { address: "string!", kind: "reference|design|changes|proof|live!", src: "path", cutOf: "string", chapterIds: "strings", poster: "path", sheet: "image", durationSec: "num", sizeBytes: "int", recordedAt: "string", chapters: "[chapter]" },
  chapter: { id: "name!", kind: "page|flow|compare|reference|note|check!", title: "string!", startSec: "num!", endSec: "num", figma: "@chapterFigma", card: "string", pr: "ref", still: "image!", desc: "string", facts: "[fact]", asks: "[ask]", rev: "@rev", compare: "[compare]" },
  fact: { label: "string!", text: "string!" },
  ask: { id: "name!", question: "string!", why: "string", state: "open|yours|paused", options: "[option]!" },
  option: { text: "string!", detail: "string", pick: "bool" },
  rev: { round: "string", changed: "bool", line: "string" },
  compare: { label: "string!", title: "string", picture: "path", clip: "@clip", youtube: "@youtube", borrow: "string", change: "string", source: "link", namedBy: "string", namedAt: "string" },
  clip: { src: "path!", startSec: "num" },
  youtube: { id: "string!", t: "num", still: "path!" },
  task: { id: "string!", kind: "watch|decide|approve|check!", title: "string!", video: "string", chapter: "string", figma: "link", answerKey: "string", state: "needs-you|waiting|done!", since: "string!" },
};
/** The field names of each entry, as references/list-format.md names them. */
export const SCHEMA = Object.fromEntries(Object.entries(SPEC).map(([k, v]) => [k, Object.keys(v)]));

// What a path is called in a message, and which are written by `add`.
const WHAT = { "video.src": "video file", "video.poster": "poster", "video.sheet": "sheet", "chapter.still": "still", "compare.picture": "reference picture", "clip.src": "clip", "youtube.still": "YouTube still" };
const WRITTEN = new Set(["video.sheet", "chapter.still"]);

const isObj = (x) => x && typeof x === "object" && !Array.isArray(x);
const arr = (x) => (Array.isArray(x) ? x : []);
const num = (x) => typeof x === "number" && Number.isFinite(x) && x >= 0;

/** Why a path may not be read or written under the list's folder, or "". The one decision for every path of the list. */
export function pathFault(p) {
  if (typeof p !== "string" || !p) return "is not a path";
  if (/["\\\u0000-\u001f\u007f]/.test(p)) return "holds a quote, a backslash or a control character";
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(p)) return "has a scheme: it is an address, not a file under the list's folder";
  if (p.startsWith("/")) return "is absolute: it must be under the list's folder";
  const n = posix.normalize(p);
  if (n === ".." || n.startsWith("../")) return "leaves the list's folder";
  if (n === "." || p.endsWith("/")) return "is a folder, not a file";
  return "";
}

/** Why an address is not one the page may link to, or "": https only, and nothing that could close an attribute. */
export function linkFault(s) {
  let u;
  try { u = new URL(s); } catch { return "is not an address"; }
  if (u.protocol !== "https:") return `is not an https address (${u.protocol})`;
  if (/["'<>\s\\\u0000-\u001f\u007f]/.test(s)) return "holds a quote, a bracket, a space or a control character";
  return "";
}

function typeFault(t, x) {
  if (t === "string") return typeof x === "string" && x.trim() ? "" : "must be a word or a sentence";
  if (t === "name") return typeof x === "string" && NAME.test(x) ? "" : "must be letters, digits, - and _";
  if (t === "num") return num(x) ? "" : "must be a number of seconds, 0 or more";
  if (t === "ref") return (typeof x === "string" && x.trim()) || (Number.isInteger(x) && x > 0) ? "" : "must be a pull request number or a name";
  if (t === "int") return Number.isInteger(x) && x >= 0 ? "" : "must be a whole number, 0 or more";
  if (t === "bool") return typeof x === "boolean" ? "" : "must be true or false";
  if (t === "strings") return Array.isArray(x) && x.length && x.every((s) => typeof s === "string" && s) ? "" : "must be a list of one or more ids";
  if (t === "link") return typeof x === "string" ? linkFault(x) : "must be an https address";
  if (t === "path" || t === "image") return typeof x === "string" ? pathFault(x) || (t === "image" && !IMAGE.test(x) ? "must end in .png, .jpg or .jpeg" : "") : "must be a path";
  if (t.includes("|")) return t.split("|").includes(x) ? "" : `must be one of ${t.split("|").join(", ")}`;
  return "";
}

/** Reads the list at `file`: its shape, its values and the links between its entries. Problems are plain sentences,
 *  each naming the entry; `files` are the paths it names, relative to the folder that holds the list. */
export function readHub(file) {
  const problems = [], files = [];
  const bad = (m) => problems.push(m);
  const root = dirname(resolve(file));
  let list;
  try { list = JSON.parse(readFileSync(file, "utf8")); }
  catch (e) { return { problems: [e.code === "ENOENT" ? `the list ${file} is not there` : `the list ${file} cannot be read as JSON: ${e.message}`], list: null, root, files }; }

  const labelOf = (entry, el, i, parent) => {
    const at = (v) => (typeof v === "string" && v ? v : String(i + 1));
    if (entry === "stage") return `stage ${at(el?.stage)}`;
    if (entry === "round") return `${parent} round ${at(el?.id)}`;
    if (entry === "video") return typeof el?.address === "string" && el.address ? el.address : `${parent} video ${i + 1}`;
    if (entry === "chapter") return `${parent} chapter ${at(el?.id)}`;
    if (entry === "compare") return `${parent} reference ${i + 1}${typeof el?.label === "string" ? ` (${el.label})` : ""}`;
    if (entry === "ask") return `${parent} choice ${at(el?.id)}`;
    if (entry === "fact" || entry === "option") return `${parent} ${entry} ${i + 1}`;
    if (entry === "task") return `task ${at(el?.id)}`;
    return parent;
  };
  function walk(entry, v, label) {
    if (!isObj(v)) return bad(`${label}: must be an object`);
    const spec = SPEC[entry];
    for (const k of Object.keys(v)) if (!Object.hasOwn(spec, k)) bad(`${label}: unknown field '${k}' (the fields are ${Object.keys(spec).join(", ")})`);
    for (const [k, t0] of Object.entries(spec)) {
      const req = t0.endsWith("!"), t = req ? t0.slice(0, -1) : t0, x = v[k];
      if (x === undefined) { if (req) bad(`${label}: ${k} is missing`); continue; }
      if (t.startsWith("@")) { walk(t.slice(1), x, `${label} ${k}`); continue; }
      if (t.startsWith("[")) {
        if (!Array.isArray(x)) { bad(`${label}: ${k} must be a list`); continue; }
        x.forEach((el, i) => walk(t.slice(1, -1), el, labelOf(t.slice(1, -1), el, i, label)));
        continue;
      }
      const why = typeFault(t, x);
      if (why) bad(`${label}: ${k} ${typeof x === "string" ? `'${x}' ` : ""}${why}`);
      else if (t === "path" || t === "image") files.push({ label, rel: x, what: WHAT[`${entry}.${k}`] || k, write: WRITTEN.has(`${entry}.${k}`), recording: entry === "video" && k === "src" });
    }
  }
  walk("list", list, "the list");
  if (problems.length) return { problems, list, root, files };

  // The disk the list lives on may fold case and composition, so two spellings can be one file.
  const sameFile = (rel) => posix.normalize(rel).normalize("NFC").toLowerCase();
  // A still or a sheet is written by `add`: it may not be a file another entry names.
  const named = new Map();
  for (const f of files) {
    const key = sameFile(f.rel), was = named.get(key);
    if (!was) { named.set(key, f); continue; }
    const [w, o] = f.write ? [f, was] : [was, f];
    if (w.write) bad(`${w.label}: the ${w.what} ${w.rel} is also the ${o.what} of ${o.label}, and cutting the stills would write over it`);
  }

  // The links between entries
  const stageNames = new Set(), addresses = new Map();
  for (const s of list.stages) {
    if (stageNames.has(s.stage)) bad(`stage ${s.stage} appears twice`);
    stageNames.add(s.stage);
    const ids = new Set(), latest = [];
    for (const r of s.rounds) { if (ids.has(r.id)) bad(`stage ${s.stage} round ${r.id} appears twice`); ids.add(r.id); if (r.state === "latest") latest.push(r.id); }
    if (latest.length > 1) bad(`stage ${s.stage} has ${latest.length} Latest rounds: ${latest.join(" and ")}; only one round of a stage is the latest`);
    for (const r of s.rounds) {
      if (r.replaces !== undefined && (r.replaces === r.id || !ids.has(r.replaces))) bad(`stage ${s.stage} round ${r.id} replaces round ${r.replaces}, which is not another round of the ${s.stage} stage`);
      for (const [i, v] of arr(r.videos).entries()) {
        const label = labelOf("video", v, i, `stage ${s.stage} round ${r.id}`);
        const parts = v.address.split("/");
        if (parts.length !== 3 || parts[0] !== s.stage || parts[1] !== r.id || !NAME.test(parts[2])) bad(`${label}: the address must be ${s.stage}/${r.id}/<name>, as the stage and round it sits in`);
        else if (addresses.has(v.address)) bad(`${label}: the address is used twice`);
        addresses.set(v.address, { v, label });
      }
    }
  }
  let videos = 0, chapters = 0;
  const chapterIdsOf = (v) => (v.cutOf !== undefined ? arr(v.chapterIds) : arr(v.chapters).map((c) => c.id));
  for (const [address, { v, label }] of addresses) {
    videos++;
    if (v.cutOf === undefined) {
      if (v.chapterIds !== undefined) bad(`${label}: chapterIds belongs to a cut (a video with cutOf), not to a recording`);
      for (const [f, why] of [["src", "its file"], ["sheet", "its sheet of stills"], ["chapters", "its chapters"]]) if (v[f] === undefined) bad(`${label}: a recording needs ${f}, ${why}`);
      if (Array.isArray(v.chapters) && !v.chapters.length) bad(`${label}: a recording needs at least one chapter`);
    } else {
      for (const f of ["src", "chapters", "sheet"]) if (v[f] !== undefined) bad(`${label}: a cut has no file, chapters or sheet of its own, so it cannot have ${f}`);
      const from = addresses.get(v.cutOf);
      if (!from || from.v.cutOf !== undefined) bad(`${label}: cutOf ${v.cutOf} is not a recording of this list`);
      else for (const id of arr(v.chapterIds)) if (!chapterIdsOf(from.v).includes(id)) bad(`${label}: chapter ${id} is not a chapter of ${v.cutOf}`);
      if (v.chapterIds === undefined) bad(`${label}: a cut needs chapterIds, the chapters it plays`);
    }
    const seen = new Set();
    for (const c of arr(v.chapters)) {
      chapters++;
      const cl = `${label} chapter ${c.id}`;
      if (seen.has(c.id)) bad(`${cl}: the id is used twice in this video`);
      seen.add(c.id);
      if (c.endSec !== undefined && c.endSec <= c.startSec) bad(`${cl}: ends at ${c.endSec} s, not after it starts at ${c.startSec} s`);
      if (c.kind === "page" && !(isObj(c.figma) && c.figma.frame)) bad(`${cl}: a page chapter needs its Figma frame (figma.frame is missing)`);
      for (const [i, o] of arr(c.compare).entries()) {
        const ol = labelOf("compare", o, i, cl), kinds = ["picture", "clip", "youtube"].filter((k) => o[k] !== undefined);
        if (kinds.length !== 1) bad(`${ol}: needs exactly one of picture, clip and youtube, not ${kinds.length ? kinds.join(" and ") : "none"}`);
        if (isObj(o.youtube) && typeof o.youtube.id === "string" && !YOUTUBE_ID.test(o.youtube.id)) bad(`${ol}: youtube id '${o.youtube.id}' must be 11 letters, digits, - or _`);
      }
    }
  }
  const taskIds = new Set();
  for (const t of arr(list.tasks)) {
    const tl = `task ${t.id}`, from = t.video === undefined ? null : addresses.get(t.video);
    if (taskIds.has(t.id)) bad(`${tl}: the id is used twice`);
    taskIds.add(t.id);
    if (t.video !== undefined && !from) bad(`${tl}: video ${t.video} is not a video of this list`);
    if (t.chapter !== undefined && t.video === undefined) bad(`${tl}: chapter ${t.chapter} needs a video`);
    else if (t.chapter !== undefined && from && !chapterIdsOf(from.v).includes(t.chapter)) bad(`${tl}: chapter ${t.chapter} is not a chapter of ${t.video}`);
  }
  return { problems, list, root, files, videos, chapters };
}

/** "1 video, 3 chapters" */
export const hubSummary = (r) => `${r.videos} video${r.videos === 1 ? "" : "s"}, ${r.chapters} chapter${r.chapters === 1 ? "" : "s"}`;

/** Whether `abs` is inside the plan's folder `root`, both read as the disk spells them (links followed, the case it stores):
 *  the one decision for a file read as the plan's own and for a video `add` lists where it is. Throws when either is not there. */
export const inside = (root, abs) => realpathSync.native(abs).startsWith(realpathSync.native(root) + sep);

/** Why the file at `rel` under `root` cannot be read as the plan's own, or "": it is not there, not a file, or a link leads out. */
export function fileFault(root, rel) {
  const abs = resolve(root, rel);
  let st;
  try { st = statSync(abs); } catch { return "is not there"; }
  if (!st.isFile()) return "is not a file";
  try { if (!inside(root, abs)) return "is a link that leads out of the list's folder"; } catch { return "is not there"; }
  return "";
}

/** The problems of the files a read list names: every one that is not there. `except` keeps back the kinds `add` writes. */
export function missingFiles(read, { except = false } = {}) {
  const out = [];
  for (const f of read.files) {
    if (except && f.write) continue;
    const why = fileFault(read.root, f.rel);
    if (why) out.push(`${f.label}: the ${f.what} ${f.rel} ${why}`);
  }
  return out;
}

/** Why `rel` under `root` may not be written, or "": any link on its way (to a place outside the folder) is refused. */
export function writeFault(root, rel) {
  const why = pathFault(rel);
  if (why) return why;
  let at = resolve(root);
  for (const part of posix.normalize(rel).split("/")) {
    at = resolve(at, part);
    try { if (lstatSync(at).isSymbolicLink()) return "goes through a link"; } catch { break; }
  }
  return "";
}
