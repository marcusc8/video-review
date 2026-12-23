// The review page: a small server on 127.0.0.1 that shows the list in the player and keeps what the reviewer says
// (feedback.mjs says where). It serves the files the list names, the player and the kept pictures, and nothing else.
import http from "node:http";
import { createReadStream, writeFileSync, statSync, mkdirSync, rmSync } from "node:fs";
import { dirname, extname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readHub, fileFault } from "./hub.mjs";
import { dirOf, newId, VERDICT, readRecords, writeRecords, readReplies, readServer, videosOf } from "./feedback.mjs";
import { writeAtomic } from "./atomic.mjs";
import { client } from "./client.mjs";

const PLAYER = join(dirname(fileURLToPath(import.meta.url)), "..", "player");
const TYPES = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".webm": "video/webm", ".mp4": "video/mp4", ".mov": "video/quicktime" };
const MB = 1024 * 1024, MAX_BODY = 30 * MB, MAX_WORDS = 10000, MAX_PICTURES = 4;
/** A value safe inside a script element: no tag can close it. */
const inline = (x) => JSON.stringify(x).replace(/</g, "\\x3c");
class Refusal extends Error { constructor(code, message) { super(message); this.code = code; } }
const refuse = (code, message) => { throw new Refusal(code, message); };

/** A picture's kind by its first bytes: the name and type a browser sends are not trusted. */
function pictureKind(b) {
  if (b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "png";
  if (b.subarray(0, 3).toString("hex") === "ffd8ff") return "jpg";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  return "";
}

async function bodyOf(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size <= MAX_BODY) chunks.push(c); }   // past the limit it is read and dropped, so the refusal is heard
  if (size > MAX_BODY) refuse(413, "The request is over 30 MB.");
  try { return await new Request("http://x.invalid/", { method: "POST", headers: { "content-type": req.headers["content-type"] ?? "" }, body: Buffer.concat(chunks) }).formData(); }
  catch { refuse(400, "The form could not be read."); }
}
const text = (form, k) => { const v = form.get(k); return typeof v === "string" ? v : ""; };
const whole = (form, k, max, what) => { const s = text(form, k); if (!/^[0-9]{1,6}$/.test(s) || Number(s) > max) refuse(400, `${what} '${s.slice(0, 20)}' is outside 0 to ${max}.`); return Number(s); };
function wordsOf(form) { const w = text(form, "words").trimEnd(); if (w.length > MAX_WORDS) refuse(400, `The words are over ${MAX_WORDS} characters.`); return w; }

