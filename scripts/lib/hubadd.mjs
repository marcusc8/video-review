// `video-review add`: the one writer of a plan's list (references/list-format.md). It adds one recording
// (its file copied to its address unless it is in the plan's folder already, and that recording's stills cut) or one cut of
// a recording, and changes nothing else in the list but the state of the round its new round replaces and updatedAt. The new
// list is written beside hub.json and read by the one reader (readHub, missingFiles) before it is renamed over hub.json, and
// only while hub.json still holds the bytes this run read. On a failure, and on an exit through SIGTERM or SIGINT, the run
// takes back the files it wrote and the folders it made (a folder only while it is empty, so another take's files stay).
// A SIGKILL or a power cut skips that, and can leave files the list does not name: .hub.json.<pid>.<hex>.tmp beside the
// list, the copy at videos/<address>.<ext>, .<name>.<ext>.<pid>.<hex>.tmp beside it or both, stills under videos/<address>/ and
// videos/<address>-sheet.png. Remove them before taking that address again.
import { readFileSync, existsSync, statSync, realpathSync, mkdirSync, copyFileSync, linkSync, unlinkSync, openSync, closeSync, renameSync, rmSync, rmdirSync, constants } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";
import { readHub, missingFiles, writeFault, inside, STAGES } from "./hub.mjs";
import { cutStills } from "./stills.mjs";
import { writeAtomic } from "./atomic.mjs";

/** A chapter's kind when the chapters file gives none. Never `page`: a page needs its Figma frame, which a recorder does not know. */
const CHAPTER_KIND = { reference: "reference", design: "flow", proof: "check", live: "check" };
/** Rewrites a list in the form add writes back: one space of indent, no newline at the end (the hand-made lists' form). */
const REWRITE = `node -e 'const fs=require("fs"),f=process.argv[1];fs.writeFileSync(f,JSON.stringify(JSON.parse(fs.readFileSync(f,"utf8")),null,1))'`;
/** What a refusal says after a path the run would write when a file is there already (another run's, or a stopped run's). */
const THERE = "is already there, and add writes no file over another (when no entry of the list names it, a stopped run left it: remove it and run add again)";
const isObj = (x) => x && typeof x === "object" && !Array.isArray(x);
const ymd = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
/** The day and time a file was last written, on this computer's clock: "2026-12-16T20:28". */
const writtenAt = (st) => `${ymd(st.mtime)}T${[st.mtime.getHours(), st.mtime.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":")}`;
/** The folders on the way to `rel` under `root` that are not there yet. */
function missingFolders(root, rel) {
  const out = [];
  let at = root;
  for (const part of rel.split("/").slice(0, -1)) { at = join(at, part); if (!existsSync(at)) out.push(at); }
  return out;
}
/** Gives the file at `part` the name `to` only while no file has that name (false when one does), and puts `to` in `wrote`
 *  as soon as it is this run's: a hard link, then `part` removed. A disk that refuses hard links (exFAT and FAT answer
 *  ENOTSUP) has the name claimed by an exclusive create and `part` renamed over the claim. */
function claim(part, to, wrote) {
  try { linkSync(part, to); }
  catch (e) {
    if (e.code === "EEXIST") return false;
    try { closeSync(openSync(to, "wx")); } catch (f) { if (f.code === "EEXIST") return false; throw f; }
    wrote.push(to);
    renameSync(part, to);
    return true;
  }
  wrote.push(to);
  unlinkSync(part);
  return true;
}

/** Adds a recording (`video`, `chapters`) or a cut (`cutOf`) at `address` to the list at `file`. Returns { problems, added };
 *  when there are problems (each a line of the refusal) the list and its folder are as they were. */
