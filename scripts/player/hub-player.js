/* hub-player.js: the Watch hub's player. One classic script, one global: hubPlayer(element, list, address, host)
 * (references/hub-player.md). It draws the video with its own bar, chapter list and Details, and nothing else loads with it
 * but hub-player.css. Every hook is a data-hp attribute, so a test or a later part (comments, references) finds a part by name.
 *
 * Two rules hold for every value of the list, whoever hands it over: it is drawn as text (textContent, never markup), and it
 * becomes a link only when it is an https address, so a list that never met the checker cannot run code in the page.
 */
(function () {
  "use strict";

  var SPEEDS = [1, 1.25, 1.5, 2, 3];
  var SKIP = 5;
  var LEAP = 10;               // seconds: the J and L keys
  var FAST = 2, HELD = 300;    // the speed while Space is held, and how long (ms) a press lasts before it is a hold
  var YT = "https://www.youtube-nocookie.com";   // YouTube's player without its cookies: the frame's origin, and the only origin heard
  var YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;        // as the checker's (tools/lib/hub.mjs): nothing else becomes a frame or a link
  /** The chapter lane's word for each kind of video (the design plan's frames: a design walk's chapters are its pages). */
  var KIND_WORD = { design: "Pages", reference: "Screens", changes: "Notes", proof: "Checks", live: "Checks" };
  /** A video's own name, by its kind, and one of its chapters' (the About block: `Design walk · Round 3`, `14 pages`). */
  var KIND_TITLE = { design: "Design walk", reference: "Reference", changes: "Changes", proof: "Build proof", live: "Live check" };
  var CHAPTER_WORD = { design: "page", reference: "screen", changes: "note", proof: "check", live: "check" };
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  /* ---- small helpers ---- */
  function h(tag, hp, kids, attrs) {
    var e = document.createElement(tag);
    if (hp) e.setAttribute("data-hp", hp);
    for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
    [].concat(kids === undefined ? [] : kids).forEach(function (x) { if (x != null && x !== false) e.appendChild(typeof x === "object" ? x : document.createTextNode(String(x))); });
    return e;
  }
  function mmss(s) { s = Math.max(0, Math.floor((+s || 0) + 1e-6)); return Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2); }
  function clamp(x, a, b) { return Math.min(b, Math.max(a, x)); }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  /** `14 Dec 2026` for a date the list writes as 2026-12-14, `14 Dec 2026, 20:28` (the reader's clock) when a time follows it; any other words as they are. */
  function dayWords(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2})?(?!\d)/.exec(str(s)), d = m && m[4] ? new Date(s) : null;
    if (d && !isNaN(d)) return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear() + ", " + ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
    return m && MONTHS[+m[2] - 1] ? +m[3] + " " + MONTHS[+m[2] - 1] + " " + m[1] : str(s);
  }
  function str(x) { return typeof x === "string" ? x : ""; }
  function list_(v) { return Array.isArray(v) ? v.filter(function (o) { return o && typeof o === "object"; }) : []; }
  /** An address the page may link to: https only, and nothing that could close an attribute. */
  function safe(u) {
    if (typeof u !== "string" || /["'<>\s\\\u0000-\u001f\u007f]/.test(u)) return false;
    try { return new URL(u).protocol === "https:"; } catch (e) { return false; }
  }
  /** A reference's source: its host and ↗ as a link to the whole address when that is safe, else the words alone. */
  function sourceLink(url, hp) { return safe(url) ? link(new URL(url).host + " ↗", url, hp) : h("span", hp, str(url)); }
  /** The second a YouTube reference starts at, whole, or null when the list gives none that can be one. */
  function ytSecond(yt) { return typeof yt.t === "number" && yt.t >= 0 && isFinite(yt.t) ? Math.floor(yt.t) : null; }
  /** A link when the address is safe, else the words alone. */
  function link(text, url, hp) {
    if (!safe(url)) return h("span", hp, text);
    var a = h("a", hp, text, { href: url, target: "_blank", rel: "noopener noreferrer" });
    return a;
  }
  function fileUrl(rel) { try { return new URL(rel, location.href).href; } catch (e) { return ""; } }
  function cssUrl(rel) { return 'url("' + fileUrl(rel).replace(/["\\\n\r]/g, encodeURIComponent) + '")'; }
  function btn(hp, text, attrs) { var b = h("button", hp, text, attrs); b.type = "button"; return b; }

  /** The tag of a chapter's round: outlined when the chapter changed in it, grey when it did not. */
  function tag(c) {
    var r = c.rev && str(c.rev.round);
    if (!r) return null;
    return h("span", "tag", r, { "data-round": r, "data-changed": c.rev.changed === true ? "true" : "false" });
  }
  /** A picture of chapter i cut out of the video's one sheet (a sheet holds every still in a row, in chapter order). */
  function tile(hp, sheet, i, n) {
    var t = h("div", hp);
    if (sheet) { t.style.backgroundImage = cssUrl(sheet); t.style.backgroundSize = n * 100 + "% 100%"; }
    return toTile(t, i, n);
  }
  function toTile(t, i, n) { t.setAttribute("data-tile", String(i)); t.style.backgroundPosition = (n > 1 ? (i / (n - 1)) * 100 : 0) + "% 0"; return t; }

  /* ---- the list ---- */
  function indexList(list) {
    var map = Object.create(null), order = [];   // no inherited member (toString, __proto__) is ever a video
    ((list && list.stages) || []).forEach(function (s) {
      ((s && s.rounds) || []).forEach(function (r) {
        ((r && r.videos) || []).forEach(function (v) { if (v && typeof v.address === "string") { map[v.address] = { v: v, round: r, stage: s }; order.push(v.address); } });
      });
    });
    return { map: map, order: order };
  }
  /** The video opened when none is named: the plan's own latest work, not a reference. The first video of the round of the
   *  first stage, not a reference, whose round holds a video, a stage's round being its Latest one (else its last); the list's
   *  first video when no stage has one. The order the videos are listed in does not change. */
  function opening(list, idx) {
    var stages = ((list && list.stages) || []).filter(function (x) { return x && x.stage !== "reference"; });
    for (var i = 0; i < stages.length; i++) {
      var rs = stages[i].rounds || [];
      var r = rs.filter(function (x) { return x && x.state === "latest"; })[0] || rs[rs.length - 1];
      var v = ((r && r.videos) || []).filter(function (x) { return x && typeof x.address === "string"; })[0];
      if (v) return v.address;
    }
    return idx.order[0];
  }
  /** What a video plays: its own file, sheet, length and chapters, or for a cut its recording's with only the chapters it
   *  names. Each chapter keeps its place in the sheet (i) and its end in the recording (end: its endSec, else the recording's
   *  next chapter's start, else null for the video's end), so a cut's chapter ends where the recording's does. */
  function playing(idx, address) {
    var e = idx.map[address], v = e.v, cut = v.cutOf !== undefined, from = cut && idx.map[v.cutOf] ? idx.map[v.cutOf].v : v;
    var all = Array.isArray(from.chapters) ? from.chapters : [];
    var chapters = all.map(function (c, i) { return { c: c, i: i }; });
    chapters.sort(function (a, b) { return a.c.startSec - b.c.startSec; });
    chapters.forEach(function (x, k) { x.end = typeof x.c.endSec === "number" ? x.c.endSec : k + 1 < chapters.length ? chapters[k + 1].c.startSec : null; });
    if (cut) chapters = chapters.filter(function (x) { return (v.chapterIds || []).indexOf(x.c.id) >= 0; });
    return { address: address, v: v, cut: cut, round: e.round, stage: e.stage, src: str(from.src), sheet: str(from.sheet), dur: from.durationSec, n: all.length, chapters: chapters };
  }

  /* ---- the address ---- */
  function readAddress() {
    var o = {};
    String(location.hash).replace(/^#/, "").split("&").forEach(function (p) {
      var i = p.indexOf("=");
      if (i > 0) try { o[p.slice(0, i)] = decodeURIComponent(p.slice(i + 1)); } catch (e) { /* a part that does not decode is no part */ }
    });
    return o;
  }
  function addressOf(v, c, details) {
    return "#v=" + encodeURIComponent(v).replace(/%2F/g, "/") + (c ? "&c=" + encodeURIComponent(c) : "") + (details ? "&view=details" : "");
  }

  window.hubPlayer = function hubPlayer(element, list, address, host) {
    if (element.__hpOff) element.__hpOff();   // called again on the same element: the last call's listeners and video go first
    host = host || {};
    var lanes = host.laneNames || {};
    var idx = indexList(list);
    var hash = readAddress();
    var first = idx.map[hash.v] ? hash.v : idx.map[address] ? address : opening(list, idx);
    if (!first) { element.textContent = "This list has no video."; return; }
    var old = null;   // the video element on the page: a video that is replaced stops first, so it does not play on unseen
    // The comments of the visit, by video: nothing is saved, so a reload starts with none (request answer 6).
    var notes = Object.create(null), cur = null;
    // The ids a Send of this visit sent, for every video: a video opened later is seeded from the host's comments as they were
    // handed in, which do not know of it (a host may hand a fixed array).
    var sentIds = Object.create(null);
    var takes = typeof host.onComment === "function";
    // What he said of each chapter (Works, Doesn't work), by video and chapter: { value, id, state, pending }. The host keeps it
    // (host.onVerdict), so a host without it gets no buttons.
    var judges = typeof host.onVerdict === "function", verdicts = Object.create(null), vw = host.verdictWords || {};
    var WORD = { "works": str(vw.works) || "Works", "not-right": str(vw.notRight) || "Not right" };
    if (judges) list_(host.verdicts).forEach(function (o) { if (o.value === "works" || o.value === "not-right") verdicts[str(o.address) + " " + str(o.chapter)] = { value: o.value, id: str(o.id), state: o.state }; });
    // What the host keeps of the whole plan and has not sent to the agent (host.waiting, then each answer's own count).
    var waiting = typeof host.waiting === "number" && host.waiting > 0 ? host.waiting : 0;
    var sending = false;   // Send is out with the host: no Send, of this video or another opened meanwhile, sends again
    // The side's two columns, Chapter and Comments, each shown or hidden by its own button over them, for the visit (another
    // video of the plan opens as the last was left). It opens with Chapter alone, at every width: a second column
    // takes the walk's width (on a home with a sidebar a 1920 window's walk came out a quarter smaller), so Comments is his to open.
    var cols = { chapter: true, comments: false };
    var leave = null;   // closes the reference beside the mounted video, so a video that is replaced takes its reference with it
    var asks = 0;       // the id of each YouTube player the page asks, as YouTube's own script numbers its players
    var offs = [];      // the listeners the mounted video put on the window and the document, taken off when another is mounted
    function on(t, type, fn, capture) { t.addEventListener(type, fn, capture); offs.push(function () { t.removeEventListener(type, fn, capture); }); }
    var always = [];    // this call's own listeners on the window, taken off with the mounted video's by another call on the element
    function hear(type, fn, capture) { addEventListener(type, fn, capture); always.push(function () { removeEventListener(type, fn, capture); }); }
    element.__hpOff = function () {
      element.__hpOff = null;
      always.concat(offs.splice(0)).forEach(function (off) { off(); });
      if (leave) leave();
      if (old) { old.pause(); old.removeAttribute("src"); old.load(); }
    };
    // The element that got the focus showing it (:focus-visible, the browser's word for a focus the keyboard brought), read as
    // it gets it: Chromium shows the focus on any focused element once a key is pressed, so a button pressed with the mouse
    // matches :focus-visible by the time its Space is heard, and only the moment it got the focus tells the two apart.
    // The focus coming back to the element it left (the window, the tab or a frame getting the focus again) is not a move:
    // what was said of the element stands.
    // A focus that arrives after a pointer press and before the next key, or the page losing the focus, is the pointer's: a text
    // field matches :focus-visible however it got the focus. The page losing it ends the press's say: the keyboard of another
    // document (Tab from the host page into this frame) may bring the next focus, and its key is never heard here.
    var keyed = null, last = null, pointer = false;
    hear("blur", function (e) { if (e.target === window) pointer = false; });
    hear("focusin", function (e) {
      var t = e.composedPath()[0];
      if (t !== last) keyed = !pointer && t && t.matches && t.matches(":focus-visible") ? t : null;
      last = t;
    }, true);
    // A press of the mouse on what has the focus already moves no focus: it is a pointer press all the same. A press anywhere
    // else takes the focus from it, so the keyboard bringing the focus back to it is a move again.
    hear("pointerdown", function (e) { keyed = null; pointer = true; if (last && !last.contains(e.composedPath()[0])) last = null; }, true);
    /** The player moving the focus itself, in place of `from` (the element that had it, or the one the move stands for): neither
     *  the keyboard's move nor the mouse's, so `to` keeps Space only if `from` had it. It is also `last`, so the focusin a window
     *  coming back sends to it (none is sent while the window is away) says nothing new. Every focus move of the player's goes
     *  through here but the comment box's text field and the bar under its own press (a test reads the source). */
    function pass(to, from, scroll) {
      var was = !!from && keyed === from;
      to.focus({ preventScroll: !scroll });
      keyed = was ? to : null; last = to;
    }
    // One key listener for the page, before every other (capture, on the window): Esc closes what is open, nearest first, and
    // stops there; with nothing open it is let through. In full screen a person's browser keeps Esc for itself: it leaves full
    // screen and never hands the key to the page, so what is open stays open, with its words, and the next Esc closes it. Only
    // a browser that does hand it on (headless Chromium) reaches the last step here, leaving full screen once nothing is open.
    // Space plays and pauses unless a field has it, or a button or a link the keyboard brought the focus to (after
    // a mouse press Space plays and pauses). f puts the walk in full screen and takes it out, unless a field
    // has it or the focus is the host's own.
    hear("keydown", function (e) {
      pointer = false;
      if (!cur || !cur.root.isConnected) return;
      var done = false;
      if (e.key === "Escape" || e.key === "Esc") done = cur.esc() || cur.unfull();
      else if ((e.key === " " || e.key === "Spacebar") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        var t = e.composedPath()[0];
        // Inside the reference pane Space never reaches the walk: on the clip it plays and pauses the clip (request answer 7).
        if (cur.pane && cur.pane.contains(t)) done = e.repeat ? cur.pane.owns(t) : cur.pane.space(t);
        else if (!keepsSpace(t, cur.root, keyed)) done = e.repeat ? cur.watching() || !!spaced : spaceDown();
      } else if ((e.key === "l" || e.key === "L" || e.key === "j" || e.key === "J") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        var on = e.composedPath()[0];   // a reference's clip keeps its own keys
        if (ours(on) && !(cur.pane && cur.pane.owns(on))) done = cur.leap(e.key.toLowerCase() === "l" ? LEAP : -LEAP);
      } else if ((e.key === "f" || e.key === "F") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (ours(e.composedPath()[0])) done = e.repeat || cur.full();
      }
      if (done) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    /** A letter key is the player's: no field has it, and the focus is not the host's own. */
    function ours(t) { return !typing(t) && (cur.root.contains(t) || t === document.body || t === document.documentElement); }
    // Space pressed and let go plays or pauses, as it comes up; held, it plays at FAST until it comes up (as on YouTube),
    // then the speed is the chosen one again and a walk that was paused is paused. The page losing the focus lets go of it:
    // the key coming up is not heard then.
    var spaced = null;   // the press under way: { of: the video on screen, timer, off: ends the hold once it is one }
    function spaceDown() {
      spaceEnd();
      if (!cur.watching()) return false;
      var s = spaced = { of: cur };
      s.timer = setTimeout(function () { if (s.of === cur && cur.watching()) s.off = cur.fast(); }, HELD);
      return true;
    }
    /** Ends the press; true when it was a press and not a hold. */
    function spaceEnd() { var s = spaced; spaced = null; if (!s) return false; clearTimeout(s.timer); if (s.off) s.off(); return !s.off && s.of === cur; }
    hear("keyup", function (e) {
      if (!spaced || e.key !== " " && e.key !== "Spacebar") return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (spaceEnd()) cur.space();
    }, true);
    hear("blur", function (e) { if (e.target === window) spaceEnd(); });
    always.push(spaceEnd);
    mount(first, { c: hash.v === first || !hash.v ? hash.c : "", view: (hash.v === first || !hash.v) && hash.view === "details" ? "details" : "watch" });

    function mount(addr, open) {
      if (old) { old.pause(); old.removeAttribute("src"); old.load(); }
      if (leave) leave();
      offs.splice(0).forEach(function (off) { off(); });
      var P = playing(idx, addr), ch = P.chapters;
      var view = "watch", back = 0, drag = false, want = null, resume = false, rafOn = false;
      var video = h("video", "video", [], { preload: "auto", playsinline: "" });
      var bar = h("div", "bar", [], { tabindex: "0", role: "slider", "aria-label": "Position in the video", "aria-valuemin": "0" });
      // The card's tile is made once, with the rows' tiles, so the page asks for the sheet once (a server may forbid keeping it).
      var cardTile = tile("card-tile", P.sheet, 0, P.n);
      var line = h("div", "line"), hoverLine = h("div", "hover-line", [], { hidden: "" }), cardBox = h("div", "card", [cardTile], { hidden: "" });
      var note = h("p", "note", [], { role: "status" }), time = h("span", "time", "0:00"), length = h("span", "length", "0:00");
      var sideInfo = h("div", "side-info"), sideCard = h("div", "side-chapter", [sideInfo]);   // the comments add their list after sideInfo
      // The side: two columns under their names, the chapter on screen and the comments (the comments add their list to theirs).
      var chapterCol = h("section", "col", [h("h3", "col-head", "Chapter"), sideCard], { "data-col": "chapter", "aria-label": "Chapter" });
      var commentsCol = h("section", "col", [h("h3", "col-head", "Comments")], { "data-col": "comments", "aria-label": "Comments" });
      var side = h("aside", "side", [chapterCol, commentsCol]);
      var playBtn = btn("play", "Play");
      old = video;
      /** The status line: two lines at most beside the strip (the CSS clamps it), every word in its title. */
      function say(words) { note.textContent = words; note.title = words; }

      function len() {
        var d = P.dur;
        if (typeof d === "number" && d > 0) return d;
        if (isFinite(video.duration) && video.duration > 0) return video.duration;
        // A file whose length the browser cannot tell (a recording with no duration written) is as long as its chapters.
        var last = ch[ch.length - 1];
        return last ? (typeof last.c.endSec === "number" ? last.c.endSec : last.c.startSec + 1) : 1;
      }
      function endOf(k) { return ch[k].end != null ? ch[k].end : len(); }
      /** The chapter a second belongs to: the last one that has started, else the first. */
      function at(t) { var k = 0; for (var j = 0; j < ch.length; j++) if (ch[j].c.startSec <= t + 1e-6) k = j; return k; }
      function now() { return video.currentTime || 0; }
      // ponytail: one frame at 25 a second, the recorder's rate; a recording with fewer frames a second has longer frames than this.
      var EDGE = 0.04;
      /** The second up to which a cut plays chapter k: its end when the next of its chapters starts there, else m before it, so
       *  the first frame of a page the cut leaves out is not shown. A chapter whose end the list does not give (the recording's
       *  last) runs to the file's end, where `ended` stops it: len() is for drawing, and may be a guess. */
      function stop(k, m) { var e = ch[k].end, n = ch[k + 1]; return e == null ? Infinity : n && n.c.startSec <= e + 1e-3 ? e : e - m; }
      /** The second a cut plays nearest t in the direction of the move (references/hub-player.md, A cut): t inside one of its
       *  chapters (up to its stop, m before its end, a frame at rest); before the first, its start; in what it leaves out after
       *  chapter k, forward the next chapter's start (or k's stop when none follows), and back as far into k as the move went
       *  into the span, the span counting as no time, never past k's stop; a back landing in k's last frame rests at its stop.
       *  A recording plays every second. */
      function within(t, back, m) {
        if (!P.cut || !ch.length) return t;
        var k = 0;
        for (var j = 1; j < ch.length; j++) if (ch[j].c.startSec <= t + 1e-3) k = j;
        var s = ch[k].c.startSec, e = stop(k, m || EDGE), n = ch[k + 1];
        if (t < s - 1e-3) return s;
        if (t < e) return t;
        if (!back) return n ? n.c.startSec : e;
        var end = endOf(k);
        return Math.max(s, Math.min(stop(k, EDGE), t <= end + 1e-3 ? t : end - (n ? n.c.startSec - t : 0)));
      }
      /** A cut playing on: read once an animation frame (and at each timeupdate, when the page is out of sight), it ends a
       *  chapter a frame times the speed before its end, so playback that runs a frame on stays inside it; past its next
       *  chapter's start it goes on there, and past its last it pauses a frame short of the end. */
      function hold() {
        if (!P.cut || video.paused) return;
        var t = now(), to = within(t, false, EDGE * video.playbackRate);
        if (to === t) return;
        if (to < t) { video.pause(); to = stop(ch.length - 1, EDGE); }
        video.currentTime = to;
      }
      /** The second the page shows: the one asked for while a seek is still on its way, else the video's own. */
      function shown() { return want != null ? want : now(); }

      /* -- the bar -- */
      function place(t) { line.style.left = clamp(t / len(), 0, 1) * 100 + "%"; }
      function sync() {
        var t = shown(), k = at(t);
        if (!drag) place(t);
        time.textContent = mmss(t);
        renderSide(k);
        renderTray(k);
        if (talk) talk.chapter(k);
        rows.forEach(function (r, j) { r.classList.toggle("on", j === k); if (j === k) r.setAttribute("aria-current", "true"); else r.removeAttribute("aria-current"); });
        bar.setAttribute("aria-valuenow", String(Math.floor(t + 1e-6)));
        bar.setAttribute("aria-valuetext", mmss(t) + (ch.length ? ", " + str(ch[k].c.id) + " " + str(ch[k].c.title) : ""));
      }
      /** Everything laid over the video's length, in one place: the length is known only once the file's metadata is read
       *  when the list gives no durationSec, so this runs again then, and the bar, the pointer and the card agree. */
      function layout() {
        segs.forEach(function (s, k) {
          s.style.left = ch[k].c.startSec / len() * 100 + "%"; s.style.width = Math.max(0, endOf(k) - ch[k].c.startSec) / len() * 100 + "%";
        });
        if (video.videoWidth && video.videoHeight) screen.style.setProperty("--hp-ratio", String(video.videoWidth / video.videoHeight));
        length.textContent = mmss(len()); if (aboutLength) aboutLength.textContent = mmss(len());
        bar.setAttribute("aria-valuemax", String(Math.round(len())));
        cardBox.removeAttribute("data-k");
        if (talk) talk.layout();
        fit();
        sync();
      }
      function loop() { if (rafOn) return; rafOn = true; (function tick() { hold(); sync(); if (video.paused && !video.seeking) { rafOn = false; return; } requestAnimationFrame(tick); })(); }
      function timeAt(e) { var r = bar.getBoundingClientRect(); return clamp((e.clientX - r.left) / (r.width || 1), 0, 1) * len(); }
      /** The picture follows the pointer: one seek at a time, and when it lands, the latest second asked for. */
      function seek(t) { want = t; if (!video.seeking) go(); }
      function go() { var t = want; want = null; if (t != null) video.currentTime = t; }
      video.addEventListener("seeked", function () { if (want != null) go(); sync(); });
      /** The card over the bar: the chapter under the pointer, or, on a comment's mark, the comment. */
      function card(e) {
        var t = timeAt(e), k = at(t), m = !drag && e.target.closest && e.target.closest("[data-hp=lane-mark]");
        cardBox.hidden = false; cardBox.toggleAttribute("data-comment", !!m);
        if (m) {
          cardBox.textContent = ""; cardBox.removeAttribute("data-k");
          if (ch.length) cardBox.appendChild(toTile(cardTile, ch[m.__c.k].i, P.n));
          talk.preview(m).forEach(function (el) { cardBox.appendChild(el); });
          var r = m.getBoundingClientRect(); hoverLine.style.left = m.style.left;
          return putCard(r.left + r.width / 2);
        }
        if (!ch.length) { cardBox.textContent = mmss(t); return; }
        var c = ch[k].c;
        var shown = cardBox.firstChild && cardBox.getAttribute("data-k") === String(k);
        if (!shown) {
          cardBox.textContent = ""; cardBox.setAttribute("data-k", k);
          cardBox.appendChild(toTile(cardTile, ch[k].i, P.n));
          cardBox.appendChild(h("div", "card-head", [h("b", "card-id", str(c.id)), tag(c), h("span", "card-title", str(c.title))]));
          cardBox.appendChild(h("div", "card-time", ""));
          cardBox.appendChild(h("div", "card-range", "chapter " + mmss(c.startSec) + " to " + mmss(endOf(k))));
          if (c.rev && c.rev.line) cardBox.appendChild(h("div", "card-line", str(c.rev.line)));
        }
        cardBox.children[2].textContent = mmss(t);
        putCard(e.clientX);
      }
      function putCard(x) {
        var w = cardBox.offsetWidth || 220, b = bar.parentNode.getBoundingClientRect();
        cardBox.style.left = clamp(x - b.left - w / 2, 0, Math.max(0, b.width - w)) + "px";
      }
      bar.addEventListener("pointerdown", function (e) {
        if (e.button !== 0) return;
        e.preventDefault(); bar.focus({ preventScroll: true }); hoverLine.hidden = true;
        drag = true; resume = !video.paused; if (resume) video.pause();
        try { bar.setPointerCapture(e.pointerId); } catch (x) { /* a synthetic pointer has nothing to capture */ }
        var t = within(timeAt(e)); place(t); seek(t); card(e);
      });
      bar.addEventListener("pointermove", function (e) {
        if (drag) { var t = within(timeAt(e)); place(t); seek(t); time.textContent = mmss(t); card(e); }
        else { hoverLine.hidden = false; hoverLine.style.left = timeAt(e) / len() * 100 + "%"; card(e); }
      });
      function release(e) {
        if (!drag) return;
        var t = within(timeAt(e));
        drag = false; place(t); want = t; if (!video.seeking) go();
        var r = bar.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) cardBox.hidden = true;
        if (resume) video.play();
        sync(); write(t);
      }
      bar.addEventListener("pointerup", release);
      bar.addEventListener("pointercancel", release);
      bar.addEventListener("pointerleave", function () { hoverLine.hidden = true; if (!drag) cardBox.hidden = true; });
      // The keyboard moves the same line the pointer does, by the same seek and one address write per key (Space and Esc are
      // left to the page's one key listener).
      bar.addEventListener("keydown", function (e) {
        var d = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[e.key], t;
        if (d !== undefined) t = shown() + d * (e.shiftKey ? SKIP : 1);
        else if (e.key === "Home") t = 0;
        else if (e.key === "End") t = len();
        else return;
        e.preventDefault();
        t = within(clamp(t, 0, len()), d < 0); seek(t); place(t); sync(); write(t);
      });

      /* -- the strip -- */
      function jump(t, back) { seek(within(clamp(t, 0, len()), back)); }
      var rate = {}, speed = 1;   // the speed chosen; a held Space plays at its own over it
      function setRate(r) { video.playbackRate = r; SPEEDS.forEach(function (o) { rate[o].setAttribute("aria-pressed", o === r ? "true" : "false"); }); }
      SPEEDS.forEach(function (r) {
        var b = btn("speed", r + "×", { "data-rate": String(r), "aria-pressed": r === 1 ? "true" : "false" });
        b.addEventListener("click", function () { speed = r; setRate(r); });
        rate[r] = b;
      });
      playBtn.addEventListener("click", function () { if (video.paused) video.play().catch(function () {}); else video.pause(); });
      video.addEventListener("play", function () {
        // Play at a cut's end plays it again from its first chapter, as a recording's end plays it again from 0.
        if (P.cut && ch.length && now() >= stop(ch.length - 1, EDGE) - 1e-3) video.currentTime = ch[0].c.startSec;
        playBtn.textContent = "Pause"; loop();
      });
      video.addEventListener("pause", function () { playBtn.textContent = "Play"; sync(); });
      video.addEventListener("timeupdate", function () { hold(); if (!drag) sync(); });
      video.addEventListener("loadedmetadata", layout);
      video.addEventListener("durationchange", layout);
      var back5 = btn("back", "−" + SKIP + " s"), fwd5 = btn("fwd", "+" + SKIP + " s"), pop = btn("popout", "Pop out");
      var full = btn("fullscreen", "Full screen", { "aria-pressed": "false" });
      // The side's two columns each have a button, pressed while its column is shown. Full screen starts with neither, the walk
      // taking the room, and keeps its own choice until it is left: the page's columns come back as they were.
      var colChapter = btn("col-chapter", "Chapter", { "aria-pressed": "true" }), colComments = btn("col-comments", "Comments", { "aria-pressed": "false" });
      var fsCols = { chapter: false, comments: false };
      back5.addEventListener("click", function () { jump(now() - SKIP, true); });
      fwd5.addEventListener("click", function () { jump(now() + SKIP); });
      pop.addEventListener("click", function () {
        say("");
        var p;
        try { p = video.requestPictureInPicture(); } catch (e) { p = Promise.reject(e); }
        Promise.resolve(p).then(null, function () { say("Pop out is not available in this browser"); });
      });
      /** Full screen holds the watch pane, not the bare video, so comments are made and read there; the same button, f and
       *  Esc leave it. A page that may not (a frame given no full screen) says so in the status line, as Pop out does. */
      function fullscreen() {
        say("");
        var p;
        try { p = document.fullscreenElement === watchPane ? document.exitFullscreen() : watchPane.requestFullscreen(); } catch (e) { p = Promise.reject(e); }
        Promise.resolve(p).then(null, function () { say("Full screen is not available on this page"); });
      }
      full.addEventListener("click", fullscreen);
      /** The columns shown: the page's own, or full screen's while it lasts. The stage counts them (data-cols), so the CSS gives
       *  the side the room of none, one or two and the walk the rest. */
      function colsNow() { return document.fullscreenElement === watchPane ? fsCols : cols; }
      function paintCols() {
        var c = colsNow();
        colChapter.setAttribute("aria-pressed", c.chapter ? "true" : "false"); colComments.setAttribute("aria-pressed", c.comments ? "true" : "false");
        chapterCol.hidden = !c.chapter; commentsCol.hidden = !c.comments;
        stage.setAttribute("data-cols", String((c.chapter ? 1 : 0) + (c.comments ? 1 : 0)));
        fit(); unseen();
      }
      colChapter.addEventListener("click", function () { var c = colsNow(); c.chapter = !c.chapter; paintCols(); });
      colComments.addEventListener("click", function () { var c = colsNow(); c.comments = !c.comments; paintCols(); });
      /** The focus on what is no longer drawn goes to Play: what full screen hides (the About block, the tray, the chapter
       *  rows, the line under them) and a side column hidden while the focus was in it. */
      function unseen() {
        var f = document.activeElement;
        if (watchPane.contains(f) && !f.getClientRects().length) pass(playBtn, f);
      }
      // The button follows the browser, whoever leaves full screen (Esc taken by the browser, the page's own script). Leaving
      // it always brings the page's layout back, so the next full screen starts with the side card hidden again.
      on(document, "fullscreenchange", function () {
        var is = document.fullscreenElement === watchPane;
        full.setAttribute("aria-pressed", is ? "true" : "false");   // one name, pressed while it lasts
        if (!is) fsCols = { chapter: false, comments: false };
        paintCols();
      });

      /* -- the chapter list and the side card -- */
      var talk = null;   // the comments, made once the parts they draw into exist
      var rows = ch.map(function (x, k) {
        var c = x.c;
        var time0 = btn("row-time", mmss(c.startSec));
        time0.addEventListener("click", function () { goto(k); });
        return h("div", "row", [time0, h("b", "row-id", str(c.id)), tag(c), h("span", "row-title", str(c.title)),
          c.desc ? h("span", "row-desc", str(c.desc)) : null, c.rev && c.rev.line ? h("span", "row-changed", str(c.rev.line)) : null,
          tile("row-tile", P.sheet, x.i, P.n), refsOf(k).length ? h("div", "row-refs", refsOf(k).map(function (o, j) {
            var b = btn("row-ref", [h("span", "ref-mark", about(o).mark, { "aria-hidden": "true" }), " ", h("span", "row-ref-label", str(o.label))], Object.assign(refAttrs(k, j), { title: about(o).line }));
            b.addEventListener("click", function () { goto(k); openRef(k, j); });
            return b;
          })) : null], { "data-chapter": str(c.id) });
      });
      var shownSide = -1;
      function renderSide(k) {
        if (k === shownSide) return;
        shownSide = k;
        if (!ch.length) { sideInfo.textContent = ""; sideInfo.appendChild(h("p", "", "This video has no chapters.", { class: "hp-empty" })); return; }
        var c = ch[k].c;
        sideInfo.textContent = "";
        [h("b", "side-id", str(c.id)), tag(c), h("h3", "side-title", str(c.title)), c.card && str(c.card) !== str(c.id) ? h("span", "side-card", str(c.card)) : null,
          c.desc ? h("p", "side-desc", str(c.desc)) : null, c.rev && c.rev.line ? h("p", "side-line", str(c.rev.line)) : null,
          list_(c.facts).length ? h("div", "side-facts", [dl(list_(c.facts).map(function (f) { return [str(f.label), str(f.text)]; }))]) : null,
          list_(c.asks).length ? asksBlock(list_(c.asks)) : null,
          c.figma && (c.figma.frame || c.figma.url) ? h("p", "side-frame", [link(str(c.figma.frame) || "Figma frame", c.figma.url, "frame-link")]) : null,
          ref ? besideBlock(ref.o) : null
        ].forEach(function (x) { if (x) sideInfo.appendChild(x); });
        paintAsks();
      }
      /** The chapter's choices. An option pressed opens the comment box with the answer written in it (`D125: No, both sides…`),
       *  so it can take a note and is kept and sent as every comment is; the option last answered reads pressed. */
      var ASK = { yours: "you asked for this", paused: "paused by you" }, restOpen = false;
      function settled(a) { return Object.prototype.hasOwnProperty.call(ASK, a.state) ? ASK[a.state] : ""; }
      function asksBlock(asks) {
        var open = asks.filter(function (a) { return !settled(a); }), rest = asks.filter(settled), fold = null;
        if (rest.length) {
          fold = h("details", "asks-rest", [h("summary", "", "Settled or paused · " + rest.length)].concat(rest.map(askBlock)), restOpen ? { open: "" } : {});
          fold.addEventListener("toggle", function () { restOpen = fold.open; });   // the card is drawn again at every chapter
        }
        return h("div", "side-asks", [open.length ? h("h4", "asks-head", open.length === 1 ? "Your choice" : "Your choices · " + open.length) : null].concat(open.map(askBlock), fold));
      }
      function askBlock(a) {
        function wordsOf(o) { return str(a.id) + ": " + str(o.text).replace(/\s+/g, " ").trim(); }
        var all = list_(a.options).map(wordsOf);
        return h("div", "ask", [h("p", "ask-q", [h("b", "ask-id", str(a.id)), " ", str(a.question)]), settled(a) ? h("p", "ask-state", settled(a)) : null,
          a.why ? h("p", "ask-why", str(a.why)) : null].concat(list_(a.options).map(function (o) {
          var words = wordsOf(o);
          var b = btn("ask-option", [h("span", "ask-text", [str(o.text), " ", o.pick === true ? h("i", "ask-pick", "recommended") : null]), o.detail ? h("span", "ask-detail", str(o.detail)) : null],
            { "aria-pressed": "false", "data-words": words, title: "Answer in a comment" });
          b.addEventListener("click", function () { talk.answer(words, all); });
          return b;
        })), { "data-ask": str(a.id), role: "group", "aria-label": str(a.id) + " " + str(a.question) });
      }
      /** The option each choice was last answered with, read from the comments of this video. */
      function paintAsks() {
        [].slice.call(sideInfo.querySelectorAll("[data-ask]")).forEach(function (g) {
          var all = [].slice.call(g.querySelectorAll("[data-hp=ask-option]")), said = talk ? talk.said(all.map(function (b) { return b.getAttribute("data-words"); })) : "";
          all.forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-words") === said ? "true" : "false"); });
        });
      }
      /** Chapter k's time was pressed: show Watch with the video there, its state (playing or paused) kept. Pressed in Details,
       *  the button goes with Details, so the focus moves to the same chapter's time in Watch. */
      function goto(k) {
        var c = ch[k].c, from = view !== "watch" && document.activeElement;
        if (from) show("watch", true);
        want = null; video.currentTime = c.startSec; back = c.startSec;
        place(c.startSec); sync(); write(c.startSec);
        if (from) pass(rows[k].querySelector("[data-hp=row-time]"), from, true);
      }

      /* -- Watch and Details -- */
      var watchBtn = btn("watch-btn", "Watch"), detailsBtn = btn("details-btn", "Details"), sw = h("div", "switch", [watchBtn, detailsBtn]);
      var watchPane = h("div", "watch"), details = h("div", "details", [], { hidden: "" });
      // Watch is drawn once the browser has chosen the file (loadstart): until then the video has no currentSrc, and a page that
      // shows Watch a moment early shows a video that is not yet the one pressed.
      var ready = !P.src;
      video.addEventListener("loadstart", function () { ready = true; watchPane.hidden = view === "details"; seat(); fit(); });
      /** The switch takes no row of its own while the walk is shown: it sits at the strip's right end, in full screen too. With
       *  the walk hidden (Details, or the file not chosen yet) it sits over the page, the strip being hidden with the walk. A
       *  focus on it stays on it as it moves. */
      function seat() {
        var home = watchPane.hidden ? element : stripEnd, f = document.activeElement, had = sw.contains(f);
        if (sw.parentNode === home) return;
        if (home === element) element.insertBefore(sw, element.firstChild); else stripEnd.appendChild(sw);
        if (had && document.activeElement !== f) pass(f, f);
      }
      function show(v, quiet) {
        var was = view;
        if (v === "details" && was !== "details") { back = shown(); video.pause(); if (ref && ref.clip) ref.clip.pause(); }
        if (v === "details" && document.fullscreenElement === watchPane) fullscreen();   // a hidden pane in full screen is a black screen
        view = v;
        watchPane.hidden = v === "details" || !ready; details.hidden = v !== "details"; seat();
        watchBtn.setAttribute("aria-pressed", v === "watch" ? "true" : "false");
        detailsBtn.setAttribute("aria-pressed", v === "details" ? "true" : "false");
        if (v === "watch" && was === "details" && Math.abs(now() - back) > 0.05) video.currentTime = back;   // only coming back from Details
        if (v === "watch") { sync(); fit(); }
        if (!quiet) write();
      }
      watchBtn.addEventListener("click", function () { show("watch"); });
      detailsBtn.addEventListener("click", function () { show("details"); });
      /** The address names the chapter of second t (the second the visitor chose), else of the second shown. */
      function write(t) { history.replaceState(null, "", addressOf(P.address, ch.length ? ch[at(t != null ? t : shown())].c.id : "", view === "details")); }
      function empty(words) { return h("p", "", words, { class: "hp-empty" }); }

      /* -- Details -- */
      function dl(pairs) {
        var d = h("dl");
        pairs.forEach(function (p) { if (p[1] === undefined || p[1] === null || p[1] === "") return; d.appendChild(h("dt", "", p[0])); d.appendChild(h("dd", "", p[1])); });
        return d;
      }
      var v = P.v, plan = list || {};
      var others = idx.order.filter(function (a) { return a !== addr; });
      var refs = [];
      ch.forEach(function (x, k) { refsOf(k).forEach(function (o, j) { refs.push({ k: k, j: j, c: x.c, o: o }); }); });
      details.appendChild(h("section", "d-record", [h("h3", "", "This video"), dl([
        ["Address", str(P.address)], ["Kind", str(v.kind)], ["Round", str(P.round.label) || str(P.round.id)], ["Round date", str(P.round.date)],
        ["Recorded", dayWords(v.recordedAt)], ["Length", typeof P.dur === "number" ? mmss(P.dur) : ""], ["Size", typeof v.sizeBytes === "number" ? v.sizeBytes + " bytes" : ""]])]));
      details.appendChild(h("section", "d-plan", [h("h3", "", "Plan"), h("b", "d-plan-title", str(plan.title)), plan.summary ? h("p", "d-plan-summary", str(plan.summary)) : null,
        plan.figma ? h("p", "", [link([str(plan.figma.file) || "Figma file", plan.figma.page ? " · " + str(plan.figma.page) : ""].join(""), plan.figma.url, "d-plan-figma")]) : null]));
      var pages = ch.filter(function (x) { return x.c.kind === "page"; });
      details.appendChild(h("section", "d-pages", [h("h3", "", "Pages"), pages.length ? null : empty("No pages in this video.")].concat(pages.map(function (x) {
        var f = x.c.figma || {};
        return h("div", "d-page", [h("b", "", str(x.c.id)), " ", h("span", "", str(x.c.title)), " ", link(str(f.frame) || "Figma frame", f.url, "d-frame")], { "data-chapter": str(x.c.id) });
      }))));
      details.appendChild(h("section", "d-chapters", [h("h3", "", "Chapters")].concat(ch.map(function (x) {
        var t = btn("d-time", mmss(x.c.startSec));
        t.addEventListener("click", function () { goto(ch.indexOf(x)); });
        return h("div", "d-row", [t, h("b", "", str(x.c.id)), tag(x.c), h("span", "", str(x.c.title))], { "data-chapter": str(x.c.id) });
      }))));
      details.appendChild(h("section", "d-refs", [h("h3", "", "References"), refs.length ? null : empty("No references in this video.")].concat(refs.map(function (r) {
        var o = r.o, named = [o.namedBy ? "Named by " + str(o.namedBy) : "", str(o.namedAt)].filter(Boolean).join(" · ");
        var b = btn("d-ref-open", str(o.label), { "aria-label": "Open " + str(o.label) + " beside the walk at " + str(r.c.id) });
        b.addEventListener("click", function () { goto(r.k); openRef(r.k, r.j); });
        return h("div", "d-ref", [h("div", "d-ref-main", [b, o.title ? h("span", "d-ref-title", str(o.title)) : null,
          o.borrow ? [h("span", "d-ref-word", "Borrow"), h("span", "d-ref-borrow", str(o.borrow))] : null,
          o.change ? [h("span", "d-ref-word", "Change"), h("span", "d-ref-change", str(o.change))] : null].flat()),
          h("div", "d-ref-meta", [o.source ? sourceLink(o.source, "d-source") : null, named ? h("span", "d-named", named) : null, h("span", "d-ref-at", str(r.c.id))])], refAttrs(r.k, r.j));
      }))));
      details.appendChild(h("section", "d-videos", [h("h3", "", "The plan's other videos"), others.length ? null : empty("No other videos in this plan.")].concat(others.map(function (a) {
        var b = btn("d-video", a, { "data-video": a });
        b.addEventListener("click", function () { mount(a, { focus: b }); write2(a); });
        return b;
      }))));
      function write2(a) { history.replaceState(null, "", addressOf(a, "", false)); }

      /* -- references beside the walk (frames 07, 08, 19 and 21): one at a time, in the stage's left half -- */
      var ref = null;   // the reference standing beside the walk: { k, j, o, pane, clip, space, stop }
      var tray = h("div", "tray", [], { hidden: "", role: "group", "aria-label": "References beside the walk" }), trayKey = null;
      var kept = {};    // pictures made once per reference and kept: a still or a card's picture that loaded once shows again offline
      function keep(key, src, alt) { return kept[key] || (kept[key] = h("img", "", [], { src: fileUrl(src), alt: alt })); }
      function refsOf(k) { var c = ch.length && ch[k] ? ch[k].c : null; return c && Array.isArray(c.compare) ? c.compare.filter(function (o) { return o && typeof o === "object"; }) : []; }
      function refAttrs(k, j) { return { "data-chapter": str(ch[k].c.id), "data-ref": String(j) }; }
      function isOpen(k, j) { return !!ref && ref.k === k && ref.j === j; }
      function kindOf(o) { return o.picture !== undefined ? "picture" : o.clip !== undefined ? "clip" : o.youtube !== undefined ? "youtube" : ""; }
      /** What a reference is, in the frames' words: the mark on its chip (⇄ a picture, ▶ what plays) and the line on its card. */
      function about(o) {
        var kind = kindOf(o), t = kind === "youtube" ? ytSecond(o.youtube || {}) : null;
        return { kind: kind, mark: kind === "picture" ? "⇄" : "▶",
          line: kind === "clip" ? "Clip · plays here" : kind === "youtube" ? "YouTube" + (t != null ? " at " + mmss(t) : "") + " · plays here" : "Still" };
      }
      /** A card's words; a stand-in's (`ghost`) carry hooks of their own, so the player's own hooks find only the tray's cards. */
      function cardWords(o, ghost) {
        var p = ghost ? "tray-ghost-" : "tray-ref-";
        return h("span", ghost ? "tray-ghost-words" : "tray-words", [h("b", p + "label", str(o.label)), o.title ? h("span", p + "title", str(o.title)) : null, h("span", p + "line", about(o).line)]);
      }
      /** A reference's card in the tray: its picture (a play mark on what plays), its label, its title and what it is. */
      function refCard(k, j, o) {
        var a = about(o), pic = h("span", "tray-pic", [], { "data-kind": a.kind });
        if (a.kind === "picture") pic.appendChild(keep("t" + k + ":" + j, str(o.picture), ""));
        if (a.kind === "youtube") pic.appendChild(keep("t" + k + ":" + j, str((o.youtube || {}).still), ""));
        if (a.kind !== "picture") pic.appendChild(h("span", "tray-play", "▶", { "aria-hidden": "true" }));
        var b = btn("tray-ref", [pic, cardWords(o)], refAttrs(k, j));
        b.setAttribute("aria-pressed", isOpen(k, j) ? "true" : "false");
        b.addEventListener("click", function () { if (isOpen(k, j)) closeRef(); else openRef(k, j); });
        return b;
      }
      /** The tray's place: as tall as the video's tallest tray at the page's width, so the chapter list under it stays put as
       *  the walk plays from chapter to chapter (without it the rows jump). Its room, never seen, holds every
       *  chapter's cards stacked in one cell, words and all, without their pictures (a card's picture box has a fixed size);
       *  a video without references has no place. An open reference of another chapter adds its card and may add a row. */
      var trayRoom = h("div", "tray-room", ch.map(function (x, k) { return refsOf(k); }).filter(function (r) { return r.length; }).map(function (r) {
        return h("div", "", r.map(function (o) { return btn("tray-ghost", [h("span", "tray-ghost-pic"), cardWords(o, true)], { tabindex: "-1" }); }));
      }), { "aria-hidden": "true", inert: "" });
      var trayPlace = h("div", "tray-place", [tray, trayRoom], trayRoom.children.length ? {} : { hidden: "" });
      /** The tray, under the bar: the references of the chapter on screen, and the one beside the walk when it is another
       *  chapter's, so the press that opened it can always close it. Drawn again only when one of the two changes; a button
       *  that had the focus hands it to its own new button, else to the tray's first, else to Play. Under the bar, a tray that
       *  comes and goes never moves the walk. */
      function renderTray(k) {
        var key = k + "|" + (ref ? ref.k + ":" + ref.j : "");
        if (key === trayKey) return;
        trayKey = key;
        var f = document.activeElement, had = tray.contains(f) ? f.getAttribute("data-chapter") + ":" + f.getAttribute("data-ref") : null;
        tray.textContent = "";
        var cards = (ref && ref.k !== k ? [refCard(ref.k, ref.j, ref.o)] : []).concat(refsOf(k).map(function (o, j) { return refCard(k, j, o); }));
        tray.hidden = !cards.length;
        cards.forEach(function (c) { tray.appendChild(c); });
        if (had == null) return;
        var to = cards.filter(function (c) { return c.getAttribute("data-chapter") + ":" + c.getAttribute("data-ref") === had; })[0] || cards[0] || playBtn;
        pass(to, f);
      }
      /** Opens reference j of chapter k beside the walk. The walk's time, its playing and the address are left as they are. */
      function openRef(k, j) {
        if (isOpen(k, j)) return;
        closeRef(true);
        var o = refsOf(k)[j];
        if (!o) return;
        var kind = kindOf(o);
        var r = { k: k, j: j, o: o, clip: null, space: function () { return false; }, stop: function () {} }, body = [];
        if (kind === "picture") {
          var pic = h("img", "ref-picture", [], { src: fileUrl(str(o.picture)), alt: str(o.title) || str(o.label) });
          var zoom = btn("ref-zoom", [pic], { "aria-label": "Open " + str(o.label) + " full size" });
          zoom.addEventListener("click", function () { if (talk) talk.lightbox({ url: pic.src, name: str(o.title) || str(o.label) }, zoom); });
          body.push(zoom);
        } else if (kind === "clip") {
          var clip = h("video", "ref-clip", [], { controls: "", playsinline: "", preload: "auto" }), c0 = (o.clip && o.clip.startSec) || 0;
          clip.src = fileUrl(str(o.clip && o.clip.src));
          clip.currentTime = typeof c0 === "number" && c0 > 0 && isFinite(c0) ? c0 : 0;   // before its data: where it starts
          clip.play().catch(function () {});
          body.push(clip);
          r.clip = clip;
          r.space = function (t) { if (t !== clip) return false; if (clip.paused) clip.play().catch(function () {}); else clip.pause(); return true; };
          r.stop = function () { clip.pause(); clip.removeAttribute("src"); clip.load(); };
        } else if (kind === "youtube") {
          var y = youtube(o.youtube || {}, k + ":" + j);
          body = y.el; r.stop = y.stop;
        }
        r.pane = h("div", "ref-pane", [h("div", "ref-label", str(o.label)), h("div", "ref-body", body)],
          Object.assign(refAttrs(k, j), { "data-kind": kind, role: "region", "aria-label": "Beside the walk: " + str(o.label) }));
        ref = r;
        duo.insertBefore(r.pane, walkCol); stage.setAttribute("data-beside", "true");
        fit();   // measured beside, as on every later call
        shownSide = -1; sync();
        // A press far from the stage (the tray on a phone, a chip down the page) brings the reference into view; the
        // focus stays where it was, so the same press closes it again.
        var top = r.pane.getBoundingClientRect().top;
        if (top < 0 || top > innerHeight) r.pane.scrollIntoView({ block: "nearest" });
      }
      function closeRef(quiet) {
        if (!ref) return;
        var r = ref; ref = null;
        r.stop(); r.pane.remove(); stage.removeAttribute("data-beside"); duo.style.removeProperty("--hp-beside-h");
        if (!quiet) { shownSide = -1; sync(); }
      }
      leave = function () { closeRef(true); };
      /** The beside stage's height, the same measure on every call (the press, a resize, the video's size known): the height
       *  the walk would have alone at the stage's width, at most --hp-walk-h (the CSS's one cap, a length), both
       *  halves letterboxed in it (frames 04 and 07 draw one stage size). Wider than 1000 pixels the stage beside is as
       *  wide as the walk alone, so opening or closing a reference moves nothing under the stage (the Play row, the bar, the
       *  tray): the side card, with its Beside block, scrolls in its own box. From 761 to 1000 the side card goes under the
       *  strip while a reference is beside, so the timeline and what follows it move. */
      function fit() {
        // The cap, measured: the window's height less the walk's place on the page (a host's header, the player's own lines
        // over the walk) and less what must stay on screen under it, the strip and the bar (the strip alone where the side card
        // comes between them, in one column), with 12 px to spare. None of it changes with the walk's height, so one reading
        // holds. A host's own --hp-walk-h beats it.
        // The walk's place is read as it is with nothing scrolled (the window or a host's own scrolling box), so a measure taken
        // while scrolled is the one taken at rest; a player that starts below the middle of the window is measured as it is
        // scrolled to its top, where it is seen. In full screen (its own cap, --hp-walk-full) the place is the pane's padding:
        // the pane centres what it holds, so the walk's own top there would move with the walk's height; the bar is what must
        // stay on screen, whatever the strip wraps to.
        var fs = document.fullscreenElement === watchPane;
        if (view === "watch" && !watchPane.hidden && (fs || !document.fullscreenElement)) {
          var d = duo.getBoundingClientRect(), end = (!fs && side.getClientRects().length && side.getBoundingClientRect().top >= d.bottom ? strip : bar).getBoundingClientRect().bottom, top = d.top;
          if (fs) top = parseFloat(getComputedStyle(watchPane).paddingTop) || 0;
          else {
            for (var e = element; e; e = e.parentElement) top += e.scrollTop;
            if (top > innerHeight / 2) top = d.top - element.getBoundingClientRect().top;
          }
          element.style.setProperty(fs ? "--hp-walk-full" : "--hp-walk-fit", Math.max(240, Math.floor(innerHeight - top - (end - d.bottom) - 12)) + "px");
        }
        if (!ref) return;
        var vw = video.videoWidth || 300, vh = video.videoHeight || 150;   // 300 by 150: a video's own size until its metadata
        // ponytail: a browser without @property hands the cap back unread; 60% of the window stands in for it there.
        var cap = parseFloat(getComputedStyle(video).getPropertyValue("--hp-walk-h")) || innerHeight * 0.6;
        duo.style.setProperty("--hp-beside-h", Math.round(Math.min(duo.clientWidth * vh / vw, cap)) + "px");
      }
      on(window, "resize", fit);
      // The strip's row changing height (Send coming or going wraps its right end, a status line of two lines) moves the bar:
      // measured again. Neither box's size depends on the walk's height, so this cannot loop.
      var rowSize = new ResizeObserver(function () { fit(); });
      offs.push(function () { rowSize.disconnect(); });
      /** The side card's Beside block: what the reference beside the walk is, and what the plan takes from it. */
      function besideBlock(o) {
        return h("div", "side-beside", [h("h4", "beside-head", ["Beside · ", h("span", "beside-label", str(o.label))]), dl([
          ["Their page", o.title ? h("span", "beside-title", str(o.title)) : null], ["Borrow", o.borrow ? h("span", "beside-borrow", str(o.borrow)) : null],
          ["Change", o.change ? h("span", "beside-change", str(o.change)) : null], ["Source", o.source ? sourceLink(o.source, "beside-source") : null]])]);
      }
      /** A YouTube reference: its still and the Open on YouTube link until YouTube's own player says it is ready (D4). The page
       *  asks the player as YouTube's own script does (listening, then the two events by addEventListener, as JSON text) and
       *  takes an answer only from that frame at YouTube's origin. No ready word in 4 seconds, or an error at any time: the
       *  still and the link, for good. A bad id makes no frame and no link; a page opened as a file makes no frame. */
      function youtube(yt, key) {
        var id = str(yt.id), t = ytSecond(yt);
        var still = keep("s" + key, str(yt.still), "A still of the YouTube video");
        still.setAttribute("data-hp", "ref-still");
        var box = h("div", "ref-yt", [still], { "data-state": "still" }), out = { el: [box], stop: function () {} };
        if (!YOUTUBE_ID.test(id)) return out;
        out.el.push(h("a", "ref-open", "Open on YouTube", { href: "https://www.youtube.com/watch?v=" + id + (t != null ? "&t=" + t + "s" : ""), target: "_blank", rel: "noopener noreferrer" }));
        if (!/^https?:$/.test(location.protocol)) return out;   // YouTube's player plays only for a page with a web origin
        var n = ++asks, done = false, heard = false, tick = 0;
        var frame = h("iframe", "ref-frame", [], { title: "YouTube player", allow: "autoplay; encrypted-media; picture-in-picture; fullscreen", allowfullscreen: "",
          referrerpolicy: "strict-origin-when-cross-origin", src: YT + "/embed/" + id + "?" + (t != null ? "start=" + t + "&" : "") + "enablejsapi=1&origin=" + encodeURIComponent(location.origin) });
        box.appendChild(frame);
        function ask() {
          if (done || heard || !frame.contentWindow) return;
          [{ event: "listening" }, { event: "command", func: "addEventListener", args: ["onReady"] }, { event: "command", func: "addEventListener", args: ["onError"] }].forEach(function (m) {
            m.id = n; m.channel = "widget";
            frame.contentWindow.postMessage(JSON.stringify(m), YT);
          });
        }
        function still4good() { done = true; clearInterval(tick); clearTimeout(limit); box.setAttribute("data-state", "still"); }
        function heardFrom(e) {
          if (done || e.origin !== YT || e.source !== frame.contentWindow || typeof e.data !== "string") return;
          var d; try { d = JSON.parse(e.data); } catch (x) { return; }
          if (!d || d.id !== n) return;
          heard = true; clearInterval(tick);
          if (d.event === "onReady") { clearTimeout(limit); box.setAttribute("data-state", "player"); }
          else if (d.event === "onError") still4good();
        }
        frame.addEventListener("load", function () { ask(); if (!tick && !done) tick = setInterval(ask, 250); });
        var limit = setTimeout(still4good, 4000);
        addEventListener("message", heardFrom);
        out.stop = function () { still4good(); removeEventListener("message", heardFrom); };
        return out;
      }

      /* -- assemble -- */
      // The strip's right end, one group so it wraps as one: the two columns' buttons, Pop out, Full screen, then Send and the
      // switch as they come.
      var stripEnd = h("span", "strip-end", [pop, full]);
      var strip = h("div", "strip", [playBtn, back5, fwd5, h("span", "clock", [time, " / ", length])].concat(SPEEDS.map(function (r) { return rate[r]; }), [stripEnd]));
      function lane(name, label, kids) { return h("div", "lane", [h("span", "lane-label", label), h("div", "lane-track", kids)], { "data-lane": name }); }
      var segs = ch.map(function (x, k) {
        return h("div", "seg", [str(x.c.id), tag(x.c)], { "data-chapter": str(x.c.id), title: str(x.c.title) });
      });
      bar.appendChild(lane("changes", str(lanes.changes) || KIND_WORD[P.v.kind] || "Chapters", segs));
      var marks = h("div", "lane-marks");
      bar.appendChild(lane("comments", str(lanes.comments) || "Comments", [marks]));
      bar.appendChild(hoverLine); bar.appendChild(line);
      var timeline = h("div", "timeline", [bar, cardBox]);
      var screen = h("div", "screen", [video]);
      // The beside stage: one dark stage holding the reference's half and the walk's, each under its heading (frames 07 to 21).
      var walkCol = h("div", "walk", [h("div", "now-head", "Now · " + (str(P.round.label) || str(P.round.id))), screen]);
      var duo = h("div", "duo", [walkCol]);
      // As on YouTube: the walk with the strip under it in one column, the side card beside the walk and the status line beside
      // the strip (so it takes no row of its own), then the timeline at the player's full width (the CSS places the four; the
      // side card scrolls in its own box).
      var stage = h("div", "stage", [duo, strip, note, h("div", "rail", [colChapter, colComments], { role: "group", "aria-label": "Side columns" }), side]);
      rowSize.observe(strip); rowSize.observe(note);
      var unsent = h("p", "unsent", "Comments made here are not sent and stay on this page until it is closed. Copy takes their words; a picture is not copied.");
      // About this video, under the bar as a video's title and description stand under it on YouTube: what it is (its kind and
      // round), when it was recorded, how long it is and what it holds, then the plan it belongs to with its Figma page and
      // its summary. Details keeps the whole record.
      var aboutLength = h("span", "about-length", ""), aboutCount = h("span", "about-comments", "", { hidden: "" });
      var state = P.round.state === "latest" ? "Latest round" : P.round.state === "replaced" ? "Replaced round" : "";
      var meta = [dayWords(v.recordedAt || P.round.date) ? h("span", "about-date", dayWords(v.recordedAt || P.round.date)) : null, aboutLength,
        h("span", "about-chapters", plural(ch.length, CHAPTER_WORD[v.kind] || "chapter", (CHAPTER_WORD[v.kind] || "chapter") + "s")), aboutCount,
        state ? h("span", "about-state", state, { "data-state": str(P.round.state) }) : null, h("span", "about-address", str(P.address))];
      // Where the round stands in its stage, unless its own name says a round.
      var roundName = str(P.round.label) || str(P.round.id), rounds = ((P.stage && P.stage.rounds) || []).slice().sort(function (a, b) { return (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0); });
      var spot = /\bround\b/i.test(roundName) ? "" : rounds.length > 1 ? "Round " + (rounds.indexOf(P.round) + 1) + " of " + rounds.length : "Round 1";
      var aboutBox = h("section", "about", [
        h("h2", "about-title", [KIND_TITLE[v.kind] || str(v.kind) || "Video", roundName, spot].filter(Boolean).join(" · ")),
        h("p", "about-meta", meta),
        h("p", "about-plan", [h("b", "about-plan-title", str(plan.title)), plan.figma && (plan.figma.file || plan.figma.page || plan.figma.url)
          ? link([str(plan.figma.file) || "Figma file", plan.figma.page ? str(plan.figma.page) : ""].filter(Boolean).join(" › "), plan.figma.url, "about-figma") : null]),
        plan.summary ? h("p", "about-desc", str(plan.summary)) : null], { "aria-label": "About this video" });
      watchPane.appendChild(unsent); watchPane.appendChild(stage); watchPane.appendChild(timeline); watchPane.appendChild(aboutBox); watchPane.appendChild(trayPlace);
      watchPane.appendChild(h("div", "chapters", rows));
      element.textContent = "";
      element.classList.add("hp");
      element.appendChild(watchPane); element.appendChild(details);
      talk = comments({ asked: paintAsks, P: P, ch: ch, video: video, play: playBtn, screen: screen, watch: watchPane, strip: stripEnd, sideCard: sideCard, commentsCol: commentsCol, colChapter: colChapter, colComments: colComments,
        aboutCount: aboutCount, marks: marks, rows: rows, say: say, unsent: unsent,
        at: at, len: len, shown: shown, sync: sync, write: write, root: element, watching: function () { return view === "watch"; },
        seek: seek, within: within, card: card, uncard: function () { cardBox.hidden = true; hoverLine.hidden = true; } });
      paintAsks();
      cur.leap = function (d) { if (view !== "watch") return false; jump(shown() + d, d < 0); return true; };
      /** Space held: at least FAST (never slower than the speed chosen), playing; the answer puts back what was. */
      cur.fast = function () {
        var still = video.paused;
        setRate(Math.max(FAST, speed));
        if (still) video.play().catch(function () {});
        return function () { setRate(speed); if (still) video.pause(); };
      };
      cur.full = function () { if (view !== "watch") return false; fullscreen(); return true; };
      cur.unfull = function () { if (document.fullscreenElement !== watchPane) return false; fullscreen(); return true; };
      cur.pane = { contains: function (t) { return !!ref && !!t && ref.pane.contains(t); }, owns: function (t) { return !!ref && !!ref.clip && t === ref.clip; }, space: function (t) { return !!ref && ref.space(t); } };
      // The list's poster (references/hub-list.md): the browser shows it until the video first plays or is moved.
      if (str(P.v.poster)) video.setAttribute("poster", fileUrl(P.v.poster));
      video.src = fileUrl(P.src);
      var opened = ch.filter(function (x) { return x.c.id === open.c; })[0] || (P.cut ? ch[0] : null);   // a cut opens at its first chapter
      if (opened) { video.currentTime = opened.c.startSec; back = opened.c.startSec; }
      layout();
      paintCols();
      show(open.view === "details" ? "details" : "watch", true);   // Watch measures the walk's cap (fit) as it is shown
      if (open.focus) pass(watchBtn, open.focus, true);   // the video's button pressed in Details, gone with the old video
    }

    /* ---- comments on the video : the box, the pins and the thread ---- */
    function comments(x) {
      var P = x.P, ch = x.ch, video = x.video, screen = x.screen;
      var book = notes[P.address];
      if (!book) {
        // The comments the host kept on this video (host.comments holds the plan's, each under its address; one with none is
        // the video hubPlayer was handed), taken the first time the video is opened and numbered on from the last of them.
        var kept = Array.isArray(host.comments) ? host.comments.filter(function (o) { return o && typeof o === "object" && (o.address == null ? address : str(o.address)) === P.address; }).map(fromHost) : [];
        book = notes[P.address] = { list: kept, next: kept.reduce(function (n, c) { return Math.max(n, c.n); }, 0) + 1 };
      }
      var draft = null, thread = null, swallow = false;
      x.unsent.hidden = takes;

      var layer = h("div", "layer");
      var peek = h("div", "peek", [], { hidden: "" });
      var lightbox = h("div", "lightbox", [], { hidden: "", role: "dialog", "aria-label": "Picture", tabindex: "-1" }), opener = null;
      screen.appendChild(layer); screen.appendChild(peek);
      x.watch.appendChild(lightbox);   // in the watch pane, so a picture opens in full screen too
      lightbox.addEventListener("click", closeLightbox);
      // The walk changing size (full screen entered or left, the window resized): the box or the thread open goes beside its
      // pin again, once the new size is laid out.
      var moved = new ResizeObserver(function () { if (draft) beside(draft.box, draft); if (thread) beside(thread.el, thread.c); });
      moved.observe(screen); offs.push(function () { moved.disconnect(); });

      /* -- the side's Comments column (the Chapter column is the chapter card's, made with the video) -- */
      var count = h("span", "comments-count", "0");
      x.colComments.textContent = "Comments "; x.colComments.appendChild(count);
      var listBox = h("div", "c-list"), copyBtn = btn("copy", "Copy", { "aria-label": "Copy the comments as text" });
      // One Send, in two places: the Comments tab's foot and the strip, shown while the host keeps something not yet sent.
      var sends = [btn("send", ""), btn("send", "")];
      var pane = h("div", "comments", [listBox, h("div", "c-foot", [sends[0], copyBtn])]);
      x.strip.appendChild(sends[1]);
      sends.forEach(function (b) { b.addEventListener("click", send); });
      x.commentsCol.appendChild(pane);
      // With host.onDelete the chapter card lists the chapter's own comments, each with its time, first words and Delete.
      var dels = typeof host.onDelete === "function", sideList = h("div", "side-comments", [], { hidden: "" }), listed = null;
      if (dels) x.sideCard.appendChild(sideList);
      // The chapter's verdict, first on the Chapter card: Works, Doesn't work, or a comment. It is kept with the comments and
      // goes with them in one Send. The buttons stay as the walk moves on, so a focus on them stays; what they say changes.
      var worksBtn = btn("works", WORD.works), notBtn = btn("not-right", WORD["not-right"]), noteBtn = btn("verdict-note", "Comment");
      var stateEl = h("span", "verdict-state"), judge = h("div", "verdict", [worksBtn, notBtn, noteBtn, stateEl], { role: "group" }), judged = null;
      if (judges && ch.length) {
        x.sideCard.insertBefore(judge, x.sideCard.firstChild);
        worksBtn.addEventListener("click", function () { press("works"); });
        notBtn.addEventListener("click", function () { press("not-right"); });
        noteBtn.addEventListener("click", function () { talkOf(x.at(x.shown())); });
      }
      function verdictOf(k) { return verdicts[P.address + " " + str(ch[k].c.id)] || {}; }
      /** The verdict of chapter k: pressed again it is taken back. "Doesn't work" opens the comment box too, to say what does not. */
      function press(value) {
        var k = x.at(x.shown()), key = P.address + " " + str(ch[k].c.id), was = verdicts[key];
        if (was && was.pending) return;
        var next = was && was.value === value ? "" : value;
        verdicts[key] = { value: next, pending: true };
        draw();
        if (next === "not-right" && !draft) talkOf(k);
        hand(str(ch[k].c.id) + " is not marked.", function () { return host.onVerdict({ address: P.address, chapter: str(ch[k].c.id), value: next }); }, function (v) {
          verdicts[key] = { value: next, id: str(v.id), state: v.state };
        }).then(function (ok) { if (!ok) verdicts[key] = was; cur.redraw(); });
      }
      /** The comment box for chapter k, opened by a button: in the middle of the walk, or the one already open. */
      function talkOf(k) {
        if (draft && draft.k !== k) { x.say("Add or close the open comment first: it is about " + str(chapterOf(draft.k).id) + "."); reveal(); return false; }
        if (thread) closeThread(false);
        if (!draft) { var r = layer.getBoundingClientRect(); openBox({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 3 }); }
        reveal();
        return true;
      }
      function paintVerdict(k) {
        if (!judges || !ch.length || k === judged) return;
        judged = k;
        var v = verdictOf(k), n = ch.filter(function (y, j) { return verdictOf(j).value; }).length;
        judge.setAttribute("aria-label", "Does " + str(ch[k].c.id) + " work?");
        worksBtn.setAttribute("aria-pressed", v.value === "works" ? "true" : "false"); notBtn.setAttribute("aria-pressed", v.value === "not-right" ? "true" : "false");
        stateEl.textContent = (v.pending ? "Pending" : v.value ? (v.state === "sent" ? "Sent" : "Not sent yet") : "Not marked") + " · " + n + " of " + ch.length + " marked";
      }
      // A comment's words are changed where they are read: in its entry of the Comments column and in its thread. One at a
      // time: { c, text, where: "list" or "thread", saving }. With a host that takes comments the words are the host's to
      // change (host.onEdit), so a host without it gets no Edit; a comment the host has sent on can no longer change.
      var edits = typeof host.onEdit === "function", edit = null;
      function canEdit(c) { return !c.pending && !c.deleting && !c.saving && c.state !== "sent" && (!takes || !c.taken || edits); }
      copyBtn.addEventListener("click", function () {
        var text = book.list.map(copyText).join("\n\n");
        Promise.resolve().then(function () { return navigator.clipboard.writeText(text); }).then(function () { x.say("Copied " + book.list.length + (book.list.length === 1 ? " comment." : " comments.")); },
          function () { x.say("Copy is not allowed on this page."); });
      });

      /** Send: the host sends what it keeps to the agent; the comments whose ids it names read Sent, on every video. An answer
       *  that comes once another video is open is said and drawn there (cur), as every answer of the host's is. */
      function send() {
        if (sending) return;
        sending = true;
        hand("Nothing was sent.", function () { return host.onSend(); }, function (v) {
          var ids = Array.isArray(v.sent) ? v.sent.map(String) : [];
          ids.forEach(function (i) { sentIds[i] = true; });
          for (var j in verdicts) if (verdicts[j] && ids.indexOf(verdicts[j].id) >= 0) verdicts[j].state = "sent";
          for (var a in notes) notes[a].list.forEach(function (c) { if (c.id != null && ids.indexOf(c.id) >= 0) c.state = "sent"; });
          cur.say(v.why ? str(v.why) : ids.length ? "Sent to the agent." : "Nothing was sent.");
        }).then(function () { sending = false; cur.redraw(); });
      }
      /** Send reads `Send N`, N what the host keeps, and is shown only while N is more than 0; a Send that had the focus and
       *  goes hands it to Copy (or the Comments button) in the foot, to Play in the strip. */
      function paintSend() {
        var f = document.activeElement, on = typeof host.onSend === "function" && waiting > 0;
        sends.forEach(function (b) { b.hidden = !on; b.textContent = "Send " + waiting; });
        if (!on && sends.indexOf(f) >= 0) pass(f === sends[1] ? x.play : copyBtn.disabled ? x.colComments : copyBtn, f);
      }

      /* -- a comment's facts, in one place for every view of it -- */
      /** A comment the host kept, read as one of the player's own: its words drawn as text, its pictures by their address. */
      function fromHost(o) {
        var sp = o.spot || {}, t = +o.second || 0, k = ch.map(function (y) { return str(y.c.id); }).indexOf(str(o.chapter));
        return { n: Math.floor(+o.comment) || 0, x: clamp(Math.round(+sp.x) || 0, 0, 100), y: clamp(Math.round(+sp.y) || 0, 0, 100), t: t, k: k >= 0 ? k : x.at(t),
          words: str(o.words), resolved: false, taken: true, id: o.id == null ? undefined : String(o.id), state: o.id != null && sentIds[String(o.id)] ? "sent" : o.state === "waiting" || o.state === "sent" ? o.state : undefined,
          pics: (Array.isArray(o.pictures) ? o.pictures : []).filter(function (p) { return p && typeof p === "object"; }).map(function (p) { return { url: str(p.url), name: str(p.name) || "picture" }; }),
          replies: (Array.isArray(o.replies) ? o.replies : []).filter(function (r) { return r && typeof r === "object"; }).map(function (r) { return { words: str(r.words) }; }) };
      }
      function chapterOf(k) { return ch.length ? ch[k].c : {}; }
      function spotWords(c) { return c.x + "% across, " + c.y + "% down"; }
      /** The words on a comment's tag: Pending while the host has not answered and Not taken when it refused, before all else
       *  (resolving a comment on the page says nothing of the host); then Resolved; then the host's state when it gave one
       *  (contract: Not sent yet, Sent), else Handed on with a host and This visit without. */
      function tagWords(c) {
        return c.pending ? "Pending" : c.failed ? "Not taken" : c.resolved ? "Resolved" : c.state === "waiting" ? "Not sent yet" : c.state === "sent" ? "Sent" : takes ? "Handed on" : "This visit";
      }
      function tagDim(c) { return tagWords(c) === "Resolved" ? "true" : "false"; }
      function copyText(c) {
        var f = chapterOf(c.k);
        return ["Comment " + c.n + " · " + mmss(c.t) + " · " + [str(f.id), str(f.title)].filter(Boolean).join(" ") + " · " + spotWords(c), c.words]
          .concat(c.pics.length ? ["(" + plural(c.pics.length, "picture", "pictures") + ")"] : [], c.replies.map(function (r) { return "Reply: " + r.words; }))
          .filter(function (l) { return l !== ""; }).join("\n");
      }

      /* -- placing a floating part beside a spot of the video -- */
      function beside(el, c) {
        var W = screen.clientWidth, H = screen.clientHeight, w = el.offsetWidth, hh = el.offsetHeight;
        var px = c.x / 100 * W, py = c.y / 100 * H, left = px + 18, top = Math.max(0, Math.min(py - 16, H - hh));
        if (left + w > W) left = px - 18 - w;
        // Room on neither side: below the pin, or above it when below runs past the video and above does not, never over it.
        if (left < 0) { left = px - w / 2; top = py + 18 + hh <= H || py - 18 - hh < 0 ? py + 18 : py - 18 - hh; }
        el.style.left = clamp(left, 0, Math.max(0, W - w)) + "px";
        el.style.top = top + "px";
      }

      /* -- pins -- */
      function pinOf(c, isDraft) {
        var p = btn("pin", String(c.n), { "data-n": String(c.n), "aria-label": "Comment " + c.n + (c.resolved ? ", resolved" : "") });
        p.style.left = c.x + "%"; p.style.top = c.y + "%";
        p.__c = c;   // its own comment: two comments may share a number (two tabs each numbering the same 10)
        if (isDraft) { p.setAttribute("data-draft", "true"); return p; }
        if (c.resolved) p.setAttribute("data-resolved", "true");
        p.addEventListener("click", function (e) { e.stopPropagation(); openThread(c); });
        p.addEventListener("pointerenter", function () { showPeek(c); });
        p.addEventListener("focus", function () { if (p.matches(":focus-visible")) showPeek(c); });
        p.addEventListener("pointerleave", hidePeek);
        p.addEventListener("blur", hidePeek);
        return p;
      }
      function showPeek(c) {
        if (thread && thread.c === c) return;
        peek.textContent = "";
        peek.appendChild(h("b", "peek-time", mmss(c.t)));
        peek.appendChild(h("p", "peek-words", c.words || plural(c.pics.length, "picture", "pictures")));
        if (c.replies.length) peek.appendChild(h("span", "peek-replies", plural(c.replies.length, "reply", "replies")));
        peek.hidden = false; beside(peek, c);
      }
      function hidePeek() { peek.hidden = true; }
      /** What the bar's card shows on a comment's mark: which comment, when and in which chapter, what was said, its pictures and
       *  replies. Marks that lie on one another (comments made at one second) are read together, the one pointed at first. */
      function preview(m) {
        var px = x.marks.clientWidth / x.len(), all = [m.__c].concat(book.list.filter(function (c) { return c !== m.__c && Math.abs(c.t - m.__c.t) * px < 8; }));
        var out = all.slice(0, 3).map(function (c) {
          var f = chapterOf(c.k);
          return h("div", "card-comment", [
            h("div", "card-head", [h("b", "card-id", "Comment " + c.n), h("span", "card-time", mmss(c.t)), h("span", "card-state", tagWords(c))]),
            f.id ? h("div", "card-range", str(f.id) + " " + str(f.title)) : null,
            c.words ? h("p", "card-words", c.words) : null,
            c.pics.length ? h("div", "card-pics", c.pics.map(function (p) { return h("img", "card-pic", [], { src: p.url, alt: p.name }); })) : null
          ].concat(c.replies.map(function (r) { return h("p", "card-reply", ["↳ ", r.words]); })), { "data-n": String(c.n) });
        });
        if (all.length > 3) out.push(h("div", "card-range", "and " + (all.length - 3) + " more here"));
        return out;
      }

      /* -- the box -- */
      /** The answer of these a line starts with (the longest, one option's text may begin another's), or "". */
      function answerOf(line, all) { return all.filter(function (w) { return line.indexOf(w) === 0; }).sort(function (a, b) { return b.length - a.length; })[0] || ""; }
      /** A choice's option was pressed (`all`: every answer of that choice). The box opens with the answer in it. In an open box an
       *  earlier answer to the same choice gives way, its line's other words kept; with none, the answer goes above the words. */
      function answer(words, all) {
        if (!talkOf(x.at(x.shown()))) return;
        var f = draft.field, lines = f.value ? f.value.split("\n") : [], held = false;
        lines = lines.map(function (l) { var was = answerOf(l, all); if (!was) return l; held = true; return words + l.slice(was.length); });
        if (!held) lines.unshift(words);
        f.value = lines.join("\n");
        grow(f); beside(draft.box, draft); reveal();
        // Words typed next belong to this answer: the caret goes to the end of its line, not of the box.
        var n = lines.findIndex(function (l) { return l.indexOf(words) === 0; }), end = lines.slice(0, n + 1).join("\n").length;
        f.setSelectionRange(end, end);
      }
      /** The open box with the focus in its field, scrolled to when the walk is out of view (the side card stands under it on a narrow page). */
      function reveal() { draft.box.scrollIntoView({ block: "nearest" }); draft.field.focus({ preventScroll: true }); }
      /** Of these answers, the one the newest comment that holds one gives, or "". A comment the host refused answers nothing. */
      function said(all) {
        for (var i = book.list.length - 1; i >= 0; i--) {
          var hit = book.list[i].failed ? "" : str(book.list[i].words).split("\n").map(function (l) { return answerOf(l, all); }).filter(Boolean)[0];
          if (hit) return hit;
        }
        return "";
      }
      function openBox(e) {
        if (!video.paused) video.pause();
        var r = layer.getBoundingClientRect(), t = x.shown(), k = x.at(t);
        draft = { n: book.next, x: Math.round(clamp((e.clientX - r.left) / (r.width || 1), 0, 1) * 100), y: Math.round(clamp((e.clientY - r.top) / (r.height || 1), 0, 1) * 100), t: t, k: k, pics: [] };
        var field = h("textarea", "box-field", [], { rows: "1", placeholder: "Add a comment", "aria-label": "Comment" });
        var pics = h("div", "box-pics"), refused = h("p", "box-refused", [], { hidden: "", role: "status" });
        var file = h("input", "box-file", [], { type: "file", accept: "image/*", multiple: "", hidden: "", tabindex: "-1" });
        var clip = btn("box-clip", [], { "aria-label": "Attach a picture", title: "Attach a picture" });
        clip.innerHTML = CLIP;
        var add = h("button", "box-add", [], { type: "submit", "aria-label": "Add comment", title: "Add comment" });
        add.innerHTML = UP;
        var box = h("form", "box", [field, pics, refused, h("div", "box-bar", [clip, file, add])], { role: "dialog", "aria-label": "New comment" });
        draft.box = box; draft.field = field; draft.picsBox = pics; draft.refused = refused;
        draft.pin = pinOf(draft, true);
        layer.appendChild(draft.pin); screen.appendChild(box);
        grow(field); beside(box, draft);
        field.focus({ preventScroll: true });
        field.addEventListener("input", function () { grow(field); beside(box, draft); });
        field.addEventListener("keydown", function (ev) { if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); if (!ev.repeat) addComment(); } });   // held from the press that opened the box, Enter adds nothing
        field.addEventListener("paste", function (ev) {
          // Files pasted are taken, never typed: a file copied in the Finder also carries its name as text.
          var fs = [].slice.call((ev.clipboardData && ev.clipboardData.files) || []);
          if (fs.length) { ev.preventDefault(); take(fs); }
        });
        // A file dropped on the box is taken as a pasted one; dropped anywhere else it would be the browser's to open.
        box.addEventListener("dragover", function (ev) { if (ev.dataTransfer && [].indexOf.call(ev.dataTransfer.types || [], "Files") >= 0) ev.preventDefault(); });
        box.addEventListener("drop", function (ev) {
          var fs = [].slice.call((ev.dataTransfer && ev.dataTransfer.files) || []);
          if (!fs.length) return;
          ev.preventDefault(); take(fs); field.focus({ preventScroll: true });
        });
        clip.addEventListener("click", function () { file.click(); });
        file.addEventListener("change", function () { take(file.files); file.value = ""; field.focus({ preventScroll: true }); });
        box.addEventListener("submit", function (ev) { ev.preventDefault(); addComment(); });
      }
      function isPicture(f) { return f && /^image\//.test(f.type); }
      /** Files handed to the box: each picture is attached; any other file is named in one line of the box, and left out. */
      function take(files) {
        var all = [].slice.call(files || []), no = all.filter(function (f) { return !isPicture(f); });
        all.filter(isPicture).forEach(attach);
        draft.refused.textContent = no.length ? "Not attached: " + no.map(function (f) { return str(f.name) || "a file"; }).join(", ") + ". Only pictures are taken." : "";
        draft.refused.hidden = !no.length;
        beside(draft.box, draft);
      }
      function attach(f) {
        var pic = { file: f, url: URL.createObjectURL(f), name: str(f.name) || "picture" };
        draft.pics.push(pic);
        var remove = btn("pic-remove", "×", { "aria-label": "Remove picture " + pic.name, title: "Remove picture" });
        var chip = h("div", "box-pic", [h("img", "", [], { src: pic.url, alt: "" }), h("span", "box-pic-name", pic.name), remove]);
        remove.addEventListener("click", function () {
          draft.pics.splice(draft.pics.indexOf(pic), 1); URL.revokeObjectURL(pic.url); chip.remove();
          beside(draft.box, draft); draft.field.focus({ preventScroll: true });
        });
        draft.picsBox.appendChild(chip); beside(draft.box, draft);
      }
      function grow(f) {
        f.rows = 1;
        if (!f.scrollHeight) { f.style.overflowY = "auto"; return; }   // not drawn (its column is hidden): it scrolls until it is
        var r = Math.max(1, Math.round(f.scrollHeight / 20));
        f.rows = Math.min(r, 8); f.style.overflowY = r > 8 ? "auto" : "hidden";
      }
      function closeBox(kept) {
        if (!draft) return;
        draft.box.remove(); draft.pin.remove();
        if (!kept) draft.pics.forEach(function (p) { URL.revokeObjectURL(p.url); });
        draft = null;
      }
      function addComment() {
        var words = draft.field.value.replace(/\s+$/, "");
        if (!words.trim() && !draft.pics.length) return;
        var c = { n: book.next++, x: draft.x, y: draft.y, t: draft.t, k: draft.k, words: words, pics: draft.pics, replies: [], resolved: false, pending: takes };
        closeBox(true);
        book.list.push(c);
        draw();
        x.say("Comment " + c.n + " added." + (takes ? "" : " It stays on this page until the page is closed."));
        // Until the host answers the comment reads Pending; a host that deletes (onDelete) names it by the id the answer gives,
        // so until then it cannot be deleted and a reply to it waits.
        if (takes) c.taking = hand("Comment " + c.n + " added.", function () { return host.onComment(record(c)); }, function (v) {
          c.taken = true;
          if (v.id != null) c.id = String(v.id);
          if (v.state === "waiting" || v.state === "sent") c.state = v.state;
        }).then(function (ok) { c.pending = false; c.failed = !ok; cur.redraw(); });
      }
      /** What a host is handed for a comment (references/hub-player.md): the pictures as the files themselves. */
      function record(c) {
        var f = chapterOf(c.k), fig = f.figma || {};
        return { address: P.address, comment: c.n, second: Math.floor(c.t + 1e-6), spot: { x: c.x, y: c.y }, chapter: str(f.id),
          figma: { frame: str(fig.frame), url: safe(fig.url) ? fig.url : "" }, words: c.words, pictures: c.pics.map(function (p) { return p.file; }) };
      }
      /** A host's call (references/hub-player.md): it may throw or return a promise, and every promise is awaited. A throw or a
       *  rejection (a home whose request fails) is said in the status line after `said` (a promise rejects later, when the
       *  line may already say something else), and the promise hand returns resolves false. An answer resolves it true once
       *  done(v) has run (v is {} when the answer is no object); the `waiting` it carries is the new count of what waits. */
      function hand(said, call, done) {
        return new Promise(function (ok) { ok(call()); }).then(function (v) {
          v = v && typeof v === "object" ? v : {};
          if (typeof v.waiting === "number") { waiting = Math.max(0, v.waiting); cur.paint(); }
          if (done) done(v);
          return true;
        }, function (err) { cur.say(said + " The host did not take it: " + String(err && err.message || err)); return false; });
      }

      /* -- changing a comment's words -- */
      /** The field a comment's words are changed in, in place of the words: Enter saves, Shift+Enter starts a new line, Esc
       *  (the page's one key listener) and Cancel leave them as they were. What is typed is kept in `edit`, so a redraw (the
       *  host answering another comment) draws the field again with it. */
      function editForm(c, where) {
        var field = h("textarea", "edit-field", [], { rows: "1", "aria-label": "Words of comment " + c.n });
        var save = h("button", "edit-save", "Save", { type: "submit" }), cancel = btn("edit-cancel", "Cancel");
        var form = h("form", "edit", [field, h("div", "edit-bar", [cancel, save])]);
        field.value = edit.text;
        field.addEventListener("input", function () { edit.text = field.value; grow(field); if (where === "thread" && thread) beside(thread.el, c); });
        field.addEventListener("keydown", function (ev) { if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); saveEdit(); } });
        form.addEventListener("submit", function (ev) { ev.preventDefault(); saveEdit(); });
        cancel.addEventListener("click", function () { if (!edit || !edit.saving) closeEdit(); });
        return form;
      }
      /** While the host has the new words the field waits: it takes no typing, and Save and Cancel do nothing (marked, not
       *  disabled, so the focus stays where it is). Only this video's own field: the player's element outlives a video. */
      function paintEdit() {
        var f = layer.isConnected && x.root.querySelector("[data-hp=edit]"), on = !!edit && !!edit.saving;
        if (!f) return;
        f.querySelector("[data-hp=edit-field]").readOnly = on;
        ["edit-save", "edit-cancel"].forEach(function (b) { b = f.querySelector("[data-hp=" + b + "]"); if (on) b.setAttribute("aria-disabled", "true"); else b.removeAttribute("aria-disabled"); });
      }
      /** Draws again with the edit as it is now. An open thread on the edit's comment follows: one that holds (or held) the
       *  field is drawn again, a reply half typed in it and the focus on it kept; any other only takes the comment's words,
       *  so nothing typed there is lost. */
      function drawEdit(c, where) {
        draw();
        if (!thread || thread.c !== c) return;
        if (where !== "thread") {
          var first = thread.el.querySelector("[data-hp=thread-entry]"), p = first.querySelector("[data-hp=entry-words]");
          if (p && !c.words) p.remove(); else if (p) p.textContent = c.words; else if (c.words) first.insertBefore(h("p", "entry-words", c.words), first.children[1] || null);
          return beside(thread.el, c);
        }
        var f = document.activeElement, old = thread.el.querySelector("[data-hp=thread-field]"), typed = old ? old.value : "", had = !!old && f === old;
        openThread(c);
        var field = thread && thread.el.querySelector("[data-hp=thread-field]");
        if (!field) return;
        if (typed) { field.value = typed; field.dispatchEvent(new Event("input")); }
        if (had) pass(field, f);
      }
      /** Opens comment c's words for changing, pressed at `from` (its Edit, or the words themselves). */
      function startEdit(c, where, from) {
        if (!canEdit(c) || edit && edit.saving) return;
        var was = edit;
        edit = { c: c, text: c.words, where: where };
        if (was && was.c !== c) drawEdit(was.c, was.where);   // the field left open on another comment closes, its words as they were
        drawEdit(c, was && was.c === c && was.where === "thread" ? "thread" : where);
        var field = x.root.querySelector("[data-hp=edit-field]");
        if (!field) return;
        pass(field, from); field.setSelectionRange(field.value.length, field.value.length);
      }
      /** Closes the field; a focus that was in it goes to the comment's Edit where the field stood (else its column's button,
       *  or Play from a thread). */
      function closeEdit() {
        if (!edit) return;
        var was = edit, f = document.activeElement, had = !!(f && f.closest && f.closest("[data-hp=edit]"));
        edit = null;
        drawEdit(was.c, was.where);
        if (!had || !layer.isConnected) return;
        var to = was.where === "thread" ? thread && thread.el.querySelector("[data-hp=thread-edit]") : listBox.querySelector('[data-n="' + was.c.n + '"] [data-hp=c-edit]');
        pass(to || (was.where === "thread" ? x.play : x.colComments), f);
      }
      /** Saves the words typed: on the page alone without host.onEdit (or for a comment the host did not take), else once the
       *  host's onEdit answers; a refusal leaves the old words, said in the status line, and the field open with what was typed. */
      function saveEdit() {
        if (!edit || edit.saving || edit.c.deleting) return;
        var mine = edit, c = mine.c, words = mine.text.trimEnd();
        if (!words.trim() && !c.pics.length) return x.say("A comment needs words or a picture.");
        if (words === c.words) return closeEdit();
        function done(v) { c.words = words; if (v.state === "waiting" || v.state === "sent") c.state = v.state; }
        // An answer that lands once another video is open (or this one opened again) draws the video that is open now and
        // names the video it was on, as a Delete's does; a comment deleted meanwhile says nothing.
        function said() {
          var here = layer.isConnected;
          if (here && edit === mine) closeEdit(); else { if (edit === mine) edit = null; cur.words(c); }
          if (book.list.indexOf(c) >= 0) cur.say("Comment " + c.n + (here ? "" : " on " + P.address) + " changed.");
        }
        if (!takes || !c.taken) { done({}); return said(); }
        mine.saving = c.saving = true; draw(); paintEdit();   // drawn again: the comment has no other Edit while the host has its words
        x.say("Saving comment " + c.n + "…");
        hand("Comment " + c.n + " is not changed.", function () { return host.onEdit({ address: P.address, comment: c.n, id: c.id, words: words }); }, done).then(function (ok) {
          mine.saving = c.saving = false;
          if (ok) said(); else if (layer.isConnected) { draw(); paintEdit(); } else cur.redraw();   // refused: its other Edit, gone while the host had the words, is drawn again
        });
      }

      /* -- the thread -- */
      function pinEl(n) { return layer.querySelector('[data-hp=pin][data-n="' + n + '"]:not([data-draft])'); }
      /** Focus goes to pin n when it stands on the video, else to Play: a closed thread never drops it to the page. `from` is
       *  what had the focus in the thread. */
      function focusPin(n, from) { var p = n != null && pinEl(n); pass(p && !p.hidden ? p : x.play, from); }
      function openThread(c) {
        closeThread(false); hidePeek();
        var field = h("textarea", "thread-field", [], { rows: "1", placeholder: "Reply", "aria-label": "Reply" });
        var add = h("button", "thread-add", [], { type: "submit", "aria-label": "Add reply", title: "Add reply" });
        add.innerHTML = UP;
        var resolve = btn("thread-resolve", c.resolved ? "Reopen" : "Resolve"), del = btn("thread-delete", "Delete", dels ? { "aria-label": "Delete comment " + c.n } : {}), close = btn("thread-close", "×", { "aria-label": "Close", title: "Close" });
        var change = btn("thread-edit", "Edit", { "aria-label": "Edit comment " + c.n }), editing = !!edit && edit.c === c && edit.where === "thread";
        var tagEl = h("span", "thread-tag", tagWords(c), { "data-resolved": tagDim(c) });
        var f = chapterOf(c.k);
        var entries = [entry(c.words, c.pics, "at " + mmss(c.t), editing ? editForm(c, "thread") : null)].concat(c.replies.map(function (r) { return entry(r.words, [], "reply"); }));
        var form = h("form", "thread-reply", [h("div", "thread-input", [field, add])]);
        var el = h("div", "thread", [h("div", "thread-head", [tagEl,
          h("span", "thread-at", mmss(c.t) + (f.id ? " · " + str(f.id) : "")), change, del, resolve, close]), h("div", "thread-entries", entries), form],
          { role: "dialog", "aria-label": "Comment " + c.n });
        thread = { c: c, el: el, tag: tagEl, del: del, edit: change };
        retag();
        screen.appendChild(el);
        if (editing) { grow(el.querySelector("[data-hp=edit-field]")); paintEdit(); }
        beside(el, c);
        change.addEventListener("click", function () { startEdit(c, "thread", change); });
        close.addEventListener("click", function () { closeThread(); });
        resolve.addEventListener("click", function () {
          c.resolved = !c.resolved; draw(); openThread(c);
          pass(thread.el.querySelector("[data-hp=thread-resolve]"), resolve);
        });
        del.addEventListener("click", function () { remove(c, "thread-delete"); });
        field.addEventListener("input", function () { grow(field); });
        field.addEventListener("keydown", function (ev) { if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); reply(); } });
        form.addEventListener("submit", function (ev) { ev.preventDefault(); reply(); });
        function reply() {
          var words = field.value.replace(/\s+$/, "");
          if (!words.trim()) return;
          c.replies.push({ words: words });
          draw(); openThread(c);
          pass(thread.el.querySelector("[data-hp=thread-field]"), field);
          if (typeof host.onReply !== "function") return;
          // A host that deletes names comments by id, so a reply to a comment it has not answered waits for the answer; a host
          // that does not (today's) is handed it at once. A reply to a comment the host did not take stays on the page.
          var give = function () {
            if (c.failed) return cur.say("Reply to comment " + c.n + " added. It stays on this page: the host did not take comment " + c.n + ".");
            hand("Reply to comment " + c.n + " added.", function () { return host.onReply({ address: P.address, comment: c.n, id: c.id, words: words }); });
          };
          if (dels && c.pending) c.taking.then(give); else give();
        }
      }
      /** Deletes comment c, pressed at `hp` (thread-delete, c-delete or side-c-delete): on the page alone without host.onDelete
       *  (or a comment the host did not take), else once the host's onDelete answers, which names the comment by its id and,
       *  without one, by its video and number; a refusal leaves it. With onDelete, not while the host has not answered its onComment. When that Delete has the focus it goes on: from the thread to the next pin (else
       *  Play), from a list to the next entry's Delete there, else to the button of the list's column. */
      function remove(c, hp) {
        if (c.deleting || dels && c.pending) return;
        if (!dels || !c.taken) return gone({});
        c.deleting = true;
        x.say("Deleting comment " + c.n + "…");
        hand("Comment " + c.n + " is not deleted.", function () { return host.onDelete({ address: P.address, comment: c.n, id: c.id }); }, gone)
          .then(function (ok) { c.deleting = false; if (!ok) cur.redraw(); });   // refused: its Edit, held back while it was going, is drawn again
        function gone(v) {
          var i = book.list.indexOf(c), f = document.activeElement, own = f && f.closest && f.closest("[data-n]");
          if (i < 0) return;
          if (edit && edit.c === c) edit = null;
          // Read before the redraw, which may move the focus itself (the chapter card's list hands it to its tab). An answer
          // that lands once another video is open leaves that video's focus alone and names the video it was on.
          var here = layer.isConnected, kb = keyed === f, inThread = here && !!thread && thread.c === c && thread.el.contains(f);
          var had = here && (inThread || !!own && f.getAttribute("data-hp") === hp && own.getAttribute("data-n") === String(c.n));
          if (thread && thread.c === c) closeThread(false);
          book.list.splice(i, 1);
          c.pics.forEach(function (p) { URL.revokeObjectURL(p.url); });
          cur.redraw(); cur.say("Comment " + c.n + (here ? "" : " on " + P.address) + " deleted." + (v.withdrawn ? " A line taking it back waits to be sent." : ""));
          if (!had) return;
          if (kb) keyed = f;
          if (inThread) { var near = book.list[i] || book.list[i - 1]; return focusPin(near ? near.n : null, f); }
          var side = hp === "side-c-delete", next = book.list.slice(i).filter(function (o) { return !side || o.k === c.k; })[0];
          var to = next && (side ? sideList : listBox).querySelector('[data-n="' + next.n + '"] [data-hp=' + hp + "]");
          pass(to || (side ? x.colChapter : x.colComments), f);
        }
      }
      /** A Delete for comment c in a list (the Comments tab, the chapter card), named for its comment. */
      function delBtn(hp, c) {
        var b = btn(hp, "Delete", { "aria-label": "Delete comment " + c.n });
        hold(b, c);
        b.addEventListener("click", function () { remove(c, hp); });
        return b;
      }
      /** A Delete held back while a host that deletes has not answered its comment: not disabled, which would take it out of
       *  the Tab order and say nothing, but marked and described by why; remove() ignores the press. */
      function hold(b, c) {
        if (dels && c.pending) { b.setAttribute("aria-disabled", "true"); b.title = "Comment " + c.n + " can be deleted once the host has taken it."; }
        else { b.removeAttribute("aria-disabled"); b.removeAttribute("title"); }
      }
      function entry(words, pics, when, form) {
        return h("div", "thread-entry", [h("div", "entry-who", [h("b", "", "You"), " ", h("span", "", when)]), form || (words ? h("p", "entry-words", words) : null)]
          .concat(pics.map(function (p) { return picture("entry-pic", p); })));
      }
      function picture(hp, p) {
        var b = btn("pic-open", [h("img", hp, [], { src: p.url, alt: p.name, title: p.name })], { "aria-label": "Open picture " + p.name });
        b.addEventListener("click", function (e) { e.stopPropagation(); openLightbox(p, b); });
        return b;
      }
      /** Closes the thread; when the focus was in it, it goes to the thread's pin (back === false: the caller places it). */
      function closeThread(back) {
        if (!thread) return;
        var n = thread.c.n, f = document.activeElement, had = thread.el.contains(f);
        thread.el.remove(); thread = null;
        if (had && back !== false) focusPin(n, f);
      }
      function openLightbox(p, from) {
        opener = from || null;
        lightbox.textContent = ""; lightbox.appendChild(h("img", "lightbox-img", [], { src: p.url, alt: p.name })); lightbox.hidden = false;
        pass(lightbox, opener);   // the picture carries its button's word through to the close
      }
      /** The focus goes back to the button that opened the picture, in place of what has it now: the picture itself, or what
       *  the keyboard took it to. */
      function closeLightbox() {
        var f = document.activeElement;
        lightbox.hidden = true; lightbox.textContent = "";
        if (opener && opener.isConnected) pass(opener, f);
        opener = null;
      }

      /* -- every view of the comments, drawn again from the list -- */
      function draw() {
        // A pin, a lane mark or a list's Delete that has the focus (a host answering redraws them) has it again once they are
        // drawn anew.
        var f = document.activeElement, fh = f && f.getAttribute && f.getAttribute("data-hp"), fn = f && f.closest && f.closest("[data-n]");
        var typed = fh === "edit-field" && listBox.contains(f) ? [f.selectionStart, f.selectionEnd] : null;   // the list's field is drawn again
        var keep = !fn ? "" : fh === "c-delete" || fh === "c-edit" || fh === "c-time" || fh === "edit-save" || fh === "edit-cancel" || fh === "side-c-delete" ? '[data-n="' + fn.getAttribute("data-n") + '"] [data-hp=' + fh + "]"
          : fh === "pin" || fh === "lane-mark" ? "[data-hp=" + fh + '][data-n="' + fn.getAttribute("data-n") + '"]' : "";
        [].slice.call(layer.querySelectorAll("[data-hp=pin]:not([data-draft])")).forEach(function (p) { p.remove(); });
        book.list.forEach(function (c) { layer.insertBefore(pinOf(c), draft ? draft.pin : null); });
        x.marks.textContent = "";
        book.list.forEach(function (c) {
          var done = c.resolved ? ", resolved" : "";
          var m = btn("lane-mark", [], { "data-n": String(c.n), "data-sec": String(c.t), "aria-label": "Comment " + c.n + " at " + mmss(c.t) + done, "aria-description": c.words });
          m.__c = c;
          if (c.resolved) m.setAttribute("data-resolved", "true");
          // The bar's own pointer events draw its card; the keyboard's focus on it draws the same one.
          m.addEventListener("focus", function () { if (m.matches(":focus-visible")) x.card({ target: m, clientX: 0 }); });
          m.addEventListener("blur", x.uncard);
          m.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
          m.addEventListener("click", function (e) { e.stopPropagation(); x.seek(x.within(c.t)); x.sync(); x.write(x.shown()); });
          x.marks.appendChild(m);
        });
        x.rows.forEach(function (row, k) {
          var mark = row.querySelector("[data-hp=row-verdict]"), v = judges ? verdictOf(k).value : "";
          if (mark) mark.remove();
          if (v) row.querySelector("[data-hp=row-title]").appendChild(h("span", "row-verdict", (v === "works" ? "✓ " : "✕ ") + WORD[v], { "data-value": v }));
          var old = row.querySelector("[data-hp=row-count]"), n = book.list.filter(function (c) { return c.k === k; }).length;
          if (old) old.remove();
          if (n) { var cnt = h("span", "row-count", [], { role: "img", "aria-label": plural(n, "comment", "comments"), title: plural(n, "comment", "comments") }); cnt.innerHTML = BUBBLE; cnt.appendChild(document.createTextNode(String(n))); row.appendChild(cnt); }
        });
        count.textContent = String(book.list.length);
        x.aboutCount.textContent = plural(book.list.length, "comment", "comments"); x.aboutCount.hidden = !book.list.length;
        listBox.textContent = "";
        if (!book.list.length) listBox.appendChild(h("p", "", "No comments yet. Click the video to put one on a spot.", { class: "hp-empty" }));
        book.list.forEach(function (c) {
          var f = chapterOf(c.k), fig = f.figma || {}, can = canEdit(c), editing = !!edit && edit.c === c && edit.where === "list";
          // Its time moves the walk to its second, as its mark on the bar does; its words open for changing when pressed.
          var at = btn("c-time", mmss(c.t), { "aria-label": "Go to " + mmss(c.t) + ", comment " + c.n }), words = c.words && !editing ? h("p", "c-words", c.words, can ? { "data-editable": "true" } : {}) : null;
          var change = can && !editing ? btn("c-edit", "Edit", { "aria-label": "Edit comment " + c.n }) : null;
          at.addEventListener("click", function () { x.seek(x.within(c.t)); x.sync(); x.write(x.shown()); });
          if (change) change.addEventListener("click", function () { startEdit(c, "list", change); });
          if (words && can) words.addEventListener("click", function () { if (!String(getSelection()).length) startEdit(c, "list", words); });
          listBox.appendChild(h("div", "c-entry", [h("span", "c-pin", String(c.n)), h("div", "c-body", [
            h("div", "c-head", [at, f.id ? [" · ", h("span", "c-chapter", str(f.id))] : null, f.title ? [" · ", h("span", "c-title", str(f.title))] : null,
              f.card ? [" · ", h("span", "c-card", str(f.card))] : null, h("span", "c-tag", tagWords(c), { "data-resolved": tagDim(c) })].flat()),
            editing ? editForm(c, "list") : words,
            c.pics.length ? h("div", "c-pics", c.pics.map(function (p) { return picture("c-pic", p); })) : null,
            h("div", "c-where", [dels ? delBtn("c-delete", c) : null, change, h("span", "c-spot", spotWords(c)), fig.frame || fig.url ? [" · ", link(str(fig.frame) || "Figma frame", fig.url, "c-frame")] : null].flat()),
            c.replies.length ? h("div", "c-replies", c.replies.map(function (r) { return h("p", "c-reply", ["↳ ", r.words]); })) : null
          ])], { "data-n": String(c.n), "data-resolved": c.resolved ? "true" : "false" }));
        });
        copyBtn.disabled = !book.list.length;
        var field = listBox.querySelector("[data-hp=edit-field]");
        if (field) { grow(field); paintEdit(); }
        listed = null; judged = null; retag(); layout(); chapter(x.at(x.shown()));
        var again = keep && x.root.querySelector(keep);
        if (again && again !== document.activeElement) pass(again, f);
        if (typed && field) { pass(field, f); field.setSelectionRange(typed[0], typed[1]); }
        x.asked();
      }
      /** The open thread's tag and Delete follow its comment's state (the host answering while it is open). */
      function retag() {
        if (!thread) return;
        thread.tag.textContent = tagWords(thread.c); thread.tag.setAttribute("data-resolved", tagDim(thread.c));
        hold(thread.del, thread.c);
        // Edit is there only while the words can change (not Pending, not Sent), and not beside its own open field.
        var gone = !canEdit(thread.c) || !!edit && edit.c === thread.c && edit.where === "thread", f = document.activeElement;
        if (gone && f === thread.edit) pass(thread.del, f);
        thread.edit.hidden = gone;
      }
      /** The chapter card's list: chapter k's comments, drawn when the chapter changes or the comments do. */
      function listSide(k) {
        if (!dels || k === listed) return;
        listed = k;
        var f = document.activeElement, had = sideList.contains(f), n = had && f.closest("[data-n]");
        var mine = book.list.filter(function (c) { return c.k === k; });
        sideList.textContent = ""; sideList.hidden = !mine.length;
        mine.forEach(function (c, i) {
          if (!i) sideList.appendChild(h("p", "side-c-head", plural(mine.length, "comment", "comments")));
          sideList.appendChild(h("div", "side-c", [h("span", "side-c-time", mmss(c.t)),
            h("span", "side-c-words", c.words || plural(c.pics.length, "picture", "pictures")), delBtn("side-c-delete", c)], { "data-n": String(c.n) }));
        });
        // The focus was in the list: on the same comment's Delete when it is still listed, else on the Chapter column's button.
        if (had) pass(n && sideList.querySelector('[data-n="' + n.getAttribute("data-n") + '"] [data-hp=side-c-delete]') || x.colChapter, f);
      }
      function layout() {
        var L = x.len();
        [].slice.call(x.marks.children).forEach(function (m) { m.style.left = clamp(+m.getAttribute("data-sec") / L, 0, 1) * 100 + "%"; });
      }
      /** A pin stands only in its own chapter. */
      function chapter(k) {
        listSide(k); paintVerdict(k);
        [].slice.call(layer.querySelectorAll("[data-hp=pin]:not([data-draft])")).forEach(function (p) {
          p.hidden = ch.length > 0 && p.__c.k !== k;
        });
      }

      /* -- the pointer: a click on the video makes a comment; a click anywhere closes what is open first -- */
      on(document, "pointerdown", function (e) {
        if (!x.root.isConnected) return;
        var t = e.target, wasOpen = false;
        swallow = false;
        if (!lightbox.hidden) return;
        if (draft && !draft.box.contains(t)) { wasOpen = true; if (!draft.field.value.trim() && !draft.pics.length) closeBox(false); }
        if (thread && !thread.el.contains(t)) { wasOpen = true; closeThread(false); }
        swallow = wasOpen && layer.contains(t);
      }, true);
      // A column's button pressed moves what is under the pointer: the walk, or the other button, slides there. A second click, the
      // pointer not moved since, is a click on neither.
      var stood = null;
      function still(e) { return !!stood && Math.abs(e.clientX - stood[0]) < 4 && Math.abs(e.clientY - stood[1]) < 4; }
      [x.colChapter, x.colComments].forEach(function (b) {
        b.addEventListener("click", function (e) {
          if (e.detail && still(e) && stood[2] !== b) { e.stopImmediatePropagation(); return; }
          stood = e.detail ? [e.clientX, e.clientY, b] : null;
        }, true);
      });
      [layer, x.colChapter, x.colComments].forEach(function (el) { el.addEventListener("mousemove", function (e) { if (!still(e)) stood = null; }); });
      layer.addEventListener("click", function (e) {
        if (e.target !== layer || still(e)) return;
        if (swallow || draft || thread) { swallow = false; return; }
        openBox(e);
      });

      cur = {
        paint: paintSend,
        redraw: draw,
        words: function (c) { drawEdit(c, "list"); },   // a comment's new words, in the list and in its open thread
        say: x.say,
        root: x.root,
        watching: x.watching,
        esc: function () {
          if (!lightbox.hidden) { closeLightbox(); return true; }
          // Under Details the box and the thread are out of sight: Esc leaves them (a box keeps its words for Watch) and is let through.
          if (!x.watching()) return false;
          // A field a comment's words are changed in, with the focus in it, is the nearest thing open: its words stay as they were.
          var f = document.activeElement;
          if (edit && f && f.closest && f.closest("[data-hp=edit]")) { if (!edit.saving) closeEdit(); return true; }
          if (draft) { closeBox(false); return true; }
          if (thread) { closeThread(); return true; }
          return false;
        },
        space: function () {
          if (!x.watching()) return false;
          if (video.paused) video.play().catch(function () {}); else video.pause();
          return true;
        }
      };
      draw(); paintSend();
      return { chapter: chapter, layout: layout, preview: preview, lightbox: openLightbox, answer: answer, said: said };
    }
  };

  /** Space belongs to what has the focus when that is a field, a host's own control, or a control of the player the keyboard
   *  brought the focus to (`keyed`). The caller hands the composed path's first element: inside a shadow root (a host's own
   *  comment card) e.target is retargeted to the shadow's host. */
  function keepsSpace(t, root, keyed) {
    if (!t || t.nodeType !== 1) return false;
    if (typing(t)) return true;
    if (!t.closest) return false;
    var c = t.closest("button,a[href],summary,[role=button]");
    return !!c && (c === keyed || !root.contains(c));
  }
  /** A field has the focus: a key typed there is the field's. */
  function typing(t) { return !!t && t.nodeType === 1 && (t.isContentEditable || !!(t.closest && t.closest("input,textarea,select,[contenteditable]:not([contenteditable=false])"))); }
  var CLIP = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>';
  var BUBBLE = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>';
  var UP = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
})();
