# The list: `hub.json`

One JSON file holds every video of one piece of work: its stages, each stage's rounds, each round's videos and each video's
chapters. `video-review add` writes it; `video-review check` says what is wrong with it. Every path in it is relative to its
own folder and may not leave it.

You need this file only to add what `add` does not take: a title you want to change, a reference beside a chapter, a question
with options, what changed since the last round. Edit `hub.json` with one space of indent and no newline at the end
(`JSON.stringify(list, null, 1)`), or the next `add` refuses it, and run `check` after.

## The smallest list

```json
{
 "plan": "checkout",
 "title": "Checkout in one step",
 "stages": [{ "stage": "proof", "rounds": [
  { "id": "r01", "label": "Round 1", "state": "latest", "videos": [{
   "address": "proof/r01/walk", "kind": "proof",
   "src": "videos/proof/r01/walk.webm", "sheet": "videos/proof/r01/walk-sheet.png",
   "chapters": [{ "id": "C1", "kind": "check", "title": "Pay with a saved card", "startSec": 0, "endSec": 9.5, "still": "videos/proof/r01/walk/C1.png" }]
  }] }
 ] }]
}
```

## The chapters file `add` takes

A list of chapters (`record` writes one): `id`, `title`, `startSec` and `endSec`, and any of `kind`, `desc`, `facts`,
`asks`, `card`, `pr` and `figma`. It may not carry `still`, `rev` or `compare`: `add` cuts the stills, and the other two are
written in `hub.json` afterwards. Without a `kind`, a chapter is a `check` (proof, live), a `flow` (design) or a `reference`.

## Only what changed

When a long recording is made again and a few chapters differ, give those chapters `"rev": { "changed": true, "line": "…" }` in
`hub.json`, then `video-review add hub.json proof/r02/changes --cut-of proof/r02/walk` adds a video that plays only them.

## Fields

Each heading below is one kind of entry; the first column is its fields. "yes" means the field must be there.

### list

| Field | Required | Meaning |
|---|---|---|
| `plan` | yes | A short name. `add` uses the folder's. |
| `title` | yes | The title the page shows. |
| `summary` | no | One or two sentences. |
| `figma` | no | The Figma page the work follows (a `figma` entry). |
| `updatedAt` | no | When the list last changed. |
| `stages` | yes | The stages that hold rounds (a `stage` entry each), each stage once. |
| `tasks` | no | Things waiting for the reviewer (a `task` entry each). |

### figma

| Field | Required | Meaning |
|---|---|---|
| `file` | no | The Figma file's name. |
| `page` | no | The page's name. |
| `url` | no | An `https:` address. |

### chapterFigma

A chapter's Figma frame: a `figma` entry with `frame` added. A chapter of kind `page` must have a `frame` (and a `figma`).

| Field | Required | Meaning |
|---|---|---|
| `file` | no | The Figma file's name. |
| `page` | no | The page's name. |
| `frame` | for a `page` | The frame's name. |
| `url` | no | An `https:` address. |

### stage

| Field | Required | Meaning |
|---|---|---|
| `stage` | yes | `reference`, `design`, `proof` or `live`. |
| `rounds` | yes | The stage's rounds (a `round` entry each), each id once. At most one is `latest`. |

### round

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | `r05`, `pr768`: letters, digits, `-` and `_`. |
| `label` | no | What the page shows. Work on a pull request names it here: `Checkout · PR 42`. |
| `date` | no | When it was made. |
| `state` | yes | `latest` or `replaced`. |
| `replaces` | no | The id of a round of the same stage, which must be there. |
| `videos` | no | The round's videos (a `video` entry each). |

### video