function sendFile(req, res, abs) {
  const size = statSync(abs).size, head = { "content-type": TYPES[extname(abs).toLowerCase()] ?? "application/octet-stream", "accept-ranges": "bytes", "cache-control": "no-cache", "x-content-type-options": "nosniff" };
  const m = /^bytes=([0-9]*)-([0-9]*)$/.exec(req.headers.range ?? "");   // a video can only be moved through when ranges are answered
  let start = 0, end = size - 1;
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); } else start = Math.max(0, size - Number(m[2]));
    if (start > end) { res.writeHead(416, { "content-range": `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...head, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
  } else res.writeHead(200, { ...head, "content-length": size });
  createReadStream(abs, { start, end }).on("error", () => res.destroy()).pipe(res);
}

/** Starts the page for `list`; resolves to { url, close }. The caller has checked the list. */
export async function serve(list, wantPort) {
  list = resolve(list);
  const dir = dirOf(list);
  let port;
  const waiting = (rs) => rs.filter((r) => !r.sentAt).length;
  const stateOf = (r) => (r.sentAt ? "sent" : "waiting");
  const read = () => { const r = readHub(list); if (r.problems.length) refuse(500, `The list cannot be shown: ${r.problems[0]}`); return r; };
  /** Changes when a video was added or the agent replied, so an open page can say so. */
  const stamp = () => [list, join(dir, "replies.jsonl")].map((f) => { try { const s = statSync(f); return `${s.mtimeMs}-${s.size}`; } catch { return "0"; } }).join(".");

  function page() {
    const mark = stamp(), { list: hub } = read(), rs = readRecords(list), answers = readReplies(list);
    const href = (o, k) => { if (o && o[k]) o[k] = "/file/" + posix.normalize(o[k]).split("/").map(encodeURIComponent).join("/"); };
    for (const s of hub.stages) for (const r of s.rounds) for (const v of r.videos ?? []) {
      for (const k of ["src", "poster", "sheet"]) href(v, k);
      for (const c of v.chapters ?? []) { href(c, "still"); for (const o of c.compare ?? []) { href(o, "picture"); href(o.clip, "src"); href(o.youtube, "still"); } }
    }
    const verdicts = new Map(rs.filter((r) => r.kind === "verdict").map((r) => [`${r.address} ${r.chapter}`, r]));   // the newest of each chapter
    const cfg = {
      waiting: waiting(rs), stamp: mark, verdictWords: { works: VERDICT.works, notRight: VERDICT["not-right"] },
      verdicts: [...verdicts.values()].filter((r) => r.value).map((r) => ({ address: r.address, chapter: r.chapter, value: r.value, id: r.id, state: stateOf(r) })),
      comments: rs.filter((r) => r.kind === "comment").map((c) => ({
        address: c.address, id: c.id, comment: c.n, second: c.second, spot: { x: c.x, y: c.y }, chapter: c.chapter, words: c.words, state: stateOf(c),
        pictures: c.pictures.map((p) => ({ url: `/kept/${p.file}`, name: p.name })),
        replies: [...rs.filter((r) => r.kind === "reply" && r.to === c.id), ...answers.filter((a) => a.to === c.id).map((a) => ({ at: a.at, words: `Agent: ${a.words}` }))]
          .sort((a, b) => a.at.localeCompare(b.at)).map((r) => ({ words: r.words })),
      })),
    };
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${hub.title.replace(/[<&>]/g, " ")}</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/player/hub-player.css"></head>
<body><div id="app"></div><script src="/player/hub-player.js"></script>
<script>hubPlayer(document.getElementById("app"), ${inline(hub)}, undefined, (${client})(${inline(cfg)}));</script></body></html>`;
  }

  /** One change to the kept records. It runs without a pause from its read to its write, so two requests never interleave. */
  const change = (fn) => { const out = fn(readRecords(list)); writeRecords(list, out.records); return { ...out.answer, waiting: waiting(out.records) }; };
  const find = (rs, id) => rs.find((r) => r.id === id && r.kind === "comment") ?? refuse(404, "That comment is not kept here.");
  const now = () => new Date().toISOString();
  const hasChapter = (address, chapter) => videosOf(read().list).get(address)?.chapters.some((c) => c.id === chapter) || refuse(404, `${address.slice(0, 80)} has no chapter '${chapter.slice(0, 40)}' in the list.`);

  const ROUTES = {
    async comment(form) {
      const address = text(form, "address"), chapter = text(form, "chapter");
      hasChapter(address, chapter);
      const rec = { id: newId(), kind: "comment", address, n: whole(form, "n", 100000, "The number"), second: whole(form, "second", 360000, "The second"), chapter, x: whole(form, "x", 100, "The place across"), y: whole(form, "y", 100, "The place down"), words: wordsOf(form), pictures: [], at: now() };
      const files = form.getAll("picture").filter((f) => typeof f !== "string"), kept = [];
      if (files.length > MAX_PICTURES) refuse(400, `A comment takes ${MAX_PICTURES} pictures at most.`);
      if (!rec.words.trim() && !files.length) refuse(400, "A comment needs words or a picture.");
      for (const f of files) {
        const b = Buffer.from(await f.arrayBuffer()), kind = pictureKind(b) || refuse(400, `${f.name.slice(0, 80)} is not a PNG, JPEG or WebP picture.`);
        kept.push(b); rec.pictures.push({ file: `${rec.id}-${kept.length}.${kind}`, name: f.name.slice(0, 120) });
      }
      if (kept.length) mkdirSync(join(dir, "pictures"), { recursive: true });
      kept.forEach((b, i) => writeFileSync(join(dir, "pictures", rec.pictures[i].file), b, { flag: "wx" }));
      return change((rs) => ({ records: [...rs, rec], answer: { id: rec.id, state: "waiting" } }));
    },
    reply: (form) => change((rs) => {
      const c = find(rs, text(form, "id")), words = wordsOf(form);
      if (!words.trim()) refuse(400, "A reply needs words.");
      return { records: [...rs, { id: newId(), kind: "reply", to: c.id, address: c.address, words, at: now() }], answer: { state: "waiting" } };
    }),
    edit: (form) => change((rs) => {
      const c = find(rs, text(form, "id")), words = wordsOf(form);
      if (c.sentAt) refuse(409, "That comment was already sent: reply to it, or delete it to take it back.");
      if (!words.trim() && !c.pictures.length) refuse(400, "A comment needs words or a picture.");
      return { records: rs.map((r) => (r === c ? { ...c, words } : r)), answer: { state: "waiting" } };
    }),
    // A comment that waits goes with its replies. One already sent goes too, and a line taking it back waits in its place.
    delete: (form) => change((rs) => {
      const c = find(rs, text(form, "id")), records = rs.filter((r) => r !== c && !(r.kind === "reply" && r.to === c.id));
      if (c.sentAt) records.push({ id: newId(), kind: "withdrawal", to: c.id, n: c.n, address: c.address, second: c.second, words: c.words.replace(/[\s]+/g, " ").slice(0, 80), at: now() });
      for (const p of c.pictures) rmSync(join(dir, "pictures", p.file), { force: true });
      return { records, answer: { withdrawn: Boolean(c.sentAt) } };
    }),
    // One verdict a chapter waits at most, and saying again what was last sent leaves nothing to send.
    verdict: (form) => change((rs) => {
      const address = text(form, "address"), chapter = text(form, "chapter"), value = text(form, "value");
      hasChapter(address, chapter);
      if (value && !Object.hasOwn(VERDICT, value)) refuse(400, "A verdict is works, not-right or nothing.");
      const mine = (r) => r.kind === "verdict" && r.address === address && r.chapter === chapter;
      const records = rs.filter((r) => !mine(r) || r.sentAt), told = records.findLast(mine), was = told?.value ?? "";
      if (value === was) return { records, answer: { id: told?.id ?? "", state: "sent" } };
      const rec = { id: newId(), kind: "verdict", address, chapter, value, was, at: now() };
      return { records: [...records, rec], answer: { id: rec.id, state: "waiting" } };
    }),
    send: () => change((rs) => { const at = now(); return { records: rs.map((r) => (r.sentAt ? r : { ...r, sentAt: at })), answer: { sent: rs.filter((r) => !r.sentAt).map((r) => r.id) } }; }),
  };

  async function route(req, res) {
    // Only this page may read or write here. The Host check also stops another site's name pointed at 127.0.0.1.
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) refuse(403, "This page is served to this computer only.");
    const path = new URL(req.url, "http://x.invalid").pathname, json = (v) => { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(v)); };
    if (path.startsWith("/api/")) {
      const act = path.slice(5);
      if (!Object.hasOwn(ROUTES, act)) refuse(404, "No such address.");
      if (req.method !== "POST") refuse(405, "This address takes POST only.");
      if (req.headers.origin !== `http://${req.headers.host}`) refuse(403, "Comments are taken only from the review page itself.");
      return json(await ROUTES[act](await bodyOf(req)));
    }
    if (path === "/") { const html = page(); res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "SAMEORIGIN" }); return res.end(html); }
    if (path === "/stamp") return json({ list, stamp: stamp() });
    if (path === "/player/hub-player.js" || path === "/player/hub-player.css") return sendFile(req, res, join(PLAYER, path.slice(8)));
    if (path.startsWith("/kept/") && readRecords(list).some((r) => r.pictures?.some((p) => p.file === path.slice(6)))) return sendFile(req, res, join(dir, "pictures", path.slice(6)));
    if (path.startsWith("/file/")) {
      let rel = "";
      try { rel = decodeURIComponent(path.slice(6)); } catch { /* not found, below */ }
      const r = read();
      if (r.files.some((f) => posix.normalize(f.rel) === rel) && !fileFault(r.root, rel)) return sendFile(req, res, join(r.root, rel));
    }
    refuse(404, "Not found.");
  }

  const server = http.createServer((req, res) => route(req, res).catch((e) => {
    const said = e instanceof Refusal;
    if (!said) console.error(`video-review: ${e.stack}`);
    if (res.headersSent) return res.destroy();
    res.writeHead(said ? e.code : 500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: said ? e.message : "The page could not keep it: the server's output says why." }));
    req.resume();
  }));
  const listen = (p) => new Promise((ok, no) => { server.once("error", no); server.listen(p, "127.0.0.1", () => { server.off("error", no); ok(server.address().port); }); });
  // The port of last time first, so a tab left open goes on working after a restart.
  for (const p of wantPort !== undefined ? [wantPort] : [readServer(list)?.port, 4750, 4751, 4752, 4753, 4754, 0].filter((x) => x !== undefined)) {
    try { port = await listen(p); break; } catch (e) { if (e.code !== "EADDRINUSE" || p === wantPort) throw e; }
  }
  mkdirSync(dir, { recursive: true });
  writeAtomic(join(dir, "server.json"), JSON.stringify({ port }));
  return { url: `http://127.0.0.1:${port}/`, close: () => { server.closeAllConnections(); return new Promise((ok) => server.close(ok)); } };
}

/** The address of the page already running for `list`, or "". */
export async function runningAt(list) {
  const s = readServer(list);
  if (!s) return "";
  const url = `http://127.0.0.1:${s.port}/`;
  try { const r = await fetch(url + "stamp", { signal: AbortSignal.timeout(3000) }); return r.ok && (await r.json()).list === resolve(list) ? url : ""; } catch { return ""; }
}