export async function addToHub({ playwright, file, address, video, chapters, kind, label, date, title, cutOf }) {
  file = resolve(file);
  const root = dirname(file), today = ymd(new Date());
  let list, bytes = null, text, indent = " ", eol = "";   // a new list is written as the hand-made ones are: one space, no newline at the end
  if (existsSync(file)) {
    const read = readHub(file);
    const refused = read.problems.length ? read.problems : missingFiles(read);   // check's lines
    if (refused.length) return { problems: refused };
    bytes = readFileSync(file);
    text = bytes.toString("utf8");
    indent = (/\n([ \t]*)/.exec(text) || [, ""])[1];
    eol = text.endsWith("\n") ? "\n" : "";
    if (JSON.stringify(read.list, null, indent) + eol !== text) return { problems: [`the list ${file} would not come back byte for byte from add, which writes JSON as JavaScript's JSON.stringify does with the list's own indent; rewrite it once in that form: ${REWRITE} '${file.replaceAll("'", "'\\''")}'`] };
    list = read.list;
    list.updatedAt = today;
  } else {
    if (!title && cutOf === undefined) return { problems: [`there is no list at ${file} yet: a new list needs --title`] };
    list = { plan: basename(root), title, updatedAt: today, stages: [] };
  }

  const [stage, round, name, ...more] = address.split("/");
  if (!name || more.length) return { problems: [`the address ${address} must be <stage>/<round>/<name>`] };
  const all = list.stages.flatMap((s) => s.rounds.flatMap((r) => (r.videos ?? []).map((v) => ({ v, r }))));
  if (all.some((x) => x.v.address === address)) return { problems: [`${address} is already in the list: a take is never written over (record it under another name or round)`] };

  let entry, src = "", copyFrom = null, writes = [];
  if (cutOf !== undefined) {
    const from = all.find((x) => x.v.address === cutOf && x.v.cutOf === undefined);
    if (!from) return { problems: [`${address}: ${cutOf} is not a recording of this list, so there is nothing to cut from it`] };
    const chapterIds = from.v.chapters.filter((c) => c.rev?.changed === true).map((c) => c.id);
    if (!chapterIds.length) return { problems: [`${address}: no chapter of ${cutOf} has changed (rev.changed true), so there is nothing to cut`] };
    from.r.videos.push((entry = { address, kind: "changes", cutOf, chapterIds }));
  } else {
    let real, cs;
    try { real = realpathSync.native(video); } catch { return { problems: [`${address}: the video ${video} is not there`] }; }
    if (inside(root, real)) src = relative(realpathSync.native(root), real).split(sep).join("/");   // listed where it is, never moved
    else { src = `videos/${address}${extname(real).toLowerCase() || ".webm"}`; copyFrom = real; }
    try { cs = JSON.parse(readFileSync(chapters, "utf8")); } catch (e) { return { problems: [`${address}: the chapters file ${chapters} cannot be read as JSON: ${e.message}`] }; }
    if (isObj(cs)) cs = cs.chapters;
    if (!Array.isArray(cs) || !cs.every(isObj)) return { problems: [`${address}: the chapters file ${chapters} must be a list of chapters, or {"chapters": [...]}`] };
    const at = `videos/${address}`, own = [];
    const chs = cs.map(({ row, still, rev, compare, ...c }) => {
      for (const [k, x] of [["still", still], ["rev", rev], ["compare", compare]]) if (x !== undefined) own.push(`${address} chapter ${c.id}: the chapters file gives ${k}, which a recorder does not write (${k === "still" ? "add cuts each still at its own path" : "write it in hub.json afterwards"})`);
      const ch = { id: c.id, kind: c.kind ?? CHAPTER_KIND[stage], title: c.title, startSec: c.startSec, endSec: c.endSec, still: `${at}/${c.id}.png`, ...c };
      if (row !== undefined && ch.card === undefined) ch.card = row;
      return ch;
    });
    if (own.length) return { problems: own };
    const st = statSync(real), written = writtenAt(st);
    entry = { address, kind: kind ?? stage, src, sheet: `${at}-sheet.png`, durationSec: chs.at(-1)?.endSec, sizeBytes: st.size, recordedAt: date === undefined || written.startsWith(date) ? written : date, chapters: chs };
    writes = [...(copyFrom ? [src] : []), ...chs.map((c) => c.still), entry.sheet];
    let s = list.stages.find((x) => x.stage === stage);
    if (!s) {   // a new stage takes its place in the format's order, the order the player lists the videos in
      const later = list.stages.findIndex((x) => STAGES.indexOf(x.stage) > STAGES.indexOf(stage));
      list.stages.splice(later < 0 ? list.stages.length : later, 0, (s = { stage, rounds: [] }));
    }
    const r = s.rounds.find((x) => x.id === round);
    if (r) (r.videos ??= []).push(entry);   // a round that is there keeps its state, label and date
    else {
      const was = s.rounds.find((x) => x.state === "latest");
      if (was) was.state = "replaced";
      s.rounds.push({ id: round, label, date: date ?? today, state: "latest", replaces: was?.id, videos: [entry] });
    }
  }

  // What this run wrote and the folders it made, taken back on a failure and on an exit (finish() exits without unwinding
  // this function, so the finally below would not run): only these files, and a folder only while it is empty.
  const tmp = join(root, `.${basename(file)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  const wrote = [tmp], made = [];
  const takeBack = () => {
    for (const f of wrote.splice(0)) rmSync(f, { force: true });
    for (const d of made.splice(0).sort((a, b) => b.length - a.length)) { try { rmdirSync(d); } catch { /* not empty, or not made */ } }
  };
  process.on("exit", takeBack);
  try {
    writeAtomic(tmp, JSON.stringify(list, null, indent) + eol);
    let read = readHub(tmp);   // the one reader, before any file is copied or cut
    if (read.problems.length) return { problems: read.problems };
    for (const rel of writes) {
      const why = existsSync(join(root, rel)) ? THERE : writeFault(root, rel);
      if (why) return { problems: [`${address}: ${rel} ${why}`] };
    }
    made.push(...new Set(writes.flatMap((rel) => missingFolders(root, rel))));
    // Each file is made only where none is, and is this run's once it is made: of two runs at one address that both passed the
    // check above, the second to make a file finds the first's there and is refused, taking back only its own.
    if (copyFrom) {   // under a temporary name, then given the final name: the folder is synced, and a half-written file never has the final name
      const to = join(root, src), part = join(dirname(to), `.${basename(to)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
      mkdirSync(dirname(to), { recursive: true });
      wrote.push(part);
      copyFileSync(copyFrom, part, constants.COPYFILE_EXCL);
      if (!claim(part, to, wrote)) return { problems: [`${address}: ${src} ${THERE}`] };
    }
    if (cutOf === undefined) {
      const cut = await cutStills({ playwright, file: tmp, only: address, wrote, taken: THERE });
      if (cut.problems.length) return { problems: cut.problems };
    }
    read = readHub(tmp);
    const after = read.problems.length ? read.problems : missingFiles(read);
    if (after.length) return { problems: after };
    let now = null;   // another writer, or the sync, may have written the list since this run read it
    try { now = readFileSync(file); } catch (e) { if (e.code !== "ENOENT") throw e; }
    if (bytes === null ? now !== null : !now?.equals(bytes)) return { problems: [`the list ${file} ${bytes === null ? "appeared" : "changed"} while add ran (another writer or the sync got there first); nothing was added: run add again`] };
    renameSync(tmp, file);
    wrote.length = 0; made.length = 0;
    return { problems: [], added: entry };
  } finally {
    takeBack();
    process.off("exit", takeBack);
  }
}