A video is either a recording with a file (`src`, `chapters`, `sheet`) or a **cut**: no file of its own, `cutOf` the
address of a recording in this list and `chapterIds`, the chapters of that recording it plays. A cut plays the chapters
it names in the recording's order (by start), whatever order `chapterIds` lists them in. A cut has no `src`, no
`chapters` and no `sheet` (it uses the recording's); a recording has no `cutOf` and no `chapterIds`.

| Field | Required | Meaning |
|---|---|---|
| `address` | yes | `<stage>/<round id>/<name>`, matching the stage and round it sits in; each once in the list. |
| `kind` | yes | `reference`, `design`, `changes`, `proof` or `live`. |
| `src` | a recording | The file, relative to the list's folder; it must be there. |
| `cutOf` | a cut | The address of the recording it plays. |
| `chapterIds` | a cut | Chapter ids of that recording; each must be one of its chapters. |
| `poster` | no | A picture; it must be there when named. The player shows it until the walk first plays or is moved. |
| `sheet` | a recording | One picture holding every chapter's still in a row, in chapter order; `add` writes it. |
| `durationSec` | no | A number of seconds, 0 or more. |
| `sizeBytes` | no | A whole number, 0 or more. |
| `recordedAt` | no | When it was recorded, on this computer's clock: `2026-12-16T20:28`, or the day alone when the time is not known. |
| `chapters` | a recording | The chapters (a `chapter` entry each), at least one, each id once. |

### chapter

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | `M1`, `F1`: the id the page's address names. |
| `kind` | yes | `page`, `flow`, `compare`, `reference`, `note` or `check`. |
| `title` | yes | The chapter's title. |
| `startSec` | yes | A number of seconds, 0 or more. |
| `endSec` | no | A number of seconds after `startSec`. |
| `figma` | for a `page` | A `chapterFigma` entry. |
| `card` | no | The id of the card (row) it shows. |
| `pr` | no | The pull request it is for: its number or a name. |
| `still` | yes | A small picture of the chapter, cut by `add`; it must be there. |
| `desc` | no | What it is, in one or two sentences. |
| `facts` | no | Its facts, label beside value (a `fact` entry each): where it is, what opens it, what changed. |
| `asks` | no | The choices that touch it (an `ask` entry each). |
| `rev` | no | A `rev` entry. |
| `compare` | no | The references beside it (a `compare` entry each). |

### fact

| Field | Required | Meaning |
|---|---|---|
| `label` | yes | "Opens from". |
| `text` | yes | "The cart, and the order page". |

### ask

A question for the reviewer, shown beside the chapter. An option pressed opens the comment box with `<id>: <text>` written in it,
so the answer is kept and sent as a comment.

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | `Q1`: a short id. |
| `question` | yes | The question, in plain words. |
| `why` | no | What it changes, in one or two sentences. |
| `state` | no | `open`, `yours` (the reviewer asked for it) or `paused`; `open` without one. |
| `options` | yes | The options (an `option` entry each). |

### option

| Field | Required | Meaning |
|---|---|---|
| `text` | yes | The option. |
| `detail` | no | What it buys and costs. |
| `pick` | no | `true` on the recommended one. |

### rev

| Field | Required | Meaning |
|---|---|---|
| `round` | no | The round tag the chapter last changed in. |
| `changed` | no | `true` or `false`. |
| `line` | no | "Changed in round 2: the count is bold". |

### compare

A reference beside a chapter: exactly one of `picture`, `clip` and `youtube`.

| Field | Required | Meaning |
|---|---|---|
| `label` | yes | What the tray calls it ("Round 1"). |
| `title` | no | Its title. |
| `picture` | one of three | A picture; it must be there. |
| `clip` | one of three | A `clip` entry. |
| `youtube` | one of three | A `youtube` entry. |
| `borrow` | no | What you took from it. |
| `change` | no | What you changed. |
| `source` | no | An `https:` address of where it came from. |
| `namedBy` | no | Who named it. |
| `namedAt` | no | When. |

### clip

| Field | Required | Meaning |
|---|---|---|
| `src` | yes | The file; it must be there. |
| `startSec` | no | A number of seconds, 0 or more. |

### youtube

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Eleven letters, digits, `-` or `_`. |
| `t` | no | The second to start at: a number, 0 or more. |
| `still` | yes | A picture standing in for it; it must be there. |

### task

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | The task's id, each once. |
| `kind` | yes | `watch`, `decide`, `approve` or `check`. |
| `title` | yes | What is waiting. |
| `video` | no | The address of a video of this list. |
| `chapter` | no | A chapter id of that video (needs `video`). |
| `figma` | no | An `https:` address. |
| `answerKey` | no | The key the answer is read back by. |
| `state` | yes | `needs-you`, `waiting` or `done`. |
| `since` | yes | When it started waiting. |
