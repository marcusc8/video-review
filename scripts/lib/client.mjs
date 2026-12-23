/** Runs in the review page, never here: it is sent as its own source. It gives the player its host (what was said before, and
 *  a call for each thing the reviewer does), and says when the agent replied or added a video. */
export function client(cfg) {
  var ids = {};
  function at(r) { return r.address + "#" + r.comment; }
  cfg.comments.forEach(function (c) { ids[at(c)] = c.id; });
  function post(act, fields, pictures) {
    var fd = new FormData();
    Object.keys(fields).forEach(function (k) { fd.append(k, fields[k] == null ? "" : String(fields[k])); });
    (pictures || []).forEach(function (f) { fd.append("picture", f, f.name || "picture"); });
    return fetch("/api/" + act, { method: "POST", body: fd }).then(function (r) {
      return r.json().then(function (j) { if (!r.ok) throw new Error(j.error); return j; });
    }, function () { throw new Error("The review page's server is not running. Ask the agent to start it again."); });
  }
  /** A comment's id once it is kept: a reply or a delete made before the answer came waits for it. */
  function idOf(r) { return Promise.resolve(r.id || ids[at(r)]).then(function (id) { if (!id) throw new Error("Comment " + r.comment + " was not kept."); return id; }); }

  setInterval(function () {
    if (document.hidden || document.getElementById("news")) return;
    fetch("/stamp").then(function (r) { return r.json(); }).then(function (j) {
      if (j.stamp === cfg.stamp || document.getElementById("news")) return;
      var b = document.createElement("button");
      b.id = "news"; b.type = "button"; b.textContent = "New from the agent · Reload";
      b.style.cssText = "position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:99;padding:9px 16px;border:0;border-radius:999px;background:#1f5eff;color:#fff;font:600 14px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25);cursor:pointer";
      b.onclick = function () { location.reload(); };
      document.body.appendChild(b);
    }).catch(function () { /* the server is restarting */ });
  }, 4000);

  return {
    comments: cfg.comments, verdicts: cfg.verdicts, verdictWords: cfg.verdictWords, waiting: cfg.waiting,
    onComment: function (r) {
      var kept = post("comment", { address: r.address, n: r.comment, second: r.second, x: r.spot.x, y: r.spot.y, chapter: r.chapter, words: r.words }, r.pictures);
      ids[at(r)] = kept.then(function (j) { return j.id; }, function () { return ""; });
      return kept;
    },
    onReply: function (r) { return idOf(r).then(function (id) { return post("reply", { id: id, words: r.words }); }); },
    onEdit: function (r) { return idOf(r).then(function (id) { return post("edit", { id: id, words: r.words }); }); },
    onDelete: function (r) { return idOf(r).then(function (id) { return post("delete", { id: id }); }); },
    onVerdict: function (r) { return post("verdict", r); },
    onSend: function () { return post("send", {}); },
  };
}
